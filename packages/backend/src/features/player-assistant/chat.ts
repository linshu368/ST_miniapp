import {
  DEFAULT_STATUS_MEMORY_MODEL_CONFIG,
  FreeZoneFallbackSchema,
  STATUS_MEMORY_MODEL_CONFIG_KEY,
  StatusMemoryModelConfigSchema,
  resolveFallbackProviders,
  statusMemoryFallbackProvider,
  statusMemoryPrimaryModel,
  type PlayerAssistantChatEvent,
  type PlayerAssistantChatRequest,
  type StatusMemoryModelConfig,
} from '@miniapp/shared';
import { fetchModelCatalogSnapshot } from '../../platform/model-tiers.js';
import { fetchRuntimeConfigEntry } from '../../platform/runtime-config.js';
import { fetchFreeZoneConfig } from '../free-zone/config.js';
import { readChatRecoveryConfig } from '../generation/chat-recovery-config.js';
import {
  runPolishRace,
  type PolishLeg,
  type PolishRaceResult,
} from '../generation/tasks/creator-polish-race.js';
import {
  freeZoneFallbackRoute,
  sendWithSurplusFloor,
  surplusRouteBody,
  surplusRouteHeaders,
  type SurplusRoute,
} from '../generation/providers/surplus-route.js';
import { forwardToUpstream, resolveProviderUpstream } from '../generation/upstream.js';
import { getPlayerManual } from './manual-store.js';
import {
  buildPlayerAssistantSystemPrompt,
  formatPlayerAssistantPageContext,
  formatPlayerAssistantSessionTimeline,
} from './prompt.js';

export class PlayerAssistantError extends Error {
  constructor(readonly status: number) {
    super(`player_assistant_http_${status}`);
  }
}

export function playerAssistantErrorMessage(error: unknown): string {
  if (error instanceof PlayerAssistantError) {
    if (error.status === 429) return 'AI玩法助手现在有点忙，稍等几秒再问我吧。';
    if ([401, 402, 403, 404, 503].includes(error.status)) {
      return 'AI玩法助手暂时不可用，请稍后再试；也可以先展开上方手册查看。';
    }
  }
  return '刚才网络开小差了，没能说完，你可以再问一次。';
}

const MODEL_CONFIG_READ_MS = 2_000;
const MAX_OUTPUT_TOKENS = 4096;
const TEMPERATURE = 0.4;

const SURPLUS_PROVIDER_ORDER: Readonly<Record<string, readonly string[]>> = {
  'deepseek-v4.1-flash-1017': ['deepseek'],
};

export interface PlayerAssistantChatResult extends PolishRaceResult {
  primaryModel: string;
  fallbackModel: string;
}

async function readAssistantModelConfig(signal: AbortSignal): Promise<StatusMemoryModelConfig> {
  try {
    const entry = await fetchRuntimeConfigEntry(
      STATUS_MEMORY_MODEL_CONFIG_KEY,
      AbortSignal.any([signal, AbortSignal.timeout(MODEL_CONFIG_READ_MS)])
    );
    const parsed = StatusMemoryModelConfigSchema.safeParse(entry?.value);
    if (parsed.success) return parsed.data;
  } catch {
    // 读配置超时或异常时回退默认配置
  }
  return DEFAULT_STATUS_MEMORY_MODEL_CONFIG;
}

function buildPrimaryLeg(
  model: string,
  messages: Array<{ role: string; content: string }>
): PolishLeg | null {
  const upstream = resolveProviderUpstream('surplus', model);
  if (!upstream.apiKey) return null;
  const order = SURPLUS_PROVIDER_ORDER[model];
  const payload = JSON.stringify({
    model,
    stream: true,
    temperature: TEMPERATURE,
    max_tokens: MAX_OUTPUT_TOKENS,
    reasoning: { effort: 'none' },
    ...(order ? { provider_order: [...order] } : {}),
    messages,
  });
  return {
    role: 'primary',
    model,
    open: (signal) => forwardToUpstream({ ...upstream, method: 'POST', signal, body: payload }),
  };
}

async function buildFallbackLeg(
  config: StatusMemoryModelConfig,
  messages: Array<{ role: string; content: string }>
): Promise<PolishLeg | null> {
  const model = config.fallback_model;
  const provider = statusMemoryFallbackProvider(config);
  const upstream = resolveProviderUpstream(provider, model);
  if (!upstream.apiKey) return null;

  let extraBody: Record<string, unknown>;
  let route: SurplusRoute | undefined;
  if (provider === 'surplus') {
    const zone = await fetchFreeZoneConfig();
    route = freeZoneFallbackRoute(
      zone.fallback ?? FreeZoneFallbackSchema.parse({}),
      zone.screening.blocked_providers
    );
    extraBody = { reasoning: { effort: 'none' } };
  } else {
    const { catalog } = await fetchModelCatalogSnapshot();
    const providers = resolveFallbackProviders({
      fallback_model_id: model,
      fallback_provider_routes: catalog.fallback_provider_routes,
    });
    extraBody = {
      reasoning: { enabled: false, exclude: true },
      ...(providers ? { provider: { order: [...providers], allow_fallbacks: true } } : {}),
    };
  }

  return {
    role: 'fallback',
    model,
    open: (signal) =>
      sendWithSurplusFloor(route, (active) =>
        forwardToUpstream({
          ...upstream,
          method: 'POST',
          signal,
          ...(active ? { headers: surplusRouteHeaders(active) } : {}),
          body: JSON.stringify({
            model,
            stream: true,
            temperature: TEMPERATURE,
            max_tokens: MAX_OUTPUT_TOKENS,
            ...extraBody,
            ...surplusRouteBody(active),
            messages,
          }),
        })
      ),
  };
}

/** 游玩AI助手流式问答：复用 Surplus 主备竞速通路，0 星尘不扣费。 */
export async function streamPlayerAssistantChat(
  input: PlayerAssistantChatRequest,
  signal: AbortSignal,
  send: (event: PlayerAssistantChatEvent) => void
): Promise<PlayerAssistantChatResult> {
  const [manual, modelConfig, recovery] = await Promise.all([
    getPlayerManual(),
    readAssistantModelConfig(signal),
    readChatRecoveryConfig(),
  ]);
  const system = buildPlayerAssistantSystemPrompt(
    manual.systemPromptTemplate,
    manual.ragKnowledgeBase,
    formatPlayerAssistantPageContext(input.pageContext),
    formatPlayerAssistantSessionTimeline({
      messages: input.messages,
      earlierHistory: input.earlierHistory,
      stageDurationMinutes: input.stageDurationMinutes,
    })
  );
  const messages = [
    { role: 'system', content: system },
    ...input.messages.map((m) => ({ role: m.role, content: m.content })),
  ];

  const primaryModel = statusMemoryPrimaryModel(modelConfig, 'status');
  const primary = buildPrimaryLeg(primaryModel, messages);
  const fallback = await buildFallbackLeg(modelConfig, messages);
  if (!primary && !fallback) throw new PlayerAssistantError(503);

  const result = await runPolishRace({
    primary: primary ?? fallback!,
    fallback: fallback ?? primary!,
    refusal: recovery
      ? { checkChars: recovery.refusal.check_chars, keywords: recovery.refusal.keywords }
      : null,
    signal,
    onDelta: (text) => send({ type: 'delta', text }),
    onReset: () => send({ type: 'reset' }),
  });

  if (!signal.aborted) {
    if (result.completed) send({ type: 'done' });
    else if (result.characters > 0) {
      send({ type: 'error', message: '刚才回答中途断开了，你可以再问一次。' });
    } else if (result.lastHttpStatus !== null) {
      send({
        type: 'error',
        message: playerAssistantErrorMessage(new PlayerAssistantError(result.lastHttpStatus)),
      });
    } else {
      send({ type: 'error', message: 'AI玩法助手暂时没能回复，请重试。' });
    }
  }

  return { ...result, primaryModel, fallbackModel: modelConfig.fallback_model };
}

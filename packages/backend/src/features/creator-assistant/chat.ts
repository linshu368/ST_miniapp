import {
  CREATOR_ASSISTANT_PROMPT_KEY,
  CreatorAssistantPromptSchema,
  DEFAULT_STATUS_MEMORY_MODEL_CONFIG,
  FreeZoneFallbackSchema,
  STATUS_MEMORY_MODEL_CONFIG_KEY,
  StatusMemoryModelConfigSchema,
  resolveFallbackProviders,
  statusMemoryFallbackProvider,
  statusMemoryPrimaryModel,
  type CreatorAssistantChatEvent,
  type CreatorAssistantChatRequest,
  type StatusMemoryModelConfig,
} from '@miniapp/shared';
import { fetchModelCatalogSnapshot } from '../../platform/model-tiers.js';
import {
  fetchRuntimeConfigEntry,
  fetchRuntimeConfigEntryStrict,
} from '../../platform/runtime-config.js';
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
import { getCreatorManual } from './manual-store.js';
import { buildAssistantSystemPrompt, formatAssistantPageContext } from './prompt.js';

export class CreatorAssistantError extends Error {
  constructor(readonly status: number) {
    super(`creator_assistant_http_${status}`);
  }
}

export function assistantErrorMessage(error: unknown): string {
  if (error instanceof CreatorAssistantError) {
    if (error.status === 429) return '写卡助手现在有点忙，稍等几秒再问我吧。';
    if ([401, 402, 403, 404, 503].includes(error.status))
      return '写卡助手暂时不可用，请稍后再试；紧急问题也可以先展开上方手册查看。';
  }
  return '刚才网络开小差了，没能说完，你可以再问一次。';
}

const PROMPT_CONFIG_TIMEOUT_MS = 5_000;
const MODEL_CONFIG_READ_MS = 2_000;
const MAX_OUTPUT_TOKENS = 4096;
const TEMPERATURE = 0.4;

/** 与 status-bar-model.ts 保持一致：deepseek-v4.1-flash-1017 在 Surplus 首发优先走 deepseek。 */
const SURPLUS_PROVIDER_ORDER: Readonly<Record<string, readonly string[]>> = {
  'deepseek-v4.1-flash-1017': ['deepseek'],
};

export interface CreatorAssistantChatResult extends PolishRaceResult {
  promptSource: 'runtime_config' | 'manual_fallback';
  promptVersion: number | null;
  primaryModel: string;
  fallbackModel: string;
}

async function resolveAssistantPromptTemplate(fallbackTemplate: string): Promise<{
  template: string;
  source: 'runtime_config' | 'manual_fallback';
  version: number | null;
}> {
  try {
    const entry = await fetchRuntimeConfigEntryStrict(
      CREATOR_ASSISTANT_PROMPT_KEY,
      AbortSignal.timeout(PROMPT_CONFIG_TIMEOUT_MS)
    );
    const parsed = CreatorAssistantPromptSchema.safeParse(entry?.textValue);
    if (entry && parsed.success) {
      return { template: parsed.data, source: 'runtime_config', version: entry.version };
    }
  } catch {
    // 运营平台未初始化或读库超时时自动回退到手册内置默认模板，保证助手可用
  }
  return { template: fallbackTemplate, source: 'manual_fallback', version: null };
}

async function readStatusBarModelConfig(signal: AbortSignal): Promise<StatusMemoryModelConfig> {
  try {
    const entry = await fetchRuntimeConfigEntry(
      STATUS_MEMORY_MODEL_CONFIG_KEY,
      AbortSignal.any([signal, AbortSignal.timeout(MODEL_CONFIG_READ_MS)])
    );
    const parsed = StatusMemoryModelConfigSchema.safeParse(entry?.value);
    if (parsed.success) return parsed.data;
  } catch {
    // 读配置超时或异常时回退状态栏默认配置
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

/** 写卡助手流式问答：复用状态栏的 Surplus 首发 + 兜底模型通路（跟随 status_memory_model_config），不扣星尘。 */
export async function streamCreatorAssistantChat(
  input: CreatorAssistantChatRequest,
  signal: AbortSignal,
  send: (event: CreatorAssistantChatEvent) => void
): Promise<CreatorAssistantChatResult> {
  const [manual, modelConfig, recovery] = await Promise.all([
    getCreatorManual(),
    readStatusBarModelConfig(signal),
    readChatRecoveryConfig(),
  ]);
  const promptConfig = await resolveAssistantPromptTemplate(manual.systemPromptTemplate);
  const system = buildAssistantSystemPrompt(
    promptConfig.template,
    manual.ragKnowledgeBase,
    formatAssistantPageContext(input.pageContext)
  );
  const messages = [
    { role: 'system', content: system },
    ...input.messages.map((m) => ({ role: m.role, content: m.content })),
  ];

  const primaryModel = statusMemoryPrimaryModel(modelConfig, 'status');
  const primary = buildPrimaryLeg(primaryModel, messages);
  const fallback = await buildFallbackLeg(modelConfig, messages);
  if (!primary && !fallback) throw new CreatorAssistantError(503);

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
    else if (result.characters > 0)
      send({ type: 'error', message: '刚才回答中途断开了，你可以再问一次。' });
    else if (result.lastHttpStatus !== null)
      send({
        type: 'error',
        message: assistantErrorMessage(new CreatorAssistantError(result.lastHttpStatus)),
      });
    else send({ type: 'error', message: '写卡助手暂时没能回复，请重试。' });
  }

  return {
    ...result,
    promptSource: promptConfig.source,
    promptVersion: promptConfig.version,
    primaryModel,
    fallbackModel: modelConfig.fallback_model,
  };
}

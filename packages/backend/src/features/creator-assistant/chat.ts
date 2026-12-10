import {
  CREATOR_ASSISTANT_PROMPT_KEY,
  CreatorAssistantPromptSchema,
  type CreatorAssistantChatEvent,
  type CreatorAssistantChatRequest,
  type LlmKeySlot,
} from '@miniapp/shared';
import { fetchRuntimeConfigEntryStrict } from '../../platform/runtime-config.js';
import { readChatRecoveryConfig } from '../generation/chat-recovery-config.js';
import { MODEL_ID, POLISH_FALLBACK_MODEL_ID } from '../generation/creator-polish-prompts.js';
import {
  runPolishRace,
  type PolishLeg,
  type PolishRaceResult,
  type PolishRole,
} from '../generation/creator-polish-race.js';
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

const PRIMARY_KEY_SLOT: LlmKeySlot = 'secondary';
const PROMPT_CONFIG_TIMEOUT_MS = 5_000;

export interface CreatorAssistantChatResult extends PolishRaceResult {
  promptSource: 'runtime_config' | 'manual_fallback';
  promptVersion: number | null;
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

function assistantLeg(
  role: PolishRole,
  provider: 'openrouter' | 'apipaths',
  model: string,
  body: Record<string, unknown>,
  keySlot?: LlmKeySlot
): PolishLeg | null {
  const upstream = resolveProviderUpstream(provider, model, keySlot);
  if (!upstream.apiKey) return null;
  return {
    role,
    model,
    open: (signal) =>
      forwardToUpstream({
        ...upstream,
        method: 'POST',
        signal,
        body: JSON.stringify({ ...body, model }),
      }),
  };
}

/** 写卡助手流式问答：复用创作者免费工具上游竞速/兜底链路，不扣星尘。 */
export async function streamCreatorAssistantChat(
  input: CreatorAssistantChatRequest,
  signal: AbortSignal,
  send: (event: CreatorAssistantChatEvent) => void
): Promise<CreatorAssistantChatResult> {
  const manual = await getCreatorManual();
  const promptConfig = await resolveAssistantPromptTemplate(manual.systemPromptTemplate);
  const pageContextText = formatAssistantPageContext(input.pageContext);
  const system = buildAssistantSystemPrompt(
    promptConfig.template,
    manual.ragKnowledgeBase,
    pageContextText
  );
  const body = {
    stream: true,
    max_tokens: 4096,
    messages: [
      { role: 'system', content: system },
      ...input.messages.map((m) => ({ role: m.role, content: m.content })),
    ],
  };

  const primary = assistantLeg('primary', 'apipaths', MODEL_ID, body, PRIMARY_KEY_SLOT);
  const fallback = assistantLeg('fallback', 'openrouter', POLISH_FALLBACK_MODEL_ID, {
    ...body,
    reasoning: { enabled: false, exclude: true },
  });
  if (!primary && !fallback) throw new CreatorAssistantError(503);

  const recovery = await readChatRecoveryConfig();
  const effectivePrimary = primary ?? fallback!;
  const effectiveFallback = fallback ?? primary!;
  const result = await runPolishRace({
    primary: effectivePrimary,
    fallback: effectiveFallback,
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
  };
}

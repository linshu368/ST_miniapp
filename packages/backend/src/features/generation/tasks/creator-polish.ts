import type { CreatorPolishEvent, CreatorPolishRequest } from '@miniapp/shared';
import { forwardToUpstream, resolveProviderUpstream } from '../upstream.js';
import {
  buildPolishMessages,
  MODEL_ID,
  POLISH_FALLBACK_MODEL_ID,
  resolveCreatorPolishSystemPrompt,
} from './creator-polish-prompts.js';
import type { PolishModels } from './creator-polish-outcome.js';
import { resolveCreatorPresets } from '../../creator/preset-catalog.js';
import { readChatRecoveryConfig } from '../chat-recovery-config.js';
import {
  runPolishRace,
  type PolishLeg,
  type PolishRaceResult,
  type PolishRole,
} from './creator-polish-race.js';

/** 首发与兜底的平台和模型：派发和指标都从这里取，换平台只改这一处 */
export const POLISH_MODELS: PolishModels = {
  primary: { provider: 'openrouter', model: MODEL_ID },
  fallback: { provider: 'openrouter', model: POLISH_FALLBACK_MODEL_ID },
};

export class CreatorPolishError extends Error {
  constructor(readonly status: number) {
    super(`creator_polish_http_${status}`);
  }
}

export function polishErrorMessage(error: unknown): string {
  if (error instanceof CreatorPolishError) {
    if (error.status === 429) return '模型暂时繁忙，请稍后再试。原稿已保留。';
    if ([401, 402, 403, 404, 503].includes(error.status))
      return 'AI 润色暂时不可用，请稍后再试。原稿已保留。';
  }
  return '本次润色未完整完成，已有内容仍可采用。原稿已保留。';
}

function polishLeg(role: PolishRole, body: Record<string, unknown>): PolishLeg | null {
  const { provider, model } = POLISH_MODELS[role];
  const upstream = resolveProviderUpstream(provider, model);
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

/**
 * 润色走 generation 既有上游出口，不是收费聊天轮次。首发出字前失败（8 秒没出正文、报错、拒答）
 * 或出字后断流，由兜底模型补上，规则见 creator-polish-race.ts。
 * showThinking：前端请求带了 ?thinking=1，正文开始前把首发的思考摘要以 thinking 事件发过去。
 */
export async function streamCreatorPolish(
  input: CreatorPolishRequest,
  signal: AbortSignal,
  send: (event: CreatorPolishEvent) => void,
  showThinking = false
): Promise<PolishRaceResult> {
  const [presets, systemPrompt] = await Promise.all([
    resolveCreatorPresets(input.draft.selectedPresetIds),
    resolveCreatorPolishSystemPrompt(input.target, signal),
  ]);
  const messages = buildPolishMessages(input.target, input.draft, presets, systemPrompt);
  const body = {
    stream: true,
    messages: [
      { role: 'system', content: messages.system },
      { role: 'user', content: messages.prompt },
    ],
    ...(input.target === 'opening' ? { max_tokens: 8192 } : {}),
  };
  // 首发与兜底都走 OpenRouter、都关思考（用户 12-15 定首发换 Grok 4.20）：润色不靠思考，关掉少等首字；
  // reasoning.exclude 不让思考内容回传，所以首发也没有可展示的思考，showThinking 只剩标题行
  const reasoningOff = { reasoning: { enabled: false, exclude: true } };
  const primary = polishLeg('primary', { ...body, ...reasoningOff });
  const fallback = polishLeg('fallback', { ...body, ...reasoningOff });
  if (!primary || !fallback) throw new CreatorPolishError(503);
  const recovery = await readChatRecoveryConfig();
  const result = await runPolishRace({
    primary,
    fallback,
    // 拒答词池与畅聊同一份；畅聊开关关着也照判（用户 12-08 定）
    refusal: recovery
      ? { checkChars: recovery.refusal.check_chars, keywords: recovery.refusal.keywords }
      : null,
    signal,
    onDelta: (text) => send({ type: 'delta', text }),
    onReset: () => send({ type: 'reset' }),
    ...(showThinking ? { onThinking: (text: string) => send({ type: 'thinking', text }) } : {}),
  });
  if (!signal.aborted) send(terminalEvent(result));
  return result;
}

function terminalEvent(result: PolishRaceResult): CreatorPolishEvent {
  if (result.completed) return { type: 'done' };
  if (result.characters > 0)
    return { type: 'error', message: '这次润色未完整完成，可以采用已有内容后继续编辑。' };
  if (result.lastHttpStatus !== null)
    return {
      type: 'error',
      message: polishErrorMessage(new CreatorPolishError(result.lastHttpStatus)),
    };
  return { type: 'error', message: '模型没有返回润色内容，请重试。原稿已保留。' };
}

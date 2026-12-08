import type { CreatorPolishEvent, CreatorPolishRequest } from '@miniapp/shared';
import { forwardToUpstream, resolveProviderUpstream } from './upstream.js';
import {
  buildPolishMessages,
  MODEL_ID,
  POLISH_FALLBACK_MODEL_ID,
} from './creator-polish-prompts.js';
import { resolveCreatorPresets } from '../creator/preset-catalog.js';
import { readChatRecoveryConfig } from './chat-recovery-config.js';
import {
  runPolishRace,
  type PolishLeg,
  type PolishRaceResult,
  type PolishRole,
} from './creator-polish-race.js';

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

function openRouterLeg(
  role: PolishRole,
  model: string,
  body: Record<string, unknown>
): PolishLeg | null {
  const upstream = resolveProviderUpstream('openrouter', model);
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
 * 润色走 generation 既有上游出口，不是收费聊天轮次。首发出字前失败（8 秒没出字、报错、拒答）
 * 或出字后断流，由兜底模型补上，规则见 creator-polish-race.ts。
 */
export async function streamCreatorPolish(
  input: CreatorPolishRequest,
  signal: AbortSignal,
  send: (event: CreatorPolishEvent) => void
): Promise<PolishRaceResult> {
  const presets = await resolveCreatorPresets(input.draft.selectedPresetIds);
  const messages = buildPolishMessages(input.target, input.draft, presets);
  const body = {
    stream: true,
    messages: [
      { role: 'system', content: messages.system },
      { role: 'user', content: messages.prompt },
    ],
    ...(input.target === 'opening' ? { max_tokens: 8192 } : {}),
  };
  const primary = openRouterLeg('primary', MODEL_ID, body);
  // 润色不展示思考：兜底关掉思考，少等首字
  const fallback = openRouterLeg('fallback', POLISH_FALLBACK_MODEL_ID, {
    ...body,
    reasoning: { enabled: false, exclude: true },
  });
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

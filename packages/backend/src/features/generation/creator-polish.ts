import type { CreatorPolishEvent, CreatorPolishRequest, LlmKeySlot } from '@miniapp/shared';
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

/**
 * 首发用 apipaths 稳定快速分组的 key（secondary 槽位，APIPATHS_API_KEY_2；用户 12-08 定）：
 * 该分组派到渠道 140。12-09 平台下架了 -low 等带档位后缀的变体，改用 plain hydrogen（用户 12-09 定）：
 * 同一模型；该分组只注入约 650 token（官转分组和后缀变体的注入约 9k token）。
 * secondary 漏配时不回退 default，整次润色按缺 key 报 503。
 */
const PRIMARY_KEY_SLOT: LlmKeySlot = 'secondary';

function polishLeg(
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

/**
 * 润色走 generation 既有上游出口，不是收费聊天轮次。首发出字前失败（23 秒没出正文、报错、拒答）
 * 或出字后断流，由兜底模型补上，规则见 creator-polish-race.ts。
 * showThinking：前端请求带了 ?thinking=1，正文开始前把首发的思考摘要以 thinking 事件发过去。
 */
export async function streamCreatorPolish(
  input: CreatorPolishRequest,
  signal: AbortSignal,
  send: (event: CreatorPolishEvent) => void,
  showThinking = false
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
  // Hydrogen 的思考关不掉：apipaths 静默忽略各种关思考参数（plain 版用平台默认档位），
  // 所以请求体不带思考参数。思考不算出字，只在 showThinking 时单独展示，不进正文
  const primary = polishLeg('primary', 'apipaths', MODEL_ID, body, PRIMARY_KEY_SLOT);
  // 润色不展示思考：兜底关掉思考，少等首字
  const fallback = polishLeg('fallback', 'openrouter', POLISH_FALLBACK_MODEL_ID, {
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

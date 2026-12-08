import type { CreatorPolishEvent, CreatorPolishRequest } from '@miniapp/shared';
import { forwardToUpstream, resolveProviderUpstream } from './upstream.js';
import { surplusRouteBody, surplusRouteHeaders, type SurplusRoute } from './surplus-route.js';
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
 * 首发派单（用户 12-08 定，可用性优先、价格不是问题）：优先 venice、其次 openrouter，只排序不限定，
 * Google AI Studio 仍可作为 Surplus 内部后备。不点名时价格带以最便宜的 Google 档为基准，大部分会落到它，
 * 而它 24h 成功率约 75%、实测常在 Surplus 内部报错重试；venice / openrouter 实测无重试、思考 3–5 秒就开始出。
 * 不设折扣底线。路由目标沿用 upstream 统一的可靠优先。
 */
const PRIMARY_ROUTE: SurplusRoute = { providerOrder: ['venice', 'openrouter'] };

function polishLeg(
  role: PolishRole,
  provider: 'openrouter' | 'surplus',
  model: string,
  body: Record<string, unknown>,
  route?: SurplusRoute
): PolishLeg | null {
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
        headers: surplusRouteHeaders(route),
        body: JSON.stringify({ ...body, ...surplusRouteBody(route), model }),
      }),
  };
}

/**
 * 润色走 generation 既有上游出口，不是收费聊天轮次。首发出字前失败（20 秒没出正文、报错、拒答）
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
  // Hydrogen 的思考关不掉（none 会 400 或只隐藏、首字更慢），low 时思考 3–5 秒就开始出；不展示给用户
  const primary = polishLeg(
    'primary',
    'surplus',
    MODEL_ID,
    { ...body, reasoning: { effort: 'low' } },
    PRIMARY_ROUTE
  );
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

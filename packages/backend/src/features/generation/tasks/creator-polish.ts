import {
  resolveSurplusRoutingRule,
  type CreatorPolishEvent,
  type CreatorPolishRequest,
} from '@miniapp/shared';
import { getProviderRoutingConfig } from '../../../platform/provider-routing.js';
import { forwardToUpstream, resolveProviderUpstream } from '../upstream.js';
import {
  catalogSurplusRoute,
  surplusRouteBody,
  surplusRouteHeaders,
  type SurplusRoute,
} from '../providers/surplus-route.js';
import {
  buildPolishMessages,
  MODEL_ID,
  POLISH_FALLBACK_MODEL_ID,
  resolveCreatorPolishSystemPrompt,
} from './creator-polish-prompts.js';
import { resolveCreatorPresets } from '../../creator/preset-catalog.js';
import { readChatRecoveryConfig } from '../chat-recovery-config.js';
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

function polishLeg(
  role: PolishRole,
  provider: 'openrouter' | 'surplus',
  model: string,
  body: Record<string, unknown>,
  surplusRoute?: SurplusRoute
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
        headers: surplusRouteHeaders(surplusRoute),
        body: JSON.stringify({ ...body, ...surplusRouteBody(surplusRoute), model }),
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
  // 首发与文本对话付费轻量档的 GLM 5.3 同一套打法（用户 12-10 定）：派单读同一份「模型供应商路由」规则，
  // 思考按关发（原因见 surplus-reasoning.ts 的 SURPLUS_REASONING_FORCED_OFF）。zai 关着也会想几十个 token，
  // 思考不算出字，只在 showThinking 时单独展示，不进正文
  const routing = await getProviderRoutingConfig();
  const primary = polishLeg(
    'primary',
    'surplus',
    MODEL_ID,
    { ...body, reasoning: { effort: 'none' } },
    catalogSurplusRoute(resolveSurplusRoutingRule(routing, MODEL_ID))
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

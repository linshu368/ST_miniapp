/**
 * 思考过程要不要显示给用户、算不算「出字」。
 *
 * 默认跟用户的「深度思考」开关一致。畅聊免费模型例外，一律显示：
 * GLM、DeepSeek 这类模型关不掉思考（实测 effort=none 照样先想），开关关着时思考过程既不显示、
 * 也不算出字，正文要 6～9 秒才出来，用户以为卡住了，5 秒一到还会被兜底抢先（2026-11-12 生产
 * 6 小时：GLM 5 / 5.2 被抢先的轮次里，关着开关的占大多数）。能关掉思考的模型（Gemini 3 系列）
 * 开关关着时本来就不吐思考过程，显示规则对它们没有影响。
 * 发给上游的思考强度仍按用户开关（surplusReasoningBody），少数模型一律按关发（surplusThinkingEnabled）。
 */
import type { GenerationRequest, ResolvedModel } from './types.js';

/**
 * OpenRouter gemini-4-hydrogen 也一律显示：思考关不掉，最低档也要先想 1000～3000 token，
 * 隐藏时正文首字 12～15 秒；思考摘要分段流出（第一段最慢约 3.9 秒），显示出来才赶得上旗舰档 5 秒首字窗口
 * （2026-12-18 实测，用户定）。思考摘要是英文。
 * Surplus 的 gemini-4-hydrogen 同理（关着时发 low，见 surplus-reasoning 的 SURPLUS_REASONING_OFF_EFFORT；2026-12-22）。
 */
export function alwaysRevealsReasoning(model: Pick<ResolvedModel, 'provider' | 'providerModelId'>) {
  return (
    (model.provider === 'openrouter' &&
      model.providerModelId.toLowerCase().startsWith('google/gemini-4-hydrogen')) ||
    (model.provider === 'surplus' && model.providerModelId.toLowerCase() === 'gemini-4-hydrogen')
  );
}

export function shouldRevealReasoning(thinkingEnabled: boolean, model: ResolvedModel): boolean {
  return (
    thinkingEnabled ||
    (model.provider === 'surplus' && Boolean(model.freeZone)) ||
    alwaysRevealsReasoning(model)
  );
}

export function revealsReasoning(
  request: Pick<GenerationRequest, 'thinkingEnabled' | 'revealReasoning'>
): boolean {
  return request.revealReasoning ?? request.thinkingEnabled !== false;
}

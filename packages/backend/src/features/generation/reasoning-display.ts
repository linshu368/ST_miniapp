/**
 * 思考过程要不要显示给用户、算不算「出字」。
 *
 * 对话一律显示（2026-12-25 用户定）：「深度思考」开关只决定要不要模型思考，不决定藏不藏。
 * 有的模型关不掉思考，开关关着照样先想；藏起来的话用户干等、正文赶不上首字窗口，还会被兜底抢先。
 * 真关掉的模型本来就不吐思考过程，不受影响。用户自己点关却仍收到思考时，前端会提示
 * 「当前模型不支持关闭深度思考」（use-thinking-notice）。
 * 发给上游的思考强度仍按用户开关（surplusReasoningBody），少数模型一律按关发（surplusThinkingEnabled）。
 * 润色、状态栏等不经过对话的调用不受这条影响。
 */
import type { GenerationRequest, ResolvedModel } from './types.js';

/**
 * 关不掉思考、最低档也要先想 1000～3000 token 的 hydrogen：隐藏时正文首字 12～15 秒，思考摘要分段流出
 * （第一段最慢约 3.9 秒，英文）。所以关着时发 low 而不是 minimal，润色也靠它的思考摘要压住兜底
 * （2026-12-18 实测；Surplus 同名模型同理，见 surplus-reasoning 的 SURPLUS_REASONING_OFF_EFFORT，2026-12-22）。
 */
export function alwaysRevealsReasoning(model: Pick<ResolvedModel, 'provider' | 'providerModelId'>) {
  return (
    (model.provider === 'openrouter' &&
      model.providerModelId.toLowerCase().startsWith('google/gemini-4-hydrogen')) ||
    (model.provider === 'surplus' && model.providerModelId.toLowerCase() === 'gemini-4-hydrogen')
  );
}

export function revealsReasoning(
  request: Pick<GenerationRequest, 'thinkingEnabled' | 'revealReasoning'>
): boolean {
  return request.revealReasoning ?? request.thinkingEnabled !== false;
}

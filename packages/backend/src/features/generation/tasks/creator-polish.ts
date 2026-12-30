import { randomUUID } from 'node:crypto';
import type { CreatorPolishEvent, CreatorPolishRequest } from '@miniapp/shared';
import { forwardToUpstream, resolveProviderUpstream } from '../upstream.js';
import {
  buildPolishMessages,
  POLISH_MODELS,
  resolveCreatorPolishSystemPrompt,
} from './creator-polish-prompts.js';
import type { PolishModels } from './creator-polish-outcome.js';
import { openRouterReasoning } from '../generation-body.js';
import { alwaysRevealsReasoning } from '../reasoning-display.js';
import { getProviderPreferencesForModel } from '../../../platform/provider-routing.js';
import { recordPolishCalls } from '../costs/polish-call-ledger.js';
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

async function polishLeg(
  role: PolishRole,
  models: PolishModels,
  body: Record<string, unknown>
): Promise<PolishLeg | null> {
  const { provider, model } = models[role];
  const upstream = resolveProviderUpstream(provider, model);
  if (!upstream.apiKey) return null;
  // 两路都关思考：润色不靠思考，关掉少等首字；exclude 不让思考回传，showThinking 只剩标题行。
  // gemini-4 / helium 不许关（enabled:false 会 400），同一函数会改发强度：hydrogen 发 low 且回传思考，
  // helium 发 minimal、不回传（与旗舰档同一处判断）。
  const target = { provider, providerModelId: model };
  const reasoning = openRouterReasoning(target, false);
  // hydrogen 照付费旗舰档的方式调：思考先到就不急着起兜底，上游走运营配置的路由（AI Studio 优先）。
  // 其他模型不带路由，与换模型前一致；路由读不到时返回 null，走 OpenRouter 默认路由，不影响润色。
  const thinkingHoldsFallback = alwaysRevealsReasoning(target);
  const routing = thinkingHoldsFallback ? await getProviderPreferencesForModel(model) : null;
  return {
    role,
    model,
    thinkingHoldsFallback,
    open: (signal) =>
      forwardToUpstream({
        ...upstream,
        method: 'POST',
        signal,
        body: JSON.stringify({
          ...body,
          reasoning,
          model,
          ...(routing ? { provider: routing } : {}),
        }),
      }),
  };
}

/**
 * 润色走 generation 既有上游出口，不是收费聊天轮次。首发出字前失败（没按时出正文、报错、拒答）
 * 或出字后断流，由兜底模型补上，规则见 creator-polish-race.ts。
 * 结束后每一路调用记进成本台账（不等待，见 polish-call-ledger.ts）。
 */
export interface StreamCreatorPolishOptions {
  /** 前端请求带了 ?thinking=1：正文开始前把首发的思考摘要以 thinking 事件发过去 */
  showThinking?: boolean;
  /** 本次的首发 / 兜底，背景润色按分桶实验由路由传入（planPolishModels） */
  models?: PolishModels;
  /** 这次润色的 id，台账 task_run_id 与日志 runId 用同一个 */
  runId?: string;
}

export async function streamCreatorPolish(
  input: CreatorPolishRequest,
  signal: AbortSignal,
  send: (event: CreatorPolishEvent) => void,
  {
    showThinking = false,
    models = POLISH_MODELS,
    runId = randomUUID(),
  }: StreamCreatorPolishOptions = {}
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
  const [primary, fallback] = await Promise.all([
    polishLeg('primary', models, body),
    polishLeg('fallback', models, body),
  ]);
  if (!primary || !fallback) throw new CreatorPolishError(503);
  const recovery = await readChatRecoveryConfig();
  const result = await runPolishRace({
    primary,
    fallback,
    // 拒答词池与畅聊同一份；畅聊开关关着也照判（用户 12-08 定）
    refusal: recovery
      ? { checkChars: recovery.refusal.check_chars, keywords: recovery.refusal.keywords }
      : null,
    // 开场白首发 Grok 只有供应商拦截、没有拒答原话，分不出来（用户 12-30 定先不拆）
    splitRefusals: input.target === 'background',
    signal,
    onDelta: (text) => send({ type: 'delta', text }),
    onReset: () => send({ type: 'reset' }),
    ...(showThinking ? { onThinking: (text: string) => send({ type: 'thinking', text }) } : {}),
  });
  recordPolishCalls({ target: input.target, runId, result, models });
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

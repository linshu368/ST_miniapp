/**
 * [EXP: stage4-2026-12-29-in-chat-checkout] 第4阶段：聊天室内原位一键续聊抽屉实验
 *
 * - 仅在聊天室内真实触发余额不足（GET /api/payment/plans?trigger=in_chat_insufficient）时调用并落库（persist: true），
 *   保证 Control（跳原充值页）与 Treatment（原位拉起半屏续聊抽屉）在同一断粮时刻对称入组；
 * - 超过 30 天老用户快路径返回 false（0 RPC）；
 * - 实验关闭、超时或任何异常一律 fail-open 返回 false，自动回退原跳转充值页逻辑。
 */
import {
  EXP_STAGE4_IN_CHAT_CHECKOUT_20261229_KEY,
  InChatCheckoutExperimentParamsSchema,
  type InChatCheckoutExperimentParams,
} from '@miniapp/shared';
import { resolveExperiment, type ResolvedExperiment } from '../../../platform/experiments.js';

const DAY_MS = 24 * 60 * 60_000;
const MAX_ACCOUNT_AGE_MS = 30 * DAY_MS;

type InChatCheckoutResolver = (
  userId: string,
  experimentKey: string,
  paramsSchema: typeof InChatCheckoutExperimentParamsSchema,
  options?: { persist?: boolean }
) => Promise<ResolvedExperiment<InChatCheckoutExperimentParams> | null>;

export async function resolveInChatCheckoutEnabled(input: {
  userId: string;
  createdAt: string;
  nowMs?: number;
  resolver?: InChatCheckoutResolver;
}): Promise<boolean> {
  const createdMs = Date.parse(input.createdAt);
  const nowMs = input.nowMs ?? Date.now();
  const ageMs = nowMs - createdMs;
  if (!Number.isFinite(ageMs) || ageMs < 0 || ageMs > MAX_ACCOUNT_AGE_MS) {
    return false;
  }

  const resolver = input.resolver ?? resolveExperiment;
  try {
    const resolved = await resolver(
      input.userId,
      EXP_STAGE4_IN_CHAT_CHECKOUT_20261229_KEY,
      InChatCheckoutExperimentParamsSchema,
      { persist: true }
    );
    return resolved?.params.enabled === true;
  } catch {
    return false;
  }
}

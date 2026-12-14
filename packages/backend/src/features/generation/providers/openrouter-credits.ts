import { clientFetch } from '../../../platform/observability/fetch.js';

const fetch = clientFetch('generation.balance', 'openrouter');

const CREDITS_API_URL = 'https://openrouter.ai/api/v1/credits';

/** 定时任务的外部调用必须有明确超时；5 分钟一轮，慢响应直接放弃本轮即可。 */
const CREDITS_TIMEOUT_MS = 10_000;

export type OpenRouterBalanceResult =
  | { ok: true; balanceUsd: number }
  | {
      ok: false;
      reason: 'no_key' | 'http_error' | 'bad_response' | 'network';
      httpStatus?: number;
    };

/**
 * 读取 OpenRouter 账户余额（美元）= 累计充值 - 累计用量。
 *
 * 与聊天、用量统计用同一把 key（见 openrouter-metadata.ts）；/credits 对普通 key 可读。
 * 不做轮内重试：查询失败 ≠ 余额充足，调用方应跳过本轮而不是据此判断状态。
 * 只读取两个数值字段，不返回也不记录响应原文。
 */
export async function fetchOpenRouterBalance(
  apiKey: string | undefined = process.env.LLM_API_KEY || process.env.OPENAI_API_KEY
): Promise<OpenRouterBalanceResult> {
  if (!apiKey) return { ok: false, reason: 'no_key' };
  let res: Response;
  try {
    res = await fetch(CREDITS_API_URL, {
      headers: { Authorization: `Bearer ${apiKey}` },
      signal: AbortSignal.timeout(CREDITS_TIMEOUT_MS),
    });
  } catch {
    return { ok: false, reason: 'network' };
  }
  if (!res.ok) return { ok: false, reason: 'http_error', httpStatus: res.status };
  try {
    const body = (await res.json()) as {
      data?: { total_credits?: unknown; total_usage?: unknown };
    };
    const total = body.data?.total_credits;
    const used = body.data?.total_usage;
    if (typeof total !== 'number' || typeof used !== 'number') {
      return { ok: false, reason: 'bad_response' };
    }
    const balanceUsd = total - used;
    return Number.isFinite(balanceUsd)
      ? { ok: true, balanceUsd }
      : { ok: false, reason: 'bad_response' };
  } catch {
    return { ok: false, reason: 'bad_response' };
  }
}

/**
 * 没有 Surplus 记录函数写金额的调用（畅聊专用兜底、出字后重写、并发落败，以及 2 小时后仍没金额的未交付首发）：
 * 按请求号查 Surplus 请求记录取 buyer cost，顺带取实际供应商（provider_name，排查兜底失败用；响应头和流里都没有）。
 * 由 call-costs 任务每 10 分钟调一次，规则见 call-cost-rules.ts。
 *
 * 只读外部接口、只写 ops.llm_calls 成本列与供应商列、ops.llm_cost_jobs 次数；供应商只填空值。
 * 金额查不到就累计次数，下一轮再查，到上限记 unavailable。
 *
 * 交付那一路的金额由记录函数从流里写好，不进上面的补查，供应商却多半是空的
 * （12-02 查：畅聊首发 12-01 起 2000 多条交付全空）：fillSurplusDeliveredProviders 另查一次只补供应商。
 */
import { prisma } from '../../../lib/db.js';
import { clientFetch } from '../../../platform/observability/fetch.js';
import { getLlmProviderRuntimeConfig } from '../../../platform/runtime-config.js';
import { OPENROUTER_MAX_ATTEMPTS } from './call-cost-rules.js';
import { SurplusResponseCapture } from '../providers/surplus-response-capture.js';
import { readDetail, validateDetailIdentity } from '../providers/surplus-request-recovery.js';

const fetch = clientFetch('provider.surplus.call_cost', 'surplus');
// 2026-12-01 半夜高峰每轮都打满 60 条、积压数小时；Surplus 限流 1200 次/分钟，聊天占用很少
const PER_RUN = 120;
const TIMEOUT_MS = 5_000;
// 结算 20 分钟后记录才稳定；窗口 2 小时，记录里确实没有供应商的最多重查约 10 次
const DELIVERED_SETTLE_MS = 20 * 60 * 1000;
const DELIVERED_WINDOW_MS = 2 * 60 * 60 * 1000;

export interface SurplusCostRow {
  id: string;
  requestId: string;
}

export interface SurplusRequestRecord {
  /** 美元金额字符串；记录里没有金额为 null */
  usd: string | null;
  providerName: string | null;
}

/** 拿不到记录为 null（未授权、404、超时、格式不对、编号对不上都算拿不到） */
export async function fetchSurplusRequestRecord(
  requestId: string,
  options: { fetchImpl?: typeof fetch; baseUrl: string; apiKey: string }
): Promise<SurplusRequestRecord | null> {
  if (!/^[a-zA-Z0-9_.:-]{1,512}$/.test(requestId)) return null;
  const fetchImpl = options.fetchImpl ?? fetch;
  try {
    const response = await fetchImpl(
      `${options.baseUrl.replace(/\/+$/, '')}/requests/${encodeURIComponent(requestId)}`,
      {
        method: 'GET',
        headers: { Authorization: `Bearer ${options.apiKey}`, Accept: 'application/json' },
        signal: AbortSignal.timeout(TIMEOUT_MS),
        redirect: 'error',
      }
    );
    if (!response.ok) {
      await response.body?.cancel().catch(() => undefined);
      return null;
    }
    const detail = await readDetail(response);
    validateDetailIdentity(detail, { request_id: requestId, generation_id: null });
    const capture = new SurplusResponseCapture();
    capture.observe(detail, 'request_record');
    const { usageUsd, providerName } = capture.projection();
    return { usd: usageUsd, providerName: providerName?.slice(0, 128) ?? null };
  } catch {
    // 不保留上游原文、URL 或异常内容
    return null;
  }
}

export interface SurplusLookupResult {
  /** 查到成本的条数 */
  found: number;
  /** 写上供应商的条数（含成本还没查到的） */
  providers: number;
}

type FetchRecord = (requestId: string) => Promise<SurplusRequestRecord | null>;

function defaultFetchRecord(): FetchRecord {
  const runtime = getLlmProviderRuntimeConfig('surplus');
  if (!runtime.apiKey) return async () => null;
  return (requestId: string) =>
    fetchSurplusRequestRecord(requestId, { baseUrl: runtime.baseUrl, apiKey: runtime.apiKey! });
}

/** 4 路并发查记录，按行返回结果（查不到为 null） */
async function fetchRecords(
  rows: SurplusCostRow[],
  fetchRecord: FetchRecord
): Promise<Array<{ row: SurplusCostRow; record: SurplusRequestRecord | null }>> {
  const results: Array<{ row: SurplusCostRow; record: SurplusRequestRecord | null }> = [];
  let next = 0;
  const worker = async () => {
    while (next < rows.length) {
      const row = rows[next++]!;
      results.push({ row, record: await fetchRecord(row.requestId) });
    }
  };
  await Promise.all(Array.from({ length: Math.min(4, rows.length) }, worker));
  return results;
}

function providersOf(results: Array<{ row: SurplusCostRow; record: SurplusRequestRecord | null }>) {
  return results.flatMap(({ row, record }) =>
    record?.providerName ? [{ id: row.id, name: record.providerName }] : []
  );
}

export async function lookupSurplusCallCosts(
  rows: SurplusCostRow[],
  deps: { fetchRecord?: FetchRecord } = {}
): Promise<SurplusLookupResult> {
  const lookups = rows.slice(0, PER_RUN);
  if (!lookups.length) return { found: 0, providers: 0 };
  const results = await fetchRecords(lookups, deps.fetchRecord ?? defaultFetchRecord());
  const found: Array<{ id: string; usd: string }> = [];
  const missed: string[] = [];
  for (const { row, record } of results) {
    if (record && record.usd !== null) found.push({ id: row.id, usd: record.usd });
    else missed.push(row.id);
  }
  const providers = providersOf(results);
  await fillProviderNames(providers);
  if (found.length) {
    await prisma.$executeRaw`
      UPDATE ops.llm_calls l SET cost_usd = u.usd::numeric, cost_source = 'surplus_buyer', updated_at = now()
      FROM unnest(${found.map((item) => item.id)}::uuid[], ${found.map((item) => item.usd)}::text[])
        AS u(id, usd)
      WHERE l.id = u.id AND l.cost_source IS NULL`;
    await prisma.$executeRaw`
      UPDATE ops.llm_cost_jobs SET status = 'complete', updated_at = now()
      WHERE call_id = ANY(${found.map((item) => item.id)}::uuid[]) AND kind = 'call_cost'
        AND status = 'pending'`;
  }
  if (missed.length)
    await prisma.$executeRaw`
      INSERT INTO ops.llm_cost_jobs AS j (call_id, kind, status, attempts, updated_at)
      SELECT id, 'call_cost', 'pending', 1, now() FROM unnest(${missed}::uuid[]) AS id
      ON CONFLICT (call_id) DO UPDATE
        SET attempts = least(j.attempts + 1, ${OPENROUTER_MAX_ATTEMPTS}::int), updated_at = now()
        WHERE j.kind = 'call_cost'`;
  return { found: found.length, providers: providers.length };
}

/** 实际供应商只填空值：交付那一路由记录函数 / 元数据补齐先写，以它们为准 */
export async function fillProviderNames(rows: Array<{ id: string; name: string }>): Promise<void> {
  if (!rows.length) return;
  await prisma.$executeRaw`
    UPDATE ops.llm_calls l SET provider_name = u.name, updated_at = now()
    FROM unnest(${rows.map((item) => item.id)}::uuid[], ${rows.map((item) => item.name)}::text[])
      AS u(id, name)
    WHERE l.id = u.id AND l.provider_name IS NULL`;
}

/**
 * 已有 Surplus 金额（记录函数从流里写的交付那一路）但还没有供应商的对话调用：按请求号查记录只补供应商。
 * 只看收费轮与畅聊（走 llm_calls_chat_dispatched_idx），每轮最多 PER_RUN 条。
 * 新的先查：记录里本来就没有供应商的（如没派到卖家的首发）会在窗口内每轮重查，
 * 旧的先查时高峰期它们会占满名额、挤掉新交付的调用；新的先查保证每条交付满 20 分钟后的第一轮就被查到。
 */
export async function fillSurplusDeliveredProviders(
  now: number,
  deps: { fetchRecord?: FetchRecord } = {}
): Promise<number> {
  const rows = await prisma.$queryRaw<Array<{ id: string; request_id: string }>>`
    SELECT l.id::text, l.request_id
    FROM ops.llm_calls l
    WHERE l.lane IN ('chat', 'free_zone') AND l.provider = 'surplus'
      AND l.provider_name IS NULL AND l.request_id IS NOT NULL AND l.cost_source = 'surplus_buyer'
      AND l.dispatched_at >= ${new Date(now - DELIVERED_WINDOW_MS)}
      AND l.dispatched_at < ${new Date(now - DELIVERED_SETTLE_MS)}
    ORDER BY l.dispatched_at DESC
    LIMIT ${PER_RUN}`;
  if (!rows.length) return 0;
  const results = await fetchRecords(
    rows.map((row) => ({ id: row.id, requestId: row.request_id })),
    deps.fetchRecord ?? defaultFetchRecord()
  );
  const providers = providersOf(results);
  await fillProviderNames(providers);
  return providers.length;
}

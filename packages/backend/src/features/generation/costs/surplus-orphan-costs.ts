/**
 * Surplus「没拿到请求号」的调用补成本。首发竞速落败、首字超时的调用会在响应头之前被我们掐断，
 * 拿不到请求号；Surplus 不因客户端断开而停止计费，这部分账单真实存在，只是对不上号
 * （12-10 实测：一天约 4,100 条、$2.7，占 Surplus 账单约 15%）。
 *
 * 做法：拉 Surplus 账单列表，去掉库里已有请求号的，剩下的按「同模型 + 账单开始时间紧跟派发时间」
 * 一对一配给没请求号的调用。配对是推断，所以 cost_source 单独记 surplus_matched：
 * 用已知请求号的调用回测，单条配对约 97% 正确，按栏目 × 模型汇总的金额误差 1% 以内。
 * 配不上的保持原样（unavailable），不写 0：列表里没有不等于没扣费。
 */
import { prisma } from '../../../lib/db.js';
import { createLogger } from '../../../lib/logger.js';
import {
  isRelayRecord,
  readRelayJson,
  RelayProviderError,
} from '../../../infrastructure/relay-provider-client.js';
import { clientFetch } from '../../../platform/observability/fetch.js';
import { getLlmProviderRuntimeConfig } from '../../../platform/runtime-config.js';
import { relayIdentity } from '../providers/relay-usage.js';

const log = createLogger('generation');
const fetch = clientFetch('provider.surplus.call_cost', 'surplus');

const MINUTE_MS = 60 * 1000;
/** 没请求号的行 20 分钟后才会被成本任务放弃，别的写入方到这时也都写完了 */
const SETTLE_MS = 25 * MINUTE_MS;
/** 每轮回看这么久：10 分钟一轮，同一条调用约有 6 次机会 */
const LOOKBACK_MS = 90 * MINUTE_MS;
/** 账单时间是请求结束时间；被掐断的请求 Surplus 仍会跑完，多拉一段才看得到 */
const BILL_TAIL_MS = 10 * MINUTE_MS;
/** 判断账单是否已有主时多看一段更早的调用：窗口外派发、窗口内才结束的长回复 */
const KNOWN_MARGIN_MS = 30 * MINUTE_MS;
/** 账单开始时间 − 派发时间：实测中位 0.6s、99 分位 3s，夜间 Surplus 排队时更久 */
const MIN_OFFSET_MS = -500;
const MAX_OFFSET_MS = 12_000;
const TYPICAL_OFFSET_MS = 800;
const PAGE_SIZE = 200;
const MAX_PAGES = 40;
const PAGE_TIMEOUT_MS = 10_000;

export interface SurplusBill {
  requestId: string;
  model: string;
  /** 上游开始处理的时间 = 结束时间 − 上游耗时；没派到卖家的没有耗时，取结束时间 */
  startedAtMs: number;
  costMicro: number;
}

export interface OrphanCall {
  id: string;
  model: string;
  dispatchedAtMs: number;
}

export interface OrphanMatch {
  callId: string;
  bill: SurplusBill;
}

/** 纯函数：时间差最接近典型值的先配，一张账单、一条调用都只用一次 */
export function matchOrphanBills(calls: OrphanCall[], bills: SurplusBill[]): OrphanMatch[] {
  const callsByModel = new Map<string, OrphanCall[]>();
  for (const call of calls)
    callsByModel.set(call.model, [...(callsByModel.get(call.model) ?? []), call]);
  const pairs: Array<OrphanMatch & { distance: number }> = [];
  for (const bill of bills)
    for (const call of callsByModel.get(bill.model) ?? []) {
      const offset = bill.startedAtMs - call.dispatchedAtMs;
      if (offset >= MIN_OFFSET_MS && offset <= MAX_OFFSET_MS)
        pairs.push({ callId: call.id, bill, distance: Math.abs(offset - TYPICAL_OFFSET_MS) });
    }
  pairs.sort((a, b) => a.distance - b.distance);
  const usedCalls = new Set<string>();
  const usedBills = new Set<string>();
  const matches: OrphanMatch[] = [];
  for (const { callId, bill } of pairs) {
    if (usedCalls.has(callId) || usedBills.has(bill.requestId)) continue;
    usedCalls.add(callId);
    usedBills.add(bill.requestId);
    matches.push({ callId, bill });
  }
  return matches;
}

/** 字段不全、金额未定的账单丢弃（下一轮还会再看到） */
export function parseSurplusBill(raw: unknown): (SurplusBill & { endedAtMs: number }) | null {
  if (!isRelayRecord(raw)) return null;
  const requestId = relayIdentity(raw.request_id);
  const model = relayIdentity(raw.model);
  const endedAtMs = typeof raw.created_at === 'string' ? Date.parse(raw.created_at) : NaN;
  const costMicro = raw.buyer_cost_micro;
  if (!requestId || !model || !Number.isFinite(endedAtMs)) return null;
  if (typeof costMicro !== 'number' || !Number.isFinite(costMicro) || costMicro < 0) return null;
  const upstreamMs = raw.upstream_total_ms;
  return {
    requestId,
    model,
    costMicro,
    endedAtMs,
    startedAtMs:
      endedAtMs -
      (typeof upstreamMs === 'number' && Number.isFinite(upstreamMs) && upstreamMs > 0
        ? upstreamMs
        : 0),
  };
}

/** 从新到旧翻页，直到翻过 fromMs；接口必须带 to，翻页参数是 cursor */
async function fetchBills(
  fromMs: number,
  toMs: number
): Promise<{ bills: SurplusBill[]; pages: number; truncated: boolean }> {
  const { baseUrl, apiKey } = getLlmProviderRuntimeConfig('surplus');
  if (!apiKey) throw new RelayProviderError('missing_credentials');
  const bills: SurplusBill[] = [];
  let cursor: string | null = null;
  for (let page = 1; page <= MAX_PAGES; page++) {
    const query = new URLSearchParams({
      limit: String(PAGE_SIZE),
      to: new Date(toMs).toISOString(),
      ...(cursor ? { cursor } : {}),
    });
    const response = await fetch(`${baseUrl.replace(/\/+$/, '')}/requests?${query}`, {
      method: 'GET',
      headers: { Authorization: `Bearer ${apiKey}`, Accept: 'application/json' },
      signal: AbortSignal.timeout(PAGE_TIMEOUT_MS),
      redirect: 'error',
    });
    if (!response.ok) {
      await response.body?.cancel().catch(() => undefined);
      throw new RelayProviderError('upstream', response.status);
    }
    const body = await readRelayJson(response);
    if (!isRelayRecord(body) || !Array.isArray(body.items))
      throw new RelayProviderError('invalid_body');
    const parsed = body.items.map(parseSurplusBill).filter((bill) => bill !== null);
    bills.push(...parsed);
    cursor = typeof body.next_token === 'string' && body.next_token ? body.next_token : null;
    if (!cursor || parsed.some((bill) => bill.endedAtMs < fromMs))
      return { bills, pages: page, truncated: false };
  }
  return { bills, pages: MAX_PAGES, truncated: true };
}

interface CallRow {
  id: string;
  model: string | null;
  dispatched_at: Date;
  request_id: string | null;
  claimed_bill: string | null;
  orphan: boolean;
}

/**
 * 窗口前后派发的全部 Surplus 调用：有请求号 / 已认领的用来排除账单，没请求号也没金额的待配对。
 * 对话、面板、大世界卡各走一个 dispatched_at 部分索引（llm_calls_chat / panel / card_lanes_dispatched_idx，
 * 合起来是全部走 Surplus 的 lane，漏一个就会把它的账单配给别人）；
 * 合成一个条件会变成全表扫（12-10 生产实测 2.9s）。
 */
async function loadCalls(sinceMs: number): Promise<CallRow[]> {
  const since = new Date(sinceMs);
  return prisma.$queryRaw<CallRow[]>`
    SELECT id::text, model, dispatched_at, request_id,
      raw_usage #>> '{billing_detail,request_id}' AS claimed_bill,
      (request_id IS NULL AND cost_usd IS NULL
        AND (cost_source IS NULL OR cost_source = 'unavailable')) AS orphan
    FROM (
      SELECT * FROM ops.llm_calls
      WHERE lane IN ('chat', 'free_zone') AND provider = 'surplus' AND dispatched_at >= ${since}
      UNION ALL
      SELECT * FROM ops.llm_calls
      WHERE lane IN ('status_bar', 'memory_bar') AND provider = 'surplus' AND dispatched_at >= ${since}
      UNION ALL
      SELECT * FROM ops.llm_calls
      WHERE lane IN ('card_guide', 'card_look', 'card_mod') AND provider = 'surplus' AND dispatched_at >= ${since}
    ) calls`;
}

async function writeMatches(matches: OrphanMatch[]): Promise<number> {
  if (!matches.length) return 0;
  const ids = matches.map((match) => match.callId);
  const [written] = await prisma.$transaction([
    prisma.$executeRaw`
      UPDATE ops.llm_calls l SET cost_usd = u.micro::numeric / 1000000, cost_source = 'surplus_matched',
        raw_usage = jsonb_set(
          CASE WHEN jsonb_typeof(l.raw_usage) = 'object' THEN l.raw_usage ELSE '{}'::jsonb END,
          '{billing_detail}',
          jsonb_build_object('match', 'dispatch_time', 'request_id', u.bill)),
        updated_at = now()
      FROM unnest(${ids}::uuid[], ${matches.map(({ bill }) => bill.requestId)}::text[],
        ${matches.map(({ bill }) => String(bill.costMicro))}::text[]) AS u(id, bill, micro)
      WHERE l.id = u.id AND l.provider = 'surplus' AND l.request_id IS NULL AND l.cost_usd IS NULL
        AND (l.cost_source IS NULL OR l.cost_source = 'unavailable')`,
    prisma.$executeRaw`
      UPDATE ops.llm_cost_jobs SET status = 'complete', updated_at = now()
      WHERE call_id = ANY(${ids}::uuid[]) AND kind = 'call_cost'
        AND status IN ('pending', 'unavailable')`,
  ]);
  return written;
}

export async function settleSurplusOrphanCosts(now = Date.now()): Promise<void> {
  const started = performance.now();
  const fromMs = now - LOOKBACK_MS;
  const untilMs = now - SETTLE_MS;
  const rows = await loadCalls(fromMs - KNOWN_MARGIN_MS);
  const orphans = rows.flatMap((row) => {
    const dispatchedAtMs = row.dispatched_at.getTime();
    return row.orphan && row.model && dispatchedAtMs >= fromMs && dispatchedAtMs <= untilMs
      ? [{ id: row.id, model: row.model, dispatchedAtMs }]
      : [];
  });
  if (!orphans.length) return;
  const { bills, pages, truncated } = await fetchBills(fromMs, untilMs + BILL_TAIL_MS);
  const owned = new Set(rows.flatMap((row) => [row.request_id, row.claimed_bill]));
  // 开始时间晚于 untilMs 的账单可能属于还没到结算时间的调用，留给下一轮
  const unowned = bills.filter(
    (bill) =>
      !owned.has(bill.requestId) && bill.startedAtMs >= fromMs && bill.startedAtMs <= untilMs
  );
  const matches = matchOrphanBills(orphans, unowned);
  const written = await writeMatches(matches);
  log.biz.info(
    {
      event: 'llm.surplus_orphan_costs_done',
      orphan_calls: orphans.length,
      unowned_bills: unowned.length,
      matched: matches.length,
      written,
      pages,
      truncated,
      duration_ms: Math.round(performance.now() - started),
    },
    'Surplus 无请求号调用对账完成'
  );
}

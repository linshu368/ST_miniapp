/**
 * apipaths 调用成本对账。apipaths 没有管理账号，按请求号逐条查（relay-invoices.ts）用不了；
 * 推理 key 自己的 `/api/log/token` 只返回这把 key 最近 1000 条日志、不认分页和过滤参数，
 * 所以每轮把每把 key 的日志整批拉下来，按 request_id 精确匹配待补的调用（不按时间/模型猜）。
 *
 * 口径（用户 12-09 定）：日志里的扣费（quota，可能为 0）就是成本；日志已覆盖到但没有扣费记录的
 * （失败、出字前取消）以及没拿到请求号的记 0；拿不到的（日志窗口外、24 小时后）记 unavailable，历史不估算。
 */
import { LlmKeySlotSchema, type LlmKeySlot } from '@miniapp/shared';
import { prisma } from '../../../lib/db.js';
import { createLogger } from '../../../lib/logger.js';
import {
  isRelayRecord,
  relayGet,
  RelayProviderError,
} from '../../../infrastructure/relay-provider-client.js';
import {
  readRelayProviderPolicy,
  relayConversion,
} from '../../../platform/relay-provider-policy.js';
import { getLlmProviderRuntimeConfig } from '../../../platform/runtime-config.js';
import { relayAccountRef } from '../providers/relay-call-ledger.js';
import { relayIdentity, relayTokenCount } from '../providers/relay-usage.js';

const log = createLogger('generation');
const LOOKUP_UNTIL_MS = 24 * 60 * 60 * 1000;
/** 平台在请求结束时才写日志；影子续跑最长 60s，长回复一两分钟，15 分钟后还没有记录就算没扣费 */
const SETTLE_MS = 15 * 60 * 1000;
/** 我方派发时间与平台日志时间可能有几秒偏差，判「窗口内没有记录」时留余量 */
const CLOCK_MARGIN_MS = 120 * 1000;
const LOG_PAGE_SIZE = 1000;

export interface ApipathsLogEntry {
  requestId: string;
  /** 2 = 扣费记录，5 = 错误记录 */
  type: number;
  quota: number | null;
  model: string;
  createdAtMs: number;
  promptTokens: number | null;
  completionTokens: number | null;
}

export interface KeyLog {
  entries: ApipathsLogEntry[];
  /** 日志能证明「没扣费」的起点；条数没满 1000 时这把 key 的全部历史都在里面 */
  coversFromMs: number;
}

export interface UnsettledCall {
  id: string;
  requestId: string | null;
  model: string;
  dispatchedAtMs: number;
  accountRef: string | null;
}

export type CostVerdict =
  | { kind: 'charge'; quota: number; promptTokens: number | null; completionTokens: number | null }
  | { kind: 'no_charge' }
  | { kind: 'wait' | 'uncovered' | 'ambiguous' };

/**
 * 纯函数：一条待补调用按平台日志怎么定。`logs` 里每把已配置的 key 一项，拉失败的为 null
 * （此时已命中的照写，但不能断言「没扣费」）。
 */
export function judgeApipathsCall(
  call: UnsettledCall,
  byRequestId: ReadonlyMap<string, ApipathsLogEntry[]>,
  logs: ReadonlyArray<KeyLog | null>,
  input: { now: number; accountRef: string }
): CostVerdict {
  // 别的环境/账号写的行不归这里结算，留到过期
  if (call.accountRef !== input.accountRef) return { kind: 'uncovered' };
  if (call.requestId) {
    const invoices = (byRequestId.get(call.requestId) ?? []).filter((entry) => entry.type === 2);
    if (invoices.length > 1) return { kind: 'ambiguous' };
    const invoice = invoices[0];
    if (invoice) {
      if (invoice.model !== call.model || invoice.quota === null) return { kind: 'ambiguous' };
      return {
        kind: 'charge',
        quota: invoice.quota,
        promptTokens: invoice.promptTokens,
        completionTokens: invoice.completionTokens,
      };
    }
  }
  if (input.now - call.dispatchedAtMs < SETTLE_MS) return { kind: 'wait' };
  // 没请求号 = 没收到响应头；apipaths 出字后才回响应头，出字前取消平台不扣费
  if (!call.requestId) return { kind: 'no_charge' };
  // 不知道这次用的哪把 key，所以每把 key 的日志都得拉到、且都覆盖到派发时间，才能说没扣费
  const covered =
    logs.length > 0 &&
    logs.every(
      (keyLog) => keyLog !== null && call.dispatchedAtMs >= keyLog.coversFromMs + CLOCK_MARGIN_MS
    );
  return covered ? { kind: 'no_charge' } : { kind: 'uncovered' };
}

function toEntry(raw: unknown): ApipathsLogEntry | null {
  if (!isRelayRecord(raw)) return null;
  const requestId = relayIdentity(raw.request_id);
  const model = relayIdentity(raw.model_name);
  const createdAt = raw.created_at;
  if (!requestId || !model || typeof raw.type !== 'number' || typeof createdAt !== 'number')
    return null;
  const quota =
    typeof raw.quota === 'number' && Number.isFinite(raw.quota) && raw.quota >= 0
      ? raw.quota
      : null;
  return {
    requestId,
    type: raw.type,
    quota,
    model,
    createdAtMs: createdAt * 1000,
    promptTokens: relayTokenCount(raw.prompt_tokens),
    completionTokens: relayTokenCount(raw.completion_tokens),
  };
}

async function fetchKeyLog(slot: LlmKeySlot): Promise<KeyLog> {
  const call = getLlmProviderRuntimeConfig('apipaths', slot);
  const raw = await relayGet({
    provider: 'apipaths',
    url: `${call.baseUrl.replace(/\/v1$/, '')}/api/log/token`,
    headers: { Authorization: `Bearer ${call.apiKey}` },
    operation: 'generation.call_cost_lookup',
    // 实测 1000 条约 0.93 MiB、10–14s；不重试，下一轮自然重试
    timeoutMs: 30_000,
    attempts: 1,
    maxBytes: 4 * 1_048_576,
  });
  if (!isRelayRecord(raw) || raw.success !== true || !Array.isArray(raw.data))
    throw new RelayProviderError('invalid_body');
  const entries = raw.data
    .map(toEntry)
    .filter((entry): entry is ApipathsLogEntry => entry !== null);
  const coversFromMs =
    raw.data.length < LOG_PAGE_SIZE
      ? 0
      : Math.min(...entries.map((entry) => entry.createdAtMs), Number.POSITIVE_INFINITY);
  return { entries, coversFromMs };
}

async function expireStale(now: number): Promise<number> {
  const rows = await prisma.$queryRaw<Array<{ id: string }>>`
    WITH expired AS (
      UPDATE ops.llm_calls SET cost_source = 'unavailable', updated_at = now()
      WHERE provider = 'apipaths' AND cost_source IS NULL AND dispatched_at < ${new Date(now - LOOKUP_UNTIL_MS)}
      RETURNING id
    ), jobs AS (
      UPDATE ops.llm_cost_jobs j SET status = 'unavailable', updated_at = now()
      FROM expired e WHERE j.call_id = e.id AND j.kind = 'call_cost' AND j.status = 'pending'
    ) SELECT id::text FROM expired`;
  return rows.length;
}

async function loadUnsettled(now: number): Promise<UnsettledCall[]> {
  const rows = await prisma.$queryRaw<
    Array<{
      id: string;
      request_id: string | null;
      model: string;
      dispatched_at: Date;
      provider_account_ref: string | null;
    }>
  >`
    SELECT id::text, request_id, model, dispatched_at, provider_account_ref FROM ops.llm_calls
    WHERE provider = 'apipaths' AND cost_source IS NULL
      AND dispatched_at >= ${new Date(now - LOOKUP_UNTIL_MS)}`;
  return rows.map((row) => ({
    id: row.id,
    requestId: row.request_id,
    model: row.model,
    dispatchedAtMs: row.dispatched_at.getTime(),
    accountRef: row.provider_account_ref,
  }));
}

interface Settlement {
  id: string;
  /** 匹配到账单时写 upstream_log_id（平台日志 id 是位置序号，账单身份只有 request_id） */
  invoiceId: string | null;
  quota: number;
  promptTokens: number | null;
  completionTokens: number | null;
  match: 'matched' | 'no_charge';
}

const tokenText = (value: number | null) => (value === null ? '' : String(value));

async function writeSettlements(
  items: Settlement[],
  rate: number,
  conversionVersion: string | null
): Promise<void> {
  if (!items.length) return;
  const ids = items.map((item) => item.id);
  await prisma.$transaction([
    prisma.$executeRaw`
      UPDATE ops.llm_calls l SET upstream_log_id = NULLIF(u.invoice, ''), cost_native_amount = u.quota::numeric, cost_native_unit = 'quota',
        cost_usd_per_native_unit = ${rate}::numeric, cost_usd = u.quota::numeric * ${rate}::numeric,
        cost_source = 'relay_invoice',
        prompt_tokens = COALESCE(l.prompt_tokens, NULLIF(u.prompt, '')::bigint),
        completion_tokens = COALESCE(l.completion_tokens, NULLIF(u.completion, '')::bigint),
        raw_usage = jsonb_set(COALESCE(l.raw_usage, '{}'::jsonb), '{billing_detail}',
          jsonb_build_object('match', u.match, 'quota', u.quota::numeric, 'conversion_version', ${conversionVersion}::text)),
        updated_at = now()
      FROM unnest(${ids}::uuid[], ${items.map((item) => item.invoiceId ?? '')}::text[],
        ${items.map((item) => String(item.quota))}::text[],
        ${items.map((item) => tokenText(item.promptTokens))}::text[],
        ${items.map((item) => tokenText(item.completionTokens))}::text[],
        ${items.map((item) => item.match)}::text[]) AS u(id, invoice, quota, prompt, completion, match)
      WHERE l.id = u.id AND l.provider = 'apipaths' AND l.cost_source IS NULL
        -- 同一张账单已被别的行认领就不再认领（唯一索引兜底，避免整批失败）
        AND (u.invoice = '' OR NOT EXISTS (SELECT 1 FROM ops.llm_calls o WHERE o.provider = 'apipaths'
          AND o.provider_account_ref = l.provider_account_ref AND o.upstream_log_id = u.invoice))`,
    prisma.$executeRaw`
      UPDATE ops.llm_cost_jobs SET status = 'complete', lease_token = NULL, lease_until = NULL, updated_at = now()
      WHERE call_id = ANY(${ids}::uuid[]) AND kind = 'call_cost' AND status = 'pending'`,
  ]);
}

async function fetchConfiguredLogs(): Promise<Array<KeyLog | null>> {
  const slots = LlmKeySlotSchema.options.filter(
    (slot) => getLlmProviderRuntimeConfig('apipaths', slot).apiKey !== ''
  );
  return Promise.all(
    slots.map((slot) =>
      fetchKeyLog(slot).catch((err: unknown) => {
        log.sys.warn(
          {
            event: 'llm.apipaths_call_costs_failed',
            key_slot: slot,
            error_code: err instanceof RelayProviderError ? err.code : 'upstream',
            http_status: err instanceof RelayProviderError ? err.httpStatus : undefined,
            err,
          },
          'apipaths 日志拉取失败；本轮只写已命中的，不判没扣费'
        );
        return null;
      })
    )
  );
}

export async function settleApipathsCallCosts(now = Date.now()): Promise<void> {
  const started = performance.now();
  const policy = await readRelayProviderPolicy('apipaths');
  const rate = relayConversion(policy).usdPerQuota;
  if (rate === null) {
    // 没有换算就写不出美元成本；宁可留着待补，也不写出「已知但为 0」
    log.sys.warn(
      { event: 'llm.apipaths_call_costs_skipped', reason: 'conversion_unpublished' },
      'apipaths 换算未发布，成本对账跳过'
    );
    return;
  }
  const expired = await expireStale(now);
  const calls = await loadUnsettled(now);
  const counts = { matched: 0, no_charge: 0, wait: 0, uncovered: 0, ambiguous: 0 };
  let logs: Array<KeyLog | null> = [];
  if (calls.length) {
    logs = await fetchConfiguredLogs();
    const byRequestId = new Map<string, ApipathsLogEntry[]>();
    for (const entry of logs.flatMap((keyLog) => keyLog?.entries ?? []))
      byRequestId.set(entry.requestId, [...(byRequestId.get(entry.requestId) ?? []), entry]);
    const settlements: Settlement[] = [];
    const accountRef = relayAccountRef('apipaths');
    const claimed = new Set<string>();
    for (const call of calls) {
      const verdict = judgeApipathsCall(call, byRequestId, logs, { now, accountRef });
      // 一张账单只能记到一行；同号的第二行起不认领（记录异常），24h 后过期
      if (verdict.kind === 'charge' && call.requestId && !claimed.has(call.requestId)) {
        claimed.add(call.requestId);
        counts.matched++;
        settlements.push({
          id: call.id,
          invoiceId: call.requestId,
          quota: verdict.quota,
          promptTokens: verdict.promptTokens,
          completionTokens: verdict.completionTokens,
          match: 'matched',
        });
      } else if (verdict.kind === 'charge') {
        counts.ambiguous++;
      } else if (verdict.kind === 'no_charge') {
        counts.no_charge++;
        settlements.push({
          id: call.id,
          invoiceId: null,
          quota: 0,
          promptTokens: null,
          completionTokens: null,
          match: 'no_charge',
        });
      } else counts[verdict.kind]++;
    }
    await writeSettlements(settlements, rate, policy.conversion_version);
  }
  log.biz.info(
    {
      event: 'llm.apipaths_call_costs_done',
      unsettled: calls.length,
      matched: counts.matched,
      no_charge: counts.no_charge,
      waiting: counts.wait,
      uncovered: counts.uncovered,
      ambiguous: counts.ambiguous,
      expired,
      slots_ok: logs.filter((keyLog) => keyLog !== null).length,
      slots_failed: logs.filter((keyLog) => keyLog === null).length,
      duration_ms: Math.round(performance.now() - started),
    },
    'apipaths 调用成本对账完成'
  );
}

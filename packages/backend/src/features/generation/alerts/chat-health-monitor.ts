/**
 * 文本对话模型的稳定性与成本巡检：每 4 小时看一次过去 24 小时，有异常就发飞书卡，没有就不发。
 *
 * 和余额告警不同，这里不是「越线发一次、恢复发一次」：持续异常每次检查都要再发（用户 2026-12-31 定）。
 * 公共告警只在状态变化时出卡，所以每次检查先静默发一条 healthy 把上一次的事故关掉，再对异常发 firing。
 * 两条的时间都取自检查点而不是当前时刻，进程重启后重跑同一个检查点会被公共层判为重复，不会多发。
 */
import { randomUUID } from 'node:crypto';
import type { AlertEvaluation } from '@miniapp/shared';
import { prisma } from '../../../lib/db.js';
import type { Logger } from '../../../lib/logger.js';
import { config } from '../../../platform/config.js';
import { fetchModelCatalogSnapshot } from '../../../platform/model-tiers.js';
import { clientFetch } from '../../../platform/observability/fetch.js';
import type { AlertPublisher } from '../../alerting/publisher.js';
import { getFreeZoneSnapshot } from '../../free-zone/snapshot.js';
import {
  buildCostTargets,
  evaluateCost,
  evaluateStability,
  type ChatCostRow,
  type ChatHealthRule,
  type ChatLane,
  type ChatTurnCount,
} from './chat-health-rules.js';

const fetch = clientFetch('grafana.metrics_query', 'grafana');

/** 检查点对齐北京时间 0/4/8/12/16/20 点（与 UTC 的 4 小时整点重合）。 */
const CHECK_INTERVAL_MS = 4 * 60 * 60 * 1000;
/** 整点后等指标上报和成本汇总落地再查。 */
const SETTLE_MS = 5 * 60 * 1000;
const WINDOW_MS = 24 * 60 * 60 * 1000;
/** 成本要 10–30 分钟才补齐，和成本看板一样不看最近 30 分钟，否则会被当成 0 拉低均值。 */
const COST_LAG_MS = 30 * 60 * 1000;
const QUERY_TIMEOUT_MS = 20_000;

type Loaded<T> = { kind: 'ok'; data: T } | { kind: 'skipped'; reason: string };
type Publisher = Pick<AlertPublisher, 'publish'>;

export interface ChatHealthDeps {
  loadTurnCounts(at: Date): Promise<Loaded<ChatTurnCount[]>>;
  loadCostRule(at: Date): Promise<ChatHealthRule>;
}

/**
 * 与看板 st-chat-success 同口径：只看在架模型；计数用 anchored，再补上窗口内才出现的新序列，
 * 普通 increase 会外推，进程重启后还会少算（docs/grafana 的计数写法同理）。
 */
export function turnCountsQuery(): string {
  const series = 'st_chat_turns_total{deployment_environment_name="production"}';
  const zero = `last_over_time(${series}[24h]) * 0`;
  return (
    'sum by (lane, platform, model, outcome, primary_outcome, reason) (' +
    `((increase(${series}[24h] anchored) or ${zero})` +
    ` + ((first_over_time(${series}[24h]) unless ${series} offset 24h) or ${zero}))` +
    ' and on (platform, model, lane) group by (platform, model, lane)' +
    ' (st_chat_model_listed{deployment_environment_name="production"}))'
  );
}

function isLane(value: unknown): value is ChatLane {
  return value === 'chat' || value === 'free_zone';
}

export function parseTurnCounts(body: unknown): ChatTurnCount[] {
  const result = (body as { data?: { result?: unknown } } | null)?.data?.result;
  if (!Array.isArray(result)) throw new Error('grafana query returned an unexpected body');
  return result.flatMap((item: { metric?: Record<string, string>; value?: [number, string] }) => {
    const metric = item.metric ?? {};
    const calls = Number(item.value?.[1]);
    if (!isLane(metric.lane) || !Number.isFinite(calls)) return [];
    return [
      {
        lane: metric.lane,
        platform: metric.platform ?? 'unknown',
        model: metric.model ?? 'unknown',
        outcome: metric.outcome ?? '',
        primaryOutcome: metric.primary_outcome ?? '',
        reason: metric.reason ?? '',
        calls,
      },
    ];
  });
}

/** 首发结局和拒答分类只进了指标，库里没有，所以失败率只能查 Grafana。 */
export async function loadTurnCounts(
  at: Date,
  options: { url?: string; token?: string; fetchImpl?: typeof globalThis.fetch } = {}
): Promise<Loaded<ChatTurnCount[]>> {
  const url = options.url ?? config.grafanaMetrics.url;
  const token = options.token ?? config.grafanaMetrics.token;
  if (!url || !token) return { kind: 'skipped', reason: 'missing_grafana_credentials' };
  const response = await (options.fetchImpl ?? fetch)(`${url.replace(/\/+$/, '')}/api/v1/query`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${token}` },
    body: new URLSearchParams({ query: turnCountsQuery(), time: String(at.getTime() / 1000) }),
    signal: AbortSignal.timeout(QUERY_TIMEOUT_MS),
  });
  if (!response.ok) throw new Error(`grafana query failed with status ${response.status}`);
  const counts = parseTurnCounts(await response.json());
  // 24 小时一条都没有只可能是采集断了，不能当成一切正常
  if (counts.length === 0) throw new Error('grafana query returned no chat turns');
  return { kind: 'ok', data: counts };
}

type CostDbRow = {
  lane: string;
  platform: string;
  model_id: string;
  calls: number;
  cost_per_thousand_usd: number;
};

export async function loadCostRows(at: Date): Promise<ChatCostRow[]> {
  const from = new Date(at.getTime() - WINDOW_MS);
  const to = new Date(at.getTime() - COST_LAG_MS);
  const rows = await prisma.$queryRaw<CostDbRow[]>`
    SELECT lane, platform, model_id, count(*)::int AS calls,
           (1000 * avg(total_cost_usd))::float8 AS cost_per_thousand_usd
      FROM analytics.chat_turn_costs
     WHERE turn_at >= ${from} AND turn_at < ${to}
     GROUP BY lane, platform, model_id`;
  return rows.flatMap((row) =>
    isLane(row.lane)
      ? [
          {
            lane: row.lane,
            platform: row.platform,
            modelId: row.model_id,
            calls: row.calls,
            costPerThousandUsd: row.cost_per_thousand_usd,
          },
        ]
      : []
  );
}

async function loadCostRule(at: Date): Promise<ChatHealthRule> {
  const [rows, { catalog, version }, freeZone] = await Promise.all([
    loadCostRows(at),
    fetchModelCatalogSnapshot(),
    getFreeZoneSnapshot(),
  ]);
  if (rows.length === 0) throw new Error('chat cost rollup has no rows');
  // version 0 是读不到线上目录时的内置兜底目录，拿它判会漏掉所有模型、误报正常
  if (version === 0 || !freeZone) throw new Error('model catalog snapshot unavailable');
  return evaluateCost(rows, buildCostTargets(catalog, freeZone.listed));
}

function buildEvaluation(
  rule: ChatHealthRule,
  checkpoint: Date,
  state: 'healthy' | 'firing'
): AlertEvaluation {
  const checkpointMs = checkpoint.getTime();
  return {
    schema_version: 1,
    evaluation_id: randomUUID(),
    producer_run_id: randomUUID(),
    domain: 'generation',
    service: 'llm_generation',
    environment: 'production',
    rule_id: rule.id,
    rule_version: '1',
    rule_group: rule.id,
    // 含 ":generation:"，delivery-worker 才不会按支付域规则压掉 P1
    fingerprint: `production:generation:${rule.id}`,
    state,
    severity: 'P1',
    location: { kind: 'application', component: 'chat' },
    confidence: 'confirmed',
    // 同一检查点内 firing 要比 healthy 晚一点，公共层才认它是更新的一条
    observed_at: new Date(checkpointMs + (state === 'firing' ? 1 : 0)).toISOString(),
    window_started_at: new Date(checkpointMs - WINDOW_MS).toISOString(),
    window_ended_at: checkpoint.toISOString(),
    title: `P1 ${rule.title}`,
    summary: rule.summary ?? '近 24 小时未发现异常',
    metrics: [],
    samples: [],
  };
}

export class ChatHealthMonitor {
  /** 每项检查各记各的：Grafana 查不通时不影响成本告警，也不会把成本重查一遍。 */
  private readonly doneAt = new Map<'stability' | 'cost', number>();

  constructor(
    private readonly publisher: Publisher,
    private readonly log: Pick<Logger, 'biz' | 'sys'>,
    private readonly deps: ChatHealthDeps = { loadTurnCounts, loadCostRule },
    private readonly enabled = config.nodeEnv === 'production'
  ) {}

  /** 每轮监控都会调；没到新的检查点就直接返回。失败的检查下一轮重试，不当成正常。 */
  async runOnce(now = new Date()): Promise<'success' | 'partial'> {
    if (!this.enabled) return 'success';
    const slot = Math.floor((now.getTime() - SETTLE_MS) / CHECK_INTERVAL_MS) * CHECK_INTERVAL_MS;
    const checkpoint = new Date(slot);
    const stability = await this.check('stability', checkpoint, async () => {
      const counts = await this.deps.loadTurnCounts(checkpoint);
      return counts.kind === 'ok' ? { kind: 'ok', data: evaluateStability(counts.data) } : counts;
    });
    const cost = await this.check('cost', checkpoint, async () => ({
      kind: 'ok',
      data: [await this.deps.loadCostRule(checkpoint)],
    }));
    return stability && cost ? 'success' : 'partial';
  }

  private async check(
    name: 'stability' | 'cost',
    checkpoint: Date,
    load: () => Promise<Loaded<ChatHealthRule[]>>
  ): Promise<boolean> {
    if (this.doneAt.get(name) === checkpoint.getTime()) return true;
    try {
      const loaded = await load();
      if (loaded.kind === 'skipped') {
        this.log.sys.warn(
          { event: 'chat.health_monitor.skipped', check: name, reason: loaded.reason },
          '文本对话模型巡检缺少配置，本次跳过'
        );
      } else {
        for (const rule of loaded.data) await this.publish(rule, checkpoint);
        this.log.biz.info(
          {
            event: 'chat.health_monitor.checked',
            check: name,
            checkpoint: checkpoint.toISOString(),
            abnormal_rules: loaded.data.filter((rule) => rule.summary).map((rule) => rule.id),
          },
          '文本对话模型巡检完成'
        );
      }
      this.doneAt.set(name, checkpoint.getTime());
      return true;
    } catch (err) {
      this.log.sys.error(
        { event: 'chat.health_monitor.failed', check: name, err },
        '文本对话模型巡检失败，下一轮重试'
      );
      return false;
    }
  }

  private async publish(rule: ChatHealthRule, checkpoint: Date): Promise<void> {
    const results = [
      await this.publisher.publish(buildEvaluation(rule, checkpoint, 'healthy'), { notify: false }),
    ];
    if (rule.summary)
      results.push(await this.publisher.publish(buildEvaluation(rule, checkpoint, 'firing')));
    for (const result of results)
      if (result.kind === 'failed') throw new Error(`alert publish failed: ${result.reason}`);
  }
}

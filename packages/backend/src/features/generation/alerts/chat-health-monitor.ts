/**
 * 文本对话模型的稳定性与成本巡检：每 4 小时看一次过去 24 小时，有异常就发飞书卡，没有就不发。
 *
 * 和余额告警不同，这里不是「越线发一次、恢复发一次」：持续异常每次检查都要再发（用户 2026-12-31 定）。
 * 一次检查查出多少问题都合成一张卡（用户定，避免刷屏）。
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
  buildCard,
  buildCostTargets,
  evaluateCost,
  evaluateStability,
  type ChatCostRow,
  type ChatHealthProblem,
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
/** 有一项一直查不出来时最多等这么久，再用查到的部分发卡，不让一边的故障拖住另一边的告警。 */
const RETRY_WINDOW_MS = 30 * 60 * 1000;

/**
 * 只有生产发告警。后端镜像默认 NODE_ENV=production，没单独设变量的 PR / 临时环境也会带着它，
 * 所以必须再认 Railway 注入的环境名；本地和其他环境都没有这个值。
 */
export function isProductionDeployment(env: NodeJS.ProcessEnv = process.env): boolean {
  return env.NODE_ENV === 'production' && env.RAILWAY_ENVIRONMENT_NAME === 'production';
}

type Loaded<T> = { kind: 'ok'; data: T } | { kind: 'skipped'; reason: string };
type Publisher = Pick<AlertPublisher, 'publish'>;

export interface ChatHealthDeps {
  loadTurnCounts(at: Date): Promise<Loaded<ChatTurnCount[]>>;
  loadCostProblems(at: Date): Promise<ChatHealthProblem[]>;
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

export async function loadCostProblems(at: Date): Promise<ChatHealthProblem[]> {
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
  card: { title: string; summary: string } | null,
  checkpointMs: number
): AlertEvaluation {
  return {
    schema_version: 1,
    evaluation_id: randomUUID(),
    producer_run_id: randomUUID(),
    domain: 'generation',
    service: 'llm_generation',
    environment: 'production',
    rule_id: 'chat-health',
    rule_version: '1',
    rule_group: 'chat-health',
    // 含 ":generation:"，delivery-worker 才不会按支付域规则压掉 P1
    fingerprint: 'production:generation:chat_health',
    state: card ? 'firing' : 'healthy',
    severity: 'P1',
    location: { kind: 'application', component: 'chat' },
    confidence: 'confirmed',
    // 同一检查点内 firing 要比 healthy 晚一点，公共层才认它是更新的一条
    observed_at: new Date(checkpointMs + (card ? 1 : 0)).toISOString(),
    window_started_at: new Date(checkpointMs - WINDOW_MS).toISOString(),
    window_ended_at: new Date(checkpointMs).toISOString(),
    title: `P1 ${card?.title ?? '文本对话模型巡检'}`,
    summary: card?.summary ?? '近 24 小时未发现异常',
    metrics: [],
    samples: [],
  };
}

interface Round {
  checkpointMs: number;
  retryUntilMs: number;
  /** 没有值 = 还没查到；'unavailable' = 缺配置，重试也没用。 */
  stability?: ChatHealthProblem[] | 'unavailable';
  cost?: ChatHealthProblem[];
  done: boolean;
}

export class ChatHealthMonitor {
  private round: Round | null = null;

  constructor(
    private readonly publisher: Publisher,
    private readonly log: Pick<Logger, 'biz' | 'sys'>,
    private readonly deps: ChatHealthDeps = { loadTurnCounts, loadCostProblems },
    private readonly enabled = isProductionDeployment()
  ) {}

  /** 每轮监控都会调；没到新的检查点就直接返回。查询失败下一轮重试，不当成正常。 */
  async runOnce(now = new Date()): Promise<'success' | 'partial'> {
    if (!this.enabled) return 'success';
    const checkpointMs =
      Math.floor((now.getTime() - SETTLE_MS) / CHECK_INTERVAL_MS) * CHECK_INTERVAL_MS;
    if (this.round?.checkpointMs !== checkpointMs)
      this.round = { checkpointMs, retryUntilMs: now.getTime() + RETRY_WINDOW_MS, done: false };
    const round = this.round;
    if (round.done) return 'success';

    const checkpoint = new Date(checkpointMs);
    round.stability ??= await this.attempt('stability', () => this.loadStability(checkpoint));
    round.cost ??= await this.attempt('cost', () => this.deps.loadCostProblems(checkpoint));
    const complete = round.stability !== undefined && round.cost !== undefined;
    if (!complete && now.getTime() < round.retryUntilMs) return 'partial';

    const published = await this.attempt('publish', () => this.publish(round));
    round.done = published === true;
    return complete && round.done ? 'success' : 'partial';
  }

  private async loadStability(checkpoint: Date): Promise<ChatHealthProblem[] | 'unavailable'> {
    const counts = await this.deps.loadTurnCounts(checkpoint);
    if (counts.kind === 'ok') return evaluateStability(counts.data);
    this.log.sys.warn(
      { event: 'chat.health_monitor.skipped', reason: counts.reason },
      '文本对话模型巡检缺少 Grafana 查询配置，本次不看失败率和成功率'
    );
    return 'unavailable';
  }

  private async attempt<T>(step: string, run: () => Promise<T>): Promise<T | undefined> {
    try {
      return await run();
    } catch (err) {
      this.log.sys.error(
        { event: 'chat.health_monitor.failed', step, err },
        '文本对话模型巡检有一步失败'
      );
      return undefined;
    }
  }

  private async publish({ checkpointMs, stability, cost }: Round): Promise<true> {
    const problems = [...(Array.isArray(stability) ? stability : []), ...(cost ?? [])];
    const missing = [
      ...(Array.isArray(stability) ? [] : ['用户成功率', '首发失败率']),
      ...(cost ? [] : ['成本']),
    ];
    const card = buildCard(problems, missing);
    await this.send(buildEvaluation(null, checkpointMs), false);
    if (card) await this.send(buildEvaluation(card, checkpointMs), true);
    this.log.biz.info(
      {
        event: 'chat.health_monitor.checked',
        checkpoint: new Date(checkpointMs).toISOString(),
        problems: problems.map(({ title }) => title),
        missing,
      },
      '文本对话模型巡检完成'
    );
    return true;
  }

  private async send(evaluation: AlertEvaluation, notify: boolean): Promise<void> {
    const result = await this.publisher.publish(evaluation, { notify });
    if (result.kind === 'failed') throw new Error(`alert publish failed: ${result.reason}`);
  }
}

/**
 * OpenRouter 余额预警任务：每 5 分钟查一次账户余额，余额 ≤ 阈值时发 P0 飞书告警，回升后发恢复。
 *
 * 与 provider-alerts.ts 的区别：那里是请求收到 402 之后才触发（用户已经受影响），这里是主动预警。
 * 两条告警 fingerprint 不同、互不影响。
 *
 * 事故状态不放进程内：每轮都按当前余额发布 firing / healthy，由 ops.alert_incidents 的行锁与
 * 状态机决定要不要真正出卡片——持续低于阈值只刷新事故行，不重复发；多副本同时跑也只会出一张。
 */
import { randomUUID } from 'node:crypto';
import type { AlertEvaluation } from '@miniapp/shared';
import { observeBackgroundRun } from '../../../lib/background-observability.js';
import { createLogger, type Logger } from '../../../lib/logger.js';
import { config } from '../../../platform/config.js';
import { runObservedJob } from '../../../platform/observability/jobs.js';
import { AlertPublisher, type AlertPublishResult } from '../../alerting/publisher.js';
import { PrismaAlertPersistence } from '../../alerting/repository.js';
import {
  fetchOpenRouterBalance,
  type OpenRouterBalanceResult,
} from '../providers/openrouter-credits.js';

const JOB = 'openrouter_balance_alert';
/** 余额 ≤ 该值（含等于）即告警。本次按产品决定硬编码，不做后台配置。 */
export const BALANCE_ALERT_THRESHOLD_USD = 20;
/** 5 分钟而非 10 分钟：高峰期每小时消耗可达 $1 以上，间隔越长，预警越接近耗尽时刻。 */
const INTERVAL_MS = 5 * 60 * 1000;
const STARTUP_DELAY_MS = 30 * 1000;

let timer: NodeJS.Timeout | null = null;
let startupTimer: NodeJS.Timeout | null = null;
let running = false;

export interface BalanceAlertDeps {
  fetchBalance(): Promise<OpenRouterBalanceResult>;
  publisher: {
    publish(input: unknown, options?: { notify?: boolean }): Promise<AlertPublishResult>;
  };
  log: Pick<Logger, 'biz' | 'sys'>;
  now(): number;
  environment(): AlertEvaluation['environment'];
}

function currentEnvironment(): AlertEvaluation['environment'] {
  const env = config.nodeEnv;
  return env === 'production' || env === 'test' || env === 'preview' ? env : 'development';
}

const defaultLog = createLogger('llm-balance-alert');
const defaultDeps: BalanceAlertDeps = {
  fetchBalance: () => fetchOpenRouterBalance(),
  publisher: new AlertPublisher(new PrismaAlertPersistence(), defaultLog),
  log: defaultLog,
  now: () => Date.now(),
  environment: currentEnvironment,
};

const usd = (value: number) => value.toFixed(2);

export function createBalanceEvaluation(input: {
  balanceUsd: number;
  now: Date;
  environment: AlertEvaluation['environment'];
}): AlertEvaluation {
  const firing = input.balanceUsd <= BALANCE_ALERT_THRESHOLD_USD;
  const at = input.now.toISOString();
  return {
    schema_version: 1,
    evaluation_id: randomUUID(),
    producer_run_id: randomUUID(),
    domain: 'generation',
    service: 'llm_generation',
    environment: input.environment,
    rule_id: 'provider-balance-low',
    rule_version: '1',
    rule_group: 'provider-balance-low',
    // 含 ":generation:"，delivery-worker 不会抑制恢复卡片；与 402 的 quota_exhausted 指纹不同。
    fingerprint: `${input.environment}:generation:openrouter:balance_low`,
    state: firing ? 'firing' : 'healthy',
    severity: 'P0',
    location: { kind: 'dependency', component: 'openrouter' },
    confidence: 'confirmed',
    observed_at: at,
    window_started_at: at,
    window_ended_at: at,
    title: 'P0 openrouter 账户余额不足',
    summary: firing
      ? `openrouter 账户余额 $${usd(input.balanceUsd)}，已低于或等于预警阈值 $${BALANCE_ALERT_THRESHOLD_USD}。`
      : `openrouter 账户余额已回升至 $${usd(input.balanceUsd)}，高于预警阈值 $${BALANCE_ALERT_THRESHOLD_USD}，本次余额预警恢复。`,
    metrics: [
      { name: 'balance_usd', value: Number(usd(input.balanceUsd)) },
      { name: 'threshold_usd', value: BALANCE_ALERT_THRESHOLD_USD },
    ],
    samples: [],
    recommended_action:
      '给 OpenRouter 账户充值并确认自动充值设置；充值后下一轮检查会自动发出恢复通知。',
  };
}

export async function runBalanceCheck(deps: BalanceAlertDeps = defaultDeps): Promise<void> {
  return runObservedJob(JOB, async () => {
    const startedAt = performance.now();
    if (running) {
      observeBackgroundRun({ job: JOB, outcome: 'skipped', startedAt });
      return;
    }
    running = true;
    try {
      const balance = await deps.fetchBalance();
      if (!balance.ok) {
        // 查询失败 ≠ 余额充足：既不发 firing 也不发 healthy，下一轮重试。
        deps.log.sys.warn(
          {
            event: 'llm.balance_alert.fetch_failed',
            reason: balance.reason,
            http_status: balance.httpStatus,
          },
          'OpenRouter 余额查询失败，跳过本轮'
        );
        observeBackgroundRun({ job: JOB, outcome: 'skipped', startedAt });
        return;
      }
      const evaluation = createBalanceEvaluation({
        balanceUsd: balance.balanceUsd,
        now: new Date(deps.now()),
        environment: deps.environment(),
      });
      const belowThreshold = evaluation.state === 'firing';
      const result = await deps.publisher.publish(evaluation, { notify: true });
      if (result.kind === 'failed') {
        deps.log.sys.warn(
          {
            event: 'llm.balance_alert.publish_failed',
            publish_reason: result.reason,
            below_threshold: belowThreshold,
          },
          'OpenRouter 余额告警发布失败，下一轮重试'
        );
        observeBackgroundRun({ job: JOB, outcome: 'error', startedAt });
        return;
      }
      deps.log.biz.info(
        {
          event: 'llm.balance_alert.checked',
          balance_usd: Number(usd(balance.balanceUsd)),
          threshold_usd: BALANCE_ALERT_THRESHOLD_USD,
          below_threshold: belowThreshold,
          publish_result: result.kind,
        },
        'OpenRouter 余额检查完成'
      );
      observeBackgroundRun({ job: JOB, outcome: 'success', startedAt });
    } catch (err) {
      deps.log.sys.warn(
        { event: 'llm.balance_alert.publish_failed', err },
        'OpenRouter 余额检查异常，下一轮重试'
      );
      observeBackgroundRun({ job: JOB, outcome: 'error', startedAt, error: err });
    } finally {
      running = false;
    }
  });
}

export function startBalanceAlertJob(): void {
  if (timer || startupTimer) return;
  timer = setInterval(() => void runBalanceCheck(), INTERVAL_MS);
  startupTimer = setTimeout(() => {
    startupTimer = null;
    void runBalanceCheck();
  }, STARTUP_DELAY_MS);
}

export function stopBalanceAlertJob(): void {
  if (timer) clearInterval(timer);
  if (startupTimer) clearTimeout(startupTimer);
  timer = null;
  startupTimer = null;
}

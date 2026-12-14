import type { FastifyBaseLogger } from 'fastify';
import { startBalanceAlertJob, stopBalanceAlertJob } from './alerts/balance-alert-job.js';
import { startCallCostJob, stopCallCostJob } from './costs/call-costs.js';

/** generation 域的后台任务统一入口，避免 app.ts 的 buildApp 随任务增加继续变长。 */
export function startGenerationBackgroundJobs(log: FastifyBaseLogger): void {
  startCallCostJob(log);
  startBalanceAlertJob();
}

export function stopGenerationBackgroundJobs(): void {
  stopCallCostJob();
  stopBalanceAlertJob();
}

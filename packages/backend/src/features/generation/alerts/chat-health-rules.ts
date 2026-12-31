/**
 * 文本对话模型告警的口径：哪些模型看、过了哪条线算异常、卡片写什么。取数和发布见 chat-health-monitor.ts。
 *
 * 阈值与排除名单由用户拍板（2026-12-31），不做后台配置。首发失败率和成本按模型单独判，
 * 用户成功率只看付费、畅聊两块的大盘；一次检查里的所有问题合成一张卡，避免刷屏。
 */
import type { ModelCatalog, ModelCatalogTierKey } from '@miniapp/shared';
import type { ListedFreeModel } from '../../free-zone/zone-view.js';
import { freeModelUpstream } from '../../free-zone/zone-view.js';

export type ChatLane = 'chat' | 'free_zone';

/** 首发失败率（剔除未成年拒答）高于它算异常。 */
export const MAX_PRIMARY_FAILURE_RATE = 0.3;
/** 用户成功率（兜底、重写之后）低于它算异常。 */
export const MIN_USER_SUCCESS_RATE = 0.95;
/** 24 小时内不足这么多次调用不判：一两次失败或一个长会话就能把比例拉过线。 */
export const MIN_CALLS = 30;

/** 每千次调用成本上限（美元）。 */
const PAID_COST_LIMIT_USD: Record<ModelCatalogTierKey, number> = {
  light: 5,
  standard: 15,
  premium: 27,
};
const FREE_ZONE_COST_LIMIT_USD = 0.7;
const COST_LIMIT_OVERRIDES_USD = new Map([
  [modelKey('chat', 'surplus', 'gemini-3-flash-preview'), 4],
]);

const FREE_ZONE_FLASH_PREVIEW = modelKey('free_zone', 'surplus', 'gemini-3-flash-preview');

/**
 * 畅聊 preview 预备下架，首发失败率和成本都不看；付费 3.1-flash-lite 是用户决定先不看失败率。
 * 大盘用户成功率照旧含它们，才和看板对得上。
 */
const PRIMARY_FAILURE_EXCLUDED = new Set([
  FREE_ZONE_FLASH_PREVIEW,
  modelKey('chat', 'surplus', 'gemini-3.1-flash-lite'),
]);
/**
 * 付费这三个是已知超线、用户决定先不告警成本，失败率照看。
 * 新用户实验（exp-premium-*）不用列：它们不在畅聊在架名单里，本来就取不到。
 */
const COST_EXCLUDED = new Set([
  FREE_ZONE_FLASH_PREVIEW,
  modelKey('chat', 'surplus', 'gemini-helium'),
  modelKey('chat', 'surplus', 'glm-5.3'),
  modelKey('chat', 'openrouter', 'deepseek/deepseek-v4-pro-0813'),
]);

const LANE_LABEL: Record<ChatLane, string> = { chat: '付费', free_zone: '畅聊' };
const PLATFORM_LABEL: Record<string, string> = {
  openrouter: 'OpenRouter',
  surplus: 'Surplus',
  venice: 'Venice',
  packy: 'Packy',
  onexmodel: 'OneXModel',
};

/** 过去 24 小时某个模型的一组计数，对应 st_chat_turns_total 的一种标签组合。 */
export interface ChatTurnCount {
  lane: ChatLane;
  platform: string;
  model: string;
  outcome: string;
  primaryOutcome: string;
  reason: string;
  calls: number;
}

export interface ChatCostRow {
  lane: ChatLane;
  platform: string;
  /** 付费是上游模型 id，畅聊是候选 id（analytics.chat_turn_costs.model_id 的口径）。 */
  modelId: string;
  calls: number;
  costPerThousandUsd: number;
}

export interface CostTarget {
  lane: ChatLane;
  platform: string;
  modelId: string;
  /** 卡片上显示的上游模型 id。 */
  model: string;
  limitUsd: number;
}

/** 一类异常，对应卡片里的一段。 */
export interface ChatHealthProblem {
  title: string;
  /** 指标和警戒线。 */
  intro: string;
  /** 最严重的排最前，放不下时从后面省略。 */
  lines: string[];
}

function modelKey(lane: ChatLane, platform: string, model: string): string {
  return `${lane}|${platform}|${model}`;
}

function modelName(platform: string, model: string): string {
  return `${PLATFORM_LABEL[platform] ?? platform} ${model}`;
}

const percent = (value: number) => `${(value * 100).toFixed(1)}%`;

/** 告警契约和 ops.alert_incidents 都限制摘要 500 字，超了整张卡会被拒收。 */
const SUMMARY_MAX_CHARS = 500;

/** 没有问题返回 null；missing 是这次没查到数据的指标，写进卡里免得被当成正常。 */
export function buildCard(
  problems: ChatHealthProblem[],
  missing: string[] = []
): { title: string; summary: string } | null {
  if (problems.length === 0) return null;
  const render = (maxLines: number) =>
    [
      ...(problems.length > 1 ? [`近 24 小时有 ${problems.length} 项异常：`] : []),
      ...problems.map(({ title, intro, lines }) => {
        const omitted = lines.length - maxLines;
        return [
          problems.length > 1 ? `【${title}】${intro}` : `近 24 小时${intro}：`,
          ...lines.slice(0, maxLines),
          ...(omitted > 0 ? [`另有 ${omitted} 个模型`] : []),
        ].join('\n');
      }),
      ...(missing.length > 0 ? [`本次未查到数据：${missing.join('、')}`] : []),
    ].join('\n\n');

  let maxLines = Math.max(...problems.map(({ lines }) => lines.length));
  while (maxLines > 1 && render(maxLines).length > SUMMARY_MAX_CHARS) maxLines -= 1;
  return {
    title: problems.map(({ title }) => title).join('、'),
    summary: render(maxLines).slice(0, SUMMARY_MAX_CHARS),
  };
}

function primaryFailureProblems(counts: ChatTurnCount[], lane: ChatLane): ChatHealthProblem[] {
  const models = new Map<string, { name: string; calls: number; failed: number }>();
  for (const row of counts) {
    const key = modelKey(row.lane, row.platform, row.model);
    if (row.lane !== lane || PRIMARY_FAILURE_EXCLUDED.has(key)) continue;
    // 与看板「剔除未成年后失败率」同式：未成年拒答从分子、分母里一起去掉
    if (row.primaryOutcome === 'refused' && row.reason === 'minor') continue;
    const tally = models.get(key) ?? {
      name: modelName(row.platform, row.model),
      calls: 0,
      failed: 0,
    };
    tally.calls += row.calls;
    if (row.primaryOutcome !== 'success') tally.failed += row.calls;
    models.set(key, tally);
  }
  const lines = [...models.values()]
    .map(({ name, calls, failed }) => ({ name, calls, rate: failed / calls }))
    .filter(({ calls, rate }) => calls >= MIN_CALLS && rate > MAX_PRIMARY_FAILURE_RATE)
    .sort((a, b) => b.rate - a.rate)
    .map(({ name, calls, rate }) => `${name}：${percent(rate)}（${Math.round(calls)} 次）`);
  if (lines.length === 0) return [];
  return [
    {
      title: `${LANE_LABEL[lane]}模型失败率异常`,
      intro: `首发失败率（剔除未成年）超过 ${MAX_PRIMARY_FAILURE_RATE * 100}%`,
      lines,
    },
  ];
}

/** 与看板 st-chat-success「大盘 · 用户成功率」同式：整块所有在架模型合计，不套排除名单。 */
function userSuccessProblems(counts: ChatTurnCount[], lane: ChatLane): ChatHealthProblem[] {
  let calls = 0;
  let succeeded = 0;
  for (const row of counts) {
    if (row.lane !== lane) continue;
    calls += row.calls;
    if (row.outcome === 'success') succeeded += row.calls;
  }
  if (calls < MIN_CALLS || succeeded / calls >= MIN_USER_SUCCESS_RATE) return [];
  return [
    {
      title: `${LANE_LABEL[lane]}用户成功率退化`,
      intro: `大盘用户成功率低于 ${MIN_USER_SUCCESS_RATE * 100}%`,
      lines: [`${percent(succeeded / calls)}（${Math.round(calls)} 次）`],
    },
  ];
}

export function evaluateStability(counts: ChatTurnCount[]): ChatHealthProblem[] {
  const lanes = ['chat', 'free_zone'] as const;
  return [
    ...lanes.flatMap((lane) => userSuccessProblems(counts, lane)),
    ...lanes.flatMap((lane) => primaryFailureProblems(counts, lane)),
  ];
}

/** 警戒线跟着线上目录走：模型换档或上下架，下一次检查自动按新档位判。 */
export function buildCostTargets(catalog: ModelCatalog, freeModels: ListedFreeModel[]) {
  const targets = new Map<string, CostTarget>();
  const add = (target: CostTarget) => {
    if (COST_EXCLUDED.has(modelKey(target.lane, target.platform, target.model))) return;
    const key = modelKey(target.lane, target.platform, target.modelId);
    const existing = targets.get(key);
    // 同一上游模型挂在多个档位时成本表分不开，按更严的一条线判
    if (!existing || target.limitUsd < existing.limitUsd) targets.set(key, target);
  };
  for (const tier of catalog.tiers) {
    for (const { enabled, provider, provider_model_id: model } of tier.models) {
      if (!enabled) continue;
      const limitUsd =
        COST_LIMIT_OVERRIDES_USD.get(modelKey('chat', provider, model)) ??
        PAID_COST_LIMIT_USD[tier.tier];
      add({ lane: 'chat', platform: provider, modelId: model, model, limitUsd });
    }
  }
  for (const listed of freeModels) {
    const { provider, providerModelId } = freeModelUpstream(listed);
    add({
      lane: 'free_zone',
      platform: provider,
      modelId: listed.candidate.id,
      model: providerModelId,
      limitUsd: FREE_ZONE_COST_LIMIT_USD,
    });
  }
  return targets;
}

export function evaluateCost(
  rows: ChatCostRow[],
  targets: ReturnType<typeof buildCostTargets>
): ChatHealthProblem[] {
  const lines = rows
    .flatMap((row) => {
      const target = targets.get(modelKey(row.lane, row.platform, row.modelId));
      if (!target || row.calls < MIN_CALLS || row.costPerThousandUsd <= target.limitUsd) return [];
      return [{ row, target, ratio: row.costPerThousandUsd / target.limitUsd }];
    })
    .sort((a, b) => b.ratio - a.ratio)
    .map(
      ({ row, target }) =>
        `${LANE_LABEL[row.lane]} ${modelName(target.platform, target.model)}：` +
        `$${row.costPerThousandUsd.toFixed(2)}（警戒线 $${target.limitUsd}，${row.calls} 次）`
    );
  if (lines.length === 0) return [];
  return [{ title: '模型成本异常升高', intro: '每千次调用成本超过警戒线', lines }];
}

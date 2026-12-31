/**
 * 文本对话模型告警的口径：哪些模型看、过了哪条线算异常、卡片写什么。取数和发布见 chat-health-monitor.ts。
 *
 * 阈值与排除名单由用户拍板（2026-12-31），不做后台配置；三条线都按模型单独判。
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

/**
 * 三条线都不看的模型。畅聊 preview 预备下架；付费这三个是已知超线、用户决定先不告警。
 * 新用户实验（exp-premium-*）不用列：它们不在畅聊在架名单里，本来就取不到。
 */
const EXCLUDED_MODELS = new Set([
  modelKey('free_zone', 'surplus', 'gemini-3-flash-preview'),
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

export interface ChatHealthRule {
  /** 指纹的一部分，同一条规则每次检查都一样。 */
  id: string;
  title: string;
  /** null = 这次没有异常，不发卡。 */
  summary: string | null;
}

function modelKey(lane: ChatLane, platform: string, model: string): string {
  return `${lane}|${platform}|${model}`;
}

function modelName(platform: string, model: string): string {
  return `${PLATFORM_LABEL[platform] ?? platform} ${model}`;
}

const percent = (value: number) => `${(value * 100).toFixed(1)}%`;

/** 共享告警契约的摘要上限是 500 字，超了整张卡会被拒收，所以放不下的模型只报个数。 */
const SUMMARY_MAX_CHARS = 500;
const OMITTED_NOTE_CHARS = 20;

function buildSummary(intro: string, lines: string[]): string | null {
  if (lines.length === 0) return null;
  let text = intro;
  for (const [index, line] of lines.entries()) {
    const next = `${text}\n${line}`;
    if (next.length > SUMMARY_MAX_CHARS - OMITTED_NOTE_CHARS)
      return `${text}\n另有 ${lines.length - index} 个模型未列出`;
    text = next;
  }
  return text;
}

/** 失败率、成功率各按付费 / 畅聊出一张卡；异常最严重的模型排最前。 */
export function evaluateStability(counts: ChatTurnCount[]): ChatHealthRule[] {
  type Tally = { name: string; calls: number; primaryOk: number; minor: number; userOk: number };
  const byLane: Record<ChatLane, Map<string, Tally>> = { chat: new Map(), free_zone: new Map() };
  for (const row of counts) {
    const key = modelKey(row.lane, row.platform, row.model);
    if (EXCLUDED_MODELS.has(key)) continue;
    const tally = byLane[row.lane].get(key) ?? {
      name: modelName(row.platform, row.model),
      calls: 0,
      primaryOk: 0,
      minor: 0,
      userOk: 0,
    };
    tally.calls += row.calls;
    if (row.primaryOutcome === 'success') tally.primaryOk += row.calls;
    if (row.primaryOutcome === 'refused' && row.reason === 'minor') tally.minor += row.calls;
    if (row.outcome === 'success') tally.userOk += row.calls;
    byLane[row.lane].set(key, tally);
  }

  return (['chat', 'free_zone'] as const).flatMap((lane) => {
    const models = [...byLane[lane].values()];
    // 与看板「剔除未成年后失败率」同式：未成年拒答从分子、分母里一起去掉
    const failing = models
      .map(({ name, calls, minor, primaryOk }) => ({
        name,
        calls: calls - minor,
        // 直接用失败次数除；写成 1 - 成功率会有浮点误差，刚好 30% 也被判超线
        rate: (calls - minor - primaryOk) / (calls - minor),
      }))
      .filter((item) => item.calls >= MIN_CALLS && item.rate > MAX_PRIMARY_FAILURE_RATE)
      .sort((a, b) => b.rate - a.rate);
    const degraded = models
      .map(({ name, calls, userOk }) => ({ name, calls, rate: userOk / calls }))
      .filter((item) => item.calls >= MIN_CALLS && item.rate < MIN_USER_SUCCESS_RATE)
      .sort((a, b) => a.rate - b.rate);
    const line = (item: { name: string; calls: number; rate: number }) =>
      `${item.name}：${percent(item.rate)}（${Math.round(item.calls)} 次）`;
    const label = LANE_LABEL[lane];
    return [
      {
        id: `chat_primary_failure:${lane}`,
        title: `${label}模型失败率异常`,
        summary: buildSummary(
          `近 24 小时首发失败率（剔除未成年）超过 ${MAX_PRIMARY_FAILURE_RATE * 100}%：`,
          failing.map(line)
        ),
      },
      {
        id: `chat_user_success:${lane}`,
        title: `${label}用户成功率退化`,
        summary: buildSummary(
          `近 24 小时用户成功率低于 ${MIN_USER_SUCCESS_RATE * 100}%：`,
          degraded.map(line)
        ),
      },
    ];
  });
}

/** 警戒线跟着线上目录走：模型换档或上下架，下一次检查自动按新档位判。 */
export function buildCostTargets(catalog: ModelCatalog, freeModels: ListedFreeModel[]) {
  const targets = new Map<string, CostTarget>();
  const add = (target: CostTarget) => {
    if (EXCLUDED_MODELS.has(modelKey(target.lane, target.platform, target.model))) return;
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
): ChatHealthRule {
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
  return {
    id: 'chat_model_cost',
    title: '模型成本异常升高',
    summary: buildSummary('近 24 小时每千次调用成本超过警戒线：', lines),
  };
}

import { InputNumber, Select, Tooltip, Typography } from 'antd';
import type { AdminFreeZoneStatusModel, FreeZoneCandidate } from '@miniapp/shared';
import { freeZoneDiscountFloor } from '@miniapp/shared';

/**
 * 线上状态里直接改每个模型的单独设置（折扣底线、并发数）；改的是表单里的候选池，
 * 和其他参数一起保存、发布后生效。
 */
export interface FreeZoneCandidateEditing {
  candidates: FreeZoneCandidate[];
  /** 统一折扣底线：单独底线空着时用它，输入框里提示 */
  defaultDiscountPct: number;
  /** 全局每人每天上限：单独上限空着时用它；null 表示不限 */
  defaultTurnLimit: number | null;
  disabled?: boolean;
  onChange: (candidates: FreeZoneCandidate[]) => void;
}

export const PARALLEL_HINT =
  '每轮同时发几路请求（1–3）：先出字的胜出、其余取消；都没在「启动兜底等待」内出字就和兜底一起竞争。每多一路多一份 Surplus 费用。改完保存并发布配置后生效。';

export const DISCOUNT_HINT =
  '这个模型单独的折扣底线：空着用统一底线，填了就按它（上架选供应商和真实请求都按它）。原价本来就低的模型可以放宽。改完保存并发布配置后生效。';

export const ROUTE_HINT =
  '首发怎么在 Surplus 挑卖家（不再只派给上架时的供应商）。便宜的先上：比最便宜的合格报价贵 20% 以内的卖家按实测首字快慢挑，其余按便宜程度排在后面；成功率优先：同一价格带里按近期成功率挑。价格上限都是折扣底线。改完保存并发布配置后生效。';

export const TURN_LIMIT_HINT =
  '每人每天最多用几轮（北京时间 12 点清零，只数成功的，含重新生成）：空着用「用量上限」里的全局值。用满后发消息时自动换同系列、再换其他没用满的免费模型，都用满了换付费默认模型，并在那条回复下轻提示一句。改完保存并发布配置后生效。';

export const NON_VIP_TURN_LIMIT_HINT =
  '非会员（会员没生效：新人试用、进群福利、福利期进来的都算）每人每天最多几轮：空着和会员一样按「每天上限」。会员一律按「每天上限」。改完保存并发布配置后生效。';

/** 非会员上限空着时输入框里的提示 */
export const NON_VIP_TURN_LIMIT_PLACEHOLDER = '同每天上限';

/** 单独上限空着时输入框里的提示 */
export function turnLimitPlaceholder(defaultTurnLimit: number | null): string {
  return defaultTurnLimit === null ? '不限' : `全局${defaultTurnLimit}`;
}

type Props = { model: AdminFreeZoneStatusModel; editing?: FreeZoneCandidateEditing };

/** 在表单候选池里找到这一行；已不在候选池的返回 null（没法设置）。 */
function locate(props: Props) {
  const { editing, model } = props;
  const index = editing?.candidates.findIndex((item) => item.id === model.candidate_id) ?? -1;
  const candidate = index >= 0 ? editing?.candidates[index] : undefined;
  if (!editing || !candidate) return null;
  const patch = (change: Partial<FreeZoneCandidate>) =>
    editing.onChange(
      editing.candidates.map((item, at) => (at === index ? { ...item, ...change } : item))
    );
  return { editing, candidate, patch };
}

function NotInPool() {
  return (
    <Tooltip title="已不在候选池，不能设置">
      <Typography.Text type="secondary">—</Typography.Text>
    </Tooltip>
  );
}

export function FreeZoneParallelInput(props: Props) {
  const found = locate(props);
  if (!found) return <NotInPool />;
  return (
    <InputNumber
      size="small"
      min={1}
      max={3}
      precision={0}
      style={{ width: 64 }}
      // 旧配置里没有这一项，按默认 1 显示
      value={found.candidate.parallel_requests ?? 1}
      disabled={found.editing.disabled}
      onChange={(value) => found.patch({ parallel_requests: value ?? 1 })}
    />
  );
}

export function FreeZoneDiscountInput(props: Props) {
  const found = locate(props);
  if (!found) return <NotInPool />;
  return (
    <InputNumber
      size="small"
      min={1}
      max={100}
      precision={0}
      style={{ width: 84 }}
      suffix="%"
      // 空着 = 用统一底线
      placeholder={`统一${found.editing.defaultDiscountPct}`}
      value={found.candidate.min_discount_pct ?? null}
      disabled={found.editing.disabled}
      onChange={(value) => found.patch({ min_discount_pct: value ?? null })}
    />
  );
}

const ROUTE_OPTIONS = [
  { value: 'default', label: '默认（便宜的先上）' },
  { value: 'latency', label: '首字优先（同默认）' },
  { value: 'reliability', label: '成功率优先' },
];

export function FreeZoneRouteInput(props: Props) {
  const found = locate(props);
  if (!found) return <NotInPool />;
  return (
    <Select
      size="small"
      style={{ width: 104 }}
      options={ROUTE_OPTIONS}
      // 旧配置里没有这一项：空着 = 统一
      value={found.candidate.route_objective ?? 'default'}
      disabled={found.editing.disabled}
      onChange={(value: string) =>
        found.patch({
          route_objective: value === 'latency' || value === 'reliability' ? value : null,
        })
      }
    />
  );
}

export function FreeZoneTurnLimitInput(props: Props) {
  const found = locate(props);
  if (!found) return <NotInPool />;
  return (
    <InputNumber
      size="small"
      min={1}
      max={5000}
      precision={0}
      style={{ width: 88 }}
      placeholder={turnLimitPlaceholder(found.editing.defaultTurnLimit)}
      // 旧配置里没有这一项：空着 = 用全局上限
      value={found.candidate.turns_per_24h ?? null}
      disabled={found.editing.disabled}
      onChange={(value) => found.patch({ turns_per_24h: value ?? null })}
    />
  );
}

export function FreeZoneNonVipTurnLimitInput(props: Props) {
  const found = locate(props);
  if (!found) return <NotInPool />;
  return (
    <InputNumber
      size="small"
      min={1}
      max={5000}
      precision={0}
      style={{ width: 88 }}
      placeholder={NON_VIP_TURN_LIMIT_PLACEHOLDER}
      // 旧配置里没有这一项：空着 = 同每天上限
      value={found.candidate.non_vip_turns_per_24h ?? null}
      disabled={found.editing.disabled}
      onChange={(value) => found.patch({ non_vip_turns_per_24h: value ?? null })}
    />
  );
}

/** 微美元/百万 token → 「$0.9」；小于 0.1 美元多留一位，免得都显示成 0。 */
function usd(micro: number | null): string {
  if (micro === null) return '?';
  const value = micro / 1_000_000;
  return `$${Number(value.toFixed(value < 0.1 ? 3 : 2))}`;
}

/**
 * 原价（Surplus 标的直购参考价，折扣就是相对它算的）：输入 / 输出，每百万 token。
 * 悬停看按这个模型当前的折扣底线大约多少钱，方便定底线。
 */
export function FreeZoneDirectPrice(props: Props) {
  const price = props.model.direct_price;
  if (!price) return <Typography.Text type="secondary">—</Typography.Text>;
  const candidate = props.editing?.candidates.find((item) => item.id === props.model.candidate_id);
  const floor = props.editing
    ? freeZoneDiscountFloor({ min_discount_pct: props.editing.defaultDiscountPct }, candidate)
    : null;
  const at = (micro: number | null) =>
    micro === null || floor === null ? null : (micro * (100 - floor)) / 100;
  const hint = [
    `原价（${price.source ?? 'Surplus 参考价'}）：输入 ${usd(price.input_per_1m)} / 输出 ${usd(price.output_per_1m)}，每百万 token`,
    floor === null
      ? null
      : `按 ${floor}% 折扣底线，最高约：输入 ${usd(at(price.input_per_1m))} / 输出 ${usd(at(price.output_per_1m))}`,
  ]
    .filter(Boolean)
    .join('。');
  return (
    <Tooltip title={hint}>
      <span style={{ whiteSpace: 'nowrap' }}>
        {usd(price.input_per_1m)} / {usd(price.output_per_1m)}
      </span>
    </Tooltip>
  );
}

import { Alert, InputNumber, Space, Switch, Typography } from 'antd';
import type { z } from 'zod';
import {
  DEFAULT_NOVEL_FEED_CONFIG,
  DEFAULT_NOVEL_PAYWALL_CONFIG,
  NovelFeedConfigSchema,
  NovelPaywallConfigSchema,
  type NovelFeedConfig,
  type NovelPaywallConfig,
} from '@miniapp/shared';

interface NumberField<K extends string> {
  key: K;
  label: string;
  hint: string;
  min: number;
  max: number;
  /** 小数项给步长，免得手打小数点；不给即整数 */
  step?: number;
}

type FeedNumberKey = keyof NovelFeedConfig;
type PaywallNumberKey = Exclude<keyof NovelPaywallConfig, 'enabled'>;

const FEED_FIELDS: Array<NumberField<FeedNumberKey>> = [
  {
    key: 'alpha',
    label: '质量加权指数 alpha',
    hint: '「全部小说」每人每天一次随机顺序，越大越偏向收藏多的书、新鲜感越弱。',
    min: 0,
    max: 10,
    step: 0.5,
  },
  {
    key: 'platform_like_weight',
    label: '本站喜欢权重',
    hint: '一个本站喜欢抵多少个来源星标。',
    min: 0,
    max: 1000,
  },
  {
    key: 'base_weight',
    label: '基数',
    hint: '加在收藏量上，让 0 星的书也有机会排上来；越大排序越平均。',
    min: 1,
    max: 100000,
  },
  {
    key: 'seen_factor',
    label: '读过 / 已喜欢降权',
    hint: '读过或已喜欢的书权重乘它往后放；1 为不降权。',
    min: 0,
    max: 1,
    step: 0.05,
  },
  {
    key: 'hot_min_stars',
    label: '热门榜星标门槛',
    hint: '来源星标达到它的书才进热门榜候选。',
    min: 0,
    max: 100000,
  },
  { key: 'hot_size', label: '热门榜本数', hint: '每期从候选里等概率抽几本。', min: 1, max: 100 },
  {
    key: 'hot_rotation_days',
    label: '热门榜轮换天数',
    hint: '全站同一份，按北京时间每隔几天换一期。',
    min: 1,
    max: 30,
  },
];

const PAYWALL_FIELDS: Array<NumberField<PaywallNumberKey>> = [
  {
    key: 'min_likes',
    label: '收藏量门槛',
    hint: '来源星标 + 本站喜欢达到它的书，非会员只能试读。',
    min: 1,
    max: 1000000,
  },
  {
    key: 'trial_chars',
    label: '试读字数',
    hint: '从第 1 章开头算，读到这里弹解锁。',
    min: 100,
    max: 10000,
  },
  {
    key: 'unlock_credits',
    label: '单本解锁星尘',
    hint: '永久解锁这一本；先扣专项星尘，再扣通用。',
    min: 1,
    max: 100000,
  },
];

/** 保留运营正在输入的值（只取已知字段），缺的用默认值补齐；不合法时只提示，不替换 */
function withDefaults<T extends object>(value: unknown, defaults: T): T {
  const raw = value && typeof value === 'object' && !Array.isArray(value) ? value : {};
  const merged = { ...defaults };
  for (const key of Object.keys(defaults) as Array<keyof T>) {
    if (key in raw) merged[key] = (raw as T)[key];
  }
  return merged;
}

function InvalidAlert({ schema, value }: { schema: z.ZodTypeAny; value: unknown }) {
  const parsed = schema.safeParse(value);
  if (parsed.success) return null;
  const issue = parsed.error.issues[0];
  return (
    <Alert
      type="error"
      showIcon
      message={issue ? `${issue.path.join('.') || '配置'}：${issue.message}` : '配置不合法'}
    />
  );
}

function NumberFields<T extends object, K extends keyof T & string>(props: {
  fields: Array<NumberField<K>>;
  value: T;
  defaults: T;
  disabled?: boolean;
  onChange: (value: T) => void;
}) {
  return (
    <>
      {props.fields.map((field) => (
        <label key={field.key} className="field-full">
          <Typography.Text strong>{field.label}</Typography.Text>
          <InputNumber
            min={field.min}
            max={field.max}
            step={field.step ?? 1}
            precision={field.step ? 2 : 0}
            value={props.value[field.key] as number}
            disabled={props.disabled}
            onChange={(next) =>
              props.onChange({ ...props.value, [field.key]: next ?? props.defaults[field.key] })
            }
          />
          <Typography.Text type="secondary">{field.hint}</Typography.Text>
        </label>
      ))}
    </>
  );
}

/** novel_feed_config：「全部小说」的质量加权随机顺序与热门榜参数 */
export function NovelFeedConfigEditor(props: {
  value: unknown;
  disabled?: boolean;
  onChange: (value: NovelFeedConfig) => void;
}) {
  const value = withDefaults(props.value, DEFAULT_NOVEL_FEED_CONFIG);
  return (
    <Space direction="vertical" size="middle" className="editor-stack">
      <InvalidAlert schema={NovelFeedConfigSchema} value={value} />
      <NumberFields
        fields={FEED_FIELDS}
        value={value}
        defaults={DEFAULT_NOVEL_FEED_CONFIG}
        disabled={props.disabled}
        onChange={props.onChange}
      />
    </Space>
  );
}

/** novel_paywall_config：收藏量门槛、试读字数、单本解锁价；关掉即全部免费 */
export function NovelPaywallConfigEditor(props: {
  value: unknown;
  disabled?: boolean;
  onChange: (value: NovelPaywallConfig) => void;
}) {
  const value = withDefaults(props.value, DEFAULT_NOVEL_PAYWALL_CONFIG);
  return (
    <Space direction="vertical" size="middle" className="editor-stack">
      <InvalidAlert schema={NovelPaywallConfigSchema} value={value} />
      <Space>
        <Switch
          checked={value.enabled}
          disabled={props.disabled}
          onChange={(enabled) => props.onChange({ ...value, enabled })}
        />
        <Typography.Text>{value.enabled ? '付费已开启' : '已关闭：全部小说免费'}</Typography.Text>
      </Space>
      <NumberFields
        fields={PAYWALL_FIELDS}
        value={value}
        defaults={DEFAULT_NOVEL_PAYWALL_CONFIG}
        disabled={props.disabled}
        onChange={props.onChange}
      />
    </Space>
  );
}

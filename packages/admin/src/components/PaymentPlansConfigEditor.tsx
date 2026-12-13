import {
  Button,
  Card,
  Col,
  Input,
  InputNumber,
  Row,
  Select,
  Space,
  Switch,
  Typography,
} from 'antd';
import type { PaymentChannelsConfig, PaymentPlan, PaymentPlansConfig } from '@miniapp/shared';
import { asPaymentPlansConfig } from './config-value-helpers';
import type { ConfigValueEditorProps } from './config-value-types';

const TEXT_FIELDS = [
  ['id', '稳定 ID'],
  ['badge_text', '角标'],
  ['sub_copy', '副标题'],
  ['highlight_text', '高亮文案'],
] as const;

const NUMBER_FIELDS = [
  ['price_cents', '实付价格（分）'],
  ['original_price_cents', '划线原价（分）'],
  ['credits_amount', '主星尘'],
  ['bonus_credits', '赠送星尘'],
] as const;

export function PaymentPlansConfigEditor(props: ConfigValueEditorProps) {
  const paymentConfig = asPaymentPlansConfig(props.value);
  const plans = paymentConfig.plans;
  return (
    <Space direction="vertical" size="middle" className="editor-stack">
      {plans.map((plan, index) => (
        <PaymentPlanCard
          key={`${plan.id}-${index}`}
          plan={plan}
          index={index}
          plans={plans}
          paymentConfig={paymentConfig}
          disabled={props.disabled}
          onChange={props.onChange}
        />
      ))}
      <AddPaymentPlanButton
        paymentConfig={paymentConfig}
        disabled={props.disabled}
        onChange={props.onChange}
      />
      <PaymentChannelsEditor
        paymentConfig={paymentConfig}
        disabled={props.disabled}
        onChange={props.onChange}
      />
    </Space>
  );
}

function PaymentPlanCard(props: {
  plan: PaymentPlan;
  index: number;
  plans: PaymentPlan[];
  paymentConfig: PaymentPlansConfig;
  disabled?: boolean;
  onChange: (value: unknown) => void;
}) {
  const { plan, index, plans, paymentConfig } = props;
  return (
    <Card
      size="small"
      title={plan.id || `套餐 ${index + 1}`}
      extra={
        <Button
          danger
          size="small"
          disabled={props.disabled}
          onClick={() =>
            props.onChange({
              ...paymentConfig,
              plans: plans.filter((_, itemIndex) => itemIndex !== index),
            })
          }
        >
          删除
        </Button>
      }
    >
      <Row gutter={[12, 12]}>
        {TEXT_FIELDS.map(([key, label]) => (
          <Col xs={24} md={12} key={key}>
            <Typography.Text>{label}</Typography.Text>
            <Input
              value={(plan[key] as string | null) ?? ''}
              disabled={props.disabled}
              onChange={(event) => {
                const next = structuredClone(plans);
                (next[index] as unknown as Record<string, unknown>)[key] =
                  key === 'id' ? event.target.value : event.target.value || null;
                props.onChange({ ...paymentConfig, plans: next });
              }}
            />
          </Col>
        ))}
        {NUMBER_FIELDS.map(([key, label]) => (
          <Col xs={12} md={6} key={key}>
            <Typography.Text>{label}</Typography.Text>
            <InputNumber
              min={0}
              precision={0}
              className="field-full"
              value={plan[key] as number | null}
              disabled={props.disabled}
              onChange={(number) => {
                const next = structuredClone(plans);
                (next[index] as unknown as Record<string, unknown>)[key] =
                  key === 'original_price_cents' ? number : (number ?? 0);
                props.onChange({ ...paymentConfig, plans: next });
              }}
            />
          </Col>
        ))}
        <Col xs={24} md={8}>
          <Typography.Text>视觉档位</Typography.Text>
          <Select
            className="field-full"
            value={plan.variant}
            disabled={props.disabled}
            options={['entry', 'standard', 'recommended', 'premium'].map((value) => ({
              value,
              label: value,
            }))}
            onChange={(variant) => {
              const next = structuredClone(plans);
              next[index].variant = variant;
              props.onChange({ ...paymentConfig, plans: next });
            }}
          />
        </Col>
      </Row>
    </Card>
  );
}

function withSingleOpenDefault(
  channels: PaymentChannelsConfig,
  patch: Partial<Pick<PaymentChannelsConfig, 'alipay_enabled' | 'wxpay_enabled'>>
): PaymentChannelsConfig {
  const next = { ...channels, ...patch };
  if (next.alipay_enabled && !next.wxpay_enabled) next.default_payment_type = 'alipay';
  else if (next.wxpay_enabled && !next.alipay_enabled) next.default_payment_type = 'wxpay';
  return next;
}

function PaymentChannelsEditor(props: {
  paymentConfig: PaymentPlansConfig;
  disabled?: boolean;
  onChange: (value: unknown) => void;
}) {
  const { paymentConfig } = props;
  return (
    <Card size="small" title="支付通道">
      <Space direction="vertical" size="middle" className="editor-stack">
        <Typography.Text type="secondary">
          支付宝和微信都可以关闭。关闭后不能新建订单；已创建订单仍可查询。
        </Typography.Text>
        <Space wrap>
          <Switch
            checked={paymentConfig.payment_channels.alipay_enabled}
            disabled={props.disabled}
            checkedChildren="支付宝已开启"
            unCheckedChildren="支付宝已关闭"
            onChange={(alipay_enabled) =>
              props.onChange({
                ...paymentConfig,
                payment_channels: withSingleOpenDefault(paymentConfig.payment_channels, {
                  alipay_enabled,
                }),
              })
            }
          />
          <Switch
            checked={paymentConfig.payment_channels.wxpay_enabled}
            disabled={props.disabled}
            checkedChildren="微信已开启"
            unCheckedChildren="微信已关闭"
            onChange={(wxpay_enabled) =>
              props.onChange({
                ...paymentConfig,
                payment_channels: withSingleOpenDefault(paymentConfig.payment_channels, {
                  wxpay_enabled,
                }),
              })
            }
          />
        </Space>
        <div>
          <Typography.Text>默认支付通道</Typography.Text>
          <Select
            className="field-full"
            value={paymentConfig.payment_channels.default_payment_type}
            disabled={
              props.disabled ||
              (!paymentConfig.payment_channels.alipay_enabled &&
                !paymentConfig.payment_channels.wxpay_enabled)
            }
            options={[
              {
                value: 'alipay',
                label: '支付宝',
                disabled: !paymentConfig.payment_channels.alipay_enabled,
              },
              {
                value: 'wxpay',
                label: '微信支付',
                disabled: !paymentConfig.payment_channels.wxpay_enabled,
              },
            ]}
            onChange={(default_payment_type) =>
              props.onChange({
                ...paymentConfig,
                payment_channels: {
                  ...paymentConfig.payment_channels,
                  default_payment_type,
                },
              })
            }
          />
        </div>
      </Space>
    </Card>
  );
}

function AddPaymentPlanButton(props: {
  paymentConfig: PaymentPlansConfig;
  disabled?: boolean;
  onChange: (value: unknown) => void;
}) {
  const { paymentConfig } = props;
  return (
    <Button
      block
      disabled={props.disabled}
      onClick={() =>
        props.onChange({
          ...paymentConfig,
          plans: [
            ...paymentConfig.plans,
            {
              id: `plan-${Date.now()}`,
              price_cents: 0,
              original_price_cents: null,
              credits_amount: 0,
              bonus_credits: 0,
              variant: 'entry',
              badge_text: null,
              sub_copy: null,
              highlight_text: null,
            } satisfies PaymentPlan,
          ],
        })
      }
    >
      添加充值套餐
    </Button>
  );
}

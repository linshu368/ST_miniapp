import { Alert, Col, Input, InputNumber, Row, Select, Space, Switch, Typography } from 'antd';
import {
  ChatImageConfigSchema,
  DEFAULT_CHAT_IMAGE_CONFIG,
  type ChatImageConfig,
} from '@miniapp/shared';

type ImageNumberField = Exclude<keyof ChatImageConfig['image'], 'model'>;

const IMAGE_FIELDS: ReadonlyArray<{
  key: ImageNumberField;
  label: string;
  hint: string;
  min: number;
  max: number;
  step: number;
}> = [
  { key: 'width', label: '宽', hint: '512–1280，8 的倍数', min: 512, max: 1280, step: 8 },
  { key: 'height', label: '高', hint: '512–1280，8 的倍数', min: 512, max: 1280, step: 8 },
  { key: 'cfg_scale', label: 'CFG', hint: '越高越贴提示词', min: 1, max: 20, step: 0.5 },
  { key: 'steps', label: '步数', hint: '越高越慢', min: 1, max: 50, step: 1 },
];

/** 聊天页回复下面图片按钮的开关、价格与出图参数。 */
export function ChatImageConfigEditor(props: {
  value: unknown;
  disabled?: boolean;
  onChange: (value: ChatImageConfig) => void;
}) {
  const parsed = ChatImageConfigSchema.safeParse(props.value);
  // 保留运营正在输入的值；不合法时只提示，不替换
  const raw =
    props.value && typeof props.value === 'object' && !Array.isArray(props.value)
      ? (props.value as Partial<ChatImageConfig>)
      : {};
  const value: ChatImageConfig = {
    ...DEFAULT_CHAT_IMAGE_CONFIG,
    ...raw,
    image: { ...DEFAULT_CHAT_IMAGE_CONFIG.image, ...raw.image },
  };
  const update = (patch: Partial<ChatImageConfig>) => props.onChange({ ...value, ...patch });

  return (
    <Space direction="vertical" size="middle" className="editor-stack">
      {!parsed.success ? (
        <Alert type="error" showIcon message={parsed.error.issues[0]?.message ?? '参数不合法'} />
      ) : null}
      <Space>
        <Switch
          checked={value.enabled}
          disabled={props.disabled}
          onChange={(enabled) => update({ enabled })}
        />
        <Typography.Text strong>{value.enabled ? '已开启' : '已关闭'}</Typography.Text>
        <Typography.Text type="secondary">关闭后不能再画，画好的图仍能看。</Typography.Text>
      </Space>

      <Row gutter={[12, 12]}>
        <Col xs={24} md={8}>
          <Typography.Text strong>每张星尘</Typography.Text>
          <InputNumber
            className="field-full"
            min={1}
            max={500}
            precision={0}
            value={value.price_credits}
            disabled={props.disabled}
            onChange={(next) =>
              update({ price_credits: next ?? DEFAULT_CHAT_IMAGE_CONFIG.price_credits })
            }
          />
          <Typography.Text type="secondary">
            VIP 自动打折，没画出来不收；免费张数在「VIP 策略」的普通图片免费次数里改。
          </Typography.Text>
        </Col>
        <Col xs={24} md={8}>
          <Typography.Text>判断与写词模型</Typography.Text>
          <Input
            value={value.text_model}
            disabled={props.disabled}
            onChange={(event) => update({ text_model: event.target.value })}
          />
          <Typography.Text type="secondary">OpenRouter 上的 DeepSeek 模型名</Typography.Text>
        </Col>
        <Col xs={24} md={8}>
          <Typography.Text>写词温度</Typography.Text>
          <InputNumber
            className="field-full"
            min={0}
            max={1.5}
            step={0.1}
            value={value.writer_temperature}
            disabled={props.disabled}
            onChange={(next) =>
              update({ writer_temperature: next ?? DEFAULT_CHAT_IMAGE_CONFIG.writer_temperature })
            }
          />
          <Typography.Text type="secondary">0–1.5，越高同一段话画面差别越大</Typography.Text>
        </Col>
      </Row>

      <DrawFields value={value} disabled={props.disabled} update={update} />
    </Space>
  );
}

function DrawFields(props: {
  value: ChatImageConfig;
  disabled?: boolean;
  update: (patch: Partial<ChatImageConfig>) => void;
}) {
  const { value, disabled, update } = props;
  const updateImage = (patch: Partial<ChatImageConfig['image']>) =>
    update({ image: { ...value.image, ...patch } });
  return (
    <Space direction="vertical" size="middle" className="editor-stack">
      <Typography.Title level={5}>出图</Typography.Title>
      <Row gutter={[12, 12]}>
        <Col xs={24} md={8}>
          <Typography.Text>出图模型</Typography.Text>
          <Input
            value={value.image.model}
            disabled={disabled}
            onChange={(event) => updateImage({ model: event.target.value })}
          />
          <Typography.Text type="secondary">Venice 模型名；换模型要重调写词提示词</Typography.Text>
        </Col>
        {IMAGE_FIELDS.map((field) => (
          <Col xs={12} md={4} key={field.key}>
            <Typography.Text>{field.label}</Typography.Text>
            <InputNumber
              className="field-full"
              min={field.min}
              max={field.max}
              step={field.step}
              value={value.image[field.key]}
              disabled={disabled}
              onChange={(next) =>
                updateImage({ [field.key]: next ?? DEFAULT_CHAT_IMAGE_CONFIG.image[field.key] })
              }
            />
            <Typography.Text type="secondary">{field.hint}</Typography.Text>
          </Col>
        ))}
      </Row>
      <label className="field-full">
        <Typography.Text>画质词</Typography.Text>
        <Select
          mode="tags"
          className="field-full"
          value={value.quality_tags}
          disabled={disabled}
          tokenSeparators={[',', '，']}
          open={false}
          onChange={(quality_tags: string[]) => update({ quality_tags })}
        />
        <Typography.Text type="secondary">每张都加，英文，最多 10 个</Typography.Text>
      </label>
      <label className="field-full">
        <Typography.Text>负面词</Typography.Text>
        <Input.TextArea
          autoSize={{ minRows: 2, maxRows: 8 }}
          maxLength={600}
          showCount
          value={value.negative_prompt}
          disabled={disabled}
          onChange={(event) => update({ negative_prompt: event.target.value })}
        />
        <Typography.Text type="secondary">防未成年的负面词由系统固定追加，不用写</Typography.Text>
      </label>
    </Space>
  );
}

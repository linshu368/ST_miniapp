import { Alert, Space, Switch, Typography } from 'antd';
import { CardModConfigSchema, type CardModConfig } from '@miniapp/shared';

export function CardModConfigEditor(props: {
  value: unknown;
  disabled?: boolean;
  onChange: (value: CardModConfig) => void;
}) {
  const parsed = CardModConfigSchema.safeParse(props.value);
  // 值不对时后端照常检查，这里也显示成开着
  const on = !parsed.success || parsed.data.public_review_enabled;
  return (
    <Space direction="vertical" size="middle" className="editor-stack">
      <Space>
        <Switch
          checked={on}
          disabled={props.disabled}
          onChange={(public_review_enabled) => props.onChange({ public_review_enabled })}
        />
        <Typography.Text strong>公开前检查</Typography.Text>
      </Space>
      <Typography.Text type="secondary">
        玩家公开 MOD 时，涉及未成年人的色情内容不能公开。成人内容、私有的 MOD
        都不拦。检查时模型出错会让作者重试，不会放行。
      </Typography.Text>
      {on ? null : (
        <Alert
          type="warning"
          showIcon
          message="发布后这道检查就停了"
          description="目前没有别的检查兜底，请先确认自己的检查已经上线。"
        />
      )}
      <Typography.Text strong>帮写时不写（固定开着）</Typography.Text>
      <Typography.Text type="secondary">
        玩家让「帮我写」把未成年人写进色情内容时，直接回「这个写不了」。只管帮写这一个功能，不影响公开前检查，也不影响玩家自己手写。
      </Typography.Text>
    </Space>
  );
}

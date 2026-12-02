import { Alert, Card, Input, Space, Switch, Tag, Typography } from 'antd';
import {
  EditableNarrativePersonConfigSchema,
  type EditableNarrativePersonConfig,
} from '@miniapp/shared';

type EditableOption = EditableNarrativePersonConfig['options'][number];

/**
 * 叙述人称（narrative_person_config）编辑器。
 * 项目固定（第一 / 第三人称），id 写进用户偏好，只读；运营只改按钮名、规则、末尾提醒与启停。
 */
export function NarrativePersonEditor(props: {
  value: unknown;
  onChange: (value: EditableNarrativePersonConfig) => void;
  disabled?: boolean;
}) {
  const parsed = EditableNarrativePersonConfigSchema.safeParse(props.value);
  if (!parsed.success) {
    return (
      <Alert type="error" showIcon message="叙述人称配置格式有误，请撤销编辑或回滚到有效版本。" />
    );
  }
  const options = parsed.data.options.slice().sort((a, b) => a.sort_order - b.sort_order);
  const update = (index: number, patch: Partial<EditableOption>) => {
    const next = options.slice();
    next[index] = { ...next[index]!, ...patch };
    props.onChange({ options: next });
  };

  return (
    <Space direction="vertical" size="middle" className="editor-stack">
      <Alert
        type="info"
        showIcon
        message="用户可以都不选（= 不注入，与以前一样）。规则替换主体模板里的 {{PERSON_RULES}}，末尾提醒替换 {{PERSON_REMINDER}}；规则里的 {{user}} 会换成玩家的名字。停用后，选过它的用户视为没选。"
      />
      {options.map((option, index) => (
        <Card
          key={option.id}
          size="small"
          title={
            <Space wrap>
              <span>{option.ui_label || '未命名'}</span>
              <Typography.Text type="secondary" code>
                {option.id}
              </Typography.Text>
              {!option.enabled ? <Tag>已停用</Tag> : null}
            </Space>
          }
          extra={
            <Switch
              checked={option.enabled}
              disabled={props.disabled}
              checkedChildren="启用"
              unCheckedChildren="停用"
              onChange={(enabled) => update(index, { enabled })}
            />
          }
        >
          <Space direction="vertical" size="small" className="editor-stack">
            <Typography.Text>按钮名</Typography.Text>
            <Input
              value={option.ui_label}
              maxLength={8}
              showCount
              disabled={props.disabled}
              onChange={(event) => update(index, { ui_label: event.target.value })}
            />
            <Typography.Text>注入 {'{{PERSON_RULES}}'} 的规则</Typography.Text>
            <Input.TextArea
              value={option.rules}
              maxLength={4000}
              showCount
              autoSize={{ minRows: 6, maxRows: 18 }}
              disabled={props.disabled}
              onChange={(event) => update(index, { rules: event.target.value })}
            />
            <Typography.Text>注入 {'{{PERSON_REMINDER}}'} 的末尾提醒（可留空）</Typography.Text>
            <Input.TextArea
              value={option.reminder}
              maxLength={300}
              showCount
              autoSize={{ minRows: 2, maxRows: 4 }}
              disabled={props.disabled}
              onChange={(event) => update(index, { reminder: event.target.value })}
            />
          </Space>
        </Card>
      ))}
    </Space>
  );
}

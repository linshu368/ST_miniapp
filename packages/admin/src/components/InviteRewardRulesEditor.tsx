import { Card, InputNumber, Space, Switch, Typography } from 'antd';
import { INVITE_RULE_KEY_LABELS, type InviteRewardRulesConfig } from '@miniapp/admin-client';

interface InviteRewardRulesEditorProps {
  value: InviteRewardRulesConfig;
  disabled?: boolean;
  onChange: (value: InviteRewardRulesConfig) => void;
}

type InviteRewardRule = InviteRewardRulesConfig['rules'][number];

export function InviteRewardRulesEditor(props: InviteRewardRulesEditorProps) {
  const updateRule = (index: number, patch: Partial<InviteRewardRule>) => {
    const rules = props.value.rules.map((rule, ruleIndex) =>
      ruleIndex === index ? { ...rule, ...patch } : rule
    );
    props.onChange({ ...props.value, rules });
  };

  return (
    <Card size="small" title="拉新送畅聊">
      <Space direction="vertical" size="middle" className="field-full">
        <Typography.Text type="secondary">
          新人经邀请链接或简介链接进来，满足条件就给邀请人送免费畅聊；每个新人每条规则只发一次，接在邀请人现有畅聊之后顺延。
        </Typography.Text>
        {props.value.rules.map((rule, index) => (
          <Card size="small" type="inner" key={rule.rule_key}>
            <Space size="large" wrap align="center">
              <div>
                <Typography.Text strong>
                  {INVITE_RULE_KEY_LABELS[rule.rule_key] ?? rule.rule_key}
                </Typography.Text>
                <br />
                <Typography.Text code>{rule.rule_key}</Typography.Text>
              </div>
              {rule.rule_key === 'invitee_chat_rounds' ? (
                <div>
                  <Typography.Text>达标轮数</Typography.Text>
                  <br />
                  <InputNumber
                    min={1}
                    max={99}
                    precision={0}
                    value={rule.threshold_rounds ?? 3}
                    disabled={props.disabled}
                    addonAfter="轮"
                    onChange={(threshold) =>
                      updateRule(index, { threshold_rounds: threshold ?? 3 })
                    }
                  />
                </div>
              ) : null}
              <div>
                <Typography.Text>送邀请人畅聊</Typography.Text>
                <br />
                <InputNumber
                  min={1}
                  max={30}
                  precision={0}
                  value={rule.free_chat_days}
                  disabled={props.disabled}
                  addonAfter="天"
                  onChange={(days) => updateRule(index, { free_chat_days: days ?? 1 })}
                />
              </div>
              <div>
                <Typography.Text>启用</Typography.Text>
                <br />
                <Switch
                  checked={rule.enabled}
                  disabled={props.disabled}
                  onChange={(enabled) => updateRule(index, { enabled })}
                />
              </div>
            </Space>
          </Card>
        ))}
      </Space>
    </Card>
  );
}

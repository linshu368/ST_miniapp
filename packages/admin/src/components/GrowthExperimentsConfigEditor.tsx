import { useEffect, useState } from 'react';
import { Alert, Card, Input, InputNumber, Space, Switch, Tag, Typography } from 'antd';
import {
  GrowthExperimentsConfigSchema,
  INITIAL_GROWTH_EXPERIMENTS_CONFIG,
  resolveExperimentStageLabel,
  type GrowthExperimentRule,
  type GrowthExperimentsConfig,
} from '@miniapp/shared';

function normalizeConfig(value: unknown): GrowthExperimentsConfig {
  const parsed = GrowthExperimentsConfigSchema.safeParse(value);
  if (parsed.success) return parsed.data;
  return structuredClone(INITIAL_GROWTH_EXPERIMENTS_CONFIG);
}

export function GrowthExperimentsConfigEditor(props: {
  value: unknown;
  disabled?: boolean;
  onChange: (value: GrowthExperimentsConfig) => void;
}) {
  const config = normalizeConfig(props.value);
  const [jsonText, setJsonText] = useState(() => JSON.stringify(config, null, 2));
  const [jsonError, setJsonError] = useState<string | null>(null);

  useEffect(() => {
    setJsonText(JSON.stringify(config, null, 2));
    setJsonError(null);
  }, [props.value]);

  const updateRule = (key: string, patch: Partial<GrowthExperimentRule>) => {
    const next: GrowthExperimentsConfig = {
      ...config,
      [key]: { ...config[key], ...patch },
    };
    props.onChange(next);
  };

  const handleJsonChange = (raw: string) => {
    setJsonText(raw);
    try {
      const parsedJson: unknown = JSON.parse(raw);
      const checked = GrowthExperimentsConfigSchema.safeParse(parsedJson);
      if (!checked.success) {
        setJsonError(
          checked.error.issues.map((i) => `${i.path.join('.')}: ${i.message}`).join('；')
        );
        return;
      }
      setJsonError(null);
      props.onChange(checked.data);
    } catch (err) {
      setJsonError(err instanceof Error ? err.message : 'JSON 解析失败');
    }
  };

  return (
    <Space direction="vertical" className="editor-stack" size="middle">
      {Object.entries(config).map(([key, rule]) => (
        <Card
          key={key}
          size="small"
          title={
            <Space>
              {resolveExperimentStageLabel(key) ? (
                <Tag color="blue">{resolveExperimentStageLabel(key)}</Tag>
              ) : null}
              <Typography.Text code>{key}</Typography.Text>
              <Tag color={rule.enabled ? 'green' : 'default'}>
                {rule.enabled ? '进行中' : '已关闭'}
              </Tag>
            </Space>
          }
          extra={
            <Switch
              checked={rule.enabled}
              disabled={props.disabled}
              onChange={(enabled) => updateRule(key, { enabled })}
            />
          }
        >
          <Space direction="vertical" className="editor-stack" size="small">
            <Space wrap>
              <Typography.Text>Treatment 分流万分比（0–10000，5000 = 50%）：</Typography.Text>
              <InputNumber
                min={0}
                max={10000}
                step={500}
                value={rule.split_bps}
                disabled={props.disabled}
                onChange={(v) => updateRule(key, { split_bps: typeof v === 'number' ? v : 5000 })}
              />
            </Space>
            <div>
              <Typography.Text>
                新用户起算时间（eligible_since，ISO 时间戳，留空不限）：
              </Typography.Text>
              <Input
                value={rule.eligible_since ?? ''}
                disabled={props.disabled}
                placeholder="例如：2026-12-01T00:00:00+08:00"
                onChange={(e) =>
                  updateRule(key, {
                    eligible_since: e.target.value.trim() ? e.target.value.trim() : null,
                  })
                }
              />
            </div>
            <Typography.Text type="secondary">
              Salt: {rule.salt} · 白名单覆盖：{Object.keys(rule.overrides).length} 人（不入看数表）
            </Typography.Text>
          </Space>
        </Card>
      ))}
      <Card
        size="small"
        title="完整 JSON 配置（增删实验、配白名单 overrides 或改 params 在此编辑）"
      >
        <Space direction="vertical" className="editor-stack" size="small">
          {jsonError ? <Alert type="error" showIcon message={jsonError} /> : null}
          <Input.TextArea
            rows={14}
            value={jsonText}
            disabled={props.disabled}
            onChange={(e) => handleJsonChange(e.target.value)}
            style={{ fontFamily: 'monospace' }}
          />
        </Space>
      </Card>
    </Space>
  );
}

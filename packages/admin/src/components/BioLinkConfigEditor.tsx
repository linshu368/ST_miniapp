import { useState } from 'react';
import { Button, Card, Input, InputNumber, Space, Switch, Typography, Upload, message } from 'antd';
import type { BioLinkConfig } from '@miniapp/shared';

interface BioLinkConfigEditorProps {
  value: BioLinkConfig;
  disabled?: boolean;
  onChange: (value: BioLinkConfig) => void;
  /** 复用邀请海报的图片上传，返回 public URL */
  onUploadImage: (file: File) => Promise<string>;
}

type Platform = keyof BioLinkConfig['tutorial'];
const PLATFORM_LABELS: Record<Platform, string> = { ios: 'iPhone', android: '安卓' };
/** 与前端复制出去的链接同长：t.me/MIJINGAI_bot?startapp=inv_XXXXXXXX */
const SAMPLE_LINK_LENGTH = 't.me/MIJINGAI_bot?startapp=inv_AB12CD34'.length;
const TELEGRAM_BIO_LIMIT = 70;

function NumberField(props: {
  label: string;
  value: number;
  min: number;
  max: number;
  unit: string;
  disabled?: boolean;
  onChange: (value: number) => void;
}) {
  return (
    <div>
      <Typography.Text>{props.label}</Typography.Text>
      <br />
      <InputNumber
        min={props.min}
        max={props.max}
        precision={0}
        value={props.value}
        disabled={props.disabled}
        addonAfter={props.unit}
        onChange={(next) => props.onChange(next ?? props.min)}
      />
    </div>
  );
}

function TutorialImages(props: {
  platform: Platform;
  urls: string[];
  disabled?: boolean;
  onChange: (urls: string[]) => void;
  onUploadImage: (file: File) => Promise<string>;
}) {
  const [uploading, setUploading] = useState(false);
  const upload = async (file: File) => {
    setUploading(true);
    try {
      props.onChange([...props.urls, await props.onUploadImage(file)]);
    } catch (error) {
      void message.error(error instanceof Error ? error.message : '图片上传失败');
    } finally {
      setUploading(false);
    }
  };
  return (
    <Card
      size="small"
      type="inner"
      title={`${PLATFORM_LABELS[props.platform]}（按顺序，最多 6 张）`}
    >
      <Space direction="vertical" size="small" className="field-full">
        {props.urls.map((url, index) => (
          <Space key={`${url}-${index}`} align="center" wrap>
            <img
              src={url}
              alt=""
              style={{ width: 48, height: 96, objectFit: 'cover', borderRadius: 6 }}
            />
            <Input
              value={url}
              disabled={props.disabled}
              style={{ width: 420 }}
              onChange={(event) =>
                props.onChange(
                  props.urls.map((item, i) => (i === index ? event.target.value : item))
                )
              }
            />
            <Button
              danger
              disabled={props.disabled}
              onClick={() => props.onChange(props.urls.filter((_, i) => i !== index))}
            >
              删除
            </Button>
          </Space>
        ))}
        <Upload
          accept="image/png,image/jpeg,image/webp"
          showUploadList={false}
          disabled={props.disabled || uploading || props.urls.length >= 6}
          beforeUpload={(file) => {
            void upload(file);
            return false;
          }}
        >
          <Button loading={uploading} disabled={props.disabled || props.urls.length >= 6}>
            上传截图
          </Button>
        </Upload>
      </Space>
    </Card>
  );
}

function PromptSettingsCard(props: {
  prompt: BioLinkConfig['prompt'];
  disabled?: boolean;
  onPatch: (next: Partial<BioLinkConfig['prompt']>) => void;
}) {
  return (
    <Card size="small" title="聊天里的弹窗">
      <Space size="large" wrap align="center">
        <div>
          <Typography.Text>弹窗开关</Typography.Text>
          <br />
          <Switch
            checked={props.prompt.enabled}
            disabled={props.disabled}
            onChange={(enabled) => props.onPatch({ enabled })}
          />
        </div>
        <NumberField
          label="注册满"
          value={props.prompt.min_account_age_days}
          min={0}
          max={365}
          unit="天"
          disabled={props.disabled}
          onChange={(min_account_age_days) => props.onPatch({ min_account_age_days })}
        />
        <NumberField
          label="最多弹"
          value={props.prompt.max_shows}
          min={1}
          max={10}
          unit="次"
          disabled={props.disabled}
          onChange={(max_shows) => props.onPatch({ max_shows })}
        />
        <NumberField
          label="两次至少隔"
          value={props.prompt.min_interval_hours}
          min={1}
          max={720}
          unit="小时"
          disabled={props.disabled}
          onChange={(min_interval_hours) => props.onPatch({ min_interval_hours })}
        />
      </Space>
    </Card>
  );
}

export function BioLinkConfigEditor(props: BioLinkConfigEditorProps) {
  const { value } = props;
  const patch = (next: Partial<BioLinkConfig>) => props.onChange({ ...value, ...next });
  const patchPrompt = (next: Partial<BioLinkConfig['prompt']>) =>
    patch({ prompt: { ...value.prompt, ...next } });
  const bioLength = value.intro_text.length + 1 + SAMPLE_LINK_LENGTH;
  const capDays = value.cap_days ?? 3;
  const capCredits = value.daily_credits * capDays;

  return (
    <Space direction="vertical" size="middle" className="editor-stack">
      <Card size="small" title="开关与奖励">
        <Space size="large" wrap align="center">
          <div>
            <Typography.Text>功能开关</Typography.Text>
            <br />
            <Switch
              checked={value.enabled}
              disabled={props.disabled}
              onChange={(enabled) => patch({ enabled })}
            />
          </div>
          <NumberField
            label="每天产出"
            value={value.daily_credits}
            min={1}
            max={1000}
            unit="星尘"
            disabled={props.disabled}
            onChange={(daily_credits) => patch({ daily_credits })}
          />
          <NumberField
            label="容量上限"
            value={capDays}
            min={1}
            max={30}
            unit="天"
            disabled={props.disabled}
            onChange={(cap_days) => patch({ cap_days })}
          />
          <NumberField
            label="话术「每月最高」"
            value={value.monthly_credits}
            min={1}
            max={100000}
            unit="星尘"
            disabled={props.disabled}
            onChange={(monthly_credits) => patch({ monthly_credits })}
          />
        </Space>
        <Typography.Paragraph type="secondary" style={{ marginTop: 10, marginBottom: 0 }}>
          当前池子封顶 <b>{capCredits}</b> 星尘（每天 +{value.daily_credits}，满 {capDays}{' '}
          天停涨，需用户手动领取清空后次日继续涨）。
        </Typography.Paragraph>
      </Card>

      <Card size="small" title="复制内容">
        <Space direction="vertical" size="small" className="field-full">
          <Input
            value={value.intro_text}
            maxLength={60}
            disabled={props.disabled}
            onChange={(event) => patch({ intro_text: event.target.value })}
          />
          <Typography.Text type={bioLength > TELEGRAM_BIO_LIMIT ? 'danger' : 'secondary'}>
            链接前那句话；用户复制的是「这句话 + 空格 + 本人链接」，约 {bioLength} 字（Telegram
            简介上限 {TELEGRAM_BIO_LIMIT} 字）。检测只看链接，不看这句话。
          </Typography.Text>
        </Space>
      </Card>

      <PromptSettingsCard prompt={value.prompt} disabled={props.disabled} onPatch={patchPrompt} />

      <Card size="small" title="截图教程（没有图时只显示文字步骤）">
        <Space direction="vertical" size="middle" className="field-full">
          {(['ios', 'android'] as const).map((platform) => (
            <TutorialImages
              key={platform}
              platform={platform}
              urls={value.tutorial[platform]}
              disabled={props.disabled}
              onUploadImage={props.onUploadImage}
              onChange={(urls) => patch({ tutorial: { ...value.tutorial, [platform]: urls } })}
            />
          ))}
        </Space>
      </Card>
    </Space>
  );
}

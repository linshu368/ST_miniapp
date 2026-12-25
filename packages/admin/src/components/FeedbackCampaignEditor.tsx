import { useEffect, useMemo, useState } from 'react';
import { Alert, Checkbox, Form, Input, InputNumber, Modal, Space, Typography, message } from 'antd';
import {
  FEEDBACK_ANSWER_MAX,
  FEEDBACK_REWARD_MAX,
  FEEDBACK_TARGET_MAX,
  parseFeedbackTargetsText,
  type AdminFeedbackCampaign,
  type AdminFeedbackCampaignInput,
  type AdminFeedbackCampaignPublishedUpdate,
  type ClientSurface,
} from '@miniapp/shared';

const SURFACE_OPTIONS: Array<{ label: string; value: ClientSurface }> = [
  { label: 'Telegram', value: 'telegram' },
  { label: 'Web', value: 'web' },
  { label: 'Android', value: 'android' },
];

export interface FeedbackCampaignEditorProps {
  open: boolean;
  campaign: AdminFeedbackCampaign | null;
  saving: boolean;
  onCancel: () => void;
  onSaveDraft: (input: AdminFeedbackCampaignInput, id?: string) => Promise<void>;
  onSavePublished: (id: string, input: AdminFeedbackCampaignPublishedUpdate) => Promise<void>;
}

interface EditorFormState {
  name: string;
  title: string;
  body: string;
  placeholder: string;
  min_chars: number;
  max_chars: number;
  reward_credits: number;
  surfaces: ClientSurface[];
  targetsText: string;
  startsAtLocal: string;
  endsAtLocal: string;
}

function toLocalDatetimeInput(iso: string | null | undefined): string {
  if (!iso) return '';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '';
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

function localDatetimeToIso(local: string): string | null {
  const trimmed = local.trim();
  if (!trimmed) return null;
  const parsed = new Date(trimmed);
  return Number.isNaN(parsed.getTime()) ? null : parsed.toISOString();
}

function buildInitialState(campaign: AdminFeedbackCampaign | null): EditorFormState {
  if (!campaign) {
    return {
      name: '',
      title: '',
      body: '',
      placeholder: '写下你的想法…',
      min_chars: 10,
      max_chars: 500,
      reward_credits: 0,
      surfaces: ['telegram', 'web', 'android'],
      targetsText: '',
      startsAtLocal: '',
      endsAtLocal: '',
    };
  }
  return {
    name: campaign.name,
    title: campaign.title,
    body: campaign.body,
    placeholder: campaign.placeholder,
    min_chars: campaign.min_chars,
    max_chars: campaign.max_chars,
    reward_credits: campaign.reward_credits,
    surfaces: [...campaign.surfaces],
    targetsText: [...campaign.target_tg_ids, ...campaign.target_emails].join('\n'),
    startsAtLocal: toLocalDatetimeInput(campaign.starts_at),
    endsAtLocal: toLocalDatetimeInput(campaign.ends_at),
  };
}

function buildDraftPayload(
  form: EditorFormState,
  parsedTargets: ReturnType<typeof parseFeedbackTargetsText>
): { ok: true; data: AdminFeedbackCampaignInput } | { ok: false; error: string } {
  const name = form.name.trim();
  const title = form.title.trim();
  const body = form.body.trim();
  if (!name) return { ok: false, error: '内部名称不能为空' };
  if (!title || !body) return { ok: false, error: '弹窗标题和问题正文都不能为空' };
  if (form.surfaces.length === 0) return { ok: false, error: '请至少选择一个投放端' };
  if (parsedTargets.invalid.length > 0) {
    return { ok: false, error: `存在 ${parsedTargets.invalid.length} 个无效目标项，请先修正` };
  }
  const total = parsedTargets.tgIds.length + parsedTargets.emails.length;
  if (total < 1 || total > FEEDBACK_TARGET_MAX) {
    return { ok: false, error: `目标用户总数需在 1 到 ${FEEDBACK_TARGET_MAX} 之间` };
  }
  if (form.max_chars < form.min_chars) return { ok: false, error: '最大字数不能小于最小字数' };
  const startsAtIso = form.startsAtLocal.trim()
    ? localDatetimeToIso(form.startsAtLocal)
    : undefined;
  if (form.startsAtLocal.trim() && !startsAtIso) return { ok: false, error: '开始时间格式无效' };
  const endsAtIso = form.endsAtLocal.trim() ? localDatetimeToIso(form.endsAtLocal) : null;
  if (form.endsAtLocal.trim() && !endsAtIso) return { ok: false, error: '截止时间格式无效' };
  return {
    ok: true,
    data: {
      name,
      title,
      body,
      placeholder: form.placeholder.trim(),
      min_chars: form.min_chars,
      max_chars: form.max_chars,
      reward_credits: form.reward_credits,
      surfaces: form.surfaces,
      target_tg_ids: parsedTargets.tgIds,
      target_emails: parsedTargets.emails,
      ...(startsAtIso ? { starts_at: startsAtIso } : {}),
      ends_at: endsAtIso,
    },
  };
}

function CampaignTargetField({
  targetsText,
  parsedTargets,
  disabled,
  onChange,
}: {
  targetsText: string;
  parsedTargets: ReturnType<typeof parseFeedbackTargetsText>;
  disabled: boolean;
  onChange: (value: string) => void;
}) {
  return (
    <Form.Item label="目标用户（粘贴 Telegram 数字 ID 或邮箱，支持换行/逗号/空格混合）" required>
      <Input.TextArea
        rows={5}
        disabled={disabled}
        value={targetsText}
        onChange={(e) => onChange(e.target.value)}
        placeholder={'123456789\nalice@example.com, 987654321'}
      />
      <div style={{ marginTop: 6 }}>
        <Typography.Text type="secondary">
          已识别：TG ID {parsedTargets.tgIds.length} 个 · 邮箱 {parsedTargets.emails.length}{' '}
          个（合计 {parsedTargets.tgIds.length + parsedTargets.emails.length} /{' '}
          {FEEDBACK_TARGET_MAX}）
        </Typography.Text>
      </div>
      {parsedTargets.invalid.length > 0 ? (
        <Alert
          style={{ marginTop: 8 }}
          type="warning"
          showIcon
          message={`无法识别 ${parsedTargets.invalid.length} 项：${parsedTargets.invalid.slice(0, 8).join('、')}${parsedTargets.invalid.length > 8 ? '…' : ''}`}
        />
      ) : null}
    </Form.Item>
  );
}

function CampaignFormFields({
  form,
  parsedTargets,
  isPublishedOrEnded,
  onChange,
}: {
  form: EditorFormState;
  parsedTargets: ReturnType<typeof parseFeedbackTargetsText>;
  isPublishedOrEnded: boolean;
  onChange: (patch: Partial<EditorFormState>) => void;
}) {
  return (
    <Form layout="vertical">
      <Form.Item label="内部名称（仅后台可见，最多 60 字）" required>
        <Input
          maxLength={60}
          value={form.name}
          onChange={(e) => onChange({ name: e.target.value })}
          placeholder="例如：12月 Android 登录体验回访"
        />
      </Form.Item>
      <Form.Item label="弹窗标题（用户可见，最多 40 字）" required>
        <Input
          maxLength={40}
          disabled={isPublishedOrEnded}
          value={form.title}
          onChange={(e) => onChange({ title: e.target.value })}
          placeholder="例如：聊聊你最近的使用体验"
        />
      </Form.Item>
      <Form.Item label="问题正文（纯文本，最多 2000 字）" required>
        <Input.TextArea
          rows={4}
          maxLength={FEEDBACK_ANSWER_MAX}
          disabled={isPublishedOrEnded}
          value={form.body}
          onChange={(e) => onChange({ body: e.target.value })}
          placeholder="说明想收集的问题与背景（纯文本显示，支持换行）"
        />
      </Form.Item>
      <Form.Item label="输入框占位提示（最多 60 字）">
        <Input
          maxLength={60}
          disabled={isPublishedOrEnded}
          value={form.placeholder}
          onChange={(e) => onChange({ placeholder: e.target.value })}
        />
      </Form.Item>
      <Space wrap size="large" style={{ width: '100%' }}>
        <Form.Item label="最少字数">
          <InputNumber
            min={1}
            max={FEEDBACK_ANSWER_MAX}
            disabled={isPublishedOrEnded}
            value={form.min_chars}
            onChange={(v) => onChange({ min_chars: Number(v) || 1 })}
          />
        </Form.Item>
        <Form.Item label="最多字数">
          <InputNumber
            min={1}
            max={FEEDBACK_ANSWER_MAX}
            disabled={isPublishedOrEnded}
            value={form.max_chars}
            onChange={(v) => onChange({ max_chars: Number(v) || 500 })}
          />
        </Form.Item>
        <Form.Item label={`星尘奖励（0–${FEEDBACK_REWARD_MAX}）`}>
          <InputNumber
            min={0}
            max={FEEDBACK_REWARD_MAX}
            disabled={isPublishedOrEnded}
            value={form.reward_credits}
            onChange={(v) => onChange({ reward_credits: Number(v) || 0 })}
          />
        </Form.Item>
      </Space>
      <Form.Item label="投放端（多选，单账号跨端只弹一次）" required>
        <Checkbox.Group
          disabled={isPublishedOrEnded}
          options={SURFACE_OPTIONS}
          value={form.surfaces}
          onChange={(vals) => onChange({ surfaces: vals as ClientSurface[] })}
        />
      </Form.Item>
      <Space wrap size="large" style={{ width: '100%' }}>
        <Form.Item label="生效开始时间（留空则发布即生效）">
          <Input
            type="datetime-local"
            disabled={isPublishedOrEnded}
            value={form.startsAtLocal}
            onChange={(e) => onChange({ startsAtLocal: e.target.value })}
          />
        </Form.Item>
        <Form.Item label="截止时间（留空则手动结束前一直有效）">
          <Input
            type="datetime-local"
            value={form.endsAtLocal}
            onChange={(e) => onChange({ endsAtLocal: e.target.value })}
          />
        </Form.Item>
      </Space>
      <CampaignTargetField
        targetsText={form.targetsText}
        parsedTargets={parsedTargets}
        disabled={isPublishedOrEnded}
        onChange={(targetsText) => onChange({ targetsText })}
      />
    </Form>
  );
}

export function FeedbackCampaignEditor(props: FeedbackCampaignEditorProps) {
  const { open, campaign, saving, onCancel, onSaveDraft, onSavePublished } = props;
  const isPublishedOrEnded = Boolean(campaign && campaign.status !== 'draft');
  const [form, setForm] = useState<EditorFormState>(() => buildInitialState(campaign));

  useEffect(() => {
    if (open) setForm(buildInitialState(campaign));
  }, [open, campaign]);

  const parsedTargets = useMemo(
    () => parseFeedbackTargetsText(form.targetsText),
    [form.targetsText]
  );

  const handleSubmit = async () => {
    if (isPublishedOrEnded && campaign) {
      const name = form.name.trim();
      if (!name) return void message.error('内部名称不能为空');
      const endsAtIso = form.endsAtLocal.trim() ? localDatetimeToIso(form.endsAtLocal) : null;
      if (form.endsAtLocal.trim() && !endsAtIso) return void message.error('截止时间格式无效');
      await onSavePublished(campaign.id, { name, ends_at: endsAtIso });
      return;
    }
    const built = buildDraftPayload(form, parsedTargets);
    if (!built.ok) return void message.error(built.error);
    await onSaveDraft(built.data, campaign?.id);
  };

  return (
    <Modal
      open={open}
      width={680}
      destroyOnClose
      title={
        !campaign
          ? '新建定向反馈问卷'
          : isPublishedOrEnded
            ? '编辑已发布问卷（仅名称与截止时间）'
            : '编辑反馈问卷草稿'
      }
      okText={campaign ? '保存' : '保存草稿'}
      cancelText="取消"
      confirmLoading={saving}
      onCancel={onCancel}
      onOk={() => void handleSubmit()}
    >
      <Space direction="vertical" size="middle" style={{ width: '100%' }}>
        {isPublishedOrEnded ? (
          <Alert
            type="info"
            showIcon
            message="发布后仅可修改内部名称和截止时间；弹窗文案、奖励、投放端与目标名单已冻结以保证口径一致。"
          />
        ) : null}
        <CampaignFormFields
          form={form}
          parsedTargets={parsedTargets}
          isPublishedOrEnded={isPublishedOrEnded}
          onChange={(patch) => setForm((prev) => ({ ...prev, ...patch }))}
        />
      </Space>
    </Modal>
  );
}

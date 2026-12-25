import { Alert, Descriptions, Modal, Space, Typography } from 'antd';
import type { AdminFeedbackCampaign, AdminFeedbackCampaignPreview } from '@miniapp/shared';
import type { AdminEnvironment } from '../lib/environment';

export interface FeedbackPreviewState {
  campaign: AdminFeedbackCampaign;
  preview: AdminFeedbackCampaignPreview;
  staleWarning?: string;
}

export function FeedbackCampaignPreviewModal({
  state,
  environment,
  mutating,
  onCancel,
  onConfirm,
}: {
  state: FeedbackPreviewState | null;
  environment: AdminEnvironment;
  mutating: boolean;
  onCancel: () => void;
  onConfirm: () => void;
}) {
  return (
    <Modal
      open={Boolean(state)}
      width={620}
      title={state ? `发布前预览 · ${state.campaign.name}` : '发布前预览'}
      okText={environment === 'production' ? '确认发布到生产环境' : '确认发布'}
      okButtonProps={{
        danger: environment === 'production',
        disabled: !state || state.preview.matched_count === 0,
      }}
      cancelText="取消"
      confirmLoading={mutating}
      onCancel={onCancel}
      onOk={onConfirm}
    >
      {state ? (
        <Space direction="vertical" size="middle" style={{ width: '100%' }}>
          {state.staleWarning ? (
            <Alert type="warning" showIcon message={state.staleWarning} />
          ) : null}
          <Descriptions bordered size="small" column={2}>
            <Descriptions.Item label="命中唯一账号数">
              <strong>{state.preview.matched_count}</strong>
            </Descriptions.Item>
            <Descriptions.Item label="预计最大星尘成本">
              <strong>{state.preview.max_cost_credits} 星尘</strong>
            </Descriptions.Item>
            <Descriptions.Item label="投放端" span={2}>
              {state.campaign.surfaces.join(' / ')}
            </Descriptions.Item>
            <Descriptions.Item label="未匹配 TG ID">
              {state.preview.unmatched_tg_ids.length}
            </Descriptions.Item>
            <Descriptions.Item label="未匹配邮箱">
              {state.preview.unmatched_emails.length}
            </Descriptions.Item>
          </Descriptions>
          {state.preview.unmatched_tg_ids.length > 0 ||
          state.preview.unmatched_emails.length > 0 ? (
            <Alert
              type="warning"
              showIcon
              message="以下标识未在当前环境匹配到已注册账号（发布时将被跳过）："
              description={[
                state.preview.unmatched_tg_ids.length > 0
                  ? `TG ID: ${state.preview.unmatched_tg_ids.slice(0, 10).join(', ')}`
                  : null,
                state.preview.unmatched_emails.length > 0
                  ? `邮箱: ${state.preview.unmatched_emails.slice(0, 10).join(', ')}`
                  : null,
              ]
                .filter(Boolean)
                .join(' | ')}
            />
          ) : null}
          {state.preview.sample.length > 0 ? (
            <div>
              <Typography.Text strong>抽样命中账号（最多 10 条）：</Typography.Text>
              <ul style={{ marginTop: 6, paddingLeft: 18 }}>
                {state.preview.sample.map((s) => (
                  <li key={s.user_id}>
                    {s.tg_id ? `TG:${s.tg_id}` : ''}
                    {s.tg_id && s.masked_email ? ' · ' : ''}
                    {s.masked_email ?? ''}（按 {s.matched_by} 命中）
                  </li>
                ))}
              </ul>
            </div>
          ) : (
            <Alert type="error" showIcon message="没有匹配到任何已注册账号，无法发布。" />
          )}
        </Space>
      ) : null}
    </Modal>
  );
}

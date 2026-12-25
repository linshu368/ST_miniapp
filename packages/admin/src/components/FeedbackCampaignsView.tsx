import { useCallback, useEffect, useMemo, useState } from 'react';
import type { SupabaseClient } from '@supabase/supabase-js';
import {
  Alert,
  Button,
  Card,
  Descriptions,
  Modal,
  Popconfirm,
  Space,
  Table,
  Tag,
  Typography,
  message,
  type TableProps,
} from 'antd';
import {
  AdminHttpError,
  createFeedbackCampaign,
  deleteFeedbackCampaign,
  endFeedbackCampaign,
  listFeedbackCampaigns,
  previewFeedbackCampaign,
  publishFeedbackCampaign,
  updateFeedbackCampaign,
} from '@miniapp/admin-client';
import type {
  AdminFeedbackCampaign,
  AdminFeedbackCampaignInput,
  AdminFeedbackCampaignPreview,
  AdminFeedbackCampaignPublishedUpdate,
  FeedbackCampaignStatus,
} from '@miniapp/shared';
import { getAdminApiUrl, type AdminEnvironment } from '../lib/environment';
import { FeedbackCampaignEditor } from './FeedbackCampaignEditor';
import { FeedbackCampaignResponses } from './FeedbackCampaignResponses';

interface FeedbackCampaignsViewProps {
  client: SupabaseClient;
  environment: AdminEnvironment;
  canWrite: boolean;
}

interface PreviewState {
  campaign: AdminFeedbackCampaign;
  preview: AdminFeedbackCampaignPreview;
  staleWarning?: string;
}

interface CampaignActionHandlers {
  canWrite: boolean;
  mutating: boolean;
  onEdit: (row: AdminFeedbackCampaign) => void;
  onPreview: (row: AdminFeedbackCampaign) => void;
  onDelete: (row: AdminFeedbackCampaign) => void;
  onResponses: (row: AdminFeedbackCampaign) => void;
  onEnd: (row: AdminFeedbackCampaign) => void;
}

const STATUS_META: Record<FeedbackCampaignStatus, { color: string; label: string }> = {
  draft: { color: 'default', label: '草稿' },
  published: { color: 'green', label: '进行中' },
  ended: { color: 'red', label: '已结束' },
};

function formatDate(value: string | null): string {
  return value ? new Date(value).toLocaleString('zh-CN', { hour12: false }) : '—';
}

function CampaignRowActions({
  row,
  handlers,
}: {
  row: AdminFeedbackCampaign;
  handlers: CampaignActionHandlers;
}) {
  return (
    <Space size={4} wrap>
      <Button size="small" disabled={!handlers.canWrite} onClick={() => handlers.onEdit(row)}>
        编辑
      </Button>
      {row.status === 'draft' ? (
        <>
          <Button
            size="small"
            type="primary"
            disabled={!handlers.canWrite}
            loading={handlers.mutating}
            onClick={() => handlers.onPreview(row)}
          >
            预览发布
          </Button>
          <Popconfirm
            title="确认删除这份草稿？"
            okText="删除"
            cancelText="取消"
            onConfirm={() => handlers.onDelete(row)}
          >
            <Button size="small" danger disabled={!handlers.canWrite}>
              删除
            </Button>
          </Popconfirm>
        </>
      ) : (
        <>
          <Button size="small" onClick={() => handlers.onResponses(row)}>
            回复明细
          </Button>
          {row.status === 'published' ? (
            <Popconfirm
              title="确认立即结束问卷？"
              description="结束后未弹出的用户将不再看到弹窗，已回收数据保留。"
              okText="结束"
              cancelText="取消"
              onConfirm={() => handlers.onEnd(row)}
            >
              <Button size="small" danger disabled={!handlers.canWrite}>
                结束
              </Button>
            </Popconfirm>
          ) : null}
        </>
      )}
    </Space>
  );
}

function buildCampaignColumns(
  handlers: CampaignActionHandlers
): TableProps<AdminFeedbackCampaign>['columns'] {
  return [
    {
      title: '问卷名称 / 标题',
      key: 'name',
      render: (_v, row) => (
        <Space direction="vertical" size={0}>
          <Typography.Text strong>{row.name}</Typography.Text>
          <Typography.Text type="secondary" style={{ fontSize: 12 }}>
            {row.title}
          </Typography.Text>
        </Space>
      ),
    },
    {
      title: '状态',
      dataIndex: 'status',
      width: 90,
      render: (status: FeedbackCampaignStatus) => (
        <Tag color={STATUS_META[status].color}>{STATUS_META[status].label}</Tag>
      ),
    },
    {
      title: '投放端',
      dataIndex: 'surfaces',
      width: 150,
      render: (surfaces: string[]) => (
        <Space size={4} wrap>
          {surfaces.map((s) => (
            <Tag key={s}>{s}</Tag>
          ))}
        </Space>
      ),
    },
    {
      title: '奖励',
      dataIndex: 'reward_credits',
      width: 90,
      render: (v: number) => (v > 0 ? `+${v} 星尘` : '无奖励'),
    },
    {
      title: '目标 / 已弹 / 已交 / 已关',
      key: 'funnel',
      width: 190,
      render: (_v, row) =>
        row.status === 'draft' ? (
          <Typography.Text type="secondary">
            名单 {row.target_tg_ids.length + row.target_emails.length} 条
          </Typography.Text>
        ) : (
          <Typography.Text>
            {row.stats.target_count} /{' '}
            {row.stats.shown_count + row.stats.submitted_count + row.stats.dismissed_count} /{' '}
            {row.stats.submitted_count} / {row.stats.dismissed_count}
          </Typography.Text>
        ),
    },
    {
      title: '已发星尘',
      key: 'credits',
      width: 90,
      render: (_v, r) => r.stats.total_credits_granted,
    },
    {
      title: '发布 / 截止时间',
      key: 'time',
      width: 175,
      render: (_v, row) => (
        <Space direction="vertical" size={0} style={{ fontSize: 12 }}>
          <span>发：{formatDate(row.published_at)}</span>
          <span>止：{formatDate(row.ends_at)}</span>
        </Space>
      ),
    },
    {
      title: '操作',
      key: 'actions',
      width: 240,
      render: (_v, row) => <CampaignRowActions row={row} handlers={handlers} />,
    },
  ];
}

function FeedbackPreviewModal({
  state,
  environment,
  mutating,
  onCancel,
  onConfirm,
}: {
  state: PreviewState | null;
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

function useFeedbackCampaignsState(client: SupabaseClient, apiBaseUrl: string) {
  const [items, setItems] = useState<AdminFeedbackCampaign[]>([]);
  const [loading, setLoading] = useState(true);
  const [mutating, setMutating] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [previewModal, setPreviewModal] = useState<PreviewState | null>(null);

  const reload = useCallback(async () => {
    setLoading(true);
    try {
      setItems(await listFeedbackCampaigns(client, apiBaseUrl));
      setError(null);
    } catch (err) {
      setError(err instanceof Error ? err.message : '加载反馈问卷列表失败');
    } finally {
      setLoading(false);
    }
  }, [apiBaseUrl, client]);

  useEffect(() => {
    void reload();
  }, [reload]);

  const runAction = useCallback(
    async (task: () => Promise<void>, successText?: string) => {
      setMutating(true);
      try {
        await task();
        if (successText) message.success(successText);
        await reload();
      } catch (err) {
        message.error(err instanceof Error ? err.message : '操作失败');
      } finally {
        setMutating(false);
      }
    },
    [reload]
  );

  const openPreview = useCallback(
    async (campaign: AdminFeedbackCampaign, staleWarning?: string) => {
      setMutating(true);
      try {
        const preview = await previewFeedbackCampaign(client, apiBaseUrl, campaign.id);
        setPreviewModal({ campaign, preview, staleWarning });
      } catch (err) {
        message.error(err instanceof Error ? err.message : '解析目标用户失败');
      } finally {
        setMutating(false);
      }
    },
    [apiBaseUrl, client]
  );

  const confirmPublish = useCallback(async () => {
    if (!previewModal) return;
    setMutating(true);
    try {
      const res = await publishFeedbackCampaign(
        client,
        apiBaseUrl,
        previewModal.campaign.id,
        previewModal.preview.fingerprint
      );
      message.success(`已发布，锁定 ${res.matched_count} 个目标账号`);
      setPreviewModal(null);
      await reload();
    } catch (err) {
      if (err instanceof AdminHttpError && err.status === 409 && err.code === 'TARGET_CHANGED') {
        await openPreview(
          previewModal.campaign,
          '目标名单解析结果已变化，已重新刷新预览，请核对后再次确认发布。'
        );
        return;
      }
      message.error(err instanceof Error ? err.message : '发布失败');
    } finally {
      setMutating(false);
    }
  }, [apiBaseUrl, client, openPreview, previewModal, reload]);

  return {
    items,
    loading,
    mutating,
    error,
    previewModal,
    setPreviewModal,
    reload,
    runAction,
    openPreview,
    confirmPublish,
  };
}

export function FeedbackCampaignsView(props: FeedbackCampaignsViewProps) {
  const apiBaseUrl = getAdminApiUrl(props.environment);
  const state = useFeedbackCampaignsState(props.client, apiBaseUrl);
  const [editorTarget, setEditorTarget] = useState<{
    open: boolean;
    campaign: AdminFeedbackCampaign | null;
  }>({
    open: false,
    campaign: null,
  });
  const [responsesTarget, setResponsesTarget] = useState<AdminFeedbackCampaign | null>(null);

  const columns = useMemo(
    () =>
      buildCampaignColumns({
        canWrite: props.canWrite,
        mutating: state.mutating,
        onEdit: (row) => setEditorTarget({ open: true, campaign: row }),
        onPreview: (row) => void state.openPreview(row),
        onDelete: (row) =>
          void state.runAction(
            () => deleteFeedbackCampaign(props.client, apiBaseUrl, row.id),
            '草稿已删除'
          ),
        onResponses: (row) => setResponsesTarget(row),
        onEnd: (row) =>
          void state.runAction(async () => {
            await endFeedbackCampaign(props.client, apiBaseUrl, row.id);
          }, '问卷已结束，未弹出用户将不再看到弹窗'),
      }),
    [apiBaseUrl, props.canWrite, props.client, state]
  );

  return (
    <Card
      title="定向反馈收集"
      extra={
        <Space>
          <Button onClick={() => void state.reload()} loading={state.loading}>
            刷新
          </Button>
          <Button
            type="primary"
            disabled={!props.canWrite}
            onClick={() => setEditorTarget({ open: true, campaign: null })}
          >
            新建问卷
          </Button>
        </Space>
      }
    >
      <Space direction="vertical" size="middle" style={{ width: '100%' }}>
        {state.error ? <Alert type="error" showIcon message={state.error} /> : null}
        <Typography.Text type="secondary">
          向指定 Telegram ID /
          邮箱账号一次性弹窗收集文字反馈，提交后自动发放星尘奖励并记入账本（survey_reward）。
        </Typography.Text>
        <Table<AdminFeedbackCampaign>
          rowKey="id"
          loading={state.loading}
          dataSource={state.items}
          pagination={{ pageSize: 20 }}
          columns={columns}
        />
      </Space>
      <FeedbackCampaignEditor
        open={editorTarget.open}
        campaign={editorTarget.campaign}
        saving={state.mutating}
        onCancel={() => setEditorTarget({ open: false, campaign: null })}
        onSaveDraft={async (input: AdminFeedbackCampaignInput, id?: string) => {
          await state.runAction(
            async () => {
              if (id) await updateFeedbackCampaign(props.client, apiBaseUrl, id, input);
              else await createFeedbackCampaign(props.client, apiBaseUrl, input);
              setEditorTarget({ open: false, campaign: null });
            },
            id ? '问卷草稿已更新' : '问卷草稿已创建'
          );
        }}
        onSavePublished={async (id: string, input: AdminFeedbackCampaignPublishedUpdate) => {
          await state.runAction(async () => {
            await updateFeedbackCampaign(props.client, apiBaseUrl, id, input);
            setEditorTarget({ open: false, campaign: null });
          }, '问卷信息已更新');
        }}
      />
      <FeedbackCampaignResponses
        open={Boolean(responsesTarget)}
        campaign={responsesTarget}
        client={props.client}
        apiBaseUrl={apiBaseUrl}
        onClose={() => setResponsesTarget(null)}
      />
      <FeedbackPreviewModal
        state={state.previewModal}
        environment={props.environment}
        mutating={state.mutating}
        onCancel={() => state.setPreviewModal(null)}
        onConfirm={() => void state.confirmPublish()}
      />
    </Card>
  );
}

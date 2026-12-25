import { useCallback, useEffect, useState } from 'react';
import type { SupabaseClient } from '@supabase/supabase-js';
import {
  Alert,
  Button,
  Drawer,
  Input,
  Select,
  Space,
  Table,
  Tag,
  Typography,
  message,
  type TableProps,
} from 'antd';
import { formatFeedbackDeliveriesCsv, listFeedbackCampaignDeliveries } from '@miniapp/admin-client';
import type {
  AdminFeedbackCampaign,
  AdminFeedbackDeliveryRow,
  FeedbackDeliveryStatus,
} from '@miniapp/shared';

const CSV_EXPORT_MAX_ROWS = 5_000;
const PAGE_SIZE = 50;

const STATUS_OPTIONS: Array<{ value: FeedbackDeliveryStatus | ''; label: string }> = [
  { value: '', label: '全部状态' },
  { value: 'submitted', label: '已提交' },
  { value: 'shown', label: '已弹出未提交' },
  { value: 'dismissed', label: '已关闭跳过' },
  { value: 'pending', label: '待弹出' },
];

const STATUS_TAG: Record<FeedbackDeliveryStatus, { color: string; label: string }> = {
  pending: { color: 'default', label: '待弹出' },
  shown: { color: 'processing', label: '已弹出' },
  dismissed: { color: 'warning', label: '已关闭' },
  submitted: { color: 'success', label: '已提交' },
};

function formatTime(value: string | null): string {
  return value ? new Date(value).toLocaleString('zh-CN', { hour12: false }) : '—';
}

const DELIVERY_COLUMNS: TableProps<AdminFeedbackDeliveryRow>['columns'] = [
  {
    title: '用户标识',
    key: 'identity',
    width: 200,
    render: (_v, row) => (
      <Space direction="vertical" size={0}>
        {row.tg_id ? <Typography.Text code>TG:{row.tg_id}</Typography.Text> : null}
        {row.email ? <Typography.Text>{row.email}</Typography.Text> : null}
        <Typography.Text type="secondary" style={{ fontSize: 11 }}>
          命中：{row.matched_by === 'tg_id' ? 'TG ID' : '邮箱'}
        </Typography.Text>
      </Space>
    ),
  },
  {
    title: '状态 / 端',
    key: 'status',
    width: 120,
    render: (_v, row) => (
      <Space direction="vertical" size={2}>
        <Tag color={STATUS_TAG[row.status].color}>{STATUS_TAG[row.status].label}</Tag>
        {row.shown_surface ? <Tag>{row.shown_surface}</Tag> : null}
      </Space>
    ),
  },
  {
    title: '回复内容',
    dataIndex: 'answer_text',
    render: (text: string | null) =>
      text ? (
        <Typography.Paragraph
          style={{ marginBottom: 0, whiteSpace: 'pre-wrap' }}
          ellipsis={{ rows: 3, expandable: true, symbol: '展开' }}
        >
          {text}
        </Typography.Paragraph>
      ) : (
        <Typography.Text type="secondary">—</Typography.Text>
      ),
  },
  {
    title: '奖励',
    dataIndex: 'credits',
    width: 80,
    render: (v: number) => (v > 0 ? `+${v}` : '0'),
  },
  {
    title: '弹出 / 提交时间',
    key: 'times',
    width: 170,
    render: (_v, row) => (
      <Space direction="vertical" size={0} style={{ fontSize: 12 }}>
        <span>弹：{formatTime(row.shown_at)}</span>
        <span>交：{formatTime(row.submitted_at)}</span>
      </Space>
    ),
  },
];

async function downloadDeliveriesCsv(input: {
  client: SupabaseClient;
  apiBaseUrl: string;
  campaignId: string;
  statusFilter: FeedbackDeliveryStatus | '';
  query: string;
}): Promise<{ count: number; truncated: boolean }> {
  const collected: AdminFeedbackDeliveryRow[] = [];
  let cursor: string | undefined;
  let truncated = false;
  while (collected.length < CSV_EXPORT_MAX_ROWS) {
    const res = await listFeedbackCampaignDeliveries(
      input.client,
      input.apiBaseUrl,
      input.campaignId,
      {
        ...(input.statusFilter ? { status: input.statusFilter } : {}),
        ...(input.query ? { q: input.query } : {}),
        ...(cursor ? { cursor } : {}),
        limit: 200,
      }
    );
    collected.push(...res.items);
    if (!res.next_cursor) break;
    if (collected.length >= CSV_EXPORT_MAX_ROWS) {
      truncated = true;
      break;
    }
    cursor = res.next_cursor;
  }
  const csv = '\uFEFF' + formatFeedbackDeliveriesCsv(collected.slice(0, CSV_EXPORT_MAX_ROWS));
  const blob = new Blob([csv], { type: 'text/csv;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement('a');
  anchor.href = url;
  anchor.download = `feedback-${input.campaignId.slice(0, 8)}.csv`;
  anchor.click();
  URL.revokeObjectURL(url);
  return { count: Math.min(collected.length, CSV_EXPORT_MAX_ROWS), truncated };
}

export interface FeedbackCampaignResponsesProps {
  open: boolean;
  campaign: AdminFeedbackCampaign | null;
  client: SupabaseClient;
  apiBaseUrl: string;
  onClose: () => void;
}

export function FeedbackCampaignResponses(props: FeedbackCampaignResponsesProps) {
  const { open, campaign, client, apiBaseUrl, onClose } = props;
  const [statusFilter, setStatusFilter] = useState<FeedbackDeliveryStatus | ''>('');
  const [searchInput, setSearchInput] = useState('');
  const [appliedQuery, setAppliedQuery] = useState('');
  const [rows, setRows] = useState<AdminFeedbackDeliveryRow[]>([]);
  const [nextCursor, setNextCursor] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [exporting, setExporting] = useState(false);

  const loadPage = useCallback(
    async (cursor?: string) => {
      if (!campaign) return;
      setLoading(true);
      try {
        const res = await listFeedbackCampaignDeliveries(client, apiBaseUrl, campaign.id, {
          ...(statusFilter ? { status: statusFilter } : {}),
          ...(appliedQuery ? { q: appliedQuery } : {}),
          ...(cursor ? { cursor } : {}),
          limit: PAGE_SIZE,
        });
        setRows((prev) => (cursor ? [...prev, ...res.items] : res.items));
        setNextCursor(res.next_cursor);
      } catch (err) {
        message.error(err instanceof Error ? err.message : '加载投递与回复失败');
      } finally {
        setLoading(false);
      }
    },
    [apiBaseUrl, appliedQuery, campaign, client, statusFilter]
  );

  useEffect(() => {
    if (!open || !campaign) return;
    setRows([]);
    setNextCursor(null);
    void loadPage();
  }, [open, campaign, loadPage]);

  const handleExportCsv = async () => {
    if (!campaign) return;
    setExporting(true);
    try {
      const { count, truncated } = await downloadDeliveriesCsv({
        client,
        apiBaseUrl,
        campaignId: campaign.id,
        statusFilter,
        query: appliedQuery,
      });
      if (truncated) {
        message.warning(
          `网页端最多导出 ${CSV_EXPORT_MAX_ROWS} 条，超出部分请使用 CLI：pnpm admin feedback responses ${campaign.id} --format csv`
        );
      } else {
        message.success(`已导出 ${count} 条记录`);
      }
    } catch (err) {
      message.error(err instanceof Error ? err.message : '导出失败');
    } finally {
      setExporting(false);
    }
  };

  return (
    <Drawer
      open={open}
      width={980}
      title={campaign ? `回复与投递明细 · ${campaign.name}` : '回复与投递明细'}
      onClose={onClose}
      extra={
        <Button loading={exporting} onClick={() => void handleExportCsv()}>
          导出 CSV
        </Button>
      }
    >
      <Space direction="vertical" size="middle" style={{ width: '100%' }}>
        {campaign ? (
          <Alert
            type="info"
            message={`目标 ${campaign.stats.target_count} · 待弹 ${campaign.stats.pending_count} · 已弹 ${campaign.stats.shown_count} · 已关闭 ${campaign.stats.dismissed_count} · 已提交 ${campaign.stats.submitted_count} · 已发星尘 ${campaign.stats.total_credits_granted}`}
          />
        ) : null}
        <Space wrap>
          <Select
            style={{ width: 150 }}
            value={statusFilter}
            options={STATUS_OPTIONS}
            onChange={(val) => setStatusFilter(val)}
          />
          <Input.Search
            allowClear
            style={{ width: 260 }}
            placeholder="按 TG ID 或邮箱搜索"
            value={searchInput}
            onChange={(e) => setSearchInput(e.target.value)}
            onSearch={(val) => setAppliedQuery(val.trim())}
          />
          <Button onClick={() => void loadPage()}>刷新</Button>
        </Space>
        <Table<AdminFeedbackDeliveryRow>
          rowKey="user_id"
          size="small"
          loading={loading}
          dataSource={rows}
          pagination={false}
          columns={DELIVERY_COLUMNS}
        />
        {nextCursor ? (
          <div style={{ textAlign: 'center' }}>
            <Button loading={loading} onClick={() => void loadPage(nextCursor)}>
              加载更多
            </Button>
          </div>
        ) : null}
      </Space>
    </Drawer>
  );
}

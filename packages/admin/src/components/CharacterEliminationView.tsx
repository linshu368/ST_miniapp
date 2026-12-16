import { useCallback, useEffect, useState } from 'react';
import type { SupabaseClient } from '@supabase/supabase-js';
import {
  Alert,
  Button,
  Card,
  Empty,
  Input,
  InputNumber,
  Modal,
  Popconfirm,
  Space,
  Spin,
  Table,
  Tag,
  Typography,
  message,
} from 'antd';
import {
  eliminateCharacters,
  listCharacterEliminationCandidates,
  type CharacterEliminationCandidate,
  type EliminationCustomNotification,
  type EliminationNotificationsMap,
} from '@miniapp/admin-client';
import type { AdminEnvironment } from '../lib/environment';

interface CharacterEliminationViewProps {
  client: SupabaseClient;
  environment: AdminEnvironment;
  canWrite: boolean;
}

const CHANNEL_TAG: Record<string, { color: string; label: string }> = {
  fast: { color: 'red', label: '快通道(10人+极差)' },
  slow: { color: 'orange', label: '慢通道(连续两周)' },
  watch: { color: 'default', label: '观察中' },
};

interface NoticeModalState {
  open: boolean;
  characterId: string;
  characterName: string;
  title: string;
  body: string;
}

const CLOSED_MODAL: NoticeModalState = {
  open: false,
  characterId: '',
  characterName: '',
  title: '',
  body: '',
};

function defaultPlainNotice(cardName: string): EliminationCustomNotification {
  return {
    title: `关于《${cardName.slice(0, 40)}》先转为私密调整的说明`,
    body:
      `你好呀，首先感谢你在平台用心创作并分享《${cardName}》！\n\n` +
      '为了和大家一起维护好推荐大厅的内容体验，我们会定期查看老玩家点进角色卡之后的实际聊天情况。从近期大家试玩这张卡的反馈来看，点进来后能够顺畅聊过 5 句以上、或者隔天还惦记着回来接着玩的人还比较少，目前暂时还没达到大厅持续公开展示的标准，因此我们先帮把这张卡从「公开」切回「私密」状态。\n\n' +
      '请放心，转为私密不会影响任何已有权益：之前产生的收益和聊天记录全部保留，你自己以及之前聊过这张卡的玩家依然可以照常继续对话。等你调整满意后，随时在「我的创作」重新点公开即可，新版上架后依然会有公平的推荐机会！',
  };
}

export function CharacterEliminationView(props: CharacterEliminationViewProps) {
  const [rows, setRows] = useState<CharacterEliminationCandidate[]>([]);
  const [limit, setLimit] = useState(40);
  const [loading, setLoading] = useState(true);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [selectedIds, setSelectedIds] = useState<string[]>([]);
  const [notices, setNotices] = useState<EliminationNotificationsMap>({});
  const [modal, setModal] = useState<NoticeModalState>(CLOSED_MODAL);

  const reload = useCallback(async () => {
    setLoading(true);
    try {
      setRows(await listCharacterEliminationCandidates(props.client, limit));
      setError(null);
    } catch (err) {
      setError(err instanceof Error ? err.message : '淘汰候选加载失败');
    } finally {
      setLoading(false);
    }
  }, [props.client, limit]);

  useEffect(() => {
    void reload();
  }, [reload]);

  const openNoticeModal = (record: CharacterEliminationCandidate) => {
    const existing = notices[record.character_id] ?? defaultPlainNotice(record.character_name);
    setModal({
      open: true,
      characterId: record.character_id,
      characterName: record.character_name,
      title: existing.title ?? '',
      body: existing.body,
    });
  };

  const saveNoticeModal = () => {
    const body = modal.body.trim();
    const title = modal.title.trim();
    if (!body) {
      message.error('通知正文不能为空');
      return;
    }
    setNotices((prev) => ({
      ...prev,
      [modal.characterId]: title ? { title, body } : { body },
    }));
    setModal(CLOSED_MODAL);
  };

  const runEliminate = async (ids: string[]) => {
    if (ids.length === 0) return;
    setSubmitting(true);
    try {
      const scopedNotices: EliminationNotificationsMap = {};
      for (const id of ids) {
        if (notices[id]) scopedNotices[id] = notices[id]!;
      }
      const res = await eliminateCharacters(props.client, ids, scopedNotices);
      message.success(`已处理 ${res.items.length} 张角色卡（布局版本 v${res.layout_version}）`);
      setSelectedIds((prev) => prev.filter((id) => !ids.includes(id)));
      await reload();
    } catch (err) {
      message.error(err instanceof Error ? err.message : '淘汰执行失败');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <Card
      title="角色卡质量淘汰与创作者通知"
      extra={
        <EliminationToolbar
          limit={limit}
          loading={loading}
          submitting={submitting}
          canWrite={props.canWrite}
          selectedCount={selectedIds.length}
          onLimitChange={setLimit}
          onReload={() => void reload()}
          onEliminateSelected={() => void runEliminate(selectedIds)}
        />
      }
    >
      <Space direction="vertical" size="middle" style={{ width: '100%' }}>
        <Typography.Paragraph type="secondary" style={{ marginBottom: 0 }}>
          快通道要求资深玩家数 ≥ 10 且留存深度分 &lt;
          18；玩家自创卡（UGC）可点击「定制通知」编辑一对一通俗反馈文案，执行淘汰时原子转私密并发送站内个人通知。
        </Typography.Paragraph>
        {error ? <Alert type="error" showIcon message={error} /> : null}
        {loading ? (
          <Spin />
        ) : rows.length === 0 ? (
          <Empty description="暂无待处理或观察中的低留存候选角色卡" />
        ) : (
          <CandidateTable
            rows={rows}
            canWrite={props.canWrite}
            submitting={submitting}
            selectedIds={selectedIds}
            notices={notices}
            onSelectChange={setSelectedIds}
            onEditNotice={openNoticeModal}
            onEliminateOne={(id) => void runEliminate([id])}
          />
        )}
      </Space>
      <NoticeEditorModal
        state={modal}
        onChange={setModal}
        onSave={saveNoticeModal}
        onCancel={() => setModal(CLOSED_MODAL)}
      />
    </Card>
  );
}

function EliminationToolbar(props: {
  limit: number;
  loading: boolean;
  submitting: boolean;
  canWrite: boolean;
  selectedCount: number;
  onLimitChange: (limit: number) => void;
  onReload: () => void;
  onEliminateSelected: () => void;
}) {
  return (
    <Space>
      <span>条数</span>
      <InputNumber
        min={5}
        max={100}
        value={props.limit}
        onChange={(v) => props.onLimitChange(v ?? 40)}
        style={{ width: 76 }}
      />
      <Button onClick={props.onReload} disabled={props.loading || props.submitting}>
        刷新
      </Button>
      <Popconfirm
        title={`确认处理已选中的 ${props.selectedCount} 张角色卡？`}
        description="官方卡直接归档下架；玩家 UGC 卡自动转私密并向作者发送站内个人通知。"
        okText="确认执行"
        cancelText="取消"
        okButtonProps={{ danger: true }}
        disabled={!props.canWrite || props.selectedCount === 0 || props.submitting}
        onConfirm={props.onEliminateSelected}
      >
        <Button
          type="primary"
          danger
          loading={props.submitting}
          disabled={!props.canWrite || props.selectedCount === 0}
        >
          淘汰选中 ({props.selectedCount})
        </Button>
      </Popconfirm>
    </Space>
  );
}

function CandidateTable(props: {
  rows: CharacterEliminationCandidate[];
  canWrite: boolean;
  submitting: boolean;
  selectedIds: string[];
  notices: EliminationNotificationsMap;
  onSelectChange: (ids: string[]) => void;
  onEditNotice: (record: CharacterEliminationCandidate) => void;
  onEliminateOne: (id: string) => void;
}) {
  return (
    <Table<CharacterEliminationCandidate>
      rowKey="character_id"
      size="small"
      dataSource={props.rows}
      pagination={{ pageSize: 20 }}
      rowSelection={{
        selectedRowKeys: props.selectedIds,
        onChange: (keys) => props.onSelectChange(keys.map(String)),
      }}
      columns={[
        {
          title: '通道',
          dataIndex: 'elimination_channel',
          width: 145,
          render: (ch: string | null | undefined, r) => {
            const info = ch ? CHANNEL_TAG[ch] : undefined;
            if (info) return <Tag color={info.color}>{info.label}</Tag>;
            return r.is_unattended ? <Tag color="purple">高曝光无人点</Tag> : <Tag>其他</Tag>;
          },
        },
        {
          title: '来源',
          dataIndex: 'is_ugc',
          width: 115,
          render: (ugc: boolean) =>
            ugc ? <Tag color="blue">UGC(转私密)</Tag> : <Tag>官方(归档)</Tag>,
        },
        { title: '角色名称', dataIndex: 'character_name' },
        {
          title: '资深玩家(n_eff)',
          width: 120,
          render: (_v, r) => `${r.n_c} 人 (${Number(r.n_eff).toFixed(1)})`,
        },
        {
          title: '留存分',
          dataIndex: 'depth_score',
          width: 75,
          render: (v: number) => Number(v).toFixed(1),
        },
        {
          title: '总分',
          dataIndex: 'score',
          width: 75,
          render: (v: number) => Number(v).toFixed(2),
        },
        {
          title: '操作',
          width: 180,
          render: (_v, r) => (
            <Space size="small">
              {r.is_ugc ? (
                <Button size="small" onClick={() => props.onEditNotice(r)}>
                  {props.notices[r.character_id] ? '已定制通知' : '定制通知'}
                </Button>
              ) : null}
              <Popconfirm
                title={`确认处理《${r.character_name}》？`}
                okText="确认"
                cancelText="取消"
                okButtonProps={{ danger: true }}
                disabled={!props.canWrite || props.submitting}
                onConfirm={() => props.onEliminateOne(r.character_id)}
              >
                <Button size="small" danger disabled={!props.canWrite || props.submitting}>
                  淘汰
                </Button>
              </Popconfirm>
            </Space>
          ),
        },
      ]}
    />
  );
}

function NoticeEditorModal(props: {
  state: NoticeModalState;
  onChange: (next: NoticeModalState) => void;
  onSave: () => void;
  onCancel: () => void;
}) {
  return (
    <Modal
      open={props.state.open}
      title={`定制创作者通知：《${props.state.characterName}》`}
      okText="保存文案"
      cancelText="取消"
      width={620}
      onOk={props.onSave}
      onCancel={props.onCancel}
    >
      <Space direction="vertical" size="middle" style={{ width: '100%' }}>
        <Input
          value={props.state.title}
          maxLength={120}
          placeholder="通知标题（1–120 字）"
          onChange={(e) => props.onChange({ ...props.state, title: e.target.value })}
        />
        <Input.TextArea
          value={props.state.body}
          maxLength={4000}
          rows={10}
          placeholder="通俗温和的站内个人通知正文（1–4000 字）"
          onChange={(e) => props.onChange({ ...props.state, body: e.target.value })}
        />
      </Space>
    </Modal>
  );
}

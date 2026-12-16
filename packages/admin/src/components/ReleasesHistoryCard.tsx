import { Card, Table, Tag } from 'antd';
import { configMetadata, type ConfigRelease, type ManagedConfigKey } from '@miniapp/admin-client';
import { formatDate, getReleaseChangeSummary } from '../lib/configReleaseDiff';
import { ReleaseChangeDetails } from './ReleaseChangeDetails';

export function ReleasesHistoryCard(props: { releases: ConfigRelease[] }) {
  const { releases } = props;
  return (
    <Card title="发布历史">
      <Table
        rowKey="id"
        dataSource={releases}
        pagination={{ pageSize: 20 }}
        columns={[
          {
            title: '配置',
            dataIndex: 'config_key',
            render: (key: ManagedConfigKey) => configMetadata[key]?.label ?? key,
          },
          { title: '版本', dataIndex: 'runtime_version' },
          {
            title: '类型',
            render: (_value, release: ConfigRelease) =>
              release.rollback_of_release_id ? <Tag color="orange">回滚</Tag> : <Tag>发布</Tag>,
          },
          {
            title: '操作人',
            dataIndex: 'released_by_name',
            render: (name: string | null) => name ?? '历史记录未标注',
          },
          {
            title: '修改内容',
            render: (_value, release: ConfigRelease) => getReleaseChangeSummary(releases, release),
          },
          {
            title: '时间',
            dataIndex: 'released_at',
            render: formatDate,
          },
        ]}
        expandable={{
          expandedRowRender: (release) => (
            <ReleaseChangeDetails release={release} allReleases={releases} />
          ),
          rowExpandable: () => true,
        }}
      />
    </Card>
  );
}

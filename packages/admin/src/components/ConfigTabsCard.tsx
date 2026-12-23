import { Card, Tabs, Typography } from 'antd';
import { configMetadata, type ManagedConfigKey } from '@miniapp/admin-client';

/** 一页管几个配置时的页签；每个页签各自草稿、各自发布，下面接共用的编辑卡。 */
export function ConfigTabsCard<K extends ManagedConfigKey>(props: {
  title: string;
  description: string;
  keys: readonly K[];
  activeKey: K;
  onChange: (key: K) => void;
}) {
  return (
    <Card title={props.title}>
      <Typography.Paragraph type="secondary">{props.description}</Typography.Paragraph>
      <Tabs
        activeKey={props.activeKey}
        items={props.keys.map((key) => ({ key, label: configMetadata[key].label }))}
        onChange={(key) => props.onChange(key as K)}
      />
    </Card>
  );
}

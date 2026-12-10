import { Input, Space, Switch, Typography } from 'antd';
import {
  BIO_LINK_CONFIG_KEY,
  CREATOR_ASSISTANT_PROMPT_KEY,
  CREATOR_ASSISTANT_PROMPT_MAX_CHARS,
} from '@miniapp/shared';

import { BioLinkConfigEditor } from './BioLinkConfigEditor';
import { InviteCenterConfigEditor } from './InviteCenterConfigEditor';

import type { ConfigValueEditorProps } from './config-value-types';
import { asBioLinkConfig, asInviteCenterConfig } from './config-value-helpers';

export function renderConfigGroup3(props: ConfigValueEditorProps) {
  const result20 = renderBranch20(props);
  if (result20 !== null) return result20;
  const result21 = renderBranch21(props);
  if (result21 !== null) return result21;
  const result22 = renderBranch22(props);
  if (result22 !== null) return result22;
  if (props.configKey === BIO_LINK_CONFIG_KEY) {
    return (
      <BioLinkConfigEditor
        value={asBioLinkConfig(props.value)}
        disabled={props.disabled}
        onChange={props.onChange}
        onUploadImage={props.onUploadInvitePoster}
      />
    );
  }
  return null;
}

function renderBranch20(props: ConfigValueEditorProps) {
  if (props.configKey === 'miniapp_invite_center_config') {
    return (
      <InviteCenterConfigEditor
        value={asInviteCenterConfig(props.value)}
        disabled={props.disabled}
        onChange={props.onChange}
        onUploadPoster={props.onUploadInvitePoster}
      />
    );
  }
  return null;
}

function renderBranch21(props: ConfigValueEditorProps) {
  if (props.configKey === 'miniapp_invite_entry_enabled') {
    const enabled = props.value === true;
    return (
      <Space align="center" size="middle">
        <Switch
          checked={enabled}
          disabled={props.disabled}
          onChange={(next) => props.onChange(next)}
        />
        <div>
          <Typography.Text strong>{enabled ? '入口已开启' : '入口已关闭'}</Typography.Text>
          <br />
          <Typography.Text type="secondary">
            关闭时 C 端「我的」页卡片、充值页快捷入口与星尘不足弹窗按钮全部隐藏。发布后生效。
          </Typography.Text>
        </div>
      </Space>
    );
  }
  return null;
}

function renderBranch22(props: ConfigValueEditorProps) {
  if (props.configKey !== CREATOR_ASSISTANT_PROMPT_KEY) return null;
  const text = typeof props.value === 'string' ? props.value : '';
  return (
    <Space direction="vertical" size="small" className="editor-stack">
      <Input.TextArea
        value={text}
        autoSize={{ minRows: 18, maxRows: 42 }}
        maxLength={CREATOR_ASSISTANT_PROMPT_MAX_CHARS}
        showCount
        disabled={props.disabled}
        onChange={(event) => props.onChange(event.target.value)}
      />
      <Typography.Text type="secondary">
        支持使用 <code>{'{{KNOWLEDGE_BASE}}'}</code>（全量创作手册知识库）和{' '}
        <code>{'{{PAGE_CONTEXT}}'}</code>
        （当前页面只读草稿与报错）两个槽位；如果省略，系统会在末尾自动追加，不会丢手册或草稿。发布后下一次提问立即生效。
      </Typography.Text>
    </Space>
  );
}

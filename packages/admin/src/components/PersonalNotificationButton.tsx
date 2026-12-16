import { useState } from 'react';
import type { SupabaseClient } from '@supabase/supabase-js';
import { Button, Input, Modal, Select, Space, message } from 'antd';
import { sendPersonalNotification, type AnnouncementCategory } from '@miniapp/admin-client';

interface PersonalNotificationButtonProps {
  client: SupabaseClient;
  canWrite: boolean;
  disabled?: boolean;
}

const PERSONAL_CATEGORIES: Array<{ value: AnnouncementCategory; label: string }> = [
  { value: 'system', label: '系统通知（默认）' },
  { value: 'interaction', label: '互动消息' },
];

export function PersonalNotificationButton(props: PersonalNotificationButtonProps) {
  const [open, setOpen] = useState(false);
  const [sending, setSending] = useState(false);
  const [target, setTarget] = useState('');
  const [category, setCategory] = useState<AnnouncementCategory>('system');
  const [title, setTitle] = useState('');
  const [body, setBody] = useState('');
  const [actionPath, setActionPath] = useState('/create');

  const reset = () => {
    setOpen(false);
    setTarget('');
    setCategory('system');
    setTitle('');
    setBody('');
    setActionPath('/create');
  };

  const submit = async () => {
    const trimmedTarget = target.trim();
    const trimmedTitle = title.trim();
    const trimmedBody = body.trim();
    const trimmedPath = actionPath.trim();
    if (!trimmedTarget || !trimmedTitle || !trimmedBody) {
      message.error('目标用户、标题和正文均不能为空');
      return;
    }
    if (trimmedPath && !trimmedPath.startsWith('/')) {
      message.error('跳转路径必须以 / 开头（例如 /create），不需要可留空');
      return;
    }
    setSending(true);
    try {
      const res = await sendPersonalNotification({
        client: props.client,
        target: trimmedTarget,
        title: trimmedTitle,
        body: trimmedBody,
        category,
        actionPath: trimmedPath || null,
      });
      message.success(
        `已向用户 ${res.tg_username ? `@${res.tg_username}` : res.user_id} 发送个人通知`
      );
      reset();
    } catch (err) {
      message.error(err instanceof Error ? err.message : '发送个人通知失败');
    } finally {
      setSending(false);
    }
  };

  return (
    <>
      <Button disabled={!props.canWrite || props.disabled} onClick={() => setOpen(true)}>
        发送个人通知
      </Button>
      <Modal
        open={open}
        title="发送站内个人通知（直达小程序 / Web / App）"
        okText="立即发送"
        cancelText="取消"
        width={580}
        confirmLoading={sending}
        onOk={() => void submit()}
        onCancel={() => setOpen(false)}
      >
        <Space direction="vertical" size="middle" style={{ width: '100%' }}>
          <Input
            value={target}
            placeholder="目标用户 UUID、Telegram ID 或 @username"
            onChange={(e) => setTarget(e.target.value)}
          />
          <Space style={{ width: '100%' }}>
            <Select<AnnouncementCategory>
              value={category}
              options={PERSONAL_CATEGORIES}
              style={{ width: 180 }}
              onChange={setCategory}
            />
            <Input
              value={actionPath}
              maxLength={200}
              style={{ width: 260 }}
              placeholder="可选跳转路径（如 /create，留空无跳转）"
              onChange={(e) => setActionPath(e.target.value)}
            />
          </Space>
          <Input
            value={title}
            maxLength={120}
            placeholder="通知标题（1–120 字）"
            onChange={(e) => setTitle(e.target.value)}
          />
          <Input.TextArea
            value={body}
            maxLength={4000}
            rows={8}
            placeholder="通知正文（1–4000 字，支持多段换行）"
            onChange={(e) => setBody(e.target.value)}
          />
        </Space>
      </Modal>
    </>
  );
}

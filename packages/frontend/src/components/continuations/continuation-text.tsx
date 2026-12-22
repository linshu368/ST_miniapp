'use client';

import { Fragment, type ReactNode } from 'react';

/**
 * 续章里展示对话原文用的纯文本：去掉状态栏、记忆、选项这些面板标记和 HTML，只留正文。
 * 这里是预览，不走聊天页的富文本渲染。
 */
export function plainTurnText(text: string): string {
  return text
    .replace(/\[([a-z_]+)\][\s\S]*?\[\/\1\]/gi, '')
    .replace(/<[^>]+>/g, '')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

/**
 * 把文本里的若干名字换成一个节点：分享预览里分享者的名字标成虚线「对方的名字」，
 * 详情里 {{user}} 换成当前玩家的名字。长的名字先匹配，避免「晚晚」被「晚」切开。
 */
export function markNames(
  text: string,
  names: readonly string[],
  render: (match: string, index: number) => ReactNode
): ReactNode {
  const unique = [...new Set(names.map((name) => name.trim()).filter(Boolean))].sort(
    (a, b) => b.length - a.length
  );
  if (!unique.length) return text;
  const parts = text.split(new RegExp(`(${unique.map(escapeRegExp).join('|')})`, 'g'));
  return parts.map((part, index) =>
    unique.includes(part) ? (
      <Fragment key={index}>{render(part, index)}</Fragment>
    ) : (
      <Fragment key={index}>{part}</Fragment>
    )
  );
}

/** 分享预览：分享者的名字会换成接手者的，用虚线标出来。 */
export function NameToken() {
  return (
    <span className="mx-0.5 rounded-[4px] border border-dashed border-primary/60 px-1 text-[0.92em] text-primary">
      对方的名字
    </span>
  );
}

/** 详情、接手后：续章原文里的 {{user}}、{{char}} 换成当前玩家和角色的名字。 */
export function fillNames(text: string, userName: string, characterName: string): string {
  return text.replace(/\{\{user\}\}/gi, userName || '你').replace(/\{\{char\}\}/gi, characterName);
}

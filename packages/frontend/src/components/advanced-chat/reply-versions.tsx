'use client';

import { useState } from 'react';
import { ChevronLeft, ChevronRight, type LucideIcon } from 'lucide-react';
import type { ChatMessage } from '@miniapp/shared';
import { useReplyVersionsQuery } from '@/lib/api/conversations';

/** 重新生成过的回复，左右切换各版。切到哪一版，后面的剧情就接着哪一版写。 */
export function ReplyVersions({
  message,
  disabled,
  onPick,
}: {
  message: ChatMessage;
  disabled: boolean;
  onPick: (message: ChatMessage, content: string) => Promise<boolean>;
}) {
  const { data } = useReplyVersionsQuery(message);
  const [state, setState] = useState<'idle' | 'switching' | 'failed'>('idle');
  const versions = data?.versions ?? [];
  const blank = !message.content.trim();
  // 这次没写出来：排在最后，往左就能回到之前写好的
  const at = blank ? versions.length : versions.indexOf(message.content);
  const total = versions.length + (blank ? 1 : 0);
  // 找不到 = 玩家改过这一条，切走就回不来了，不给切
  if (at < 0 || total < 2) return null;

  const go = async (to: number) => {
    const content = versions[to];
    if (content === undefined) return;
    setState('switching');
    setState((await onPick(message, content)) ? 'idle' : 'failed');
  };
  const arrow = (label: string, icon: LucideIcon, to: number) => (
    <Arrow
      label={label}
      icon={icon}
      disabled={disabled || state === 'switching' || versions[to] === undefined}
      onClick={() => void go(to)}
    />
  );
  return (
    <span className="inline-flex items-center">
      {arrow('上一版', ChevronLeft, at - 1)}
      <span className="min-w-7 text-center tabular-nums opacity-75" aria-live="polite">
        {state === 'failed' ? '没切成' : `${at + 1}/${total}`}
      </span>
      {arrow('下一版', ChevronRight, at + 1)}
    </span>
  );
}

function Arrow({
  label,
  icon: Icon,
  disabled,
  onClick,
}: {
  label: string;
  icon: LucideIcon;
  disabled: boolean;
  onClick: () => void;
}) {
  return (
    <button
      type="button"
      aria-label={label}
      disabled={disabled}
      onClick={onClick}
      className="inline-flex min-h-9 min-w-9 items-center justify-center disabled:opacity-30"
    >
      <Icon className="size-4" aria-hidden />
    </button>
  );
}

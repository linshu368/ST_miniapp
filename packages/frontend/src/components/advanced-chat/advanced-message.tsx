'use client';

import { memo, useEffect, useMemo, useState, type ReactNode } from 'react';
import {
  ChevronsRight,
  Copy,
  MoreHorizontal,
  Pencil,
  RefreshCw,
  Trash2,
  type LucideIcon,
} from 'lucide-react';
import {
  applyAdvancedMacros,
  splitAdvancedReply,
  visibleStreamingReply,
  type AdvancedRuleStep,
  type ChatMessage,
} from '@miniapp/shared';
import { ChatThinking } from '@/components/chat/chat-thinking';
import { copyText } from '@/components/continuations/continuation-share-link';
import { useDisplayText, type DisplayRuleRunner } from '@/lib/advanced-chat/display-rules';
import { cn } from '@/lib/utils';
import { ADVANCED_PROSE_CLASS, AdvancedReply } from './advanced-reply';
import { AI_BUBBLE_CLASS, USER_BUBBLE_CLASS } from './bubble-style';

/** 整段对话共用、不随消息变化的东西 */
export interface AdvancedDisplayContext {
  title: string;
  userSteps: AdvancedRuleStep[];
  aiSteps: AdvancedRuleStep[];
  runner: DisplayRuleRunner;
  onCopy: (text: string) => void;
}

export interface AdvancedMessageActions {
  onEdit: (message: ChatMessage) => void;
  onDelete: (message: ChatMessage) => void;
  onMore: (message: ChatMessage) => void;
  onRegenerate: () => void;
  onContinue: () => void;
}

interface AdvancedMessageProps {
  message: ChatMessage;
  thinking?: string;
  /** 还没出字时显示的等待计时 */
  waiting?: ReactNode;
  editable: boolean;
  canBranch: boolean;
  /** null = 不是最后一条，不出现；false = 出现但暂时不能点 */
  canRegenerate: boolean | null;
  context: AdvancedDisplayContext;
  actions: AdvancedMessageActions;
}

export const AdvancedMessage = memo(function AdvancedMessage(props: AdvancedMessageProps) {
  return props.message.role === 'user' ? <UserMessage {...props} /> : <AiMessage {...props} />;
});

/** 选择器和 id 前缀都要用，换成一定合法的写法 */
const scopeOf = (message: ChatMessage) => `m${message.id.replace(/[^a-z0-9]/gi, '')}`;

function UserMessage({ message, editable, context, actions }: AdvancedMessageProps) {
  const { title, userSteps, runner } = context;
  const source = useMemo(
    () => applyAdvancedMacros(message.content, { title, now: new Date(message.created_at) }),
    [message.content, message.created_at, title]
  );
  const text = useDisplayText(message.id, source, userSteps, runner);
  return (
    <div className={cn('bd-user-msg', USER_BUBBLE_CLASS)}>
      <div
        className={cn(ADVANCED_PROSE_CLASS, 'whitespace-pre-wrap')}
        data-msg-scope={scopeOf(message)}
        data-role="user"
      >
        {text}
      </div>
      <div className="bd-user-actions mt-1 flex flex-wrap gap-x-4 text-[12px] opacity-70">
        <CopyAction text={message.content} />
        {editable ? (
          <>
            <Action icon={Pencil} label="编辑" onClick={() => actions.onEdit(message)} />
            <Action icon={Trash2} label="删除" onClick={() => actions.onDelete(message)} />
          </>
        ) : null}
      </div>
    </div>
  );
}

function AiMessage({
  message,
  thinking,
  waiting,
  editable,
  canBranch,
  canRegenerate,
  context,
  actions,
}: AdvancedMessageProps) {
  const streaming = message.status === 'streaming';
  const source = streaming
    ? visibleStreamingReply(message.content, !context.aiSteps.length)
    : message.content;
  const text = useDisplayText(message.id, source, context.aiSteps, context.runner);
  const segments = useMemo(() => splitAdvancedReply(text ?? ''), [text]);
  return (
    <div className={cn('bd-ai-msg min-w-0', AI_BUBBLE_CLASS)}>
      {thinking ? (
        // 气泡底色可能是作者定的，次要文字跟着气泡的字色走才看得清
        <div className="opacity-70 [&_.text-muted-foreground]:text-inherit">
          <ChatThinking text={thinking} streaming={streaming} content={message.content} />
        </div>
      ) : null}
      {segments.length ? (
        <AdvancedReply
          segments={segments}
          streaming={streaming}
          scope={scopeOf(message)}
          onCopy={context.onCopy}
        />
      ) : streaming ? (
        waiting
      ) : (
        <EmptyReplyNotice message={message} />
      )}
      {streaming ? null : (
        <div className="bd-msg-actions mt-1.5 flex flex-wrap gap-x-4 text-[12px] opacity-70">
          <CopyAction text={message.content} />
          {canRegenerate === null ? null : (
            <Action
              icon={RefreshCw}
              label="重新生成"
              disabled={!canRegenerate}
              onClick={actions.onRegenerate}
            />
          )}
          {canRegenerate === null || !message.content.trim() ? null : (
            <Action
              icon={ChevronsRight}
              label="续写"
              disabled={!canRegenerate}
              onClick={actions.onContinue}
            />
          )}
          {editable ? (
            <Action icon={Pencil} label="编辑" onClick={() => actions.onEdit(message)} />
          ) : null}
          {editable || canBranch ? (
            <Action icon={MoreHorizontal} label="更多" onClick={() => actions.onMore(message)} />
          ) : null}
        </div>
      )}
    </div>
  );
}

/** 超时、断线时一个字都没有，不说一声玩家会对着空气泡发愣；拒答另有提示，可以关 */
function EmptyReplyNotice({ message }: { message: ChatMessage }) {
  if (/^(?:content_filter|refusal)$/.test(message.finish_reason ?? '')) return null;
  const stopped = message.finish_reason === 'user_cancelled';
  // 有内容却没东西可看：只写了草稿就断了，这种不一定没扣
  const free = !stopped && !message.content.trim();
  return (
    <p role="status" className="py-1 text-[13px] opacity-80">
      {stopped ? '已停止，这一轮还没写出内容。' : '这一轮没写出来，可以重新生成。'}
      {free ? '本次未扣星尘。' : null}
    </p>
  );
}

function Action({
  icon: Icon,
  label,
  disabled,
  onClick,
}: {
  icon: LucideIcon;
  label: string;
  disabled?: boolean;
  onClick: () => void;
}) {
  return (
    <button
      type="button"
      disabled={disabled}
      onClick={onClick}
      className="inline-flex min-h-10 items-center gap-1 active:text-foreground disabled:opacity-40"
    >
      <Icon className="size-3.5" aria-hidden />
      {label}
    </button>
  );
}

function CopyAction({ text }: { text: string }) {
  const [copied, setCopied] = useState(false);
  useEffect(() => {
    if (!copied) return;
    const timer = window.setTimeout(() => setCopied(false), 1_500);
    return () => window.clearTimeout(timer);
  }, [copied]);
  return (
    <Action
      icon={Copy}
      label={copied ? '已复制' : '复制'}
      onClick={() => void copyText(text).then(setCopied)}
    />
  );
}

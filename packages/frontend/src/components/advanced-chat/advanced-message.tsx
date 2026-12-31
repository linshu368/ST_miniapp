'use client';

import { memo, useEffect, useMemo, useRef, useState } from 'react';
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
import { copyText } from '@/components/continuations/continuation-share-link';
import { inkReply } from '@/lib/advanced-card/stage-ink';
import { useDisplayText, type DisplayRuleRunner } from '@/lib/advanced-chat/display-rules';
import { hasVisibleContent } from '@/lib/advanced-chat/plain-text';
import { cn } from '@/lib/utils';
import { ADVANCED_PROSE_CLASS, AdvancedReply } from './advanced-reply';
import { AdvancedWaiting } from './advanced-waiting';
import { aiBubbleClass, USER_BUBBLE_CLASS, type ReplyLook } from './bubble-style';
import { ReplyVersions } from './reply-versions';

/** 整段对话共用、不随消息变化的东西 */
export interface AdvancedDisplayContext {
  title: string;
  look: ReplyLook;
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
  /** 换成同一轮的另一版；没换成返回 false */
  onPickVersion: (message: ChatMessage, content: string) => Promise<boolean>;
}

interface AdvancedMessageProps {
  message: ChatMessage;
  /** 正在写的是哪一轮，还没出正文时用来计时 */
  turn?: string;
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
export const scopeOf = (message: ChatMessage) => `m${message.id.replace(/[^a-z0-9]/gi, '')}`;

/** 作者只换了气泡底色时，字色要跟着换 */
const inkOnMount = (bubble: HTMLElement | null) => {
  if (bubble) inkReply(bubble);
};

function UserMessage({ message, editable, context, actions }: AdvancedMessageProps) {
  const { title, userSteps, runner } = context;
  const source = useMemo(
    () => applyAdvancedMacros(message.content, { title, now: new Date(message.created_at) }),
    [message.content, message.created_at, title]
  );
  const text = useDisplayText(message.id, source, userSteps, runner);
  return (
    <div ref={inkOnMount} className={cn('bd-user-msg', USER_BUBBLE_CLASS)}>
      <div
        className={cn(ADVANCED_PROSE_CLASS, 'whitespace-pre-wrap')}
        data-msg-scope={scopeOf(message)}
        data-role="user"
      >
        {text}
      </div>
      <div className="bd-user-actions mt-1 flex flex-wrap gap-x-[13.5px] gap-y-1 text-[13.5px]">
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
  turn,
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
  // 写出来以后不再逐字检查
  const written = useRef(false);
  written.current ||= hasVisibleContent(text ?? '');
  const pending = streaming && !written.current;
  return (
    <div className={cn('bd-ai-msg min-w-0', aiBubbleClass(context.look))}>
      {pending ? <AdvancedWaiting turn={turn ?? message.id} /> : null}
      {segments.length && !pending ? (
        <AdvancedReply
          segments={segments}
          streaming={streaming}
          scope={scopeOf(message)}
          look={context.look}
          onCopy={context.onCopy}
        />
      ) : streaming ? null : (
        <EmptyReplyNotice message={message} />
      )}
      {streaming ? null : (
        <div className="bd-msg-actions mt-1.5 flex flex-wrap gap-x-[13.5px] gap-y-1 text-[13.5px]">
          {editable && message.revision > 0 ? (
            <ReplyVersions
              message={message}
              disabled={canRegenerate === false}
              onPick={actions.onPickVersion}
            />
          ) : null}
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
      className="inline-flex min-h-9 items-center active:text-foreground disabled:opacity-40"
    >
      {/* 淡一点只淡字和图标：作者把按钮做成实色的，整颗变淡会像不能点 */}
      <span className="inline-flex items-center gap-1 opacity-75">
        <Icon className="size-3.5" aria-hidden />
        {label}
      </span>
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

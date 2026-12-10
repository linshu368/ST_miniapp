'use client';

import { useEffect, useRef, useState, type ReactNode } from 'react';
import { Loader2 } from 'lucide-react';

import { cn } from '@/lib/utils';
import { useReplySizeStore } from '@/stores/reply-size-store';
import { useChatPureModeStore, usePureChromeHidden } from '@/stores/chat-pure-mode-store';
import { ChatReplyPreferences } from './chat-reply-preferences';
import { ChatThinkingToggle } from './chat-thinking';
import {
  composerViewportLimits,
  isComposerSubmitKey,
  shouldExpandComposer,
} from './composer-layout';
import type { ReplyDetailsDefaultOpen } from './reply-preference-display';

/** 与后端 routes/conversations.ts 的 MAX_USER_INPUT_LENGTH 对齐，前端先拦一道 */
export const MAX_USER_INPUT_LENGTH = 8000;

/** 快到上限时才提示，平时不打扰 */
const COUNTER_REVEAL_AT = MAX_USER_INPUT_LENGTH - 500;

interface ChatComposerProps {
  viewportHeight: number | null;
  value: string;
  onChange: (value: string) => void;
  onSend: () => void;
  onStop: () => void;
  /** 有一轮正在生成 */
  generating: boolean;
  cancelling?: boolean;
  /** 会话还没就绪等原因导致不能发 */
  disabled: boolean;
  /** 胶囊左端的工具位，原版这里是唤起工具箱的按钮 */
  leftSlot?: ReactNode;
  detailsDefaultOpen: ReplyDetailsDefaultOpen;
  onDetailsDefaultOpenChange: (value: ReplyDetailsDefaultOpen) => void;
  thinkingEnabled: boolean;
  /** Web 游客没有思考（付费功能），不显示开关 */
  thinkingHidden?: boolean;
  onThinkingEnabledChange: (enabled: boolean) => void;
  /** 浮在输入区上方的一句轻提示（例如当前模型关不掉深度思考）；计时由调用方管 */
  notice?: string | null;
}

export function ChatComposer({
  viewportHeight,
  value,
  onChange,
  onSend,
  onStop,
  generating,
  cancelling = false,
  disabled,
  leftSlot,
  detailsDefaultOpen,
  onDetailsDefaultOpenChange,
  thinkingEnabled,
  thinkingHidden = false,
  onThinkingEnabledChange,
  notice,
}: ChatComposerProps) {
  const textareaRef = useRef<HTMLTextAreaElement>(null);
  const compositionActiveRef = useRef(false);
  const [expanded, setExpanded] = useState(false);
  const pure = useChatPureModeStore((state) => state.enabled);
  const toolsHidden = usePureChromeHidden();
  const hideTools = () => {
    if (pure) useChatPureModeStore.getState().setSummoned(false);
  };
  // 字号变了要重新量一次高度
  const replySizeLevel = useReplySizeStore((state) => state.level);
  const limits = composerViewportLimits(
    viewportHeight,
    typeof window === 'undefined' ? 640 : window.innerHeight
  );

  // 输入框跟着内容长高，上限半屏——再高就把消息区挤没了。
  // 先把高度放开再量，量到的才是真实内容高度，否则读回来的是上一次设进去的值。
  useEffect(() => {
    const node = textareaRef.current;
    if (!node) return;
    node.style.height = 'auto';
    const contentHeight = node.scrollHeight;
    setExpanded((current) => shouldExpandComposer(value, contentHeight, current));
    node.style.height = `${Math.min(contentHeight, limits.textarea)}px`;
  }, [value, limits.textarea, replySizeLevel]);

  // 单行与两栏两套版式的内边距不同，切换的那一帧要按新版式重新量一次高度
  useEffect(() => {
    const node = textareaRef.current;
    if (!node) return;
    node.style.height = 'auto';
    node.style.height = `${Math.min(node.scrollHeight, limits.textarea)}px`;
  }, [expanded, limits.textarea]);

  const overLimit = value.length > MAX_USER_INPUT_LENGTH;
  const canSend = value.trim().length > 0 && !overLimit && !generating && !disabled;

  /**
   * 发完就收键盘。iOS 上不主动 blur 的话键盘会一直杵着，把刚发出去的那条
   * 连同角色的回复一起压在屏幕外，用户得先手动点一下空白才能看到回复。
   */
  const send = () => {
    if (!canSend) return;
    textareaRef.current?.blur();
    hideTools();
    onSend();
  };

  return (
    <div className="relative flex min-h-0 max-h-full shrink flex-col bg-background px-2.5 pb-[calc(env(safe-area-inset-bottom)+0.5rem)] pt-2 group-data-[bg=on]/chat:bg-transparent group-data-[bg=on]/chat:bg-gradient-to-b group-data-[bg=on]/chat:from-transparent group-data-[bg=on]/chat:to-background/70 group-data-[bg=on]/chat:to-40%">
      {notice ? (
        // 回复偏好条会裁掉溢出的内容，所以提示浮在整个输入区上方、靠右对着深度思考按钮
        <p
          role="status"
          className="pointer-events-none absolute bottom-full right-3 z-20 mb-1 max-w-[min(18rem,calc(100%-1.5rem))] rounded-xl border border-border bg-card px-3 py-2 text-[12px] leading-snug text-foreground shadow-[0_8px_24px_rgb(0_0_0/45%)]"
        >
          {notice}
        </p>
      ) : null}
      <PureToolsLayer pure={pure} hidden={toolsHidden} leftSlot={leftSlot}>
        <ChatReplyPreferences
          maxContentHeight={limits.preferences}
          detailsDefaultOpen={detailsDefaultOpen}
          onDetailsDefaultOpenChange={onDetailsDefaultOpenChange}
          thinkingControl={
            thinkingHidden ? undefined : (
              <ChatThinkingToggle
                enabled={thinkingEnabled}
                disabled={generating || disabled}
                onChange={onThinkingEnabledChange}
              />
            )
          }
        />
      </PureToolsLayer>
      <div
        className={cn(
          'relative shrink rounded-[22px] border bg-card shadow-[0_6px_22px_rgb(60_40_55/10%)] dark:shadow-[0_8px_28px_rgb(16_13_15/40%)] transition-colors',
          'focus-within:outline focus-within:outline-2 focus-within:outline-primary/[0.12]',
          expanded
            ? 'grid min-h-[92px] grid-cols-[48px_minmax(0,1fr)_48px] grid-rows-[minmax(42px,1fr)_48px] items-center'
            : 'flex min-h-[50px] items-center',
          overLimit
            ? 'border-destructive'
            : 'border-border focus-within:border-[color-mix(in_srgb,hsl(var(--primary))_55%,hsl(var(--border)))]'
        )}
      >
        {pure ? null : (
          <div
            className={cn(
              'flex shrink-0 items-center justify-center',
              // 没有工具位（角色卡试聊）时只留一点内边距，不空出按钮宽度
              expanded ? 'col-start-1 row-start-2 w-12 self-center' : leftSlot ? 'w-[46px]' : 'w-4'
            )}
          >
            {leftSlot}
          </div>
        )}

        <textarea
          ref={textareaRef}
          value={value}
          onChange={(event) => onChange(event.target.value)}
          onFocus={hideTools}
          onCompositionStart={() => {
            compositionActiveRef.current = true;
          }}
          onCompositionEnd={() => {
            compositionActiveRef.current = false;
          }}
          onKeyDown={(event) => {
            if (
              !isComposerSubmitKey(
                {
                  key: event.key,
                  shiftKey: event.shiftKey,
                  isComposing: event.nativeEvent.isComposing,
                  keyCode: event.nativeEvent.keyCode,
                },
                compositionActiveRef.current
              )
            )
              return;
            event.preventDefault();
            send();
          }}
          rows={1}
          disabled={disabled}
          placeholder={generating ? '对方正在回复…' : '说点什么…'}
          aria-label="输入消息"
          className={cn(
            'max-h-full min-w-0 resize-none overflow-y-auto bg-transparent text-[length:calc(15px*min(var(--reply-scale,1),1.25))] leading-[calc(22px*min(var(--reply-scale,1),1.25))] text-foreground caret-primary',
            'placeholder:text-muted-foreground focus-visible:outline-none disabled:opacity-60',
            'chat-scroll-area',
            expanded
              ? 'col-span-3 row-start-1 min-h-[42px] w-full px-3.5 pb-1 pt-3'
              : cn('min-h-[48px] flex-1 pb-2.5 pr-1.5 pt-[13px]', pure ? 'pl-4' : 'pl-1')
          )}
        />

        <div
          className={cn(
            'flex size-12 shrink-0 items-center justify-center',
            expanded && 'col-start-3 row-start-2 self-center'
          )}
        >
          {/* 生成中把发送换成停止：这时候唯一有意义的操作就是叫停 */}
          {generating ? (
            <button
              type="button"
              onClick={onStop}
              aria-label={cancelling ? '正在取消' : '取消本次回复'}
              title={cancelling ? '正在取消' : '取消本次回复'}
              disabled={cancelling}
              className="flex size-10 items-center justify-center rounded-full bg-secondary text-primary shadow-[inset_0_0_0_1px_hsl(var(--border))]"
            >
              {cancelling ? (
                <Loader2 className="size-5 animate-spin" aria-hidden />
              ) : (
                <span className="size-[15px] rounded-[4px] bg-current" aria-hidden />
              )}
            </button>
          ) : (
            <button
              type="button"
              onClick={send}
              disabled={!canSend}
              aria-label="发送"
              className="flex size-10 items-center justify-center rounded-full bg-primary text-primary-foreground shadow-[0_5px_14px_hsl(var(--primary)/0.28)] transition-opacity disabled:opacity-45 disabled:shadow-none"
            >
              {disabled ? (
                <Loader2 className="size-5 animate-spin" aria-hidden />
              ) : (
                <SendArrowIcon />
              )}
            </button>
          )}
        </div>
      </div>

      {value.length >= COUNTER_REVEAL_AT ? (
        <p
          className={cn(
            'mt-1.5 shrink-0 pr-1 text-right text-[11px]',
            overLimit ? 'text-destructive' : 'text-muted-foreground'
          )}
        >
          {value.length} / {MAX_USER_INPUT_LENGTH}
        </p>
      ) : null}
    </div>
  );
}

/**
 * 回复偏好（含深度思考）和工具箱按钮。平常在输入框上方原位；纯净模式改成浮在输入框上方的一排，
 * 叫出菜单时才显示。始终挂载、只切可见性，偏好抽屉里没保存的输入不会因收起而丢掉。
 */
function PureToolsLayer({
  pure,
  hidden,
  leftSlot,
  children,
}: {
  pure: boolean;
  hidden: boolean;
  leftSlot?: ReactNode;
  children: ReactNode;
}) {
  if (!pure) return <>{children}</>;
  const card =
    'border border-border bg-card shadow-[0_8px_24px_rgb(0_0_0/0.18)] dark:shadow-[0_8px_24px_rgb(0_0_0/0.45)]';
  return (
    <div
      className={cn(
        'absolute inset-x-2.5 bottom-full z-20 mb-1 flex items-end gap-1.5 transition-[transform,opacity,visibility] duration-200 motion-reduce:transition-none',
        hidden ? 'invisible translate-y-2 opacity-0' : 'visible translate-y-0 opacity-100'
      )}
    >
      {leftSlot ? (
        <div
          className={cn('flex size-[46px] shrink-0 items-center justify-center rounded-full', card)}
        >
          {leftSlot}
        </div>
      ) : null}
      <div className={cn('min-w-0 flex-1 rounded-2xl [&>section]:mb-0 [&>section]:border-0', card)}>
        {children}
      </div>
    </div>
  );
}

/** 原版发送键的箭头，与 lucide 的 send 图形不同，按原路径还原 */
function SendArrowIcon() {
  return (
    <svg viewBox="0 0 24 24" className="size-5" fill="currentColor" aria-hidden>
      <path d="M12 3.5 5.25 10.25l1.5 1.5L11 7.5V20h2V7.5l4.25 4.25 1.5-1.5L12 3.5Z" />
    </svg>
  );
}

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
  const prevMeasureRef = useRef({ value: '', layoutKey: '' });
  const [expanded, setExpanded] = useState(false);
  // 键盘弹起时手势区被键盘盖住，底部安全区留白只会在输入框和键盘之间空出一截；
  // 安卓上键盘会把布局视口一起压短，没法靠视口差判断，所以直接用输入框焦点当信号。
  const [focused, setFocused] = useState(false);
  const pure = useChatPureModeStore((state) => state.enabled);
  // 非纯净模式固定上下两层：上层打字，下层工具箱 / 深度思考 / 发送。下层把打字区垫离手势区，
  // 长文本也不再在单行和两栏之间跳。纯净模式工具都浮在上方，仍用单行胶囊。
  const layered = !pure;
  const twoRows = layered || expanded;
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
  // 单行连续输入且未溢出时跳过 height='auto' 强制同步回流，减少长会话打字主线程卡顿。
  useEffect(() => {
    const node = textareaRef.current;
    if (!node) return;
    const layoutKey = `${twoRows}:${limits.textarea}:${replySizeLevel}`;
    const prev = prevMeasureRef.current;
    prevMeasureRef.current = { value, layoutKey };
    if (!value && prev.value === '' && prev.layoutKey === layoutKey) return;
    const grewWithoutNewline =
      prev.layoutKey === layoutKey &&
      value.length > prev.value.length &&
      !value.includes('\n') &&
      !prev.value.includes('\n');
    if (grewWithoutNewline && node.style.height && node.scrollHeight <= node.clientHeight) {
      return;
    }
    node.style.height = 'auto';
    const contentHeight = node.scrollHeight;
    setExpanded((current) => shouldExpandComposer(value, contentHeight, current));
    node.style.height = `${Math.min(contentHeight, limits.textarea)}px`;
  }, [value, twoRows, limits.textarea, replySizeLevel]);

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

  const thinkingToggle = thinkingHidden ? undefined : (
    <ChatThinkingToggle
      enabled={thinkingEnabled}
      disabled={generating || disabled}
      onChange={onThinkingEnabledChange}
    />
  );

  return (
    <div
      className={cn(
        'relative flex min-h-0 max-h-full shrink flex-col bg-background px-2.5 pt-2 group-data-[bg=on]/chat:bg-transparent group-data-[bg=on]/chat:bg-gradient-to-b group-data-[bg=on]/chat:from-transparent group-data-[bg=on]/chat:to-background/70 group-data-[bg=on]/chat:to-40% pc:mx-auto pc:w-full pc:max-w-[50rem] pc:!bg-transparent pc:!bg-none',
        focused ? 'pb-2' : 'pb-[var(--composer-bottom-space)]'
      )}
    >
      {notice ? <ComposerNotice notice={notice} alignLeft={layered} /> : null}
      <PureToolsLayer pure={pure} hidden={toolsHidden} leftSlot={leftSlot}>
        <ChatReplyPreferences
          maxContentHeight={limits.preferences}
          detailsDefaultOpen={detailsDefaultOpen}
          onDetailsDefaultOpenChange={onDetailsDefaultOpenChange}
          thinkingControl={layered ? undefined : thinkingToggle}
        />
      </PureToolsLayer>
      <div
        className={cn(
          'relative shrink rounded-[22px] border bg-card shadow-[0_6px_22px_rgb(60_40_55/10%)] dark:shadow-[0_8px_28px_rgb(16_13_15/40%)] transition-colors',
          'focus-within:outline focus-within:outline-2 focus-within:outline-primary/[0.12]',
          layered
            ? 'grid min-h-[92px] grid-cols-[minmax(0,1fr)_48px] grid-rows-[minmax(42px,1fr)_48px] items-center'
            : expanded
              ? 'grid min-h-[92px] grid-cols-[48px_minmax(0,1fr)_48px] grid-rows-[minmax(42px,1fr)_48px] items-center'
              : 'flex min-h-[50px] items-center',
          overLimit
            ? 'border-destructive'
            : 'border-border focus-within:border-[color-mix(in_srgb,hsl(var(--primary))_55%,hsl(var(--border)))]'
        )}
      >
        {layered ? (
          // 没有工具位（角色卡试聊）或没有深度思考（Web 游客）时，剩下的按钮顺着靠左
          <div className="col-start-1 row-start-2 flex min-w-0 items-center gap-1.5 self-center pl-1.5">
            {leftSlot}
            {thinkingToggle}
          </div>
        ) : null}

        <textarea
          ref={textareaRef}
          value={value}
          onChange={(event) => onChange(event.target.value)}
          onFocus={() => {
            hideTools();
            setFocused(true);
          }}
          onBlur={() => setFocused(false)}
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
            twoRows
              ? cn(
                  'row-start-1 min-h-[42px] w-full px-3.5 pb-1 pt-3',
                  layered ? 'col-span-2' : 'col-span-3'
                )
              : 'min-h-[48px] flex-1 pb-2.5 pl-4 pr-1.5 pt-[13px]'
          )}
        />

        <ComposerActionButton
          className={cn(
            'flex size-12 shrink-0 items-center justify-center',
            twoRows && cn('row-start-2 self-center', layered ? 'col-start-2' : 'col-start-3')
          )}
          generating={generating}
          cancelling={cancelling}
          disabled={disabled}
          canSend={canSend}
          onSend={send}
          onStop={onStop}
        />
      </div>

      {value.length >= COUNTER_REVEAL_AT ? (
        <p
          className={cn(
            'mt-1.5 shrink-0 pr-1 text-right text-xs',
            overLimit ? 'text-destructive' : 'text-muted-foreground'
          )}
        >
          {value.length} / {MAX_USER_INPUT_LENGTH}
        </p>
      ) : null}
    </div>
  );
}

/** 回复偏好条会裁掉溢出的内容，所以提示浮在整个输入区上方，和深度思考按钮同侧。 */
function ComposerNotice({ notice, alignLeft }: { notice: string; alignLeft: boolean }) {
  return (
    <p
      role="status"
      className={cn(
        'pointer-events-none absolute bottom-full z-20 mb-1 max-w-[min(18rem,calc(100%-1.5rem))] rounded-xl border border-border bg-card px-3 py-2 text-[12px] leading-snug text-foreground shadow-[0_8px_24px_rgb(0_0_0/45%)]',
        alignLeft ? 'left-3' : 'right-3'
      )}
    >
      {notice}
    </p>
  );
}

export function ComposerActionButton({
  className,
  buttonClassName,
  generating,
  cancelling,
  disabled,
  canSend,
  onSend,
  onStop,
  sendLabel = '发送',
  sendIcon,
}: {
  className?: string;
  buttonClassName?: string;
  generating: boolean;
  cancelling: boolean;
  disabled: boolean;
  canSend: boolean;
  onSend: () => void;
  onStop: () => void;
  sendLabel?: string;
  sendIcon?: ReactNode;
}) {
  return (
    <div className={className}>
      {/* 生成中把发送换成停止：这时候唯一有意义的操作就是叫停 */}
      {generating ? (
        <button
          type="button"
          onClick={onStop}
          aria-label={cancelling ? '正在取消' : '取消本次回复'}
          title={cancelling ? '正在取消' : '取消本次回复'}
          disabled={cancelling}
          className={cn(
            'flex size-10 items-center justify-center rounded-full bg-secondary text-primary shadow-[inset_0_0_0_1px_hsl(var(--border))]',
            buttonClassName
          )}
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
          onClick={onSend}
          disabled={!canSend}
          aria-label={sendLabel}
          className={cn(
            'flex size-10 items-center justify-center rounded-full bg-primary text-primary-foreground shadow-[0_5px_14px_hsl(var(--primary)/0.28)] transition-opacity disabled:opacity-45 disabled:shadow-none',
            buttonClassName
          )}
        >
          {disabled ? (
            <Loader2 className="size-5 animate-spin" aria-hidden />
          ) : (
            (sendIcon ?? <SendArrowIcon />)
          )}
        </button>
      )}
    </div>
  );
}

/**
 * 回复偏好和纯净模式浮层。平常回复偏好在输入框上方，工具箱与深度思考在输入卡片下层；
 * 纯净模式把工具箱和带深度思考的回复偏好一起改成浮在输入框上方的一排，叫出菜单时才显示。
 * 始终挂载、只切可见性，偏好抽屉里没保存的输入不会因收起而丢掉。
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

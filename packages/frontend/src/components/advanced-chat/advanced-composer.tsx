'use client';

import {
  useEffect,
  useRef,
  useState,
  type ComponentProps,
  type ComponentPropsWithoutRef,
  type ReactNode,
  type RefObject,
} from 'react';
import { ArrowDownToLine, ArrowUpToLine, ChevronsRight, type LucideIcon } from 'lucide-react';
import { ComposerActionButton, MAX_USER_INPUT_LENGTH } from '@/components/chat/chat-composer';
import { composerViewportLimits, isComposerSubmitKey } from '@/components/chat/composer-layout';
import { useMemoryDraft, writeMemoryDraft } from '@/hooks/use-memory-draft';
import type { ChatPageModel } from '@/hooks/use-chat-page';
import { cn } from '@/lib/utils';
import { useAdvancedChatStore } from '@/stores/advanced-chat-store';
import type { AskBeforeSpend } from './spend-confirm';

/** 大世界卡的输入区：部件名和春水一致，作者点名才改得到；不带回复偏好、工具箱、状态栏和记忆栏。 */
export function AdvancedComposer({
  model: m,
  credits,
  ask,
  mods,
  onOpenSettings,
  onOpenShortcuts,
  onJump,
  onSearch,
}: {
  model: ChatPageModel;
  mods: ModsButton;
  /** 下一轮要花的星尘，还不知道时是 null */
  credits: number | null;
  ask: AskBeforeSpend;
  onOpenSettings: () => void;
  /** 作者没写快捷指令时是 null */
  onOpenShortcuts: (() => void) | null;
  onJump: (to: ReadingJump) => void;
  onSearch: () => void;
}) {
  const { entry: e, turn: t } = m;
  const { value, setValue } = useMemoryDraft(e.draftKey);
  const input = useRef<HTMLTextAreaElement>(null);
  const composing = useRef(false);
  const [focused, setFocused] = useState(false);
  const disabled = !e.session.ready || t.serverBusy || m.branch.creating;
  const overLimit = value.length > MAX_USER_INPUT_LENGTH;
  const idle = !t.generating && !disabled;
  const canSend = Boolean(value.trim()) && !overLimit && idle;
  const started = t.messages.length > 0;
  /** 输入框空着点发送 = 继续剧情 */
  const continues = started && !value.trim();
  useGrowingInput(input, value, m.viewportHeight);

  const send = () => {
    if (!canSend) return;
    // 发完收起键盘，不然刚发的话和回复都被压在屏幕外
    input.current?.blur();
    m.handleSend();
  };

  return (
    <AdvancedComposerView
      focused={focused}
      overLimit={overLimit}
      mods={mods}
      onOpenSettings={onOpenSettings}
      onOpenShortcuts={onOpenShortcuts}
      onJump={started ? onJump : null}
      onSearch={started ? onSearch : null}
      onOpenIntro={() => {
        e.setCharacterPanelLoaded(true);
        e.setCharacterPanel('intro');
      }}
      inputRef={input}
      input={{
        value,
        disabled,
        placeholder: t.generating ? '对方正在回复…' : undefined,
        onChange: (event) => setValue(event.target.value),
        onFocus: () => setFocused(true),
        onBlur: () => setFocused(false),
        onCompositionStart: () => {
          composing.current = true;
        },
        onCompositionEnd: () => {
          composing.current = false;
        },
        onKeyDown: (event) => {
          const key = {
            key: event.key,
            shiftKey: event.shiftKey,
            isComposing: event.nativeEvent.isComposing,
            keyCode: event.nativeEvent.keyCode,
          };
          if (!isComposerSubmitKey(key, composing.current)) return;
          event.preventDefault();
          send();
        },
      }}
      action={{
        generating: t.generating,
        cancelling: t.cancelling,
        disabled,
        canSend: canSend || (continues && idle),
        onSend: continues ? () => ask('continue_story', m.continueStory) : send,
        onStop: () => void t.abort(),
      }}
      continues={continues}
      footnote={<ComposerFootnote length={value.length} started={started} credits={credits} />}
    />
  );
}

export interface ModsButton {
  /** 这段对话里开着几个 */
  count: number;
  /** 从没点开过，带个小红点 */
  isNew?: boolean;
  onOpen: () => void;
}

/** 只有画面、不带逻辑：对话页和编辑页的预览共用。 */
export function AdvancedComposerView({
  focused = false,
  overLimit = false,
  continues,
  mods,
  onOpenSettings,
  onOpenShortcuts,
  onOpenIntro,
  onJump,
  onSearch,
  inputRef,
  input,
  action,
  footnote,
}: {
  focused?: boolean;
  overLimit?: boolean;
  /** 输入框空着，点发送就是继续剧情 */
  continues: boolean;
  mods: ModsButton;
  onOpenSettings: () => void;
  onOpenShortcuts: (() => void) | null;
  onOpenIntro: () => void;
  /** 还没开始对话时是 null */
  onJump: ((to: ReadingJump) => void) | null;
  onSearch: (() => void) | null;
  inputRef?: RefObject<HTMLTextAreaElement>;
  input: ComponentPropsWithoutRef<'textarea'>;
  action: Pick<
    ComponentProps<typeof ComposerActionButton>,
    'generating' | 'cancelling' | 'disabled' | 'canSend' | 'onSend' | 'onStop'
  >;
  footnote: ReactNode;
}) {
  return (
    <div
      className={cn(
        'bd-chat-input-wrap shrink-0 px-2.5 pt-1.5 pc:px-[max(0.625rem,calc(50%-26rem))]',
        focused ? 'pb-2' : 'pb-[var(--composer-bottom-space)]'
      )}
    >
      {/* 弹出键盘后屏幕只剩一半，打字时先收起这一行，多留两行正文 */}
      <div className={cn('flex flex-wrap gap-1.5 px-0.5 pb-2', focused && 'hidden pc:flex')}>
        <ToolButton onClick={onOpenSettings}>设置</ToolButton>
        <ToolButton onClick={mods.onOpen}>
          MOD
          {mods.count ? (
            <span className="-mr-1.5 ml-1.5 min-w-[18px] rounded-full bg-primary px-1 text-center text-[11px] font-semibold leading-[18px] text-primary-foreground">
              {mods.count}
            </span>
          ) : mods.isNew ? (
            <span aria-hidden className="-mr-1 ml-1.5 size-[7px] rounded-full bg-destructive" />
          ) : null}
        </ToolButton>
        {onOpenShortcuts ? <ToolButton onClick={onOpenShortcuts}>快捷指令</ToolButton> : null}
        <ToolButton onClick={onOpenIntro}>资料</ToolButton>
        {onSearch ? <ToolButton onClick={onSearch}>搜索</ToolButton> : null}
        {onJump ? (
          <div className="ml-auto flex gap-1.5">
            <JumpButton icon={ArrowUpToLine} label="回到这条开头" onClick={() => onJump('start')} />
            <JumpButton icon={ArrowDownToLine} label="回到底部" onClick={() => onJump('end')} />
          </div>
        ) : null}
      </div>
      <div
        className={cn(
          // 自己有底色的部件都要自己定字色：作者只改输入栏的字色时，跟着走会和这里的底色撞上，看不见字
          'bd-chat-input-box flex min-h-[50px] items-end rounded-[22px] border bg-card p-1 text-foreground transition-colors',
          overLimit ? 'border-destructive' : 'border-border focus-within:border-primary/50'
        )}
      >
        <textarea
          ref={inputRef}
          id="bd-chat-input"
          rows={1}
          aria-label="输入消息"
          {...input}
          placeholder={input.placeholder ?? '说点什么…'}
          className="chat-scroll-area min-h-10 min-w-0 flex-1 resize-none overflow-y-auto bg-transparent px-3 pb-2 pt-2.5 text-[15px] leading-[22px] caret-primary placeholder:text-muted-foreground focus-visible:outline-none disabled:opacity-60"
        />
        <ComposerActionButton
          className="shrink-0"
          buttonClassName="bd-send-btn"
          {...action}
          sendLabel={continues ? '继续剧情' : '发送'}
          sendIcon={continues ? <ChevronsRight className="size-5" aria-hidden /> : undefined}
        />
      </div>
      {footnote}
    </div>
  );
}

/** 输入框跟着内容长高，到上限后自己滚动 */
function useGrowingInput(
  input: RefObject<HTMLTextAreaElement>,
  value: string,
  viewportHeight: number | null
): void {
  const maxHeight = composerViewportLimits(
    viewportHeight,
    typeof window === 'undefined' ? 640 : window.innerHeight
  ).textarea;
  useEffect(() => {
    const node = input.current;
    if (!node) return;
    node.style.height = 'auto';
    node.style.height = `${Math.min(node.scrollHeight, maxHeight)}px`;
  }, [input, value, maxHeight]);
}

export function ComposerFootnote({
  length,
  started,
  credits,
}: {
  length: number;
  started: boolean;
  credits: number | null;
}) {
  const showCost = useAdvancedChatStore((state) => state.prefs.showCost);
  if (length > MAX_USER_INPUT_LENGTH)
    return (
      <p className="mt-1.5 pr-1 text-right text-[11px] text-destructive">
        {length} / {MAX_USER_INPUT_LENGTH}
      </p>
    );
  if (!started) return null;
  return (
    // 没有自己的底色，字色跟着作者的输入栏走
    <div className="flex justify-between gap-3 px-2 pt-1.5 text-[11px] opacity-60">
      <span>空着发送是继续剧情</span>
      {showCost && credits !== null ? <span>{credits} 星尘</span> : null}
    </div>
  );
}

/** 只填进输入框，由玩家自己发；已经打了字就接在后面，不冲掉。 */
export function fillAdvancedDraft(draftKey: string | null, text: string): void {
  writeMemoryDraft(draftKey, (current) => (current.trim() ? `${current}\n${text}` : text));
}

/** 回复动辄十几屏：往上一条一条退，往下直接到底 */
export type ReadingJump = 'start' | 'end';

function JumpButton({
  icon: Icon,
  label,
  onClick,
}: {
  icon: LucideIcon;
  label: string;
  onClick: () => void;
}) {
  return (
    <button
      type="button"
      aria-label={label}
      onClick={onClick}
      className="flex size-10 items-center justify-center rounded-full border border-border bg-card text-foreground active:border-primary/50"
    >
      <Icon className="size-4" aria-hidden />
    </button>
  );
}

function ToolButton({ onClick, children }: { onClick: () => void; children: ReactNode }) {
  return (
    <button
      type="button"
      onClick={onClick}
      className="inline-flex min-h-10 max-w-full items-center rounded-full border border-border bg-card px-3.5 text-left text-[12.5px] max-[379px]:px-2.5 text-foreground active:border-primary/50"
    >
      {children}
    </button>
  );
}

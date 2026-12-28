'use client';

import { useEffect, useRef, useState, type ReactNode } from 'react';
import { ComposerActionButton, MAX_USER_INPUT_LENGTH } from '@/components/chat/chat-composer';
import { ChatThinkingToggle } from '@/components/chat/chat-thinking';
import { composerViewportLimits, isComposerSubmitKey } from '@/components/chat/composer-layout';
import { useMemoryDraft, writeMemoryDraft } from '@/hooks/use-memory-draft';
import type { ChatPageModel } from '@/hooks/use-chat-page';
import { cn } from '@/lib/utils';

/** 高级卡的输入区：部件名和春水一致，作者 CSS 能改到；不带回复偏好、工具箱、状态栏和记忆栏。 */
export function AdvancedComposer({
  model: m,
  questions,
  onOpenMemory,
  onOpenShortcuts,
}: {
  model: ChatPageModel;
  /** 推荐问题，刚开始聊时才有 */
  questions: string[];
  onOpenMemory: () => void;
  /** 作者没写快捷指令时是 null */
  onOpenShortcuts: (() => void) | null;
}) {
  const { entry: e, turn: t } = m;
  const { value, setValue } = useMemoryDraft(e.draftKey);
  const input = useRef<HTMLTextAreaElement>(null);
  const composing = useRef(false);
  const [focused, setFocused] = useState(false);
  const disabled = !e.session.ready || t.serverBusy || m.branch.creating;
  const overLimit = value.length > MAX_USER_INPUT_LENGTH;
  const canSend = Boolean(value.trim()) && !overLimit && !t.generating && !disabled;
  const maxHeight = composerViewportLimits(
    m.viewportHeight,
    typeof window === 'undefined' ? 640 : window.innerHeight
  ).textarea;

  useEffect(() => {
    const node = input.current;
    if (!node) return;
    node.style.height = 'auto';
    node.style.height = `${Math.min(node.scrollHeight, maxHeight)}px`;
  }, [value, maxHeight]);

  const send = () => {
    if (!canSend) return;
    // 发完收起键盘，不然刚发的话和回复都被压在屏幕外
    input.current?.blur();
    m.handleSend();
  };

  if (e.editingMessage) return null;
  return (
    <div
      className={cn(
        'bd-chat-input-wrap shrink-0 px-2.5 pt-1.5',
        focused ? 'pb-2' : 'pb-[var(--composer-bottom-space)]'
      )}
    >
      {questions.length ? (
        <div role="group" aria-label="推荐问题" className="flex flex-wrap gap-1.5 px-0.5 pb-2">
          {questions.map((question, index) => (
            <ToolButton key={index} onClick={() => fillAdvancedDraft(e.draftKey, question)}>
              {question}
            </ToolButton>
          ))}
        </div>
      ) : null}
      <ComposerTools
        model={m}
        disabled={t.generating || disabled}
        onOpenMemory={onOpenMemory}
        onOpenShortcuts={onOpenShortcuts}
      />
      <div
        className={cn(
          'flex min-h-[50px] items-end rounded-[22px] border bg-card p-1 transition-colors',
          overLimit ? 'border-destructive' : 'border-border focus-within:border-primary/50'
        )}
      >
        <textarea
          ref={input}
          id="bd-chat-input"
          rows={1}
          value={value}
          disabled={disabled}
          aria-label="输入消息"
          placeholder={t.generating ? '对方正在回复…' : '说点什么…'}
          onChange={(event) => setValue(event.target.value)}
          onFocus={() => setFocused(true)}
          onBlur={() => setFocused(false)}
          onCompositionStart={() => {
            composing.current = true;
          }}
          onCompositionEnd={() => {
            composing.current = false;
          }}
          onKeyDown={(event) => {
            const key = {
              key: event.key,
              shiftKey: event.shiftKey,
              isComposing: event.nativeEvent.isComposing,
              keyCode: event.nativeEvent.keyCode,
            };
            if (!isComposerSubmitKey(key, composing.current)) return;
            event.preventDefault();
            send();
          }}
          className="chat-scroll-area min-h-10 min-w-0 flex-1 resize-none overflow-y-auto bg-transparent px-3 pb-2 pt-2.5 text-[15px] leading-[22px] caret-primary placeholder:text-muted-foreground focus-visible:outline-none disabled:opacity-60"
        />
        <ComposerActionButton
          className="shrink-0"
          buttonClassName="bd-send-btn"
          generating={t.generating}
          cancelling={t.cancelling}
          disabled={disabled}
          canSend={canSend}
          onSend={send}
          onStop={() => void t.abort()}
        />
      </div>
      {overLimit ? (
        <p className="mt-1.5 pr-1 text-right text-[11px] text-destructive">
          {value.length} / {MAX_USER_INPUT_LENGTH}
        </p>
      ) : null}
    </div>
  );
}

/** 只填进输入框，由玩家自己发；已经打了字就接在后面，不冲掉。 */
export function fillAdvancedDraft(draftKey: string | null, text: string): void {
  writeMemoryDraft(draftKey, (current) => (current.trim() ? `${current}\n${text}` : text));
}

function ComposerTools({
  model: m,
  disabled,
  onOpenMemory,
  onOpenShortcuts,
}: {
  model: ChatPageModel;
  disabled: boolean;
  onOpenMemory: () => void;
  onOpenShortcuts: (() => void) | null;
}) {
  const { entry: e } = m;
  return (
    <>
      {m.thinkingNotice.notice ? (
        <p role="status" className="px-1 pb-1.5 text-[12px] text-muted-foreground">
          {m.thinkingNotice.notice}
        </p>
      ) : null}
      <div className="flex flex-wrap gap-1.5 px-0.5 pb-2">
        {m.guestChat ? null : (
          <ChatThinkingToggle
            enabled={m.thinking.enabled}
            disabled={disabled}
            onChange={(enabled) => {
              m.thinking.changeEnabled(enabled);
              m.thinkingNotice.onThinkingToggled(enabled);
            }}
          />
        )}
        <ToolButton onClick={onOpenMemory}>记忆</ToolButton>
        {onOpenShortcuts ? <ToolButton onClick={onOpenShortcuts}>快捷指令</ToolButton> : null}
        <ToolButton
          onClick={() => {
            e.setCharacterPanelLoaded(true);
            e.setCharacterPanel('intro');
          }}
        >
          资料
        </ToolButton>
      </div>
    </>
  );
}

function ToolButton({ onClick, children }: { onClick: () => void; children: ReactNode }) {
  return (
    <button
      type="button"
      onClick={onClick}
      className="inline-flex min-h-10 max-w-full items-center rounded-full border border-border bg-card px-3.5 text-left text-[12.5px] active:border-primary/50"
    >
      {children}
    </button>
  );
}

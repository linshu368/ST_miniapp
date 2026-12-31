'use client';

import { useEffect, useRef } from 'react';
import { ArrowUp, Check, Loader2 } from 'lucide-react';
import { ADVANCED_ASSIST_LIMITS } from '@miniapp/shared';

export interface Assist {
  text: string;
  busy: boolean;
  error: string;
  /** 改好了但还有没解决的地方 */
  note: string;
  /** 作者自己手写之后量出来的问题 */
  warning: string;
  /** 当前内容就是上一句改出来的，可以撤回 */
  canUndo: boolean;
  setText: (text: string) => void;
  say: () => void;
  undo: () => void;
}
interface Words {
  label: string;
  placeholder: string;
  send: string;
  busy: string;
  done: string;
}
const LOOK_WORDS: Words = {
  label: '想要的样子',
  placeholder: '想要什么样子，说一句就行',
  send: '照着改',
  busy: '正在改…',
  done: '改好了，不满意接着说',
};

const MAX_HEIGHT = 110;

/** 说一句就改：打字、等、看结果都在这一处，不满意接着说或撤回。 */
export function AssistBox({ assist, words = LOOK_WORDS }: { assist: Assist; words?: Words }) {
  const { text, busy, error, note, warning, canUndo } = assist;
  const input = useRef<HTMLTextAreaElement>(null);
  useEffect(() => {
    const node = input.current;
    if (!node) return;
    node.style.height = 'auto';
    node.style.height = `${Math.min(node.scrollHeight, MAX_HEIGHT)}px`;
  }, [text]);
  const say = () => {
    if (!text.trim()) return;
    input.current?.blur();
    assist.say();
  };
  return (
    <div>
      <div className="flex min-h-[50px] items-end rounded-2xl border border-border bg-card p-1 focus-within:border-primary/60">
        <textarea
          ref={input}
          rows={1}
          aria-label={words.label}
          placeholder={busy ? '' : words.placeholder}
          value={text}
          readOnly={busy}
          maxLength={ADVANCED_ASSIST_LIMITS.askChars}
          enterKeyHint="send"
          onChange={(event) => assist.setText(event.target.value)}
          onKeyDown={(event) => {
            if (event.key !== 'Enter' || event.shiftKey || event.nativeEvent.isComposing) return;
            event.preventDefault();
            say();
          }}
          className="chat-scroll-area min-h-10 flex-1 resize-none bg-transparent py-2 pl-3 pr-1.5 text-[16px] leading-6 outline-none placeholder:text-[14px] placeholder:text-muted-foreground"
        />
        <button
          type="button"
          aria-label={words.send}
          disabled={busy || !text.trim()}
          onClick={say}
          className="grid size-10 shrink-0 place-items-center rounded-xl bg-primary text-primary-foreground disabled:opacity-45"
        >
          {busy ? (
            <Loader2 className="size-[18px] animate-spin" aria-hidden />
          ) : (
            <ArrowUp className="size-[18px]" aria-hidden />
          )}
        </button>
      </div>
      {busy ? (
        <p role="status" className="px-1 pt-2 text-[12.5px] text-muted-foreground">
          {words.busy}
        </p>
      ) : error ? (
        <p role="alert" className="px-1 pt-2 text-[12.5px] text-destructive">
          {error}
        </p>
      ) : canUndo ? (
        <div className="flex items-center gap-1.5 px-1 text-[12.5px] text-muted-foreground">
          <p role="status" className="flex min-w-0 items-center gap-1.5">
            {note ? null : <Check className="size-3.5 shrink-0 text-primary" aria-hidden />}
            {note ? `改好了，但${note}，可以接着说` : words.done}
          </p>
          <button
            type="button"
            onClick={assist.undo}
            className="-mr-1 ml-auto min-h-11 shrink-0 px-2 text-primary"
          >
            撤回
          </button>
        </div>
      ) : warning ? (
        <p role="status" className="px-1 pt-2 text-[12.5px] text-warn">
          {warning}
        </p>
      ) : null}
    </div>
  );
}

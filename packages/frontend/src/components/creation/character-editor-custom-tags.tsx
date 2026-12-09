'use client';

import { Plus, X } from 'lucide-react';
import { useEffect, useRef, useState, type SyntheticEvent } from 'react';
import { flushSync } from 'react-dom';

import { cn } from '@/lib/utils';

import { CUSTOM_TAG_MAX_LENGTH, TAG_LIMIT, TAGS } from './character-editor-fields';
import { addTags, TAG_SEPARATOR, tagSuggestions } from './character-editor-tags';
import type { EditorModel } from './use-character-editor';

const CHIP =
  'inline-flex min-h-9 min-w-14 items-center justify-center gap-1 rounded-full border px-3 text-xs';
const CHIP_ON = 'border-primary/50 bg-primary/10 text-primary';

/** 点联想时不让输入框失焦，否则失焦会先把写了一半的字加进去。 */
const keepFocus = (event: SyntheticEvent) => event.preventDefault();

/** 预设下面单独一行：已加的自定义标签 + 「＋ 自定义」，点了原地变成输入框。 */
export function CharacterEditorCustomTags({ model }: { model: EditorModel }) {
  const { local, draft, busy } = model;
  const [editing, setEditing] = useState(false);
  const [text, setText] = useState('');
  const composing = useRef(false);
  const cancelled = useRef(false);
  const input = useRef<HTMLInputElement>(null);
  const custom = draft.tags.filter((tag) => !TAGS.includes(tag));
  const full = draft.tags.length >= TAG_LIMIT;

  useEffect(() => {
    if (editing && (full || busy)) setEditing(false);
  }, [editing, full, busy]);

  const commit = (raw: string) => {
    setText('');
    if (!raw.trim()) return;
    local.update((current) => ({
      ...current,
      draft: { ...current.draft, tags: addTags(current.draft.tags, raw) },
    }));
  };
  const remove = (tag: string) =>
    local.update((current) => ({
      ...current,
      draft: { ...current.draft, tags: current.draft.tags.filter((value) => value !== tag) },
    }));
  // 打字中途出现分隔符（逗号、顿号或粘贴一串）就当场拆开加上。
  const accept = (value: string) => (TAG_SEPARATOR.test(value) ? commit(value) : setText(value));

  const open = () => {
    // 同步渲染后立刻 focus，留在点击手势里，iOS 才会弹键盘。
    flushSync(() => setEditing(true));
    input.current?.focus();
    // 等键盘弹起再把输入框和联想挪到可见处。
    setTimeout(() => {
      input.current?.scrollIntoView({
        block: 'center',
        behavior: window.matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth',
      });
    }, 300);
  };
  // 失焦（点空白、收键盘）时把写了一半的字加上；Esc 是放弃，不加。
  const close = () => {
    if (cancelled.current) setText('');
    else commit(text);
    cancelled.current = false;
    setEditing(false);
  };

  return (
    <>
      <div className="mt-1 flex flex-wrap gap-x-2 gap-y-1">
        {custom.map((tag) => (
          <CustomTagChip key={tag} tag={tag} disabled={busy} onRemove={remove} />
        ))}
        <span className="relative inline-flex min-h-11 items-center">
          {editing ? (
            <input
              ref={input}
              aria-label="自定义标签"
              className="h-9 w-36 rounded-full border border-primary/60 bg-card px-3 text-base text-foreground outline-none placeholder:text-xs placeholder:text-muted-foreground"
              placeholder="写一个标签"
              maxLength={CUSTOM_TAG_MAX_LENGTH}
              enterKeyHint="done"
              autoComplete="off"
              value={text}
              onChange={(event) =>
                composing.current ? setText(event.target.value) : accept(event.target.value)
              }
              onCompositionStart={() => {
                composing.current = true;
              }}
              onCompositionEnd={(event) => {
                composing.current = false;
                accept(event.currentTarget.value);
              }}
              onPaste={(event) => {
                const pasted = event.clipboardData.getData('text');
                if (!TAG_SEPARATOR.test(pasted)) return;
                // maxLength 会先截断粘贴内容，所以一串标签要在这里拆。
                event.preventDefault();
                commit(text + pasted);
              }}
              onKeyDown={(event) => {
                if (event.key === 'Enter' && !event.nativeEvent.isComposing && !composing.current) {
                  event.preventDefault();
                  commit(text);
                } else if (event.key === 'Escape') {
                  cancelled.current = true;
                  event.currentTarget.blur();
                }
              }}
              onBlur={close}
            />
          ) : (
            <button
              type="button"
              disabled={busy || full}
              onClick={open}
              className={cn(
                CHIP,
                'border-dashed border-input bg-transparent text-muted-foreground disabled:opacity-40'
              )}
            >
              <Plus className="size-3.5" aria-hidden />
              自定义
            </button>
          )}
        </span>
      </div>
      {editing ? <TagSuggestions query={text} selected={draft.tags} onPick={commit} /> : null}
    </>
  );
}

function CustomTagChip({
  tag,
  disabled,
  onRemove,
}: {
  tag: string;
  disabled: boolean;
  onRemove: (tag: string) => void;
}) {
  return (
    <span className="relative inline-flex min-h-11 items-center">
      <button
        type="button"
        disabled={disabled}
        aria-label={`删除标签 ${tag}`}
        onClick={() => onRemove(tag)}
        className={cn(CHIP, CHIP_ON, 'pr-2 disabled:opacity-40')}
      >
        {tag}
        <X className="size-3.5 opacity-70" aria-hidden />
      </button>
    </span>
  );
}

function TagSuggestions({
  query,
  selected,
  onPick,
}: {
  query: string;
  selected: string[];
  onPick: (tag: string) => void;
}) {
  const list = tagSuggestions(query, selected);
  if (!list.length) return null;
  return (
    <div
      aria-label="常用标签"
      className="flex gap-1.5 overflow-x-auto pb-1 pt-1.5 [scrollbar-width:none] [&::-webkit-scrollbar]:hidden"
    >
      {list.map((tag) => (
        <button
          type="button"
          key={tag}
          onPointerDown={keepFocus}
          onMouseDown={keepFocus}
          onClick={() => onPick(tag)}
          className="min-h-8 shrink-0 rounded-full border border-border px-3 text-xs text-foreground/85"
        >
          {tag}
        </button>
      ))}
    </div>
  );
}

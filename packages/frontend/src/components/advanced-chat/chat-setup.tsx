'use client';

import { useEffect, useMemo, useRef, useState } from 'react';
import { Plus, Puzzle } from 'lucide-react';
import dynamic from 'next/dynamic';
import {
  ADVANCED_CHAT_WORLD_BOOK_LIMITS,
  type AdvancedChatView,
  type AdvancedWorldBookEntry,
} from '@miniapp/shared';
import {
  WorldBookRow,
  type WorldBookRowActions,
} from '@/components/advanced-editor/world-book-entry';
import { Button } from '@/components/ui/button';
import type { WriteTarget } from '@/components/card-mods/mod-write-sheet';
import { newWorldBookEntry } from '@/lib/advanced-card/world-book-trigger';
import { useSaveAdvancedChatSettings, useSaveAdvancedChatWorldBook } from '@/lib/api/advanced-chat';
import { requireAccount } from '@/lib/auth/login-sheet';
import { createUuid } from '@/lib/uuid';
import { SaveFailed } from './advanced-chat-sheets';

const ModWriteSheet = dynamic(
  () => import('@/components/card-mods/mod-write-sheet').then((m) => m.ModWriteSheet),
  { ssr: false }
);

const PROMPTS = [
  ['system_prompt', '系统提示词', 3],
  ['pre_prompt', '前置提示词', 2],
  ['post_prompt', '后置提示词', 2],
] as const;
const MAX_PROMPT_CHARS = 20_000;
const NO_PROMPTS = { system_prompt: '', pre_prompt: '', post_prompt: '' };

/** 只对这段对话生效的提示词和世界书，共用一个保存（春水如此）。没点保存就关掉面板，写好的也不丢。 */
export function ChatSetup({
  sessionId,
  characterId,
  view,
}: {
  sessionId: string | null;
  characterId: string;
  view: AdvancedChatView;
}) {
  const prompts = useSaveAdvancedChatSettings(sessionId);
  const book = useSaveAdvancedChatWorldBook(sessionId);
  const { system_prompt, pre_prompt, post_prompt } = view.settings;
  const saved = { system_prompt, pre_prompt, post_prompt };
  const [draft, setDraft] = useState(saved);
  const [entries, setEntries] = useState(view.world_book);
  // 缓存里存的是另一份拷贝，拿它比永远算「改过」，所以自己记住上次存的
  const [savedEntries, setSavedEntries] = useState(entries);
  const promptsDirty = PROMPTS.some(([key]) => draft[key] !== saved[key]);
  const bookDirty = entries !== savedEntries;
  const dirty = promptsDirty || bookDirty;
  const pending = prompts.isPending || book.isPending;
  const save = () => {
    if (promptsDirty) prompts.mutate(draft);
    if (bookDirty) book.mutate(entries, { onSuccess: () => setSavedEntries(entries) });
  };
  const [asMod, setAsMod] = useState<WriteTarget | null>(null);
  const [movedToMod, setMovedToMod] = useState(false);
  const written = entries.length > 0 || PROMPTS.some(([key]) => draft[key].trim());
  // 存成 MOD 并在这里开着以后，这里的要清掉，不然同样的话会发两遍
  const clear = () => {
    setDraft(NO_PROMPTS);
    prompts.mutate(NO_PROMPTS);
    if (!entries.length) return;
    const none: Entries = [];
    setEntries(none);
    book.mutate(none, { onSuccess: () => setSavedEntries(none) });
  };
  const flush = useRef(() => {});
  flush.current = () => {
    if (!pending) save();
  };
  useEffect(() => () => flush.current(), []);
  return (
    <div className="rounded-2xl border border-border bg-card p-4">
      <p className="text-[14px] font-semibold">本对话的设定</p>
      {PROMPTS.map(([key, label, rows]) => (
        <label key={key} className="mt-3 block text-[13px] text-muted-foreground">
          {label}
          <textarea
            rows={rows}
            value={draft[key]}
            maxLength={MAX_PROMPT_CHARS}
            onChange={(event) => setDraft({ ...draft, [key]: event.target.value })}
            className="chat-scroll-area mt-1.5 w-full resize-y rounded-xl border border-border bg-background px-3 py-2.5 text-[15px] leading-6 text-foreground outline-none focus:border-primary/60"
          />
        </label>
      ))}
      <WorldBook entries={entries} onChange={setEntries} />
      <Button
        type="button"
        variant="outline"
        className="mt-3 min-h-11 w-full rounded-xl"
        disabled={!dirty || pending}
        onClick={save}
      >
        {pending ? '保存中' : !dirty && (prompts.isSuccess || book.isSuccess) ? '已保存' : '保存'}
      </Button>
      <SaveFailed show={prompts.isError || book.isError} />
      {sessionId && written ? (
        <button
          type="button"
          onClick={() => {
            if (!requireAccount('feature')) return;
            setMovedToMod(false);
            setAsMod({ id: createUuid(), fresh: true, start: { ...draft, world_book: entries } });
          }}
          className="mt-1 flex min-h-11 w-full items-center justify-center gap-1.5 text-[13.5px] text-primary"
        >
          <Puzzle className="size-4" aria-hidden />
          存成 MOD，别的对话也能用
        </button>
      ) : null}
      {movedToMod ? (
        <p role="status" className="mt-2 text-center text-[12.5px] text-muted-foreground">
          已存成 MOD，在这段对话里开着
        </p>
      ) : null}
      {asMod && sessionId ? (
        <ModWriteSheet
          target={asMod}
          chat={{ sessionId, characterId }}
          onClose={() => setAsMod(null)}
          onSaved={(enabled) => {
            setAsMod(null);
            if (!enabled) return;
            clear();
            setMovedToMod(true);
          }}
        />
      ) : null}
    </div>
  );
}

type Entries = AdvancedWorldBookEntry[];

function WorldBook({
  entries,
  onChange,
}: {
  entries: Entries;
  onChange: (change: (entries: Entries) => Entries) => void;
}) {
  const [open, setOpen] = useState<number | null>(null);
  const actions = useMemo<WorldBookRowActions>(
    () => ({
      onToggleOpen: (index) => setOpen((current) => (current === index ? null : index)),
      onChange: (index, entry) =>
        onChange((list) => list.map((item, at) => (at === index ? entry : item))),
      onRemove: (index) => {
        setOpen(null);
        onChange((list) => list.filter((_, at) => at !== index));
      },
      onMove: (index, step) => {
        setOpen(index + step);
        onChange((list) => {
          const next = [...list];
          const [entry] = next.splice(index, 1);
          next.splice(index + step, 0, entry!);
          return next;
        });
      },
    }),
    [onChange]
  );
  const add = () => {
    setOpen(entries.length);
    onChange((list) => [...list, newWorldBookEntry(`条目 ${list.length + 1}`)]);
  };
  return (
    <div className="mt-4" role="group" aria-label="世界书">
      <p className="text-[13px] text-muted-foreground">世界书</p>
      <ul>
        {entries.map((entry, index) => (
          <WorldBookRow
            key={index}
            entry={entry}
            index={index}
            count={entries.length}
            open={open === index}
            selected={null}
            actions={actions}
          />
        ))}
      </ul>
      {entries.length < ADVANCED_CHAT_WORLD_BOOK_LIMITS.entries ? (
        <button
          type="button"
          onClick={add}
          className="mt-2 flex min-h-11 w-full items-center justify-center gap-1.5 rounded-2xl border border-dashed border-border text-[13.5px] text-primary"
        >
          <Plus className="size-4" aria-hidden />
          添加条目
        </button>
      ) : null}
    </div>
  );
}

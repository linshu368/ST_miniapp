'use client';

import { useEffect, useRef, useState, type ReactNode } from 'react';
import { ChevronDown, RefreshCw } from 'lucide-react';
import { CREATOR_PRESET_CATALOG, type CharacterDraft } from '@miniapp/shared';
import { cn } from '@/lib/utils';
import type { CreatorTestChatModel } from './use-creator-test-chat';
import { CREATOR_TEST_FIELD_LABELS } from './use-creator-test-session';

type Props = { model: CreatorTestChatModel };
type Tab = 'background' | 'preset' | 'opening';
const TABS: { key: Tab; label: string }[] = [
  { key: 'background', label: '背景' },
  { key: 'preset', label: '预设' },
  { key: 'opening', label: '开场白' },
];
const TEXTAREA =
  'block min-h-[72px] w-full flex-1 resize-none rounded-xl border border-border bg-background px-3 py-2 text-[13.5px] leading-[1.7] outline-none focus:border-primary/40';
const NOTE = 'shrink-0 text-[11.5px] text-muted-foreground';
/** 下拉超过这么多就收起抽屉 */
const DRAG_CLOSE_PX = 60;

function busyOf(m: CreatorTestChatModel): boolean {
  return m.turn.generating || m.turn.serverBusy || m.session.syncing || m.undo.clearing;
}

function FilesNote({ count, onEdit }: { count: number; onEdit: () => void }) {
  if (count === 0) return null;
  return (
    <p className={NOTE}>
      另有导入文件 {count} 个 ·{' '}
      <button type="button" onClick={onEdit} className="text-primary underline underline-offset-4">
        去编辑页改
      </button>
    </p>
  );
}

function SettingsPane({ model: m, tab, draft }: Props & { tab: Tab; draft: CharacterDraft }) {
  const update = m.session.updateDraft;
  if (tab === 'background')
    return (
      <>
        <textarea
          aria-label="背景"
          value={draft.background}
          onChange={(event) => update({ background: event.target.value })}
          className={TEXTAREA}
        />
        <FilesNote count={draft.backgroundFiles.length} onEdit={m.toEditor} />
      </>
    );
  if (tab === 'preset') {
    const selected = draft.selectedPresetIds;
    return (
      <>
        <div className="flex shrink-0 flex-wrap gap-1.5" aria-label="预设模板，可多选">
          {CREATOR_PRESET_CATALOG.map((item) => {
            const on = selected.includes(item.id);
            return (
              <button
                key={item.id}
                type="button"
                aria-pressed={on}
                onClick={() =>
                  update({
                    selectedPresetIds: on
                      ? selected.filter((id) => id !== item.id)
                      : [...selected, item.id],
                  })
                }
                className={cn(
                  'min-h-8 rounded-full border px-3 text-[12px]',
                  on
                    ? 'border-primary/40 bg-primary/10 font-medium text-primary'
                    : 'border-border text-muted-foreground'
                )}
              >
                {item.title}
              </button>
            );
          })}
        </div>
        <textarea
          aria-label="预设"
          placeholder="自己写的预设（可不填）"
          value={draft.preset}
          onChange={(event) => update({ preset: event.target.value })}
          className={TEXTAREA}
        />
        <FilesNote count={draft.presetFiles.length} onEdit={m.toEditor} />
      </>
    );
  }
  return (
    <>
      <textarea
        aria-label="开场白"
        value={draft.opening}
        onChange={(event) => update({ opening: event.target.value })}
        className={TEXTAREA}
      />
      <p className={NOTE}>开场白只在每段开头出现，改了要从头再聊才看得到</p>
    </>
  );
}

function SettingsFooter({ model: m, tab }: Props & { tab: Tab }) {
  const busy = busyOf(m);
  if (tab === 'opening')
    return (
      <button
        type="button"
        onClick={m.restartWithOpening}
        disabled={busy || !m.session.openingChanged}
        className="ml-auto flex h-9 items-center rounded-[10px] bg-primary px-3.5 text-[13px] font-semibold text-primary-foreground disabled:opacity-40"
      >
        从头再聊
      </button>
    );
  return (
    <button
      type="button"
      onClick={m.regenerateWithSettings}
      disabled={busy || !m.turn.canRegenerate || m.rounds === 0}
      className="ml-auto flex h-9 items-center gap-1.5 rounded-[10px] bg-primary px-3.5 text-[13px] font-semibold text-primary-foreground disabled:opacity-40"
    >
      <RefreshCw className="size-[15px]" aria-hidden />
      重写上一条
    </button>
  );
}

/**
 * 试聊页上的「改设定」抽屉：改的就是编辑页那份本机草稿。打开时顶替输入框占下半屏、不压暗，
 * 对话区跟着变矮并贴底，刚才那条回复正好露在抽屉上方；改完「重写上一条」就用新设定再回一遍。
 */
export function CreatorTestSettingsSheet({ model: m }: Props) {
  const [tab, setTab] = useState<Tab>('background');
  const dragFrom = useRef<number | null>(null);
  const sectionRef = useRef<HTMLElement>(null);
  const draft = m.session.draft;
  const open = Boolean(draft && m.ready && m.settingsOpen);
  useEffect(() => {
    if (!open) return;
    // 抽屉顶替输入框后对话区变矮，浏览器的滚动锚定会停在原处：排好版后贴回底部，让刚才那条回复露出来
    const frame = requestAnimationFrame(() => {
      const list =
        sectionRef.current?.parentElement?.querySelector<HTMLElement>('.chat-scroll-area');
      if (list) list.scrollTop = list.scrollHeight;
    });
    return () => cancelAnimationFrame(frame);
  }, [open]);
  if (!draft || !open) return null;
  const close = () => m.setSettingsOpen(false);
  const dirty: Record<Tab, boolean> = {
    background: m.session.pending.includes('background'),
    preset: m.session.pending.includes('preset'),
    opening: m.session.openingChanged,
  };
  return (
    <section
      ref={sectionRef}
      role="dialog"
      aria-label="改设定"
      className="flex h-[52%] min-h-[240px] shrink-0 flex-col rounded-t-[20px] border-t border-border bg-card pb-[max(12px,env(safe-area-inset-bottom))] shadow-[0_-12px_30px_rgba(0,0,0,0.25)] duration-200 animate-in slide-in-from-bottom-8"
    >
      <div
        className="flex h-5 shrink-0 cursor-grab touch-none items-center justify-center"
        onPointerDown={(event) => {
          dragFrom.current = event.clientY;
          event.currentTarget.setPointerCapture(event.pointerId);
        }}
        onPointerUp={(event) => {
          const from = dragFrom.current;
          dragFrom.current = null;
          if (from !== null && event.clientY - from > DRAG_CLOSE_PX) close();
        }}
        aria-hidden
      >
        <i className="h-1 w-9 rounded-full bg-border" />
      </div>
      <div className="flex shrink-0 items-center gap-2 px-4 pb-2">
        <span className="text-[15px] font-semibold">改设定</span>
        <small className="text-[11.5px] text-muted-foreground">改的就是编辑页那份</small>
        <button
          type="button"
          onClick={close}
          className="ml-auto flex h-8 items-center gap-0.5 px-1.5 text-[12.5px] text-muted-foreground"
        >
          收起
          <ChevronDown className="size-3.5" aria-hidden />
        </button>
      </div>
      <div className="flex min-h-0 flex-1 flex-col gap-2 px-3.5">
        <div
          role="tablist"
          className="flex shrink-0 gap-1 self-start rounded-[10px] bg-foreground/[0.06] p-[3px]"
        >
          {TABS.map((item) => (
            <button
              key={item.key}
              type="button"
              role="tab"
              aria-selected={tab === item.key}
              onClick={() => setTab(item.key)}
              className={cn(
                'relative h-7 rounded-lg px-3 text-[12.5px]',
                tab === item.key
                  ? 'bg-primary/10 font-semibold text-primary ring-1 ring-inset ring-primary/40'
                  : 'text-muted-foreground'
              )}
            >
              {item.label}
              {dirty[item.key] ? (
                <i
                  className="absolute right-[3px] top-[3px] size-1.5 rounded-full bg-primary"
                  aria-label="改过"
                />
              ) : null}
            </button>
          ))}
        </div>
        <SettingsPane model={m} tab={tab} draft={draft} />
      </div>
      <div className="flex shrink-0 items-center gap-2 px-3.5 pt-2.5">
        <SettingsFooter model={m} tab={tab} />
      </div>
    </section>
  );
}

/** 抽屉收着、改了还没用上时，输入框上方提醒一句；开场白要从头再聊才看得到。 */
export function CreatorTestPendingBar({ model: m }: Props) {
  const { pending, openingChanged } = m.session;
  if (m.turn.generating || m.undo.clearing) return null;
  let text: ReactNode = null;
  let action: { label: string; run: () => void; disabled?: boolean } | null = null;
  if (openingChanged) {
    text = (
      <>
        <b className="font-semibold text-primary">「开场白」</b>改了，从头再聊才看得到
      </>
    );
    action = { label: '从头再聊', run: m.restartWithOpening };
  } else if (pending.length > 0 && m.rounds > 0) {
    text = (
      <>
        {pending.map((field) => (
          <b key={field} className="font-semibold text-primary">
            「{CREATOR_TEST_FIELD_LABELS[field]}」
          </b>
        ))}
        改了，下一条回复生效
      </>
    );
    action = {
      label: '重写上一条',
      run: m.regenerateWithSettings,
      disabled: !m.turn.canRegenerate,
    };
  }
  if (!text || !action) return null;
  return (
    <div
      role="status"
      className="mx-3 mb-1.5 flex shrink-0 items-center gap-2 rounded-xl border border-primary/30 bg-primary/[0.08] py-1.5 pl-3 pr-1.5 text-[12.5px]"
    >
      <span className="min-w-0 flex-1">{text}</span>
      <button
        type="button"
        onClick={action.run}
        disabled={action.disabled || m.session.syncing}
        className="h-7 shrink-0 rounded-lg bg-primary px-2.5 text-[12px] font-semibold text-primary-foreground disabled:opacity-40"
      >
        {action.label}
      </button>
    </div>
  );
}

/** 只为对比：去掉选项、状态这类标签块，留正文 */
function plainReply(text: string, displayName: string): string {
  return text
    .replace(/<([a-zA-Z_][\w-]*)[^>]*>[\s\S]*?<\/\1>/g, '')
    .replace(/<[^>]+>/g, '')
    .replaceAll('{{user}}', displayName || '你')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

/** 改设定后重写的那条回复下面，收着改之前的一版，展开就能对比。 */
export function CreatorTestPreviousReply({ model: m, turnIndex }: Props & { turnIndex: number }) {
  const previous = m.previousReply;
  if (!previous || previous.turnIndex !== turnIndex) return null;
  return (
    <details className="group mb-1 mt-1 rounded-xl bg-foreground/[0.06] text-[13px] leading-[1.7]">
      <summary className="flex min-h-9 cursor-pointer list-none items-center gap-1.5 px-3 text-[12px] text-muted-foreground [&::-webkit-details-marker]:hidden">
        上一版（改设定前）
        <ChevronDown
          className="ml-auto size-3.5 transition-transform group-open:rotate-180"
          aria-hidden
        />
      </summary>
      <p className="whitespace-pre-wrap px-3 pb-2.5 text-foreground/70">
        {plainReply(previous.text, m.displayName)}
      </p>
    </details>
  );
}

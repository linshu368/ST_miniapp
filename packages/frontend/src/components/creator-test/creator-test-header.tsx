'use client';

import { useEffect, useRef, useState } from 'react';
import { ArrowLeft, Check, ChevronDown, Eraser, PencilLine } from 'lucide-react';
import { CREATOR_TEST_MAX_ROUNDS } from '@miniapp/shared';
import { Sheet, SheetContent, SheetDescription, SheetTitle } from '@/components/ui/sheet';
import { cn } from '@/lib/utils';
import { CreatorModeTabs } from './creator-mode-tabs';
import { CREATOR_TEST_FIELD_LABELS } from './use-creator-test-session';
import type { CreatorTestChatModel } from './use-creator-test-chat';

type Props = { model: CreatorTestChatModel };

const BADGE =
  'rounded-full border border-primary/25 bg-primary/10 px-[7px] py-px text-[10.5px] font-medium text-primary';

export function CreatorTestTopBar({ model: m }: Props) {
  const busy = m.turn.generating || m.turn.serverBusy || m.session.restarting;
  return (
    <header className="relative z-10 flex h-12 shrink-0 items-center px-2.5 pt-[env(safe-area-inset-top)]">
      <button
        type="button"
        aria-label="返回我的创作"
        onClick={m.goBack}
        className="grid size-10 place-items-center text-foreground"
      >
        <ArrowLeft className="size-5" aria-hidden />
      </button>
      <CreatorModeTabs
        active="test"
        onEdit={m.toEditor}
        className="absolute left-1/2 -translate-x-1/2"
      />
      <button
        type="button"
        onClick={m.clear}
        disabled={busy || m.rounds === 0}
        className="ml-auto flex min-h-10 items-center gap-1 px-2 text-[12.5px] text-muted-foreground disabled:opacity-35"
      >
        <Eraser className="size-3.5" aria-hidden />
        清空
      </button>
    </header>
  );
}

function CreatorTestHelp({ open, onClose }: { open: boolean; onClose: () => void }) {
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!open) return;
    const onDown = (event: PointerEvent) => {
      if (!ref.current?.contains(event.target as Node)) onClose();
    };
    document.addEventListener('pointerdown', onDown);
    return () => document.removeEventListener('pointerdown', onDown);
  }, [open, onClose]);
  if (!open) return null;
  return (
    <div
      ref={ref}
      role="status"
      className="absolute inset-x-4 top-[58px] z-20 rounded-[14px] border border-border bg-card px-3.5 py-2.5 text-left text-[12.5px] leading-[1.75] shadow-lg"
    >
      <p>只有你能看到，不算进卡片数据。</p>
      <p>试的是编辑页里现在的内容；已公开的卡，线上版本不受影响。</p>
      <p>只用畅聊模型，免费。一段最多 {CREATOR_TEST_MAX_ROUNDS} 轮，可清空、可删某一轮。</p>
      <p>这里的自定义只在试聊里生效。</p>
    </div>
  );
}

export function CreatorTestTitleBar({
  model: m,
  onOpenEngine,
}: Props & { onOpenEngine: () => void }) {
  const [helpOpen, setHelpOpen] = useState(false);
  const name = m.session.draft?.name.trim() || m.session.character?.name || '未命名角色';
  return (
    <div className="relative flex shrink-0 flex-col items-center gap-[5px] border-b border-border px-3 pb-2.5 pt-1.5">
      <div className="flex min-w-0 max-w-[calc(100%-6.5rem)] items-center gap-1.5 text-[15px] font-semibold">
        <span className="truncate">{name}</span>
        <span className={BADGE}>试聊</span>
        <button
          type="button"
          aria-label="试聊说明"
          aria-expanded={helpOpen}
          onPointerDown={(event) => event.stopPropagation()}
          onClick={() => setHelpOpen((value) => !value)}
          className="relative grid size-[18px] place-items-center rounded-full border border-muted-foreground/50 text-[11px] text-muted-foreground after:absolute after:-inset-3 after:content-['']"
        >
          ?
        </button>
      </div>
      <div className="flex max-w-full items-center gap-2">
        <button
          type="button"
          onClick={onOpenEngine}
          disabled={!m.engine.model}
          className="flex min-h-7 min-w-0 items-center gap-1.5 rounded-full border border-border bg-card px-2.5 text-[12px] text-foreground/85 disabled:opacity-50"
        >
          <i className="size-1.5 shrink-0 rounded-full bg-emerald-400" aria-hidden />
          <span className="truncate">
            {m.engine.model ? `畅聊 · ${m.engine.model.display_name}` : '畅聊'}
          </span>
          <ChevronDown className="size-[13px] shrink-0 text-muted-foreground" aria-hidden />
        </button>
        <CreatorTestSettingsButton model={m} />
      </div>
      <span
        className={cn(
          'absolute right-3.5 top-[9px] text-[11.5px] tabular-nums text-muted-foreground',
          m.full && 'font-semibold text-primary'
        )}
        aria-label={`本段已聊 ${m.rounds} 轮，最多 ${CREATOR_TEST_MAX_ROUNDS} 轮`}
      >
        {m.rounds}/{CREATOR_TEST_MAX_ROUNDS}
      </span>
      <CreatorTestHelp open={helpOpen} onClose={() => setHelpOpen(false)} />
    </div>
  );
}

/** 「改设定」：拉出抽屉，在试聊页上直接改背景、预设、开场白；改了还没用上时带个小点。 */
function CreatorTestSettingsButton({ model: m }: Props) {
  const dirty = m.session.pending.length > 0 || m.session.openingChanged;
  return (
    <button
      type="button"
      onClick={() => m.setSettingsOpen(!m.settingsOpen)}
      disabled={!m.ready || !m.session.draft}
      aria-expanded={m.settingsOpen}
      title={dirty ? '有改动还没用上' : undefined}
      className="relative flex min-h-7 shrink-0 items-center gap-1 rounded-full border border-border bg-card px-2.5 text-[12px] text-foreground/85 disabled:opacity-50"
    >
      <PencilLine className="size-[13px]" aria-hidden />
      改设定
      {dirty ? (
        <i
          className="absolute -right-0.5 -top-0.5 size-2 rounded-full bg-primary ring-2 ring-background"
          aria-hidden
        />
      ) : null}
    </button>
  );
}

/** 编辑页改过、又回来接着这一段：告诉作者改了哪些，选从头再聊或接着聊。 */
export function CreatorTestChangedBanner({ model: m }: Props) {
  const changed = m.session.changed;
  if (changed.length === 0 || m.rounds === 0) return null;
  // 只改了开场白时接着聊没有意义：开场白早就说过了
  const canContinue = !(changed.length === 1 && changed[0] === 'opening');
  return (
    <div
      role="status"
      className="mx-3 mt-2 flex shrink-0 items-center gap-2 rounded-xl border border-border bg-card px-3 py-2 text-[12px]"
    >
      <span className="min-w-0 flex-1">
        改了
        {changed.map((field) => (
          <b key={field} className="font-semibold text-primary">
            「{CREATOR_TEST_FIELD_LABELS[field]}」
          </b>
        ))}
      </span>
      <button
        type="button"
        onClick={m.restartForChanges}
        disabled={m.turn.generating}
        className="h-[30px] shrink-0 rounded-[9px] bg-primary px-2.5 font-semibold text-primary-foreground disabled:opacity-50"
      >
        从头再聊
      </button>
      {canContinue ? (
        <button
          type="button"
          onClick={m.session.dismissChanged}
          className="h-[30px] shrink-0 rounded-[9px] border border-border bg-card px-2.5"
        >
          接着聊
        </button>
      ) : null}
    </div>
  );
}

export function CreatorTestEngineSheet({
  model: m,
  open,
  onOpenChange,
}: Props & { open: boolean; onOpenChange: (open: boolean) => void }) {
  return (
    <Sheet open={open} onOpenChange={onOpenChange}>
      <SheetContent
        side="bottom"
        className="max-h-[70vh] overflow-y-auto rounded-t-3xl border-border bg-background px-4 pb-[calc(env(safe-area-inset-bottom)+1.25rem)] pt-5"
      >
        <SheetTitle className="text-[15px]">选择引擎</SheetTitle>
        <SheetDescription className="mt-0.5 text-[12px]">试聊只开畅聊模型，免费</SheetDescription>
        <div className="mt-3 grid gap-1.5">
          {m.engine.models.map((item) => {
            const active = item.id === m.engine.model?.id;
            return (
              <button
                key={item.id}
                type="button"
                aria-pressed={active}
                onClick={() => {
                  m.engine.choose(item.id);
                  onOpenChange(false);
                }}
                className={cn(
                  'flex min-h-14 items-center gap-3 rounded-2xl border px-3.5 py-2 text-left',
                  active ? 'border-primary/40 bg-primary/[0.06]' : 'border-border bg-card'
                )}
              >
                <span className="min-w-0 flex-1">
                  <span className="block text-[14px] font-medium">{item.display_name}</span>
                  {item.tagline ? (
                    <span className="block truncate text-[11.5px] text-muted-foreground">
                      {item.tagline}
                    </span>
                  ) : null}
                </span>
                {active ? <Check className="size-4 shrink-0 text-primary" aria-hidden /> : null}
              </button>
            );
          })}
        </div>
      </SheetContent>
    </Sheet>
  );
}

'use client';

import { ArrowLeft, ChevronDown, Globe, LockKeyhole } from 'lucide-react';
import type { CreatorVisibility } from '@miniapp/shared';
import { CreationModeSwitch } from '@/components/advanced-card/creation-mode-switch';
import { CreatorModeTabs } from '@/components/creator-test/creator-mode-tabs';
import { Button } from '@/components/ui/button';
import { cn } from '@/lib/utils';
import { visibilityLabel } from './editor-panels';
import { EDITOR_TABS, type EditorTab, type TabCounts } from './editor-places';
import { PhoneTabs } from './editor-tabs';
import { SAVE_TEXT } from './save-text';
import type { AdvancedEditorModel } from './use-advanced-editor';

/** 手机上的顶部和底部；电脑上合成一行，见 editor-top-bar.tsx。 */
export function EditorHeader({
  tab,
  counts,
  fresh,
  cardId,
  onBack,
  onTest,
  onMore,
  onTab,
}: {
  tab: EditorTab;
  counts: TabCounts;
  fresh: boolean;
  cardId: string;
  onBack: () => void;
  onTest: () => void;
  onMore: () => void;
  onTab: (tab: EditorTab) => void;
}) {
  return (
    <div className="sticky top-0 z-20 border-b border-border bg-card shadow-[0_6px_16px_rgb(0_0_0/0.12)]">
      {/* 刚新建时顶部和纯文本卡页对齐，来回切换才不跳 */}
      <header
        className={cn(
          'relative flex items-center justify-between',
          fresh
            ? 'px-4 pt-[max(20px,env(safe-area-inset-top))]'
            : 'px-2 pt-[calc(env(safe-area-inset-top)+0.375rem)]'
        )}
      >
        <button
          type="button"
          aria-label="返回"
          onClick={onBack}
          className="grid size-11 place-items-center"
        >
          <ArrowLeft className="size-5" aria-hidden />
        </button>
        <CreatorModeTabs
          active="edit"
          onTest={onTest}
          className={fresh ? 'absolute left-1/2 -translate-x-1/2' : undefined}
        />
        <button type="button" onClick={onMore} className="min-h-11 px-2 text-[13px] text-primary">
          更多
        </button>
      </header>
      {fresh ? (
        <div className="px-6 pt-3">
          <CreationModeSwitch mode="advanced" advancedId={cardId} />
        </div>
      ) : null}
      <PhoneTabs tabs={EDITOR_TABS} tab={tab} counts={counts} onTab={onTab} />
    </div>
  );
}

export function EditorFooter({
  editor,
  visibility,
  published,
  onVisibility,
  onPublish,
}: {
  editor: AdvancedEditorModel;
  visibility: CreatorVisibility;
  published: boolean;
  onVisibility: () => void;
  onPublish: () => void;
}) {
  const { status, error } = editor;
  const Icon = visibility === 'public' ? Globe : LockKeyhole;
  return (
    <footer className="sticky bottom-0 z-20 border-t border-border bg-background px-4 pb-[calc(env(safe-area-inset-bottom)+0.75rem)] pt-2.5">
      {status === 'error' ? (
        <p role="alert" className="pb-2 text-xs text-destructive">
          {error}
        </p>
      ) : null}
      <div className="flex gap-2">
        <button
          type="button"
          aria-label={`可见性：${visibilityLabel(visibility)}`}
          onClick={onVisibility}
          className="flex min-h-12 items-center gap-1 rounded-xl border border-border bg-card px-3 text-[13px]"
        >
          <Icon className="size-4" aria-hidden />
          {visibilityLabel(visibility)}
          <ChevronDown className="size-3.5 text-muted-foreground" aria-hidden />
        </button>
        <Button
          type="button"
          variant="outline"
          className={cn(
            'min-h-12 flex-1 rounded-xl bg-card',
            status === 'error' && 'border-destructive/60 text-destructive'
          )}
          disabled={status === 'saving' || status === 'saved'}
          onClick={() => void editor.flush()}
        >
          {SAVE_TEXT[status]}
        </Button>
        <Button type="button" className="min-h-12 flex-[1.2] rounded-xl" onClick={onPublish}>
          {published ? '更新' : '发布作品'}
        </Button>
      </div>
    </footer>
  );
}

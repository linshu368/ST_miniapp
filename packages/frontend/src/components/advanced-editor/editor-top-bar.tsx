'use client';

import { ArrowLeft, ChevronDown, Globe, LockKeyhole, PanelRight } from 'lucide-react';
import type { CreatorVisibility } from '@miniapp/shared';
import { Button } from '@/components/ui/button';
import { cn } from '@/lib/utils';
import { visibilityLabel } from './editor-panels';
import { EDITOR_TABS, type EditorTab, type TabCounts } from './editor-places';
import { SAVE_TEXT } from './save-text';
import type { AdvancedEditorModel } from './use-advanced-editor';

/** 电脑上所有操作收在一行，竖向空间全留给内容；手机上分在顶部和底部两处。 */
export function EditorTopBar({
  editor,
  tab,
  counts,
  visibility,
  published,
  paneOpen,
  onBack,
  onTab,
  onMore,
  onVisibility,
  onPublish,
  onPane,
}: {
  editor: AdvancedEditorModel;
  tab: EditorTab;
  counts: TabCounts;
  visibility: CreatorVisibility;
  published: boolean;
  paneOpen: boolean;
  onBack: () => void;
  onTab: (tab: EditorTab) => void;
  onMore: () => void;
  onVisibility: () => void;
  onPublish: () => void;
  onPane: () => void;
}) {
  const { status, error } = editor;
  const Icon = visibility === 'public' ? Globe : LockKeyhole;
  return (
    <header className="flex h-14 shrink-0 items-center gap-1 border-b border-foreground/10 px-3">
      <button
        type="button"
        aria-label="返回"
        onClick={onBack}
        className="grid size-10 shrink-0 place-items-center rounded-lg text-muted-foreground hover:bg-foreground/10 hover:text-foreground"
      >
        <ArrowLeft className="size-[18px]" aria-hidden />
      </button>
      <h1 className="hidden max-w-[11rem] truncate pr-3 text-[15px] font-semibold min-[1240px]:block">
        {editor.content.info.title || '未命名'}
      </h1>
      <nav
        role="tablist"
        aria-label="编辑栏目"
        className="flex h-full min-w-0 items-center overflow-x-auto [scrollbar-width:none]"
      >
        {EDITOR_TABS.map(({ name }) => (
          <button
            key={name}
            type="button"
            role="tab"
            aria-selected={name === tab}
            aria-label={name}
            onClick={() => onTab(name)}
            className={cn(
              'relative flex h-full items-center shrink-0 gap-1 whitespace-nowrap px-2 text-[13px] text-muted-foreground transition-colors hover:text-foreground min-[1000px]:px-2.5 min-[1000px]:text-sm min-[1100px]:px-3',
              name === tab &&
                'font-semibold text-foreground after:absolute after:inset-x-2.5 after:bottom-0 after:h-0.5 after:rounded-full after:bg-primary'
            )}
          >
            {name}
            {counts[name] ? (
              <span className="rounded-full bg-foreground/10 px-1.5 text-[11px] font-normal leading-[18px]">
                {counts[name]}
              </span>
            ) : null}
          </button>
        ))}
      </nav>
      <div className="ml-auto flex shrink-0 items-center gap-2 pl-2">
        {status === 'error' ? (
          <p
            role="alert"
            title={error ?? undefined}
            className="max-w-[10rem] truncate text-xs text-destructive"
          >
            {error}
          </p>
        ) : null}
        <BarButton onClick={onMore}>更多</BarButton>
        <BarButton label={`可见性：${visibilityLabel(visibility)}`} onClick={onVisibility}>
          <Icon className="size-4" aria-hidden />
          <span className="hidden min-[1100px]:inline">{visibilityLabel(visibility)}</span>
          <ChevronDown className="size-3.5 opacity-60" aria-hidden />
        </BarButton>
        <BarButton
          disabled={status === 'saving' || status === 'saved'}
          title="Ctrl / ⌘ + S"
          onClick={() => void editor.flush()}
        >
          {SAVE_TEXT[status]}
        </BarButton>
        <Button type="button" className="h-9 rounded-lg px-4" onClick={onPublish}>
          {published ? '更新' : '发布作品'}
        </Button>
        <button
          type="button"
          aria-label="预览和试聊"
          aria-pressed={paneOpen}
          onClick={onPane}
          className={cn(
            'grid size-9 place-items-center rounded-lg text-muted-foreground hover:bg-foreground/10 hover:text-foreground',
            paneOpen && 'bg-foreground/10 text-foreground'
          )}
        >
          <PanelRight className="size-[18px]" aria-hidden />
        </button>
      </div>
    </header>
  );
}

function BarButton({
  label,
  title,
  disabled,
  onClick,
  children,
}: {
  label?: string;
  title?: string;
  disabled?: boolean;
  onClick: () => void;
  children: React.ReactNode;
}) {
  return (
    <button
      type="button"
      aria-label={label}
      title={title}
      disabled={disabled}
      onClick={onClick}
      className="inline-flex h-9 items-center gap-1.5 whitespace-nowrap rounded-lg bg-foreground/[0.06] px-3 text-[13px] hover:bg-foreground/[0.12] disabled:opacity-50"
    >
      {children}
    </button>
  );
}

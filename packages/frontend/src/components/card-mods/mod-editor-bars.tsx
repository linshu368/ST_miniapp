'use client';

import { ArrowLeft, PanelRight } from 'lucide-react';
import { cardModPublishProblem } from '@miniapp/shared';
import { BarButton, PhoneTabs, WideTabs } from '@/components/advanced-editor/editor-tabs';
import { SAVE_TEXT } from '@/components/advanced-editor/save-text';
import { Button } from '@/components/ui/button';
import { cn } from '@/lib/utils';
import { CharCount, excessText, modExcess } from './mod-chars';
import { MOD_EDITOR_TABS, modTabCounts, type ModEditorTab } from './mod-editor-sections';
import { modTitle } from './mod-text';
import type { CardModEditorModel } from './use-card-mod-editor';

export interface ModBarProps {
  editor: CardModEditorModel;
  tab: ModEditorTab;
  onTab: (tab: ModEditorTab) => void;
  onBack: () => void;
  onMore: () => void;
  /** 打开发布设置 */
  onPublish: () => void;
  /** 照原来的设置直接更新 */
  onUpdate: () => void;
  busy: boolean;
}

interface ModAction {
  label: string;
  run: () => void;
  disabled?: boolean;
}

/**
 * 两个按钮和一句状态。私有的只有自己在用，存了就生效，所以主按钮就是保存；
 * 公开的别人在用，要自己点更新，没点之前一直提醒。
 */
function modActions(props: ModBarProps): { side: ModAction; main: ModAction; note: string } {
  const { editor, busy, onPublish, onUpdate } = props;
  const { item, content, status } = editor;
  const settled = status === 'saving' || status === 'saved';
  const save = { run: () => void editor.flush(), disabled: settled };
  const tooLong = modExcess(content) > 0;
  const draft = { ...save, label: status === 'saved' ? '已存草稿' : SAVE_TEXT[status] };
  if (item?.state !== 'ready')
    return { side: draft, main: { label: '完成', run: onPublish, disabled: tooLong }, note: '' };
  const pending = status !== 'saved' || item.unpublished_changes;
  if (item.visibility === 'public')
    return {
      side: draft,
      main: { label: '更新', run: onUpdate, disabled: tooLong || busy || !pending },
      note: pending ? '有改动没更新' : '',
    };
  const missing = cardModPublishProblem(content);
  return {
    side: { label: '发布设置', run: onPublish, disabled: tooLong },
    main: { ...save, label: status === 'dirty' ? '保存' : SAVE_TEXT[status] },
    note: missing && missing !== '字数' ? `写上${missing}才能用` : pending ? '' : '改动已经生效',
  };
}

export function ModEditorHeader({ editor, tab, onTab, onBack, onMore }: ModBarProps) {
  return (
    <div className="sticky top-0 z-20 border-b border-border bg-card shadow-[0_6px_16px_rgb(0_0_0/0.12)]">
      <header className="flex items-center px-2 pt-[calc(env(safe-area-inset-top)+0.375rem)]">
        <button
          type="button"
          aria-label="返回"
          onClick={onBack}
          className="grid size-11 place-items-center"
        >
          <ArrowLeft className="size-5" aria-hidden />
        </button>
        <h1 className="flex-1 text-[16px] font-semibold">
          {editor.item ? '编辑 MOD' : '新建 MOD'}
        </h1>
        <button type="button" onClick={onMore} className="min-h-11 px-2 text-[13px] text-primary">
          更多
        </button>
      </header>
      <PhoneTabs
        tabs={MOD_EDITOR_TABS}
        tab={tab}
        counts={modTabCounts(editor.content)}
        onTab={onTab}
      />
    </div>
  );
}

export function ModEditorFooter(props: ModBarProps) {
  const { status, error, content } = props.editor;
  const excess = modExcess(content);
  const { side, main, note } = modActions(props);
  return (
    <footer className="sticky bottom-0 z-20 border-t border-border bg-background px-4 pb-[calc(env(safe-area-inset-bottom)+0.75rem)] pt-2">
      {status === 'error' ? (
        <p role="alert" className="pb-1 text-xs text-destructive">
          {error}
        </p>
      ) : null}
      <p className="flex justify-between gap-3 pb-2 text-xs text-muted-foreground">
        <span role="status" className={cn(excess > 0 && 'text-destructive')}>
          {excess ? excessText(excess) : note}
        </span>
        <CharCount content={content} />
      </p>
      <div className="flex gap-2">
        <Button
          type="button"
          variant="outline"
          className="min-h-12 flex-1 rounded-xl bg-card"
          disabled={side.disabled}
          onClick={side.run}
        >
          {side.label}
        </Button>
        <Button
          type="button"
          className="min-h-12 flex-[1.2] rounded-xl"
          disabled={main.disabled}
          onClick={main.run}
        >
          {main.label}
        </Button>
      </div>
    </footer>
  );
}

/** 电脑上所有操作收在一行，和大世界卡的编辑页一样。 */
export function ModEditorTopBar({
  paneOpen,
  onPane,
  ...props
}: ModBarProps & { paneOpen: boolean; onPane: () => void }) {
  const { editor, tab, onTab, onBack, onMore } = props;
  const { status, error, content } = editor;
  const { side, main, note } = modActions(props);
  const excess = modExcess(content);
  const problem = status === 'error' ? error : excess ? excessText(excess) : null;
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
        {modTitle(content.info.title)}
      </h1>
      <WideTabs tabs={MOD_EDITOR_TABS} tab={tab} counts={modTabCounts(content)} onTab={onTab} />
      <div className="ml-auto flex shrink-0 items-center gap-2 pl-2 text-xs text-muted-foreground">
        {problem ? (
          <p role="alert" title={problem} className="max-w-[12rem] truncate text-destructive">
            {problem}
          </p>
        ) : note ? (
          <p role="status" className="whitespace-nowrap">
            {note}
          </p>
        ) : null}
        <CharCount content={content} />
        <BarButton onClick={onMore}>更多</BarButton>
        <BarButton disabled={side.disabled} title="Ctrl / ⌘ + S 保存" onClick={side.run}>
          {side.label}
        </BarButton>
        <Button
          type="button"
          className="h-9 rounded-lg px-4"
          disabled={main.disabled}
          onClick={main.run}
        >
          {main.label}
        </Button>
        <button
          type="button"
          aria-label="预览"
          aria-pressed={paneOpen}
          onClick={onPane}
          className={cn(
            'grid size-9 place-items-center rounded-lg hover:bg-foreground/10 hover:text-foreground',
            paneOpen && 'bg-foreground/10 text-foreground'
          )}
        >
          <PanelRight className="size-[18px]" aria-hidden />
        </button>
      </div>
    </header>
  );
}

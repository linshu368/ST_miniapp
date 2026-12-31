'use client';

import { ArrowLeft, PanelRight } from 'lucide-react';
import { CARD_MOD_LIMITS, cardModChars, cardModFacts, type CardModContent } from '@miniapp/shared';
import { BarButton, PhoneTabs, WideTabs } from '@/components/advanced-editor/editor-tabs';
import { SAVE_TEXT } from '@/components/advanced-editor/save-text';
import { Button } from '@/components/ui/button';
import { cn } from '@/lib/utils';
import { MOD_EDITOR_TABS, modTabCounts, type ModEditorTab } from './mod-editor-sections';
import { modTitle } from './mod-text';
import type { CardModEditorModel } from './use-card-mod-editor';

export interface ModBarProps {
  editor: CardModEditorModel;
  tab: ModEditorTab;
  onTab: (tab: ModEditorTab) => void;
  onBack: () => void;
  onMore: () => void;
  onPublish: () => void;
}

/** 超过上限多少字；没超是 0 */
export const modExcess = (content: CardModContent) =>
  Math.max(0, cardModChars(cardModFacts(content)) - CARD_MOD_LIMITS.chars);
const isPublished = ({ item }: CardModEditorModel) => item?.state === 'ready';

/** 会发给模型的字数。样式和文本规则不算，所以和各栏目自己的字数对不上是正常的。 */
function CharCount({ content }: { content: CardModContent }) {
  const chars = cardModChars(cardModFacts(content));
  return (
    <span className={cn('whitespace-nowrap', modExcess(content) > 0 && 'text-destructive')}>
      {chars.toLocaleString('en-US')} / {CARD_MOD_LIMITS.chars.toLocaleString('en-US')} 字
    </span>
  );
}
const excessText = (excess: number) => `超出 ${excess.toLocaleString('en-US')} 字，删短后才能发布`;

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

export function ModEditorFooter({ editor, onPublish }: ModBarProps) {
  const { status, error, content } = editor;
  const excess = modExcess(content);
  return (
    <footer className="sticky bottom-0 z-20 border-t border-border bg-background px-4 pb-[calc(env(safe-area-inset-bottom)+0.75rem)] pt-2">
      {status === 'error' ? (
        <p role="alert" className="pb-1 text-xs text-destructive">
          {error}
        </p>
      ) : null}
      <p className="flex justify-between gap-3 pb-2 text-xs text-muted-foreground">
        <span role="status" className={cn(excess > 0 && 'text-destructive')}>
          {excess ? excessText(excess) : ''}
        </span>
        <CharCount content={content} />
      </p>
      <div className="flex gap-2">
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
        <Button
          type="button"
          className="min-h-12 flex-[1.2] rounded-xl"
          disabled={excess > 0}
          onClick={onPublish}
        >
          {isPublished(editor) ? '更新' : '发布'}
        </Button>
      </div>
    </footer>
  );
}

/** 电脑上所有操作收在一行，和大世界卡的编辑页一样。 */
export function ModEditorTopBar({
  editor,
  tab,
  paneOpen,
  onTab,
  onBack,
  onMore,
  onPublish,
  onPane,
}: ModBarProps & { paneOpen: boolean; onPane: () => void }) {
  const { status, error, content } = editor;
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
        ) : null}
        <CharCount content={content} />
        <BarButton onClick={onMore}>更多</BarButton>
        <BarButton
          disabled={status === 'saving' || status === 'saved'}
          title="Ctrl / ⌘ + S"
          onClick={() => void editor.flush()}
        >
          {SAVE_TEXT[status]}
        </BarButton>
        <Button
          type="button"
          className="h-9 rounded-lg px-4"
          disabled={excess > 0}
          onClick={onPublish}
        >
          {isPublished(editor) ? '更新' : '发布'}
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

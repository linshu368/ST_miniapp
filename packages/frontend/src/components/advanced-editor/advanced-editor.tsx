'use client';

import { useCallback, useEffect, useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import {
  ArrowLeft,
  BookOpen,
  ChevronDown,
  CodeXml,
  FileUp,
  LockKeyhole,
  Paintbrush,
  PenLine,
  Settings2,
  Globe,
  type LucideIcon,
  IdCard,
} from 'lucide-react';
import Link from 'next/link';
import { useRouter, useSearchParams } from 'next/navigation';
import type { AdvancedCard, CreatorVisibility } from '@miniapp/shared';
import { CreationModeSwitch } from '@/components/advanced-card/creation-mode-switch';
import { ADVANCED_IMPORT_PATH } from '@/components/advanced-card/paths';
import { CreatorModeTabs } from '@/components/creator-test/creator-mode-tabs';
import { Button } from '@/components/ui/button';
import { useAdvancedCardQuery } from '@/lib/api/advanced-cards';
import { forgetAdvancedChatViews } from '@/lib/api/advanced-chat';
import { ApiClientError } from '@/lib/api/client';
import { chatEntryPath } from '@/lib/chat-entry';
import { usePageReady } from '@/lib/perf/page-ready';
import { useTelegramBackButton } from '@/lib/telegram';
import { cn } from '@/lib/utils';
import {
  ConflictDialog,
  LeaveDialog,
  MoreSheet,
  PublishSheet,
  VisibilitySheet,
  visibilityLabel,
} from './editor-panels';
import { useStudioImageReturn } from './image-slots';
import { GuideSection } from './section-guide';
import { InfoSection } from './section-info';
import { LookSection, type LookTab } from './section-look';
import { PromptSection, type PromptTab } from './section-prompt';
import { SettingsSection } from './section-settings';
import { WorldBookSection } from './section-world-book';
import { StageChecker } from './stage-checker';
import { useAdvancedEditor, type AdvancedEditorModel } from './use-advanced-editor';
import { useCardAssist, type CardAssist } from './use-card-assist';

const ROUTE = '/creation/advanced/:id';
const TABS: ReadonlyArray<{ name: EditorTab; icon: LucideIcon }> = [
  { name: '基础信息', icon: IdCard },
  { name: '主提示词', icon: PenLine },
  { name: '引导页 HTML', icon: CodeXml },
  { name: '世界书', icon: BookOpen },
  { name: '平台美化', icon: Paintbrush },
  { name: '设置', icon: Settings2 },
];
type EditorTab = '基础信息' | '主提示词' | '引导页 HTML' | '世界书' | '平台美化' | '设置';
type PanelName = 'more' | 'visibility' | 'publish' | 'leave' | null;
interface Place {
  tab: EditorTab;
  prompt: PromptTab;
  look: LookTab;
}
/** 改几个字、试聊、回来接着改是最常见的来回，回来要停在刚才的栏目。只在这次打开期间记着。 */
const places = new Map<string, Place>();
const FIRST_PLACE: Place = { tab: '基础信息', prompt: '人设与规则', look: 'CSS' };

export function AdvancedEditorPage({ id }: { id: string }) {
  const query = useAdvancedCardQuery(id);
  const fresh = useSearchParams().get('new') === '1';
  // 新建的卡要到第一次保存才在服务端建出来，之前读不到是正常的
  const blank = fresh && query.error instanceof ApiClientError && query.error.code === 'NOT_FOUND';
  const card = query.data?.card ?? null;
  usePageReady(ROUTE, Boolean(card) || blank, false, query.isError && !blank);
  if (card || blank) return <AdvancedEditor id={id} card={card} fresh={fresh} />;
  if (!query.isError)
    return (
      <main className="mx-auto max-w-lg px-6 py-10 text-sm text-muted-foreground" role="status">
        正在打开…
      </main>
    );
  return (
    <main className="mx-auto max-w-lg px-6 py-10">
      <Link
        href="/creation?tab=created"
        className="flex min-h-11 items-center gap-2 text-sm text-primary"
      >
        <ArrowLeft className="size-4" aria-hidden />
        返回我的创作
      </Link>
      <p className="mt-6 text-sm leading-7">{query.error.message}</p>
      <Button
        type="button"
        variant="outline"
        className="mt-4 min-h-11 rounded-xl"
        onClick={() => void query.refetch()}
      >
        重新加载
      </Button>
    </main>
  );
}

function AdvancedEditor({
  id,
  card,
  fresh,
}: {
  id: string;
  card: AdvancedCard | null;
  fresh: boolean;
}) {
  const router = useRouter();
  const client = useQueryClient();
  const editor = useAdvancedEditor(id, card);
  useStudioImageReturn(editor);
  const [place, setPlace] = useState(() => places.get(id) ?? FIRST_PLACE);
  const [panel, setPanel] = useState<PanelName>(null);
  const [visibility, setVisibility] = useState<CreatorVisibility | null>(null);
  const [toast, notify] = useToast();
  const published = editor.card?.state === 'ready';
  const shownVisibility = visibility ?? editor.card?.visibility ?? 'private';

  const go = useCallback(
    (patch: Partial<Place>) =>
      setPlace((current) => {
        const next = { ...current, ...patch };
        places.set(id, next);
        return next;
      }),
    [id]
  );
  const leave = useCallback(
    () => router.push(editor.card ? '/creation?tab=created' : '/creation'),
    [router, editor.card]
  );
  const { session, autoSave } = editor;
  const back = useCallback(() => {
    // 自动保存开着时离开会自己存；关着才要问
    if (!autoSave && session.dirty) setPanel('leave');
    else leave();
  }, [autoSave, session, leave]);
  useTelegramBackButton(back);

  const preview = async () => {
    if (!(await editor.flush())) return;
    forgetAdvancedChatViews(client);
    router.push(chatEntryPath(id, { source: `advanced.${id}` }));
  };
  const fix = (field: string) => {
    setPanel(null);
    if (field === '人设与规则') go({ tab: '主提示词', prompt: '人设与规则' });
    else go({ tab: '基础信息' });
    // 等面板收起、栏目换好再滚过去
    window.setTimeout(() => {
      const target = document.querySelector<HTMLElement>(`main [aria-label="${field}"]`);
      target?.scrollIntoView({ block: 'center' });
      if (target?.matches('input,textarea')) target.focus({ preventScroll: true });
    }, 320);
  };

  return (
    <main className="mx-auto flex min-h-[100svh] w-full max-w-lg flex-col bg-background text-foreground">
      <EditorHeader
        tab={place.tab}
        counts={{
          世界书: editor.content.prompt.world_book.length,
          平台美化: editor.content.prompt.text_rules.length,
        }}
        fresh={fresh && !published}
        cardId={id}
        onBack={back}
        onTest={() => void preview()}
        onMore={() => setPanel('more')}
        onTab={(tab) => {
          go({ tab });
          window.scrollTo({ top: 0, behavior: 'instant' });
        }}
      />
      <div className="flex-1 px-4 py-4">
        {fresh && editor.status === 'idle' && place.tab === '基础信息' ? (
          <Link
            href={ADVANCED_IMPORT_PATH}
            prefetch={false}
            className="mb-4 flex min-h-12 items-center justify-center gap-2 rounded-xl border border-border bg-card text-sm text-primary"
          >
            <FileUp className="size-4" aria-hidden />
            导入现成的卡
          </Link>
        ) : null}
        <EditorBody editor={editor} place={place} onPlace={go} notify={notify} />
      </div>
      <EditorFooter
        editor={editor}
        visibility={shownVisibility}
        published={published}
        onVisibility={() => setPanel('visibility')}
        onPublish={() => setPanel('publish')}
      />
      {toast ? (
        <p
          role="status"
          className="pointer-events-none fixed bottom-28 left-1/2 z-40 -translate-x-1/2 whitespace-nowrap rounded-full bg-foreground px-4 py-2 text-[13px] text-background"
        >
          {toast}
        </p>
      ) : null}
      <EditorPanels
        panel={panel}
        editor={editor}
        visibility={visibility}
        notify={notify}
        onVisibility={setVisibility}
        onFix={fix}
        onLeave={leave}
        onClose={() => setPanel(null)}
      />
      <ConflictDialog editor={editor} />
    </main>
  );
}

function EditorPanels({
  panel,
  editor,
  visibility,
  notify,
  onVisibility,
  onFix,
  onLeave,
  onClose,
}: {
  panel: PanelName;
  editor: AdvancedEditorModel;
  /** 这次打开后选过的；null = 没选过 */
  visibility: CreatorVisibility | null;
  notify: (text: string) => void;
  onVisibility: (value: CreatorVisibility) => void;
  onFix: (field: string) => void;
  onLeave: () => void;
  onClose: () => void;
}) {
  const { card } = editor;
  switch (panel) {
    case 'more':
      return <MoreSheet editor={editor} notify={notify} onClose={onClose} />;
    case 'visibility':
      return (
        <VisibilitySheet
          editor={editor}
          value={visibility ?? card?.visibility ?? 'private'}
          onChoose={onVisibility}
          onClose={onClose}
        />
      );
    case 'publish':
      return (
        <PublishSheet
          editor={editor}
          initial={visibility ?? (card?.state === 'ready' ? card.visibility : 'public')}
          onFix={onFix}
          onClose={onClose}
        />
      );
    case 'leave':
      return (
        <LeaveDialog
          open
          onClose={onClose}
          onDiscard={onLeave}
          onSave={() => void editor.flush().then((done) => (done ? onLeave() : onClose()))}
        />
      );
    default:
      return null;
  }
}

function useToast(): [string | null, (text: string) => void] {
  const [toast, setToast] = useState<string | null>(null);
  useEffect(() => {
    if (!toast) return;
    const timer = window.setTimeout(() => setToast(null), 1_800);
    return () => window.clearTimeout(timer);
  }, [toast]);
  return [toast, setToast];
}

function EditorHeader({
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
  counts: Partial<Record<EditorTab, number>>;
  fresh: boolean;
  cardId: string;
  onBack: () => void;
  onTest: () => void;
  onMore: () => void;
  onTab: (tab: EditorTab) => void;
}) {
  return (
    <div className="sticky top-0 z-20 border-b border-border bg-card shadow-[0_6px_16px_rgb(0_0_0/0.12)]">
      <header className="relative flex items-center justify-between px-2 pt-[calc(env(safe-area-inset-top)+0.375rem)]">
        <button
          type="button"
          aria-label="返回"
          onClick={onBack}
          className="grid size-11 place-items-center"
        >
          <ArrowLeft className="size-5" aria-hidden />
        </button>
        <CreatorModeTabs active="edit" onTest={onTest} />
        <button type="button" onClick={onMore} className="min-h-11 px-2 text-[13px] text-primary">
          更多
        </button>
      </header>
      {fresh ? (
        <div className="px-4 pt-1.5">
          <CreationModeSwitch mode="advanced" advancedId={cardId} />
        </div>
      ) : null}
      <nav role="tablist" aria-label="编辑栏目" className="flex px-1 pt-1">
        {TABS.map(({ name, icon: Icon }) => {
          const active = name === tab;
          const count = counts[name];
          return (
            <button
              key={name}
              type="button"
              role="tab"
              aria-selected={active}
              aria-label={name}
              onClick={() => onTab(name)}
              className={cn(
                'relative flex min-h-[60px] min-w-0 flex-auto flex-col items-center justify-center gap-1 whitespace-nowrap px-0.5 pb-1.5 text-[11px] text-muted-foreground max-[350px]:text-[10px]',
                active &&
                  'bg-gradient-to-b from-transparent to-primary/10 font-bold text-primary after:absolute after:inset-x-[14%] after:bottom-0 after:h-[3px] after:rounded-t after:bg-primary'
              )}
            >
              <span className="relative">
                <Icon className="size-[21px]" strokeWidth={1.7} aria-hidden />
                {count ? (
                  <em
                    aria-hidden
                    className={cn(
                      'absolute left-[calc(100%-5px)] top-[-5px] min-w-[15px] rounded-full bg-secondary px-1 text-center text-[9.5px] font-semibold not-italic leading-[15px] text-foreground',
                      active && 'bg-primary text-primary-foreground'
                    )}
                  >
                    {count}
                  </em>
                ) : null}
              </span>
              {name}
            </button>
          );
        })}
      </nav>
    </div>
  );
}

interface BodyProps {
  editor: AdvancedEditorModel;
  place: Place;
  onPlace: (patch: Partial<Place>) => void;
  notify: (text: string) => void;
}

/** 换栏目时这一层不卸载，「说一句就改」等结果的时候可以去别处看看。 */
function EditorBody(props: BodyProps) {
  const { guide, look, inspection } = useCardAssist(props.editor);
  return (
    <>
      <EditorSection {...props} guide={guide} look={look} />
      {inspection ? (
        <StageChecker
          key={inspection.id}
          editor={props.editor}
          css={inspection.css}
          onDone={inspection.done}
        />
      ) : null}
    </>
  );
}

function EditorSection({
  editor,
  guide,
  look,
  place,
  onPlace,
  notify,
}: BodyProps & { guide: CardAssist; look: CardAssist }) {
  switch (place.tab) {
    case '基础信息':
      return <InfoSection editor={editor} />;
    case '主提示词':
      return (
        <PromptSection editor={editor} tab={place.prompt} onTab={(prompt) => onPlace({ prompt })} />
      );
    case '引导页 HTML':
      return <GuideSection editor={editor} assist={guide} />;
    case '世界书':
      return <WorldBookSection editor={editor} notify={notify} />;
    case '平台美化':
      return (
        <LookSection
          editor={editor}
          assist={look}
          tab={place.look}
          onTab={(tab) => onPlace({ look: tab })}
        />
      );
    case '设置':
      return <SettingsSection editor={editor} />;
  }
}

const SAVE_TEXT: Record<AdvancedEditorModel['status'], string> = {
  idle: '保存草稿',
  dirty: '保存草稿',
  saving: '保存中…',
  saved: '已保存',
  error: '重试保存',
  conflict: '保存草稿',
};

function EditorFooter({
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

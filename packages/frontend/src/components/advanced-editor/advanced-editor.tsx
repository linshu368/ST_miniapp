'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { ArrowLeft, FileUp } from 'lucide-react';
import Link from 'next/link';
import { useRouter, useSearchParams } from 'next/navigation';
import type { AdvancedCard, CreatorVisibility } from '@miniapp/shared';
import { CreationModeSwitch } from '@/components/advanced-card/creation-mode-switch';
import { ADVANCED_IMPORT_PATH } from '@/components/advanced-card/paths';
import { Button } from '@/components/ui/button';
import { useAdvancedCardQuery } from '@/lib/api/advanced-cards';
import { forgetAdvancedChatViews } from '@/lib/api/advanced-chat';
import { ApiClientError } from '@/lib/api/client';
import { chatEntryPath } from '@/lib/chat-entry';
import { usePageReady } from '@/lib/perf/page-ready';
import { useTelegramBackButton } from '@/lib/telegram';
import { useBoxSize } from '@/lib/use-box-size';
import { useWide } from '@/lib/use-wide';
import { EditorBody } from './editor-body';
import {
  ConflictDialog,
  LeaveDialog,
  MoreSheet,
  PublishSheet,
  VisibilitySheet,
} from './editor-panels';
import { EditorFooter, EditorHeader } from './editor-phone-bars';
import type { EditorTab, Place, TabCounts } from './editor-places';
import { EditorTopBar } from './editor-top-bar';
import { useStudioImageReturn } from './image-slots';
import { PreviewPane } from './preview-pane';
import { useAdvancedEditor, type AdvancedEditorModel } from './use-advanced-editor';
import { useCardAssist } from './use-card-assist';
import { useEditorPane } from './use-editor-pane';

const ROUTE = '/creation/advanced/:id';
type PanelName = 'more' | 'visibility' | 'publish' | 'leave' | null;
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
  const [place, go] = usePlace(id);
  const [panel, setPanel] = useState<PanelName>(null);
  const [visibility, setVisibility] = useState<CreatorVisibility | null>(null);
  const [toast, notify] = useToast();
  const published = editor.card?.state === 'ready';
  const shownVisibility = visibility ?? editor.card?.visibility ?? 'private';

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
    focusField(field);
  };

  const wide = useWide();
  const { box, width: room } = useBoxSize();
  const pane = useEditorPane(place.tab, wide ? room : 0);
  const assists = useCardAssist(editor, wide);
  const form = useRef<HTMLDivElement>(null);
  useSaveKey(editor.flush);
  const bars = {
    editor,
    tab: place.tab,
    counts: countsOf(editor),
    visibility: shownVisibility,
    published,
    onBack: back,
    onMore: () => setPanel('more'),
    onVisibility: () => setPanel('visibility'),
    onPublish: () => setPanel('publish'),
    onTab: (tab: EditorTab) => {
      go({ tab });
      window.scrollTo({ top: 0, behavior: 'instant' });
      form.current?.scrollTo({ top: 0, behavior: 'instant' });
    },
  };
  const drafting = fresh && !published;

  return (
    // 宽窄两种排法共用同一棵树，只换外层样式：拉窗口跨过分界时，写到一半的东西和试聊都不丢
    <main className="mx-auto flex min-h-[100svh] w-full max-w-lg flex-col bg-background text-foreground pc:h-dvh pc:min-h-0 pc:max-w-none pc:overflow-hidden">
      {wide ? (
        <EditorTopBar {...bars} paneOpen={pane.open} onPane={pane.toggle} />
      ) : (
        <EditorHeader {...bars} fresh={drafting} cardId={id} onTest={() => void preview()} />
      )}
      <div ref={box} className="flex flex-1 flex-col pc:min-h-0 pc:flex-row">
        <div ref={form} className="room min-w-0 flex-1 px-4 py-4 pc:overflow-y-auto pc:px-5">
          {place.tab === '基础信息' ? (
            <FreshCardLinks
              id={id}
              modeSwitch={wide && drafting}
              importLink={fresh && editor.status === 'idle'}
            />
          ) : null}
          <EditorBody
            editor={editor}
            assists={assists}
            place={place}
            onPlace={go}
            notify={notify}
          />
        </div>
        {wide ? (
          <PreviewPane
            editor={editor}
            pane={pane}
            busy={pane.view === '引导页' ? assists.guide.busy : assists.look.busy}
            onTest={() => void preview()}
          />
        ) : null}
      </div>
      {wide ? null : <EditorFooter {...bars} />}
      <Toast text={toast} />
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

/** 刚新建的卡：换成纯文本卡，或者导入现成的。手机上切换卡种在顶栏里。 */
function FreshCardLinks({
  id,
  modeSwitch,
  importLink,
}: {
  id: string;
  modeSwitch: boolean;
  importLink: boolean;
}) {
  return (
    <>
      {modeSwitch ? (
        <div className="mx-auto mb-4 max-w-[26rem]">
          <CreationModeSwitch mode="advanced" advancedId={id} />
        </div>
      ) : null}
      {importLink ? (
        <Link
          href={ADVANCED_IMPORT_PATH}
          prefetch={false}
          className="mb-4 flex min-h-12 items-center justify-center gap-2 rounded-xl border border-border bg-card text-sm text-primary pc:mx-auto pc:max-w-[54rem]"
        >
          <FileUp className="size-4" aria-hidden />
          导入现成的卡
        </Link>
      ) : null}
    </>
  );
}

/** 等面板收起、栏目换好再滚过去 */
function focusField(field: string): void {
  window.setTimeout(() => {
    const target = document.querySelector<HTMLElement>(`main [aria-label="${field}"]`);
    target?.scrollIntoView({ block: 'center' });
    if (target?.matches('input,textarea')) target.focus({ preventScroll: true });
  }, 320);
}

/** 停在哪个栏目，这次打开期间记着 */
function usePlace(id: string) {
  const [place, setPlace] = useState(() => places.get(id) ?? FIRST_PLACE);
  const go = useCallback(
    (patch: Partial<Place>) =>
      setPlace((current) => {
        const next = { ...current, ...patch };
        places.set(id, next);
        return next;
      }),
    [id]
  );
  return [place, go] as const;
}

function Toast({ text }: { text: string | null }) {
  if (!text) return null;
  return (
    <p
      role="status"
      className="pointer-events-none fixed bottom-28 left-1/2 z-40 -translate-x-1/2 whitespace-nowrap rounded-full bg-foreground px-4 py-2 text-[13px] text-background pc:bottom-8"
    >
      {text}
    </p>
  );
}

const countsOf = ({ content }: AdvancedEditorModel): TabCounts => ({
  世界书: content.prompt.world_book.length,
  平台美化: content.prompt.text_rules.length,
});

/** Ctrl / ⌘ + S 保存，不弹浏览器的「另存网页」。 */
function useSaveKey(save: () => Promise<boolean>): void {
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.key.toLowerCase() !== 's' || !(event.ctrlKey || event.metaKey)) return;
      event.preventDefault();
      void save();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [save]);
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

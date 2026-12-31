'use client';

import { useCallback, useRef, useState } from 'react';
import { useRouter, useSearchParams } from 'next/navigation';
import { cardModPublishProblem, type CardMod } from '@miniapp/shared';
import {
  EditorOpening,
  Toast,
  useSaveKey,
  useToast,
} from '@/components/advanced-editor/editor-chrome';
import { ConflictDialog, LeaveDialog } from '@/components/advanced-editor/editor-panels';
import { useStudioImageReturn } from '@/components/advanced-editor/image-slots';
import { PaneStage, SidePane } from '@/components/advanced-editor/preview-pane';
import { StagePreview } from '@/components/advanced-editor/stage-preview';
import { useEditorPane, type PaneView } from '@/components/advanced-editor/use-editor-pane';
import { useCardModQuery, useDeleteCardModMutation } from '@/lib/api/card-mods';
import { ApiClientError } from '@/lib/api/client';
import { usePageReady } from '@/lib/perf/page-ready';
import { useTelegramBackButton } from '@/lib/telegram';
import { useBoxSize } from '@/lib/use-box-size';
import { useWide } from '@/lib/use-wide';
import { DeleteModDialog, type DeleteTarget } from './delete-mod-dialog';
import { ModEditorFooter, ModEditorHeader, ModEditorTopBar } from './mod-editor-bars';
import { ModSection, modStage, type ModEditorTab } from './mod-editor-sections';
import { ModMoreSheet } from './mod-more-sheet';
import { usePublish } from './mod-publish-fields';
import { ModPublishSheet } from './mod-publish-sheet';
import {
  cardModEditorPath,
  leaveModEditor,
  readModEditorEntry,
  type ModEditorEntry,
} from './paths';
import { useCardModEditor } from './use-card-mod-editor';

const PANE_VIEWS: readonly PaneView[] = ['对话页'];

export function ModEditorPage({ id }: { id: string }) {
  const query = useCardModQuery(id);
  const entry = readModEditorEntry(useSearchParams());
  // 新建的要到第一次保存才在服务端建出来，之前读不到是正常的
  const blank =
    entry.fresh && query.error instanceof ApiClientError && query.error.code === 'NOT_FOUND';
  const mod = query.data?.mod ?? null;
  usePageReady('/creation/mods/:id', Boolean(mod) || blank, false, query.isError && !blank);
  if (mod || blank) return <ModEditor id={id} mod={mod} entry={entry} />;
  return <EditorOpening error={query.error} onRetry={() => void query.refetch()} />;
}

type Panel = 'more' | 'publish' | 'leave' | null;

/** 外壳是 MOD 自己的，里面每个栏目都和大世界卡的编辑页共用。 */
function ModEditor({ id, mod, entry }: { id: string; mod: CardMod | null; entry: ModEditorEntry }) {
  const router = useRouter();
  const editor = useCardModEditor(id, mod, entry);
  useStudioImageReturn(editor);
  // 名称已经起好了，直接从写内容开始
  const [tab, setTab] = useState<ModEditorTab>('提示词');
  const [panel, setPanel] = useState<Panel>(null);
  const [toast, notify] = useToast();
  const { publish: send, busy } = usePublish(editor, entry.chat?.sessionId ?? null);
  const { chat = null } = entry;
  const leave = useCallback(() => router.push(leaveModEditor(chat)), [router, chat]);
  const { session, autoSave, flush } = editor;
  const back = () => {
    // 自动保存开着时离开会自己存；关着才要问
    if (!autoSave && session.dirty) setPanel('leave');
    else leave();
  };
  useTelegramBackButton(back);
  useSaveKey(flush);

  const wide = useWide();
  const { box, width: room } = useBoxSize();
  const pane = useEditorPane(undefined, wide ? room : 0);
  const form = useRef<HTMLDivElement>(null);
  const go = (next: ModEditorTab) => {
    setTab(next);
    window.scrollTo({ top: 0, behavior: 'instant' });
    form.current?.scrollTo({ top: 0, behavior: 'instant' });
  };
  const ready = () => {
    const problem = cardModPublishProblem(editor.content);
    if (problem === '名称') go('基本信息');
    if (problem === '内容') go('提示词');
    if (problem) notify(problem === '名称' ? '先写个名称' : '至少写一项内容');
    return !problem;
  };
  const publish = () => {
    if (ready()) setPanel('publish');
  };
  const update = async () => {
    const { item } = editor;
    if (!item || !ready()) return;
    const { visibility, character } = item;
    notify(
      (await send({ visibility, characterId: character?.id ?? null, start: null })) ?? '已更新'
    );
  };
  const bars = {
    editor,
    tab,
    onTab: go,
    onBack: back,
    onMore: () => setPanel('more'),
    onPublish: publish,
    onUpdate: () => void update(),
    busy,
  };
  return (
    <main className="mx-auto flex min-h-[100svh] w-full max-w-lg flex-col bg-background text-foreground pc:h-dvh pc:min-h-0 pc:max-w-none pc:overflow-hidden">
      {wide ? (
        <ModEditorTopBar {...bars} paneOpen={pane.open} onPane={pane.toggle} />
      ) : (
        <ModEditorHeader {...bars} />
      )}
      <div ref={box} className="flex flex-1 flex-col pc:min-h-0 pc:flex-row">
        <div ref={form} className="room min-w-0 flex-1 px-4 py-4 pc:overflow-y-auto pc:px-5">
          <ModSection editor={editor} tab={tab} notify={notify} previewBeside={wide} />
        </div>
        {wide ? (
          <SidePane label="预览" pane={pane} views={PANE_VIEWS} sized onChoose={pane.setView}>
            {pane.open ? (
              <PaneStage>
                <StagePreview stage={modStage(editor)} show="chat" device={pane.device} />
              </PaneStage>
            ) : null}
          </SidePane>
        ) : null}
      </div>
      {wide ? null : <ModEditorFooter {...bars} />}
      <Toast text={toast} />
      {panel === 'publish' ? (
        <ModPublishSheet
          editor={editor}
          entry={entry}
          onDone={leave}
          onClose={() => setPanel(null)}
        />
      ) : null}
      {panel === 'leave' ? (
        <LeaveDialog
          open
          onClose={() => setPanel(null)}
          onDiscard={leave}
          onSave={() => void flush().then((done) => (done ? leave() : setPanel(null)))}
        />
      ) : null}
      <MoreActions
        open={panel === 'more'}
        editor={editor}
        notify={notify}
        onPublish={publish}
        onClose={() => setPanel(null)}
        onCopied={(copyId) => router.replace(cardModEditorPath(copyId, { chat }))}
        onDeleted={leave}
      />
      <ConflictDialog what="这个 MOD" editor={editor} />
    </main>
  );
}

function MoreActions({
  open,
  editor,
  notify,
  onPublish,
  onClose,
  onCopied,
  onDeleted,
}: {
  open: boolean;
  editor: ReturnType<typeof useCardModEditor>;
  notify: (text: string) => void;
  onPublish: () => void;
  onClose: () => void;
  onCopied: (id: string) => void;
  onDeleted: () => void;
}) {
  const remove = useDeleteCardModMutation();
  const [deleting, setDeleting] = useState<DeleteTarget | null>(null);
  const { item, content, session } = editor;
  return (
    <>
      {open ? (
        <ModMoreSheet
          editor={editor}
          notify={notify}
          onPublish={onPublish}
          onCopied={onCopied}
          onClose={onClose}
          onDelete={() => {
            onClose();
            setDeleting({
              id: editor.id,
              title: content.info.title,
              visibility: item?.visibility ?? 'private',
            });
          }}
        />
      ) : null}
      <DeleteModDialog
        target={deleting}
        pending={remove.isPending}
        failed={remove.isError}
        onClose={() => {
          remove.reset();
          setDeleting(null);
        }}
        onConfirm={(id) => {
          const done = () => {
            // 离开时会自动存一次，不停掉就又把它建出来了
            session.setAutoSave(false);
            onDeleted();
          };
          if (item) remove.mutate(id, { onSuccess: done });
          else done();
        }}
      />
    </>
  );
}

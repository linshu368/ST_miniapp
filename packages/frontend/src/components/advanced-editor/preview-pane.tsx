'use client';

import { useEffect, useRef, useState, type PointerEvent, type ReactNode } from 'react';
import { Monitor, RotateCw, Smartphone, X } from 'lucide-react';
import { chatEntryPath } from '@/lib/chat-entry';
import { EMBEDDED_TEST_NAME } from '@/lib/embedded-test';
import { cn } from '@/lib/utils';
import { Empty } from './fields';
import { cardStage, StagePreview, type Device } from './stage-preview';
import type { AdvancedEditorModel } from './use-advanced-editor';
import { PANE, type EditorPane, type PaneView } from './use-editor-pane';

const VIEWS: readonly PaneView[] = ['引导页', '对话页', '试聊', '笔记'];
const DEVICES: ReadonlyArray<{ value: Device; label: string; icon: typeof Monitor }> = [
  { value: 'phone', label: '手机大小', icon: Smartphone },
  { value: 'desktop', label: '电脑大小', icon: Monitor },
];

/**
 * 编辑页右边：边写边看、直接试聊。放得下就并排，放不下就从右边滑出来；
 * 两种情况是同一个元素，拉窗口时试聊不会断。
 */
export function PreviewPane({
  editor,
  pane,
  busy,
  onTest,
}: {
  editor: AdvancedEditorModel;
  pane: EditorPane;
  /** 「说一句就改」正在改 */
  busy: boolean;
  /** 不能内嵌时跳过去试聊 */
  onTest: () => void;
}) {
  const { view, open } = pane;
  const [tested, setTested] = useState(false);
  const choose = (next: PaneView) => {
    if (next === '试聊') {
      if (!pane.canEmbedTest) return onTest();
      setTested(true);
    }
    pane.setView(next);
  };
  const drawn = view === '引导页' || view === '对话页';
  return (
    <SidePane label="预览和试聊" pane={pane} views={VIEWS} sized={drawn} onChoose={choose}>
      {open && drawn ? (
        <PaneStage busy={busy}>
          {view === '引导页' && !editor.content.display.guide_html.trim() ? (
            <Empty>还没有引导页</Empty>
          ) : (
            <StagePreview
              key={view}
              stage={cardStage(editor)}
              show={view === '引导页' ? 'guide' : 'chat'}
              device={pane.device}
            />
          )}
        </PaneStage>
      ) : null}
      {view === '笔记' ? (
        <textarea
          aria-label="笔记"
          placeholder="只有自己看得到"
          value={editor.content.info.author_notes ?? ''}
          onChange={(event) => editor.patchInfo({ author_notes: event.target.value })}
          className="mx-3 mb-3 mt-1 min-h-0 flex-1 resize-none rounded-xl border border-border bg-black/20 px-4 py-3 text-sm leading-relaxed outline-none focus:border-primary/50 [html:not(.dark)_&]:bg-card"
        />
      ) : null}
      {tested ? <TestChat editor={editor} shown={view === '试聊'} /> : null}
    </SidePane>
  );
}

export function PaneStage({ busy = false, children }: { busy?: boolean; children: ReactNode }) {
  return (
    <div
      className={cn(
        'min-h-0 flex-1 p-3 pt-1',
        busy && 'pointer-events-none opacity-45 transition-opacity'
      )}
    >
      {children}
    </div>
  );
}

/** 右边这一栏的外壳：宽窄、滑出、页签、手机和电脑大小。 */
export function SidePane({
  label,
  pane,
  views,
  sized,
  onChoose,
  children,
}: {
  label: string;
  pane: EditorPane;
  views: readonly PaneView[];
  /** 现在这一页能不能换手机、电脑大小 */
  sized: boolean;
  onChoose: (view: PaneView) => void;
  children: ReactNode;
}) {
  const { view, split, open, close } = pane;
  useEffect(() => {
    if (split || !open) return;
    const onKey = (event: KeyboardEvent) => event.key === 'Escape' && close();
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [split, open, close]);
  return (
    <>
      {split && open ? <Divider pane={pane} /> : null}
      {!split && open ? (
        <div aria-hidden onClick={close} className="fixed inset-0 z-30 bg-overlay" />
      ) : null}
      <aside
        aria-label={label}
        hidden={!open}
        style={split ? { width: pane.width } : undefined}
        className={cn(
          'flex min-h-0 shrink-0 flex-col [&[hidden]]:hidden',
          !split &&
            'fixed inset-y-0 right-0 z-40 w-[min(30rem,92vw)] border-l border-border bg-background shadow-2xl'
        )}
      >
        <div className="flex h-12 shrink-0 items-center gap-1 px-3">
          <div role="tablist" aria-label="右侧内容" className="flex gap-0.5">
            {views.map((name) => (
              <button
                key={name}
                type="button"
                role="tab"
                aria-selected={name === view}
                onClick={() => onChoose(name)}
                className={cn(
                  'h-8 rounded-full px-3 text-[13px] text-muted-foreground hover:text-foreground',
                  name === view && 'bg-foreground/[0.12] font-medium text-foreground'
                )}
              >
                {name}
              </button>
            ))}
          </div>
          <div className="ml-auto flex gap-0.5">
            {sized
              ? DEVICES.map(({ value, label: name, icon: Icon }) => (
                  <PaneIcon
                    key={value}
                    label={name}
                    pressed={pane.device === value}
                    onClick={() => pane.setDevice(value)}
                  >
                    <Icon className="size-4" aria-hidden />
                  </PaneIcon>
                ))
              : null}
            {split ? null : (
              <PaneIcon label="关闭" onClick={close}>
                <X className="size-4" aria-hidden />
              </PaneIcon>
            )}
          </div>
        </div>
        {children}
      </aside>
    </>
  );
}

function PaneIcon({
  label,
  pressed,
  onClick,
  children,
}: {
  label: string;
  pressed?: boolean;
  onClick: () => void;
  children: ReactNode;
}) {
  return (
    <button
      type="button"
      aria-label={label}
      title={label}
      aria-pressed={pressed}
      onClick={onClick}
      className={cn(
        'grid size-8 place-items-center rounded-lg text-muted-foreground hover:bg-foreground/10 hover:text-foreground',
        pressed && 'bg-foreground/[0.12] text-foreground'
      )}
    >
      {children}
    </button>
  );
}

const STEP = 24;

/** 拖动调宽窄，双击还原。拖的时候抓住指针，经过内嵌窗口也不会断。 */
function Divider({ pane }: { pane: EditorPane }) {
  const start = useRef<{ x: number; width: number } | null>(null);
  const move = (event: PointerEvent) => {
    if (!start.current) return;
    const next = start.current.width + start.current.x - event.clientX;
    pane.resize(Math.min(pane.max, Math.max(PANE.min, next)));
  };
  return (
    <div
      role="separator"
      aria-orientation="vertical"
      aria-label="调整预览宽度"
      aria-valuenow={Math.round(pane.width)}
      aria-valuemin={PANE.min}
      aria-valuemax={Math.round(pane.max)}
      tabIndex={0}
      onPointerDown={(event) => {
        event.preventDefault();
        event.currentTarget.setPointerCapture(event.pointerId);
        start.current = { x: event.clientX, width: pane.width };
      }}
      onPointerMove={move}
      onPointerUp={() => (start.current = null)}
      onPointerCancel={() => (start.current = null)}
      onDoubleClick={() => pane.resize(null)}
      onKeyDown={(event) => {
        const by = event.key === 'ArrowLeft' ? STEP : event.key === 'ArrowRight' ? -STEP : 0;
        if (by) pane.resize(Math.min(pane.max, Math.max(PANE.min, pane.width + by)));
      }}
      className="group relative w-3 shrink-0 cursor-col-resize touch-none outline-none"
    >
      <span className="absolute inset-y-0 left-1/2 w-px -translate-x-1/2 bg-foreground/10 transition-colors group-hover:bg-primary/60 group-focus-visible:bg-primary group-active:bg-primary" />
      <span className="absolute left-1/2 top-1/2 h-9 w-1 -translate-x-1/2 -translate-y-1/2 rounded-full bg-foreground/25 group-hover:bg-primary" />
    </div>
  );
}

/** 真实的对话页，和玩家用的一样；先保存再打开，聊到的才是最新内容。 */
function TestChat({ editor, shown }: { editor: AdvancedEditorModel; shown: boolean }) {
  const [run, setRun] = useState<{ count: number; revision: number | null } | null>(null);
  const [failed, setFailed] = useState(false);
  const { flush, session } = editor;
  const open = async () => {
    setFailed(false);
    if (!(await flush())) return setFailed(true);
    const revision = session.getState().item?.revision ?? null;
    setRun((now) => ({ count: (now?.count ?? 0) + 1, revision }));
  };
  const first = useRef(open);
  useEffect(() => void first.current(), []);
  const changed =
    run !== null && (editor.status === 'dirty' || editor.card?.revision !== run.revision);
  return (
    <div hidden={!shown} className="flex min-h-0 flex-1 flex-col px-3 pb-3 pt-1 [&[hidden]]:hidden">
      {failed || changed ? (
        <div
          role="status"
          className="mb-2 flex items-center justify-between rounded-lg bg-foreground/[0.07] py-1 pl-3 pr-1 text-[13px]"
        >
          {failed ? '没保存上，还不能试聊' : '内容改过了'}
          <button
            type="button"
            onClick={() => void open()}
            className="flex h-8 items-center gap-1.5 rounded-md px-2.5 text-primary hover:bg-foreground/10"
          >
            <RotateCw className="size-3.5" aria-hidden />
            {failed ? '重试' : '用最新的'}
          </button>
        </div>
      ) : null}
      {run ? (
        <iframe
          key={run.count}
          name={EMBEDDED_TEST_NAME}
          title="试聊"
          src={chatEntryPath(editor.id, { source: `advanced.${editor.id}` })}
          allow="autoplay"
          className="mx-auto min-h-0 w-full max-w-[30rem] flex-1 rounded-[1.25rem] border border-border bg-background"
        />
      ) : null}
    </div>
  );
}

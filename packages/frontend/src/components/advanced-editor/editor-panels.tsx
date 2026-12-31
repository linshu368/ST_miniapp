'use client';

import { useState } from 'react';
import { ChevronRight, ImageIcon, TriangleAlert } from 'lucide-react';
import { useRouter } from 'next/navigation';
import {
  advancedImageAssetId,
  advancedPublishMissingFields,
  exportAdvancedCard,
  type CreatorVisibility,
} from '@miniapp/shared';
import { ADVANCED_IMPORT_PATH } from '@/components/advanced-card/paths';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogDescription, DialogTitle } from '@/components/ui/dialog';
import {
  usePublishAdvancedCardMutation,
  useSetAdvancedVisibilityMutation,
} from '@/lib/api/advanced-cards';
import type { EditorStatus } from '@/lib/advanced-card/editor-session';
import { EditorSheet, SheetRow } from './editor-sheet';
import { Segmented, Toggle } from './choice-fields';
import { saveJsonFile } from './save-file';
import type { AdvancedEditorModel } from './use-advanced-editor';

const VISIBILITY = [
  { value: 'public', label: '公开', note: '大厅可见' },
  { value: 'private', label: '私密', note: '只有自己' },
] as const;
export const visibilityLabel = (value: CreatorVisibility) =>
  VISIBILITY.find((item) => item.value === value)!.label;

export function MoreSheet({
  editor,
  onClose,
  notify,
}: {
  editor: AdvancedEditorModel;
  onClose: () => void;
  notify: (text: string) => void;
}) {
  const router = useRouter();
  const exportCard = async () => {
    const { content, imageUrls } = editor;
    const file = exportAdvancedCard(content, {
      now: new Date(),
      imageUrl: (ref) => {
        const id = advancedImageAssetId(ref);
        return id ? (imageUrls[id] ?? '') : ref;
      },
    });
    const done = await saveJsonFile(content.info.title, JSON.stringify(file, null, 1));
    onClose();
    if (done === 'copied') notify('已复制到剪贴板');
    if (done === 'failed') notify('没能导出，再试一次吧');
  };
  return (
    <EditorSheet title="更多" onClose={onClose}>
      <SheetRow
        onClick={async () => {
          onClose();
          if (editor.status !== 'idle') await editor.flush();
          router.push(ADVANCED_IMPORT_PATH);
        }}
      >
        导入 JSON
      </SheetRow>
      <SheetRow onClick={() => void exportCard()}>导出 JSON</SheetRow>
      <div className="flex min-h-[52px] items-center justify-between text-[15px]">
        自动保存
        <Toggle label="自动保存" on={editor.autoSave} onChange={editor.changeAutoSave} />
      </div>
    </EditorSheet>
  );
}

/** 已发布的卡点了马上生效；没发布过的只是记住选择，发布时用。 */
export function VisibilitySheet({
  editor,
  value,
  onChoose,
  onClose,
}: {
  editor: AdvancedEditorModel;
  value: CreatorVisibility;
  onChoose: (value: CreatorVisibility) => void;
  onClose: () => void;
}) {
  const mutation = useSetAdvancedVisibilityMutation();
  const [error, setError] = useState('');
  const choose = async (next: CreatorVisibility) => {
    if (editor.card?.state !== 'ready' || next === value) {
      onChoose(next);
      onClose();
      return;
    }
    setError('');
    try {
      if (!(await editor.flush())) throw new Error('草稿还没存上，稍后再试');
      const { revision } = editor.session.getState().item!;
      const body = { expected_revision: revision, visibility: next };
      const { card } = await mutation.mutateAsync({ id: editor.id, body });
      editor.session.accept(card);
      onChoose(next);
      onClose();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : '没改成功，再试一次吧');
    }
  };
  return (
    <EditorSheet title="可见性" onClose={onClose}>
      {VISIBILITY.map((item) => (
        <SheetRow
          key={item.value}
          note={item.note}
          selected={item.value === value}
          disabled={mutation.isPending}
          onClick={() => void choose(item.value)}
        >
          {item.label}
        </SheetRow>
      ))}
      {error ? (
        <p role="alert" className="mt-3 text-sm text-destructive">
          {error}
        </p>
      ) : null}
    </EditorSheet>
  );
}

export function PublishSheet({
  editor,
  initial,
  onFix,
  onClose,
}: {
  editor: AdvancedEditorModel;
  initial: CreatorVisibility;
  onFix: (field: string) => void;
  onClose: () => void;
}) {
  const router = useRouter();
  const publish = usePublishAdvancedCardMutation();
  const [visibility, setVisibility] = useState(initial);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const { info, display } = editor.content;
  const missing = advancedPublishMissingFields(editor.content);
  const coverId = advancedImageAssetId(display.cover);
  const cover = coverId ? editor.imageUrls[coverId] : undefined;
  const update = editor.card?.state === 'ready';
  const busy = saving || publish.isPending;
  const submit = async () => {
    if (busy) return;
    setSaving(true);
    setError('');
    try {
      if (!(await editor.flush())) throw new Error('草稿还没存上，稍后再试');
      const { revision } = editor.session.getState().item!;
      const body = { expected_revision: revision, visibility };
      const { card } = await publish.mutateAsync({ id: editor.id, body });
      editor.session.accept(card);
      router.replace('/creation?tab=created');
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : '没发布成功，再试一次吧');
      setSaving(false);
    }
  };
  return (
    <EditorSheet title={update ? '更新作品' : '发布作品'} onClose={onClose}>
      <Segmented
        label="可见性"
        options={['公开', '私密']}
        value={visibilityLabel(visibility)}
        onChange={(label) => setVisibility(label === '公开' ? 'public' : 'private')}
      />
      {missing.length ? (
        <div className="mt-3 rounded-2xl border border-border/70 bg-card px-3.5">
          {missing.map((field) => (
            <button
              key={field}
              type="button"
              onClick={() => onFix(field)}
              className="flex min-h-12 w-full items-center gap-2.5 border-b border-border/60 text-left text-sm last:border-b-0"
            >
              <TriangleAlert className="size-4 text-primary" aria-hidden />
              <span className="flex-1">{field}</span>
              <span className="flex items-center text-xs text-primary">
                去填
                <ChevronRight className="size-3.5" aria-hidden />
              </span>
            </button>
          ))}
        </div>
      ) : (
        <div className="mt-4 flex gap-3.5">
          <div className="grid h-24 w-[72px] shrink-0 place-items-center overflow-hidden rounded-xl bg-muted">
            {cover ? (
              <img src={cover} alt="" className="size-full object-cover" />
            ) : (
              <ImageIcon className="size-5 text-muted-foreground" aria-hidden />
            )}
          </div>
          <div className="min-w-0">
            <strong className="line-clamp-2 text-[15px]">{info.title}</strong>
            <p className="mt-1 line-clamp-3 text-xs leading-5 text-muted-foreground">
              {info.summary}
            </p>
          </div>
        </div>
      )}
      {error ? (
        <p role="alert" className="mt-3 text-sm text-destructive">
          {error}
        </p>
      ) : null}
      <Button
        type="button"
        className="mt-4 min-h-12 w-full rounded-xl"
        disabled={missing.length > 0 || busy}
        onClick={() => void submit()}
      >
        {missing.length
          ? `还差 ${missing.length} 项`
          : busy
            ? '正在发布…'
            : update
              ? '更新作品'
              : '发布作品'}
      </Button>
    </EditorSheet>
  );
}

/** 别处改过：留哪一份由作者选，选之前不覆盖任何一边。 */
export function ConflictDialog({
  what,
  editor,
}: {
  /** 「这张卡」「这个 MOD」 */
  what: string;
  editor: {
    status: EditorStatus;
    session: { useLatest: () => Promise<void>; keepMine: () => Promise<boolean> };
  };
}) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const run = async (task: () => Promise<unknown>) => {
    setBusy(true);
    setError('');
    try {
      await task();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : '没成功，再试一次吧');
    } finally {
      setBusy(false);
    }
  };
  return (
    <ChoiceDialog
      open={editor.status === 'conflict'}
      title={`${what}在别处改过`}
      detail={error || '留下哪一份？另一份会被覆盖。'}
      busy={busy}
      actions={[
        { label: '用最新的', run: () => void run(editor.session.useLatest) },
        { label: '用这里的', primary: true, run: () => void run(editor.session.keepMine) },
      ]}
    />
  );
}

export function LeaveDialog({
  open,
  onSave,
  onDiscard,
  onClose,
}: {
  open: boolean;
  onSave: () => void;
  onDiscard: () => void;
  onClose: () => void;
}) {
  return (
    <ChoiceDialog
      open={open}
      title="改动还没保存"
      detail="离开后没保存的改动会丢掉"
      onClose={onClose}
      actions={[
        { label: '不保存', run: onDiscard },
        { label: '保存草稿', primary: true, run: onSave },
      ]}
    />
  );
}

export function ChoiceDialog({
  open,
  title,
  detail,
  actions,
  busy,
  onClose,
}: {
  open: boolean;
  title: string;
  detail: string;
  actions: Array<{ label: string; run: () => void; primary?: boolean }>;
  busy?: boolean;
  onClose?: () => void;
}) {
  return (
    <Dialog open={open} onOpenChange={(next) => !next && onClose?.()}>
      <DialogContent
        showCloseButton={false}
        className="w-[calc(100%-2rem)] rounded-2xl bg-card p-5"
      >
        <DialogTitle className="text-base">{title}</DialogTitle>
        <DialogDescription>{detail}</DialogDescription>
        <div className="flex justify-end gap-2">
          {actions.map(({ label, run, primary }) => (
            <Button
              key={label}
              type="button"
              variant={primary ? 'default' : 'ghost'}
              className="min-h-11 rounded-xl px-4"
              disabled={busy}
              onClick={run}
            >
              {label}
            </Button>
          ))}
        </div>
      </DialogContent>
    </Dialog>
  );
}

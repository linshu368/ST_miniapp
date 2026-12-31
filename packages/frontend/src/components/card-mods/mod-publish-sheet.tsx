'use client';

import { useState } from 'react';
import { EditorSheet } from '@/components/advanced-editor/editor-sheet';
import { Button } from '@/components/ui/button';
import { PublishFields, usePublish, usePublishForm } from './mod-publish-fields';
import type { ModEditorEntry } from './paths';
import type { CardModEditorModel } from './use-card-mod-editor';

/** 发布 = 把草稿变成正在用的内容；私有也走这里，区别只是进不进市场。 */
export function ModPublishSheet({
  editor,
  entry,
  onDone,
  onClose,
}: {
  editor: CardModEditorModel;
  entry: ModEditorEntry;
  onDone: () => void;
  onClose: () => void;
}) {
  const form = usePublishForm(editor, entry);
  const { publish, busy } = usePublish(editor, entry.chat?.sessionId ?? null);
  const [error, setError] = useState('');
  const submit = async () => {
    const choice = form.choice();
    if (!choice) return;
    setError('');
    const problem = await publish(choice);
    if (problem) setError(problem);
    else onDone();
  };
  return (
    <EditorSheet title="发布设置" onClose={onClose}>
      <PublishFields form={form} />
      {error ? (
        <p role="alert" className="mt-3 text-sm text-destructive">
          {error}
        </p>
      ) : null}
      <Button
        type="button"
        className="mt-4 min-h-12 w-full rounded-xl"
        disabled={busy}
        onClick={() => void submit()}
      >
        {busy ? '请稍等…' : form.action}
      </Button>
    </EditorSheet>
  );
}

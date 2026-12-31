'use client';

import { useState } from 'react';
import { advancedImageAssetId } from '@miniapp/shared';
import { Toggle } from '@/components/advanced-editor/choice-fields';
import { EditorSheet, SheetRow } from '@/components/advanced-editor/editor-sheet';
import { saveJsonFile } from '@/components/advanced-editor/save-file';
import { createCardMod } from '@/lib/api/card-mods';
import { createUuid } from '@/lib/uuid';
import type { CardModEditorModel } from './use-card-mod-editor';

export function ModMoreSheet({
  editor,
  notify,
  onPublish,
  onCopied,
  onDelete,
  onClose,
}: {
  editor: CardModEditorModel;
  notify: (text: string) => void;
  /** 发布过的改可见性、给谁用 */
  onPublish: () => void;
  /** 复制出来的新 MOD */
  onCopied: (id: string) => void;
  onDelete: () => void;
  onClose: () => void;
}) {
  const [copying, setCopying] = useState(false);
  const exportMod = async () => {
    const { info, prompt, display } = editor.content;
    // 图片只能给出链接，和导出角色卡一样
    const image = (ref: string) => {
      const id = advancedImageAssetId(ref);
      return id ? (editor.imageUrls[id] ?? '') : ref;
    };
    const file = {
      schema_version: 1,
      info,
      prompt,
      display: {
        ...display,
        background_desktop: image(display.background_desktop),
        background_mobile: image(display.background_mobile),
      },
    };
    const done = await saveJsonFile(info.title, JSON.stringify(file, null, 1));
    onClose();
    if (done === 'copied') notify('已复制到剪贴板');
    if (done === 'failed') notify('没能导出，再试一次吧');
  };
  const copy = async () => {
    setCopying(true);
    const id = createUuid();
    const { content } = editor;
    const title = `${content.info.title.trim().slice(0, 90) || '未命名'} 副本`;
    try {
      // 手上这份先存好，离开后不会丢
      if (editor.item && !(await editor.flush())) throw new Error('unsaved');
      await createCardMod(id, { ...content, info: { ...content.info, title } });
      onCopied(id);
    } catch {
      setCopying(false);
      onClose();
      notify('没复制成，再试一次吧');
    }
  };
  return (
    <EditorSheet title="更多" onClose={onClose}>
      {editor.item?.state === 'ready' ? <SheetRow onClick={onPublish}>发布设置</SheetRow> : null}
      <SheetRow onClick={() => void exportMod()}>导出 JSON</SheetRow>
      <SheetRow disabled={copying} onClick={() => void copy()}>
        {copying ? '正在复制…' : '复制一份'}
      </SheetRow>
      <div className="flex min-h-[52px] items-center justify-between border-b border-border/60 text-[15px]">
        自动保存
        <Toggle label="自动保存" on={editor.autoSave} onChange={editor.changeAutoSave} />
      </div>
      <button
        type="button"
        onClick={onDelete}
        className="min-h-[52px] w-full text-left text-[15px] text-destructive"
      >
        删除
      </button>
    </EditorSheet>
  );
}

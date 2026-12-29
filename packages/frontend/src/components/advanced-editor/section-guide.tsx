'use client';

import { useState } from 'react';
import { Segmented } from './choice-fields';
import { Empty, TextArea } from './fields';
import { StagePreview } from './stage-preview';
import type { AdvancedEditorModel } from './use-advanced-editor';

const VIEWS = ['表单', '预览'] as const;

export function GuideSection({ editor }: { editor: AdvancedEditorModel }) {
  const [view, setView] = useState<(typeof VIEWS)[number]>('表单');
  const html = editor.content.display.guide_html;
  return (
    <div className="space-y-4">
      <Segmented label="引导页" options={VIEWS} value={view} onChange={setView} />
      {view === '表单' ? (
        <TextArea
          label="互动描述"
          code
          rows={22}
          value={html}
          onChange={(guide_html) => editor.patchDisplay({ guide_html })}
        />
      ) : html.trim() ? (
        <StagePreview editor={editor} show="guide" />
      ) : (
        <Empty>还没有内容</Empty>
      )}
    </div>
  );
}

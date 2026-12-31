'use client';

import { useWide } from '@/lib/use-wide';
import { cn } from '@/lib/utils';
import { AssistBox } from './assist-box';
import { Segmented } from './choice-fields';
import { CodeField } from './code-field';
import { Empty, TextArea } from './fields';
import { cardStage, StagePreview } from './stage-preview';
import type { AdvancedEditorModel } from './use-advanced-editor';
import { EDIT_VIEWS, type CardAssist } from './use-card-assist';

export function GuideSection({
  editor,
  assist,
}: {
  editor: AdvancedEditorModel;
  assist: CardAssist;
}) {
  const wide = useWide();
  const html = editor.content.display.guide_html;
  const change = (guide_html: string) => editor.patchDisplay({ guide_html });
  // 电脑上右边一直有预览，不用来回切
  if (wide)
    return (
      <div className="flex h-full flex-col gap-3">
        <AssistBox assist={assist} />
        <CodeField
          label="互动描述"
          language="html"
          readOnly={assist.busy}
          value={html}
          onChange={change}
        />
      </div>
    );
  return (
    <div className="space-y-4">
      <Segmented
        label="引导页"
        options={EDIT_VIEWS}
        value={assist.view}
        onChange={assist.setView}
      />
      <AssistBox assist={assist} />
      {assist.view === '表单' ? (
        <TextArea
          label="互动描述"
          code
          rows={22}
          readOnly={assist.busy}
          value={html}
          onChange={change}
        />
      ) : html.trim() ? (
        <div className={cn(assist.busy && 'pointer-events-none opacity-45 transition-opacity')}>
          <StagePreview stage={cardStage(editor)} show="guide" />
        </div>
      ) : (
        <Empty>还没有内容</Empty>
      )}
    </div>
  );
}

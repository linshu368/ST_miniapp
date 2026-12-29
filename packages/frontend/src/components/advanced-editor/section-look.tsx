'use client';

import { useState } from 'react';
import { CSS_LIBRARY } from './css-library';
import { EditorSheet, SheetRow } from './editor-sheet';
import { Segmented } from './choice-fields';
import { SmallButton, TextArea } from './fields';
import { StagePreview } from './stage-preview';
import { TextRules } from './text-rules';
import type { AdvancedEditorModel } from './use-advanced-editor';

export const LOOK_TABS = ['CSS', '文本规则'] as const;
export type LookTab = (typeof LOOK_TABS)[number];
const VIEWS = ['表单', '预览'] as const;

export function LookSection({
  editor,
  tab,
  onTab,
}: {
  editor: AdvancedEditorModel;
  tab: LookTab;
  onTab: (tab: LookTab) => void;
}) {
  const [view, setView] = useState<(typeof VIEWS)[number]>('表单');
  const [library, setLibrary] = useState(false);
  const css = editor.content.display.custom_css;
  return (
    <div className="space-y-4">
      <Segmented label="平台美化" options={LOOK_TABS} value={tab} onChange={onTab} />
      {tab === '文本规则' ? <TextRules editor={editor} /> : null}
      {tab === 'CSS' ? (
        <>
          <div className="flex items-center justify-between gap-2">
            <Segmented label="CSS" options={VIEWS} value={view} onChange={setView} />
            <SmallButton onClick={() => setLibrary(true)}>CSS 资源库</SmallButton>
          </div>
          {view === '表单' ? (
            <TextArea
              label="内置 CSS"
              code
              rows={20}
              value={css}
              onChange={(custom_css) => editor.patchDisplay({ custom_css })}
            />
          ) : (
            <StagePreview editor={editor} show="chat" />
          )}
        </>
      ) : null}
      {library ? (
        <EditorSheet title="CSS 资源库" onClose={() => setLibrary(false)}>
          {CSS_LIBRARY.map((item) => (
            <SheetRow
              key={item.name}
              selected={css === item.css}
              note={css && css !== item.css ? '替换当前 CSS' : undefined}
              onClick={() => {
                editor.patchDisplay({ custom_css: item.css });
                setLibrary(false);
              }}
            >
              {item.name}
            </SheetRow>
          ))}
        </EditorSheet>
      ) : null}
    </div>
  );
}

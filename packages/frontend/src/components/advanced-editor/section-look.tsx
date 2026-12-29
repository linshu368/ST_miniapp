'use client';

import { useState } from 'react';
import { cn } from '@/lib/utils';
import { AssistBox } from './assist-box';
import { CSS_LIBRARY } from './css-library';
import { EditorSheet, SheetRow } from './editor-sheet';
import { Segmented } from './choice-fields';
import { SmallButton, TextArea } from './fields';
import { StagePreview } from './stage-preview';
import { TextRules } from './text-rules';
import type { AdvancedEditorModel } from './use-advanced-editor';
import { EDIT_VIEWS, type CardAssist } from './use-card-assist';

export const LOOK_TABS = ['CSS', '文本规则'] as const;
export type LookTab = (typeof LOOK_TABS)[number];

export function LookSection({
  editor,
  assist,
  tab,
  onTab,
}: {
  editor: AdvancedEditorModel;
  assist: CardAssist;
  tab: LookTab;
  onTab: (tab: LookTab) => void;
}) {
  const [library, setLibrary] = useState(false);
  const css = editor.content.display.custom_css;
  return (
    <div className="space-y-4">
      <Segmented label="平台美化" options={LOOK_TABS} value={tab} onChange={onTab} />
      {tab === '文本规则' ? <TextRules editor={editor} /> : null}
      {tab === 'CSS' ? (
        <>
          <div className="flex items-center justify-between gap-2">
            <Segmented
              label="CSS"
              options={EDIT_VIEWS}
              value={assist.view}
              onChange={assist.setView}
            />
            <SmallButton disabled={assist.busy} onClick={() => setLibrary(true)}>
              CSS 资源库
            </SmallButton>
          </div>
          <AssistBox assist={assist} />
          {assist.view === '表单' ? (
            <TextArea
              label="内置 CSS"
              code
              rows={20}
              readOnly={assist.busy}
              value={css}
              onChange={(custom_css) => editor.patchDisplay({ custom_css })}
            />
          ) : (
            <div className={cn(assist.busy && 'pointer-events-none opacity-45 transition-opacity')}>
              <StagePreview editor={editor} show="chat" />
            </div>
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

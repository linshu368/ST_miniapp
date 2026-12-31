'use client';

import { useState } from 'react';
import { useWide } from '@/lib/use-wide';
import { cn } from '@/lib/utils';
import { AssistBox } from './assist-box';
import { CodeField } from './code-field';
import { CSS_LIBRARY } from './css-library';
import { EditorSheet, SheetRow } from './editor-sheet';
import { Segmented } from './choice-fields';
import { SmallButton, TextArea } from './fields';
import { cardStage, StagePreview } from './stage-preview';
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
  const wide = useWide();
  const css = editor.content.display.custom_css;
  const change = (custom_css: string) => editor.patchDisplay({ custom_css });
  return (
    <div className={cn('space-y-4', wide && tab === 'CSS' && 'flex h-full flex-col')}>
      <Segmented label="平台美化" options={LOOK_TABS} value={tab} onChange={onTab} />
      {tab === '文本规则' ? <TextRules editor={editor} /> : null}
      {tab === 'CSS' ? (
        <>
          <div className="flex items-start justify-between gap-2">
            {wide ? (
              <div className="min-w-0 flex-1">
                <AssistBox assist={assist} />
              </div>
            ) : (
              <Segmented
                label="CSS"
                options={EDIT_VIEWS}
                value={assist.view}
                onChange={assist.setView}
              />
            )}
            <SmallButton disabled={assist.busy} onClick={() => setLibrary(true)}>
              CSS 资源库
            </SmallButton>
          </div>
          {wide ? null : <AssistBox assist={assist} />}
          {wide ? (
            <CodeField
              label="内置 CSS"
              language="css"
              readOnly={assist.busy}
              value={css}
              onChange={change}
            />
          ) : assist.view === '表单' ? (
            <TextArea
              label="内置 CSS"
              code
              rows={20}
              readOnly={assist.busy}
              value={css}
              onChange={change}
            />
          ) : (
            <div className={cn(assist.busy && 'pointer-events-none opacity-45 transition-opacity')}>
              <StagePreview stage={cardStage(editor)} show="chat" />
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

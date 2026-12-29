'use client';

import { useEffect, useMemo, useState } from 'react';
import { splitAdvancedReply } from '@miniapp/shared';
import { AdvancedReply } from '@/components/advanced-chat/advanced-reply';
import { AI_BUBBLE_CLASS, USER_BUBBLE_CLASS } from '@/components/advanced-chat/bubble-style';
import {
  DisplayRuleRunner,
  displayRuleSteps,
  useDisplayText,
} from '@/lib/advanced-chat/display-rules';
import { scopeAdvancedCss } from '@/lib/advanced-chat/scope-css';
import { cn } from '@/lib/utils';
import { CSS_LIBRARY } from './css-library';
import { EditorSheet, SheetRow } from './editor-sheet';
import { Segmented } from './choice-fields';
import { SmallButton, TextArea } from './fields';
import { TextRules } from './text-rules';
import type { AdvancedEditorModel } from './use-advanced-editor';

export const LOOK_TABS = ['CSS', '文本规则'] as const;
export type LookTab = (typeof LOOK_TABS)[number];
const VIEWS = ['表单', '预览'] as const;
const SAMPLE = '他抬起头，看了你一眼。\n\n“坐吧。”';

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
            <LookPreview editor={editor} />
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

/** 和对话页同样的部件名、层级与作用域，所以这里看到的就是对话里的样子。 */
function LookPreview({ editor }: { editor: AdvancedEditorModel }) {
  const { info, prompt, display } = editor.content;
  const css = useMemo(
    () => scopeAdvancedCss(display.custom_css, { scope: '#advanced-chat' }),
    [display.custom_css]
  );
  const [runner] = useState(() => new DisplayRuleRunner());
  useEffect(() => () => runner.close(), [runner]);
  const steps = useMemo(() => displayRuleSteps(prompt.text_rules, 'ai'), [prompt.text_rules]);
  const source = display.openings.find(({ ai }) => ai.trim())?.ai ?? SAMPLE;
  const shown = useDisplayText('look-preview', source, steps, runner);
  return (
    <div className="overflow-hidden rounded-2xl border border-border">
      {css ? <style>{css}</style> : null}
      <div id="advanced-chat" className="isolate flex h-[60svh] flex-col bg-background">
        <div className="bd-immersive bd-immersive-active relative flex min-h-0 flex-1 flex-col">
          <div className="bd-topbar border-b border-border/60 py-3 text-center text-[15px] font-semibold">
            {info.title || '未命名'}
          </div>
          <div className="bd-content-area flex min-h-0 flex-1 flex-col" data-bd-w="sm">
            <div className="chat-scroll chat-scroll-area min-h-0 flex-1 space-y-5 overflow-y-auto px-[18px] py-5">
              <div className={cn('bd-user-msg text-[15px]', USER_BUBBLE_CLASS)}>你好</div>
              <div className={cn('bd-ai-msg', AI_BUBBLE_CLASS)}>
                {shown === null ? null : (
                  <AdvancedReply
                    segments={splitAdvancedReply(shown)}
                    streaming={false}
                    scope="lookpreview"
                    onCopy={() => undefined}
                  />
                )}
              </div>
            </div>
          </div>
        </div>
        <div className="bd-chat-input-wrap p-2.5">
          <div className="rounded-[22px] border border-border bg-card px-4 py-3 text-[13px] text-muted-foreground">
            说点什么…
          </div>
        </div>
      </div>
    </div>
  );
}

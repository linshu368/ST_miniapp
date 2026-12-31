'use client';

import { useState } from 'react';
import {
  BookOpen,
  IdCard,
  Info,
  Paintbrush,
  PenLine,
  Replace,
  Settings2,
  type LucideIcon,
} from 'lucide-react';
import { CARD_MOD_LIMITS, cardModFacts, type CardModContent } from '@miniapp/shared';
import { Segmented } from '@/components/advanced-editor/choice-fields';
import { CodeField } from '@/components/advanced-editor/code-field';
import { EditorSheet } from '@/components/advanced-editor/editor-sheet';
import { TextArea, TextField } from '@/components/advanced-editor/fields';
import { VisualResources } from '@/components/advanced-editor/image-slots';
import { RecommendedModelField } from '@/components/advanced-editor/recommended-model-field';
import { TagField } from '@/components/advanced-editor/section-info';
import { ModelParamsPanel } from '@/components/advanced-editor/section-settings';
import { WorldBookSection } from '@/components/advanced-editor/section-world-book';
import { StagePreview, type StageSource } from '@/components/advanced-editor/stage-preview';
import { TextRules } from '@/components/advanced-editor/text-rules';
import { useWide } from '@/lib/use-wide';
import type { CardModEditorModel } from './use-card-mod-editor';

export type ModEditorTab = '基本信息' | '提示词' | '视觉设置' | '文本规则' | '世界书' | '模型参数';
export const MOD_EDITOR_TABS: ReadonlyArray<{ name: ModEditorTab; icon: LucideIcon }> = [
  { name: '基本信息', icon: IdCard },
  { name: '提示词', icon: PenLine },
  { name: '视觉设置', icon: Paintbrush },
  { name: '文本规则', icon: Replace },
  { name: '世界书', icon: BookOpen },
  { name: '模型参数', icon: Settings2 },
];

const some = (...items: unknown[]) => items.filter(Boolean).length;
/** 每个栏目写了几项 */
export function modTabCounts(content: CardModContent): Partial<Record<ModEditorTab, number>> {
  const facts = cardModFacts(content);
  return {
    提示词: some(facts.system_chars, facts.pre_chars, facts.post_chars),
    视觉设置: some(facts.has_css, facts.has_background_desktop, facts.has_background_mobile),
    文本规则: facts.text_rule_count,
    世界书: facts.world_book_count,
    模型参数: Object.values(content.prompt.model_params).filter((value) => value !== null).length,
  };
}

/** MOD 改不到的地方（标题、对话内容）用示例，改得到的全用它自己的。 */
export function modStage({ id, content, imageUrls }: CardModEditorModel): StageSource {
  const { prompt, display } = content;
  return {
    custom_css: '',
    mod_css: display.custom_css,
    guide_html: '',
    openings: [],
    shortcut_commands: [],
    title: '示例',
    origin: undefined,
    background: display.background_mobile || display.background_desktop,
    text_rules: prompt.text_rules,
    imageUrls,
    id,
    hasChats: false,
  };
}

export function ModSection({
  editor,
  tab,
  notify,
}: {
  editor: CardModEditorModel;
  tab: ModEditorTab;
  notify: (text: string) => void;
}) {
  switch (tab) {
    case '基本信息':
      return <InfoSection editor={editor} />;
    case '提示词':
      return <PromptSection editor={editor} />;
    case '视觉设置':
      return <LookSection editor={editor} />;
    case '文本规则':
      return <TextRules editor={editor} />;
    case '世界书':
      return <WorldBookSection editor={editor} notify={notify} />;
    case '模型参数':
      return (
        <div className="-mt-4 pc:mx-auto pc:max-w-[54rem]">
          <ModelParamsPanel editor={editor} unset="未设置" />
        </div>
      );
  }
}

function InfoSection({ editor }: { editor: CardModEditorModel }) {
  const { info, display } = editor.content;
  return (
    <div className="space-y-4 pc:mx-auto pc:max-w-[54rem]">
      <TextField
        label="名称"
        required
        maxLength={100}
        value={info.title}
        onChange={(title) => editor.patchInfo({ title })}
      />
      <TextArea
        label="描述"
        rows={4}
        value={info.summary}
        onChange={(summary) =>
          editor.patchInfo({ summary: summary.slice(0, CARD_MOD_LIMITS.summaryChars) })
        }
      />
      <RecommendedModelField
        title="目标模型"
        none="通用"
        value={display.recommended_model}
        onChange={(recommended_model) => editor.patchDisplay({ recommended_model })}
      />
      <TagField
        limit={CARD_MOD_LIMITS.tags}
        length={CARD_MOD_LIMITS.tagChars}
        suggestions={[]}
        value={info.tags}
        onChange={(tags) => editor.patchInfo({ tags })}
      />
    </div>
  );
}

const PROMPTS = [
  { key: 'system_prompt', label: '系统提示词', rows: 8 },
  { key: 'pre_prompt', label: '前置提示词', rows: 5 },
  { key: 'post_prompt', label: '后置提示词', rows: 5 },
] as const;

function PromptSection({ editor }: { editor: CardModEditorModel }) {
  const [help, setHelp] = useState(false);
  return (
    <div className="space-y-4 pc:mx-auto pc:max-w-[54rem]">
      <button
        type="button"
        onClick={() => setHelp(true)}
        className="-my-1.5 inline-flex min-h-11 items-center gap-1 text-[13px] text-primary"
      >
        <Info className="size-3.5" aria-hidden />
        三种提示词有什么不同
      </button>
      {PROMPTS.map(({ key, label, rows }) => (
        <TextArea
          key={key}
          label={label}
          rows={rows}
          value={editor.content.prompt[key]}
          onChange={(text) => editor.patchPrompt({ [key]: text })}
        />
      ))}
      {help ? (
        <EditorSheet title="三种提示词有什么不同" onClose={() => setHelp(false)}>
          <dl className="space-y-3 text-[13px] leading-relaxed text-muted-foreground [&_dt]:text-sm [&_dt]:font-semibold [&_dt]:text-foreground">
            <div>
              <dt>系统提示词</dt>
              <dd>放在最前面，一直有效。适合写文风、规则、设定。</dd>
            </div>
            <div>
              <dt>前置提示词</dt>
              <dd>贴在你每句话的前面。适合每轮都要提醒的事。</dd>
            </div>
            <div>
              <dt>后置提示词</dt>
              <dd>贴在你每句话的后面，离回复最近，最听话。适合字数、格式这类硬要求。</dd>
            </div>
          </dl>
        </EditorSheet>
      ) : null}
    </div>
  );
}

const LOOK_VIEWS = ['表单', '预览'] as const;
type LookView = (typeof LOOK_VIEWS)[number];

/** 电脑上预览一直在右边，不用来回切 */
function LookSection({ editor }: { editor: CardModEditorModel }) {
  const wide = useWide();
  const [view, setView] = useState<LookView>('表单');
  const css = {
    label: '自定义 CSS',
    value: editor.content.display.custom_css,
    onChange: (custom_css: string) => editor.patchDisplay({ custom_css }),
  };
  if (wide)
    return (
      <div>
        <div className="flex h-[max(20rem,calc(100dvh-33rem))] flex-col">
          <CodeField language="css" {...css} />
        </div>
        <VisualResources editor={editor} />
      </div>
    );
  return (
    <div className="space-y-4">
      <Segmented label="视觉设置" options={LOOK_VIEWS} value={view} onChange={setView} />
      {view === '预览' ? (
        <StagePreview stage={modStage(editor)} show="chat" />
      ) : (
        <>
          <TextArea {...css} code rows={12} />
          <VisualResources editor={editor} />
        </>
      )}
    </div>
  );
}

'use client';

import { useState } from 'react';
import {
  BookOpen,
  IdCard,
  Paintbrush,
  PenLine,
  Replace,
  Settings2,
  type LucideIcon,
} from 'lucide-react';
import { CARD_MOD_LIMITS, cardModFacts, type CardModContent } from '@miniapp/shared';
import { Segmented } from '@/components/advanced-editor/choice-fields';
import { CodeField } from '@/components/advanced-editor/code-field';
import { TextArea, TextField } from '@/components/advanced-editor/fields';
import { VisualResources } from '@/components/advanced-editor/image-slots';
import { RecommendedModelField } from '@/components/advanced-editor/recommended-model-field';
import { TagField } from '@/components/advanced-editor/section-info';
import { ModelParamsPanel } from '@/components/advanced-editor/section-settings';
import { WorldBookSection } from '@/components/advanced-editor/section-world-book';
import { StagePreview, type StageSource } from '@/components/advanced-editor/stage-preview';
import { TextRules } from '@/components/advanced-editor/text-rules';
import { ModPrompts } from './mod-prompts';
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
  previewBeside = false,
}: {
  editor: CardModEditorModel;
  tab: ModEditorTab;
  notify: (text: string) => void;
  /** 右边一直有预览，外观里就不用再切 */
  previewBeside?: boolean;
}) {
  switch (tab) {
    case '基本信息':
      return <InfoSection editor={editor} />;
    case '提示词':
      return (
        <div className="pc:mx-auto pc:max-w-[54rem]">
          <ModPrompts editor={editor} />
        </div>
      );
    case '视觉设置':
      return <LookSection editor={editor} previewBeside={previewBeside} />;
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
  return (
    <div className="space-y-4 pc:mx-auto pc:max-w-[54rem]">
      <TextField
        label="名称"
        required
        maxLength={100}
        value={editor.content.info.title}
        onChange={(title) => editor.patchInfo({ title })}
      />
      <ModExtraInfo editor={editor} />
    </div>
  );
}

/** 名称以外的基本信息，公开给别人用时才需要写 */
export function ModExtraInfo({ editor }: { editor: CardModEditorModel }) {
  const { info, display } = editor.content;
  return (
    <div className="space-y-4">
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

const LOOK_VIEWS = ['表单', '预览'] as const;
type LookView = (typeof LOOK_VIEWS)[number];

function LookSection({
  editor,
  previewBeside,
}: {
  editor: CardModEditorModel;
  previewBeside: boolean;
}) {
  const [view, setView] = useState<LookView>('表单');
  const css = {
    label: '自定义 CSS',
    value: editor.content.display.custom_css,
    onChange: (custom_css: string) => editor.patchDisplay({ custom_css }),
  };
  if (previewBeside)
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

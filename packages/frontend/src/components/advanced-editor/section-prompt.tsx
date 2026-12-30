'use client';

import type { AdvancedCardContent } from '@miniapp/shared';
import { Segmented, Toggle } from './choice-fields';
import { TextArea } from './fields';
import { PromptPresets } from './prompt-presets';
import type { AdvancedEditorModel } from './use-advanced-editor';

const WRITE_YOURSELF = '这里最影响玩家的体验，建议自己写';

export const PROMPT_TABS = [
  '破甲词',
  '人设与规则',
  '输出格式 + CSS',
  '前后置词',
  '拼接预览',
] as const;
export type PromptTab = (typeof PROMPT_TABS)[number];

export function PromptSection({
  editor,
  tab,
  onTab,
}: {
  editor: AdvancedEditorModel;
  tab: PromptTab;
  onTab: (tab: PromptTab) => void;
}) {
  const { prompt } = editor.content;
  return (
    // 长文本：电脑上占满剩下的高度，行宽收在好读的范围
    <div className="space-y-4 pc:mx-auto pc:max-w-[54rem] pc:[&_textarea]:min-h-[calc(100dvh-13.5rem)]">
      <Segmented label="主提示词" options={PROMPT_TABS} value={tab} onChange={onTab} />
      {tab === '破甲词' ? (
        <TextArea
          label="破甲词"
          rows={14}
          placeholder={WRITE_YOURSELF}
          value={prompt.jailbreak_prompt}
          extra={
            <Toggle
              label="启用破甲词"
              on={prompt.jailbreak_enabled}
              onChange={(jailbreak_enabled) => editor.patchPrompt({ jailbreak_enabled })}
            />
          }
          onChange={(jailbreak_prompt) => editor.patchPrompt({ jailbreak_prompt })}
        />
      ) : null}
      {tab === '人设与规则' ? (
        <>
          <TextArea
            label="人设与规则"
            required
            rows={16}
            placeholder={WRITE_YOURSELF}
            value={prompt.system_prompt}
            onChange={(system_prompt) => editor.patchPrompt({ system_prompt })}
          />
          <PromptPresets
            value={prompt.system_prompt}
            onLoad={(system_prompt) => editor.patchPrompt({ system_prompt })}
          />
        </>
      ) : null}
      {tab === '输出格式 + CSS' ? (
        <TextArea
          label="输出格式"
          rows={14}
          value={prompt.output_format}
          onChange={(output_format) => editor.patchPrompt({ output_format })}
        />
      ) : null}
      {tab === '前后置词' ? (
        <div className="space-y-4 pc:[&_textarea]:!min-h-[calc(50dvh-9.5rem)]">
          <TextArea
            label="前置提示词"
            placeholder="包裹在用户消息之前发送"
            value={prompt.pre_prompt}
            onChange={(pre_prompt) => editor.patchPrompt({ pre_prompt })}
          />
          <TextArea
            label="后置提示词"
            placeholder="包裹在用户消息之后发送"
            value={prompt.post_prompt}
            onChange={(post_prompt) => editor.patchPrompt({ post_prompt })}
          />
        </div>
      ) : null}
      {tab === '拼接预览' ? <OrderPreview prompt={prompt} /> : null}
    </div>
  );
}

/** 每一轮发给模型的先后顺序，与 shared 的 assembleAdvancedPrompt 一致。 */
function OrderPreview({ prompt }: { prompt: AdvancedCardContent['prompt'] }) {
  const book = (position: number) => {
    const count = prompt.world_book.filter(
      (entry) => entry.enabled && entry.insertionPositions.includes(position)
    ).length;
    return count ? `${count} 条，触发才进` : '';
  };
  const rows: Array<[string, string]> = [
    ['破甲词', prompt.jailbreak_enabled ? prompt.jailbreak_prompt : ''],
    ['人设与规则', prompt.system_prompt],
    ['输出格式', prompt.output_format],
    ['前情提要', '聊久了自动整理更早的剧情'],
    ['世界书 · 系统提示词', book(1)],
    ['对话历史', '最近的原话'],
    ['前置提示词', prompt.pre_prompt],
    ['世界书 · 前置提示词', book(2)],
    ['玩家输入', '本轮'],
    ['后置提示词', prompt.post_prompt],
    ['世界书 · 后置提示词', book(3)],
  ];
  return (
    <ol className="space-y-2">
      {rows.map(([title, text], index) => (
        <li
          key={title}
          className="flex gap-3 rounded-2xl border border-border/70 bg-card px-3 py-2.5"
        >
          <span className="mt-px grid size-5 shrink-0 place-items-center rounded-full bg-secondary text-[11px] text-muted-foreground">
            {index + 1}
          </span>
          <span className="min-w-0 flex-1">
            <strong className="block text-[13.5px] font-semibold">{title}</strong>
            <span className="line-clamp-2 break-words text-xs leading-5 text-muted-foreground">
              {text.trim().slice(0, 200) || '未填写'}
            </span>
          </span>
        </li>
      ))}
    </ol>
  );
}

'use client';

import { useState } from 'react';
import { Info } from 'lucide-react';
import { AssistBox } from '@/components/advanced-editor/assist-box';
import { EditorSheet } from '@/components/advanced-editor/editor-sheet';
import { TextArea } from '@/components/advanced-editor/fields';
import type { CardModEditorModel } from './use-card-mod-editor';
import { useModAssist } from './use-mod-assist';

const ASSIST_WORDS = {
  label: '想要的效果',
  placeholder: '想要什么效果，说一句，帮你写好',
  send: '帮我写',
  busy: '正在写…',
  done: '写好了，不满意接着说',
};

const PROMPTS = [
  {
    key: 'system_prompt',
    label: '系统提示词',
    hint: '一直有效：文风、规则、你的身份',
    rows: [8, 5],
    where: '放在最前面，每一轮都会先读到。大部分要求写在这里就够了。',
    examples: ['多写环境和动作，少写心理。', '我叫阿澈，是新来的灯塔看守人。'],
  },
  {
    key: 'pre_prompt',
    label: '前置提示词',
    hint: '贴在你每句话的前面：每轮都要想到的事',
    rows: [5, 2],
    where: '贴在你每句话的前面，每一轮都提醒一次。写多了容易忘的事放这里。',
    examples: ['现在是深冬，人物说话会呵出白气。'],
  },
  {
    key: 'post_prompt',
    label: '后置提示词',
    hint: '贴在你每句话的后面，最管用：字数、格式',
    rows: [5, 2],
    where: '贴在你每句话的后面，是写回复前最后读到的，所以最听话。',
    examples: ['写 600 字左右。', '不要替我说话，也不要替我做决定。'],
  },
] as const;

/** 新建、编辑 MOD 时最先看到的一栏。compact 是对话里的弹层，框矮一点。 */
export function ModPrompts({ editor, compact }: { editor: CardModEditorModel; compact?: boolean }) {
  const [help, setHelp] = useState(false);
  const assist = useModAssist(editor);
  return (
    <div className="space-y-4">
      <AssistBox assist={assist} words={ASSIST_WORDS} />
      <button
        type="button"
        onClick={() => setHelp(true)}
        className="!-mb-2 !mt-1 inline-flex min-h-11 items-center gap-1 text-[13px] text-primary"
      >
        <Info className="size-3.5" aria-hidden />
        怎么写
      </button>
      {PROMPTS.map(({ key, label, hint, rows }) => (
        <TextArea
          key={key}
          label={label}
          hint={hint}
          rows={rows[compact ? 1 : 0]}
          value={editor.content.prompt[key]}
          onChange={(text) => editor.patchPrompt({ [key]: text })}
        />
      ))}
      {help ? <PromptHelp onClose={() => setHelp(false)} /> : null}
    </div>
  );
}

function PromptHelp({ onClose }: { onClose: () => void }) {
  return (
    <EditorSheet title="怎么写 MOD" onClose={onClose}>
      <p className="text-[13.5px] leading-relaxed text-muted-foreground">
        MOD 就是写给模型的小抄：不改角色卡，只加上你自己的要求。三个框填一个就能用，越靠后的越听话。
      </p>
      <dl className="mt-4 space-y-4">
        {PROMPTS.map(({ key, label, where, examples }) => (
          <div key={key}>
            <dt className="text-sm font-semibold">{label}</dt>
            <dd className="mt-1 text-[13px] leading-relaxed text-muted-foreground">
              {where}
              <ul className="mt-1.5 space-y-1 rounded-xl border border-border bg-card px-3 py-2 text-foreground">
                {examples.map((example) => (
                  <li key={example}>{example}</li>
                ))}
              </ul>
            </dd>
          </div>
        ))}
      </dl>
      <p className="mt-4 text-[13px] leading-relaxed text-muted-foreground">
        一条写一件事，写清做什么、不做什么。「写得好一点」这种话模型听不懂。
      </p>
    </EditorSheet>
  );
}

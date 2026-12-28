'use client';

import type { AdvancedCardContent } from '@miniapp/shared';
import {
  MODEL_PARAM_FIELDS,
  MODEL_PARAM_STEP,
  ModelParamValue,
} from '@/components/advanced-chat/model-param-fields';
import { Slider } from '@/components/advanced-chat/saved-slider';
import {
  AddButton,
  moveUp,
  Panel,
  removeAt,
  replaceAt,
  RowActions,
  TextArea,
  TextField,
} from './fields';
import type { AdvancedEditorModel } from './use-advanced-editor';

const MAX_OPENINGS = 40;
type Display = AdvancedCardContent['display'];
type ListKey = 'openings' | 'suggested_questions' | 'shortcut_commands';

function listActions<K extends ListKey>(editor: AdvancedEditorModel, key: K) {
  type Item = Display[K][number];
  const items = editor.content.display[key] as Item[];
  const save = (next: Item[]) => editor.patchDisplay({ [key]: next } as Partial<Display>);
  return {
    add: (item: Item) => save([...items, item]),
    change: (index: number, item: Item) => save(replaceAt(items, index, item)),
    up: (index: number) => save(moveUp(items, index)),
    remove: (index: number) => save(removeAt(items, index)),
  };
}

export function SettingsSection({ editor }: { editor: AdvancedEditorModel }) {
  const { openings, suggested_questions, shortcut_commands } = editor.content.display;
  const opening = listActions(editor, 'openings');
  const question = listActions(editor, 'suggested_questions');
  const shortcut = listActions(editor, 'shortcut_commands');
  return (
    <div className="-mt-4">
      <Panel
        title="开场白（最多 40 条）"
        action={
          <AddButton
            disabled={openings.length >= MAX_OPENINGS}
            onClick={() => opening.add({ user: '', ai: '' })}
          >
            添加
          </AddButton>
        }
      >
        {openings.map((item, index) => (
          <div key={index} className="mt-2 border-t border-border/60 pt-1">
            <div className="flex items-center justify-between">
              <span className="text-xs text-muted-foreground">{index + 1}</span>
              <RowActions
                name={`开场白 ${index + 1}`}
                first={index === 0}
                onUp={() => opening.up(index)}
                onRemove={() => opening.remove(index)}
              />
            </div>
            <TextField
              label={`开场白 ${index + 1} 用户消息`}
              hideLabel
              placeholder="用户消息（可选）"
              maxLength={20_000}
              value={item.user}
              onChange={(user) => opening.change(index, { ...item, user })}
            />
            <div className="mt-2">
              <TextArea
                label={`开场白 ${index + 1} AI 回复`}
                hideLabel
                rows={3}
                placeholder="AI 回复"
                value={item.ai}
                onChange={(ai) => opening.change(index, { ...item, ai })}
              />
            </div>
          </div>
        ))}
      </Panel>
      <Panel
        title="推荐问题"
        action={<AddButton onClick={() => question.add('')}>添加问题</AddButton>}
      >
        {suggested_questions.map((item, index) => (
          <div key={index} className="mt-2 flex items-center gap-1">
            <TextField
              label={`推荐问题 ${index + 1}`}
              hideLabel
              value={item}
              onChange={(value) => question.change(index, value)}
            />
            <RowActions
              name={`推荐问题 ${index + 1}`}
              first={index === 0}
              onUp={() => question.up(index)}
              onRemove={() => question.remove(index)}
            />
          </div>
        ))}
      </Panel>
      <Panel
        title="快捷指令"
        action={
          <AddButton onClick={() => shortcut.add({ label: '', command: '' })}>添加指令</AddButton>
        }
      >
        {shortcut_commands.map((item, index) => (
          <div key={index} className="mt-2 border-t border-border/60 pt-2">
            <div className="flex items-center gap-1">
              <TextField
                label={`指令名称 ${index + 1}`}
                hideLabel
                placeholder="指令名称"
                value={item.label}
                onChange={(label) => shortcut.change(index, { ...item, label })}
              />
              <RowActions
                name={`快捷指令 ${index + 1}`}
                first={index === 0}
                onUp={() => shortcut.up(index)}
                onRemove={() => shortcut.remove(index)}
              />
            </div>
            <div className="mt-2">
              <TextArea
                label={`提示词 ${index + 1}`}
                hideLabel
                rows={2}
                placeholder="提示词"
                value={item.command}
                onChange={(command) => shortcut.change(index, { ...item, command })}
              />
            </div>
          </div>
        ))}
      </Panel>
      <ModelParamsPanel editor={editor} />
    </div>
  );
}

function ModelParamsPanel({ editor }: { editor: AdvancedEditorModel }) {
  const params = editor.content.prompt.model_params;
  const change = (patch: Partial<typeof params>) =>
    editor.patchPrompt({ model_params: { ...params, ...patch } });
  return (
    <Panel title="模型参数">
      <div className="space-y-2 pt-1">
        {MODEL_PARAM_FIELDS.map(({ key, authorLabel, min, max, fallback }) => (
          <Slider
            key={key}
            label={authorLabel}
            min={min}
            max={max}
            step={MODEL_PARAM_STEP}
            value={params[key] ?? fallback}
            onChange={(value) => change({ [key]: value })}
            display={
              <ModelParamValue
                label={authorLabel}
                value={params[key]}
                inheritedText="平台默认"
                onReset={() => change({ [key]: null })}
              />
            }
          />
        ))}
      </div>
    </Panel>
  );
}

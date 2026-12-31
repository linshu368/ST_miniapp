'use client';

import { X } from 'lucide-react';
import { ADVANCED_CONTENT_RATINGS } from '@miniapp/shared';
import { TAGS } from '@/components/creation/character-editor-fields';
import { TAG_SEPARATOR } from '@/components/creation/character-editor-tags';
import { Chip, ChipGroup } from './choice-fields';
import { Label, QuickAdd, TextArea, TextField } from './fields';
import { VisualResources } from './image-slots';
import { RecommendedModelField } from './recommended-model-field';
import type { AdvancedEditorModel } from './use-advanced-editor';

/** 春水的原名原序 */
const WARNINGS = ['性描写', '暴力', '猎奇', '药物', '自伤', '虐待', 'NTR', '近亲', '非自愿'];

export function InfoSection({ editor }: { editor: AdvancedEditorModel }) {
  const { info } = editor.content;
  const warnings = [...new Set([...WARNINGS, ...info.content_warnings])];
  return (
    <div className="space-y-4 pc:mx-auto pc:max-w-[54rem]">
      <TextField
        label="作品名称"
        required
        value={info.title}
        placeholder="给你的作品起个名字"
        onChange={(title) => editor.patchInfo({ title })}
      />
      <TextArea
        label="简介"
        required
        rows={4}
        value={info.summary}
        onChange={(summary) => editor.patchInfo({ summary })}
      />
      <VisualResources editor={editor} />
      <TagField
        limit={16}
        length={10}
        suggestions={TAGS}
        value={info.tags}
        onChange={(tags) => editor.patchInfo({ tags })}
      />
      <ChipGroup
        label="内容分级"
        options={ADVANCED_CONTENT_RATINGS}
        value={info.content_rating ? [info.content_rating as 1 | 2 | 3] : []}
        onChange={([rating]) => editor.patchInfo({ content_rating: rating ?? null })}
      />
      <ChipGroup
        label="内容警告"
        allowEmpty
        options={warnings.map((value) => ({ value, label: value }))}
        value={info.content_warnings}
        onChange={(content_warnings) => editor.patchInfo({ content_warnings })}
      />
      <RecommendedModelField
        value={editor.content.display.recommended_model}
        onChange={(recommended_model) => editor.patchDisplay({ recommended_model })}
      />
    </div>
  );
}

/** 已选的排前面，点一下去掉；导入的卡标签可能超过上限，只挡继续添加，不动原有的。 */
export function TagField({
  limit,
  length,
  suggestions,
  value,
  onChange,
}: {
  limit: number;
  /** 一个标签最多几个字 */
  length: number;
  suggestions: readonly string[];
  value: string[];
  onChange: (tags: string[]) => void;
}) {
  const full = value.length >= limit;
  const add = (raw: string) => {
    const next = [...value];
    for (const part of raw.split(TAG_SEPARATOR)) {
      const tag = Array.from(part.replace(/^[#＃\s]+/, '').trim())
        .slice(0, length)
        .join('');
      if (tag && next.length < limit && !next.includes(tag)) next.push(tag);
    }
    if (next.length > value.length) onChange(next);
    return true;
  };
  return (
    <div role="group" aria-label="标签">
      <Label extra={`${value.length}/${limit}`}>标签</Label>
      <div className="flex flex-wrap gap-2">
        {value.map((tag) => (
          <Chip
            key={tag}
            on
            label={`删除标签 ${tag}`}
            onClick={() => onChange(value.filter((item) => item !== tag))}
          >
            <span className="truncate">{tag}</span>
            <X className="size-3.5 shrink-0 opacity-70" aria-hidden />
          </Chip>
        ))}
        {full
          ? null
          : suggestions
              .filter((tag) => !value.includes(tag))
              .map((tag) => (
                <Chip key={tag} on={false} onClick={() => add(tag)}>
                  {tag}
                </Chip>
              ))}
      </div>
      {full ? null : (
        <div className="mt-2.5">
          <QuickAdd label="自定义标签" placeholder="自定义标签" maxLength={100} onAdd={add} />
        </div>
      )}
    </div>
  );
}

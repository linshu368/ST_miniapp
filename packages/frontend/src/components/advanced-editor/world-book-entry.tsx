'use client';

import { memo, type DragEvent, type ReactNode } from 'react';
import { ArrowDown, ArrowUp, ChevronDown, GripVertical, X } from 'lucide-react';
import type { AdvancedWorldBookEntry, AdvancedWorldBookGroup } from '@miniapp/shared';
import { readTrigger, triggerSummary, writeTrigger } from '@/lib/advanced-card/world-book-trigger';
import { cn } from '@/lib/utils';
import { Chip, ChipGroup, Toggle } from './choice-fields';
import { DeleteText, Label, NumberField, QuickAdd, TextArea, TextField } from './fields';

const POSITIONS = [
  { value: 1, label: '系统提示词', short: '系统' },
  { value: 2, label: '前置提示词', short: '前置' },
  { value: 3, label: '后置提示词', short: '后置' },
];

export interface WorldBookRowActions {
  onToggleOpen: (index: number) => void;
  onChange: (index: number, entry: AdvancedWorldBookEntry) => void;
  onRemove: (index: number) => void;
  /** 下面几样只有卡的编辑页有 */
  onPickGroup?: (index: number) => void;
  onSelect?: (index: number) => void;
  onDragStart?: (index: number, event: DragEvent) => void;
  /** 放到这一条的前面 */
  onDropBefore?: (index: number, event: DragEvent) => void;
  /** 对话里的世界书条目少，用按钮上下移 */
  onMove?: (index: number, step: -1 | 1) => void;
}

/** 条目可能上千条，只有改到的那一行重新渲染。 */
export const WorldBookRow = memo(function WorldBookRow({
  entry,
  index,
  open,
  selected,
  group = null,
  count = 0,
  actions,
  beside = false,
}: {
  entry: AdvancedWorldBookEntry;
  index: number;
  /** 一共几条，能上下移时才用到 */
  count?: number;
  open: boolean;
  /** 电脑上内容开在右边，这一行只是列表，能拖动 */
  beside?: boolean;
  /** null = 不在多选 */
  selected: boolean | null;
  group?: AdvancedWorldBookGroup | null;
  actions: WorldBookRowActions;
}) {
  const name = entry.name || `条目 ${index + 1}`;
  const summary = triggerSummary(entry);
  const places = POSITIONS.filter(({ value }) => entry.insertionPositions.includes(value));
  return (
    <li
      onDragOver={beside ? (event) => event.preventDefault() : undefined}
      onDrop={beside ? (event) => actions.onDropBefore?.(index, event) : undefined}
      className={cn(
        'group/row mt-2 overflow-hidden rounded-2xl border border-border/70 bg-card [contain-intrinsic-size:auto_52px] [content-visibility:auto]',
        beside && 'mt-1 rounded-xl border-transparent bg-transparent hover:bg-foreground/[0.05]',
        beside && open && 'bg-foreground/[0.1] hover:bg-foreground/[0.1]',
        !entry.enabled && !open && 'opacity-60'
      )}
    >
      <div className={cn('flex min-h-[52px] items-center gap-2 pl-3 pr-1', beside && 'pl-1')}>
        {beside && selected === null ? (
          <span
            draggable
            aria-hidden
            title="拖动排序"
            onDragStart={(event) => actions.onDragStart?.(index, event)}
            className="grid h-8 w-4 shrink-0 cursor-grab place-items-center text-muted-foreground opacity-0 group-hover/row:opacity-100"
          >
            <GripVertical className="size-4" />
          </span>
        ) : null}
        {selected === null ? null : (
          <input
            type="checkbox"
            aria-label={`选择${name}`}
            checked={selected}
            onChange={() => actions.onSelect?.(index)}
            className="size-5 shrink-0 accent-[hsl(var(--primary))] dark:[color-scheme:dark]"
          />
        )}
        <button
          type="button"
          aria-expanded={selected === null ? open : undefined}
          onClick={() =>
            selected === null ? actions.onToggleOpen(index) : actions.onSelect?.(index)
          }
          className="flex min-h-[52px] min-w-0 flex-1 items-center gap-2 text-left"
        >
          <span className="min-w-0 flex-1">
            <strong className="block truncate text-[13.5px] font-semibold">{name}</strong>
            <span
              className={cn(
                'block truncate text-[11.5px]',
                summary === '未填触发词' ? 'text-destructive' : 'text-muted-foreground'
              )}
            >
              {summary} · {places.map(({ short }) => short).join('、') || '系统'}
            </span>
          </span>
          {selected === null && !beside ? (
            <ChevronDown
              className={cn(
                'size-4 shrink-0 text-muted-foreground transition-transform',
                open && 'rotate-180'
              )}
              aria-hidden
            />
          ) : null}
        </button>
        <Toggle
          label={`启用${name}`}
          on={entry.enabled}
          onChange={(enabled) => actions.onChange(index, { ...entry, enabled })}
        />
      </div>
      {open && !beside ? (
        <EntryForm
          entry={entry}
          group={group}
          onChange={(next) => actions.onChange(index, next)}
          onPickGroup={actions.onPickGroup && (() => actions.onPickGroup?.(index))}
          onRemove={() => actions.onRemove(index)}
          move={
            actions.onMove && (
              <MoveButtons
                index={index}
                count={count}
                onMove={(step) => actions.onMove?.(index, step)}
              />
            )
          }
        />
      ) : null}
    </li>
  );
});

/** 一条的全部内容。电脑上按右边的宽度排成两列，尽量一屏看完。 */
export function EntryForm({
  entry,
  group,
  onChange,
  onPickGroup,
  onRemove,
  move,
}: {
  entry: AdvancedWorldBookEntry;
  group: AdvancedWorldBookGroup | null;
  onChange: (entry: AdvancedWorldBookEntry) => void;
  /** 不传 = 没有分组 */
  onPickGroup?: () => void;
  onRemove: () => void;
  move?: ReactNode;
}) {
  return (
    <div className="space-y-3 border-t border-border/60 px-3 pb-2 pt-2 pc:border-0 pc:p-0 roomy:grid roomy:grid-cols-2 roomy:gap-x-5 roomy:gap-y-4 roomy:space-y-0">
      <TextField
        label="名称"
        value={entry.name}
        onChange={(name) => onChange({ ...entry, name })}
      />
      {onPickGroup ? (
        <div className="flex items-center justify-between roomy:items-end roomy:pb-1">
          <span className="text-[13px] font-semibold roomy:pb-3">分组</span>
          <button type="button" onClick={onPickGroup} className="min-h-11 text-[13px] text-primary">
            {group?.name || '未分组'}
          </button>
        </div>
      ) : null}
      {entry.constant ? (
        <p className="text-xs leading-5 text-muted-foreground">
          这条在原卡里是常驻，不用触发词，每轮都生效
        </p>
      ) : (
        <TriggerFields entry={entry} onChange={onChange} />
      )}
      <ChipGroup
        label="插入位置"
        allowEmpty={false}
        options={POSITIONS}
        value={entry.insertionPositions}
        onChange={(positions) =>
          onChange({ ...entry, insertionPositions: [...positions].sort((a, b) => a - b) })
        }
      />
      <div className="grid grid-cols-3 gap-2">
        <NumberField
          label="扫描深度"
          min={0}
          max={10_000}
          value={entry.scanDepth}
          onChange={(scanDepth) => onChange({ ...entry, scanDepth })}
        />
        <NumberField
          label="触发概率 (%)"
          min={1}
          max={100}
          value={entry.probability || 100}
          onChange={(probability) => onChange({ ...entry, probability })}
        />
        <NumberField
          label="优先级"
          min={-10_000}
          max={10_000}
          value={entry.insertionOrder}
          onChange={(insertionOrder) => onChange({ ...entry, insertionOrder })}
        />
      </div>
      <div className="roomy:col-span-2 pc:[&_textarea]:min-h-[max(12rem,calc(100dvh-34rem))]">
        <TextArea
          label="内容"
          rows={6}
          placeholder="当关键词被触发时插入的内容"
          value={entry.content}
          onChange={(content) => onChange({ ...entry, content })}
        />
      </div>
      <div className="flex items-center justify-end roomy:col-span-2">
        {move}
        <DeleteText onClick={onRemove} />
      </div>
    </div>
  );
}

function MoveButtons({
  index,
  count,
  onMove,
}: {
  index: number;
  count: number;
  onMove: (step: -1 | 1) => void;
}) {
  const button = 'grid size-11 place-items-center text-muted-foreground disabled:opacity-30';
  return (
    <span className="mr-auto flex">
      <button
        type="button"
        aria-label="上移"
        disabled={index === 0}
        onClick={() => onMove(-1)}
        className={button}
      >
        <ArrowUp className="size-4" aria-hidden />
      </button>
      <button
        type="button"
        aria-label="下移"
        disabled={index === count - 1}
        onClick={() => onMove(1)}
        className={button}
      >
        <ArrowDown className="size-4" aria-hidden />
      </button>
    </span>
  );
}

function TriggerFields({
  entry,
  onChange,
}: {
  entry: AdvancedWorldBookEntry;
  onChange: (entry: AdvancedWorldBookEntry) => void;
}) {
  const trigger = readTrigger(entry);
  const save = (patch: Partial<typeof trigger>): boolean => {
    onChange(writeTrigger(entry, { ...trigger, ...patch }));
    return true;
  };
  if (trigger.expression !== null)
    return (
      <>
        <TextField
          label="表达式"
          maxLength={5_000}
          value={entry.triggerExpression}
          onChange={(triggerExpression) => onChange({ ...entry, triggerExpression })}
        />
        <AreaField entry={entry} onChange={onChange} />
      </>
    );
  return (
    <>
      <KeywordField
        label="触发词"
        note="支持正则 /…/"
        value={trigger.keys}
        onChange={(keys) => save({ keys })}
      />
      <ChipGroup
        label="多个触发词"
        options={[
          { value: 'all', label: '与' },
          { value: 'any', label: '或' },
        ]}
        value={[trigger.all ? 'all' : 'any']}
        onChange={([mode]) => save({ all: mode === 'all' })}
      />
      {entry.secondaryKeys.length && !entry.triggerExpression ? (
        <KeywordField
          label="副关键词"
          value={entry.secondaryKeys}
          onChange={(secondaryKeys) => {
            onChange({ ...entry, secondaryKeys });
            return true;
          }}
        />
      ) : null}
      <KeywordField
        label="排除词"
        note="命中则不触发"
        value={trigger.exclude}
        onChange={(exclude) => save({ exclude })}
      />
      <AreaField entry={entry} onChange={onChange} />
    </>
  );
}

/** 用户+AI、仅用户、仅AI 三选一；系统可以叠加。 */
function AreaField({
  entry,
  onChange,
}: {
  entry: AdvancedWorldBookEntry;
  onChange: (entry: AdvancedWorldBookEntry) => void;
}) {
  const areas = new Set(entry.triggerAreas.length ? entry.triggerAreas : [1]);
  const both = areas.has(1) || (areas.has(3) && areas.has(4));
  const chat = both ? 'both' : areas.has(3) ? 'user' : areas.has(4) ? 'ai' : null;
  const system = areas.has(2);
  const CHAT = { both: [3, 4], user: [3], ai: [4] };
  const save = (nextChat: keyof typeof CHAT | null, nextSystem: boolean) => {
    const triggerAreas = [...(nextSystem ? [2] : []), ...(nextChat ? CHAT[nextChat] : [])];
    if (triggerAreas.length) onChange({ ...entry, triggerAreas });
  };
  const option = (key: keyof typeof CHAT, label: string) => (
    <Chip on={chat === key} onClick={() => save(chat === key && system ? null : key, system)}>
      {label}
    </Chip>
  );
  return (
    <div role="group" aria-label="触发区域">
      <Label>触发区域</Label>
      <div className="flex flex-wrap gap-2">
        {option('both', '用户+AI')}
        {option('user', '仅用户')}
        {option('ai', '仅AI')}
        <Chip on={system} onClick={() => save(chat, !system)}>
          系统
        </Chip>
      </div>
    </div>
  );
}

function KeywordField({
  label,
  note,
  value,
  onChange,
}: {
  label: string;
  note?: string;
  value: string[];
  /** 返回 false 表示没收下，输入的字留着改 */
  onChange: (words: string[]) => boolean;
}) {
  const add = (text: string) => {
    // 正则里可能有逗号，不拆
    const words = /^\/.+\/[a-z]*$/.test(text.trim()) ? [text] : text.split(/[,，、\n]/);
    const next = [...new Set([...value, ...words.map((word) => word.trim()).filter(Boolean)])];
    return next.length === value.length || onChange(next);
  };
  return (
    <div role="group" aria-label={label}>
      <Label extra={note}>{label}</Label>
      {value.length ? (
        <div className="mb-2 flex flex-wrap gap-2">
          {value.map((word) => (
            <Chip
              key={word}
              on
              label={`删除${label} ${word}`}
              onClick={() => onChange(value.filter((item) => item !== word))}
            >
              <span className="truncate">{word}</span>
              <X className="size-3.5 shrink-0 opacity-70" aria-hidden />
            </Chip>
          ))}
        </div>
      ) : null}
      <QuickAdd label={`添加${label}`} maxLength={5_000} onAdd={add} />
    </div>
  );
}

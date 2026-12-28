'use client';

import { memo, useEffect, useMemo, useState } from 'react';
import { ArrowUp, ChevronDown } from 'lucide-react';
import {
  ADVANCED_CARD_LIMITS,
  advancedRuleBroken,
  applyAdvancedMacros,
  plainRulePattern,
  type AdvancedTextRule,
} from '@miniapp/shared';
import { Button } from '@/components/ui/button';
import { DisplayRuleRunner, displayRuleSteps } from '@/lib/advanced-chat/display-rules';
import { cn } from '@/lib/utils';
import { createUuid } from '@/lib/uuid';
import { ChipGroup, Toggle } from './choice-fields';
import {
  AddButton,
  DeleteText,
  Empty,
  Label,
  moveUp,
  Panel,
  removeAt,
  replaceAt,
  TextArea,
  TextField,
} from './fields';
import type { AdvancedEditorModel } from './use-advanced-editor';

const TARGETS = [
  { value: 'ai', label: 'AI 回复' },
  { value: 'user', label: '玩家输入' },
  { value: 'both', label: '两者' },
] as const;
const LAYERS = [
  { value: 'display', label: '显示' },
  { value: 'prompt', label: '发给模型' },
  { value: 'display_and_prompt', label: '显示并发给模型' },
  { value: 'persist', label: '改写存储' },
];
const targetOf = ({ target }: AdvancedTextRule) =>
  target.length > 1 ? 'both' : (target[0] ?? 'ai');

export function TextRules({ editor }: { editor: AdvancedEditorModel }) {
  const rules = editor.content.prompt.text_rules;
  const { update } = editor;
  const [open, setOpen] = useState<string | null>(null);
  const actions = useMemo<RuleActions>(() => {
    const change = (recipe: (list: AdvancedTextRule[]) => AdvancedTextRule[]) =>
      update((content) => ({
        ...content,
        prompt: { ...content.prompt, text_rules: recipe(content.prompt.text_rules) },
      }));
    return {
      onToggleOpen: (key) => setOpen((current) => (current === key ? null : key)),
      onChange: (index, rule) => change((list) => replaceAt(list, index, rule)),
      onUp: (index) => change((list) => moveUp(list, index)),
      onRemove: (index) => change((list) => removeAt(list, index)),
    };
  }, [update]);
  const add = () => {
    const id = createUuid();
    editor.patchPrompt({
      text_rules: [
        ...rules,
        {
          id,
          name: '',
          enabled: true,
          kind: 'replace',
          target: ['ai'],
          layer: 'display',
          pattern: '',
          replacement: '',
          dialect: '',
          flags: '',
          first_only: false,
        },
      ],
    });
    setOpen(id);
  };
  return (
    <div>
      <div className="flex items-center justify-between">
        <AddButton disabled={rules.length >= ADVANCED_CARD_LIMITS.textRules} onClick={add}>
          新建规则
        </AddButton>
        <span className="text-xs text-muted-foreground">
          {rules.length} / {ADVANCED_CARD_LIMITS.textRules}
        </span>
      </div>
      {rules.length ? (
        <ul>
          {rules.map((rule, index) => {
            // 导入的规则可能没有编号
            const key = rule.id || `#${index}`;
            return (
              <RuleRow
                key={key}
                rule={rule}
                rowKey={key}
                index={index}
                open={open === key}
                actions={actions}
              />
            );
          })}
        </ul>
      ) : (
        <Empty>还没有规则</Empty>
      )}
      <RuleBench rules={rules} title={editor.content.info.title} />
    </div>
  );
}

interface RuleActions {
  onToggleOpen: (key: string) => void;
  onChange: (index: number, rule: AdvancedTextRule) => void;
  onUp: (index: number) => void;
  onRemove: (index: number) => void;
}

const RuleRow = memo(function RuleRow({
  rule,
  rowKey,
  index,
  open,
  actions,
}: {
  rule: AdvancedTextRule;
  rowKey: string;
  index: number;
  open: boolean;
  actions: RuleActions;
}) {
  const name = rule.name || '未命名规则';
  const who = TARGETS.find(({ value }) => value === targetOf(rule))?.label;
  const layer = LAYERS.find(({ value }) => value === rule.layer)?.label ?? rule.layer;
  const broken = advancedRuleBroken(rule);
  // 映射规则在对话页只起「隐藏原文」的作用，这里原样留着，不给改
  const mapped = rule.kind === 'map';
  const where = rule.dialect === 'js' ? '浏览器执行' : '';
  const note = mapped ? '映射规则' : [who, layer, where].filter(Boolean).join(' · ');
  return (
    <li
      className={cn(
        'mt-2 overflow-hidden rounded-2xl border border-border/70 bg-card',
        !rule.enabled && !open && 'opacity-60'
      )}
    >
      <div className="flex min-h-[52px] items-center gap-1 pr-1">
        <button
          type="button"
          aria-label={`上移${name}`}
          disabled={index === 0}
          onClick={() => actions.onUp(index)}
          className="grid h-[52px] w-10 shrink-0 place-items-center text-muted-foreground disabled:opacity-30"
        >
          <ArrowUp className="size-4" aria-hidden />
        </button>
        <button
          type="button"
          aria-expanded={open}
          onClick={() => actions.onToggleOpen(rowKey)}
          className="flex min-h-[52px] min-w-0 flex-1 items-center gap-2 text-left"
        >
          <span className="min-w-0 flex-1">
            <strong className="block truncate text-[13.5px] font-semibold">{name}</strong>
            <span
              className={cn(
                'block truncate text-[11.5px]',
                broken ? 'text-destructive' : 'text-muted-foreground'
              )}
            >
              {broken ? '匹配写法有误，不会执行' : note}
            </span>
          </span>
          <ChevronDown
            className={cn(
              'size-4 shrink-0 text-muted-foreground transition-transform',
              open && 'rotate-180'
            )}
            aria-hidden
          />
        </button>
        <Toggle
          label={`启用${name}`}
          on={rule.enabled}
          onChange={(enabled) => actions.onChange(index, { ...rule, enabled })}
        />
      </div>
      {open && mapped ? (
        <div className="flex justify-end border-t border-border/60 px-3 py-1">
          <DeleteText onClick={() => actions.onRemove(index)} />
        </div>
      ) : null}
      {open && !mapped ? (
        <RuleForm
          rule={rule}
          onChange={(next) => actions.onChange(index, next)}
          onRemove={() => actions.onRemove(index)}
        />
      ) : null}
    </li>
  );
});

function RuleForm({
  rule,
  onChange,
  onRemove,
}: {
  rule: AdvancedTextRule;
  onChange: (rule: AdvancedTextRule) => void;
  onRemove: () => void;
}) {
  const layers = LAYERS.some(({ value }) => value === rule.layer)
    ? LAYERS
    : [...LAYERS, { value: rule.layer, label: rule.layer || '未设置' }];
  // 两种写法记「只替换第一处」的地方不一样
  const js = rule.dialect === 'js';
  const firstOnly = js ? !rule.flags.includes('g') : rule.first_only;
  return (
    <div className="space-y-3 border-t border-border/60 px-3 pb-2 pt-2">
      <TextField label="名称" value={rule.name} onChange={(name) => onChange({ ...rule, name })} />
      <ChipGroup
        label="作用对象"
        options={TARGETS}
        value={[targetOf(rule)]}
        onChange={([who]) =>
          onChange({
            ...rule,
            target: who === 'both' ? ['ai', 'user'] : [who === 'user' ? 'user' : 'ai'],
          })
        }
      />
      <ChipGroup
        label="作用层"
        options={layers}
        value={[rule.layer]}
        onChange={([layer = rule.layer]) =>
          onChange({
            ...rule,
            // js 写法只能用来改显示，换到别的层就改成默认写法
            ...(js && layer !== 'display' ? plainRulePattern(rule.pattern, rule.flags) : {}),
            layer,
          })
        }
      />
      <TextArea
        label="匹配"
        code
        rows={2}
        placeholder="例如 <状态>[\s\S]*?</状态>"
        value={rule.pattern}
        onChange={(pattern) => onChange({ ...rule, pattern })}
      />
      <TextArea
        label="替换为"
        code
        rows={6}
        placeholder="留空表示删除匹配到的内容"
        value={rule.replacement}
        onChange={(replacement) => onChange({ ...rule, replacement })}
      />
      <div className="flex items-center justify-between">
        <span className="flex items-center gap-1 text-[13px]">
          <Toggle
            label="只替换第一处"
            on={firstOnly}
            onChange={(on) =>
              onChange(
                js
                  ? { ...rule, flags: rule.flags.replace(/g/g, '') + (on ? '' : 'g') }
                  : { ...rule, first_only: on }
              )
            }
          />
          只替换第一处
        </span>
        <DeleteText onClick={onRemove} />
      </div>
    </div>
  );
}

/** 用和对话页同一个执行器跑，结果与玩家看到的、模型收到的一致。 */
function RuleBench({ rules, title }: { rules: AdvancedTextRule[]; title: string }) {
  const [sample, setSample] = useState('');
  const [subject, setSubject] = useState<'ai' | 'user'>('ai');
  const [result, setResult] = useState<{ display?: string; prompt?: string } | null>(null);
  const [runner] = useState(() => new DisplayRuleRunner());
  useEffect(() => () => runner.close(), [runner]);
  const run = () => {
    setResult({});
    const text = applyAdvancedMacros(sample, { title, now: new Date() });
    for (const surface of ['display', 'prompt'] as const)
      runner.run(surface, text, displayRuleSteps(rules, subject, surface), (output) =>
        setResult((current) => ({ ...current, [surface]: output }))
      );
  };
  return (
    <Panel title="测试台">
      <TextArea
        label="样本文本"
        hideLabel
        rows={4}
        placeholder="样本文本"
        value={sample}
        onChange={setSample}
      />
      <div className="mt-2 flex items-end justify-between gap-2">
        <ChipGroup
          label="当作"
          options={TARGETS.slice(0, 2) as Array<{ value: 'ai' | 'user'; label: string }>}
          value={[subject]}
          onChange={([value]) => setSubject(value ?? 'ai')}
        />
        <Button
          type="button"
          className="min-h-10 rounded-xl px-5"
          disabled={!sample.trim()}
          onClick={run}
        >
          运行
        </Button>
      </div>
      {result ? (
        <>
          <BenchOutput label="玩家看到" text={result.display} />
          <BenchOutput label="发给模型" text={result.prompt} />
        </>
      ) : null}
    </Panel>
  );
}

function BenchOutput({ label, text }: { label: string; text: string | undefined }) {
  return (
    <div className="mt-3">
      <Label>{label}</Label>
      <output
        aria-label={label}
        className="block max-h-60 overflow-y-auto whitespace-pre-wrap break-all rounded-xl border border-border bg-background px-3 py-2 font-mono text-[12.5px] leading-relaxed"
      >
        {text === undefined ? '…' : text || '（空）'}
      </output>
    </div>
  );
}

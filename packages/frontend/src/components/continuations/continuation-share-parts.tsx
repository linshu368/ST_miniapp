'use client';

import { useRef } from 'react';
import { ChevronDown, LoaderCircle, Sparkles, Upload, X } from 'lucide-react';
import {
  CONTINUATION_EXPOSED_TURN_OPTIONS,
  type ChatMessage,
  type ContinuationExposedTurns,
} from '@miniapp/shared';
import { lobbyImageUrl } from '@/components/characters/character-card';
import { cn } from '@/lib/utils';
import type { ContinuationSettingItem } from './continuation-settings';
import { markNames, NameToken, plainTurnText } from './continuation-text';

export function ShareBenefit() {
  return (
    <div className="rounded-2xl bg-gradient-to-br from-primary/15 via-rose/10 to-transparent px-4 py-3 text-center ring-1 ring-inset ring-primary/20">
      <p className="text-[12px] text-muted-foreground">他人接着玩消耗星尘</p>
      <p className="mt-0.5 flex items-baseline justify-center gap-1.5">
        <strong className="bg-gradient-to-r from-primary to-rose bg-clip-text text-[34px] font-black leading-none text-transparent">
          15<span className="text-[20px]">%</span>
        </strong>
        <em className="text-[13px] font-semibold not-italic text-foreground">奖励给你</em>
      </p>
    </div>
  );
}

export function SectionLabel({ children, optional }: { children: string; optional?: boolean }) {
  return (
    <p className="mb-2 mt-5 flex items-center gap-1.5 text-[12px] font-medium text-muted-foreground">
      {children}
      {optional ? <span className="text-[11px] text-muted-foreground/60">选填</span> : null}
    </p>
  );
}

/** 封面必须换成自己的：上传或去影像生成（和创作角色卡同一套）。 */
export function ShareCoverPicker(props: {
  baseCoverUrl: string;
  coverUrl: string | null;
  changed: boolean;
  busy: boolean;
  error: string;
  onUpload: (file: File) => void;
  onGenerate: () => void;
}) {
  const fileInput = useRef<HTMLInputElement>(null);
  const shown = props.changed ? props.coverUrl : props.baseCoverUrl;
  return (
    <div className="flex gap-3">
      <div className="relative aspect-[3/4] w-[88px] shrink-0 overflow-hidden rounded-xl bg-secondary ring-1 ring-border">
        {shown ? (
          // eslint-disable-next-line @next/next/no-img-element
          <img
            src={props.changed ? shown : lobbyImageUrl(shown)}
            alt=""
            className="size-full object-cover object-top"
          />
        ) : null}
        <span className="absolute left-1 top-1 rounded-full bg-black/55 px-1.5 py-0.5 text-[9px] text-white">
          {props.changed ? '新封面' : '原卡封面'}
        </span>
      </div>
      <div className="flex min-w-0 flex-1 flex-col justify-center gap-2">
        <p className={cn('text-[12px]', props.changed ? 'text-muted-foreground' : 'text-primary')}>
          {props.changed ? '换好了，可以再换' : '换一张自己的封面才能发布'}
        </p>
        <div className="flex gap-2">
          <input
            ref={fileInput}
            type="file"
            accept="image/png,image/jpeg,image/webp"
            className="hidden"
            onChange={(event) => {
              const file = event.target.files?.[0];
              event.target.value = '';
              if (file) props.onUpload(file);
            }}
          />
          <CoverButton
            busy={props.busy}
            onClick={() => fileInput.current?.click()}
            icon={<Upload className="size-3.5" />}
          >
            上传
          </CoverButton>
          <CoverButton
            busy={props.busy}
            onClick={props.onGenerate}
            icon={<Sparkles className="size-3.5" />}
          >
            生成
          </CoverButton>
        </div>
        {props.error ? (
          <p role="alert" className="text-[11px] text-destructive">
            {props.error}
          </p>
        ) : null}
      </div>
    </div>
  );
}

function CoverButton(props: {
  busy: boolean;
  onClick: () => void;
  icon: React.ReactNode;
  children: string;
}) {
  return (
    <button
      type="button"
      disabled={props.busy}
      onClick={props.onClick}
      className="flex min-h-9 items-center gap-1 rounded-full border border-border px-3 text-[12px] text-foreground disabled:opacity-50"
    >
      {props.busy ? <LoaderCircle className="size-3.5 animate-spin" /> : props.icon}
      {props.children}
    </button>
  );
}

export function ExposedTurnsPicker({
  value,
  onChange,
}: {
  value: ContinuationExposedTurns;
  onChange: (value: ContinuationExposedTurns) => void;
}) {
  return (
    <div className="grid grid-cols-3 gap-1 rounded-xl bg-secondary p-1" role="radiogroup">
      {CONTINUATION_EXPOSED_TURN_OPTIONS.map((option) => (
        <button
          key={option}
          type="button"
          role="radio"
          aria-checked={value === option}
          onClick={() => onChange(option)}
          className={cn(
            'min-h-9 rounded-lg text-[13px]',
            value === option
              ? 'bg-card font-semibold text-foreground shadow-sm'
              : 'text-muted-foreground'
          )}
        >
          {option} 轮
        </button>
      ))}
    </div>
  );
}

/** 当前会话最后 n 轮（每轮一问一答，删掉的不算）。 */
export function lastTurns(messages: readonly ChatMessage[], n: number) {
  const byTurn = new Map<number, { user?: string; assistant?: string }>();
  for (const message of messages) {
    if (message.turn_index <= 0 || message.deleted) continue;
    const turn = byTurn.get(message.turn_index) ?? {};
    if (message.role === 'user') turn.user = message.content;
    else if (message.role === 'assistant') turn.assistant = message.content;
    byTurn.set(message.turn_index, turn);
  }
  return [...byTurn.entries()]
    .filter(([, turn]) => turn.assistant !== undefined)
    .sort(([a], [b]) => a - b)
    .slice(-n)
    .map(([index, turn]) => ({
      index,
      user: plainTurnText(turn.user ?? ''),
      assistant: plainTurnText(turn.assistant ?? ''),
    }));
}

export function TurnBubbles({
  turns,
  render,
}: {
  turns: Array<{ index: number; user: string; assistant: string }>;
  render: (text: string) => React.ReactNode;
}) {
  return (
    <div className="space-y-2 rounded-2xl bg-secondary/50 p-3">
      {turns.map((turn) => (
        <div key={turn.index} className="space-y-1.5">
          {turn.user ? (
            <p className="ml-auto w-fit max-w-[85%] whitespace-pre-wrap break-words rounded-2xl rounded-br-md bg-primary/15 px-3 py-1.5 text-[12px] leading-5 text-foreground">
              {render(turn.user)}
            </p>
          ) : null}
          <p className="line-clamp-6 whitespace-pre-wrap break-words text-[12px] leading-5 text-foreground/80">
            {render(turn.assistant)}
          </p>
        </div>
      ))}
    </div>
  );
}

/** 分享预览：分享者的名字标成虚线，告诉 TA 这里会换成接手者的名字。 */
const USER_MARK = '\u0000';
export function SharePreview({
  turns,
  names,
  characterName,
}: {
  turns: Array<{ index: number; user: string; assistant: string }>;
  names: readonly string[];
  characterName: string;
}) {
  // 原文里的 {{user}} 和分享者的名字一样，都会换成接手者的名字。
  const render = (text: string) =>
    markNames(
      text.replace(/\{\{user\}\}/gi, USER_MARK).replace(/\{\{char\}\}/gi, characterName),
      [...names, USER_MARK],
      () => <NameToken />
    );
  return (
    <>
      <TurnBubbles turns={turns} render={render} />
      <p className="mt-1.5 text-[11px] leading-4 text-muted-foreground">
        更早的对话别人看不到，AI 记得 · 虚线处换成对方的名字
      </p>
    </>
  );
}

export function ModelRow({
  name,
  on,
  onToggle,
}: {
  name: string | null;
  on: boolean;
  onToggle: (on: boolean) => void;
}) {
  if (!name) return null;
  return (
    <div className="flex min-h-11 items-center justify-between border-b border-border/60 text-[13px]">
      <span className="text-muted-foreground">推荐模型</span>
      {on ? (
        <span className="flex items-center gap-1 text-foreground">
          {name}
          <button
            type="button"
            aria-label="不推荐模型"
            onClick={() => onToggle(false)}
            className="grid size-8 place-items-center rounded-full text-muted-foreground"
          >
            <X className="size-3.5" />
          </button>
        </span>
      ) : (
        <button type="button" onClick={() => onToggle(true)} className="min-h-9 text-primary">
          不推荐 · 加回来
        </button>
      )}
    </div>
  );
}

export function IncludeList({
  items,
  include,
  open,
  onOpen,
  onToggle,
}: {
  items: ContinuationSettingItem[];
  include: Record<string, boolean>;
  open: boolean;
  onOpen: (open: boolean) => void;
  onToggle: (key: string, on: boolean) => void;
}) {
  if (!items.length) return null;
  const count = items.filter((item) => include[item.key] !== false).length;
  const groups = [
    { id: 'card', title: '这张卡的设定' },
    { id: 'play', title: '玩法偏好' },
  ] as const;
  return (
    <>
      <button
        type="button"
        aria-expanded={open}
        onClick={() => onOpen(!open)}
        className="flex min-h-11 w-full items-center justify-between border-b border-border/60 text-[13px]"
      >
        <span className="text-muted-foreground">带上的设定</span>
        <span className="flex items-center gap-1 text-foreground">
          {count} 项
          <ChevronDown className={cn('size-4 transition-transform', open && 'rotate-180')} />
        </span>
      </button>
      {open
        ? groups.map((group) => {
            const list = items.filter((item) => item.group === group.id);
            if (!list.length) return null;
            return (
              <div key={group.id}>
                <p className="mt-3 text-[11px] text-muted-foreground/80">{group.title}</p>
                {list.map((item) => (
                  <label
                    key={item.key}
                    className="flex min-h-12 items-center gap-3 border-b border-border/40 py-1.5"
                  >
                    <span className="min-w-0 flex-1">
                      <span className="block text-[13px] text-foreground">{item.label}</span>
                      <span className="line-clamp-1 text-[11px] text-muted-foreground">
                        {item.text}
                      </span>
                    </span>
                    <input
                      type="checkbox"
                      role="switch"
                      checked={include[item.key] !== false}
                      onChange={(event) => onToggle(item.key, event.target.checked)}
                      className="peer sr-only"
                    />
                    <span
                      aria-hidden
                      className="relative h-6 w-10 shrink-0 rounded-full bg-muted transition-colors after:absolute after:left-0.5 after:top-0.5 after:size-5 after:rounded-full after:bg-white after:shadow after:transition-transform peer-checked:bg-primary peer-checked:after:translate-x-4 peer-focus-visible:ring-2 peer-focus-visible:ring-primary"
                    />
                  </label>
                ))}
              </div>
            );
          })
        : null}
    </>
  );
}

/** 模型目录里按 id 找显示名：付费档和畅聊栏目都找一遍。 */
export function findModelName(catalog: unknown, id: string | null): string | null {
  if (!id || !catalog) return null;
  const stack: unknown[] = [catalog];
  while (stack.length) {
    const node = stack.pop();
    if (Array.isArray(node)) stack.push(...node);
    else if (node && typeof node === 'object') {
      const record = node as Record<string, unknown>;
      if (record.id === id && typeof record.display_name === 'string') return record.display_name;
      stack.push(...Object.values(record));
    }
  }
  return null;
}

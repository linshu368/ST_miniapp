'use client';

import { useState } from 'react';
import { Check, ChevronDown, ChevronRight, Info } from 'lucide-react';
import {
  CARD_MOD_FIELDS,
  CARD_MOD_SCOPES,
  cardModChars,
  isSingleCardModField,
  resolveCardMods,
  type ActiveCardMod,
  type CardModActiveData,
  type CardModChoices,
  type CardModField,
  type CardModMultiField,
  type CardModSingleField,
} from '@miniapp/shared';
import { Toggle } from '@/components/advanced-editor/choice-fields';
import { EditorSheet } from '@/components/advanced-editor/editor-sheet';
import {
  useActiveCardModsQuery,
  useSaveCardModChoices,
  useSetCardModScopeMutation,
} from '@/lib/api/card-mods';
import { cn } from '@/lib/utils';
import { GroupTitle, Loaded, Nothing } from './mod-lists';
import { ModParts } from './mod-item';
import { FIELD_NAME, formatCount, modTitle, SCOPE_NAME, scopeNote } from './mod-text';
import { RadioDot } from './scope-sheet';
import { SortableRows } from './sortable-rows';
import type { ModDesk } from './use-mod-desk';

/** 这段对话里开着的 MOD，和每一项内容用谁的。 */
export function ActiveMods({
  sessionId,
  cardTitle,
  desk,
}: {
  sessionId: string;
  cardTitle: string;
  desk: ModDesk;
}) {
  const query = useActiveCardModsQuery(sessionId);
  const change = useSetCardModScopeMutation(sessionId);
  const [open, setOpen] = useState<string | null>(null);
  const [order, setOrder] = useState(false);
  return (
    <Loaded query={query}>
      {(data) => {
        if (!data.items.length) return <Nothing>还没有启用 MOD</Nothing>;
        const chars = data.items.reduce((sum, { facts }) => sum + cardModChars(facts), 0);
        return (
          <>
            {change.isError ? <Failed /> : null}
            {CARD_MOD_SCOPES.map((scope) => {
              const items = data.items.filter((item) => item.scope === scope);
              if (!items.length) return null;
              return (
                <section key={scope} aria-label={SCOPE_NAME[scope]} className="mt-5 first:mt-1">
                  <GroupTitle note={scopeNote(scope, cardTitle)}>{SCOPE_NAME[scope]}</GroupTitle>
                  {items.map((item) => (
                    <ActiveRow
                      key={item.id}
                      item={item}
                      open={open === item.id}
                      onToggle={() => setOpen((now) => (now === item.id ? null : item.id))}
                      onMove={() => desk.choose(item)}
                      onEdit={item.mine ? () => desk.edit(item) : undefined}
                      onOff={() => change.mutate({ id: item.id, scope: null })}
                    />
                  ))}
                </section>
              );
            })}
            <GroupTitle note={`共 ${formatCount(chars)} 字`}>每一项用谁的</GroupTitle>
            <FieldSources sessionId={sessionId} data={data} />
            <button
              type="button"
              onClick={() => setOrder(true)}
              className="mt-1 inline-flex min-h-11 items-center gap-1 text-[13px] text-primary"
            >
              <Info className="size-3.5" aria-hidden />
              这些内容按什么顺序发给模型
            </button>
            {order ? <OrderSheet onClose={() => setOrder(false)} /> : null}
          </>
        );
      }}
    </Loaded>
  );
}

const Failed = () => (
  <p role="alert" className="py-1.5 text-[12.5px] text-destructive">
    没存上，再试一次
  </p>
);

function ActiveRow({
  item,
  open,
  onToggle,
  onMove,
  onEdit,
  onOff,
}: {
  item: ActiveCardMod;
  open: boolean;
  onToggle: () => void;
  onMove: () => void;
  /** 自己做的才能改 */
  onEdit?: () => void;
  onOff: () => void;
}) {
  const title = modTitle(item.title);
  return (
    <article
      aria-label={title}
      className="mt-2.5 rounded-2xl border border-border bg-card py-1.5 pl-3.5 pr-2"
    >
      <div className="flex items-center gap-1">
        <button
          type="button"
          aria-expanded={open}
          onClick={onToggle}
          className="min-h-11 min-w-0 flex-1 text-left text-[15px] font-semibold [overflow-wrap:anywhere]"
        >
          {title}
        </button>
        <Toggle label={`启用 ${title}`} on onChange={onOff} />
      </div>
      <div className="-mt-1.5 flex gap-5 text-[13px] text-primary">
        {onEdit ? (
          <button type="button" onClick={onEdit} className="min-h-10">
            编辑
          </button>
        ) : null}
        <button type="button" onClick={onMove} className="min-h-10">
          换范围
        </button>
      </div>
      {open ? (
        <div className="pb-2 pr-1.5">
          <ModParts facts={item.facts} />
        </div>
      ) : null}
    </article>
  );
}

function FieldSources({ sessionId, data }: { sessionId: string; data: CardModActiveData }) {
  const save = useSaveCardModChoices(sessionId);
  const [open, setOpen] = useState<CardModField | null>(null);
  const { items, choices } = data;
  return (
    <>
      {save.isError ? <Failed /> : null}
      <div className="mt-2.5 divide-y divide-border overflow-hidden rounded-2xl border border-border bg-card">
        {CARD_MOD_FIELDS.map((field) => {
          const { sources, used } = resolveCardMods(items, choices, field);
          const expanded = open === field && sources.length > 0;
          const Arrow = expanded ? ChevronDown : ChevronRight;
          return (
            <div key={field}>
              <button
                type="button"
                disabled={!sources.length}
                aria-expanded={expanded}
                onClick={() => setOpen((now) => (now === field ? null : field))}
                className={cn(
                  'flex w-full items-center gap-2.5 px-3.5 text-left',
                  sources.length
                    ? 'min-h-[46px] text-[13.5px]'
                    : 'min-h-[38px] text-xs text-muted-foreground'
                )}
              >
                <span className="w-20 shrink-0">{FIELD_NAME[field]}</span>
                <span className={cn('min-w-0 flex-1 truncate', sources.length && 'text-primary')}>
                  {sources.length
                    ? used.map(({ title }) => modTitle(title)).join('、') || '不用'
                    : '没有'}
                </span>
                {sources.length ? <Arrow className="size-3.5 shrink-0" aria-hidden /> : null}
              </button>
              {expanded ? (
                <div className="border-t border-border bg-background px-2.5 py-1">
                  {isSingleCardModField(field) ? (
                    <PickOne
                      field={field}
                      sources={sources}
                      used={used[0]?.id ?? null}
                      onPick={(id) =>
                        save.mutate({ ...choices, pick: { ...choices.pick, [field]: id } })
                      }
                    />
                  ) : (
                    <PickMany
                      field={field}
                      sources={sources}
                      used={used.map(({ id }) => id)}
                      choices={choices}
                      onChange={save.mutate}
                    />
                  )}
                </div>
              ) : null}
            </div>
          );
        })}
      </div>
    </>
  );
}

function PickOne({
  field,
  sources,
  used,
  onPick,
}: {
  field: CardModSingleField;
  sources: ActiveCardMod[];
  used: string | null;
  onPick: (id: string) => void;
}) {
  const options = [
    ...sources.map(({ id, title }) => ({ id, name: modTitle(title) })),
    { id: 'none', name: '不用' },
  ];
  return (
    <div role="radiogroup" aria-label={FIELD_NAME[field]}>
      {options.map(({ id, name }) => {
        const on = id === (used ?? 'none');
        return (
          <button
            key={id}
            type="button"
            role="radio"
            aria-checked={on}
            onClick={() => onPick(id)}
            className="flex min-h-11 w-full items-center gap-2.5 px-1 text-left text-sm"
          >
            <RadioDot on={on} />
            <span className="min-w-0 truncate">{name}</span>
          </button>
        );
      })}
    </div>
  );
}

function PickMany({
  field,
  sources,
  used,
  choices,
  onChange,
}: {
  field: CardModMultiField;
  sources: ActiveCardMod[];
  used: string[];
  choices: CardModChoices;
  onChange: (choices: CardModChoices) => void;
}) {
  const toggle = (id: string) => {
    const skipped = choices.skip[field] ?? [];
    const next = skipped.includes(id) ? skipped.filter((one) => one !== id) : [...skipped, id];
    onChange({ ...choices, skip: { ...choices.skip, [field]: next } });
  };
  return (
    <SortableRows
      items={sources}
      nameOf={({ title }) => modTitle(title)}
      onSort={(ids) => onChange({ ...choices, order: { ...choices.order, [field]: ids } })}
    >
      {({ id, title }) => {
        const on = used.includes(id);
        return (
          <button
            type="button"
            role="checkbox"
            aria-checked={on}
            onClick={() => toggle(id)}
            className="flex min-h-11 min-w-0 flex-1 items-center gap-2.5 px-1 text-left text-sm"
          >
            <span
              aria-hidden
              className={cn(
                'grid size-5 shrink-0 place-items-center rounded-[5px] border-[1.5px] border-muted-foreground',
                on && 'border-primary bg-primary text-primary-foreground'
              )}
            >
              {on ? <Check className="size-3" strokeWidth={3} /> : null}
            </span>
            <span className="min-w-0 truncate">{modTitle(title)}</span>
          </button>
        );
      }}
    </SortableRows>
  );
}

/** 与 shared 的 assembleAdvancedPrompt 一致 */
const ORDER: ReadonlyArray<[string, string?]> = [
  ['系统提示词', '角色卡 → MOD → 本对话的设定'],
  ['对话历史'],
  ['前置提示词', '角色卡 → MOD → 本对话的设定'],
  ['你这一轮的话'],
  ['后置提示词', '角色卡 → MOD → 本对话的设定'],
];
function OrderSheet({ onClose }: { onClose: () => void }) {
  return (
    <EditorSheet title="发给模型的顺序" onClose={onClose}>
      <ol className="ml-5 list-decimal space-y-2.5 text-[13.5px] leading-relaxed">
        {ORDER.map(([name, parts]) => (
          <li key={name}>
            <strong className="font-semibold">{name}</strong>
            {parts ? <span className="block text-muted-foreground">{parts}</span> : null}
          </li>
        ))}
      </ol>
      <p className="mt-3.5 text-xs leading-relaxed text-muted-foreground">
        几个 MOD 一起开时，按 本对话 → 本作品 → 全局
        排，也可以自己拖。世界书按「插入位置」放进上面三处。CSS、背景、模型参数只能用一个。
      </p>
    </EditorSheet>
  );
}

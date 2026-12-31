'use client';

import type { ReactNode } from 'react';
import { Check, Pencil, Trash2 } from 'lucide-react';
import type { CardModFacts, CardModItem } from '@miniapp/shared';
import { cn } from '@/lib/utils';
import { formatCount, modMeta, modStateName, modTitle, SCOPE_NAME } from './mod-text';
import type { ModDesk } from './use-mod-desk';

const LINK = 'inline-flex min-h-10 items-center gap-1 text-[13px] text-primary disabled:opacity-50';

function Badge({ children, quiet }: { children: ReactNode; quiet?: boolean }) {
  return (
    <span
      className={cn(
        'max-w-full truncate rounded-full px-2 py-0.5 text-[11px] font-normal leading-4',
        quiet ? 'bg-secondary text-muted-foreground' : 'bg-primary/10 text-primary'
      )}
    >
      {children}
    </span>
  );
}

/** 会发给模型的四块各有多少字 */
export function ModParts({ facts }: { facts: CardModFacts }) {
  const book = facts.world_book_count ? `${facts.world_book_count} 条 · ` : '';
  const parts: Array<[string, string]> = [
    ['系统提示词', formatCount(facts.system_chars)],
    ['前置提示词', formatCount(facts.pre_chars)],
    ['后置提示词', formatCount(facts.post_chars)],
    ['世界书', book + formatCount(facts.world_book_chars)],
  ];
  return (
    <dl className="mt-2.5 grid grid-cols-2 gap-px overflow-hidden rounded-xl border border-border bg-border">
      {parts.map(([name, size]) => (
        <div key={name} className="bg-background px-3 py-2 text-xs">
          <dt className="text-muted-foreground">{name}</dt>
          <dd className="font-semibold">{size} 字</dd>
        </div>
      ))}
    </dl>
  );
}

export function ModCard({
  item,
  desk,
  open,
  canUse = true,
  modelName,
  onToggle,
  onTag,
}: {
  item: CardModItem;
  desk: ModDesk;
  open: boolean;
  /** 创作页里只管编辑，不放「启用」 */
  canUse?: boolean;
  /** 作者推荐的模型叫什么；没推荐或已下架是 null */
  modelName: string | null;
  onToggle: () => void;
  onTag?: (tag: string) => void;
}) {
  const { mine, facts, used_count: used, active_count: active } = item;
  const title = modTitle(item.title);
  const fits = modelName ? `适合 ${modelName}` : '';
  const usage =
    !mine && used
      ? `${formatCount(used)} 人用过 · ${Math.round((active / used) * 100)}% 还在用`
      : '';
  const notes = [usage, fits].filter(Boolean).join(' · ');
  return (
    <article
      aria-label={title}
      className="mt-2.5 rounded-2xl border border-border bg-card px-3.5 py-3"
    >
      <div className="flex items-start gap-2.5">
        <button
          type="button"
          aria-expanded={open}
          onClick={onToggle}
          className="flex min-h-9 min-w-0 flex-1 flex-wrap items-center gap-1.5 text-left"
        >
          <strong className="text-[15px] font-semibold [overflow-wrap:anywhere]">{title}</strong>
          {mine ? <Badge quiet>{modStateName(item)}</Badge> : null}
          {item.unpublished_changes ? <Badge>有改动没更新</Badge> : null}
          {item.character ? <Badge>专用 · {item.character.name}</Badge> : null}
        </button>
        {canUse ? <UseButton item={item} desk={desk} /> : null}
      </div>
      <button
        type="button"
        tabIndex={-1}
        onClick={onToggle}
        className={cn(
          'my-1 block w-full whitespace-pre-wrap text-left text-[13px] leading-[1.65] text-foreground/85 [overflow-wrap:anywhere]',
          !open && 'line-clamp-2'
        )}
      >
        {item.summary.trim() || '没有描述'}
      </button>
      <p className="text-xs leading-5 text-muted-foreground">
        {!mine && item.author_name ? `${item.author_name} · ` : ''}
        {modMeta(facts)}
      </p>
      {notes ? <p className="text-xs leading-5 text-muted-foreground">{notes}</p> : null}
      {open ? (
        <>
          {item.tags.length ? (
            <div className="mt-2.5 flex flex-wrap gap-2">
              {item.tags.map((tag) => (
                <button
                  key={tag}
                  type="button"
                  disabled={!onTag}
                  onClick={() => onTag?.(tag)}
                  className="min-h-8 rounded-full border border-border px-3 text-xs text-muted-foreground"
                >
                  {tag}
                </button>
              ))}
            </div>
          ) : null}
          <ModParts facts={facts} />
        </>
      ) : null}
      <ModActions item={item} desk={desk} open={open} />
    </article>
  );
}

function UseButton({ item, desk }: { item: CardModItem; desk: ModDesk }) {
  const scope = desk.scopeOf(item.id);
  // 草稿还没有能用的内容
  if (item.state === 'draft') return null;
  return (
    <button
      type="button"
      onClick={() => desk.choose(item)}
      className={cn(
        'flex min-h-9 min-w-16 shrink-0 items-center justify-center gap-1 rounded-full px-3 text-[13px] font-semibold',
        scope
          ? 'bg-primary/10 text-primary shadow-[inset_0_0_0_1px_hsl(var(--primary)/0.3)]'
          : 'bg-primary text-primary-foreground'
      )}
    >
      {scope ? <Check className="size-3.5" aria-hidden /> : null}
      {scope ? SCOPE_NAME[scope] : '启用'}
    </button>
  );
}

/** 自己做的不用展开就能改；删除、移出收在展开以后 */
function ModActions({ item, desk, open }: { item: CardModItem; desk: ModDesk; open: boolean }) {
  if (item.mine)
    return (
      <div className="-mb-1.5 mt-0.5 flex gap-5">
        <button type="button" className={LINK} onClick={() => desk.edit(item)}>
          <Pencil className="size-3.5" aria-hidden />
          编辑
        </button>
        {open ? (
          <button
            type="button"
            className={cn(LINK, 'text-destructive')}
            onClick={() => desk.remove(item)}
          >
            <Trash2 className="size-3.5" aria-hidden />
            删除
          </button>
        ) : null}
      </div>
    );
  if (!item.owned || !open) return null;
  return (
    <button
      type="button"
      disabled={desk.dropping === item.id}
      className={cn(LINK, 'mt-1.5 text-muted-foreground')}
      onClick={() => desk.drop(item)}
    >
      移出已拥有
    </button>
  );
}

'use client';

import { useState } from 'react';
import * as DialogPrimitive from '@radix-ui/react-dialog';
import { ChevronDown, ChevronRight, ChevronUp, X } from 'lucide-react';
import type { NotificationItem } from '@miniapp/shared';

import { formatMessageTime } from '@/lib/utils/notifications';
import { cn } from '@/lib/utils';

const CATEGORY_BADGES: Record<NotificationItem['category'], { full: string; short: string }> = {
  announcement: { full: '官方公告', short: '公告' },
  activity: { full: '活动', short: '活动' },
  system: { full: '系统通知', short: '系统' },
  interaction: { full: '通知消息', short: '通知' },
};

const FALLBACK_BADGE = { full: '通知', short: '通知' };

function categoryBadge(category: NotificationItem['category']): { full: string; short: string } {
  return CATEGORY_BADGES[category] ?? FALLBACK_BADGE;
}

function badgeClasses(scope: NotificationItem['scope']): string {
  return scope === 'personal'
    ? 'bg-[hsl(var(--rose)/0.15)] text-[hsl(var(--rose))]'
    : 'bg-accent text-primary';
}

function dotClasses(scope: NotificationItem['scope']): string {
  return scope === 'personal' ? 'bg-[hsl(var(--rose))]' : 'bg-primary';
}

function isLongNoticeBody(body: string): boolean {
  if (body.length > 110) return true;
  let breaks = 0;
  for (let i = 0; i < body.length; i += 1) {
    if (body.charCodeAt(i) === 10) {
      breaks += 1;
      if (breaks >= 3) return true;
    }
  }
  return false;
}

export interface EntryNotificationDialogProps {
  unread: NotificationItem[];
  history: NotificationItem[];
  onDismiss: () => void;
  onViewAll: () => void;
  onReadHistoryItem: (item: NotificationItem) => void;
}

export function EntryNotificationDialog({
  unread,
  history,
  onDismiss,
  onViewAll,
  onReadHistoryItem,
}: EntryNotificationDialogProps) {
  const single = unread.length === 1 ? unread[0]! : null;
  const primaryScope = single?.scope ?? unread[0]?.scope ?? 'official';

  return (
    <DialogPrimitive.Root
      open
      onOpenChange={(open) => {
        if (!open) onDismiss();
      }}
    >
      <DialogPrimitive.Portal>
        <DialogPrimitive.Overlay
          onClick={onDismiss}
          className="fixed inset-0 z-[10020] bg-black/75 data-[state=open]:animate-in data-[state=open]:fade-in-0"
        />
        <DialogPrimitive.Content
          data-entry-notification-dialog
          aria-describedby={undefined}
          onOpenAutoFocus={(event) => event.preventDefault()}
          className={cn(
            'fixed left-1/2 top-1/2 z-[10021] flex max-h-[78%] w-[calc(100%-44px)] max-w-[356px] -translate-x-1/2 -translate-y-1/2 flex-col overflow-hidden rounded-[24px]',
            'border border-border bg-card text-foreground shadow-[0_24px_60px_rgba(0,0,0,0.55)]',
            'data-[state=open]:animate-in data-[state=open]:fade-in-0 data-[state=open]:zoom-in-95'
          )}
        >
          <DialogHeader
            single={single}
            unreadCount={unread.length}
            primaryScope={primaryScope}
            onDismiss={onDismiss}
          />

          <div
            data-entry-notification-body
            className="min-h-0 max-h-60 flex-1 overflow-y-auto overscroll-contain px-4 pb-3.5"
          >
            {single ? (
              <p className="whitespace-pre-wrap break-words text-[13px] leading-relaxed text-foreground/90">
                {single.body}
              </p>
            ) : (
              <div className="space-y-2">
                {unread.map((item, index) => (
                  <UnreadNoticeCard key={item.id} item={item} isLatest={index === 0} />
                ))}
              </div>
            )}
          </div>

          {history.length > 0 ? (
            <FoldedHistorySection
              items={history}
              onViewAll={onViewAll}
              onReadHistoryItem={onReadHistoryItem}
            />
          ) : null}

          <div className="shrink-0 border-t border-border bg-card px-4 py-3">
            <button
              type="button"
              onClick={onDismiss}
              className="h-10 w-full rounded-xl bg-primary text-sm font-bold text-primary-foreground transition-opacity hover:opacity-90 active:scale-[0.99] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
            >
              知道了
            </button>
          </div>
        </DialogPrimitive.Content>
      </DialogPrimitive.Portal>
    </DialogPrimitive.Root>
  );
}

function DialogHeader({
  single,
  unreadCount,
  primaryScope,
  onDismiss,
}: {
  single: NotificationItem | null;
  unreadCount: number;
  primaryScope: NotificationItem['scope'];
  onDismiss: () => void;
}) {
  const glowClass =
    primaryScope === 'personal'
      ? 'bg-gradient-to-b from-[hsl(var(--rose)/0.14)] via-transparent to-transparent'
      : 'bg-gradient-to-b from-primary/15 via-transparent to-transparent';

  return (
    <div
      className={cn(
        'flex shrink-0 items-start justify-between gap-2.5 px-4 pb-2.5 pt-3.5',
        glowClass
      )}
    >
      <div className="min-w-0 space-y-1">
        {single ? (
          <>
            <div className="flex flex-wrap items-center gap-2">
              <span
                className={cn(
                  'inline-flex items-center gap-1.5 rounded-full px-2 py-0.5 text-xs font-semibold',
                  badgeClasses(single.scope)
                )}
              >
                <span className={cn('h-1.5 w-1.5 rounded-full', dotClasses(single.scope))} />
                最新 · {categoryBadge(single.category).full}
              </span>
              <time
                dateTime={single.published_at}
                className="text-xs tabular-nums text-muted-foreground"
              >
                {formatMessageTime(single.published_at)}
              </time>
            </div>
            <DialogPrimitive.Title className="line-clamp-2 text-[15px] font-bold leading-snug text-foreground">
              {single.title}
            </DialogPrimitive.Title>
          </>
        ) : (
          <div className="flex items-center gap-2 pt-0.5">
            <DialogPrimitive.Title className="text-[15px] font-bold tracking-tight text-foreground">
              最新公告与通知
            </DialogPrimitive.Title>
            <span className="rounded-full bg-accent px-2 py-0.5 text-xs font-semibold text-primary">
              {unreadCount} 条未读
            </span>
          </div>
        )}
      </div>

      <button
        type="button"
        onClick={onDismiss}
        aria-label="关闭"
        className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full border border-border/80 bg-secondary text-foreground/80 transition-colors hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
      >
        <X className="h-4 w-4" aria-hidden />
      </button>
    </div>
  );
}

function UnreadNoticeCard({ item, isLatest }: { item: NotificationItem; isLatest: boolean }) {
  const [expanded, setExpanded] = useState(false);
  const label = categoryBadge(item.category).full;
  const collapsible = isLongNoticeBody(item.body);

  return (
    <article className="rounded-2xl border border-border/80 bg-background/45 px-3 py-2.5">
      <div className="flex items-center justify-between gap-2">
        <span
          className={cn(
            'inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[11px] font-semibold',
            badgeClasses(item.scope)
          )}
        >
          <span className={cn('h-1.5 w-1.5 rounded-full', dotClasses(item.scope))} />
          {isLatest ? `最新 · ${label}` : label}
        </span>
        <time
          dateTime={item.published_at}
          className="text-[11px] tabular-nums text-muted-foreground"
        >
          {formatMessageTime(item.published_at)}
        </time>
      </div>
      <h3 className="mt-1.5 text-[13.5px] font-bold leading-snug text-foreground">{item.title}</h3>
      <p
        className={cn(
          'mt-1 whitespace-pre-wrap break-words text-xs leading-relaxed text-foreground/85',
          collapsible && !expanded && 'line-clamp-3'
        )}
      >
        {item.body}
      </p>
      {collapsible ? (
        <button
          type="button"
          onClick={() => setExpanded((prev) => !prev)}
          className="mt-1 inline-flex items-center gap-0.5 text-xs font-semibold text-primary"
        >
          <span>{expanded ? '收起' : '展开全文'}</span>
          {expanded ? (
            <ChevronUp className="h-3.5 w-3.5" aria-hidden />
          ) : (
            <ChevronDown className="h-3.5 w-3.5" aria-hidden />
          )}
        </button>
      ) : null}
    </article>
  );
}

function FoldedHistorySection({
  items,
  onViewAll,
  onReadHistoryItem,
}: {
  items: NotificationItem[];
  onViewAll: () => void;
  onReadHistoryItem: (item: NotificationItem) => void;
}) {
  const [expanded, setExpanded] = useState(false);
  const [activeId, setActiveId] = useState<string | null>(null);
  const [localReadIds, setLocalReadIds] = useState<Set<string>>(() => new Set());

  const toggleItem = (item: NotificationItem) => {
    const nextOpen = activeId === item.id ? null : item.id;
    setActiveId(nextOpen);
    if (nextOpen && !item.is_read && !localReadIds.has(item.id)) {
      setLocalReadIds((prev) => new Set(prev).add(item.id));
      onReadHistoryItem(item);
    }
  };

  return (
    <div className="shrink-0 border-t border-border bg-muted/45">
      <div className="flex items-center justify-between gap-2 px-4 py-2">
        <button
          type="button"
          onClick={() => setExpanded((prev) => !prev)}
          aria-expanded={expanded}
          className="flex items-center gap-1 text-xs font-medium text-muted-foreground transition-colors hover:text-foreground"
        >
          <span>往期公告与通知（{items.length}）</span>
          {expanded ? (
            <ChevronUp className="h-3.5 w-3.5" aria-hidden />
          ) : (
            <ChevronDown className="h-3.5 w-3.5" aria-hidden />
          )}
        </button>
        <button
          type="button"
          onClick={onViewAll}
          className="inline-flex items-center gap-0.5 text-xs font-medium text-primary transition-opacity hover:opacity-80"
        >
          <span>全部</span>
          <ChevronRight className="h-3.5 w-3.5" aria-hidden />
        </button>
      </div>

      {expanded ? (
        <div className="max-h-32 space-y-1.5 overflow-y-auto overscroll-contain px-3.5 pb-2.5">
          {items.map((item) => {
            const isOpen = activeId === item.id;
            const unread = !item.is_read && !localReadIds.has(item.id);
            return (
              <div
                key={item.id}
                className="rounded-xl border border-border/70 bg-card/85 transition-colors"
              >
                <button
                  type="button"
                  onClick={() => toggleItem(item)}
                  aria-expanded={isOpen}
                  className="flex w-full items-center justify-between gap-2 px-2.5 py-1.5 text-left text-xs"
                >
                  <span className="flex min-w-0 items-center gap-1.5">
                    <span
                      className={cn(
                        'shrink-0 rounded px-1.5 py-0.5 text-[11px] font-medium',
                        badgeClasses(item.scope)
                      )}
                    >
                      {categoryBadge(item.category).short}
                    </span>
                    {unread ? (
                      <span
                        aria-label="未读"
                        className="h-1.5 w-1.5 shrink-0 rounded-full bg-destructive"
                      />
                    ) : null}
                    <span className="truncate font-medium text-foreground/90">{item.title}</span>
                  </span>
                  <time
                    dateTime={item.published_at}
                    className="shrink-0 text-[11px] tabular-nums text-muted-foreground"
                  >
                    {formatMessageTime(item.published_at)}
                  </time>
                </button>
                {isOpen ? (
                  <p className="whitespace-pre-wrap break-words border-t border-border/60 px-3 py-2 text-xs leading-relaxed text-muted-foreground">
                    {item.body}
                  </p>
                ) : null}
              </div>
            );
          })}
        </div>
      ) : null}
    </div>
  );
}

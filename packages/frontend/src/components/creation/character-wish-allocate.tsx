'use client';

import {
  useAllocateCharacterWishBountyMutation,
  useCharacterWishQuery,
} from '@/lib/api/character-wishes';
import { usePageReady } from '@/lib/perf/page-ready';
import { startAction } from '@/lib/perf/action-tracker';
import { useTelegramBackButton } from '@/lib/telegram/hooks';
import { cn } from '@/lib/utils';
import { createUuid } from '@/lib/uuid';
import { CHARACTER_WISH_REVIEW_MAX_LENGTH, type CharacterWishCard } from '@miniapp/shared';
import { Clock3, LoaderCircle, Minus, PenLine, Plus } from 'lucide-react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';

import { credits, splitBounty, timeLeft } from './character-wish-bounty';
import {
  ErrorState,
  FOCUS,
  Header,
  Loading,
  PRIMARY,
  ROOT,
  SECONDARY,
  UUID,
  WishSheet,
  errorMessage,
} from './character-wishes-shared';

type Mode = 'turns' | 'even';
const evenly = (cards: CharacterWishCard[]) => cards.map((card) => ({ ...card, chat_turns: 0 }));

function useAllocation(id: string) {
  const router = useRouter();
  const validId = UUID.test(id);
  const query = useCharacterWishQuery(validId ? id : undefined);
  usePageReady('/wishes/:id/allocate', query.data !== undefined, false, !validId || query.isError);
  const mutation = useAllocateCharacterWishBountyMutation();
  // 整页一个请求号：超时后重试若上次其实已提交，服务端按成功返回，不会分两次。
  const requestId = useRef(createUuid());
  const cards = useMemo(() => query.data?.cards ?? [], [query.data]);
  const bounty = query.data?.wish.bounty ?? null;
  const total = bounty?.credits ?? 0;
  const [picks, setPicks] = useState<number[] | null>(null);
  const [mode, setMode] = useState<Mode | null>('turns');
  const [notes, setNotes] = useState<Record<string, string>>({});
  const [noteOpen, setNoteOpen] = useState<Record<string, boolean>>({});
  const [confirm, setConfirm] = useState(false);
  const detailHref = `/wishes/${id}`;
  // 默认就是"不分时自动发"的结果，直接确认也行。
  useEffect(() => {
    if (picks === null && cards.length && total) setPicks(splitBounty(total, cards));
  }, [picks, cards, total]);
  const goBack = useCallback(() => {
    if (confirm) setConfirm(false);
    else router.push(detailHref);
  }, [confirm, router, detailHref]);
  useTelegramBackButton(goBack);
  const current = picks ?? cards.map(() => 0);
  const left = total - current.reduce((a, b) => a + b, 0);
  const step = Math.max(1, Math.round(total * 0.05));
  const change = (next: number[]) => {
    setPicks(next);
    setMode(null);
  };
  const actions = {
    dec: (i: number) => change(current.map((v, k) => (k === i ? Math.max(0, v - step) : v))),
    inc: (i: number) =>
      change(current.map((v, k) => (k === i ? v + Math.min(step, Math.max(0, left)) : v))),
    allIn: (i: number) => change(current.map((_, k) => (k === i ? total : 0))),
    mode: (next: Mode) => {
      setPicks(splitBounty(total, next === 'turns' ? cards : evenly(cards)));
      setMode(next);
    },
  };
  async function submit() {
    if (mutation.isPending || left !== 0) return;
    const action = startAction('wish_allocate_submit', { route: '/wishes/:id/allocate' });
    try {
      await mutation.mutateAsync({
        id,
        input: {
          request_id: requestId.current,
          awards: cards.map((card, i) => ({ character_id: card.id, credits: current[i] ?? 0 })),
          reviews: cards
            .filter((card) => notes[card.id]?.trim())
            .map((card) => ({ character_id: card.id, text: notes[card.id]!.trim() })),
        },
      });
      action.feedback();
      router.replace(detailHref);
    } catch {
      action.fail();
      /* 确认抽屉里显示错误，可以直接重试。 */
    }
  }
  return {
    ...{ validId, query, mutation, cards, bounty, total, current, left, mode, actions },
    ...{ notes, setNotes, noteOpen, setNoteOpen, confirm, setConfirm, detailHref, submit },
  };
}
type AllocationModel = ReturnType<typeof useAllocation>;

export function CharacterWishAllocatePage({ id }: { id: string }) {
  const model = useAllocation(id);
  const { validId, query, bounty, cards, detailHref } = model;
  const ready = query.isSuccess && query.data.wish.is_mine && bounty?.status === 'allocating';
  return (
    <main className={cn(ROOT, ready && 'pb-28')}>
      <Header title="分悬赏" backHref={detailHref} />
      {!validId ? (
        <Unavailable href={detailHref} text="这条悬赏暂时看不了" />
      ) : query.isPending ? (
        <Loading />
      ) : query.isError ? (
        <ErrorState
          text={errorMessage(query.error, '暂时没能加载，稍后再试试。')}
          retry={() => void query.refetch()}
        />
      ) : !ready ? (
        <Unavailable
          href={detailHref}
          text={bounty?.status === 'settled' ? '悬赏已经发放了' : '这条悬赏现在不用分配'}
        />
      ) : cards.length ? (
        <AllocationForm model={model} />
      ) : (
        <Unavailable href={detailHref} text="回应的作品都已下架，到期会全额退回" />
      )}
      {ready ? <ConfirmSheet model={model} /> : null}
    </main>
  );
}

function Unavailable({ href, text }: { href: string; text: string }) {
  return (
    <div className="py-16 text-center">
      <p className="text-sm text-muted-foreground">{text}</p>
      <Link href={href} className={`${SECONDARY} mt-5`}>
        回到心愿
      </Link>
    </div>
  );
}

function AllocationForm({ model }: { model: AllocationModel }) {
  const { bounty, total, left, mode, actions, setConfirm } = model;
  return (
    <>
      <p className="mt-5 flex items-center gap-1.5 text-xs text-muted-foreground">
        <Clock3 className="size-3.5" aria-hidden />剩{' '}
        {timeLeft(bounty!.allocate_ends_at) ?? '不到 1 小时'} · 不分就按聊天轮数自动发
      </p>
      <div className="mt-3 flex items-center justify-between rounded-2xl border border-amber-500/25 bg-amber-500/[0.06] px-4 py-3">
        <span className="text-sm">
          悬赏 <b className="ml-1 text-lg tabular-nums">{credits(total)}</b>
        </span>
        <span
          role="status"
          className={cn('text-xs', left ? 'text-amber-700 dark:text-amber-300' : 'text-primary')}
        >
          {left ? (
            <>
              还没分 <b className="tabular-nums">{credits(left)}</b>
            </>
          ) : (
            '已分完'
          )}
        </span>
      </div>
      <div className="mt-3 grid grid-cols-2 gap-1 rounded-xl bg-muted/50 p-1" role="group">
        {(
          [
            ['turns', '按聊天轮数'],
            ['even', '平分'],
          ] as const
        ).map(([value, label]) => (
          <button
            key={value}
            type="button"
            aria-pressed={mode === value}
            onClick={() => actions.mode(value)}
            className={cn(
              'min-h-10 rounded-lg text-xs',
              FOCUS,
              mode === value ? 'bg-background font-medium shadow-sm' : 'text-muted-foreground'
            )}
          >
            {label}
          </button>
        ))}
      </div>
      <div className="mt-3 space-y-3">
        {model.cards.map((card, index) => (
          <AllocationRow key={card.id} model={model} card={card} index={index} />
        ))}
      </div>
      <div className="fixed inset-x-0 bottom-0 z-20 border-t border-border/60 bg-background/95 px-4 pb-[max(16px,env(safe-area-inset-bottom))] pt-3 backdrop-blur-md">
        <button
          type="button"
          disabled={left !== 0}
          onClick={() => setConfirm(true)}
          className={`${PRIMARY} mx-auto flex w-full max-w-lg`}
        >
          {left ? `还有 ${credits(left)} 没分` : '确认发放'}
        </button>
      </div>
    </>
  );
}

function AllocationRow({
  model,
  card,
  index,
}: {
  model: AllocationModel;
  card: CharacterWishCard;
  index: number;
}) {
  const { total, current, left, actions, notes, setNotes, noteOpen, setNoteOpen } = model;
  const value = current[index] ?? 0;
  const stepper = `grid size-10 shrink-0 place-items-center rounded-full border border-border disabled:opacity-30 ${FOCUS}`;
  return (
    <section
      aria-label={card.name}
      className="rounded-2xl border border-border/70 bg-card px-4 py-3.5"
    >
      <div className="flex items-center gap-3">
        <div className="min-w-0 flex-1">
          <p className="truncate text-sm font-medium">{card.name}</p>
          <p className="mt-0.5 text-[11px] text-muted-foreground">
            {card.chat_turns ? `你聊了 ${card.chat_turns} 轮` : '你还没聊过'}
          </p>
        </div>
        <b className="text-lg tabular-nums">{credits(value)}</b>
      </div>
      <div className="mt-3 flex items-center gap-2">
        <button
          type="button"
          aria-label={`少给「${card.name}」一点`}
          disabled={value <= 0}
          onClick={() => actions.dec(index)}
          className={stepper}
        >
          <Minus className="size-4" />
        </button>
        <div className="h-1.5 flex-1 overflow-hidden rounded-full bg-muted">
          <i
            className="block h-full rounded-full bg-amber-500/70 transition-[width]"
            style={{ width: `${total ? (value / total) * 100 : 0}%` }}
          />
        </div>
        <button
          type="button"
          aria-label={`多给「${card.name}」一点`}
          disabled={left <= 0}
          onClick={() => actions.inc(index)}
          className={stepper}
        >
          <Plus className="size-4" />
        </button>
        <button
          type="button"
          onClick={() => actions.allIn(index)}
          className={`min-h-10 shrink-0 rounded-full px-3 text-xs text-primary ${FOCUS}`}
        >
          全给它
        </button>
      </div>
      {noteOpen[card.id] || notes[card.id] ? (
        <input
          aria-label={`给「${card.name}」写一句评价`}
          value={notes[card.id] ?? ''}
          maxLength={CHARACTER_WISH_REVIEW_MAX_LENGTH}
          onChange={(event) =>
            setNotes((all) => ({ ...all, [card.id]: event.target.value.replace(/\s+/g, ' ') }))
          }
          placeholder="说一句（选填，会公开）"
          className="ph-no-capture mt-3 min-h-11 w-full rounded-xl border border-input bg-background/60 px-3 text-base outline-none placeholder:text-xs placeholder:text-muted-foreground/70 focus:border-primary/50"
          data-sentry-mask
        />
      ) : (
        <button
          type="button"
          onClick={() => setNoteOpen((all) => ({ ...all, [card.id]: true }))}
          className={`mt-2 inline-flex min-h-10 items-center gap-1 text-xs text-muted-foreground ${FOCUS}`}
        >
          <PenLine className="size-3.5" aria-hidden />
          写一句评价
        </button>
      )}
    </section>
  );
}

function ConfirmSheet({ model }: { model: AllocationModel }) {
  const { confirm, setConfirm, mutation, cards, current, submit } = model;
  return (
    <WishSheet
      open={confirm}
      onClose={mutation.isPending ? () => {} : () => setConfirm(false)}
      title="确认发放？"
      description="发放后不能修改，评价会公开在心愿和角色卡下。"
    >
      <ul className="min-h-0 divide-y divide-border/50 overflow-y-auto text-sm">
        {cards.map((card, index) => (
          <li key={card.id} className="flex items-center justify-between gap-3 py-2.5">
            <span className="truncate">{card.name}</span>
            <b className="shrink-0 tabular-nums">{credits(current[index] ?? 0)}</b>
          </li>
        ))}
      </ul>
      {mutation.isError ? (
        <p role="alert" className="mt-2 text-xs leading-5 text-destructive">
          {errorMessage(mutation.error, '暂时没有成功，请再试一次。')}
        </p>
      ) : null}
      <div className="mt-4 grid shrink-0 grid-cols-2 gap-3">
        <button
          type="button"
          disabled={mutation.isPending}
          onClick={() => setConfirm(false)}
          className={SECONDARY}
        >
          再看看
        </button>
        <button
          type="button"
          disabled={mutation.isPending}
          onClick={() => void submit()}
          className={PRIMARY}
        >
          {mutation.isPending ? <LoaderCircle className="size-4 animate-spin" /> : null}
          确认发放
        </button>
      </div>
    </WishSheet>
  );
}

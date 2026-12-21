'use client';

import { cn } from '@/lib/utils';
import {
  type CharacterWish,
  type CharacterWishBounty,
  type CharacterWishCard,
} from '@miniapp/shared';
import { Clock3, Sparkles } from 'lucide-react';
import Link from 'next/link';

import { FOCUS, PRIMARY, WishSheet } from './character-wishes-shared';

const CREDITS = new Intl.NumberFormat('en-US', { maximumFractionDigits: 0 });
export const credits = (value: number) => CREDITS.format(Math.round(value));

const DAY = 86_400_000;
const HOUR = 3_600_000;
const SHANGHAI = 'Asia/Shanghai';
const DATE = new Intl.DateTimeFormat('zh-CN', {
  timeZone: SHANGHAI,
  month: '2-digit',
  day: '2-digit',
});
const TIME = new Intl.DateTimeFormat('zh-CN', {
  timeZone: SHANGHAI,
  hour: '2-digit',
  minute: '2-digit',
  hour12: false,
});
/** 北京时间 "12-21"。 */
export const shortDate = (iso: string) => DATE.format(new Date(iso)).replace('/', '-');
/** 北京时间 "12-18 20:00"。 */
export const shortDateTime = (iso: string) => `${shortDate(iso)} ${TIME.format(new Date(iso))}`;

/** "3 天" / "5 小时" / "不到 1 小时"；已过返回 null。 */
export function timeLeft(iso: string, now = Date.now()): string | null {
  const left = Date.parse(iso) - now;
  if (!(left > 0)) return null;
  if (left >= DAY) return `${Math.ceil(left / DAY)} 天`;
  if (left >= HOUR) return `${Math.floor(left / HOUR)} 小时`;
  return '不到 1 小时';
}

/** 征集中且没到期，才算"悬赏中"（与心愿墙筛选同一口径）。 */
export function isBountyOpen(bounty: CharacterWishBounty | null, now = Date.now()) {
  return bounty?.status === 'collecting' && Date.parse(bounty.collect_ends_at) > now;
}

/**
 * 与数据库 features.wish_bounty_auto_split 同一算法：按轮数最大余额法取整、恰好分完；
 * 都没聊过就平分。余数先给小数部分大的，并列给先回应的。分配页的默认值就是"不分时自动发"的结果。
 */
export function splitBounty(
  total: number,
  cards: Pick<CharacterWishCard, 'id' | 'chat_turns' | 'responded_at'>[]
): number[] {
  if (!cards.length) return [];
  const turns = cards.map((card) => Math.max(0, card.chat_turns ?? 0));
  const sum = turns.reduce((a, b) => a + b, 0);
  const exact = turns.map((t) => (sum > 0 ? (total * t) / sum : total / cards.length));
  const result = exact.map(Math.floor);
  const order = cards
    .map((card, index) => ({ index, card, fraction: exact[index]! - result[index]! }))
    .sort(
      (a, b) =>
        b.fraction - a.fraction ||
        Date.parse(a.card.responded_at) - Date.parse(b.card.responded_at) ||
        (a.card.id < b.card.id ? -1 : a.card.id > b.card.id ? 1 : 0)
    );
  let remainder = total - result.reduce((a, b) => a + b, 0);
  for (const { index } of order) {
    if (remainder <= 0) break;
    result[index]! += 1;
    remainder -= 1;
  }
  return result;
}

const CHIP = 'inline-flex shrink-0 items-center gap-1 rounded-full px-2.5 py-1 text-[11px]';
const GOLD = 'bg-amber-500/12 text-amber-700 dark:text-amber-300';
const MUTED = 'bg-muted/70 text-muted-foreground';

/** 心愿墙卡片右上角的悬赏标签。 */
export function BountyChip({ wish }: { wish: CharacterWish }) {
  const bounty = wish.bounty!;
  const amount = `✦ ${credits(bounty.credits)}`;
  if (isBountyOpen(bounty))
    return (
      <span className={cn(CHIP, GOLD, 'font-medium tabular-nums')}>
        {amount}
        <span className="font-normal opacity-75">· 剩 {timeLeft(bounty.collect_ends_at)}</span>
      </span>
    );
  if (wish.is_mine && bounty.status === 'allocating')
    return <span className={cn(CHIP, 'bg-primary/12 font-medium text-primary')}>待你分配</span>;
  const label =
    bounty.status === 'collecting'
      ? `${amount} 征集结束`
      : bounty.status === 'allocating'
        ? `${amount} 分配中`
        : bounty.status === 'settled'
          ? `${amount} 已发放`
          : wish.is_mine
            ? '已退回'
            : '已结束';
  return <span className={cn(CHIP, MUTED, 'tabular-nums')}>{label}</span>;
}

function statusPill(wish: CharacterWish, bounty: CharacterWishBounty) {
  if (bounty.status === 'collecting') {
    const left = timeLeft(bounty.collect_ends_at);
    return left ? `征集中 · 剩 ${left}` : '征集已结束';
  }
  if (bounty.status === 'allocating')
    return wish.is_mine
      ? `待你分配 · 剩 ${timeLeft(bounty.allocate_ends_at) ?? '不到 1 小时'}`
      : '许愿人分配中';
  return bounty.status === 'settled' ? '已发放' : '已结束';
}

function footText(wish: CharacterWish, bounty: CharacterWishBounty, cards: CharacterWishCard[]) {
  if (bounty.status === 'refunded')
    return wish.is_mine ? `${credits(bounty.credits)} 星尘已全额退回` : '这次没有作品回应';
  if (bounty.status === 'collecting' && isBountyOpen(bounty))
    return `${shortDateTime(bounty.collect_ends_at)} 截止 · ${shortDate(bounty.allocate_ends_at)} 前分完`;
  if (bounty.status !== 'settled')
    return `征集已结束 · ${shortDate(bounty.allocate_ends_at)} 前分完`;
  const got = cards.filter((card) => (card.award_credits ?? 0) > 0).length;
  if (bounty.settle_source === 'single') return '只有一张作品回应，已全部发给它';
  return bounty.settle_source === 'auto'
    ? `已按聊天轮数发给 ${got} 张作品`
    : `许愿人已发给 ${got} 张作品`;
}

/** 心愿正文下方的悬赏条：只放金额、剩几天、几号前分完，细则在 "?" 里。 */
export function BountyPanel({
  wish,
  cards,
  onRules,
}: {
  wish: CharacterWish;
  cards: CharacterWishCard[];
  onRules: () => void;
}) {
  const bounty = wish.bounty!;
  const ended = bounty.status === 'refunded';
  const todo = wish.is_mine && bounty.status === 'allocating';
  return (
    <section
      aria-label="星尘悬赏"
      className={cn(
        'mt-5 rounded-2xl border px-4 py-3.5',
        ended ? 'border-border/70 bg-muted/30' : 'border-amber-500/25 bg-amber-500/[0.06]'
      )}
    >
      <div className="flex items-center justify-between gap-3">
        <div className={cn('flex items-baseline gap-1.5', ended && 'opacity-60')}>
          <span className="text-amber-600 dark:text-amber-300">✦</span>
          <b className="text-2xl font-semibold tabular-nums">{credits(bounty.credits)}</b>
          <span className="text-xs text-muted-foreground">星尘悬赏</span>
        </div>
        <span
          className={cn(
            'inline-flex items-center gap-1 rounded-full px-2.5 py-1 text-[11px]',
            todo ? 'bg-primary/12 font-medium text-primary' : MUTED
          )}
        >
          {bounty.status === 'collecting' || todo ? (
            <Clock3 className="size-3" aria-hidden />
          ) : null}
          {statusPill(wish, bounty)}
        </span>
      </div>
      <div className="mt-2 flex min-h-8 items-center justify-between gap-3 text-xs text-muted-foreground">
        <span>{footText(wish, bounty, cards)}</span>
        {ended ? null : (
          <button
            type="button"
            onClick={onRules}
            aria-label="悬赏怎么分"
            className={`-mr-1.5 grid size-8 shrink-0 place-items-center rounded-full border border-border text-xs ${FOCUS}`}
          >
            ?
          </button>
        )}
      </div>
      {todo ? (
        <>
          <Link href={`/wishes/${wish.id}/allocate`} className={`${PRIMARY} mt-3 w-full`}>
            去分悬赏
          </Link>
          <p className="mt-2 text-center text-[11px] text-muted-foreground">
            {shortDateTime(bounty.allocate_ends_at)} 前不分，按你和每张卡聊的轮数自动发
          </p>
        </>
      ) : null}
    </section>
  );
}

/** "?" 里的细则。viewer 是许愿人（或正在发布）时用"你"，其他人看到"许愿人"。 */
export function BountyRulesSheet({
  open,
  onClose,
  owner,
  amount,
}: {
  open: boolean;
  onClose: () => void;
  owner: boolean;
  amount: number;
}) {
  const who = owner ? '你' : '许愿人';
  const example = splitBounty(amount, [
    { id: 'a', chat_turns: 46, responded_at: '2026-01-01T00:00:00Z' },
    { id: 'b', chat_turns: 12, responded_at: '2026-01-02T00:00:00Z' },
    { id: 'c', chat_turns: 0, responded_at: '2026-01-03T00:00:00Z' },
  ]);
  const rules = [
    <>
      {who}先付悬赏，征集 <b>7 天</b>。没人回应，全额退回。
    </>,
    <>悬赏全部由{who}分给回应的作品，可以全给一张。</>,
    <>
      征集结束 <b>3 天</b>内不分，按{who}和每张卡聊的轮数分；都没聊过就平分。
    </>,
    <>只收心愿发出后新发布的作品，每位作者算一张。</>,
    <>有作品回应后不能撤回。分的时候可以给每张卡写一句评价，会公开。</>,
  ];
  return (
    <WishSheet open={open} onClose={onClose} title="悬赏怎么分" description="">
      <ol className="min-h-0 space-y-3 overflow-y-auto pb-2 text-[13px] leading-6 text-foreground/85">
        {rules.map((rule, index) => (
          <li key={index} className="flex gap-3">
            <span className="mt-0.5 grid size-5 shrink-0 place-items-center rounded-full bg-muted text-[11px] text-muted-foreground">
              {index + 1}
            </span>
            <span>{rule}</span>
          </li>
        ))}
        <li className="rounded-xl bg-muted/50 px-3 py-2.5 text-xs leading-6 text-muted-foreground">
          比如悬赏 <b className="text-foreground">{credits(amount)}</b>，3 张作品回应，{who}
          分别聊了 46、12、0 轮。到期没分，就按{' '}
          <b className="text-foreground">{example.map(credits).join(' / ')}</b> 发。
        </li>
      </ol>
    </WishSheet>
  );
}

/** 回应过这条悬赏的作者看到的进度，代替"以此创作"。 */
export function CreatorBountyNote({
  bounty,
  card,
}: {
  bounty: CharacterWishBounty;
  card: CharacterWishCard;
}) {
  const award = card.award_credits ?? 0;
  const [title, text] =
    bounty.status === 'settled'
      ? award > 0
        ? ['悬赏已到账', '已计入创作收益。']
        : ['这次没有分到悬赏', '作品照常在大厅展示，玩家聊天的分成照拿。']
      : bounty.status === 'allocating' || !isBountyOpen(bounty)
        ? ['许愿人分配中', `最晚 ${shortDateTime(bounty.allocate_ends_at)} 分完。`]
        : [
            `你已用「${card.name}」回应`,
            `${shortDate(bounty.collect_ends_at)} 截止，许愿人 ${shortDate(bounty.allocate_ends_at)} 前分完。`,
          ];
  const gold = bounty.status === 'settled' && award > 0;
  return (
    <section
      aria-label="我的回应"
      className={cn(
        'mt-4 rounded-2xl border px-4 py-4',
        gold ? 'border-amber-500/30 bg-amber-500/[0.07]' : 'border-border/70 bg-card'
      )}
    >
      <div className="flex items-center gap-2">
        <Sparkles className="size-4 text-primary/80" aria-hidden />
        <h2 className="text-sm font-medium">{title}</h2>
      </div>
      {gold ? (
        <p className="mt-2 text-2xl font-semibold tabular-nums text-amber-700 dark:text-amber-300">
          +{credits(award)} ✦
        </p>
      ) : null}
      <p className="mt-2 text-xs leading-6 text-muted-foreground">{text}</p>
    </section>
  );
}

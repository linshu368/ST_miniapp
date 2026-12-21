'use client';

import { useMemoryDraft } from '@/hooks/use-memory-draft';
import { useCreateCharacterWishMutation } from '@/lib/api/character-wishes';
import { useWalletBalanceQuery } from '@/lib/api/payment';
import { isInsufficientCreditsError, rechargePath } from '@/lib/recharge-redirect';
import { cn } from '@/lib/utils';
import { useUserProfileStore } from '@/stores/user-profile-store';
import {
  CHARACTER_WISH_BOUNTY_TIERS,
  CHARACTER_WISH_MAX_LENGTH,
  CreateCharacterWishSchema,
  type CreateCharacterWish,
} from '@miniapp/shared';
import { LoaderCircle } from 'lucide-react';
import { useRouter } from 'next/navigation';
import { useRef, useState } from 'react';

import { createUuid } from '@/lib/uuid';
import { BountyRulesSheet, credits } from './character-wish-bounty';
import { FOCUS, PRIMARY, WishSheet, errorMessage } from './character-wishes-shared';

type Tier = CreateCharacterWish['bounty_credits'];

export function WishComposer({
  open,
  onClose,
  onCreated,
}: {
  open: boolean;
  onClose: () => void;
  onCreated: (id: string) => void;
}) {
  const router = useRouter();
  const draft = useMemoryDraft('character-wish');
  const [error, setError] = useState('');
  const [tier, setTier] = useState<Tier>(0);
  const [anonymous, setAnonymous] = useState(true);
  const [rules, setRules] = useState(false);
  const nickname = useUserProfileStore((state) => state.displayName);
  const wallet = useWalletBalanceQuery();
  const balance = wallet.data?.main_credits;
  const short = tier > 0 && balance !== undefined && balance < tier;
  const mutation = useCreateCharacterWishMutation();
  const request = useRef<CreateCharacterWish>();
  const recharge = () =>
    router.push(rechargePath({ returnTo: '/wishes?compose=1', requiredCredits: tier }));
  async function submit() {
    if (mutation.isPending) return;
    if (short) return recharge();
    if (!draft.value.trim()) return;
    request.current = nextRequest(request.current, draft.value.trim(), tier, anonymous);
    const parsed = CreateCharacterWishSchema.safeParse(request.current);
    if (!parsed.success) {
      setError('心愿最多 500 字，请稍微精简一下。');
      return;
    }
    const submitted = draft.value;
    setError('');
    try {
      const result = await mutation.mutateAsync(parsed.data);
      draft.clearIfUnchanged(submitted);
      request.current = undefined;
      setTier(0);
      onCreated(result.wish.id);
    } catch (failure) {
      if (isInsufficientCreditsError(failure)) return recharge();
      setError(errorMessage(failure, '没能提交，内容已保留，请重试。'));
    }
  }
  return (
    <WishSheet
      open={open}
      onClose={mutation.isPending ? () => {} : onClose}
      title="许个愿"
      description="你想遇见什么样的角色，或经历怎样的故事？"
    >
      <div className="min-h-0 overflow-y-auto overscroll-contain">
        <label htmlFor="wish-body" className="sr-only">
          你想玩什么样的角色
        </label>
        <textarea
          id="wish-body"
          value={draft.value}
          onChange={(event) => draft.setValue(event.target.value)}
          maxLength={CHARACTER_WISH_MAX_LENGTH}
          disabled={mutation.isPending}
          rows={5}
          placeholder="比如：想和一个反差御姐做瑟瑟的事情。"
          className="ph-no-capture block w-full resize-none rounded-2xl border border-input bg-background/60 px-4 py-3 text-base leading-7 outline-none placeholder:text-[13px] placeholder:text-muted-foreground/70 focus:border-primary/50"
          data-sentry-mask
        />
        <div className="mt-2 text-right text-[11px] tabular-nums text-muted-foreground">
          {draft.value.length} / {CHARACTER_WISH_MAX_LENGTH}
        </div>
        <BountyTierPicker
          tier={tier}
          balance={balance}
          disabled={mutation.isPending}
          onChange={setTier}
          onRules={() => setRules(true)}
        />
        <AnonymousSwitch
          anonymous={anonymous}
          nickname={nickname}
          disabled={mutation.isPending}
          onChange={setAnonymous}
        />
      </div>
      {error ? (
        <p role="alert" className="mt-2 shrink-0 text-xs leading-5 text-destructive">
          {error}
        </p>
      ) : null}
      <button
        type="button"
        disabled={(!draft.value.trim() && !short) || mutation.isPending}
        onClick={() => void submit()}
        className={`${PRIMARY} mt-3 w-full shrink-0`}
      >
        {mutation.isPending ? (
          <>
            <LoaderCircle className="size-4 animate-spin" />
            正在提交…
          </>
        ) : (
          submitLabel(tier, short)
        )}
      </button>
      <BountyRulesSheet open={rules} onClose={() => setRules(false)} owner amount={tier} />
    </WishSheet>
  );
}

/** 同一份内容（正文、档位、署名都不变）沿用上次的 id，重试不会重复扣悬赏。 */
function nextRequest(
  current: CreateCharacterWish | undefined,
  body: string,
  tier: Tier,
  anonymous: boolean
): CreateCharacterWish {
  if (
    current &&
    current.body === body &&
    current.bounty_credits === tier &&
    current.anonymous === anonymous
  )
    return current;
  return { id: createUuid(), body, visibility: 'public', bounty_credits: tier, anonymous };
}

function submitLabel(tier: Tier, short: boolean) {
  if (short) return '余额不足，去充值';
  return tier ? `支付 ${credits(tier)} 星尘并发布` : '提交心愿';
}

function BountyTierPicker({
  tier,
  balance,
  disabled,
  onChange,
  onRules,
}: {
  tier: Tier;
  balance: number | undefined;
  disabled: boolean;
  onChange: (tier: Tier) => void;
  onRules: () => void;
}) {
  return (
    <>
      <div className="mt-3 flex items-baseline justify-between text-xs">
        <span className="font-medium text-foreground/85">星尘悬赏</span>
        {balance !== undefined ? (
          <span className="tabular-nums text-muted-foreground">余额 {credits(balance)}</span>
        ) : null}
      </div>
      <div role="radiogroup" aria-label="星尘悬赏" className="mt-2 grid grid-cols-4 gap-2">
        {CHARACTER_WISH_BOUNTY_TIERS.map((value) => (
          <button
            key={value}
            type="button"
            role="radio"
            aria-checked={tier === value}
            disabled={disabled}
            onClick={() => onChange(value)}
            className={cn(
              'min-h-12 rounded-xl border text-sm tabular-nums transition-colors',
              FOCUS,
              tier === value
                ? 'border-amber-500/50 bg-amber-500/10 font-semibold text-amber-700 dark:text-amber-300'
                : 'border-border text-foreground/80'
            )}
          >
            {value ? credits(value) : '免费'}
          </button>
        ))}
      </div>
      <div className="flex min-h-11 items-center justify-between gap-3 text-xs text-muted-foreground">
        {tier ? (
          <>
            <span>7 天征集，没人回应全额退回</span>
            <button
              type="button"
              aria-label="悬赏怎么分"
              onClick={onRules}
              className={`grid size-8 shrink-0 place-items-center rounded-full border border-border ${FOCUS}`}
            >
              ?
            </button>
          </>
        ) : null}
      </div>
    </>
  );
}

function AnonymousSwitch({
  anonymous,
  nickname,
  disabled,
  onChange,
}: {
  anonymous: boolean;
  nickname: string;
  disabled: boolean;
  onChange: (anonymous: boolean) => void;
}) {
  return (
    <div className="flex items-center justify-between gap-3 rounded-xl bg-muted/40 px-3.5 py-2.5">
      <span className="min-w-0">
        <span className="block text-sm">匿名发布</span>
        <span className="mt-0.5 block truncate text-[11px] text-muted-foreground">
          {anonymous ? '不展示昵称和头像' : `以「${nickname}」署名公开`}
        </span>
      </span>
      <button
        type="button"
        role="switch"
        aria-checked={anonymous}
        aria-label="匿名发布"
        disabled={disabled}
        onClick={() => onChange(!anonymous)}
        className={cn(
          'relative h-7 w-12 shrink-0 rounded-full transition-colors',
          FOCUS,
          anonymous ? 'bg-primary' : 'bg-muted-foreground/30'
        )}
      >
        <span
          className={cn(
            'absolute top-0.5 size-6 rounded-full bg-white shadow transition-transform',
            anonymous ? 'translate-x-[22px]' : 'translate-x-0.5'
          )}
        />
      </button>
    </div>
  );
}

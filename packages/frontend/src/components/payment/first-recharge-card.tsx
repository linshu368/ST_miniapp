'use client';

import type { FirstRechargeOffer } from '@miniapp/shared';
import { Check, Clock, Sparkles } from 'lucide-react';

import { cn } from '@/lib/utils';
import { formatNumber, formatYuanShort, savingsCents, totalCredits } from '@/lib/utils/payment';

function formatRemainingWindow(expiresAt: string): string | null {
  const remainingMs = Date.parse(expiresAt) - Date.now();
  if (!Number.isFinite(remainingMs) || remainingMs <= 0) return null;
  const hours = Math.ceil(remainingMs / (60 * 60_000));
  if (hours < 24) return `仅剩 ${hours} 小时`;
  const days = Math.ceil(remainingMs / (24 * 60 * 60_000));
  return `剩余 ${days} 天`;
}

export function FirstRechargeCard({
  offer,
  selected,
  selectedColor,
  disabled,
  onSelect,
}: {
  offer: FirstRechargeOffer;
  selected: boolean;
  selectedColor: string;
  disabled?: boolean;
  onSelect: (planId: string) => void;
}) {
  const { plan } = offer;
  const savings = savingsCents(plan);
  const remaining = formatRemainingWindow(offer.expires_at);

  return (
    <button
      type="button"
      role="radio"
      aria-checked={selected}
      disabled={disabled}
      onClick={() => onSelect(plan.id)}
      className={cn(
        'relative col-span-full flex w-full flex-col rounded-[20px] border p-4 text-left transition-[background-color,border-color,transform] active:scale-[0.99] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring dark:focus-visible:ring-[#d7bfa1] disabled:opacity-60 motion-reduce:transition-none',
        selected
          ? 'bg-[linear-gradient(135deg,rgba(215,180,128,0.16),rgba(215,180,128,0.05))]'
          : 'border-primary/30 dark:border-[#d7bd96]/30 bg-[linear-gradient(135deg,rgba(215,180,128,0.09),rgba(36,33,36,0.92))] hover:border-primary/50'
      )}
      style={
        selected
          ? {
              borderColor: selectedColor,
              boxShadow: `inset 0 0 0 0.5px ${selectedColor}, 0 8px 24px rgba(215, 180, 128, 0.14)`,
            }
          : undefined
      }
    >
      <div className="flex w-full items-center justify-between gap-2">
        <span className="inline-flex items-center gap-1 rounded-full border border-primary/30 dark:border-[#e6c795]/35 bg-primary/15 dark:bg-[#3a2f24] px-2.5 py-0.5 text-[11px] font-medium text-primary dark:text-[#f0d3a2]">
          <Sparkles className="size-3" aria-hidden />
          {plan.badge_text ?? '新人首充 · 限购 1 次'}
        </span>
        <span className="flex items-center gap-2">
          {remaining ? (
            <span className="inline-flex items-center gap-1 text-[11px] tabular-nums text-muted-foreground dark:text-[#cbb9a4]">
              <Clock className="size-3" aria-hidden />
              {remaining}
            </span>
          ) : null}
          <span
            aria-hidden
            className={cn(
              'grid size-4 shrink-0 place-items-center rounded-full border',
              selected ? 'text-[#211c18]' : 'border-border dark:border-white/25'
            )}
            style={
              selected ? { backgroundColor: selectedColor, borderColor: selectedColor } : undefined
            }
          >
            {selected ? <Check className="size-3" /> : null}
          </span>
        </span>
      </div>

      <div className="mt-3 flex items-end justify-between gap-3">
        <div className="min-w-0">
          <div className="flex items-baseline gap-1.5">
            <span className="text-[32px] font-semibold leading-none tabular-nums tracking-[-0.04em] text-foreground dark:text-[#f8f0e4]">
              {formatNumber(totalCredits(plan))}
            </span>
            <span className="text-xs text-muted-foreground dark:text-[#c7b9b2]">星尘</span>
          </div>
          {plan.bonus_credits > 0 ? (
            <p className="mt-1.5 text-[12px] font-medium text-primary dark:text-[#e8c794]">
              含首充加赠 {formatNumber(plan.bonus_credits)} 星尘 · 旗舰模型可用
            </p>
          ) : null}
        </div>

        <div className="shrink-0 text-right">
          <div className="flex items-baseline justify-end gap-1.5">
            <span className="text-[22px] font-semibold leading-none tabular-nums text-foreground dark:text-[#f6eee3]">
              ¥{formatYuanShort(plan.price_cents)}
            </span>
            {savings > 0 && plan.original_price_cents !== null ? (
              <span className="text-[11px] tabular-nums text-muted-foreground dark:text-[#9c9191] line-through">
                ¥{formatYuanShort(plan.original_price_cents)}
              </span>
            ) : null}
          </div>
          {savings > 0 ? (
            <p className="mt-1 text-[11px] font-medium tabular-nums text-primary dark:text-[#e8c794]">
              立省 ¥{formatYuanShort(savings)}
            </p>
          ) : null}
        </div>
      </div>
    </button>
  );
}

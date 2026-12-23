'use client';

import { Sheet, SheetContent, SheetDescription, SheetTitle } from '@/components/ui/sheet';
import { useFeature } from '@/lib/policy/use-feature';

/** 「创作权益」说明：他人使用 40%、自己用 6 折，开了续章再加一条分享续章 15%。 */
export function CreationBenefitsSheet({
  open,
  onOpenChange,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
}) {
  const continuations = useFeature('chat.continuation_share').enabled;
  return (
    <Sheet open={open} onOpenChange={onOpenChange}>
      <SheetContent
        side="bottom"
        className="mx-auto max-w-lg rounded-t-3xl border-border bg-popover px-6 pb-[calc(1.5rem+env(safe-area-inset-bottom))] pt-7"
      >
        <SheetTitle className="text-lg text-foreground">角色创作权益</SheetTitle>
        <SheetDescription className="mt-2 text-xs leading-6 text-muted-foreground">
          属于角色创作者的{continuations ? '三' : '两'}项回报
        </SheetDescription>
        <div className="my-6 space-y-5">
          <section>
            <h3 className="text-sm font-medium text-primary">他人使用，获得 40% 星尘奖励</h3>
            <p className="mt-2 text-[13px] leading-7 text-muted-foreground">
              其他玩家使用你的角色卡并消耗星尘，你可获得该次实际消耗的 40% 作为星尘奖励。
            </p>
            <p className="mt-2 rounded-xl bg-secondary dark:bg-white/[0.035] px-3 py-2 text-xs leading-6 text-foreground/80">
              例如：他人消耗 100 星尘，你获得 40 星尘。
            </p>
          </section>
          <section className="border-t border-border/60 pt-5">
            <h3 className="text-sm font-medium text-primary">自己用公开的角色 6 折</h3>
            <p className="mt-2 text-[13px] leading-7 text-muted-foreground">
              自己创作并公开的角色卡，自己用它聊天全部模型 6 折；私密卡不享受。与 VIP
              优惠取更低价格，不叠加。
            </p>
          </section>
          {continuations ? (
            <section className="border-t border-border/60 pt-5">
              <h3 className="text-sm font-medium text-primary">分享续章，获得 15% 星尘奖励</h3>
              <p className="mt-2 text-[13px] leading-7 text-muted-foreground">
                别人接着玩你的续章消耗的星尘，15% 奖励给你；和角色聊满 40 轮就能分享。
              </p>
            </section>
          ) : null}
        </div>
        <button
          type="button"
          onClick={() => onOpenChange(false)}
          className="min-h-12 w-full rounded-xl border border-border bg-primary/10 text-sm text-primary"
        >
          知道了
        </button>
      </SheetContent>
    </Sheet>
  );
}

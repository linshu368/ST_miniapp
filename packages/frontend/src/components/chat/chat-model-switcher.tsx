'use client';

import { useEffect, useRef, useState } from 'react';
import { useRouter } from 'next/navigation';
import { Check, ChevronDown, Sparkles } from 'lucide-react';
import type { GetModelCatalogData, PublicModelCatalogTier } from '@miniapp/shared';

import { Button } from '@/components/ui/button';
import { ApiClientError } from '@/lib/api/client';
import { useModelCatalogQuery, useSelectModelMutation } from '@/lib/api/models';
import { redirectToRecharge } from '@/lib/recharge-redirect';
import { feedbackAfterPaint, startAction } from '@/lib/perf/action-tracker';
import { cn } from '@/lib/utils';
import { freeZoneClosedHint, freeZoneLimitHint, selectedFreeZoneModel } from '@/lib/free-zone';
import {
  billingFailureAction,
  formatTierVipNote,
  modelSwitchFeedback,
  publishedDiscountRate,
  formatDiscountLabel,
} from '@/lib/vip/presentation';

import { ChatFreeZoneSection } from './chat-free-zone-section';
import { ModelVendorIcon } from './model-vendor-icon';

function toggled(set: ReadonlySet<string>, key: string): Set<string> {
  const next = new Set(set);
  if (!next.delete(key)) next.add(key);
  return next;
}

function modelSelectErrorMessage(err: unknown): string {
  if (err instanceof ApiClientError && err.status >= 500) return '切换模型失败，请稍后重试';
  if (err instanceof ApiClientError && err.status === 409 && err.message) return err.message;
  return '这个模型暂时用不了';
}

/**
 * 切换生成模型。版式照搬原版的 ModelTierSwitcher：当前引擎条、可折叠档位、
 * 限量免费标、完整换行的档位说明。数据全部来自运营平台下发的模型目录。
 *
 * 走 POST /api/v1/models/select 而不是 PATCH /api/v1/generation-config——
 * 后者只收三个 pref_* 字段，模型字段会被 400 掉；而且 select 那条路由带着
 * 「切到付费模型前先查余额」的闸门，绕过去就等于把闸门拆了。
 */
export function ChatModelSwitcher({
  characterId,
  returnTo,
  onSwitched,
  generating = false,
  recommendedId,
}: {
  characterId?: string;
  returnTo: string;
  /** 切换成功后通知外层收起面板 */
  onSwitched?: () => void;
  generating?: boolean;
  /** 高级卡作者推荐的模型，只标出来 */
  recommendedId?: string;
}) {
  const router = useRouter();
  // This component mounts inside the opened panel: explicit intent bypasses entry deferral.
  const { data, isPending, isFetching, isError, refetch } = useModelCatalogQuery({ characterId });
  const [collapsed, setCollapsed] = useState<Set<string>>(new Set());

  const selectedId = data?.selected_model_id ?? '';
  const allModels = data?.catalog.tiers.flatMap((tier) => tier.models) ?? [];
  // 畅聊免费模型不在付费三档里，选中时单独取名字和样式。
  const freeSelected = selectedFreeZoneModel(data);
  const selectedModel = freeSelected
    ? null
    : (allModels.find((model) => model.id === selectedId) ??
      allModels.find((model) => model.id === data?.catalog.default_model_id));
  const selectedTier = data?.catalog.tiers.find((tier) =>
    tier.models.some((model) => model.id === selectedModel?.id)
  );

  const { error, setError, feedback, setFeedback, handleSelect } = useModelSelectAction({
    data,
    selectedId,
    characterId,
    generating,
    returnTo,
    onSwitched,
  });

  if (isPending && !data) {
    return (
      <div className="space-y-3">
        {[0, 1, 2].map((key) => (
          <div key={key} className="h-20 animate-pulse rounded-2xl bg-card" />
        ))}
      </div>
    );
  }

  if (isError && !data) {
    return (
      <div className="space-y-2 py-4 text-center text-[13px]">
        <p role="alert" className="text-muted-foreground">
          模型加载失败，原模型仍可用于对话
        </p>
        <Button variant="outline" disabled={isFetching} onClick={() => void refetch()}>
          重新加载
        </Button>
      </div>
    );
  }

  if (!data || data.catalog.tiers.length === 0) {
    return <p className="py-8 text-center text-[13px] text-muted-foreground">暂时没有可用模型</p>;
  }

  const discountLabel = formatDiscountLabel(
    publishedDiscountRate(data.catalog.tiers) ?? Number.NaN
  );
  const freeZone = data.free_zone ?? null;

  const activeModel = freeSelected ?? selectedModel ?? null;

  return (
    <div className="space-y-4">
      <CurrentEngineCard
        activeModel={activeModel}
        freeSelected={Boolean(freeSelected)}
        tierColor={selectedTier?.color}
        isFetching={isFetching}
        showDiscount={Boolean(
          data.vip_status?.active || selectedTier?.discount_source === 'creator'
        )}
        discountSource={selectedTier?.discount_source ?? null}
        discountLabel={discountLabel}
      />

      {error ? (
        <div className="rounded-xl border border-destructive/30 bg-destructive/10 px-3 py-2 text-[12px] text-destructive">
          <p>{error}</p>
        </div>
      ) : null}

      {feedback ? (
        <p className="rounded-xl border border-primary/20 bg-primary/10 px-3 py-2 text-[12px] text-primary">
          {feedback}
        </p>
      ) : null}

      <div className="space-y-3">
        {freeZone ? (
          <ChatFreeZoneSection
            zone={freeZone}
            tiers={data.catalog.tiers}
            selectedId={selectedId}
            onSelect={(modelId) => void handleSelect(modelId)}
            onClosedTap={() => {
              setError(null);
              setFeedback(freeZoneClosedHint(freeZone));
            }}
            onLimitTap={(model) => {
              setError(null);
              setFeedback(freeZoneLimitHint(model));
            }}
            onUpgrade={() => router.push(`/vip?returnTo=${encodeURIComponent(returnTo)}`)}
          />
        ) : null}
        {data.catalog.tiers.map((tier) => (
          <TierSection
            key={tier.key}
            tier={tier}
            collapsed={collapsed.has(tier.key)}
            selectedId={selectedId}
            recommendedId={recommendedId}
            vipActive={data.vip_status?.active === true}
            onToggle={() => setCollapsed((current) => toggled(current, tier.key))}
            onSelect={(modelId) => void handleSelect(modelId)}
          />
        ))}
      </div>
    </div>
  );
}

/**
 * 点模型：勾和顶栏在 mutation 的 onMutate 里已经换好，这里只管提示、收起面板和失败去向。
 * 卸载时不清 latestSelectRef：面板点完就收起，保存失败要去开通/充值时仍得能跳过去。
 */
function useModelSelectAction({
  data,
  selectedId,
  characterId,
  generating,
  returnTo,
  onSwitched,
}: {
  data: GetModelCatalogData | undefined;
  selectedId: string;
  characterId?: string;
  generating: boolean;
  returnTo: string;
  onSwitched?: () => void;
}) {
  const router = useRouter();
  const selectModel = useSelectModelMutation(characterId);
  const [error, setError] = useState<string | null>(null);
  const [feedback, setFeedback] = useState<string | null>(null);
  const closeTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const latestSelectRef = useRef<string | null>(null);
  useEffect(
    () => () => {
      if (closeTimerRef.current) clearTimeout(closeTimerRef.current);
    },
    []
  );

  const handleSelect = async (modelId: string) => {
    if (modelId === selectedId) {
      onSwitched?.();
      return;
    }
    // 没开 VIP 点了要 VIP 的档：目录已经标好，直接去开通，不用等服务端拒绝。
    if (
      data?.catalog.tiers.some((tier) => tier.locked && tier.models.some((m) => m.id === modelId))
    ) {
      router.push('/vip');
      return;
    }
    if (closeTimerRef.current) clearTimeout(closeTimerRef.current);
    latestSelectRef.current = modelId;
    // 停一下让用户看清勾动了再收起，保存在后台。
    setError(null);
    setFeedback(modelSwitchFeedback(generating));
    if (onSwitched) closeTimerRef.current = setTimeout(onSwitched, generating ? 1600 : 250);
    const switchAction = startAction('chat_model_switch', { route: '/chat/:id' });
    try {
      await selectModel.mutateAsync({ model_id: modelId });
      feedbackAfterPaint(switchAction);
    } catch (err) {
      switchAction.fail();
      if (latestSelectRef.current !== modelId) return;
      if (closeTimerRef.current) clearTimeout(closeTimerRef.current);
      setFeedback(null);
      const code = err instanceof ApiClientError ? err.code : undefined;
      const action = billingFailureAction(code);
      if (action.type === 'vip') {
        router.push('/vip');
        return;
      }
      if (action.type === 'recharge') {
        redirectToRecharge(router, { returnTo });
        return;
      }
      setError(modelSelectErrorMessage(err));
    }
  };

  return { error, setError, feedback, setFeedback, handleSelect };
}

function CurrentEngineCard({
  activeModel,
  freeSelected,
  tierColor,
  isFetching,
  showDiscount,
  discountSource,
  discountLabel,
}: {
  activeModel: { id: string; display_name: string } | null;
  freeSelected: boolean;
  tierColor: string | undefined;
  isFetching: boolean;
  showDiscount: boolean;
  discountSource: 'vip' | 'creator' | null;
  discountLabel: string | null;
}) {
  return (
    <div className="model-current-shimmer relative overflow-hidden rounded-2xl border border-primary/20 bg-primary/5 px-4 py-3.5">
      <div className="relative z-10 flex items-center gap-3">
        <span
          className="model-tier-pulse size-3 shrink-0 rounded-full"
          style={{
            backgroundColor: freeSelected
              ? 'hsl(var(--free-zone))'
              : (tierColor ?? 'hsl(var(--primary))'),
          }}
        />
        <div className="min-w-0 flex-1">
          <p className="text-[10px] uppercase tracking-[0.18em] text-muted-foreground">当前引擎</p>
          <p className="flex min-w-0 items-center gap-1.5 text-[15px] font-semibold text-foreground">
            {activeModel ? (
              <ModelVendorIcon modelId={activeModel.id} displayName={activeModel.display_name} />
            ) : null}
            <span className="truncate">{activeModel?.display_name ?? '等待选择'}</span>
          </p>
        </div>
        {isFetching ? (
          <span className="shrink-0 text-[10px] text-muted-foreground">同步中</span>
        ) : null}
        {!isFetching && freeSelected ? (
          <span className="shrink-0 rounded-full border border-free-zone/45 bg-free-zone/10 px-2.5 py-1 text-[10px] font-bold text-free-zone">
            畅聊 · 0 星尘
          </span>
        ) : null}
        {!isFetching && !freeSelected && showDiscount && discountLabel ? (
          <span className="shrink-0 rounded-full border border-success/40 bg-success/10 px-2.5 py-1 text-[10px] font-bold text-success">
            {discountSource === 'creator' ? '自用' : 'VIP'} · {discountLabel}
          </span>
        ) : null}
      </div>
    </div>
  );
}

function TierSection({
  tier,
  collapsed,
  selectedId,
  recommendedId,
  vipActive,
  onToggle,
  onSelect,
}: {
  tier: PublicModelCatalogTier;
  collapsed: boolean;
  selectedId: string;
  recommendedId?: string;
  vipActive: boolean;
  onToggle: () => void;
  onSelect: (modelId: string) => void;
}) {
  const vipNote = vipActive || tier.discount_source === 'creator' ? formatTierVipNote(tier) : null;

  return (
    <section className="overflow-hidden rounded-2xl border border-border bg-card">
      <button type="button" onClick={onToggle} className="flex w-full items-center gap-2 px-4 py-3">
        {/* 档位说明整段换行，不截断：这行写的是每轮消耗多少星尘，截掉后半句等于没说 */}
        <span className="flex min-w-0 flex-1 items-start gap-2.5">
          <span
            className="mt-0.5 shrink-0 whitespace-nowrap rounded-full px-2.5 py-1 text-[11px] font-semibold text-[#090b12]"
            style={{ backgroundColor: tier.color }}
          >
            {tier.label}
          </span>
          <span className="min-w-0 flex-1 text-left text-[11px] font-medium leading-snug">
            <span className="block text-foreground/80">{tier.cost_hint}</span>
            {vipNote ? <span className="mt-1 block text-success">{vipNote}</span> : null}
          </span>
        </span>
        <ChevronDown
          className={cn(
            'size-4 shrink-0 text-muted-foreground transition-transform motion-reduce:transition-none',
            collapsed && '-rotate-90'
          )}
          aria-hidden
        />
      </button>

      {collapsed ? null : (
        <div className="divide-y divide-border border-t border-border">
          {tier.models.map((model) => {
            const active = model.id === selectedId;
            return (
              <button
                key={model.id}
                type="button"
                onClick={() => onSelect(model.id)}
                aria-pressed={active}
                className={cn(
                  'flex w-full items-center gap-3 px-4 py-3.5 text-left transition-colors motion-reduce:transition-none',
                  active ? 'bg-primary/10' : 'hover:bg-secondary'
                )}
              >
                <span
                  className={cn(
                    'flex size-5 shrink-0 items-center justify-center rounded-full border transition-transform',
                    active ? 'scale-110 border-transparent bg-primary' : 'border-border'
                  )}
                >
                  {active ? (
                    <Check className="size-3.5 text-primary-foreground" aria-hidden />
                  ) : null}
                </span>
                <span className="min-w-0 flex-1">
                  <span className="flex min-w-0 items-center gap-2">
                    <span className="flex min-w-0 items-center gap-1.5">
                      <ModelVendorIcon modelId={model.id} displayName={model.display_name} />
                      <span className="truncate text-[15px] font-medium text-foreground">
                        {model.display_name}
                      </span>
                    </span>
                    {model.id === recommendedId ? (
                      <span className="shrink-0 rounded-full bg-primary/10 px-2 py-0.5 text-[10px] font-semibold text-primary">
                        作者推荐
                      </span>
                    ) : null}
                  </span>
                  {model.tagline ? (
                    <span className="mt-1 line-clamp-2 block text-[11px] leading-snug text-muted-foreground">
                      {model.tagline}
                    </span>
                  ) : null}
                </span>
                {active ? <Sparkles className="size-4 shrink-0 text-primary" aria-hidden /> : null}
              </button>
            );
          })}
        </div>
      )}
    </section>
  );
}

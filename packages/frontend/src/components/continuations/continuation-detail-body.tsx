'use client';

import { useMemo, useState } from 'react';
import { ChevronDown, ChevronRight, MessagesSquare } from 'lucide-react';
import {
  StatusBarTemplateDraftSchema,
  type ContinuationDetail,
  type MemoryBarState,
} from '@miniapp/shared';
import { lobbyImageUrl } from '@/components/characters/character-cover-image';
import { MemoryTimeline } from '@/components/status-bar/memory-timeline';
import { StatusView } from '@/components/status-bar/status-view';
import { useModelCatalogQuery } from '@/lib/api/models';
import { useIsGuest } from '@/lib/auth/session';
import { cn } from '@/lib/utils';
import { useUserProfileStore } from '@/stores/user-profile-store';
import { useContinuationSettingItems, type ContinuationSettingItem } from './continuation-settings';
import { TurnBubbles, findModelName } from './continuation-share-parts';
import { fillNames, plainTurnText } from './continuation-text';

const STATUS_LABEL = { withdrawn: '已撤回 · 别人看不到了', taken_down: '已下架' } as const;

function fillMemory(state: MemoryBarState, fill: (text: string) => string): MemoryBarState {
  return {
    ...state,
    summary: fill(state.summary),
    records: state.records.map((record) => ({ ...record, text: fill(record.text) })),
    milestones: state.milestones.map((m) => ({ ...m, text: fill(m.text) })),
  };
}

/**
 * 续章详情的介绍页：基于哪张卡 → 简介 → 记忆 → 状态 → 收起的最后几轮 → 带的设定 → 推荐模型。
 * 原文里的 {{user}} 换成当前玩家的名字（接手后聊天里也是这个名字）。
 */
export function ContinuationDetailBody({
  name,
  description,
  detail,
  onOpenCharacter,
}: {
  name: string;
  description: string;
  detail: ContinuationDetail;
  onOpenCharacter: (id: string) => void;
}) {
  const storyName = useUserProfileStore((state) => state.storyName);
  const guest = useIsGuest();
  const [turnsOpen, setTurnsOpen] = useState(false);
  const settingItems = useContinuationSettingItems(detail.settings);
  const catalog = useModelCatalogQuery({ enabled: Boolean(detail.recommended_model_id) && !guest });
  const modelName = findModelName(catalog.data, detail.recommended_model_id);
  const base = detail.base_character;
  const fill = useMemo(() => (text: string) => fillNames(text, storyName, name), [storyName, name]);
  const memory = useMemo(
    () => (detail.memory_bar ? fillMemory(detail.memory_bar, fill) : null),
    [detail.memory_bar, fill]
  );
  const statusTemplate = useMemo(() => {
    const parsed = StatusBarTemplateDraftSchema.safeParse(detail.settings.card.status_bar_detail);
    return parsed.success ? parsed.data : null;
  }, [detail.settings.card.status_bar_detail]);
  const turns = detail.turns.map((turn) => ({
    index: turn.turn_index,
    user: plainTurnText(turn.user_input),
    assistant: plainTurnText(turn.assistant_reply),
  }));

  return (
    <>
      {detail.status !== 'public' ? (
        <p className="mb-3 rounded-xl bg-secondary px-3 py-2 text-center text-[12px] text-muted-foreground">
          {STATUS_LABEL[detail.status]}
        </p>
      ) : null}
      <button
        type="button"
        disabled={!base.available}
        onClick={() => onOpenCharacter(base.id)}
        className="mb-3 inline-flex min-h-8 max-w-full items-center gap-1.5 rounded-full bg-secondary py-1 pl-1 pr-2.5 text-[12px] text-muted-foreground disabled:pr-3"
      >
        {base.avatar_url ? (
          // eslint-disable-next-line @next/next/no-img-element
          <img
            src={lobbyImageUrl(base.avatar_url)}
            alt=""
            className="size-6 shrink-0 rounded-full object-cover object-top"
          />
        ) : null}
        <span className="truncate">
          基于 <b className="font-semibold text-foreground">{base.name}</b> · 第{' '}
          {detail.story_turns} 轮
        </span>
        {base.available ? <ChevronRight className="size-3.5 shrink-0" /> : null}
      </button>
      {description.trim() ? (
        <p className="whitespace-pre-wrap break-words text-[13px] leading-6 text-foreground/85">
          {fill(description)}
        </p>
      ) : null}

      {memory ? <MemoryTimeline memory={{ state: memory, request: null }} /> : null}
      {detail.status_text ? (
        <section className="mt-5">
          <h3 className="mb-2 text-[15px] font-bold">状态</h3>
          <StatusView text={fill(detail.status_text)} template={statusTemplate} />
        </section>
      ) : null}

      <button
        type="button"
        aria-expanded={turnsOpen}
        onClick={() => setTurnsOpen((value) => !value)}
        className="mt-5 flex min-h-11 w-full items-center justify-between border-t border-border/60 text-[12.5px] text-muted-foreground"
      >
        <span className="flex items-center gap-1.5">
          <MessagesSquare className="size-4" />
          最后 {detail.exposed_turns} 轮对话
        </span>
        <ChevronDown className={cn('size-4 transition-transform', turnsOpen && 'rotate-180')} />
      </button>
      {turnsOpen ? <TurnBubbles turns={turns} render={fill} /> : null}

      <SettingChips items={settingItems} fill={fill} />
      {modelName ? (
        <div className="mt-4 flex min-h-11 items-center justify-between border-t border-border/60 text-[12.5px]">
          <span className="text-muted-foreground">推荐模型</span>
          <span className="text-foreground">{modelName}</span>
        </div>
      ) : null}
    </>
  );
}

/** 带了哪些设定：点一个展开看原文，再点收起。 */
function SettingChips({
  items,
  fill,
}: {
  items: ContinuationSettingItem[];
  fill: (text: string) => string;
}) {
  const [openSetting, setOpenSetting] = useState<string | null>(null);
  if (!items.length) return null;
  const opened = items.find((item) => item.key === openSetting);
  return (
    <section className="mt-4">
      <h3 className="mb-2 text-[11px] font-medium text-muted-foreground">带了这些设定</h3>
      <div className="flex flex-wrap gap-1.5">
        {items.map((item) => (
          <button
            key={item.key}
            type="button"
            aria-expanded={openSetting === item.key}
            onClick={() => setOpenSetting(openSetting === item.key ? null : item.key)}
            className={cn(
              'min-h-8 rounded-full px-3 text-[12px] ring-1 ring-inset',
              openSetting === item.key
                ? 'bg-primary/10 text-primary ring-primary/40'
                : 'bg-secondary text-foreground/80 ring-border/60'
            )}
          >
            {item.label}
          </button>
        ))}
      </div>
      {opened ? (
        <p className="mt-2 whitespace-pre-wrap break-words rounded-xl bg-secondary/60 px-3 py-2 text-[12px] leading-5 text-foreground/75">
          {fill(opened.text)}
        </p>
      ) : null}
    </section>
  );
}

'use client';

import { useEffect, useMemo, useState } from 'react';
import {
  STORY_NAME_MAX_LENGTH,
  type PublicNarrativePersons,
  type UserGenerationConfig,
} from '@miniapp/shared';

import { usePatchGenerationConfigMutation } from '@/lib/api/generation-config';
import { getTelegramDefaultDisplayName } from '@/lib/telegram/user';
import { cn } from '@/lib/utils';

interface ChatNarrativePersonPickerProps {
  persons: PublicNarrativePersons;
  config: UserGenerationConfig;
}

/** 与服务端 normalizeStoryName 同口径：折叠空白、去首尾。 */
function cleanName(value: string): string {
  return value.replace(/\s+/g, ' ').trim();
}

/**
 * 回复偏好里的「人称」与「名字」。人称可以都不选：再点一下已选中的那项即取消。
 * 名字全局生效，留空时故事里用 TG 名（占位里显示出来，用户知道现在被叫什么）。
 */
export function ChatNarrativePersonPicker({ persons, config }: ChatNarrativePersonPickerProps) {
  const patch = usePatchGenerationConfigMutation({ shouldOptimisticallyUpdate: () => true });
  const [pendingId, setPendingId] = useState<string | null | undefined>(undefined);
  const [failed, setFailed] = useState(false);
  const [name, setName] = useState(config.pref_story_name ?? '');
  const [nameDirty, setNameDirty] = useState(false);
  const telegramName = useMemo(() => getTelegramDefaultDisplayName(), []);
  const activeId = pendingId !== undefined ? pendingId : (config.pref_narrative_person ?? null);

  useEffect(() => {
    if (!nameDirty) setName(config.pref_story_name ?? '');
  }, [config.pref_story_name, nameDirty]);

  const save = async (request: Parameters<typeof patch.mutateAsync>[0]) => {
    setFailed(false);
    try {
      await patch.mutateAsync(request);
    } catch {
      setFailed(true);
    }
  };

  const choose = (id: string) => {
    if (pendingId !== undefined) return;
    const next = activeId === id ? null : id;
    setPendingId(next);
    void save({ pref_narrative_person: next }).finally(() => setPendingId(undefined));
  };

  const commitName = () => {
    const next = cleanName(name);
    setNameDirty(false);
    setName(next);
    if (next === (config.pref_story_name ?? '')) return;
    void save({ pref_story_name: next || null });
  };

  if (persons.options.length === 0) return null;

  return (
    <section aria-label="人称" className="py-3 first:pt-1">
      <div className="grid grid-cols-2 gap-3">
        <div className="min-w-0">
          <h3 className="mb-2 min-h-[22px] text-[13px] font-semibold leading-[22px] text-foreground">
            人称
          </h3>
          <PersonSeg
            options={persons.options}
            activeId={activeId}
            pending={pendingId !== undefined}
            onChoose={choose}
          />
        </div>
        <label className="block min-w-0">
          <span className="mb-2 flex min-h-[22px] items-center gap-2">
            <span className="text-[13px] font-semibold text-foreground">名字</span>
            <span className="rounded-full bg-primary/10 px-2 py-px text-[10px] font-medium text-primary">
              所有角色
            </span>
          </span>
          <input
            type="text"
            value={name}
            maxLength={STORY_NAME_MAX_LENGTH}
            placeholder={telegramName}
            aria-label="名字"
            enterKeyHint="done"
            autoComplete="off"
            onChange={(event) => {
              setNameDirty(true);
              setName(event.target.value);
            }}
            onBlur={commitName}
            onKeyDown={(event) => {
              // 回车即完成：失焦触发保存，同时收起键盘。
              if (event.key === 'Enter') {
                event.preventDefault();
                event.currentTarget.blur();
              }
            }}
            className="h-[38px] w-full min-w-0 rounded-[10px] border border-transparent bg-foreground/[0.065] px-3 text-[13px] text-foreground placeholder:text-muted-foreground focus-visible:border-primary/55 focus-visible:outline-none"
          />
        </label>
      </div>
      {failed ? (
        <p className="mt-1.5 text-[10px] text-destructive" role="alert">
          未保存，请重试
        </p>
      ) : null}
    </section>
  );
}

/** 分段选择，可都不选；滑块用 transform 移动。 */
function PersonSeg({
  options,
  activeId,
  pending,
  onChoose,
}: {
  options: PublicNarrativePersons['options'];
  activeId: string | null;
  pending: boolean;
  onChoose: (id: string) => void;
}) {
  const index = options.findIndex((option) => option.id === activeId);
  // 都不选时滑块原地淡出；再选时从原处出发，不会先从第一项滑过来
  const [shownIndex, setShownIndex] = useState(Math.max(index, 0));
  if (index >= 0 && index !== shownIndex) setShownIndex(index);
  return (
    <div
      className="relative grid rounded-[11px] bg-foreground/[0.065] p-[3px]"
      style={{ gridTemplateColumns: `repeat(${options.length}, minmax(0, 1fr))` }}
    >
      <span
        aria-hidden
        className="absolute bottom-[3px] left-[3px] top-[3px] rounded-lg bg-card shadow-[0_1px_3px_hsl(0_0%_0%/0.14),inset_0_0_0_1px_hsl(var(--primary)/0.5)] transition-[transform,opacity] duration-200 motion-reduce:transition-none dark:bg-primary/[0.17] dark:shadow-[inset_0_0_0_1px_hsl(var(--primary)/0.5)]"
        style={{
          width: `calc((100% - 6px) / ${options.length})`,
          opacity: index < 0 ? 0 : 1,
          transform: `translateX(${shownIndex * 100}%)`,
        }}
      />
      {options.map((option) => {
        const active = option.id === activeId;
        return (
          <button
            key={option.id}
            type="button"
            aria-pressed={active}
            aria-busy={pending && active}
            disabled={pending}
            onClick={() => onChoose(option.id)}
            className={cn(
              'relative z-10 h-8 min-w-0 truncate rounded-lg px-1 text-xs focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary/50 disabled:cursor-wait',
              active ? 'font-semibold text-primary' : 'font-medium text-muted-foreground'
            )}
          >
            {option.ui_label}
          </button>
        );
      })}
    </div>
  );
}

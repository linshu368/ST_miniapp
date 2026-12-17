'use client';

import { useMemo, useState } from 'react';
import {
  STORY_NAME_MAX_LENGTH,
  type PublicNarrativePersons,
  type UserGenerationConfig,
} from '@miniapp/shared';

import { useCoalescedKeyedSave } from '@/hooks/use-coalesced-preference-save';
import type { DebouncedPreferenceDraft } from '@/hooks/use-debounced-preference-draft';
import { usePatchGenerationConfigMutation } from '@/lib/api/generation-config';
import { getTelegramDefaultDisplayName } from '@/lib/telegram/user';
import { cn } from '@/lib/utils';

interface ChatNarrativePersonPickerProps {
  persons: PublicNarrativePersons;
  config: UserGenerationConfig;
  storyNameDraft: DebouncedPreferenceDraft;
}

/**
 * 回复偏好里的「人称」与「名字」。人称可以都不选：再点一下已选中的那项即取消。
 * 名字草稿常驻在父层 hook 中，收起抽屉不丢失，留空时故事里用 TG 名。
 */
export function ChatNarrativePersonPicker({
  persons,
  config,
  storyNameDraft,
}: ChatNarrativePersonPickerProps) {
  const patch = usePatchGenerationConfigMutation({ shouldOptimisticallyUpdate: () => true });
  const telegramName = useMemo(() => getTelegramDefaultDisplayName(), []);

  const personSaver = useCoalescedKeyedSave<'person', string | null>({
    onSave: async (_key, next) => {
      try {
        await patch.mutateAsync({ pref_narrative_person: next });
        return true;
      } catch {
        return false;
      }
    },
  });

  const activeId = personSaver.hasOptimistic('person')
    ? (personSaver.optimistic.person ?? null)
    : (config.pref_narrative_person ?? null);

  const choose = (id: string) => {
    const next = activeId === id ? null : id;
    personSaver.save('person', next);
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
            pending={Boolean(personSaver.pending.person)}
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
            value={storyNameDraft.value}
            maxLength={STORY_NAME_MAX_LENGTH}
            placeholder={telegramName}
            aria-label="名字"
            enterKeyHint="done"
            autoComplete="off"
            onChange={(event) => storyNameDraft.onChange(event.target.value)}
            onBlur={storyNameDraft.onBlur}
            onCompositionStart={storyNameDraft.onCompositionStart}
            onCompositionEnd={storyNameDraft.onCompositionEnd}
            onKeyDown={(event) => {
              if (event.key === 'Enter') {
                event.preventDefault();
                event.currentTarget.blur();
              }
            }}
            className="h-[38px] w-full min-w-0 rounded-[10px] border border-transparent bg-foreground/[0.065] px-3 text-[13px] text-foreground placeholder:text-muted-foreground focus-visible:border-primary/55 focus-visible:outline-none"
          />
        </label>
      </div>
      {personSaver.failed.person || storyNameDraft.failed ? (
        <p className="mt-1.5 text-[10px] text-destructive" role="alert">
          未保存，请重试
        </p>
      ) : null}
    </section>
  );
}

/** 分段选择，可都不选；滑块用 transform 移动，点击即时切换不锁按钮。 */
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
            onClick={() => onChoose(option.id)}
            className={cn(
              'relative z-10 h-8 min-w-0 truncate rounded-lg px-1 text-xs focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary/50',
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

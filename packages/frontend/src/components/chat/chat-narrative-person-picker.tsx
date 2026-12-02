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
    <section aria-label="人称" className="pb-3">
      <h3 className="mb-2 text-[11px] font-semibold text-foreground">人称</h3>
      <div
        className="grid gap-1.5"
        style={{ gridTemplateColumns: `repeat(${persons.options.length}, minmax(0, 1fr))` }}
      >
        {persons.options.map((option) => {
          const active = option.id === activeId;
          return (
            <button
              key={option.id}
              type="button"
              aria-pressed={active}
              aria-busy={pendingId !== undefined && active}
              disabled={pendingId !== undefined}
              onClick={() => choose(option.id)}
              className={cn(
                'min-h-9 min-w-0 break-words rounded-lg border px-1.5 py-2 text-[11px] font-medium transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary/50 disabled:cursor-wait',
                active
                  ? 'border-primary/35 bg-primary/10 text-primary'
                  : 'border-border bg-secondary/35 text-muted-foreground hover:bg-secondary'
              )}
            >
              {option.ui_label}
            </button>
          );
        })}
      </div>
      <label className="mt-2.5 flex min-w-0 items-center gap-2">
        <span className="shrink-0 text-[11px] font-semibold text-foreground">名字</span>
        <input
          type="text"
          value={name}
          maxLength={STORY_NAME_MAX_LENGTH}
          placeholder={telegramName}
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
          className="h-9 min-w-0 flex-1 rounded-lg border border-transparent bg-secondary/60 px-3 text-[13px] text-foreground placeholder:text-muted-foreground focus-visible:border-primary/50 focus-visible:outline-none"
        />
        <span className="shrink-0 rounded-full bg-primary/10 px-2 py-px text-[10px] font-medium text-primary">
          所有角色
        </span>
      </label>
      {failed ? (
        <p className="mt-1.5 text-[10px] text-destructive" role="alert">
          未保存，请重试
        </p>
      ) : null}
    </section>
  );
}

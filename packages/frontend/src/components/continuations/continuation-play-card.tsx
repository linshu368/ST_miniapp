'use client';

import { useState } from 'react';
import { Check, LoaderCircle, X } from 'lucide-react';
import type {
  AdoptContinuationSettingData,
  CharacterDetail,
  CharacterSummary,
  ChatMessage,
  ContinuationPlaySettingKey,
  ContinuationSettingsView,
} from '@miniapp/shared';
import { useAdoptContinuationSettingMutation } from '@/lib/api/continuations';
import {
  useGenerationConfigQuery,
  usePatchGenerationConfigMutation,
} from '@/lib/api/generation-config';
import {
  useActivateProsePresetMutation,
  useDeleteProsePresetMutation,
} from '@/lib/api/prose-presets';
import { cn } from '@/lib/utils';
import { useContinuationSettingItems } from './continuation-settings';

function continuationDetailOf(character: CharacterSummary | CharacterDetail | undefined) {
  return character && 'continuation_detail' in character
    ? character.continuation_detail
    : undefined;
}

/** 接手后聊天最上面一行：「X 的续章 · 第 N 轮」，更早的 AI 都记得。 */
export function ContinuationOrigin({
  character,
}: {
  character: CharacterSummary | CharacterDetail | undefined;
}) {
  const detail = continuationDetailOf(character);
  if (!detail) return null;
  return (
    <p className="mx-auto mb-1 mt-1 w-fit max-w-[85%] truncate text-center text-[11.5px] text-muted-foreground">
      {detail.sharer_name} 的续章 · 第 {detail.story_turns} 轮
    </p>
  );
}

/** 还没自己聊过（最后一条还是接手来的）才出现；关掉后本页不再出现。 */
export function ContinuationPlayCard({
  character,
  messages,
}: {
  character: CharacterSummary | CharacterDetail | undefined;
  messages: readonly ChatMessage[];
}) {
  const detail = continuationDetailOf(character);
  const [closed, setClosed] = useState(false);
  const items = useContinuationSettingItems(detail?.settings).filter(
    (item) => item.group === 'play'
  );
  const fresh = messages.length > 0 && messages.at(-1)?.inherited === true;
  if (!detail || !character || closed || !fresh || !items.length) return null;
  return (
    <PlayChips
      continuationId={character.id}
      play={detail.settings.play}
      items={items.map((item) => ({
        key: item.key as ContinuationPlaySettingKey,
        label: item.label,
        text: item.text,
      }))}
      onClose={() => setClosed(true)}
    />
  );
}

function PlayChips({
  continuationId,
  play,
  items,
  onClose,
}: {
  continuationId: string;
  play: ContinuationSettingsView['play'];
  items: Array<{ key: ContinuationPlaySettingKey; label: string; text: string }>;
  onClose: () => void;
}) {
  const [applied, setApplied] = useState<Partial<Record<string, AdoptContinuationSettingData>>>({});
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState('');
  const adopt = useAdoptContinuationSettingMutation(continuationId);
  const revert = useRevertPlaySetting(continuationId, play);

  const toggle = async (key: ContinuationPlaySettingKey) => {
    if (busy) return;
    setBusy(key);
    setError('');
    try {
      const done = applied[key];
      if (done) {
        await revert(done);
        setApplied(({ [key]: _removed, ...rest }) => rest);
      } else {
        const result = await adopt.mutateAsync(key);
        setApplied((current) => ({ ...current, [key]: result }));
      }
    } catch {
      setError('没改成，再点一次试试');
    } finally {
      setBusy(null);
    }
  };

  return (
    <section className="mx-4 my-3 rounded-2xl bg-primary/[0.07] p-3 ring-1 ring-inset ring-primary/20">
      <div className="flex items-center justify-between">
        <h3 className="text-[13px] font-semibold">TA 还这样玩</h3>
        <button
          type="button"
          aria-label="关闭"
          onClick={onClose}
          className="-mr-1.5 grid size-9 place-items-center rounded-full text-muted-foreground"
        >
          <X className="size-4" />
        </button>
      </div>
      <div className="mt-1 flex flex-wrap gap-1.5">
        {items.map((item) => {
          const on = Boolean(applied[item.key]);
          return (
            <button
              key={item.key}
              type="button"
              aria-pressed={on}
              disabled={busy !== null && busy !== item.key}
              onClick={() => void toggle(item.key)}
              className={cn(
                'flex min-h-9 max-w-full items-center gap-1 rounded-full px-3 text-[12px] ring-1 ring-inset disabled:opacity-60',
                on
                  ? 'bg-primary text-primary-foreground ring-primary'
                  : 'bg-background/70 text-foreground/85 ring-border'
              )}
            >
              {busy === item.key ? (
                <LoaderCircle className="size-3.5 animate-spin" />
              ) : on ? (
                <Check className="size-3.5" />
              ) : null}
              <span className="truncate">
                {item.label} · {item.key === 'prose' ? 'TA 的一套' : item.text}
              </span>
            </button>
          );
        })}
      </div>
      <p className="mt-2 text-[11px] leading-4 text-muted-foreground">
        {error || '点一下就用上，对所有对话生效；再点换回'}
      </p>
    </section>
  );
}

/** 换回：按采用前的值写回。文风偏好切回原来那套，并删掉刚建的那套，免得来回点攒出一堆。 */
function useRevertPlaySetting(continuationId: string, play: ContinuationSettingsView['play']) {
  const config = useGenerationConfigQuery();
  const patch = usePatchGenerationConfigMutation();
  const activate = useActivateProsePresetMutation();
  const remove = useDeleteProsePresetMutation();
  return async (done: AdoptContinuationSettingData) => {
    switch (done.key) {
      case 'reply_styles': {
        // 采用时打开的是 TA 开着的那几项：这几项按原值写回，原来没有的就是关。
        const restored = Object.fromEntries(
          Object.keys(play.reply_styles ?? {}).map((id) => [id, done.previous[id] ?? false])
        );
        await patch.mutateAsync({ pref_reply_styles: restored });
        return;
      }
      case 'word_count':
        await patch.mutateAsync({
          pref_word_count: done.previous ?? config.data?.word_count_tiers.default_tier_id ?? '',
        });
        return;
      case 'drive_mode': {
        const fallback = config.data?.drive_modes?.default_mode_id;
        const value = done.previous ?? fallback;
        if (value) await patch.mutateAsync({ pref_drive_mode: value });
        return;
      }
      case 'narrative_person':
        await patch.mutateAsync({ pref_narrative_person: done.previous });
        return;
      case 'prose': {
        const list = await activate.mutateAsync(done.previous.active_preset_id);
        const adopted = list.presets.find(
          (preset) => preset.source_continuation_id === continuationId && !preset.is_active
        );
        if (adopted) await remove.mutateAsync(adopted.id).catch(() => undefined);
        return;
      }
    }
  };
}

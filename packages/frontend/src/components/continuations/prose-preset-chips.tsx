'use client';

import { useState } from 'react';
import { Plus, Trash2 } from 'lucide-react';
import {
  PROSE_PRESET_INSTRUCTIONS_MAX_LENGTH,
  PROSE_PRESET_MAX_COUNT,
  PROSE_PRESET_NAME_MAX_LENGTH,
  type ProsePreset,
} from '@miniapp/shared';
import { NovelSheet } from '@/components/novels/novel-sheet';
import {
  useActivateProsePresetMutation,
  useDeleteProsePresetMutation,
  useProsePresetsQuery,
  useSaveProsePresetMutation,
} from '@/lib/api/prose-presets';
import { useFeature } from '@/lib/policy/use-feature';
import { cn } from '@/lib/utils';

const CHIP =
  'min-h-8 rounded-full border px-3 text-[12px] transition-colors disabled:opacity-60 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary/50';

/**
 * 文风偏好多套：一排切换当前用哪套，下面的便签改的就是这一套。
 * 「＋」新建一套，「管理」改名和删除；从续章采用来的那套标「来自续章」。
 */
export function ProsePresetChips() {
  const feature = useFeature('chat.continuation_share');
  const presets = useProsePresetsQuery(feature.enabled);
  const activate = useActivateProsePresetMutation();
  const [creating, setCreating] = useState(false);
  const [managing, setManaging] = useState(false);
  const list = presets.data?.presets ?? [];
  if (!feature.enabled || list.length === 0) return null;
  const active = list.find((preset) => preset.is_active);
  return (
    <>
      <div
        className="mb-2 flex flex-wrap items-center gap-1.5"
        role="radiogroup"
        aria-label="文风偏好"
      >
        {list.map((preset) => (
          <button
            key={preset.id}
            type="button"
            role="radio"
            aria-checked={preset.is_active}
            disabled={activate.isPending}
            onClick={() => !preset.is_active && activate.mutate(preset.id)}
            className={cn(
              CHIP,
              preset.is_active
                ? 'border-primary/40 bg-primary/[0.12] font-semibold text-primary'
                : 'border-border bg-secondary/35 text-muted-foreground'
            )}
          >
            {preset.name}
          </button>
        ))}
        {list.length < PROSE_PRESET_MAX_COUNT ? (
          <button
            type="button"
            aria-label="新建一套文风偏好"
            onClick={() => setCreating(true)}
            className={cn(CHIP, 'border-dashed border-primary/50 px-2.5 text-primary')}
          >
            <Plus className="size-3.5" />
          </button>
        ) : null}
        <button
          type="button"
          onClick={() => {
            // 便签改的是当前那套的原文，这里的缓存可能旧了；改名要连原文一起提交，先拉一遍最新的。
            void presets.refetch();
            setManaging(true);
          }}
          className="ml-auto min-h-8 px-1 text-[12px] text-muted-foreground"
        >
          管理
        </button>
      </div>
      {active?.source_continuation_id ? (
        <p className="-mt-1 mb-1.5 text-[11px] text-muted-foreground">来自续章</p>
      ) : null}
      {activate.isError ? (
        <p role="alert" className="mb-1.5 text-[11px] text-destructive">
          没切换成功，再点一次
        </p>
      ) : null}
      {creating ? <CreateSheet onClose={() => setCreating(false)} /> : null}
      <ManageSheet
        open={managing}
        list={list}
        ready={!presets.isFetching}
        onClose={() => setManaging(false)}
      />
    </>
  );
}

const INPUT =
  'w-full rounded-xl border border-border bg-background px-3 text-[14px] outline-none focus:border-primary';

function CreateSheet({ onClose }: { onClose: () => void }) {
  const save = useSaveProsePresetMutation();
  const [name, setName] = useState('');
  const [instructions, setInstructions] = useState('');
  return (
    <NovelSheet open onClose={onClose} label="新建文风偏好">
      <h2 className="pb-3 pt-1 text-center text-[15px] font-semibold">新建一套</h2>
      <input
        value={name}
        maxLength={PROSE_PRESET_NAME_MAX_LENGTH}
        onChange={(event) => setName(event.target.value)}
        placeholder="名字"
        aria-label="名字"
        className={`${INPUT} h-11`}
      />
      <textarea
        value={instructions}
        maxLength={PROSE_PRESET_INSTRUCTIONS_MAX_LENGTH}
        onChange={(event) => setInstructions(event.target.value)}
        rows={5}
        aria-label="文风偏好"
        className={`${INPUT} mt-2 resize-none py-2.5 leading-5`}
      />
      {save.isError ? (
        <p role="alert" className="mt-2 text-center text-[12px] text-destructive">
          没保存上，再试一次
        </p>
      ) : null}
      <button
        type="button"
        disabled={!name.trim() || !instructions.trim() || save.isPending}
        onClick={() =>
          save.mutate(
            { body: { name: name.trim(), instructions: instructions.trim(), activate: true } },
            { onSuccess: onClose }
          )
        }
        className="mt-4 min-h-12 w-full rounded-2xl bg-gradient-to-r from-primary to-rose text-[15px] font-semibold text-primary-foreground disabled:opacity-55"
      >
        {save.isPending ? '保存中' : '保存并使用'}
      </button>
    </NovelSheet>
  );
}

function ManageSheet({
  open,
  list,
  ready,
  onClose,
}: {
  open: boolean;
  list: ProsePreset[];
  /** 列表刷新完才能改名（改名要连当前原文一起提交） */
  ready: boolean;
  onClose: () => void;
}) {
  const remove = useDeleteProsePresetMutation();
  return (
    <NovelSheet open={open} onClose={onClose} label="管理文风偏好">
      <h2 className="pb-3 pt-1 text-center text-[15px] font-semibold">管理文风偏好</h2>
      <ul className="divide-y divide-border/60">
        {list.map((preset) => (
          <li key={preset.id} className="flex items-center gap-2 py-1.5">
            <RenameField key={`${preset.id}:${ready}`} preset={preset} disabled={!ready} />
            <button
              type="button"
              aria-label={`删除${preset.name}`}
              disabled={remove.isPending}
              onClick={() => remove.mutate(preset.id)}
              className="grid size-10 shrink-0 place-items-center rounded-full text-muted-foreground disabled:opacity-50"
            >
              <Trash2 className="size-4" />
            </button>
          </li>
        ))}
      </ul>
      {remove.isError ? (
        <p role="alert" className="mt-2 text-center text-[12px] text-destructive">
          没删掉，再试一次
        </p>
      ) : null}
    </NovelSheet>
  );
}

/** 改名：失焦或回车保存，名字为空就退回原名。 */
function RenameField({ preset, disabled }: { preset: ProsePreset; disabled: boolean }) {
  const save = useSaveProsePresetMutation();
  const [name, setName] = useState(preset.name);
  const commit = () => {
    const next = name.trim();
    if (!next || next === preset.name) return setName(preset.name);
    save.mutate({ id: preset.id, body: { name: next, instructions: preset.instructions } });
  };
  return (
    <input
      value={name}
      maxLength={PROSE_PRESET_NAME_MAX_LENGTH}
      onChange={(event) => setName(event.target.value)}
      onBlur={commit}
      onKeyDown={(event) => {
        if (event.key === 'Enter') event.currentTarget.blur();
      }}
      aria-label="名字"
      disabled={disabled}
      className={cn(
        'min-h-10 min-w-0 flex-1 rounded-lg bg-transparent px-2 text-[14px] outline-none focus:bg-secondary/60',
        preset.is_active && 'font-semibold text-primary',
        save.isError && 'text-destructive'
      )}
    />
  );
}

'use client';

import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useQueryClient } from '@tanstack/react-query';
import { PenLine } from 'lucide-react';

import { newAdvancedPath } from '@/components/advanced-card/paths';
import { prefetchLobbyDirectory } from '@/lib/api/lobby-directory';
import type { LobbyZone } from '@/lib/lobby-zone';
import { useFeature } from '@/lib/policy/use-feature';
import { cn } from '@/lib/utils';
import { createUuid } from '@/lib/uuid';

const ZONES: ReadonlyArray<{ value: LobbyZone; label: string }> = [
  { value: 'character', label: '角色' },
  { value: 'world', label: '大世界' },
];

/** 大厅标题就是两个分区。选中只标亮、不变字号，切换时两个词都不挪位置。 */
export function LobbyZoneTabs({
  zone,
  showWorldNew,
  onSelect,
}: {
  zone: LobbyZone;
  showWorldNew: boolean;
  onSelect: (zone: LobbyZone) => void;
}) {
  const client = useQueryClient();
  return (
    <>
      <h1 className="sr-only">发现</h1>
      <div role="tablist" aria-label="大厅分区" className="flex shrink-0 items-center gap-4">
        {ZONES.map(({ value, label }) => {
          const active = zone === value;
          return (
            <button
              key={value}
              type="button"
              role="tab"
              aria-label={label}
              aria-selected={active}
              onPointerDown={
                value === 'world' && !active
                  ? () =>
                      void prefetchLobbyDirectory(client, { sort: 'recommended', zone: 'world' })
                  : undefined
              }
              onClick={() => onSelect(value)}
              className={cn(
                'relative flex min-h-11 items-center whitespace-nowrap font-serif text-[21px] font-semibold leading-none tracking-[0.06em] transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring max-[339px]:text-[19px]',
                active ? 'text-foreground' : 'text-muted-foreground/75 hover:text-foreground'
              )}
            >
              {label}
              <span
                aria-hidden
                className={cn(
                  'absolute bottom-[3px] left-0 h-0.5 w-5 rounded-full',
                  active ? 'bg-primary' : 'bg-transparent'
                )}
              />
              {value === 'world' && showWorldNew ? (
                <span
                  role="status"
                  aria-label="大世界是新分区"
                  className="pointer-events-none absolute left-full top-1.5 -ml-0.5 font-sans text-[8.5px] font-bold leading-none tracking-[0.08em] text-primary"
                >
                  NEW
                </span>
              ) : null}
            </button>
          );
        })}
      </div>
    </>
  );
}

const CREATE_CLASS =
  'group inline-flex min-h-11 shrink-0 items-center rounded-full focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#e4d5b6] focus-visible:ring-offset-2 focus-visible:ring-offset-background';

/** 在哪个分区点创作，就新建哪种卡。 */
export function LobbyCreateButton({ zone }: { zone: LobbyZone }) {
  const router = useRouter();
  const canCreateWorld = useFeature('creation.advanced').enabled;
  const content = (
    <span className="create-pill inline-flex h-[34px] items-center gap-1.5 rounded-full bg-[linear-gradient(180deg,#eee2c7,#d0bc94)] px-3.5 text-[13px] font-semibold tracking-[0.06em] text-[#33291b] shadow-[inset_0_1px_0_rgb(255_255_255/0.55),inset_0_-1px_0_rgb(120_92_48/0.25),0_6px_18px_-6px_rgb(217_179_130/0.5)] transition-opacity group-active:opacity-85">
      <PenLine className="size-3.5" strokeWidth={1.9} aria-hidden />
      创作
    </span>
  );
  return zone === 'world' && canCreateWorld ? (
    <button
      type="button"
      aria-label="创作大世界卡"
      onClick={() => router.push(newAdvancedPath(createUuid()))}
      className={CREATE_CLASS}
    >
      {content}
    </button>
  ) : (
    <Link href="/creation/characters/new" aria-label="创作角色卡" className={CREATE_CLASS}>
      {content}
    </Link>
  );
}

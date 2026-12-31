'use client';

import { ArrowUpRight, ChevronRight, Puzzle, UserRoundPen } from 'lucide-react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useCallback, useState } from 'react';

import {
  ADVANCED_IMPORT_PATH,
  markUnsavedCard,
  newAdvancedPath,
} from '@/components/advanced-card/paths';
import { CARD_MODS_PATH } from '@/components/card-mods/paths';
import { requireAccount } from '@/lib/auth/login-sheet';
import { hasTriedWorldCreation, rememberWorldCreationTried } from '@/lib/lobby-zone';
import { startPendingAction } from '@/lib/perf/action-tracker';
import { useFeature } from '@/lib/policy/use-feature';
import { createUuid } from '@/lib/uuid';
import { markFreshDraftId } from './character-editor-draft';
import { WorldArt } from './world-art';

const WORLD_BUTTON =
  'inline-flex min-h-11 items-center rounded-xl border border-white/30 bg-[rgb(14_10_13/0.55)] px-3 text-[13.5px] font-semibold text-white transition-opacity active:opacity-75 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring min-[360px]:px-3.5';

function StartCharacter() {
  const router = useRouter();
  const warm = useCallback(() => {
    void Promise.resolve(router.prefetch('/creation/characters/new')).catch(() => {});
  }, [router]);
  const start = () => {
    const draftId = createUuid();
    markFreshDraftId(draftId);
    startPendingAction('creation_new_character', { route: '/creation' });
    router.push(`/creation/characters/new?draft=${draftId}`);
  };
  return (
    <div>
      <h2 className="flex items-center gap-2 text-xl font-semibold tracking-tight text-foreground">
        <UserRoundPen className="size-5 text-primary" strokeWidth={1.5} aria-hidden />
        创作角色卡
      </h2>
      <p className="mb-3 mt-1.5 flex flex-wrap items-baseline gap-x-4 text-[13px] text-muted-foreground">
        <span>
          别人用，返你<b className="ml-1 text-base font-semibold text-primary">40%</b>
        </span>
        <span>
          公开后自己用<b className="ml-1 text-base font-semibold text-primary">6 折</b>
        </span>
      </p>
      <button
        type="button"
        onPointerEnter={warm}
        onTouchStart={warm}
        onFocus={warm}
        onClick={start}
        className="flex min-h-12 w-full items-center justify-center gap-2 rounded-xl bg-primary px-4 text-[14.5px] font-semibold text-primary-foreground transition-colors active:bg-primary/90 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 focus-visible:ring-offset-card"
      >
        开始创作
        <ArrowUpRight className="size-4" strokeWidth={1.8} aria-hidden />
      </button>
    </div>
  );
}

function StartWorld() {
  const router = useRouter();
  // 新入口的提醒，点过一次导入或新建就退场
  const [isNew, setIsNew] = useState(() => !hasTriedWorldCreation());
  const tried = () => {
    rememberWorldCreationTried();
    setIsNew(false);
  };
  return (
    <article className="relative flex min-h-[76px] items-center gap-2 overflow-hidden rounded-[14px] py-3 pl-3.5 pr-2.5 pc:flex-1">
      <WorldArt className="absolute inset-0 size-full" />
      <div className="relative min-w-0 flex-1 text-white">
        <div className="flex items-center gap-1.5">
          <h2 className="whitespace-nowrap text-base font-semibold">大世界卡</h2>
          {isNew ? (
            <span className="rounded-md bg-[rgb(14_10_13/0.55)] px-[5px] py-[3px] text-[10px] font-bold leading-none text-[#f0d6a4]">
              新
            </span>
          ) : null}
        </div>
        <p className="mt-0.5 hidden text-xs text-white/80 min-[380px]:block">
          多个角色，自带剧情和界面
        </p>
      </div>
      <div className="relative flex shrink-0 gap-2">
        <Link
          href={ADVANCED_IMPORT_PATH}
          prefetch={false}
          aria-label="导入现成的卡"
          onClick={tried}
          className={WORLD_BUTTON}
        >
          导入
        </Link>
        <button
          type="button"
          onClick={() => {
            tried();
            const id = createUuid();
            markUnsavedCard(id);
            router.push(newAdvancedPath(id));
          }}
          className={WORLD_BUTTON}
        >
          新建
        </button>
      </div>
    </article>
  );
}

/** 大多数人不知道 MOD 是什么，只留一行，顺带说清它管什么；新建在市场页里。 */
function ModRow() {
  const router = useRouter();
  return (
    <button
      type="button"
      onClick={() => {
        if (requireAccount('create')) router.push(CARD_MODS_PATH);
      }}
      className="flex min-h-11 w-full items-center gap-2 text-left text-[13px] text-muted-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
    >
      <Puzzle className="size-4 shrink-0" strokeWidth={1.6} aria-hidden />
      <span className="shrink-0 font-medium text-foreground">MOD</span>
      <span className="min-w-0 flex-1 truncate">给大世界卡换文风、改外观</span>
      <ChevronRight className="size-3.5 shrink-0" aria-hidden />
    </button>
  );
}

/** 创作页最上面的一张卡：只有「开始创作」是实心主按钮，其余往后排。 */
export function CreationEntries() {
  const worlds = useFeature('creation.advanced').enabled;
  return (
    <section
      aria-label="创作入口"
      className={
        worlds
          ? 'rounded-[22px] border border-primary/25 bg-gradient-to-br from-accent via-card to-card px-4 pb-1 pt-4 min-[360px]:px-[18px] min-[360px]:pt-[18px] pc:grid pc:grid-cols-2 pc:gap-x-6 pc:pb-[18px]'
          : 'rounded-[22px] border border-primary/25 bg-gradient-to-br from-accent via-card to-card p-[18px]'
      }
    >
      <StartCharacter />
      {worlds ? (
        <div className="mt-2.5 flex flex-col pc:mt-0">
          <StartWorld />
          <ModRow />
        </div>
      ) : null}
    </section>
  );
}

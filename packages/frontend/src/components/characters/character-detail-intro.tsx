'use client';

import { useState } from 'react';
import { ChevronDown, Expand, Loader2, Quote } from 'lucide-react';
import type { CharacterDetail, CharacterSummary } from '@miniapp/shared';
import { CharacterContinuationsRow } from '@/components/continuations/character-continuations-row';
import { ContinuationDetailBody } from '@/components/continuations/continuation-detail-body';
import { cn } from '@/lib/utils';

/**
 * 角色详情「介绍」页的主体：封面、标签，然后角色卡是简介 + 开场白（上面挂「玩家的续章」），
 * 续章不放大封面和标签（大图点头像看），打开就是前情、公开的几轮和带的设定。
 */
export function CharacterDetailIntro({
  character,
  detail,
  fullName,
  coverUrl,
  onShowCover,
  onCoverError,
  failed,
  onRetry,
  open,
  onOpenCharacter,
}: {
  character: CharacterSummary | CharacterDetail | undefined;
  detail: CharacterDetail | undefined;
  /** 顶栏那一行放不下名字，在这里写出全名 */
  fullName: boolean;
  coverUrl: string | undefined;
  onShowCover: (button: HTMLButtonElement) => void;
  onCoverError: (url: string) => void;
  failed: boolean;
  onRetry: () => void;
  open: boolean;
  onOpenCharacter: (id: string) => void;
}) {
  if (!character) {
    return failed ? (
      <div className="py-8 text-center">
        <p className="text-sm text-muted-foreground">角色信息暂时没加载出来</p>
        <button type="button" onClick={onRetry} className="min-h-11 px-4 text-sm text-primary">
          重新加载角色
        </button>
      </div>
    ) : (
      <div
        role="status"
        className="flex min-h-40 items-center justify-center gap-2 text-xs text-muted-foreground"
      >
        <Loader2 className="size-4 animate-spin" />
        正在读取角色
      </div>
    );
  }
  const continuation = detail?.continuation_detail;
  const isContinuation = character.kind === 'continuation';
  return (
    <>
      {coverUrl && !isContinuation ? (
        <button
          type="button"
          aria-label="全屏查看角色封面"
          onClick={(event) => onShowCover(event.currentTarget)}
          className="relative mb-4 block w-full overflow-hidden rounded-2xl bg-secondary/40 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary"
        >
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img
            src={coverUrl}
            alt={character.name}
            width={640}
            height={800}
            className={cn(
              'block h-auto w-full object-cover object-[center_25%]',
              // 下面还要写全名：封面让出两三行，一打开就看得见
              fullName ? 'max-h-[min(36dvh,20rem)]' : 'max-h-[min(46dvh,25rem)]'
            )}
            onError={() => onCoverError(coverUrl)}
          />
          <span
            aria-hidden
            className="pointer-events-none absolute right-2.5 top-2.5 grid size-8 place-items-center rounded-full bg-black/50 text-white"
          >
            <Expand className="size-4" strokeWidth={1.7} />
          </span>
        </button>
      ) : null}
      {fullName && !isContinuation ? (
        // 读屏已经在标题里念过全名
        <p
          aria-hidden
          className="mb-3 text-pretty break-words font-serif text-[17px] font-semibold leading-[26px] tracking-[0.02em] text-foreground"
        >
          {character.name}
        </p>
      ) : null}
      {!isContinuation && character.personality_tags.length ? (
        <div className={cn('mb-4 flex flex-wrap gap-1.5', !fullName && '-mt-1')}>
          {character.personality_tags.slice(0, 6).map((tag) => (
            <span
              key={tag}
              className="rounded-full bg-secondary px-2 py-1 text-[10px] text-muted-foreground ring-1 ring-inset ring-border/60"
            >
              {tag}
            </span>
          ))}
        </div>
      ) : null}
      {continuation ? (
        <ContinuationDetailBody
          name={character.name}
          description={character.description}
          detail={continuation}
          onOpenCharacter={onOpenCharacter}
        />
      ) : isContinuation ? (
        <div role="status" className="flex min-h-24 items-center justify-center">
          <Loader2 className="size-4 animate-spin text-muted-foreground" />
        </div>
      ) : (
        <>
          <CharacterContinuationsRow
            characterId={character.id}
            enabled={open}
            onOpen={onOpenCharacter}
          />
          <CardIntro description={character.description} greeting={detail?.greeting} />
        </>
      )}
    </>
  );
}

function CardIntro({ description, greeting }: { description: string; greeting?: string }) {
  const [greetingOpen, setGreetingOpen] = useState(false);
  return (
    <>
      <section>
        <h3 className="mb-2 text-[11px] font-medium text-muted-foreground">角色简介</h3>
        <p className="whitespace-pre-wrap break-words text-[13px] leading-6 text-foreground/85">
          {description?.trim() || '还没有简介'}
        </p>
      </section>
      {greeting?.trim() ? (
        <section className="mt-4 border-t border-border/50 pt-1">
          <button
            type="button"
            aria-expanded={greetingOpen}
            onClick={() => setGreetingOpen((value) => !value)}
            className="flex min-h-11 w-full items-center justify-between text-xs text-muted-foreground"
          >
            <span className="flex items-center gap-2">
              <Quote className="size-3.5" />
              开场白
            </span>
            <ChevronDown
              className={cn('size-4 transition-transform', greetingOpen && 'rotate-180')}
            />
          </button>
          {greetingOpen ? (
            <blockquote className="rounded-xl border-l-2 border-primary/35 bg-background/40 px-3 py-2 text-[13px] leading-6 text-foreground/75">
              {greeting}
            </blockquote>
          ) : null}
        </section>
      ) : null}
    </>
  );
}

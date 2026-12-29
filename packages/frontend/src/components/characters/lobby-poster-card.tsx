'use client';

import { memo } from 'react';
import type { CharacterSummary } from '@miniapp/shared';
import { Heart } from 'lucide-react';

import { cn } from '@/lib/utils';
import { useCharacterLikeToggle, useCharacterSocialQuery } from '@/lib/api/character-social';

import {
  ContinuationBadge,
  continuationTagLine,
} from '@/components/continuations/continuation-badge';
import { CharacterCoverImage } from './character-cover-image';
import { socialCount } from './character-social-bar';
import { WorldCardBadge } from './world-card-badge';

interface LobbyPosterCardProps {
  character: CharacterSummary;
  onSelect: (id: string) => void;
  disabled?: boolean;
  eager?: boolean;
  priority?: boolean;
  experienced?: boolean;
  onImageSettled?: (id: string, outcome: 'loaded' | 'error') => void;
}

/**
 * 大厅海报卡：封面铺满，名字和标签压在底部渐变上，卡上只留点赞。
 * 点赞是打开详情按钮的兄弟节点（按钮不能嵌套），绝对定位到右下角。
 * memo：打开详情弹层只改 previewId，不该连带重渲染整页卡片（调用方保证 onSelect 引用稳定）。
 */
export const LobbyPosterCard = memo(function LobbyPosterCard({
  character,
  onSelect,
  disabled,
  eager = false,
  priority = false,
  experienced = false,
  onImageSettled,
}: LobbyPosterCardProps) {
  const tagLine =
    continuationTagLine(character) ?? character.personality_tags.filter(Boolean).join(' · ');
  return (
    <div className="h-full" data-lobby-character-id={character.id}>
      <article className="relative aspect-[3/4] w-full overflow-hidden rounded-[14px] bg-card">
        {/* 显式声明 h-full w-full 并避免首屏 content-visibility:auto，防止部分 Android WebView 合成丢层或裁切异常。 */}
        <button
          type="button"
          disabled={disabled}
          onClick={() => onSelect(character.id)}
          aria-label={`查看 ${character.name} 的详情`}
          className="relative block h-full w-full text-left active:opacity-90 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-primary disabled:opacity-60"
        >
          <CharacterCoverImage
            characterId={character.id}
            name={character.name}
            avatarUrl={character.avatar_url}
            eager={eager}
            priority={priority}
            onImageSettled={onImageSettled}
          />
          <span
            aria-hidden="true"
            className="pointer-events-none absolute inset-0 bg-[linear-gradient(to_top,rgb(14_10_13/0.94)_0%,rgb(14_10_13/0.58)_30%,rgb(14_10_13/0)_56%)]"
          />
          <span
            aria-hidden="true"
            className="pointer-events-none absolute inset-0 rounded-[14px] shadow-[inset_0_0_0_1px_rgb(255_255_255/0.07)]"
          />
          {experienced ? (
            <span className="pointer-events-none absolute left-2 top-2 rounded-full border border-white/15 bg-[rgb(14_10_13/0.55)] px-2 py-1 text-[10.5px] leading-none tracking-[0.14em] text-white/85">
              聊过
            </span>
          ) : null}
          <ContinuationBadge character={character} />
          <WorldCardBadge character={character} />
          <span className="pointer-events-none absolute inset-x-0 bottom-0 flex flex-col gap-1 px-3 pb-3">
            <span className="line-clamp-2 font-serif text-[16.5px] font-semibold leading-[1.36] tracking-[0.03em] text-white">
              {character.name}
            </span>
            {/* pr-12 与 truncate 分层，避免同节点 padding-right + overflow:hidden 在部分 WebView 无省略号硬截断。 */}
            <span className="min-w-0 pr-12">
              <span className="block min-h-4 truncate text-[11px] leading-4 tracking-[0.06em] text-white/65">
                {tagLine}
              </span>
            </span>
          </span>
        </button>
        <PosterLikeButton characterId={character.id} name={character.name} />
      </article>
    </div>
  );
});

/** 卡片只订阅批量预热的缓存；不能每张卡各发一笔计数请求。 */
function PosterLikeButton({ characterId, name }: { characterId: string; name: string }) {
  const social = useCharacterSocialQuery(characterId, false);
  const like = useCharacterLikeToggle(characterId);
  const count = social.data?.like_count;
  return (
    <>
      <button
        type="button"
        aria-label={`${like.liked ? '取消点赞' : '点赞'} ${name}`}
        aria-pressed={like.liked}
        aria-busy={like.pending}
        disabled={like.pending || !social.data}
        onClick={like.toggle}
        className={cn(
          'absolute bottom-0 right-0 flex min-h-11 min-w-11 items-center justify-end gap-1 pb-1 pl-2 pr-2.5 text-[11px] tabular-nums transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-primary disabled:opacity-60',
          like.liked ? 'text-[#e8b4bd]' : 'text-white/70'
        )}
      >
        <Heart
          aria-hidden
          strokeWidth={1.9}
          className={cn(
            'size-3.5 shrink-0 transition-transform motion-reduce:transition-none',
            like.liked && 'fill-current',
            like.pending && 'scale-90'
          )}
        />
        {count ? <span>{socialCount(count, '')}</span> : null}
      </button>
      {like.error ? (
        <p
          role="alert"
          className="absolute inset-x-2 top-2 rounded-lg bg-[rgb(14_10_13/0.78)] px-2 py-1.5 text-center text-[11px] leading-4 text-[#f0c4cc]"
        >
          {like.error}
        </p>
      ) : null}
    </>
  );
}

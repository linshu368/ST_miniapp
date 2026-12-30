'use client';

import { Heart } from 'lucide-react';

import { useCharacterLikeToggle, useCharacterSocialQuery } from '@/lib/api/character-social';
import { cn } from '@/lib/utils';
import { socialCount } from './character-social-bar';

/** 卡片只订阅批量预热的缓存；不能每张卡各发一笔计数请求。 */
export function LobbyLikeButton({
  characterId,
  name,
  onCover = true,
}: {
  characterId: string;
  name: string;
  /** 压在封面上用白字，放在卡片底色上用正文次级色 */
  onCover?: boolean;
}) {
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
          'absolute bottom-0 right-0 flex min-h-11 min-w-11 items-center justify-end gap-1 pl-2 pr-2.5 text-xs tabular-nums transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-primary disabled:opacity-60',
          onCover && 'pb-1',
          like.liked
            ? onCover
              ? 'text-[#e8b4bd]'
              : 'text-rose'
            : onCover
              ? 'text-white/[0.78]'
              : 'text-muted-foreground'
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
          className="absolute inset-x-2 top-2 rounded-lg bg-[rgb(14_10_13/0.78)] px-2 py-1.5 text-center text-xs leading-4 text-[#f0c4cc]"
        >
          {like.error}
        </p>
      ) : null}
    </>
  );
}

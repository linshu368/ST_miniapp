'use client';

import { memo } from 'react';
import type { CharacterSummary } from '@miniapp/shared';

import {
  ContinuationBadge,
  continuationTagLine,
} from '@/components/continuations/continuation-badge';
import { CharacterCoverImage } from './character-cover-image';
import { LobbyLikeButton } from './lobby-like-button';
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
              <span className="block min-h-4 truncate text-xs leading-4 tracking-[0.05em] text-white/[0.78]">
                {tagLine}
              </span>
            </span>
          </span>
        </button>
        <LobbyLikeButton characterId={character.id} name={character.name} />
      </article>
    </div>
  );
});

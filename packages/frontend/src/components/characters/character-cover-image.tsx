'use client';

import { useCallback, useEffect, useRef, useState } from 'react';

import { characterRoomGradient } from '@/lib/utils/character-hue';
import { supabasePublicImageUrl } from '@/lib/supabase-image';

export function lobbyImageUrl(source: string): string {
  return supabasePublicImageUrl(source, { width: 360, height: 480, quality: 68 });
}

interface CharacterCoverImageProps {
  characterId: string;
  name: string;
  avatarUrl: string;
  eager?: boolean;
  priority?: boolean;
  onImageSettled?: (id: string, outcome: 'loaded' | 'error') => void;
}

/** 卡片封面：渐变占位 + 图片淡入。大厅海报卡与收藏列表卡共用同一套加载与首图计时上报。 */
export function CharacterCoverImage({
  characterId,
  name,
  avatarUrl,
  eager = false,
  priority = false,
  onImageSettled,
}: CharacterCoverImageProps) {
  const [prevAvatarUrl, setPrevAvatarUrl] = useState(avatarUrl);
  const [imageLoaded, setImageLoaded] = useState(false);
  const [imageFailed, setImageFailed] = useState(false);
  const imageSettled = useRef(false);

  // 缓存里的签名封面过期 400 后，新鲜目录返回新签名 URL 时必须重置失败态重新加载。
  if (prevAvatarUrl !== avatarUrl) {
    setPrevAvatarUrl(avatarUrl);
    setImageLoaded(false);
    setImageFailed(false);
  }
  useEffect(() => {
    imageSettled.current = false;
  }, [avatarUrl]);
  const settleImage = useCallback(
    (outcome: 'loaded' | 'error') => {
      if (imageSettled.current) return;
      imageSettled.current = true;
      onImageSettled?.(characterId, outcome);
    },
    [characterId, onImageSettled]
  );

  return (
    <>
      <div
        className={`absolute inset-0 transition-opacity duration-300 ${
          imageLoaded ? 'opacity-0' : 'opacity-100'
        }`}
        aria-hidden="true"
        style={{ background: characterRoomGradient(characterId) }}
      />
      {avatarUrl && !imageFailed ? (
        // eslint-disable-next-line @next/next/no-img-element
        <img
          // 从会话/详情返回时卡片重挂，图片多半已在内存缓存里：commit 阶段发现已解码完成就直接
          // 显示，避免“渐变占位 → 300ms 淡入”再闪一次（此处 setState 会在首次绘制前同步重渲染）。
          ref={(node) => {
            if (node && node.complete && node.naturalWidth > 0) {
              setImageLoaded(true);
              settleImage('loaded');
            }
          }}
          src={lobbyImageUrl(avatarUrl)}
          alt={name}
          width={360}
          height={480}
          loading={priority || eager ? 'eager' : 'lazy'}
          fetchPriority={priority ? 'high' : 'auto'}
          decoding="async"
          onLoad={() => {
            setImageLoaded(true);
            settleImage('loaded');
          }}
          onError={() => {
            setImageFailed(true);
            settleImage('error');
          }}
          className={`absolute inset-0 h-full w-full object-cover object-top transition-opacity duration-300 ${
            imageLoaded ? 'opacity-100' : 'opacity-0'
          }`}
        />
      ) : null}
    </>
  );
}

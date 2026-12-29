'use client';

import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';

import { characterRoomGradient } from '@/lib/utils/character-hue';
import { fallbackOriginalPublicImageUrl, supabasePublicImageUrl } from '@/lib/supabase-image';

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
  const [useOriginalFallback, setUseOriginalFallback] = useState(false);
  const [imageLoaded, setImageLoaded] = useState(false);
  const [imageFailed, setImageFailed] = useState(false);
  const imageSettled = useRef(false);
  const imgRef = useRef<HTMLImageElement | null>(null);

  // 缓存里的签名封面过期 400 后，新鲜目录返回新签名 URL 时必须重置失败态重新加载。
  if (prevAvatarUrl !== avatarUrl) {
    setPrevAvatarUrl(avatarUrl);
    setUseOriginalFallback(false);
    setImageLoaded(false);
    setImageFailed(false);
  }
  const fallbackUrl = fallbackOriginalPublicImageUrl(avatarUrl);
  const resolvedSrc = useOriginalFallback && fallbackUrl ? fallbackUrl : lobbyImageUrl(avatarUrl);
  useEffect(() => {
    imageSettled.current = false;
  }, [resolvedSrc]);
  const settleImage = useCallback(
    (outcome: 'loaded' | 'error') => {
      if (imageSettled.current) return;
      imageSettled.current = true;
      onImageSettled?.(characterId, outcome);
    },
    [characterId, onImageSettled]
  );

  // 从会话/详情返回时卡片重挂，图片多半已在内存缓存里：在首次绘制前同步确认已解码完成，
  // 避免「渐变占位 → 300ms 淡入」闪烁，同时避免内联 ref 回调在每次重渲染时重复触发。
  useLayoutEffect(() => {
    const node = imgRef.current;
    if (node && node.complete && node.naturalWidth > 0) {
      setImageLoaded(true);
      settleImage('loaded');
    }
  }, [resolvedSrc, settleImage]);

  return (
    <>
      <div
        className="pointer-events-none absolute inset-0"
        aria-hidden="true"
        style={{ background: characterRoomGradient(characterId) }}
      />
      {avatarUrl && !imageFailed ? (
        // eslint-disable-next-line @next/next/no-img-element
        <img
          ref={imgRef}
          src={resolvedSrc}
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
            if (!useOriginalFallback && fallbackUrl && fallbackUrl !== resolvedSrc) {
              setUseOriginalFallback(true);
              setImageLoaded(false);
              return;
            }
            setImageFailed(true);
            settleImage('error');
          }}
          className={`pointer-events-none absolute inset-0 h-full w-full object-cover object-top transition-opacity duration-200 ${
            imageLoaded ? 'opacity-100' : 'opacity-0'
          }`}
        />
      ) : null}
    </>
  );
}

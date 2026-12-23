'use client';

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { ChatReplyImage } from '@miniapp/shared';
import { useReplyImageVersionsQuery } from '@/lib/api/chat-image';
import type { ChatImageModel } from './use-chat-image';

/** 先让新图加载完再换上，不闪一下空白；加载不出来也照样切过去，由图片自己的报错处理重取。 */
async function preload(url: string) {
  const image = new Image();
  image.src = url;
  await image.decode().catch(() => undefined);
}

/**
 * 大图页里「正在看哪张」。画好新的一张时：没翻走就切过去，翻走了只在小图上点个红点；
 * 关掉时停在哪张，回复下面就显示哪张，除非还有一张新画好的没看过。
 */
export function useViewedImage(
  model: ChatImageModel,
  messageId: string,
  /** 新画好的一张到了 */
  onDrawn: () => void
) {
  const state = model.byMessage.get(messageId);
  const shown = state?.image ?? null;
  const count = state?.drawn_count ?? 0;
  const versions = useReplyImageVersionsQuery(model.sessionId, messageId, count);
  // 打开时那张一直留在列表里：第二张刚画好、全部图还没取回来时，正在看的不能突然没了
  const [opened] = useState(shown);
  const images = useMemo<ChatReplyImage[]>(() => {
    const list = [...(versions.data?.images ?? [])];
    for (const image of [opened, shown])
      if (image && !list.some((item) => item.id === image.id)) list.push(image);
    return list;
  }, [versions.data, opened, shown]);

  const [currentId, setCurrentId] = useState(shown?.id);
  const [unseenId, setUnseenId] = useState<string | null>(null);
  const movedAway = useRef(false);
  const arrived = useRef({ id: shown?.id, onDrawn });
  arrived.current.onDrawn = onDrawn;
  const shownId = shown?.id;
  const shownUrl = shown?.url;
  useEffect(() => {
    if (!shownId || !shownUrl || shownId === arrived.current.id) return;
    let cancelled = false;
    void preload(shownUrl).then(() => {
      if (cancelled) return;
      arrived.current.id = shownId;
      arrived.current.onDrawn();
      if (movedAway.current) setUnseenId(shownId);
      else setCurrentId(shownId);
    });
    return () => {
      cancelled = true;
    };
  }, [shownId, shownUrl]);

  const pick = useCallback((id: string) => {
    movedAway.current = true;
    setCurrentId(id);
    setUnseenId((unseen) => (unseen === id ? null : unseen));
  }, []);

  const current = images.find((item) => item.id === currentId) ?? shown;
  const settle = () => {
    const waiting = unseenId ?? (shownId !== arrived.current.id ? shownId : null);
    if (current && current.id !== shownId && !waiting) model.show(messageId, current);
  };
  const { refetch } = versions;
  const reload = (url: string) => {
    model.reload(url);
    if (count > 1) void refetch();
  };

  return {
    state,
    images,
    current,
    /** 还没取回来的张数，小图先占位 */
    missing: Math.max(0, count - images.length),
    unseenId,
    pick,
    /** 开始画新的一张：画好后默认跟过去看 */
    follow: () => {
      movedAway.current = false;
    },
    settle,
    reload,
  };
}

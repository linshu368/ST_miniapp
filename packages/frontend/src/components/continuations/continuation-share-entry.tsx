'use client';

import dynamic from 'next/dynamic';
import { useEffect, useState } from 'react';
import { createPortal } from 'react-dom';
import { usePathname, useRouter, useSearchParams } from 'next/navigation';
import type {
  ChatMessage,
  ConversationContinuationShare,
  GetModelCatalogData,
} from '@miniapp/shared';
import { ContinuationShareButton } from './continuation-share-button';
import {
  ContinuationPublishedDialog,
  continuationPath,
  continuationShareLink,
} from './continuation-share-link';

const ContinuationShareSheet = dynamic(
  () => import('./continuation-share-sheet').then((m) => m.ContinuationShareSheet),
  { ssr: false }
);

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * 聊天顶栏的分享入口：图标、分享抽屉、发布后的弹窗。
 * 去影像生成封面再回来时，地址带 share=continuation 和 cover_asset_id：自动打开抽屉并用上那张图。
 */
export function ContinuationShareEntry(props: {
  characterId: string;
  sessionId: string | null;
  characterName: string;
  share: ConversationContinuationShare | null | undefined;
  messages: readonly ChatMessage[];
  catalog: GetModelCatalogData | undefined;
}) {
  const router = useRouter();
  const pathname = usePathname();
  const params = useSearchParams();
  const [open, setOpen] = useState(false);
  // 第一次打开才加载抽屉代码；之后一直挂着，收起时才有下滑动画。
  const [loaded, setLoaded] = useState(false);
  if (open && !loaded) setLoaded(true);
  const [returnedCoverId, setReturnedCoverId] = useState<string | null>(null);
  const [published, setPublished] = useState<{ id: string; title: string; link: string } | null>(
    null
  );

  useEffect(() => {
    if (params?.get('share') !== 'continuation') return;
    const cover = params.get('cover_asset_id');
    setReturnedCoverId(cover && UUID.test(cover) ? cover : null);
    setOpen(true);
    const rest = new URLSearchParams(params.toString());
    rest.delete('share');
    rest.delete('cover_asset_id');
    const query = rest.toString();
    router.replace(query ? `${pathname}?${query}` : pathname, { scroll: false });
  }, [params, pathname, router]);

  if (!props.sessionId) return null;
  return (
    <>
      <ContinuationShareButton
        conversationId={props.sessionId}
        share={props.share}
        onOpen={() => setOpen(true)}
      />
      {/* 顶栏带背景模糊，里面的 fixed 只相对顶栏定位：抽屉挂到 body 上。 */}
      {loaded
        ? createPortal(
            <ContinuationShareSheet
              open={open}
              onClose={() => setOpen(false)}
              characterId={props.characterId}
              sessionId={props.sessionId}
              characterName={props.characterName}
              messages={props.messages}
              catalog={props.catalog}
              returnedCoverId={returnedCoverId}
              onPublished={(data) => {
                setOpen(false);
                setPublished({
                  id: data.continuation.id,
                  title: data.continuation.name,
                  link: continuationShareLink(data.continuation.id, data.telegram_link),
                });
              }}
            />,
            document.body
          )
        : null}
      <ContinuationPublishedDialog
        published={published}
        onClose={() => setPublished(null)}
        onView={(id) => {
          setPublished(null);
          router.push(continuationPath(id));
        }}
      />
    </>
  );
}

'use client';

import dynamic from 'next/dynamic';
import { useState } from 'react';
import { usePathname, useRouter, useSearchParams } from 'next/navigation';
import { CONTINUATION_LINK_QUERY_KEY, parseContinuationLinkId } from '@miniapp/shared';
import { chatEntryPath } from '@/lib/chat-entry';

const CharacterDetailSheet = dynamic(
  () =>
    import('@/components/characters/character-detail-sheet').then((m) => m.CharacterDetailSheet),
  { ssr: false }
);

/**
 * 分享出去的续章链接落在大厅：`/characters?continuation=<id>`（Telegram 的 ct_ 启动参数也跳到这里）。
 * 大厅照常加载，上面直接打开这张续章的详情；关掉时把参数去掉，返回不会再弹。
 */
export function ContinuationLinkOpener() {
  const params = useSearchParams();
  const pathname = usePathname();
  const router = useRouter();
  const id = parseContinuationLinkId(params?.get(CONTINUATION_LINK_QUERY_KEY));
  const [entering, setEntering] = useState(false);
  if (!id) return null;
  return (
    <CharacterDetailSheet
      characterId={id}
      entering={entering}
      onClose={() => {
        setEntering(false);
        router.replace(pathname, { scroll: false });
      }}
      onEnter={(characterId, sessionId) => {
        setEntering(true);
        router.push(chatEntryPath(characterId, { sessionId, source: 'discover' }));
      }}
    />
  );
}

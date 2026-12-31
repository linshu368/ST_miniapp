'use client';

import { useCallback, useEffect, useState } from 'react';
import { LOBBY_DIRECTORY_HEAD_SIZE } from '@miniapp/shared';

import { lobbyDirectoryKey, type LobbyView } from '@/lib/api/lobby-directory';

// 往下翻时，手里的卡比画出来的至少多这么多张：滑到底之前下一批就已经在路上。
const READ_AHEAD_COUNT = 8;

/** 列表画到第几张、该备好多少张。搜索另记一份：每个词从头开始，清空后原来的列表还停在翻到的地方。 */
export function useLobbyRenderLimit(initial: number, view: LobbyView) {
  const listKey = lobbyDirectoryKey(view).join('/');
  const searching = Boolean(view.q);
  const [listLimit, setListLimit] = useState(initial);
  const [searched, setSearched] = useState({ key: '', limit: initial });
  const searchLimit = searched.key === listKey ? searched.limit : initial;
  const limit = searching ? searchLimit : listLimit;
  const grow = useCallback(
    (next: number) => {
      if (searching) setSearched({ key: listKey, limit: next });
      else setListLimit(next);
    },
    [searching, listKey]
  );

  // 换一个列表就重新算有没有滑过
  const [scrolledList, setScrolledList] = useState<string>();
  const scrolled = scrolledList === listKey;
  useEffect(() => {
    if (scrolled) return;
    const onScroll = () => {
      if (window.scrollY > 0) setScrolledList(listKey);
    };
    window.addEventListener('scroll', onScroll, { passive: true });
    return () => window.removeEventListener('scroll', onScroll);
  }, [scrolled, listKey]);
  // 只打开看一眼的人停在首屏，不多下载；一开始滑就去取下一批。宽屏一屏放得下整个首屏，不等滑动。
  const need = scrolled || limit > LOBBY_DIRECTORY_HEAD_SIZE ? limit + READ_AHEAD_COUNT : 0;

  return { limit, grow, listLimit, setListLimit, need };
}

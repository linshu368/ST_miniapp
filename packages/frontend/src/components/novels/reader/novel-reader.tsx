'use client';

import { useQueryClient } from '@tanstack/react-query';
import { useRouter } from 'next/navigation';
import { useCallback, useEffect, useRef, useState } from 'react';
import type { NovelDetail } from '@miniapp/shared';

import { prefetchNovelChapter, useNovelDetailQuery, useNovelProgressSaver } from '@/lib/api/novels';
import { useTelegramBackButton } from '@/lib/telegram';
import { READER_THEMES, useNovelReaderStore } from '@/stores/novel-reader-store';
import { useNovelToastStore } from '@/stores/novel-toast-store';
import { NovelToc } from '../novel-detail-sheet';
import { NovelSheet } from '../novel-sheet';
import { NovelToast } from '../novel-toast';
import { ReaderBottomBar, ReaderSettingsSheet, ReaderTopBar } from './reader-chrome';
import { ReaderPageView } from './reader-page-view';
import { ReaderScrollView } from './reader-scroll-view';
import type { ReaderStart } from './reader-types';

/** 退出阅读：回到进来的地方（列表或详情，由列表页恢复详情面板）；直接打开时回小说页 */
function useExit() {
  const router = useRouter();
  return useCallback(() => {
    if (window.history.length > 1) router.back();
    else router.replace('/novels');
  }, [router]);
}

function ReaderMessage({
  text,
  onRetry,
  onBack,
}: {
  text: string;
  onRetry?: () => void;
  onBack: () => void;
}) {
  return (
    <div
      className="flex h-full flex-col items-center justify-center gap-4 px-8 text-center text-sm"
      role={onRetry ? 'alert' : 'status'}
    >
      <p className="opacity-70">{text}</p>
      <div className="flex gap-3">
        <button
          type="button"
          onClick={onBack}
          className="min-h-11 rounded-xl border border-current/30 px-5"
        >
          返回
        </button>
        {onRetry ? (
          <button
            type="button"
            onClick={onRetry}
            className="min-h-11 rounded-xl border border-current/30 px-5"
          >
            重试
          </button>
        ) : null}
      </div>
    </div>
  );
}

/** 阅读位置：起点（URL 指定章 → 服务端进度 → 第 1 章）、当前位置、跳章；同步保存进度并在 70% 处预取下一章 */
function useReaderLocation(
  novelId: string,
  novel: NovelDetail | undefined,
  chapterParam: number | null
) {
  const client = useQueryClient();
  const saveProgress = useNovelProgressSaver(novelId);
  const [start, setStart] = useState<ReaderStart | null>(null);
  const [location, setLocation] = useState({ chapter: 1, position: 0 });
  const prefetched = useRef(new Set<number>());

  useEffect(() => {
    if (!novel || start) return;
    const chapter = Math.min(
      novel.chapter_count,
      Math.max(1, chapterParam ?? novel.progress?.chapter_no ?? 1)
    );
    const position = chapterParam ? 0 : (novel.progress?.position ?? 0);
    setStart({ chapter, position, seq: 0 });
    setLocation({ chapter, position });
  }, [novel, start, chapterParam]);

  const onLocation = useCallback(
    (chapter: number, position: number) => {
      setLocation((prev) =>
        prev.chapter === chapter && Math.abs(prev.position - position) < 0.002
          ? prev
          : { chapter, position }
      );
      saveProgress(chapter, position);
      if (
        position > 0.7 &&
        novel &&
        chapter < novel.chapter_count &&
        !prefetched.current.has(chapter + 1)
      ) {
        prefetched.current.add(chapter + 1);
        void prefetchNovelChapter(client, novelId, chapter + 1);
      }
    },
    [client, novel, novelId, saveProgress]
  );
  const jumpTo = (chapter: number) => {
    setStart((prev) => ({ chapter, position: 0, seq: (prev?.seq ?? 0) + 1 }));
    setLocation({ chapter, position: 0 });
    saveProgress(chapter, 0);
  };
  return { start, location, onLocation, jumpTo };
}

export function NovelReader({
  novelId,
  chapterParam,
}: {
  novelId: string;
  chapterParam: number | null;
}) {
  const exit = useExit();
  const detail = useNovelDetailQuery(novelId);
  const settings = useNovelReaderStore();
  const notice = useNovelToastStore((s) => s.show);
  const [chrome, setChrome] = useState(true);
  const [panel, setPanel] = useState<'toc' | 'settings' | null>(null);
  const novel = detail.data;
  const { start, location, onLocation, jumpTo } = useReaderLocation(novelId, novel, chapterParam);

  useTelegramBackButton(exit, 'page');
  const hydrate = useNovelReaderStore((s) => s.hydrate);
  useEffect(() => hydrate(), [hydrate]);

  const onReading = useCallback(() => setChrome(false), []);
  const onTapCenter = useCallback(() => setChrome((v) => !v), []);
  const jump = (chapter: number) => {
    setPanel(null);
    jumpTo(chapter);
  };

  const theme = READER_THEMES[settings.theme];
  const View = settings.mode === 'page' ? ReaderPageView : ReaderScrollView;
  return (
    <div
      className="fixed inset-0 select-none overflow-hidden [-webkit-touch-callout:none] [touch-action:manipulation]"
      style={{ background: theme.bg, color: theme.fg }}
    >
      {detail.isError ? (
        <ReaderMessage
          text="这本书暂时打不开"
          onRetry={() => void detail.refetch()}
          onBack={exit}
        />
      ) : !novel || !start || !settings.hydrated ? (
        <ReaderMessage text="正在打开…" onBack={exit} />
      ) : (
        <>
          <View
            key={settings.mode}
            novelId={novelId}
            chapterCount={novel.chapter_count}
            start={locationStart(start, location)}
            settings={settings}
            onLocation={onLocation}
            onReading={onReading}
            onTapCenter={onTapCenter}
            onExit={exit}
            onJump={jumpTo}
            onNotice={notice}
          />
          <ReaderTopBar
            novel={novel}
            chapter={location.chapter}
            visible={chrome}
            background={theme.bg}
            onBack={exit}
          />
          <ReaderBottomBar
            chapter={location.chapter}
            chapterCount={novel.chapter_count}
            visible={chrome}
            background={theme.bg}
            night={settings.theme === 'night' || settings.theme === 'green'}
            onJump={jump}
            onToc={() => setPanel('toc')}
            onSettings={() => setPanel('settings')}
            onToggleNight={() =>
              settings.update({ theme: settings.theme === 'night' ? 'paper' : 'night' })
            }
          />
          <NovelSheet open={panel === 'toc'} onClose={() => setPanel(null)} label="目录">
            {panel === 'toc' ? (
              <NovelToc
                chapterCount={novel.chapter_count}
                current={location.chapter}
                onPick={jump}
              />
            ) : null}
          </NovelSheet>
          <ReaderSettingsSheet
            open={panel === 'settings'}
            settings={settings}
            onChange={settings.update}
            onClose={() => setPanel(null)}
          />
        </>
      )}
      <NovelToast />
    </div>
  );
}

/**
 * 切换翻页方式会重挂视图（key=mode）：新视图从当前读到的位置开始，而不是最初的起点。
 * seq 不变，视图把它当作首次挂载的起点。
 */
function locationStart(start: ReaderStart, location: { chapter: number; position: number }) {
  return { chapter: location.chapter, position: location.position, seq: start.seq };
}

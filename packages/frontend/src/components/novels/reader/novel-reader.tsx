'use client';

import { useQueryClient } from '@tanstack/react-query';
import { useRouter } from 'next/navigation';
import { useCallback, useEffect, useRef, useState } from 'react';
import type { NovelDetail } from '@miniapp/shared';

import { prefetchNovelChapter, useNovelDetailQuery, useNovelProgressSaver } from '@/lib/api/novels';
import { markCriticalSettled } from '@/lib/entry-phase';
import { usePageReady } from '@/lib/perf/page-ready';
import { trackInstantInteraction } from '@/lib/perf/action-tracker';
import { useTelegramBackButton } from '@/lib/telegram';
import { READER_THEMES, useNovelReaderStore } from '@/stores/novel-reader-store';
import { useThemeStore } from '@/stores/theme-store';
import { useNovelToastStore } from '@/stores/novel-toast-store';
import { NovelToc } from '../novel-detail-sheet';
import { NovelSheet } from '../novel-sheet';
import { NovelToast } from '../novel-toast';
import { NovelPaywallDialog } from './novel-paywall';
import { ReaderBottomBar, ReaderSettingsSheet, ReaderTopBar } from './reader-chrome';
import { ReaderPageView } from './reader-page-view';
import { ReaderScrollView } from './reader-scroll-view';
import type { ReaderStart } from './reader-types';
import { type TrialScale, useReaderPaywall } from './use-reader-paywall';

/** 退出阅读：回到进来的列表（不重开详情面板）；直接打开时回小说页 */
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

/** 只能试读时的起点：试读内位置；进度在试读之外或从目录点了后面的章 → 直接到试读末尾（弹解锁） */
function trialStart(novel: NovelDetail, chapterParam: number | null, scale: TrialScale) {
  if (scale.beyond || (chapterParam ?? 1) > 1) return 1;
  if (chapterParam) return 0;
  const saved = novel.progress?.chapter_no === 1 ? novel.progress.position : 0;
  return scale.ratio > 0 ? Math.min(1, saved / scale.ratio) : 0;
}

/**
 * 阅读位置：起点（URL 指定章 → 服务端进度 → 第 1 章）、当前位置、跳章；同步保存进度并在 70% 处预取下一章。
 * 只能试读时（scale 非 null）：等第 1 章到了再定起点；进度按全章比例保存，试读之外的进度不覆盖。
 */
function useReaderLocation(
  novelId: string,
  novel: NovelDetail | undefined,
  chapterParam: number | null,
  scale: TrialScale | null | undefined
) {
  const client = useQueryClient();
  const saveProgress = useNovelProgressSaver(novelId);
  const [start, setStart] = useState<ReaderStart | null>(null);
  const [location, setLocation] = useState({ chapter: 1, position: 0 });
  const prefetched = useRef(new Set<number>());
  const scaleRef = useRef(scale);
  scaleRef.current = scale;

  useEffect(() => {
    if (!novel || start || scale === undefined) return;
    if (scale) {
      const position = trialStart(novel, chapterParam, scale);
      setStart({ chapter: 1, position, seq: 0 });
      setLocation({ chapter: 1, position });
      return;
    }
    const chapter = Math.min(
      novel.chapter_count,
      Math.max(1, chapterParam ?? novel.progress?.chapter_no ?? 1)
    );
    const position = chapterParam ? 0 : (novel.progress?.position ?? 0);
    setStart({ chapter, position, seq: 0 });
    setLocation({ chapter, position });
  }, [novel, start, chapterParam, scale]);

  const onLocation = useCallback(
    (chapter: number, position: number) => {
      setLocation((prev) =>
        prev.chapter === chapter && Math.abs(prev.position - position) < 0.002
          ? prev
          : { chapter, position }
      );
      const trial = scaleRef.current;
      if (!trial) saveProgress(chapter, position);
      else if (!trial.beyond) saveProgress(chapter, position * trial.ratio);
      if (
        !trial &&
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

/** 跳章：只能试读时第 2 章起改为弹解锁；解锁成功后接着读（会员过期前读到后面的，回到那一章） */
function useGatedJump(
  gate: ReturnType<typeof useReaderPaywall>,
  novel: NovelDetail | undefined,
  jumpTo: (chapter: number) => void,
  closePanel: () => void,
  notice: (message: string) => void
) {
  const jump = (chapter: number) => {
    closePanel();
    if (gate.viewPaywall && chapter > 1) gate.viewPaywall.open();
    else jumpTo(chapter);
  };
  const onUnlocked = () => {
    gate.closeDialog();
    notice('已解锁，接着读吧');
    const progress = novel?.progress;
    if (gate.scale?.beyond && progress && progress.chapter_no > 1) jumpTo(progress.chapter_no);
  };
  return { jump, onUnlocked };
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
  const appearance = useThemeStore((s) => s.theme);
  const notice = useNovelToastStore((s) => s.show);
  const [chrome, setChrome] = useState(true);
  const [panel, setPanel] = useState<'toc' | 'settings' | null>(null);
  const novel = detail.data;
  const gate = useReaderPaywall(novelId, novel);
  const { start, location, onLocation, jumpTo } = useReaderLocation(
    novelId,
    novel,
    chapterParam,
    gate.scale
  );
  const chapterCount = gate.locked ? 1 : (novel?.chapter_count ?? 1);

  useTelegramBackButton(exit, 'page');
  const hydrate = useNovelReaderStore((s) => s.hydrate);
  useEffect(() => hydrate(), [hydrate]);
  const readerReady = Boolean(novel && start && settings.hydrated);
  usePageReady('/novels/:id/read', readerReady, false, detail.isError);
  useEffect(() => {
    if (readerReady || detail.isError) markCriticalSettled();
  }, [readerReady, detail.isError]);

  const onReading = useCallback(() => setChrome(false), []);
  const onTapCenter = useCallback(() => setChrome((v) => !v), []);
  const { jump, onUnlocked } = useGatedJump(gate, novel, jumpTo, () => setPanel(null), notice);
  const trackedJump = useCallback(
    (chapterNo: number) => {
      trackInstantInteraction('novel_chapter_switch', '/novels/:id/read');
      jump(chapterNo);
    },
    [jump]
  );

  // 昼夜跟 App 走，背景在当前昼夜的两种里选
  const theme = READER_THEMES[appearance === 'night' ? settings.nightBg : settings.dayBg];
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
            chapterCount={chapterCount}
            start={locationStart(start, location)}
            settings={settings}
            chromeVisible={chrome}
            onLocation={onLocation}
            onReading={onReading}
            onTapCenter={onTapCenter}
            onExit={exit}
            onJump={jumpTo}
            onNotice={notice}
            paywall={gate.viewPaywall}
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
            onJump={trackedJump}
            onToc={() => setPanel('toc')}
            onSettings={() => setPanel('settings')}
          />
          <ReaderPanels
            panel={panel}
            chapterCount={novel.chapter_count}
            current={location.chapter}
            locked={gate.locked}
            settings={settings}
            appearance={appearance}
            onJump={trackedJump}
            onClose={() => setPanel(null)}
          />
          {/* 解锁成功后权限先刷新（不再锁定）再回调：弹窗保持挂载，否则成功回调会随卸载丢失 */}
          {gate.paywall ? (
            <NovelPaywallDialog
              open={gate.dialog && gate.locked}
              novelId={novelId}
              paywall={gate.paywall}
              remainingChars={gate.remainingChars}
              onClose={gate.closeDialog}
              onUnlocked={onUnlocked}
            />
          ) : null}
        </>
      )}
      <NovelToast />
    </div>
  );
}

function ReaderPanels({
  panel,
  chapterCount,
  current,
  locked,
  settings,
  appearance,
  onJump,
  onClose,
}: {
  panel: 'toc' | 'settings' | null;
  chapterCount: number;
  current: number;
  locked: boolean;
  settings: ReturnType<typeof useNovelReaderStore.getState>;
  appearance: 'day' | 'night';
  onJump: (chapterNo: number) => void;
  onClose: () => void;
}) {
  const onSettingsChange = useCallback(
    (patch: Parameters<typeof settings.update>[0]) => {
      trackInstantInteraction('novel_reader_setting', '/novels/:id/read');
      settings.update(patch);
    },
    [settings]
  );
  return (
    <>
      <NovelSheet open={panel === 'toc'} onClose={onClose} label="目录">
        {panel === 'toc' ? (
          <NovelToc
            chapterCount={chapterCount}
            current={current}
            lockedFrom={locked ? 2 : null}
            onPick={onJump}
          />
        ) : null}
      </NovelSheet>
      <ReaderSettingsSheet
        open={panel === 'settings'}
        settings={settings}
        appearance={appearance}
        onChange={onSettingsChange}
        onClose={onClose}
      />
    </>
  );
}

/**
 * 切换翻页方式会重挂视图（key=mode）：新视图从当前读到的位置开始，而不是最初的起点。
 * seq 不变，视图把它当作首次挂载的起点。
 */
function locationStart(start: ReaderStart, location: { chapter: number; position: number }) {
  return { chapter: location.chapter, position: location.position, seq: start.seq };
}

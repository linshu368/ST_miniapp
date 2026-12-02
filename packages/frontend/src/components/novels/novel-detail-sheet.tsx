'use client';

import { ChevronLeft, ChevronRight, Lock } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import type { NovelPaywall, NovelSummary } from '@miniapp/shared';

import { HelpButton } from '@/components/ui/help-button';
import { useNovelDetailQuery } from '@/lib/api/novels';
import { cn } from '@/lib/utils';
import { NovelChapterGrid } from './novel-chapter-grid';
import { NovelSheet } from './novel-sheet';
import { NovelLikeButton, NovelTagChips } from './novel-row';

/** 点书卡弹出：书名、标签、简介、开始 / 继续阅读、喜欢、目录。列表数据先画，章数与进度随后补齐。 */
export function NovelDetailSheet({
  novel,
  onClose,
  onRead,
  onTag,
}: {
  novel: NovelSummary | null;
  onClose: () => void;
  onRead: (id: string, chapterNo?: number) => void;
  /** 点标签：看这个标签下的小说 */
  onTag?: (tag: string) => void;
}) {
  const [view, setView] = useState<'detail' | 'toc'>('detail');
  const [shown, setShown] = useState<NovelSummary | null>(novel);
  const detail = useNovelDetailQuery(novel?.id ?? null);
  useEffect(() => {
    if (novel) {
      setShown(novel);
      setView('detail');
    }
  }, [novel]);

  const data = detail.data && detail.data.id === shown?.id ? detail.data : null;
  const merged = shown ? { ...shown, ...(data ?? {}) } : null;
  const progress = data?.progress ?? null;
  const trial = data?.paywall?.access === 'trial' ? data.paywall : null;
  return (
    <NovelSheet
      open={Boolean(novel)}
      onClose={view === 'toc' ? () => setView('detail') : onClose}
      label="小说详情"
    >
      {merged && view === 'detail' ? (
        <div>
          <h2 className="font-serif text-xl font-bold leading-snug">{merged.title}</h2>
          <div className="mt-3">
            <NovelTagChips tags={merged.tags} onPick={onTag} />
          </div>
          <p className="mt-4 text-xs text-muted-foreground">简介</p>
          <p className="mt-1.5 text-sm leading-relaxed text-foreground/85">{merged.summary}…</p>
          <div className="mt-5 flex items-center gap-2.5">
            <button
              type="button"
              onClick={() => onRead(merged.id)}
              data-reply-tour="novel-read"
              className="h-12 flex-1 rounded-full bg-[linear-gradient(110deg,#e3d5b8,#cdbb95)] text-[15px] font-bold text-[#382f20] active:opacity-90"
            >
              {trial
                ? '免费试读'
                : progress
                  ? `继续阅读 · 第 ${progress.chapter_no} 章`
                  : '开始阅读'}
            </button>
            <NovelLikeButton
              novel={merged}
              className="h-12 min-w-16 flex-row gap-1.5 rounded-full border border-border px-4"
            />
          </div>
          {trial ? <TrialNote paywall={trial} /> : null}
          <button
            type="button"
            disabled={!data}
            onClick={() => setView('toc')}
            className="mt-4 flex min-h-12 w-full items-center justify-between border-t border-border text-[13px] text-muted-foreground disabled:opacity-60"
          >
            <span>
              {data
                ? `目录 · 共 ${data.chapter_count} 章`
                : detail.isError
                  ? '目录暂时打不开'
                  : '目录'}
            </span>
            <ChevronRight className="size-4" aria-hidden />
          </button>
        </div>
      ) : null}
      {merged && data && view === 'toc' ? (
        <NovelChapterGrid
          chapterCount={data.chapter_count}
          current={progress?.chapter_no ?? null}
          lockedFrom={trial ? 2 : null}
          onBack={() => setView('detail')}
          onPick={(no) => onRead(merged.id, no)}
        />
      ) : null}
    </NovelSheet>
  );
}

/** 付费书试读：一行短说明，规则收进小问号 */
function TrialNote({ paywall }: { paywall: NovelPaywall }) {
  const [open, setOpen] = useState(false);
  return (
    <div className="mt-2.5 text-center text-[11px] text-muted-foreground">
      <span className="inline-flex items-center gap-0.5">
        会员专享 · 可试读 {paywall.trial_chars} 字
        <HelpButton label="试读" open={open} onToggle={() => setOpen((v) => !v)} />
      </span>
      {open ? (
        <p className="mt-1">
          开通 VIP 畅读人气精选全部小说，或用 {paywall.unlock_credits} 星尘永久解锁这一本
        </p>
      ) : null}
    </div>
  );
}

/** 目录：打开时自动滚到当前章并高亮；lockedFrom 起的章节带锁（点了由调用方弹解锁） */
export function NovelToc({
  chapterCount,
  current,
  lockedFrom = null,
  onPick,
  onBack,
}: {
  chapterCount: number;
  current: number | null;
  lockedFrom?: number | null;
  onPick: (chapterNo: number) => void;
  onBack?: () => void;
}) {
  const currentRef = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    currentRef.current?.scrollIntoView({ block: 'center' });
  }, []);
  return (
    <div>
      <div className="mb-1 flex items-center gap-1">
        {onBack ? (
          <button
            type="button"
            onClick={onBack}
            aria-label="返回详情"
            className="-ml-2 flex size-10 items-center justify-center"
          >
            <ChevronLeft className="size-5" aria-hidden />
          </button>
        ) : null}
        <h2 className="text-[15px] font-semibold">目录 · 共 {chapterCount} 章</h2>
      </div>
      <ul>
        {Array.from({ length: chapterCount }, (_, i) => i + 1).map((no) => (
          <li key={no}>
            <button
              type="button"
              ref={no === current ? currentRef : undefined}
              onClick={() => onPick(no)}
              className={cn(
                'flex min-h-12 w-full items-center justify-between border-b border-foreground/[0.05] text-left text-sm',
                no === current ? 'text-primary' : 'text-foreground'
              )}
            >
              <span>第 {no} 章</span>
              {no === current ? (
                <span className="text-[11px] text-muted-foreground">读到这里</span>
              ) : lockedFrom !== null && no >= lockedFrom ? (
                <Lock className="size-3.5 text-muted-foreground/70" aria-label="需要解锁" />
              ) : null}
            </button>
          </li>
        ))}
      </ul>
    </div>
  );
}

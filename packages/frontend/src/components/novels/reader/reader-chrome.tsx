'use client';

import { ChevronLeft, List, Moon, Sun, Type } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import type { NovelDetail } from '@miniapp/shared';

import { cn } from '@/lib/utils';
import {
  READER_FONT_SIZES,
  READER_LINE_HEIGHTS,
  READER_THEMES,
  type ReaderSettings,
  type ReaderTheme,
} from '@/stores/novel-reader-store';
import { NovelLikeButton } from '../novel-row';
import { NovelSheet } from '../novel-sheet';

export function ReaderTopBar({
  novel,
  chapter,
  visible,
  background,
  onBack,
}: {
  novel: NovelDetail;
  chapter: number;
  visible: boolean;
  background: string;
  onBack: () => void;
}) {
  return (
    <header
      className={cn(
        'absolute inset-x-0 top-0 z-10 flex items-center gap-1 border-b border-current/10 px-2 pb-1 pt-[calc(0.25rem+env(safe-area-inset-top))] transition-[transform,opacity] duration-200 motion-reduce:transition-none',
        visible ? 'translate-y-0 opacity-100' : 'pointer-events-none -translate-y-full opacity-0'
      )}
      style={{ background }}
    >
      <button
        type="button"
        onClick={onBack}
        aria-label="返回"
        className="flex size-11 shrink-0 items-center justify-center"
      >
        <ChevronLeft className="size-6" aria-hidden />
      </button>
      <div className="min-w-0 flex-1">
        <p className="truncate text-sm font-semibold">{novel.title}</p>
        <p className="text-[11px] opacity-60">第 {chapter} 章</p>
      </div>
      <NovelLikeButton novel={novel} showCount={false} idleClassName="text-current opacity-85" />
    </header>
  );
}

/**
 * 底栏展开时把后台回复胶囊抬到底栏上方，免得压住中间的「设置」；收起或离开阅读页时放回去。
 * 用 CSS 变量传给全局胶囊，阅读器不需要知道胶囊在不在。
 */
function useReplyPillLift(visible: boolean) {
  const bar = useRef<HTMLElement>(null);
  useEffect(() => {
    const root = document.documentElement;
    if (visible && bar.current) {
      root.style.setProperty('--reply-pill-lift', `${bar.current.offsetHeight}px`);
    } else root.style.removeProperty('--reply-pill-lift');
    return () => {
      root.style.removeProperty('--reply-pill-lift');
    };
  }, [visible]);
  return bar;
}

/** 底栏：上一章 / 进度条（拖动时气泡显示「第 N 章」，松手跳章）/ 下一章；目录、设置、日夜 */
export function ReaderBottomBar({
  chapter,
  chapterCount,
  visible,
  background,
  night,
  onJump,
  onToc,
  onSettings,
  onToggleNight,
}: {
  chapter: number;
  chapterCount: number;
  visible: boolean;
  background: string;
  night: boolean;
  onJump: (chapter: number) => void;
  onToc: () => void;
  onSettings: () => void;
  onToggleNight: () => void;
}) {
  const [scrub, setScrub] = useState<number | null>(null);
  const bar = useReplyPillLift(visible);
  const value = scrub ?? chapter;
  const fraction = chapterCount > 1 ? (value - 1) / (chapterCount - 1) : 0;
  return (
    <footer
      ref={bar}
      className={cn(
        'absolute inset-x-0 bottom-0 z-10 border-t border-current/10 px-4 pb-[calc(0.75rem+env(safe-area-inset-bottom))] pt-3 transition-[transform,opacity] duration-200 motion-reduce:transition-none',
        visible ? 'translate-y-0 opacity-100' : 'pointer-events-none translate-y-full opacity-0'
      )}
      style={{ background }}
    >
      <div className="flex items-center gap-3 text-xs">
        <button
          type="button"
          disabled={chapter <= 1}
          onClick={() => onJump(chapter - 1)}
          className="min-h-11 px-1 disabled:opacity-40"
        >
          上一章
        </button>
        <div className="relative flex flex-1 items-center">
          {scrub !== null ? (
            <span
              className="pointer-events-none absolute bottom-7 -translate-x-1/2 whitespace-nowrap rounded-lg bg-black/85 px-2.5 py-1 text-xs text-white"
              style={{ left: `calc(${fraction * 100}% + ${(0.5 - fraction) * 16}px)` }}
            >
              第 {value} 章
            </span>
          ) : null}
          <input
            type="range"
            min={1}
            max={Math.max(1, chapterCount)}
            step={1}
            value={value}
            disabled={chapterCount <= 1}
            aria-label="跳到章节"
            onChange={(event) => setScrub(Number(event.target.value))}
            onPointerUp={() => {
              if (scrub !== null && scrub !== chapter) onJump(scrub);
              setScrub(null);
            }}
            onKeyUp={() => {
              if (scrub !== null && scrub !== chapter) onJump(scrub);
              setScrub(null);
            }}
            className="w-full accent-[#d9b382]"
          />
        </div>
        <button
          type="button"
          disabled={chapter >= chapterCount}
          onClick={() => onJump(chapter + 1)}
          className="min-h-11 px-1 disabled:opacity-40"
        >
          下一章
        </button>
      </div>
      <div className="mt-2 flex justify-around text-[11px]">
        <ToolButton label="目录" onClick={onToc} icon={<List className="size-5" aria-hidden />} />
        <ToolButton
          label="设置"
          onClick={onSettings}
          icon={<Type className="size-5" aria-hidden />}
        />
        <ToolButton
          label={night ? '日间' : '夜间'}
          onClick={onToggleNight}
          icon={
            night ? <Sun className="size-5" aria-hidden /> : <Moon className="size-5" aria-hidden />
          }
        />
      </div>
    </footer>
  );
}

function ToolButton({
  label,
  icon,
  onClick,
}: {
  label: string;
  icon: React.ReactNode;
  onClick: () => void;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      className="flex min-h-12 min-w-16 flex-col items-center justify-center gap-0.5 opacity-85"
    >
      {icon}
      {label}
    </button>
  );
}

function SettingRow({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div className="flex items-center justify-between gap-3 border-b border-foreground/[0.05] py-3 text-[13px] last:border-b-0">
      <span>{label}</span>
      <div className="flex items-center gap-2">{children}</div>
    </div>
  );
}

function Pill({
  active,
  children,
  onClick,
  label,
}: {
  active: boolean;
  children: React.ReactNode;
  onClick: () => void;
  label?: string;
}) {
  return (
    <button
      type="button"
      aria-pressed={active}
      aria-label={label}
      onClick={onClick}
      className={cn(
        'min-h-9 min-w-11 rounded-full border px-3 text-[13px]',
        active ? 'border-primary/50 bg-primary/10 text-primary' : 'border-border'
      )}
    >
      {children}
    </button>
  );
}

/** 阅读设置：只占屏幕下方、遮罩很淡，改了立刻生效看得到；记在本机 */
export function ReaderSettingsSheet({
  open,
  settings,
  onChange,
  onClose,
}: {
  open: boolean;
  settings: ReaderSettings;
  onChange: (patch: Partial<ReaderSettings>) => void;
  onClose: () => void;
}) {
  const sizeIndex = READER_FONT_SIZES.indexOf(
    settings.fontSize as (typeof READER_FONT_SIZES)[number]
  );
  const stepSize = (delta: number) => {
    const next =
      READER_FONT_SIZES[Math.min(READER_FONT_SIZES.length - 1, Math.max(0, sizeIndex + delta))];
    if (next) onChange({ fontSize: next });
  };
  return (
    <NovelSheet open={open} onClose={onClose} label="阅读设置" lightMask>
      <h2 className="mb-1 text-[15px] font-semibold">阅读设置</h2>
      <SettingRow label="翻页方式">
        <Pill active={settings.mode === 'scroll'} onClick={() => onChange({ mode: 'scroll' })}>
          上下滚动
        </Pill>
        <Pill active={settings.mode === 'page'} onClick={() => onChange({ mode: 'page' })}>
          左右翻页
        </Pill>
      </SettingRow>
      <SettingRow label="字号">
        <Pill active={false} onClick={() => stepSize(-1)} label="字号减小">
          A-
        </Pill>
        <span className="min-w-7 text-center tabular-nums">{settings.fontSize}</span>
        <Pill active={false} onClick={() => stepSize(1)} label="字号增大">
          A+
        </Pill>
      </SettingRow>
      <SettingRow label="背景">
        {(Object.keys(READER_THEMES) as ReaderTheme[]).map((key) => (
          <button
            key={key}
            type="button"
            aria-label={READER_THEMES[key].name}
            aria-pressed={settings.theme === key}
            onClick={() => onChange({ theme: key })}
            className={cn(
              'size-9 rounded-full border-2',
              settings.theme === key ? 'border-primary' : 'border-border'
            )}
            style={{ background: READER_THEMES[key].bg }}
          />
        ))}
      </SettingRow>
      <SettingRow label="行距">
        {READER_LINE_HEIGHTS.map((item) => (
          <Pill
            key={item.value}
            active={settings.lineHeight === item.value}
            onClick={() => onChange({ lineHeight: item.value })}
          >
            {item.label}
          </Pill>
        ))}
      </SettingRow>
    </NovelSheet>
  );
}

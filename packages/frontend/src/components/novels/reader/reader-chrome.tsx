'use client';

import { ChevronLeft, ChevronRight, List, Type } from 'lucide-react';
import { useEffect, useRef } from 'react';
import type { NovelDetail } from '@miniapp/shared';

import { cn } from '@/lib/utils';
import type { Appearance } from '@/lib/appearance/chat-background';
import {
  DAY_BACKGROUNDS,
  NIGHT_BACKGROUNDS,
  READER_FONT_SIZES,
  READER_LINE_HEIGHTS,
  READER_THEMES,
  type ReaderSettings,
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

/** 底栏：上一章 · 目录 · 设置 · 下一章。章名看顶栏，章内位置看右侧滑块，不再放章节进度条 */
export function ReaderBottomBar({
  chapter,
  chapterCount,
  visible,
  background,
  onJump,
  onToc,
  onSettings,
}: {
  chapter: number;
  chapterCount: number;
  visible: boolean;
  background: string;
  onJump: (chapter: number) => void;
  onToc: () => void;
  onSettings: () => void;
}) {
  const bar = useReplyPillLift(visible);
  return (
    <footer
      ref={bar}
      className={cn(
        'absolute inset-x-0 bottom-0 z-10 flex justify-around border-t border-current/10 px-3 pb-[calc(0.5rem+env(safe-area-inset-bottom))] pt-2 text-[11px] transition-[transform,opacity] duration-200 motion-reduce:transition-none',
        visible ? 'translate-y-0 opacity-100' : 'pointer-events-none translate-y-full opacity-0'
      )}
      style={{ background }}
    >
      <ToolButton
        label="上一章"
        disabled={chapter <= 1}
        onClick={() => onJump(chapter - 1)}
        icon={<ChevronLeft className="size-5" aria-hidden />}
      />
      <ToolButton label="目录" onClick={onToc} icon={<List className="size-5" aria-hidden />} />
      <ToolButton
        label="设置"
        onClick={onSettings}
        icon={<Type className="size-5" aria-hidden />}
      />
      <ToolButton
        label="下一章"
        disabled={chapter >= chapterCount}
        onClick={() => onJump(chapter + 1)}
        icon={<ChevronRight className="size-5" aria-hidden />}
      />
    </footer>
  );
}

function ToolButton({
  label,
  icon,
  disabled,
  onClick,
}: {
  label: string;
  icon: React.ReactNode;
  disabled?: boolean;
  onClick: () => void;
}) {
  return (
    <button
      type="button"
      disabled={disabled}
      onClick={onClick}
      className="flex min-h-12 min-w-16 flex-col items-center justify-center gap-0.5 opacity-85 disabled:opacity-35"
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

/** 背景：只列当前昼夜能用的两种（昼夜在「我的」里切），夜间、白天各记一个 */
function BackgroundPicker({
  appearance,
  settings,
  onChange,
}: {
  appearance: Appearance;
  settings: ReaderSettings;
  onChange: (patch: Partial<ReaderSettings>) => void;
}) {
  const options =
    appearance === 'night'
      ? NIGHT_BACKGROUNDS.map((key) => ({
          key,
          active: settings.nightBg === key,
          pick: () => onChange({ nightBg: key }),
        }))
      : DAY_BACKGROUNDS.map((key) => ({
          key,
          active: settings.dayBg === key,
          pick: () => onChange({ dayBg: key }),
        }));
  return options.map(({ key, active, pick }) => (
    <button
      key={key}
      type="button"
      aria-label={READER_THEMES[key].name}
      aria-pressed={active}
      onClick={pick}
      className={cn('size-9 rounded-full border-2', active ? 'border-primary' : 'border-border')}
      style={{ background: READER_THEMES[key].bg }}
    />
  ));
}

/** 阅读设置：只占屏幕下方、遮罩很淡，改了立刻生效看得到；记在本机 */
export function ReaderSettingsSheet({
  open,
  settings,
  appearance,
  onChange,
  onClose,
}: {
  open: boolean;
  settings: ReaderSettings;
  appearance: Appearance;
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
        <BackgroundPicker appearance={appearance} settings={settings} onChange={onChange} />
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

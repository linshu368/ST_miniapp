'use client';

import {
  useEffect,
  useMemo,
  useRef,
  type CSSProperties,
  type MouseEventHandler,
  type ReactNode,
} from 'react';
import { ChevronLeft } from 'lucide-react';
import { useReadableInk } from '@/lib/advanced-chat/readable-ink';
import { scopeAdvancedCss } from '@/lib/advanced-chat/scope-css';
import { useAdvancedChatStore } from '@/stores/advanced-chat-store';

/**
 * 大世界卡对话页的画面。对话页和编辑页的预览用的是同一份，作者在预览里看到的才是玩家看到的：
 * 部件名、层级、底色要改就改这里，不要在预览里另写一份。
 */
export function AdvancedStage({
  height,
  customCss,
  backgroundUrl,
  header,
  content,
  footer,
  backLabel,
  onBack,
  onClickCapture,
  children,
}: {
  height: string;
  customCss: string;
  backgroundUrl: string | null;
  header: ReactNode;
  content: ReactNode;
  footer: ReactNode;
  backLabel: string;
  /** null = 不显示返回键：内嵌在编辑页里试聊时没有地方可返回 */
  onBack: (() => void) | null;
  onClickCapture?: MouseEventHandler;
  /** 盖在画面上、作者的 CSS 管不到的东西 */
  children?: ReactNode;
}) {
  const css = useMemo(() => scopeAdvancedCss(customCss, { scope: '#advanced-chat' }), [customCss]);
  const { style, background } = useStageStyle(height, backgroundUrl);
  const page = useRef<HTMLDivElement>(null);
  useReadableInk(page, css);
  return (
    <div
      className="relative overflow-hidden bg-background text-foreground"
      style={style}
      onClickCapture={onClickCapture}
    >
      {/* 单独一层：作者的内容层级再高也盖不住返回键和我们的弹窗 */}
      <div className="absolute inset-0 isolate z-0">
        {css ? <style>{css}</style> : null}
        <div
          ref={page}
          id="advanced-chat"
          // 作者常给所有按钮加内边距，图标不许缩，不然顶栏和发送按钮只剩一个色块
          // 底色、字色在这一层再取一次：作者改了 body 里的 --background、--foreground，整页要跟着变
          className="flex h-full flex-col bg-background bg-[image:var(--advanced-background)] bg-cover bg-center text-foreground [&_.bd-chat-input-wrap_svg]:shrink-0 [&_.bd-topbar_svg]:shrink-0"
          style={background}
        >
          <div className="bd-immersive bd-immersive-active relative flex min-h-0 flex-1 flex-col">
            {header}
            <div className="bd-content-area relative flex min-h-0 flex-1 flex-col" data-bd-w="sm">
              {content}
            </div>
          </div>
          {footer}
        </div>
      </div>
      {onBack ? (
        <button
          type="button"
          aria-label={backLabel}
          onClick={onBack}
          className="absolute left-1 top-[calc(env(safe-area-inset-top)+0.375rem)] z-10 flex size-11 items-center justify-center rounded-full active:scale-95"
        >
          <span className="flex size-9 items-center justify-center rounded-full bg-background/60">
            <ChevronLeft className="size-5" strokeWidth={2.2} aria-hidden />
          </span>
        </button>
      ) : null}
      {children}
    </div>
  );
}

function useStageStyle(height: string, backgroundUrl: string | null) {
  const hydrate = useAdvancedChatStore((state) => state.hydrate);
  useEffect(() => hydrate(), [hydrate]);
  const look = useAdvancedChatStore((state) => state.prefs.look);
  return useMemo(() => {
    // 底色盖在图上，盖得越实背景越淡；写在作者能改的那一层，盖的才是作者定的底色
    const veil = `hsl(var(--background) / ${1 - look.background / 100})`;
    const style: CSSProperties & Record<`--${string}`, string | number> = {
      height,
      '--reply-scale': look.font / 100,
      '--advanced-line': look.line,
      '--advanced-bubble': look.bubble / 100,
    };
    const background: CSSProperties & Record<`--${string}`, string> = {
      '--advanced-background': backgroundUrl
        ? `linear-gradient(${veil}, ${veil}), url(${JSON.stringify(backgroundUrl)})`
        : 'none',
    };
    return { style, background };
  }, [height, look, backgroundUrl]);
}

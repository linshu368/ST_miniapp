'use client';

import {
  createContext,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  type CSSProperties,
  type MouseEventHandler,
  type ReactNode,
} from 'react';
import { createPortal } from 'react-dom';
import { ChevronLeft } from 'lucide-react';
import type { AdvancedChatView } from '@miniapp/shared';
import { useReadableInk } from '@/lib/advanced-chat/readable-ink';
import { CHUNSHUI_REM_PX } from '@/lib/advanced-chat/scope-css';
import { scopeStageCss } from '@/lib/advanced-chat/stage-css';
import { useAdvancedChatStore } from '@/stores/advanced-chat-store';

type Place = 'overlay' | 'dock';
const PlacesContext = createContext<Record<Place, HTMLElement | null>>({
  overlay: null,
  dock: null,
});

/**
 * 内容区里要显示、但不归作者管的东西（回到最新、已复制的开局条）放到内容区外面去画：
 * 作者给 `button` 写的样式只在内容区里生效，留在里面会被撑变形。overlay 浮在内容上，dock 排在内容和输入栏之间。
 */
export function OutsideContent({ place, children }: { place: Place; children: ReactNode }) {
  const target = useContext(PlacesContext)[place];
  return target ? createPortal(children, target) : null;
}

/**
 * 大世界卡对话页的画面。对话页和编辑页的预览用的是同一份，作者在预览里看到的才是玩家看到的：
 * 部件名、层级、底色要改就改这里，不要在预览里另写一份。
 * 顶栏和输入栏用我们自己的底色，作者的背景图和底色只铺中间，和春水手机版一致。
 */
export function AdvancedStage({
  height,
  customCss,
  modCss = '',
  origin,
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
  /** 玩家启用的 MOD 的样式，排在卡的后面。都是照春水写的，rem 不跟着卡的来源换。 */
  modCss?: string;
  /** 卡从哪个平台来的，决定作者写的 rem 有多大 */
  origin: AdvancedChatView['origin'];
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
  const css = useMemo(
    () =>
      [
        scopeStageCss(customCss, origin === 'fengyue' ? undefined : CHUNSHUI_REM_PX),
        scopeStageCss(modCss, CHUNSHUI_REM_PX),
      ]
        .filter(Boolean)
        .join('\n'),
    [customCss, modCss, origin]
  );
  const { style, image } = useStageStyle(height, backgroundUrl);
  const page = useRef<HTMLDivElement>(null);
  useReadableInk(page, css, backgroundUrl);
  const [overlay, setOverlay] = useState<HTMLElement | null>(null);
  const [dock, setDock] = useState<HTMLElement | null>(null);
  const places = useMemo(() => ({ overlay, dock }), [overlay, dock]);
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
          // 作者可以点名改顶栏和输入栏，加了内边距图标也不许缩，不然只剩一个色块
          className="flex h-full flex-col bg-background text-foreground [&_.bd-chat-input-wrap_svg]:shrink-0 [&_.bd-topbar_svg]:shrink-0"
        >
          {header}
          <div className="bd-immersive bd-immersive-active relative isolate flex min-h-0 flex-1 flex-col">
            {image ? (
              <div
                data-stage-image
                aria-hidden
                className="pointer-events-none absolute inset-0 bg-cover bg-center"
                style={image}
              />
            ) : null}
            <div className="bd-content-area relative flex min-h-0 flex-1 flex-col" data-bd-w="sm">
              <PlacesContext.Provider value={places}>{content}</PlacesContext.Provider>
            </div>
            <div ref={setOverlay} className="contents" />
          </div>
          <div className="shrink-0 border-t border-border/60">
            <div ref={setDock} />
            {footer}
          </div>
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
    const style: CSSProperties & Record<`--${string}`, string | number> = {
      height,
      '--reply-scale': look.font / 100,
      '--advanced-line': look.line,
      '--advanced-bubble': look.bubble / 100,
    };
    // 越淡越露出下面的底色：作者写了用作者的，没写用我们的
    const image: CSSProperties | null = backgroundUrl
      ? {
          backgroundImage: `url(${JSON.stringify(backgroundUrl)})`,
          opacity: look.background / 100,
        }
      : null;
    return { style, image };
  }, [height, look, backgroundUrl]);
}

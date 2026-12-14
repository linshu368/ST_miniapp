'use client';

import { useMemo, useRef, useState, type MouseEvent, type TouchEvent } from 'react';
import DOMPurify, { type Config as SanitizeConfig } from 'dompurify';
import { ArrowLeft, LoaderCircle, RotateCcw, X, ZoomIn, ZoomOut } from 'lucide-react';
import { Converter } from 'showdown';
import { creatorAssistantAssetUrl, useCreatorAssistantDocQuery } from '@/lib/api/creator-assistant';
import { resolveManualRelativePath } from './route-scope';

const manualConverter = new Converter({
  simpleLineBreaks: true,
  strikethrough: true,
  literalMidWordUnderscores: true,
  tables: true,
  ghCodeBlocks: true,
});

const MANUAL_SANITIZE: SanitizeConfig = {
  ALLOWED_TAGS: [
    'h1',
    'h2',
    'h3',
    'h4',
    'p',
    'br',
    'strong',
    'em',
    'del',
    'code',
    'pre',
    'blockquote',
    'ul',
    'ol',
    'li',
    'hr',
    'table',
    'thead',
    'tbody',
    'tr',
    'th',
    'td',
    'a',
    'img',
  ],
  ALLOWED_ATTR: ['href', 'src', 'alt', 'title', 'id', 'class'],
};

const DOC_PROSE_CLASS =
  'manual-doc-prose text-[13.5px] leading-7 text-foreground [&_a]:font-medium [&_a]:text-primary [&_a]:underline [&_a]:underline-offset-2 [&_blockquote]:my-3 [&_blockquote]:rounded-r-xl [&_blockquote]:border-l-2 [&_blockquote]:border-primary/50 [&_blockquote]:bg-secondary/40 [&_blockquote]:px-3 [&_blockquote]:py-2 [&_blockquote]:text-xs [&_blockquote]:leading-6 [&_blockquote]:text-muted-foreground [&_code]:rounded [&_code]:bg-secondary [&_code]:px-1.5 [&_code]:py-0.5 [&_code]:text-[12px] [&_h1]:mb-3 [&_h1]:text-lg [&_h1]:font-bold [&_h2]:mb-2 [&_h2]:mt-5 [&_h2]:border-b [&_h2]:border-border/60 [&_h2]:pb-1.5 [&_h2]:text-[15px] [&_h2]:font-bold [&_h3]:mb-1.5 [&_h3]:mt-4 [&_h3]:text-[14px] [&_h3]:font-semibold [&_hr]:my-4 [&_hr]:border-border/60 [&_img]:my-3 [&_img]:w-full [&_img]:cursor-zoom-in [&_img]:rounded-xl [&_img]:border [&_img]:border-border/70 [&_li]:my-1 [&_ol]:my-2 [&_ol]:list-decimal [&_ol]:pl-5 [&_p]:my-2 [&_pre]:my-3 [&_pre]:overflow-x-auto [&_pre]:rounded-xl [&_pre]:bg-secondary/70 [&_pre]:p-3 [&_pre]:text-[12px] [&_pre]:leading-6 [&_table]:my-3 [&_table]:block [&_table]:w-full [&_table]:overflow-x-auto [&_table]:border-collapse [&_table]:text-xs [&_td]:border [&_td]:border-border/70 [&_td]:px-2.5 [&_td]:py-1.5 [&_th]:border [&_th]:border-border/70 [&_th]:bg-secondary/60 [&_th]:px-2.5 [&_th]:py-1.5 [&_th]:text-left [&_th]:font-semibold [&_ul]:my-2 [&_ul]:list-disc [&_ul]:pl-5';

function rewriteManualImageUrls(
  markdown: string,
  currentDocPath: string,
  assetUrlBuilder: (assetPath: string) => string
): string {
  return markdown.replace(/!\[([^\]]*)\]\(([^)]+)\)/g, (full, alt: string, rawSrc: string) => {
    const resolved = resolveManualRelativePath(currentDocPath, rawSrc);
    if (!resolved || !resolved.endsWith('.svg')) return full;
    return `![${alt}](${assetUrlBuilder(resolved)})`;
  });
}

function ImagePinchLightbox({
  src,
  alt,
  onClose,
}: {
  src: string;
  alt: string;
  onClose: () => void;
}) {
  const [scale, setScale] = useState(1);
  const pinchStartRef = useRef<{ dist: number; scale: number } | null>(null);

  const clampScale = (v: number) => Math.min(4, Math.max(1, Number(v.toFixed(2))));

  const onTouchStart = (e: TouchEvent<HTMLDivElement>) => {
    if (e.touches.length === 2) {
      const dx = e.touches[0]!.clientX - e.touches[1]!.clientX;
      const dy = e.touches[0]!.clientY - e.touches[1]!.clientY;
      pinchStartRef.current = { dist: Math.hypot(dx, dy), scale };
    }
  };

  const onTouchMove = (e: TouchEvent<HTMLDivElement>) => {
    if (e.touches.length === 2 && pinchStartRef.current) {
      const dx = e.touches[0]!.clientX - e.touches[1]!.clientX;
      const dy = e.touches[0]!.clientY - e.touches[1]!.clientY;
      const dist = Math.hypot(dx, dy);
      if (pinchStartRef.current.dist > 0) {
        setScale(clampScale(pinchStartRef.current.scale * (dist / pinchStartRef.current.dist)));
      }
    }
  };

  const onTouchEnd = () => {
    pinchStartRef.current = null;
  };

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label="全屏查看示意图"
      className="fixed inset-0 z-[70] flex flex-col bg-black/92 text-white"
    >
      <div className="flex items-center justify-between border-b border-white/15 px-4 py-3">
        <span className="truncate pr-3 text-xs text-white/80">
          {alt || '示意图'} · 双指可缩放（{Math.round(scale * 100)}%）
        </span>
        <div className="flex shrink-0 items-center gap-1.5">
          <button
            type="button"
            aria-label="缩小"
            onClick={() => setScale((s) => clampScale(s - 0.5))}
            className="flex size-9 items-center justify-center rounded-lg bg-white/10"
          >
            <ZoomOut className="size-4" />
          </button>
          <button
            type="button"
            aria-label="放大"
            onClick={() => setScale((s) => clampScale(s + 0.5))}
            className="flex size-9 items-center justify-center rounded-lg bg-white/10"
          >
            <ZoomIn className="size-4" />
          </button>
          <button
            type="button"
            aria-label="重置缩放"
            onClick={() => setScale(1)}
            className="flex size-9 items-center justify-center rounded-lg bg-white/10"
          >
            <RotateCcw className="size-4" />
          </button>
          <button
            type="button"
            aria-label="关闭全屏图"
            onClick={onClose}
            className="flex size-9 items-center justify-center rounded-lg bg-white/15"
          >
            <X className="size-4" />
          </button>
        </div>
      </div>

      <div
        className="flex flex-1 items-start justify-center overflow-auto p-3"
        onTouchStart={onTouchStart}
        onTouchMove={onTouchMove}
        onTouchEnd={onTouchEnd}
      >
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img
          src={src}
          alt={alt}
          style={{ width: `${scale * 100}%`, maxWidth: 'none' }}
          className="rounded-xl bg-white"
        />
      </div>
    </div>
  );
}

export function CreatorAssistantDocViewer({
  docPath,
  fallbackTitle,
  onBack,
  onNavigateDoc,
  useDocQuery = useCreatorAssistantDocQuery,
  assetUrlBuilder = creatorAssistantAssetUrl,
}: {
  docPath: string;
  fallbackTitle?: string;
  onBack: () => void;
  onNavigateDoc: (nextPath: string) => void;
  useDocQuery?: typeof useCreatorAssistantDocQuery;
  assetUrlBuilder?: (assetPath: string) => string;
}) {
  const query = useDocQuery(docPath);
  const [zoomImage, setZoomImage] = useState<{ src: string; alt: string } | null>(null);

  const html = useMemo(() => {
    if (typeof window === 'undefined' || !query.data?.markdown) return '';
    const withImages = rewriteManualImageUrls(query.data.markdown, docPath, assetUrlBuilder);
    return DOMPurify.sanitize(manualConverter.makeHtml(withImages), MANUAL_SANITIZE);
  }, [query.data?.markdown, docPath, assetUrlBuilder]);

  const onProseClick = (e: MouseEvent<HTMLDivElement>) => {
    const target = e.target as HTMLElement | null;
    if (!target) return;
    if (target.tagName === 'IMG') {
      const img = target as HTMLImageElement;
      if (img.src) setZoomImage({ src: img.src, alt: img.alt || '' });
      return;
    }
    const anchor = target.closest('a');
    if (!anchor) return;
    const href = anchor.getAttribute('href') ?? '';
    if (href.startsWith('#')) {
      e.preventDefault();
      document.getElementById(href.slice(1))?.scrollIntoView({ behavior: 'smooth' });
      return;
    }
    const resolved = resolveManualRelativePath(docPath, href);
    if (resolved && resolved.endsWith('.md')) {
      e.preventDefault();
      onNavigateDoc(resolved);
    }
  };

  return (
    <div className="absolute inset-0 z-20 flex flex-col bg-popover">
      <div className="flex items-center gap-2 border-b border-border px-4 py-3">
        <button
          type="button"
          onClick={onBack}
          className="inline-flex min-h-9 shrink-0 items-center gap-1 text-xs font-semibold text-primary"
        >
          <ArrowLeft className="size-4" />
          返回
        </button>
        <h3 className="min-w-0 flex-1 truncate text-[13.5px] font-semibold text-foreground">
          {query.data?.title || fallbackTitle || '手册阅读'}
        </h3>
      </div>

      <div className="flex-1 overflow-y-auto px-4 pb-8 pt-4">
        {query.isPending ? (
          <div className="flex items-center justify-center gap-2 py-12 text-xs text-muted-foreground">
            <LoaderCircle className="size-4 animate-spin" />
            正在打开文档…
          </div>
        ) : query.isError || !query.data ? (
          <div className="py-12 text-center text-xs text-muted-foreground">
            <p>这篇文档暂时没打开</p>
            <button
              type="button"
              onClick={() => void query.refetch()}
              className="mt-3 rounded-xl border border-border px-4 py-2 text-primary"
            >
              重新加载
            </button>
          </div>
        ) : (
          <>
            <p className="mb-3 rounded-xl bg-secondary/50 px-3 py-1.5 text-[11px] text-muted-foreground">
              提示：文中示意图点一下即可全屏放大、双指缩放查看
            </p>
            <div
              className={DOC_PROSE_CLASS}
              onClick={onProseClick}
              dangerouslySetInnerHTML={{ __html: html }}
            />
          </>
        )}
      </div>

      {zoomImage ? (
        <ImagePinchLightbox
          src={zoomImage.src}
          alt={zoomImage.alt}
          onClose={() => setZoomImage(null)}
        />
      ) : null}
    </div>
  );
}

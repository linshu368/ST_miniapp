'use client';

import { useEffect, useRef, useState, type ReactNode } from 'react';
import { createPortal } from 'react-dom';

const BLANK = '<!doctype html><html lang="zh"><head></head><body style="margin:0"></body></html>';
const STYLES = 'style, link[rel="stylesheet"]';

/** 样式文件都到了再往里画，不然会先闪一下没有样式的画面 */
function stylesLoaded(page: Document): Promise<unknown> {
  return Promise.all(
    [...page.querySelectorAll<HTMLLinkElement>('link[rel="stylesheet"]')]
      .filter((link) => !link.sheet)
      .map(
        (link) =>
          new Promise((resolve) => {
            link.addEventListener('load', resolve, { once: true });
            link.addEventListener('error', resolve, { once: true });
          })
      )
  );
}

/** 把主页面的样式和昼夜跟进小窗口；之后新加载的样式也要跟上。 */
function mirrorPage(target: Document): () => void {
  const root = document.documentElement;
  const copies = new Map<Element, Element>();
  const sync = () => {
    target.documentElement.className = root.className;
    if (root.dataset.surface) target.documentElement.dataset.surface = root.dataset.surface;
    const sources = new Set(document.head.querySelectorAll(STYLES));
    for (const [source, copy] of copies)
      if (!sources.has(source)) {
        copy.remove();
        copies.delete(source);
      }
    for (const source of sources) {
      const copy = copies.get(source);
      if (copy?.textContent === source.textContent) continue;
      const next = target.importNode(source, true);
      if (copy) copy.replaceWith(next);
      else target.head.append(next);
      copies.set(source, next);
    }
  };
  sync();
  const observer = new MutationObserver(sync);
  observer.observe(document.head, { childList: true, subtree: true, characterData: true });
  observer.observe(root, { attributes: true, attributeFilter: ['class', 'data-surface'] });
  return () => observer.disconnect();
}

/**
 * 一块指定大小的屏幕。画进单独的窗口而不是直接缩放，媒体查询、vw、贴边定位和手机配色才会按这块屏幕算，
 * 和玩家手机上看到的一样。
 */
export function DeviceFrame({
  title,
  width,
  height,
  scale,
  children,
}: {
  title: string;
  width: number;
  height: number;
  scale: number;
  children: ReactNode;
}) {
  const frame = useRef<HTMLIFrameElement>(null);
  const [page, setPage] = useState<Document | null>(null);
  const [ready, setReady] = useState(false);
  useEffect(() => {
    if (!page) return;
    let left = false;
    const stop = mirrorPage(page);
    void stylesLoaded(page).then(() => {
      if (!left) setReady(true);
    });
    return () => {
      left = true;
      stop();
    };
  }, [page]);
  return (
    <div style={{ width: width * scale, height: height * scale }} className="overflow-hidden">
      <iframe
        ref={frame}
        title={title}
        srcDoc={BLANK}
        onLoad={() => setPage(frame.current?.contentDocument ?? null)}
        className="block origin-top-left border-0"
        style={{ width, height, transform: scale === 1 ? undefined : `scale(${scale})` }}
      />
      {page && ready ? createPortal(children, page.body) : null}
    </div>
  );
}

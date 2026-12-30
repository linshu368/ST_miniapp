import { useCallback, useRef, useState } from 'react';

/** 量一个元素现在多大，窗口或分隔条一动就更新。 */
export function useBoxSize() {
  const [size, setSize] = useState({ width: 0, height: 0 });
  const observer = useRef<ResizeObserver | null>(null);
  const box = useCallback((node: HTMLElement | null) => {
    observer.current?.disconnect();
    if (!node) return;
    observer.current = new ResizeObserver(() =>
      setSize((now) =>
        now.width === node.clientWidth && now.height === node.clientHeight
          ? now
          : { width: node.clientWidth, height: node.clientHeight }
      )
    );
    observer.current.observe(node);
  }, []);
  return { box, ...size };
}

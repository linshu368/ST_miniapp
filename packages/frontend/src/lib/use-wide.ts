import { useSyncExternalStore } from 'react';
import { PC_MEDIA } from './pc-media';

const query = () => (typeof window.matchMedia === 'function' ? window.matchMedia(PC_MEDIA) : null);

function subscribe(onChange: () => void): () => void {
  const media = query();
  // 旧 WebView 没有 addEventListener，那种机器也不会是电脑宽屏
  media?.addEventListener?.('change', onChange);
  return () => media?.removeEventListener?.('change', onChange);
}

/** 只在两种排法结构不同时用；光是样式不同用 `pc:`，免得首屏闪一下。 */
export function useWide(): boolean {
  return useSyncExternalStore(
    subscribe,
    () => query()?.matches ?? false,
    () => false
  );
}

'use client';

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { ADVANCED_FRAME_SANDBOX, advancedFrameDocument } from '@/lib/advanced-chat/frame-script';
import { cn } from '@/lib/utils';
import { useAdvancedChatStore } from '@/stores/advanced-chat-store';

const MIN_HEIGHT = 200;
const MAX_HEIGHT = 20_000;
const MAX_COPY_CHARS = 100_000;

/** 滚出去再回来时先按上次的高度占位，不会跳 */
const knownHeights = new Map<string, number>();

/**
 * 安卓系统 WebView 太旧时，壳的原生接口会对所有子窗口开放，挡不住作者脚本，这种机器上不运行。
 */
export function canRunAuthorScripts(): boolean {
  if (typeof window === 'undefined') return false;
  const bridge = (window as { androidBridge?: { addEventListener?: unknown } }).androidBridge;
  return !bridge || typeof bridge.addEventListener === 'function';
}

/** 作者写的完整网页：放在读不到登录信息、碰不到原生接口的窗口里，只收高度和复制两种消息。 */
export function AdvancedFrame({
  html,
  title,
  fit,
  frameKey,
  onCopy,
  className,
}: {
  html: string;
  title: string;
  /** 高度跟着内容走；引导页是固定高度、里面自己滚 */
  fit: boolean;
  frameKey: string;
  onCopy: (text: string) => void;
  className?: string;
}) {
  const ref = useRef<HTMLIFrameElement>(null);
  const [height, setHeight] = useState(() => knownHeights.get(frameKey) ?? MIN_HEIGHT);
  const zoom = useAdvancedChatStore((state) => state.prefs.look.font) / 100;
  // 只在打开时写进网页；之后改字号发消息进去，重新加载会丢掉里面填到一半的东西
  const openingZoom = useRef(zoom);
  const srcDoc = useMemo(
    () => advancedFrameDocument(html, fit ? openingZoom.current : null),
    [html, fit]
  );
  const copyRef = useRef(onCopy);
  copyRef.current = onCopy;

  useEffect(() => {
    const receive = (event: MessageEvent<unknown>) => {
      if (!ref.current || event.source !== ref.current.contentWindow) return;
      const data = event.data as { type?: unknown; value?: unknown } | null;
      if (data?.type === 'height' && typeof data.value === 'number' && fit) {
        const next = Math.min(MAX_HEIGHT, Math.max(MIN_HEIGHT, Math.ceil(data.value) || 0));
        knownHeights.set(frameKey, next);
        setHeight(next);
      } else if (data?.type === 'copy' && typeof data.value === 'string') {
        copyRef.current(data.value.slice(0, MAX_COPY_CHARS));
      }
    };
    // 消息发给装着它的那个窗口：编辑页的预览画在内嵌的小窗口里，不是最外层
    const host = ref.current?.ownerDocument.defaultView ?? window;
    host.addEventListener('message', receive);
    return () => host.removeEventListener('message', receive);
  }, [fit, frameKey]);

  const sendZoom = useCallback(() => {
    if (fit) ref.current?.contentWindow?.postMessage({ type: 'zoom', value: zoom }, '*');
  }, [fit, zoom]);
  useEffect(sendZoom, [sendZoom]);

  if (!canRunAuthorScripts()) {
    return (
      <p className="rounded-xl border border-border bg-card px-4 py-6 text-center text-[13px] text-muted-foreground">
        系统 WebView 版本过旧，更新后才能显示这部分内容
      </p>
    );
  }
  return (
    <iframe
      ref={ref}
      title={title}
      srcDoc={srcDoc}
      onLoad={sendZoom}
      sandbox={ADVANCED_FRAME_SANDBOX}
      allow="autoplay"
      referrerPolicy="no-referrer"
      className={cn('message-fullpage-frame block w-full border-0', className)}
      // 深色主题下不声明会被铺成白底
      style={{ colorScheme: 'light', ...(fit ? { height } : {}) }}
    />
  );
}

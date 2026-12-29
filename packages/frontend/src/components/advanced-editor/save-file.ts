import { copyText } from '@/components/continuations/continuation-share-link';
import { isTelegramHost } from '@/lib/auth/session';

/**
 * 把导出的 JSON 交给用户。Telegram 和安卓壳的 WebView 不支持网页下载，改走系统分享；
 * 分享也不行就复制到剪贴板。返回实际用的方式，由页面给出对应提示。
 */
export async function saveJsonFile(
  name: string,
  json: string
): Promise<'saved' | 'shared' | 'copied' | 'failed' | 'cancelled'> {
  const safeName = `${
    name
      .replace(/[\\/:*?"<>|\s]+/g, ' ')
      .trim()
      .slice(0, 60) || '未命名'
  }.json`;
  const embedded = isTelegramHost() || 'androidBridge' in window;
  if (!embedded) {
    const url = URL.createObjectURL(new Blob([json], { type: 'application/json' }));
    const link = document.createElement('a');
    link.href = url;
    link.download = safeName;
    link.click();
    window.setTimeout(() => URL.revokeObjectURL(url), 10_000);
    return 'saved';
  }
  const file = new File([json], safeName, { type: 'application/json' });
  if (navigator.canShare?.({ files: [file] })) {
    try {
      await navigator.share({ files: [file] });
      return 'shared';
    } catch (cause) {
      if (cause instanceof DOMException && cause.name === 'AbortError') return 'cancelled';
    }
  }
  return (await copyText(json)) ? 'copied' : 'failed';
}

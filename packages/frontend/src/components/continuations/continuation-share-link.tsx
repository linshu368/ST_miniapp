'use client';

import { useState } from 'react';
import { Check, Copy, Eye, Send } from 'lucide-react';
import { CONTINUATION_LINK_QUERY_KEY } from '@miniapp/shared';
import { Dialog, DialogContent, DialogDescription, DialogTitle } from '@/components/ui/dialog';
import { detectRuntimeClientSurface } from '@/lib/policy/runtime-surface';
import { useTelegramBackButton } from '@/lib/telegram';
import { openTelegramCommunity } from '@/lib/telegram/hooks';

/** 续章在 App 里的地址：大厅打开详情。 */
export function continuationPath(id: string): string {
  return `/characters?${CONTINUATION_LINK_QUERY_KEY}=${id}`;
}

/** 发给别人的链接：Telegram 里用小程序直达链接，网页和安卓用网页地址。 */
export function continuationShareLink(id: string, telegramLink: string | null): string {
  if (detectRuntimeClientSurface() === 'telegram' && telegramLink) return telegramLink;
  return `${window.location.origin}${continuationPath(id)}`;
}

export async function copyText(text: string): Promise<boolean> {
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch {
    return false;
  }
}

/** 发给好友：Telegram 打开转发面板；网页和安卓用系统分享，没有就复制。返回 'copied' 时提示已复制。 */
export async function sendToFriend(
  link: string,
  title: string
): Promise<'sent' | 'copied' | 'failed'> {
  if (detectRuntimeClientSurface() === 'telegram') {
    const url = `https://t.me/share/url?url=${encodeURIComponent(link)}&text=${encodeURIComponent(title)}`;
    if (openTelegramCommunity(url)) return 'sent';
  } else if (typeof navigator.share === 'function') {
    try {
      await navigator.share({ title, url: link });
      return 'sent';
    } catch (error) {
      // 用户自己取消分享不算失败，也不该再自动复制。
      if (error instanceof DOMException && error.name === 'AbortError') return 'sent';
    }
  }
  return (await copyText(link)) ? 'copied' : 'failed';
}

/** 发布成功：发给好友 / 复制链接 / 去看看。 */
export function ContinuationPublishedDialog({
  published,
  onClose,
  onView,
}: {
  published: { id: string; title: string; link: string } | null;
  onClose: () => void;
  onView: (id: string) => void;
}) {
  const [notice, setNotice] = useState('');
  useTelegramBackButton(published ? onClose : null, 'dialog');
  const flash = (text: string) => {
    setNotice(text);
    window.setTimeout(() => setNotice(''), 1800);
  };
  return (
    <Dialog open={Boolean(published)} onOpenChange={(open) => (open ? undefined : onClose())}>
      <DialogContent className="w-[calc(100%-3rem)] max-w-[320px] rounded-3xl p-6 text-center">
        <div className="mx-auto grid size-12 place-items-center rounded-full bg-gradient-to-br from-primary to-rose text-primary-foreground">
          <Check className="size-6" strokeWidth={2.6} />
        </div>
        <DialogTitle className="mt-3 text-[16px]">续章发布了</DialogTitle>
        <DialogDescription className="mt-1 text-[12px]">
          别人接着玩，消耗星尘的 15% 归你
        </DialogDescription>
        {published ? (
          <div className="mt-5 space-y-2">
            <button
              type="button"
              onClick={async () => {
                const result = await sendToFriend(published.link, published.title);
                if (result === 'copied') flash('链接已复制');
                if (result === 'failed') flash('没能打开分享，请用复制链接');
              }}
              className="flex min-h-11 w-full items-center justify-center gap-1.5 rounded-2xl bg-gradient-to-r from-primary to-rose text-[14px] font-semibold text-primary-foreground"
            >
              <Send className="size-4" />
              发给好友
            </button>
            <div className="grid grid-cols-2 gap-2">
              <button
                type="button"
                onClick={async () =>
                  flash((await copyText(published.link)) ? '链接已复制' : '复制失败')
                }
                className="flex min-h-11 items-center justify-center gap-1.5 rounded-2xl bg-secondary text-[13px]"
              >
                <Copy className="size-4" />
                复制链接
              </button>
              <button
                type="button"
                onClick={() => onView(published.id)}
                className="flex min-h-11 items-center justify-center gap-1.5 rounded-2xl bg-secondary text-[13px]"
              >
                <Eye className="size-4" />
                去看看
              </button>
            </div>
          </div>
        ) : null}
        <p role="status" className="mt-2 min-h-4 text-[11px] text-muted-foreground">
          {notice}
        </p>
      </DialogContent>
    </Dialog>
  );
}

'use client';

import { useEffect, useState } from 'react';
import { createPortal } from 'react-dom';
import { Share2 } from 'lucide-react';
import type { ConversationContinuationShare } from '@miniapp/shared';
import { useContinuationBadgeTapMutation } from '@/lib/api/continuations';
import { useFeature } from '@/lib/policy/use-feature';
import { cn } from '@/lib/utils';

/** 不能分享时点图标的提示：说清还差什么，不写长句。 */
export function shareBlockedText(share: ConversationContinuationShare): string {
  switch (share.reason) {
    case 'turns_not_enough':
      return `再聊 ${share.remaining_turns} 轮就能分享`;
    case 'own_turns_not_enough':
      return `接手后再聊 ${share.remaining_turns} 轮就能分享`;
    case 'card_not_public':
      return '原卡没公开，暂时不能分享';
    case 'test_session':
      return '试聊不能分享';
    default:
      return '这段对话暂时不能分享';
  }
}

/**
 * 聊天顶栏的续章分享图标：满 40 轮（接手来的再聊 100 轮）才能分享，不够时点了提示还差几轮。
 * 「15%」角标按账号计次，点满 3 次后不再显示。
 */
export function ContinuationShareButton({
  conversationId,
  share,
  onOpen,
}: {
  conversationId: string | null;
  share: ConversationContinuationShare | null | undefined;
  onOpen: () => void;
}) {
  const feature = useFeature('chat.continuation_share');
  const badgeTap = useContinuationBadgeTapMutation(conversationId);
  const [notice, setNotice] = useState('');
  useEffect(() => {
    if (!notice) return;
    const timer = window.setTimeout(() => setNotice(''), 1800);
    return () => window.clearTimeout(timer);
  }, [notice]);
  if (!feature.enabled || !share || share.reason === 'test_session') return null;
  return (
    <>
      <button
        type="button"
        aria-label="分享续章"
        onClick={() => {
          if (share.show_badge && !badgeTap.isPending) badgeTap.mutate();
          if (share.can_share) onOpen();
          else setNotice(shareBlockedText(share));
        }}
        className={cn(
          'relative flex h-11 w-9 shrink-0 items-center justify-center rounded-full transition-colors hover:bg-muted active:scale-95',
          share.can_share ? 'text-primary' : 'text-muted-foreground hover:text-foreground'
        )}
      >
        <Share2 className="size-[18px]" strokeWidth={2} aria-hidden />
        {share.show_badge ? (
          <span className="pointer-events-none absolute -right-1 top-1 rounded-full bg-gradient-to-r from-primary to-rose px-1 text-[9px] font-bold leading-[14px] text-primary-foreground shadow-[0_2px_6px_rgba(0,0,0,0.2)]">
            15%
          </span>
        ) : null}
      </button>
      {notice
        ? createPortal(
            <div
              role="status"
              className="pointer-events-none fixed inset-x-0 top-[calc(env(safe-area-inset-top)+4.5rem)] z-50 flex justify-center px-6"
            >
              <span className="rounded-full bg-foreground/85 px-4 py-2 text-[13px] text-background shadow-lg">
                {notice}
              </span>
            </div>,
            document.body
          )
        : null}
    </>
  );
}

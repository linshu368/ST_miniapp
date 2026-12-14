'use client';

import { cn } from '@/lib/utils';

/** AI玩法助手专属二次元形象（秘境星象小魔女），同时服务 Next.js 与 Web 双端。 */
export function PlayerAssistantAvatar({ className }: { className?: string }) {
  return (
    /* eslint-disable-next-line @next/next/no-img-element */
    <img
      src="/player-assistant-avatar.jpg"
      alt="AI玩法助手"
      draggable={false}
      className={cn('pointer-events-none size-full object-cover', className)}
    />
  );
}

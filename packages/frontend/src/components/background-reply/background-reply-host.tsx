'use client';

import { useBackgroundReplyStore } from '@/stores/background-reply-store';
import { ReplyPill } from './reply-pill';
import { ReplyTour } from './reply-tour';
import { ReplyWatcher } from './reply-watcher';

/**
 * 后台回复宿主：入口后台阶段之后由 providers 动态挂载。
 * 没有跟踪、也没有引导时只订阅 store，不渲染任何东西、不发请求。
 */
export function BackgroundReplyHost() {
  const replies = useBackgroundReplyStore((state) => state.replies);
  const touring = useBackgroundReplyStore((state) => state.tour !== null);
  return (
    <>
      {replies
        .filter((reply) => reply.readyAt === null)
        .map((reply) => (
          <ReplyWatcher key={reply.sessionId} reply={reply} />
        ))}
      <ReplyPill />
      {touring ? <ReplyTour /> : null}
    </>
  );
}

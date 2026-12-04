/**
 * Web 游客先聊的额度（2026-12-04 用户定）：所有角色合计 5 轮；重新生成不算轮，但总生成最多 10 次。
 * 额度先查后发：前端同一时刻只有一轮在发，极端并发最多多出一轮，可以接受（成本另有每日游客名额兜底）。
 */
import {
  GUEST_CHAT_GENERATION_LIMIT,
  GUEST_CHAT_TURN_LIMIT,
  type GuestChatUsage,
} from '@miniapp/shared';
import { ConversationHistoryRepository } from '../../infrastructure/repositories/ConversationHistoryRepository.js';
import { ConversationRepositoryError } from '../../infrastructure/repositories/conversation-errors.js';
import type { RequestLogger } from '../../lib/logger.js';

let historyRepository: ConversationHistoryRepository | null = null;
const history = () => (historyRepository ??= new ConversationHistoryRepository());

export async function readGuestChatUsage(
  userId: string,
  counts?: { turns: number; generations: number }
): Promise<GuestChatUsage> {
  const { turns, generations } = counts ?? (await history().countUserTurns(userId));
  return {
    used: Math.min(turns, GUEST_CHAT_TURN_LIMIT),
    limit: GUEST_CHAT_TURN_LIMIT,
    exhausted: turns >= GUEST_CHAT_TURN_LIMIT || generations >= GUEST_CHAT_GENERATION_LIMIT,
  };
}

/** 发消息要轮数和生成次数都没满；重新生成只看生成次数。满了抛 guest_turn_limit（403）。 */
export async function assertGuestTurnAllowed(
  userId: string,
  mode: 'send' | 'regenerate',
  log: RequestLogger
): Promise<void> {
  const { turns, generations } = await history().countUserTurns(userId);
  const blocked =
    generations >= GUEST_CHAT_GENERATION_LIMIT ||
    (mode === 'send' && turns >= GUEST_CHAT_TURN_LIMIT);
  if (!blocked) return;
  log.biz.info(
    { event: 'conversation.guest.limit_reached', userId, turns, generations, mode },
    '游客聊满额度，请他注册'
  );
  throw new ConversationRepositoryError('guest_turn_limit', '游客聊满额度');
}

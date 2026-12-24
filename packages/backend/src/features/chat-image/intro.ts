import { CHAT_IMAGE_INTRO_MAX_REPLIES, type ChatImageIntro } from '@miniapp/shared';
import {
  USER_MARK_KEYS,
  UserMarksRepository,
} from '../../infrastructure/repositories/UserMarksRepository.js';

const marks = new UserMarksRepository();
const { chatImageIntroSeen: SEEN, chatImageIntroDismissed: DISMISSED } = USER_MARK_KEYS;

/** 免费张还在才引导：画成过的人（含正在画第一张的）已经知道这个入口。 */
export async function readChatImageIntro(
  userId: string,
  freeTrialsRemaining: number
): Promise<ChatImageIntro | null> {
  if (freeTrialsRemaining <= 0) return null;
  const states = await marks.read(userId, [SEEN, DISMISSED]);
  const seen = states.get(SEEN)?.count ?? 0;
  if (states.get(DISMISSED)?.count || seen >= CHAT_IMAGE_INTRO_MAX_REPLIES) return null;
  return { seen_replies: seen };
}

export async function recordChatImageIntro(
  userId: string,
  event: 'seen' | 'dismissed'
): Promise<void> {
  await marks.touch(userId, event === 'seen' ? SEEN : DISMISSED);
}

import {
  CHARACTER_WISH_REJECTION_CODES,
  type CharacterWishLinkFailureReason,
  type CharacterWishRejectionCode,
} from '@miniapp/shared';
import type { DbFunctionError } from '../../lib/db.js';

type RejectionReason = keyof typeof CHARACTER_WISH_REJECTION_CODES;

/**
 * 心愿函数的报错。只保留 SQLSTATE 和数据库自己定义的拒绝常量：
 * 数据库原文可能带用户填写的内容，不能进日志或响应。
 */
export class CharacterWishDbError extends Error {
  readonly code: string | null;
  /** 有悬赏的心愿拒绝回应/撤回/分配的原因（P0409 + 固定常量）。 */
  readonly rejection: RejectionReason | null;
  /** 余额不足（P0001 + MAIN_CREDITS_INSUFFICIENT），发布悬赏时出现。 */
  readonly insufficientCredits: boolean;
  constructor(error: DbFunctionError) {
    super('Character wish database call failed');
    this.name = 'CharacterWishDbError';
    this.code = error.code;
    this.rejection =
      error.code === 'P0409' && error.message in CHARACTER_WISH_REJECTION_CODES
        ? (error.message as RejectionReason)
        : null;
    this.insufficientCredits =
      error.code === 'P0001' &&
      (error.message === 'MAIN_CREDITS_INSUFFICIENT' ||
        error.message === 'TOTAL_CREDITS_INSUFFICIENT');
  }
}

export function wishRejectionCode(error: unknown): CharacterWishRejectionCode | null {
  return error instanceof CharacterWishDbError && error.rejection
    ? CHARACTER_WISH_REJECTION_CODES[error.rejection]
    : null;
}

const REJECTION_MESSAGES: Record<CharacterWishRejectionCode, string> = {
  WISH_BOUNTY_CLOSED: '这条悬赏已经截止征集',
  WISH_CARD_NOT_NEW: '悬赏只收心愿发出后新发布的作品',
  WISH_ALREADY_RESPONDED: '每位作者只能用一张卡回应这条悬赏',
  WISH_OWN: '不能回应自己的心愿',
  WISH_BOUNTY_LOCKED: '已经有作品回应，悬赏不能撤回',
  WISH_BOUNTY_NOT_ALLOCATING: '这条悬赏现在不在分配阶段，请刷新查看',
};

export function wishRejectionMessage(code: CharacterWishRejectionCode): string {
  return REJECTION_MESSAGES[code];
}

const LINK_REASONS: Partial<Record<CharacterWishRejectionCode, CharacterWishLinkFailureReason>> = {
  WISH_BOUNTY_CLOSED: 'closed',
  WISH_CARD_NOT_NEW: 'card_not_new',
  WISH_ALREADY_RESPONDED: 'already_responded',
  WISH_OWN: 'own_wish',
};

/** 发布后关联心愿失败时告诉作者原因；其余失败统一 unavailable。 */
export function wishLinkFailureReason(error: unknown): CharacterWishLinkFailureReason {
  const code = wishRejectionCode(error);
  return (code && LINK_REASONS[code]) || 'unavailable';
}

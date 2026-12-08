import { create } from 'zustand';
import { guestChatExhausted, hasGuestChat, isGuest } from './session';
import { trackWebFunnel } from '@/lib/growth/web-growth';

/** 为什么弹登录：决定抽屉标题。新老用户同一个入口，所以标题都说"注册后"。 */
export type LoginReason =
  | 'account'
  | 'chat'
  /** 游客聊满 5 轮：只能注册，不再给游客入口 */
  | 'chat-limit'
  | 'favorite'
  | 'like'
  | 'comment'
  | 'create'
  | 'unlock'
  | 'pay'
  | 'feature';

export const LOGIN_TITLES: Record<LoginReason, string> = {
  account: '登录 / 注册',
  chat: '注册后就能开始聊天',
  'chat-limit': '已经聊了 5 轮',
  favorite: '注册后就能收藏',
  like: '注册后就能点赞',
  comment: '注册后就能评论',
  create: '注册后就能创作',
  unlock: '注册后就能解锁',
  pay: '注册后就能开通',
  feature: '注册后就能用',
};

interface LoginSheetState {
  reason: LoginReason | null;
  /** 选了「先以游客身份聊聊」之后接着做的事（比如进对话）；只有 chat 原因会带 */
  afterGuest: (() => void) | null;
  open: (reason: LoginReason, afterGuest?: () => void) => void;
  close: () => void;
}

export const useLoginSheet = create<LoginSheetState>((set) => ({
  reason: null,
  afterGuest: null,
  // 已经开着就不换标题：一次点击可能连带好几个请求被拦。
  open: (reason, afterGuest) =>
    set((state) => {
      if (state.reason) return state;
      trackWebFunnel('login_sheet_shown', { properties: { reason } });
      if (reason === 'chat-limit') trackWebFunnel('guest_turn_limit_hit');
      return { reason, afterGuest: afterGuest ?? null };
    }),
  close: () => set({ reason: null, afterGuest: null }),
}));

/**
 * 进对话前调用。账号直接进；Web 游客已有临时身份且没聊满也直接进（5 轮内不再弹）；
 * 聊满了弹只能注册的抽屉；还没身份时弹注册抽屉，下面带「先以游客身份聊聊」，选了再接着进。
 */
export function requireChatAccess(proceed: () => void): void {
  if (!isGuest()) return proceed();
  if (!hasGuestChat()) return useLoginSheet.getState().open('chat', proceed);
  if (guestChatExhausted()) return useLoginSheet.getState().open('chat-limit');
  proceed();
}

/** 游客要做实际操作前调用：是游客就弹登录并返回 false，调用方直接 return。 */
export function requireAccount(reason: LoginReason = 'feature'): boolean {
  if (!isGuest()) return true;
  useLoginSheet.getState().open(reason);
  return false;
}

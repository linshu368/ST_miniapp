import { create } from 'zustand';
import { isGuest } from './session';

/** 为什么弹登录：决定抽屉标题。新老用户同一个入口，所以标题都说"注册后"。 */
export type LoginReason =
  | 'account'
  | 'chat'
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
  open: (reason: LoginReason) => void;
  close: () => void;
}

export const useLoginSheet = create<LoginSheetState>((set) => ({
  reason: null,
  // 已经开着就不换标题：一次点击可能连带好几个请求被拦。
  open: (reason) => set((state) => (state.reason ? state : { reason })),
  close: () => set({ reason: null }),
}));

/** 游客要做实际操作前调用：是游客就弹登录并返回 false，调用方直接 return。 */
export function requireAccount(reason: LoginReason = 'feature'): boolean {
  if (!isGuest()) return true;
  useLoginSheet.getState().open(reason);
  return false;
}

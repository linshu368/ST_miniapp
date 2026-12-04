import type { ChatSession } from '@miniapp/shared';
import { useConversationsQuery } from '@/lib/api/conversations';
import { useIsGuest, useProductAuth } from '@/lib/auth/session';
import { requireChatAccess } from '@/lib/auth/login-sheet';

interface ChatEntryOptions {
  characterId: string;
  open: boolean;
  /** 详情已加载的角色 id；还没拿到时按钮不可点。 */
  readyId: string | undefined;
  inConversation: boolean;
  entering: boolean;
  onClose: () => void;
  onEnter: (characterId: string, sessionId?: string) => void;
}

function latestSession(sessions: ChatSession[] | undefined): ChatSession | undefined {
  const at = (item: ChatSession) => Date.parse(item.last_message_at ?? item.created_at);
  return sessions
    ?.filter((session) => session.message_count > 0)
    .reduce<
      ChatSession | undefined
    >((latest, item) => (!latest || at(item) > at(latest) ? item : latest), undefined);
}

/**
 * 角色详情底部的聊天入口：读这个角色最近一次对话，算按钮文字和能不能点。
 * Web 游客还没临时身份时没有对话记录可读：不发请求，按钮一律「开始对话」，点了弹注册（带游客选项）。
 * 选过游客后和账号一样读自己的对话。
 */
export function useChatEntry(options: ChatEntryOptions) {
  const { characterId, open, readyId, inConversation, entering, onClose, onEnter } = options;
  const hasChat = useProductAuth((state) => Boolean(state.session));
  const guest = useIsGuest() && !hasChat;
  const history = useConversationsQuery(characterId, open && !inConversation && !guest);
  const lastSession = latestSession(history.data?.sessions);
  const label = inConversation
    ? '回到对话'
    : entering
      ? '正在进入…'
      : guest
        ? '开始对话'
        : history.isPending
          ? '读取对话中…'
          : history.isError
            ? '重新加载'
            : lastSession
              ? '继续对话'
              : '开始对话';
  const disabled = !readyId || entering || (!inConversation && !guest && history.isPending);
  const enter = () => {
    if (inConversation) {
      onClose();
      return;
    }
    if (guest) {
      // 刚选游客时还没读过对话记录，直接开新对话。
      requireChatAccess(() => readyId && onEnter(readyId));
      return;
    }
    if (history.isError) {
      void history.refetch();
      return;
    }
    if (readyId && history.isSuccess) requireChatAccess(() => onEnter(readyId, lastSession?.id));
  };
  return { failed: history.isError, lastSession, label, disabled, enter };
}

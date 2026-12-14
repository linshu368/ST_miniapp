import type { PlayerAssistantPageKind } from '@miniapp/shared';

const CHAT_PAGE_RE = /^\/chat\/[^/]+$/;

export interface PlayerAssistantRouteMatch {
  page: PlayerAssistantPageKind;
  /** 仅发现大厅、对话列表与我的页面允许悬浮球；聊天页严禁出现悬浮球（入口收在工具箱与顶栏侧边）。 */
  showFab: boolean;
}

/**
 * AI玩法助手页面白名单：
 * - /characters（发现大厅）、/chats（对话列表）与 /profile（我的）：支持悬浮球 + 抽屉；
 * - /chat/[characterId]（具体角色聊天页，排除 /test 试聊与 /voice 子页）：仅挂载抽屉（绝不出现悬浮球）；
 * - /profile/support（人工支持页）：仅挂载抽屉（绝不出现悬浮球），便于等待人工回复期间继续向 AI 提问。
 */
export function resolvePlayerAssistantPage(
  pathname: string | null | undefined
): PlayerAssistantRouteMatch | null {
  if (!pathname) return null;
  const clean = pathname.length > 1 ? pathname.replace(/\/+$/, '') : pathname;

  if (clean === '/characters') return { page: 'lobby', showFab: true };
  if (clean === '/chats') return { page: 'chats', showFab: true };
  if (clean === '/profile') return { page: 'profile', showFab: true };
  if (clean === '/profile/support') return { page: 'support', showFab: false };
  if (CHAT_PAGE_RE.test(clean)) return { page: 'chat', showFab: false };
  return null;
}

import type { TabId } from '@miniapp/shared';
import {
  BookIcon,
  ChatIcon,
  NibIcon,
  PersonIcon,
  SparkIcon,
  TicketIcon,
  type NavIcon,
} from './nav-icons';

export interface TabMeta {
  id: TabId;
  href: string;
  label: string;
  Icon: NavIcon;
}

/** 底部 TabBar 静态注册表：可见项、顺序与居中项由 ClientPolicy.navigation 动态决定。 */
export const TAB_REGISTRY: Record<TabId, TabMeta> = {
  novels: { id: 'novels', href: '/novels', label: '小说', Icon: BookIcon },
  dramas: { id: 'dramas', href: '/dramas', label: '剧场', Icon: TicketIcon },
  chats: { id: 'chats', href: '/chats', label: '对话', Icon: ChatIcon },
  characters: { id: 'characters', href: '/characters', label: '秘境', Icon: SparkIcon },
  creation: { id: 'creation', href: '/creation', label: '创作', Icon: NibIcon },
  profile: { id: 'profile', href: '/profile', label: '我的', Icon: PersonIcon },
};

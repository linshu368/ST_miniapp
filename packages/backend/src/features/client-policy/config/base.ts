import {
  DEFAULT_NAVIGATION_TABS,
  type ClientPolicy,
  type ClientPolicyFeatures,
  type ClientPolicyRoutes,
  type NavigationPolicy,
} from '@miniapp/shared';
import { config } from '../../../platform/config.js';

export interface SurfacePolicyOverride {
  revision: string;
  navigation?: Partial<NavigationPolicy>;
  routes?: ClientPolicyRoutes;
  features?: Partial<ClientPolicyFeatures>;
}

export const BASE_NAVIGATION: NavigationPolicy = {
  tabs: [...DEFAULT_NAVIGATION_TABS],
  default_tab: 'characters',
  center_tab: 'characters',
};

export const BASE_FEATURES: ClientPolicyFeatures = {
  'auth.email': { state: 'hidden' },
  'auth.telegram': { state: 'hidden' },
  'payment.checkout': { state: 'enabled' },
  'profile.account_switch': { state: 'hidden' },
  'profile.community': { state: 'enabled' },
  'profile.invite': { state: 'enabled' },
  'novels.entry': { state: 'enabled' },
  'drama.entry': { state: 'enabled' },
  'chat.continuation_share': { state: 'enabled' },
  'chat.image': { state: 'enabled' },
  // 2026-12-24 起先下线，恢复时改成 enabled（前端 lib/policy/defaults.ts 同步）
  'chat.voice': { state: 'hidden' },
  // 开发期间只在测试环境打开；上线时改成 enabled（前端 lib/policy/defaults.ts 同步）
  'creation.advanced': { state: config.database.target === 'production' ? 'hidden' : 'enabled' },
};

export const BASE_TELEGRAM_IDENTITY_REQUIRED: ClientPolicy['telegram_identity_required'] = [
  'community',
  'invite',
  'bot',
];

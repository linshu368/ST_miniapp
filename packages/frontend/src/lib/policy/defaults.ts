import { DEFAULT_NAVIGATION_TABS, type ClientPolicy, type ClientSurface } from '@miniapp/shared';
import { detectRuntimeClientSurface } from './runtime-surface';

/** 检测当前运行端；统一委托 runtime-surface.ts 保持多处读取口径一致。 */
export function currentClientSurface(): ClientSurface {
  return detectRuntimeClientSurface();
}

const DEFAULT_NAVIGATION: ClientPolicy['navigation'] = {
  tabs: [...DEFAULT_NAVIGATION_TABS],
  default_tab: 'characters',
  center_tab: 'characters',
};

/**
 * 按端保守缺省策略（Fail-Closed）：接口加载中或降级时使用。
 * Record<ClientSurface, ClientPolicy> 确保新增端时编译器强制补齐对应默认策略。
 */
export const SURFACE_DEFAULT_POLICIES: Record<ClientSurface, ClientPolicy> = {
  telegram: {
    schema_version: 1,
    revision: 'default-telegram',
    surface: 'telegram',
    authentication: { email: false, telegram: true },
    web_checkout: false,
    telegram_identity_required: ['community', 'invite', 'bot'],
    navigation: DEFAULT_NAVIGATION,
    routes: {},
    features: {
      'auth.email': { state: 'hidden' },
      'auth.telegram': { state: 'enabled' },
      'payment.checkout': { state: 'enabled' },
      'profile.account_switch': { state: 'hidden' },
      'profile.community': { state: 'enabled' },
      'profile.invite': { state: 'enabled' },
      'novels.entry': { state: 'enabled' },
      'drama.entry': { state: 'enabled' },
      'chat.continuation_share': { state: 'enabled' },
      'chat.image': { state: 'enabled' },
      'chat.voice': { state: 'hidden' },
      'creation.advanced': { state: 'enabled' },
    },
  },
  web: {
    schema_version: 1,
    revision: 'default-web',
    surface: 'web',
    authentication: { email: false, telegram: false },
    web_checkout: false,
    telegram_identity_required: ['community', 'invite', 'bot'],
    navigation: DEFAULT_NAVIGATION,
    routes: {},
    features: {
      'auth.email': { state: 'hidden' },
      'auth.telegram': { state: 'hidden' },
      'payment.checkout': { state: 'disabled', reason: '支付功能暂未开放' },
      'profile.account_switch': { state: 'enabled' },
      'profile.community': { state: 'enabled' },
      'profile.invite': { state: 'enabled' },
      'novels.entry': { state: 'enabled' },
      'drama.entry': { state: 'enabled' },
      'chat.continuation_share': { state: 'enabled' },
      'chat.image': { state: 'enabled' },
      'chat.voice': { state: 'hidden' },
      'creation.advanced': { state: 'enabled' },
    },
  },
  android: {
    schema_version: 1,
    revision: 'default-android',
    surface: 'android',
    authentication: { email: false, telegram: false },
    web_checkout: false,
    telegram_identity_required: ['community', 'invite', 'bot'],
    navigation: DEFAULT_NAVIGATION,
    routes: {},
    features: {
      'auth.email': { state: 'hidden' },
      'auth.telegram': { state: 'hidden' },
      'payment.checkout': { state: 'disabled', reason: '支付功能暂未开放' },
      'profile.account_switch': { state: 'enabled' },
      'profile.community': { state: 'enabled' },
      'profile.invite': { state: 'enabled' },
      'novels.entry': { state: 'enabled' },
      'drama.entry': { state: 'enabled' },
      'chat.continuation_share': { state: 'enabled' },
      'chat.image': { state: 'enabled' },
      'chat.voice': { state: 'hidden' },
      'creation.advanced': { state: 'enabled' },
    },
  },
};

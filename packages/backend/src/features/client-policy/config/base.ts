import type {
  ClientPolicy,
  ClientPolicyFeatures,
  ClientPolicyRoutes,
  NavigationPolicy,
} from '@miniapp/shared';

export interface SurfacePolicyOverride {
  revision: string;
  navigation?: Partial<NavigationPolicy>;
  routes?: ClientPolicyRoutes;
  features?: Partial<ClientPolicyFeatures>;
}

export const BASE_NAVIGATION: NavigationPolicy = {
  tabs: ['dramas', 'chats', 'characters', 'creation', 'profile'],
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
  'drama.entry': { state: 'enabled' },
};

export const BASE_TELEGRAM_IDENTITY_REQUIRED: ClientPolicy['telegram_identity_required'] = [
  'community',
  'invite',
  'bot',
];

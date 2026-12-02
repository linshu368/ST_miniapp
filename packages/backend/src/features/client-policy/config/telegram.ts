import type { SurfacePolicyOverride } from './base.js';

/** Telegram Mini App 静态端策略：原生 initData 认证，无站外退出/切号入口。 */
export const telegramSurfacePolicy: SurfacePolicyOverride = {
  revision: 'telegram-v1',
  features: {
    'auth.email': { state: 'hidden' },
    'auth.telegram': { state: 'enabled' },
    'profile.account_switch': { state: 'hidden' },
  },
};

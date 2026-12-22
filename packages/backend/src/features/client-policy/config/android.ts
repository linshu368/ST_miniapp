import type { SurfacePolicyOverride } from './base.js';

/** Android 端静态策略基线：实际认证与支付开关由 envCapabilitiesPlugin 按部署配置叠加。 */
export const androidSurfacePolicy: SurfacePolicyOverride = {
  revision: 'android-app-v1',
  features: {
    'auth.email': { state: 'enabled' },
    'auth.telegram': { state: 'enabled' },
    'payment.checkout': { state: 'enabled' },
    'profile.account_switch': { state: 'enabled' },
  },
};

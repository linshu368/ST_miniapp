import type { SurfacePolicyOverride } from './base.js';

/** Web/H5 静态端策略：实际认证与支付开关由 envCapabilitiesPlugin 按部署配置叠加。 */
export const webSurfacePolicy: SurfacePolicyOverride = {
  revision: 'web-h5-v1',
  features: {
    'auth.email': { state: 'enabled' },
    'auth.telegram': { state: 'enabled' },
    'profile.account_switch': { state: 'enabled' },
  },
};

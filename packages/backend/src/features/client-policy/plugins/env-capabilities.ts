import { getProductAuthConfig, getWebPaymentConfig } from '../../../platform/runtime-config.js';
import { config } from '../../../platform/config.js';
import { oidcConfig } from '../../product-auth/oidc.js';
import type { PolicyPlugin } from './types.js';

/** 叠加部署环境变量与能力就绪度，未就绪能力按 fail-closed 自动降级。 */
export const envCapabilitiesPlugin: PolicyPlugin = (policy, ctx) => {
  const auth = getProductAuthConfig();
  const webCheckoutReady = Boolean(getWebPaymentConfig());
  const emailReady = ctx.surface === 'web' && auth.emailEnabled;
  const telegramReady = ctx.surface === 'telegram' || Boolean(oidcConfig());
  const checkoutReady =
    ctx.surface === 'web' ? config.payment.enabled && webCheckoutReady : config.payment.enabled;

  return {
    ...policy,
    authentication: {
      email: emailReady,
      telegram: telegramReady,
    },
    web_checkout: webCheckoutReady,
    features: {
      ...policy.features,
      'auth.email': emailReady ? { state: 'enabled' } : { state: 'hidden' },
      'auth.telegram': telegramReady ? { state: 'enabled' } : { state: 'hidden' },
      'payment.checkout': checkoutReady
        ? { state: 'enabled' }
        : { state: 'disabled', reason: '支付功能暂未开放' },
    },
  };
};

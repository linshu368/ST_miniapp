import {
  getAndroidPaymentConfig,
  getProductAuthConfig,
  getWebPaymentConfig,
} from '../../../platform/runtime-config.js';
import { config } from '../../../platform/config.js';
import { oidcConfig } from '../../product-auth/oidc.js';
import type { PolicyPlugin } from './types.js';

/** 叠加部署环境变量与能力就绪度，未就绪能力按 fail-closed 自动降级。 */
export const envCapabilitiesPlugin: PolicyPlugin = (policy, ctx) => {
  const auth = getProductAuthConfig();
  const webCheckoutReady = Boolean(getWebPaymentConfig());
  const androidCheckoutReady = Boolean(getAndroidPaymentConfig());
  const isStandalone = ctx.surface === 'web' || ctx.surface === 'android';
  const emailReady = isStandalone && auth.emailEnabled;
  const telegramReady =
    ctx.surface === 'telegram' ||
    (ctx.surface === 'web' && Boolean(oidcConfig())) ||
    (ctx.surface === 'android' &&
      policy.features['auth.telegram'].state === 'enabled' &&
      Boolean(oidcConfig()));
  const checkoutReady =
    ctx.surface === 'web'
      ? config.payment.enabled && webCheckoutReady
      : ctx.surface === 'android'
        ? config.payment.enabled && androidCheckoutReady
        : config.payment.enabled;

  return {
    ...policy,
    authentication: {
      email: emailReady,
      telegram: telegramReady,
    },
    web_checkout: ctx.surface === 'android' ? androidCheckoutReady : webCheckoutReady,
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

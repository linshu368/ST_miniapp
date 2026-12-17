import { normalizeConfiguredOrigin } from '../lib/cors.js';

export function productOrigins(value: string): string[] {
  const origins = value
    .split(',')
    .map((origin) => origin.trim())
    .filter(Boolean);
  try {
    return origins.every(
      (origin) => origin.startsWith('https://') && normalizeConfiguredOrigin(origin) === origin
    )
      ? origins
      : [];
  } catch {
    return [];
  }
}

export function webPaymentPreset(config: {
  webPaymentEnabled: boolean;
  origins: string[];
  webPaymentReturn: string;
  webOrigin: string;
}) {
  try {
    const callback = new URL(config.webPaymentReturn);
    const origin = normalizeConfiguredOrigin(config.webOrigin);
    if (
      !config.webPaymentEnabled ||
      !config.origins.includes(origin) ||
      config.webOrigin !== origin ||
      callback.protocol !== 'https:' ||
      callback.username ||
      callback.password ||
      callback.search ||
      callback.hash ||
      callback.pathname !== '/api/payment/return/web'
    )
      return null;
    return { returnUrl: callback.toString(), origin };
  } catch {
    return null;
  }
}

export function androidPaymentPreset(config: {
  androidPaymentEnabled: boolean;
  androidPaymentReturn: string;
}) {
  try {
    const callback = new URL(config.androidPaymentReturn);
    // 严格锁定 HTTPS 且路径精确为 /api/payment/return/android，防止配置误指向开放重定向。
    if (
      !config.androidPaymentEnabled ||
      callback.protocol !== 'https:' ||
      callback.username ||
      callback.password ||
      callback.search ||
      callback.hash ||
      callback.pathname !== '/api/payment/return/android'
    )
      return null;
    return { returnUrl: callback.toString() };
  } catch {
    return null;
  }
}

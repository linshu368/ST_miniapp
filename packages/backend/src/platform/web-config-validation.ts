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

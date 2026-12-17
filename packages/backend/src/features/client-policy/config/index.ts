import type { ClientPolicy, ClientSurface } from '@miniapp/shared';
import {
  BASE_FEATURES,
  BASE_NAVIGATION,
  BASE_TELEGRAM_IDENTITY_REQUIRED,
  type SurfacePolicyOverride,
} from './base.js';
import { androidSurfacePolicy } from './android.js';
import { telegramSurfacePolicy } from './telegram.js';
import { webSurfacePolicy } from './web.js';

/** 强类型端配置注册表：新增 CLIENT_SURFACES 成员时编译器强制在此补齐对应配置。 */
export const SURFACE_POLICY_CONFIGS: Record<ClientSurface, SurfacePolicyOverride> = {
  telegram: telegramSurfacePolicy,
  web: webSurfacePolicy,
  android: androidSurfacePolicy,
};

export function buildSurfaceBasePolicy(surface: ClientSurface): ClientPolicy {
  const override = SURFACE_POLICY_CONFIGS[surface];
  const features = { ...BASE_FEATURES, ...override.features };
  return {
    schema_version: 1,
    revision: override.revision,
    surface,
    authentication: {
      email: features['auth.email'].state === 'enabled',
      telegram: features['auth.telegram'].state === 'enabled',
    },
    web_checkout: false,
    telegram_identity_required: [...BASE_TELEGRAM_IDENTITY_REQUIRED],
    navigation: {
      ...BASE_NAVIGATION,
      ...override.navigation,
      tabs: [...(override.navigation?.tabs ?? BASE_NAVIGATION.tabs)],
    },
    routes: { ...override.routes },
    features,
  };
}

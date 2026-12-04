'use client';

import { useMemo } from 'react';
import type { ClientPolicy, ClientSurface } from '@miniapp/shared';
import { useClientPolicy } from '@/lib/api/client-policy';
import { isTelegramHost, useProductAuth } from '@/lib/auth/session';
import { currentClientSurface, SURFACE_DEFAULT_POLICIES } from './defaults';

// Web 的 Telegram 登录可能是关着的，所以这里只说明原因，不教人去做未必做得到的切换账号。
const TELEGRAM_ONLY_REASON = '邀请有礼目前只在 Telegram 里开放。';

/** 在公开端策略上叠加本地登录态身份约束，保持 /api/client-policy 公共可缓存。 */
export function applyIdentityConstraints(
  policy: ClientPolicy,
  hasTelegramIdentity: boolean
): ClientPolicy {
  if (hasTelegramIdentity) return policy;
  return {
    ...policy,
    routes: {
      ...policy.routes,
      profile_invite: policy.routes.profile_invite ?? {
        access: 'placeholder',
        reason: TELEGRAM_ONLY_REASON,
      },
    },
    features: {
      ...policy.features,
      'profile.community': { state: 'redirect_telegram', reason: TELEGRAM_ONLY_REASON },
      'profile.invite': { state: 'redirect_telegram', reason: TELEGRAM_ONLY_REASON },
    },
  };
}

export function useEffectivePolicy(surfaceOverride?: ClientSurface) {
  const surface = surfaceOverride ?? currentClientSurface();
  const query = useClientPolicy(surface);
  const session = useProductAuth((state) => state.session);
  const hasTelegram = isTelegramHost() || session?.method === 'telegram';

  const policy = useMemo(() => {
    const base = query.data ?? SURFACE_DEFAULT_POLICIES[surface];
    return applyIdentityConstraints(base, hasTelegram);
  }, [hasTelegram, query.data, surface]);

  return { ...query, surface, policy };
}

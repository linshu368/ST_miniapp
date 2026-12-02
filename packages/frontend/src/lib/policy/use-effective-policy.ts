'use client';

import { useMemo } from 'react';
import type { ClientPolicy, ClientSurface } from '@miniapp/shared';
import { useClientPolicy } from '@/lib/api/client-policy';
import { isTelegramHost, useProductAuth } from '@/lib/auth/session';
import { currentClientSurface, SURFACE_DEFAULT_POLICIES } from './defaults';

const TELEGRAM_ONLY_REASON =
  '入群、邀请和 Bot 专属活动需要 Telegram 账号。可退出后使用 Telegram 登录，邮箱账号的数据会独立保留。';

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

'use client';

import { useCallback, useMemo, useState } from 'react';
import type { GetModelCatalogData } from '@miniapp/shared';
import { readModelThinkingPreference, writeModelThinkingPreference } from '@/lib/chat-thinking';

/** 当前选中的模型默认关思考时返回它的 id，否则 null（沿用全局开关） */
export function thinkingDefaultOffModelId(catalog: GetModelCatalogData | undefined): string | null {
  const selected = [
    ...(catalog?.catalog.tiers.flatMap((tier) => tier.models) ?? []),
    ...(catalog?.free_zone?.models ?? []),
  ].find((model) => model.id === catalog?.selected_model_id);
  return selected?.thinking_default_off ? selected.id : null;
}

/**
 * 聊天页实际生效的深度思考开关。多数模型用全局偏好；目录标了 thinking_default_off 的模型
 * 默认关，用户为它点开后单独记住，不影响其他模型。
 */
export function useModelThinking(
  userScope: string,
  catalog: GetModelCatalogData | undefined,
  shared: { thinkingEnabled: boolean; changeThinkingEnabled: (enabled: boolean) => void }
) {
  const modelId = thinkingDefaultOffModelId(catalog);
  const key = modelId ? `${userScope}:${modelId}` : null;
  const stored = useMemo(
    () => (modelId ? readModelThinkingPreference(userScope, modelId) : null),
    [userScope, modelId]
  );
  // 本页刚点的优先：存不进 localStorage 时开关也要照样生效
  const [changed, setChanged] = useState<Readonly<Record<string, boolean>>>({});
  const { changeThinkingEnabled } = shared;
  const changeEnabled = useCallback(
    (enabled: boolean) => {
      if (!modelId || !key) return changeThinkingEnabled(enabled);
      setChanged((current) => ({ ...current, [key]: enabled }));
      writeModelThinkingPreference(userScope, modelId, enabled);
    },
    [userScope, modelId, key, changeThinkingEnabled]
  );
  const choice = key ? (changed[key] ?? stored) : shared.thinkingEnabled;
  return {
    enabled: choice ?? false,
    /** 用户自己点关的；默认关、没碰过开关的不算（全局开关默认开，关着就是点过） */
    turnedOff: choice === false,
    changeEnabled,
  };
}

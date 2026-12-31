'use client';

import { useEffect } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { growthPromptKeys } from '@/lib/api/growth-prompts';
import { modelCatalogKeys, useModelCatalogQuery } from '@/lib/api/models';
import { freeZoneBoundaryDelay, isFreeZoneOpen, selectedFreeZoneModel } from '@/lib/free-zone';

const engineLabels: Record<string, string> = {
  light: '轻量引擎',
  standard: '标准引擎',
  premium: '旗舰引擎',
};

/** 顶栏胶囊要显示的当前引擎；到了畅聊开始/结束的时间点会自动刷新。 */
export function useSelectedEngine({
  characterId,
  worldCard,
  guestChat,
  enabled,
}: {
  /** 编辑页的预览不属于哪张卡，用 worldCard */
  characterId?: string;
  worldCard?: boolean;
  /** Web 游客固定用免费模型：不读目录 */
  guestChat: boolean;
  enabled: boolean;
}) {
  const catalog = useModelCatalogQuery({ enabled: !guestChat && enabled, characterId, worldCard });
  const selectedId = catalog.data?.selected_model_id ?? catalog.data?.catalog.default_model_id;
  const selectedTier = catalog.data?.catalog.tiers.find((tier) =>
    tier.models.some((model) => model.id === selectedId)
  );
  const free = guestChat || Boolean(selectedFreeZoneModel(catalog.data));
  const freeZone = catalog.data?.free_zone ?? null;

  // 到了栏目开始/结束的时间点重新拉一次目录，面板关着时角标和选择也会跟着更新。
  const queryClient = useQueryClient();
  const boundaryDelay = freeZoneBoundaryDelay(freeZone);
  useEffect(() => {
    if (boundaryDelay === null) return;
    const timer = setTimeout(() => {
      void queryClient.invalidateQueries({ queryKey: modelCatalogKeys.detail });
      // 试用到点、畅聊日开始/结束时 VIP 弹窗的资格也跟着变，不必等下次打开小程序。
      void queryClient.invalidateQueries({ queryKey: growthPromptKeys.all });
    }, boundaryDelay + 1000);
    return () => clearTimeout(timer);
  }, [boundaryDelay, queryClient]);

  return {
    free,
    /** 下一轮要花的星尘；目录还没到时为 null */
    credits: free ? 0 : (selectedTier?.payable_credits ?? null),
    label: free
      ? '畅聊引擎'
      : selectedTier
        ? (engineLabels[selectedTier.key] ?? '选择引擎')
        : '选择引擎',
    /** 栏目开放、但用户还没在用免费模型时，胶囊挂一个小角标把人引进面板 */
    showFreeBadge: isFreeZoneOpen(freeZone) && !free,
  };
}

'use client';

import { useEffect, useState } from 'react';
import { X } from 'lucide-react';
import { findModelName } from '@/components/continuations/continuation-share-parts';
import { useModelCatalogQuery } from '@/lib/api/models';

const storageKey = (characterId: string) => `st_miniapp_advanced_recommend:${characterId}`;

/** 作者推荐了别的模型时提一句，由玩家自己决定换不换；开始聊、已经在用、关掉过，就不再出现。 */
export function RecommendedModelTip({
  characterId,
  modelId,
  onOpenEngine,
}: {
  characterId: string;
  modelId: string;
  onOpenEngine: () => void;
}) {
  const { data } = useModelCatalogQuery({ characterId });
  const [closed, setClosed] = useState(true);
  useEffect(() => {
    try {
      setClosed(window.localStorage.getItem(storageKey(characterId)) === modelId);
    } catch {
      setClosed(false);
    }
  }, [characterId, modelId]);
  const name = findModelName(data?.catalog, modelId);
  const current = data?.selected_model_id ?? data?.catalog.default_model_id;
  if (closed || !name || current === modelId) return null;
  return (
    <div className="mx-2.5 mt-1.5 flex shrink-0 items-center rounded-2xl border border-primary/30 bg-card pl-3.5 text-[13px]">
      <button
        type="button"
        onClick={onOpenEngine}
        className="min-h-11 min-w-0 flex-1 truncate text-left"
      >
        作者推荐用 <strong className="font-semibold text-primary">{name}</strong>
      </button>
      <button
        type="button"
        aria-label="关闭推荐"
        onClick={() => {
          setClosed(true);
          try {
            window.localStorage.setItem(storageKey(characterId), modelId);
          } catch {
            // 存不上只是下次还会提一句
          }
        }}
        className="grid size-11 shrink-0 place-items-center text-muted-foreground"
      >
        <X className="size-4" aria-hidden />
      </button>
    </div>
  );
}

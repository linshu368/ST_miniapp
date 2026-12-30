'use client';

import { useState } from 'react';
import { ChevronDown } from 'lucide-react';
import { findModelName } from '@/components/continuations/continuation-share-parts';
import { useModelCatalogQuery } from '@/lib/api/models';
import { EditorSheet, SheetRow } from './editor-sheet';
import { Label } from './fields';

export function RecommendedModelField({
  value,
  onChange,
}: {
  value: string;
  onChange: (modelId: string) => void;
}) {
  const [open, setOpen] = useState(false);
  const catalog = useModelCatalogQuery({ worldCard: true });
  const known = findModelName(catalog.data?.catalog, value || null);
  const name = !value ? '不推荐' : (known ?? (catalog.data ? '已下架的模型' : '…'));
  const pick = (modelId: string) => {
    onChange(modelId);
    setOpen(false);
  };
  return (
    <div>
      <Label extra="只提示玩家，不自动切换">推荐模型</Label>
      <button
        type="button"
        aria-label={`推荐模型：${name}`}
        onClick={() => setOpen(true)}
        className="flex h-11 w-full items-center gap-2 rounded-xl border border-border bg-background px-3.5 text-left text-[15px]"
      >
        <span className="min-w-0 flex-1 truncate">{name}</span>
        <ChevronDown className="size-4 shrink-0 text-muted-foreground" aria-hidden />
      </button>
      {open ? (
        <EditorSheet title="推荐模型" onClose={() => setOpen(false)}>
          <SheetRow selected={!value} onClick={() => pick('')}>
            不推荐
          </SheetRow>
          {catalog.data?.catalog.tiers.flatMap((tier) =>
            tier.models.map((model) => (
              <SheetRow
                key={model.id}
                selected={model.id === value}
                note={tier.label}
                onClick={() => pick(model.id)}
              >
                {model.display_name}
              </SheetRow>
            ))
          )}
          {catalog.isError && !catalog.data ? (
            <button
              type="button"
              onClick={() => void catalog.refetch()}
              className="min-h-11 text-[13px] text-primary"
            >
              没加载出来，点这里重试
            </button>
          ) : null}
        </EditorSheet>
      ) : null}
    </div>
  );
}

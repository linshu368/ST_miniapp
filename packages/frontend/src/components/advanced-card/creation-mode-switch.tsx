'use client';

import { useRouter, useSearchParams } from 'next/navigation';
import { useEffect } from 'react';
import { useFeature } from '@/lib/policy/use-feature';
import { cn } from '@/lib/utils';
import { createUuid } from '@/lib/uuid';
import { markUnsavedCard, newAdvancedPath } from './paths';

const UUID = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;

/** 新建时在两种建卡方式之间切换。两边各是一张卡，地址里带着对方的编号，切回来写过的还在。 */
export function CreationModeSwitch({
  mode,
  advancedId,
  simpleDraftId,
}: {
  mode: 'simple' | 'advanced';
  advancedId?: string;
  simpleDraftId?: string;
}) {
  const router = useRouter();
  const search = useSearchParams();
  const enabled = useFeature('creation.advanced').enabled;
  // 另一边的编辑器单独成包，提前取回来，点下去不用等
  useEffect(() => {
    if (!enabled) return;
    void (
      mode === 'simple'
        ? import('@/components/advanced-editor/advanced-editor')
        : import('@/components/creation/character-editor')
    ).catch(() => {});
  }, [enabled, mode]);
  if (!enabled) return null;
  const other = (key: string) => {
    const value = search.get(key);
    return value && UUID.test(value) ? value : null;
  };
  const toSimple = () => {
    const params = new URLSearchParams({ advanced: advancedId ?? '' });
    const draft = other('simple');
    if (draft) params.set('draft', draft);
    router.replace(`/creation/characters/new?${params}`);
  };
  const toAdvanced = () => {
    let id = other('advanced');
    if (!id) {
      id = createUuid();
      markUnsavedCard(id);
    }
    router.replace(newAdvancedPath(id, simpleDraftId));
  };
  const tab = (key: typeof mode, label: string, onClick: () => void) => (
    <button
      type="button"
      role="tab"
      aria-selected={mode === key}
      onClick={mode === key ? undefined : onClick}
      className={cn(
        'min-h-9 flex-1 rounded-full text-[13px] text-muted-foreground',
        mode === key &&
          'bg-primary/10 font-semibold text-primary shadow-[inset_0_0_0_1px_hsl(var(--primary)/0.25)]'
      )}
    >
      {label}
    </button>
  );
  return (
    <div
      role="tablist"
      aria-label="建卡方式"
      className="flex rounded-full border border-border bg-background p-[3px]"
    >
      {tab('simple', '纯文本卡', toSimple)}
      {tab('advanced', '大世界卡', toAdvanced)}
    </div>
  );
}

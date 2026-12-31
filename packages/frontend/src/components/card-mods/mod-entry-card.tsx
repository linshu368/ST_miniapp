'use client';

import { ArrowUpRight, Puzzle } from 'lucide-react';
import { useRouter } from 'next/navigation';
import { Button } from '@/components/ui/button';
import { requireAccount } from '@/lib/auth/login-sheet';
import { useFeature } from '@/lib/policy/use-feature';
import { createUuid } from '@/lib/uuid';
import {
  CARD_MODS_PATH,
  CREATED_CARD_MODS_PATH,
  cardModEditorPath,
  rememberModOrigin,
} from './paths';

/** 创作页的 MOD 入口；跟着大世界卡的开关走，MOD 只有大世界卡能用。 */
export function ModEntryCard() {
  const router = useRouter();
  if (!useFeature('creation.advanced').enabled) return null;
  const go = (path: string) => {
    if (requireAccount('create')) router.push(path);
  };
  return (
    <article className="rounded-[22px] border border-primary/25 bg-gradient-to-br from-accent via-card to-card p-5">
      <h2 className="flex items-center gap-2 text-xl font-semibold tracking-tight text-foreground">
        <Puzzle className="size-5 text-primary" strokeWidth={1.5} aria-hidden />
        MOD
      </h2>
      <p className="mt-1.5 text-xs leading-relaxed text-muted-foreground">
        给大世界卡换文风、加规则、改外观
      </p>
      <div className="mt-4 grid grid-cols-2 gap-2">
        <Button
          type="button"
          className="min-h-12 rounded-xl"
          onClick={() => {
            rememberModOrigin(CREATED_CARD_MODS_PATH);
            go(cardModEditorPath(createUuid(), { fresh: true }));
          }}
        >
          新建 MOD
        </Button>
        <Button
          type="button"
          variant="outline"
          className="min-h-12 gap-1.5 rounded-xl bg-card"
          onClick={() => go(CARD_MODS_PATH)}
        >
          MOD 市场
          <ArrowUpRight className="size-4" aria-hidden />
        </Button>
      </div>
    </article>
  );
}

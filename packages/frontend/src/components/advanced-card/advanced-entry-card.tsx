'use client';

import { FileUp, Layers } from 'lucide-react';
import Link from 'next/link';
import { useFeature } from '@/lib/policy/use-feature';
import { useRouter } from 'next/navigation';
import { createUuid } from '@/lib/uuid';
import { ADVANCED_IMPORT_PATH, newAdvancedPath } from './paths';

/** 创作页的「高级创作」入口；开关没开时整块不出现。 */
export function AdvancedEntryCard() {
  const router = useRouter();
  if (!useFeature('creation.advanced').enabled) return null;
  return (
    <article className="rounded-[22px] border border-primary/25 bg-gradient-to-br from-accent via-card to-card p-5">
      <h2 className="flex items-center gap-2 text-xl font-semibold tracking-tight text-foreground">
        <Layers className="size-5 text-primary" strokeWidth={1.5} aria-hidden />
        高级创作
      </h2>
      <p className="mt-1.5 text-xs leading-relaxed text-muted-foreground">
        世界书、文本规则、自定义界面，现成的卡可以直接导入
      </p>
      <Link
        href={ADVANCED_IMPORT_PATH}
        prefetch={false}
        className="mt-4 flex min-h-12 w-full items-center justify-center gap-2 rounded-xl border border-primary/30 bg-primary px-4 text-sm font-semibold text-primary-foreground transition-colors active:bg-primary/90 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
      >
        <FileUp className="size-4" strokeWidth={1.8} aria-hidden />
        导入现成的卡
      </Link>
      <button
        type="button"
        onClick={() => router.push(newAdvancedPath(createUuid()))}
        className="mt-2 min-h-12 w-full rounded-xl border border-border bg-card px-4 text-sm font-semibold transition-colors active:bg-secondary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
      >
        新建
      </button>
    </article>
  );
}

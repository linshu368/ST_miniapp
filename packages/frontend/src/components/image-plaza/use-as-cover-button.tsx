'use client';

import { Check, LoaderCircle } from 'lucide-react';
import { useSearchParams } from 'next/navigation';
import { studioReturnCopy } from '@/lib/utils/studio-return';

/** 从建卡页过来时，每张生成好的图下面的「就用这张」。 */
export function UseAsCoverButton({ busy, onClick }: { busy?: boolean; onClick: () => void }) {
  const copy = studioReturnCopy(useSearchParams().get('creator_return') ?? '');
  const Icon = busy ? LoaderCircle : Check;
  return (
    <button
      type="button"
      disabled={busy}
      onClick={onClick}
      className="mt-3 flex min-h-12 w-full items-center justify-center gap-2 rounded-xl bg-primary px-4 text-sm font-semibold text-primary-foreground disabled:opacity-60"
    >
      <Icon className={busy ? 'size-4 animate-spin' : 'size-4'} aria-hidden />
      {busy ? copy.saving : copy.use}
    </button>
  );
}

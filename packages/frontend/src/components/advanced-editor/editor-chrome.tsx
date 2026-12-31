'use client';

import { useEffect, useState } from 'react';
import { ArrowLeft } from 'lucide-react';
import Link from 'next/link';
import { Button } from '@/components/ui/button';

/** 卡和 MOD 的编辑页共用的小零件。 */

/** 还没读到、或者没读出来 */
export function EditorOpening({
  error,
  onRetry,
}: {
  error: { message: string } | null;
  onRetry: () => void;
}) {
  if (!error)
    return (
      <main className="mx-auto max-w-lg px-6 py-10 text-sm text-muted-foreground" role="status">
        正在打开…
      </main>
    );
  return (
    <main className="mx-auto max-w-lg px-6 py-10">
      <Link
        href="/creation?tab=created"
        className="flex min-h-11 items-center gap-2 text-sm text-primary"
      >
        <ArrowLeft className="size-4" aria-hidden />
        返回我的创作
      </Link>
      <p className="mt-6 text-sm leading-7">{error.message}</p>
      <Button
        type="button"
        variant="outline"
        className="mt-4 min-h-11 rounded-xl"
        onClick={onRetry}
      >
        重新加载
      </Button>
    </main>
  );
}

export function Toast({ text }: { text: string | null }) {
  if (!text) return null;
  return (
    <p
      role="status"
      className="pointer-events-none fixed bottom-28 left-1/2 z-40 -translate-x-1/2 whitespace-nowrap rounded-full bg-foreground px-4 py-2 text-[13px] text-background pc:bottom-8"
    >
      {text}
    </p>
  );
}

export function useToast(): [string | null, (text: string) => void] {
  const [toast, setToast] = useState<string | null>(null);
  useEffect(() => {
    if (!toast) return;
    const timer = window.setTimeout(() => setToast(null), 1_800);
    return () => window.clearTimeout(timer);
  }, [toast]);
  return [toast, setToast];
}

/** Ctrl / ⌘ + S 保存，不弹浏览器的「另存网页」。 */
export function useSaveKey(save: () => Promise<boolean>): void {
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.key.toLowerCase() !== 's' || !(event.ctrlKey || event.metaKey)) return;
      event.preventDefault();
      void save();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [save]);
}

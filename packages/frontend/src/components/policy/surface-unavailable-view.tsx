'use client';

import Link from 'next/link';
import { Button } from '@/components/ui/button';

export function SurfaceUnavailableView({
  reason = '当前端暂未开放该功能，请返回首页继续探索。',
  fallbackHref = '/characters',
}: {
  reason?: string;
  fallbackHref?: string;
}) {
  return (
    <main className="mx-auto flex min-h-[70dvh] max-w-md flex-col items-center justify-center px-6 text-center">
      <p className="text-base font-medium text-foreground">当前端暂未开放</p>
      <p className="mt-2 text-sm leading-6 text-muted-foreground">{reason}</p>
      <Button asChild variant="outline" className="mt-5">
        <Link href={fallbackHref}>返回秘境</Link>
      </Button>
    </main>
  );
}

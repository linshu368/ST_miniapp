'use client';

import { lazy, Suspense, useState } from 'react';
import { usePathname, useSearchParams } from 'next/navigation';
import { resolveCreatorAssistantPage } from './route-scope';

const CreatorAssistantFab = lazy(() =>
  import('./creator-assistant-fab').then((m) => ({ default: m.CreatorAssistantFab }))
);
const CreatorAssistantDrawer = lazy(() =>
  import('./creator-assistant-drawer').then((m) => ({ default: m.CreatorAssistantDrawer }))
);

/**
 * 写卡助手全局挂载点：路由不在角色卡创作白名单时直接返回 null，对非创作页零首屏开销。
 */
export function CreatorAssistantHost() {
  const pathname = usePathname();
  const searchParams = useSearchParams();
  const [open, setOpen] = useState(false);

  const pageKind = resolveCreatorAssistantPage(pathname, searchParams.get('creator_return'));
  if (!pageKind || !pathname) return null;

  return (
    <Suspense fallback={null}>
      <CreatorAssistantFab open={open} onOpen={() => setOpen(true)} />
      {open ? (
        <CreatorAssistantDrawer
          open={open}
          onOpenChange={setOpen}
          pageKind={pageKind}
          pathname={pathname}
        />
      ) : null}
    </Suspense>
  );
}

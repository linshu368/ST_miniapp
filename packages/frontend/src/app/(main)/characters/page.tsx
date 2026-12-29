import { Suspense } from 'react';
import { CharacterGallery } from '@/components/characters/character-gallery';
import { DirectRoomRedirect } from '@/components/onboarding/direct-room-redirect';
import { ContinuationLinkOpener } from '@/components/continuations/continuation-link-opener';

export default function CharactersPage() {
  return (
    <main className="mx-auto flex min-h-[calc(100dvh-var(--app-nav-space))] w-full max-w-screen-xl flex-col">
      <DirectRoomRedirect />
      <CharacterGallery />
      {/* 只有带 ?continuation= 的分享链接才打开详情；单独包一层，读地址参数不拖慢大厅首屏 */}
      <Suspense fallback={null}>
        <ContinuationLinkOpener />
      </Suspense>
    </main>
  );
}

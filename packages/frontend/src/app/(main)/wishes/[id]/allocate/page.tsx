import { Suspense } from 'react';
import { CharacterWishAllocatePage } from '@/components/creation/character-wishes';

export default function WishAllocatePage({ params }: { params: { id: string } }) {
  return (
    <Suspense fallback={<p className="px-6 py-10 text-sm text-muted-foreground">正在打开…</p>}>
      <CharacterWishAllocatePage id={params.id} />
    </Suspense>
  );
}

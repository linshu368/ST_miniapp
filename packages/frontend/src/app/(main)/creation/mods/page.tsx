import { Suspense } from 'react';
import { ModsPage } from '@/components/card-mods/mods-page';

export default function CardModsPage() {
  return (
    <Suspense>
      <ModsPage />
    </Suspense>
  );
}

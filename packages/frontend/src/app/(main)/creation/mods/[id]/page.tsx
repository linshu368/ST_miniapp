'use client';

import dynamic from 'next/dynamic';
import { useParams } from 'next/navigation';

/** 编辑器只有作者会打开，单独成包。 */
const ModEditorPage = dynamic(
  () => import('@/components/card-mods/mod-editor').then((m) => m.ModEditorPage),
  {
    ssr: false,
    loading: () => (
      <p className="px-6 py-10 text-sm text-muted-foreground" role="status">
        正在打开…
      </p>
    ),
  }
);

export default function EditCardModPage() {
  const { id } = useParams<{ id: string }>();
  return <ModEditorPage key={id} id={id} />;
}

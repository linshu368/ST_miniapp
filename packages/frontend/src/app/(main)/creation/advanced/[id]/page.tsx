'use client';

import dynamic from 'next/dynamic';
import { useParams, useSearchParams } from 'next/navigation';
import { EditorOpeningShell } from '@/components/advanced-card/editor-opening-shell';

/** 编辑器只有作者会打开，单独成包。 */
const AdvancedEditorPage = dynamic(
  () => import('@/components/advanced-editor/advanced-editor').then((m) => m.AdvancedEditorPage),
  {
    ssr: false,
    loading: () => <Opening />,
  }
);

function Opening() {
  if (useSearchParams().get('new') === '1') return <EditorOpeningShell mode="advanced" />;
  return (
    <p className="px-6 py-10 text-sm text-muted-foreground" role="status">
      正在打开…
    </p>
  );
}

export default function EditAdvancedCardPage() {
  const { id } = useParams<{ id: string }>();
  return <AdvancedEditorPage key={id} id={id} />;
}

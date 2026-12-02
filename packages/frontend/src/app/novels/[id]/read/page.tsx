'use client';

import { useParams, useSearchParams } from 'next/navigation';
import { Suspense } from 'react';

import { NovelReader } from '@/components/novels/reader/novel-reader';

function ReaderRoute() {
  const { id } = useParams<{ id: string }>();
  const chapter = Number(useSearchParams().get('chapter'));
  return (
    <NovelReader
      key={id}
      novelId={id}
      chapterParam={Number.isInteger(chapter) && chapter >= 1 ? chapter : null}
    />
  );
}

export default function NovelReadPage() {
  return (
    <Suspense fallback={null}>
      <ReaderRoute />
    </Suspense>
  );
}

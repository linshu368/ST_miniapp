import { NovelLibrary } from '@/components/novels/novel-library';

export default function NovelsPage() {
  return (
    <main className="mx-auto flex min-h-[calc(100dvh-var(--app-nav-space))] w-full max-w-screen-xl flex-col">
      <NovelLibrary />
    </main>
  );
}

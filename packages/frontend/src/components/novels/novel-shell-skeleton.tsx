/** 小说页启动框架：纯静态，不读身份、不发请求；与正式页同样的顶栏与行高，避免跳动。 */
export function NovelShellSkeleton() {
  return (
    <main aria-label="小说" className="mx-auto w-full max-w-screen-xl">
      <NovelHeaderFrame />
      <div className="space-y-3 px-4 pt-4" role="status" aria-label="正在加载小说">
        {[0, 1, 2, 3, 4].map((i) => (
          <div
            key={i}
            className="h-20 animate-pulse rounded-xl bg-foreground/[0.04] motion-reduce:animate-none"
          />
        ))}
      </div>
    </main>
  );
}

export function NovelHeaderFrame({ children }: { children?: React.ReactNode }) {
  return (
    <header
      data-novel-header
      className="sticky top-0 z-30 w-full shrink-0 border-b border-border/70 bg-background pb-1 pt-[calc(0.5rem+env(safe-area-inset-top))]"
    >
      <div className="mx-auto flex w-full max-w-screen-xl px-4 sm:px-6 lg:px-8">
        <h1 className="relative flex min-h-11 min-w-16 items-center justify-center px-4 pb-2 text-sm font-semibold text-primary">
          小说
          <span className="absolute inset-x-3 bottom-0 h-0.5 rounded-full bg-primary" aria-hidden />
        </h1>
      </div>
      {children ?? (
        <div className="px-4 pb-2 pt-2">
          <div className="h-10 rounded-full border border-border bg-card" />
        </div>
      )}
    </header>
  );
}

/**
 * Telegram SDK 就绪前的大厅静态占位。`/` 是静态预渲染页，这段会直接进 SSR HTML，
 * 让首次绘制不必等 JS 下载 + hydrate。这里必须保持纯展示：不挂任何发请求、读 initData
 * 或读 localStorage 的组件，否则会绕过 Providers 的就绪门。
 * 布局与 HomePage + CharacterGallery 的加载态对齐，切换到真实内容时不跳动。
 */
export function LobbyShellSkeleton() {
  return (
    <main
      className="mx-auto flex min-h-screen w-full max-w-screen-xl flex-col pt-[env(safe-area-inset-top)]"
      aria-busy="true"
      aria-label="加载中"
    >
      <div className="mx-auto w-full max-w-screen-xl px-4 pb-2 pt-1 sm:px-6 lg:px-8">
        <div className="h-[46px] rounded-[15px] border border-border bg-card" />
      </div>
      <div className="mx-auto flex h-11 w-full max-w-screen-xl items-center gap-[26px] px-5 sm:px-6 lg:px-8">
        <div className="h-4 w-9 rounded-full bg-card" />
        <div className="h-4 w-9 rounded-full bg-card/60" />
      </div>
      <div className="mx-auto flex h-12 w-full max-w-screen-xl items-center gap-1.5 overflow-hidden px-4 sm:px-6 lg:px-8">
        {Array.from({ length: 6 }).map((_, i) => (
          <div key={i} className="h-8 w-14 shrink-0 rounded-full bg-card/70" />
        ))}
      </div>
      <div className="mx-auto grid w-full max-w-screen-xl grid-cols-2 gap-2.5 px-3 pt-3 sm:grid-cols-[repeat(auto-fit,minmax(10.5rem,1fr))] sm:gap-4 sm:px-6 lg:px-8">
        {Array.from({ length: 4 }).map((_, i) => (
          <div key={i} className="aspect-[3/4] w-full animate-breath rounded-[14px] bg-card" />
        ))}
      </div>
    </main>
  );
}

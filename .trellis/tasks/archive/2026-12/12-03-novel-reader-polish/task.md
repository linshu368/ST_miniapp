# 执行

1. 后端 `features/novels/chapters.ts`：`reflowHardWraps`；`splitChapters` 先接回；`feed.ts` 读取章节时接回。`chapters.test.ts` 补用例。
2. 前端 `stores/novel-reader-store.ts`：背景按昼夜分 `nightBg/dayBg`，旧 `theme` 迁移；正文色提亮。
3. `novel-reader.tsx`：读 `useThemeStore` 决定背景；去掉日夜切换。
4. `reader-chrome.tsx`：底栏一排四键；设置背景只列当前昼夜两种。
5. 新 `reader-scroll-thumb.tsx`：细线滑块（DOM 直写位置，rAF 节流）；`reader-scroll-view.tsx` 挂载。
6. 两种视图正文字体换黑体 500。
7. 验证：typecheck、lint、backend 测试、ui-tests @novels、本地预览截图自查；生产数据离线跑 reflow 统计（894 本改动、0 丢字、p99 0.26ms）。

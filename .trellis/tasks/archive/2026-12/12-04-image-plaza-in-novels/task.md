# Task Breakdown

## Status Legend

- Todo: not started
- Doing: currently in progress
- Done: completed and verified

## Tasks

1. Done — `library-navigation.ts`：上次停在哪边（localStorage，try 包裹）。
2. Done — `NovelsSectionTabs`；`NovelHeaderFrame` 与 `PlazaGalleryHeader` 换上；切走前保存影像返回快照。
3. Done — 小说页挂载记 `novels` + 后台预热影像；影像页挂载记 `images`、清生成页返回路径。
4. Done — 底栏：按 TabId 匹配、/create 归小说、小说项 href 覆盖、已在本页再点回顶部。
5. Done — 创作页卡片直接新建生成会话；去掉影像预热；副标题。生成页返回读内存路径。
6. Done — 后台回复引导小说步骤兜底。
7. Done — ui-tests：roleplay 统一导航、preview 影像标题；novels 加切换记忆用例。

## 验证

- `pnpm --filter @miniapp/frontend typecheck` / `lint` / `test`
- `pnpm lint:complexity`
- `pnpm test:ui --grep "@novels|@image|@roleplay"`
- `pnpm preview:ui` 手动：320×568、390×844；白天/夜间；切换、记忆、底栏高亮、作品返回、创作卡片进生成页再返回、封面流程。
- 失败路径：storage 抛错（DevTools 禁用）→ 回小说；创建会话失败 → 卡上提示。

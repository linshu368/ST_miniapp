# Task Breakdown

## Status Legend

- Todo: not started
- Doing: currently in progress
- Done: completed and verified

## Tasks

1. Done — 抽 `CharacterCoverImage`（CharacterCard 外观不变）。
2. Done — `LobbyPosterCard`：海报卡、聊过、点赞（失败提示）。
3. Done — `lib/lobby-wish-slots.ts`：位置规则 + sessionStorage 种子；单测锁定规则（用户定的数字）。
4. Done — `LobbyWishCard` + `lobby.wish_card` 事件登记。
5. Done — 拆 `lobby-header-controls.tsx`（搜索、页签，甲样式，去掉许个愿）与 `lobby-grid.tsx`（插许愿卡）；gallery 去掉评论入口；收紧复杂度基线。
6. Done — `RoleplayHeader` 发现页标题/创作按钮/暖光；`LobbyShellSkeleton` 对齐。
7. Done — ui-tests：收藏/评论改从详情操作；许愿入口改为卡片流。

## 验证

- `pnpm --filter @miniapp/frontend typecheck` / `lint` / `test`
- `pnpm lint:complexity`
- `pnpm test:ui --grep "@roleplay|@wishes"`
- `pnpm preview:ui` 手动：390×844、320×568 截图；白天/夜间；推荐/最新切换；点赞成功/失败；从对话返回大厅位置不变；搜索少于 5 条无许愿卡；创作页收藏列表外观不变、对话页顶部不变。
- 真机：iPhone 名字字体回退效果、安卓宋体显示。

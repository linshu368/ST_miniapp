# 设计：角色大厅海报卡片与许愿卡

## 复用调研

| 检索对象                                                                                                       | 结论                                                                                                                                                                     |
| -------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `components/characters/character-card.tsx` `CharacterCard`                                                     | 创作页收藏列表也在用（`creation-hub.tsx`），用户只改大厅 → 不改它的外观。把其中「渐变占位 + 图片加载/已缓存判定 + onImageSettled」抽成 `CharacterCoverImage`，两张卡共用 |
| `character-social-bar.tsx` / `lib/api/character-social.ts` `useCharacterSocialQuery`、`useCharacterLikeToggle` | 复用：海报卡只取点赞（计数、乐观更新、失败回滚、错误文案都沿用 hook）                                                                                                    |
| `featured-frame.tsx` `FeaturedFrame`                                                                           | 大厅不再用；详情、收藏列表照旧用                                                                                                                                         |
| `components/roleplay/roleplay-header.tsx`                                                                      | 对话页共用 → 按 `active === 'discover'` 换标题与创作按钮样式，对话页不变                                                                                                 |
| `character-gallery.tsx`（999 行，超 500 行基线）                                                               | 把搜索框、排序页签、卡片网格拆到 `lobby-header-controls.tsx`、`lobby-grid.tsx`，文件变短后收紧复杂度基线                                                                 |
| `lobby-shell-skeleton.tsx`                                                                                     | 跟着新顶部改占位尺寸，避免切换跳动                                                                                                                                       |
| `/wishes?from=characters&compose=1`（`character-wishes-list.tsx` 读 `compose`）                                | 复用：许愿卡直达心愿墙并打开许愿                                                                                                                                         |
| `font-serif`（小说页已用）                                                                                     | 复用做角色名、「发现」字体，不引入网络字体                                                                                                                               |
| `lib/perf/grafana.ts` `recordEngineeringEvent` + `grafana-schema.ts`（已有 `sort` 枚举）                       | 复用：新增事件 `lobby.wish_card` 看许愿卡点击                                                                                                                            |
| 后端 / shared 契约 / 数据库                                                                                    | 不涉及                                                                                                                                                                   |

## 方案

- `LobbyPosterCard`（memo）：外层保留 `data-lobby-character-id` 与 `content-visibility`（曝光统计、滚动恢复都靠它）。打开详情的 `<button>` 包住封面、渐变、名字和标签（aria-label 不变：`查看 X 的详情`）；点赞按钮是它的兄弟节点、绝对定位在右下，避免按钮嵌套。
- 许愿卡位置：纯函数 `lobbyWishSlots(seed, cardCount)` 返回「在第 i 张角色卡前插入」的下标集合：第一张为第 5～8 个格子，之后每隔 12～18 张角色卡。种子存 `sessionStorage`（本次打开小程序内固定），所以从对话返回大厅时位置不变，不打乱现有滚动恢复；存储不可用时退回本次挂载随机。
- 网格只在已渲染的 `visibleCharacters` 上插入，分批加载时已出现的位置不变。
- 顶部（甲）：搜索框去掉许个愿；页签文字化 + 金色短线；NEW 金色小字；页签下渐隐金线；标题区一层很淡的径向暖光（纯 CSS，不加毛玻璃）。
- 卡片去掉评论入口后，大厅不再需要 `previewTab` / `handleCharacterComments`，详情默认进「简介」。

## 拒绝的做法

- 不改 `CharacterCard` 本体（会连带改掉收藏列表）。
- 不引入 Noto Serif SC 网络字体：CJK 字体分片下载会加重弱网首屏；先用系统宋体（安卓多数有思源宋体，iPhone 会回退苹方），与小说页一致。
- 不做服务端/运营配置的许愿卡位置，规则写死在前端。

## 可靠性

纯前端渲染改动，无新请求；点赞沿用现有 hook 的乐观更新与失败回滚。`sessionStorage` 读写失败按随机种子处理，不影响列表。

## 发布与回滚

只改前端；出问题直接回退本次前端提交。sessionStorage 残留键无害。

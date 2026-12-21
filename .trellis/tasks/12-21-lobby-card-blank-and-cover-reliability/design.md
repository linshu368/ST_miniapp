# 技术设计：大厅角色卡 Android WebView 渲染加固与创作者封面缩略图/缓存修复

## 1. 复用调研

| 调研对象             | 文件路径                                                                                                            | 决策                              | 理由                                                                                                                                      |
| -------------------- | ------------------------------------------------------------------------------------------------------------------- | --------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------- |
| 海报卡组件           | `packages/frontend/src/components/characters/lobby-poster-card.tsx`                                                 | 原地修改                          | 直接承载大厅卡片 DOM/CSS 结构，无需新建平行卡片组件                                                                                       |
| 旧版卡片结构         | `packages/frontend/src/components/characters/character-card.tsx`                                                    | 参考其流式容器结构                | 旧卡 `<button>` 内包普通 `relative aspect-[3/4] w-full overflow-hidden` 容器，规避无宽高 `absolute inset-0` `<button>` 陷阱               |
| 封面图组件           | `packages/frontend/src/components/characters/character-cover-image.tsx`                                             | 原地优化                          | 已有 `prevAvatarUrl !== avatarUrl` 失败态重置与首图结算上报，仅修正内联 `ref` 抖动并精简多余合成过渡                                      |
| 吸顶头与底栏         | `packages/frontend/src/components/roleplay/roleplay-header.tsx`、`bottom-nav-shell.tsx`                             | 复用底栏经验                      | `bottom-nav-shell.tsx` 已注释说明弱机 WebView 应避免在滚动列表上方使用 `backdrop-blur`；吸顶头可按移动端/Android 降级为高不透明度纯底色   |
| 公共目录缓存清理     | `packages/frontend/src/lib/api/characters.ts` (`SIGNED_STORAGE_SEGMENT`)                                            | 抽小工具或复刻一致规则            | 已有 `/object/sign/` 过期清理模式；将其扩展覆盖 `/render/image/sign/` 并复用到 `lobby-recommendation-state.ts`                            |
| 推荐批次缓存与帧投影 | `packages/frontend/src/lib/lobby-recommendation-state.ts`、`packages/frontend/src/lib/api/lobby-recommendations.ts` | 原地扩展                          | 保持单一推荐状态源，不引入新 store                                                                                                        |
| 影像广场签名缓存模式 | `packages/backend/src/features/image-plaza/storage.ts`                                                              | 复用设计模式（不跨业务域 import） | 已有 `24h` TTL + 进程内缓存 + `in-flight` 单飞 + 提前刷新余量 + `{ transform }` 的成熟实践                                                |
| 创作者封面签名服务   | `packages/backend/src/features/creator/covers.ts`                                                                   | 原地扩展                          | 大厅列表（`resolvePublicCreatorCoverUrls`）与详情（`resolveCreatorCoverUrl`）职责清晰分离，仅升级公开列表路径的 TTL/缓存/缩略图与单飞机制 |
| 工程遥测白名单       | `packages/frontend/src/lib/perf/grafana-schema.ts`、`page-tracker.ts`                                               | 原地扩展一个有限枚举字段          | 复用现有 `st_page_critical_visual_terminal` 事件，不新建遥测管道                                                                          |

## 2. 详细方案

### 2.1 前端：Android TG WebView 卡片渲染加固

1. **移除首屏卡片 `content-visibility:auto`**（`lobby-poster-card.tsx`）：
   - `LobbyPosterCard` 外层 `<div data-lobby-character-id={character.id}>` 去掉 `[content-visibility:auto] [contain-intrinsic-size:0_240px]`。
   - 理由：`CharacterGallery` 已经通过 `initialRenderCount: 4` + `IntersectionObserver` 分批挂载控制 DOM 规模；去掉零宽 `content-visibility:auto` 可彻底消除 Android Telegram WebView 下视口跳变导致的漏画/错裁。
2. **加固 `<article>` + `<button>` 布局层次**（`lobby-poster-card.tsx`）：
   - `<article className="relative aspect-[3/4] w-full overflow-hidden rounded-[14px] bg-card">` 内，主交互 `<button>` 明确声明 `block h-full w-full`（而不是仅靠 `absolute inset-0` 让表单替换控件自拉伸），或直接以 `relative block aspect-[3/4] w-full overflow-hidden rounded-[14px]` 承接流式尺寸，把 `<PosterLikeButton>` 放在外层 `<article className="relative">` 的右下角兄弟位。
   - 减少叠层 `transition-opacity`：去掉 `<button>` 上非必要的常驻 `transition-opacity`（保留按压态反馈但避免首帧建立多余 opacity 合成层），并确保底部暗渐变、内描边与标题文本处于清晰稳定的层叠顺序（`pointer-events-none`）。
   - 修复 `tagLine` 裁切：外层提供 `pr-12 min-w-0`，内层 `<span>` 仅做 `block min-h-4 truncate`，避免同节点 `padding-right + overflow: hidden + text-overflow: ellipsis` 在部分 WebView 出现无省略号硬截断。
3. **修复 `CharacterCoverImage` 内联 ref 抖动**（`character-cover-image.tsx`）：
   - 将内联 `ref={(node) => { ... }}` 替换为 `useRef<HTMLImageElement | null>(null)` + `useLayoutEffect`，仅在 `avatarUrl` 变化或挂载时同步检查 `img.complete && img.naturalWidth > 0`。
4. **吸顶头 `backdrop-blur-xl` 降级评估**（`roleplay-header.tsx`）：
   - 发现页吸顶 `<header>` 在 `bg-background/95` 下肉眼几乎不透底，去掉 `backdrop-blur-xl`（改 `bg-background/[0.98]`）可与 `bottom-nav-shell.tsx` 保持一致的弱机 WebView 合成线程保护，视觉几乎无差异。

### 2.2 前端：推荐缓存与签名 URL 过期修复

1. **统一识别所有 Supabase 签名路径**：
   - 将当前仅匹配 `/object/sign/` 扩展为同时匹配 `/object/sign/` 与 `/render/image/sign/`（抽一个小 helper `isSignedStorageUrl(url)`）。
2. **`readLobbyRecommendation()` 清理过期签名封面**（`lobby-recommendation-state.ts`）：
   - `readLobbyRecommendation` 读取 `localStorage` 时，基于 `saved_at` 判断是否超过前端签名安全窗口（配合后端新 TTL 24h / 缓存 12h，前端安全窗口可设为 **6 小时**；若部署切换过渡期仍存在旧 1h 签名，可在 URL token / 或保守窗口 **45 分钟** 内过渡，发布稳定后再放宽，**本次保守起见先按 45 分钟剥离旧 `/object/sign/`，对新 `/render/image/sign/` 按 6 小时判定**，彻底兼容平滑发布！）。
   - 被剥离签名 URL 的 `head_cards` 置 `avatar_url: ''`，同时让 `needsLobbyHeadCheck` 返回 `true`，保证立刻触发后台 `recheck` 拉取新鲜签名 URL，避免首帧发出必 400 请求。
3. **修复 `checkedLobbyReadFrame()` 跨批次遗留过期封面**（`lobby-recommendation-state.ts` & `lobby-recommendations.ts`）：
   - `checkedLobbyReadFrame(batch, current)` 合并时，如果某张旧卡不在 `current.head_cards` 中且原 `card.avatar_url` 已过期/为空，不保留旧的失效 URL（置空并触发 `publicHead` 按 ID 补签或回落最新列表），确保不会整次访问永久停在无图状态。
4. **弱网 `recheck` 超时补偿**：
   - 当前入场 `recheck` 在 `ENTRY_RECOMMENDATION_TIMEOUT_MS = 1_500ms` 超时后不会重试；当本页复用的是缓存批次且首屏卡片存在被剥离/失败的签名封面时，允许在首屏稳定后（`criticalVisualSettled`）做 **1 次** 有限后台补拉（5s 超时，不无限重试），把失败的封面恢复出来。

### 2.3 后端：创作者公开封面 360×480 缩略图化与长 TTL 缓存

基于 `research/supabase-cover-transform.md` 的实测结论：

1. **区分公开大厅缩略图与详情原图**：
   - `resolvePublicCreatorCoverUrls(assetIds, log)`（供 `/api/characters` 和 `POST /api/characters/recommendation` 调用）：
     - 目标规格：`{ width: 360, height: 480, resize: 'cover', quality: 68 }`（与前端 `lobbyImageUrl` 保持一致）。
     - 签名 TTL：**24 小时**（`86_400s`，与已公开的 `image-plaza` 共享作品一致，因为进入 `resolvePublicCreatorCoverUrls` 的资产均已通过公开可见性筛选）。
     - 进程内缓存 TTL：**12 小时**（`43_200_000ms`），保证下发给任意客户端的签名 URL 剩余寿命至少 **12 小时**（彻底消除原 60min 签 / 55min 缓存导致的 5 分钟即过期问题）。
     - 增加 `inflight` 单飞 `Map` 去重，避免并发请求对同一 `assetId` 重复签名。
     - 因为 `@supabase/storage-js@2.107.0` 的批量 `createSignedUrls` 不支持 `transform`，改用单条 `createSignedUrl(path, 86_400, { transform })` + **有界并发（并发上限 6）** + **单笔 6s / 整批 10s 超时**。
     - **冷启全量兜底**：当单次调用的缓存未命中数 `misses.length > 24`（仅发生在副本冷启后首次全量目录请求）时，本次先用单次批量 `createSignedUrls(paths, 86_400)` 快速返回 `24h` 原图 URL 保护接口 P95，同时不阻塞返回地对前 24 张按单飞限量预热缩略图缓存（带明确错误处理，不产生 unhandled rejection）。
   - `resolveCreatorCoverUrl(assetId)`（供详情 `/api/characters/:id` 和创作编辑页使用）：
     - 保持原图签名（不带 `360×480` transform），TTL 沿用 60 分钟（私有草稿不可用 24h 公开 TTL），但把进程缓存从 `55min` 下调到 `30min`，保证详情页下发也有至少 30 分钟剩余寿命，且与大厅缩略图缓存隔离（两张独立 `Map` 或带 variant 键，绝不互串）。

### 2.4 可观测性补充

- 前端 `grafana-schema.ts`：在 `ENUMS` 新增 `cover_kind: ['public', 'signed', 'other', 'none']`，在 `st_page_critical_visual_terminal` 上报首张卡的 `cover_kind`（仅枚举值，不记录 URL/token/ID）。
- 后端 `covers.ts`：复用现有 `log.warn` 并补充结构化摘要字段（`event: 'creator_cover.public_sign_degraded'`、`miss_count`、`signed_count`、`mode: 'thumb' | 'batch_fallback'`、`err`），方便 Railway 排障。

## 3. 可靠性设计

- **超时**：Postgres 路径查询保持 `AbortSignal.timeout(5_000)`；单条 `createSignedUrl` 超时 `6_000ms`，整批 `resolvePublicCreatorCoverUrls` 总预算 `10_000ms`；前端弱网补签单次 `5_000ms`。
- **有限重试**：后端签名不自动重试（单张失败不影响同批其他卡返回）；前端缓存补拉最多 1 次，且不叠加 React Query 自动重试。
- **幂等与并发**：纯只读签名操作天然幂等；后端引入按 `assetId` 粒度的 `inflight` 单飞缓存，防止多请求同时打爆 Supabase Storage。
- **事务**：无数据库写操作，不涉及事务。
- **降级与补偿**：
  - 单张缩略图签名失败 → 不拖垮整批列表，其他卡正常展示；失败卡在前端仍渲染 `characterRoomGradient` 渐变底 + 暗渐变 + 角色名。
  - 冷启全量 miss `> 24` 张 → 降级批量 `createSignedUrls(..., 86_400)` 保低延迟，同时后台预热缩略图。
- **限流与容量**：
  - 进程内缓存设硬上限 `MAX_ENTRIES = 2000`（FIFO/LRU 淘汰），`inflight` 设上限 `256`，防止内存无界增长。
  - 缩略图规格固定单一组合 `360×480 cover q68`，不随 DPR 爆炸式生成多套缓存键，既省 CDN 缓存也控制 Supabase origin images 成本。
- **可观测性**：复用 Pino + Faro 现有通道，不新增日志存储、告警默认关闭。

## 4. 最小充分方案与拒绝的过度设计

- **不做的事（明确拒绝）**：
  - ❌ 不做数据库迁移、不新建封面公开桶、不写存量图片搬迁脚本（最小改动直接利用已验证启用的 Supabase Signed Image Transformation）。
  - ❌ 不绕过 `@supabase/storage-js` 手写未文档化的批量 REST transform 请求（维护与升级风险高于收益）。
  - ❌ 不引入新状态库或图片加载第三方框架；全部在现有 `LobbyPosterCard`、`CharacterCoverImage`、`lobby-recommendation-state.ts`、`covers.ts` 内完成。
  - ❌ 不把首屏卡片改造成虚拟列表（当前 4 张/批增量挂载已足够轻量）。

## 5. 演进、兼容与恢复

- **发布顺序**：可前后端独立发布；**建议后端先发、前端后发**（后端下发 `/render/image/sign/` 缩略图后，旧版前端 `supabasePublicImageUrl` 对其原样透传、零破坏；新版前端发布后立即对旧 `/object/sign/` 按 45 分钟清理、对新 `/render/image/sign/` 按 6 小时清理，实现无缝平滑过渡）。
- **旧数据/旧缓存兼容**：用户设备里已有 `localStorage` 的旧推荐缓存（`miniapp:lobby-recommendation:v1:*`）无需换 key 清库，读取时自动按 `saved_at` 识别并剥离过期签名 URL。
- **停止条件与回滚**：
  - 若发布后发现 Supabase Signed Image Transformation 报错率异常（`cover_kind=signed` 的 `error` 不降反升）或 `/api/characters` 延迟升高，可直接通过常量开关/回滚提交将 `resolvePublicCreatorCoverUrls` 切回批量 `createSignedUrls(..., 86_400)`（仅保留 24h TTL 与 12h 缓存），无需数据回滚。
  - 前端渲染加固纯属组件结构优化，单提交即可安全回滚。

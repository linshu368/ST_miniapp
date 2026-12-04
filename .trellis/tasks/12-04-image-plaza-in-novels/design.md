# 设计：影像广场并入小说栏

## 复用调研

| 检索对象                                                                                | 结论                                                                                                                                                                                                                                                         |
| --------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `components/novels/novel-shell-skeleton.tsx` `NovelHeaderFrame`（h1「小说」+ 金色短线） | 复用其样式做两项切换；启动骨架同一组件，切换只是静态链接，不读 storage、不发请求                                                                                                                                                                             |
| `components/novels/library-navigation.ts`（小说栏「回到原处」的 storage 读写）          | 扩展：加「上次停在哪边」的 localStorage 读写（跨会话记住；读写都在 try 内）                                                                                                                                                                                  |
| `components/image-plaza/plaza-gallery-header.tsx`                                       | 第一行左侧的返回箭头 + 标题换成切换，右侧历史/去创作不动                                                                                                                                                                                                     |
| `lib/image-plaza-return.ts`（同文档内存返回快照）                                       | 复用：切到小说前 `saveReturn()`，切回时沿用已有恢复逻辑；加一个内存级「生成页返回到哪」                                                                                                                                                                      |
| `components/nav/bottom-nav-shell.tsx` `matchesNavItem` / `isCreationRoute`              | 改：按 TabId 匹配；/create 与 /create/work 归小说栏；创作栏只含 /creation；新增可选 `hrefOverrides` 让小说项指向上次那边（Shell 本身仍不读 storage）                                                                                                         |
| `components/nav/bottom-nav.tsx` `primaryRouteOf`、点本栏回顶部                          | 改：/create 归 `/novels`；在 /create 再点「小说」回顶部                                                                                                                                                                                                      |
| `creation-hub.tsx` 影像预热 effect、`prefetchImagePlazaFeed`                            | 预热搬到小说页（同样的 afterEntryBackground + idle + canPrefetchInBackground 条件）；卡片改用 `useCreateImagePlazaConversationMutation` 直接进生成页，与广场「去创作」同一路径（含 `startPendingAction('create_conversation')`、`prefetchImagePlazaConfig`） |
| 生成页 `creator_return`                                                                 | 不复用：它带"选作封面"语义。另加内存级返回路径，仅创作页卡片设置，影像页挂载时清除                                                                                                                                                                           |
| `reply-tour-steps.ts` `novels` 步骤                                                     | 改一行：上次在影像时直接 `ctx.navigate('/novels')`                                                                                                                                                                                                           |
| `lib/usage-time/tracker.ts`、`lib/perf/route-template.ts`、`lib/policy/route-map.ts`    | 不改：路由不变，板块与性能维度保持可比                                                                                                                                                                                                                       |
| 后端 / shared 契约 / 数据库 / client-policy                                             | 不涉及                                                                                                                                                                                                                                                       |

## 方案

- `NovelsSectionTabs({ active, onLeave })`：`nav[aria-label=小说与影像]` 两个 Link（/novels、/create），当前项 `aria-current=page` + 金色短线，另一项灰色；touch/hover 意图时 `router.prefetch` 对面路由。小说页放在 `NovelHeaderFrame` 原 h1 位置；影像页放在原返回箭头+标题位置，左侧多 4px 使两页文字位置对齐。
- 记住哪边：`NovelLibrary` 挂载写 `novels`，影像页（`/create` page）挂载写 `images`。只在真实页面写，启动骨架不写。
- 底栏：`BottomNav` 在 pathname 变化后读一次（effect + state，避免 SSR 水合不一致），把小说项 href 覆盖为 `/create` 或 `/novels`。
- 生成页返回：`rememberStudioReturn('/creation')` 仅由创作页卡片设置；影像页（`/create` page）挂载时清除；生成页挂载读一次，`creatorReturn ?? studioReturn ?? '/create'`；内存级，刷新后退回影像广场（可接受）。

## 拒绝的做法

- 不把影像页搬进 /novels 路由下（路由不变，埋点、性能维度、深链、ui-tests 都不用迁）。
- 不在 /novels 挂载后再重定向到 /create（会双跳、白屏）；改为底栏链接直接指向上次那边。
- 不改底栏名字与图标（用户未定）。
- 不加新事件：切换效果用现有 usage-time `image` 板块人数与 /create 页面事件即可评估。

## 可靠性

纯前端导航改动。localStorage/内存读写失败一律退回默认（小说 / 影像广场）。创建会话失败沿用 mutation 错误态，卡上提示可重试，不跳转。无新接口、无重试、无并发写。

## 发布与回滚

只改前端；出问题回退本次前端提交。残留 localStorage 键无害（旧版不读）。

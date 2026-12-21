# 修复安卓TG端大厅角色卡偶发空白与创作者封面失效问题

## Goal

解决安卓 Telegram Mini App 端大厅发现页（`/characters`）自 2026-12-10 以来偶发的两个关联线上问题：

1. 角色卡片位置呈现纯底色空白块（无封面、无渐变占位、无底部暗渐变遮罩、无角色名，仅底部标签与点赞数可见，且部分标签提前硬截断）。
2. 大厅首屏创作者角色卡封面加载失败率（`error`）与缺图率（`absent`）显著上升（24h 生产数据：Android TG 首屏关键图 `error` 9.4%~15.9%、`absent` 8.0%~9.7%，较 12-07 的 `error` 0.0%、`absent` 1.9% 明显恶化）。

## Requirements

1. **消除大厅海报卡在 Android Telegram WebView 下的偶发空白与裁切异常**
   - 保持大厅发现页现有海报卡视觉样式、3:4 比例、底部标题+标签+点赞交互与详情弹层入口不变。
   - 消除导致 Android System WebView 合成/布局丢层的高风险 DOM/CSS 组合（首屏卡片 `content-visibility:auto` + 零宽 `contain-intrinsic-size`、无显式宽高且全绝对定位子元素的 `<button>`、多层冗余 `opacity` 过渡、同节点 `truncate + pr-12` 裁切、以及吸顶头部模糊与图片 `ref` 抖动）。
2. **修复创作者私有签名封面在大厅缓存与续签链路中的过期失效问题**
   - 后端公开大厅封面签名下发时，必须保证剩余有效寿命充足（不再出现签名 60 分钟但缓存 55 分钟、下发即仅剩 5 分钟寿命的情况）。
   - 前端大厅推荐本地缓存（`miniapp:lobby-recommendation:v1:*`）及跨批次保留帧（`checkedLobbyReadFrame`）必须正确识别并处理过期 `/object/sign/` 封面 URL，避免首帧直接用过期签名发必 400 请求，或在 `recheck` 切批/超时后永久停留无图状态。
3. **创作者公开封面在大厅列表启用 `360×480` 缩略图化（不破坏详情原图查看）**
   - 大厅列表/首屏头卡中的创作者公开封面应返回 `360×480`（`resize: 'cover', quality: 68`）缩略图签名 URL，降低弱网失败率与 Android WebView 纹理显存占用。
   - 角色详情与全屏封面预览仍展示高清原图，不降低创作者预览或详情画质。
   - 若缩略图签名发生上游超时或异常，必须安全降级（不阻塞大厅列表返回）。
4. **补齐首屏封面来源可观测性**
   - 在现有前端 `page.critical_visual` 遥测与后端既有日志基础上，区分公开桶封面与签名封面（严禁输出 URL、token 或敏感信息），便于发布后量化核验 `error`/`absent` 回落。

## Constraints

- 保持现有公开 API 契约与字段结构兼容，不新增数据库表、列或 migration，不迁移 Storage Bucket。
- 严禁在前端/后端日志、遥测中记录签名 URL、JWT token、initData 或用户隐私信息。
- 单文件不超过 500 行、单函数不超过 120 行（满足 `pnpm lint:complexity`）。
- 未经用户确认门禁（多端策略归属 `surface_policy`、AI 玩法助手说明同步 `player_assistant_docs`）和规划审核通过前，不执行 `task.py start` 也不写产品代码。

## Acceptance Criteria

- [ ] 大厅海报卡在 Android Telegram WebView 下不再依赖首屏 `content-visibility:auto` 与无宽高 `absolute inset-0` `<button>`，且视觉与交互在桌面/移动端验收中保持与现版一致（左卡长标签正常省略、无提前硬截断）。
- [ ] 前端推荐缓存与目录缓存均在过期阈值后清理过期 `/object/sign/` 封面 URL，跨批次 `checkedLobbyReadFrame` 不再永久保留过期封面 URL；`recheck` 返回新签名 URL 后卡片自动恢复加载。
- [ ] 后端公开大厅封面签名采用长 TTL 与充足刷新余量（下发给客户端的 URL 剩余寿命 >= 12 小时），且大厅列表创作者封面输出 `360×480` 缩略图（冷启超阈值时安全降级、不拖慢接口），详情页继续返回原图。
- [ ] 现有单测、类型检查、复杂度检查、后端日志静态门禁与前端构建全部通过；必要回归用例覆盖推荐缓存过期清理、跨批次封面刷新、后端缩略图签名缓存与降级路径。
- [ ] 发布后 24–48h 生产 Grafana Loki 复验：Android TG `/characters` `st_page_critical_visual_terminal` 的 `error` 与 `absent` 率明显回落（目标 `error <= 2%`、`absent <= 3%`），且 `st_page_critical_visual` P95 较基线下降。

## Android/iOS 性能 P95 门禁

- 受影响页面：`/characters`（大厅发现页）
- 受影响接口：`GET /api/characters`（含 `limit=12` 公共头）、`POST /api/characters/recommendation`（含 `include_head_cards: true`）、`GET /api/lobby-characters`
- Android 页面加载 P95：基线 `st_page_ready` `1,166 ms`（N=418）、`st_page_critical_visual` `4,598 ms`（N=413） / 目标 `st_page_ready <= 1,200 ms`、`st_page_critical_visual <= 2,500 ms`
- iOS 页面加载 P95：基线 `st_page_ready` `1,248 ms`（N=66，低样本）、`st_page_critical_visual` `3,542 ms`（N=62，低样本） / 目标 `st_page_ready <= 1,300 ms`、`st_page_critical_visual <= 2,200 ms`
- 接口 P95：无可见样本（Grafana Loki 近 24h `st_api_total` 与 `st-miniapp-backend` 无 `/api/characters` 及 `/api/characters/recommendation` 的 P95 样本，不补零或推测） / 目标：发布后在 Railway/Loki 核验不劣化（`<= 800 ms`）
- 数据来源与观测窗口：Grafana Cloud Loki `service_name="st-miniapp"`（`st_page_ready`、`st_page_critical_visual`、`st_page_critical_visual_terminal`），窗口 `2026-12-20 16:26 – 2026-12-21 16:26 CST (24h)`
- 发布后验证、无可见样本/低样本及不适用说明：iOS 样本量 < 100 标为低样本，接口 P95 当前无可见样本；发布后取同口径 48h 窗口按 `android`/`ios` 与 `cache`/`fetch` 分组对比 `st_page_ready`、`st_page_critical_visual` 及 `error`/`absent` 占比，并由 Android TG 真机人工复验大厅首屏与返回刷新。

## Notes

- 调研结论已沉淀至 `research/supabase-cover-transform.md`。
- `task.json.meta.surface_policy` 与 `task.json.meta.player_assistant_docs` 当前保留 `pending`，待与用户明确确认后更新并通过门禁检查再启动任务。

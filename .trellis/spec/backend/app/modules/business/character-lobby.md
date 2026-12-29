---
module_id: backend.business.character-lobby
title: 角色卡、大厅与收藏
scope: backend
category: business
status: active
owners: [backend]
last_verified_task: .trellis/tasks/12-10-lobby-quality-score-v2/
last_verified_at: 2026-12-29
---

# 角色卡、大厅与收藏

## 职责与边界

提供角色列表/详情、最新红点、收藏、运营置顶和推荐排序，不负责聊天执行。

## 当前状态

公开角色发现、用户收藏、排序参数和每日排序分重算已落地。

## 入口与调用者

Frontend 大厅及 Admin 排序配置调用 characters/favorites/lobby API。

## 涉及文件

| 路径                                        | 职责     |
| ------------------------------------------- | -------- |
| `packages/backend/src/routes/characters.ts` | 角色 API |
| `packages/backend/src/routes/favorites.ts`  | 收藏 API |
| `packages/backend/src/features/lobby/`      | 大厅排序 |

## 关键实现链路

请求参数 → 公开/用户鉴权 → 排序与置顶配置 → repository → DTO。

## 数据、契约与外部依赖

依赖 app_core.characters、features 收藏/排序表和 shared 角色契约。

## 关键节点与约束

测试卡与发布状态必须过滤；大厅定时重算不依赖 analytics 运行时视图。

## 验证方式

Backend lobby/route tests 与 Frontend 大厅人工回归。

## 已知缺口与待核验项

排序参数调整需观察推荐质量与任务容量。

## 关联模块

`frontend.business.character-lobby`、`shared.business.character-lobby-contracts`。

## 角色互动

`routes/character-social.ts` + `features/character-social/repository.ts` 提供 Telegram鉴权的 social批量/单项查询、PUT like、评论分页/发表/删除/举报。批量40项，评论每页20条。匿名公开DTO不返回用户ID；日志不记录评论正文。写入采用features中的服务端函数、受限search_path与RLS，原character_favorites为收藏数量唯一来源。

迁移 `packages/shared/migrations/20261029_character_social.sql` 新建 character_likes、character_comments、character_comment_reports。UUID幂等、删除墓碑、作者权限、举报唯一性、并发限流已纳入 `scripts/test-character-social-migration.sh`（迁移已在生产执行，脚本 2026-11-30 删除，需要时按 Git 历史取回） 隔离Postgres验收。

## 角色质量评分的平台资历

`ranking-stats.ts` 在每日离线评分聚合中先筛选用户与角色配对资格：用户第一次向某卡发起聊天（包括失败尝试）时，首次有效聊天已满24小时且第10个有效逻辑轮次完成时间严格在先。资格只由全历史事前行为决定，不能用当前资历或本卡后续长聊追溯纳入新人首体验；注册时间不参与判断。

有效资历要求success且输入/回复非空白；同session+turn的重生成只算一次，缺session或turn的历史按id。时间取最早成功revision的不早于created_at的结算时刻，旧记录缺结算时间时近似使用created_at。分支继承引用不新增资历；消息显示编辑/删除不改变原生成事实。

一次参数化SQL复用窄字段全历史CTE，D30/R48仅聚合合格配对。既有窗口/权重/封顶/20人门槛和合格用户发起轮次（含失败占位）口径不变，R48有界回溯仅影响原新客观察，不裁剪平台资格历史。窗口有活动但无合格样本的卡输出n=0与null指标并覆盖旧分，按现有冷启动处理；不以缺样本判差卡。

复用专用连接、查询超时、advisory lock、原子落表及失败保留旧快照；job记录合格配对、零样本卡和回访观察数，无用户正文/身份日志。无schema迁移或公开API变更，未来发布后下一次成功刷新才生效。固定验收`pnpm test:lobby-ranking`执行现有单测和一次性本机PG17真实SQL；`ST_LOBBY_SCORE_BENCHMARK=1`增加40万虚构记录EXPLAIN。未运行生产重算，线上发布仍需授权与刷新结果核验。

## 前几屏优质轮换

鉴权recommendation批次与exposures独立于公开目录；发布后对全体用户生效，不读取旧enabled/rollout作为启用条件。24h open、显式resume、refresh CAS及30秒undo窗口。features两表保存当前/上一批/最近3批头及曝光摘要。纯算法可靠40/头档70、实际曝光2–7天恢复/14天回流、90天可信证据；qualified-v1只由新资历job写，零样本（`n_c = 0`）静默期保留旧可信，部分样本（`0 < n_c < min_users`）按样本占比单向下调融合当期低分（防止僵尸高分卡吃老本且不因先验收缩虚抬差卡），成熟样本当期分完全覆盖。可靠候选不足明确降级旧排序。固定命令pnpm test:lobby-ranking覆盖真实PG17权限、幂等、并发、时间与迁移重放。

## 作者自用折扣

作者用自己的卡付费聊天：卡在大厅可见（ready+public+有已通过版本+上架未归档，同 `discoverableCharacterWhere`）才给 6 折（shared `CHARACTER_CREATOR_SELF_DISCOUNT_RATE`），与 VIP 折扣取低不叠加；私密、首次审核未过、被下架的卡无作者折扣，VIP 照常。`creator-billing.ts` 的 `getCharacterCreator` 一次查出作者与可见性，`isCreatorSelfDiscount` 供生成计费（generation-prepare / generation-runtime → precheck）、`/api/models` 显示价与付费钱包拦截共用；每轮按计费准备时状态写入不可变快照，不追溯。40% 创作奖励与畅聊「仅限自创」只看作者身份，不看可见性。

## 本人创作统计

GET /api/creator/analytics 复用Telegram鉴权，owner只来自服务器，section选择总览/作品/奖励/反馈/选卡分页。features/creator/analytics-query.ts 参数化只读SQL，analytics-repository.ts负责只读事务、6s语句超时、签名封面与匿名评论映射。按本人拥有卡读取成功原history，排除自用/继承轮并合并revision，先取首次成功再筛日期；跨卡玩家去重，同卡深聊/回访。奖励按真实到账和实际追回各自事件时间统计，不重算40%、不改账本。私密/下架不擦掉历史统计，单卡越权404，故障503。无migration。真实SQL回归纳入原creator PG17脚本，接口权限/参数另有route回归。

### 心愿回应

character-wishes routes 使用服务端认证身份，repository 调 features 的限定RPC。所有心愿只允许public，契约和DB同时拒绝private；公开结果不含作者身份。关联资格为本人公开且有有效审核版本，展示app_core.characters已发布快照。回应与notifications事务提交并business_key去重。creator publish仅在成功后附加可选关联；关联失败不改写发布成功事实，不重做审核或计费。

## 推荐首屏与评分去重

open/resume复用已保存批次并校验当前可见性；创建、换批及撤回保留锁内复查。首屏可选择附带最多12张卡片摘要。评分任务取得专用锁后检查单行成功标记，仅在缺失、规则变化或距离上次完成已满24小时时重算。

## 本地直连性能优化（2026-11-11，正式采样未通过）

recommendation/featured 原缓存 owner 与2秒周期不变，catalog-read 在同一数据库快照计算实际投影SHA256，未变化只传摘要。候选原10000上限与金框无上限保持分别读取，不依赖 updated_at、不改变评分或冷卡随机算法。head-read 每次执行原可见性筛选及缺位补齐，再逐行核验完整公开字段；仅变化字段组回传完整卡片，不截描述/标签。每DB客户端缓存上限256条/2MiB，请求固定dispatch快照以抵御并发替换，缺payload或身份不匹配报错，不以旧卡兜底。读等待12秒上限、无新增重试；超时不刷新缓存，但不声称强制取消已提交的驱动SQL。

复用既有HTTP/DTO/角色权限，无新migration或依赖。失败沿用原owner错误/金框降级语义，应用回退即可恢复旧读法。`catalog-read.integration.test.ts` 用显式 ST_LOBBY_PG_PORT=55439 的一次性本机PG17库验证真实参数化SQL、字段/顺序/隐私失效、完整描述、10000/全量范围；不加载应用env或远端URL。现有catalog/head/route/ranking回归继续运行。

## 创作者删除自己的卡

`DELETE /api/creator/characters/:id`（Telegram 鉴权、`handle('delete')`）经 `mutate_creator_character(...,'delete',...)` 软删除：同一把锁下转私密并写 `character_creations.deleted_at`，重复删除原样返回，删后 create/save/publish/visibility 一律 P0404。`CreatorCharacterRepository.list/get` 过滤已删除。公开入口（can_discover_character 及同口径 SQL/Prisma）因私密自动排除；`can_use_character` 不变，已有 access grant 的玩家和作者本人继续用删除前发布的版本。创作数据统计不过滤已删除卡（收益要对得上）。迁移 `20261124_creator_character_delete.sql` 带生产函数 md5 前置校验。

## 角色质量评分 v2 与周度置信淘汰

`quality-stats-v2.ts` + `quality-score-v2.ts` 彻底替换旧 `qualified-v1` 及 `trusted_*` 吃老本逻辑为 `qualified-v2`：仅统计首触前平台首次有效对话满 24h 且完成第 10 个有效逻辑轮次的老用户，剔除作者自玩（`character_creations.owner_user_id`）、测试会话（`creator_test`）、分支继承轮次（`branch_inherited_turns`）与测试卡（`is_test`）；90 天窗口、45 天半衰期指数衰减，多公开版本卡在最新 `published` 公开版本（`app_core.character_versions.audience = 'published'`）前的旧证据权重 `×0.5`。

三阶段 8 指标经全站均值 Beta 后验平滑后按冻结物理标尺（`anchor_version = '2026-12-10-v2'`）映射为 0–100 分（留存优先权重）：① 吸睛与防秒退 10%（曝光开聊率 5% + 进房开口率 5%）、② 对话深度与回访 65%（5 轮留存、20 轮深聊、120 轮对数深度、满 7 天观察期的跨上海自然日回访）、③ 收藏与星尘价值 25%（收藏率、`>=3` 轮实扣星尘率），进房后的留存与内容价值合计占 90%。后验标准差 `score_sd` 按用户级线性化合成分实测加权方差融合平台池化方差计算。

`persistQualityV2Scores` 覆盖写入 `features.lobby_ranking_scores`（`quality_version = 'qualified-v2'`，`min_users = 8`，`trusted_*` 全部清空为 `NULL`），读路径按 `n_eff >= minSample` 直接取当期 `score` 驱动公开目录、金框 Top 8、老用户 24h 轮换（40 可靠 / 70 头档 / 2 探索位）与新用户 7 天默认头部。同时按上海自然周更新 `features.lobby_quality_weekly_snapshots`（保留 180 天），由只读视图 `analytics.lobby_elimination_candidates` 输出连续两周满足 `n_eff >= 8`、`P(score < 45) >= 85%`、`depth_score < 60` 且两周间有新增老用户证据的淘汰候选与高曝光 `is_unattended` 标记，供每周人工复核后通过 `admin character eliminate` 分流处置（玩家 UGC 转私密并通知作者、官方卡直接归档删除）。

### 新卡发现与老用户多屏动态去疲劳排位

在不改变金框前 8 保护与 `exploration_count` 配置上限的前提下，系统性解决陈年冷卡断层墙、老用户前几屏老面孔固化及小样本先验收缩：

1. **老用户 12h 周期换批 + 多批次曝光与已聊历史持续降权**：默认自动轮换周期设为 `12h`（支持手动“换一批”与 30s 撤回）；`exposureWeight` 对 48h 内已曝光卡强冷却至 `0.08×`，2–10 天线性恢复至 `0.55×`，10–28 天渐恢复至上限 `0.85×`（永不超过未曝光新面孔 `1.0×`），并结合 `seen_batch_ids` 多批重复曝光叠乘疲劳衰减（`0.72× / 0.52×`）；同时读取用户近期 `experience.chat_history` 对已聊过的卡施加 `0.22×` 发现降权，叠加同标签与同 UGC 创作者（`owner_user_id`）打散。
2. **前 12 位按屏职责编排 + 非线性质量梯度**：第 1 屏（1–4 位）抽取 `70+` 头档好卡并保持加权抽取自然顺位（不按原分死锁第 1 位）；第 2 屏（5–8 位）与第 3 屏（9–12 位）各为「3 张 `40+` 合格成熟卡 + 1 张探索位（第 8 位、第 12 位）」；成熟卡采用非线性质量曲线 `matureQualityWeight` 拉开 80+ 精品与 40+ 擦线卡的抽样权重，同时保留 `70–90` 档间适度竞争弹性。
3. **新卡早期 UCB 倾斜与新晋毕业卡反收缩补偿**：探索位剔除 `is_unattended` 与早期扑街卡（`n_eff >= 4 & score < 32`），向近 14 天新上架与 `n_eff >= 1` 高潜苗子集中倾斜（较 >30 天停滞老冷卡高 30 倍以上）；刚跨越 `8 <= n_eff < 28` 且 `score > 52` 的新晋优质卡按 `score_sd` 获最多 `+8` 分平滑 UCB 补偿。
4. **第 13 位起 3:1 定比穿插 + 四层沉淀（消灭 600 张纯冷卡断层墙与老客第 4 屏固化）**：全局底表与老用户个性化尾部均按每屏「3 张 `40+` 合格成熟卡 + 1 张新锐/高潜苗子卡」定比穿插（老用户尾部同样按曝光与已聊历史做 Efraimidis-Spirakis 加权随机重排，防止刚从前 12 位轮换下去的老熟卡堆积锁死在第 13–24 位）；合格成熟卡排完后依次为剩余新锐卡、活跃普通冷卡，末尾归档段依次下沉 `> 30d` 停滞老冷卡 / 早期扑街卡、`< 40` 成熟低分待淘汰卡及 `is_unattended` 卡。

### 有界后验标准差校准与淘汰快慢双通道（2026-12-16）

1. **有界方差校准与留存优先权重（不歧视高吸睛封面，只对低留存降权）**：默认阶段权重调整为 `10% 吸睛 + 65% 深度留存 + 25% 收藏星尘`，不对优质封面做任何逆向扣分；`quality-stats-v2.ts` 将单用户线性化子项截断至 `[0, 1]`（`variance_model = 'bounded-unit-v2'`），`quality-score-v2.ts` 对第一阶段有界项施加 Popoviciu 方差上界，消除 `score_sd` 虚胖。同时在排位侧实行双层低留存降权：（a）成熟卡即便总分 `>= 40`，若 `depth_score < 34`（`MIN_RELIABLE_DEPTH_SCORE`）直接移出前排可靠池与 `3:1` 主力流、沉入末尾 `lowMature` 归档段；`34 <= depth_score < 50` 按 `0.40×..1.00×` 连续降权，且 `depth_score < 45` 不享受新晋毕业 UCB 抬分；（b）冷启动新卡一旦累积 `n_eff >= 2.5` 且 `depth_score < 38`（`hasEarlyWeakRetention`），立即取消近 14 天新卡加权加成并移出 `3:1` 新锐穿插快车道；`n_eff >= 3 & depth_score < 18`（`isEarlyColdFlop`）直接停止探索位分配。
2. **快慢双通道人工评估参考视图与零发版运营台闭环（`20261216_lobby_elimination_fast_slow_channels.sql` + `20261216_lobby_elimination_per_card_notifications.sql`）**：`analytics.lobby_elimination_candidates` 计算纯进房内容分 `content_score`（`(65*depth + 25*value)/90`），分设 `fast` 快通道参考（`n_c >= 10 & n_eff >= 5 & depth_score < 18 & content_score < 26 & P(score < 45) >= 85%`）、`slow` 慢通道参考（`n_c >= 12` 连续两周达标）与 `watch` 观察池；`admin.eliminate_characters(uuid[], jsonb DEFAULT NULL)` 与 `admin.send_personal_notification` 同步接入 Web 运营平台（`角色卡质量淘汰` / `发送个人通知`）及 CLI（`character eliminate --notifications-file` / `announcement send-personal`），后续下卡与发站内个人通知均可直接在运营平台完成，无需代码发版。

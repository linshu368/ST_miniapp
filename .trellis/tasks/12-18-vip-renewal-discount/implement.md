# 执行计划

顺序：shared 契约 → 迁移与测试脚本 → 后端 → 前端 → 手册与文档 → 验证 → TEST → 生产。

1. shared：`api/vip-renewal.ts`；`vip.ts` 的 `renewal_offer` 和提醒窗口；`growth-prompts.ts` 加 `vip_renewal`；导出。
2. 迁移 `20261218_vip_renewal_discount.sql`（domain: billing, features, admin）：
   - 订单加两列和 CHECK；
   - 新建投递表；
   - 提醒窗口、候选、插入三个函数原地替换，删掉 `insert_due`；
   - 增长弹窗白名单加 `vip_renewal`；
   - 配置 key 加校验函数；
   - 前置守卫和事务内自检。
     另写 fixtures baseline（生产函数原文）和 `scripts/test-vip-renewal-discount-migration.sh`，在 PG17 容器里跑：重跑、守卫拒绝、CHECK 拒绝非法快照、窗口函数边界。
3. 后端：
   - `vip/renewal-config.ts`（读配置）
   - `vip/renewal-offer.ts`（纯函数 + 组合读取）
   - 下单快照与仓库类型
   - `MiniappVipRepository.readLatestGrant`，三个调用方改过来
   - `free-zone/access.ts`（续费开通礼、下一次畅聊日、整段结束时间）
   - `/api/vip/status` 加 `renewal_offer`
   - 增长弹窗：`vip/renewal-prompt.ts` 和路由接入
   - 提醒：`vip-expiry-reminder.ts` 改为后端拼文案
   - 私信：`growth/telegram-dm.ts` 抽出，`vip/renewal-dm.ts` 和 `renewal-dm-job.ts`，在 server 启动处挂上
   - `admin-client` 登记配置
4. 前端：`lib/vip/renewal.ts`、连接条、倒计时、弹窗卡、秘境细条、VIP 卡一行、VIP 页（抽出月卡区块）。
5. AI 玩法助手手册：`vip-benefits.md`、`free-zone-guide.md`，措辞含糊。架构文档 VIP 段、`registry.yaml`。
6. 测试：按规划要加的回归测试（计费/迁移风险，已在规划里确认）：
   - `renewal-offer.test.ts`：窗口边界（7 天前一刻、到期一刻、过期）；`phase`；畅聊日已过；`chain` 8 天；配置关。
   - `access.test.ts` 补：续费在周四 12:30 / 周五 11:00 付款 → 开放到下周五 12:00；非续费照旧 5 天；周一续费 6 天；`endsAt` 是整段。
   - `renewal-dm.test.ts`：时间表合并（畅聊日与 7 天前同日、与 48 小时同日）、安静时段、只取最近一条、过期不发。
   - `RechargeUseCase.test.ts` 补：窗口内续费价与快照；窗口外原价；读失败不建单。
   - `vip-expiry-reminder.test.ts` 跟着改。
7. 验证命令：
   - `pnpm --filter @miniapp/shared test`
   - `pnpm -r typecheck`
   - `pnpm --filter @miniapp/backend test`
   - `pnpm --filter @miniapp/frontend test`（相关）
   - `pnpm lint:complexity`、`pnpm lint:backend-logging`、`pnpm lint:migrations`、`pnpm lint:db-contract`
   - `bash scripts/test-vip-renewal-discount-migration.sh`
   - 前端 build
8. 人工场景（TEST）：
   - 改一个测试会员的到期时间到 3 天后，看 VIP 卡、VIP 页、秘境细条；
   - 下单看金额；
   - 用模拟时间的单测覆盖畅聊日；
   - 跑一次 Cron `--dry-run`；
   - 在 TEST 发私信给测试 TG 号。
9. 生产：迁移 → 合并发布 → 核对部署 → admin CLI 发布配置（先给用户看 diff）→ 线上核对：接口返回、Cron 日志、私信任务日志。之后看那 28 人的续费率。

失败路径：

- 配置缺失或无效：功能关闭，有测试覆盖。
- 读会员失败：下单 503，有测试覆盖。
- 私信 403：回写不可达，有测试覆盖。
- Cron 行锁复核拿到旧值：`skipped_stale`，沿用已有逻辑。
- 弹窗事件写入失败：前端不弹，沿用已有逻辑。

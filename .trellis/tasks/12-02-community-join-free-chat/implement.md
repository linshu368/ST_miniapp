# 执行计划

1. shared 契约：free-zone（community_days、via community）、growth-prompts（reward_days、context、community_ended）、community（reward_days、free_chat_ends_at）；更新 shared 契约测试。
2. 迁移 `20261202_community_join_free_chat.sql`（加列、放宽 CHECK、新函数、权限）+ 清理迁移；`scripts/test-community-join-free-chat-migration.sh` 在一次性 PG17（--network none）里建生产同构表与配置，执行两遍，覆盖：首次领奖起止与通知、顺延起点、过去的起点按 now、已领（含旧 500 星尘记录）返回 already_rewarded、关闭/错群/排除/收据不符、非法天数与过远起点拒绝、并发两会话同一用户只发一次、不写钱包流水；清理迁移删旧函数与配置行、重跑不报错。migrations README 记录。
3. 后端：access.ts 分段与顺延、access-facts 读进群畅聊、community facts/grant/welcome、growth 规则与路由、日志字段；补 access.test / prompt-rules 测试 / growth-prompts 路由测试 / community 相关测试中受影响的用例。
4. 前端：进群卡冰蓝奖励区与两种文案、到账提示与刷新目录、我的页入口、VIP 卡抬头、畅聊状态文字；lib 单测。
5. 运营平台：畅聊开放编辑器加天数、摘要文案；admin 测试。
6. ui-tests：growth fixture 改字段，加体验结束场景；`pnpm test:ui --grep @growth`（或现有分组）回归。
7. 验证：`pnpm -r typecheck`、受影响包测试、`pnpm lint`、`pnpm lint:complexity`、`pnpm lint:backend-logging`、`pnpm lint:db-contract`、build。
8. 发布：PR → dev（CI 通过后合）→ TEST 执行迁移并 inspect → 发布分支从 main 摘提交 → 生产迁移 → 合 main → 部署核对 → 清理迁移（TEST → 生产）→ 同步回 dev。

## 失败路径与人工场景

- 读用户事实失败 → 收据 failed、webhook 2xx、日志 err；人工按收据补发。
- 新函数返回 disabled / ineligible / already_rewarded → 不发欢迎语（原规则）。
- 前端到账轮询期间关闭小程序：下次打开目录已开放，「我的」入口消失（已领）。
- 真机：Telegram 内点进群 → 回来看到「✦ 免费畅聊 +3 天」与栏目开放；对话页体验刚结束一轮后弹卡。

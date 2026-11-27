# P1 实施顺序

1. 接收 P0 身份映射、测试数据、Admin/Auth 隔离结果和 consumer 清单。对输入输出与错误码先写 shared 契约，验证各调用方及 Fastify 路由 readiness。不同 host 的部署示例随实现更新 README/spec。
2. 添加迁移与 registry。单文件用隔离 PG 真实双连接验证 ensure-email、唯一、RLS/ACL、回滚、耦合触发器。检查 test 与 production shape。无构造线上业务行。
3. 完成 provider 边界、可信产品来源和 Admin 预检查，建立本地会话/恢复 store；按创建、重复、超时、过期、错误密码、伪造过期或双 transport、并发登出等路径覆盖。单独签收共享 Auth 配额/模板及现有 Admin/CLI。
4. 按开始、state 校验、换码、profile.id 校验、映射和交付接通 OIDC。分别验上游失败、取消、重放、状态跨渠道、JWKS 轮换、首次建号竞态与归因无污染。按证据逐一启用认证能力，先限制 TEST。
5. 逐域迁首批业务 consumer，以 UUID 通过授权。对比读私有详情、聊天并发、断流恢复、已有账务、首次开户触发器和产品禁用路径。整理实测日志和错误分类。
6. 运行 pnpm --filter @miniapp/shared test、pnpm --filter @miniapp/backend test、pnpm -r typecheck、pnpm lint:imports、pnpm lint:backend-logging、pnpm lint:db-contract、pnpm lint:migrations、pnpm lint:complexity 与影响构建。隔离 DB 与 TEST 验收覆盖并发、删除/恢复、跨账号拒绝和一次计费。涉及 auth/计费高风险薄弱断言须提议具体回归用例并经规划核定。
7. 产出可供 Web/Android 联调的 DTO fixture、测试结果及兼容回退 SHA。保留扩展 DB；密码恢复未知先停止邮箱签发和外呼，按故障处理。

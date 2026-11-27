# 三端实施总计划

## 依赖与交付

1. **P0** 先输出证据并签收。若 tgid 或回跳/SSE 证明不足，可继续内部独立模块验证，站外 Telegram/Android 正式启用停在对应检查点。P0 不发生产。
2. **P1** 按 shared DTO → DB 扩展 → auth handler → UUID consumer → 兼容后端引入。会话与通用权限契约稳定后，P2 可用真实 DTO fixture 并行推进；开站外读写之前必须有迁移和真实业务回归证据。
3. **P2** 首条角色→聊天纵切运行后，交接 Vite Android 资产契约和平台 adapter 接口。P3 工具链可在 P0 后提前准备，Android 联调依赖 P1 和 P2 已验证产物。
4. **P4** 必须等 P1/P2/P3 的候选及 P0 场景到齐。先完整 TEST 再生产；扩展迁移逐文件手动应用，先 Backend，再 Web 与 APK，再逐次打开策略。上量保留可验证的旧 TG 对照。

## 验证与放行

- 运行现有 shared、Backend、Frontend tests，pnpm -r typecheck、pnpm lint:imports、pnpm lint:complexity、pnpm lint:backend-logging、pnpm lint:db-contract、pnpm lint:migrations、Frontend build。各后续工作包新增的构建命令需先创建再加入 CI。跨包 build 及所有已发布契约消费者必须通过。
- UI 复用 packages/ui-tests 的虚构 HTTP/SSE，补站外登录/切号、路由与策略、断流恢复、升级提示。真机另测系统键盘、深链、WebView 和签名，真实 TEST 联调覆盖验证码、身份、计费及弱网。邮件/Bot 外呼失败、持续/恢复、重复操作和权限拒绝要验证。
- 上线前取按 surface、OS、路由和 release 的七日基线。新功能无可见样本用 null。新 H5 和 APK 登录 P95 ≤2500ms，核心可用 ≤3500ms，APK 冷首帧 ≤2000ms，session/policy ≤500ms，外部验证后台预算 ≤2000ms，首字额外 transport/auth P95 ≤150ms。iOS 原生 APK 不适用，iOS H5 和 TG iOS 保持独立分组。24 小时看故障，七日每关键组至少 200 个有效样本再评估，基线不可用时保留实际缺口。
- 同一回滚窗口内如出现错绑、越权、错误记账、原 TG 回归或串流缓冲，停止新功能或 APK 推广，保留已写数据和兼容 Backend。按一条请求/流程的日志证据定位，使用前向修复。APK 以更高 versionCode 签发恢复版本。

本父任务的交付是计划、依赖与集成签收。执行时从 P0 子任务进入，不以父任务启动替代子任务审核。

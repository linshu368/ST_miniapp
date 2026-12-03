# Web/H5 一期执行清单

- [x] TEST 接入 Resend SMTP，统一 13 类用途/操作说明模板，增加可替换发件人环境配置；同步三个 Resend 变量到 pr-1273 并验证部署在线，管理 token 仅留本地。离线预览/回归通过，真实收件与正式域名仍待签收。

- [x] 新建独立 Web Trellis 任务，记录 Android 二期、Web 全功能与现有支付。
- [x] 记录保留 Telegram 专属身份条件和共用现有 Supabase Auth 决定。
- [x] 记录共用一套内容、隔离个人数据及 Web Telegram 账号延续决定。
- [x] 记录沿用现有 UI 和内容，Web 一期只增加 H5、PC 自适应及必要浏览器交互的要求。
- [x] 用户于 2026-11-29 明确要求开始实施；规划门禁通过，任务进入 in_progress。
- [x] 完成本地 Web 装配、邮箱认证、TG 入口分流、UUID 守卫、缓存隔离及 Web 支付适配候选。
- [x] 通过契约/认证 SQL/前后端测试、两套前端与 Admin 构建、三种宽度登录及 TG 启动回归；详细计数与未签收边界见 verification.md。
- [x] 记录用户选择「先保留本地改动」；本轮不提交/push、不创建 PR、不执行远端迁移或部署，真实环境验收项继续未签收。
- [x] 记录后续 Web/H5 新建独立 Vercel 项目，连接同环境现有 Railway Backend；部署决定不改变本轮仅保留本地改动的范围。
- [x] 用户随后要求开始处理 Vercel 部署；已核对连接与 Railway development API，因用户要求更换 Vercel 账号，等待正确账号连接后创建独立 Web 项目。
- [ ] W0 签收仓库、环境、Auth 隔离、Telegram ID、TTZF 与 SSE 可行性。
- [ ] W1 签收认证、旧客户端、数据库形状、consumer、ACL、竞态与一次账务。
- [ ] 签收同 TG ID 两端读写、不同账户私有数据隔离、共用内容和同设备切号验收。
- [ ] W2 签收 Vite/Next 共用页面、端策略、响应式体验和首条 Web 流。
- [ ] 同一 fixture 签收手机与 PC 的 UI 对照，覆盖五项导航、主题、内容顺序、聊天输入、媒体、创作和固定支付栏。
- [ ] W3 签收真实 Web 充值、VIP、保留现有 TG 回跳、旧单及回退。
- [ ] W4 签收 27 个既有页面、Web 新页面、各业务动作和 Telegram 专属功能引导。
- [ ] W5 签收 TEST 和生产分波、回滚演练、旧 TG/Admin 回归、每端 P95 与发布证据。

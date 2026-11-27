# 三端总体设计

## 设计输入与当前事实

- 冻结源稿 [Web/H5](research/01-Web-H5设计稿.md) 与 [Android APK](research/02-Android-APK设计稿.md)。源稿基线 c06971003ba5，规划以 7929107d44be 的最新 origin/dev 为准。Auth 项目选择以本次用户确认及 P1 设计为准。
- [基线核对](research/baseline.md) 记录实际源码、文档差异、部署未证实项。目标文件、DTO 和策略规则在本任务树中为设计；模块现状索引由实施证据回写。

## 模块与依赖方向

- packages/frontend 保留 Next App Router 的 Telegram 路由、落地页 rewrite、early ready 和服务端公开代理。新增同包 Vite SPA 入口，Web 用 History，Android 用 Hash。页面主体下沉至按功能域组织的 screens，由薄路由装配。现存 Frontend spec 对 Next 有明确要求，P2 须先在已审核设计范围更新 spec；React、Tailwind/Radix、React Query、Zustand 和 reply-renderer 继续复用。
- packages/android 负责 Capacitor、原生构建、App Links、系统能力和签名。通过构建资产接 frontend，仓库应用包之间继续以 HTTP 或明确的发布产物边界协作。Backend/Fastify 提供产品会话和业务 API/SSE，Supabase 为数据权威；Admin 与 CS 继续使用既有边界。
- surface、realm、method 与 capability 单独建模。RouteId、FeatureId 与 action 在静态注册表约束，策略负责展示及直链状态；后端按服务端 Principal、资源归属和功能权限裁决。客户端端标识和版本是兼容信号。
- 认证把 proof 与 identity 分开。Mini App initData 与 OIDC 分别验签，按经验证的 tgid 汇入现有 app_core.users UUID。用户已选 TEST 与生产分别共用各自的现有 Supabase Auth 项目，先验证产品与 Admin 隔离。邮箱按经验证的产品 Auth subject 唯一映射 UUID。保留邮箱、现有 Auth 用户、共享模板与邮件额度均由 P0 核验，全部通过才开邮箱功能。Session、短期 OIDC 事务与恢复状态按 DB 契约落位，具体见 P1。
- Web 走同站 HTTPS 子域、HttpOnly Cookie 与精确写 Origin；Android 走 Bearer、安全存储和系统浏览器授权。REST/SSE 共用 transport 边界，省去第二套数据层。公开请求省略产品凭据。TG 当前启动/聊天关键路径不增加产品会话远程读。
- 策略以 Git 单源、schema/revision、Backend runtime-config 快照、ETag、保守默认管理。P2 提供接口与默认关闭，P4 独占生产开放和回退。仅需要登录或宿主才能执行的动作由服务端守卫。首发不建设运营界面、远程代码更新框架或额外缓存服务。

## 可靠性与边界

- 只对安全读取做有限重试并共享超时。开户、OTP、授权码和兑换等写请求不自动重放。唯一约束、事务、锁/CAS 控制跨实例重入，跨系统未知结果在会话发行前保守处理。P0 用受控故障验证恢复；超出证据时关停相关功能。
- 客户端按环境、realm、UUID、登录代次隔离缓存。退出取消请求与流并收敛写入。SSE 继续使用既有流与恢复机制，公开快照与媒体凭据分离。
- 站外 API 和供应商失败不影响原 TG 入口。部署和数据先扩展、再发兼容 Backend、最后启写新身份。同一轮结算由现有 generation/billing 权威实现。旧客户端已安装后继续适用协议窗口，APK 通过更高 versionCode 恢复。
- 容量考察包括代理缓冲、session digest 索引与连接池、登录/邮件配额、一次性 flow 清理、CDN 下载并发。使用现有 Pino/ALS、Faro/Sentry/Grafana，供应商、账号和聊天凭据从源头避免出现在事件、query 日志和 Replay 中。
- 可观测性分为基线、授权/底层调用、客户端体验和发布全链。页面、普通 API、首 chunk、首字和全轮生成各有独立指标，低样本延长灰度。

## 分工和工期

- [P0](../11-26-web-android-p0-evidence/prd.md)，4–6 人日。确认两种登录对照、DB/账务/外部 consumer、浏览器会话、真实 WebView 流和 SDK 兼容。
- [P1](../11-26-web-android-p1-auth/prd.md)，12–18 人日。输出 DTO、数据库、会话、邮箱、OIDC 和统一身份的业务纵切。
- [P2](../11-26-web-android-p2-frontend/prd.md)，10–15 人日。输出三端共享 UI、策略、生效和站外浏览器功能，消化现存 Next-only 规范限制。
- [P3](../11-26-web-android-p3-apk/prd.md)，9–14 人日。输出真机安装版、链接回跳、原生适配与签名候选。
- [P4](../11-26-web-android-p4-release/prd.md)，6–10 人日。统一验收、生产发布和恢复。

总计 41–63 人日。域名、Bot、SMTP、测试设备和签名资产就绪时，按两名开发及兼职 QA 估计 5–8 周。外部排期与后续渠道/扩展模块另估。

# P2 共享前端和策略详细设计

## 装配与规范

- 读取 [总控决策](../11-26-web-android-rollout/design.md) 和 [Web 源稿](../11-26-web-android-rollout/research/01-Web-H5设计稿.md)。Frontend spec 现行 React 18/Next-only 规则做限定扩展，经审核允许 Vite 负责站外入口。对齐 README、架构与专题说明。
- 在 packages/frontend 添加 src/standalone、src/screens、src/platform。先抽 /characters 与 /chat/[characterId] 薄 wrapper，统一 params、受约束的 search 与导航接口。SPA Web History，Android Hash，TG wrapper 继续 Next。沿用 Tailwind CSS 和共享 reply-renderer。
- Next build 维持现有脚本与部署。新增 build:web 与 build:android-web，构建门禁约定 surface、API origin、返回路径和 public 配置。站外 bundle 只包含该宿主需要的依赖。同一 TS strict，验证解析 alias、.js 兼容、Tailwind 扫描和 worker。直链 HTML fallback 仅覆盖页面路由，API、assetlinks 与 APK 独立响应。
- 迁移清单依次为 /characters、/creators/:id、/chats、/chat/:characterId、收藏、/profile、消息、消费/订单只读。站外注册 /auth/login、/auth/register、/auth/verify-email、/auth/forgot、/auth/reset。Web 独有 /download/android。短剧、语音、创作、心愿、客服、邀请和支付，未达各自验证门槛时关闭。地址白名单、返回路径和登录后的导航由统一解析器决定。

## 规则与网络

- Backend 拥有平台策略，经 platform/runtime-config 解析。shared/api/client-policy.ts 提供 schema 与 IDs，Frontend 附带保守缺省。GET /api/client-policy?surface=<surface>&schema_version=1 返回公开 revision、surface、rules、最低 Android 版本。ETag + 分 surface 缓存，初始 max-age 60 秒。规则变更走 Git 审查、CI 和 Backend 发布。敏感操作在后端 guard，缓存过期或配置失败不赋权。
- Route descriptor 只描述 route id、feature、view loader、认证要求、所需宿主能力和导航信息。内容/按钮显示取具名 action，show/hide/disabled 同源。Web/Android 的 TG 账户也须经过宿主权限判断。直接地址访问显示受限态或已校验登录回跳。
- 在 lib/api 建立 prepareRequest。public 明确 omit 凭据，optional/required 走单一 transport。统一 origin、trace 和 AbortSignal。REST 与 SSE 保持现有并发、流和超时策略。另扫描 creator-characters 润色、首字补报和 telemetry 直连，签名媒体继续 omit。现有 Next 代理保留，验证站外直连只缓存同口径公开 latest、筛选键、第一次获取 fallback。直连指标不等价时评审最小 GET 代理。
- Web 使用同站 HTTPS 的不同 host，credentials: include 只用于私有请求，API 精确允许 Cookie 写请求 Origin。Preview 用稳定 TEST 主机或 fixture。切号以 env + realm + UUID + auth epoch 重建私有 Query/Zustand，取消旧请求/SSE，阻止迟到写入，按既有缓存 owner 迁移或隔离。401/403/503 分别重登、拒绝、可恢复故障，避免自动重放写入。
- ≥1024px 侧栏与限宽，768–1023px 紧凑布局，≤767px 底栏适配。320px 保证聊天与表单，验收软键盘、安全区、读屏、密码管理器与 reduced motion。

## 性能和恢复

并行渲染公开 UI、读取 session 并后台加载策略。受保护页面身份确认前显示骨架。TG 首包增量目标 20 KiB gzip 内，新站入口公共 JS 候选预算 240 KiB gzip。路由惰性加载，复用 React Query 优先级及 SSE parser。新端故障时在兼容 Backend 下撤站外策略或 Web 版本。

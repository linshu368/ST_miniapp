# P2 实施顺序

1. 等 P0 网络与部署证据，固定 P1 auth DTO、Backend guard 和构建边界。评审后先更新相关规范。
2. 建立 Next/SPA 同源的角色→聊天纵切，复用 hooks 和 Screen。核对 route schema、权限、returnTo 和直入；确保原 Next 进入、路由参数和 URL canonicalization 等价。
3. 接 prepareRequest、Query scope、登录表单和策略控件。验证公开匿名缓存、网络 503、Hash/History、双标签退出、切号和迟到响应；再迁首批其余页面。
4. 运行 pnpm --filter @miniapp/frontend test、lint、build，pnpm --filter @miniapp/shared test，pnpm -r typecheck、pnpm lint:imports、pnpm lint:complexity。新增 Web 与 Android Web 资产构建加入 CI。pnpm test:ui --grep '@chat|@profile|@roleplay' 延用既有分类且扩展 fixture；检查真实 TG 和 iOS Safari。
5. 给 P3/P4 交付 Android 资产目录、runtime capability、版本策略、已验证 URL/CORS、公开首屏包大小和仪表盘对照。失败时优先回退站外 feature 和 Vite 版本。

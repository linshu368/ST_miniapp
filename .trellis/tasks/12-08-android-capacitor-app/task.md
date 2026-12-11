# 任务分解（Task Breakdown）

> 当前状态：`in_progress`（T0–T7 本地实施与本地 UI 验收全部完成并通过全仓验证；T8 待云端迁移/部署与真机验收）

## T0. 规划门禁拍板与任务启动

- [x] 确认 PRD §4 的 4 个拍板点（Android 多端策略按默认；R2 用 `dl.themijing.com`；首期走完整版 `runtime_config` + Admin/CLI；生产 API 域名暂未挂 `*.themijing.com`，记为生产上线前置项）
- [x] 更新 `task.json.meta.surface_policy`（`mode: "required"`、`confirmed_with_user: true`）并同步 `prd.md` / `design.md` / `implement.md`
- [x] 规划评审通过后执行 `task.py start .trellis/tasks/12-08-android-capacitor-app`

## T1. Shared 契约扩展与 Trellis 三端门禁同步

- **依赖**：T0
- **范围**：`packages/shared/src/api/client-policy.ts`、`packages/shared/src/api/client-update.ts`、`packages/shared/src/index.ts`、`.trellis/scripts/surface_policy_gate.py`、`scripts/test_surface_policy_gate.py`
- [x] `CLIENT_SURFACES` 追加 `'android'`
- [x] 新增 `client-update.ts`（`ANDROID_CLIENT_UPDATE_CONFIG_KEY` 及 OTA/Shell/Response 严格 Zod Schema）并导出
- [x] 更新 `surface_policy_gate.py` 的 `ACTIVE_SURFACES` 加入 `'android'` 并更新单元测试
- [x] **验证**：`pnpm --filter @miniapp/shared test`、`python -m unittest discover -s scripts -p test_surface_policy_gate.py`

## T2. Backend 多端策略、同站配置与支付回跳闭环

- **依赖**：T1
- **范围**：`packages/backend/src/features/client-policy/*`、`packages/backend/src/platform/{runtime-config,web-config-validation}.ts`、`packages/backend/src/routes/{payment,payment-callbacks}.ts`、`.railway/railway.ts`、`ops/env/backend.env.production.example`
- [x] 新增 `config/android.ts` 并在 `config/index.ts` 注册；更新 `plugins/env-capabilities.ts` 支持 `android` 的 `emailReady` / `telegramReady` / `androidCheckoutReady`
- [x] 新增 `androidPaymentPreset` 严格校验 `ANDROID_PAYMENT_ENABLED` 与 `ANDROID_PAYMENT_RETURN_URL`（仅允许 HTTPS 且路径等于 `/api/payment/return/android`）并接入 `runtime-config.ts`
- [x] `routes/payment.ts` 建单支持 `surface === 'android'` 分流（未启用返回 503 `PAYMENT_DISABLED`）
- [x] `routes/payment-callbacks.ts` 新增 `GET /api/payment/return/android`（`@frontend-ready: true`、`no-store`、严格 CSP、`isSafePaymentOrderId` 校验、自动唤起 `mijing://payment-return` + 手动兜底按钮、受控日志 `payment.return.android`）
- [x] 同步环境变量模板与 `.railway/railway.ts`
- [x] **验证**：`pnpm --filter @miniapp/backend test`、`pnpm lint:backend-logging`

## T3. 数据库落位、更新下发接口与 Admin/CLI 同步（首期完整版）

- **依赖**：T1
- **范围**：`packages/shared/migrations/20261209_android_client_update_config.sql`、`packages/backend/src/routes/client-update.ts`、`packages/admin-client/src/{configSchemas,configMetadata,menu}.ts`
- [x] 创建单文件 SQL 迁移（登记 `admin.managed_config_keys`、新增 `admin.validate_android_client_update_config`、原地更新 `admin.validate_managed_config_value`，含验证与回滚 SQL）
- [x] Backend 新增并注册 `GET /api/client-update/android`（`@frontend-ready: true`、`ETag`、`Cache-Control: public, max-age=60, must-revalidate`、失败安全降级 `enabled: false` 与 `client_update.read` 日志）
- [x] 在 `packages/admin-client` 注册 `android_client_update_config` schema、metadata 与菜单项
- [x] **验证**：`pnpm lint:db-contract`、`pnpm --filter @miniapp/admin-cli test`（`coverage.test.ts` 通过）、`pnpm --filter @miniapp/backend test`、`pnpm lint:backend-logging`

## T4. Frontend 端识别、硬编码清理、构建与原生桥接

- **依赖**：T1、T2、T3
- **范围**：`packages/frontend/src/lib/policy/*`、`packages/frontend/src/lib/auth/session.ts`、`packages/frontend/src/lib/telegram/auth.ts`、`packages/frontend/src/lib/api/{characters,guest-guard}.ts`、`packages/frontend/src/web/main.tsx`、`packages/frontend/src/lib/perf/env-tags.ts`、`packages/frontend/src/app/providers.tsx`、`packages/frontend/src/lib/payment/open-created-payment.ts`、`packages/frontend/src/lib/native/*`、`packages/frontend/src/components/native/android-shell-host.tsx`、`packages/frontend/vite.web.config.ts`、`packages/frontend/package.json`
- [x] 新增 `runtime-surface.ts` 并清理 6 处 `'web'` 硬编码（含 `SURFACE_DEFAULT_POLICIES.android`、`PUBLIC_READS` 追加 `/api/client-update/android`）
- [x] 改造 `vite.web.config.ts` 与 `package.json` 新增 `build:android`（输出 `dist-android`、修正生产态 `NODE_ENV=production`、`sourcemap: 'hidden'`）
- [x] 改造 `open-created-payment.ts`：Android 壳先跳转订单页再通过 `@capacitor/browser` 打开外部收银台
- [x] 实现 `capacitor-bridge.ts`、`android-shell.ts`（SplashScreen 150ms 淡出与 2500ms 兜底、物理返回键、Deep Link 回跳、前台恢复刷新、图片保存到 `Downloads/秘境`）、`ota-updater.ts`（`notifyAppReady()`、首屏后 8s 超时拉清单、壳强更/弱更弹窗、多源 15s 超时 + SHA-256 校验、Sentry 受控事件）与 `AndroidShellHost`
- [x] **验证**：`pnpm --filter @miniapp/frontend typecheck`、`lint`、`test`、`build`、`build:web`、`build:android`

## T5. Capacitor 原生壳工程与仓库边界守卫

- **依赖**：T4
- **范围**：`packages/android/**`、`.eslintrc.json`、`.gitignore`
- [x] 初始化 `packages/android`（`package.json`、`tsconfig.json`、`capacitor.config.ts`、`scripts/{sync-web,verify-apk-env}.mjs`、`README.md`）并生成 `android/` Gradle 工程
- [x] 配置 `AndroidManifest.xml`（禁明文、硬件加速、`adjustResize`、`singleTask`、`mijing://payment-return`、支付宝/微信 `<queries>`、`REQUEST_INSTALL_PACKAGES`）、`MainActivity.java`（WebView 性能与 `onPause` `CookieManager.flush()`）、`app/build.gradle`（环境变量注入版本号与签名、开启 R8 压缩）、`proguard-rules.pro` 与 `#1d181c` 启动屏
- [x] 更新根 `.eslintrc.json` 的 `no-restricted-imports` 隔离 `packages/android`；核对 `scripts/vercel-ignore-build.sh` 不监听 `packages/android`
- [x] **验证**：`pnpm -r typecheck`、`pnpm lint:complexity`、`pnpm lint:legacy`、跨包 import lint

## T6. GitHub Actions 云证书与云打包流水线 + 文档同步

- **依赖**：T5
- **范围**：`.github/workflows/android-{cert-init,ota-publish,apk-build}.yml`、`README.md`、`docs/ARCHITECTURE.md`、`.trellis/spec/guides/surface-policy-planning.md`
- [x] 新增 `android-cert-init.yml`（一次性云端生成 PKCS12 证书、确认口令保护、AES-256 加密 Artifact、仅输出 SHA-256 指纹）
- [x] 新增 `android-ota-publish.yml`（构建 `dist-android`、剥离 `.map`、打包 zip、计算 sha256/size、上传 R2 prod、输出 `pnpm admin` JSON）
- [x] 新增 `android-apk-build.yml`（`android-release` Environment、构建 + `cap:sync` + Gradle Release 签名 + `apksigner` 验签 + 上传 R2 prod/Artifact + `always()` 清理 keystore）
- [x] 同步更新 `README.md`、`docs/ARCHITECTURE.md`、`packages/android/README.md` 与 `surface-policy-planning.md`

## T7. 本地 UI 验收场景扩展（推荐）

- **依赖**：T4
- **范围**：`packages/ui-tests/**`
- [x] 扩展 `packages/ui-tests` 增加 `@android-surface` 场景（`android-shell-required` / `android-shell-optional` / `android-update-error`，覆盖 `surface=android` 策略、游客入口、强更不可关闭弹窗、弱更 24h 冷却、更新接口 500 静默降级、返回键双击提示与 `mijing://payment-return` 回跳）
- [x] **验证**：`pnpm --filter @miniapp/ui-tests typecheck`、`pnpm test:ui:fixtures`（14/14）及 `pnpm test:ui:web --grep @android-surface`（9/9，覆盖 390px / 320px / 1440px）全部通过

## T8. 正式包发布与内部真机验收

- **依赖**：T1–T6
- [x] Cloudflare R2 建桶 `mijing-android-dist` 并绑定 `dl.themijing.com`（2026-12-08 已完成，DNS 与 HTTPS 证书就绪；统一使用 `/android/{ota|apk}/prod/...`）
- [x] 生产环境 Backend API 已挂载 `https://api.themijing.com`（2026-12-08 已完成，Railway Verified + TLS Valid，实测 200；不另建 TEST 壳域名）
- [ ] 完成发布与内部真机验收：单文件 SQL 迁移（测试库验通 → 生产库执行）→ 生产 Railway 补齐同站 Origin/支付环境变量并部署 Backend → 部署 Frontend/Admin（Web 端回归业务）→ 云证书初始化 → 手动触发正式 APK 云打包 → 内部真机全项验收（国内直连下载、冷启、断网、游客 5 轮、登录持久、核心聊天/媒体/返回键、支付回跳、OTA 成功/校验失败/10s 回滚/壳强更、Railway/Supabase/Sentry/Faro 观测核对）→ 对外开放下载
- [ ] 上线后持续观测首 24h 及 7d 的 Grafana Faro `surface=android` P95 样本并回填观测结论

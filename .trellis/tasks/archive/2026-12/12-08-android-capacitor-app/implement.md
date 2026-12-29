# Android 应用壳与自托管 OTA / 云打包执行计划（Implement）

> **前置门禁**：PRD §4 的 4 项决策已于 2026-12-08 拍板并写入 `task.json.meta.surface_policy`（`confirmed_with_user: true`），全部规划门禁已通过；经评审确认后执行 `python ./.trellis/scripts/task.py start .trellis/tasks/12-08-android-capacitor-app` 开始编码。
> **环境策略（2026-12-08 确认）**：不另建 TEST 壳/TEST APK，App 域名与托管统一按正式包处理（`android.themijing.com` ↔ `https://api.themijing.com`，R2 固定 `https://dl.themijing.com/android/{ota|apk}/prod/...`）；日常前端业务内容在 Web 端完成测试后再手动发正式 OTA。生产域名与 R2 自定义域名均已就绪。

---

## 1. 分阶段执行路线

### Phase 1：契约扩展、多端策略与 `'web'` 硬编码清理（纯 TS 跨包，可独立回归）

1. 修改 `packages/shared/src/api/client-policy.ts`：`CLIENT_SURFACES` 追加 `'android'`。
2. 新增 `packages/shared/src/api/client-update.ts` 并在 `packages/shared/src/index.ts` 导出。
3. 修改 `packages/backend/src/features/client-policy/`：新增 `config/android.ts`，注册 `config/index.ts`，更新 `plugins/env-capabilities.ts`（区分 `web` / `android` 能力）。
4. 修改 `packages/frontend/`：
   - 新增 `src/lib/policy/runtime-surface.ts`；
   - 清理 6 处 `'web'` 硬编码（`defaults.ts`、`session.ts`、`telegram/auth.ts`、`api/characters.ts`、`web/main.tsx` + `env-tags.ts` + `providers.tsx`、`guest-guard.ts`）；
   - 改造 `vite.web.config.ts` 支持 `build:android`（输出 `dist-android`、修正 `NODE_ENV` 生产态判定、开启 `hidden` sourcemap）。
5. 同步扩展 `.trellis/scripts/surface_policy_gate.py`（`ACTIVE_SURFACES` 加入 `'android'`）及对应单测。
6. **阶段检查点**：`pnpm -r typecheck`、`pnpm --filter @miniapp/shared test`、`pnpm --filter @miniapp/frontend build:web`、`pnpm --filter @miniapp/frontend build:android`。

### Phase 2：同站 Cookie、CORS、支付拉起与回跳闭环

1. Backend 新增 `androidPaymentPreset` 校验（`packages/backend/src/platform/web-config-validation.ts`）并在 `runtime-config.ts`、`.railway/railway.ts`、`ops/env/backend.env.production.example` 同步环境变量契约。
2. Backend 改造 `routes/payment.ts`（`surface === 'android'` 建单分流）与 `routes/payment-callbacks.ts`（新增 `GET /api/payment/return/android` 安全跳转页与受控日志事件）。
3. Frontend 改造 `packages/frontend/src/lib/payment/open-created-payment.ts`（Android 端先导航订单页再经 `@capacitor/browser` 打开外部收银台）。
4. **阶段检查点**：Backend 支付路由与回调单测（含合法/非法 `order_id`、`ANDROID_PAYMENT_ENABLED=false` 返回 503）、`pnpm lint:backend-logging`。

### Phase 3：数据库落位、版本下发接口与 Admin/CLI 同步

1. （完整版）新增单文件迁移 `packages/shared/migrations/YYYYMMDD_android_client_update_config.sql`（含 `admin.managed_config_keys`、`admin.validate_android_client_update_config`、原地更新 `admin.validate_managed_config_value`、验证与回滚 SQL），同步更新 `docs/db/registry.yaml`。
2. Backend 新增 `packages/backend/src/routes/client-update.ts`（`GET /api/client-update/android`，带 `@frontend-ready: true`、`ETag`、`Cache-Control`、降级返回与 `client_update.read` 日志事件）并注册路由。
3. Admin 同步登记：`packages/admin-client/src/{configSchemas,configMetadata,menu}.ts`。
4. **阶段检查点**：`pnpm lint:db-contract`、`pnpm --filter @miniapp/admin-cli test`、`pnpm --filter @miniapp/backend test`、`pnpm lint:backend-logging`。

### Phase 4：Capacitor 原生壳工程与前端原生桥接

1. 创建 `packages/android`（`package.json`、`tsconfig.json`、`capacitor.config.ts`、`scripts/sync-web.mjs`、`scripts/verify-apk-env.mjs`），生成并配置 `android/` Gradle 工程（`AndroidManifest.xml`、`MainActivity.java`、`app/build.gradle`、`proguard-rules.pro`、图标与 `#1d181c` 启动屏资源）。
2. 更新根 `.eslintrc.json` 的 `no-restricted-imports` 边界规则；确认 `scripts/vercel-ignore-build.sh` 不含 `packages/android`。
3. Frontend 新增 `packages/frontend/src/lib/native/android-shell.ts` 与 `packages/frontend/src/lib/native/ota-updater.ts`（接入应用入口挂载、SplashScreen 收起、返回键、`appUrlOpen`、`appStateChange`、图片保存、OTA 下载/校验/强更弹窗与 Sentry 受控事件）。
4. **阶段检查点**：`pnpm -r typecheck`、`pnpm lint:imports`、`pnpm lint:complexity`、`pnpm --filter @miniapp/frontend build` / `build:web` / `build:android`。

### Phase 5：GitHub Actions 免费云证书与云打包流水线

1. 新增 `.github/workflows/android-cert-init.yml`（含确认口令保护、AES-256 加密 Artifact、仅打印指纹）。
2. 新增 `.github/workflows/android-ota-publish.yml`（构建 `dist-android`、剥离 `.map`、打包 zip、计算 sha256/size、上传 R2 并输出 `pnpm admin` JSON）。
3. 新增 `.github/workflows/android-apk-build.yml`（`android-release` Environment、构建 + `cap:sync` + Gradle Release 签名 + `apksigner` 验签 + 上传 R2/Artifact + `always()` 清理临时 keystore）。
4. 同步文档（`README.md` / `docs/ARCHITECTURE.md` / 相关 `.trellis/spec/` 与模块知识文档）。

### Phase 6：本地 UI 验收扩展（建议纳入 `packages/ui-tests`）

按 `AGENTS.md` §6 要求，本功能涉及新客户端入口、多端策略分支、OTA 与壳强更弹窗等复杂状态，建议在开发收尾同步扩展 `packages/ui-tests`：

- **可复用流程**：复用现有 Web SPA fixture（`packages/ui-tests/fixtures/product-auth.ts` 与 `@surface-policy` 用例）。
- **建议新增场景（`@android-surface`）**：
  1. `surface=android` 下的策略消费（TabBar、`auth.telegram` 隐藏、`profile.invite`/`community` 身份降级、`payment.checkout` 开关）；
  2. 游客先逛 + 5 轮体验 + 第 6 轮拦截；
  3. `GET /api/client-update/android` 壳强制升级不可关闭弹窗、弱更 24h 限频弹窗、接口异常静默降级不阻塞首屏。
- **仍需真机覆盖的部分**：国内无 VPN 下载速度、APK 签名与覆盖安装、支付宝/微信外跳回跳、10s 坏包原生回滚、系统软键盘与真实 P95。

### Phase 7：正式包发布与内部真机验收

严格按 `design.md` §7.3 发布顺序执行（App 不拆 TEST 壳，业务页面先在 Web 端测试，数据库迁移先在测试库验证脚本安全）：

1. ✅ `dl.themijing.com`（R2）与 `api.themijing.com`（Railway production）已就绪；
2. 单文件执行 SQL 迁移（测试库验通 → 生产库执行）；
3. 生产 Railway 补齐 `FRONTEND_ALLOWED_ORIGINS` / `WEB_AUTH_ORIGINS` / `ANDROID_PAYMENT_*` 并部署 Backend → 验收 CORS 与 `/api/client-policy` / `/api/client-update/android`；
4. 合并并部署 Frontend / Admin（在 Web 端先完成业务功能回归）；
5. 执行 `android-cert-init.yml` 并录入 `android-release` Secrets → 手动执行 `android-apk-build.yml` 打正式 Release APK（上传至 `https://dl.themijing.com/android/apk/prod/...`）→ 内部真机安装全流程验收；
6. 内部真机 OTA 演练（正常静默更新、错误 `sha256` 拒绝、坏包 10s 自动回滚、壳强更覆盖安装），确认通过后通过 `pnpm admin` 正式对外放开下载并持续观察首 24h / 7d 的 Railway、Sentry 与 Grafana Faro `surface=android` 真实样本。

---

## 2. 失败路径与回归测试风险评估

依据 `AGENTS.md` §3「默认不自动创建测试文件，仅在明确风险评估确认必须用回归测试锁定时创建」：

- **必须锁定回归测试的高风险契约/安全边界**：
  1. `packages/shared`：`AndroidClientUpdateConfigSchema` 校验（拒绝非 HTTPS URL、带凭据 URL、非法 sha256、超限 size_bytes）及 `CLIENT_SURFACES` 包含 `'android'`；
  2. `packages/backend`：
     - `GET /api/client-policy?surface=android&schema_version=2` 与 `ANDROID_PAYMENT_ENABLED` 开关联动；
     - `GET /api/client-update/android` 的 `200`/`304`/配置异常安全降级 `enabled: false` 与日志字段投影；
     - `POST /api/payment/orders`（`surface=android` 禁用返回 503、启用使用 Android returnUrl）与 `GET /api/payment/return/android`（合法 `order_id` 正常生成 deep link，非法注入字符串被过滤且不回显）；
  3. `.trellis/scripts`：`surface_policy_gate.py` 三端（`telegram`、`web`、`android`）单测更新；
  4. `packages/admin-cli`：既有 coverage 与 config 命令测试确认新 key 自动接入。
- **不自动为纯 UI 壳胶水代码铺写脆弱单测**，改为通过 `packages/ui-tests` `@android-surface` 场景与真机清单验证。

---

## 3. 自动化检查命令清单

```bash
# 1. 类型、静态检查与规范门禁
pnpm -r typecheck
pnpm lint
pnpm lint:imports
pnpm lint:complexity
pnpm lint:backend-logging
pnpm lint:db-contract

# 2. 既有及高风险回归测试
pnpm --filter @miniapp/shared test
pnpm --filter @miniapp/backend test
pnpm --filter @miniapp/frontend test
pnpm --filter @miniapp/admin-cli test
python -m unittest discover -s scripts -p test_surface_policy_gate.py

# 3. 前端多端产物构建
pnpm --filter @miniapp/frontend build
pnpm --filter @miniapp/frontend build:web
pnpm --filter @miniapp/frontend build:android

# 4. Trellis 规划门禁校验
python .trellis/scripts/surface_policy_gate.py --task .trellis/tasks/12-08-android-capacitor-app
python .trellis/scripts/logging_planning_gate.py --task .trellis/tasks/12-08-android-capacitor-app
python .trellis/scripts/task.py validate .trellis/tasks/12-08-android-capacitor-app
```

---

## 4. 关键回滚点

| 阶段                     | 回滚动作                                                                                                                                                                                                                                             |
| :----------------------- | :--------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Phase 1–2（未发 APK 前） | 直接回退对应分支/部署；不涉及不可逆数据变更                                                                                                                                                                                                          |
| Phase 3（SQL 迁移）      | 执行迁移文件头附带的退役 SQL（`retired_at = now()` + 删除 `runtime_config` 行），不篡改已执行迁移文件                                                                                                                                                |
| Phase 7（线上放量期）    | ① OTA/更新异常：`pnpm admin` 将 `android_client_update_config.enabled` 设为 `false` 或回滚历史版本（60s 内生效）；② 支付异常：Railway 将 `ANDROID_PAYMENT_ENABLED=false` 即刻降级；③ 坏包自愈：原生 `appReadyTimeout: 10000` 自动回滚上一健康 bundle |

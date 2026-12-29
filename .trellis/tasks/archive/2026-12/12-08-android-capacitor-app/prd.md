# Android 应用壳与自托管 OTA / 云打包发布

## Goal

基于 Capacitor 轻量原生壳、Cloudflare R2 自托管 OTA 热更新与 GitHub Actions 免费云打包/云证书，交付包名为 `com.mijing.app`、展示名称为 `秘境` 的独立侧载 Android 应用；全链路兼容现有多端策略（`CLIENT_SURFACES`）、`__Host-st_session` 同站 Cookie、游客体验与邮箱验证码登录、充值/VIP 支付闭环、Pino 日志、Sentry、Grafana Faro 及 `ops.llm_calls` / `analytics.chat_turn_costs` 按端归因。

## Requirements

### 1. 应用形态与分发基线

- **应用标识**：包名 `com.mijing.app`，展示名称 `秘境`。
- **分发方式**：不上架应用商店，采用官网/社群直链下载 APK（侧载分发）。
- **技术形态**：在仓库内新建独立目录 `packages/android`（`@miniapp/android`），使用 Capacitor 轻量原生壳内置由 `packages/frontend` 构建的静态包（`dist-android`），不复制业务页面。
- **云打包与云证书**：使用 GitHub Actions 免费云打包 + GitHub Environment Secrets 云端证书托管（支持云端一次性生成证书），开发者本地免装 JDK / Android Studio。
- **国内免 VPN 下载源**：使用自有域名 `themijing.com` 绑定 Cloudflare R2 自定义域名（默认建议 `dl.themijing.com`，\$0 流量费、支持国内 HTTPS 直连），并由 Backend 下发多源数组以支持随时热切/容灾域名。

### 2. 双层代码更新能力

- **前端业务热更新（OTA）**：基于 `@capgo/capacitor-updater` 开源自托管免费模式，支持静态资源包多源下载、SHA-256 校验、后台静默更新/强制更新、以及坏包 10 秒未就绪自动回滚。
- **原生壳版本升级**：原生壳变更时支持检测 `min_supported_version` / `latest_version`，引导用户直下新签名 APK 覆盖安装（保留同证书登录态）。
- **版本清单与热切**：支持运营层按需修改下载源、发布/强制升级/一键回滚（默认采用 `app_core.runtime_config` 托管 key `android_client_update_config` + Admin/CLI，详见待拍板项 4）。

### 3. 核心业务与跨端兼容需求

- **多端策略统一接入**：将 `'android'` 纳入单一端注册源 `CLIENT_SURFACES`，清理前端现有 `'web'` 硬编码，使 Android 端走统一的 `GET /api/client-policy?surface=android&schema_version=2` 策略与默认兜底，且同步扩展 Trellis 多端门禁脚本。
- **账号与会话互通**：复用 `__Host-st_session` 同站 Cookie（`SameSite=Lax; Secure; HttpOnly`）与 `product_realm='web'`，支持游客先逛、游客 5 轮体验、邮箱 6 位验证码登录认领对话，杀进程冷启不掉登录，且与 Web 端账号资产/会话完全互通。
- **支付拉起与回跳闭环**：Android 壳内充值/VIP 下单不替换主 WebView，通过 Chrome Custom Tabs / 系统浏览器拉起支付页（兼容 `alipays://` / `weixin://`），并支持 `mijing://payment-return` 主动回跳与切回前台自动重查订单双通道恢复。
- **移动端原生体验**：暗色原生启动屏消除冷启动白屏、物理返回键回退与根路径双击退出、软键盘弹出不遮挡输入框、语音/视频正常播放、图片保存到系统相册（`Downloads/秘境`）。

### 4. 已拍板边界决策（2026-12-08 确认）

以下 4 项已获明确确认并同步写入 `task.json.meta.surface_policy`：

1. **Android 端多端策略明细（按默认确认）**：
   - 底部 TabBar（`novels / chats / characters / creation / profile`）、游客先逛 + 5 轮体验、邮箱验证码登录：全部 `enabled`。
   - `payment.checkout`（充值 / VIP）：`enabled`（受后端 `ANDROID_PAYMENT_ENABLED` + `PAYMENT_ENABLED` 叠加控制，未就绪时自动降级 `disabled`）。
   - `auth.telegram`（Telegram OIDC 登录）：`hidden`。
   - `profile.invite`（邀请有礼）与 `profile.community`（官方社群）：邮箱/游客身份下 `redirect_telegram`（复用 `applyIdentityConstraints`）。
2. **App 域名与打包环境策略（2026-12-08 已确认并完成生产域名挂载）**：
   - **统一以正式包（production）处理，不另建 TEST 壳 / TEST APK**：因为原生壳层后续基本不变，前端业务改动在 Web 端（及本地/PR 预览环境）完成测试后再打包正式 OTA；
   - **生产环境 Backend API（`gallant-insight / production / stminiapp`）**：已挂载 **`https://api.themijing.com`**（Verified + TLS Valid，实测 `/api/client-policy?surface=web` 返回 200；原有 `https://api.stmini.new.tg` 保留不变），固定匹配 Android 壳 `server.hostname = android.themijing.com` 实现 `__Host-st_session` 同站 Cookie。
3. **R2 自定义下载子域名（已创建并验证生效）**：
   - 已创建桶 `mijing-android-dist` 并绑定 **`https://dl.themijing.com`**（DNS 与 TLS 已就绪，根路径返回预期 R2 403）；统一使用正式包目录 `/android/ota/prod/...` 与 `/android/apk/prod/...`。
4. **版本清单权威来源（首期锁定完整版）**：
   - 首期即完整交付 `app_core.runtime_config` 托管 key `android_client_update_config`（1 份单文件 SQL 迁移 + `admin.validate_android_client_update_config` + 注册 `admin-client` 与 `pnpm admin` CLI），支持运营台/CLI 热切下载源、强制升级与一键回滚。

### 5. 非功能与治理约束

- **包体与性能**：OTA `bundle.zip` 剥离 sourcemap 控制在 1–2 MB；Release APK 启用 R8 混淆与资源压缩控制在 5–8 MB；OTA 下载延后至首屏后后台执行，不抢占首屏关键路径。
- **架构边界**：`packages/android` 禁止跨应用源码 import；不动 Vercel 的 `WATCH` 数组以避免无谓预览构建；新增运行时代码遵守单文件 ≤ 500 行、单函数 ≤ 120 行与 TypeScript 严格模式（禁止 `any`）。
- **安全约束**：禁止明文 HTTP（`cleartext: false`、`usesCleartextTraffic="false"`、`MIXED_CONTENT_NEVER_ALLOW`）；签名证书仅托管于受保护 GitHub Environment Secrets，绝不入库或打印原文；严禁采集 IMEI / Android ID / 手机号 / Cookie / 完整支付 URL。
- **发布纪律**：数据库迁移仍按仓库规范先在测试库验通再上生产；业务页面改动在 Web 端测试验收后再手动触发正式 OTA / APK 云打包发布（保留手动门禁，不自动发生产）。

## Acceptance Criteria

### 自动化与契约门禁

- [ ] `CLIENT_SURFACES` 纳入 `'android'`，所有跨包 `Record<ClientSurface, ...>` 均在编译期补齐并通过 `pnpm -r typecheck`。
- [ ] `pnpm lint`、`pnpm lint:imports`、`pnpm lint:complexity`、`pnpm lint:backend-logging`、`pnpm lint:db-contract` 全部通过。
- [ ] `@miniapp/shared`、`@miniapp/backend`、`@miniapp/frontend`、`@miniapp/admin-cli` 既有测试与新增关键回归测试通过。
- [ ] `packages/frontend` 三个构建产物 `build`（Mini App）、`build:web`（Web SPA）、`build:android`（Android 静态包，确认生产模式 `NODE_ENV=production` 且 zip 剥离 `.map`）全部成功。
- [ ] Trellis 门禁脚本 `surface_policy_gate.py`（已包含 `'android'`）与 `logging_planning_gate.py` 全部通过。

### 真机与发布链路验收

- [ ] 国内 4G/5G 与宽带免 VPN 直连 `https://dl.themijing.com/android/apk/prod/...` 成功下载并安装正式 Release APK，图标、名称「秘境」、包名 `com.mijing.app` 准确无误。
- [ ] 飞行模式冷启可秒开本地壳并展示友好网络提示（无无限白屏），联网后自动恢复。
- [ ] 游客先逛 → 5 轮体验 → 第 6 轮拦截 → 邮箱 6 位验证码登录认领对话 → 杀进程冷启确认 `__Host-st_session` 持久保留且与 Web 账号互通。
- [ ] `GET /api/client-policy?surface=android&schema_version=2` 下发结果与底部 TabBar、登录、支付、邀请/社群实际表现完全一致。
- [ ] 聊天 SSE 流式回复、取消/重生成、语音播放、影像广场图片/视频播放、图片保存到 `Downloads/秘境`、软键盘不遮挡输入框、物理返回键回退与双击退出全部正常。
- [ ] 开启测试支付后：充值/VIP 建单 → Chrome Custom Tabs / 系统浏览器拉起支付 → `mijing://payment-return` 回跳或手动切回 App 自动刷新订单到账。
- [ ] OTA 全链路验证通过：正常静默更新重启生效、错误 `sha256` 拒绝切换保持旧版、未调用 `notifyAppReady()` 的坏包 10s 自动回滚、调高 `min_supported_version` 触发壳强更并同证书覆盖安装不丢登录态。
- [ ] 全链路可观测验证通过：Railway 日志 `client_surface="android"`、`ops.llm_calls.client_surface='android'`、Sentry 与 Grafana Faro `surface=android` 正常入库且无敏感字段泄露。

## Android/iOS 性能 P95 门禁

- 受影响页面：`/characters`、`/chat/[characterId]`、`/creation`、`/profile`（Android 独立壳冷启动与核心业务页）
- 受影响接口：`GET /api/client-policy`、`GET /api/client-update/android`、`GET /api/characters`、`POST /api/v1/conversations/:id/messages`、`POST /api/payment/orders`、`GET /api/payment/return/android`
- Android 页面加载 P95：基线 `null`（无可见样本，不补零、不以 Web/Telegram 样本推测）/ 目标 `2000 ms`（冷启动至可交互）
- iOS 页面加载 P95：基线 `null`（无可见样本；本次仅新增 Android 端壳与策略，复用跨包代码需确保不引起 iOS Web/Telegram 端退化）/ 目标 `3500 ms`（维持既有页面目标不退化）
- 接口 P95：基线 `null`（新增 `/api/client-update/android` 及 `surface=android` 路径暂无历史样本）/ 目标 `300 ms`（配置与更新元数据接口）
- 数据来源与观测窗口：复用 Grafana Faro（`st-engineering-pages` / `st-engineering-roleplay`，按 `surface=android` 与 `os` 分组）、Sentry 与 Railway Pino 真实口径；首版上线后首 24 小时及连续 7 天观测真实样本（每关键分组达到 200 个有效样本后建立正式基线）
- 发布后验证、无可见样本/低样本及不适用说明：当前无独立 Android App 线上样本，基线严格保留 `null`；通过本地磁盘静态包 + 原生暗色启动屏 + `connection-warmth` 连接预热 + OTA 延后至 `afterEntryBackground()` 保障冷启速度；上线后对照同网络下 Web/H5 端验证不退化。

## Notes

- 本 PRD 仅聚焦需求、约束、已确认决策与验收标准；技术架构、数据库落位与故障模型见 `design.md`，分阶段执行与验证见 `implement.md` 与 `task.md`。
- `task.json.meta.surface_policy` 已按 2026-12-08 用户确认结果补齐并置 `confirmed_with_user: true`，全部规划门禁就绪。
- 规划与验收阶段建议同步将 `surface=android` 核心交互纳入 `packages/ui-tests`（`@android-surface` 验收组），详见 `implement.md`。

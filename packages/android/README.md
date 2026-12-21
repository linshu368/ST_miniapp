# `@miniapp/android`（秘境 Android 应用壳）

包名：`com.mijing.app` · 应用名称：`秘境` · 技术栈：Capacitor 7 + `@capgo/capacitor-updater`（自托管开源模式）。

本包仅在构建期消费 `packages/frontend/dist-android` 静态产物，**严禁跨应用源码 import**。日常前端业务迭代在 Web 端测试，App 域名与发布统一面向生产环境：

- 本地虚拟 Origin：`https://android.themijing.com`（Capacitor 进程内拦截，无需公网 DNS）
- 生产 Backend API：`https://api.themijing.com`（与 `android.themijing.com` 同站共享 `__Host-st_session` Cookie）
- 下载主入口（Railway 后端流式反代 R2，免 VPN 直连）：`https://api.themijing.com/api/client-update/android/download/{ota|apk}/<文件名>`（Web 站自动复用同站 `NEXT_PUBLIC_API_URL` 如 `api.stmini.new.tg`；源站/备用为 Cloudflare R2 自定义域 `https://dl.themijing.com/android/{ota|apk}/prod/...`）

## 本地命令

```bash
# 1. 构建 Android 静态包（生产态 + hidden sourcemap）
NEXT_PUBLIC_API_URL=https://api.themijing.com \
NEXT_PUBLIC_APP_BUNDLE_VERSION=2026.12.09.1 \
pnpm --filter @miniapp/frontend build:android

# 2. 剥离 .map 并同步到 packages/android/android
pnpm --filter @miniapp/android cap:sync

# 3. 校验云打包环境变量与类型
ANDROID_VERSION_NAME=1.0.0 ANDROID_VERSION_CODE=1 pnpm --filter @miniapp/android verify:env
pnpm --filter @miniapp/android typecheck
```

## GitHub Actions 云证书与云打包（免本机 JDK / Android Studio）

所有工作流均位于 `.github/workflows/`，采用受保护 GitHub Environment **`android-release`**：

1. **一次性生成云端签名证书**：手动触发 `android-cert-init.yml`（需输入 `GENERATE_NEW_KEYSTORE` 与临时加密口令），下载加密冷备并在 `android-release` Environment 配置 4 个证书 Secrets：
   - `ANDROID_KEYSTORE_BASE64`
   - `ANDROID_KEYSTORE_PASSWORD`
   - `ANDROID_KEY_ALIAS`
   - `ANDROID_KEY_PASSWORD`
2. **配置 R2 与三端自动同步 Secrets**（同属 `android-release` Environment）：
   - `R2_ACCOUNT_ID`
   - `R2_ACCESS_KEY_ID`
   - `R2_SECRET_ACCESS_KEY`
   - `R2_BUCKET_NAME`（`mijing-android-dist`）
   - `ANDROID_OTA_PUBLISH_SECRET`（≥ 32 位随机强密钥，与 Railway 生产 Backend 的同名环境变量保持一致，用于合入 `main` 后自动同步 OTA 清单）
   - 可选观测 **Variables**（同属 `android-release` Environment 或仓库 Variables，填上即自动开启 Android 前端上报，并附带 `surface=android` / `os=android`）：
     - `NEXT_PUBLIC_SENTRY_DSN`（填上时 workflow 自动补 `NEXT_PUBLIC_SENTRY_ENVIRONMENT=production`）
     - `NEXT_PUBLIC_GRAFANA_COLLECTOR_URL`（填上时 workflow 自动补 `NEXT_PUBLIC_GRAFANA_ENABLED=true`、`NEXT_PUBLIC_GRAFANA_ENVIRONMENT=production` 与 `NEXT_PUBLIC_GRAFANA_RELEASE=<bundle_version>`）
3. **打正式 Release APK**：手动触发 `android-apk-build.yml`（或推 `android-v*` tag），自动签名、`apksigner` 验签并同时上传两份至 R2（对外统一优先走 Railway 后端流式反代 `/api/client-update/android/download/apk/...`，避免国内直连 Cloudflare R2 触发 TLS RST）：
   - 带版本号不可变包：`https://api.themijing.com/api/client-update/android/download/apk/mijing-<ver>.apk`（R2 源站 `https://dl.themijing.com/android/apk/prod/mijing-<ver>.apk`，`public, max-age=31536000, immutable`，供 `android_client_update_config.shell.urls` 主备校验与归档使用）；
   - 固定最新版下载入口：`<API_ORIGIN>/api/client-update/android/download/apk/mijing-latest.apk`（TG 走 `api.themijing.com`，Web 走 `api.stmini.new.tg`；`public, max-age=300` + `Content-Disposition: attachment; filename="mijing-<ver>.apk"`，供大厅/「我的」页下载入口免 VPN 直连）。
   - 若新包异常需回退最新版入口：在 Cloudflare R2 控制台（`mijing-android-dist`）将旧版 `mijing-<旧版本>.apk` 覆盖上传至 `android/apk/prod/mijing-latest.apk`，并同步恢复 `Content-Type: application/vnd.android.package-archive`、`Cache-Control: public, max-age=300` 与 `Content-Disposition: attachment; filename="mijing-<旧版本>.apk"`（必要时在 Cloudflare Purge 该单 URL，5 分钟内生效）。
4. **三端自动热更新（合并 `main` 自动生效）**：当 `packages/frontend/**`、`packages/shared/**` 或 `packages/reply-renderer/**` 合入 `main` 时，`android-ota-publish.yml` 自动与 Telegram / Web（Vercel）同步构建并上传 OTA zip 至 R2，再通过 `POST /api/internal/client-update/android/ota` 原子更新 `android_client_update_config.ota`（保留既有 `shell` 与人工紧急关闭状态，客户端下次冷启静默生效并受 10s 自动回滚保护）。也可随时手动触发 `workflow_dispatch` 或用 `pnpm admin` 一键回滚/停更。

## 发布前 Railway 生产环境变量

在生产 `stminiapp` 服务补齐以下变量并部署 Backend 后再对外发包：

- `FRONTEND_ALLOWED_ORIGINS` 追加 `https://android.themijing.com`
- `WEB_AUTH_ORIGINS` 追加 `https://android.themijing.com`
- `ANDROID_PAYMENT_ENABLED`（默认 `false`，真机验证支付闭环后切 `true`）
- `ANDROID_PAYMENT_RETURN_URL=https://api.themijing.com/api/payment/return/android`
- `PAYMENT_BRIDGE_ENABLED`（默认开启；异常可设 `false` 一键降级）。Android 端默认自动复用 `ANDROID_PAYMENT_RETURN_URL` 同源的无状态票据桥接入口 `https://api.themijing.com/api/payment/bridge?t=<ticket>`（与 Web/TG 的 `PAYMENT_BRIDGE_BASE_URL=https://api.stmini.new.tg/api/payment/bridge` 互相隔离，无需额外配置；如需单独指定可填 `ANDROID_PAYMENT_BRIDGE_BASE_URL`）
- `ANDROID_OTA_PUBLISH_SECRET`（≥ 32 位强随机密钥，与 GitHub `android-release` Secrets 一致）

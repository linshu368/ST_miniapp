# PRD：APK 下载入口切至固定最新版链接 `mijing-latest.apk`

## 1. 背景与问题

当前大厅顶栏与「我的」页底部的「下载 APP」入口在前端写死了版本号：

- 代码位置：`packages/frontend/src/components/app-download/app-download-entry.tsx`（`APP_DOWNLOAD_URL`）
- 当前链接：`https://dl.themijing.com/android/apk/prod/mijing-1.0.0.apk`

同时，`.github/workflows/android-apk-build.yml` 在打包上传到 Cloudflare R2（存储桶 `mijing-android-dist`）时，只上传带版本号的不可变文件 `android/apk/prod/mijing-${VERSION_NAME}.apk`。后续发布新版本 APK 壳（如 `1.0.1`、`1.1.0`）时，如果不手动改前端常量并重新发版，新用户通过下载入口拿到的仍然是 `1.0.0` 旧安装包。

## 2. 目标与范围

将用户可见的「下载 APP」入口改为固定链接 `https://dl.themijing.com/android/apk/prod/mijing-latest.apk`，每次打新 APK 后自动指向新版，且下载落盘文件名仍保留版本号。

### 2.1 本次包含

1. **打包流程改造（`.github/workflows/android-apk-build.yml`）**：
   - 在 `Upload signed APK to Cloudflare R2` 步骤中，保留原带版本号文件 `android/apk/prod/mijing-${VERSION_NAME}.apk` 上传（`application/vnd.android.package-archive` + `public, max-age=31536000, immutable`）不变；
   - 紧接着将同一个已验签 APK 再上传一份到 `android/apk/prod/mijing-latest.apk`：
     - `Content-Type`：`application/vnd.android.package-archive`
     - `Cache-Control`：`public, max-age=300`（禁止 `immutable`，避免新版发布后旧缓存长达一年不刷新）
     - `Content-Disposition`：`attachment; filename="mijing-${VERSION_NAME}.apk"`（保证浏览器下载保存的文件名带版本号）
   - 在 `GITHUB_STEP_SUMMARY` 中补充展示固定最新版链接，同时保持 `android_client_update_config.shell.urls` 继续使用带版本号的不可变链接。
2. **首次 `1.0.0 → latest` 初始化准备（人工操作，不新增手动 workflow）**：
   - 按用户确认，不新建 `workflow_dispatch` 切换流程；
   - 前端上线前，先在 Cloudflare R2 控制台（存储桶 `mijing-android-dist`）将现有 `1.0.0` APK 上传一份至 `android/apk/prod/mijing-latest.apk`，并配置完整的 HTTP 元数据（`Content-Type`、`Cache-Control: public, max-age=300`、`Content-Disposition: attachment; filename="mijing-1.0.0.apk"`）。
3. **前端下载入口更新（`packages/frontend/src/components/app-download/app-download-entry.tsx`）**：
   - 将 `APP_DOWNLOAD_URL` 改为 `'https://dl.themijing.com/android/apk/prod/mijing-latest.apk'`；
   - 大厅顶栏胶囊 `AppDownloadPill` 与「我的」页卡片 `AppDownloadCard` 的展示条件、三端归属及交互行为保持不变。
4. **文档同步（`packages/android/README.md`）**：
   - 补充 `mijing-latest.apk` 的自动上传说明与异常时在 R2 控制台回退旧版的操作要点。

### 2.2 本次不包含

- 不新增手动切换/回滚 `mijing-latest.apk` 的 GitHub Actions `workflow_dispatch` 流程（已与用户确认）。
- 不修改 `android_client_update_config.shell.urls`（APP 内壳更新依赖 `sha256` 校验，必须继续使用不可变的带版本号 URL）。
- 不调整「下载 APP」入口在 Telegram / Web / Android 三端的可见性与登录态约束（已与用户确认保持现状）。
- 不改动后端代码、数据库结构或 AI 玩法助手手册（已与用户确认 `player-assistant/manual/` 未写死版本号 URL，无需更新）。

## 3. 约束与边界

- **强发布顺序**：必须先在 R2 完成 `android/apk/prod/mijing-latest.apk`（`1.0.0`）初始化并通过 `curl -I` 验头，再合并发布前端改动，防止出现下载 404。
- **文件名与缓存头强约束**：无论是首次手动上传还是后续 CI 自动上传，`mijing-latest.apk` 都必须同时具备 `Cache-Control: public, max-age=300` 与 `Content-Disposition: attachment; filename="mijing-<版本号>.apk"`，并确认 Cloudflare 侧无强制覆盖 `mijing-latest.apk` Edge TTL 的规则。
- **多端策略**：保持 `per_surface_diff`——Telegram 与 Web 端仅对「安卓手机 + 已登录 + 非 APP 原生壳」展示下载入口，Android 原生壳端隐藏。

## 4. 验收标准

1. **R2 / CDN 响应头验收**：
   - 执行 `curl -I https://dl.themijing.com/android/apk/prod/mijing-latest.apk` 返回 HTTP `200`；
   - `Content-Length` 与 `curl -I https://dl.themijing.com/android/apk/prod/mijing-1.0.0.apk` 完全一致；
   - `Cache-Control` 包含 `max-age=300`（预期 `public, max-age=300`），不含 `immutable`；
   - `Content-Disposition` 为 `attachment; filename="mijing-1.0.0.apk"`；
   - `Content-Type` 为 `application/vnd.android.package-archive`。
2. **安卓真机端到端验收**：
   - 在安卓手机浏览器（含 Web 网页端及 Telegram 端点击跳转外部浏览器）点击大厅顶栏「下载 APP」与「我的」页底部「秘境 APP」卡片；
   - 均能正常触发下载并完成安装，且下载落盘文件名带版本号（`mijing-1.0.0.apk`）。
3. **CI 打包脚本与前端构建验收**：
   - `.github/workflows/android-apk-build.yml` 语法正确，包含版本号安全校验、先传版本包再传 `mijing-latest.apk`（带 `max-age=300` 与 `--content-disposition`）；
   - `packages/frontend` 通过 `typecheck`、`lint` 及相关构建验证；全仓无残留硬编码 `mijing-1.0.0.apk`。

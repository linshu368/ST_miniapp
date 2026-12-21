# 任务分解

- [x] 【前置运维】在 Cloudflare R2 存储桶 `mijing-android-dist` 将现有 `1.0.0` APK 上传/复制至 `android/apk/prod/mijing-latest.apk`，设置 `Content-Type: application/vnd.android.package-archive`、`Cache-Control: public, max-age=300`、`Content-Disposition: attachment; filename="mijing-1.0.0.apk"`
- [x] 【前置验头】运行 `curl -I` 对比 `mijing-latest.apk` 与 `mijing-1.0.0.apk`（确认 200、`Content-Length` 一致、`Cache-Control` 含 `max-age=300` 无 `immutable`、`Content-Disposition` 带版本号）
- [x] 修改 `.github/workflows/android-apk-build.yml`：追加上传 `android/apk/prod/mijing-latest.apk`（含版本格式校验、短缓存头、带版本号 `Content-Disposition` 与 summary 展示，保持版本包与 `shell.urls` 原样）
- [x] 修改 `packages/frontend/src/components/app-download/app-download-entry.tsx`：将 `APP_DOWNLOAD_URL` 更新为 `https://dl.themijing.com/android/apk/prod/mijing-latest.apk`
- [x] 更新 `packages/android/README.md`：同步 `mijing-latest.apk` 自动上传说明与 R2 控制台手动回退步骤
- [x] 运行本地验证（YAML 解析、`git grep` 检查残留、`frontend` typecheck / lint / build:web / build:android、`lint:complexity`）
- [ ] 上线后执行安卓真机验收：Web 浏览器与 Telegram 外部浏览器点击大厅与「我的」页下载入口，确认可下载、可安装且文件名带版本号，且 APP 内/游客态保持隐藏

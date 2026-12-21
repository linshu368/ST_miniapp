# 执行计划：`apk-latest-download-url`

## 1. 实施步骤

### 步骤 1：R2 侧前置准备与验头（上线前端前必须先完成）

1. 在 Cloudflare R2 控制台进入存储桶 `mijing-android-dist` 的 `android/apk/prod/` 目录：
   - 将现有 `mijing-1.0.0.apk` 上传一份到 `android/apk/prod/mijing-latest.apk`（或使用 `design.md §2.3` 的 `aws s3 cp --metadata-directive REPLACE` 命令桶内复制）；
   - 设置对象 HTTP Metadata：
     - `Content-Type`: `application/vnd.android.package-archive`
     - `Cache-Control`: `public, max-age=300`
     - `Content-Disposition`: `attachment; filename="mijing-1.0.0.apk"`
2. 执行响应头对比验收：
   ```bash
   curl -I https://dl.themijing.com/android/apk/prod/mijing-1.0.0.apk
   curl -I https://dl.themijing.com/android/apk/prod/mijing-latest.apk
   ```
   确认：
   - 状态码为 `200`；
   - 两者的 `Content-Length` 完全一致；
   - `mijing-latest.apk` 返回 `cache-control: public, max-age=300`（无 `immutable`）；
   - `mijing-latest.apk` 返回 `content-disposition: attachment; filename="mijing-1.0.0.apk"`；
   - `mijing-latest.apk` 返回 `content-type: application/vnd.android.package-archive`。
3. 连续请求两次 `curl -I` 观察 `cf-cache-status` 与 `cache-control`，确认 Cloudflare Cache Rule 未强制覆盖 `max-age=300`。

### 步骤 2：修改打包工作流（`.github/workflows/android-apk-build.yml`）

1. 在 `Upload signed APK to Cloudflare R2` 步骤：
   - 增加 `VERSION_NAME` 格式防御校验（防非法字符破坏 `Content-Disposition`）；
   - 保持 `mijing-${VERSION_NAME}.apk` 上传参数不变；
   - 追加上传 `s3://${R2_BUCKET_NAME}/android/apk/prod/mijing-latest.apk`，设置：
     - `--content-type "application/vnd.android.package-archive"`
     - `--cache-control "public, max-age=300"`
     - `--content-disposition "attachment; filename=\"mijing-${VERSION_NAME}.apk\""`
2. 在 `Write admin-cli shell update snippet` 步骤的 `$GITHUB_STEP_SUMMARY` 补充展示 `Latest Download URL`，并确认 `shell.urls` 仍保持 `mijing-${VERSION_NAME}.apk`。

### 步骤 3：修改前端下载链接（`packages/frontend/src/components/app-download/app-download-entry.tsx`）

1. 将 `APP_DOWNLOAD_URL` 从 `'https://dl.themijing.com/android/apk/prod/mijing-1.0.0.apk'` 修改为 `'https://dl.themijing.com/android/apk/prod/mijing-latest.apk'`。
2. 全仓搜索确认没有其他业务代码写死 `mijing-1.0.0.apk`。

### 步骤 4：同步 Android 发布文档（`packages/android/README.md`）

1. 更新第 3 条打包说明，补充 `mijing-latest.apk` 的同步上传与缓存/文件名规则。
2. 补充异常时在 Cloudflare R2 控制台用旧版包覆盖 `mijing-latest.apk`（同时恢复 3 项 HTTP Metadata）的手动回退指引。

---

## 2. 验证方案（含失败路径与人工场景）

### 2.1 自动化与静态检查

```bash
# 1. YAML 语法与结构解析校验（验证引号转义与 workflow 语法合法）
python -c "import yaml; yaml.safe_load(open('.github/workflows/android-apk-build.yml', encoding='utf-8')); print('YAML OK')"

# 2. 确认全仓无残留硬编码 mijing-1.0.0.apk
git grep -n "mijing-1.0.0.apk" -- packages .github

# 3. 消费者类型检查、lint、复杂度预算与单测
pnpm --filter @miniapp/frontend typecheck
pnpm --filter @miniapp/frontend lint
pnpm lint:complexity
pnpm --filter @miniapp/frontend build:web
pnpm --filter @miniapp/frontend build:android
```

### 2.2 失败路径核对

1. **R2 元数据漏配检测**：若 `curl -I` 缺少 `content-disposition` 或 `cache-control` 不含 `max-age=300`（或仍含 `immutable`），立即阻断前端发布，先在 R2 补齐 HTTP Metadata 并复验。
2. **Cloudflare 缓存覆盖检测**：若源站已设 `max-age=300` 但响应头被边缘规则改写为更长 TTL，先在 Cloudflare Cache Rules 放行 `/android/apk/prod/mijing-latest.apk`。
3. **非法版本号防御**：核对 `android-apk-build.yml` 中 `VERSION_NAME` 正则校验逻辑对合法值（`1.0.0`、`1.0.1-rc.1`）放行、对含引号/空格/斜杠的异常输入返回非零退出码。
4. **壳更新不受影响**：核对 `android-apk-build.yml` 输出的 `android_client_update_config.shell.urls` 仍为 `mijing-${VERSION_NAME}.apk` 而非 `mijing-latest.apk`。

### 2.3 发布后人工真机验收（对齐截图验收要求）

1. **命令行验头**：
   - `curl -I https://dl.themijing.com/android/apk/prod/mijing-latest.apk` 返回 `200`，`Content-Length` 与 `mijing-1.0.0.apk` 相同，`Cache-Control` 为 `public, max-age=300`，`Content-Disposition` 含 `filename="mijing-1.0.0.apk"`。
2. **安卓真机浏览器验收**：
   - 使用安卓手机已登录账号（非 APP 内），分别在 **Web 浏览器** 与 **Telegram Mini App（跳转外部浏览器）** 点击：
     - 大厅顶栏「下载 APP」胶囊；
     - 「我的」页底部「秘境 APP」下载卡片；
   - 确认均能直接拉起下载，保存的文件名带版本号（`mijing-1.0.0.apk`），且点击安装包可以正常校验签名并安装打开。
3. **非目标端回归**：
   - 在已安装的安卓 APP 原生壳内打开大厅与「我的」页，确认下载入口依然隐藏；
   - 在 Web 游客态打开大厅与「我的」页，确认下载入口依然隐藏。
4. **后续首次新壳发版复验**：
   - 下一次触发 `android-apk-build.yml` 构建新版本（如 `1.0.1`）后，等待不超过 5 分钟再跑 `curl -I .../mijing-latest.apk`，确认 `Content-Length` 与 `filename="mijing-1.0.1.apk"` 自动更新为新版。

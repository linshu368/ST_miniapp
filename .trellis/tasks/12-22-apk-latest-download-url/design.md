# 技术设计：APK 下载入口切至固定最新版链接 `mijing-latest.apk`

## 1. 复用调研

动手前已全仓检索 `dl.themijing.com`、`APP_DOWNLOAD_URL`、`mijing-.*apk`、`AppDownload`、`mijing-android-dist` 与 `player-assistant/manual/`：

| 已有资产                    | 位置                                                                                | 决策                   | 理由                                                                                                                                                                                            |
| --------------------------- | ----------------------------------------------------------------------------------- | ---------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 下载入口组件与单一常量      | `packages/frontend/src/components/app-download/app-download-entry.tsx`              | **直接复用并修改常量** | `AppDownloadPill`（大厅 `roleplay-header.tsx`）与 `AppDownloadCard`（我的 `profile-services-section.tsx`）已共用单一导出常量 `APP_DOWNLOAD_URL`，全仓无第二处硬编码下载链接。                   |
| Release APK 打包上传流程    | `.github/workflows/android-apk-build.yml`                                           | **扩展上传步骤**       | 已有 `android-release` Environment 的 R2 凭据（`R2_ACCESS_KEY_ID`、`R2_SECRET_ACCESS_KEY`、`R2_ACCOUNT_ID`、`R2_BUCKET_NAME`）与已验签产物 `$APK_PATH`，直接在同一步追加一条 `aws s3 cp` 即可。 |
| Android 壳/OTA 校验参数脚本 | `packages/android/scripts/verify-apk-env.mjs`                                       | **复用前置校验**       | 在构建前已校验 `ANDROID_VERSION_NAME` 合法性；上传步骤仍做防御性引号/字符校验，避免异常输入破坏 `Content-Disposition`。                                                                         |
| 壳更新配置片段              | `.github/workflows/android-apk-build.yml`（`Write admin-cli shell update snippet`） | **保留不可变版本 URL** | `android_client_update_config.shell.urls` 与 `sha256` 强绑定，必须继续指向 `mijing-${VERSION_NAME}.apk`，不可改为 `latest`。                                                                    |
| OTA 自动同步流程            | `.github/workflows/android-ota-publish.yml`                                         | **不改动**             | 负责 `main` 合入后的 1–2 MB 前端资源热更，与 APK 壳分发职责正交。                                                                                                                               |
| 玩家手册                    | `packages/backend/src/features/player-assistant/manual/05-faq-and-support/index.md` | **不改动**             | Q16 仅描述入口位置与展示条件，未写死具体 APK URL，且已与用户确认无需更新。                                                                                                                      |

---

## 2. 详细技术方案

### 2.1 GitHub Actions：`.github/workflows/android-apk-build.yml`

在 `Upload signed APK to Cloudflare R2` 步骤中，先保持原带版本号 APK 上传逻辑不变，随后追加上传 `android/apk/prod/mijing-latest.apk`：

```bash
set -euo pipefail

# 防御性校验：保证 VERSION_NAME 仅含合法版本字符，避免破坏 Content-Disposition 引号语义
if ! [[ "$VERSION_NAME" =~ ^[0-9]+\.[0-9]+\.[0-9]+([.-][0-9A-Za-z]+)*$ ]]; then
  echo "Invalid VERSION_NAME for Content-Disposition: ${VERSION_NAME}" >&2
  exit 1
fi

ENDPOINT_URL="https://${R2_ACCOUNT_ID}.r2.cloudflarestorage.com"

# 1. 带版本号不可变产物（供 APP 内壳更新与历史归档/回滚使用，保持原样）
aws s3 cp "$APK_PATH" "s3://${R2_BUCKET_NAME}/android/apk/prod/mijing-${VERSION_NAME}.apk" \
  --endpoint-url "$ENDPOINT_URL" \
  --content-type "application/vnd.android.package-archive" \
  --cache-control "public, max-age=31536000, immutable"

# 2. 固定最新版入口（5 分钟短缓存 + 带版本号下载文件名）
aws s3 cp "$APK_PATH" "s3://${R2_BUCKET_NAME}/android/apk/prod/mijing-latest.apk" \
  --endpoint-url "$ENDPOINT_URL" \
  --content-type "application/vnd.android.package-archive" \
  --cache-control "public, max-age=300" \
  --content-disposition "attachment; filename=\"mijing-${VERSION_NAME}.apk\""
```

同步在 `Write admin-cli shell update snippet` 步骤的 `$GITHUB_STEP_SUMMARY` 中补充输出固定最新版链接（`- **Latest Download URL**: https://dl.themijing.com/android/apk/prod/mijing-latest.apk`），同时 `shell` JSON 片段里的 `urls` 仍保留不可变的 `mijing-${VERSION_NAME}.apk`。

### 2.2 前端：`packages/frontend/src/components/app-download/app-download-entry.tsx`

仅修改第 8 行常量：

```ts
export const APP_DOWNLOAD_URL = 'https://dl.themijing.com/android/apk/prod/mijing-latest.apk';
```

- 不改动 `useShowAppDownload()`、`openExternalUrl()`、UI 样式与无障碍属性。
- `AppDownloadPill`（大厅）与 `AppDownloadCard`（我的）自动同时生效。

### 2.3 首次 `1.0.0 → latest` 初始化操作（上线前必做，不新建 workflow）

因用户确认不新增手动切换 workflow，首次发布前端前需由具备 Cloudflare R2 权限的工程师完成一次性初始化（任选以下两种方式之一，推荐核对 HTTP Metadata 完整无误）：

**方式 A：Cloudflare 控制台手动上传**

1. 进入 Cloudflare Dashboard → R2 → 存储桶 `mijing-android-dist` → 目录 `android/apk/prod/`。
2. 下载现网 `mijing-1.0.0.apk`，重命名为 `mijing-latest.apk` 后上传至 `android/apk/prod/mijing-latest.apk`。
3. 打开该对象的 **Settings / HTTP Metadata**，显式配置并保存以下 3 项（缺一不可，否则验收会失败）：
   - `Content-Type`：`application/vnd.android.package-archive`
   - `Cache-Control`：`public, max-age=300`
   - `Content-Disposition`：`attachment; filename="mijing-1.0.0.apk"`

**方式 B：等价 R2 CLI 桶内复制（若本机已配 R2 S3 凭据，免重传大文件）**

```bash
aws s3 cp \
  "s3://mijing-android-dist/android/apk/prod/mijing-1.0.0.apk" \
  "s3://mijing-android-dist/android/apk/prod/mijing-latest.apk" \
  --endpoint-url "https://${R2_ACCOUNT_ID}.r2.cloudflarestorage.com" \
  --metadata-directive REPLACE \
  --content-type "application/vnd.android.package-archive" \
  --cache-control "public, max-age=300" \
  --content-disposition 'attachment; filename="mijing-1.0.0.apk"'
```

> 注意：`aws s3 cp` 桶内复制**必须**带 `--metadata-directive REPLACE`，否则 R2 会原样继承源对象的 `immutable` 缓存头。

**Cloudflare CDN 缓存规则核对**：

- 确认 `dl.themijing.com` 所在 Zone 的 Cache Rules / Page Rules 未对 `*.apk` 强制设置「Edge Cache TTL = 1 year / Override Origin」。若存在该规则，需为 `/android/apk/prod/mijing-latest.apk` 单独放行「Respect Origin」（遵循源站 `max-age=300`）。

### 2.4 文档同步：`packages/android/README.md`

在 `## GitHub Actions 云证书与云打包` 第 3 条补充说明：

- `android-apk-build.yml` 除上传不可变版本包 `mijing-<ver>.apk` 外，还会同步更新 `mijing-latest.apk`（`public, max-age=300`、`Content-Disposition: attachment; filename="mijing-<ver>.apk"`）；
- 记录异常时在 Cloudflare R2 控制台将旧版包重新覆盖到 `android/apk/prod/mijing-latest.apk`（同步恢复 3 项 HTTP Metadata）的手动回退步骤。

---

## 3. 可靠性设计

| 维度                                          | 评估与措施                                                                                                                                                                                                    |
| --------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **发布顺序与零停机**                          | 严格遵循「先在 R2 初始化 `mijing-latest.apk` 并 `curl -I` 验通 → 再上线前端改动」，保证切换瞬间 0 次 404。                                                                                                    |
| **上传原子顺序与失败中止**                    | `android-apk-build.yml` 使用 `set -euo pipefail`；先传不可变版本包 `mijing-${VERSION_NAME}.apk`，成功后再覆盖 `mijing-latest.apk`。若第一步失败不会误推 `latest`；若第二步失败整个 job 标红，提示重跑或补传。 |
| **幂等性**                                    | `aws s3 cp` 覆盖上传同一版本 `mijing-latest.apk` 天然幂等，重跑安全。                                                                                                                                         |
| **缓存一致性与降级**                          | `mijing-latest.apk` 使用 `public, max-age=300`，发布新版或回滚旧版后最多 5 分钟全网自动收敛；紧急情况下可在 Cloudflare 单 URL Purge 立即生效。                                                                |
| **客户端文件名兼容性**                        | `Content-Disposition: attachment; filename="mijing-<ver>.apk"` 为纯 ASCII 文件名，兼容 Android Chrome / 系统浏览器 / MIUI / 华为 / 三星及 Telegram 外部浏览器，避免保存为无版本号的 `mijing-latest.apk`。     |
| **超时 / 重试 / 并发 / 事务 / 限流 / 数据库** | AWS CLI 自带标准连接超时与有限重试；APK 发版为低频人工/tag 触发，无高并发写冲突；不涉及数据库写入、后端事务或业务限流。                                                                                       |
| **可观测性与告警**                            | CI 日志与 `GITHUB_STEP_SUMMARY` 完整输出两份目标路径、SHA-256 与字节大小；不涉及后端 Pino 运行时或新增告警规则。                                                                                              |

---

## 4. 最小充分方案与拒绝的过度设计

- **最小改动集合**：仅修改 `.github/workflows/android-apk-build.yml`、`packages/frontend/src/components/app-download/app-download-entry.tsx`、`packages/android/README.md` 共 3 个文件，零新依赖、零新接口、零新数据库对象。
- **拒绝的过度设计**：
  1. **不新增后端 302 跳转接口**（如 `/api/android/latest.apk`）：会给后端增加一层依赖和延迟，且 R2 自定义域直连 CDN 更稳更快。
  2. **不引入 `runtime_config` 动态下发下载 URL**：增加前端请求与状态复杂度，收益远低于固定 R2 对象路径 `mijing-latest.apk`。
  3. **不新增 `workflow_dispatch` 回滚工作流**：已与用户确认当前 APK 发版频次低，首次及偶发回滚直接在 R2 控制台操作即可，避免维护冗余 workflow。

---

## 5. 演进与恢复（发布顺序、停止条件、回滚）

1. **发布顺序**：
   - 阶段 1（R2 准备）：将现网 `1.0.0` APK 上传/复制至 `mijing-android-dist/android/apk/prod/mijing-latest.apk`，设置 3 项 HTTP Metadata，并执行 `curl -I` 验证。
   - 阶段 2（代码合入）：合入本任务代码至 `main`（同步 `dev`），触发 Vercel 前端与 `android-ota-publish.yml` 部署。
   - 阶段 3（真机验收）：在安卓手机（Web 浏览器与 Telegram 外部浏览器）点击大厅顶栏和「我的」页下载入口，验证可下载、文件名含版本号且可正常安装。
2. **停止条件**：
   - 阶段 1 中 `curl -I https://dl.themijing.com/android/apk/prod/mijing-latest.apk` 出现任一项不符（非 200、`Content-Length` 与 `1.0.0` 不一致、`Cache-Control` 含 `immutable` 或不含 `max-age=300`、`Content-Disposition` 缺失或不含版本号），立即停止合入阶段 2，先修复 R2 元数据或 Cloudflare Cache Rule。
3. **回滚方案**：
   - **新 APK 包体异常回滚**：在 Cloudflare R2 控制台把已知良好的旧版本 `mijing-<旧版本>.apk` 覆盖上传为 `android/apk/prod/mijing-latest.apk`，并把 `Cache-Control` 设为 `public, max-age=300`、`Content-Disposition` 设为 `attachment; filename="mijing-<旧版本>.apk"`（必要时在 Cloudflare Purge 该单 URL），5 分钟内全网恢复旧版下载。
   - **前端回滚**：revert `app-download-entry.tsx` 单行常量即可切回显式版本号 URL。

---

## 6. 门禁声明摘要（门禁 6–9）

- **门禁 6（Android/iOS 性能与 P95）**：`not_applicable`——仅修改前端静态外部下载 URL 字符串与 GitHub Actions R2 上传步骤，不改变任何页面渲染路径、首屏资源加载或后端 API 耗时。
- **门禁 7（日志系统接入）**：`not_applicable`——不涉及任何后端运行时逻辑、HTTP 路由、数据库访问或前端可观测事件变化。
- **门禁 8（多端策略归属）**：`required`（已与用户确认，`scope: "per_surface_diff"`）——`telegram: enabled`、`web: enabled`（均仅安卓手机 + 已登录 + 非 APP 内展示）、`android: hidden`，本次仅更新 `APP_DOWNLOAD_URL`，不改端差异与身份约束。
- **门禁 9（AI 玩法助手说明同步）**：`not_applicable`（已与用户确认）——`packages/backend/src/features/player-assistant/manual/` 中 Q16 仅介绍下载入口位置且不含具体版本号 URL，玩家可见入口与操作路径无变化。

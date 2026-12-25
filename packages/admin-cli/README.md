# mijing-admin：运营平台命令行

不打开浏览器、不截图，在终端里完成**生产环境**运营平台的主要操作。团队成员和 AI 助手（Claude Code、Codex）都用它。

- 只连生产环境。身份是白名单邮箱对应的运营账号，权限、只读角色、发布记录里的操作人都与网页运营平台一致。
- 登录免密：只填邮箱和操作人姓名。邮箱必须在后端环境变量 `ADMIN_CLI_ALLOWED_EMAILS` 白名单里（未配置时登录接口关闭）。**知道白名单邮箱的人都能登录**，这是 2026-11-04 确认过的取舍；后端对签发次数限流（10 分钟 20 次）并记录 `admin_cli.session.issued` 日志。
- 走与网页相同的后端代理（`/api/admin/supabase`）和数据库函数，校验规则与网页保存草稿时相同（共用 `@miniapp/admin-client`）。
- 所有会改动生产的命令都必须确认：交互终端里输入 `yes`，非交互调用必须带 `--yes`。

## 第一次使用（每台电脑一次）

在仓库根目录：

```bash
pnpm install
pnpm admin setup                                  # 生产后端地址 + Supabase 公开 anon key（与网页运营平台相同，向负责人要）
pnpm admin login --email <白名单邮箱> --name <姓名>  # 免密；姓名记录在发布历史里，不填沿用账号已有姓名
pnpm admin whoami                                 # 确认账号、角色、生产权限
```

也可以 `pnpm admin setup --from-env-file packages/admin/.env.local`（读 `VITE_ADMIN_PROD_API_URL` 与 `VITE_ADMIN_PROD_SUPABASE_ANON_KEY`）。

本机文件在 `~/.config/mijing-admin/`（可用 `MIJING_ADMIN_HOME` 改位置）：`config.json` 存地址和 anon key，`session.json` 存登录会话，目录 0700、文件 0600，不进仓库。会话过期后重新 `pnpm admin login --email ...`。

要关闭 CLI 登录或更换允许的邮箱：改 Railway 生产 `stminiapp` 的 `ADMIN_CLI_ALLOWED_EMAILS` 并重新部署（清空即关闭）。

## 常用流程

模型平台只读查询：`pnpm -s admin model-provider models packy --refresh --json`（同样支持 `onexmodel`、`apipaths` 和旧平台；`apipaths` 无系统令牌，`balance` 返回 `not_configured`），`pnpm -s admin model-provider balance onexmodel --refresh --json` 查询账户原生额度。余额需要当前 Admin 读权限，与 Key 限额分开；失败和未配置不是余额零。`llm_relay_provider_config` 的额度换算与监控策略沿既有 `config describe/get/draft/diff/publish`；默认监控关闭。参见[接入说明](../../docs/relay-providers.md)。

Surplus 供应商报价：`pnpm -s admin model-provider market deepseek-v4.1-flash-1017 --json` 列出该模型在 Surplus 各供应商的在线卖家数、最高 / 中位折扣、是否可信、是否被统一屏蔽，以及全平台 24h 首字 p50 与可用率（表现读不到时 `performance_status=failed`、只缺这两列）。Surplus 路由规则本身写在 `llm_provider_routing_config.surplus_rules`，照常走 `config describe/get/draft/diff/publish`。

查看全部命令：`pnpm admin help`（AI 用 `pnpm -s admin help --json`）。任何命令加 `--help` 看参数。

### 改一个运营配置

```bash
pnpm admin config list                         # 按菜单分组列出全部配置（key、中文名、版本、是否有草稿）
pnpm admin config describe miniapp_payment_plans   # 说明、默认值、线上值、草稿状态
pnpm -s admin config get miniapp_payment_plans > plans.json        # 不加 --json 时只输出值本身，便于直接编辑
# 编辑 plans.json
pnpm admin config draft set miniapp_payment_plans --file plans.json # 本地校验 → 显示差异 → 确认后保存草稿
pnpm admin config diff miniapp_payment_plans
pnpm admin config publish miniapp_payment_plans                     # 确认后立即生效
pnpm admin config get miniapp_payment_plans                         # 复核
```

- 文本类配置（系统指令、角色卡审核提示词、图片描述 system prompt）`--file` 读纯文本。
- 以 `-` 开头的值要写成 `--value=-1`（`--value -1` 会被当成另一个参数）。
- 每个配置只有一份草稿，网页和 CLI 共用。已有与线上不同的草稿时 `draft set` 默认拒绝（`draft_exists`），确认可以覆盖再加 `--replace-draft`。
- 发布时若线上已被别人改过，数据库会拒绝（`conflict`），重新 `draft set` 即可。
- 回滚：`pnpm admin config releases <key>` 找到发布 id，`pnpm admin config rollback <release-id>`。
- 图片目录 `image_plaza_model_catalog` 的 `pricing_factors`（`exchange`、`markup`、`ratio`）与 USD `standard_prices` 一起保存、发布和回滚；CLI 不会根据参数自动改写各档位 `credits`，手工价格会保留。编辑此字段需使用支持该可选字段的新版 CLI。

### 角色上架、下架、排序

上下架与排序都先改“布局草稿”，再发布：

```bash
pnpm admin character list --query 名字
pnpm admin layout list <角色id> --position 3     # 上架到第 3 位（不填放最后）
pnpm admin layout delist <角色id>
pnpm admin layout move <角色id> --position 1
pnpm admin layout diff
pnpm admin layout publish

# 角色卡周度质量淘汰（自动区分来源：UGC 卡转私密并站内通知创作者，官方卡直接归档删除；支持 --notifications-file 传入按卡定制通知）
pnpm admin character elimination-candidates --limit 15
pnpm admin character eliminate <角色id...> --notifications-file notices.json --yes
```

新建角色：`pnpm admin character create --file card.json --avatar avatar.png`（新建后不上架）。

### 公告、邀请、富文本规则

```bash
pnpm admin announcement create --title 标题 --body-file body.md      # 默认不发布
pnpm admin announcement publish <id>
pnpm admin announcement send-personal --user @username --title 标题 --body-file body.md --action-path /create --yes
pnpm admin invite records --inviter <tg_id>
pnpm admin invite poster poster.png                                  # 返回 URL，再写进 miniapp_invite_center_config 才生效
pnpm admin text-rules get --json
pnpm admin text-rules draft --file source.json && pnpm admin text-rules publish
```

富文本规则写入超时（结果未知）时不要重试，先 `pnpm admin text-rules recover <request-id>` 查结果。

### AI玩法助手 & 写卡助手手册热发布

改完 `packages/backend/src/features/player-assistant/manual/`（AI玩法助手）或 `packages/backend/src/features/creator-assistant/manual/`（写卡助手）里的文档、系统提示词或 SVG 图解后，直接通过运营平台 CLI 热发布，约 60 秒内全站生效，无需为纯文档改动重部署后端：

```bash
# AI玩法助手手册（写卡助手把 player-manual 换成 creator-manual 即可）
pnpm admin player-manual status                                         # 看线上版本、日期与文件数
pnpm admin player-manual diff                                           # 本地目录与线上逐文件对比
pnpm admin player-manual publish --description "更新手册说明" --yes      # 校验并热发布到生产
pnpm admin player-manual releases                                       # 查看历史发布记录
pnpm admin player-manual rollback <release-id> --yes                    # 一键回滚到历史版本
pnpm admin player-manual pull --dir /tmp/manual-snapshot                # 拉取线上手册包到本地目录
```

### 畅聊（免费模型）调试

```bash
pnpm admin free-zone status                      # 每个候选在架/未上架、供应商、上次下架原因
pnpm admin free-zone list-now glm-5              # 上架（自动选折扣最高且够底线的供应商；写操作，要 --yes）
pnpm admin free-zone list-now glm-5 --provider zai   # 指定供应商上架
pnpm admin free-zone delist-now glm-5            # 手动下架（不会自动回来，要用时 list-now；同时取消保上；写操作，要 --yes）
pnpm admin free-zone pin deepseek-v4-1-flash-1017    # 保上：在架期间不再自动下架，没在架顺手上架（写操作，要 --yes）
pnpm admin free-zone pin deepseek-v4-1-flash-1017 --off   # 取消保上（在架状态不变）
pnpm admin free-zone extend 8995231257 --hours 48 --reason "补偿"   # 给某个用户（UUID 或 Telegram ID）延长 48 小时免费畅聊，接在已有畅聊之后；先显示现在到期时间与延长后的差异（写操作，要 --yes；不幂等，再执行一次再加一段）
```

### 续章下架

续章不审核，靠举报。举报里的角色 id 就是续章 id。

```bash
pnpm admin continuation get <续章id>                  # 状态、底卡、分享者、接手人数
pnpm admin continuation takedown <续章id>             # 下架：不再出现，已接手的也不能再聊（写操作，要 --yes）
pnpm admin continuation restore <续章id>              # 恢复并重新公开（写操作，要 --yes）
pnpm admin continuation restore <续章id> --withdrawn  # 恢复成分享者已撤回：已接手的能聊，不重新公开
```

### 定向反馈问卷

```bash
pnpm admin feedback list                                           # 问卷列表与回收漏斗
pnpm admin feedback show <问卷id>                                   # 查看详情
pnpm admin feedback save --file survey.json --yes                  # 新建草稿（写操作，需确认）
pnpm admin feedback save --id <问卷id> --file survey.json --yes    # 更新草稿（已发布仅更新 name/ends_at）
pnpm admin feedback delete <草稿id> --yes                           # 删除未发布草稿
pnpm admin feedback preview <问卷id>                                # 预览命中人数、未匹配项、最大星尘成本与 fingerprint
pnpm admin feedback publish <问卷id> --yes                          # 预览并发布（冻结内容与名单）
pnpm admin feedback end <问卷id> --yes                              # 手动结束进行中问卷
pnpm admin feedback responses <问卷id> --status submitted           # 查看回复明细
pnpm admin feedback responses <问卷id> --format csv > out.csv       # 自动翻页全量导出 CSV
```

### 给存量卡生成状态栏

```bash
pnpm admin status-bar top --limit 300                               # 收藏量前 300，哪些已有状态栏
pnpm admin status-bar generate --top 300 --out status-bar-top300.json   # 只生成到本地文件，不改线上；中断后重跑只补没成功的
pnpm admin status-bar get <角色id>                                   # 看卡上现有的（状态模型看到的规则原文）
pnpm admin status-bar apply --file status-bar-top300.json            # 写进卡（写操作，先看差异再 --yes；默认跳过已有的，--overwrite 覆盖）
```

默认模型 `google/gemini-4-argon`（`--model` 可换）。生成要调模型、按写权限算；后端同时最多 4 张。

## 给 AI 助手的约定

- 用 `pnpm -s admin ... --json`（在仓库子目录用 `pnpm -s -w admin`）。不加 `-s` 时 pnpm 会往 stdout 打印脚本横幅，JSON 就解析不了。
- 先 `whoami`，再读后写；写前用 `describe`/`get` 看清现值，用 `validate` 或 `draft set` 的差异确认改动范围。
- 写命令不带 `--yes` 会返回 `confirmation_required` 和差异预览，不会改任何东西。**把差异给用户看，用户明确同意后**才带 `--yes` 重新执行。
- 遇到 `auth_required` 时可以直接执行 `pnpm -s admin login --email <用户给的白名单邮箱> --json`；`setup_required` 请用户提供后端地址与 anon key 后执行 `setup`。

## 输出与退出码

`--json` 时 stdout 只有一段 JSON：成功 `{"ok":true,"data":...}`，失败 `{"ok":false,"error":{"code","message","details"}}`。

| 退出码 | code                                        | 含义                                                                |
| ------ | ------------------------------------------- | ------------------------------------------------------------------- |
| 0      | —                                           | 成功                                                                |
| 1      | `usage` / `validation_failed` / `not_found` | 参数错误、本地校验失败（`details.issues` 给出字段路径）、对象不存在 |
| 2      | `setup_required` / `auth_required`          | 未配置或未登录/会话过期                                             |
| 3      | `permission_denied`                         | 只读账号或无生产权限                                                |
| 4      | `conflict` / `draft_exists`                 | 线上已变化 / 已有别人的草稿                                         |
| 5      | `confirmation_required`                     | 写操作需要确认（`details.preview` 是差异）                          |
| 6      | `unavailable`                               | 网络或服务暂不可用（读命令已自动重试 2 次）                         |
| 7      | `unknown`                                   | 其他错误，原文在 message                                            |

## 不在范围内

- 测试环境（只做生产）。
- 回访星尘赠送、角色卡 PNG 批量导入（`scripts/import-character.ts` 仍用 service-role，与本工具无关）。

## 维护：运营平台加功能时同步 CLI

- **新配置项**：在 `packages/admin-client`（`managedConfigs.*.ts`）用 `defineManagedConfig` 登记一处（key、kind、schema、中文名/说明/默认值与 `menu` 分组）。侧栏菜单、后台通用文本/JSON 编辑器与 CLI 的 `config` 命令全部自动支持，不用改 `menu.ts` 或 CLI。
- **新专用页面 / 新 Admin 接口**：调用代码写在 `admin-client`（网页与 CLI 共用）；在 `src/commands/` 加命令，改生产的命令设 `write: true` 并走 `ctx.confirm`；在 `src/coverage.ts` 登记页面对应的命令；本 README 补一段用法。
- `coverage.ts` 用类型强制：菜单新增页面却没登记，`pnpm --filter @miniapp/admin-cli typecheck` 会失败。

## 开发

```bash
pnpm --filter @miniapp/admin-cli typecheck
pnpm --filter @miniapp/admin-cli test
```

命令定义在 `src/commands/*`；新增命令时写清 `write`（是否改生产）并通过 `ctx.confirm` 走确认门禁。调用 RPC/HTTP 的代码放 `@miniapp/admin-client`，与网页共用。

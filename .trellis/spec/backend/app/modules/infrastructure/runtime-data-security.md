---
module_id: backend.infrastructure.runtime-data-security
title: 运行时、鉴权与数据访问基建
scope: backend
category: infrastructure
status: active
owners: [backend]
last_verified_task: .trellis/tasks/11-19-mobile-performance-round2/
last_verified_at: 2026-11-19
---

# 运行时、鉴权与数据访问基建

## 职责与边界

## 当前状态

2026-11-29 Web 本地候选新增 `middleware/product-auth.ts`、`features/product-auth/` 和产品认证/策略接口。通用业务按可信业务 UUID 处理；TG 证据接口使用 requireTelegramIdentity，原 initData 验签仍在 auth.ts。Web 邮箱、OIDC、支付默认关闭，配置只由 runtime-config.ts 读取。会话、恢复栅栏、受保护产品来源、Admin 隔离和逐文件迁移要求见 [运行说明](../../../../../../docs/web-h5-release.md)；不表示远端数据库已执行。

2026-11-11 本地候选 CORS：`FRONTEND_ALLOWED_ORIGINS` 逗号分隔额外精确 origin，与 FRONTEND_URL/ADMIN_PLATFORM_URL 一起规范化配置；请求 Origin 必须精确匹配，生产不接受 Vercel 通配。未授权预检及实际请求均在业务前返回 shared 403 envelope；无 Origin 保留既有客户端鉴权。只有合法来源获得 Timing-Allow-Origin，拒绝日志仅有限分类，不记录原始 Origin。开发/显式 TEST bypass 的旧预览便利保留，生产不能由 bypass 打开。验证见 `lib/cors.test.ts`；部署配置需单独应用。

Supabase 按域访问，服务日志使用 Pino；模型目录由 `platform/model-tiers.ts` 集中读取 `llm_model_catalog`，损坏时降级到 `DEFAULT_CATALOG`，不再读取旧 tiers key。

`runtime-config.ts` 的单键读取支持调用方传入取消信号，供 Admin 状态读取等严格查询使用。无调用方 signal 的非严格单键和相同键集批量读取会在进程内合并同时在途的 Promise，但不跨请求缓存配置结果；严格读取和自定义 signal 始终保持独立取消边界。对话的文本后处理版本不再由进程缓存维护，而由数据库开轮事务读取权威指针并绑定。读取本身走 Prisma（`prisma.miniappRuntimeConfig.findMany`），不再经 Supabase REST；调用方 signal 用 `lib/abort.ts untilAborted` 约束等待（Prisma 查询不可取消），失败仍按原语义降级或抛 `RuntimeConfigReadError`。

MiniApp 已鉴权接口通过 `lib/user.ts` 把同一 Telegram 用户的并发 get-or-create 合并，并以 60 秒、最多 5000 项缓存不可变的内部 `id`/`created_at`。Telegram initData 仍逐请求验证，`source_id`、累计轮次、钱包、权益和额度不进入身份缓存；首次创建仍由 `tg_id` 唯一约束与回读保证幂等。

## 入口与调用者

## 涉及文件

| 路径                                                | 职责              |
| --------------------------------------------------- | ----------------- |
| `packages/backend/src/lib/supabase.ts`              | 按域数据库 client |
| `packages/backend/src/platform/runtime-config.ts`   | DB 运行配置入口   |
| `packages/backend/src/platform/model-tiers.ts`      | 模型目录读取/缓存 |
| `packages/backend/src/middleware/auth.ts`           | Telegram 鉴权     |
| `packages/backend/src/lib/supabase.ts`              | 按域数据库 client |
| `packages/backend/src/infrastructure/repositories/` | 数据访问实现      |

## 关键实现链路

文本后处理版本链路为“current-postprocess RPC 读取 runtime 指针与不可变快照 → 委托显式版本 wrapper → 同事务写入消息版本”。新 RPC 不可用或当前配置非法时不回退旧 RPC；Admin 的独立严格读取超时会取消 PostgREST 请求。

## 数据、契约与外部依赖

## 关键节点与约束

用户身份缓存只减少重复映射读取，不是鉴权或业务状态真相；失败不缓存，多副本各自缓存不影响正确性。runtime-config single-flight 只共享完全相同的当前读取，失败后清理，不增加配置传播陈旧窗口，也不叠加 Supabase SDK 的 GET 自动重试。

## 派发前诊断（本地候选，尚未发布）

`lib/preparation-diagnostics.ts` 从现有 perf 注册入口补聊天 HTTP 前置阶段计时，并通过 Supabase `global.fetch` 仅观测 REST 响应头等待。慢/失败 Pino 事件为 `conversation.request_preparation` 与 `supabase.rest_wait`；挂起 REST 在 1 秒输出一次 pending，完成清理计时器。只记白名单对象名与固定字段，不读取正文或改变取消、超时和重试。Prisma 指标已含池等待但不涵盖 REST；新计时也不能推断 SQL/完整正文耗时。详细定义见 `docs/grafana/engineering-performance.md`。

## 验证方式

`lib/user.test.ts` 覆盖同用户合并、用户隔离、失败恢复、TTL 与容量；`platform/runtime-config.test.ts` 覆盖单键/键集、严格/自定义 signal 隔离和失败恢复。运行 Backend typecheck 与完整非 integration 测试。

## 已知缺口与待核验项

调用 ID 使用各自专表 NULL-only CAS，相同 ID 幂等、不同拒绝，写超时读回；每操作 5s、总 10s、有界两次写。缺失身份/metadata/计费/超时恢复独立预算及行失败隔离；OpenRouter NULL 不清旧事实/0 保留，无 key 不停 Venice；无新公开 API/配置。仅本地验证，部署门禁未过。

## 关联模块

`database.infrastructure.schema-security`、`database.business.conversation-storage`、`shared.business.conversation-contracts`、`backend.business.conversation-generation`,`backend.business.wallet-payment`。

## 图片创作广场 V2（2026-10-12）

图片广场目录、价格、标签、分享提示与开关从统一 runtime-config 入口读取并 fail closed；Venice 凭据只在服务端环境读取。原图和参考图存私有 bucket，HTTP 只返回短期签名 URL；worker 使用数据库租约恢复，日志只记允许字段与结果摘要。分享自动打标自 2026-11-03 起恒开启，不再读取 `image_plaza_tags_feature_enabled`。

图片广场 worker 在失败落库尝试后，除 Railway Pino 原始异常外还通过现有 `sendBackendSentryLog` 写一条脱敏摘要；只包含 attempt、provider model、模式、内部错误码和结果是否未知，不包含 prompt、参考图、provider 正文或 URL。Sentry 未配置或发送异常不得改变 attempt 失败终态或中断同一 tick 的后续任务。

视频目录来自独立 managed key，只有 `VIDEO_PLAZA_WORKER_ENABLED=true`、Venice key 存在且启动时 ffmpeg/ffprobe 探测成功才对前端公开。视频与 poster 均在私有 `media-plaza-video` bucket；公开作品使用 24 小时稳定签名并进入同一有界 LRU，未公开产物使用短签。列表禁止返回/预签 MP4，日志不得记录下载 URL、提示词或参考图签名。

图片广场的 8 张表、3 个图片 RPC 与 PostgREST schema 暴露已在 TEST、Production 完成切换。图片 repository、视频 repository 和 seed 工具统一通过 `getDomainDb('media_plaza')` 直接访问，不探测或回退 `experience` / `miniapp_features` 旧路径；后续视频 M2/M3 以该已完成的物理迁移为前置条件。

初始数据导入器只接受 `image.civitai.com` HTTPS 源 URL，重定向逐跳限制在 `image.civitai.com`、`blobs-b2.civitai.com` 精确白名单，并设置 30 秒超时、最多 3 次安全重试、种子原图 50 MiB 流式上限、内容类型/魔数/尺寸校验；普通用户图片仍保持 20 MiB。需要代理时显式使用 HTTPS ProxyAgent，TLS 校验被关闭时拒绝执行。日志不记录提示词或源 URL；apply 需显式目标、有限批次与审核清单，Storage 路径按 Civitai Image ID 确定且禁止覆盖。

## 变更记录

- 2026-10-27：任务 `10-16-creation-plaza-video-planning` 合并已完成的图片 M1：TEST、Production 统一直连 `media_plaza`，删除双读/旧 schema 回退口径；视频 M2/M3 仍需按环境单独执行和验收。
- 2026-10-30：任务 `10-30-image-plaza-edit-400-compat` 为图片广场 worker 失败补充脱敏 Sentry Log，并保持遥测故障隔离。
- 2026-10-27：任务 `10-27-media-plaza-schema-move` 将图片广场数据库访问统一切换到 `media_plaza`，不保留旧 schema 回退。
- 2026-12-04：任务 `12-04-chat-prep-direct-db` 把运行时配置读取与对话准备阶段的只读仓库读取（偏好、昵称、角色设定、残留回复、VIP、用户标记、钱包、角色卡作者）改为 Prisma 直连，新增 `lib/db.ts queryRestShapedRows`（行形状与 PostgREST 一致）与 `lib/abort.ts untilAborted`。
- 2026-12-07：任务 `12-07-chat-prep-direct-db-2` 新增 `lib/db.ts callDbFunction` / `toDbFunctionError`：直连调用数据库函数并返回与 supabase-js `.rpc()` 同形的 `{ data, error }`（SQLSTATE 来自 Prisma P2010 `meta.code`，`meta.message` 去掉 `ERROR: ` 前缀）；会话读取、开轮 RPC、上下文、角色卡、生成观测开始改为直连。
- 2026-10-27：任务 `10-27-sentry-performance-optimization` 增加不可变用户身份 bounded cache/single-flight，并为非严格 runtime-config 读取增加无 TTL 的在途合并。

- 2026-10-15：任务 `10-15-image-plaza-tag-prompt-filter` 明确 `image_plaza_tags_feature_enabled` 只控制分享自动打标。
- 2026-10-13：任务 `10-10-image-plaza-v2` 记录种子导入的网络、内容、日志和环境门禁。

提供配置、Telegram/运营鉴权、域数据库 client、repository、日志、后台任务基座。不拥有具体业务状态机。

- 2026-09-18：任务 `图片生成 PostHog 接入规划`（`.trellis/tasks/archive/2026-09/09-17-image-generation-posthog-plan/`）记录 PostHog capture 泛化为服务端非关键终态事件；commit：`7ab4a18ac4924d9a23d35dfc6f4f75be0401c9fe`。
- 2026-10-20：任务 `Remove confirmed repository noise`（`.trellis/tasks/archive/2026-10/10-20-remove-confirmed-repository-noise/`）移除已删除的 Upstash 配置缓存事实并同步当前运行时配置边界；commit：`63eee1e847f678f4b2c434f872425a40fc7f891a`。

## 短剧播放来源

Stream 开关开启时，列表和取址共用本环境的 30 条有序清单。后端验证鉴权、可播状态及单集归属，再按剧 ID 和视频 ID 匹配清单。匹配时签发 Stream HLS，重试仍使用 Stream。旧入组比例和定向采样账号配置均已退休。签名失败返回不可播，日志记录实际结果。发布步骤见 `docs/drama-stream-ab.md`。

## 2026-11-18 影像广场本地候选

安全Pino投影允许广场media/ranking_version，feed完成结果与HTTP request/trace关联。排名重建复用operation观测和明确目标的维护CLI；真实日志JSON回归覆盖字段保留及正文排除。

实现和验证边界见 `docs/media-plaza-feed-ranking.md` 与 `.trellis/tasks/11-18-media-plaza-feed-ranking-masonry/verification.md`。

## 2026-11-19 local candidate

聊天与会话 / 只将本请求关闭连接触发的确切取消识别为interrupted；并发发生的真实数据库错误保留。共用身份singleflight及后台生成/计费行为继续沿用 / 真实关闭、SDK期限、权限/身份故障、并发共享、恢复与一次HTTP终态

影像创作 / 可见feed首页critical、分页normal、预取background，保持同key去重；视频同轮取源一次、最多4块、逐块fence；应用关闭等待收尾，保留未知创建/发布保护 / 源hash、HEAD恢复、丢PATCH响应、租约丢失、停止时的已知/未知状态

Implementation and verification: `docs/mobile-performance-round2.md`, `.trellis/tasks/11-19-mobile-performance-round2/verification.md`. Production P95 acceptance remains pending deployment and a new 48h window; no schema migration or public DTO change.

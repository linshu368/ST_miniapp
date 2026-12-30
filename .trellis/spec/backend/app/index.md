# Backend：坑与边界

只记代码里看不出、照直觉写会出错的地方。整体结构看 `docs/ARCHITECTURE.md`，业务设计看 `docs/architecture/`。

## 数据库访问

- `queryRestShapedRows` 会把语句包进顶层 `with q as (…)`，所以末尾分号、没有 `RETURNING` 的写、嵌套 `WITH` 里的写都会报错；不需要返回行就用 `prisma.$executeRaw`。`callDbFunction` 外层已经带 `select`，不要再写一个。表名写全限定名。
- mock 单测只能证明调用了什么，证明不了 SQL 语法、权限和行锁是对的，改完要在真实 PostgreSQL 上跑一次。
- 路由里的 `try/catch` 只包住业务校验那一句。包太宽会把数据库 5xx 吞成 409，用户看到的是"不能操作"，其实重试就好。
- 高频查询先看目标环境的索引和执行计划；轮询只取状态列。生产不跑没有边界的 `EXPLAIN ANALYZE`。
- 出字前的读取能并行就并行；关键写入不能发出去就不管。

## 生成与流式

- 上游确认 2xx 之后才写 SSE 响应头。头一旦发出，余额不足、会话忙这些错误就没法再用状态码表达。
- 客户端断开不等于取消，后端会继续生成完。取消要由服务端确认终态，并用条件更新和自然完成竞争，只能有一个赢家。
- 只有能证明是当前请求发起的取消，才按"用户中断"处理；看到 abort 就当中断会吞掉真实错误。
- 只有思考、没有正文的回复不扣费；思考内容不进正文，也不进后续 prompt。
- 一轮只用一个 `charge_id`，首发和兜底竞争时只有赢家结算。
- 开轮在事务里绑定回复后处理版本。版本缺失或产物非法时显示完整原文，不拿最新版本顶替。
- 剧情记忆压缩返回 200 不代表内容可用，要先校验再提交。任务逐条领取再执行，一次领一批会在排队时耗光租约。

## 钱

- 结算结果未知时（图片、视频、支付），先按原来的键回读，不重扣、不重发上游，也不丢掉已经做好的成果。只有明确没扣的才清理。
- 支付回调、用户主动查单、后台对账都汇到 `PaymentSettlement`，不另开入账路径。回跳参数不能当付款凭证。
- 支付探测会在上游真实建单，但不进用户订单，也不参与对账。扩展见 `docs/payment-availability-probe.md`。
- 上游成本拿不到就留 `NULL`，不填 0，否则看板会把未知当成免费。

## 模型供应商

- 接入和排障见 `docs/relay-providers.md`。中转平台的推理 Key 和管理凭证是两套；平台额度不是真实美元。
- 目录里的 `supported_parameters` 按模型给，不分供应商。严格的供应商收到多余字段会直接 400。
- Surplus 的屏蔽和路由统一在 `forwardToUpstream` 合并，新调用不要绕开。屏蔽供应商要写它的域名，写编号不生效。
- apipaths 的请求号在响应头 `x-oneapi-request-id`，对账只认它；日志行 id 会随位置变，不能用。
- 配置里缺了某个供应商的 key，要按默认处理，不能让其他供应商一起读失败。
- 手动检测供应商会走真实告警，测试前想清楚会不会打扰人。

## 视频

- 创建视频是非幂等操作，结果未知时不盲目重建。断点续传先用 `HEAD` 问进度。
- `readyToStream` 只表示能播，不表示各档清晰度都转完了。停任务时不提前清租约，否则另一个进程会接着跑。
- 播放签名变量沿用 `DRAMA_STREAM*` 旧名。操作见 `docs/video-plaza-stream.md`。

## 日志与告警

- HTTP 200、函数正常返回、`payload.ok=false` 都可能是业务失败，日志要记业务结果。
- Pino 的子 logger 会重置 formatter，已在 `onChild` 里重建；改日志字段后看真实输出的 JSON，不只看测试。
- 业务 ID 只进 Railway 日志，不进 Sentry、指标和告警标签。上游错误对象可能带正文，不直接写原始 message。
- 转换错误时保留 `cause`。共享的在途请求，每个等待者各自绑定自己的身份。
- 后台任务用 `runObservedJob` 时，把处理结果的回调也包进去，否则回调里的错误没有上下文。
- 告警规则只在 `src/platform/observability/alert-rules.json`，运行说明见 `docs/backend-observability-runtime.md`。

## 部署与登录

- 数据库迁移不随部署执行。新增环境变量要同步 Railway、`.railway/railway.ts` 的 preserve 和环境示例，漏了 preserve 会在下次应用配置时被清掉。
- Web 登录邮件由 Supabase Auth 的 SMTP 发出，Railway 上的 RESEND 变量只是镜像，改它不影响发信。邮件回跳要显式传可信 Origin。
- 远端验收登录前，先确认匿名访问 `/api/auth/session` 返回 401。开发环境的免登录会让验收看起来一切正常。
- Railway 域名解析对了不代表证书已经签好。Web 发布细节见 `docs/web-h5-release.md`。

# Backend：坑与边界

只记代码里看不出、照直觉写会出错的地方。一轮生成的顺序和硬约束看 `docs/ARCHITECTURE.md` §4.3，取消、收费、支付这些业务规则看 `docs/architecture/`。

## 请求与生成

- 路由里的 `try/catch` 只包住业务校验那一句。包太宽会把数据库 5xx 吞成 409，用户看到的是"不能操作"，其实重试就好。
- 只有能证明是当前请求发起的取消，才按"用户中断"处理；看到 abort 就当中断会吞掉真实错误。
- 一轮只用一个 `charge_id`，首发和兜底竞争时只有赢家结算。
- 思考内容不进正文，也不进后续 prompt。
- 共享的在途请求，每个等待者各自绑定自己的身份。

## 钱

- 结算结果未知时（图片、视频、支付），先按原来的键回读，不重扣、不重发上游，也不丢掉已经做好的成果。只有明确没扣的才清理。
- 上游成本拿不到就留 `NULL`，不填 0，否则看板会把未知当成免费。

## 模型供应商

- 接入和排障见 `docs/relay-providers.md`。中转平台的推理 Key 和管理凭证是两套；平台额度不是真实美元。
- 目录里的 `supported_parameters` 按模型给，不分供应商。严格的供应商收到多余字段会直接 400。
- 配置里缺了某个供应商的 key，要按默认处理，不能让其他供应商一起读失败。
- 手动检测供应商会走真实告警，测试前想清楚会不会打扰人。

## 视频

- `readyToStream` 只表示能播，不表示各档清晰度都转完了。停任务时不提前清租约，否则另一个进程会接着跑。
- 播放签名变量沿用 `DRAMA_STREAM*` 旧名。操作见 `docs/video-plaza-stream.md`。

## 日志与告警

- HTTP 200、函数正常返回、`payload.ok=false` 都可能是业务失败，日志要记业务结果。
- 业务 ID 只进 Railway 日志，不进 Sentry、指标和告警标签。上游错误对象可能带正文，不直接写原始 message。
- 后台任务用 `runObservedJob` 时，把处理结果的回调也包进去，否则回调里的错误没有上下文。
- 告警规则只在 `src/platform/observability/alert-rules.json`，运行说明见 `docs/backend-observability-runtime.md`。

## 部署

- 新增环境变量要同步 Railway、`.railway/railway.ts` 的 preserve 和环境示例，漏了 preserve 会在下次应用配置时被清掉。
- Web 登录、发信、域名见 `docs/architecture/web.md`。

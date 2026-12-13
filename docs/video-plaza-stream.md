# 广场视频 Cloudflare Stream 切换

## 视频提示词5000字

2026-11-18本地候选，尚未执行远端迁移/发布。生产只读catalog确认消息content为1–2000，而视频输入/API原来无上限，导致长提示词在消息插入时返回400并被包装为500；未进入任务预扣或模型。新请求通过 `VIDEO_PLAZA_PROMPT_MAX_CHARS=5000` 统一输入和API，图片入口继续2000。完整提示词保存到消息/任务后原样调用模型，超过5000在写入前拒绝；历史快照保持原样，不静默截断。上游自己的限制可能独立拒绝。

迁移 `20261118_media_plaza_message_prompt_5000.sql` 只放宽现有content CHECK至1–5000；没有新表/列、内容改写或权限/计费变更。共享存储容量扩大，图片产品上限仍由原有API/input守住。只接受已知2000或目标5000的validated CHECK，未知shape拒绝，目标重放为空操作。事务内5秒锁/30秒语句期限，ACCESS EXCLUSIVE锁覆盖短暂替换与VALIDATE；各环境须确认锁/容量，失败回滚。

发布经 `.github/workflows/db-migrate.yml`，单文件TEST→同名tests/postflight→独立审核production同文件→Backend/Frontend。不能提前部署新消费者，也不重投失败任务或自动发起付费生成。执行结果未知先对账catalog/claim/ledger，不盲force_rerun。

回滚应用时保留5000存储CHECK；已保存长消息后不能直接收紧2000，更不能删除/截断历史内容。需要收紧时另审数据处理。复验：`node scripts/test-video-prompt-5000.mjs <本地PGlite入口>`，既有shared/image/video route与@image场景、全仓typecheck和frontend build。5000字真实生成与Android/iOS键盘/P95仍须发布后独立验证。

## 视频消费明细与R2V报价修复（2026-11-18本地候选）

视频提交时已预扣，成功后不再扣第二次。消费接口补读已有 `media_plaza_video_reserve` 和 `media_plaza_video_refund` 流水，分别显示“视频消费/已预扣”和“视频退款/已原路退回”；同一任务的扣费与退回使用不同记录ID，按流水原时间排序，不合并抵消。沿用正金额绝对值契约，通过既有退款标记显示 `+`，扣费显示 `-`；通用/专项变化来自账本delta，不推算余额。既有语音/图片各100条范围保留，媒体读取并行且各有5秒期限；任一读取失败返回错误，不展示无提示的部分明细。

R2V模型没有参考图时也按 `r2v` 报价；Backend仍以配置 `price_matrix[duration|resolution|audio]` 生成权威报价，不由封面或Frontend估算价格。原逻辑错误回落 `t2v` 导致仅R2V模型400并显示 `--`。生成优先沿用手动图，无手动图时使用所选重生成视频的封面、来源作品封面或当前会话最近成功产物，按此顺序解析；没有任何封面则要求上传，不使用其他会话/全站图片。可选模型未选择参考生成时保持原来的文生视频行为。

默认封面只在点击生成后读取，经已有React Query/API取得授权作品，HTTPS下载限10秒/20MiB，禁止重定向和携带站点凭据，再复用现有参考图校验/上传，获得明确reference_artifact_id后才提交生成。手动上传正在处理/失败时不悄悄换图；切页、移除或更换参考图使迟到准备失效。缺封面、过期链接、读取/上传失败时保留草稿且不创建付费任务，错误不带签名URL。会话响应只增加可选nullable `source_work_id`，来自既有列，无迁移；旧响应缺该字段时仍可用当前会话产物或手动图。

本修复无迁移、补扣、退款调用或历史回填，发布读取器后历史视频流水自然可见。协调发布Backend响应/消费读取与Frontend展示/默认封面消费，先Backend提供可选来源字段，再Frontend；旧页面需刷新才能获得新展示。回滚读取/渲染不改账务。用户免本地UI测试，已准备现有 `spending-video` / `@wallet-spending` 固定场景供后续重复验收，但本轮不声称浏览器/真机通过。生产生效及双端P95待发布后验证。

## 已有部署记录

2026-11-18生产初始化完成：用户上线兼容视频读取器后，10批4987条种子已通过Database Migration串行导入并记账；4987产物/已发布作品、缺Stream链接0，图片8047条不变。最终生产Railway为4a2f1d06、health200。详情和批次审计见[生产上线清单](archive/video-plaza-production-release.md)，不要重跑已完成种子或基础迁移。

生产只读核验、4987条初始数据与两份已生成/隔离验证的兼容SQL见[2026-11-18生产上线清单](archive/video-plaza-production-release.md)。生产缺视频基础结构，旧基础/配置迁移与现行契约冲突；新base/config尚未远端执行，不能直接套用TEST切换顺序。

2026-11-17 TEST 实况：13条资产映射已由 Database Migration 执行并记账；`pr-566` 部署 SHA `73056646`，补齐签名/管理配置后，12个已发布视频的详情、刷新取址、封面、主/子清单与实际分片通过 HTTPS 验证（3–5档）。生产未在本任务操作。范围是未来新生成视频与指定 TEST 的现有13条；不保留广场旧MP4播放兼容，封面及业务数据保留在Supabase。

## 配置

后端复用短剧 `DRAMA_STREAM_HOST`、`DRAMA_STREAM_KEY_ID`、`DRAMA_STREAM_PRIVATE_KEY`，不依赖短剧A/B开关或片单。私钥接受完整PEM或Base64 PEM；`.env` 多行PEM必须正确引用，不能只解析出首行。上传读取 `CLOUDFLARE_ACCOUNT_ID` 与 `CLOUDFLARE_API_TOKEN`；现有 `VIDEO_STREAM_API_TOKEN` 作为管理Token别名继续使用。不需要 `VIDEO_STREAM_CONFIG` 或 `VIDEO_STREAM_PRIVATE_KEY`。

账户必须与短剧播放host及签名密钥相符，Token需Stream读写权限。账户ID不能由customer主机名推测。OAuth仅供Codex连接，不能替代服务端Token。变量只存后端受保护环境，不提交`.env`。播放本地签名不需要管理Token；新生成受理需要完整管理配置。默认交付期限20分钟。

本地 `.env` 不会自动进入 Railway。每个预览 Backend 都必须有上述三项 DRAMA_STREAM 与两项管理配置；缺少签名时 feed 封面仍可显示，但作品详情会在签发播放地址时返回 `IMAGE_PLAZA_UNAVAILABLE`/503。验证清单时使用正常浏览器 User-Agent；诊断客户端受到 Cloudflare 拒绝不能直接推断浏览器播放失败，须对比同一签名和实际分片。

## 视频预扣守卫修复（TEST 已生效，账本待对账）

11-11 的专项优先钱包迁移重建 `apply_wallet_debit` 时恢复了早期 chat/image 类型列表，遗漏10-27已加入的视频预扣类型。TEST 目录确认 ledger CHECK 允许视频类型，当前 helper 却拒绝；提交日志在 `video-repository.ts:213` 出现 P0001，尚未进入模型调用。

新增 `20261117_media_plaza_video_wallet_entry_guard.sql` 只对当前 helper 的唯一已知守卫补回 `media_plaza_video_reserve`，完整保留现行分账、幂等、权限与函数 OID；未知形状拒绝，已修复重放为空操作。匹配的 TEST postflight 只读核验类型、专项优先及权限。隔离 PostgreSQL/WASM 已验证真实 reserve/refund、重复调用、余额不足与原策略不变。用户报告已执行后，14:56Z TEST 只读目录确认视频类型、专项优先、固定 search_path 与权限均符合；仓库迁移账本无该文件记录，执行来源须单独对账，不盲重跑旧视频/钱包迁移或修改历史流水。

14:53:47、14:53:58、14:54:12Z 同一会话的三个新任务已越过预扣并进入 Venice queue，均被上游402拒绝；任务 API 为 failed / video_provider_http_402，无视频产物，尚未进入 Cloudflare 上传。Venice 官方视频文档将 queue 402 定义为余额不足；需由运营者核对 pr-566 当前 VENICE_API_KEY 的供应商余额/支出额度，补足后再由用户重试。未替换模型密钥、未发起额外付费生成。

## 数据和交付

`video_artifacts` 是E产物：稳定 `stream_uid`、`playback_url`，保留封面、尺寸、时长、来源和业务主键；不持久化临时观看JWT。`video_delivery_jobs` 是J任务：唯一attempt、独立租约token、上传会话和源SHA-256、退避与deadline。未知结果隔离保留，已发布/已补偿任务7天后有限清理。费用继续由既有billing RPC负责。

模型完成后原子入交付队列。每轮只上传一个5MiB TUS块，HEAD恢复偏移；不暂存Supabase视频、不再整段FFmpeg转码。Stream全档就绪并核验清单/分片后取封面写Supabase，短事务发布。发布未知不能退款或删除；明确失败与退款同事务，过期租约/已退款不得迟到发布。Cloudflare创建响应丢失不能盲目重建。

TUS 201必须取`stream-media-id`，不从URL猜UID。真实API当前返回`upload.cloudflarestream.com`；旧示例使用`upload.videodelivery.net`。仅允许这两个HTTPS上传主机；上传能力不携带管理Token。429尊重有界Retry-After。上传回执、能力URL和备份只保存在Git仓库之外。

## API和消费端

- 产物/视频作品返回 `playback:{format:'hls',play_url,expires_at,inline_manifest?}`；视频作品公开 `artifact_id`，种子不需要attempt。
- `GET /api/image-plaza/video-artifacts/:artifactId/playback`：本人生成产物或仍发布的作品，响应private/no-store。
- `GET /api/image-plaza/video-artifacts/:artifactId/download`：独立MP4副本的processing/ready/failed状态；只对下载签名加downloadable，不把HLS当下载文件。
- `POST /api/image-plaza/playback-observations`：严格、2KiB、限流，重新鉴权/检查产物访问权；只接收首帧、seek、stall和固定结果/耗时，不接受身份、URL和错误正文。

工作室/详情共用HLS装载和一次有限刷新，保留位置及播放状态。hls.js低档起播后ABR；支持MMS的Apple设备使用完整ABR，旧Apple原生HLS由引擎选择起始档。列表只显示封面。切源、离页、后台与迟到回调隔离。真实Android/iOS首帧及P95需独立观测，不由单测推断。

## TEST操作顺序

目标固定`zoqelpfhurwehlvypryl`，13条（10种子+3生成），集合变化立即停止。先停止TEST视频受理及worker，确认账户/配额。以下命令必须在已指定TEST的环境运行，directory为仓库外的独立恢复目录，confirm-account使用核验后的同一账户ID：

```sh
pnpm --filter @miniapp/backend video-plaza:stream-migrate --phase preflight --directory <恢复目录>
pnpm --filter @miniapp/backend video-plaza:stream-migrate --phase upload --directory <恢复目录> --confirm-account <账户ID>
pnpm --filter @miniapp/backend video-plaza:stream-migrate --phase verify --directory <恢复目录> --confirm-account <账户ID>
pnpm --filter @miniapp/backend video-plaza:stream-migrate --phase sql --directory <恢复目录> --confirm-account <账户ID>
```

每一步单独检查结果；verify可能返回部分仍处理中的计数，未13/13 verified时sql拒绝生成。创建结果未知时按精确资产标记对账，不能删checkpoint重跑。所有请求启用TLS证书校验。

数据库只通过GitHub Actions **Database Migration**、`environment=test`逐文件执行，不能由工具直接改业务表：

1. `20261117_media_plaza_stream_delivery.sql`：扩展产物列、交付队列及fenced RPC。
2. 已核验后生成的`20261117_media_plaza_stream_test_assets.sql`：恰好13行CAS原子切换；workflow同时校验TEST身份。
3. 发布Stream Backend/Frontend，核验13条取址/权限/历史/分享及一次新生成。
4. `20261117_media_plaza_stream_contract.sql`：全量非空、旧worker退出后删除旧storage_path及旧seed导入函数。
5. 应用验收完成后才运行cleanup，加`--confirm-app-verified 13/13`；只清理原13个Supabase MP4，不删封面。独立本地源文件和SHA-256保留。

不要按文件名字典序执行以上迁移。源文件清理前可恢复映射；清理后恢复先从独立备份还原对象，不能声称删除可无条件撤销。停止/恢复优先保留事实并forward-fix，不回退到MP4 writer。旧`seed-upload`、`seed-sql`入口拒绝继续写Supabase视频。

## 日志和验证

业务模块统一image，可信user/conversation/attempt/artifact/work关联request/trace；新增upload/encode/publish/playback/download/cleanup/migration场景及中文词表。原始错误用`{err}`，安全出口不输出签名URL、Token、私钥、提示词或响应正文。新增规则默认关闭，通知失败不影响业务。

已有shared、Backend/Frontend测试与全消费者typecheck必须通过；真实Pino JSON验证白名单与身份。`node scripts/test-video-stream-delivery.mjs <本地PGlite模块路径>` 验证真实SQL扩展/收缩、幂等、租约、退款、ACL和未知状态；单连接WASM不代替TEST多连接锁竞争。用户本轮明确不需要本地UI测试，未完成的UI/真机验证不能写成通过。

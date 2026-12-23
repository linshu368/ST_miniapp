# 2026 年终回顾 · 技术设计

## 1. 复用调研

| 检索对象              | 位置                                                     | 结论                                               |
| --------------------- | -------------------------------------------------------- | -------------------------------------------------- |
| 进场摘要接口          | `backend/src/routes/notifications.ts` entry-digest       | 复用：响应加可选字段 `year_review`，不新增进场请求 |
| 一次打开一个弹窗位    | `frontend/src/lib/growth/prompt-visit.ts`                | 复用 `claimPromptSlot()`                           |
| 看过标记              | `UserMarksRepository` / `features.user_marks`            | 复用，key `year_review_2026.shown`                 |
| 托管配置              | `fetchRuntimeConfigEntry` + `defineManagedConfig`        | 复用，新 key `year_review_config`                  |
| 后台任务              | `features/bio-link/daily-scan-job.ts`                    | 照同一写法，新建 build job                         |
| Telegram 返回键、竖滑 | `useTelegramBackButton`、`suspendTelegramVerticalSwipes` | 复用                                               |

## 2. 数据

`features.year_review_snapshots`：域 features × 性质 D（可由对话重算），唯一写入者 `backend/src/features/year-review/repository.ts`，活动结束后可整表删除。产品路径只读这一张表的一行。

现算不可行：聊得最多的账号冷读约 12,000 轮要 14 秒（12-23 生产只读实测），所以由后台任务在截止 4 小时后（北京时间凌晨 4 点）才开始逐人算：零点是全天聊得最多的时段（近 7 天均值每小时 387 轮，4～7 点只有 104～156 轮）。一次一人、算完歇三倍时间（约 1,079 人、每人约 0.5 秒，全程约一小时），每人独立超时，失败只记日志；整批失败或没人要算时隔 10 分钟再看；以 `cutoff_at` 判断是否算过，改截止时间会自动重算。upsert 幂等，多实例重复计算无害。

排除：已删会话、试聊会话、续章带来的隐藏种子会话（别人的进度）、非成功轮次。同一轮重新生成只算一轮。

## 3. 接口

- `GET /api/notifications/entry-digest`：并行多一次按主键的读取，400ms 独立降级，失败时不带 `year_review`，不影响公告。
- `POST /api/year-review/event`：`shown | entered | finished`。`shown` 写看过标记，其余只记日志。

## 4. 素材

视频、音乐、字体和清单放 Supabase Storage 公开桶 `year-review`，文件名带内容哈希、长缓存。素材对所有人一样，不含个人信息。清单地址在托管配置里，换素材不用发版。前端下载后存 Cache Storage，按清单清理旧文件。

## 5. 前端

- `lib/year-review/`：下载缓存、音乐时间线、片头、收尾、播放控制，不依赖 React。
- `components/year-review/`：宿主（决定何时下载、何时浮现）、全屏播放器、「我的」入口。
- 宿主与播放器都按需加载，未命中资格的用户只多一个字段判断。

## 6. 可靠性

- 不影响正常使用（用户 12-23 明确要求）：后台只在 `/characters`、`/chats`、`/novels`、`/profile` 停留 5 秒后才下；进聊天、看小说、创作或切后台立刻中断，已下的段留着接着来。切成 0.5 MB 小段，下一段歇同样久；一段超过 4 秒算网慢，每分钟最多一段。省流量模式不下。
- 下载：人点开等着看时三路、不歇，关掉就还回去；断了有限重试（6 次、退避到 8 秒）、20 秒没数据算断、校验字节数，放弃后等下次打开。不占业务请求并发。
- 本机缓存被系统清掉（空间不足、无痕模式）：播放器自动补下到内存。12-23 用 macOS WKWebView 持久仓库实测，换页和重开程序后缓存都在。
- 只有打开 App 那一刻素材已经齐了才浮现（最多等 6 秒避开输入和弹窗）；这次才下完的等下次打开，不在用到一半时跳出来。
- 停止条件：入场页或摘要 P95 超出验收线，把 `year_review_config.enabled` 关掉即可，不用发版。
- 拒绝的过度设计：Service Worker、分片下载、多码率、通用活动框架。

## 7. 发布顺序

TEST 迁移（12-23 已执行，PR #1775）→ 部署后端/前端（配置缺失即关闭）→ 上传素材 → 发布配置（TEST 用自己的时间窗）→ 真机验收 → 生产同样顺序。生产的时间窗写死在配置里，到点自动开放。
回滚：关配置；表与桶保留无害。

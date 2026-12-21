# 技术设计：客服消息代理接口延迟飙升治理

## 1. 复用调研

| 现有能力                                  | 位置                                             | 决策           | 理由                                                                                                                       |
| ----------------------------------------- | ------------------------------------------------ | -------------- | -------------------------------------------------------------------------------------------------------------------------- |
| `support.proxy.completed` / `failed` 日志 | `packages/backend/src/routes/support.ts:139-160` | **复用并增强** | 已输出 `identityMs`、`upstreamMs`、`totalMs` 与 `operation`，只需补充 `hasImage` 与 `bodyBytesBucket` 区分纯文本 vs 带图。 |
| `callCsService` / `clientFetch`           | `packages/backend/src/lib/cs-service.ts`         | **复用**       | 统一走 `platform/observability/fetch.ts` 自动带 trace/耗时埋点与 `AbortSignal.timeout`。                                   |
| `getOrCreateDbUser`                       | `packages/backend/src/lib/user.ts`               | **复用并核查** | `12-17` 已迁直连 Postgres，需通过 `identityMs` 确认非慢点。                                                                |

## 2. 方案设计

1. **先取证拆因（不盲改）**：
   - 拉取近 48h `support.proxy.completed` / `failed` pino 日志，按 `operation`（`messages.read` / `messages.send` / `unread` / `conversation`）分别统计 `identityMs`、`upstreamMs`、`totalMs` P50/P95 与 `TimeoutError` 次数。
   - 核对是否由 `POST /api/support/messages`（带 base64 图片、`20s` 超时）拉高了整体路由 P95，还是 `GET /api/support/messages` 受 `ST_cs_platform` Vercel 冷启/DB 拖累。
2. **本仓库侧最小充分优化**：
   - 在 `support.ts` 日志补充 `hasImage`（boolean）与 `payloadSizeBucket`（`<4KB` / `4–64KB` / `>64KB`），不记录文本或图片内容。
   - 仅对安全幂等的 `GET /api/support/messages` 与 `GET /api/support/unread` 评估短超时（如 `4s`）+ 最多 1 次退避重试（仅 `TimeoutError`/502/503/504）；`POST` 带 `client_msg_id` 幂等键若重试需先确认 `ST_cs_platform` 去重行为。
   - 对 `GET /api/support/messages` 超时或上游 5xx 返回明确可重试 503 文案，避免无限挂起阻塞前端并发槽。
3. **跨仓库协作（若上游 `upstreamMs` 为主因）**：
   - 向 `ST_cs_platform` 输出定位结论（Vercel 冷启、图片转存耗时或查消息 SQL），同步跟踪。
4. **前端排队配合（可选跟进）**：
   - 检查 `useSupportUnreadQuery`（`/profile` 入口）是否需要与 `payment`/`vip` 一同调整队列优先级，避免客服红点阻塞或被阻塞。

## 3. 可靠性、演进与回滚

- **超限/失败路径**：上游 `503`/`TimeoutError` 明确返回 `SERVICE_UNAVAILABLE` 并保留 `{ err }` 日志；`POST` 发消息不盲目重试以免重复写入。
- **兼容性**：零 API 契约与 DB 变更，可独立 PR 发布与回滚。

# 任务分解：三端首屏队列、/chats N+1、CORS 预检与连接池并发治理

- [x] **T1 (Wave 0)**：稳定 `useChatVoice`（`load`/`generate`）、`useConversationTurn`（`runTurn` 改 `messagesRef`）与 `ChatPageFooter`，验证流式输出期间历史 `ChatMessageBubble` `React.memo` 0 击穿。
- [x] **T2 (Wave 0)**：修复 `ProductAuthGate` `/chats` 冷启预热对齐 `groups`/`pages` queryKey，并将 `GET /api/auth/session` 标为 `critical`。
- [x] **T3 (`/chats` N+1 契约与后端)**：`packages/shared/src/api/conversations.ts` 为 `ChatSession` 增加可选 `character_name`/`character_avatar_url`；迁移 `ChatFolderRepository`、`ChatSessionRepository.listSessions`、`getStoryName` 至直连 `db.ts` 并批量内联角色摘要（兼容 `character_version_id`）。
- [x] **T4 (`/chats` N+1 前端)**：更新 `use-session-character.ts` 优先消费行内摘要，消除冷启 `/chats` 并发 20 次 `GET /api/characters/:id` 与 4xx/abort 风暴。
- [x] **T5 (三端并发池保护)**：为 `product-auth/repository.ts` (`readProductSession`) 与 `platform/runtime-config.ts` 增加 10s 短 TTL 有界缓存 + single-flight，并在登出/配置更新路径同步清理缓存。
- [x] **T6 (前端队列、冗余请求与 CORS 预检)**：按端配置 `request-concurrency.ts` 并发帽（Web/Android 6/4、TG 4/3），重排 `critical`（含 `POST /api/wallet/checkin`）/ `background`（含 `voice`/`bio-link`/`character-social`）优先级；修复 `character-social.ts` 渐进渲染重复拉取前缀 ID（14,721 次/48h）；调整 `voice/config` `staleTime: 30s`、`client-policy` `staleTime: 5m`、`growth/prompts` 超时 8s；扩充 `useRouteQueryIsolation`；对公开 GET 与无 `X-Init-Data` 简单 GET 去掉多余非安全请求头减少 `OPTIONS` 预检。
- [x] **T7 (`/chats` LOAF、`/novels` 与 Android 适配)**：`ConversationRow` 加 `React.memo` 并轻量化每行交互 hook 压降 `/chats` 1.63s LOAF；为 `/novels` 与阅读页补齐 `usePageReady`/`markCriticalSettled`；修复 Android APK `mobilePlatformGroup` 与静默窗识别，Android `backgroundRoutePrefetchLimit` 调为 `2` 预取 `/profile`，Android 构建剥离 `/growth-api/sdk.js` 并修正 `android-shell.ts` 预热时机。
- [x] **T8 (全量验证)**：运行 shared/backend/frontend/admin typecheck、单测、双端构建、`lint:backend-logging`、`lint:complexity` 与 `ui-tests` 回归。

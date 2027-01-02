# 执行计划：三端首屏队列、/chats N+1、CORS 预检与连接池并发治理

## 1. 分阶段实施

### Phase 1：Wave 0 止血修复

1. 修复 `packages/frontend/src/hooks/use-chat-voice.ts`（`load`/`generate` 用 `useCallback` + ref 稳定）。
2. 修复 `packages/frontend/src/hooks/use-conversation-turn.ts`（`runTurn` 改用 `messagesRef` 移除 `messages` 依赖）。
3. 修复 `packages/frontend/src/components/chat/chat-page-footer.tsx`（消除内联 `onGenerate` 闭包）。
4. 修复 `packages/frontend/src/components/auth/product-auth-gate.tsx` 中 `/chats` 预热对齐 `groups`/`pages` queryKey，并在 `packages/frontend/src/lib/api/client.ts` 将 `GET /api/auth/session` 标为 `critical`。

### Phase 2：共享契约 + 后端直连与 `/chats` N+1 消除 + 连接池保护

1. 更新 `packages/shared/src/api/conversations.ts`：`ChatSession` 新增可选 `character_name?: string | null`、`character_avatar_url?: string | null`。
2. 迁移 `ChatFolderRepository.ts`（`listGroups`、`summary`）、`ChatSessionRepository.ts`（`listSessions`）与 `MiniappUserSettingsRepository.ts`（`getStoryName`）至直连 `db.ts`。
3. 在 `conversation-folders.ts` 与 `conversation-sessions.ts` 批量联查角色摘要（含 `character_version_id` 对应版本）并复用 `resolvePublicCreatorCoverUrls` 填充 `character_name`/`character_avatar_url`。
4. 更新 `packages/frontend/src/components/conversations/use-session-character.ts` 优先消费行内摘要，屏蔽冷启 20× N+1。
5. 为 `packages/backend/src/features/product-auth/repository.ts`（`readProductSession`）与 `packages/backend/src/platform/runtime-config.ts` 增加 10s 短 TTL 有界缓存与 single-flight，并在登出/配置更新路径同步失效。

### Phase 3：三端并发队列、CORS 简单 GET 瘦身、`/novels` 就绪与 Android 适配

1. 更新 `packages/frontend/src/lib/api/request-concurrency.ts`（按端设置 `maxInFlight` / `nonCriticalLimit`）与 `client.ts`（重排 `critical`/`background` 优先级、对公开 GET 与无 `X-Init-Data` 简单 GET 去掉多余非安全请求头、核对后端日志/surface 兜底）。
2. 调整 `client-policy.ts`（`staleTime: 300_000`）、`growth-prompts.ts`（`timeoutMs: 8_000`）、`route-query-isolation.ts`（扩充离页取消）。
3. 为 `/novels` 与阅读页接入 `usePageReady` / `markCriticalSettled()`。
4. 修复 `mobile-performance.ts` / `navigation-quiet-window.ts` 的 Android APK 平台检测，将 Android `backgroundRoutePrefetchLimit` 调为 `2`；在 `vite.web.config.ts` 的 Android 模式剥离 `/growth-api/sdk.js` 并调整 `android-shell.ts` 冷启预热时机。

## 2. 验证清单（覆盖失败路径与跨端消费者）

```bash
pnpm --filter @miniapp/shared test
pnpm --filter @miniapp/backend typecheck
pnpm --filter @miniapp/backend test
pnpm lint:backend-logging
pnpm --filter @miniapp/frontend typecheck
pnpm --filter @miniapp/frontend test
pnpm --filter @miniapp/frontend build
pnpm --filter @miniapp/frontend build:web
pnpm --filter @miniapp/admin typecheck
pnpm lint:complexity
pnpm test:ui --grep "@chat|@navigation|@web-auth"
```

- **失败与边界路径必查**：
  1. 角色已删除/无权限的历史会话在 `/chats` 列表返回 `character_name: null` 不触发 500，也不发 `GET /api/characters/:id` 4xx。
  2. Web/Android 登出后立刻再调 `GET /api/auth/session` 返回 `null`/401（缓存即时失效，不串号）。
  3. 公开 GET（`/api/client-policy`、`/api/characters`）与 Web Cookie GET 在浏览器 DevTools Network 中不发 `OPTIONS` 预检，且响应仍带 `X-Request-Id` / `X-Trace-Id`。
  4. 长会话流式输出时 React Profiler 确认历史 `ChatMessageBubble` 渲染次数为 `0`。
  5. `/novels` 与 `/novels/:id/read` 打开后正常触发 `st_page_navigation` / `ready`，不再 4 秒报 `st_page_stall`。

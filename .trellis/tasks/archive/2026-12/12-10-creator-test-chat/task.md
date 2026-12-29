# Task Breakdown

## Status Legend

- Todo: not started
- Doing: currently in progress
- Done: completed and verified
- Blocked: waiting on external input
- Skipped: intentionally skipped with a recorded reason

## Tasks

| ID  | Status | Task                                                                                                                                              | Files / Scope                                                                  | Depends On | Verification                                    |
| --- | ------ | ------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------ | ---------- | ----------------------------------------------- |
| T1  | Done   | 迁移：creator_test 列、快照旁表、open RPC、读卡/绑版本/列表/分叉/实验视图改造 + 回滚 + 迁移测试 + registry                                        | packages/shared/migrations, docs/db/registry.yaml                              | -          | lint:db-contract；TEST 执行迁移测试             |
| T2  | Done   | 共享契约：ChatSession.creator_test、试聊接口与轮次参数、错误码、8 轮常量                                                                          | packages/shared/src/api                                                        | -          | shared test；全消费者 typecheck                 |
| T3  | Done   | 后端试聊入口：POST test-session（校验、creatorRuntime、RPC）                                                                                      | packages/backend/src/features/creator-test, routes                             | T1,T2      | backend typecheck/test                          |
| T4  | Done   | 生成链路：轮数上限、偏好覆盖、无人设/补充设定、resolveCreatorTestModel、关记忆、settle 跳过轮数与邀请奖励                                         | features/conversations, features/generation, routes/conversation-generation.ts | T2         | backend test；TEST 真实出字                     |
| T5  | Done   | 状态栏：忽略玩家模板、立即更新免费                                                                                                                | features/status-bar                                                            | T2         | backend test；TEST 立即更新余额不变             |
| T6  | Done   | 汇总读者排除试聊：会话列表、热度、深度体验、实验计数、畅聊用量                                                                                    | repositories, features/lobby, features/free-zone                               | T1         | backend test；TEST /chats 不含试聊              |
| T7  | Done   | 前端编辑页「编辑｜试聊」                                                                                                                          | components/creation                                                            | T2         | frontend typecheck/test                         |
| T8  | Done   | 前端试聊页：路由、试聊模式、顶栏、隐藏项、自定义数据源、畅聊面板、改设定提示、满 8 轮、延迟提交删除/清空                                          | app/chat/[characterId]/test, hooks, components/chat                            | T2,T3      | frontend typecheck/test/build；人工走查         |
| T9  | Done   | 联调与发布：TEST 全流程、生产迁移→后端→前端、上线核对                                                                                             | -                                                                              | T1–T8      | implement.md P4 清单                            |
| T10 | Done   | 新卡点试聊不用先保存：后台存一份不发布草稿直接进试聊；我的创作封面角加「试聊」                                                                    | components/creator-test, components/creation                                   | T7         | ui-tests @creator-test；#1527/#1529             |
| T11 | Done   | 试聊页「改设定」抽屉（甲）：改背景/预设/开场白（就是编辑页那份本机草稿），每轮前同步快照，重写上一条+上一版对比，改了未用上提示，改开场白从头再聊 | components/creator-test, stores/creator-assistant-context-store                | T8,T10     | ui-tests @creator-test 8/8；@creator/@chat 回归 |

## Execution Log

- 2026-12-10 规划完成（prd/design/implement），用户确认范围：只开畅聊、8 轮、无工具箱、自定义单独一份、新卡先保存、两端都开。
- 2026-12-10 后端+迁移完成（cb0fc161）：本地 PG17 跑迁移 + 迁移测试 + 额外核对（试聊不绑版本、普通会话照常绑、生成中从头再聊报 55006、列表/文件夹计数排除试聊、重跑被预检挡住）；backend 全量测试通过。
- 2026-12-10 前端完成：编辑页「编辑｜试聊」（新卡先保存、缺开场白/背景先补并定位、进试聊前草稿落盘）；/chat/[id]/test 试聊页（只列畅聊引擎、x/8、满 8 轮卡片、改了X横幅、清空/删一轮 4 秒可撤销、自定义本机一份带「仅试聊/恢复成平时的」、状态栏「试聊免费」）。frontend typecheck/test(1117)/build、web build、pnpm -r typecheck、lint:complexity 通过。人工走查放到 TEST 联调。
- 2026-12-10 TEST 联调（dev 78506361 部署到 Railway development）：脚本核对 13/13 通过——缺开场白被拒、打开/接着聊复用同一段、开场白用最新快照、不进对话列表、不能分支、普通会话带 creator_test 被拒、立即更新免费、全程不扣星尘、从头再聊换新段且旧段 404；普通聊天出字、进列表不受影响。TEST 没配畅聊（无 free_zone_config），试聊发消息按设计返回 503 creator_test_unavailable、不退到付费，真实出字只能在生产核对。无头浏览器走查编辑页→试聊页、说明气泡、「自定义 · 仅试聊」，发现无工具箱时输入框左侧空 46px → #1502 修。
- 2026-12-10 生产发布：迁移 20261210_creator_test_chat.sql 15:54 执行（Database Migration run 48499581871）→ 发布 PR #1503（最新 main + #1498 + #1502）16:00 合入 → 后端、TG 前端、网页版均部署成功。线上核对：后端试聊接口未登录 401（未知路由 404）；TG 与网页版线上包都含试聊页与文案；发布后 20 分钟错误日志只有 1 次 Surplus 首字超时（正常水平）；生产畅聊配置开启且有候选模型。待办：生产上作者真实试聊出字核对。
- 2026-12-10 晚 用户实测纠正：新卡「先保存到我的空间」= 保存+发布并跳回列表，我的空间点封面是正式聊天，作者没法边改边试。T10：新卡点试聊只 create 一份不发布草稿（按 draftId 幂等，本机草稿挪到 `:edit:` 键带 serverRevision/基线）→直接进试聊；我的创作封面右上角「试聊」。#1527 → dev，发布 #1529 21:34 合入 main（附 #1507 验收），TG 前端 21:36、网页版 21:35 部署成功，#1530 同步回 dev。
- 2026-12-10 晚 用户要求「边改边聊、所见即所得」，交互稿 labs/creator-test-chat/角色试聊-边改边聊-v4.html 用户选甲（抽屉）。T11：试聊页读写编辑页同一份本机草稿（use-creator-test-draft）；发送/重写/点选项前 sync（有改动才 open restart=false，删空必填项则提示不发）；开场白已随第一轮落库，改了只能从头再聊（undo.clear 可撤销）；重写前若设定有改动，旧回复记为「上一版」（只在本机内存，发新一轮即清）；抽屉顶替输入框占下半屏、对话区贴底露出上一条回复，打开时收起写卡助手浮标。

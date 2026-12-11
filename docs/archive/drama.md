# 短剧下线归档（2026-12-11）

短剧自 2026-11-24 起在生产关闭：前端 `/dramas` 只显示「好戏筹备中」占位，后端短剧路由不注册（`/api/dramas` 返回 404）。2026-12-11 删除整套短剧代码，近期不打算恢复。

## 归档位置

- Git tag：`archive/drama-2026-12-11`（指向删除前的 dev `0199e2c6`，已推送到 origin）。
- 查看归档时的完整代码：`git show archive/drama-2026-12-11:<路径>`，或 `git worktree add ../drama-archive archive/drama-2026-12-11`。

## 删掉了什么

| 位置      | 内容                                                                                                                                                                                                                                                  |
| --------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| frontend  | `components/drama/*`（占位页 `drama-coming-soon.tsx` 除外）、短剧问卷弹窗、`lib/api/drama*`、`lib/drama-*`、`lib/perf/drama-*`、`stores/drama-library-store.ts`、`hooks/use-drama-playback-warmup.ts`，以及 layout、性能看板、Faro 白名单里的短剧部分 |
| backend   | `features/drama/`、`features/drama-survey/`、`routes/drama*.ts`、`routes/telemetry.ts`（只有短剧计时一个端点）、`scripts/*drama*`，`runtime-config.ts` 的短剧开关/CDN/实验配置，日志安全层的短剧专用通道                                              |
| shared    | `api/drama.ts`、`api/drama-timing.ts`、`api/drama-timing-hls.ts`、`api/drama-survey.ts`                                                                                                                                                               |
| ui-tests  | `tests/drama.spec.ts`、`tests/mujian.spec.ts`、`playwright.mujian.config.ts`、短剧 fixture 数据与接口                                                                                                                                                 |
| 文档/运维 | `docs/drama-*.md`、`docs/grafana/drama-playback-runbook.md`、`docs/grafana/st-engineering-drama.json`、`ops/drama-*`、`scripts/drama-stream-cohort.mjs`、`scripts/ios-drama-sampler/`、两份短剧 spec                                                  |

## 保留了什么

- 占位路由：`/dramas`（占位页）、`/dramas/[id]` 与 `/watch`（重定向到占位页）；客户端策略里的 `dramas` 路由和 `drama.entry` 功能 ID。
- 影像广场视频沿用的两块：前端 `lib/hls-media-source.ts` + `lib/hls-inline-manifest-loader.ts`（内联主清单的 hls.js 装载），后端 `features/image-plaza/stream-manifest-cache.ts`（原 `DramaStreamManifestCache`）与 `getStreamSigningConfig()`（原 `getDramaStreamSigningConfig`）。签名仍读 `DRAMA_STREAM_HOST/KEY_ID/PRIVATE_KEY`，变量名没改。
- 幕间（独立仓库 `linshu368/mujian-drama-site`）：目录/播放调用的是已删的 `/api/dramas*`，生产上 11-24 起就是 404。幕间专用的进入归因接口与跨域来源随后也从主项目剥离；幕间跳秘境带 `startapp=mujian_dzmm`，按普通渠道统计。
- 数据库：`drama_archive` schema（外部上传端拥有）、`drama_archive.drama_likes` / `drama_comments`（registry 标为 frozen）、`analytics.drama_survey_responses` 与 `billing.submit_drama_survey`（registry 标为 drop，待清理迁移）、运营配置 `miniapp_drama_survey_enabled`。所有历史 migration 原样保留。
- Grafana Cloud 上的线上看板没有动，只删了仓库里的源 JSON。

## 不再被读取的环境变量

Backend：`DRAMA_ENABLED`、`DRAMA_LEGACY_SUPABASE_ENABLED`、`DRAMA_STREAM_ENABLED`、`DRAMA_STREAM_MANIFEST`、`DRAMA_STREAM_EXPERIMENT_ID`、`DRAMA_STREAM_EXPERIMENT_KEY`、`DRAMA_CDN_ENABLED`、`DRAMA_CDN_BASE_URL`、`DRAMA_CDN_TOKEN_KEY`、`DRAMA_CDN_EXPERIMENT_ID`、`DRAMA_CDN_EXPERIMENT_KEY`。

Frontend：`NEXT_PUBLIC_DRAMA_RELEASE`、`NEXT_PUBLIC_DRAMA_STREAM_ORIGIN`、`NEXT_PUBLIC_DRAMA_IOS_HLSJS`、`NEXT_PUBLIC_DRAMA_TIMING_MODE`。

Railway/Vercel 上这些变量可以留着不管，也可以删；`DRAMA_STREAM_HOST/KEY_ID/PRIVATE_KEY` 不能删（影像广场视频在用）。

## 怎么恢复

1. 从 tag 取回上表"删掉了什么"里的文件：`git checkout archive/drama-2026-12-11 -- <路径>`。
2. 补回接线：shared `src/index.ts` 的四个 `api/drama*` 导出；backend `app.ts` 里 `isDramaEnabled()` 包住的四个路由注册与 `runtime-config.ts` 的短剧函数；frontend `(main)/layout.tsx` 的短剧 provider/store、`lib/perf` 与 `grafana-schema.ts` 的短剧信号；把三个占位路由换回原页面。对照 tag 与删除 PR 的 diff 逐处还原。
3. 恢复期间影像广场改过名的两处（`StreamManifestCache`、`getStreamSigningConfig`）直接复用，不要再复制一份。
4. 去掉恢复代码里的 `DRAMA_ENABLED` 开关判断，或在 Railway 设 `DRAMA_ENABLED=true` 后重启。`/dramas` 路由现在本来就可访问；要底栏入口时把 `dramas` 加回默认底栏 `DEFAULT_NAVIGATION_TABS`。

# 设计

## 复用调研

- 复用模型目录「免费畅聊」板块（`free_zone_models`，`ListedFreeModel.source === 'catalog'`）：已是「和付费同一条通路，只改计费」，线上目前为空。
- 复用 `generation-prepare.ts` 的 `resolveTransport`：`catalogSurplus = provider === 'surplus' && !model.freeZone`，目录来源的 Surplus 模型天然走 `catalogSurplusRoute` 和「模型供应商路由」规则，不用改。
- 复用 `listed-chat-models.ts`、`generation-dispatch.ts`、`turn-outcome.ts` 的 lane 判定（按 `billingContext.freeZone` 记 `free_zone`），Surplus 上游经 `freeModelUpstream` 已支持。
- 不复用候选池（评估、探测、连续拒单下架）：付费没有这套，会改变「原样」。

## 方案

1. shared `model-catalog.ts`：`CatalogFreeZoneModelSchema.provider` 去掉「不是 surplus」的限制，更新注释。
2. backend `free-zone/resolved-model.ts`：`source === 'catalog'` 的模型兜底固定走目录（`catalog.fallback_model_id` + `resolveFallbackProviders`），不读 `config.fallback`；候选池来源仍读它。出字后重写的 `fallbackTarget` 跟随 `firstTokenPolicy`，随之回到付费原样。
3. admin `ModelCatalogFreeZoneSection.tsx`：供应商下拉放开 Surplus，更新说明文案。admin-client 的编辑 schema 已是全量 provider，不用改。
4. 配置（发布步骤，不是代码）：`llm_model_catalog` 里加 3 条 `free_zone_models`，并停用原档位里的 3 个模型。

## 可靠性

- 兜底/超时/重试：一律沿用付费路径，不新增外部调用、不新增重试。
- 并发与幂等：不新增状态；`free_zone_models` 是只读配置，快照缓存 30 秒。
- 降级：目录 schema 校验失败时 `normalizeCatalog` 返回 null、沿用旧缓存，因此必须先部署后端、再发布配置（旧后端会拒收 Surplus）。
- 成本：畅聊扣 0，成本由平台承担；全局上限 `usage_limit.turns_per_24h`（线上 100）兜住。目录来源的模型不进自动下架。

## 最小充分方案

不新增文件、表、公开 API。拒绝过度设计：为目录板块新建「按模型选兜底」的配置项、透传 `key_slot`（无使用方）、给目录板块加评估或下架。

## 演进与恢复

- 回滚：把配置里的 3 条免费模型删除、原档位模型重新启用，即时恢复；代码改动向后兼容（候选池行为不变）。
- 旧数据：已选原付费模型的用户，下一轮被解析为默认模型（样本很少）。
- 灰度：先发布配置只放 1 个模型（gemini-3.1-flash-lite），核对 `ops.llm_calls` 后再放另外 2 个。

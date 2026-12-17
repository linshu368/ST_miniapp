# 设计：叙述人称 + 故事名字

## 1. 复用调研

| 检索对象                                                                                                                                                                            | 结论                                                                                                                                                                                      |
| ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 剧情模式全链路（`shared/api/drive-modes.ts`、`engine/drive-mode.ts`、`platform-instructions.ts`、`render-instructions.ts`、`DriveModeOptionsEditor`、`chat-drive-mode-picker.tsx`） | **照抄结构**：托管 key → 引擎快照（同一次读取、同一版本缓存）→ 模板槽位 → 偏好列 → 抽屉按钮。差异：人称**没有默认档**，未选=不注入。                                                      |
| `applyReplyStyles` 的“模板缺 marker 时追加到末尾”                                                                                                                                   | 复用同一兜底语义：选了人称而模板没有 `{{PERSON_RULES}}`，规则追加在平台规则末尾并告警。                                                                                                   |
| `resolveEffectiveDisplayName` / `getDisplayName`（生成、长期记忆压缩、会话详情/列表/文件夹/分支/新建的 `{{user}}` 替换）                                                            | **改口径**：新增 `resolveStoryName`（偏好名字 > TG first_name > TG username > 「你」），`getDisplayName` 改名 `getStoryName` 并读偏好列；`resolveEffectiveDisplayName` 保留给「我的」页。 |
| `normalizeNullableText`、`update` 偏好的普通列写入                                                                                                                                  | 复用；两个新列都是普通列，单列 UPDATE 无读改写竞争，不需要新 RPC。                                                                                                                        |
| `admin.validate_managed_config_value` 原地加分支（`20261201_novel_paywall.sql` 写法）                                                                                               | 复用，锚点 `WHEN 'drive_mode_options' THEN`。                                                                                                                                             |
| `conversation.instruction_slots.resolved` 每轮日志                                                                                                                                  | 扩展一个字段 `narrativePerson`，不新增事件。                                                                                                                                              |
| `user_personas`（主角人设）                                                                                                                                                         | 不复用：人设名只给用户区分、不进 prompt；故事名字是全局一个值。                                                                                                                           |

## 2. 数据落位（CONTRACT）

- `app_core.user_preferences`（S，owner `MiniappUserSettingsRepository`）加两列，性质/写入模块/写入时机/生命周期与已有偏好列一致：
  - `pref_narrative_person text NULL`，CHECK `^[a-z][a-z0-9-]{0,31}$`；NULL = 没选（不注入）。
  - `pref_story_name text NULL`，CHECK `char_length(btrim(x)) BETWEEN 1 AND 16`；NULL = 没填（用 TG 名）。
- 不往 `chat_history` 加列：每轮人称只写 pino（`conversation.instruction_slots.resolved.narrativePerson`）；要统计用户选择时直接数偏好列。
- 托管 key `narrative_person_config`（C）：`admin.managed_config_keys` 插一行 + 校验函数加分支（只校验形状，字段细则在 shared zod）。迁移不写值。
- **回填**：生产 206 人设过公开昵称，其中 68 人与 TG 名不同——他们现在故事里被叫的是昵称。迁移把这 68 人的昵称（trim，≤16，实测无超长）写进 `pref_story_name`，故事称呼不变，以后两者各改各的。

## 3. 契约（shared）

新文件 `api/narrative-person.ts`：

```ts
NARRATIVE_PERSON_CONFIG_KEY = 'narrative_person_config'
NarrativePersonOption = { id, ui_label(≤8), rules(1–4000), reminder(0–300), enabled, sort_order }
NarrativePersonConfig = { options: Option[1..4] }   // id 唯一
PublicNarrativePersons = { options: { id, ui_label }[] }   // 只含启用项，不含规则
resolveNarrativePerson(storedId, config) → Option | null    // 未选/停用/删除 → null
STORY_NAME_MAX = 16
```

- `UserGenerationConfig` 增 `pref_narrative_person: string | null`（已解析：停用/删除视为 null）、`pref_story_name: string | null`（存值）。两者在 zod 里 optional，兼容旧数据与 ui-tests fixture。
- `PatchGenerationConfigRequest` / `PatchUserSettingsRequest` 增两字段，均可传 null 清空。
- `GetGenerationConfigData` / `PatchGenerationConfigData` 增 `narrative_persons?`（未配置时缺省，前端隐藏栏目）。

## 4. 渲染

`renderPlatformInstructions` 顺序：回复风格 marker → `{{DRIVE_RULES}}` → **`{{PERSON_RULES}}` / `{{PERSON_REMINDER}}`** → 选项 → 字数 → 用户手写偏好（仍最后，用户文本里的同名占位不会被展开）。

- 选了且启用：`{{PERSON_RULES}}` ← rules，`{{PERSON_REMINDER}}` ← reminder；模板缺 `{{PERSON_RULES}}` 时 rules 追加在末尾（RICH_REPLY 协议之前），缺 `{{PERSON_REMINDER}}` 时不放提醒。
- 没选 / 配置缺失或损坏：两个占位都替换为空串，不留空行之外的痕迹。
- rules 里的 `{{user}}` 由 `buildPrompt` 末尾统一替换为故事名字（已有逻辑，作用于全部 messages）。
- 运营模板 v25：`{{PERSON_RULES}}` 放在“### 剧情模式”之前，`{{PERSON_REMINDER}}` 放在最后一处“直接输出剧情正文”之前（离线实验验证过的位置）。

## 5. 前端

- 新组件 `chat-narrative-person-picker.tsx`（抽屉文件已 408 行，不往里堆）：放在剧情模式下面。
  - 「人称」：两个按钮并排，点选中的那个=取消（存 null）。
  - 「名字」：单行输入，占位显示 TG 名，失焦/回车保存，清空=回落 TG 名。右侧沿用“所有角色”小标签。
  - 只在 `narrative_persons` 下发时渲染，运营发布配置前用户看不到任何变化。
- `chat-markdown` 的 `{{user}}` 兜底替换改用故事名字（读 generation-config 缓存，不发请求；没有则用 TG 名）。服务端返回的消息已替换过，这里只管漏网的占位。

## 6. 可靠性

- 无新外部调用；配置并入已有平台规则快照（同一次读取、5 分钟缓存、版本签名包含新 key）。
- 配置损坏 → `engine.narrative_person_degraded`（warn，只记 key/版本），按未选处理；模板缺槽 → `engine.person_slot_missing`（warn）并追加兜底，snapshot 置 degraded（沿用 drive 口径）。
- PATCH：人称只收启用 id 或 null；配置不可用时拒绝非 null 写入（400）。名字 trim 后空串存 null，超长 400。
- 并发：两列各自单列 UPDATE，后写覆盖即用户意图；无读改写。
- 名字读取：`getStoryName` 并行读 users 与 user_preferences 两个主键查询；详情接口已有 `settings` 计时段，可直接看到增量。

## 7. 拒绝的过度设计

- 不做按角色卡区分的名字（用户明确要全局）。
- 不给人称做“默认档”与全量下发：不选=现状，是用户要求。
- 不在 chat_history 记每轮人称列；不新建人称统计表。
- 不把“禁写玩家心理”加进共同底线（用户未批准，只改了「替我演」）。

## 8. 发布与回滚

1. 迁移 `20261202_narrative_person.sql`：TEST → 核对 → 生产。只加列、加 key、加分支、回填 68 行；旧后端不读新列，先执行无影响。
2. 合 dev → 发布分支 → main，部署后端/前端/运营台。此时：名字口径切换（回填保证无人变化）；人称栏目因无配置而隐藏。
3. 运营配置（逐项给用户看差异后发布）：`narrative_person_config` v1 → `system_instructions` v25（两个槽位）→ `drive_mode_options` v5（「替我演」删“和感受”）。
4. 回滚：关人称 = 把两项都设为停用或回滚 `narrative_person_config`；模板回滚到 v24 即无槽位（选了的用户规则会被追加到末尾——如需彻底停用先停用配置）；代码可直接回退，新列被旧代码忽略。确需撤列：`ALTER TABLE app_core.user_preferences DROP COLUMN pref_narrative_person, DROP COLUMN pref_story_name;` + `UPDATE admin.managed_config_keys SET retired_at = now() WHERE config_key = 'narrative_person_config';`（按扩展→后端→收缩三步）。

# apipaths 多 key 随机分桶对照

## 背景

12-07 拆解 apipaths 首发超时：约 42% 的请求到我们断开时平台都还没拿到首字，按时段扎堆，问题在渠道 119（官转分组的账号池），不是模型慢。
apipaths 的渠道由平台按「key 所在分组 × 模型」分配，普通用户不能列出、也不能指定渠道（实测「普通用户不支持指定渠道」），唯一的手段是换 key 的分组。
因为失败按时段扎堆，轮流切换分组会被时段带偏，必须同一时段随机分桶对照。

## 需求

- 模型目录的付费档模型与畅聊板块模型支持 `key_slot_buckets`（槽位列表），每轮首发从中等概率随机抽一把 key；兜底仍用各自默认 key。
- 与 `key_slot` 二选一；至少 2 个、不重复；只允许中转类供应商；对外目录不下发；后台与 CLI 读写目录时不丢这个字段。
- `st_chat_turns_total` 加 `key_slot` 标签（没配槽位为 `default`），看板可按 key 拆首发超时。
- 本次只配 gemini-3.1-flash-lite：`default`（官转，渠道 119）对比 `secondary`（稳定快速，12-07 实测派到渠道 140）。用户 12-07 定两路，不加第三把 key。

## 本次不做

- gemini-3-flash：稳定快速、听话分组调它都返回 503，只能走官转，不分桶。
- 不按用户粘住分桶、不新增数据库列、不做第二把 key 的成本对账（apipaths 成本对账整体尚未上线）。
- 影子续跑另开任务。

## 验收标准

- shared / admin-client / backend typecheck 与现有测试通过；admin-client 用例覆盖分桶字段不被剥掉。
- 上线后发布目录：lite 设 `key_slot_buckets: ["default", "secondary"]`；`st_chat_turns_total{model="gemini-3.1-flash-lite"}` 出现 `key_slot` 两个值、各约一半；两把 key 的平台日志都有 lite 调用。
- 24 小时后按 `key_slot` 对比首发超时（primary_outcome=timeout 占比），并用平台日志 `channel_info` 核对期间渠道没变。

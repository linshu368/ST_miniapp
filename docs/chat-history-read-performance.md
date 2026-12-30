# 聊天历史读取

## 为什么有一张投影表

每条 `chat_history` 都存着完整 prompt，页面却只需要其中的请求编号和开场白。直接读要解压整段 JSON，长对话会很慢。所以把这两个值另存到 `experience.chat_history_display_metadata`。

- 原记录仍是唯一事实来源，投影随时可以重建。
- 投影在开轮的同一事务里，按实际接受的输入写入。
- 旧写法更新 `history` 只会让投影失效，不解析新旧 JSON；失效或缺失时读取会回到原记录解析，结果正确但慢。
- 分页先按索引选出轮次和最新版本，再取正文，不用 OFFSET 和总数查询。
- 首屏只取最近几轮，旧消息向上滑再取；刷新时保留已显示的历史，多设备产生的中间缺口优先补。
- 详情接口不做残留回复的恢复，那是后台任务的事。读接口里带写操作会拖慢首屏，也不能安全重试。

## 出问题时

- **只是读取异常**：回退 Backend，投影和原记录都不用动。
- **写入维护异常**：先确认所有实例都回到旧读取，再按审批执行 `maintenance/chat_history_display_write_recovery.sql`。它拿不到锁或超时会整笔回滚，先看容量，不要反复抢锁。
- 重新启用前要重建失效的投影。只恢复权限，会读到停维护期间的旧值。
- 补数据用 `maintenance/chat_history_display_backfill.sql`，人工执行，分批提交。

本地检查：`bash scripts/test-conversation-branches-migration.sh`。

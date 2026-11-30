# 迁移、发布与回滚

2026-11-23 本地候选：stale索引CONCURRENTLY文件不包BEGIN；财务预留存既有billing.usage_charges，异常子事务外持账单锁，余额拒绝与failed/0终账在同一RPC提交。不得把返回P0001再另一次写失败当作无竞争窗口；兼容旧错误仅作过渡。TEST多连接验证及生产独立确认见`docs/chat-sync-wallet-safety.md`。

## 文件与不可变性

- 新 SQL 只添加到 `packages/shared/migrations/`。2026-09-10 起统一命名为 `YYYYMMDD_描述.sql`，并通过 `pnpm lint:migrations` 校验；三位编号文件属于冻结历史，不得继续编号、改名、编辑、重排或“清理”，也不得按编号推断依赖和环境执行状态。
- `supabase/config.toml` 当前 `schema_paths=[]`，本地 reset/push 不会自然代表 shared migrations 的执行链；必须使用项目约定的手工流程。
- 远端 test/production 的正式入口是 `.github/workflows/db-migrate.yml` 的 `workflow_dispatch`：一次选择一个 `packages/shared/migrations/*.sql`，保留 project-ref 校验、production 明文确认、environment concurrency 和执行摘要。本地 CLI 仅用于明确授权的本地/诊断场景，不能绕开工作流门禁。
- workflow 使用 `psql --no-psqlrc --set ON_ERROR_STOP=1 --file` 执行完整多语句文件。执行前按 filename 查询 `supabase_migrations.repo_migrations`，成功后记录 filename、checksum 与执行者；它是仓库迁移账本，不得与 Supabase CLI 自有 migration history 混淆。`force_rerun` 只能用于已审查的显式恢复场景。

## 设计必填

每个 migration 在 design/implement 中写：目标对象和 schema、前置 shape、数据量/锁、事务和幂等、backfill 批次、应用兼容顺序、RLS/grant、测试 SQL、失败停止条件、回滚或 forward-fix。

## 执行顺序

1. 对测试目标采集/验证前置 shape；
2. 审查 SQL，无 DDL/DML 误指生产；
3. 单文件执行；
4. 验证对象、约束、权限、关键读写和性能；
5. 记录结果后再进入下一文件；
6. 生产执行需独立确认，不因测试成功自动执行。

GitHub Actions 操作前再次核对 workflow 版本、目标 environment secrets 和输入文件；禁止把数据库 URI 复制到 issue、日志补充或任务 Markdown。

## 安全变更模式

- 重建通用钱包函数前检查所有现行调用方的 entry_type 与 ledger CHECK；不能用早期白名单覆盖后续视频扩展。`20261117_media_plaza_video_wallet_entry_guard.sql` 只修复当前函数唯一已知守卫，保留主体、OID、owner/ACL/config与分账策略；未知形状拒绝，不重跑旧完整视频/钱包迁移。隔离验收加载真实 reserve/refund 及当前 bonus-first helper，TEST postflight 只读核对类型/权限，TEST 目录已确认守卫生效但账本缺记录，后续模型402仍是独立阻塞；不能把守卫生效写成视频生成成功。

- managed-key 白名单不得用另一分支的静态名单覆盖当前支持集合；改名包装函数会保留 OID，既有 CHECK 可能仍绑定前置函数，因此必须同时验证 drafts/releases 的实际表达式与 RPC 入口。参考 `20261016_reconcile_image_plaza_managed_config_keys.sql`（MIGRATION，未部署）；保持 validator、专用配置例外和 convalidated，不用删 CHECK 绕过保存错误。

- 破坏性字段采用 expand → 双兼容/回填 → consumer 切换 → contract；不得同次先删后发。
- 大表索引/约束评估 concurrent、NOT VALID/VALIDATE、statement/lock timeout 和 Railway/Supabase 连接影响。
- migration 应可重复检测目标 shape；不能真正幂等时明确“一次性”及安全失败条件。
- 迁移验证脚本（`scripts/test-*`、`packages/shared/migrations/tests/`、`fixtures/`）只服务执行前验证，不进 CI。迁移在生产执行满 7 天、且没有其他脚本或集成测试依赖时删除；迁移头注释与 README 里的旧路径按 Git 历史取回（`git log --all -- <path>`）。要长期保护的行为写成 CI 单元测试，不靠这些脚本。到期清单用 `pnpm migrations:stale-tests --applied <生产账本导出>`（只列不删）。
- 回滚可能丢数据时优先 forward-fix；任何恢复步骤都写明数据损失边界和备份前提。

## 广场视频生产兼容引导（2026-11-18候选，未远端执行）

### Scope / Trigger

生产图片结构已存在、视频未部署，现行钱包增加creator/survey且CHECK为NOT VALID，配置已转登记表/FK。不可直接重跑早期视频两份静态迁移。

### Signatures

`20261118_media_plaza_video_production_base.sql`→`20261118_media_plaza_video_production_config.sql`；后续标签、图片参考和Stream使用既有迁移，应用先支持混合作品再导入种子。reserve/refund/share与交付RPC签名沿现有消费者，不新增公开接口。

### Contracts

base保留现有ledger CHECK表达式后OR视频类型，保持NOT VALID；唯一已知钱包入口守卫最小替换，主体/属性/OID不变。原图片来源谓词完整保存在仅image适用的约束，现有origin枚举不改；已有私有封面桶参数不覆盖。config保留lookup、标签validator及drafts/releases全部约束OID/定义，在当前outer validator根BEGIN插入视频分支并保持其他源码/属性，不加before包装、不写价格/运行值。旧M/J逻辑字段按registry债务复用，拆分另改消费者。

### Validation & Error Matrix

部分视频结构、未知钱包守卫/validated类型约束、不兼容桶、图片规模超过10万、缺登记FK、冲突/退役视频key、无法识别outer根结构→事务失败；锁5秒，base语句120秒/config60秒。两份均一次性重放拒绝；提交/记账结果未知先互证catalog/claim/checksum，再审恢复。固定错误不携带动态目录内容；复用workflow审计和既有HTTP/DB/worker关联日志，无新告警/日志表。

### Good / Base / Bad Cases

Good：保留生产已有类型、函数与图片约束，扩展现行登记路径。Base：只有旧图片行且桶已含封面，数据和桶设置不动。Bad：重建旧钱包主体、放宽图片NULL来源规则、覆盖配置静态名单，或旧image-only后端仍在线就导入视频作品。

### Tests Required

`node scripts/test-video-production-migrations.mjs <PGlite入口> [外部种子目录]`加载真实钱包/图片/视频SQL和脱敏catalog定义，验证扣退/分享一次、零返利、bonus-first/main_only、图片与creator/survey保留、FK/ACL/属性、失败全回滚及重放拒绝；可接续10批4987素材。旧配置委托为合成拒绝器，不能替代生产全部key回归。既有钱包与Stream专项继续跑；同名只读postflight随workflow验收。单连接WASM不证明并发、远端TEST或生产容量，禁止据此宣称线上完成。

### Wrong vs Correct

Wrong：账本缺记录就force_rerun，或导入后回退image-only应用。Correct：区分结构已提交和记账，独立审恢复；停worker保留资产/账务，forward-fix或回退到已验证的混合行消费者。

- 文本后处理迁移/应用顺序固定为版本/草稿与显式 wrapper → artifact/权限 forward-fix → current-postprocess 开轮 RPC → Backend → Frontend/Admin。已发布快照和被 history 引用的版本不得 DROP/改写；应用回退保留数据对象，配置恢复通过发布新版本，数据库缺陷使用 reviewed forward-fix。

## OpenRouter 兼容发布门禁

`20261015_openrouter_chat_history.sql` → `20261015_openrouter_chat_history_backfill.sql` → `20261015_openrouter_chat_history_venice_exclusion_backfill.sql` → `20261016_openrouter_original_metadata_fields.sql` → 新 Backend。每个文件核验账本/checksum、shape/FK/unique/index、ACL、回填聚合与锁/容量后才能继续；初始表的 provider 常量约束会被第三份修正，中间态不可部署新 writer。

旧主表列/视图保留仅是兼容阶段，不能作为清退任务完成。2026-10-16 新增阶段须交付主表 12 列（不含业务 `llm_finish_reason`）的消费者切换及独立 DROP migration；专表旧别名在用户T9明确扩展后纳入独立contract，保留ID/data现名。视图必须按对应 provider 专表取值并保留类型/基数/ACL/security_invoker，不能用 CASCADE 解决依赖。四类删列门禁为应用无引用、DB 无依赖、实际运行无旧读写及历史/窗口覆盖；删列后旧 Backend 不能直接回退，需已验证兼容 SHA 或受审阅 forward-fix。三份 SQL 已本地实现并通过真实 PG17/PostgREST 删列回归；未在远端执行，见本任务 T8 报告。新 writer 不持续反写别名；回退旧 Backend 不能使这些新数据自动同步回旧列。切换窗口须按最后旧 writer/首个新 writer 的实际时间审计，24h 回捞外的数据另审 catch-up。

测试库小样本成功不代表大生产表可用相同单事务回填。先取得本环境候选规模/查询计划、锁与 WAL/磁盘预算；文件 1/2 无内置 timeout，未验证生产规模前停止执行。结果未知须互证 SQL 提交与 ledger/claim/event，禁止盲重跑或 force_rerun 修漂移。完整可审阅方案见 `.trellis/tasks/10-15-openrouter-history-extract/production-release-checklist.md`；该路径是本任务方案，不是已执行证明。

## Scenario: chat_history 12 列 contract

### 1. Scope / Trigger

只删除调用元数据，保留主表 llm_finish_reason/业务 model/计费事实；专表11重复别名另用独立contract，不重跑已记账历史 SQL，不改 Venice 表/mapper。

### 2. Signatures

新增 shared migrations：20261016_openrouter_retirement_catchup.sql → 20261016_chat_history_provider_metadata_views.sql → 20261016_chat_history_drop_provider_metadata.sql。先部署无旧列依赖 Backend/旧副本退出和窗口覆盖，再逐文件迁移；最后 DROP 独立审批。

### 3. Contracts

catch-up 只补经证明归属的安全标量/ID、只填 canonical 空值，不搬 raw JSON/正文/主表业务 finish reason，候选超过 2000 拒绝另审分批。current/已有 analytics view 保留列名/序/类型/基数、owner/ACL/security mode；按对应 provider 专表取值，current invoker 所需 reader 仅补最小列权限。新 streaming 调用若有专表占位且主表旧字段为空，不应被历史结算门禁强制中断。

### 4. Validation & Error Matrix

重叠/ID 冲突/未保全标量/未知 provider/DB 依赖/旧 raw JSON 未审阅/历史计费未收口 → 整笔拒绝；锁 5s、语句 60s，失败/结果未知先核对 shape 与 ledger/claims/events，不盲重跑。SQL 不能替代应用无依赖、DB 无依赖、运行无旧列读写、历史/切换窗口覆盖四类外部证据。

### 5. Good/Base/Bad Cases

Good：TEST/Production 分别记录覆盖与容量/锁证据，再独立 DROP RESTRICT 12 列。Base：无 ID 历史先分类；无信息不伪造 ID，有可靠归属/安全字段可建 NULL-ID 明细，未知阻断删除。Bad：把 TEST 165 当生产事实、旧 raw JSON 直接搬运/置空、DROP CASCADE 或为了删列暂停/破坏正常新对话落表。

### 6. Tests Required

scripts/test-openrouter-retirement-local.sh（迁移已在生产执行、相关表已删，脚本 2026-11-30 删除，需要时按 Git 历史取回）（PG17 + 显式本地 PostgREST 路径）证明物理 DROP 后实际 repository 读写、视图字段/基数/权限、未知/JSON/历史结算/依赖/重复执行拒绝，和正常新 streaming 状态保留；原 expand/ledger 回归继续通过。真实上游/钱包/额度/外部分析 owner 与所有旧副本退出仍单独核验。

### 7. Wrong vs Correct

Wrong：DROP 后回滚旧 Backend，或声称会立即回收磁盘。Correct：仅回退到已验证无 12 列也能运行的 SHA，或受审阅 forward-fix；恢复旧应用须另审列/安全事实重建，空列不等于数据恢复；无 VACUUM FULL/表重写。

## Scenario: OpenRouter 专表 11 别名 contract

`20261016_openrouter_chat_history_drop_legacy_aliases.sql` 要求所有共享库旧 writer 退出、11组shape匹配、零非空冲突、NULL原名补齐候选不超过2000；仅移除8个已知单别名CHECK及11旧列，RESTRICT拒绝未知view/index/策略/混合约束依赖。canonical校验、ID/data、唯一/FK、ACL与业务父行不改。空占位/待回捞不是失败，不要求metadata齐全才能清理重复别名。无新对象，无并行迁移来源。

单独事务与5s锁/60s语句预算，覆盖预检在获取DDL锁之前；锁超时停止、结果未知核对账本/shape，不自动重试。原名缺口补齐只取同一专表旧安全标量，0保留，非空新事实不覆盖，不搬历史raw JSON。可先执行专表contract，再在历史治理/四类门禁通过后执行主表contract；主表原拒绝未知JSON/历史结算守卫未改，不能通过伪造settled_at放行。

扩展既有scripts/test-openrouter-retirement-local.sh与.mts（迁移已在生产执行、相关表已删，脚本 2026-11-30 删除，需要时按 Git 历史取回），真实删除12+11列后验证实际repository读写/回捞/计费恢复/取消晚到/Venice及视图/权限；冲突/未知依赖/混合CHECK/2001候选/重复执行拒绝。原expand/ledger与所有消费者验证继续运行。Production需单独覆盖/锁/容量证据，不能沿用TEST零冲突。删列后禁止回退旧别名writer或用重建空列伪称数据恢复；无VACUUM FULL。

## Scenario: 诊断白名单处置与旧账务契约

`20261016_openrouter_history_disposition.sql` 先保全受控字段，再清父表raw诊断；同批规范化已有OR诊断，不整份归档JSON、不复制未知动态key/错误文本。候选LIMIT2001先核对最多2000预算再读取TOAST；JSON对象/ID/provider/字符串512/非负数/整数边界与指纹CAS检查，失败全事务回滚。Venice只验证既有明细保全、不写其明细；业务正文/终态、钱包/账单/额度不改。明确未知诊断丢弃的不可恢复性，远端执行前审阅。

仅两库尚未执行的主表DROP可修改；已执行SQL不变。要求处置成功账本、snapshot schema文件checksum和applied_at作为旧契约边界，再按实际billing.llm_usage_charges/llm_usage_charge_dedup及character_free_chat_quota_decisions只读分类。不把无快照历史的settled_at NULL全部当失败，不对旧pending伪造结算；它们的定价事实/幂等键/专表ID保留，超窗停止自动回捞、独立账务核验。未知成功、现代漏快照、身份/状态冲突及旧字段关联reserved仍拒绝，正常专表流式不阻断。

同一既有PG/PostgREST harness验证两次删列和处置前后业务/账务不变，覆盖非白名单清除、NULL/0、新事实优先、Venice/身份/shape/预算/账本/现代pending/缺快照/NULL逻辑的拒绝及旧pending保留。Production数量/计划/容量另核，超过预算另审forward批次，不改文件或force_rerun扩容。

## Supabase 托管 cron 权限

即使迁移角色可SELECT cron.job，也不能据此推断能直接UPDATE/DELETE。管理任务使用官方cron.schedule/cron.alter_job/cron.unschedule；关闭新job应在同一事务调用cron.alter_job(job_id := v_id, active := false)。本地缺少pg_cron时必须模拟托管表拒绝直接写、入口函数可执行的权限边界，不能把跳过cron分支的验证当成已覆盖。

## 签到自然日契约（2026-10-30）

### Scope / Trigger

每日签到从滚动24小时改为Asia/Shanghai自然日；本地实现不表示远端已执行。

### Signatures

`features.claim_daily_checkin(uuid) → jsonb`，GET/POST `/api/wallet/checkin` DTO不增删字段；新迁移 `20261030_checkin_calendar_day.sql`。

### Contracts

每账户同一北京时间日期最多领取一次；next_claim_at为领取日期的次日00:00（UTC16:00）。VIP及注册年龄档金额继续按原配置；余额不清零。取得账户/会员锁后采集当前时间；发奖事实、钱包及流水同事务。Backend状态和fixture共用shared getNextDailyCheckinAt。

### Validation & Error Matrix

同日或未来日期已有领取→原P0001拒绝且零写入；昨日23:59:59已领→今天允许，哪怕不足24h。迁移缺对象/安全shape或旧锚点不唯一→拒绝；完整重放→无操作。CRLF规范化，5s锁/30s语句预算；owner/ACL保留。只读采集需区分TEST和Production。

### Good / Base / Bad Cases

Good：23:50领，次日00:00恢复；Base：从未签到立即可领；Bad：重复并发发奖、按手机本地时区判日、将next_claim_at不断顺延24h。

### Tests Required

既有VIP SQL harness/scenarios覆盖昨天/今天零点、VIP金额、同日/并发单流水、migration重放；shared测试精确午夜和年末；@profile/@checkin-midnight覆盖手机布局及到期回读。真实迁移经workflow先TEST后生产，逐环境记录。

### Wrong vs Correct

Wrong：只改前端可点或重跑旧分档迁移。Correct：同步DB资格/Backend状态/页面回读，保留运营数额。恢复用forward-fix同步RPC与Backend，保留已领奖励事实。

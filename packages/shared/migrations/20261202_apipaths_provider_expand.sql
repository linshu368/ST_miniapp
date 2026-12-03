-- domain: ops
-- 涉及：ops（调用台账 CHECK）、experience（派发/结算函数与两张 attempts/requests 表 CHECK）、
--       admin（模型目录与中转策略校验函数）、analytics（成本视图的未知 USD 口径）。
--
-- 把第 3 个中转平台 apipaths 加进所有写死 packy / onexmodel 的数据库位置。只扩展，不改任何历史成本、钱包、用量。
-- 背景与设计：.trellis/tasks/12-02-apipaths-relay-provider/design.md §4，运行说明 docs/relay-providers.md。
--
-- 2026-12-02 生产只读结构核对（postgres 只读事务，未读业务行）：
--   * 三个 provider CHECK 都是 ARRAY['openrouter','venice','surplus','packy','onexmodel']，已 VALID；
--   * ops.llm_calls 的 llm_calls_relay_cost_check 末段是 provider <> ALL (ARRAY['packy','onexmodel']) OR raw_usage 容量 ≤ 32768；
--   * 四个函数里各只有 1 处写死平台名（见下方锚点）；admin.validate_llm_relay_provider_config 有 2 处；
--   * analytics.llm_call_costs 有 2 处 ARRAY['packy','onexmodel']（cost_usd 口径与 cost_pending），无 reloptions；
--   * select_chat_generation_delivery 的函数体在 20261124 之后被 20261126 改过，所以这里不使用整函数 md5 守卫，
--     只校验「锚点恰好出现一处」；已含 'apipaths' 的对象整体跳过，重跑无变化。
--
-- 守卫（任一不满足就在任何 DDL 之前整体拒绝，不留半截）：
--   锚点缺失或出现次数不对 / 现有 CHECK 既不是旧形态也不是新形态 / 成本视图两处口径找不到 / 校验函数不存在。
--
-- 发布顺序：本地 PG17 → TEST 单文件 → 用户批准后生产单文件 → 部署后端 → 运营发布 apipaths 模型。
--   先执行迁移再部署后端：新后端会扫描 apipaths 的待结算对话（list_chat_settlement_candidates）。
--   迁移先于后端执行没有副作用：没有 apipaths 数据，旧后端不识别该平台。
-- 锁与容量：四处 CHECK 先 NOT VALID（只短暂持锁，lock_timeout 5s），事务提交后再 VALIDATE（不挡写入）。
--   ops.llm_calls 约 57 万行（2026-12-02），VALIDATE 秒级。
-- 回滚：不收窄 CHECK、不删历史数据。出现 apipaths 历史后回滚应用版本会让新行写不进去的风险为零（旧平台不受影响），
--   紧急处理方式是在 Admin 下架 apipaths 模型并停止配置 APIPATHS_API_KEY；数据库层面 forward-fix。
--   如确需去掉本迁移的函数改动：对函数把 'apipaths' 从列表删去重新 CREATE OR REPLACE（仅在库里没有 apipaths 行时）。

BEGIN;
SET LOCAL lock_timeout = '5s';
SET LOCAL statement_timeout = '60s';

DO $apipaths_expand$
DECLARE
  c record;
  definition text;
  fn regprocedure;
  source text;
  item record;
  view_oid regclass := to_regclass('analytics.llm_call_costs');
  view_def text;
  view_options text;
  list_old CONSTANT text := '''packy''::text, ''onexmodel''::text]';
  list_new CONSTANT text := '''packy''::text, ''onexmodel''::text, ''apipaths''::text]';
  n integer;
BEGIN
  -- ---------- 1. 预检：只读，任何一项不满足就整体拒绝 ----------
  FOR c IN SELECT * FROM (VALUES
    ('ops.llm_calls'::regclass, 'llm_calls_provider_check'),
    ('experience.chat_generation_attempts'::regclass, 'chat_generation_attempts_provider_check'),
    ('experience.chat_generation_requests'::regclass, 'chat_generation_requests_requested_provider_check'),
    ('ops.llm_calls'::regclass, 'llm_calls_relay_cost_check')
  ) x(rel, con) LOOP
    SELECT pg_get_constraintdef(oid) INTO definition FROM pg_constraint
      WHERE conrelid = c.rel AND conname = c.con AND contype = 'c';
    IF definition IS NULL THEN RAISE EXCEPTION 'apipaths: missing constraint % on %', c.con, c.rel; END IF;
    IF position('apipaths' IN definition) = 0
       AND cardinality(string_to_array(definition, list_old)) <> 2 THEN
      RAISE EXCEPTION 'apipaths: unexpected definition of constraint % (reconcile before migration)', c.con;
    END IF;
  END LOOP;

  FOR item IN SELECT * FROM (VALUES
    ('admin.validate_model_catalog_core(jsonb)',
     $a$NOT IN ('openrouter', 'venice', 'surplus', 'packy', 'onexmodel')$a$,
     $b$NOT IN ('openrouter', 'venice', 'surplus', 'packy', 'onexmodel', 'apipaths')$b$),
    ('experience.record_llm_call_metadata(uuid,text,jsonb)',
     $a$a.provider NOT IN ('openrouter', 'venice', 'packy', 'onexmodel')$a$,
     $b$a.provider NOT IN ('openrouter', 'venice', 'packy', 'onexmodel', 'apipaths')$b$),
    ('experience.select_chat_generation_delivery(uuid,uuid,text)',
     $a$a.provider NOT IN ('openrouter','venice','packy','onexmodel')$a$,
     $b$a.provider NOT IN ('openrouter','venice','packy','onexmodel','apipaths')$b$),
    ('experience.list_chat_settlement_candidates(text,timestamp with time zone,integer,timestamp with time zone)',
     $a$WHEN p_scan IN ('packy', 'onexmodel') THEN$a$,
     $b$WHEN p_scan IN ('packy', 'onexmodel', 'apipaths') THEN$b$),
    ('admin.validate_llm_relay_provider_config(jsonb)',
     $a$k NOT IN ('packy','onexmodel')$a$,
     $b$k NOT IN ('packy','onexmodel','apipaths')$b$),
    ('admin.validate_llm_relay_provider_config(jsonb)',
     $a$FOREACH provider IN ARRAY ARRAY['packy','onexmodel'] LOOP
    policy := p_value->provider;$a$,
     $b$FOREACH provider IN ARRAY ARRAY['packy','onexmodel','apipaths'] LOOP
    policy := p_value->provider;
    -- Policies published before apipaths exist without this key; absence means defaults.
    IF policy IS NULL AND provider = 'apipaths' THEN CONTINUE; END IF;$b$)
  ) x(signature, anchor, replacement) LOOP
    fn := to_regprocedure(item.signature);
    IF fn IS NULL THEN RAISE EXCEPTION 'apipaths: missing function %', item.signature; END IF;
    SELECT replace(prosrc, E'\r', '') INTO source FROM pg_proc WHERE oid = fn;
    IF position(item.replacement IN source) = 0
       AND cardinality(string_to_array(source, item.anchor)) <> 2 THEN
      RAISE EXCEPTION 'apipaths: anchor drift in % (expected exactly one occurrence)', item.signature;
    END IF;
  END LOOP;

  IF view_oid IS NULL OR (SELECT relkind FROM pg_class WHERE oid = view_oid) <> 'v' THEN
    RAISE EXCEPTION 'apipaths: analytics.llm_call_costs is not an ordinary view';
  END IF;
  view_def := pg_get_viewdef(view_oid, true);
  IF position('apipaths' IN view_def) = 0
     AND cardinality(string_to_array(view_def, 'ARRAY[' || list_old)) <> 3 THEN
    RAISE EXCEPTION 'apipaths: expected exactly two packy/onexmodel lists in analytics.llm_call_costs';
  END IF;

  -- ---------- 2. 三个 provider CHECK 与中转成本 CHECK：旧形态 → 含 apipaths（NOT VALID，事务外再 VALIDATE） ----------
  FOR c IN SELECT * FROM (VALUES
    ('ops.llm_calls'::regclass, 'llm_calls_provider_check'),
    ('experience.chat_generation_attempts'::regclass, 'chat_generation_attempts_provider_check'),
    ('experience.chat_generation_requests'::regclass, 'chat_generation_requests_requested_provider_check'),
    ('ops.llm_calls'::regclass, 'llm_calls_relay_cost_check')
  ) x(rel, con) LOOP
    SELECT pg_get_constraintdef(oid) INTO definition FROM pg_constraint
      WHERE conrelid = c.rel AND conname = c.con AND contype = 'c';
    IF position('apipaths' IN definition) = 0 THEN
      EXECUTE format('ALTER TABLE %s DROP CONSTRAINT %I', c.rel, c.con);
      EXECUTE format('ALTER TABLE %s ADD CONSTRAINT %I %s NOT VALID', c.rel, c.con,
        replace(definition, list_old, list_new));
    END IF;
  END LOOP;

  -- ---------- 3. 函数：按锚点原地替换，替换后必须含 apipaths ----------
  FOR item IN SELECT * FROM (VALUES
    ('admin.validate_model_catalog_core(jsonb)',
     $a$NOT IN ('openrouter', 'venice', 'surplus', 'packy', 'onexmodel')$a$,
     $b$NOT IN ('openrouter', 'venice', 'surplus', 'packy', 'onexmodel', 'apipaths')$b$),
    ('experience.record_llm_call_metadata(uuid,text,jsonb)',
     $a$a.provider NOT IN ('openrouter', 'venice', 'packy', 'onexmodel')$a$,
     $b$a.provider NOT IN ('openrouter', 'venice', 'packy', 'onexmodel', 'apipaths')$b$),
    ('experience.select_chat_generation_delivery(uuid,uuid,text)',
     $a$a.provider NOT IN ('openrouter','venice','packy','onexmodel')$a$,
     $b$a.provider NOT IN ('openrouter','venice','packy','onexmodel','apipaths')$b$),
    ('experience.list_chat_settlement_candidates(text,timestamp with time zone,integer,timestamp with time zone)',
     $a$WHEN p_scan IN ('packy', 'onexmodel') THEN$a$,
     $b$WHEN p_scan IN ('packy', 'onexmodel', 'apipaths') THEN$b$),
    ('admin.validate_llm_relay_provider_config(jsonb)',
     $a$k NOT IN ('packy','onexmodel')$a$,
     $b$k NOT IN ('packy','onexmodel','apipaths')$b$),
    ('admin.validate_llm_relay_provider_config(jsonb)',
     $a$FOREACH provider IN ARRAY ARRAY['packy','onexmodel'] LOOP
    policy := p_value->provider;$a$,
     $b$FOREACH provider IN ARRAY ARRAY['packy','onexmodel','apipaths'] LOOP
    policy := p_value->provider;
    -- Policies published before apipaths exist without this key; absence means defaults.
    IF policy IS NULL AND provider = 'apipaths' THEN CONTINUE; END IF;$b$)
  ) x(signature, anchor, replacement) LOOP
    fn := to_regprocedure(item.signature);
    SELECT replace(prosrc, E'\r', '') INTO source FROM pg_proc WHERE oid = fn;
    IF position(item.replacement IN source) > 0 THEN CONTINUE; END IF;  -- 已替换（重跑）
    definition := replace(pg_get_functiondef(fn), E'\r', '');
    n := cardinality(string_to_array(definition, item.anchor)) - 1;
    IF n <> 1 THEN RAISE EXCEPTION 'apipaths: anchor drift in % (% occurrences)', item.signature, n; END IF;
    EXECUTE replace(definition, item.anchor, item.replacement);
    SELECT replace(prosrc, E'\r', '') INTO source FROM pg_proc WHERE oid = fn;
    IF position(item.replacement IN source) = 0 THEN
      RAISE EXCEPTION 'apipaths: patch did not apply to %', item.signature;
    END IF;
  END LOOP;

  -- ---------- 4. 成本视图：两处 ARRAY['packy','onexmodel'] 扩为含 apipaths（保留 reloptions 与授权） ----------
  IF position('apipaths' IN view_def) = 0 THEN
    SELECT string_agg(format('%I=%L', option_name, option_value), ', ') INTO view_options
      FROM pg_options_to_table((SELECT reloptions FROM pg_class WHERE oid = view_oid));
    EXECUTE format('CREATE OR REPLACE VIEW %s%s AS %s', view_oid,
      CASE WHEN view_options IS NULL THEN '' ELSE format(' WITH (%s)', view_options) END,
      replace(view_def, 'ARRAY[' || list_old, 'ARRAY[' || list_new));
  END IF;

  -- ---------- 5. 事后核对 ----------
  IF position('apipaths' IN pg_get_viewdef('analytics.llm_call_costs'::regclass, true)) = 0 THEN
    RAISE EXCEPTION 'apipaths: cost view patch did not apply';
  END IF;
  PERFORM admin.validate_llm_relay_provider_config('{"packy":{},"onexmodel":{}}'::jsonb);
  PERFORM admin.validate_llm_relay_provider_config('{"packy":{},"onexmodel":{},"apipaths":{}}'::jsonb);
END
$apipaths_expand$;

NOTIFY pgrst, 'reload schema';
COMMIT;

-- 事务外校验：VALIDATE 只拿 SHARE UPDATE EXCLUSIVE，不挡写入；已 VALID 的重复执行无变化。
SET statement_timeout = '300s';
ALTER TABLE ops.llm_calls VALIDATE CONSTRAINT llm_calls_provider_check;
ALTER TABLE ops.llm_calls VALIDATE CONSTRAINT llm_calls_relay_cost_check;
ALTER TABLE experience.chat_generation_attempts VALIDATE CONSTRAINT chat_generation_attempts_provider_check;
ALTER TABLE experience.chat_generation_requests VALIDATE CONSTRAINT chat_generation_requests_requested_provider_check;
RESET statement_timeout;

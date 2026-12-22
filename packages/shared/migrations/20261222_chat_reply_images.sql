-- Domain: experience + billing + admin
-- 对话页生图：角色回复下方的图片按钮。设计：.trellis/tasks/12-22-chat-image/design.md。
--
--   1. experience.chat_reply_images（E）：每画一次一行，追加写，旧图不删；id 同时是 billing.usage_charges.id。
--      只由下面三个函数写；后端直连读。随消息 / 会话删除。
--   2. 私有桶 chat-reply-images：图是私密对话的画面，只发签名地址（语音那个桶是公开的，不照抄）。
--   3. billing.usage_charges 的 kind 加 'chat_image'（先 NOT VALID，提交后 VALIDATE，不拿重锁扫表）。
--      流水沿用已有类型 image_generation，不改 apply_wallet_debit 与流水约束。
--   4. 三个原子函数，只授 service_role：
--        billing.open_chat_image    受理：收掉本人过期任务、限并发、占免费次数或预检余额、记报价、建 pending
--        billing.settle_chat_image  出图：按冻结报价扣费或用掉免费次数，同一事务置 ready
--        billing.fail_chat_image    没画出来：置 failed、计费记录关成 failed、退免费次数
--   5. admin.managed_config_keys 登记 chat_image_config / chat_image_gate_prompt / chat_image_writer_prompt。
--
-- 纯新增，不改已有数据。旧后端不调用新函数，先执行无影响。
-- 发布：TEST → 生产；先迁移并确认生效，再部署后端与前端；最后在运营平台发布提示词与配置才会出现按钮。
-- 重跑：每一步已完成即跳过。
-- 验证：bash scripts/test-chat-reply-images-migration.sh
-- 回滚（forward-fix 优先）：停用 = 运营平台把 chat_image_config.enabled 关掉。表、函数、约束保留无害；
--   已扣费的 usage_charges / wallet_ledger 是资金事实，不删。

BEGIN;
SET LOCAL lock_timeout = '5s';
SET LOCAL statement_timeout = '60s';

DO $preflight$
BEGIN
  IF to_regclass('experience.chat_history') IS NULL OR to_regclass('experience.chat_sessions') IS NULL
     OR to_regclass('billing.usage_charges') IS NULL OR to_regclass('billing.feature_free_trials') IS NULL
     OR to_regprocedure('billing.apply_wallet_debit(uuid,text,text,numeric,text,text,text,jsonb)') IS NULL
     OR to_regprocedure('billing.reserve_feature_free_trial(uuid,text,text,integer)') IS NULL
     OR to_regprocedure('billing.consume_feature_free_trial(uuid,text,text)') IS NULL
     OR to_regprocedure('billing.release_feature_free_trial(uuid,text,text)') IS NULL
     OR to_regprocedure('admin.validate_json_object_config(jsonb,text)') IS NULL THEN
    RAISE EXCEPTION 'chat_reply_images: prerequisite objects missing';
  END IF;
  IF strpos(pg_get_functiondef('billing.apply_wallet_debit(uuid,text,text,numeric,text,text,text,jsonb)'::regprocedure),
            '''image_generation''') = 0 THEN
    RAISE EXCEPTION 'chat_reply_images: apply_wallet_debit no longer accepts image_generation';
  END IF;
END
$preflight$;

-- ── 1. 图片表 ────────────────────────────────────────────────────────────────
CREATE TABLE IF NOT EXISTS experience.chat_reply_images (
  id              uuid PRIMARY KEY,
  message_id      uuid NOT NULL REFERENCES experience.chat_history(id) ON DELETE CASCADE,
  session_id      uuid NOT NULL REFERENCES experience.chat_sessions(id) ON DELETE CASCADE,
  user_id         uuid NOT NULL REFERENCES app_core.users(id) ON DELETE CASCADE,
  status          text NOT NULL DEFAULT 'pending',
  custom_text     text NULL,
  prompt_snapshot jsonb NOT NULL DEFAULT '{}'::jsonb,
  draw_count   integer NOT NULL DEFAULT 0,
  storage_path    text NULL,
  width           integer NULL,
  height          integer NULL,
  error_code      text NULL,
  created_at      timestamptz NOT NULL DEFAULT now(),
  updated_at      timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT chat_reply_images_status_check CHECK (status IN ('pending', 'ready', 'failed')),
  CONSTRAINT chat_reply_images_custom_text_check CHECK (custom_text IS NULL OR char_length(custom_text) BETWEEN 1 AND 40),
  CONSTRAINT chat_reply_images_prompt_snapshot_check CHECK (jsonb_typeof(prompt_snapshot) = 'object'),
  CONSTRAINT chat_reply_images_draw_count_check CHECK (draw_count BETWEEN 0 AND 5),
  CONSTRAINT chat_reply_images_ready_shape_check CHECK (
    status <> 'ready'
    OR (storage_path IS NOT NULL AND width IS NOT NULL AND width > 0 AND height IS NOT NULL AND height > 0)
  )
);
-- 同一条回复同时只能画一张；并发连点撞这里
CREATE UNIQUE INDEX IF NOT EXISTS chat_reply_images_message_pending_key
  ON experience.chat_reply_images (message_id) WHERE status = 'pending';
CREATE INDEX IF NOT EXISTS chat_reply_images_session_idx ON experience.chat_reply_images (session_id, created_at);
CREATE INDEX IF NOT EXISTS chat_reply_images_message_idx ON experience.chat_reply_images (message_id);
CREATE INDEX IF NOT EXISTS chat_reply_images_user_idx ON experience.chat_reply_images (user_id);

ALTER TABLE experience.chat_reply_images ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON experience.chat_reply_images FROM PUBLIC, anon, authenticated;
GRANT SELECT ON experience.chat_reply_images TO service_role;

COMMENT ON TABLE experience.chat_reply_images IS
  '对话页生图：每画一次一行（追加，旧图不删），回复下显示最新一张 ready。只由 billing.open/settle/fail_chat_image 写。';
COMMENT ON COLUMN experience.chat_reply_images.id IS '同时是 billing.usage_charges.id（kind=chat_image）与免费次数的 reference_id';
COMMENT ON COLUMN experience.chat_reply_images.custom_text IS '玩家「改画面」写的一句话；NULL = 直接按回复画';
COMMENT ON COLUMN experience.chat_reply_images.prompt_snapshot IS
  '最后一次出图用的提示词，排查「为什么画成这样」用；键：moment, prompt, negative, enhanced_prompt, rating, seed, model';

-- ── 2. 私有桶 ────────────────────────────────────────────────────────────────
INSERT INTO storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
VALUES ('chat-reply-images', 'chat-reply-images', false, 20971520, ARRAY['image/png', 'image/jpeg', 'image/webp'])
ON CONFLICT (id) DO UPDATE
SET public = false, file_size_limit = EXCLUDED.file_size_limit, allowed_mime_types = EXCLUDED.allowed_mime_types;

-- ── 3. 计费记录类型：保留现有表达式，只追加一个值 ───────────────────────────────
DO $charge_kind$
DECLARE
  v_expression text;
BEGIN
  SELECT pg_get_expr(conbin, conrelid) INTO v_expression FROM pg_constraint
    WHERE conrelid = 'billing.usage_charges'::regclass AND conname = 'usage_charges_kind_check' AND contype = 'c';
  IF v_expression IS NULL THEN
    RAISE EXCEPTION 'chat_reply_images: usage charge kind constraint missing';
  END IF;
  IF strpos(v_expression, '''chat_image''::text') = 0 THEN
    ALTER TABLE billing.usage_charges DROP CONSTRAINT usage_charges_kind_check;
    EXECUTE format(
      'ALTER TABLE billing.usage_charges ADD CONSTRAINT usage_charges_kind_check CHECK ((%s) OR kind = %L) NOT VALID',
      v_expression, 'chat_image');
  END IF;
END
$charge_kind$;

-- ── 4a. 没画出来 ─────────────────────────────────────────────────────────────
CREATE OR REPLACE FUNCTION billing.fail_chat_image(
  p_image_id uuid,
  p_user_id uuid,
  p_error_code text,
  p_draw_count integer DEFAULT 0,
  p_prompt_snapshot jsonb DEFAULT NULL
) RETURNS boolean
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog
AS $$
DECLARE
  v_mode text;
BEGIN
  IF p_image_id IS NULL OR p_user_id IS NULL OR btrim(COALESCE(p_error_code, '')) = '' THEN
    RAISE EXCEPTION 'invalid chat image failure input' USING ERRCODE = '22023';
  END IF;

  -- 只收 pending：已经 ready 的图不能被迟到的失败改掉
  UPDATE experience.chat_reply_images
  SET status = 'failed',
      error_code = left(btrim(p_error_code), 80),
      draw_count = GREATEST(draw_count, LEAST(GREATEST(COALESCE(p_draw_count, 0), 0), 5)),
      prompt_snapshot = COALESCE(p_prompt_snapshot, prompt_snapshot),
      updated_at = now()
  WHERE id = p_image_id AND user_id = p_user_id AND status = 'pending';
  IF NOT FOUND THEN
    RETURN false;
  END IF;

  UPDATE billing.usage_charges
  SET status = 'failed', settled_at = now(), updated_at = now()
  WHERE id = p_image_id AND user_id = p_user_id AND kind = 'chat_image' AND status = 'quoted'
  RETURNING billing_mode INTO v_mode;

  IF v_mode = 'free_trial' THEN
    PERFORM billing.release_feature_free_trial(p_user_id, 'basic_image', p_image_id::text);
  END IF;
  RETURN true;
END;
$$;

-- ── 4b. 受理 ─────────────────────────────────────────────────────────────────
-- 价格由后端按会员状态算好传入（p_price），在这里冻结；免费次数优先，用完才收费。
CREATE OR REPLACE FUNCTION billing.open_chat_image(
  p_image_id uuid,
  p_user_id uuid,
  p_session_id uuid,
  p_message_id uuid,
  p_custom_text text,
  p_price numeric,
  p_price_snapshot jsonb,
  p_max_pending integer,
  p_stale_seconds integer
) RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog
AS $$
DECLARE
  v_price numeric(14,1) := round(COALESCE(p_price, 0), 1);
  v_stale interval := make_interval(secs => LEAST(GREATEST(COALESCE(p_stale_seconds, 260), 60), 3600));
  v_stale_id uuid;
  v_trial jsonb;
  v_mode text;
  v_available numeric(14,1);
  v_image experience.chat_reply_images%ROWTYPE;
BEGIN
  IF p_image_id IS NULL OR p_user_id IS NULL OR p_session_id IS NULL OR p_message_id IS NULL
     OR v_price <= 0 OR v_price <> trunc(v_price) OR COALESCE(p_max_pending, 0) < 1
     OR jsonb_typeof(COALESCE(p_price_snapshot, '{}'::jsonb)) <> 'object' THEN
    RAISE EXCEPTION 'invalid chat image input' USING ERRCODE = '22023';
  END IF;
  IF NOT EXISTS (
    SELECT 1 FROM experience.chat_history h
    JOIN experience.chat_sessions s ON s.id = h.session_id
    WHERE h.id = p_message_id AND h.session_id = p_session_id AND s.user_id = p_user_id
  ) THEN
    RAISE EXCEPTION 'chat image message not found or owner mismatch' USING ERRCODE = '42501';
  END IF;

  PERFORM pg_advisory_xact_lock(hashtextextended('chat_image:' || p_user_id::text, 0));

  -- 部署重启会丢掉在途任务，这里顺手收掉本人过期的，腾出并发位和免费次数
  FOR v_stale_id IN
    SELECT id FROM experience.chat_reply_images
    WHERE user_id = p_user_id AND status = 'pending' AND created_at < now() - v_stale
  LOOP
    PERFORM billing.fail_chat_image(v_stale_id, p_user_id, 'chat_image_stalled');
  END LOOP;

  IF EXISTS (SELECT 1 FROM experience.chat_reply_images WHERE message_id = p_message_id AND status = 'pending') THEN
    RETURN jsonb_build_object('status', 'already_generating');
  END IF;
  IF (SELECT count(*) FROM experience.chat_reply_images WHERE user_id = p_user_id AND status = 'pending') >= p_max_pending THEN
    RETURN jsonb_build_object('status', 'too_many');
  END IF;

  -- 免费次数要占得比任务过期更久，否则刚好卡点画好会用不掉
  v_trial := billing.reserve_feature_free_trial(
    p_user_id, 'basic_image', p_image_id::text, (extract(epoch FROM v_stale)::integer) + 60);
  IF COALESCE((v_trial ->> 'ok')::boolean, false) THEN
    v_mode := 'free_trial';
  ELSIF v_trial ->> 'code' = 'FEATURE_FREE_TRIAL_EXHAUSTED' THEN
    v_mode := 'paid';
    -- 聊天正在进行的那一轮占住的星尘不算可用，和扣款函数同一口径
    SELECT COALESCE((SELECT main_credits FROM billing.user_wallets WHERE user_id = p_user_id), 0)
           - COALESCE((SELECT sum(reserved_main_credits) FROM billing.usage_charges
                       WHERE user_id = p_user_id AND reserved_main_credits > 0), 0)
      INTO v_available;
    IF v_available < v_price THEN
      RETURN jsonb_build_object('status', 'insufficient', 'required', v_price, 'available', GREATEST(v_available, 0));
    END IF;
  ELSE
    RAISE EXCEPTION 'chat image free trial reservation failed: %', v_trial ->> 'code' USING ERRCODE = 'P0001';
  END IF;

  INSERT INTO billing.usage_charges (
    id, user_id, kind, subject_id, status, billing_mode, wallet_policy, quoted_credits, charged_credits, quote
  ) VALUES (
    p_image_id, p_user_id, 'chat_image', p_session_id, 'quoted', v_mode, 'main_only',
    CASE WHEN v_mode = 'paid' THEN v_price ELSE 0 END, 0,
    jsonb_build_object('snapshot', COALESCE(p_price_snapshot, '{}'::jsonb)
      || CASE WHEN v_mode = 'free_trial'
           THEN jsonb_build_object('free_trial_ordinal', v_trial #> '{fact,ordinal}') ELSE '{}'::jsonb END)
  );
  INSERT INTO experience.chat_reply_images (id, message_id, session_id, user_id, custom_text)
  VALUES (p_image_id, p_message_id, p_session_id, p_user_id, NULLIF(btrim(COALESCE(p_custom_text, '')), ''))
  RETURNING * INTO v_image;

  RETURN jsonb_build_object('status', 'opened', 'billing_mode', v_mode, 'image', to_jsonb(v_image));
END;
$$;

-- ── 4c. 出图结算 ─────────────────────────────────────────────────────────────
CREATE OR REPLACE FUNCTION billing.settle_chat_image(
  p_image_id uuid,
  p_user_id uuid,
  p_storage_path text,
  p_width integer,
  p_height integer,
  p_draw_count integer,
  p_prompt_snapshot jsonb
) RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog
AS $$
DECLARE
  v_image experience.chat_reply_images%ROWTYPE;
  v_charge billing.usage_charges%ROWTYPE;
  v_trial jsonb;
  v_debit jsonb;
  v_status text;
BEGIN
  IF p_image_id IS NULL OR p_user_id IS NULL OR btrim(COALESCE(p_storage_path, '')) = ''
     OR COALESCE(p_width, 0) <= 0 OR COALESCE(p_height, 0) <= 0 THEN
    RAISE EXCEPTION 'invalid chat image settlement input' USING ERRCODE = '22023';
  END IF;

  SELECT * INTO v_image FROM experience.chat_reply_images WHERE id = p_image_id FOR UPDATE;
  IF NOT FOUND OR v_image.user_id <> p_user_id THEN
    RAISE EXCEPTION 'chat image not found or owner mismatch' USING ERRCODE = '42501';
  END IF;
  IF v_image.status = 'ready' THEN
    RETURN jsonb_build_object('status', 'already_settled');
  END IF;
  IF v_image.status <> 'pending' THEN
    -- 过期收掉以后才画好：不扣费，由后端删图
    RETURN jsonb_build_object('status', 'not_pending');
  END IF;

  SELECT * INTO v_charge FROM billing.usage_charges
    WHERE id = p_image_id AND user_id = p_user_id AND kind = 'chat_image' FOR UPDATE;
  IF NOT FOUND OR v_charge.status <> 'quoted' THEN
    RAISE EXCEPTION 'chat image quote missing' USING ERRCODE = '55000';
  END IF;

  IF v_charge.billing_mode = 'free_trial' THEN
    v_trial := billing.consume_feature_free_trial(p_user_id, 'basic_image', p_image_id::text);
    IF COALESCE((v_trial ->> 'ok')::boolean, false) IS NOT TRUE THEN
      PERFORM billing.fail_chat_image(p_image_id, p_user_id, 'chat_image_free_trial_invalid', p_draw_count, p_prompt_snapshot);
      RETURN jsonb_build_object('status', 'free_trial_invalid');
    END IF;
    UPDATE billing.usage_charges SET status = 'free', settled_at = now(), updated_at = now() WHERE id = p_image_id;
    v_status := 'free';
  ELSE
    BEGIN
      v_debit := billing.apply_wallet_debit(
        p_user_id, 'chat_image:' || p_image_id::text, 'main_only', v_charge.quoted_credits,
        'image_generation', 'image_generation', p_image_id::text, '{}'::jsonb);
    EXCEPTION WHEN raise_exception THEN
      IF SQLERRM <> 'MAIN_CREDITS_INSUFFICIENT' THEN
        RAISE;
      END IF;
      PERFORM billing.fail_chat_image(p_image_id, p_user_id, 'chat_image_insufficient_balance', p_draw_count, p_prompt_snapshot);
      RETURN jsonb_build_object('status', 'insufficient');
    END;
    UPDATE billing.usage_charges
    SET status = 'charged', charged_credits = v_charge.quoted_credits,
        debit_ledger_id = (v_debit ->> 'ledger_id')::uuid, settled_at = now(), updated_at = now()
    WHERE id = p_image_id;
    v_status := 'charged';
  END IF;

  UPDATE experience.chat_reply_images
  SET status = 'ready', storage_path = btrim(p_storage_path), width = p_width, height = p_height,
      draw_count = LEAST(GREATEST(COALESCE(p_draw_count, 1), 1), 5),
      prompt_snapshot = COALESCE(p_prompt_snapshot, '{}'::jsonb), error_code = NULL, updated_at = now()
  WHERE id = p_image_id;

  RETURN jsonb_build_object('status', v_status, 'charged_credits', CASE WHEN v_status = 'charged' THEN v_charge.quoted_credits ELSE 0 END);
END;
$$;

DO $grants$
DECLARE
  v_fn text;
BEGIN
  FOREACH v_fn IN ARRAY ARRAY[
    'billing.open_chat_image(uuid,uuid,uuid,uuid,text,numeric,jsonb,integer,integer)',
    'billing.settle_chat_image(uuid,uuid,text,integer,integer,integer,jsonb)',
    'billing.fail_chat_image(uuid,uuid,text,integer,jsonb)'
  ] LOOP
    EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC, anon, authenticated', v_fn);
    EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO service_role', v_fn);
  END LOOP;
END
$grants$;

COMMENT ON FUNCTION billing.open_chat_image(uuid,uuid,uuid,uuid,text,numeric,jsonb,integer,integer) IS
  '对话页生图受理：并发上限、占免费次数或预检余额、冻结报价、建 pending 行，同一事务。';
COMMENT ON FUNCTION billing.settle_chat_image(uuid,uuid,text,integer,integer,integer,jsonb) IS
  '对话页生图出图结算：按冻结报价扣费或用掉免费次数并置 ready，同一事务；重复调用不重复扣。';
COMMENT ON FUNCTION billing.fail_chat_image(uuid,uuid,text,integer,jsonb) IS
  '对话页生图没画出来：置 failed、计费记录关成 failed、退免费次数；只收 pending。';

-- ── 5. 运营平台配置 key ──────────────────────────────────────────────────────
INSERT INTO admin.managed_config_keys (config_key, managed_via, value_kind, max_text_chars, validator, note)
VALUES
  ('chat_image_config', 'operations_config', 'json', NULL, 'admin.validate_json_object_config(jsonb,text)',
   '对话页生图：开关、价格、模型与出图参数'),
  ('chat_image_gate_prompt', 'operations_config', 'text', 12000, NULL,
   '对话页生图：画之前的未成年判断提示词；没有发布可用版本时功能关闭；输出格式由代码固定'),
  ('chat_image_writer_prompt', 'operations_config', 'text', 12000, NULL,
   '对话页生图：写画面词提示词；没有发布可用版本时功能关闭；输出格式与示例由代码固定')
ON CONFLICT (config_key) DO UPDATE
SET managed_via = EXCLUDED.managed_via, retired_at = NULL, value_kind = EXCLUDED.value_kind,
    max_text_chars = EXCLUDED.max_text_chars, validator = EXCLUDED.validator, note = EXCLUDED.note;

DO $verify_keys$
DECLARE
  v_key text;
BEGIN
  PERFORM admin.validate_managed_config_value('chat_image_config', '{"enabled": false}'::jsonb, NULL);
  FOREACH v_key IN ARRAY ARRAY['chat_image_gate_prompt', 'chat_image_writer_prompt'] LOOP
    PERFORM admin.validate_managed_config_value(v_key, NULL, '你是分镜师。');
    BEGIN
      PERFORM admin.validate_managed_config_value(v_key, NULL, U&'\3000 ');
      RAISE EXCEPTION '%: blank text accepted', v_key;
    EXCEPTION WHEN sqlstate '22023' THEN NULL;
    END;
  END LOOP;
END
$verify_keys$;

COMMIT;

-- 3b. 校验约束（SHARE UPDATE EXCLUSIVE，不挡读写）
SET lock_timeout = '5s';
SET statement_timeout = '300s';
ALTER TABLE billing.usage_charges VALIDATE CONSTRAINT usage_charges_kind_check;

DO $postflight$
DECLARE
  v_fn regprocedure;
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conrelid = 'billing.usage_charges'::regclass
                 AND conname = 'usage_charges_kind_check' AND convalidated
                 AND strpos(pg_get_constraintdef(oid), '''chat_image''::text') > 0
                 AND strpos(pg_get_constraintdef(oid), '''chat_text''::text') > 0) THEN
    RAISE EXCEPTION 'postflight: usage charge kind not widened / validated';
  END IF;
  FOREACH v_fn IN ARRAY ARRAY[
    'billing.open_chat_image(uuid,uuid,uuid,uuid,text,numeric,jsonb,integer,integer)'::regprocedure,
    'billing.settle_chat_image(uuid,uuid,text,integer,integer,integer,jsonb)'::regprocedure,
    'billing.fail_chat_image(uuid,uuid,text,integer,jsonb)'::regprocedure
  ] LOOP
    IF has_function_privilege('anon', v_fn, 'EXECUTE') OR has_function_privilege('authenticated', v_fn, 'EXECUTE')
       OR NOT has_function_privilege('service_role', v_fn, 'EXECUTE') THEN
      RAISE EXCEPTION 'postflight: % privileges differ', v_fn;
    END IF;
  END LOOP;
  IF has_table_privilege('anon', 'experience.chat_reply_images', 'SELECT')
     OR has_table_privilege('authenticated', 'experience.chat_reply_images', 'SELECT') THEN
    RAISE EXCEPTION 'postflight: chat_reply_images exposed to API roles';
  END IF;
  IF (SELECT public FROM storage.buckets WHERE id = 'chat-reply-images') IS DISTINCT FROM false THEN
    RAISE EXCEPTION 'postflight: chat-reply-images bucket is not private';
  END IF;
END
$postflight$;

NOTIFY pgrst, 'reload schema';

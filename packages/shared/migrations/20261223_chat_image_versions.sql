-- Domain: experience + billing
-- 对话页生图：玩家能回到这条回复画过的任意一张，从那张接着改。
--
--   1. experience.chat_reply_images 加两列（表的坐标不变，E）：
--        base_image_id  这张是从哪张改来的，受理时一次写入，之后不变
--        shown_at       玩家上次选中它的时间（主人可改的展示属性）；回复下显示「画好时间与选中时间」最晚的那张
--   2. billing.open_chat_image 末尾加 p_base_image_id（默认 NULL），其余正文与 20261222_chat_reply_images.sql 相同。
--
-- 兼容：旧后端按 9 个参数调用，仍落到新函数；旧行两列都是 NULL，等于「从前一张改来、没有另选过」。
-- 锁：表只有几十行，加列和外键瞬间完成。
-- 发布：TEST → 生产；先迁移并确认生效，再部署后端。重跑安全。
-- 验证：bash scripts/test-chat-reply-images-migration.sh
-- 回滚（forward-fix 优先）：两列和新参数留着对旧后端无害，不需要回退。

BEGIN;
SET LOCAL lock_timeout = '5s';
SET LOCAL statement_timeout = '60s';

DO $preflight$
BEGIN
  IF to_regclass('experience.chat_reply_images') IS NULL
     OR to_regprocedure('billing.fail_chat_image(uuid,uuid,text,integer,jsonb)') IS NULL THEN
    RAISE EXCEPTION 'chat_image_versions: run 20261222_chat_reply_images.sql first';
  END IF;
END
$preflight$;

ALTER TABLE experience.chat_reply_images
  ADD COLUMN IF NOT EXISTS base_image_id uuid NULL REFERENCES experience.chat_reply_images(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS shown_at timestamptz NULL;
-- 删消息会级联删图，外键要按这一列反查
CREATE INDEX IF NOT EXISTS chat_reply_images_base_idx
  ON experience.chat_reply_images (base_image_id) WHERE base_image_id IS NOT NULL;

COMMENT ON COLUMN experience.chat_reply_images.base_image_id IS
  '从同一条回复的哪张图改来的；NULL = 这条回复的第一张，或 2026-12-23 前画的（当作从前一张改来）';
COMMENT ON COLUMN experience.chat_reply_images.shown_at IS
  '玩家上次在大图页选中它的时间；回复下显示 greatest(updated_at, shown_at) 最晚的一张。由 ChatReplyImageRepository.choose 写';
COMMENT ON TABLE experience.chat_reply_images IS
  '对话页生图：每画一次一行（追加，旧图不删），回复下显示玩家选中的或最新画好的一张。除 shown_at 外只由 billing.open/settle/fail_chat_image 写。';

DROP FUNCTION IF EXISTS billing.open_chat_image(uuid,uuid,uuid,uuid,text,numeric,jsonb,integer,integer);
CREATE OR REPLACE FUNCTION billing.open_chat_image(
  p_image_id uuid,
  p_user_id uuid,
  p_session_id uuid,
  p_message_id uuid,
  p_custom_text text,
  p_price numeric,
  p_price_snapshot jsonb,
  p_max_pending integer,
  p_stale_seconds integer,
  p_base_image_id uuid DEFAULT NULL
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

  -- 只能从同一条回复里画好的图接着改
  IF p_base_image_id IS NOT NULL AND NOT EXISTS (
    SELECT 1 FROM experience.chat_reply_images b
    WHERE b.id = p_base_image_id AND b.message_id = p_message_id AND b.user_id = p_user_id AND b.status = 'ready'
  ) THEN
    RETURN jsonb_build_object('status', 'bad_base');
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
  INSERT INTO experience.chat_reply_images (id, message_id, session_id, user_id, custom_text, base_image_id)
  VALUES (p_image_id, p_message_id, p_session_id, p_user_id, NULLIF(btrim(COALESCE(p_custom_text, '')), ''),
    p_base_image_id)
  RETURNING * INTO v_image;

  RETURN jsonb_build_object('status', 'opened', 'billing_mode', v_mode, 'image', to_jsonb(v_image));
END;
$$;

REVOKE ALL ON FUNCTION billing.open_chat_image(uuid,uuid,uuid,uuid,text,numeric,jsonb,integer,integer,uuid)
  FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION billing.open_chat_image(uuid,uuid,uuid,uuid,text,numeric,jsonb,integer,integer,uuid)
  TO service_role;
COMMENT ON FUNCTION billing.open_chat_image(uuid,uuid,uuid,uuid,text,numeric,jsonb,integer,integer,uuid) IS
  '对话页生图受理：校验从哪张改、并发上限、占免费次数或预检余额、冻结报价、建 pending 行，同一事务。';

COMMIT;

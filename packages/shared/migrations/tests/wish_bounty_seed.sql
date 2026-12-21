-- 20261219_wish_bounty.sql 的虚构种子与测试辅助（只用于一次性本地库）。
-- 用户：
--   owner  0001 许愿人：充值 5000 + 作者分成 200（验证扣款先吃分成池、退款原路恢复）
--   poor   0002 只有 100，发 3000 悬赏应整条失败
--   c1/c2/c3 0011/0012/0013 三位作者；supporter 0021
-- 部分辅助函数引用迁移后才有的表：建函数时不校验函数体。
SET check_function_bodies = off;
CREATE SCHEMA wbt;
GRANT USAGE ON SCHEMA wbt TO service_role;

INSERT INTO app_core.users (id, display_name, tg_first_name) VALUES
  ('00000000-0000-4000-8000-000000000001', NULL, '小林'),
  ('00000000-0000-4000-8000-000000000002', NULL, NULL),
  ('00000000-0000-4000-8000-000000000011', '作者一', NULL),
  ('00000000-0000-4000-8000-000000000012', '作者二', NULL),
  ('00000000-0000-4000-8000-000000000013', '作者三', NULL),
  ('00000000-0000-4000-8000-000000000021', NULL, NULL);

SELECT billing.grant_bonus_credits('00000000-0000-4000-8000-000000000001', 5000, 'adjustment', 'seed', 'seed-owner', '{}'::jsonb);
SELECT billing.grant_bonus_credits('00000000-0000-4000-8000-000000000001', 200, 'creator_reward', 'llm_creator_reward', 'seed-owner-cr', '{}'::jsonb);
SELECT billing.grant_bonus_credits('00000000-0000-4000-8000-000000000002', 100, 'adjustment', 'seed', 'seed-poor', '{}'::jsonb);

-- 一张公开上架的作者卡；p_published_at 是首次发布时间。
CREATE FUNCTION wbt.card(p_id uuid, p_owner uuid, p_name text, p_published_at timestamptz)
RETURNS uuid LANGUAGE plpgsql AS $$
BEGIN
  INSERT INTO app_core.characters (id, name, description) VALUES (p_id, p_name, p_name || ' 的简介');
  INSERT INTO app_core.character_creations (character_id, owner_user_id, state, visibility, approved_revision)
    VALUES (p_id, p_owner, 'ready', 'public', 1);
  INSERT INTO app_core.character_listings (character_id, enabled) VALUES (p_id, true);
  INSERT INTO app_core.character_versions (character_id, audience, created_at) VALUES
    (p_id, 'owner', p_published_at - interval '1 hour'),
    (p_id, 'published', p_published_at);
  RETURN p_id;
END $$;

-- 许愿人和某张卡在某会话的一轮（status/revision 可变，用来验证轮数口径）。
CREATE FUNCTION wbt.turn(p_session uuid, p_user uuid, p_card uuid, p_turn integer, p_revision integer,
  p_status text DEFAULT 'success', p_inherited integer DEFAULT 0)
RETURNS void LANGUAGE plpgsql AS $$
BEGIN
  INSERT INTO experience.chat_sessions (id, user_id, character_id, branch_inherited_turns)
    VALUES (p_session, p_user, p_card, p_inherited) ON CONFLICT (id) DO NOTHING;
  INSERT INTO experience.chat_history (user_id, character_id, session_id, turn_index, revision, status)
    VALUES (p_user, p_card, p_session, p_turn, p_revision, p_status);
END $$;

-- 以 service_role 身份执行一条语句，期望失败且 SQLSTATE / message 符合。
CREATE FUNCTION wbt.expect_error(p_sql text, p_state text, p_message text DEFAULT NULL)
RETURNS void LANGUAGE plpgsql AS $$
BEGIN
  BEGIN
    EXECUTE p_sql;
  EXCEPTION WHEN OTHERS THEN
    IF SQLSTATE <> p_state OR (p_message IS NOT NULL AND SQLERRM <> p_message) THEN
      RAISE EXCEPTION 'expected % %, got % %: %', p_state, coalesce(p_message, ''), SQLSTATE, SQLERRM, p_sql;
    END IF;
    RETURN;
  END;
  RAISE EXCEPTION 'expected failure % %, but succeeded: %', p_state, coalesce(p_message, ''), p_sql;
END $$;

CREATE FUNCTION wbt.wallet(p_user uuid) RETURNS text LANGUAGE sql AS $$
  SELECT main_credits::text || '/' || creator_reward_credits::text FROM billing.user_wallets WHERE user_id = p_user
$$;

CREATE FUNCTION wbt.assert(p_ok boolean, p_what text) RETURNS void LANGUAGE plpgsql AS $$
BEGIN
  IF p_ok IS DISTINCT FROM true THEN RAISE EXCEPTION 'assert failed: %', p_what; END IF;
END $$;

-- 把某条悬赏的征集期/分配期拨到已到期。
CREATE FUNCTION wbt.expire_collect(p_wish uuid) RETURNS void LANGUAGE sql AS $$
  UPDATE billing.wish_bounties SET collect_ends_at = now() - interval '1 second',
    allocate_ends_at = now() + interval '3 days' WHERE wish_id = p_wish
$$;
CREATE FUNCTION wbt.expire_allocate(p_wish uuid) RETURNS void LANGUAGE sql AS $$
  UPDATE billing.wish_bounties SET collect_ends_at = now() - interval '3 days',
    allocate_ends_at = now() - interval '1 second' WHERE wish_id = p_wish
$$;

GRANT EXECUTE ON ALL FUNCTIONS IN SCHEMA wbt TO service_role;

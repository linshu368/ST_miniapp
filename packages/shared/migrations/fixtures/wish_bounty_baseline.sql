-- 20261219_wish_bounty.sql 的本地验证底座（只用于一次性隔离本地库，不连任何远端）。
-- 前置：先加载 creator_reward_no_secondary_baseline.sql 并执行 20261216_creator_reward_no_secondary.sql，
-- 得到生产现行 billing（脚本会核对 apply_wallet_debit / grant_bonus_credits 的 prosrc md5 与生产一致）。
-- 本文件补齐心愿链路依赖：生产 2026-12-18 只读采集的表结构（列、默认值、CHECK、索引）与函数原文；
-- 心愿四个函数取自 20261102_character_wishes.sql 并按 11-23 改名（miniapp_features → features），
-- prosrc md5 与生产一致（脚本核对）。与本功能无关的列省略。

CREATE SCHEMA IF NOT EXISTS features;
CREATE SCHEMA IF NOT EXISTS admin;
GRANT USAGE ON SCHEMA features TO service_role;


-- 生产与 TEST 的流水类型约束都是 NOT VALID（12-18 采集），12-16 底座里是已验证的；照生产改回 NOT VALID。
DO $$
DECLARE v_expr text;
BEGIN
  SELECT pg_get_expr(conbin, conrelid) INTO v_expr FROM pg_constraint
   WHERE conrelid = 'billing.wallet_ledger'::regclass AND conname = 'wallet_ledger_entry_type_check';
  ALTER TABLE billing.wallet_ledger DROP CONSTRAINT wallet_ledger_entry_type_check;
  EXECUTE format('ALTER TABLE billing.wallet_ledger ADD CONSTRAINT wallet_ledger_entry_type_check CHECK (%s) NOT VALID', v_expr);
END $$;

ALTER TABLE app_core.users
  ADD COLUMN tg_username text,
  ADD COLUMN tg_first_name text,
  ADD COLUMN tg_last_name text,
  ADD COLUMN tg_avatar_url text,
  ADD COLUMN display_name text,
  ADD COLUMN custom_avatar_url text;

ALTER TABLE app_core.characters
  ADD COLUMN description text NOT NULL DEFAULT '',
  ADD COLUMN avatar_url text NOT NULL DEFAULT '',
  ADD COLUMN created_at timestamp without time zone NOT NULL DEFAULT now();

CREATE TABLE app_core.character_versions (
  id uuid NOT NULL DEFAULT gen_random_uuid() PRIMARY KEY,
  character_id uuid NOT NULL REFERENCES app_core.characters(id) ON DELETE CASCADE,
  audience text NOT NULL,
  source_revision integer NOT NULL DEFAULT 1,
  created_at timestamp with time zone NOT NULL DEFAULT now()
);

CREATE TABLE app_core.character_creations (
  character_id uuid NOT NULL PRIMARY KEY REFERENCES app_core.characters(id) ON DELETE CASCADE,
  owner_user_id uuid NOT NULL REFERENCES app_core.users(id) ON DELETE CASCADE,
  state text NOT NULL DEFAULT 'draft'::text,
  visibility text NOT NULL DEFAULT 'private'::text,
  approved_revision integer,
  created_at timestamp with time zone NOT NULL DEFAULT now()
);

CREATE TABLE app_core.character_listings (
  character_id uuid NOT NULL PRIMARY KEY REFERENCES app_core.characters(id) ON DELETE CASCADE,
  enabled boolean NOT NULL DEFAULT false,
  archived_at timestamp without time zone
);

CREATE OR REPLACE FUNCTION app_core.can_discover_character(p_character_id uuid)
 RETURNS boolean
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'pg_catalog'
AS $function$
 SELECT EXISTS(SELECT 1 FROM app_core.character_listings l LEFT JOIN app_core.character_creations cr ON cr.character_id=l.character_id
 WHERE l.character_id=p_character_id AND l.enabled AND l.archived_at IS NULL
 AND (cr.character_id IS NULL OR (cr.state='ready' AND cr.visibility='public' AND cr.approved_revision IS NOT NULL)))
$function$;

CREATE TABLE experience.chat_sessions (
  id uuid NOT NULL DEFAULT gen_random_uuid() PRIMARY KEY,
  user_id uuid NOT NULL,
  character_id uuid NOT NULL,
  deleted_at timestamp with time zone,
  created_at timestamp with time zone NOT NULL DEFAULT now(),
  branch_inherited_turns integer NOT NULL DEFAULT 0
);

ALTER TABLE experience.chat_history
  ADD COLUMN character_id uuid,
  ADD COLUMN session_id uuid,
  ADD COLUMN turn_index integer,
  ADD COLUMN revision integer,
  ADD COLUMN created_at timestamp with time zone NOT NULL DEFAULT now();
CREATE INDEX idx_chat_history_character_user_created_at ON experience.chat_history USING btree (character_id, user_id, created_at) WHERE (character_id IS NOT NULL);
CREATE UNIQUE INDEX uq_chat_history_session_turn_revision ON experience.chat_history USING btree (session_id, turn_index, revision) WHERE ((session_id IS NOT NULL) AND (turn_index IS NOT NULL) AND (revision IS NOT NULL));

CREATE TABLE features.notifications (
  id uuid NOT NULL DEFAULT gen_random_uuid(),
  scope text NOT NULL,
  category text NOT NULL,
  title text NOT NULL,
  body text NOT NULL,
  user_id uuid,
  sort_order integer NOT NULL DEFAULT 0,
  is_published boolean NOT NULL DEFAULT false,
  published_at timestamp with time zone,
  created_by uuid,
  created_at timestamp with time zone NOT NULL DEFAULT now(),
  updated_at timestamp with time zone NOT NULL DEFAULT now(),
  deleted_at timestamp with time zone,
  kind text,
  business_key text,
  action_path text,
  metadata jsonb,
  CONSTRAINT notifications_pkey PRIMARY KEY (id),
  CONSTRAINT notifications_user_id_fkey FOREIGN KEY (user_id) REFERENCES app_core.users(id) ON DELETE CASCADE,
  CONSTRAINT notifications_action_path_check CHECK (((action_path IS NULL) OR (((char_length(action_path) >= 1) AND (char_length(action_path) <= 200)) AND (action_path ~~ '/%'::text)))),
  CONSTRAINT notifications_body_check CHECK (((char_length(TRIM(BOTH FROM body)) >= 1) AND (char_length(TRIM(BOTH FROM body)) <= 4000))),
  CONSTRAINT notifications_category_check CHECK ((category = ANY (ARRAY['announcement'::text, 'activity'::text, 'system'::text, 'interaction'::text]))),
  CONSTRAINT notifications_kind_check CHECK (((kind IS NULL) OR (kind = ANY (ARRAY['vip_expiry'::text, 'character_wish_response'::text])))),
  CONSTRAINT notifications_scope_check CHECK ((scope = ANY (ARRAY['official'::text, 'personal'::text]))),
  CONSTRAINT notifications_scope_target_check CHECK (((scope = 'official'::text) OR ((scope = 'personal'::text) AND (user_id IS NOT NULL)))),
  CONSTRAINT notifications_sort_order_check CHECK ((sort_order >= 0)),
  CONSTRAINT notifications_title_check CHECK (((char_length(TRIM(BOTH FROM title)) >= 1) AND (char_length(TRIM(BOTH FROM title)) <= 120))),
  CONSTRAINT notifications_vip_expiry_shape_check CHECK ((((kind IS NULL) AND (business_key IS NULL) AND (metadata IS NULL)) OR ((kind = 'vip_expiry'::text) AND (business_key IS NOT NULL) AND (user_id IS NOT NULL) AND (scope = 'official'::text) AND (metadata IS NOT NULL) AND (jsonb_typeof(metadata) = 'object'::text) AND (((metadata - 'reminder_window'::text) - 'observed_valid_until'::text) = '{}'::jsonb) AND ((metadata ->> 'reminder_window'::text) = ANY (ARRAY['expiring_soon'::text, 'expires_today'::text])) AND (char_length(TRIM(BOTH FROM (metadata ->> 'observed_valid_until'::text))) > 0)) OR ((kind = 'character_wish_response'::text) AND (business_key IS NOT NULL) AND (user_id IS NOT NULL) AND (scope = 'personal'::text) AND (category = 'interaction'::text) AND (metadata IS NOT NULL) AND (jsonb_typeof(metadata) = 'object'::text) AND (metadata ?& ARRAY['wish_id'::text, 'character_id'::text]) AND (((metadata - 'wish_id'::text) - 'character_id'::text) = '{}'::jsonb) AND (COALESCE((metadata ->> 'wish_id'::text), ''::text) ~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'::text) AND (COALESCE((metadata ->> 'character_id'::text), ''::text) ~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'::text) AND (action_path IS NOT NULL) AND (action_path = ('/wishes/'::text || (metadata ->> 'wish_id'::text))))))
);
CREATE INDEX idx_notifications_personal_feed ON features.notifications USING btree (user_id, created_at DESC) WHERE ((scope = 'personal'::text) AND is_published AND (deleted_at IS NULL));
CREATE UNIQUE INDEX uq_notifications_business_key ON features.notifications USING btree (business_key) WHERE (business_key IS NOT NULL);

CREATE TABLE features.character_comments (
  id uuid NOT NULL,
  character_id uuid NOT NULL,
  user_id uuid NOT NULL,
  body text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  deleted_at timestamptz,
  CONSTRAINT character_comments_pkey PRIMARY KEY(id),
  CONSTRAINT character_comments_character_fkey FOREIGN KEY(character_id) REFERENCES app_core.characters(id) ON DELETE CASCADE,
  CONSTRAINT character_comments_user_fkey FOREIGN KEY(user_id) REFERENCES app_core.users(id) ON DELETE CASCADE,
  CONSTRAINT character_comments_body_check CHECK (
    char_length(btrim(body)) BETWEEN 1 AND 500
    AND regexp_replace(body,E'[\t\n\r]','','g') !~ '[[:cntrl:]]'
  )
);
CREATE INDEX character_comments_feed_idx ON features.character_comments USING btree (character_id, created_at DESC, id DESC) WHERE (deleted_at IS NULL);
ALTER TABLE features.character_comments ENABLE ROW LEVEL SECURITY;

CREATE TABLE features.character_wishes (
 id uuid PRIMARY KEY,
 owner_user_id uuid NOT NULL REFERENCES app_core.users(id) ON DELETE CASCADE,
 body text NOT NULL CHECK (char_length(btrim(body)) BETWEEN 1 AND 500),
 visibility text NOT NULL CHECK (visibility='public'),
 created_at timestamptz NOT NULL DEFAULT now(),
 withdrawn_at timestamptz
);
CREATE INDEX character_wishes_public_created_idx ON features.character_wishes(created_at DESC,id DESC)
 WHERE visibility='public' AND withdrawn_at IS NULL;
CREATE INDEX character_wishes_owner_created_idx ON features.character_wishes(owner_user_id,created_at DESC,id DESC)
 WHERE withdrawn_at IS NULL;
CREATE TABLE features.character_wish_supports (
 wish_id uuid NOT NULL REFERENCES features.character_wishes(id) ON DELETE CASCADE,
 user_id uuid NOT NULL REFERENCES app_core.users(id) ON DELETE CASCADE,
 created_at timestamptz NOT NULL DEFAULT now(),
 PRIMARY KEY(wish_id,user_id)
);
CREATE INDEX character_wish_supports_user_idx ON features.character_wish_supports(user_id);
CREATE TABLE features.character_wish_responses (
 wish_id uuid NOT NULL REFERENCES features.character_wishes(id) ON DELETE CASCADE,
 character_id uuid NOT NULL REFERENCES app_core.characters(id) ON DELETE CASCADE,
 created_at timestamptz NOT NULL DEFAULT now(),
 PRIMARY KEY(wish_id,character_id)
);
CREATE INDEX character_wish_responses_character_idx ON features.character_wish_responses(character_id);
ALTER TABLE features.character_wishes ENABLE ROW LEVEL SECURITY;
ALTER TABLE features.character_wish_supports ENABLE ROW LEVEL SECURITY;
ALTER TABLE features.character_wish_responses ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON features.character_wishes,features.character_wish_supports,
 features.character_wish_responses FROM PUBLIC,anon,authenticated,service_role;
GRANT SELECT ON features.character_wishes,features.character_wish_supports,
 features.character_wish_responses TO service_role;
COMMENT ON TABLE features.character_wishes IS 'Anonymous public wishes only; private visibility is rejected; only the author can withdraw';
COMMENT ON TABLE features.character_wish_supports IS 'Unique additional viewers who want the wish; the author contributes the initial one without a support row';
COMMENT ON TABLE features.character_wish_responses IS 'Published public creator cards responding to a wish; no exclusive claim';

-- Internal projection, not granted to API roles: ownership is checked by the callers below.
CREATE FUNCTION features.character_wish_dto(p_wish features.character_wishes,p_user_id uuid)
RETURNS jsonb LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog AS $$
 SELECT jsonb_build_object('id',p_wish.id,'body',p_wish.body,'visibility',p_wish.visibility,
   'created_at',p_wish.created_at,'is_mine',p_wish.owner_user_id=p_user_id,
   'supported',EXISTS(SELECT 1 FROM features.character_wish_supports s WHERE s.wish_id=p_wish.id AND s.user_id=p_user_id),
   'wanted_count',1+(SELECT count(*) FROM features.character_wish_supports s WHERE s.wish_id=p_wish.id),
   'response_count',(SELECT count(*) FROM features.character_wish_responses r
     WHERE r.wish_id=p_wish.id AND app_core.can_discover_character(r.character_id)))
$$;

CREATE FUNCTION features.list_character_wishes(p_user_id uuid,p_scope text,p_sort text,p_page integer,p_page_size integer)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE result jsonb;
BEGIN
 IF p_user_id IS NULL OR p_scope NOT IN ('public','mine') OR p_sort NOT IN ('newest','popular')
   OR p_page NOT BETWEEN 1 AND 10000 OR p_page_size NOT BETWEEN 1 AND 20 THEN
   RAISE EXCEPTION 'invalid wish query' USING ERRCODE='22023';
 END IF;
 WITH visible AS MATERIALIZED (
   SELECT w.* FROM features.character_wishes w WHERE w.withdrawn_at IS NULL
   AND ((p_scope='public' AND w.visibility='public') OR (p_scope='mine' AND w.owner_user_id=p_user_id))
 ), ranked AS (
   SELECT v.*,CASE WHEN p_sort='popular' THEN (SELECT count(*) FROM features.character_wish_supports s WHERE s.wish_id=v.id) ELSE 0 END popularity
   FROM visible v
 ), page_rows AS (
   SELECT * FROM ranked ORDER BY popularity DESC,created_at DESC,id DESC LIMIT p_page_size OFFSET (p_page-1)*p_page_size
 ) SELECT jsonb_build_object('items',coalesce((SELECT jsonb_agg(features.character_wish_dto(w,p_user_id)
     ORDER BY p.popularity DESC,p.created_at DESC,p.id DESC)
     FROM page_rows p JOIN features.character_wishes w ON w.id=p.id),'[]'::jsonb),
   'total',(SELECT count(*) FROM visible),'page',p_page,'page_size',p_page_size) INTO result;
 RETURN result;
END $$;

CREATE FUNCTION features.read_character_wish(p_user_id uuid,p_wish_id uuid)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE w features.character_wishes; cards jsonb;
BEGIN
 SELECT * INTO w FROM features.character_wishes WHERE id=p_wish_id AND withdrawn_at IS NULL
   AND p_user_id IS NOT NULL AND visibility='public';
 IF NOT FOUND THEN RAISE EXCEPTION 'wish unavailable' USING ERRCODE='P0404'; END IF;
 SELECT coalesce(jsonb_agg(row_to_json(c)), '[]'::jsonb) INTO cards FROM (
   SELECT c.id,c.name,c.description,NULLIF(c.avatar_url,'') AS cover_url FROM features.character_wish_responses r
   JOIN app_core.characters c ON c.id=r.character_id WHERE r.wish_id=w.id AND app_core.can_discover_character(c.id)
   ORDER BY r.created_at DESC,r.character_id DESC LIMIT 20
 ) c;
 RETURN jsonb_build_object('wish',features.character_wish_dto(w,p_user_id),'cards',cards);
END $$;

CREATE FUNCTION features.mutate_character_wish(p_user_id uuid,p_wish_id uuid,p_action text,p_payload jsonb)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE w features.character_wishes; card_id uuid; card_name text; inserted integer;
BEGIN
 IF p_user_id IS NULL OR p_wish_id IS NULL OR p_action NOT IN ('create','support','withdraw','respond')
   OR p_payload IS NULL OR jsonb_typeof(p_payload)<>'object' THEN
   RAISE EXCEPTION 'invalid wish operation' USING ERRCODE='22023';
 END IF;
 -- Same character-first lock order as creator mutations. Published runtime is authoritative,
 -- never expose the newer draft name/cover while its owner is still editing it.
 IF p_action='respond' THEN
   card_id:=(p_payload->>'character_id')::uuid;
   SELECT c.name INTO card_name FROM app_core.characters c WHERE c.id=card_id FOR SHARE;
   IF NOT FOUND OR NOT EXISTS(SELECT 1 FROM app_core.character_creations cr
     WHERE cr.character_id=card_id AND cr.owner_user_id=p_user_id AND cr.state='ready' AND cr.visibility='public'
       AND cr.approved_revision IS NOT NULL) OR NOT app_core.can_discover_character(card_id) THEN
     RAISE EXCEPTION 'public owned character required' USING ERRCODE='P0404';
   END IF;
 END IF;
 IF p_action='create' THEN
   IF p_payload->>'visibility' IS DISTINCT FROM 'public' OR NOT (p_payload ?& ARRAY['body','visibility'])
     OR char_length(btrim(p_payload->>'body')) NOT BETWEEN 1 AND 500 THEN
     RAISE EXCEPTION 'invalid wish' USING ERRCODE='22023';
   END IF;
   INSERT INTO features.character_wishes(id,owner_user_id,body,visibility)
     VALUES(p_wish_id,p_user_id,btrim(p_payload->>'body'),p_payload->>'visibility') ON CONFLICT DO NOTHING;
 END IF;
 SELECT * INTO w FROM features.character_wishes WHERE id=p_wish_id FOR UPDATE;
 IF NOT FOUND
   OR (w.withdrawn_at IS NOT NULL AND NOT (p_action='withdraw' AND w.owner_user_id=p_user_id)) THEN
   RAISE EXCEPTION 'wish unavailable' USING ERRCODE='P0404';
 END IF;
 IF p_action='create' THEN
   IF w.owner_user_id<>p_user_id THEN RAISE EXCEPTION 'wish unavailable' USING ERRCODE='P0404'; END IF;
   IF w.body IS DISTINCT FROM btrim(p_payload->>'body') OR w.visibility IS DISTINCT FROM p_payload->>'visibility' THEN
     RAISE EXCEPTION 'wish already exists' USING ERRCODE='P0409';
   END IF;
 ELSIF p_action='support' THEN
   IF w.visibility<>'public' THEN RAISE EXCEPTION 'wish unavailable' USING ERRCODE='P0404'; END IF;
   IF jsonb_typeof(p_payload->'supported') IS DISTINCT FROM 'boolean' OR w.owner_user_id=p_user_id THEN
     RAISE EXCEPTION 'invalid support' USING ERRCODE='22023';
   END IF;
   IF (p_payload->>'supported')::boolean THEN
     INSERT INTO features.character_wish_supports(wish_id,user_id) VALUES(p_wish_id,p_user_id) ON CONFLICT DO NOTHING;
   ELSE DELETE FROM features.character_wish_supports WHERE wish_id=p_wish_id AND user_id=p_user_id;
   END IF;
 ELSIF p_action='withdraw' THEN
   IF w.owner_user_id<>p_user_id THEN RAISE EXCEPTION 'wish unavailable' USING ERRCODE='P0404'; END IF;
   UPDATE features.character_wishes SET withdrawn_at=coalesce(withdrawn_at,now()) WHERE id=p_wish_id;
   RETURN jsonb_build_object('withdrawn',true);
 ELSIF p_action='respond' THEN
   IF w.visibility<>'public' THEN RAISE EXCEPTION 'wish unavailable' USING ERRCODE='P0404'; END IF;
   INSERT INTO features.character_wish_responses(wish_id,character_id) VALUES(p_wish_id,card_id) ON CONFLICT DO NOTHING;
   GET DIAGNOSTICS inserted=ROW_COUNT;
   IF inserted=1 THEN
     INSERT INTO features.notifications(scope,category,title,body,user_id,is_published,published_at,kind,business_key,action_path,metadata)
     SELECT 'personal','interaction','你期待的角色有回应了','「'||left(card_name,100)||'」已经可以体验，去看看吧。',recipient,
       true,now(),'character_wish_response','wish_response:'||p_wish_id::text||':'||card_id::text||':'||recipient::text,
       '/wishes/'||p_wish_id::text,jsonb_build_object('wish_id',p_wish_id,'character_id',card_id)
     FROM (SELECT w.owner_user_id AS recipient UNION SELECT user_id FROM features.character_wish_supports WHERE wish_id=p_wish_id) recipients
     WHERE recipient<>p_user_id
     ON CONFLICT (business_key) WHERE business_key IS NOT NULL DO NOTHING;
   END IF;
   RETURN jsonb_build_object('linked',true);
 END IF;
 RETURN jsonb_build_object('wish',features.character_wish_dto(w,p_user_id));
END $$;

REVOKE ALL ON FUNCTION features.character_wish_dto(features.character_wishes,uuid),
 features.list_character_wishes(uuid,text,text,integer,integer),
 features.read_character_wish(uuid,uuid),features.mutate_character_wish(uuid,uuid,text,jsonb)
 FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION features.list_character_wishes(uuid,text,text,integer,integer),
 features.read_character_wish(uuid,uuid),features.mutate_character_wish(uuid,uuid,text,jsonb) TO service_role;

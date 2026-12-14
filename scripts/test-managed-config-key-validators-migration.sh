#!/usr/bin/env bash
# 本地一次性 PG17（--network none）验证 20261211_managed_config_key_validators.sql。
# 底座 fixtures/managed_config_key_validators_baseline.sql 来自 2026-12-11 生产只读结构与函数原文（无业务数据），
# 迁移前逐个核对 45 个函数的 md5 与生产一致；全部 42 个 operations_config 在用 key 的正反样例在迁移前后逐条比对。
set -euo pipefail

task_root="$(cd "$(dirname "$0")/.." && pwd)"
task_container="st-managed-cfg-keys-${RANDOM}-$$"
cleanup() { docker rm -f "$task_container" >/dev/null 2>&1 || true; }
trap cleanup EXIT

mig="$task_root/packages/shared/migrations"
migration="$mig/20261211_managed_config_key_validators.sql"
baseline="$mig/fixtures/managed_config_key_validators_baseline.sql"

docker run -d --rm --name "$task_container" --network none -e POSTGRES_HOST_AUTH_METHOD=trust postgres:17 >/dev/null
for _ in $(seq 1 30); do
  if [[ "$(docker logs "$task_container" 2>&1)" == *'PostgreSQL init process complete'* ]] \
     && docker exec "$task_container" pg_isready -U postgres >/dev/null 2>&1; then
    break
  fi
  sleep 1
done

psql_db() { local db=$1; shift; docker exec -i "$task_container" psql -X -q -U postgres -d "$db" -v ON_ERROR_STOP=1 "$@"; }
q() { psql_db postgres -At -c "$1"; }
fail() { echo "FAIL: $*" >&2; exit 1; }
expect() { [[ "$2" == "$3" ]] || fail "$1: expected [$3], got [$2]"; echo "ok - $1"; }

psql_db postgres >/dev/null <<'SQL'
CREATE ROLE anon NOLOGIN;
CREATE ROLE authenticated NOLOGIN;
CREATE ROLE service_role NOLOGIN;
SQL

load_baseline() {
  psql_db "$1" >/dev/null < "$baseline"
  psql_db "$1" >/dev/null <<'SQL'
GRANT USAGE ON SCHEMA admin, auth TO authenticated, service_role;
GRANT EXECUTE ON FUNCTION auth.uid() TO PUBLIC, anon, authenticated, service_role;
SQL
}

load_baseline postgres

# 1. 核对底座 45 个 admin 函数原文 md5 与生产完全一致
expected_md5="$(cat <<'EOF'
admin.assert_vip_json_int(jsonb,integer,integer,text)|dfab0c77eae70f2384d7a1f03469bc66
admin.assert_vip_json_text(jsonb,integer,integer,boolean,text)|b83e1b33fc581e6d2a1466ceede23bd8
admin.current_environment()|a2d1fccf8d77f66045112b4b83ad38d5
admin.get_managed_configs()|22c6bfc4dd8c201e8a69e3f7bf02f8a1
admin.guard_text_postprocess_audit_request()|d46147eac5fc748cae4b5723b726c3d7
admin.guard_text_postprocess_config_write()|31c27096d0f1a23b97ae953544d94d06
admin.is_managed_config_key(text)|78bf41b2c56bab100fb86155bc868972
admin.publish_config_draft(uuid)|74b1c6fa1cc2cb55c61d5f4bb7b81632
admin.reject_generic_text_postprocess_write(text)|20591379e87cc50c8d816bff80d40d31
admin.rollback_config_release(uuid)|96b8f2d69fa9b27def0cd869b784f18a
admin.save_config_draft(text,text,jsonb,text,text)|f954b8129ae79933f0b3316a175b2c99
admin.snapshot_operator_name()|04379cc239ad8bf2444e4957bb30ce32
admin.text_postprocess_writer_ok()|bfd019ba10101e8a76fb41458fdbd8ca
admin.upsert_config_draft(text,text,jsonb,text,text)|6c81bc3cb74e910d7a4bbeeb3ceedfb9
admin.validate_android_client_update_config(jsonb)|f0cad1507ce0b879dd15068d8668b51a
admin.validate_bio_link_config(jsonb,text)|d3d29505a181297c19fcb69550b147a9
admin.validate_feature_free_trial_limits(jsonb)|99dca163d9e51acbd5dd84979e7035a2
admin.validate_fixed_llm_deduction_config(jsonb)|f050c1fb781c8a009e9fca2c52f594f6
admin.validate_image_plaza_model_catalog(jsonb)|a12a28448397693f84cde7729219b4ab
admin.validate_image_plaza_share_tip(jsonb)|5db171cbda13e28af7aade09a20ab078
admin.validate_image_plaza_tags(jsonb)|96af8590cc1ce08158f9a5509d19ff08
admin.validate_image_plaza_video_model_catalog(jsonb)|ad0b278f717072565feeb21e0e9938e3
admin.validate_invite_center_config(jsonb)|43b0931f681756a530d747298d2ec9db
admin.validate_invite_reward_rules(jsonb)|5db4b9499530466dcba1fde081dd5516
admin.validate_llm_provider_routing_config(jsonb)|f3dbdb06350a6f7f22d6cd0caaf07898
admin.validate_llm_relay_provider_config(jsonb)|b8eb23b88c58ff6d7d91fe198babd8f4
admin.validate_lobby_ranking_params(jsonb)|d0a6f2b6e7daad1db6d4ddcb40b8d952
admin.validate_managed_config_value(text,jsonb,text)|9089330e417c6757649197f4c718ca0a
admin.validate_model_catalog_core(jsonb)|16395fa19209e7101ef75a5675da59ad
admin.validate_model_catalog_draft_trigger()|0da84ca93f2cd3bd27d38635f3688282
admin.validate_model_catalog_first_token(jsonb)|caff1d7432ba6036746286162f687036
admin.validate_model_catalog_prd(jsonb)|70c9bd96c8ba9fe4700591f12e3a33eb
admin.validate_operations_config_draft_trigger()|4c480d276138e391064ad176b95c6764
admin.validate_payment_plan_ids(jsonb)|4c48b73016f05c25b75a274b1499139d
admin.validate_payment_plan_list(jsonb)|b820b0acc38f7f24e7e2f1dbad058a9b
admin.validate_payment_plans_config(jsonb,text)|0084bfbd40eccc9be82e4114ed69af45
admin.validate_payment_plans_draft_trigger()|7d894b05259681617434e1214b1b112d
admin.validate_pref_word_count_tiers(jsonb)|4194cd843b935b480c7276de70dba7ab
admin.validate_provider_slug_list(jsonb,text)|34e499d966678e21dfd69af3266171f8
admin.validate_recharge_page_config(jsonb)|2ba205ce8962aebd506e8f9d53592462
admin.validate_reply_style_options(jsonb,text)|3aec4395dd0d4ee46905867acf17d697
admin.validate_vip_checkin_bonus_config(jsonb)|a798275325a99c7a3254b4021e7bcece
admin.validate_vip_plan_terms(jsonb,text)|9be4f3300919139fb11bdc0bf49c60ec
admin.validate_vip_plans_config(jsonb)|9d442e801a743f614fb04b5a11a51140
admin.validate_vip_text_discount_rate(jsonb)|359dd686f0d2d4438b6d2a457ae1fa87
EOF
)"
md5_sql="WITH f AS MATERIALIZED (
  SELECT p.oid, p.oid::regprocedure::text AS sig
  FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
  WHERE n.nspname = 'admin' AND p.prokind = 'f'
)
SELECT sig || '|' || md5(replace(pg_get_functiondef(oid), chr(13), ''))
FROM f ORDER BY sig COLLATE \"C\";"
actual_md5="$(q "$md5_sql")"
if [[ "$actual_md5" != "$expected_md5" ]]; then
  echo "baseline functions differ from production:" >&2
  diff <(echo "$expected_md5") <(echo "$actual_md5") >&2 || true
  exit 1
fi
echo "ok - all 45 baseline admin functions match production md5"

# 2. 构造覆盖全部 42 个 operations_config 在用 key + 退役/未知/postprocess 的正反样例矩阵，并预置 runtime_config 与草稿
psql_db postgres >/dev/null <<'SQL'
INSERT INTO admin.environment_config (id, environment) VALUES (1, 'test');
INSERT INTO admin.admin_users (user_id, email, role, can_access_test, can_access_prod, display_name)
VALUES ('11111111-1111-1111-1111-111111111111', 'op@example.com', 'operator', true, false, '测试运营');

CREATE SCHEMA t;
CREATE TABLE t.samples (
  id serial PRIMARY KEY,
  label text NOT NULL,
  config_key text,
  val jsonb,
  txt text,
  expect_ok boolean NOT NULL
);

INSERT INTO t.samples (label, config_key, val, txt, expect_ok) VALUES
  -- 未登记 / 退役 / null / text_postprocess
  ('null_key', NULL, '{}'::jsonb, NULL, false),
  ('unknown_key', 'not_a_registered_key', '{}'::jsonb, NULL, false),
  ('retired_key', 'miniapp_recharge_page_config', '{}'::jsonb, NULL, false),
  ('postprocess_key', 'miniapp_text_postprocess_config', '{}'::jsonb, NULL, false),

  -- 5 个 text key（含 UTF-16 emoji 边界）
  ('system_instructions_ok', 'system_instructions', NULL,
   '# 规则 ' || '{{CHOICE_RULES}} {{WORD_COUNT}} {{USER_CUSTOM_INSTRUCTIONS}}', true),
  ('system_instructions_missing_slot', 'system_instructions', NULL, '{{CHOICE_RULES}} {{WORD_COUNT}}', false),
  ('system_instructions_json_rejected', 'system_instructions', '{}'::jsonb,
   '{{CHOICE_RULES}} {{WORD_COUNT}} {{USER_CUSTOM_INSTRUCTIONS}}', false),
  ('system_instructions_blank', 'system_instructions', NULL, '   ', false),

  ('memory_bar_prompt_ok_max_emoji', 'memory_bar_prompt', NULL, repeat('😀', 6000), true),
  ('memory_bar_prompt_over_emoji', 'memory_bar_prompt', NULL, repeat('😀', 6000) || 'a', false),
  ('memory_bar_prompt_fullwidth_blank', 'memory_bar_prompt', NULL, U&'\3000\FEFF  ', false),
  ('memory_bar_prompt_with_json', 'memory_bar_prompt', '{}'::jsonb, 'abc', false),

  ('creator_character_review_prompt_ok', 'creator_character_review_prompt', NULL, repeat('审', 12000), true),
  ('creator_character_review_prompt_over', 'creator_character_review_prompt', NULL, repeat('审', 12001), false),

  ('story_memory_prompt_ok', 'story_memory_prompt', NULL, repeat('a', 20000), true),
  ('story_memory_prompt_over', 'story_memory_prompt', NULL, repeat('a', 20001), false),

  ('creator_assistant_prompt_ok', 'creator_assistant_prompt', NULL, repeat('b', 24000), true),
  ('creator_assistant_prompt_over', 'creator_assistant_prompt', NULL, repeat('b', 24001), false),

  -- 37 个 json key
  ('android_ok', 'android_client_update_config', '{"enabled": false}'::jsonb, NULL, true),
  ('android_bad_ota', 'android_client_update_config', '{"enabled": true, "ota": {"sha256": "bad"}}'::jsonb, NULL, false),
  ('android_txt_rej', 'android_client_update_config', '{"enabled": false}'::jsonb, 'x', false),

  ('bio_link_ok', 'bio_link_config',
   '{"enabled":false,"daily_credits":16,"cap_days":3,"monthly_credits":480,"intro_text":"秘境","prompt":{"enabled":true,"min_account_age_days":7,"max_shows":2,"min_interval_hours":24},"tutorial":{"ios":[],"android":[]}}'::jsonb,
   NULL, true),
  ('bio_link_bad', 'bio_link_config', '{"enabled":true}'::jsonb, NULL, false),

  ('chat_recovery_ok', 'chat_recovery_config',
   '{"fallback_first_token_ms":4000,"interruption":{"enabled":true,"stall_ms":8000},"refusal":{"enabled":true,"check_chars":60,"keywords":["抱歉"]}}'::jsonb,
   NULL, true),
  ('chat_recovery_bad', 'chat_recovery_config',
   '{"fallback_first_token_ms":500,"interruption":{"enabled":true,"stall_ms":8000},"refusal":{"enabled":true,"check_chars":60,"keywords":[]}}'::jsonb,
   NULL, false),

  ('choice_rules_ok', 'choice_rules',
   '{"on_first_two_turns":"完整","on_later_turns":"简短","off":"关闭"}'::jsonb, NULL, true),
  ('choice_rules_bad', 'choice_rules',
   '{"on_first_two_turns":"","on_later_turns":"简短","off":"关闭"}'::jsonb, NULL, false),

  ('drive_mode_ok', 'drive_mode_options', '{"default_mode_id":"story","modes":[]}'::jsonb, NULL, true),
  ('drive_mode_bad', 'drive_mode_options', '{"modes":[]}'::jsonb, NULL, false),

  ('feature_trial_ok', 'feature_free_trial_limits', '{"voice":3,"basic_image":5}'::jsonb, NULL, true),
  ('feature_trial_bad', 'feature_free_trial_limits', '{"voice":25,"basic_image":5}'::jsonb, NULL, false),

  ('free_zone_ok', 'free_zone_config', '{"enabled":true}'::jsonb, NULL, true),
  ('free_zone_bad', 'free_zone_config', '[]'::jsonb, NULL, false),

  ('growth_exp_ok', 'growth_experiments',
   '{"2026-12-11-trial-24h":{"enabled":true,"eligible_since":null,"split_bps":5000,"salt":"v1","overrides":{},"params":{"control":{},"treatment":{}}}}'::jsonb,
   NULL, true),
  ('growth_exp_bad', 'growth_experiments',
   '{"2026-12-11-trial-24h":{"enabled":true,"eligible_since":null,"split_bps":15000,"salt":"v1","overrides":{},"params":{"control":{},"treatment":{}}}}'::jsonb,
   NULL, false),

  ('image_plaza_enabled_ok', 'image_plaza_enabled', 'true'::jsonb, NULL, true),
  ('image_plaza_enabled_bad', 'image_plaza_enabled', '"true"'::jsonb, NULL, false),

  ('image_plaza_catalog_ok', 'image_plaza_model_catalog',
   '{"default_model_id":"anime-wai","models":[{"id":"anime-wai","provider_model_id":"wai","name":"Anime","description":"desc","sizing_mode":"pixels","enabled":true,"supports_i2i":false,"supports_edit":false,"sort_order":0,"aspect_ratios":["1:1"],"resolutions":[{"id":"fixed","label":"标准","credits":20}],"internal_tags":[]}]}'::jsonb,
   NULL, true),
  ('image_plaza_catalog_bad', 'image_plaza_model_catalog', '{"default_model_id":"missing","models":[]}'::jsonb, NULL, false),

  ('image_plaza_share_tip_ok', 'image_plaza_share_tip',
   '{"enabled":true,"title":"返 {rate}","description":"看 {model}","reference_note":"","button_label":"分享"}'::jsonb,
   NULL, true),
  ('image_plaza_share_tip_bad_slot', 'image_plaza_share_tip',
   '{"enabled":true,"title":"返 {bad}","description":"看","reference_note":"","button_label":"分享"}'::jsonb,
   NULL, false),

  ('image_plaza_tags_ok', 'image_plaza_tags',
   '[{"id":"anime","label":"动漫","enabled":true,"sort_order":0}]'::jsonb, NULL, true),
  ('image_plaza_tags_bad', 'image_plaza_tags',
   '[{"id":"all","label":"全部","enabled":true,"sort_order":0}]'::jsonb, NULL, false),

  ('video_catalog_ok', 'image_plaza_video_model_catalog',
   '{"default_model_id":"wan","models":[{"id":"wan","name":"Wan","description":"desc","image_input":"none","provider_ids":{"t2v":"wan-t2v"},"durations":[5],"resolutions":["720p"],"aspect_ratios":["16:9"],"audio_configurable":false,"default_audio":false,"enabled":true,"sort_order":0,"default_duration":5,"default_resolution":"720p","price_matrix":{"5|720p|0":100}}]}'::jsonb,
   NULL, true),
  ('video_catalog_bad', 'image_plaza_video_model_catalog', '{"default_model_id":"wan","models":[]}'::jsonb, NULL, false),

  ('llm_catalog_ok', 'llm_model_catalog',
   '{"default_model_id":"m1","tiers":[{"tier":"light","label":"轻量","color":"#4ade80","cost_hint":"省星尘","sort_order":1,"models":[{"id":"m1","provider":"openrouter","provider_model_id":"google/g1","openrouter_model_id":"google/g1","display_name":"G1","tagline":"快","enabled":true,"sort_order":1}]}]}'::jsonb,
   NULL, true),
  ('llm_catalog_bad_prd_color', 'llm_model_catalog',
   '{"default_model_id":"m1","tiers":[{"tier":"light","label":"轻量","color":"green","cost_hint":"省星尘","sort_order":1,"models":[{"id":"m1","provider":"openrouter","provider_model_id":"google/g1","openrouter_model_id":"google/g1","display_name":"G1","tagline":"快","enabled":true,"sort_order":1}]}]}'::jsonb,
   NULL, false),

  ('llm_pricing_ok', 'llm_pricing_config', '{"fixedDeduction":{"light":10,"standard":20,"premium":40}}'::jsonb, NULL, true),
  ('llm_pricing_bad', 'llm_pricing_config', '{"fixedDeduction":{"light":-1,"standard":20,"premium":40}}'::jsonb, NULL, false),

  ('llm_routing_ok', 'llm_provider_routing_config',
   '{"rules":[{"openrouter_model_id":"deepseek/deepseek-chat","blocked_providers":["alibaba"],"preferred_providers":[]}]}'::jsonb,
   NULL, true),
  ('llm_routing_bad', 'llm_provider_routing_config',
   '{"rules":[{"openrouter_model_id":"badmodel","blocked_providers":["a"],"preferred_providers":[]}]}'::jsonb,
   NULL, false),

  ('llm_relay_ok', 'llm_relay_provider_config', '{"packy":{"monitor_enabled":false},"onexmodel":{"monitor_enabled":false}}'::jsonb, NULL, true),
  ('llm_relay_bad', 'llm_relay_provider_config', '{"unknown":{}}'::jsonb, NULL, false),

  ('lobby_ranking_ok_with_rotation', 'lobby_ranking_params',
   '{"window_days":30,"turn_cap":100,"session_gap_minutes":30,"return_window_hours":48,"d30_weight":0.5,"r48_weight":0.5,"d30_prior_weight":10,"min_users":5,"r48_full_trust_sample":20,"neutral_norm":0.5,"norm_percentile_low":0.1,"norm_percentile_high":0.9,"first_touch_lookback_days":null,"rotation":{"enabled":true,"interval_hours":24,"max_repeat":3,"exploration_count":1,"rollout_percent":100}}'::jsonb,
   NULL, true),
  ('lobby_ranking_bad_rotation', 'lobby_ranking_params',
   '{"window_days":30,"turn_cap":100,"session_gap_minutes":30,"return_window_hours":48,"d30_weight":0.5,"r48_weight":0.5,"d30_prior_weight":10,"min_users":5,"r48_full_trust_sample":20,"neutral_norm":0.5,"norm_percentile_low":0.1,"norm_percentile_high":0.9,"first_touch_lookback_days":null,"rotation":{"enabled":true,"interval_hours":0,"max_repeat":3,"exploration_count":1,"rollout_percent":100}}'::jsonb,
   NULL, false),

  ('checkin_new_ok', 'miniapp_checkin_new_user_credits', '60'::jsonb, NULL, true),
  ('checkin_new_bad', 'miniapp_checkin_new_user_credits', '15.5'::jsonb, NULL, false),
  ('checkin_vet_ok', 'miniapp_checkin_veteran_credits', '15'::jsonb, NULL, true),
  ('checkin_vet_bad', 'miniapp_checkin_veteran_credits', '1000001'::jsonb, NULL, false),

  ('invite_center_ok', 'miniapp_invite_center_config', '{"poster_url":"","copy_templates":["邀请 {link}"]}'::jsonb, NULL, true),
  ('invite_center_bad', 'miniapp_invite_center_config', '{"poster_url":"","copy_templates":[]}'::jsonb, NULL, false),

  ('invite_entry_ok', 'miniapp_invite_entry_enabled', 'false'::jsonb, NULL, true),
  ('invite_entry_bad', 'miniapp_invite_entry_enabled', '0'::jsonb, NULL, false),

  ('invite_rules_ok', 'miniapp_invite_reward_rules',
   '{"rules":[{"rule_key":"invitee_chat_rounds","enabled":true,"free_chat_days":1,"threshold_rounds":3}]}'::jsonb,
   NULL, true),
  ('invite_rules_bad', 'miniapp_invite_reward_rules', '{"rules":[]}'::jsonb, NULL, false),

  ('signup_bonus_ok', 'miniapp_new_user_signup_bonus_credits', '200'::jsonb, NULL, true),
  ('signup_bonus_bad', 'miniapp_new_user_signup_bonus_credits', '-1'::jsonb, NULL, false),

  ('payment_plans_ok', 'miniapp_payment_plans',
   '{"plans":[{"id":"p1","price_cents":990,"credits_amount":1000,"bonus_credits":0,"variant":"entry"}],"payment_channels":{"alipay_enabled":true,"wxpay_enabled":false,"default_payment_type":"alipay"}}'::jsonb,
   NULL, true),
  ('payment_plans_bad_channel', 'miniapp_payment_plans',
   '{"plans":[{"id":"p1","price_cents":990,"credits_amount":1000,"bonus_credits":0,"variant":"entry"}],"payment_channels":{"alipay_enabled":false,"wxpay_enabled":true,"default_payment_type":"alipay"}}'::jsonb,
   NULL, false),

  ('narrative_person_ok', 'narrative_person_config',
   '{"options":[{"id":"first","ui_label":"第一人称","rules":"用我","reminder":"","enabled":true,"sort_order":1}]}'::jsonb,
   NULL, true),
  ('narrative_person_bad', 'narrative_person_config', '{"options":[]}'::jsonb, NULL, false),

  ('novel_feed_ok', 'novel_feed_config',
   '{"alpha":3,"platform_like_weight":30,"base_weight":50,"seen_factor":0.3,"hot_min_stars":100,"hot_size":20,"hot_rotation_days":7}'::jsonb,
   NULL, true),
  ('novel_feed_bad', 'novel_feed_config', '{"alpha":99}'::jsonb, NULL, false),

  ('novel_paywall_ok', 'novel_paywall_config',
   '{"enabled":true,"min_likes":999,"trial_chars":1500,"unlock_credits":180}'::jsonb, NULL, true),
  ('novel_paywall_bad', 'novel_paywall_config',
   '{"enabled":true,"min_likes":0,"trial_chars":1500,"unlock_credits":180}'::jsonb, NULL, false),

  ('word_count_ok', 'pref_word_count_tiers',
   '{"default_tier_id":"std","layout":{"columns":3},"tiers":[{"id":"std","ui_label":"标准","prompt_value":"300-500","enabled":true,"sort_order":1}]}'::jsonb,
   NULL, true),
  ('word_count_bad', 'pref_word_count_tiers',
   '{"default_tier_id":"std","layout":{"columns":5},"tiers":[{"id":"std","ui_label":"标准","prompt_value":"300-500","enabled":true,"sort_order":1}]}'::jsonb,
   NULL, false),

  ('reply_style_ok', 'reply_style_options',
   '{"options":[{"id":"style-vivid","name":"细腻","description":"描写","marker":"{{STYLE_VIVID}}","rules":"多写动作","enabled":true}]}'::jsonb,
   NULL, true),
  ('reply_style_bad', 'reply_style_options', '{"options":[{"id":"bad"}]}'::jsonb, NULL, false),

  ('status_memory_model_ok', 'status_memory_model_config',
   '{"primary_model":"google/gemini-3-flash","fallback_model":"deepseek-v4","fallback_provider":"surplus"}'::jsonb,
   NULL, true),
  ('status_memory_model_bad', 'status_memory_model_config',
   '{"primary_model":"a","fallback_model":"b","fallback_provider":"unknown"}'::jsonb, NULL, false),

  ('story_memory_cfg_ok', 'story_memory_config', '{"enabled":true}'::jsonb, NULL, true),
  ('story_memory_cfg_bad', 'story_memory_config', '123'::jsonb, NULL, false),

  ('vip_checkin_ok', 'vip_checkin_bonus_config', '{"bonus_credits":0,"main_credits":150}'::jsonb, NULL, true),
  ('vip_checkin_bad', 'vip_checkin_bonus_config', '{"bonus_credits":800000,"main_credits":300000}'::jsonb, NULL, false),

  ('vip_plans_ok', 'vip_plans_config',
   '{"month":{"title":"月卡","description":"说明","badge_text":"热销","price_cents":2990,"duration_days":30,"bonus_credits":0,"bonus_main_credits":300}}'::jsonb,
   NULL, true),
  ('vip_plans_bad', 'vip_plans_config', '{"week":{}}'::jsonb, NULL, false),

  ('vip_purchase_ok', 'vip_purchase_enabled', 'true'::jsonb, NULL, true),
  ('vip_purchase_bad', 'vip_purchase_enabled', 'null'::jsonb, NULL, false),
  ('vip_reminders_ok', 'vip_reminders_enabled', 'false'::jsonb, NULL, true),
  ('vip_reminders_bad', 'vip_reminders_enabled', '"false"'::jsonb, NULL, false),

  ('vip_discount_ok', 'vip_text_discount_rate', '0.8'::jsonb, NULL, true),
  ('vip_discount_bad', 'vip_text_discount_rate', '0'::jsonb, NULL, false);

CREATE FUNCTION t.run_samples()
RETURNS TABLE(id integer, label text, ok boolean, err_code text)
LANGUAGE plpgsql AS $$
DECLARE
  s t.samples%ROWTYPE;
BEGIN
  FOR s IN SELECT * FROM t.samples ORDER BY t.samples.id LOOP
    BEGIN
      PERFORM admin.validate_managed_config_value(s.config_key, s.val, s.txt);
      id := s.id; label := s.label; ok := true; err_code := '';
      RETURN NEXT;
    EXCEPTION WHEN OTHERS THEN
      id := s.id; label := s.label; ok := false; err_code := SQLSTATE;
      RETURN NEXT;
    END;
  END LOOP;
END $$;

-- 把全部合法样例同时灌入 runtime_config 与一条现存草稿，验证迁移 $verify$ 自检
INSERT INTO app_core.runtime_config (key, value, text_value, version)
SELECT config_key, val, txt, 1
FROM t.samples
WHERE expect_ok = true AND config_key IS NOT NULL;

INSERT INTO admin.config_drafts (environment, config_key, value, text_value, base_version, status, created_by, updated_by)
SELECT 'test', config_key, val, txt, 1, 'draft',
       '11111111-1111-1111-1111-111111111111', '11111111-1111-1111-1111-111111111111'
FROM t.samples
WHERE label IN ('payment_plans_ok', 'system_instructions_ok', 'llm_catalog_ok');
SQL

expect "all 42 operations_config keys covered by valid samples" \
  "$(q "SELECT count(DISTINCT config_key) FROM t.samples WHERE expect_ok = true")" "42"
expect "pre-migration sample expectations hold" \
  "$(q "SELECT count(*) FROM t.run_samples() r JOIN t.samples s USING (id) WHERE r.ok IS DISTINCT FROM s.expect_ok OR (NOT r.ok AND r.err_code <> '22023')")" "0"

before_results="$(q "SELECT id || '|' || label || '|' || CASE WHEN ok THEN 't' ELSE 'f' END || '|' || err_code FROM t.run_samples() ORDER BY id")"

# 迁移前：重复套餐 ID 在旧草稿触发器上拦截
expect "old draft trigger rejects duplicate payment plan ids" \
  "$(q "DO \$\$ BEGIN
    PERFORM set_config('request.jwt.claim.sub', '11111111-1111-1111-1111-111111111111', true);
    PERFORM admin.upsert_config_draft('test', 'miniapp_payment_plans',
      '{\"plans\":[{\"id\":\"dup\",\"price_cents\":100,\"credits_amount\":100,\"bonus_credits\":0,\"variant\":\"entry\"},{\"id\":\"dup\",\"price_cents\":200,\"credits_amount\":200,\"bonus_credits\":0,\"variant\":\"standard\"}],\"payment_channels\":{\"alipay_enabled\":true,\"wxpay_enabled\":false,\"default_payment_type\":\"alipay\"}}'::jsonb, NULL, 'dup');
    RAISE EXCEPTION 'unexpected pass';
  EXCEPTION WHEN invalid_parameter_value THEN NULL; END \$\$; SELECT 'ok';")" "ok"

acl_sql="SELECT p.proname || '|' || pg_get_userbyid(p.proowner) || '|' || COALESCE(p.proacl::text,'') || '|' || COALESCE(p.proconfig::text,'') || '|' || CASE WHEN p.prosecdef THEN 't' ELSE 'f' END
FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
WHERE n.nspname = 'admin' AND p.proname IN ('validate_managed_config_value','save_config_draft','upsert_config_draft','publish_config_draft','rollback_config_release')
ORDER BY p.proname COLLATE \"C\";"
acl_before="$(q "$acl_sql")"

# 3. 执行迁移
psql_db postgres >/dev/null < "$migration"

expect "dispatcher & callers owner/acl/search_path/secdef unchanged" "$(q "$acl_sql")" "$acl_before"

# 打印 4 个更新后函数的 md5（核对 $guard$ 常量）
q "SELECT p.oid::regprocedure::text || '|' || md5(replace(pg_get_functiondef(p.oid), chr(13), ''))
   FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
   WHERE n.nspname = 'admin' AND p.proname IN ('validate_managed_config_value','validate_payment_plans_config','validate_lobby_ranking_params','validate_android_client_update_config')
   ORDER BY (p.oid::regprocedure::text) COLLATE \"C\";"

# 4. 全部正反样例结果与迁移前完全一致
after_results="$(q "SELECT id || '|' || label || '|' || CASE WHEN ok THEN 't' ELSE 'f' END || '|' || err_code FROM t.run_samples() ORDER BY id")"
if [[ "$before_results" != "$after_results" ]]; then
  diff <(echo "$before_results") <(echo "$after_results") >&2 || true
  fail "sample validation results changed before vs after migration"
fi
echo "ok - all $(q "SELECT count(*) FROM t.samples") positive/negative samples identical before and after migration"

# 5. 新校验补齐的增强点：套餐重复 ID 直接在 validate_managed_config_value 拦截，全部 37 个 JSON key 一律拒绝 text_value
expect "duplicate payment plan ids now rejected directly by validate_managed_config_value" \
  "$(q "DO \$\$ BEGIN
    PERFORM admin.validate_managed_config_value('miniapp_payment_plans',
      '{\"plans\":[{\"id\":\"dup\",\"price_cents\":100,\"credits_amount\":100,\"bonus_credits\":0,\"variant\":\"entry\"},{\"id\":\"dup\",\"price_cents\":200,\"credits_amount\":200,\"bonus_credits\":0,\"variant\":\"standard\"}],\"payment_channels\":{\"alipay_enabled\":true,\"wxpay_enabled\":false,\"default_payment_type\":\"alipay\"}}'::jsonb, NULL);
    RAISE EXCEPTION 'unexpected pass';
  EXCEPTION WHEN invalid_parameter_value THEN NULL; END \$\$; SELECT 'ok';")" "ok"

expect "all 37 json keys reject non-null text_value" \
  "$(q "DO \$\$
  DECLARE r record;
  BEGIN
    FOR r IN SELECT s.config_key, s.val FROM t.samples s JOIN admin.managed_config_keys m USING (config_key)
             WHERE s.expect_ok = true AND m.value_kind = 'json' LOOP
      BEGIN
        PERFORM admin.validate_managed_config_value(r.config_key, r.val, 'extra_text');
        RAISE EXCEPTION 'json key % accepted text_value', r.config_key;
      EXCEPTION WHEN invalid_parameter_value THEN NULL;
      END;
    END LOOP;
  END \$\$; SELECT 'ok';")" "ok"

# 6. 结构与安全核对：共享函数不含任何在用 key 名、3 个旧触发器已删、postprocess 护栏仍在、全部 validate_* 不对 anon/PUBLIC 暴露且锁 search_path
expect "generic dispatcher contains zero config key names" \
  "$(q "SELECT count(*) FROM admin.managed_config_keys m
        WHERE position(m.config_key IN pg_get_functiondef('admin.validate_managed_config_value(text,jsonb,text)'::regprocedure)) > 0")" "0"

expect "3 draft validation triggers removed and text_postprocess trigger kept" \
  "$(q "SELECT string_agg(tg.tgname, ',' ORDER BY tg.tgname)
        FROM pg_trigger tg JOIN pg_class c ON c.oid = tg.tgrelid JOIN pg_namespace n ON n.oid = c.relnamespace
        WHERE n.nspname = 'admin' AND c.relname = 'config_drafts' AND NOT tg.tgisinternal")" \
  "trg_guard_text_postprocess_config_drafts"

expect "all 4 obsolete trigger/retired functions dropped" \
  "$(q "SELECT count(*) FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
        WHERE n.nspname = 'admin' AND p.proname IN ('validate_model_catalog_draft_trigger','validate_operations_config_draft_trigger','validate_payment_plans_draft_trigger','validate_recharge_page_config')")" "0"

expect "every admin.validate_* has search_path=pg_catalog and anon cannot execute" \
  "$(q "SELECT count(*) FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
        WHERE n.nspname = 'admin' AND p.proname LIKE 'validate_%'
          AND (COALESCE(p.proconfig, ARRAY[]::text[]) <> ARRAY['search_path=pg_catalog']
               OR has_function_privilege('anon', p.oid, 'EXECUTE'))")" "0"

# 7. 约束检查与「一行 INSERT 新增 key」端到端验证（以普通 authenticated 运营角色走草稿 → 发布 → 回滚）
expect "table constraints reject invalid registrations" \
  "$(q "DO \$\$ BEGIN
    BEGIN INSERT INTO admin.managed_config_keys (config_key, value_kind) VALUES ('bad_no_kind', NULL); RAISE EXCEPTION 'c1'; EXCEPTION WHEN check_violation THEN NULL; END;
    BEGIN INSERT INTO admin.managed_config_keys (config_key, value_kind, max_text_chars) VALUES ('bad_json_max', 'json', 100); RAISE EXCEPTION 'c2'; EXCEPTION WHEN check_violation THEN NULL; END;
    BEGIN INSERT INTO admin.managed_config_keys (config_key, value_kind, validator) VALUES ('bad_validator_ns', 'json', 'public.evil(jsonb,text)'); RAISE EXCEPTION 'c3'; EXCEPTION WHEN check_violation THEN NULL; END;
  END \$\$; SELECT 'ok';")" "ok"

psql_db postgres >/dev/null <<'SQL'
-- 新增一个纯文本 prompt key：只插一行登记，不写任何函数
INSERT INTO admin.managed_config_keys (config_key, managed_via, value_kind, max_text_chars, validator, note)
VALUES ('demo_short_prompt', 'operations_config', 'text', 10, NULL, 'test prompt key');

-- 新增一个带独立校验函数的 JSON key：建函数 + 插一行登记，不碰 validate_managed_config_value
CREATE FUNCTION admin.validate_demo_feature_config(p_value jsonb, p_text_value text)
RETURNS void LANGUAGE plpgsql IMMUTABLE SET search_path TO 'pg_catalog' AS $$
BEGIN
  IF jsonb_typeof(p_value) <> 'object' OR jsonb_typeof(p_value -> 'enabled') <> 'boolean' THEN
    RAISE EXCEPTION 'demo_feature_config requires enabled boolean' USING ERRCODE = '22023';
  END IF;
END $$;
REVOKE ALL ON FUNCTION admin.validate_demo_feature_config(jsonb, text) FROM PUBLIC;

INSERT INTO admin.managed_config_keys (config_key, managed_via, value_kind, max_text_chars, validator, note)
VALUES ('demo_feature_config', 'operations_config', 'json', NULL, 'admin.validate_demo_feature_config(jsonb,text)', 'test json key');
SQL

expect "new prompt & json keys work end-to-end through authenticated admin RPCs" \
  "$(q "DO \$\$
  DECLARE
    v_d1 admin.config_drafts;
    v_r1 admin.config_releases;
    v_d2 admin.config_drafts;
    v_r2 admin.config_releases;
  BEGIN
    SET LOCAL ROLE authenticated;
    PERFORM set_config('request.jwt.claim.sub', '11111111-1111-1111-1111-111111111111', true);

    -- 超长 11 字被拒
    BEGIN
      PERFORM admin.upsert_config_draft('test', 'demo_short_prompt', NULL, '12345678901', 'over');
      RAISE EXCEPTION 'over-limit prompt should fail';
    EXCEPTION WHEN invalid_parameter_value THEN NULL;
    END;

    v_d1 := admin.upsert_config_draft('test', 'demo_short_prompt', NULL, '你好世界', 'v1');
    v_r1 := admin.publish_config_draft(v_d1.id);
    v_d2 := admin.upsert_config_draft('test', 'demo_short_prompt', NULL, '第二版文本', 'v2');
    v_r2 := admin.publish_config_draft(v_d2.id);
    PERFORM admin.rollback_config_release(v_r1.id);

    -- JSON key 非法形状被拒，合法对象发布成功
    BEGIN
      PERFORM admin.upsert_config_draft('test', 'demo_feature_config', '{\"enabled\":\"no\"}'::jsonb, NULL, 'bad');
      RAISE EXCEPTION 'invalid demo json should fail';
    EXCEPTION WHEN invalid_parameter_value THEN NULL;
    END;
    v_d1 := admin.upsert_config_draft('test', 'demo_feature_config', '{\"enabled\":true}'::jsonb, NULL, 'ok');
    PERFORM admin.publish_config_draft(v_d1.id);
    RESET ROLE;
  END \$\$;
  SELECT (SELECT text_value || ':' || version FROM app_core.runtime_config WHERE key = 'demo_short_prompt')
      || '|' || (SELECT (value ->> 'enabled') || ':' || version FROM app_core.runtime_config WHERE key = 'demo_feature_config');")" \
  "你好世界:3|true:1"

# 清理两个演示 key 后验证迁移重跑幂等
psql_db postgres >/dev/null <<'SQL'
DELETE FROM admin.config_releases WHERE config_key IN ('demo_short_prompt', 'demo_feature_config');
DELETE FROM admin.config_drafts WHERE config_key IN ('demo_short_prompt', 'demo_feature_config');
DELETE FROM app_core.runtime_config WHERE key IN ('demo_short_prompt', 'demo_feature_config');
DELETE FROM admin.managed_config_keys WHERE config_key IN ('demo_short_prompt', 'demo_feature_config');
DROP FUNCTION admin.validate_demo_feature_config(jsonb, text);
SQL

migrated_md5="$(q "$md5_sql")"
psql_db postgres >/dev/null < "$migration"
expect "idempotent rerun keeps all function md5s identical" "$(q "$md5_sql")" "$migrated_md5"

# 8. $guard$ 保护：现行函数被篡改时拒绝执行且事务回滚
q "CREATE DATABASE guard_db" >/dev/null
load_baseline guard_db
psql_db guard_db -c "ALTER FUNCTION admin.validate_managed_config_value(text, jsonb, text) SET search_path TO pg_catalog, public;" >/dev/null
if out=$(psql_db guard_db < "$migration" 2>&1); then
  fail "guard: migration ran on altered validate_managed_config_value"
fi
[[ "$out" == *'differs from reviewed production text'* ]] || fail "guard: unexpected error [$out]"
expect "guard rollback kept 3 columns absent" \
  "$(psql_db guard_db -At -c "SELECT count(*) FROM information_schema.columns WHERE table_schema='admin' AND table_name='managed_config_keys' AND column_name IN ('value_kind','max_text_chars','validator')")" "0"

# 9. $verify$ 对齐测试：模拟 TEST 库残留的历史改版前旧配置行（迁移前后都应判定为不合法且不阻塞迁移），以及新旧判定不一致时必须回滚
q "CREATE DATABASE stale_test_db" >/dev/null
load_baseline stale_test_db
psql_db stale_test_db -c "INSERT INTO app_core.runtime_config (key, value, version) VALUES ('miniapp_invite_reward_rules', '{\"rules\":[],\"total_cap_credits\":1000}'::jsonb, 1), ('vip_purchase_enabled', 'true'::jsonb, 1);" >/dev/null
psql_db stale_test_db >/dev/null < "$migration"
expect "stale pre-existing invalid row stays rejected while migration succeeds" \
  "$(psql_db stale_test_db -At -c "DO \$\$ BEGIN
    PERFORM admin.validate_managed_config_value('vip_purchase_enabled', 'true'::jsonb, NULL);
    BEGIN
      PERFORM admin.validate_managed_config_value('miniapp_invite_reward_rules', '{\"rules\":[],\"total_cap_credits\":1000}'::jsonb, NULL);
      RAISE EXCEPTION 'stale row unexpectedly passed';
    EXCEPTION WHEN invalid_parameter_value THEN NULL;
    END;
  END \$\$; SELECT 'ok';")" "ok"

echo "all checks passed"

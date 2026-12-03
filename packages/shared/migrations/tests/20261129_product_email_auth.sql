-- Run after fixtures/product_auth_harness.sql and the actual migration in an isolated DB.
DO $$
DECLARE first_id uuid; second_id uuid; v integer; n integer;
BEGIN
  IF has_function_privilege('anon','app_core.issue_email_session(uuid,integer,text,timestamptz)','EXECUTE')
    OR has_table_privilege('authenticated','app_core.auth_sessions','SELECT')
    OR has_table_privilege('service_role','app_core.email_identities','INSERT') THEN RAISE EXCEPTION 'Credential ACL widened'; END IF;
  IF (SELECT count(*) FROM app_core.find_product_email('admin@example.invalid')) <> 0
    OR (SELECT count(*) FROM app_core.find_product_email('old@example.invalid')) <> 0 THEN RAISE EXCEPTION 'Non-product identity exposed'; END IF;
  IF (SELECT count(*) FROM app_core.issue_email_session('10000000-0000-4000-8000-000000000005',0,repeat('e',64),now()+interval '1 day')) <> 0 THEN RAISE EXCEPTION 'Unverified identity accepted'; END IF;
  SELECT user_id INTO STRICT first_id FROM app_core.issue_email_session('10000000-0000-4000-8000-000000000001',0,repeat('a',64),now()+interval '1 day');
  SELECT user_id INTO STRICT second_id FROM app_core.issue_email_session('10000000-0000-4000-8000-000000000002',0,repeat('b',64),now()+interval '1 day');
  IF first_id = second_id OR (SELECT tg_id FROM app_core.users WHERE id = first_id) IS NOT NULL THEN RAISE EXCEPTION 'Email identity mixed with TG'; END IF;
  IF (SELECT bonus_credits FROM billing.user_wallets WHERE user_id = first_id) <> 0 THEN RAISE EXCEPTION 'Email received TG signup money'; END IF;
  IF (SELECT bonus_credits FROM billing.user_wallets w JOIN app_core.users u ON u.id=w.user_id WHERE u.tg_id='1001') <> 398 THEN RAISE EXCEPTION 'Existing TG wallet changed'; END IF;
  INSERT INTO app_core.users(tg_id) VALUES('1002');
  IF (SELECT bonus_credits FROM billing.user_wallets w JOIN app_core.users u ON u.id=w.user_id WHERE u.tg_id='1002') <> 398 THEN RAISE EXCEPTION 'New TG signup regressed'; END IF;
  IF (SELECT user_id FROM app_core.read_product_session(repeat('a',64))) <> first_id THEN RAISE EXCEPTION 'Wrong session owner'; END IF;
  v := app_core.begin_email_recovery('10000000-0000-4000-8000-000000000001');
  IF v <> 1 OR app_core.begin_email_recovery('10000000-0000-4000-8000-000000000001') IS NOT NULL THEN RAISE EXCEPTION 'Recovery exclusion failed'; END IF;
  IF EXISTS(SELECT 1 FROM app_core.read_product_session(repeat('a',64))) THEN RAISE EXCEPTION 'Old session survived recovery'; END IF;
  IF NOT EXISTS(SELECT 1 FROM app_core.read_product_session(repeat('b',64))) THEN RAISE EXCEPTION 'Recovery revoked another account'; END IF;
  IF EXISTS(SELECT 1 FROM app_core.issue_email_session('10000000-0000-4000-8000-000000000001',0,repeat('c',64),now()+interval '1 day')) THEN RAISE EXCEPTION 'Stale login crossed recovery fence'; END IF;
  PERFORM app_core.finish_email_recovery('10000000-0000-4000-8000-000000000001',1);
  FOR n IN 1..15 LOOP
    PERFORM app_core.issue_email_session('10000000-0000-4000-8000-000000000001',1,md5(n::text)||md5(n::text),now()+interval '1 day');
  END LOOP;
  IF (SELECT count(*) FROM app_core.email_identities WHERE user_id=first_id) <> 1 THEN RAISE EXCEPTION 'Repeated login duplicated root'; END IF;
  IF (SELECT count(*) FROM app_core.auth_sessions WHERE user_id=first_id AND revoked_at IS NULL) <> 10 THEN RAISE EXCEPTION 'Live session cap failed'; END IF;
  PERFORM app_core.revoke_product_session(repeat('b',64));
  IF EXISTS(SELECT 1 FROM app_core.read_product_session(repeat('b',64))) THEN RAISE EXCEPTION 'Logout not immediate'; END IF;
END;
$$;
SET ROLE service_role;
SELECT count(*) AS permitted_product_lookup FROM app_core.find_product_email('first@example.invalid');
RESET ROLE;

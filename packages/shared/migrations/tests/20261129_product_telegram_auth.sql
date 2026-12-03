DO $$
DECLARE tg_user uuid; existing_user uuid; n integer;
BEGIN
  SELECT id INTO STRICT existing_user FROM app_core.users WHERE tg_id='1001';
  tg_user:=app_core.issue_telegram_session('1001',repeat('d',64),now()+interval '1 day');
  IF tg_user<>existing_user THEN RAISE EXCEPTION 'Web Telegram created a different root'; END IF;
  IF (SELECT method FROM app_core.read_product_session(repeat('d',64)))<>'telegram'
    OR (SELECT tg_id FROM app_core.read_product_session(repeat('d',64)))<>'1001' THEN RAISE EXCEPTION 'Telegram identity was lost'; END IF;
  IF EXISTS(SELECT 1 FROM app_core.email_identities WHERE user_id=tg_user) THEN RAISE EXCEPTION 'Telegram root linked to email'; END IF;
  PERFORM app_core.begin_email_recovery('10000000-0000-4000-8000-000000000002');
  IF NOT EXISTS(SELECT 1 FROM app_core.read_product_session(repeat('d',64))) THEN RAISE EXCEPTION 'Email recovery revoked Telegram'; END IF;
  PERFORM app_core.create_auth_login_state(repeat('1',64),repeat('2',64),repeat('3',64),repeat('x',64),'/profile','https://web.example.invalid');
  IF EXISTS(SELECT 1 FROM app_core.claim_auth_login_state(repeat('1',64),repeat('4',64))) THEN RAISE EXCEPTION 'Wrong browser claimed login'; END IF;
  SELECT count(*) INTO n FROM app_core.claim_auth_login_state(repeat('1',64),repeat('2',64));
  IF n<>1 OR EXISTS(SELECT 1 FROM app_core.claim_auth_login_state(repeat('1',64),repeat('2',64))) THEN RAISE EXCEPTION 'OIDC transaction replay accepted'; END IF;
  IF has_function_privilege('anon','app_core.issue_telegram_session(text,text,timestamptz)','EXECUTE')
    OR has_table_privilege('authenticated','app_core.auth_login_states','SELECT') THEN RAISE EXCEPTION 'OIDC ACL widened'; END IF;
  UPDATE app_core.auth_sessions SET created_at=now()-interval '12 days',expires_at=now()-interval '10 days'
    WHERE digest=repeat('d',64);
  IF app_core.prune_product_auth()<1 THEN RAISE EXCEPTION 'Expired session cleanup missing'; END IF;
END;
$$;

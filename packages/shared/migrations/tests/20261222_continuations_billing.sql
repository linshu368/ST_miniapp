-- TEST postflight for 20261222_continuations_billing.sql.
-- Structure, privilege and patch checks only: never touches wallets (charge/refund behaviour is covered by
-- scripts/test-continuations-migration.sh on a disposable database).
BEGIN;
DO $verify$
BEGIN
  IF to_regclass('billing.continuation_share_rewards') IS NULL THEN
    RAISE EXCEPTION 'continuations_billing: table missing';
  END IF;
  IF has_table_privilege('service_role', 'billing.continuation_share_rewards', 'SELECT')
     OR has_function_privilege('service_role', 'billing.grant_continuation_share_reward(billing.usage_charges)', 'EXECUTE')
     OR has_function_privilege('service_role', 'billing.reverse_continuation_share_reward(uuid)', 'EXECUTE')
     OR has_function_privilege('service_role', 'billing.lock_continuation_share_wallets(uuid,jsonb,jsonb)', 'EXECUTE')
     OR NOT has_function_privilege('service_role',
       'billing.charge_llm_usage(uuid,text,uuid,text,text,text,integer,integer,numeric,numeric,numeric,numeric,boolean,jsonb)', 'EXECUTE')
     OR NOT has_function_privilege('service_role', 'billing.refund_llm_usage_charge(uuid,text)', 'EXECUTE') THEN
    RAISE EXCEPTION 'continuations_billing: unexpected privileges';
  END IF;
  IF (SELECT md5(prosrc) FROM pg_proc WHERE oid =
        'billing.charge_llm_usage(uuid,text,uuid,text,text,text,integer,integer,numeric,numeric,numeric,numeric,boolean,jsonb)'::regprocedure)
       <> '4a7325bcb950e6ca63ea456892794b88'
     OR (SELECT md5(prosrc) FROM pg_proc WHERE oid = 'billing.refund_llm_usage_charge(uuid,text)'::regprocedure)
       <> '185e15743f7f3a24751f964ff732f19a'
     OR (SELECT md5(prosrc) FROM pg_proc WHERE oid = 'billing.grant_bonus_credits(uuid,numeric,text,text,text,jsonb)'::regprocedure)
       <> '36de910fc74da4469a7f20cc6d89370a' THEN
    RAISE EXCEPTION 'continuations_billing: money functions not at the expected text';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conrelid = 'billing.wallet_ledger'::regclass
                 AND conname = 'wallet_ledger_entry_type_check' AND NOT convalidated
                 AND strpos(pg_get_constraintdef(oid), 'continuation_share_reward_reversal') > 0) THEN
    RAISE EXCEPTION 'continuations_billing: wallet entry types missing';
  END IF;
END;
$verify$;
ROLLBACK;

# Relay provider integration contract

## Scope / Trigger

Packy / OneXModel text generation, authorized model directories, native cost observations and account balance probes. Local implementation is separate from remote migration/deployment/paid acceptance. See [runbook](../../../../docs/relay-providers.md).

## Signatures

Extend `LLM_PROVIDER_CAPABILITIES` and the existing provider directory/transport. Admin balance is `GET /api/admin/model-providers/:provider/balance`. CLI is `model-provider models|balance`. Managed key is `llm_relay_provider_config`; calls/jobs remain in ops, not provider tables.

## Contracts

Inference Key and management system token/user ID are separate. Runtime config owns `ONEXM_*`, `PACKY_*` and the deployed `USERT_ID` spelling. Optional local provider proxies follow Venice's opt-in pattern. Never follow credential-bearing redirects. Directory authorization comes from the configured Key; public pricing only supplies capability evidence. Unknown USD stays NULL; quota ratios/display currency do not prove real dollar cost. Cache/reasoning token counters are subsets. Original provider routing/caching fields stay provider-gated.

The user's 2026-11-24 correction makes `ONEXM_*` the sole OneXModel environment prefix, with no legacy fallback; Docker startup remains unchanged. Registry inference names, runtime management/proxy reads, env examples and Railway API/monitor references must agree. Deploy the renamed credentials and code together; IaC changes do not apply automatically. Railway variable-name presence alone does not prove nonempty values or process inheritance. The production directory failed at the missing-Key branch before upstream I/O; the local prefix repair awaits environment migration, deployment and real acceptance.

## Validation & Error Matrix

Missing credentials, HTML, auth/429/5xx and timeout preserve explicit unavailable/stale states. Real zero is distinct from missing/failed. Cost jobs use database leases, finite retries/windows and exact request/account/Key/model attribution; refunds, duplicate/contradictory invoices and incomplete pagination are never guessed. Failed or skipped balance samples reset consecutive recovery; no healthy evaluation after probe failure. Ledger/monitor/notification failures cannot change user billing.

## Good / Base / Bad Cases

Good: authenticated Key returns an empty model list and Admin shows the empty state. Base: management credentials are absent but inference remains usable. Bad: importing all public pricing models to hide an empty Key list, treating quota as USD, silently changing model/Key/group, or retrying a model POST to collect usage.

## Tests Required

As of the 2026-11-26 guard repair, both relay SQL files require the post-p7 `analytics` schema. The existing harness supports only `renamed` (also the default), creates canonical fixtures directly and imports only the historical view's SELECT body. Do not add retired-schema fallbacks, reconstruct compatibility views or allowlist this path. Both confirmed production and TEST catalogs already contain relay structures; repository source correction is not authorization to rerun applied migrations or change ledger checksums. Preserve exact historical source hashes and stop on any checksum mismatch. Earlier three-layout results below describe the prior harness, not its current contract.

Extend existing contracts/transport/directory/recovery/CLI coverage and run `relay-providers.test.ts`. Verify actual sanitized log fields, schema/runtime consumers, legitimate zero, missing usage, exact/ambiguous/refund invoice paths, leases and invoice uniqueness. `test-relay-provider-migration.mjs` is PG17 WASM supplementary evidence: verify CONCURRENTLY, multiple connections, capacity and final source hashes on independent PG17/TEST before production. User may waive local UI tests without waiving typecheck/build or remote release checks. Isolate local optional credentials in Node child-process env; empty PowerShell env assignment deletes a variable and dotenv can load it again.

## Wrong vs Correct

Wrong: infer success from mocks, source migrations or a public model list. Correct: label repository/local/TEST/production evidence separately; keep unknown values unknown, fail on unrecognized function source hashes, and publish new models only after migration and consumer verification. Roll back by disabling new providers while retaining historical observations and compatible enums.

2026-11-24 TEST follow-up: p7's canonical cost-view schema is analytics, not miniapp_analytics. Inspect branch metadata and catalog function hashes before deriving migrations; compare all relevant functions before DDL. PG17 can emit bare cost_pending booleans, and CREATE OR REPLACE VIEW must explicitly preserve reloptions. Existing harness covers legacy/renamed/compat layouts and actual TEST first-token/recovery/model validators. Directory endpoint compatibility is insufficient: veto explicit non-text/non-chat capabilities and known image-generation families before fallback; retain vision-input/text-output chat. Latest Packy deepseek-v4-flash and OneX gemini-3.8-flash real streams passed; other listed OneX models can still return model_not_found. Provider verification also invokes response-alert observers; account for TEST incident/outbox side effects. See runbook for the explicit correction authorization for the two SQL files.

## apipaths addendum (2026-12-02)

Third relay provider with an inference Key only. No management token: `getRelayManagementConfig('apipaths')` returns empty, balance is `not_configured`, no balance monitor. Read the platform request id from `x-oneapi-request-id` (never `x-request-id`; it differs on non-stream responses) and store it as `ops.llm_calls.request_id`. Its token log has no pagination/filter and its row `id` is positional, so cost reconciliation must match by `request_id` only and use it as `upstream_log_id`. 500000 quota = CNY 1; USD needs an explicitly published rate. Published `llm_relay_provider_config` values that predate the provider have no `apipaths` key: schema and SQL validator must treat it as absent/default, never fail the other providers' policy reads. The migration `20261202_apipaths_provider_expand.sql` uses anchor-count guards instead of whole-function hashes.

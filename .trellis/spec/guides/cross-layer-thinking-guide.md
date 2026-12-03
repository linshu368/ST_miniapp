# Cross-Layer Thinking Guide

Before coding a cross-layer feature, map the full flow:

```text
UI / caller -> shared contract -> backend route -> feature/service -> repository -> Supabase -> response -> UI
```

Check each boundary:

- What is the exact input and output type?
- Is the type defined in `packages/shared/src/api/*`?
- Where is validation performed?
- Which layer owns defaults and normalization?
- What happens for empty, null, invalid, unauthorized, and upstream-failure cases?
- Which tests prove the round trip?
- Which existing or new log events cover this change, its failure paths, and request/job correlation? Complete the [logging integration planning gate](../backend/app/logging-integration-planning.md) before starting implementation.
- Is this feature shared across all active surfaces, per-surface differentiated, or single-surface only? Confirm with the user and complete the [surface policy planning gate](./surface-policy-planning.md) before starting implementation.

ST_miniapp-specific reminders:

- Application packages must not import each other.
- Frontend/admin/CS must not use DB row types.
- LLM billing must not bypass `features/generation`.
- Runtime config must not bypass `platform/runtime-config.ts`.
- Database placement (new table, column, jsonb key, config key, function; billing, LLM calls, background jobs) follows [`docs/db/CONTRACT.md`](../../../docs/db/CONTRACT.md); check [`docs/db/registry.yaml`](../../../docs/db/registry.yaml) before adding anything.
- Route readiness is visible through `@frontend-ready`.

> Historical record: superseded by the user-approved generic core architecture. See [the 2026-12-08 audit](../../../docs/plans/ai-worker-legacy-audit-2026-12-08.md). Persona methods and Worker-owned product prompt packs described below have been retired.

# ADR 0001 — RPC entrypoint with one internal execution gateway

Status: superseded. See [ADR 0002](0002-generic-core-and-embedding.md). The implementation details below are historical.

## Decision

One independently deployable worker (`ai-api`) exposes five persona RPC
methods (`careerTalentStrategist`, `seniorEducator`,
`growthSupportAdvisor`, `contextSpecialist`, `platformNavigator`) with the
feature inside the call, plus the governed `orchestrator()` front door and
infrastructure/control methods (`embedText`, `getExecutionStatus`,
`cancelExecution`). Every call enters the same internal gateway
(`src/gateway/agent/`): validate → authorize → gate → budget → plan →
execute → settle. See `src/entrypoint.ts` (module-local dispatch, no
runtime-visible `executeAgent`/`runTool`).

The model client (`src/integrations/llm/`) is transport only — parsing,
timeouts, selective transient retries within the remaining budget. It
cannot authorize an action or raise a budget. There is no second gateway.

## Ownership

| Concern | Owner | Non-owner |
|---|---|---|
| Auth, entitlements, business records/writes | SkillPassport / LTE Pages | worker |
| Wire schemas, error/stream/job contracts | `ai-protocol` (neutral, no secrets, no `openai` dep) | worker, apps |
| Admission, budgets, planning validation, settlement | worker gateway/orchestrator | Pages |
| Prompts, manifests, tool subsets | worker `agents/` + `config/` | `ai-protocol`, apps |

## Trade-offs

- Dormant slices cost nothing but add surface to review at activation;
  mitigated by manifest-disabled deny pre-spend (`FEATURE_ACCESS_DENIED`).
- Dual-run at cutover doubles model spend per flipped action; bounded by
  per-action budget caps (`src/config/policy.ts`) and 60/min durable rate
  limits.
- HMAC-SHA256 assertions (WebCrypto, 30s skew) instead of mTLS: zero
  infra, binding-scoped callers, short-lived action-bound claims.
- The 4000-token-class budget caps are new spend ceilings, not behavior;
  model chains/temperatures mirror source values exactly (see migration
  record parity notes).

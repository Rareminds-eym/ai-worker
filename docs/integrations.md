# Integrations — owners, scopes, failures

All bindings resolve per request (`src/env.ts`); never cached in module
globals. Secrets are names only — no values in repo.

| External service | Direction | Scope | Failure behavior |
|---|---|---|---|
| OpenRouter (`.../v1` base, `src/config/policy.ts` chains) | worker → provider | per-action model chain, output cap, temp, timeout | transient-only retry (429/5xx/timeout); 4xx never retried; typed `INVALID_MODEL_OUTPUT` after bounded repair; placeholder key → typed 400, zero spend |
| Embedding worker (`EMBEDDING_SERVICE` binding) | worker tool → embedding RPC → pgvector `vector(1536)` | scoped retrieval for matching/curation tasks | `DEPENDENCY_UNAVAILABLE` (retryable, never silent skip) |
| SkillPassport internal (`POST /api/internal/ai/v1`, HMAC service token + per-user claim) | worker tools → Pages | 7 scoped actions (`attempt:get`, `sections:get`, `stream-questions:get`, `adaptive:get` + attempt linkage, …) | fail-closed nulls (adaptive), `STALE_REVISION` 409 on apply |
| LTE internal (planned `data` / `apply-evaluation` endpoints) | worker → LTE | submission/rubric reads, validated proposal apply | deferred to cutover — bounded proposal needs no tools today |
| Usage queue + DLQ (`ai-usage-queue`, `ai-usage-dlq`) | worker → queue consumer | outbox `{outboxId, executionId}`, first-write-wins | send failure never fails finalization (outbox is truth); poison → retry → DLQ alert |
| GitHub Packages (`@rareminds-eym/ai-protocol` dist) | CI/install → registry | pinned artifact for independent CI | LTE local install 401 without token — vendored 0.20.0 copy only; real install at cutover |

Provider secrets live only in the worker. Pages holds no AI provider
credentials after cutover. SSO auth is never replaced with
`supabase.auth.*`.

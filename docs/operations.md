# Operations - alerts, replay, retention, rollback, incidents

Reviewed 12 December 2026. See [current integrations](integrations.md).

## Rollback (per action)

1. Stop new admissions (registered action policy denies admission — deny, never bypass).
2. In-flight jobs keep their pinned executor + application contract.
3. Restore only a retained, tested implementation with compatible platform contracts and configuration. Retired persona methods are not a rollback target.
4. Verify auth/entitlement/ownership/spend still enforced on both paths.
5. Timeout ≠ proof of non-start — no legacy fallback unless durable
   evidence proves no conflicting execution. Kill stops admissions; never
   bypasses gates, never invokes old code for an unknown new outcome.

Deployments go through controlled CI only. No production deploys from a
developer laptop. Key rotation and credential removal are controlled
deployment actions.

## Retention (durations OPEN — pending approval, not decided here)

Business (app Supabase/R2 — app policy owns) · conversational (DO working
state, bounded, app canonical) · operational (execution ledgers and graph checkpoints - through
rollback + audit window) · ephemeral (request memory — discarded
post-execution) · usage/audit (append-only — restricted corrections only).
Deletion/revocation hooks, R2 expiry, corrupted-state recovery: OPEN.

## SLOs (targets OPEN — per-action approval required)

Availability · p95 total + first-token latency (streams) ·
error/provider-failure/unknown-usage rates · budget alert + kill-switch
thresholds · queue lag + execution/graph age. No universal defaults.

## Alerts

Anomalous spend · error spikes · stuck executions · DLQ backlog · stale
accounting/unfinalized reservations · send-failure and stuck-execution
notices from the reconciler (`scheduled` cron `*/15`, bounded redelivery,
alerts-only on stuck — never auto-settles spend).

## Incident diagnosis

Correlate `requestId` -> `executionId` -> `operationId` -> `invocationId`
(child spans per attempt). Ledgers hold plans/checkpoints/terminal outbox;
reconciler resumes from persisted evidence, never blind paid replay.
Streaming: finalize at close/error/disconnect; partial turns stay partial,
usage persists independently of browser connectivity.

## Staging-gated (not provable locally)

Soak, live latency/cost/error demonstration, recovery + rollback drills,
dashboard wiring, crash-recovery replay, step-journal sizing, lost-ack race
against live runtime.

## Embedding and credit diagnosis

Facilitator text/index requests use `FACILITATOR_EMBEDDING_SERVICE` targeting
`ai-api#EmbeddingService`; generic RPC needs the existing provider and durable
rate-limit bindings. The CLI additionally needs the protected HTTP secret.
Missing configuration fails closed; do not restore an implicit old-Worker fallback.
Career and other standalone consumers still need their existing service.

For billed voice/core requests, inspect the execution outbox and SSO wallet
operations/invocations/allocations/ledger. OpenRouter evidence comes from direct
generation lookup; native Cloudflare evidence comes from Gateway. Zero verified
cost releases the hold. Unknown evidence remains pending; a timeout is not proof
of no provider charge. Reconcile evidence, not inference. Generic infrastructure
embedding requests do not automatically produce a customer-wallet operation.

Never clear pending history or financial tables as a recovery procedure. The
user-authorized disposable local reset was test-data maintenance, not routine
production repair. Backups, explicit environment/scope authorization and verified
queue isolation are necessary before any such local reset.

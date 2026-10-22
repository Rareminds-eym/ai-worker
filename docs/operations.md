# Operations — alerts, replay, retention, rollback, incidents

## Rollback (per action)

1. Stop new admissions (manifest/flag off — deny, never bypass).
2. In-flight jobs keep their pinned executor + application contract.
3. Legacy path resumes (never deleted pre-window).
4. Verify auth/entitlement/ownership/spend still enforced on both paths.
5. Timeout ≠ proof of non-start — no legacy fallback unless durable
   evidence proves no conflicting execution. Kill stops admissions; never
   bypasses gates, never invokes old code for an unknown new outcome.

Deployments go through controlled CI only. No production deploys from a
developer laptop. Key rotation and credential removal are controlled
deployment actions.

## Retention (durations OPEN — pending approval, not decided here)

Business (app Supabase/R2 — app policy owns) · conversational (DO working
state, bounded, app canonical) · operational (ledgers/Workflows — through
rollback + audit window) · ephemeral (request memory — discarded
post-execution) · usage/audit (append-only — restricted corrections only).
Deletion/revocation hooks, R2 expiry, corrupted-state recovery: OPEN.

## SLOs (targets OPEN — per-action approval required)

Availability · p95 total + first-token latency (streams) ·
error/provider-failure/unknown-usage rates · budget alert + kill-switch
thresholds · queue lag + workflow age (jobs). No universal defaults.

## Alerts

Anomalous spend · error spikes · stuck executions · DLQ backlog · stale
accounting/unfinalized reservations · send-failure and stuck-execution
notices from the reconciler (`scheduled` cron `*/15`, bounded redelivery,
alerts-only on stuck — never auto-settles spend).

## Incident diagnosis

Correlate `requestId` → `executionId` → `workflowId` → `operationId`
(child spans per attempt). Ledgers hold plans/checkpoints/terminal outbox;
reconciler resumes from persisted evidence, never blind paid replay.
Streaming: finalize at close/error/disconnect; partial turns stay partial,
usage persists independently of browser connectivity.

## Staging-gated (not provable locally)

Soak, live latency/cost/error demonstration, recovery + rollback drills,
dashboard wiring, crash-recovery replay, step-journal sizing, lost-ack race
against live runtime.

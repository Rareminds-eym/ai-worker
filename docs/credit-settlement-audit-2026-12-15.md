# Credit settlement and cancellation audit — 2026-12-15

## Observed incident

Read-only local SSO and ExecutionLedger inspection found four pending operations for the educator account under investigation. All four are `facilitator.suggestions`, each reserving one credit. They started within 167 ms, failed after transport errors, and recorded no Gateway log candidate or token totals. Their admission, invocation and terminal outbox records remain undelivered. These are not the four stages of a voice turn.

Snapshot: granted 100, spent 2.915042476800, reserved 4; remaining 97.084957523200, available 93.084957523200. No wallet mutation or waiver was performed.

Confirmed: settlement lacks verified cost evidence. Not established: whether Cloudflare accepted/billed these requests, whether matching remote logs exist, and which environment/configuration failure prevented recovery. A transport exception alone proves neither zero usage nor a billable charge.

## Current behavior and gaps

| Case | Current behavior / evidence | Required follow-up |
|---|---|---|
| No dispatch | SQL releases reservation and seals late dispatch | Preserve |
| Successful billable call | Verified invocation costs converted under pinned wallet policy | Preserve |
| Verified zero | Zero charge, unused reservation released | Preserve; never use a minimum one-credit fee |
| Transport failure after dispatch | Unknown cost stays pending; consumer retries evidence lookup | Diagnose remote evidence/configuration and recover incident |
| Delayed evidence | Existing consumer can resolve and finalize after execution fails | New regression cases cover positive and zero cost |
| Duplicate operation delivery | Wallet SQL/idempotent debit prevents repeat charging | Preserve; distinguish new random operations from replay |
| Automatic suggestions | Hook runs on mount/lesson change; backend creates random operation and session IDs on every request | Deduplicate in-flight requests and use a bounded actor/lesson/content-version identity; repeated UI mounts must not create independent charges |
| Browser Stop | Frontend aborts; stream adapter cancels reader; Worker SSE terminal callback cancels execution | Verify full browser→Pages→RPC→provider chain, including abort before stream headers |
| Provider cancellation | Workers AI binding deadline is a timeout race; inference may continue upstream | Never promise zero cost on Stop; stop subsequent steps and reconcile actual incurred cost |
| Partial generation | Dispatched work remains billable when evidence confirms cost | Test partial stream + Stop, timeout, invalid output, and completion/cancel races end to end |
| Crash after dispatch | Reconciler has a legacy credit-invocation stale sweep; generic wallet recorder uses wallet outbox | Add generic wallet crash-boundary tracking/recovery without duplicating legacy paths |
| Permanently unavailable evidence | Unknown wallet outcome retries without a bounded operational resolution path | Persist evidence attempts/reasons, escalating age alerts and explicit reviewed resolution; do not silently infer zero |
| Queue starvation | Recovery scan always selects oldest undelivered IDs with a bounded limit | Add fair persisted retry scheduling so unresolved old rows cannot indefinitely exclude newer rows |
| Final cost exceeds reservation | SQL expands only when policy permits and available funds suffice; otherwise pending error | Test exhausted balance at settlement and expose actionable recovery |
| Voice turn | STT, voice embedding, reasoning and TTS are separately accounted operations | Verify one charge per dispatched invocation; cancellation stops later steps, earlier incurred costs still settle |

The UI's temporarily-held amount is a reservation, not a final charge. Displaying remaining separately from available is correct; hiding the hold would not fix settlement.

## Repair sequence and acceptance gates

1. **Incident evidence:** verify Gateway account/token/log-search wiring without printing secrets; search the four invocation identities using metadata-only reads. Apply verified cost through existing idempotent settlement. If evidence is absent, retain an explicit unresolved case rather than clear it blindly.
2. **Suggestion admission:** suppress duplicate in-flight requests, bind identity to actor/lesson/content revision and a bounded refresh generation, and preserve explicit user refresh. Test concurrent mounts and changed lessons. Do not use a module-global authenticated service binding.
3. **Cancellation:** carry execution identity and an authenticated cancel request through platform adapters; record cancellation durably before acknowledgement. Handle cancellation before headers, during output, after output and on navigation. Preserve cost outcomes even when output delivery stops. Where the provider supports actual abort, wire and verify it; otherwise document the limitation.
4. **Generic recovery:** record generic wallet dispatch/outcome crash boundaries, add fair due-time retries, bounded backoff and aged alerts. Keep invocation/model/provider identity checks strict. Recover without redispatching inference or double debiting.
5. **Acceptance matrix:** run shared, dedicated and combined-wallet SQL cases plus real Durable Object cancellation/concurrency tests. Use deterministic fake providers for faults. Separately run an authorized short live/browser case to prove provider evidence and balance refresh. Do not declare production readiness from mocks.

## Verification performed

- Existing Worker unit suite: 262 passed before additions.
- Added two wallet-consumer regressions: missing evidence retains a failed dispatch; later verified positive/zero evidence settles without redispatch. Focused file: 10 passed.
- SSO credit RPC tests: 17 passed.
- Generic wallet SQL suite: 33 passed in disposable PGlite PostgreSQL, including shared/dedicated/combined funding, no-dispatch, uncertain dispatch, replay, zero costs and settlement expansion.
- Local database/DO reads only. No paid inference, balance/history changes, deployment or live cancellation test.

This document is the repair plan and evidence record, not a claim that the incident or all gaps above have already been fixed.

# Facilitator shared-credit integration

## Current status ? 12 December 2026

Registered user-billed actions use the generic SSO shared wallet. Funding also
supports dedicated and combined policies; current local funding is shared.
Only voice-query embeddings are user-billed. Facilitator text-query and course
index embeddings now run inside the generic AI Worker embedding service with
their existing platform-funded behavior. See [embedding relocation](embedding-worker-relocation.md)
and [voice credit boundaries](voice-embedding-credit-integration.md).

Native Cloudflare calls use Gateway evidence. OpenRouter calls are direct and
use validated generation evidence. Verified zero cost means zero debit and
release of the reservation; unknown cost stays pending. The provisional
one-credit hold is not a fixed or minimum charge. The four voice model paths
remain separate operations; parent-turn aggregation is not implemented.

SSO owns `user_ai_credit_accounts`, `ai_credit_wallet_operations`,
`ai_credit_wallet_allocations`, `ai_credit_wallet_invocations` and
`ai_credit_ledger`. Settings and conversion/funding policies are configuration,
not additional user balances. Legacy usage/operation tables support retained
history. Archived display caches/outboxes are not accounting authorities.

The 30-credit starter is product configuration, not a guaranteed current user
balance. A user-authorized disposable local reset on 12 December cleared local
AI financial history and created one 100-credit shared wallet. That is local
test data, not a schema migration, subscription allocation or production policy.
No production reset or deployment is implied.

## Historical implementation and incident record

The dated sections below preserve evidence as observed at those times. Account
amounts, counts, temporary blockers and old provider routes are historical; use
[current integrations](integrations.md) and [operations](operations.md) for runtime guidance.

Scope: SkillPassport Facilitator for every authenticated, resource-authorized role, including learners, educators, school admins and college admins. No role selects another user's wallet. LTE retains platform-funded behavior. New Career requests use the same shared wallet; legacy billing adapters remain available to reconcile earlier requests.

Delivery sequence:
1. Extend the existing generic SSO wallet with policy-selected provisional holds and atomic settlement expansion. Preserve shared, dedicated and dedicated-first combined policies. Never overdraw or turn missing cost into zero.
2. Add a generic request-scoped Worker billing adapter, durable invocation events, queue settlement and terminal recovery. Bind the trusted platform product and feature registration, not browser role or amounts.
3. Route selected Facilitator text/helper and audio actions through that adapter, preserving stream completion, cancellation, idempotency, Gateway identity checks and all app-owned authorization.
4. Display shared-wallet billing and refresh pending/settled balances across all roles. Preserve backend credit-denial details without leaking provider payloads.
5. Verify real SQL behavior, concurrent reservations, Worker/queue failures, role-neutral subject isolation and existing app behavior. Apply additive migration/policies locally only, then verify local SSO accounting with synthetic provider costs.

The initial hold is a temporary policy-configured reservation (initially one credit), not a flat charge or a promise that an unknown provider bill is capped at that amount. Verified final cost uses the existing conversion policy. A larger actual charge expands the hold atomically from eligible available funds; if funds are insufficient, accounting remains pending without an overdraft. This follows a provisional-authorization model rather than guaranteed maximum-cost prepayment. Provider exposure remains bounded by action/rate/input/output limits, not by this hold alone.

No new per-role or per-feature allowance is minted. The existing configured 30-credit shared starter remains idempotent. Subscription/add-on grants remain outside this change. Historical platform-funded generations are not retroactively charged.

## Implementation and local activation

Implemented: request-scoped shared billing adapter, durable admission and invocation recovery, verified-cost queue settlement, cancellation handling, shared balance refresh, and resource-scoped school/college administrator course access. The billing boundary derives the authenticated subject; it does not branch on role or issue separate role allowances.

Applied locally: SSO migrations `20270328020013` and `20270328020014`, and SkillPassport migration `20270411000008`. At that verification point, the educator account retained 30 available credits, with no historical generations charged. Twelve registered Career/Facilitator actions use shared funding. Existing pending legacy costs block transfer; eligible remaining Career balances transfer once without another starter grant.

Validation: Worker unit and runtime suites, SSO boundary and SQL scenarios, real PostgreSQL concurrency checks, course authorization SQL checks, and SSO/Pages Functions bundles. Synthetic provider costs verify accounting without paid inference. See repository tests for individual scenarios.

## Release limits

No production deployment or new paid inference was performed. Browser rendering and a real authenticated app-to-provider deduction remain unverified. Deploy SSO schema/API and platform/Worker changes together after staging acceptance. A provider bill can exceed the provisional hold; insufficient funds retain pending accounting for reconciliation. Missing usage is never silently zeroed.

Saved-assessment conversion and document extraction outside the registered Worker actions retain their existing behavior. A manually submitted new HTTP request is a new intent; this change does not provide app-persisted exactly-once intent recovery across such requests. Cloudflare's standard audio token/cost dashboard columns are not modified by wallet settlement.


## Gateway correlation recovery ? 10 December 2026

Confirmed incident: invocation `f35b4367-f44d-45f2-936b-6e5b661ec147` timed out after 3.5 seconds. Its outcome captured the binding's previous voice-chat log `01a25f79-562a-702a-9851-a2774fae153c`, belonging to a different invocation. Correlation rejection correctly prevented an unrelated debit.

Read-only Gateway evidence identified the actual log `01a25f7b-16ee-774c-8afa-9666f7a20051`; the fixed resolver verified cost `0.000053847198` USD. Failed binding calls now record no candidate. Recovery searches Gateway metadata by invocation, accepts only one exact match, and retains model/custom-cost/provider verification. Gateway REST reads use the existing account/token, a fixed API origin, no redirects, bounded responses and a deadline. The token needs Gateway metadata/log read permission. When credentials are absent the existing binding reader remains available, but metadata search is unavailable and uncertain usage stays pending.

Queue transport/evidence failures retry the affected message without acknowledging its durable outbox or blocking other messages. No AI request is replayed. Validation: 230 offline unit tests, 17 real runtime tests and TypeScript passed; an additional temporary read-only live test verified this incident's correct cost. No new migration or production deployment.

Local manual reconciliation was not triggered: automatic approval review rejected that action because settling existing user usage can debit credits. The fix and read-only verification are complete; manual replay requires explicit approval. Scheduled/automatic consumers can use the corrected code on their ordinary retries.

Cloudflare API reference: https://developers.cloudflare.com/api/ai-gateway/logs/methods/list/


## Redundancy cleanup ? 10 December 2026

Removed the Worker Career admission adapter and legacy admission helper/client contract, and removed SSO's `beginCareerOperation` RPC. New Career and registered Facilitator actions declare `shared_wallet` directly; the later profile-rewriting loop is removed. Legacy settlement, cancellation and evidence APIs remain for historical operations. Old SQL migrations/functions and financial tables are retained for history and legacy transfer; they are not active new-request routes.

Removed SkillPassport's local balance-cache query/upsert path and `SyncService.syncCreditBalance`. Both existing UI endpoints use the common `functions/lib/ai-credit-balance.ts` boundary. Their response formats stay compatible. Career retains its existing shared-wallet initialization/eligible transfer via the SSO projection; At this cleanup checkpoint, Facilitator balance reads remained strictly read-only; inspect the current shared initialization/projection boundary before assuming the historical behavior. Neither endpoint uses the local cache or floating-point subtraction/fallback 30-credit values.

Removed SSO's scheduled display-sync sender. The old HTTP push endpoint returns 410 instead of accepting writes or falling through to an SPA. Migration `20270328020015_retire_ai_balance_cache_sync.sql` preserves old outbox records, marks unsent ones retired and suppresses new obsolete display intents. Accounting functions continue unchanged. Applied locally: 100 outbox records retired; a before/after fingerprint of every complete credit-account row was identical. Historical SkillPassport cache table and SSO outbox table are archives, not active authorities. No balances or provider costs were changed by cleanup; no model calls or production deployments.

Validation: 234 Worker unit tests, 17 runtime checks, 22 SSO boundary checks, 30 SQL scenarios, 24 SkillPassport checks, Worker TypeScript and SSO/Pages build checks. Full application/SSO typechecking and visual UI verification are not claimed.

### Changed implementation and verification files

| File | Purpose |
| --- | --- |
| [Billing router](../src/core/billing-router.ts) | Removes legacy admission; preserves historical finish |
| `src/core/career-billing-adapter.ts` (deleted) | Removes old admission adapter |
| [Action registration](../src/core/configuration.ts) | Declares each billing policy once |
| [Legacy client](../src/credit/ssoCreditClient.ts) | Removes admission-only helper/types |
| [Entrypoint](../src/entrypoint.ts) | Clarifies legacy settlement-only wiring |
| [Career regression](../tests/core-career-billing.test.ts) | Shared admission/idempotency and retired-policy denial |
| [Tracking regression](../tests/credit-tracking.test.ts) | Preserved settlement timeouts |
| [Fixtures](../tests/fakes.ts) | Removes obsolete admission fake |
| [SSO entrypoint](../../sso-worker/src/index.ts) | Removes legacy admission RPC and display-sync cron |
| [SSO types](../../sso-worker/src/types.ts) | Removes unused admission result |
| [SSO tests](../../sso-worker/src/__tests__/career-credits.test.ts) | Checks retired paths and preserved historical settlement |
| [Cleanup migration](../../sso-worker/supabase/migrations/20270328020015_retire_ai_balance_cache_sync.sql) | Retires obsolete delivery intents without touching money |
| [SQL checks](../../sso-worker/scripts/checks/generic-ai-wallet.test.mjs) | Proves settlement still works after retirement |
| [Local seed](../../sso-worker/scripts/seed-local-ai-credits.mjs) | Includes cleanup migration for future local setup |
| [Common balance reader](../../skillpassport/functions/lib/ai-credit-balance.ts) | Shared validation and response compatibility |
| [Career endpoint](../../skillpassport/functions/api/career/handlers/credits.ts) | Removes local cache and uses common reader |
| [Facilitator endpoint](../../skillpassport/functions/api/ai-tutor/handlers/credits.ts) | Uses common reader without initializing grants |
| [Sync service](../../skillpassport/functions/lib/sync-service.ts) | Removes obsolete cache writer |
| [Retired endpoint](../../skillpassport/functions/sync/credit-balance.ts) | Explicit HTTP 410 tombstone |
| [Reader checks](../../skillpassport/functions/lib/__tests__/ai-credit-balance.test.ts) | Isolation, decimal and read-only checks |
| [Career checks](../../skillpassport/functions/api/career/__tests__/credits.test.ts) | No-cache response and malformed/outage denials |
| [Endpoint retirement check](../../skillpassport/functions/__tests__/credit-balance-sync.test.ts) | No false successful push acknowledgement |

Release order: prepare schema and callers together, deploy new SSO/Worker/Pages code before retiring the production display outbox. Older callers using legacy admission are intentionally unsupported after this cutover. Production retirement requires the existing controlled release process; only the local cleanup migration was applied here. Do not delete archived monetary records or old migration files as code cleanup.


## Voice timeout and retry error ? 10 December 2026

The voice panel exposed `AI_CREDITS_PENDING: Reconcile the previous billed attempt before retrying`. Recent compression outcomes recorded transport timeouts; provider metadata showed successful generation, so elapsed time was not proof of no cost. The immediate error was produced by the default transport retry loop reaching the shared wallet's deliberate deny-retry gate, replacing the original timeout. Existing reservations were not evidence of an exhausted account.

The shared-wallet adapter now forces one transport attempt for complete and stream calls, regardless of caller retry settings. It preserves the original error and durable usage evidence. Fallback remains gated: this change does not authorize another uncertain paid invocation. Mode selection has a bounded 15-second deadline and evidence compression 120 seconds (inside the platform's existing 180-second evidence preparation window). The larger limit accommodates provider plus local remote-binding overhead; it is not a guarantee of latency or completion.

Voice errors distinguish pending usage from provider timeout, advise checking the saved conversation, and never automatically regenerate an answer or start text-to-speech after a failed generation. Existing holds remain subject to verified reconciliation, not arbitrary refunds. No manual financial reconciliation, model call or production deployment was performed. Browser rendering/live end-to-end voice was not verified.

Files: [shared adapter](../src/credit/wallet-billing.ts), [action deadlines](../src/config/policy.ts), [voice state/error handling](../../skillpassport/src/features/ai-tutor/model/useVoiceConversation.ts), [single-dispatch regression](../tests/wallet-billing.test.ts), [voice regression](../../skillpassport/src/features/ai-tutor/model/__tests__/useVoiceConversation.test.ts).

Verification: 26 focused Worker tests, 3 real Durable Object runtime checks, 72 app/teaching tests and Worker TypeScript passed. Read-only provider metadata checks used existing invocation logs; they did not generate inference or settle a wallet.


### Follow-up: generic voice failure at 17:12 IST

The newest local voice execution recorded a transport timeout, while its exact invocation had no matching Gateway search result during the read-only check. This does not prove the request was free or never dispatched. The screenshot request ID had not appeared in the durable terminal outbox during inspection; correlation to that exact UI ID is therefore not claimed.

The public Worker failure mapper and the platform Facilitator adapter both masked timeout diagnostics as generic dependency/reconciliation errors. They now retain `DOWNSTREAM_TIMEOUT` with fixed safe copy. Voice-generation deadline is 90 seconds, below the platform's 120-second generation deadline. No automatic replay or hold reset was added. Only the verified AI Worker process tree on port 9025 was restarted; the replacement returned healthy and SSO connected. This refreshes the remote development connection but does not prove live inference success.

Changed files: [voice policy](../src/config/policy.ts), [public error mapping](../src/gateway/errors.ts), [platform stream adapter](../../skillpassport/functions/api/ai/platform/facilitator.ts), [Worker regression](../tests/execution-errors.test.ts), [platform regression](../../skillpassport/functions/api/ai/platform/__tests__/facilitator.test.ts). Validation: 26 focused Worker tests, 20 app tests, Worker TypeScript and local health passed. No new inference was run; a short paid live-test approval was requested and remains pending. Browser rendering was not verified.


### Authorized live verification ? 10 December 2026

After explicit user approval, one short `facilitator.voice_chat` streaming request was sent through the running local AI Worker on port 9025, with 16 maximum output tokens and one transport attempt. It used a synthetic connectivity prompt and returned exactly `READY`. HTTP headers arrived in 180 ms and the complete stream closed in 1,615 ms. No second inference request was sent.

Request: `30193768-0788-4ced-84da-f919beeaa9ec`. Execution: `dfdac66d-7eae-40b8-b3d4-ca80b822f06d`. Invocation: `1cb33211-c149-4f94-9a03-5b6241e7cc5e`. Gateway log: `01a25fc9-71f7-7643-9afa-43d6df36376b`.

The normal queue resolved USD cost `0.000003765300`; SSO settled `0.004518360000` credits once, consistent with the pinned 20% markup and USD 0.001 per credit. The operation is `settled`, its single invocation `resolved`, and all three admission/invocation/terminal outbox records are delivered. This verifies live voice-answer text generation and shared-credit settlement after the restart. It does not verify microphone capture, Whisper transcription, course retrieval, speech synthesis or browser audio playback. Historical pending holds were not manually reset or force-settled by this test.

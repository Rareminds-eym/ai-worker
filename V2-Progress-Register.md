# V2 progress register

Updated 22 October 2026. This is the single current V2 implementation/status record. [V2.md](V2.md) is the design and acceptance contract. Status is based on the reviewed local source and explicitly dated verification below, not deployment evidence.

## 1. Current scope and decisions

**V2 is partially implemented and locally verified for selected actions. It is not fully orchestrator-only or production-ready.**

| Work | Current state |
|---|---|
| Batch 1: runtime/control contracts | Completed locally for its selected scope |
| Batch 2: routing/app prompts/evidence | Completed locally for selected interactive actions; external compatibility/release gates remain |
| Batch 3: tutor/material/video | Partially complete; tutor/material source and local recovery implemented. Video explicitly deferred; other recovery/staff/privacy evidence remains |
| Batch 4: remaining callers/no-bypass expansion | **Paused by user**; assessment/question/recruiter/copilot/counselling and other broader callers are not silently resumed |
| Batch 5: Career credits/recovery/resilience/latency/release | **In progress**; existing implementation audited and disposable SQL proof added; next coding step is outcome/outbox recovery |
| Video | **Deferred by user**, default-off; video SQL removed, functionality retained for a future reviewed release |
| Tutor two-use allowance | Retained SQL and helpers, locally tested, unapplied to application DB; separate from video/SSO monetary credits |
| Deployment, real paid-provider and browser latency proof | Not performed/certified by the recorded local checks |

Latest decisions supersede older claims that all batches must run in strict order, video schema should now be applied, the SSO receiver/knowledge pack is absent, or material still calls the public educator method. Direct persona execution RPCs and other product provider callers do still exist. No completion percentage is asserted.

## 2. Implemented locally

- Runtime: ledger constructor repaired; status/cancel schema and ownership/identity checks aligned; real ledger, snapshot and accepted-plan checks passed in selected runtime suites.
- Contracts/prompts: ai-protocol owns evidence and assist/task/results; canonical versioned app instructions/finite-slot packs are signed and bound to accepted input. Worker product templates were removed in favor of generic rules. New Career turns freeze system version 4.0.0; already-frozen legacy turns retain their original bytes/identity during compatibility.
- Routing/context: explicit tasks map deterministically inside orchestrator; bounded signed routing/history informs open-ended Career selection. Mandatory selected-task gather applies independently of the older pilot flag. Unknown requirements deny, approved empty policies still gather, absent mandatory profile/skills clarifies before persona inference.
- Product evidence: scoped signed API, actor-derived resources, nonce replay protection/retention, whole-body deadlines, UTF-8 caps, opaque revision/freshness handling and distinct absent/forbidden/unavailable/malformed outcomes. Exact enrolled learner and course owner/co-owner/enrolled-teacher projections exist; broader staff/organization authority is not guessed.
- Career: chat and keywords call orchestrator. App instructions carry policy rather than copied private factual narratives; legacy duplicate preparation reads were replaced by a minimal grade/display projection. Opportunity pre-inference filtering is deterministic, with signed bounded relevance forwarded into authorized ranking before its three-record cap. Helper-only proof was corrected with an actual HTTP-to-query boundary regression.
- Tutor/material: suggestions, conversation and teaching material use explicit resource-bound orchestrator tasks with app prompts and existing output contracts. Material gathers matching course evidence for every pass. Direct tutor/material title inference was replaced by a deterministic message-derived title. Current non-monetary policies remain.
- Recovery: stable tutor/material turn and initial conversation identity, persisted request hash, already-saved answer replay after current authorization and explicit same-tab frozen retry. Partial/failed/EOF/save errors cannot persist as successful completion. Pre-save unknown output and server-owned pending intent recovery remain open.
- Allowance: atomic two-use tutor generation claims, used-plus-reserved usage and idempotent completion after save are implemented. Unknown claims stay held; the migration remains unapplied to application DB.
- Career accounting: canonical SSO receiver, seven ordered schema/function changes, root admission before paid planning, shared physical-attempt recorder, prior-cost gates, decimal settlement and monotonic balance projection exist. Six isolated SQL checks passed; remaining crash/queue/Gateway/service evidence is below.
- Knowledge: 40 static links, 16 features, 16 guides; compiled bounded audience/product lookup is optional gather context. Facts/search aliases/labels were corrected against pages, CI source pin aligned to df91248bb96274e1d2c50f321e677420ad34c596 and a pin-drift regression added. Original freshness timestamps remain conservative. Placeholder coming-soon and dynamic resource routes are excluded; no owner approval, standalone Navigator activation or live account inference is implied.

## 3. Five-batch ownership

These are the only active batch numbers. Historical Phase 0-9 and B01-B09 labels were implementation slices, not a second progress board.

| Batch | Requirement IDs | State and exit evidence |
|---|---|---|
| 1 | P01, P09, P10, P12, W01, A01 | Local foundation complete; compatible deployed artifacts remain a release gate |
| 2 | P02, P03, P05, P06, P07, P08, W03, W04, W05, W06, W07, W08, W09, W10, W11, W14, A02, A03, A04 | Local selected interactive scope complete; prompt/evidence/routing boundary tests passed; no broader activation claim |
| 3 | P04, A05, A06, A07, A08, A09, A10, A11, A12, A13 | Partial; retain tutor/material and allowance work, video deferred. Server recovery, retention and broader staff/browser parity remain |
| 4 | P11, P13, W02, W21, A15, A16 | Paused; migrate/classify remaining live callers before rejecting direct persona execution and enabling new domains |
| 5 | S01, S02, S03, S04, S05, S06, S07, S08, S09, S10, S11, W12, W13, W15, W16, W17, W18, W19, W20, W22, W23, A14, A17 | Active Career slice; SQL, outcome/outbox, sync ownership/exhaustion, fault proof, latency and release work below. S10 generic policy expansion is not authorized by this slice |

Safety, scope, identity and prerequisite accounting remain necessary in every batch; assigning final integrated proof to Batch 5 never permits an unsafe earlier action.

## 4. Requirement register: all 64 items

Local = source implemented with recorded local checks for the selected scope. Partial = code exists but behavior/coverage/release proof is incomplete. Deferred/paused = explicit user decision. Unverified = no satisfactory evidence, not an implied pass. Paths in S rows are SSO-relative, P rows protocol-relative, W rows worker-relative and A rows SkillPassport-relative unless explicitly qualified.

| ID | Requirement / source anchor | Current status | Remaining work / verification boundary |
|---|---|---|---|
| S01 | Canonical RPC receiver exists: `src/index.ts` Career methods; `src/types.ts` result types | Local | Verify the actual deployed receiver and compatible RPC artifacts. |
| S02 | Six wallet/policy/operation/usage/ledger/outbox tables; SQL browser-role denial; service-role function grants | Partial proof | Isolated ACL/RLS inspection passed. Direct SET ROLE execution hit a PostgreSQL crash; applied environment privileges remain unverified. |
| S03 | One account per user/product/scope and idempotent one-time 30-credit grant (`ensure_career_credit_account`) | Local + SQL | Six concurrent initializations produced one grant; confirm deployed grant/policy separately. |
| S04 | Decimal strings backed by `numeric(24,12)`; pinned policy conversion; unique debit/log identity; referenced-policy and ledger protection | Partial proof | Hardening and concurrent duplicate debit checks passed. Extend precision, policy-change and conflicting-evidence coverage. |
| S05 | Final begin locks account, binds operation/execution/session/action/hash, returns duplicates or typed denials | Partial proof | Concurrent admission has one winner. Complete distinct-account and lost-ack identity tests. |
| S06 | Admission guard is concurrency control, not a monetary hold; settlement can exceed allowance and next admission stops | Local + SQL | Preserve actual-cost overshoot behavior; verify deployed policy without changing grants or rates. |
| S07 | Cancellation preserves late usage, releases only matching operation/execution guard and caps cancelled unresolved roots at three | Partial proof | Existing cancellation/late-cost SQL regression passed; full service/runtime races remain open. |
| S08 | Unresolved cost remains pending; audited waiver requires operator/reason | Partial | Unknown cost remains pending. Operational waiver authorization, audit and recovery runbook are unverified. |
| S09 | Scheduled authenticated balance-sync outbox, decimal RPC projection, bounded attempts and acknowledgement | Partial | Fix exhausted-row visibility and delivery ownership; prove lost-ack/monotonic sync. Existing daily ten-row cadence is not immediate delivery. |
| S10 | Generic product/scope billing | Not implemented | Generic product/scope billing needs an approved real policy; outside the active Career recovery slice. |
| S11 | Actual financial lifecycle/deployed policy | Partial proof | Six disposable SQL checks passed. Actual Gateway correlation, applied policy and deployed lifecycle are unverified. |
| P01 | Neutral package, shared schema ownership and wire version (`package.json`, `src/evidence.ts`, `src/version.ts`) | Local | Release compatible package/worker/product artifacts; package source is not deployment evidence. |
| P02 | Tagged assist/task and legacy parsing are connected to `OrchestratorRequestSchema` (`src/orchestration.ts`) | Local | Tagged and compatibility parsing are connected; verify supported old/new deployment combinations. |
| P03 | Interactive explicit task schemas: Career chat/keywords and educator suggest/tutor-chat (`src/orchestration.ts`). | Local | Four interactive explicit tasks are supported. Material is separately contracted; video is deferred. |
| P04 | Material/video explicit task and typed bounded-video result | Local / video deferred | Material is contracted and called through orchestrator. Video contract remains for future activation with reviewed storage/durability. |
| P05 | `PlatformPromptSchema` and finite-slot prompt packs (`src/platform-prompt.ts`) | Local | Neutral versioned prompts/finite-slot packs exist; maintain product ownership and action-bound policy. |
| P06 | Canonical prompt serialization for signed hash, strict keys and byte/character caps | Local | Canonical prompt serialization participates in signed identity. Wider action/version compatibility remains a release gate. |
| P07 | App prompt required on every app-specific execution | Local selected scope | Required approved product prompts enforced for migrated paths; compatibility retirement and broader actions remain. |
| P08 | Bounded routing history/context contract for open-ended selection | Local selected scope | Bounded signed routing context/history is implemented; wider actor/persona coverage remains gated. |
| P09 | Canonical ContextBundle/EvidenceRequest and limits | Local | Canonical evidence schemas enforce structural/byte bounds; exact full-model token admission remains separate. |
| P10 | Typed result/delta/clarify/unsupported/duplicate/partial/terminal events | Local selected scope | Typed bounded/result/stream/clarify/unsupported/duplicate/partial events exist; verify each added consumer and real binding. |
| P11 | Public direct persona types remain in `AiServiceContract` | Paused Batch 4 | Public direct persona methods remain. Retire/reject after all selected live callers migrate. |
| P12 | Cancel response parity across protocol/worker/product | Local | Shared status/cancel schema and product execution-identity validation are aligned; browser/runtime integration remains. |
| P13 | Source/dist/build verification | Partial / Batch 4 paused | Protocol build passed (53 tests at prior checkpoint). Reconcile declarations such as resume-parse with actual executable actions. |
| W01 | Real execution-ledger initialization (`src/state/ExecutionLedger.ts`) | Local | Ledger initialization repaired; real ledger/storage fixtures passed. Environment upgrade proof remains separate. |
| W02 | Orchestrator is the only external generation entry (`src/entrypoint.ts`) | Paused Batch 4 | Direct Career/Educator RPCs still dispatch. Final orchestrator-only gate is not met. |
| W03 | Internal deterministic selection for explicit supported tasks (`orchestrator/bind-inputs.ts`) | Local | Explicit permitted mappings stay inside orchestrator and still require authorization/context. |
| W04 | Contextual open-ended persona selection (`orchestrator/index.ts`, `prompts/v1.ts`, `catalogue.ts`) | Local selected scope | Minimal signed role/resource/history context is wired. Open-ended catalogue still covers only Career chat/keywords; wider routing is not activated. |
| W05 | App-authored instructions reach execution without planner substitution (`security/executionAuth.ts`, `bind-inputs.ts`, `invokeAgent.ts`) | Local | Canonical caller prompt is signed/frozen; planner cannot substitute instructions or resource authority. |
| W06 | Generic worker with app-only product templates | Local selected scope | Product templates moved to apps; generic rules remain. Compatibility behavior must be retired deliberately at final cutover. |
| W07 | Entrypoint forwards evidence configuration/pilot (`entrypoint.ts:depsFromEnv`) | Local | Entrypoint evidence dependencies are wired; verify actual per-environment bindings/secrets. |
| W08 | Mandatory selected-task gather (`gateway/dispatchOrchestrator.ts:prepareEvidence`) | Local selected scope | Required gathering no longer depends on the old pilot flag. No policy means denial; empty policy still produces an approved bundle. |
| W09 | Task-specific requirements and SkillPassport adapter (`context/requirements.ts`, `adapters/skillpassport/evidence.ts`). | Local selected scope | Six evidence policies exist, including deferred video. Broader tasks and staff/tenant projections remain closed. |
| W10 | Strict evidence transport, complete body deadline, HTTPS/loopback policy, UTF-8 caps and distinct outcomes | Local | Body-wide deadlines/UTF-8 caps/distinct outcomes and two-attempt transient reads with fresh nonce/jitter are implemented under remaining time. |
| W11 | Opaque revisions, freshness, minimization and missing-evidence clarification (`agents/context-specialist/*`, dispatch) | Local selected scope | Opaque revisions/freshness/minimization are enforced. Career requires profile plus skills; absent mandatory data clarifies. |
| W12 | Snapshot actor/product/tenant/resources/input binding, fail-closed replay and failure cleanup (`context/snapshot.ts`, `gather.ts`) | Partial proof | Bound actor/product/tenant/resources/input and fail-closed replay implemented; retention, privacy, revocation/upgrade fault proof remains. |
| W13 | Accepted plans/prompt identity frozen in existing ledger (`orchestrator/checkpoint.ts`, `state/ExecutionLedger.ts`) | Partial proof | Accepted first-writer plan/prompt checkpoints exist. General failed-root resume and pre-save output recovery are incomplete. |
| W14 | Reviewed knowledge compiler, lookup and snapshot version/hash (`knowledge/`, `scripts/build-platform-knowledge.mjs`, `src/knowledge/`, `context/gather.ts`). | Local selected scope | 40 links, 16 features, 16 guides; optional gather consumes bounded packs. Owner review, dynamic links, LTE and standalone Navigator remain open. |
| W15 | One Career root before planning, shared tracked transport and paid-attempt evidence (`gateway/admission.ts`, `credit/runtime.ts`) | Local Career scope | One paid root tracks planner/persona/physical retries; keywords/tutor/material retain non-monetary policy. Generic billing is not implied. |
| W16 | Prior-cost gate, outbox delivery and late-cost recovery (`credit/invocationRecorder.ts`, `costResolver.ts`, `observability/usageConsumer.ts`) | Partial | Close separate outcome/outbox persistence and stale-report races; prove real Gateway/queue/SQL fault recovery. |
| W17 | Root context allowance, physical attempt cap and provider deadline (`orchestrator/root-transport.ts`, adapter) | Partial proof | Four physical attempts, shared multi-pass caps and remaining provider deadlines exist; exact token/root-elapsed sizing and latency need proof. |
| W18 | Selective transient retries and no fallback after visible partial answer | Local selected paths | Evidence retry now has jitter; provider retry still lacks jitter. Never retry denied, partial or unknown-dispatched work blindly. |
| W19 | Partial/failure/EOF finalization and validated typed output | Local selected paths | SSE/typed terminal validation and failed-save protection implemented; real disconnect/storage/accounting faults remain. |
| W20 | Ownership-checked status/cancel and matching credit cancellation (`gateway/status.ts`, entrypoint) | Partial integration | Ownership-checked controls and redacted status exist; actual cancel/abort/completion/new-guard and browser races remain. |
| W21 | Navigator account/docs, Growth, LTE and dependent-task execution | Not activated / Batch 4 paused | Navigator docs/account stubs, Growth, LTE and multi-task DAG need their own complete policy/contracts/evidence/evaluations. |
| W22 | Low response latency | Unmeasured | Avoided unnecessary planner/synthesis calls; no actual provider/browser first-useful-token p50/p95 or validated-result baseline. |
| W23 | CI/deployment/rollback gates (`.github/workflows/ci.yml`, operations docs) | Partial | Local CI pin and regression guard corrected; remote CI, staged rollout, kill/drain/rollback and runtime environment evidence remain. |
| A01 | Per-request AI service accessor and backend assertion issuer (`functions/api/ai/lib/aiBinding.ts`, `assertion.ts`) | Local | Request-scoped binding/assertions and validated controls exist; prove actual binding serialization and rollout compatibility. |
| A02 | Product-owned prompt builders for six migrated features (Career enhanced/keyword, tutor suggest/chat, material, video) | Local selected scope | App owns Career/keyword/tutor/material/video instructions. Video remains deferred; broader product templates stay app-owned. |
| A03 | Hash/sign canonical backend prompt; ignore forged browser prompt/role controls on selected callers | Local selected scope | Signed canonical prompt/action/version ignores browser authority; extend boundary tests for every additional action. |
| A04 | Career chat -> orchestrator with frozen turn input/history and legacy content/done shape (`career/handlers/chat.ts`) | Local selected scope | Career chat uses orchestrator; policy-only instructions, separate evidence/history and minimized grade/display reads. Opportunity inference bypass removed. |
| A05 | Keywords -> explicit orchestrator with comma-list compatibility (`career/handlers/field-keywords.ts`) | Local | Keywords use explicit orchestrator and preserve comma-list output/non-monetary policy; repeated-request stable transport identity remains open. |
| A06 | Tutor suggestions -> explicit orchestrator with server-resolved lesson/course and signed prompt (`ai-tutor/handlers/ai-tutor-suggestions.ts`) | Local learner scope | Suggestions use server-resolved course/lesson and signed prompt; staff and stable cross-request recovery remain open. |
| A07 | Tutor conversation -> explicit orchestrator, last-six history and successful-terminal persistence (`ai-tutor/handlers/ai-tutor-chat.ts`) | Partial recovery | Stable turn/conversation/request hash, saved-answer replay and same-tab frozen explicit retry exist. Pre-save unknown output/server outbox/browser proof remain. |
| A08 | Material template ownership and single/two-pass runner compatibility (`ai-tutor/prompts/*`, material caller) | Local / recovery partial | Material uses orchestrator with exact owner/co-owner/enrolled-teacher evidence and every-pass context. Atomic two-use allowance exists but is unapplied to app DB. Unknown claims stay held. |
| A09 | Video prompt ownership and existing outputs (`course/prompts/video-summary.ts`, `course/handlers/ai-video-summarizer.ts`) | Deferred by user | Video code/prompts/orchestrator/replay retained. VIDEO_JOBS_ENABLED=false; video SQL removed. No durable initial scheduler or complete unknown-outcome recovery. |
| A10 | Signed evidence endpoint, atomic nonce claim, deadline, byte limits and distinct absence/refusal/outage (`internal/evidence*.ts`) | Local initial scope | Signed/hash-bound nonce-claimed evidence, body deadlines and bounded projection exist. Initial real HTTP/DB evidence is historical; actual release migrations/config remain. |
| A11 | Learner course/lesson authorization (`internal/lesson-evidence.ts`, `course-evidence.ts`) | Local learner scope | Actor-derived enrollment/course/lesson authorization exists; broader institution/organization relationships are not inferred. |
| A12 | Staff/organization/material/video evidence authorization | Local exact authoring scope | Exact course owner/co-owner and enrolled teacher supported; broader staff/organization delegation denied. Video path remains default-off. |
| A13 | Bounded SSE result parsing/terminal validation (`ai/lib/orchestrator-result.ts`, chat handlers) | Local selected outputs | Bounded schema/SSE adapter rejects malformed, post-terminal, failed/partial/EOF and invalid save completion; actual browser faults remain. |
| A14 | Display-only SSO credit projection, authenticated sync and monotonic cache trigger | Partial integration | SSO display-only cache/sync/monotonic trigger exist; actual end-to-end delivery and late-debt UX remain unverified. |
| A15 | All product backend inference uses orchestrator | Paused Batch 4 | Broader assessment/question/role/path/copilot/recruiter/counselling provider calls remain. |
| A16 | Browser provider execution removed | Unverified / Batch 4 paused | Browser SDK generation candidates remain; trace imports/routes/bundles before migration or deletion. |
| A17 | Persistence/reconnect/cancel/duplicate UX and full app checks | Partial | Selected adapter/replay/UX unit checks pass; broad app typecheck fails. Authenticated browser, server-owned pending intents and complete fault recovery remain. |

## 5. Caller inventory and paused expansion

All product paths are under ../skillpassport/functions/api unless stated otherwise. A source call is a migration candidate; import/name scans alone do not prove browser reachability. Do not route unrelated payloads through Career merely to eliminate a provider scan hit.

| Action/family | Current source and state | Remaining work |
|---|---|---|
| Career chat | career/handlers/chat.ts -> orchestrator | Real stream/credit/browser compatibility and final direct-RPC retirement |
| Career keywords | career/handlers/field-keywords.ts -> orchestrator | Stable repeated-request retry identity if supported |
| Tutor suggestions | ai-tutor/handlers/ai-tutor-suggestions.ts -> orchestrator | Staff policy and transport recovery |
| Tutor conversation/material | ai-tutor/handlers/ai-tutor-chat.ts -> orchestrator | Unknown pre-save outcome, server intents, broader staff and browser proof |
| Video summaries/quotes/quiz/flashcards | course/handlers/ai-video-summarizer.ts retains orchestrator code; generation off | Deferred: reviewed schema, durable initial scheduling, current source access/reconciliation and privacy |
| Opportunity filter extraction | career/context/smart-opportunities.ts | Pre-orchestrator model bypass removed; deterministic filter plus bounded signed relevance/ranking retained |
| Assessment reports/clusters/synthesis | assessment/services/core/{report-generator,career-cluster-generator}.ts and services/generators/synthesis-* | Batch 4 paused; preserve grade-level schemas and deterministic scoring; define durable analysis/apply contract |
| Strengths/growth plan | assessment/handlers/generate-strengths-growth-plan.ts and assessment route | Batch 4 paused; exact prompt/evidence/result/persistence migration |
| Analysis/program paths/job market | analyze-assessment/handlers/{analyze,program-career-paths}.ts and services/job-market-data.ts | Batch 4 paused; distinguish narrative/model work from authoritative/deterministic retrieval |
| Role overview/course matching | role-overview/[[path]].ts and handlers/{role-overview,course-matching}.ts | Batch 4 paused; reconcile active route/fallback and output compatibility |
| Course assessment/question/refill generation | question-generation/handlers/{course-assessment,career-aptitude,career-knowledge,streaming}.ts | Batch 4 paused; preserve question constraints/dedupe/shuffling and stream/job contracts |
| Admin counselling | counselling/chat.ts -> handlers/counselling-chat.ts | Batch 4 paused; approved persona/safety and admin scope; no automatic Growth activation |
| Educator copilot | educator-copilot/chat.ts -> handlers/educator-chat.ts | Batch 4 paused; include classifier and response helper calls, app-owned tools/effects |
| Recruiter AI | recruiter-ai/chat.ts -> handlers/recruiter-chat.ts | Batch 4 paused; exact recruiter evidence/privileges for parsing and response helpers |
| Career paths | career-path/{generate,chat}.ts and handlers/generate.ts | Batch 4 paused; bounded typed task/stream and trusted subject |
| Browser provider candidates | src/features/career-assistant/lib/handlers/{learningPathHandler,findJobsHandler}.ts and api/{technicalExplainerService,multiModalLearningService,learnerProblemSolverService}.ts | Batch 4 paused; trace barrels/lazy routes/imports/build bundles before migration/removal |
| Shared provider helpers | shared/{ai-config,cloudflare-ai}.ts | Keep until all live users and rollback gates are migrated; no hidden fallback after unknown outcome |
| ASR/subtitles | course/utils/{transcription,subtitle-generation}.ts | Media pipeline distinct from persona reasoning; video deferred, external cost/privacy/auth still require explicit review |
| Embeddings | Existing embedding service binding | Infrastructure unchanged; do not claim model/dimension migration |
| Navigator/Growth/LTE/DAG | Worker stubs/dormant or empty catalogue/single-task scheduler | Separate contracts, policies, evidence, safety and output/evaluation gates; not activated |

## 6. Active Batch 5 plan

Preserve the existing Career wallet and current monetary/non-monetary coverage. SSO source HEAD at audit was 3fcdc4a215503ce314ff10a68dfb8ce31745ee6e; the workspace has uncommitted V2 work. Historical unrelated SSO .temp deletions were preserved. Current source rates are not confirmed deployed rates.

| Step | Work / confirmed gap | Required exit evidence |
|---|---|---|
| P5.1: baseline and isolated SQL | Six checks passed using existing seven ordered migrations/dev seed, minimal fixtures and disposable DB. Extend precision, policy identity, distinct actors and lost-ack cases | Diagnose direct-role PostgreSQL crash; test actual role denial only in a separate isolated runtime, not shared Supabase. Catalog ACL checks are not that test |
| P5.2: outcome/outbox recovery - next code slice | invocationRecorder.recordOutcome persists outcome then appends event separately. Sweep selects dispatched rows, so outcome-recorded without an event can be stranded. Stale event append then markCreditStaleReported is also separate | Atomic persistence or bounded durable repair, idempotent stale reporting/delivery ownership; real DO/SQLite crash/concurrency tests and no regeneration/debit duplication |
| P5.3: SSO sync ownership/exhaustion | Query selects attempts < 10, making the loop's attempts >= 10 alert unreachable. No claim/lease; daily ten-row backlog can lag | Separate exhausted/backlog inspection and safe bounded ownership/retry. Test real SQL leases/concurrency/expiry, lost/malformed ack, older/equal revisions and account substitution. Cadence unchanged unless policy explicitly changes |
| P5.4: integrated failure matrix | Need actual lost begin/register/settle/finish/cancel ack, delayed/conflicting Gateway cost, cancellation/newer guard, queue/DLQ replay proof | Stable identities, distinguish known-unsent from unknown-dispatched, preserve pending cost, no fallback/waiver/automatic zero |
| P5.5: responsiveness and release | CI pin matches reviewed knowledge, but local SkillPassport HEAD advanced to c0734a5f87d6dc81c55abf43b985625bede2a011; knowledge:check now fails its deliberate revision guard. Actual artifacts, configuration, staging/browser/capacity/SLO/rollback proof remain | Review the changed product source before updating sourceRevision/CI and rebuilding. Record approved measured baselines, environment/build provenance and kill/drain/rollback; preserve full-app baseline failures |

Do not add SQL to satisfy a checklist unless a missing invariant requires it. Necessary new schema remains reviewed/additive and unapplied until coordinated release. Generic billing S10 is outside this selected Career slice. Batch 4 pause prevents a full no-bypass completion claim even if Career accounting passes.

## 7. Paused, deferred and remaining work

- Paused: Batch 4's remaining backend/browser caller migrations, public direct generation retirement and independently gated Navigator/Growth/LTE/multi-task expansion.
- Deferred: video migrations/scheduling/activation. Retained code is future work, not a requirement to restore tables now.
- Recovery still open: unknown outcome before a saved response/receipt, server-owned scheduling intents beyond the tab lifetime, safe release/reconciliation of held teacher claims, full snapshot/plan privacy/retention/upgrade and revocation proof.
- Authorization still open: broader school/college/organization delegation and unsupported tenants; do not broaden exact owner/co-owner/enrolled-teacher checks by inference.
- Product policy still open: whether general nonpersonalized Career guidance should be supported for an actor with no profile/skill evidence; current mandatory evidence rule clarifies instead of inventing it.
- Limits still open: full per-action token sizing across all instructions/history/evidence/output and multi-pass retries; conservative byte/framing units are not exact token measurement.
- Release still open: actual application migrations, deployed commercial policy/configuration, real binding/Gateway/queue/sync faults, authenticated browser flows, evaluated domain quality, capacity, numeric SLOs, canary and rollback evidence. The referenced skill readiness scripts were not found in checked workspace locations; no successful readiness output is claimed.

## 8. Storage, migration and source map

| Owner / files | Meaning and current application boundary |
|---|---|
| SSO src/index.ts, src/types.ts | Canonical Career credit RPC receiver/interfaces exist |
| SSO migrations 20261012060059_ai_credit_schema.sql, 20261012060104_ai_credit_functions.sql, 20261012065517_career_balance_product_id.sql | Account/policy/operation/usage/ledger/sync schema, initial functions and balance product identity |
| SSO migrations 20261012070000_credit_hardening.sql, 20261012080000_credit_canonical_product.sql, 20261012090000_credit_pending_admission.sql, 20261012100000_credit_cancelled_recovery.sql | Later final definitions supersede earlier ones; use final hardening/cancellation semantics |
| SSO seed/{dev,production}/20261010000000_seed_ai_credit_policy.sql | Checked-in source formula/rate; not actual deployed policy proof |
| Worker credit/{ssoCreditClient,invocationRecorder,costResolver,runtime}.ts | Structural RPC client, attempt evidence/cost correlation and one-root transport hooks |
| Worker gateway/{admission,dispatchOrchestrator,status}.ts; state/ExecutionLedger.ts; context/{gather,snapshot}.ts; orchestrator/{checkpoint,root-transport}.ts | Admission/task/controls, execution pins/plan/outbox and root limits; actual state proof remains scoped |
| SkillPassport functions/api/internal/{evidence,evidence-auth,course-evidence,lesson-evidence}.ts | Signed evidence and exact current resource projections; broader mappings denied |
| SkillPassport 20261021090000_internal_evidence_nonces.sql, 20261021100000_internal_evidence_nonce_retention.sql | Local nonce schema/retention verified historically in disposable/rollback tests; application deployment not established |
| SkillPassport 20261022000002_tutor_generation_reservations.sql | Retained; service-only atomic two-use teacher allowance, **unapplied to application DB** |
| SkillPassport removed video 20261022000001, 20261022000003 and draft 20261022000004 | **Absent/deferred**, no application rollback needed because these local drafts were not applied |
| SkillPassport functions/api/course/handlers/ai-video-summarizer.ts; functions/api/ai-tutor/handlers/video-actions.ts; wrangler.toml | Video default-off; existing authorized course summaries read without deferred ai_video_jobs table |
| SkillPassport functions/api/career/handlers/credits.ts; functions/sync/credit-balance.ts; 20261012070000_credit_cache_monotonic.sql | Display-only projection/authenticated revision-safe sync; actual full delivery remains unverified |
| SkillPassport functions/api/ai-tutor/utils/{generation-claim,generation-limit}.ts; handlers/get-generation-usage.ts | Strict claim/completion/used-plus-reserved receipts; unknown outcomes stay held |
| SkillPassport src/features/ai-tutor/model/{pendingTurn,useTutorChat}.ts | Stable explicit-retry UI and session-scoped pending turn helper |
| Worker knowledge/ and src/knowledge/generated/products.ts | Source/generated ownership; runtime guide Markdown is required input and is retained |

Source links and exact committed/runtime paths must be rechecked when implementing the next slice. File presence is not application/deployment status. No app database was migrated by the consolidation.

## 9. Verification record and limits

This table keeps the latest useful local evidence from the consolidated records. It is not a claim that every command was rerun during documentation cleanup. Overlapping test counts must not be added into a unique total.

| Repository / command or scenario | Recorded result and limit |
|---|---|
| Worker npm.cmd run knowledge:build, knowledge:check | Passed at knowledge correction; generated content/hash and source pin agree |
| Worker npm.cmd run type-check | Passed at latest code checkpoint |
| Worker npm.cmd run test:run | Latest full checkpoint: **384 passed, 9 skipped**, 50 files passed/1 skipped; includes CI pin regression |
| Protocol npm.cmd run build and npm.cmd run test:run | Prior recovery checkpoint: **53 passed**; source 0.29.0 / wire 1, no remote package release claim |
| Worker npm.cmd run test:runtime -- tests/runtime/ledgers.test.ts tests/runtime/context-snapshot.test.ts tests/runtime/accepted-plan.test.ts | Foundation checkpoint: **12 passed**; real workerd/SQLite, existing shutdown warning, no live inference selected |
| Worker npm.cmd run test:runtime -- tests/runtime/ledgers.test.ts | Later replay-retention checkpoint: **8 passed**, including receipt expiry without deleting execution identity |
| Worker credit-consumer, credit-settle, credit-tracking, orchestrator-credit, reconcile, usage focused suites | **57 passed / six files** at Batch 5 audit; fake/local evidence, not actual paid-provider lifecycle |
| SSO npm.cmd run test:run -- src/__tests__/career-credits.test.ts | **7 passed**, receiver mapping/validation and decimal sync acknowledgement mocks |
| SkillPassport credit-balance-sync and api/career credits suites | **10 passed / two files** at Batch 5 audit |
| SSO node scripts/checks/verify-career-credit-sql.mjs | **Six checks passed** on disposable PostgreSQL DB: existing hardening/cancellation regressions, six-way grant/admission/duplicate debit concurrency, effective ACL/RLS. Created fixture DB cleaned up |
| SSO optional --role-switch scenario | **Not passed**: first run caused PostgreSQL signal-11 segfault/restart. Leftover disposable DB explicitly removed after recovery; do not repeat on shared cluster. Later catalog checks do not erase this limitation |
| SkillPassport node scripts/verify-tutor-generation-sql.mjs | **Six real PostgreSQL checks passed** with disposable fixtures; does not apply retained migration to app DB |
| Initial evidence API/nonce/opt-in real HTTP -> PostgREST -> isolated DB integration | Historical closure: **49 passed** (37 endpoint, 3 nonce, 9 integration); temporary service/DB removed. No Cloudflare deployment claim; default-skipped integration is not a fresh pass |
| Selected tutor/material/evidence/result/recovery product suites | Prior **97 selected**, then **36 changed-path** and **4 usage-route** checks, with overlap; later video/binding **11**, pending/hook **4** at recovery checkpoint. Deferred video tests do not activate video |
| Targeted changed backend TypeScript | Passed in recorded handler/projection checks |
| Broad SkillPassport app typecheck | **Failed with extensive existing repository diagnostics**; no green full-app or full-Functions claim |
| Live provider/Gateway correlation, remote CI, browser p50/p95, deployed rates/migrations, staging/canary/rollback/capacity | **Unverified/not performed** by the local checks above |

Some Vite/esbuild/workerd startups first failed under sandbox restrictions; approved reruns of the same checks passed as recorded. No live provider calls were used to make local suites green. The shared local PostgreSQL service restarted during the role-switch incident; both disposable audit DBs were cleaned up. No production/app data migration, commercial rate/grant change or deployment is implied.

## 10. Documentation consolidation and maintenance

Consolidated all 21 previous V2 documents into exactly these two files, retaining the 64 requirement identities, five-batch ownership, domain/caller inventory, prompt/context/credit contracts, current implementation, user pauses/deferments and meaningful verification/failure boundaries. Nineteen superseded V2 documents are removed after reference/coverage checks. Repeated historical claims and obsolete checkbox counts are not another source of current status. Runtime knowledge guides, READMEs, ADRs and non-V2 operational documentation remain.

Documentation-only work in this continuation: no runtime/configuration/SQL changes. README now directs readers to the two canonical files; docs/migration.md is explicitly historical, not a second current progress register. For future implementation, update existing rows here with source changes, exact scoped checks, remaining gates and deployment state; keep stable design requirements in V2.md. Do not create another V2 plan/progress file.

Cleanup verification: all 64 unique requirement IDs are retained and each is assigned exactly once across the five batches; canonical document links and encoding passed. All 19 superseded V2 files and the temporary helper were removed. Focused compiler/knowledge/context suites passed **44 tests across three files**. These checks do not repeat the earlier full 384-test checkpoint.

Current knowledge:check **failed its source-revision guard**: SkillPassport HEAD is now c0734a5f87d6dc81c55abf43b985625bede2a011, while platform.yml and CI retain the reviewed df91248bb96274e1d2c50f321e677420ad34c596 revision. No knowledge source, generated bundle or CI pin changed during cleanup. Review the changed product source before rebuilding/re-pinning; do not bypass the guard or relabel the old passing check as current. Remote CI remains unverified.

Next code work when implementation resumes: **P5.2 outcome/outbox recovery**, with isolated permission-test diagnosis as independent P5.1 work. Batch 4 remains paused and video deferred.

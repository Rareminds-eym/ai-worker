# V2 progress register

Updated 23 October 2026. This is the single current V2 implementation/status record. [V2.md](V2.md) is the design and acceptance contract. Status is based on the reviewed local source and explicitly dated verification below, not deployment evidence.

## 1. Current scope and decisions

Latest configuration decision: section 20 removes the Career-specific RAG flag at the user's request. Earlier references to default-off/both flags are historical. Authorized recommendation intent now requests retrieval automatically; schema/index/binding readiness still determines whether it succeeds.

Latest code cleanup: section 19 supersedes earlier compatibility-retention notes. There is one generic indexing command/helper path and no Career SQL RPC wrappers in the unapplied setup. Career context composition remains a required product adapter.

Latest migration decision: the user confirmed the RAG migrations have not been applied remotely. Section 18 supersedes the migration-retention advice in earlier checkpoints. Use the single consolidated 20261023120000_generic_retrieval.sql; the superseded Career, constraint and retirement files have been removed locally.

23 October generic retrieval update: [platform plan section 17](docs/generic-ai-worker-platform-plan.md#17-generic-retrieval-functions-and-persona-independent-sources) specifies shared rag_* functions and task-scoped reuse. Section 15 records the implemented local role/course core, Career compatibility and second-task fixture proof. Application migration, indexing, caching and deployment remain pending.

Latest storage decision (23 October): all persisted entity/query vectors must use public.embeddings in the owning platform database. Selected Career role/course store/search/pending/verify/invalidation paths now implement this locally, with regression checks. Application migrations and compatible catalog indexing remain pending. See section 14 for the latest implementation checkpoint; earlier dated audit findings describe their historical baseline.

**V2 is partially implemented and locally verified for selected actions. It is not fully orchestrator-only or production-ready.**

23 October update: [Generic AI worker platform plan](docs/generic-ai-worker-platform-plan.md) records the requested architecture. Section 14 implements the selected Career chat slice locally. General caches, scaling and LTE onboarding remain roadmap items; paused callers remain paused and no live verification is established.

| Work | Current state |
|---|---|
| Batch 1: runtime/control contracts | Completed locally for its selected scope |
| Batch 2: routing/app prompts/evidence | Completed locally for selected interactive actions; external compatibility/release gates remain |
| Batch 3: tutor/material/video | Partially complete; tutor/material source and local recovery implemented. Video explicitly deferred; other recovery/staff/privacy evidence remains |
| Batch 4: remaining callers/no-bypass expansion | **Paused by user**; assessment/question/recruiter/copilot/counselling and other broader callers are not silently resumed |
| Batch 5: Career credits/recovery/resilience/latency/release | **In progress**; existing implementation audited and disposable SQL proof added; next coding step is outcome/outbox recovery |
| Video | **Deferred by user**, default-off; video SQL removed, functionality retained for a future reviewed release |
| Role/course RAG | User-requested extension implemented locally; matching flags default off, new migration unapplied. Current-flow audit found coverage/provider-boundary defects to resolve before indexing/activation; see section 12 |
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
| Worker npm.cmd run knowledge:build, knowledge:check | Historical knowledge correction passed. Current audit reran knowledge:check and it failed the reviewed source-revision guard; see sections 10 and 12 |
| Worker npm.cmd run type-check | Passed at latest code checkpoint |
| Worker npm.cmd run test:run | Current-flow audit checkpoint: **393 passed, 9 skipped**, 53 files passed/1 skipped; supersedes the earlier 384/392 checkpoints. Passing tests do not close the source findings in section 12 |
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

The earlier consolidation changed documentation only. README directs readers to the two canonical files; docs/migration.md is explicitly historical, not a second current progress register. The later authorized RAG implementation is recorded in section 11. For future implementation, update existing rows here with source changes, exact scoped checks, remaining gates and deployment state; keep stable design requirements in V2.md. Do not create another V2 plan/progress file.

Cleanup verification: all 64 unique requirement IDs are retained and each is assigned exactly once across the five batches; canonical document links and encoding passed. All 19 superseded V2 files and the temporary helper were removed. Focused compiler/knowledge/context suites passed **44 tests across three files**. These checks do not repeat the earlier full 384-test checkpoint.

Current knowledge:check **failed its source-revision guard**: SkillPassport HEAD is now c0734a5f87d6dc81c55abf43b985625bede2a011, while platform.yml and CI retain the reviewed df91248bb96274e1d2c50f321e677420ad34c596 revision. No knowledge source, generated bundle or CI pin changed during cleanup. Review the changed product source before rebuilding/re-pinning; do not bypass the guard or relabel the old passing check as current. Remote CI remains unverified.

Next code work when implementation resumes: **P5.2 outcome/outbox recovery**, with isolated permission-test diagnosis as independent P5.1 work. Batch 4 remains paused and video deferred.

## 11. Role/course RAG - implemented locally, activation pending

Implementation authorized by the user's latest request. Execute the following slices without resuming the paused assessment migration or deferred video work. New request-time retrieval remains default-off until its schema/index/environment gates pass.

| Slice | Concrete changes | Verification |
|---|---|---|
| R1: catalog contract | Reuse role embeddings and course vector columns; add source/model metadata, bounded service-only document/index/search RPCs and an additive unapplied migration | Disposable PostgreSQL fixtures: freshness, model mismatch, current visibility, concurrent content change and browser-role ACL |
| R2: indexing | Explicit dry-run-first bounded index command through existing embedding-worker HTTP API; idempotent hash-checked writes, cursor and no automatic paid backfill | Mock transport tests, stale source conflict and unchanged-document skip |
| R3: product retrieval | Signed Career-only evidence wrapper authorizes base learner/resources before embedding; strict 1536 model/task validation and bounded real catalog evidence | No embedding on denied/missing base data; no-match/outage separation, timeout, model mismatch and current filtered records |
| R4: worker integration | Shared evidence vocabulary, intent-gated request under existing orchestrator root, six-kind cap, freshness/rendering and no transport retry of embedding-backed evidence | Canonical contract/build, adapter/gather and grounding tests; no new generation entry or second answering call |
| R5: closeout | Default-off flags, existing two-file documentation and exact verification/activation steps | Relevant unit/type/runtime SQL checks; record deployment/index/backfill and latency gates honestly |

The user requested and authorized embedding-worker-backed role/course suggestions in Career AI. The implementation contract and activation sequence are in [design section 11](V2.md#11-role-and-course-rag-integration). R1-R4 source implementation and the recorded local verification landed for the bounded initial catalog scope; the subsequent current-flow audit in section 12 found gaps in role coverage and embedding provider boundaries that those tests did not cover. These slices require correction before activation. R5's real catalog indexing/provider/latency/deployment evidence remains open. Both flags default false. Batch 4 assessment migration and video remain paused/deferred.

| Existing source | What was confirmed locally |
|---|---|
| embedding-worker/src/{entrypoint,providers}.ts | Internal embedText RPC; current text provider requests google/gemini-embedding-2-preview / 1536 dimensions. README/provider transport descriptions can lag actual source |
| SkillPassport functions/api/embedding/{services/embeddingWorkerClient,services/databaseUpdater,config/constants}.ts | Service-binding caller, vector persistence/validation and sole current 1536-dimensional model-space configuration |
| SkillPassport functions/api/assessment/services/core/career-cluster-generator.ts | Existing RETRIEVAL_QUERY -> hybrid_search_roles RPC path; this is an assessment source, not an integrated Career chat tool |
| SkillPassport 20260528000117_create_occupation_tables.sql and 20260531000118_hybrid_search_occupations.sql | Role/context storage and keyword/vector retrieval over embeddings keyed to role_family_roles; applied schema/index coverage not verified |
| SkillPassport courses API / role-overview handlers | Course embedding fields/endpoints exist; role-overview course matching still calls a generation helper and must not be mistaken for deterministic vector retrieval |
| Worker src/{services/embeddingClient,context/career-rag,context/gather}.ts | Legacy 1024-dimensional adapter acceptance removed. Opt-in Career task intent selects roles.recommended/courses.recommended inside the six-kind cap; entrypoint forwards the flag to dispatch/gather. Generic render rules label relevance rather than eligibility |

Implementation checklist and retained activation gates:

1. Audit actual role/course vector coverage, space/model metadata, update/delete indexing and authorized catalog matching functions. Retain the existing 1536-dimensional space; do not infer parity from dimension alone or launch a backfill automatically.
2. Extract/reuse the app-owned deterministic role retrieval and add/reuse bounded server-side course retrieval with active/deleted/prerequisite/grade/access filters. Leave paused assessment generators/scoring unchanged.
3. Coordinate proposed roles.recommended / courses.recommended wire kinds, signed product projection and worker adapter/requirements/freshness policy. Retrieve only when a selected Career task needs suggestions.
4. During admitted context preparation call embedding worker through the product retrieval service, return real bounded records/provenance, and let Career explain them. No answering-model access to raw vectors, arbitrary database queries or invented links.
5. Reconcile model-space acceptance, usage/cost policy, cache isolation/index freshness and root deadlines; preserve existing SSO behavior without inventing embedding charges.
6. Verify retrieval relevance, negative authorization, indexing idempotency, model mismatch, no-match versus outage, grounded citations, retries and actual latency before enabling.

Implemented source: shared evidence kinds plus strict signed catalogPins; product career-rag projection wrapper with base actor/resource authorization before any embedding; strict 1536-D query metadata; same-query role/course retrieval; real-record bounded evidence with canonical catalog link; hash/current-access replay without re-embedding. Outages/incomplete index remain unavailable, valid no-match is explicit, and uncertain embedding-backed evidence is not automatically retried.

New additive migration 20261022000005_career_rag_catalog.sql reuses existing vector storage, adds course provenance and bounded service-only canonical-document/pending/store/search/verify functions. Hash-checked commits reject changed source; external vector replacements invalidate provenance; publication/institution/mandatory-degree restrictions are rechecked. No existing assessment matching function/scoring or SSO commercial rule was modified. Initial scope excludes classified/institution-specific courses and mandatory-degree roles rather than guessing eligibility.

Indexing tooling: scripts/index-career-rag.mjs defaults to read-only dry-run, uses server-only configuration and the existing embedding-worker HTTP API, handles a bounded cursor slice and requires both --execute and CAREER_RAG_INDEX_EXECUTE=1 for paid calls/writes. It does not run an automatic scheduler. No actual catalog indexing or provider call was executed.

Verification in this implementation:

| Check | Result / boundary |
|---|---|
| Protocol build and full tests | Passed; 55 tests including new kind/pin bounds and malformed identity cases |
| Worker type-check and full suite | Passed; final full-suite checkpoint 392 passed / 9 skipped. A subsequent legacy-snapshot rollout correction passed typecheck and all 24 affected gather/orchestrator tests. Counts overlap and are not summed |
| SkillPassport RAG projection/HTTP/index/evidence suites | 64 passed across four files; includes signed query/actor forwarding, pre-read scope denial, model mismatch, no-match/outage, replay revocation and no automatic embedding retry |
| Targeted strict backend TypeScript | Passed for functions/api/internal/{career-rag,evidence}.ts and their imports; no full-app typecheck claim |
| node scripts/verify-career-rag-sql.mjs | Eight real PostgreSQL checks passed in a fresh disposable database, which was removed. Covers source/model identity, legacy rejection, idempotent indexing, freshness/conflict, current visibility, replay, external vector invalidation and effective browser/service ACLs |
| Index CLI syntax / --help | Passed without database credentials, network indexing or paid embeddings |

The first SQL run exposed a trigger vector-operator lookup defect, corrected before the eight passing checks. Initial new tests exposed an overly broad substring assertion and an incorrect snapshot-fake fixture; both corrected and rerun. A source-wiring check added the RAG flag to entrypoint evidence dependencies and a real dispatch-to-persona regression verifies catalog evidence reaches one answer stream. Replaying a pre-RAG frozen snapshot after flag rollout retains its original non-RAG evidence and does not trigger a new query embedding. Vite/Docker required the standard sandbox execution override; no alternative bypass was introduced. Actual direct role-switch execution was not used, preserving the earlier PostgreSQL incident boundary.

No new Markdown file created. The new RAG migration was applied only to disposable test fixtures, never an application database. Real catalog coverage/model verification, paid backfill, embedding monetary policy, automatic indexing, sequential role-skill-gap-to-course ranking, strict final prose citation validation, browser/provider latency and deployment remain unverified or future work. The earlier knowledge source-revision mismatch stays open. This is locally implemented, default-off RAG, not an activated production recommendation system.

## 12. Current-flow audit - 23 October 2026

### Review scope and verdict

**REQUEST CHANGES before production readiness or RAG activation.** The selected orchestrator path exists and its available tests pass. Two confirmed credit-recovery defects, RAG boundary defects and product streaming gaps remain. The audit itself updated documentation only; later source corrections are recorded in section 13 and supersede individual finding statuses.

This is an audit of current local execution paths, including the uncommitted RAG implementation, rather than a branch-versus-base PR review. The reviewed repos and source identities are:

| Repository | HEAD | Working-tree scope included |
|---|---|---|
| ai-worker | 63c5ae43667450fa788791619a6ee399f1534c6c | RAG wiring, gather/replay, rendering, tests and both V2 documents |
| SkillPassport | c0734a5f87d6dc81c55abf43b985625bede2a011 | RAG product projection, indexing, migration and tests |
| sso-worker | 3fcdc4a215503ce314ff10a68dfb8ce31745ee6e | Clean source; canonical wallet, final migration definitions and sync scheduler |
| embedding-worker | f17f6ecc2064e6bc39985326955f8ce2117276fe | Clean source; actual RPC, text handler and provider transport |
| skill-echosystem-packages | 292f459ad39d12817c8d319e0ccc88f45220dfb8 | ai-protocol evidence kinds and catalog pin schema/tests |

Scope covers the main Career request, the selected tutor/material callers, their shared protocol/context/model/accounting boundaries and representative remaining direct-provider callers. It does not certify every assessment, recruiter, counselling, browser or LTE route. Batch 4 stays paused, video stays deferred, and deployed configuration/data is unverified.

### Actual main Career flow today

```mermaid
flowchart TD
    UI[CareerAssistant creates turn ID] --> API[Authenticated Career Pages route]
    API --> APP[Entitlement and rate checks; owned session; freeze app prompt and history]
    APP --> RPC[Signed explicit Career task to orchestrator RPC]
    RPC --> ADMIT[Worker admission, idempotency and SSO Career operation]
    ADMIT --> SELECT[Orchestrator maps explicit action to Career persona]
    SELECT --> CTX[Context Specialist: signed product evidence request]
    CTX --> AUTH[Product verifies signature, nonce and resource ownership]
    AUTH --> BASE[Load bounded learner evidence]
    BASE --> FLAG{RAG flag and matching intent?}
    FLAG -->|Currently off| BUNDLE[Validate and pin context; optional compiled platform guides]
    FLAG -.->|Only after activation| RAG[Query embedding and role/course SQL retrieval]
    RAG -.-> BUNDLE
    BUNDLE --> READY{Required profile and skills present?}
    READY -->|No| CLARIFY[Clarification without persona inference]
    READY -->|Yes| LLM[Career persona with app instructions and evidence]
    LLM --> STREAM[Worker SSE and terminal finalization]
    CLARIFY --> STREAM
    STREAM --> BUFFER[Pages currently waits for full worker response]
    BUFFER --> SAVE[Forward legacy events; save conversation; complete turn receipt]
    SAVE --> VIEW[Browser renders and refreshes display credits]
    LLM -.-> USAGE[Per-attempt durable records and usage outbox]
    USAGE -.-> SSO[Queue resolves Gateway cost and settles in SSO]
```

| Step | What source actually does | Evidence |
|---|---|---|
| Browser and auth | CareerAssistant creates a turn UUID. careerWorkerService delegates to careerApiService, whose interceptor uses ssoClient.fetch. Pages withAuth supplies identity/roles; the Career route checks career_ai entitlement | SkillPassport src/features/career-assistant/ui/CareerAssistant.tsx:325; src/features/counselling/api/careerApiInterceptor.ts:48; functions/api/career/[[path]].ts |
| App preparation | Validate/sanitize message, claim stable turn/request hash, resolve an owned session, reuse saved output when available, or freeze the winning app system prompt/history/hash. Product policy comes from buildCareerInstructions; worker facts come from the later evidence gate | SkillPassport functions/api/career/handlers/chat.ts:270, :386, :439, :499 |
| Worker call | Backend signs orchestration.assist with actor/product/roles, prompt, session, operation and input hash; calls orchestrator with kind=task and careerTalentStrategist.chat. No answering-provider call in this app handler | SkillPassport functions/api/career/handlers/chat.ts:793 |
| Admission | Validate shared schema/assertion/issuer/product/prompt binding, require approved app instructions/version, enforce rate/idempotency, begin canonical Career SSO operation, reserve execution token budget | Worker src/gateway/admission.ts:320, :442 |
| Persona selection | This Career UI uses an explicit action, so orchestrator maps it deterministically to Career chat. It does not ask a model to choose between every persona. The separate assist input can invoke a bounded planner over the enabled catalogue | Worker src/gateway/dispatchOrchestrator.ts:180; src/orchestrator/catalogue.ts |
| Context and authorization | Selected task requires learner.profile and learner.skills. Gather chooses the verified product adapter; exact-body HMAC, expiry, nonce and task/kind/resource checks protect the product evidence endpoint. Product derives learner ownership from actor ID | Worker src/context/requirements.ts; src/context/gather.ts:100; SkillPassport functions/api/internal/evidence.ts:60; functions/api/career/context/evidence.ts:106 |
| Static knowledge | Optional product/audience-scoped lookup reads the generated products.ts bundle built from reviewed YAML/guide sources. This is static product navigation knowledge, separate from vector catalog retrieval and live wallet facts | Worker src/context/gather.ts:167; src/knowledge/generated/products.ts |
| Answer | Missing required evidence clarifies before persona inference. Otherwise invokeTask runs Career with generic persona/safety rules, signed app instructions, bounded history and prepared evidence. Source model chain is GLM-4.7 Flash then bounded Nemotron fallback; one successful explicit task has no mandatory planning or rewrite call | Worker src/gateway/dispatchOrchestrator.ts:263; src/orchestrator/invokeAgent.ts:126; src/agents/career-talent-strategist/index.ts:27; src/config/models.ts |
| Completion and persistence | Worker emits typed SSE and finalizes at its terminal event. Pages currently buffers the full response, converts it to the existing browser SSE shape, requires an answered/clarify terminal plus text, saves messages, then completes the app turn receipt | Worker src/gateway/streamSession.ts; SkillPassport functions/api/career/handlers/chat.ts:571, :616, :640 |
| Accounting | Answer completion and monetary settlement are separate. Paid physical answering/planning attempts register in SSO, persist local dispatch/outcome evidence, enqueue settlement, resolve actual Gateway cost and debit the canonical SSO ledger. Product cache/UI only displays the projection | Worker src/credit/runtime.ts; src/credit/invocationRecorder.ts; src/observability/usageConsumer.ts; SkillPassport functions/api/career/handlers/credits.ts |

The root transport caps paid generation at four physical attempts and uses a remaining execution deadline. These generation controls do not currently govern embedding-worker's internal provider retries. Normal Career answering is capped at 500 output tokens per model call. The 3-second first-token value in policy is an objective, not measured browser performance or a guarantee.

### RAG flow: implemented source, currently disabled

**Offline indexing:** actual role/course fields -> career_rag_document -> content hash -> career_rag_pending -> explicit bounded indexing CLI -> embedding-worker RETRIEVAL_DOCUMENT -> strict returned-vector checks -> career_rag_store with current hash. Existing role embeddings and course vectors are reused. Dry-run does not embed/write; execution needs both --execute and CAREER_RAG_INDEX_EXECUTE=1. There is no automatic indexing scheduler and no real backfill was performed.

**Opt-in request:** admitted Career task -> keyword-based recommendationKinds -> signed product evidence -> existing learner/resource authorization -> question plus at most eight bounded skill snippets -> one logical embedText RETRIEVAL_QUERY RPC -> strict 1536-dimensional response check -> parallel role/course SQL searches using the same query vector -> up to three records per kind -> bounded context snapshot -> Career explanation. Raw vectors stay out of the answering prompt. Product and worker CAREER_RAG_ENABLED defaults are both false.

Role scope excludes mandatory-degree roles; course scope includes Active, approved, undeleted general courses with no school/classification/university restriction. This is relevance ranking, not complete eligibility or a role-to-skill-gap-to-course engine. Intent gating reads the current question with English keyword regexes: for example, "How do I become a data scientist?" does not request catalog evidence unless the wording also matches a configured role/course term. Contextual and multilingual retrieval coverage still needs acceptance cases.

Source references: SkillPassport scripts/lib/career-rag-index.mjs:3; scripts/index-career-rag.mjs; functions/api/internal/career-rag.ts:28; supabase/migrations/20261022000005_career_rag_catalog.sql:58; Worker src/context/career-rag.ts:5 and src/context/gather.ts:114. The migration is unapplied to application databases. Findings M2-M4 below qualify earlier claims of complete index/model/deadline enforcement.

### Credit, replay and failure behavior

SSO is the sole Career wallet. Source seeds provide an idempotent one-time 30-credit grant, 20% markup and USD 0.001/credit; deployed policy is not verified. Settlement uses decimal strings and numeric(24,12), with credits_used = round(cost_usd * (1 + markup_percent / 100) / usd_per_credit, 12). The active-operation guard limits concurrency; it is not a hard monetary reservation. Verified actual spend can exceed the remaining grant. Keywords, tutor suggestions/chat/material and catalog embeddings are not silently charged as Career chat.

| Situation | Current behavior / limitation |
|---|---|
| Same app turn, same frozen input | Worker returns the original execution pointer; app can replay an already-saved owned answer without regeneration. Changed input under the same identity conflicts |
| Worker context snapshot reuse | Reauthorize current resources; catalog pins recheck current source revisions/visibility without another query embedding. Legacy snapshots are not upgraded into RAG snapshots. This helper behavior does not mean a duplicate root reruns inference: admission returns its pointer first |
| Missing profile/skills | Clarifies; no Career persona invocation. Closure of its zero-invocation SSO operation still has the H2 failure boundary below |
| Forbidden or unavailable evidence | Denies/stops selected task; does not fall back to a legacy generator. Valid no-match is intended to stay distinct from incomplete index/outage; M2 violates that distinction for missing role embedding rows |
| Partial answer, malformed terminal or save failure | Partial worker outcomes are not saved as successful answers. Already-paid usage remains payable. Career event validation is weaker than tutor/material; see M7 |
| Answer produced but not saved | No complete durable worker answer recovery path for Career before product persistence. Status alone generally holds terminal state rather than the answer. New generation is not a safe recovery mechanism for the same operation |
| Browser abort or wallet cancellation | Browser transport abort is not proof that provider work stopped or had zero cost. SSO cancellation releases only the matching guard, retains usage, permits verified late debits, and caps cancelled unresolved roots at three |
| Lost usage delivery | Existing outbox redelivery and per-invocation settlement are idempotent at their intended identities. Missing outcome/outbox atomicity still has H1's unrepaired boundary |
| Balance display | Canonical refresh can update the revision-gated product projection on demand; SSO's scheduled sync processes at most ten eligible rows daily. A displayed nonpending balance is not proof that all cancelled historical debt settled |

Final SSO begin/cancel/finish definitions: sso-worker/supabase/migrations/20261012100000_credit_cancelled_recovery.sql. Source conversion formula is in 20261012060104_ai_credit_functions.sql with later hardening migrations applied in order. Queue/reconciler source: Worker src/observability/usageConsumer.ts and src/services/reconciliation.ts. Authenticated balance sync: SkillPassport functions/lib/sync-service.ts:840.

### Confirmed findings

These are source-proven control-flow defects/contract gaps, not claims that a live incident or paid failure was reproduced. Existing unit tests passing does not establish these missing invariants.

#### H1 - Recorded invocation outcome can lose its settlement event

**Files:** Worker src/credit/invocationRecorder.ts:190 and :204; src/state/ExecutionLedger.ts:384; src/services/reconciliation.ts:53.

**Evidence/trigger:** recordCreditOutcome and outboxAppend are separate awaited writes. A crash or append failure after the first write leaves state=outcome-recorded without an invocation settlement event. The stale sweep selects only state=dispatched, and redelivery selects only existing outbox rows.

**Impact:** A successful paid attempt can retain pending SSO cost/guard indefinitely; redelivery cannot recreate an event that never existed. This is the previously tracked P5.2 gap, still present.

**Fix/exit evidence:** Atomically persist outcome plus an invocation-keyed outbox event, or add bounded repair of outcome-recorded rows with no event. Fault-inject between writes using real DO/SQLite; prove one recoverable settlement event, idempotent debit and no regenerated answer. Include stale-event append/mark atomicity in the same recovery slice.

#### H2 - Failed SSO finish after a zero-invocation completion has no durable retry

**Files:** Worker src/gateway/finalizeExecution.ts:52, :115; src/observability/usageConsumer.ts:100; src/gateway/admission.ts:382; src/gateway/status.ts:79; src/services/reconciliation.ts:39.

**Evidence/trigger:** Career admission opens an SSO operation. Missing mandatory context can then complete with a clarification and no model invocation. Finalization marks the local root completed and attempts SSO finish; finish exceptions are logged and ok=false results are ignored. The resulting aggregate usage event does not carry/retry Career operation finish. The consumer's aggregate branch only records usage. Recovery on duplicate admission handles failed roots, not completed roots; status cancellation also does not close a completed root. The scheduled sweep examines running roots and invocation rows, not unfinished completed zero-invocation operations.

**Impact:** A lost/failed finish before SSO commits can leave the account's active guard held with no per-invocation event to recover it. Later valid Career requests remain IN_PROGRESS until explicit operational repair. This is independent of H1's paid-outcome event loss.

**Fix/exit evidence:** Persist a root-level credit-finish intent with operation identity and desired terminal state, retry it independently of invocation count, and inspect typed finish results. Test zero-invocation clarification, transient failure/lost acknowledgement, completed-root replay and guard isolation. Never release a newer operation's guard.

#### M1 - Browser-visible streaming waits for whole-response buffering

**Files:** SkillPassport functions/api/career/handlers/chat.ts:571; functions/api/ai-tutor/handlers/ai-tutor-chat.ts:285 and :482.

**Evidence/trigger:** Career awaits workerResponse.text before forwarding any delta. Tutor/material await readBoundedWorkerText before parsing/forwarding. Any slow generation delays the first browser token until upstream EOF, despite the worker producing SSE earlier. Worker stream closure also waits for terminal finalization, so that time can be included in the delay.

**Impact:** Worker first-token performance does not translate into the requested fast user-visible response. Career additionally lacks the tutor helper's explicit read bound at this boundary.

**Fix/exit evidence:** Parse and validate SSE incrementally with byte/deadline/sequence/terminal bounds; forward deltas promptly and commit product success only after a valid terminal. Test a first chunk arriving while upstream remains open, chunk boundaries, disconnect, partial failure and save failure. Measure browser p50/p95 separately from provider timing.

#### M2 - Role coverage calculation omits roles with no embedding row

**File:** SkillPassport supabase/migrations/20261022000005_career_rag_catalog.sql:128 and :153. Compare pending's LEFT JOIN at :63.

**Evidence/trigger:** Search builds its role catalog using an inner JOIN to embeddings before counting eligible records. Active eligible roles without any embedding row disappear from both eligible and compatible counts. With one eligible role and no embedding row, both counts are zero and search returns no_matches; with one indexed role and another absent, search can return matches while hiding incomplete coverage.

**Impact:** The new path can report a completed search against an unindexed/partially indexed role catalog. Default-off flags prevent current activation but do not repair the invariant.

**Fix/exit evidence:** Count all eligible role records independently or preserve them with LEFT JOIN, then derive compatible coverage. Add real SQL cases for zero embedding rows, partially absent rows and stale/wrong-model rows; require index_unavailable until the eligible slice is covered. Do not activate/backfill on the assumption that the earlier eight SQL checks covered this case.

#### M3 - Embedding provider retries and deadline escape the evidence request policy

**Files:** SkillPassport functions/api/internal/career-rag.ts:55 and :103; functions/api/internal/evidence.ts:60; embedding-worker/src/entrypoint.ts:91; src/providers.ts:114; src/constants.ts:38.

**Evidence/trigger:** Product evidence has a four-second deadline and its promise wrapper stops waiting on abort. embedText has no caller deadline/retry policy parameter. The underlying provider uses MAX_RETRIES=3 and its own 60-second total deadline; transport failures, 429 and 5xx can dispatch further requests. The worker adapter suppresses evidence-exchange retries, but that does not suppress retries inside embedding-worker.

**Impact:** One logical query embedding is not a guaranteed single physical provider attempt. A slow/uncertain provider dispatch can outlive the evidence wait and retry outside the root generation attempt/accounting controls. Provider-side billing outcomes are unverified; this audit does not claim that every failed attempt is billed.

**Fix/exit evidence:** Add an explicit reviewed request deadline/attempt policy for retrieval without silently changing other embedding consumers; prohibit automatic retry after uncertain query dispatch and propagate remaining time to the provider. Test delayed/failed dispatch with a mocked provider, bounded physical calls and no retry after the caller budget expires. Record embedding usage separately until its monetary policy is approved.

#### M4 - Returned embedding model identity is stamped, not verified upstream

**Status:** Corrected locally after the audit; see section 13. Deployment/provider compatibility remains unverified.

**Files:** embedding-worker/src/providers.ts:87 and :242; src/handlers/text.ts:220 and :225; SkillPassport functions/api/internal/career-rag.ts:11.

**Evidence/trigger:** Provider parsing accepts a list of embedding arrays without checking the response model. callTextProvider discards provider model identity; embedTextCore returns the configured GEMINI_MODEL_ID constant. A different same-sized model response can therefore be labelled as the expected model and pass the new consumer's literal model check.

**Impact:** The downstream strict check establishes the binding's claimed identity, not actual provider-space identity. It cannot by itself prove compatibility of document/query vectors under provider/gateway misrouting.

**Fix/exit evidence:** Validate and preserve actual upstream model identity, vector count/index/dimension and finite values; use an explicit reviewed alias policy if needed. Test a provider response from a different 1536-dimensional model through the real core/provider parser, not only a mocked consumer response. No wrong-model production response was observed in this audit.

#### M5 - SSO sync exhaustion visibility and delivery ownership remain incomplete

**Files:** sso-worker/src/index.ts:168, :177, :212; wrangler.toml:21.

**Evidence/trigger:** The query excludes attempts>=10, so its later exhausted-row alert cannot execute. Delivery has no atomic claim/lease; overlapping scheduler/operator runs can select the same pending row and write attempts based on the same old value. The default schedule is daily, ten selected rows per run.

**Impact:** Exhausted work becomes silent to this path and backlog may lag. Concurrent runs can duplicate delivery/lose attempt increments; the product's monotonic cache protects older revisions but does not establish delivery ownership. This is a sync/recovery issue, not proof of duplicate monetary debit.

**Fix/exit evidence:** Implement bounded claiming/retry ownership and a separate exhausted/backlog inspection path. Test overlap, lease expiry, lost/malformed acknowledgements and monotonic revisions. Do not silently change cadence/commercial policy.

#### M6 - Career UI does not retain turn identity for explicit recovery

**File:** SkillPassport src/features/career-assistant/ui/CareerAssistant.tsx:325 and :373.

**Evidence/trigger:** turnId is a local variable generated on each send. After a lost response/remount, the component does not retain a pending turn/frozen request for replay; its unknown-state message tells the user to send a new message. The API supports a supplied stable ID, but the component cannot recover the old one after this boundary.

**Impact:** Backend same-turn deduplication is useful only when the original ID is supplied. A manual resend becomes a new operation rather than recovery of an already-paid/saved response. This is not a claim that automatic duplicate generation currently occurs.

**Fix/exit evidence:** Retain pending identity/payload in user/session-scoped state, offer explicit same-turn recovery, check current ownership and keep unknown dispatch distinct from proven-unsent. Test lost completion, remount, changed payload and account switch. Do not automatically regenerate an unknown turn.

#### M7 - Career event parser does not enforce the shared terminal contract

**File:** SkillPassport functions/api/career/handlers/chat.ts:571-596; contrast tutor/material's OrchestratorEventSchema parsing at functions/api/ai-tutor/handlers/ai-tutor-chat.ts:294 and :491.

**Evidence/trigger:** Career casts parsed JSON to an optional-field shape, skips invalid JSON, and accepts further deltas after completed. A malformed upstream frame followed by a valid completed frame, or a trailing delta after completed, can still be saved as successful text. No strict event-schema/sequence/one-terminal check runs here.

**Impact:** Contract corruption can be silently accepted at the final product persistence boundary. A legitimate completed response and malformed stream are not reliably distinguished.

**Fix/exit evidence:** Use the shared schema and an explicit SSE state machine, including no events after terminal, bounded sequence and EOF handling. Combine this with M1's incremental reader and regress malformed JSON, duplicate terminal, post-terminal delta and truncated stream. Keep billing reconciliation separate from product save success.

### Remaining requirements and release gates

- **Orchestrator-only is incomplete:** AiService still exposes careerTalentStrategist and seniorEducator execution methods (Worker src/entrypoint.ts:126 and :130). Representative remaining direct provider calls exist in SkillPassport role-overview/handlers/course-matching.ts:118 and assessment/services/core/{report-generator.ts:455,career-cluster-generator.ts:176}. These are authorization-protected compatibility/migration paths, not proof of an unauthenticated bypass. Retirement and broader caller migration remain Batch 4 work and were not resumed.
- **Persona breadth is limited:** open-ended SkillPassport assist advertises Career chat/keywords; educator tasks require explicit resource-bound input. LTE's front-door catalogue is empty. Growth, standalone Navigator and multi-persona synthesis are not activated; validatePlan maxHops=1 prevents a general multi-task workflow.
- **App prompt ownership is implemented for selected orchestrator callers:** product prompts are server-built/signed; worker keeps generic persona/safety/evidence/model rules. Compatibility direct methods must not be mistaken for the final universal app-prompt/orchestrator-only guarantee.
- **Hard recommendation grounding remains open:** prompt instructions request retrieved IDs/titles/links, but final free text is not validated against the catalog. validateResponse logs flags and does not provide a catalog citation validator. Rich recommendation cards, contextual/multilingual intent coverage and sequential skill-gap ranking require separate implementation/evaluation.
- **Knowledge check is currently red:** platform.yml and CI retain reviewed df91248bb96274e1d2c50f321e677420ad34c596; current SkillPassport HEAD is c0734a5f87d6dc81c55abf43b985625bede2a011. Review the product changes before updating the pin/rebuilding; do not bypass the guard or hand-edit products.ts.
- **Application activation is not established:** both RAG flags are false; the RAG and tutor reservation migrations are unapplied to application databases. Catalog coverage/backfill, provider usage policy, actual deployed SSO rates/bindings, queues, browser flows, relevance, capacity, latency and rollback remain release gates. Video SQL stays absent and VIDEO_JOBS_ENABLED stays false.

### Fresh checks and coverage limits

| Command / scope rerun for this audit | Result |
|---|---|
| ai-worker: npm.cmd run test:run | 393 passed, 9 skipped; 53 files passed / one skipped |
| ai-worker: npm.cmd run type-check | Passed |
| ai-protocol: npm.cmd run test:run | 55 passed across nine files |
| SkillPassport: RAG projection, signed HTTP, index CLI library and existing evidence API suites | 64 passed across four files |
| SkillPassport: Career chat/policy/credits/keywords, tutor chat/suggestions/usage/claims, credit balance sync, Career browser service and credit refresh hook suites | 85 passed across eleven files |
| SkillPassport: targeted strict tsc for internal career-rag.ts and evidence.ts/imports | Passed |
| sso-worker: npm.cmd run test:run -- src/__tests__/career-credits.test.ts | Seven passed |
| embedding-worker: npm.cmd run type-check | Passed |
| ai-worker: npm.cmd run knowledge:check | Failed: Knowledge source revision differs from reviewed platform revision |

These tests are scoped and use local/mocked boundaries. Expected error logs in negative-path tests are not failing test results. Counts are not proof of production readiness. No new regression tests or source fixes were added in this documentation audit. The earlier eight SQL fixture checks were not rerun and did not cover M2's completely absent role embedding row. No destructive DB checks, live paid calls, application migrations, deployments, full app typecheck, real provider fault test or browser latency measurements were performed.

### Recommended correction order

1. Close H1 and H2 together as the next active Batch 5 recovery slice: atomic invocation settlement events and independent durable root finish intents, with real storage fault tests.
2. Correct M2 role coverage and M4 provider model validation before catalog indexing/activation; prove the missing upstream cases rather than only mocked consumer validation.
3. Correct M3 embedding deadline/attempt ownership, decide usage policy and measure the four-second evidence budget under real conditions before enabling either RAG flag.
4. Correct M1/M7 as one incremental validated product stream reader; retain successful-terminal-only persistence. Extend M6's explicit pending-turn recovery.
5. Finish M5 sync ownership/exhaustion, reviewed knowledge pin alignment and integrated staging/canary evidence. Resume broader no-bypass callers/personas only when the user resumes Batch 4; video remains deferred.

## 13. Embedding-worker model authority correction - 23 October 2026

The user confirmed that the embedding model must come from embedding-worker. Provider selection stays in that worker; RAG does not send a model override. The provider response parser now checks actual upstream model identity against its selected model, validates vector count/index/dimensions and finite nonzero components, and returns verified model metadata to the text handler. RPC and HTTP share that handler core. The indexing script persists result.model instead of substituting its own constant.

RAG's existing expected-model/1536-dimensional SQL and consumer checks remain intentional index compatibility pins. They do not select a provider. A future worker model change must coordinate those pins and re-index the catalog; automatically accepting a different model or relabelling existing vectors would mix incompatible spaces. Existing local role vectors still have unknown provenance and were not modified.

Changed source: embedding-worker/src/providers.ts, embedding-worker/src/handlers/text.ts and SkillPassport scripts/lib/career-rag-index.mjs. Provider contract tests use mocked fetch with no paid calls. This closes audit M4 locally; M3 provider retry/deadline policy and the other audit findings remain open. Exact provider model aliases are deliberately rejected until reviewed; no live provider response or deployment compatibility is claimed. RAG remains disabled and application migrations/backfill remain untouched.

Verification: embedding-worker npm.cmd run type-check passed; npm.cmd exec tsx -- --test scripts/__tests__/providers.test.ts passed eight provider scenarios (nine Node test entries including their parent), covering valid metadata and rejection of wrong/missing model, wrong dimensions, zero/nonnumeric vectors, invalid indices and duplicate results without parser retries. SkillPassport's focused RAG projection/index library suites passed 17 tests across two files. All three repos' git diff --check passed. No live RPC/provider call, migration, backfill or deployment was performed.

## 14. Career chat implementation batch - 23 October 2026

This checkpoint supersedes section 12's affected source-gap descriptions and section 13's remaining-M3 statement. Scope: SkillPassport Career chat through `orchestrator`, selected Career evidence/indexing, shared protocol and credit recovery. Batch 4 assessment/LTE caller migration remains paused and video remains deferred. No application migration, catalog backfill, paid inference or deployment was performed; both RAG flags remain false.

### Implemented locally

| Change | Result and boundary |
|---|---|
| Career event transport (M1/M7) | Pages and browser parse bounded UTF-8 SSE incrementally, validate event sequence/terminal/EOF, reject malformed or trailing events, and retain successful-terminal-only conversation persistence. Typed late credit errors survive the stream. Tutor buffering is unchanged. |
| Same-turn recovery (M6) | Actor/conversation-scoped sessionStorage retains the UUID and frozen message/chips for explicit recovery for up to 24 hours. Account/conversation changes and superseded callbacks are isolated. Forgetting a retry does not cancel or waive an existing execution. This is same-tab recovery, not cross-device synchronization. |
| Response depth | App-owned prompt v4.1 chooses concise/standard/detailed intent; shared optional protocol profile bounds Career generation to 500/1500/3000 output tokens. Previously frozen v4.0/unspecified inputs remain compatible. Limits do not promise output length or measured latency. |
| Bounded history | Up to ten recent turns and two relevant older excerpts fit a 10KB UTF-8 content budget. Deterministic excerpts preserve selected facts; durable rolling summaries and general conversation memory are not implemented. |
| Credit outcome durability (H1) | Real ExecutionLedger SQLite transaction records provider outcome and unique invocation event atomically. First recorded outcome/event wins. Tests inject outbox failure and exercise concurrent duplicate outcomes. Historical stranded records are not automatically repaired. |
| Root closure durability (H2) | A unique credit-finish intent is persisted before terminal transition, including zero-invocation roots. The queue consumer checks terminal state and acknowledges only successful SSO closure; failed/unknown closure stays pending. Queue acceptance avoids awaiting foreground closure; unavailable queue falls back to best-effort closure without losing the intent. |
| Embeddings-only retrieval (M2) | Role/course pending/store/search/verify and vector invalidation use public.embeddings. Missing role rows are counted as incomplete coverage. No legacy course vector fallback or duplicate course provenance column. Unknown copied vectors remain incompatible until verified/re-indexed. |
| Embedding request budget (M3) | Signed Career query policy passes a deadline and maxAttempts=1 to embedding-worker. The provider validates that policy and does not independently retry this selected query. General embedding callers retain their existing policy. Real provider latency/usage policy remain release gates. |
| Knowledge revision | Reviewed SkillPassport changes through c0734a5f87d6dc81c55abf43b985625bede2a011, aligned platform.yml and CI pin, regenerated products.ts through knowledge:build. knowledge:check is green locally. |

Product authentication/resource/feature checks and app-owned signed instructions remain at the application boundary. SSO remains the canonical wallet; no rates or commercial grants changed. Direct legacy methods, universal persona routing and cross-platform onboarding are still broader roadmap work.

### Verification and limits

- ai-worker `npm.cmd run test:run`: **400 passed, nine skipped**, 55 files passed/one skipped. `npm.cmd run type-check` and `npm.cmd run knowledge:check`: passed.
- SkillPassport focused Career handler, response-profile, history, browser stream and pending-turn suites: **37 passed across five files** after the final typed-stream-error changes.
- Real workerd `tests/runtime/ledgers.test.ts`: **ten passed**, including transaction rollback, concurrent duplicate events and append-once persistence. The initial fault fixture caused an unhandled test RPC rejection; it was corrected and the final run exited successfully.
- Disposable PostgreSQL `scripts/verify-career-rag-sql.mjs`: **ten checks passed**; fixture database removed. Includes absent role row and generic course vector removal despite a populated legacy column. Application databases were untouched.
- Shared ai-protocol build and full tests: **60 passed**. Embedding-worker typecheck and mocked provider contract/deadline tests passed (**ten scenarios**, eleven Node entries including parent).
- Selected signed evidence/RAG tests passed; targeted strict backend and changed-frontend TypeScript checks passed. Full SkillPassport app typecheck remains red with repository-wide errors; focused checks do not establish a clean full build.

These are local fixtures and mocked provider boundaries except for disposable SQL and real workerd storage tests. No browser end-to-end run, deployed binding/queue exercise, paid provider call, catalog relevance evaluation or measured response-time claim is established.

### Activation and remaining work

1. Release compatible ai-protocol, embedding-worker and ai-worker contracts before Pages begins sending prompt v4.1/profile inputs. Deploy the queue consumer supporting credit-finish intents before producers enqueue that event; coordinate retained queues and rollback so old consumers cannot misclassify new messages.
2. Apply reviewed application migrations, including the course entity constraint and RAG catalog functions, before indexing. Verify all required migrations are present; do not run only the copy seed. Any previously applied older SQL version needs a forward corrective migration rather than silently editing deployed history.
3. Confirm embedding usage policy and run explicitly authorized bounded indexing through embedding-worker. Existing role provenance is unknown; the optional legacy course seed does not make it trusted. Verify complete compatible coverage/current source hashes and eligible courses before turning on both RAG flags.
4. Exercise authenticated Career chat, no-credit/pending states, lost stream/recovery, cancellation, persistence failure and queue recovery in staging; evaluate recommendations and measure first delta/total latency. Roll back flags and keep accepted execution/accounting recovery active.
5. Remaining generic roadmap: M5 SSO sync lease/exhaustion handling, hard catalog-reference validation, contextual/multilingual retrieval, general scoped caches, durable summaries, sharding/admission fairness, broader persona/caller migration and LTE integration. These are not completed by this Career slice.

## 15. Shared retrieval core - 23 October 2026

Implemented locally at the user's request to reuse retrieval across personas. The initial product adapter is SkillPassport's existing learner-authorized role/general-course catalog. This is not universal actor/corpus support and does not activate a second persona, LTE or assessment work.

| Component | Implemented behavior |
|---|---|
| ai-protocol retrieval.ts | Strict versioned bounded source-key request, source/entity/revision reference and status schemas; caller-supplied actor/model/filter overrides are rejected by the request contract. |
| Forward migration 20261023120000_generic_retrieval.sql | Source-keyed rag_document/pending/store/search/verify functions and rag_invalidate_vector_metadata trigger. Static rag_catalog_* helpers own existing domain joins; unknown source keys fail closed. Public generic RPCs are service-role only; implementation helpers are private. |
| Career compatibility | Existing career_rag_* RPC signatures delegate to the same catalog core. Frozen kind/id/revision references, output shapes, content hashes and metadata.career_rag / career-rag-v1 compatibility are retained. No vector copy, relabelling or provider calls are performed. |
| Shared app retrieval service | Immutable task/source policy factories, product/actor validation, unsupported-tenant denial, current app authorization before embedding, one compatible query vector, concurrent bounded source search, strict result validation, deadline/abort handling and source-keyed replay verification. Production allowlist still contains Career only. |
| Source reuse proof | Tests register a second educator fixture task for the course source and exercise both retrieval and reference verification using the same generic RPCs. The fixture does not change public task eligibility. |
| Generic indexing helper | scripts/lib/rag-index.mjs exposes indexCatalogSource; source-scoped pending pagination/store with the same dry-run, hash/model validation and uncertain-write behavior as existing bounded indexing. Existing Career CLI remains compatible through SQL wrappers. |
| Provenance recovery | Incorrect dimensions metadata now makes records pending and replay-incompatible; canonical store can repair it. Generic indexing still requires embedding-worker's verified model/dimensions. |

Authority remains layered: orchestrator/task evidence authorization at the existing signed endpoint, task/source intersection in the server service, existing base resource authorization before embedding, and database learner/current-catalog checks at search/replay. A task registration never grants private lesson/recruiter/LTE access. Runtime source filters are deliberately not accepted until typed, authorized adapters exist. No new public generic endpoint bypasses signed evidence checks.

Verification: ai-protocol build and full suite **68 passed**. Shared/Career SQL harness **15 passed** in an isolated disposable PostgreSQL database, removed afterward; includes compatibility equality, absent vectors, source-scoped pagination, current eligibility, unknown-source denial, source-only storage, function grants and dimension-provenance repair. ai-worker typecheck and full suite **400 passed / nine skipped**. SkillPassport targeted strict backend TypeScript passed. Final selected shared retrieval, Career signed HTTP/handler and indexing suites: **58 passed across six files**. These fixtures do not establish deployed bindings, live provider relevance or latency.

Release order: apply prerequisite migrations and this forward migration before deploying Pages callers of rag_search/rag_verify; release compatible protocol artifacts with those callers. Keep Career wrappers for old deployments and accepted replay. Inspect actual deployed function definitions first if an older version of the original migration was already applied. Flags remain false; application migrations, authorized indexing, coverage/relevance checks, staging and controlled deployment remain activation gates. Rollback to old callers remains supported by compatibility wrappers and unchanged vector metadata.

Still planned: additional source adapters/actor policies, public generic evidence contract negotiation, optional-source failure policies, general caches/source-change outbox, citation validation, private memory, chunk identity and broader platform/persona activation. Do not describe these as implemented by the shared role/course core.

## 16. Retrieval organization cleanup - 23 October 2026

Completed the product/domain separation locally. Career evidence composition now lives in SkillPassport functions/api/career/context/rag.ts; internal/career-rag.ts is only a compatibility re-export. The signed evidence endpoint imports the product adapter directly. Career-specific query construction, learner evidence requirements and recommendation formatting remain there.

The shared retrieval/engine.ts owns bounded request parsing, deadlines, authorization ordering, one query embedding and parallel source operations. It imports no database, product, persona or catalog entity types. Adapters provide source authority, current authorization, embedding-space validation and search implementations. retrieval/catalog.ts owns catalog-specific SQL/result handling; retrieval/skillpassport.ts owns product/tenant restrictions and the current task-source allowlist. Current catalog SQL still requires an authorized learner; cleanup does not grant educators or recruiters those resources.

Shared indexing iteration now lives in scripts/lib/document-index.mjs. Catalog document identity and model-space checks live in rag-index.mjs; career-rag-index.mjs is a thin compatibility adapter for the existing operator RPC contract. Generic retrieval/indexing errors and catalog constants use neutral names. Persisted career-rag-v1 generation identifiers and old SQL interfaces are deliberately retained for existing vectors and replay; no data relabelling or database migration is part of this cleanup.

Verification: selected Career handler, signed RAG HTTP, catalog policies, generic engine and indexing tests passed **61 tests across seven files**. After the indexing split, its three focused suites passed **nine tests**, including two new generic document-index scenarios; these counts overlap. Targeted strict backend TypeScript passed after the engine/adapter split. Non-Career lesson fixtures prove retrieval/indexing can use source-owned policies without catalog/persona assumptions. These are fixtures, not activation of lessons or another persona. No paid calls, application DB changes, flag changes or deployment performed.

## 17. RAG redundancy audit and retirement - 23 October 2026

Scope: SkillPassport RAG migrations, app imports, indexing entry points/helpers, tests and the associated V2 instructions. This is not an audit of all unrelated platform files. Deployed migration history and external callers have not been provided, so historical migrations and supported public compatibility interfaces are retained.

| Item | Decision and evidence |
|---|---|
| 20261022000005_career_rag_catalog.sql | Keep as ordered migration history. The generic migration explicitly drops its trigger and replaces its interfaces with wrappers. Removing this file breaks the verified fresh migration chain; duplicated text across historical migrations is not a duplicate active implementation. |
| 20261023090000_allow_course_embedding_entities.sql | Keep. Entity constraint expansion permits generic course vector writes; it is not supplied by the RAG function migration. |
| 20261023120000_generic_retrieval.sql | Keep. Installs the active shared implementation and backward-compatible Career wrappers. |
| Old career_rag_invalidate_vector_metadata function | Retire through new 20261023150000_retire_unused_rag_trigger.sql. The generic trigger has replaced its only known dependency. Guard requires enabled generic protection; DROP uses RESTRICT without CASCADE, so unexpected dependencies block retirement. Application execution remains pending. |
| functions/api/internal/career-rag.ts | Removed. Only its test still imported the shim; the signed endpoint already imports career/context/rag.ts. Test now uses the actual product adapter. Reference scan found no remaining source imports. |
| Career CLI/index helper and SQL wrappers | Keep. Legacy entry point and CLI legacy mode still call them; they delegate to shared implementation rather than duplicating indexing logic. They cannot be declared dead from naming alone. |
| Manual course-vector copy seed | Keep optional. A legacy-data copy utility is distinct from canonical indexing and does not certify provenance. It is not automatically executed. |
| career-rag-v1 / metadata.career_rag | Keep stored compatibility identifiers. Renaming would invalidate existing vector/replay compatibility, not remove duplicate logic. |

Updated design activation instructions and the RAG implementation inventory to describe the entire migration chain and generic RPC names; removed the obsolete instruction to apply only the original Career migration.

Verification: **17 SQL checks passed** after applying original, generic and retirement migrations in a disposable database; database removed. New checks prove retirement fails before generic cutover, the old function is absent afterward and one canonical invalidation trigger remains. Existing vector replacement, provenance, coverage, grants and replay checks still pass. **37 focused tests passed across five files** and targeted strict backend TypeScript passed. Git diff checks passed. No application database modification, paid indexing, deployment or feature-flag change was performed.

## 18. Consolidated unapplied RAG setup - 23 October 2026

The user confirmed that these RAG migrations have not been applied remotely and requested editing the existing setup instead of adding more SQL. This supersedes sections 15–17's advice to retain the local multi-file migration chain.

Single setup file: SkillPassport supabase/migrations/20261023120000_generic_retrieval.sql. It now expands chk_entity_type to role/course and directly creates the generic functions, canonical invalidation trigger and needed Career CLI adapter functions. Fresh adapter creation explicitly revokes PUBLIC/anon/authenticated execute and grants service_role; it no longer relies on grants inherited from an earlier migration. No obsolete trigger is created or dropped.

Removed local superseded files: 20261022000005_career_rag_catalog.sql, 20261023090000_allow_course_embedding_entities.sql and 20261023150000_retire_unused_rag_trigger.sql. The optional manual course-vector copy seed remains separate; its prerequisite now names the consolidated setup. Updated current design/implementation instructions and SQL harness; no executable scripts or seed prerequisites reference the deleted files.

Fresh verification: **16 SQL checks passed**, applying only the consolidated file to a disposable database starting with a role-only chk_entity_type constraint and existing source tables. Confirms course storage works after expansion, one canonical trigger exists, the obsolete trigger function is absent, shared/Career results match, all required grants are correct, and coverage/provenance/replay protections remain intact. The disposable database was removed. The former retirement-before-cutover test is obsolete because there is no retirement migration. Git diff checks passed. Application code was unchanged in this consolidation; no application DB migration, paid indexing, flag change or deployment was performed.

## 19. RAG code redundancy cleanup - 23 October 2026

Audited the selected SkillPassport RAG imports, product/source adapters, indexing helpers/entry points, environment flags and tests. The user's confirmed unapplied setup allows removing obsolete local compatibility rather than retaining a parallel Career path. This is scoped code cleanup, not a claim to have audited unrelated platform modules.

Removed scripts/index-career-rag.mjs and scripts/lib/career-rag-index.mjs; removed CLI legacy mode and CAREER_RAG_INDEX_EXECUTE handling. scripts/index-rag.mjs is the sole operator command, requires one --source=catalog.roles or catalog.courses, defaults to dry-run and still requires RAG_INDEX_EXECUTE=1 plus --execute for paid writes. Old indexing tests were merged into the generic suite with coverage preserved/expanded for conflicts, current documents, wrong model, unknown writes and substituted sources. Added command tests for source selection, no-network help/dry-run and the paid-work gate.

Removed unused Career exports of catalog model/version aliases and the catalog module's unused deadline re-export; made the catalog indexing adapter private to its source-key helper. Kept actual Career context, task eligibility, learner access, prompts and response formatting. Kept separate generic engine, catalog and SkillPassport adapter responsibilities. Authorization checks at distinct signed/task/source/database boundaries are intentional, not duplicate dead code.

Found/fixed source resume safety: a course index run now rejects a role cursor before database/embedding access. After legacy caller removal, the five career_rag_* SQL wrappers had no remaining application/operator callers. Removed them and their grants directly from the unapplied consolidated migration. The SQL verifier now calls generic RPCs only and is renamed scripts/verify-rag-sql.mjs; it explicitly checks that obsolete Career RPCs are not created. Metadata.career_rag and career-rag-v1 remain compatibility identifiers, not additional implementations. Existing frozen evidence still maps kind/id/revision to generic references in the Career adapter.

Verification: **70 tests passed across eight files** covering the Career handler, signed RAG endpoint, source/task policy, engine, document indexing, source indexing and CLI. Targeted strict backend TypeScript passed. CLI --help ran successfully without credentials or network. **15 generic SQL checks passed** in a disposable database, removed afterward. The redundant wrapper-equivalence/grant checks were replaced by generic behavior/grant checks and wrapper-absence checks. No paid provider calls, application DB changes, deployment or flag changes. Full SkillPassport app typecheck remains subject to the earlier repository-wide baseline; this scoped result does not claim a clean full-app build.

## 20. Automatic RAG and local startup audit - 23 October 2026

At the user's request removed CAREER_RAG_ENABLED configuration, environment types, forwarding and runtime checks from both worker and SkillPassport. Authorized Career recommendation intent automatically requests catalog evidence; ordinary unrelated questions do not. Source/task access checks, limits, compatible embedding/index validation and fail-closed dependency errors remain. Replay of an existing snapshot does not initiate fresh retrieval. Missing embedding binding now has explicit unit/signed-HTTP tests instead of the removed flag-off tests. No replacement generic toggle was added.

Local build/run audit: SkillPassport production npm.cmd run build passed (6540 modules; existing circular-chunk and bundle-size warnings). This is a frontend build, not proof of Pages/worker runtime or paid provider compatibility. Initial sandbox esbuild denial was resolved by an approved rerun. Worker typecheck and full suite **400 passed / nine skipped** after flag removal. Selected SkillPassport handler, signed RAG, projection and policy suites **51 passed**, with targeted strict backend TypeScript passed.

Fixed npm start wiring: workers:dev now includes ai-worker and embedding-worker; corrected ../payment-worker to the existing ../payments-worker package; assigned separate realtime/Pages inspector ports 9233/9234. Confirmed all six worker script target packages exist and the local Wrangler Pages CLI supports inspector-port. Existing worker-configured ports remain AI 9025, embedding 9004, SSO 8787, realtime 8790, payments 9003 and email 9001. No servers were started by this audit.

Read-only local configuration checks confirmed matching configured assertion/evidence secrets between Pages and AI worker, presence of Pages database credentials, AI gateway configuration and embedding provider key; no values were printed. Presence is not authentication or live-provider verification. Application migration/RPC presence, SSO credit policy/balance, current catalog coverage and authenticated browser end-to-end inference remain unverified. Removing a flag does not apply SQL or index records. No paid inference, indexing, deployment or application DB mutation was performed.

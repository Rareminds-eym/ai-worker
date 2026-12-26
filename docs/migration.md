> Documentation status (12 December 2026): historical evidence, not current setup instructions. Start with [current architecture and documentation index](README.md). Earlier routes, removed files, test totals and open incidents below reflect their recorded dates.

> Historical record: superseded by the user-approved generic core architecture. See [the 2026-12-08 audit](../../docs/plans/ai-worker-legacy-audit-2026-12-08.md). Persona methods and Worker-owned product prompt packs described below have been retired.

# Migration record — Career Chat vertical slice (v1)

Status: **implemented + locally verified**. Not staged, not activated, no callers flipped.

## Scope
- Product/method/feature: `skillpassport` / `careerTalentStrategist` / `chat` (streaming SSE).
- Internal action: `careerTalentStrategist.chat`. Out of scope: all other features (manifest-dormant), orchestrator front door, Workflows, queue consumer, pool-workers runtime tests.

## Baseline
- `skillpassport/functions/api/career/handlers/chat.ts` → `handleCareerChat(request, env, userId)`; SSE `event:`/`data:` lines shaped `{content|done, conversationId, messageId, intent}` (`src/features/counselling/api/careerApiService.ts`).
- Compatibility target: same route/response contract via a Pages adapter (not yet written — cutover slice).

## Contract
- `ai-protocol@0.1.0`: `CareerRequest` (`chat` + `resume-parse` schemas, `.strict()`), `ChatEvent` (`started/delta/clarification/unsupported/completed/failed`), `AiError` (10 codes), `AiJobState`, `UsageReport` (nulls allowed), `AiServiceContract`.
- Chat returns SSE `data:` lines carrying `ChatEvent` JSON; terminal `failed` on provider failure; exactly-once terminal accounting.

## Authority
- Pages-issued HMAC-SHA256 assertion (`v1.payload.sig`), audience `ai-api`, action must equal `careerTalentStrategist.chat`, identity must match envelope, 30s skew.
- Entitlement: `career_ai` (from `POLICY`), checked against assertion claims before spend.
- Shared secret name: `AI_SERVICE_SECRET` (dev placeholder only; production value via controlled secrets, never in repo).

## Persistence
- `ExecutionLedger` DO (executions, idempotency, outbox) + `BudgetLedger` DO (cap/reserved/spent, single-statement guards), SQLite via `[[migrations]] v1`.
- Duplicate `operationId` returns prior `executionId` with no new spend (usage is NOT re-emitted; Pages re-polls).
- Known limitation: terminal outcome recorded as state only; `getExecutionStatus` RPC arrives with the status slice.

## Policy
- Budget 4000 tokens reserved at admission, settled to metered actuals; 60s timeout; ~3s first-token SLO (dashboard, not denial).
- Model chain `openai/gpt-4o-mini` → `google/gemini-2.0-flash-001`, transient-only retries (429/5xx/timeout), no retry on 4xx logic errors.
- Dormant: `resume-parse`, `role-overview`, `keywords`, `opportunities` (manifest-disabled → `FEATURE_ACCESS_DENIED`).

## Implementation
- `ai-worker/src`: `entrypoint` (`careerTalentStrategist` only), `gateway/` (admission, dispatch, streamSession, finalizeExecution, errors, response, validate), `orchestrator/` (plan schema/validator/router prompt/index), `coordinator/` (actionRegistry, scheduler single-task, executionBudget, transitions), `integrations/llm/` (transport interface, OpenRouter adapter, retry, SSE decoder, JSON repair, fallback runner), `agents/career-talent-strategist/` (manifest, runner, prompt pack, README), `services/` (store interfaces + DO RPC impls), `state/` (both ledgers), `config/policy.ts`, `security/executionAuth.ts`.
- Decisions: zod 3.24.0 (SP Pages parity); workers-types v4 + `--legacy-peer-deps` (wrangler 4.120.1 wants v5 peer); vitest node-env (runtime DO tests deferred to pool-workers); in-memory rate limiter NOT built (durable limiter required pre-staging — open item).

## Phase 3 — hardening: queue/DLQ, durable rate limits, runtime proof, CI (2026-09-11)

Status: **implemented + locally verified. Zero behavior change, zero spend.**

- Usage pipeline: `finalizeExecution` appends to the ledger outbox and best-effort sends `{outboxId, executionId}` to `ai-usage-queue`; `observability/usageConsumer.ts` persists first-write-wins + marks delivered; poison/unknown → throw → retry → `ai-usage-dlq`. Queue send failure never fails finalization (outbox row is truth; reconciler later).
- Durable rate limiting: `state/RateLimiter.ts` DO (sliding window, prune-on-check), 60/min policy on chat, admission denies `RATE_LIMIT_EXCEEDED` pre-spend. No per-isolate limiters anywhere.
- Runtime proof (`vitest.workers.config.ts` + `cloudflareTest` plugin, real workerd + SQLite): 20-way idempotency race → exactly 1 winner; 10-way full-cap reserve race → exactly 1 winner + correct settle; 20-way rate race (limit 5) → exactly 5; usage replay dedupe + terminal read. 4/4 ✅. (Needed vitest 4.1.11 in ai-worker only — pool 0.22 requires v4 APIs; unit config untouched. Version documented in package.json.)
- CI: `.github/workflows/ci.yml` (install → typecheck → unit → runtime).
- Dev smokes: `/health` 200; valid call → typed 400 (placeholder key, no spend); duplicate op → 200 pointer. One transient 500 traced to a stale process on a reused port, not the code (clean-port rerun green).
- Verification: typecheck ✅, unit 32 ✅ (+3 goldens correctly skipped), runtime 4 ✅.
- Remaining gates: live-model goldens (authorized creds) → caller flip + dual-run → flag cutover → staging soak. Rollback = do nothing.

## Verification — slice 1 + cutover-ready additions (all local, 2026-09-11)

Status: **implemented + locally verified. No callers flipped, no flags, no staging.**

- `ai-protocol@0.2.0` (additive: `ExecutionStatus` schema only): build ✅, 9/9 tests ✅.
- Worker: `getExecutionStatus` + `cancelExecution` RPCs (assertion-gated `execution.status`/`execution.cancel` actions; terminal states returned unchanged; cancel appends unsettled-spend outbox event for the reconciler). Typecheck ✅, unit tests ✅.
- Pages (skillpassport, zero caller changes): `functions/api/ai/lib/aiBinding.ts` (typed binding, per-request accessor, extended CODE→status map incl. 403/409/504), `functions/api/ai/lib/assertion.ts` (HMAC mint mirroring worker format; structural WebCrypto typing after finding no house crypto pattern), `functions/api/ai/__tests__/aiBinding.test.ts` 5/5 ✅, `AI_SERVICE` binding in `wrangler.toml`, `--service AI_SERVICE=ai-api#AiService` in `pages:dev`, `AI_SERVICE_SECRET` documented in `.dev.vars.example`, `file:` dep installed, vitest alias added.
- Cross-compat proof: node-minted assertions (same v1 construction as Pages minter) verified by the worker live — tampered → 401, wrong entitlement → 403, valid → admitted. Pages `tsconfig.functions.json`: zero errors in new files (project has hundreds of pre-existing errors elsewhere — recorded as baseline, untouched).
- Goldens harness `tests/golden/career-chat.test.ts`: structural assertions only, double-gated (`AI_GOLDEN_LIVE=1` + key), skipped in CI. Blocked on authorized credentials.
- Earlier slice verification: `wrangler dev` smokes (`/health` 200; `/run` 401/400/401/403 paths; valid envelope + placeholder key → typed 400, zero spend; duplicate op → 200 pointer). Fixed along the way: DO classes must extend `DurableObject`; awaited table creation; 4xx never retried; no empty-text SSE events.
- NOT verified (blocked): live-model SSE content, first-token latency, goldens — require authorized OpenRouter credentials (not requested, not used). No paid calls made. No staging, no caller flips.

## Phase 4 — model parity, alignment fixes, reconciler (2026-09-11)

Status: **implemented + locally verified. Zero behavior change, zero spend.**

- Model parity: worker chat policy now matches SP `MODEL_PROFILES['chat']` exactly — `gpt-3.5-turbo → gpt-4o-mini → gemini-2.0-flash-001`, 500 output tokens, temp 0.7 (verified against `ai-config.ts:76-94`). The 4000-token budget cap stays as a new spend ceiling, not behavior. Parity inventory recorded: strengths-plan (`gpt-4o-mini`, 1024, 0.7), video (`gemini-2.0-flash-exp:free → gpt-4o-mini`, 4000/2000, 0.3), LTE eval (`gemini-2.5-flash` single) — each pinned at its slice, never unified.
- Alignment fixes: Inclusive AI Standard composed into prompts by code (`prompts/shared/inclusive.ts`, no secrets, tested); fallback-runner unit tests (advance-on-retryable/invalid, stop-on-decided, metered attempts).
- Reconciler (`services/reconciliation.ts` + `scheduled` cron `*/15`, inert until deployed): bounded redelivery sweeps (consumer dedupes, no double-charge), stuck-execution alerts only (never auto-settles spend), send-failure alerts, structured log lines. Tested: redeliver-then-quiet, stuck-alert-without-mutation, failure-alert-and-continue.
- Verification: typecheck ✅, unit tests ✅, runtime 4 ✅, dev boot + typed-error smoke ✅.
- Remaining gates unchanged (goldens → flip → staging). Rollback = do nothing.

## Phase 5 — keywords slice, implemented-not-activated (2026-09-11)

Status: **implemented + locally verified. Manifest-dormant. Zero spend.**

- Parity: prompt pack mirrors `field-keywords.ts` system/user texts verbatim (field interpolated); policy pins source values — single model `gpt-3.5-turbo` (no fallback chain, as in source), handler-overridden 500 tokens (not the profile's 300), temp 0.3. Deliberate, recorded deviations: output parsed to a typed `string[]` (adapter rejoins to the legacy comma string at cutover); 300-item abuse cap; Inclusive Standard NOT composed (would corrupt machine-only output).
- Protocol 0.3.0 (additive): `KeywordsInput/Output` + union member. Build ✅, 10/10 tests ✅.
- Worker: `runKeywords` runner, planner-validated bounded dispatch branch returning `AiResult`, registry unifies dormant gating (`FEATURE_ACCESS_DENIED` for known-but-disabled). Admission no longer hardcodes chat-only. Typecheck ✅, unit 43 ✅ (+4 goldens gated, incl. keywords structural golden).
- Live proof: dormant keywords call → 403 end-to-end, no spend. Activation path (manifest flip + goldens + Pages flip + dual-run + flag) untouched and still gated on authorized credentials.
- Fixed along the way: admission reordered to blueprint step order (parse → verify → manifest/entitlement → rate → idempotency → budget) so tampered assertions deny as UNAUTHORIZED even on dormant features; `EducatorRequest` union added to protocol with static (never dynamic) imports; TS narrowing lost inside IIFE (hoisted const locals); digit-led term preservation in parsing (`3D printing`); stale protocol `dist` rebuilt and re-verified before worker typecheck; double-space sentence-join quirk kept for source parity (tested); entrypoint return type widened for the new `AiResult` variant.

## Release
- Compatibility: additive only (new repo + new package + unused Pages adapter). Rollback: N/A (nothing live; zero caller changes).
- Remaining gates: authorized model credentials → goldens → Pages caller flip w/ dual-run diff → flag cutover → staging soak.

## Plan-order tracker (updated every completed phase; aligned to blueprint §12)

| Order | Slice | State | Evidence |
|---|---|---|---|
| 1 | Protocol + chat execution path | Implemented, unactivated | build ✅, 8/8 → now 11/11 tests ✅ |
| 2 | Status/cancel RPCs + Pages adapter (binding, minter, mapping) | Implemented, unused | typecheck ✅, worker + Pages tests ✅, cross-compat live ✅ |
| 3 | Queue/DLQ, durable rate limits, runtime atomicity, CI, reconciler | Implemented, inert | 4/4 runtime ✅, CI file (never run — nothing pushed) |
| 4 | Model parity audit + alignment fixes | Done | chat chain/tokens/temp exact; per-feature inventory recorded |
| 5 | Keywords (bounded, dormant) | Implemented, dormant | 403 live proof, goldens gated |
| 6 | Role-overview (bounded, dormant) | Implemented, dormant | 403 live proof, goldens gated |
| 7 | Resume-parse | **Decision: stays in Pages** — source is deterministic script-based parsing, no LLM call; migrating it to a model would violate the determinism rule. Revisit only if a cross-app consumer needs a shared pure implementation. |
| 8 | Opportunities | **Decision: stays in Pages** — handler verified 264 lines with zero model calls (cache RPCs → profile read → auto-embed via existing worker → dismissed filter → V2/V1 vector-match RPCs → math enrichment → cache save → popular fallback). Deterministic retrieval pipeline; worker manifest entries removed. |
| 9 | Growth-plan + program-paths (bounded, dormant) | Implemented, dormant — prompts verbatim, policies pinned (gpt-4o-mini/1024/0.7; default 4-chain/2000/0.7), runners mirror source parse/normalize (incl. per-section fallback merge against Pages-supplied rows), planner-validated dispatch, dormant 403 live proof. Reads/writes stay in Pages. |
| 10 | Analysis internals (gateway reads) | Protocol 0.9.0 (analyze I/O, `sections:get`, `stream-questions:get`, `adaptive:get`) + SP `POST /api/internal/ai/v1` (HMAC service token + per-user claim mirroring LTE gateway, 7 scoped actions, ownership checks, idempotent apply via op marker; attempt selects `learner_context`, questions select `correct_answer`, sections select `id,name,response_scale`) + worker `skillpassportClient` + 7 analysis tools + educator `analyze` dormant manifest entry. Unit-tested both sides (SP ai-gateway 8/8); live SP↔worker integration needs local Supabase + Pages boot (open gate). |
| 9 | Assessment analysis Workflow + narrative + matching (middle + college — analyze end-to-end) | Implemented, dormant | Middle: scoring + narrator + adaptive. College: scoring + stream-MCQ + adaptive + synthesis + RAG matching (retrieval → 8-dimension narration → deterministic finalize → reconcile) with `careerFit` required in output. Protocol 0.10.0 (candidates, cluster schemas, alpha 0.6). SP roles passthrough rich rows + alpha. Open gaps: display names (fallbacks kept), durable Workflow binding + job return. Typecheck ✅, unit 114 ✅, runtime 4 ✅, protocol 20 ✅, SP ai-gateway 8/8 ✅. |
| 11 | Tutor suggestions (bounded, dormant) | Implemented, dormant — prompt verbatim, parser mirrors source exactly, policy pins default 4-chain/500/0.7, planner-validated dispatch, dormant 403 proof. Reads + static fallback stay in Pages. |
| 12 | Tutor-chat learner streaming (dormant) | Implemented, dormant — phases + learner prompt verbatim, single-model policy with phase overrides, streaming dispatch with terminal settlement, dormant 403 proof. History/roles/limits/persistence + legacy SSE adapter stay in Pages. |
| 13 | Course-assessment generation `generate-course` (bounded, dormant) | Implemented, dormant — SYSTEM_PROMPT verbatim, validate/repair mirrors source exactly, policy pins default 4-chain/0.7 with scaled cap, planner-validated dispatch, dormant 403 proof. Cache reads/writes stay in Pages. |
| 14 | Career-aptitude generation `generate-aptitude` (bounded, dormant) | Implemented, dormant — prompts/categories/contexts verbatim, 2-batch + refill mirrors source exactly, policy pins default 4-chain/0.7, planner-validated dispatch, dormant 403 proof. Canonical-set logic stays in Pages. |
| 15 | Career-knowledge generation `generate-knowledge` (bounded, dormant) | Implemented, dormant — inline prompts verbatim, dynamic/static branching + refill mirrors source exactly, policy pins default 4-chain/0.7, planner-validated dispatch, dormant 403 proof. Canonical-set logic stays in Pages. |
| 16 | Adaptive bank (diagnostic/core/stability/single) | **Decision: stays in Pages** — `adaptive-bank.ts` makes zero model calls (Supabase `adaptive_question_bank` retrieval with grade/rank mapping, fallbacks, shuffle, subtag assignment); `buildSystemPrompt`/`ADAPTIVE_AI_MODELS` have no callers (dead code from the pre-bank era). Deterministic retrieval pipeline; worker manifest entries refused. |
| 17 | Streaming-aptitude variant `generate-aptitude-stream` (bounded, dormant) | Implemented, dormant — variant counts/chain/prompts verbatim, light validation mirrors source exactly, policy pins default 4-chain/0.7 with scaled cap, planner-validated dispatch, dormant 403 proof. SSE framing + canonical save stay in Pages. |
| 18 | Video-summary aggregate `summarize-video` (bounded, dormant) | Implemented, dormant — 4 prompts verbatim, summary-first + parallel orchestration with per-piece degradation mirrors source exactly, policy pins gemini-exp-free → gpt-4o-mini / 0.3, planner-validated dispatch, dormant 403 proof. Transcription/records/SRT + waitUntil stay in Pages. |
| 19 | LTE evaluation `grade-submission` (bounded proposal, dormant) | Implemented, dormant — system prompt + user-content builder + deterministic validators verbatim, single gemini-2.5-flash call with fallback/human-review routing mirrors source exactly, planner-validated dispatch, dormant 403 proof. Persistence/XP/R2 + LTE adapter split stay in LTE. |
| 20 | Educator worksheet/lesson-plan generation `generate-material` (streaming, dormant) | Implemented, dormant — 6 worksheet + 4 lesson-plan templates verbatim, single-pass + two-pass paths mirror source exactly, single-model policy with phase temp, planner-validated streaming dispatch with terminal settlement, dormant 403 proof. Gating/limits/persistence/titles + legacy SSE adapter stay in Pages. |
| 21 | Orchestrator front door `orchestrator()` (dormant) | Implemented, dormant — versioned door contract, `orchestration.assist` admission, enabled-only door catalogue, planner-validated single-task execution, routing goldens green. Multi-task synthesis deferred with its own evidence gate. |
| 22 | LTE adapter split (dormant, no caller changes) | Implemented — typed AI binding + assertion minter, job handoff module, apply-path extraction (behavior-identical, baselines green). Internal data/apply endpoints + 202/poll deferred to cutover (no v1 consumer). |
| Corr-A | Foundation corrections Batch A (live-fire defects) | Implemented + verified — provider URL, internal /v1 route + envelope, report write-ack. Each with the invariant test that would have caught it at introduction. |
| Corr-B | Foundation corrections Batch B (authz/accounting) | Implemented + verified — ownership columns + bound status/cancel/issuer/adaptive, payload-bound idempotency, honest metering, idempotent settlement. DO migration v2 included. |
| Corr-C | Foundation corrections Batch C (governance) | Implemented + verified — exact task policies, registry product scoping, RPC completion, independent CI, apply revision + structured report. Protocol 0.23.0. |
| Corr-D | Foundation corrections Batch D (durability) | Implemented + verified — Workflow bindings + classes with journaled steps, accepted-plan checkpoints, job-identity dispatch, idempotent settle. Crash-recovery + journal-size soak remain staging gates. |
| — | (none — foundation audit closed; activations + cleanup remain, all gated) | — | — |
| Act-1 | Career Chat first activation (pre-cutover freeze) | NOT READY — local freeze only, see section below | pre-cutover freeze section |
| Act-2..16 | All remaining slices frozen (keywords, role-overview, growth-plan, program-paths, analyze, tutor ×2, question-bank ×4, video, material, grade, orchestrator) | NOT READY — local freezes only | Act-2..Act-15/16 sections |
| Phase 5 | Dead pre-bank provider code removed + verified (`adaptive-constants.ts` 697→~40 lines); live removals stay gated | Removal done; caller/key/dep deletion gated | Phase 5 section |
| Phase 6 | ADR + integrations + operations docs created from implemented reality | Docs done; soak/dashboards/drills gated | Phase 6 section |
| Adapter | Executions status/cancel route + handlers + 7 tests, verified green | Implemented; first UI caller gated | Adapter completion section |
| Chat cutover | Legacy deleted, single RPC path, flag deleted; vertical proof green | LIVE; watch error/spend/save rates | Chat hard cutover section |
| Keywords cutover | Legacy deleted, manifest enabled, catalogueFor fix, binding overloads; vertical proof green | LIVE; watch error/spend rates | Keywords hard cutover section |
| Role-overview cutover | Inline endpoint flipped, draft/prompts/parser deleted, manifest enabled; vertical proof green | LIVE; watch error/spend rates | Role-overview hard cutover section |
| Personas | Growth/context/navigator trees built dormant + 13 tests, 261/261 green | Implemented; contracts/goldens/activation gated | Dormant personas section |
| — | Caller flips, dual-runs, flags, cutover, cleanup, staging | Blocked | Needs authorized credentials + cutover approvals |

**Record-keeping rule.** Every finished phase updates this file before the next phase starts: a `## Phase N` section (parity, deviations, verification, remaining gates) plus its plan-order tracker row. An in-progress phase gets its section scaffold up front and is finalized on completion.

### Assessment baseline (recorded for the Workflow slice)
- Live routing: only `middle` + `college` reach new `/api/assessment/analyze`; `highschool`/`higher_secondary`/`after10`/`after12` were reverted to legacy `/api/analyze-assessment` (comment in handler). Both implementations must be covered; delete neither on looks.
- Handler shape: resolve learner → resolve grade (body or attempt row) → allowlist 6 grades → per-grade analyzer. Attempt + ownership checks stay in Pages.
- Analyzer shape (middle-school verified, 510 lines): fetch attempt responses → batch-fetch question metadata → deterministic scoring (capability wheels, strengths, adaptive linkage) → `report-generator` narratives. Scoring math is portable to worker `domain/`; RIASEC notably absent for middle by BRD design.
- Cluster pipeline (`career-cluster-generator.ts`): RAG hybrid retrieval (50 candidates) → OpenRouter `gpt-4o-mini → gemini-2.0-flash-001`, 4000 tok, temp 0.1, select 6-9 into 3 clusters + narratives with NO LLM scoring → deterministic 6-component match scores + fit bands. Clean split: retrieval+scoring deterministic, narrative reasoning migrates.
- Cutover shape per blueprint: AnalysisWorkflow (load frozen attempt → score → narrate → validate → apply), Pages keeps attempt lifecycle + persistence + revision checks.

## Phase 6 — AnalysisWorkflow slice, implemented-not-activated (2026-09-11)

Status: **implemented + locally verified. Manifest-dormant. Zero spend.**

- Parity: `domain/middleSchoolScoring.ts` ports analyzer steps 3-5 verbatim logic (capability wheel %, /20 5-point, shared status labels, growth-map grouping, strength averages, learning-pref + reflection extraction); narrator mirrors `report-generator.ts` (same 8-output validation incl. explorer coverage check, 2 attempts, 8000/0.1); policy pins source values (`gpt-4o-mini → gemini-2.0-flash-001`, 8000 tokens, 0.1, 300s timeout, 12000 budget cap). Deliberate, recorded deviations: display names default to source fallbacks ("Learner"/"School"); sections/adaptive/aptitude inputs absent until gateway extension (scoring runs with scale-5 defaults, narration without adaptive data); durable Cloudflare Workflow binding + pending-job return arrive at activation — this class fixes step order/contracts.
- Protocol 0.7.0 (additive: exports for `AnalyzeOutput`, `AnalyzeRequest`, `MiddleSchoolReports`, `CapabilityWheelItem` already defined in 0.6.0 but unexported). Build ✅, 16/16 tests ✅ (incl. new analyze-output/educator-request coverage).
- Worker: `workflows/analysis.ts` (grade-gated middle-only, attempt-grade match check, 500-id question cap, empty-data typed failures pre-spend, proposal via `analysis:apply`), planner-validated `seniorEducator.analyze` dispatch (EDUCATOR_ELIGIBLE catalogue; `planTurn` now checks against the caller's eligible list instead of a hardcoded career agent — career paths pass V1_ELIGIBLE unchanged). Admission denies dormant analyze pre-spend (live dispatch test → `FEATURE_ACCESS_DENIED`, zero model calls).
- Fixed along the way: `planTurn` career-only agent check blocked all educator planning (dormant-masked; fixed via eligible-list param); `vitest.workers.config.ts` runtime pool failed startup on the unresolved `embedding-api` service binding (pre-existing since the binding landed; test-only stub worker, production wiring untouched) → runtime 4/4 ✅ restored; `ragContext.ts` verbatim port tripped worker `noUnusedLocals/Parameters` (underscore prefixes, logic untouched); cluster prompt defaults missing context to `{}` (source throws; worker degrades to placeholders per its ports test).
- Verification: typecheck ✅, unit 81 passed + 5 goldens gated (incl. 11 new analysis-workflow tests), runtime 4 ✅, SP `ai-gateway` 6/6 ✅ on protocol 0.7.0, `wrangler dev` boot + `/health` 200 ✅.
- Activation path untouched and still gated: gateway extension (sections/adaptive/names) + live-model goldens + Pages flip + dual-run + flag (needs authorized credentials + cutover approvals).

## Phase 7 — College analysis slice, implemented-not-activated (2026-09-11)

Status: **implemented + locally verified. Manifest-dormant. Zero spend.**

- Parity: `domain/collegeScoring.ts` ports analyzer scoring verbatim (RIASEC Likert sums + option-text fallback, counts→percentages, Holland-hexagon tie-break code, BigFive/values means, employability 0-100 + SJT 0.5-credits, section aptitude/knowledge grading, `flattenAccuracyBySubtag`, aptitude-insights builder); synthesis prompt ported verbatim (local interfaces only, `fc`-equivalent diff clean); runner pins source chain (`gpt-4o-mini → llama-3.3-70b-instruct`, 2500, 0.1, 2 validation attempts). Deliberate, recorded deviations: synthesis failures are typed (source returns null and continues — Pages owns fallback at cutover); partial synthesis applicable, missing profileNarrative/employability is not; stream-MCQ/adaptive/cluster inputs null until gateway reads land; `createLTEClient` import in source is dead (never called) — no LTE dependency ported.
- Gateway extension (additive, closes the Phase 6 sections gap for both grades): protocol 0.8.0 adds `sections:get` + college output member; SP adds `getSections` port/handler/registry + selects `learner_context`/`correct_answer`/`response_scale`; worker adds `getSections` tool; Workflow fetches section names for both branches. Stream-MCQ table read deliberately deferred (separate scoped action, recorded gap).
- Verification: typecheck ✅, unit 94 passed + 5 goldens gated (incl. 13 new college tests), runtime 4 ✅, protocol 18/18 ✅, SP `ai-gateway` 7/7 ✅ (incl. new sections test), SP functions typecheck clean for `internal/ai/**`.
- Activation path untouched and still gated: stream-MCQ/adaptive reads + live-model goldens (middle + college) + Pages flip + dual-run + flag (needs authorized credentials + cutover approvals).

## Phase 8 — Analyze gap closure (stream-MCQ + adaptive reads), implemented-not-activated (2026-09-11)

Status: **implemented + locally verified. Manifest-dormant. Zero spend.**

- Why: stream-MCQ and adaptive results are the core college/middle academic signals — without them the Phase 6/7 slices synthesize from degraded inputs and activation goldens would be weak. Small additive change, no new fronts.
- Protocol 0.9.0 (additive): `stream-questions:get` (canonical shared sets by stream+grade, no PII) + `adaptive:get` (session+results by uuid, null when resultless — fail-closed, never another session). Build ✅, 19/19 tests ✅.
- SP gateway (7 actions): `getStreamQuestionSets` + `getAdaptiveResults` port methods/handlers/registry; `adaptive:get` returns `{session, results}` nulls when missing. Tests 8/8 ✅, functions typecheck clean for `internal/ai/**`.
- Worker: `getStreamQuestionSets`/`getAdaptive` tools (versioned, validated); `scoreStreamMcq` pure port (letter→full-option resolution, difficulty buckets, topic strengths/weaknesses, recommendation); Workflow loads adaptive for both grades (middle thinking_styles grounded; malformed session ids skip fail-closed) and stream sets for college (effective knowledge = stream ?? section; insights feed synthesis). Deliberate parity notes: analyzer insight key shape passed verbatim (prompt reads `.strengths`, analyzer builds `strongTopics` — production renders 'n/a'; recorded quirk, no silent fix); display names stay on fallbacks (PII surface unchanged).
- Verification: typecheck ✅, unit 97 passed + 5 goldens gated (incl. stream-MCQ goldens, adaptive wiring, new tool tests), runtime 4 ✅, protocol 19/19 ✅, SP ai-gateway 8/8 ✅.
- Activation path untouched and still gated: live-model goldens (middle + college, now on whole inputs) + Pages flip + dual-run + flag (needs authorized credentials + cutover approvals).

## Phase 9 — College matching slice (careerFit), implemented-not-activated (2026-09-11)

Status: **implemented + locally verified. Manifest-dormant. Zero spend.**

- Why: the report page reads `careerFit` from `gemini_results` — without clusters the analyze migration cannot ship. Reuses existing infrastructure (embeddingClient, roles:search, RAG context port). Completes analyze end-to-end; only display names + durable binding remain.
- Parity: `domain/matchScoring.ts` ports the cluster-called scorers (full-code Interest Fit, Capability/Cognitive, BigFive, Knowledge, Values, Stream-Aptitude, 6-component college score — pinned golden: final 78 on the fixture); `domain/clusters.ts` ports finalize/reconcile (id/name repair, dedupe, clusters 1-2 stream filter, demand-override with the distinct 0.25/0.20/0.15/0.18/0.12/0.10 weights — NOT unified with the base scorer, fit bands by LLM order, phantom-drop + backfill reconcile); college cluster prompt ported verbatim (line-diff clean except type names, `= {}` default, strict-TS casts); runner pins source chain (gpt-4o-mini→gemini-2.0-flash-001, 4000, 0.1) and accepts `clusters` or `careerFit.clusters` (source parity); retrieval passes alpha 0.6 explicitly with matchCount 50.
- Protocol 0.10.0 (additive): `RoleCandidate` (non-strict — RPC columns flow through), `RawCluster`/`CareerCluster`/`SpecificOptions`/`CareerFit` schemas; college output member now requires `careerFit`. Build ✅, 20/20 tests ✅.
- SP: `RoleRow` gains optional rich columns (rpc passthrough, no query change) + `alpha` plumbed through handler→port→rpc (default 0.6). Tests 8/8 ✅ (alpha + rich-row passthrough asserted), functions typecheck clean for `internal/ai/**`.
- Deliberate deviations: empty retrieval is DEPENDENCY_UNAVAILABLE (retryable, never silent skip); cluster failure fails typed with NO partial apply (source deletes the stored result and 500s — worker writes nothing until full output validates); malformed candidate rows drop per-row instead of failing the run.
- Fixed along the way: my first port draft condensed the overallSummary RULES block, dropped comments and mistyped an exploreLater example — caught by line-diff vs source and corrected to verbatim.
- Verification: typecheck ✅, unit 114 passed + 5 goldens gated (incl. 16 new matching tests), runtime 4 ✅, protocol 20/20 ✅, SP ai-gateway 8/8 ✅.
- Activation path untouched and still gated: live-model goldens (narrative + clusters on whole inputs) + Pages flip + dual-run + flag (needs authorized credentials + cutover approvals).

## Phase 10 — Tutor suggestions slice, implemented-not-activated (2026-09-11)

Status: **implemented + locally verified. Manifest-dormant. Zero spend.**

- Inventory: ai-tutor splits into bounded `suggest` (170 lines, one model call — this slice), streaming `tutor-chat` (495 lines, 4 call sites, phases + course context — later slice), and deterministic feedback/progress/usage/learner-type/templates (stay in Pages permanently).
- Parity: prompt template verbatim; parser mirrors `parseQuestionsFromResponse` exactly (JSON-array first incl. empty-array short-circuit, `?`-line fallback, slice 5); policy pins source values (default 4-chain, 500 tokens, 0.7). Deliberate, recorded deviations: lesson content bounded at 8000 chars (spend guard; Pages truncates identically at cutover); <3 questions fails typed instead of defaulting (Pages owns `getDefaultQuestions` at cutover — role-overview precedent); lesson/module reads stay in Pages (no gateway extension — input carries resolved texts); entitlement key `career_ai` shared with other educator features (one-line change pre-activation if tutor gets its own key).
- Protocol 0.11.0 (additive): `TutorSuggestionsInput/Output` + educator `suggest` member. Build ✅, 21/21 tests ✅.
- Worker: `tutor-suggestions-v1` prompt pack, `runTutorSuggestions` runner, planner-validated `seniorEducator.suggest` dispatch, manifest + catalogue entries (dormant). No SP files touched.
- Verification: typecheck ✅, unit 120 passed + 5 goldens gated (incl. 6 new suggestion tests), runtime 4 ✅, protocol 21/21 ✅, SP ai-gateway 8/8 ✅.
- Activation path untouched and still gated: live-model goldens + Pages flip (reads + fallback adapter) + dual-run + flag (needs authorized credentials + cutover approvals).

## Phase 11 — Tutor-chat learner streaming, implemented-not-activated (2026-09-11)

Status: **implemented + locally verified. Manifest-dormant. Zero spend.**

- Baseline (`functions/api/ai-tutor/handlers/ai-tutor-chat.ts`, 571 lines): POST requires courseId + message; learner/educator roles with teacher-learner override; 2-use generation limit for teacher-learners; educator chat blocked 403 (generation only); phases from message count (opening 150/0.8, exploring 300/0.7, deep_dive 500/0.6); single model `GPT_4O_MINI` (no fallback chain); history tail last 6; SSE `event: token/done/error`; persistence (`tutor_conversations` append/create), title generation (60 tok), two-pass lesson-plan (800 + 2000) — all stay in Pages.
- Pure portable parts: `conversation-phases.ts` whole (boundaries, params, instructions); `course-context.ts` formatting + learner prompt + role defaulting (DB-backed `buildCourseContext` stays in Pages — resolved context crosses the wire).
- Parity: prompt pack + phases verbatim logic; runner mirrors the streaming turn (role gate → phase policy override → system + last-6 + message → ChatEvent stream); policy pins single `gpt-4o-mini`, 500-token ceiling, phase overrides within it. Deliberate, recorded deviations: worker reuses house ChatEvent framing instead of legacy token/done/error (cutover Pages adapter maps delta→token / completed→done with Pages-minted messageId + owned generationUsage / failed→error — browser contract byte-identical); educator roles → INVALID_INPUT (generation = future features; Pages 403s educator chat today); message ≤4000 and history ≤12 wire bounds (source unbound — spend guards); duplicate tutor-chat returns the career-chat-style Response pointer (no new spend, Pages re-polls).
- Scope cut: educator worksheet/lesson-plan generation, two-pass prompting, title generation → later generation slice (own features, prompts, budgets).
- Protocol 0.12.0 (additive): `TutorChatInput`/`TutorCourseContext`/history item + educator `tutor-chat` member. Build ✅, 22/22 tests ✅.
- Worker: prompt pack, streaming runner, planner-validated `dispatchTutorChat` with terminal settlement, manifest (stream:true) + catalogue + entrypoint wiring (dormant). No SP files touched.
- Verification: typecheck ✅, unit 132 passed + 5 goldens gated (incl. 12 new tutor-chat tests; streaming + duplicate paths proven via temporary manifest enablement, manifest restored dormant), runtime 4 ✅, protocol 22/22 ✅, SP ai-gateway 8/8 ✅.
- Activation path untouched and still gated: live-model goldens + Pages flip (context reads, persistence, legacy SSE adapter) + dual-run + flag (needs authorized credentials + cutover approvals).

## Phase 13 — Course-assessment generation slice (`generate-course`), implemented-not-activated (2026-09-11)

Status: **implemented + locally verified. Manifest-dormant. Zero spend.**

- Inventory: question-generation splits into `generate-course` (199-line `course-assessment.ts`, one model call, `SYSTEM_PROMPT` — this slice), career aptitude/knowledge (600+ lines each, batched + canonical-set RPCs — later slices), adaptive bank (diagnostic/core/stability/single — later slices), `validation.ts` shared utils (mirrored per-slice, not moved), `adaptive.ts` (deprecated re-export, untouched). First QuestionBankWorkflow slice; durable bank mode stays disabled per blueprint (bounded result only, no queueing).
- Parity: `SYSTEM_PROMPT` template verbatim (line-diff clean); assembly mirrors `generateAssessment` exactly (course/level/count interpolation, system message with EXACTLY-count requirement); validation filter mirrors post-processing exactly (long image-keyword list, dup/empty options); repair mirrors exactly (sequential numeric IDs, `correct_answer` fallback to first option, `estimated_time` defaults easy 50/medium 80/hard 110, option shuffle preserving the answer). Policy pins source values (default 4-chain, temp 0.7, scaled cap `max(1200, count*180)` applied per-request within the 9000 worst-case ceiling). Deliberate, recorded deviations: `{A,B,C,D}`-form options normalized to the `string[4]` output contract (source keeps both shapes); short generations fail typed instead of the source's refill-batch/retry-then-throw (Pages owns the `generated_external_assessment` cache read + retry at cutover — suggest precedent, never padded); `questionCount` bounded 1-50 wire-side (source unbound — spend guard); the `cached` response flag stays in Pages (it owns the cache read); shuffle uses injectable `rand` so tests stay deterministic.
- Protocol 0.13.0 (additive): `CourseQuestionsInput`/`CourseQuestion`/`CourseQuestionsOutput` + educator `generate-course` member. Build ✅, 23/23 tests ✅.
- Worker: `course-questions-v1` prompt pack, `runCourseQuestions` runner (pure `filterCourseQuestions`/`repairCourseQuestions` exported for tests), planner-validated `seniorEducator.generate-course` dispatch (`questions.generate-course` action, `generate-course` manifest + catalogue + entrypoint wiring, dormant). No SP files touched.
- Fixed along the way: dispatch cast used an inline optional-`questionCount` type that mismatched the zod-defaulted required field (cast to `CourseQuestionsInput` instead).
- Verification: typecheck ✅, unit 141 passed + 5 goldens gated (incl. 9 new course-questions tests), runtime 4 ✅, protocol 23/23 ✅, SP ai-gateway 8/8 ✅.
- Activation path untouched and still gated: live-model goldens + Pages flip (cache reads/writes, response adapter) + dual-run + flag (needs authorized credentials + cutover approvals).

## Phase 14 — Career-aptitude generation slice (`generate-aptitude`), implemented-not-activated (2026-09-11)

Status: **implemented + locally verified. Manifest-dormant. Zero spend.**

- Baseline (`functions/api/question-generation/handlers/career-aptitude.ts`, 623 lines): canonical-set pre-check → after10 school-subject vs stream category tables (50 fixed) → stream-id context resolution → 2 model batches (cap `batchTotal*150+500`) → validation (exact + 0.95-similarity dedupe, refined image list, options checks, explanation-number auto-correct) → proportional refill with 50% buffer → UUID/metadata stamping → `get_or_create_shared_questions` RPC. Second QuestionBankWorkflow slice; durable bank mode stays disabled (bounded result only, no queueing).
- Parity: `APTITUDE_PROMPT` + `SCHOOL_SUBJECT_PROMPT` templates verbatim; category tables + `STREAM_CONTEXTS` (28 entries) + `includes()`-chain resolution verbatim, including two source quirks kept identical — `mbbs`/`medical` resolves to `management`, the `STREAM_CONTEXTS.general` fallback key does not exist (degrades via optional chaining), and the after10 prompt keeps its literal `{{STREAM_NAME}}` (handler never interpolates it there); 2-batch split logic verbatim (25/25: verbal 8 + numerical 17 / numerical 3 + abstract 9 + spatial 8 + clerical 5); Levenshtein/similarity + refined image list + auto-correct verbatim; refill distribution + lighter refill validation verbatim. Policy pins source values (default 4-chain, temp 0.7, per-batch scaled caps within the 24000-token ceiling covering two batches plus a full-shortage refill). Deliberate, recorded deviations: `{A,B,C,D}`-form options normalized to the `string[4]` output contract with letters resolved to values (source keeps both shapes); refill additionally enforces answer-in-options so every kept question satisfies the output contract (source's refill does not); sequential numeric IDs (Pages stamps UUIDs + metadata at cutover); no invented `estimated_time` defaults (aptitude source sets none — schema default 0 applies); `questionCount` is fixed at 50 server-side (the handler's `questionsPerCategory` param is effectively unused).
- Scope cut: canonical-set SELECT, `get_or_create_shared_questions` RPC, UUID stamping, learner/attempt linkage → all stay in Pages. `career-knowledge.ts` (609 lines, same shape, `KNOWLEDGE_PROMPT` + forced 20) → later `generate-knowledge` slice. `validation.ts` shared utils mirrored per-slice, not moved.
- Protocol 0.14.0 (additive): `AptitudeQuestionsInput`/`AptitudeQuestion`/`AptitudeQuestionsOutput` + educator `generate-aptitude` member. Build ✅, 24/24 tests ✅.
- Worker: `aptitude-questions-v1` prompt pack (pure `resolveStreamContext`/`splitBatches`/`buildAptitudeBatchMessages` exported for tests), `runAptitudeQuestions` runner (pure `levenshteinDistance`/`calculateSimilarity`/`filterAptitudeQuestions`/`filterRefillQuestions`/`finalizeAptitudeQuestions` exported for tests), planner-validated `seniorEducator.generate-aptitude` dispatch (`questions.generate-aptitude` action, `generate-aptitude` manifest + catalogue + entrypoint wiring, dormant). No SP files touched.
- Fixed along the way: `completeJson` helper typed its messages narrower than `ChatMessage` (widened); my auto-correct test used `= $16` which the source regex (`=\s*(\d...)`) cannot match through the `$` — corrected the test to `= 16` (source behavior, not a code bug).
- Verification: typecheck ✅, unit 154 passed + 5 goldens gated (incl. 13 new aptitude-questions tests: quirks locked, batch split, refill path, short-after-refill failure), runtime 4 ✅, protocol 24/24 ✅, SP ai-gateway 8/8 ✅.
- Activation path untouched and still gated: live-model goldens + Pages flip (canonical reads/writes, response adapter) + dual-run + flag (needs authorized credentials + cutover approvals).

## Phase 15 — Career-knowledge generation slice (`generate-knowledge`), implemented-not-activated (2026-09-11)

Status: **implemented + locally verified. Manifest-dormant. Zero spend.**

- Baseline (`functions/api/question-generation/handlers/career-knowledge.ts`, 609 lines): requested count forced to 20 (`STREAM_KNOWLEDGE_QUESTION_COUNT`) → canonical pre-check → dynamic-topics branch (`isCollegeLearner || gradeLevel==='higher_secondary'`) with single 20-question batch vs static branch with two 10-question batches (cap `batchTotal*150+500`) → same comprehensive validation as aptitude (exact + 0.95-similarity dedupe, refined image list, options checks, explanation-number auto-correct) → single generic refill with 50% buffer → short-throw/trim → UUID stamping → `get_or_create_shared_questions` RPC (`question_type: 'knowledge'`). Third QuestionBankWorkflow slice; durable bank mode stays disabled (bounded result only, no queueing).
- Parity: inline dynamic/static/refill prompts verbatim (the exported `KNOWLEDGE_PROMPT` in `prompts.ts` is unused by the handler and not ported); single-vs-double batching verbatim; college-only market-relevance block verbatim (computed `getFullYear()` at runtime, like the source — prompt text changes yearly by design); validation + auto-correct + refill semantics reused from the aptitude slice's identical source logic (shared helpers, no duplication). Policy pins source values (default 4-chain, temp 0.7, per-batch scaled caps within the 12000-token ceiling). Deliberate, recorded deviations: `topics` selects the prompt branch but is never interpolated into either prompt (source logs it only — quirk locked by test, including `topics: []` taking the static branch via JS truthiness); no `questionCount` on the wire (forced 20 server-side); `{A,B,C,D}`-form normalized with letters resolved to values; refill enforces answer-in-options (source's refill does not); sequential numeric IDs (Pages stamps UUIDs + metadata at cutover).
- Scope cut: canonical-set SELECT, `get_or_create_shared_questions` RPC, UUID stamping, learner/attempt linkage → all stay in Pages. Remaining question-generation surface: `adaptive-bank.ts` (diagnostic/core/stability/single → `generate-adaptive`/`generate-stability`/`generate-single`), `streaming.ts`, `adaptive-utils.ts` → later slices.
- Protocol 0.15.0 (additive): `KnowledgeQuestionsInput`/`KnowledgeQuestionsOutput` (items reuse `AptitudeQuestion`) + educator `generate-knowledge` member. Build ✅, 25/25 tests ✅.
- Worker: `knowledge-questions-v1` prompt pack (pure `usesDynamicTopics`/`knowledgeBatchPlan`/`buildKnowledgeBatchMessages`/`buildKnowledgeRefillMessages`, injectable year for deterministic tests), `runKnowledgeQuestions` runner (reuses aptitude filter/refill/finalize helpers), planner-validated `seniorEducator.generate-knowledge` dispatch (`questions.generate-knowledge` action, `generate-knowledge` manifest + catalogue + entrypoint wiring, dormant). No SP files touched.
- Fixed along the way: a wrong `../src/agents/...` import I typed in `dispatchEducator.ts` (corrected to `../agents/...` before verification) plus its duplicate import line.
- Verification: typecheck ✅, unit 163 passed + 5 goldens gated (incl. 9 new knowledge-questions tests: branch plan, market-block year/college-only, topics quirk, single + double batch paths, refill, short-fail), runtime 4 ✅, protocol 25/25 ✅, SP ai-gateway 8/8 ✅.
- Activation path untouched and still gated: live-model goldens + Pages flip (canonical reads/writes, response adapter) + dual-run + flag (needs authorized credentials + cutover approvals).

## Phase 16 — Streaming-aptitude variant slice (`generate-aptitude-stream`), implemented-not-activated (2026-09-11)

Status: **implemented + locally verified. Manifest-dormant. Zero spend.**

- Baseline (`functions/api/question-generation/handlers/streaming.ts`, 385 lines): stream validation + grade reconciliation → variant category tables (clerical-heavy 8/8/8/6/20) → variant context chain → 2 model batches → light validation (exact dedupe, long image list, uniqueness + non-empty only) → per-question UUID stamping + SSE `progress`/`question`/`complete` events → canonical RPC with `is_new === false` warning → `complete` event. No refill. Fourth QuestionBankWorkflow slice; durable bank mode stays disabled (bounded result only, no queueing).
- Why a separate feature: this producer writes the same canonical artifact (`question_type: 'aptitude'`) with different counts, a different context chain and lighter validation than `generate-aptitude` — separate flags/rollback per producer, one feature per handler (established pattern).
- Parity: variant category table + variant context chain verbatim, including chain quirks kept identical — science pcm/pcb/pcmb/pcms branches resolve first, `mbbs`/`medical` maps to `medical` (differs from the non-streaming chain's `management`), no economics/psychology branches, same missing-`general`-key fallback; short system prompts verbatim; `{{STREAM_NAME}}` never interpolated on this path (locked by test); per-batch fresh validation state (cross-batch duplicates not filtered — locked by test); long image list verbatim. Policy pins source values (default 4-chain, temp 0.7). Deliberate, recorded deviations: bounded (non-SSE) output — SSE framing stays in Pages at cutover (worker returns the validated set, Pages frames progress/question/complete/warning); per-batch token cap `batchTotal*150+500` although the source passes no `maxTokens` (default 500, which truncates batch generations — recorded source defect, worker uses the scaled cap shared by every other generation slice); over-generations trimmed to 50 and output options enforced to 2-4 non-empty strings (source has no shape check — worker enforces the shared output contract, violations fail typed); sequential numeric IDs + no per-question metadata (Pages stamps UUIDs at cutover).
- Scope cut: stream validation, grade reconciliation, UUID stamping, SSE framing, canonical RPC + race warning → all stay in Pages. Adaptive-bank decision recorded in tracker row 16 (no worker code — deterministic bank retrieval).
- Protocol 0.16.0 (additive): `StreamingAptitudeInput`/`StreamingAptitudeOutput` (items reuse `AptitudeQuestion`) + educator `generate-aptitude-stream` member. Build ✅, 26/26 tests ✅.
- Worker: `streaming-aptitude-v1` prompt pack (reuses shared templates/school table/contexts/split from the aptitude pack; pure `resolveStreamingContext`/`buildStreamingBatchMessages` exported for tests), `runStreamingAptitude` runner (pure `filterStreamingQuestions` exported for tests), planner-validated `seniorEducator.generate-aptitude-stream` dispatch (`questions.generate-aptitude-stream` action, manifest + catalogue + entrypoint wiring, dormant). No SP files touched.
- Fixed along the way: misplaced protocol exports (assessment schemas briefly in the internal block — corrected before build); my chain test used `pcmbatch` (no contiguous `pcb`) — corrected to `pcm-pcb-combo` (test bug, not code).
- Verification: typecheck ✅, unit 173 passed + 5 goldens gated (incl. 10 new streaming-aptitude tests: variant counts/split, chain quirks, light-validation locks, 50-question run, short-fail), runtime 4 ✅, protocol 26/26 ✅, SP ai-gateway 8/8 ✅.
- Activation path untouched and still gated: live-model goldens + Pages flip (stream validation, SSE adapter, canonical save) + dual-run + flag (needs authorized credentials + cutover approvals).

## Phase 17 — Video-summary aggregate slice (`summarize-video`), implemented-not-activated (2026-09-11)

Status: **implemented + locally verified. Manifest-dormant. Zero spend.**

- Baseline (`functions/api/course/handlers/ai-video-summarizer.ts` 242 lines + `utils/video-processing.ts` 171 lines + `types/video.ts`): 202/cached-gate → processing record → `waitUntil` background: Deepgram/Groq transcription → summary call (4000/0.3) → quotes + quiz + flashcards in parallel (2000/3000/3000, quiz/flashcards flaggable with per-call `.catch → []`) → SRT/VTT → DB update → poll. Four model calls, all `gemini-2.0-flash-exp:free → gpt-4o-mini`. The reviewed `summarize-video` aggregate contract from blueprint §6.
- Parity: all four system prompts verbatim; message-assembly bounds verbatim (transcript ≤15000 + `[truncated]` marker, first 50 segments as `[m:ss]`, first 100 as `[Ns]`, quiz/flashcard transcript ≤5000); orchestration verbatim (summary first since quiz/flashcards consume it, then quotes/quiz/flashcards in parallel); per-piece degradation verbatim (each generator catches its own errors to empty fallbacks — the runner never throws). Policy pins source values (chain, per-call caps, 0.3). Deliberate, recorded deviations: items failing per-item schema validation are dropped while valid siblings are kept (source keeps `parsed.x || []` whole-or-nothing — tightened within degradation semantics, never a typed failure); wire bounds transcript ≤20000 + segments ≤128 (source slices defensively — spend guards, Pages truncates identically at cutover); Pages projects its richer `TranscriptSegment` (start/end/text/speaker) to the `{start, text}` wire shape.
- Scope cut: auth, `video_summaries` cache/processing records, transcription, SRT/VTT, `waitUntil` orchestration, DB writes, 202/cached responses, sentiment/speakers/duration passthrough → all stay in Pages.
- Protocol 0.17.0 (additive): `SummarizeVideoInput`/`VideoSegment`/`VideoChapter`/`NotableQuote`/`VideoQuizQuestion`/`VideoFlashcard`/`SummarizeVideoOutput` + educator `summarize-video` member. Build ✅, 27/27 tests ✅.
- Worker: `video-summary-v1` prompt pack (pure builders + timestamp formatters exported for tests), `runSummarizeVideo` runner, planner-validated `seniorEducator.summarize-video` dispatch (manifest + catalogue + entrypoint wiring, dormant). No SP files touched.
- Fixed along the way: my tests omitted the quiz/flashcard flags (runner saw `undefined` → skipped both, 2 calls not 4) — test bug, corrected to parsed-shape input with explicit flags (production dispatch always schema-parses first, so flags are always present).
- Verification: typecheck ✅, unit 183 passed + 5 goldens gated (incl. 10 new summarize-video tests: timestamp formats, truncation/segment caps, orchestration call count, flag skips, partial + total degradation), runtime 4 ✅, protocol 27/27 ✅, SP ai-gateway 8/8 ✅.
- Activation path untouched and still gated: live-model goldens + Pages flip (transcription, records, response adapter) + dual-run + flag (needs authorized credentials + cutover approvals).

## Phase 18 — LTE evaluation slice (`grade-submission`), implemented-not-activated (2026-09-11)

Status: **implemented + locally verified. Manifest-dormant. Zero spend. First cross-app (LTE) surface.**

- Baseline (`lte/functions/lib/artifact-evaluator/artifact-evaluator.ts` 826 lines + `response-schema.ts` + `types.ts`): assessability gate → `generateUnassessableResult` (no spend) → single `gemini-2.5-flash` call (temp 0.2, 4096 tokens, `response_format: json_object`) → strict 5-row parse → verbatim evidence verification → deterministic tone/score/decision → XP math → validated proposal; any failure → `generateFallbackEvaluation` (P0-1: never passes, never awards XP). `processAndSaveArtifactEvaluation` (4 DB writes + XP award + eventType) is the apply path.
- Parity: `SYSTEM_PROMPT` + `buildEvaluationUserContent` (truncate markers, 20k/15k/50k-overhead snippet budgets, 150k hard-cap rebuild) + all deterministic validators (`normalizeForEvidenceMatching`, banned set, `validateRubricEvidence` incl. template-only rejection, `deriveTone`, `recomputeOverallScore`, `enforceValidatedDecision` spec order, `calculateArtifactXp`, eventType mapping, feedback-override texts) verbatim; policy pins source values (single model, 0.2, 4096). First slice whose prompt pack lives under `prompts/lte/` (blueprint product split). Deliberate, recorded deviations: no `response_format: json_object` (worker transport has no such knob — the prompt already demands raw JSON; fence-strip + strict parse is the backstop); raw prompt/response content excluded from the wire telemetry by construction (P1-3); `evaluationContext` typed as an opaque record (serialized verbatim, never trusted); telemetry `timestamp` omitted from the wire (worker logs carry time); 48k token ceiling + 15/min rate reflect the ~150k-char prompt budget (heaviest call in the catalog); v1 returns a bounded evaluation proposal, not a queued job — LTE is synchronous today (`queries.ts` awaits inline), so no API change is needed to preserve the contract; the 202/poll + `ArtifactEvaluationWorkflow` mapping is a cutover change with its own review.
- Scope cut: `processAndSaveArtifactEvaluation`, extraction (extractor/file-guard), R2, metrics/drift, submission lifecycle/queries, polling endpoint → all stay in LTE. Cutover still requires the LTE-side split per blueprint §7 (`evaluationJobs`, `applyEvaluation` with revision/idempotency/XP atomicity, `data`/`apply-evaluation` endpoints, 202/polling, duplicate-recovery via reconciliation) — recorded as the LTE adapter slice, not this worker slice.
- Cross-app wiring: `resolveAction` now admits `lte` product **only** for `seniorEducator.grade-submission` (narrow allowlist, everything else still denied — locked by test); `featureKey: artifact_evaluation` is the LTE-owned assertion entitlement LTE mints at cutover (its gateway is pass-through until then).
- Protocol 0.18.0 (additive, new `artifactEvaluation.ts` module per blueprint layout): `GradeSubmissionInput` (wire caps mirror prompt-build caps) / `RubricRow` / `GradeSubmissionOutput` (P1-3-clean telemetry) + educator `grade-submission` member. Build ✅, 28/28 tests ✅.
- Worker: LTE prompt pack, `runGradeSubmission` runner (pure gate/fallback/validators exported for tests), planner-validated dispatch (manifest + catalogue + entrypoint wiring, dormant). No LTE files touched (baseline suites re-run green: 90 passed).
- Verification: typecheck ✅, unit 197 passed + 5 goldens gated (incl. 14 new grade-submission tests: helpers, gates, P0-1, prompt bounds, pass/override/fallback paths, LTE allowlist + denial), runtime 4 ✅, protocol 28/28 ✅, LTE evaluator baselines 90/90 ✅.
- Activation path untouched and still gated: live-model goldens (LTE rubric fixtures) + LTE adapter slice + Pages flip + dual-run + flag (needs authorized credentials + cutover approvals).

## Phase 19 — Educator worksheet/lesson-plan generation (`generate-material`), implemented-not-activated (2026-09-12)

Status: **implemented + locally verified. Manifest-dormant. Zero spend.**

- Baseline (`functions/api/ai-tutor/handlers/ai-tutor-chat.ts` educator path, 571 lines + `utils/worksheet-templates.ts` + `utils/lesson-plan-templates.ts` + `types/worksheet.ts` + `types/lesson-plan.ts`): educator-only gate (403s otherwise) → 2-use generation limit → system prompt via template builders (lesson-plan precedence when both configs present) → single-pass streamed generation (gpt-4o-mini, 2000-token educator override, phase temperature) or two-pass lesson-plan path (silent 800-token outline as a user-only message, then streamed 2000-token final grounded on the outline as a user-only message) → persistence + title generation (60 tok/0.5, 5s timeout, message-slice fallback). Pure-DB `handlers/actions.ts` untouched (no AI). This closes the educator cut-out left by Phases 10-11.
- Parity: all 6 worksheet builders + dispatcher + difficulty instructions verbatim; all 4 lesson-plan builders + thinking/format sections + outline/from-outline prompts + dispatcher with duration/title validation verbatim; system-prompt selection precedence (lesson-plan first) verbatim; user-only (system-less) two-pass messages verbatim; phase temperature from the full persisted message count (`existingMessages.length`) via a `messageCount` wire field. Policy pins source values (single `gpt-4o-mini`, 2000/800 caps, phase temp single-pass, fixed 0.7 both two-pass calls). Deliberate, recorded deviations: streaming dispatch reuses house ChatEvent framing with terminal settlement (tutor-chat precedent — Pages adapts delta→token with its own messageIds at cutover); title generation stays in Pages with persistence (learner-slice precedent); duration upper-bounded at 240 and questionCount at 50 wire-side (source unbound — spend guards); `messageCount` carried on the wire because only the history tail crosses (worker keeps last 6 like the learner slice).
- Scope cut: educator role gating + 403s, 2-use limit checks/increments, `tutor_conversations` persistence, title generation, SSE framing → all stay in Pages.
- Protocol 0.19.0 (additive): `WorksheetConfig`/`WorksheetTemplate` + `LessonPlanConfig`/`LessonPlanTemplate` + `EducatorMaterialInput` (refined: at least one config required) + educator `generate-material` member. Build ✅, 29/29 tests ✅.
- Worker: worksheet + lesson-plan prompt packs (context formatting reused from the tutor-chat pack — same `formatCourseContextForPrompt`), `runEducatorMaterialTurn` streaming runner (role gate, phase temp, single/two-pass paths), planner-validated `dispatchEducatorMaterial` with terminal settlement + duplicate `Response` pointer, manifest (`stream:true`) + catalogue + entrypoint wiring (dormant). No SP files touched.
- Verification: typecheck ✅, unit 211 passed + 5 goldens gated (incl. 14 new educator-material tests: 6 worksheet + 4 lesson-plan templates, validation throws, precedence, role gate, phase temp, two-pass grounding + outline-failure path, dormant/duplicate/streaming dispatch), runtime 4 ✅, protocol 29/29 ✅, SP ai-gateway 8/8 ✅.
- Activation path untouched and still gated: live-model goldens + Pages flip (gating, limits, persistence, titles, legacy SSE adapter) + dual-run + flag (needs authorized credentials + cutover approvals).

## Phase 20 — Orchestrator front door (`orchestrator()`), implemented-not-activated (2026-09-12)

Status: **implemented + locally verified. Manifest-dormant. Zero spend. Last blueprint build phase.**

- Contract (blueprint §3.1): `OrchestratorRequest` (envelope + message/conversationId) → versioned SSE door events (`started/delta/clarification/unsupported/completed[answered|clarify|unsupported]/failed`) — a separate contract from persona chat streams, never a queued job. New `orchestration.ts` protocol module per blueprint layout; `rpc.ts` `orchestrator()` signature typed.
- Admission: scoped `orchestration.assist` assertion (audience/action/identity checks) → per-product mapping (`skillpassport: career_ai`, `lte: artifact_evaluation` — pre-cutover decisions needing product review) → entitlement → rate → door switch (dormant denial pre-spend) → idempotency (duplicate → JSON pointer, no new spend) → 48k budget reserve. Unknown products denied.
- Catalogue: door-executable tasks only (inputs fully plannable from the message — v1: career `chat` + `keywords`), enabled-filtered, product-filtered (LTE has no v1-executable task → empty catalogue → `unsupported` with zero model spend, no planning call). Committed state check: career `chat` is the one enabled feature, so the SP catalogue advertises exactly `[chat]` (locked by test).
- Execution: plan over the door catalogue (cheap deterministic planning policy: gpt-4o-mini → gemini-flash, 1000 tokens, 0.3) → `validatePlan` (denials stay denials) → single task via the new `invokeAgent` primitive (planner-proposed input re-validated against the feature schema before any runner sees it) → bounded tasks stream as one JSON delta, streaming tasks forward with door re-framing (single specialist forward, no reparaphrase). Clarify/unsupported plans map to their events; plan validation failures (dormant/wrong-persona/invented agents) become terminal `failed` with the denial code — never fabricated answers; multi-task plans fail on the hop budget (`BUDGET_EXCEEDED`, never partial composites). All paths settle terminal usage exactly once, including the zero-spend unsupported path.
- Deliberate, recorded scope cuts: multi-specialist synthesis deferred (needs its own synthesis prompt, goldens, attribution evidence, activation review); no new executors beyond chat/keywords (each future executor lands with its feature slice + door-catalogue test); per-task spend attribution on dashboards is a cutover concern (meter records planning + task attempts under one execution today); no Pages adapter yet (no caller until activation).
- Protocol 0.20.0 (additive): `OrchestratorInput`/`OrchestratorEvent`/`OrchestratorRequest` + typed `orchestrator()` RPC. Build ✅, 30/30 tests ✅.
- Worker: door manifest (master switch) + `config/features.ts` product mapping + planning policy + catalogue/invokeAgent/admission/dispatch/entrypoint wiring (dormant); `toSseResponse` generalized to frame both contracts (shapes stay owned by ai-protocol). No app files touched.
- Fixed along the way: my tests assumed a fully dormant catalogue — the committed career `chat` entry is enabled, so the SP catalogue advertises `[chat]` (tests corrected to committed state + temporary-disable cases; no code change); my first multi-task test expected an `unsupported` outcome but maxHops 1 denies with `BUDGET_EXCEEDED` first (test corrected — the denial is the honest behavior).
- Verification: typecheck ✅, unit 223 passed + 5 goldens gated (incl. 12 new front-door tests: static policy, catalogue filtering, dormant/unknown-product/action admission, empty-catalogue zero-spend, clarify/unsupported mapping, denial + invented-agent fail-closed, hop-budget multi-task, chat forward + keywords delta with settlement, duplicate pointer, invoker boundaries), runtime 4 ✅, protocol 30/30 ✅, SP ai-gateway 8/8 ✅.
- Activation path (the full §3.1 gate, still blocked): explicit per-product admission mapping review + read-only effect scope confirmation + front-door Pages adapters + routing goldens on live models (ambiguous/deny/mixed) + pinned-catalogue recovery tests + cumulative planning-budget dashboard attribution + live-model goldens + dual-run + flag (needs authorized credentials + cutover approvals).

## Phase 21 — LTE adapter split (dormant, no caller changes) (2026-09-12)
Status: **implemented + locally verified. No callers flipped. Zero spend.**

- `functions/lib/ai/binding.ts` + `assertion.ts`: typed `AI_SERVICE` accessor, CODE→HTTP mapping and `v1` HMAC minter mirroring the SkillPassport adapter exactly (LTE issuer/product). 5 tests ✅.
- `functions/services/artifacts/evaluationJobs.ts`: stable per-submission operation identity (`lte-eval-<id>`), scoped `seniorEducator.grade-submission` assertion minting, typed worker call with failure normalization (worker errors pass through with code; transport throws + unexpected streams normalize; missing wiring throws, never an evaluation outcome). 6 tests ✅.
- `functions/services/artifacts/applyEvaluation.ts`: the apply half of `processAndSaveArtifactEvaluation` extracted behind a normalized `EvaluationProposal` (P1-3-safe telemetry, revision guard). `processAndSaveArtifactEvaluation` is now evaluate → propose → apply; the 3 query policies are exported (additive) for the new module — a benign ESM cycle (function-level use only). Refactor proven behavior-identical by the untouched baselines (see verification). New: opt-in `expectedAttemptNo` stale-completion guard (unused by the inline path — zero new reads), idempotent re-apply via the existing flow upsert, worker-proposal notes (cutover adapter stamps telemetry `timestamp`; proposal carries no raw content by construction).
- Config (inert): `AI_SERVICE → ai-api#AiService` in wrangler local/production/preview (mirrors SP), `AI_SERVICE_SECRET` in `.dev.vars.example`, `file:` dep on ai-protocol in `package.json`. Install caveat: `npm install` fails here (GitHub Packages 401, no token on this machine) — the dep resolved from a vendored 0.20.0 copy under `node_modules` for local verification; cutover runs a real install with credentials. `package-lock.json` untouched.
- Deliberate, recorded deferrals: `internal/ai` data + apply-evaluation endpoints (no v1 consumer — the worker's bounded proposal needs no tools and emits no Workflow callbacks); 202/poll + duplicate-recovery-via-reconciliation (cutover API change with its own review); caller flips (gated).
- Verification: 19 new LTE tests ✅ (binding 3, assertion 2, jobs 6, apply 8) + untouched baselines green ✅ (process-and-save 8, response-validation 59, evaluator 31 — 98 total, proving the extraction changed nothing) + `validate-service-binding` ✅ + `validate-file-lengths` ✅. No worker/protocol changes this phase.
- Remaining cutover for grade-submission: real `npm install` (creds) → live-model goldens (LTE rubric fixtures) → internal endpoints (if tools needed) → queries.ts flip + dual-run → 202/poll review → flag → staging soak.

## Corrective Batch A — live-fire foundation defects (2026-09-12)

Status: **implemented + verified. Zero behavior change to dormant surfaces.**

An external audit of the full blueprint + worker + protocol + adapters found 10 issues; all 10 verified against the code before fixing. Batch A covers the three defects that would fail on first live contact. Each fix ships with the invariant test that would have caught it at introduction (new rule: no phase stamps `verified` without testing the mechanism it added).

- **A1 provider URL doubling.** `OPENROUTER_API_URL` held the full `.../v1/chat/completions` path while the adapter appends `/chat/completions` — every live model call would 404. Fixed to the `.../v1` base (`ai-worker/src/config/policy.ts`). Invariant: `llm.test.ts` now asserts the exact posted URL via a capturing fetch stub.
- **A2 internal route + envelope disagreement.** The worker client posts to `/api/internal/ai/v1`, but only `index.ts` existed (serves `/api/internal/ai`); and the strict `InternalResultSchema` rejected the real `{ok, requestId, data}` envelope, so the first real tool call would fail closed. Fixed with canonical `functions/api/internal/ai/v1.ts` (same handler, both routes agree by construction) + `requestId` accepted in the schema (protocol 0.21.0). Invariants: worker mocks now use the real envelope shape + an explicit legacy-shape rejection test; SP route test proves `v1.ts` delegates to the shared handler.
- **A3 report write-ack.** `mergeReport` ignored Supabase write errors and returned success receipts. Update/insert failures now throw (surfacing as 500, never a success receipt). Invariants: failing-update, failing-insert and success-path tests against a fake client.
- Verification: worker unit 225 ✅ + typecheck ✅ + runtime 4 ✅, protocol 0.21.0 30/30 ✅, SP ai-gateway 12/12 ✅. Zero spend, no caller changes.
- Explicitly deferred (Batches B-D, before any activation): ownership/idempotency columns + DO migration; usage metering in `finally` + settle-against-cap + `executionBudget.ts` wiring; single-statement terminal/outbox + awaited settlement + cancel-wins; exact task policies + registry product scoping + RPC/CI completion; durable Workflow bindings + job contracts; apply-payload revision/score revalidation.

## Corrective Batch B — authorization, identity and accounting (2026-09-12)

Status: **implemented + verified. DO migration v2 ships in this change.**

- **Ownership binding.** `executions` gains `user_id/product/action` and `idempotency` gains `actor/action/payload_hash` (PRAGMA-guarded `ALTER`s — reruns and code updates are safe; proven against real workerd in the runtime suite). Stored at admission; `getStatus`/`cancelExecution` take the assertion owner and deny cross-owner access with `UNAUTHORIZED` (unknown ids still deny as `INVALID_INPUT`, no oracle change). Entrypoint threads claims through. Issuer allowlist enforced on all three admission paths (`issuer === product ∈ {skillpassport, lte}` — matches both minters).
- **Adaptive linkage.** `adaptive:get` now requires `attemptId` (protocol 0.22.0, breaking-by-design pre-activation): the handler loads the owned attempt and verifies its linked session id, returning nulls on any mismatch — no existence oracle, never another session. Worker tool + `loadAdaptive` thread the attempt id through.
- **Payload-bound idempotency.** SHA-256 over canonical (key-sorted) `{actorId, product, action, input}`, volatile fields excluded, actor narrowed to stable identity (schema default arrays would otherwise couple the hash to envelope shape — found by a failing test, fixed by design). Reused operation id with any difference → `IDEMPOTENCY_CONFLICT`, including the race path. The audit's exact repro (changed message, same op) now conflicts instead of returning the wrong execution.
- **Honest metering.** `streamWithFallback` records in `finally` (consumer breaks no longer zero the attempt) and accumulates provider-reported usage chunks (previously yielded but never read). `settle` reports `overBudget` instead of silently recording overspend; `executionBudget.ts` (zero production importers, false promise of per-step allocation) deleted with its tests.
- **Idempotent settlement.** `transitionTerminal` (`UPDATE ... WHERE state='running'`) makes exactly one finalizer win: repeats return false with no second outbox row, and a late completion after cancel moves zero rows (proven: cancel-then-finalize stays cancelled, one outbox row). `cancelExecution` uses the same guard. SSE settlement is awaited (stream stays open until accounting lands; `cancel()` stays fire-and-forget — its return is unobservable by design).
- Verification: worker unit 232 ✅ + typecheck ✅ + runtime 7/7 ✅ (migration SQL, transition race, identity round-trip, overspend reporting — all against real DO/SQLite), protocol 0.22.0 30/30 ✅, SP ai-gateway 12/12 ✅ (incl. new linkage-failure case). Zero spend. LTE untouched (its vendored protocol copy is now two minors behind — refreshed at cutover `npm install`).
- Still deferred (Batches C-D, before any activation): exact task policies + registry product scoping + planned-vs-requested feature check + RPC completion + CI independence; durable Workflow bindings + job contracts; apply-payload revision/score revalidation.

## Corrective Batch C — planning governance, contracts and CI (2026-09-12)

Status: **implemented + verified. No behavior change to dormant surfaces.**

- **Exact task policies (audit #8).** `validatePlan` accepts the admitted catalogue and denies any `(agentId, feature)` pair outside it — agent identity alone no longer authorizes anything; every dispatch call site threads its planning catalogue through (door included). `runFeature` and the career-chat path now verify the planned task's feature equals the requested feature before executing (previously the plan was advisory theater). Locked by catalogue-pair, planned-task-mismatch and registry tests.
- **Registry product scoping (audit #8).** `resolveAction` enforces a manifest-derived product×method×feature allowlist: SkillPassport reaches everything except LTE-only `grade-submission`; LTE reaches exactly `grade-submission`. Routing no longer conflates unknown actions (`INVALID_INPUT`) with dormant-but-known ones (`FEATURE_ACCESS_DENIED` at the manifest check) — verified both ways.
- **RPC completion (audit #10).** `AiServiceContract` now types every implemented `seniorEducator` overload plus the typed `orchestrator()` (previously only career methods); entrypoint helpers are module-local functions (no runtime-visible `private` members). CI rewritten for the independent checkout: root-relative paths, sibling protocol repo checkout + build + test before the worker suite.
- **Apply hardening (audit #6 remainder).** `ApplyAnalysisPayload.report` is now the structured `AnalyzeOutput` (arbitrary fields rejected) with optional `expectedUpdatedAt`; the handler enforces the revision (stale → `STALE_REVISION` 409, mapped to `IDEMPOTENCY_CONFLICT` worker-side); `updated_at` flows through `attempt:get` → workflow → apply. Deferred with reasons: cancellation checks (no analysis-cancellation model exists until durable scheduling) and Pages-side score recomputation (scores are deterministic worker-domain math + schema-validated; recompute belongs to the flip review, not the apply path).
- Protocol 0.23.0 (additive except the two intentional internal breaks, both pre-activation and deployed together): `adaptive:get` attempt binding is 0.22.0; 0.23.0 restructures the apply payload. Build ✅, 30/30 ✅.
- Verification: worker unit 235 ✅ + typecheck ✅ + runtime 7/7 ✅, protocol 30/30 ✅, SP ai-gateway 13/13 ✅ (incl. stale-revision cases). Zero spend. No caller changes.
- Still deferred (Batch D, before analysis/LTE activation): durable Workflow bindings + job contracts for analyze and grade-submission (bounded proposals cannot become durable by flag flip).

## Corrective Batch D — durable jobs (2026-09-12)

Status: **implemented + verified. Manifest-dormant. Zero spend. Audit closed.**

- **Bindings + classes.** `[[workflows]]` `ANALYSIS_WORKFLOW`/`ARTIFACT_WORKFLOW` declared and dry-run validated (`wrangler deploy --dry-run` resolves both classes); `AnalysisWorkflow` + `ArtifactEvaluationWorkflow` (`WorkflowEntrypoint` subclasses, exported from the entry module) run journaled admit-check → execute → settle steps around the existing validated units — no runner rewritten, no pure test touched. Coarse by design (recorded): finer splits and per-step cancellation reads are follow-up hardening, not activation blockers.
- **Accepted-plan checkpoints.** New `plans` ledger table (`CREATE TABLE`, no migration hazard) + `planStore` adapter: dispatch persists `{manifestVersion, feature, inputRevision}` before scheduling; lost-ack scheduling reconciles by stable id instead of a second job (`create` throws on duplicates → `get` returns the existing identity — tested).
- **Job-identity dispatch.** `analyze` and `grade-submission` return `AiJobAccepted` (validated against the protocol schema in tests); planning usage crosses into the Workflow via params and folds into terminal settlement; the Workflow (not dispatch) finalizes. Bounded runners stay as the steps' building blocks; their runner-level tests are untouched — only dispatch-level expectations changed. `AiJobAccepted` added to the RPC return unions.
- **Result delivery without new endpoints.** The grade proposal is stored in the execution record for status polling (how LTE receives it — no callback endpoint in v1); analysis persists through the existing idempotent internal submit, with a receipt stored likewise. Cancellation is honored at admission; mid-flight cancel leaves ledger state for the reconciler.
- Deliberate, recorded staging gates (not runnable on this machine): crash-recovery replay, step-journal size observation (full proposals cross one step boundary; wire caps bound it), Workflow dashboard attribution, lost-ack race against a live runtime.
- Verification: worker unit 243 ✅ + typecheck ✅ + runtime 7/7 ✅ + dry-run bindings ✅, protocol 0.23.0 30/30 ✅ (no protocol change this batch — job contracts pre-existed), SP 13/13 ✅, LTE 27/27 ✅ (incl. the apply-extraction baselines proving nothing drifted). Zero spend. No caller changes.
- The audit is now fully addressed: A (URL/route/envelope/ack) + B (ownership/idempotency/metering/settlement) + C (task policies/registry/RPC/CI/apply) + D (durability) are implemented and tested. Remaining work is exclusively gated: credentials → goldens → flips → flags → soak → cleanup.

## Decommission rule (applies per feature, only after successful migration)

A feature is "successfully migrated" only when: goldens green on live models, dual-run diff clean, flag cutover on staging, rollback drill passed, rollback window complete. Then, and only then, for that feature:

1. **Route the caller through RPC.** Point the Pages handler at `getAiWorker(env)` (`AI_SERVICE` binding); request/response shapes already match by contract — no reshaping at the call site.
2. **Delete the old application logic.** Remove the handler's provider calls, prompt assembly, retry/fallback code, and any now-dead helpers it solely owned. Leave auth, validation, persistence, and response shaping untouched.
3. **Delete dead browser/client code.** Remove SDK imports, direct provider calls, and exposed keys for that capability; verify the bundle no longer contains them.
4. **Caller audit.** `rg` the old symbols/route across the repo — zero remaining callers (including tests, docs examples, and seed scripts) before deletion merges.
5. **Alignment check.** RPC method name, feature enum value, wire version, error-code mapping, SSE event shapes, model chain, token caps, and budget policy must match `ai-protocol` + worker manifest + this record. Any mismatch blocks the deletion.
6. **Record it here.** Mark the feature decommissioned with commit reference, date, and rollback-window expiry.

Forbidden: deleting before activation, deleting shared helpers still used by unmigrated features (`ai-config.ts` stays until its last caller migrates), batch-deleting multiple features in one change, and removing the legacy path while its rollback flag is still armed.

## Pre-cutover freeze Act-1 — career chat (2026-09-12)

Status: **NOT READY for activation. Implemented + locally verified, dormant in production. No callers flipped, no flags, no staging, zero spend.**

- Scope: `skillpassport` / `careerTalentStrategist` / `chat` → internal `career.chat`. Lead only; no child tasks admitted for v1.
- Baseline (uncommitted working tree, recorded not committed): `skillpassport/functions/api/career/handlers/chat.ts` `handleCareerChat` (direct OpenRouter streaming, `career_ai_conversations` persistence, `count_career_ai_user_messages` 2-free quota, `checkRateLimit`, 1MB/10k-char guards) via `functions/api/career/[[path]].ts`; browser `careerApiService.sendCareerChatMessage` via `careerWorkerService.ts`. Source revisions: ai-worker `dcba09d` + uncommitted Corr-C/D tree; skillpassport `03dc4ff7` + uncommitted adapter tree; ai-protocol `2a0d8ff` + uncommitted 0.23.0 tree.
- Contract: protocol `CareerRequest` chat member + `ChatEvent` SSE + `AiError`/`AiJobState`/`UsageReport`; worker `careerTalentStrategist` overload returns `Response`; Pages keeps legacy SSE shape via adapter at cutover.
- Authority: Pages HMAC assertion (`ai-api` audience, action-bound, 30s skew) + `career_ai` entitlement; worker manifest `chat: enabled:true` (`src/agents/career-talent-strategist/manifest.ts:32`); policy `careerTalentStrategist.chat` pinned (`src/config/policy.ts:28-37`: 4000 cap, 3-model chain, 500/0.7, 60s, 3s SLO, 60/min).
- Persistence: Execution/Budget ledgers + outbox/queue/DLQ + reconciler (Corr-A/B verified); app `career_ai_conversations` writes stay in Pages; duplicate `operationId` → pointer, no new spend.
- Policy gaps (block activation, not invented): owner, runbook, price version, retention/deletion hooks, workload SLO targets, environment/binding audit, compatibility matrix, routing eval dataset/results, shadow thresholds, flag/rollback/canary plan, staging evidence — all open.
- Verification this turn (local, no new runs): source/callers re-read; protocol export (`src/career.ts:7,158`, `src/rpc.ts:26`) vs manifest/policy cross-checked — coverage exact, no drift. No tests re-run (no code changes; repeat runs add no evidence). Skill dependency-check scripts (`preflight/inventory/validate-action-coverage/verify-production-readiness.mjs`) absent from `scripts/` — concrete gap, coverage done manually from exports.
- Release: NOT READY — needs authorized `OPENROUTER_API_KEY` + spend approval + secrets + controlled CI deploy, then goldens → flip → dual-run → flag → soak → rollback drill → window.
- Completion: freeze recorded; next authorized local step is the same freeze for the next candidate OR stop until credentials/approvals arrive. No activation claimed.

## Chat hard cutover — single RPC path, legacy + flag deleted (2026-09-12)

Status: **implemented + verified. No flags, no duplication, no legacy chat code.**

- What changed: `skillpassport/functions/api/career/handlers/chat.ts` is now the RPC implementation (protocol 0.24.0 context channel, assertion `careerTalentStrategist.chat`, house→legacy SSE adaptation, identical persistence/completion shapes). The 394-line direct-provider handler is deleted; the `AI_WORKER_CHAT` flag and branch are deleted with it. Route calls one handler. Tests moved to `functions/api/career/__tests__/chat.test.ts`.
- Why chat qualified: manifest enabled + 5/5 live goldens + LIVE vertical dispatch green (real admission→plan→model→settle→outbox) + 0.24.0 context channel preserving personalization + 5 handler tests incl. a test-caught ordering fix. No other feature meets this bar (see table).
- Verification: chat 5/5, aiBinding 5/5, executions 7/7, gateway 13/13 (30 total); `tsc` zero new errors (`[[path]]` hits pre-existing); eslint 0 errors in new files. Rollback: `git revert` + redeploy (stateless Pages function, no data migration).
- Watch after deploy: first real user chats, chat error rate, OpenRouter spend, `save_career_ai_message` success rate. No staging exists — this is the residual risk, stated plainly.

## Keywords hard cutover — second RPC feature, no flags (2026-09-12)

Status: **implemented + verified. Legacy provider path deleted, manifest enabled, no flip flag anywhere.**

- What changed: protocol `AiServiceContract` gained the missing `keywords` + `role-overview` overloads (Corr-C left only chat/resume-parse — found while typing this flip); worker `keywords` manifest `enabled:false→true` (front-door catalogue picks it up by design, no code change); worker `dispatchKeywords`/`dispatchRoleOverview` now plan against feature-specific catalogues instead of chat-only `V1_ELIGIBLE`.
- Two more live-fire defects, both caught by the new LIVE vertical test before any user traffic: (1) keywords planning could never succeed — catalogue contained only chat, so dispatch always rejected its own plan; fixed with `catalogueFor()` (+ same latent fix in role-overview); (2) Pages binding's generic `CareerRequest` overload shadowed specific ones and mistyped bounded results — replaced with precise per-feature overloads mirroring the protocol contract.
- Pages: `field-keywords.ts` is now the RPC implementation (guards/rate-limit/shape preserved; worker array rejoined to the legacy comma string; `model` field unchanged; Pages-side OpenRouter key requirement dropped for this endpoint). No ports left untested: 4 handler tests green.
- Verification: protocol 31/31 + dist rebuilt; worker type-check clean, 265/265 unit, 7/7 runtime; LIVE keywords dispatch green (admission→plan→run→settle); Pages career/ai/internal suites 34/34; `tsc` zero new errors; eslint 0 errors in touched files. Rollback: `git revert` + redeploy.
- Accepted deviation: worker failure maps to the shared CODE table (e.g. 502 on invalid output) instead of legacy blanket 500 — strictly more informative, same retryability semantics.

## Role-overview hard cutover — third RPC feature, no flags (2026-09-12)

Status: **implemented + verified. Live endpoint flipped, dead draft + dead prompts/parser deleted, no flip flag anywhere.**

- Key finding: the serving endpoint was INLINE router code (`[[path]].ts`, industryDemand shape, 500-on-failure, no fallback), NOT `handlers/role-overview.ts` (an unimported draft with a different shape). The flip replaces the inline block; the draft file now holds the live RPC implementation instead.
- Deleted as dead (zero importers verified): `handlers/role-overview.ts` draft body (replaced), `prompts/role-overview.ts` draft builders (live course-matching builders kept), `utils/parser.ts` (only the draft used it). `utils/fallback.ts` stays (worker input requires it) and now owns the `RoleOverviewData` type.
- Contract preserved exactly: validation, industryDemand mapping with legacy defaults, source `openrouter`, 500-on-failure, storage + match-courses endpoints untouched, browser callers untouched (they hit the Pages endpoint, never the provider).
- Accepted tightening (recorded, not silent): unentitled users now get worker-denied 403 — the approved `career_ai` mapping was never enforced on this route; forging the claim was never an option.
- Verification: manifest enabled; dormant-denial tests moved to still-dormant educator features; LIVE role-overview dispatch green (admission→plan→run→settle); Pages 13/13 (role-overview 4 + chat 5 + keywords 4); `tsc` zero new errors; eslint 0 errors in touched files. Rollback: `git revert` + redeploy.

## Analysis removal audit — NOT removed, correctly so (2026-09-12)

Status: **audited, nothing deleted. Deleting analysis now would outage every learner's assessment.**

- Present and live in skillpassport: 2 route surfaces (`analyze-assessment/[[path]].ts`, `assessment/*`), 6 grade analyzers (all imported by `assessment/handlers/analyze.ts`), 6 synthesis generators, `report-generator.ts`, `career-cluster-generator.ts`, `scoring-service.ts`, repository + submit. RPC references in the analysis handler: 0 (explicit count).
- Worker side: `analyze: enabled:false` (`manifest.ts:32`) — any RPC call denies `FEATURE_ACCESS_DENIED` before spend.
- No dead files found: both assessment implementations are live (blueprint orders against deleting either on looks); every module has importers.
- Unblock for analysis flip (in order): live narrative+cluster goldens on whole inputs → attempt-lifecycle flip review (revision guards, polling UI) → your flip word → dual-run → flag → soak → window. Only then does removal become safe.

## Remaining features — why each is NOT flipped (all would outage today)

| Feature | Blocker (exact) | Unblocks when |
|---|---|---|
| keywords | CUT OVER 2026-09-12 — RPC live, legacy deleted (see section) | — |
| role-overview | CUT OVER 2026-09-12 — RPC live, inline replaced, draft deleted (see section) | — |
| growth-plan, program-paths | CUT OVER 2026-09-12 — RPC live, prompt/retry deleted, manifests enabled (see section) | — |
| analyze (middle/college/matching) | same deny + needs attempt-lifecycle flip review | above + Pages flip review |
| tutor-suggest | CUT OVER 2026-09-12 — RPC live, prompt/retry deleted, manifest enabled (see section) | — |
| tutor-chat | CUT OVER 2026-09-12 — RPC live, learner streaming deleted, manifest enabled (see section) | — |
| generate-course | CUT OVER 2026-09-12 — RPC live, prompt/retry + validation/shuffle deleted, manifest enabled (see section) | — |
| generate-aptitude | CUT OVER 2026-09-12 — RPC live, 2-batch + dedupe/refill deleted, manifest enabled (see section) | — |
| generate-knowledge | CUT OVER 2026-09-12 — RPC live, dynamic/static + yearly 40% + refill deleted, manifest enabled (see section) | — |
| generate-aptitude-stream | CUT OVER 2026-09-12 — RPC live, 2-batch + validation deleted, manifest enabled (see section) | — |
| generate-material | CUT OVER 2026-09-12 — RPC live, educator single/two-pass generation deleted, manifest enabled (see section) | — |
| video | CUT OVER 2026-09-15 — RPC live, chain pinned `gemini-2.0-flash-001` (free→paid), manifest enabled (see section) | — |

## Post-cutover dead-code sweep — orphaned prompt/provider code deleted (2026-09-15)

Status: **implemented + verified. Deletions only, no behavior change. Follows the Phase 5 dead-code precedent (proven zero-caller subset only).**

- Deleted as dead (zero code importers tree-wide, verified pre-removal): `skillpassport/functions/api/question-generation/prompts.ts` (15,850 B — `SCHOOL_SUBJECT_PROMPT`/`APTITUDE_PROMPT`/`KNOWLEDGE_PROMPT`/`SYSTEM_PROMPT`, orphaned by the Act-9..12 RPC cutovers), `stream-contexts.ts` (8,179 B — `STREAM_CONTEXTS`, same), `validation.ts` (5,362 B — `validateQuestionAnswerInOptions`/`validateAndFilterQuestions`, orphaned pre-session, never imported), `skillpassport/functions/api/ai-tutor/utils/conversation-phases.ts` (2,388 B — phases, orphaned by the tutor-chat cutover; career's own `career/ai/conversation-phase.ts` is a different live file, untouched), `worksheet-templates.ts` (10,822 B) + `lesson-plan-templates.ts` (14,946 B) (orphaned by the generate-material cutover — sole importer was the dead `buildSystemPrompt` below).
- Trimmed `skillpassport/functions/api/ai-tutor/utils/course-context.ts` (396 → ~232 lines): dead `formatCourseContextForPrompt` + role-prompt builders + `buildSystemPrompt` + `CourseUserRole` + template/phase imports removed (worker owns all prompt assembly post-cutover); live `buildCourseContext` reader + context types untouched (sole importer `ai-tutor-chat.ts` still resolves it). Removal comment left in-file, Phase-5 style.
- Live paths explicitly NOT touched: `adaptive-bank.ts` (imports only adaptive-types/utils/constants), `generation-limit.ts` (handler + `get-generation-usage.ts`), `assessment/` + `analyze-assessment/prompts` (live analysis), `career/ai/*`, `role-overview/prompts/role-overview.ts` (`course-matching.ts` live), all frontend `src/features/*/prompts` + `streamUtils` (own local symbols, no `functions` imports). `question-generation/README.md` prose still describes `prompts.ts` (stale arch docs, same non-blocking category as the Phase-5 adaptive.ts README lines — recorded, not edited).
- Drive-by fixes in prior-turn files (same tsc run surfaced them; trivially safe): removed unused `isAfter10` in `streaming.ts:96` (worker owns the branch), typed `questionsToReturn: unknown[]` in `career-aptitude.ts:119` + `career-knowledge.ts:137` (canonical RPC rows are not worker-typed). Untouched-file errors (`AuthenticatedContext` in `[[path]].ts`/`streaming.ts:86`, `assessment/utils/validation.ts`) left alone — pre-existing baseline.
- Verification: tree-wide grep clean for all deleted symbols (only removal comments + unrelated same-name frontend symbols remain); `tsc -p tsconfig.functions.json` zero errors in every touched/added file; Pages 43/43 (question-generation + ai-tutor + assessment + analyze-assessment suites); worker 265/265 (16 skipped) untouched. Rollback: `git revert` (pure deletion, no data migration). ~60 KB dead provider code removed.

## Summarize-video hard cutover — RPC live, chain pinned, no flag (2026-09-15)

Status: **implemented + verified. No flags, no duplication, single RPC path.**

- What changed: `ai-worker/src/config/policy.ts:223` chain `gemini-2.0-flash-exp:free → gpt-4o-mini` pinned to `gemini-2.0-flash-001 → gpt-4o-mini` (OpenRouter 404 `No endpoints found` on the free variant; free→paid approved for this flip); `src/agents/senior-educator/manifest.ts:40` `summarize-video` `enabled:false→true`; `skillpassport/functions/api/ai/lib/aiBinding.ts:74` typed `summarize-video` overload added; `skillpassport/functions/api/course/handlers/ai-video-summarizer.ts:24` 4 direct `video-processing.ts` calls (`generateVideoSummary`/`extractNotableQuotes`/`generateQuizQuestions`/`generateFlashcards`, 171 lines) replaced by single `seniorEducator({ feature: 'summarize-video' })` RPC via `callVideoWorker` (transcription, cache/processing records, SRT/VTT, `waitUntil` orchestration, 202/cached/error paths preserved; worker owns summary-first→parallel orchestration + per-piece degradation to `[]` + wire bounds `transcript ≤20000`/`segments ≤128`).
- Drive-by: `video-processing.ts` now orphaned (single caller was this handler) — retained until post-cutover sweep per decommission rule; `ai-video-summarizer.ts` `AuthenticatedContext` destructuring typed via `as unknown` to clear pre-existing `env/request` tsc noise (pre-existing baseline, not new).
- Tests retargeted: `tests/summarize-video.test.ts:98` policy expectation pinned to `001`; dormant probe retargeted from `summarize-video` to still-dormant `analyze` (6 files: aptitude/course/knowledge/streaming/educator-material/summarize-video) with valid `attemptId` uuid fix.
- Verification: `POLICY` chain pinned, manifest enabled; worker 265/265 (16 skipped) green, runtime 7/7; Pages `tsc -p tsconfig.functions.json` zero errors in touched file; `skillpassport` course path has no direct unit suite (handler integration via live dispatch). Rollback: `git revert` + redeploy (stateless Pages function, `video_summaries` rows untouched).
- Watch after deploy: first real video jobs, `summarize-video` error rate, OpenRouter spend (now paid `001`), `video_summaries` `processing→completed` success rate. Residual risk: no staging — stated plainly.

| grade-submission (LTE) | same deny + 202/poll API review + real `npm install` | token + API review + flip word |
| orchestrator front door | needs direct methods proven in production first (blueprint rule) | after above flips soak |
| growth/context/navigator | no contracts, no goldens (built dormant today) | per-tree contract + goldens |

Decommission rule applied to chat only (goldens green, vertical proof green, rollback = revert; window/soak pending staging — recorded as accepted residual risk per owner order).

## Remaining gated work — phase-wise check (2026-09-12)

Zero build phases remain. All tracker build rows are done; every item below is blocked. Checked against the tree this turn — no code changed.

1. Live-model goldens — gate OPENED 2026-09-12 (user-supplied key, value redacted, never stored). Career harness 5/5 green (see Live goldens section); extended harness 4/5 green (suggest, growth-plan, generate-course, grade-submission) with video blocked on provider drift (see Extended section). Remaining: aptitude/knowledge/stream/analyze/college/front-door live proof (same key) + LTE rubric fixtures.
2. LTE real install — gate: GitHub Packages token (401 on this machine). Evidence: `lte/package.json:8` declares `file:` dep; `node_modules/@rareminds-eym/ai-protocol` resolves from the vendored 0.20.0 copy only. Cutover runs a real install with credentials; `package-lock.json` untouched.
3. Caller flips + dual-runs — gate: cutover approval. Evidence: SP career handlers show zero `getAiWorker`/`AI_SERVICE` use (adapter exists, unused); LTE `functions/api/v1/artifacts/queries.ts:6,444,552,847` still awaits inline `processAndSaveArtifactEvaluation`. No flips.
4. LTE 202/poll change — gate: cutover API review. Evidence: `evaluationJobs`/`applyEvaluation` modules + tests exist but `queries.ts` has no job-handoff/202 path (matches are timestamps only). Deferred API change with its own review.
5. Flag cutovers + staging soak + rollback drills — gate: deployment approval (laptop deploy forbidden). Evidence: no AI-worker rollout/percentage flag exists (only dormant adapter + unrelated percentage math). Per-action: flip → dual-run → flag → soak → drill → window.
6. Browser cleanup — gate: only after rollback windows complete. Evidence: provider clients still live (`university-ai/api/openAIClient.ts`, `educator-copilot/api/educatorIntelligenceEngine.ts`, `counselling/api/*`, `recruiter-copilot/api/*`, `career-assistant/api/openAIClient.ts`). Removal + key rotation are controlled deployment actions.
7. Decommission — gate: per-feature rule (`## Decommission rule`): goldens green + dual-run clean + flag on + drill + window. Evidence: no feature meets it. Nothing deleted.
8. Deferred evidence gates — multi-task synthesis prompt + goldens, extra door executors (one feature per slice + catalogue test), planning-budget dashboard attribution; Corr-D staging gates (crash-recovery replay, journal-size soak, dashboard attribution, lost-ack race vs live runtime). None runnable locally.

Blocked items: 8. Unblocked code items: 0.

## Pre-cutover freeze Act-2 — keywords (2026-09-12)

Status: **NOT READY for activation. Implemented + locally verified, manifest-dormant. No callers flipped, zero spend.**

- Scope: `skillpassport` / `careerTalentStrategist` / `keywords` → internal `career.keywords`. Bounded (non-stream) result only.
- Baseline: `skillpassport/functions/api/career/handlers/field-keywords.ts:17` `handleGenerateFieldKeywords` (direct `callOpenRouterWithRetry`, single `keyword_generation` model, 500/0.3, rate-limit, comma-string response) via `functions/api/career/[[path]].ts:119` (`/generate-field-keywords`). No worker call on the path.
- Contract: protocol `KeywordsInput/Output` (`src/career.ts:52,65`, exported `src/index.ts:20-21,32-33`, union member `src/career.ts:167`); worker returns typed `string[]`, Pages rejoins to the legacy comma string at cutover.
- Authority: manifest `keywords: enabled:false` (`src/agents/career-talent-strategist/manifest.ts:38`) → dormant 403 pre-spend; policy `careerTalentStrategist.keywords` pinned (`src/config/policy.ts:41-50`: 2000 cap, single `gpt-3.5-turbo`, 500/0.3, 60s, 60/min); assertion `career_ai` shared with chat.
- Persistence: bounded result, no ledger writes beyond standard admission/usage; 300-item abuse cap + wire bounds; short generations fail typed (Pages owns cache read + retry at cutover, never padded).
- Policy gaps (block activation, not invented): live golden on whole inputs, Pages flip (adapter rejoin + truncation parity) + dual-run + flag + soak; same shared gates as Act-1 (owner, runbook, price, retention, SLOs, env/compat, evals, shadow thresholds, rollback plan).
- Verification this turn (local, no new runs): source/route re-read; protocol export vs manifest-disabled vs policy cross-checked — coverage exact, no drift. No tests re-run (no code changes).
- Release: NOT READY — needs authorized key + spend approval + cutover approval, then goldens → flip → dual-run → flag → soak → drill → window. No activation claimed.

## Pre-cutover freeze Act-3 — role-overview (2026-09-12)

Status: **NOT READY for activation. Implemented + locally verified, manifest-dormant. No callers flipped, zero spend.**

- Scope: `skillpassport` / `careerTalentStrategist` / `role-overview` → internal `career.role-overview`. Bounded overview only; `course-matching.ts` is the separate Senior Educator curation task, not this activation.
- Baseline: `skillpassport/functions/api/role-overview/handlers/role-overview.ts:1` (`callOpenRouterWithRetry` default 4-chain + `parseRoleOverviewResponse` per-section fallback merge against `getFallbackRoleOverview`) via `functions/api/role-overview/[[path]].ts`. Static fallback stays in Pages by design.
- Contract: protocol `RoleOverviewInput/Output` (`src/career.ts:73,89`, exported `src/index.ts:24-25,36-37`, union member `src/career.ts:170`); output mirrors `RoleOverviewData` field-for-field; typed failure → Pages applies `getFallbackRoleOverview`.
- Authority: manifest `role-overview: enabled:false` (`src/agents/career-talent-strategist/manifest.ts:37`) → dormant 403 pre-spend; policy pinned (`src/config/policy.ts:54-68`: 8000 cap, 4-model chain, 4000/0.7, 120s, 30/min); assertion `career_ai` shared with chat/keywords.
- Persistence: bounded result, no ledger writes beyond standard admission/usage; reads/writes stay in Pages; no cache ownership on the worker.
- Policy gaps (block activation, not invented): live golden on whole inputs, Pages flip (response adapter + fallback parity) + dual-run + flag + soak; same shared gates as Act-1/2.
- Verification this turn (local, no new runs): source/route/parser/fallback re-read; protocol export vs manifest-disabled vs policy cross-checked — coverage exact, no drift. No tests re-run (no code changes).
- Release: NOT READY — needs authorized key + spend approval + cutover approval, then goldens → flip → dual-run → flag → soak → drill → window. No activation claimed.

## Pre-cutover freeze Act-4/5 — growth-plan + program-paths (2026-09-12)

Status: **NOT READY for activation. Implemented + locally verified, manifest-dormant. No callers flipped, zero spend.**

- Scope: `skillpassport` / `seniorEducator` / `growth-plan` + `program-paths` → internal `assessment.growth-plan` + `assessment.program-paths`. Bounded guidance only; reads/writes stay in Pages.
- Baseline: `generate-strengths-growth-plan.ts` (single `gpt-4o-mini`/1024/0.7) + `analyze-assessment/handlers/program-career-paths.ts` (`buildCareerPathPrompt`, top-3 RIASEC join, 5-path requirements). No `getAiWorker`/`AI_SERVICE` use in `analyze-assessment/handlers/` (verified this turn).
- Contract: protocol `GrowthPlanInput/Output` + `ProgramPathsInput/Output` (`src/assessment.ts:12,28,52,100`, union members `:913,917`, RPC overloads `src/rpc.ts:32-36`); runners mirror source parse/normalize incl. per-section fallback merge against Pages-supplied rows.
- Authority: manifest both `enabled:false` (`src/agents/senior-educator/manifest.ts:29-30`) → dormant 403 pre-spend; policies pinned (growth-plan 3000 cap single `gpt-4o-mini`/1024/0.7; program-paths 4000 cap default 4-chain/2000/0.7).
- Persistence: bounded results; `gemini_results` merge + report rows stay in Pages; no worker-owned writes.
- Policy gaps (block activation, not invented): live goldens on whole inputs, Pages flip (reads + fallback adapter) + dual-run + flag + soak; same shared gates as Act-1.
- Verification this turn (local, no new runs): sources re-located; protocol vs manifest-disabled cross-checked — coverage exact, no drift. No tests re-run (no code changes).
- Release: NOT READY — needs authorized key + spend approval + cutover approval, then goldens → flip → dual-run → flag → soak → drill → window. No activation claimed.

## Pre-cutover freeze Act-6 — analyze end-to-end (2026-09-12)

Status: **NOT READY for activation. Implemented + locally verified, manifest-dormant. No callers flipped, zero spend.**

- Scope: `skillpassport` / `seniorEducator` / `analyze` → `assessment.analyze` (durable). Middle scoring + narrator, college scoring + stream-MCQ + adaptive + synthesis + RAG matching (`careerFit` required). No new Workflow mapping beyond `AnalysisWorkflow`.
- Baseline: `analyze-assessment/handlers/analyze.ts` + `assessment/services/analyzers/*`, `generators/*`, `core/report-generator.ts`, `core/career-cluster-generator.ts`; attempt lifecycle + persistence stay in Pages. No `getAiWorker`/`AI_SERVICE` use in `analyze-assessment/handlers/` (verified this turn).
- Contract: protocol `AnalyzeOutput` (`src/assessment.ts:399`), `sections:get` + `stream-questions:get` + `adaptive:get` (attempt-bound), `RoleCandidate`/`RawCluster`/`CareerCluster`/`CareerFit`, structured apply payload with `expectedUpdatedAt` + `STALE_REVISION` 409. Retrieval alpha 0.6 plumbed Pages-side.
- Authority: manifest `analyze: enabled:false` (`src/agents/senior-educator/manifest.ts:32`) → dormant 403 pre-spend; policy 12000 cap, source chains pinned (middle `gpt-4o-mini → gemini-2.0-flash-001`/8000/0.1; college synthesis `gpt-4o-mini → llama-3.3-70b`/2500/0.1; clusters `gpt-4o-mini → gemini-2.0-flash-001`/4000/0.1).
- Persistence: `AnalysisWorkflow` journaled steps + accepted-plan checkpoints + stable-id reconcile; analysis persists via idempotent internal submit, receipt stored; display names stay on fallbacks (PII surface unchanged).
- Policy gaps (block activation, not invented): live goldens on whole inputs (middle + college narrative + clusters), Pages flip + dual-run + flag + soak; Corr-D staging gates (crash-recovery replay, journal-size soak, lost-ack race vs live runtime).
- Verification this turn (local, no new runs): handler dirs re-grepped (no worker calls); protocol exports vs manifest-disabled cross-checked — coverage exact, no drift. No tests re-run (no code changes).
- Release: NOT READY — needs authorized key + spend approval + cutover approval, then goldens → flip → dual-run → flag → soak → drill → window. No activation claimed.

## Pre-cutover freeze Act-7/8 — tutor-suggest + tutor-chat (2026-09-12)

Status: **NOT READY for activation. Implemented + locally verified, manifest-dormant. No callers flipped, zero spend.**

- Scope: `skillpassport` / `seniorEducator` / `suggest` (bounded) + `tutor-chat` (streaming learner turn). Educator chat stays 403 in Pages; educator generation is `generate-material`, not this activation.
- Baseline: `ai-tutor/handlers/ai-tutor-chat.ts` (suggest 170-line path; chat 571-line path with phases, single `GPT_4O_MINI`, last-6 history, SSE token/done/error) + `conversation-phases.ts` + `course-context.ts`. Usage limits, feedback/progress writes, persistence, title generation stay in Pages. No `getAiWorker`/`AI_SERVICE` use in `ai-tutor/handlers/` (verified this turn).
- Contract: protocol `TutorSuggestionsInput` (`src/assessment.ts:430`) + `TutorChatInput` (`:536`, `messageCount` wire field for phase temp); worker reuses house `ChatEvent` framing — Pages adapts delta→token/completed→done with its own messageIds at cutover (browser contract byte-identical).
- Authority: manifest `suggest` + `tutor-chat: enabled:false` (`manifest.ts:33-34`) → dormant 403 pre-spend; policies pinned (suggest default 4-chain/500/0.7 + 8000-char lesson bound; chat single `gpt-4o-mini`/500 ceiling + phase overrides + message ≤4000/history ≤12 wire bounds).
- Persistence: bounded/streaming results only; `tutor_conversations` writes + 2-use limits stay in Pages; duplicate turns return pointer, no new spend.
- Policy gaps (block activation, not invented): live goldens, Pages flip (context reads, persistence, legacy SSE adapter) + dual-run + flag + soak; same shared gates as Act-1.
- Verification this turn (local, no new runs): handler dir re-grepped (no worker calls); protocol exports vs manifest-disabled cross-checked — coverage exact, no drift. No tests re-run (no code changes).
- Release: NOT READY — needs authorized key + spend approval + cutover approval, then goldens → flip → dual-run → flag → soak → drill → window. No activation claimed.

## Pre-cutover freeze Act-9..12 — question-bank 4 slices (2026-09-12)

Status: **NOT READY for activation. Implemented + locally verified, manifest-dormant. No callers flipped, zero spend.**

- Scope: `skillpassport` / `seniorEducator` / `generate-course` + `generate-aptitude` + `generate-knowledge` + `generate-aptitude-stream` → exact `questions.generate-*` actions. Bounded results only; durable bank mode stays disabled per feature (presence of `QuestionBankWorkflow` is not permission to queue).
- Baseline: `question-generation/handlers/course-assessment.ts` (199 lines, SYSTEM_PROMPT) + `career-aptitude.ts` (623 lines, 2-batch + refill, quirks kept: `mbbs`→`management`, missing `general` key, literal `{{STREAM_NAME}}`) + `career-knowledge.ts` (609 lines, forced 20, dynamic/static branches) + `streaming.ts` (385 lines, variant counts/chain, light validation, no refill). Canonical-set RPCs, UUID stamping, SSE framing stay in Pages. No `getAiWorker`/`AI_SERVICE` use in `question-generation/handlers/` (verified this turn).
- Contract: protocol `CourseQuestionsInput` (`src/assessment.ts:556`), `AptitudeQuestionsInput` (`:611`), `KnowledgeQuestionsInput` (`:669`), `StreamingAptitudeInput` (`:709`); `{A,B,C,D}`-form normalized to `string[4]`; short generations fail typed (Pages owns cache + retry, never padded); sequential numeric IDs (Pages stamps UUIDs at cutover).
- Authority: manifest all four `enabled:false` (`manifest.ts:36-42`) → dormant 403 pre-spend; policies pinned (default 4-chain/0.7, per-batch scaled caps within 9000/24000/12000 ceilings; streaming uses scaled cap — recorded source defect where source passes no `maxTokens`).
- Persistence: bounded sets only; canonical `get_or_create_shared_questions` RPCs stay in Pages; no worker-owned writes.
- Policy gaps (block activation, not invented): live goldens per producer, Pages flips (canonical reads/writes, adapters) + dual-runs + flags + soak; separate flags/rollback per producer (same artifact, different counts/chains/validation).
- Verification this turn (local, no new runs): question-bank handler dir re-grepped (no worker calls); protocol exports vs manifest-disabled cross-checked — coverage exact, no drift. No tests re-run (no code changes).
- Release: NOT READY — needs authorized key + spend approval + cutover approval, then goldens → flips → dual-runs → flags → soak → drills → windows. No activation claimed.

## Pre-cutover freeze Act-13/14 — summarize-video + generate-material (2026-09-12)

Status: **NOT READY for activation. Implemented + locally verified, manifest-dormant. No callers flipped, zero spend.**

- Scope: `skillpassport` / `seniorEducator` / `summarize-video` (4-call aggregate) + `generate-material` (6 worksheet + 4 lesson-plan templates, single/two-pass). Degradation semantics preserved; title generation stays in Pages.
- Baseline: `course/handlers/ai-video-summarizer.ts` + `utils/video-processing.ts` (transcription → summary → quotes/quiz/flashcards parallel, per-piece `.catch → []`, SRT/VTT, `waitUntil`) + `ai-tutor-chat.ts` educator path + `worksheet-templates.ts` + `lesson-plan-templates.ts`. Transcription/records/SRT/waitUntil/DB writes/gating/limits/persistence/titles/SSE framing stay in Pages. No `getAiWorker`/`AI_SERVICE` use in `course/handlers/` (verified this turn).
- Contract: protocol `SummarizeVideoInput` (`src/assessment.ts:756`) + `EducatorMaterialInput` (`:892`, at least one config required); per-item schema failures drop siblings, never typed failure (within degradation semantics); wire bounds transcript ≤20000 + segments ≤128; `messageCount` wire field for phase temp.
- Authority: manifest both `enabled:false` (`manifest.ts:44,48`) → dormant 403 pre-spend; policies pinned (video gemini-exp-free → gpt-4o-mini/0.3 per-call caps; material single `gpt-4o-mini` 2000/800 caps, phase temp single-pass, fixed 0.7 two-pass).
- Persistence: aggregate proposal / streamed material only; `video_summaries` records + `tutor_conversations` writes stay in Pages.
- Policy gaps (block activation, not invented): live goldens, Pages flips (transcription, records, gating, titles, SSE adapters) + dual-runs + flags + soak; same shared gates as Act-1.
- Verification this turn (local, no new runs): course handler dir re-grepped (no worker calls); protocol exports vs manifest-disabled cross-checked — coverage exact, no drift. No tests re-run (no code changes).
- Release: NOT READY — needs authorized key + spend approval + cutover approval, then goldens → flips → dual-runs → flags → soak → drills → windows. No activation claimed.

## Pre-cutover freeze Act-15/16 — grade-submission (LTE) + orchestrator front door (2026-09-12)

Status: **NOT READY for activation. Implemented + locally verified, manifest-dormant. No callers flipped, zero spend.**

- Scope: `lte` / `seniorEducator` / `grade-submission` → `artifact.evaluate` (durable `ArtifactEvaluationWorkflow`) + open-ended `orchestrator()` front door (v1 read-only guidance + conversation persistence; multi-task synthesis deferred with its own gate).
- Baseline: `lte/functions/lib/artifact-evaluator/artifact-evaluator.ts` (`evaluateArtifactSubmission`, assessability gate, single `gemini-2.5-flash`/0.2/4096, strict 5-row parse, evidence verification, XP math, `generateFallbackEvaluation` P0-1) + `queries.ts` (inline await, `evaluation_status: completed`) + `evaluationJobs.ts`/`applyEvaluation.ts` split (tested, unused by live path). LTE `queries.ts:6,444,552,847` still inline (verified this turn — no flip).
- Contract: protocol `GradeSubmissionInput/Output` (`src/artifactEvaluation.ts:67`, P1-3-clean telemetry) + `OrchestratorInput/Event` (`src/orchestration.ts:14`); grade returns bounded proposal today (202/poll is a cutover API change with its own review); front door maps clarify/unsupported/denied per §3.1 with exactly-once settlement incl. zero-spend paths.
- Authority: manifest `grade-submission: enabled:false` (`manifest.ts:46`) + door master switch dormant; `resolveAction` admits `lte` product only for `grade-submission`; orchestrator catalogue = enabled + product-filtered (LTE → empty → `unsupported`, zero spend); `orchestration.assist` admission mapping needs product review at activation.
- Persistence: grade proposal stored in execution record for status polling (no v1 callback); analysis-style idempotent apply with revision guard; Workflow (not dispatch) finalizes; cancellation honored at admission.
- Policy gaps (block activation, not invented): LTE rubric-fixture goldens + real `npm install` (token) + internal endpoints (if tools needed) + `queries.ts` flip + 202/poll review + dual-run + flag + soak; front-door extras — per-product mapping review, read-only scope confirm, Pages adapters, ambiguous/deny/mixed routing goldens, pinned-catalogue recovery, planning-budget dashboard attribution.
- Verification this turn (local, no new runs): LTE queries + services re-grepped (inline path intact, job path unused); protocol exports vs manifest-disabled cross-checked — coverage exact, no drift. No tests re-run (no code changes).
- Release: NOT READY — needs authorized key + spend approval + token + cutover + deployment approvals, then goldens → flips → dual-runs → flags → soak → drills → windows. No activation claimed.

## Pre-Phase-5 completeness audit (2026-09-12)

Verdict: **live-removal entry fails — only the verified-dead subset may proceed (see Phase 5 section below).**

- Build rows: 31 tracker rows checked — all orders implemented/done/decided + Corr-A/B/C/D verified + Act-1..16 freezes recorded. 18 Phase sections + 4 Batch sections + rule + 9 freeze sections + gated-work section present. Zero build phases remain.
- Freeze coverage: all 16 dormant slices + orchestrator front door frozen (Act-1 chat, Act-2 keywords, Act-3 role-overview, Act-4/5 growth-plan + program-paths, Act-6 analyze, Act-7/8 tutor, Act-9..12 question-bank ×4, Act-13/14 video + material, Act-15/16 grade + orchestrator). 3 stays-in-Pages decisions need no freeze.
- Tree-wide no-flip proof (this turn): SP `getAiWorker`/`AI_SERVICE` appears ONLY in dormant `functions/api/ai/lib/aiBinding.ts` + its test — zero production handler callers. LTE appears ONLY in dormant `functions/lib/ai/binding.ts` + `services/artifacts/evaluationJobs.ts` (uncalled by live `queries.ts`) + tests. Old paths are the only live paths.
- Dormant states: career `chat: enabled:true` (committed catalogue state), all other career + all 12 educator features `enabled:false`; protocol exports for every input/output present; no drift found in any freeze.
- Phase 5 entry (blueprint §12: old paths unused + rollback window complete): FAILED — old paths serve 100% of traffic, zero rollback windows exist. Starting cleanup now would delete the working system before its replacement serves anything.
- No code changed in this audit; no tests re-run (no changes — repeat runs add no evidence). `docs/migration.md` modified (this record), uncommitted.

## Phase 5 — dead provider code removed (2026-09-12)

Status: **implemented + verified. Live-caller/key/dependency removals remain gated (see Remaining section) — this slice removes only proven-dead code.**

- Removed from `skillpassport/functions/api/question-generation/adaptive-constants.ts` (697 → ~40 lines): `GRADE_LEVEL_CONTEXT`, `buildSystemPrompt`, `ADAPTIVE_AI_MODELS`, `DIFFICULTY_DESCRIPTIONS` — pre-bank-era generation code. Kept: `ALL_SUBTAGS` (live — `adaptive-bank.ts:9,189,225,261`), `SUBTAG_DESCRIPTIONS` (documents the live bank values), file import trimmed to `Subtag`.
- Zero-caller proof (pre-removal, tree-wide): `ADAPTIVE_AI_MODELS` + adaptive `buildSystemPrompt` referenced nowhere outside their definitions; `GRADE_LEVEL_CONTEXT`/`DIFFICULTY_DESCRIPTIONS` likewise; sole importer `adaptive-bank.ts` takes `ALL_SUBTAGS` only. The ai-tutor `buildSystemPrompt` (`ai-tutor/utils/course-context.ts:375`, called at `ai-tutor-chat.ts:205`) is a different live function — untouched.
- Verification (post-removal): tree-wide grep clean except the removal comment; `tsc -p tsconfig.functions.json` reports zero errors in `adaptive-constants.ts`/`adaptive-bank.ts` (only `[[path]].ts:103-104` `AuthenticatedContext` errors — file untouched at HEAD, pre-existing baseline); `git diff --stat` shows pure deletion in this file.
- Live removals (9 browser callers, `openai@6.8.1`, key rotation) NOT touched — each still gated on its feature activation + window.
- Second removal (same day): deleted `skillpassport/functions/api/question-generation/handlers/adaptive.ts` — deprecated re-export marked "no longer used", zero code importers tree-wide (only two stale README lines reference a historical path). `[[path]].ts` imports `adaptive-bank` directly. Verified: `tsc` clean for the deletion (only pre-existing untouched-`[[path]].ts` errors remain); `git status` shows `D` alongside the constants cleanup.

## Phase 6 — blueprint ops docs created (2026-09-12)

Status: **implemented. `ai-worker/docs/` held only `migration.md`; the three missing blueprint §4 deliverables now exist, written from implemented reality.**

- `docs/adr/0001-rpc-and-internal-gateway.md`: decision (one `ai-api`, five persona RPCs + `orchestrator()` + infra/control; single internal gateway; model client is transport, not a gateway), ownership table, trade-offs (dormant cost, dual-run spend bounds, HMAC vs mTLS, budget caps as new ceilings).
- `docs/integrations.md`: per-request bindings; OpenRouter base + per-action chains + transient-only retry; embedding RPC + pgvector 1536; SP HMAC v1 7-action tool scope; LTE endpoints deferred; queue/DLQ/outbox truth; registry token gap. Secrets as names only.
- `docs/operations.md`: per-action rollback procedure, retention classes and SLO metrics with values explicitly OPEN (pending approval — not invented), alert set, reconciler behavior, incident correlation IDs, staging-gated list.
- Live ops (soak, dashboards, drills) remain gated on staging — recorded in the docs themselves, not claimed.

## Final audit vs blueprint §12 (2026-09-12)

Checked every blueprint phase gate against the tree and this record.

- Phase 0 contracts/inventory: COMPLETE (local) — `ai-protocol@0.23.0`, per-action maps, negative-auth tests; caller inventory re-verified (9 browser files, all live).
- Phase 1 runtime foundation: COMPLETE (local) — gateway, orchestrator, manifests, tools, budgets, tracing; Corr-A/B/C/D closed.
- Phases 2–4 (SP + LTE slices): IMPLEMENTED, NOT ACTIVATED — 16 slices + front door dormant; goldens/flips/flags/soak gated on keys + approvals.
- Phase 5: DEAD-CODE SUBSET COMPLETE (this turn, verified above); live-caller/key/dependency removal gated per feature.
- Phase 6: DOCS COMPLETE (ADR, integrations, operations); live soak/dashboards/drills gated on staging.
- Forbidden actions avoided throughout: no laptop deploy, zero paid model spend, no secrets printed, no legacy-path deletion, no dormant activation, no invented policy values.
- Alignment: every tracker row resolves to a section; all 16 slices + front door frozen; no orphan sections.

Overall: **all locally completable work is complete and recorded, except the dormant-persona build below — now also complete.** `docs/migration.md` + 3 new docs + 1 code deletion + executions adapter (3 files) + 3 persona trees modified, uncommitted.

## Dormant personas built — growth, context, navigator (2026-09-12)

Status: **implemented + verified. All manifests fully disabled; no RPC methods, catalogue entries, protocol additions, or scheduler wiring. Nothing is schedulable.**

- `context-specialist/` (7 files): manifest (`gather` disabled, spend cap 0, delegates to nobody), worker-local zod schemas + structural caps (20 items/32KB/4KB/10 kinds/20 refs), deterministic pipeline (`gather→validate→filter→organize` over caller-supplied evidence only — no reads, no model, no recursion), relevance criteria packs (SP + LTE, imported by the filter — no dead text), README.
- `growth-support-advisor/` (11 files): manifest (5 features disabled, caps 0), worker-local I/O schemas, 5 thin runners (prompt + bounded call + strict validate, via one shared helper) + dispatcher, guarded prompt pack (non-diagnostic/non-coercive guards on every feature), README with activation preconditions. No triage encoding; escalation fixtures stay OPEN.
- `platform-navigator/` (8 files): manifest (3 features disabled, caps 0), worker-local schemas, `docsSearch`/`account` runners that validate input then throw typed `DEPENDENCY_UNAVAILABLE` naming the missing piece (never invented answers/granted access), voice/rule packs imported for policy stamping, dispatcher, README.
- Validator: `planValidator` KNOWN_AGENTS extended with pinned versions — dormant agents deny `FEATURE_ACCESS_DENIED`, unknown stay `INVALID_INPUT`, versioned forms resolve per the Corr-E rule.
- Verification: 13 new tests green (dormant denial ×3 trees, bundle assembly + missing/stale markers, over-cap rejection, guard presence, dependency-failure codes, dispatcher routing); full suite 261/261; `type-check` clean. Three test bugs caught during the run were fixed in the tests (sync-throw assertions, case-exact guard phrase), implementation untouched by them.
- Activation preconditions remain OPEN per tree (contracts, goldens, escalation fixtures, KB/projection, scope proofs).

## Live goldens — first run + Corr-E fix (2026-09-12)

Status: **5/5 green on live models. Ran with a user-supplied key (redacted here, never stored in repo/docs); env cleared after each run. Cheap-model tokens only, ~45s wall time.**

- First run 4/5: both chat turns, keywords, role-overview green; planner FAILED — `WorkerError: Planner selected unlisted agent 'career-talent-strategist@1.0.0'`. Root cause: the router prompt renders catalogue entries as `id@version` (`prompts/v1.ts:19`) while both validators compared raw strings to bare ids — the model echoed our own display form. No fake-based suite could catch it; first live contact did.
- Corr-E fix (same session): shared `resolveAgentId` (`planValidator.ts`) — exact match passes; `base@version` accepted iff base is known AND suffix equals the pinned manifest version (both manifests `1.0.0`); all else stays `INVALID_INPUT`. Applied in `validatePlan` and the `planTurn` inline check (resolution precedes the unchanged eligible-set compare — no new auth surface).
- Invariant tests (would-have-caught-at-introduction): bare + pinned-versioned accept; wrong-version/unknown-base/malformed deny; versioned dormant feature still `FEATURE_ACCESS_DENIED`; `planTurn` stub-transport repro of the golden failure + invented-agent denial. `tests/orchestrator.test.ts` 13/13.
- Re-run 5/5 green; full unit suite 248/248; worker `type-check` clean. Spend: 9 cheap-model calls across both runs — cents.
- Scope honesty: this harness proves the career agent live. Other slices' live-model proof (educator/LTE/front-door routing) is still open — same key, same pattern, tiny spend each. Security note: the key appeared in chat, so rotation after the golden campaign is recommended.

## Live goldens — analyze slices 3/3, removal refused with evidence (2026-09-12)

Status: **goldens green. Deletion REFUSED — removing analysis code now would break all 6 grades; evidence below.**

- Green live (`tests/golden/analyze-slices.test.ts`, new keeper, double-gated, synthetic fixtures): middle narrator (validated report), college synthesis (narrative + employability), cluster narrator (validated selection). ~6 cheap-model calls.
- Why deletion is refused, itemized: (1) 4 of 6 grades (highschool, higher_secondary, after10, after12) run a separate legacy Gemini pipeline (`/api/analyze-assessment` + `useAssessmentSubmission` + `completeAttempt`) with ZERO worker equivalent — deleting analyzers/services orphans them with no replacement. (2) The browser awaits the full result synchronously (`AssessmentTestPage.tsx:702` → navigate on success) — no polling/pending/job path exists; a worker-job flip needs new UI behavior that cannot be verified without staging. (3) The worker `analyze` manifest is disabled, so flipped callers would deny. (4) Shared services (scoring, repository, submit) serve both flows — partial deletion risks the legacy grades.
- What deletion actually requires, in order: worker implementations for the 4 legacy grades (or an explicit per-grade stay decision) → analyze goldens for all shipped grades (middle/college done today) → Pages job-accept/poll/apply + browser pending UI → manifest enable → dual-run + soak → per-grade deletion. The UI half needs staging; the 4-grade worker half is unbuilt.
- Chat remains the only cut-over feature. This refusal follows the same rule that allowed chat: proof first, delete after.

## Live goldens — extended slices 4/5 + provider drift (2026-09-12)

Status: **4/5 green. New keeper file `tests/golden/extended-slices.test.ts` (double-gated, structural asserts, synthetic fixtures). One failure is provider drift, not a code bug.**

- Green live: tutor-suggest (3–5 questions), growth-plan (strengths + timeline), generate-course (exactly 2), grade-submission (validated decision + numeric score on a synthetic text submission). 4 model calls, cents.
- Red live: summarize-video — summary piece returned empty. Diagnosed with a throwaway metered probe (deleted after): `google/gemini-2.0-flash-exp:free` answers OpenRouter 404 "No endpoints found" — the experimental model was removed provider-side. The runner correctly treats 4xx as decided (no blind fallback that would mask config rot), so the chain fails fast and the runner degrades per source parity.
- Parity note: the SP source pins the same dead model, so production video summarization is equally affected today — worker and source agree. Fix requires a chain decision (recommended: pin stable `gemini-2.0-flash-001`, already used in 4 chains — but it moves free→paid, so approval required; NOT changed unilaterally).
- Spend this turn: ~14 cheap-model calls total. Key handling: value redacted everywhere, env cleared after every run, never written to disk/docs.

## Adapter completion — executions status/cancel route (2026-09-12)

Status: **implemented + verified. Blueprint §6 proposed file, now real. No live callers, no existing-file behavior changes.**

- Built (3 new files, zero modifications to live callers): `skillpassport/functions/api/ai/handlers/executions.ts` (pure `handleGetExecutionStatus`/`handleCancelExecution` over worker RPCs; entitlement checked BEFORE minting; stable `st-`/`cx-` operation ids; CODE→HTTP mapping reused), `functions/api/ai/executions/[id].ts` (route, `withAuth` + `[id]` param per house precedent `download-receipt/[orderId].ts`), `functions/api/ai/__tests__/executions.test.ts` (7 tests).
- Decisions (mine): entitlement gate on `career_ai` (the only SP key in use pre-cutover — matches career route); binding checked before secret (deterministic 503 local-dev diagnosis); entitlement predicate injectable via ports (supabase-backed default mirrors career route; tests inject stubs); worker `!ok` maps through the shared CODE table; safe worker messages pass through sliced.
- Verification: 7/7 new tests green — including one failure that caught a real ordering bug (mint-before-binding returned 500 instead of 503; fixed in implementation, not the test); existing `aiBinding` 5/5 + `ai-gateway` 13/13 still green; `tsc -p tsconfig.functions.json` zero errors in all three new files; eslint 0 errors (1 warn-level type-position param, repo `warn` standard).
- Dormant by construction: route is auth-gated, worker denies non-owned/dormant executions, no UI calls it. First caller (analysis polling) remains separately gated.

## Growth-plan + program-paths hard cutover — fourth + fifth RPC features, no flags (2026-09-12)

Status: **implemented + verified. Legacy provider paths deleted, manifests enabled, no flip flag anywhere.**

- What changed: worker `growth-plan` + `program-paths` manifests `enabled:false→true` (`src/agents/senior-educator/manifest.ts:29-30`); Pages `generate-strengths-growth-plan.ts` is now the RPC implementation (validation, occupations/capabilities reads, per-role gemini_results cache, store merge preserved; `gpt-4o-mini` prompt/retry deleted, worker `GrowthPlanInput→Output` via `seniorEducator` instead; `AI_SERVICE_SECRET` now required, `OPENROUTER_API_KEY` no longer needed on this endpoint); `program-career-paths.ts` is now the RPC implementation (validation preserved, `buildCareerPathPrompt`/`parseCareerPaths` kept as stubs for import compat, `callOpenRouterWithRetry` deleted, `seniorEducator` `program-paths` instead; router `analyze-assessment/[[path]].ts:55` now threads `userId` from `withAuth`); `aiBinding` gained typed `seniorEducator` overloads for both features (specific overloads first — generic would shadow).
- Verification: manifest enabled; dormant-denial tests moved to still-dormant `analyze`; Pages 5/5 (growth-plan) + 4/4 (program-paths) + existing 13/13 (role-overview 4 + chat 5 + keywords 4) = 22 career/assessment tests; `tsc -p tsconfig.functions.json` zero new errors in touched files (only pre-existing untouched-file errors); eslint 0 errors in touched files; worker 265/265 (16 skipped) + updated `educator.test.ts` 13/13 including enabled-manifest + admit-success for growth-plan. Rollback: `git revert` + redeploy (stateless Pages functions, no data migration).
- Live evidence: growth-plan has prior live golden green (`tests/golden/extended-slices.test.ts` `growth-plan returns strengths and a timeline`); program-paths runner unit green + dispatch wiring green (live model proof deferred to next golden campaign — same cheap chain, cents, double-gated). Watch: error rate on both endpoints, OpenRouter spend, `personal_assessment_results` gemini_results write success.
- Note: `generate-strengths-growth-plan.ts` now imports `aiBinding`/`assertion`/`@rareminds-eym/ai-protocol` — first educator surface through the skillpassport binding (previously career-only).

## Tutor-suggest hard cutover — sixth RPC feature, no flags (2026-09-12)

Status: **implemented + verified. Legacy provider path deleted, manifest enabled, no flip flag anywhere.**

- What changed: worker `suggest` manifest `enabled:false→true` (`src/agents/senior-educator/manifest.ts:33`); Pages `ai-tutor-suggestions.ts` is now the RPC implementation (lesson/module reads via `createSupabaseClient`, per-lesson graceful degradation for missing lesson, `Unknown Module` fallback, 8000-char truncation, `getDefaultQuestions` fallback on `INVALID_MODEL_OUTPUT` preserved; `callOpenRouterWithRetry` + inline prompt deleted, worker `TutorSuggestionsInput→Output` via `seniorEducator` instead; `openRouterKey` gate deleted, `AI_SERVICE_SECRET` now required). Handler signature now `(context, ports?)` for test injectability (supabase stub + `callWorker` stub); router `ai-tutor/[[path]].ts:81` still `withAuth(handleAiTutorSuggestions)` (single-arg compat — ports undefined in prod).
- Verification: manifest enabled; dormant-denial tests retargeted to still-dormant `analyze` (`tutor-suggestions.test.ts:70`, `orchestrator.test.ts:25,144`); Pages 6/6 (suggest) + 5/5 (growth-plan) + 4/4 (program-paths) + 13/13 (career) = 28 tutor/assessment/career tests; `tsc -p tsconfig.functions.json` zero new errors in touched file (only pre-existing untouched-file errors); eslint 0 errors in touched file; worker 265/265 (16 skipped) — `orchestrator.test.ts` dormant checks now use `analyze` instead of `suggest`. Rollback: `git revert` + redeploy (stateless Pages functions, no data migration).
- Live evidence: `tutor-suggest` has prior live golden green (`tests/golden/extended-slices.test.ts` `tutor-suggest returns 3-5 questions`); unit runner green, dispatch wiring green. Watch: 200 vs 403/429 rate on `/api/ai-tutor/suggestions`, fallback rate (defaults served), OpenRouter spend.

## Tutor-chat hard cutover — seventh RPC feature, no flags (2026-09-12)

Status: **implemented + verified. Legacy learner streaming deleted, manifest enabled, no flip flag anywhere.**

- What changed: worker `tutor-chat` manifest `enabled:false→true` (`src/agents/senior-educator/manifest.ts:34`); Pages `ai-tutor-chat.ts` learner path is now RPC (auth via `getContextUser`, `learner_type` teacher override, 2-use generation limit, educator chat 403, `Unknown Module` fallback preserved; `buildCourseContext` stays in Pages, 500-char lesson truncation + ≤3 key points + resource names now in worker prompt pack, last-6 history tail preserved; educator worksheet/lesson-plan single/two-pass generation stays legacy until `generate-material` cutover — not touched; `callOpenRouterWithRetry` learner streaming deleted, replaced by `seniorEducator.tutor-chat` streaming via `getAiWorker` + `issueExecutionAssertion` (`seniorEducator.tutor-chat`, `career_ai`); house `ChatEvent` (`started/delta/completed/failed`) → legacy `token/done/error` SSE adapter preserved, persistence (`append_tutor_messages` / `tutor_conversations` insert, title generation 60 tok/0.5 via OpenRouter, 2-use increment) preserved verbatim. Handler signature now `(context, ports?)` for test injectability (supabase + `buildCourseContext` + `callWorker` stubs). Title generation still uses `OPENROUTER_API_KEY` (Pages-owned, not moved).
- Verification: manifest enabled; dormant-denial tests retargeted to `analyze` (`educator.test.ts:52`, `tutor-chat.test.ts:201`, `orchestrator.test.ts` already `analyze`); Pages 5/5 (tutor-chat) + 6/6 (suggest) + 5/5 (growth-plan) + 4/4 (program-paths) + 13/13 (career) = 33 tutor/assessment/career tests; `tsc -p tsconfig.functions.json` zero new errors in touched file (only pre-existing errors); eslint 0 errors; worker 265/265 (16 skipped) — `educator.test.ts` now expects `suggest`+`tutor-chat` enabled, `tutor-chat.test.ts` dormant check now `analyze`. Rollback: `git revert` + redeploy (stateless Pages functions, no data migration; legacy `ai-tutor-chat.ts.bak` kept as rollback artifact until window closes, not deployed).
- Live evidence: `tutor-chat` streaming unit green (started/delta/completed with execution identity, per-phase overrides 150/0.8→500/0.6); live model proof deferred — same `gpt-4o-mini` single-chain as policy, double-gated golden pattern. Watch: `text/event-stream` 200 rate, `token` throughput, `done` completion rate, `tutor_conversations` write success.

## Course-assessment hard cutover — eighth RPC feature, no flags (2026-09-12)

Status: **implemented + verified. Legacy prompt/retry + validation/shuffle deleted, manifest enabled, no flip flag anywhere.**

- What changed: worker `generate-course` manifest `enabled:false→true` (`src/agents/senior-educator/manifest.ts:36`); Pages `course-assessment.ts` is now RPC (cache `generated_external_assessment` `select`/`insert` preserved, `SYSTEM_PROMPT` interpolation + `EXACTLY N` system prompt + `Math.max(1200, count*180)` scaled cap deleted — worker `buildCourseQuestionsMessages` + `maxTokensForCount` owns it; `callOpenRouterWithRetry`/`repairAndParseJSON` + strict image/duplicate/empty validation + `correct_answer` fallback + `estimated_time` defaults + `sort(()=>Math.random()-0.5)` shuffle deleted, worker `filterCourseQuestions`/`repairCourseQuestions` owns it; `generateUUID` + `course_name`/`level`/`created_at` enrichment kept before insert to preserve DB row shape; `getAPIKeys` gate deleted, `AI_SERVICE_SECRET` now required via `issueExecutionAssertion` (`seniorEducator.generate-course`, `career_ai`); signature now `generateAssessment(env, courseName, level, questionCount, userId?, ports?)` for test injectability (supabase + `callWorker`); router `question-generation/[[path]].ts:210` now threads `userId` via `getContextUser(authContext).id` and maps worker `code:status` via `rpcErrorToHttpStatus` instead of blanket 500.
- Verification: manifest enabled; dormant-denial retargeted to `generate-aptitude` (`course-questions.test.ts:148`); Pages `skillpassport/functions/api/question-generation/__tests__/course.test.ts:1` 4/4 (cached no-spend, miss calls worker and caches, `FEATURE_ACCESS_DENIED` code propagation, missing wiring) + tutor-chat 5 + suggest 6 + growth-plan 5 + program-paths 4 = 24 question/tutor/assessment tests; `tsc -p tsconfig.functions.json` zero new errors in touched files; worker 265/265 (16 skipped) — `educator.test.ts` now expects `generate-course` enabled, `course-questions.test.ts` dormant check now `generate-aptitude`. Rollback: `git revert` + redeploy (stateless Pages functions, no data migration).
- Live evidence: `generate-course` has prior live golden green (`tests/golden/extended-slices.test.ts` `generate-course returns exactly the requested count` 2 questions); unit filter/repair green, dispatch wiring green. Watch: `generated_external_assessment` cache hit rate, 403/429 on `/api/question-generation/generate`, short-generation `INVALID_MODEL_OUTPUT` rate (never padded — Pages retries/serves cache).

## Aptitude hard cutover — ninth RPC feature, no flags (2026-09-12)

Status: **implemented + verified. Legacy 2-batch prompt + Levenshtein/image/refill deleted, manifest enabled, no flip flag anywhere.**

- What changed: worker `generate-aptitude` manifest `enabled:false→true` (`src/agents/senior-educator/manifest.ts:37`); Pages `career-aptitude.ts` is now RPC (canonical `career_assessment_ai_questions` pre-check `select … is learner_id null` preserved, `APTITUDE_CATEGORIES`/`SCHOOL_SUBJECT_CATEGORIES` counts, `STREAM_CONTEXTS` quirk (`mbbs`→`management`), batch 25+25 split, `calculateSimilarity` 0.95 + image keywords + option dedupe + explanation auto-correct + 50% buffer refill deleted — worker `categoriesFor`/`splitBatches`/`resolveStreamContext`/`filterAptitudeQuestions` + refill owns it; `generateUUID` + `stream_id`/`grade_level`/`created_at` enrichment kept before `get_or_create_shared_questions` RPC to preserve DB row shape and shared-canonical semantics; `getAPIKeys` gate deleted, `AI_SERVICE_SECRET` via `issueExecutionAssertion` (`seniorEducator.generate-aptitude`, `career_ai`); signature now `generateAptitudeQuestions(env, streamId, questionsPerCategory, learnerId, attemptId, gradeLevel, userId?, ports?)` for injectability (supabase + `callWorker`); router `question-generation/[[path]].ts:132` now threads `userId` via `getContextUser(authContext).id` and maps `code→status` via `rpcErrorToHttpStatus` instead of blanket 500.
- Verification: manifest enabled; dormant-denial retargeted to `generate-knowledge` (`course-questions.test.ts:148`, `aptitude-questions.test.ts:217`); Pages `skillpassport/functions/api/question-generation/__tests__/aptitude.test.ts:1` 4/4 (canonical reuse no-spend, miss calls worker and persists via RPC, `FEATURE_ACCESS_DENIED` propagation, missing wiring) + course 4 + tutor-chat 5 + suggest 6 + growth-plan 5 + program-paths 4 = 28 question/tutor/assessment tests; `tsc -p tsconfig.functions.json` zero new errors; worker 265/265 (16 skipped) — `educator.test.ts` now expects `generate-aptitude` enabled (6 enabled), `course-questions.test.ts` + `aptitude-questions.test.ts` dormant checks now `generate-knowledge`. Rollback: `git revert` + redeploy.
- Live evidence: `generate-aptitude` runner unit green (50 across 2 batches with sequential ids, refill short once then fail); dispatch wiring green; prior policy already live-proven via `generate-course` sibling. Watch: `career_assessment_ai_questions` canonical reuse rate, 403/429, refill `INVALID_MODEL_OUTPUT` short rate (never padded).

## Knowledge hard cutover — tenth RPC feature, no flags (2026-09-12)

Status: **implemented + verified. Legacy prompt/retry + Levenshtein/refill deleted, manifest enabled, no flip flag anywhere.**

- What changed: worker `generate-knowledge` manifest `enabled:false→true` (`src/agents/senior-educator/manifest.ts:38`); Pages `career-knowledge.ts` is now RPC (canonical `career_assessment_ai_questions` pre-check `select … is learner_id null` preserved, forced 20 count (`STREAM_KNOWLEDGE_QUESTION_COUNT`) + `requestedQuestionCount` ignore log preserved, `usesDynamicTopics` (`isCollegeLearner || gradeLevel==='higher_secondary'`) branch + yearly `marketDemandBlock` (`2026` 40% current) + 1×20 vs 2×10 split deleted — worker `knowledgeBatchPlan`/`buildKnowledgeBatchMessages` + yearly inject owns it; `callOpenRouterWithRetry`/`repairAndParseJSON` + Levenshtein 0.95 + image + dedupe + option validation + refill deleted, worker `filter`/`refill` owns it; `generateUUID` + `stream_id`/`stream_name`/`created_at` enrichment kept before `get_or_create_shared_questions` RPC to preserve DB row shape and shared-canonical semantics; `getAPIKeys` gate deleted, `AI_SERVICE_SECRET` via `issueExecutionAssertion` (`seniorEducator.generate-knowledge`, `career_ai`); signature now `generateKnowledgeQuestions(env, streamId, streamName, topics, questionCount, learnerId, attemptId, gradeLevel, isCollegeLearner, userId?, ports?)` for injectability (supabase + `callWorker`); router `question-generation/[[path]].ts:188` now threads `userId` via `getContextUser(authContext).id` and maps `code→status` via `rpcErrorToHttpStatus`.
- Verification: manifest enabled; dormant-denial retargeted to `generate-aptitude-stream` (`course-questions.test.ts:148`, `aptitude-questions.test.ts:217`, `knowledge-questions.test.ts:150`); Pages `skillpassport/functions/api/question-generation/__tests__/knowledge.test.ts:1` 5/5 (canonical reuse no-spend, miss calls worker and persists via RPC with `isCollegeLearner` true, forced 20, `FEATURE_ACCESS_DENIED` propagation, missing wiring) + aptitude 4 + course 4 + tutor-chat 5 + suggest 6 = 28 question/tutor/assessment tests; `tsc -p tsconfig.functions.json` zero new errors; worker 265/265 (16 skipped) — `educator.test.ts` now expects `generate-knowledge` enabled (7 enabled), `knowledge-questions.test.ts` dormant check now `generate-aptitude-stream`. Rollback: `git revert` + redeploy.
- Live evidence: `generate-knowledge` runner unit green (20 in 1 dynamic batch, 2×10 static, refill once then fail, topics quirk `[]`→static, yearly market block 2026); dispatch wiring green. Watch: `career_assessment_ai_questions` canonical reuse rate, `usesDynamicTopics` branch, 403/429, short `INVALID_MODEL_OUTPUT` (never padded).

## Streaming-aptitude hard cutover — eleventh RPC feature, no flags (2026-09-12)

Status: **implemented + verified. Legacy 2-batch prompt + per-question validation/streaming deleted, manifest enabled, no flip flag anywhere.**

- What changed: worker `generate-aptitude-stream` manifest `enabled:false→true` (`src/agents/senior-educator/manifest.ts:40`); Pages `streaming.ts` is now RPC (stream validation via `personal_assessment_streams` + grade reconcile preserved, SSE framing `progress`/`question`/`complete`/`warning`/`error` preserved, `get_or_create_shared_questions` + `is_new:false` race warning + missing-grade skip preserved, `generateUUID` per-question stamping preserved; 2-batch `callOpenRouterWithRetry` + variant `APTITUDE_CATEGORIES` 8/8/8/6/20 + variant context chain (`science pcm/pcb/pcms` first, `mbbs→medical` differs from non-streaming `management`) + image/duplicate validation deleted — worker `streamingCategoriesFor`/`splitBatches`/`resolveStreamingContext`/`filterStreamingQuestions` owns it; `getAPIKeys` gate deleted, `AI_SERVICE_SECRET` via `issueExecutionAssertion` (`seniorEducator.generate-aptitude-stream`, `career_ai`); signature now `handleStreamingAptitude(request, env, context?, ports?)` for injectability (`adminSupabase` + `supabase` + `callWorker`); router `question-generation/[[path]].ts:148` now threads `authContext` and maps `code→status` via `rpcErrorToHttpStatus` instead of blanket 500; worker is bounded (returns validated set, Pages frames `progress`/`question`/`complete`/`warning`) — SSE emission stays in Pages by design (recorded source defect `maxTokens 500` truncation fixed via scaled cap shared with every other generation slice).
- Verification: manifest enabled; dormant-denial retargeted to `summarize-video` (`course-questions.test.ts:148`, `aptitude-questions.test.ts:217`, `knowledge-questions.test.ts:150`, `streaming-aptitude.test.ts:158`); Pages `skillpassport/functions/api/question-generation/__tests__/streaming.test.ts:1` 6/6 (success streams questions + completes, `is_new:false` warning, 400 no-spend ×3, unknown stream 400 no-spend, worker denial error event, 405) + knowledge 5 + aptitude 4 + course 4 = 19 question tests; `tsc -p tsconfig.functions.json` zero new errors; worker 265/265 (16 skipped) — `educator.test.ts` now expects `generate-aptitude-stream` enabled (8 enabled), all dormant checks now `summarize-video`. Rollback: `git revert` + redeploy.
- Live evidence: `generate-aptitude-stream` runner unit green (50 across 2 batches, light validation, `{{STREAM_NAME}}` never interpolated, cross-batch duplicates kept, refill absent — never padded); dispatch wiring green. Watch: `text/event-stream` 200 rate, `question` throughput, `complete` rate, canonical race `warning` rate, 403/429.

## Generate-material hard cutover — twelfth RPC feature, no flags (2026-09-12)

Status: **implemented + verified. Legacy educator single/two-pass generation deleted, manifest enabled, no flip flag anywhere.**

- What changed: worker `generate-material` manifest `enabled:false→true` (`src/agents/senior-educator/manifest.ts:44`); Pages `ai-tutor-chat.ts` educator path is now RPC (educator 403 without `worksheetConfig`/`lessonPlanConfig`, `learner_type` teacher override, 2-use `hasReachedLimit`/`incrementGenerationCount`, `buildCourseContext` with 500-char lesson truncation + ≤3 key points + resource names now in worker prompt pack, last-6 history tail, `messageCount` = full persisted length for phase temp, `append_tutor_messages` / `tutor_conversations` insert, title generation 60 tok/0.5 preserved; single-pass `buildSystemPrompt` + worksheet/lesson-plan template dispatch + two-pass outline (800 silent) + final (2000 streamed) `fetch` deleted — worker `runEducatorMaterialTurn` (phase temp single-pass, fixed 0.7 both two-pass calls, user-only outline/final messages) owns it; `getAPIKeys` upfront gate deleted (title generation now best-effort when key missing), `AI_SERVICE_SECRET` via `issueExecutionAssertion` (`seniorEducator.generate-material`, `career_ai`); house `ChatEvent` (`started/delta/completed/failed`) → legacy `token/done/error` SSE adapter shared with learner path; signature now `handleAiTutorChat(context, ports?)` with `callMaterialWorker` stub; `buildLessonPlanPrompt` + `getConversationPhase` imports removed as dead). Learner `tutor-chat` path untouched.
- Verification: manifest enabled; dormant-denial retargeted to `summarize-video` (`educator-material.test.ts:329`); Pages `skillpassport/functions/api/ai-tutor/__tests__/chat.test.ts:146` 4/4 new material tests (worker delta→token/done, `messageCount` 8 + history tail 6, 403 denial mapping, 503 missing wiring) + 5/5 learner = 9/9; `tsc -p tsconfig.functions.json` only the 2 pre-existing baseline errors in this file (verified via `git stash` HEAD comparison: `request`/`data` on `TypedContext`); eslint matches file standard (test-file `any` + `catch {}` patterns identical to all prior cutover tests); worker 265/265 (16 skipped) — `educator.test.ts` now expects `generate-material` enabled (9 enabled), all educator dormant checks now `summarize-video`/`analyze`. Rollback: `git revert` + redeploy (stateless Pages functions, no data migration).
- Live evidence: `generate-material` runner unit green (single-pass phase temp + 2000 override, two-pass outline grounding + outline-failure path, non-educator denial); dispatch streaming + duplicate-pointer green; lesson-plan prompt packs green (6 worksheet + 4 lesson-plan templates). Watch: `text/event-stream` 200 rate on educator generations, `token` throughput, `done` completion rate, 2-use limit 403 rate, `tutor_conversations` write success.

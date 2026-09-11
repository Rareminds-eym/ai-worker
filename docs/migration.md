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
- Shared secret name: `AI_ASSERT_SECRET` (dev placeholder only; production value via controlled secrets, never in repo).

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
- Pages (skillpassport, zero caller changes): `functions/api/ai/lib/aiBinding.ts` (typed binding, per-request accessor, extended CODE→status map incl. 403/409/504), `functions/api/ai/lib/assertion.ts` (HMAC mint mirroring worker format; structural WebCrypto typing after finding no house crypto pattern), `functions/api/ai/__tests__/aiBinding.test.ts` 5/5 ✅, `AI_SERVICE` binding in `wrangler.toml`, `--service AI_SERVICE=ai-api#AiService` in `pages:dev`, `AI_ASSERT_SECRET` documented in `.dev.vars.example`, `file:` dep installed, vitest alias added.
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
| — | Educator generation (worksheet/lesson-plan), orchestrator front door | Not started, in blueprint order | — |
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

## Decommission rule (applies per feature, only after successful migration)

A feature is "successfully migrated" only when: goldens green on live models, dual-run diff clean, flag cutover on staging, rollback drill passed, rollback window complete. Then, and only then, for that feature:

1. **Route the caller through RPC.** Point the Pages handler at `getAiWorker(env)` (`AI_SERVICE` binding); request/response shapes already match by contract — no reshaping at the call site.
2. **Delete the old application logic.** Remove the handler's provider calls, prompt assembly, retry/fallback code, and any now-dead helpers it solely owned. Leave auth, validation, persistence, and response shaping untouched.
3. **Delete dead browser/client code.** Remove SDK imports, direct provider calls, and exposed keys for that capability; verify the bundle no longer contains them.
4. **Caller audit.** `rg` the old symbols/route across the repo — zero remaining callers (including tests, docs examples, and seed scripts) before deletion merges.
5. **Alignment check.** RPC method name, feature enum value, wire version, error-code mapping, SSE event shapes, model chain, token caps, and budget policy must match `ai-protocol` + worker manifest + this record. Any mismatch blocks the deletion.
6. **Record it here.** Mark the feature decommissioned with commit reference, date, and rollback-window expiry.

Forbidden: deleting before activation, deleting shared helpers still used by unmigrated features (`ai-config.ts` stays until its last caller migrates), batch-deleting multiple features in one change, and removing the legacy path while its rollback flag is still armed.

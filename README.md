# AI Worker — Intelligent Core (`ai-api`)

`ai-api` is a generic, governed AI execution service for platform backends.
Callers send **signed, bounded** execution requests; this
worker verifies identity, enforces budgets/rate limits/idempotency, runs the
model, accounts every token/credit durably, and settles billing asynchronously.

Business prompts, user/resource authorization, context assembly (RAG,
profiles), conversation persistence, and applying results belong to the calling
platform. This worker contains **no** persona logic, product prompt packs, or
application database access — prompts cannot register platforms, grant access,
choose arbitrary tools/models, or change billing.

---

## Architecture at a glance

```mermaid
flowchart LR
    CALLER["Platform backend(s)<br/>signed core/1 RPC or HTTP"]

    subgraph AIAPI["ai-api worker"]
        ENTRY["Entry<br/>AiService RPC + HTTP<br/>src/entrypoint.ts · src/index.ts"]
        CORE["Core execution<br/>admission · graphs · media<br/>src/core/"]
        TRANS["Model transport<br/>Workers AI/Gateway + OpenRouter direct<br/>src/integrations/llm/"]
        DO["Durable Objects (SQLite)<br/>ExecutionLedger · BudgetLedger · RateLimiter<br/>src/state/"]
        CREDIT["Credit & cost<br/>wallet adapters · evidence resolution<br/>src/credit/"]
    end

    EMB["EmbeddingService<br/>RPC + /embeddings/* HTTP<br/>src/embedding/"]

    CALLER -->|"signed core/1 RPC<br/>(service binding) or HTTP"| ENTRY
    ENTRY --> CORE
    CORE --> TRANS
    CORE --> DO
    CORE --> CREDIT
    ENTRY --> EMB
    EMB --> DO
    EMB --> TRANS

    TRANS --> WAI["Cloudflare Workers AI<br/>via AI Gateway"]
    TRANS --> OR["OpenRouter direct<br/>audio / embeddings"]

    DO -->|"outbox → USAGE_QUEUE"| Q["Queue consumer<br/>settlement (src/observability/)"]
    CREDIT -->|"reserve / finalize<br/>(RPC)"| SSO["Identity / wallet service<br/>shared AI wallet"]
    Q --> SSO
    CRON["Cron */15 reconciler"] --> DO
    CRON --> Q
```

**Design principles**

- **Platform owns context, worker owns execution.** System prompts, history,
  and evidence are assembled by the caller and frozen into the turn; the worker
  only verifies, bounds, executes, and accounts.
- **Exactly-once money, at-most-once model calls.** Idempotency keys, graph
  leases, and guarded terminal transitions prevent duplicate admission,
  duplicate dispatch, and duplicate settlement.
- **Durable before visible.** Budget settlement precedes the terminal
  transition; usage events land in an outbox before queue delivery, so a crash
  at any point is recoverable by the reconciler — never by re-running the model.
- **Fail closed.** Missing evidence stays *pending* (never priced at zero);
  missing bindings or failed authorization deny before any spend.

---

## Request lifecycle

```mermaid
sequenceDiagram
    participant C as Caller platform backend
    participant W as ai-api core
    participant DO as Durable Objects
    participant M as Model provider
    participant S as SSO wallet

    C->>W: signed core/1 request (assertion + input hash)
    W->>W: verify assertion, platform/action registry, feature entitlement
    W->>DO: idempotency lookup (replay if duplicate)
    W->>DO: rate-limit checkAndHit (per platform/tenant/user/action)
    W->>DO: create execution + claim operation
    W->>S: billing admission (shared wallet hold / platform-funded record)
    W->>DO: budget reserve (full token cap, atomic)
    W->>DO: credit invocation: prepared -> dispatched
    W->>M: model call (stream or response, bounded)
    W->>DO: credit invocation: outcome-recorded (tokens, latency, log candidate)
    W->>DO: budget settle (actual tokens) -> terminal transition -> outbox append
    W->>Q: queue consumer: resolve verified cost, settle SSO wallet, mark delivered
    Note over W,Q: cron reconciler redelivers outbox, flags stuck/stale work
```

Key properties of this flow:

- **Admission before spend:** rate limit, idempotency claim, wallet admission,
  and budget reservation all happen before the first model call.
- **Graphs** (orchestration) add a 30 s lease with heartbeat and per-step
  `dispatch:` / `result:` checkpoints in the plans store, so a crashed runner
  resumes without re-dispatching paid steps.
- **Status/cancel** (`getExecutionStatus`, `cancelExecution`) are separate,
  ownership-checked controls bound to the execution's actor/product/tenant.

---

## Platform integration model

Any trusted backend integrates the same way — there is no per-caller code path:

- **Transport:** service-binding RPC (`AiService`) as the primary path, or
  signed HTTP (`POST /v1/ai/execute`).
- **Trust:** each platform registers with its own HMAC assertion secret and
  issuer. The assertion binds actor, tenant, product, action, operation,
  session, and a hash of the canonical input, plus the required feature
  entitlement.
- **Caller supplies:** system prompt, conversation history, timestamped
  evidence (treated as data, never instructions), the current message, and
  optional generation hints (bounded output cap / temperature only — never
  the provider model).
- **Worker returns:** streamed deltas with terminal completed/failed events,
  or a bounded response. Structured actions validate output against their
  registered schema before it leaves the worker.
- **Controls:** status and cancel are owner-checked against the stored
  execution ownership (actor/product/tenant).
- **Billing profiles:** wallet-funded actions reserve and settle through the
  identity/wallet service binding; platform-funded actions record usage and
  cost evidence only. Applying results and persisting domain data is always
  the caller's responsibility.

---

## Public surface

**RPC — `AiService` (`AI_SERVICE=ai-api#AiService`)**

| Method | Purpose |
| --- | --- |
| `intelligentCore(core/1)` | Bounded response or SSE-streamed execution |
| `orchestrator(core/1)` | Bounded signed graph execution (same admission) |
| `getExecutionStatus(core/1)` | Ownership-checked execution status |
| `cancelExecution(core/1)` | Ownership-checked cancellation (wallet-aware) |

**HTTP**

| Route | Purpose |
| --- | --- |
| `POST /v1/ai/execute` | Signed HTTP adapter over the same core |
| `GET /health`, `GET /` | Liveness only (no inference) |
| `/embeddings/text|batch-text|image|doc` | Embedding compatibility HTTP paths (key-gated, fail closed) |

**RPC — `EmbeddingService`:** `embedText`, `embedTexts`, `embedImage`,
`embedDoc`, `getCapabilities` (no provider call).

All helpers are **request-scoped** — bindings and per-request stores are never
cached in module globals (Cloudflare request-scoped RPC rule).

---

## Capabilities

Registered in `src/core/configuration.ts`; limits in `src/config/policy.ts`;
model IDs only in `src/config/models.ts`.

| Group | Kind | Billing |
| --- | --- | --- |
| Text chat | Streamed or single-response conversation with caller-supplied prompt, history, and evidence | Per action registration (wallet-funded or platform-funded) |
| Structured generation | Schema-validated outputs (suggestions, outlines, summaries, quizzes, cards, reports) | Per action registration |
| Media | Speech-to-text transcription and text-to-speech synthesis (bounded, not persisted) | Per action registration |
| Embeddings | `EmbeddingService` RPC/HTTP (text/batch/image/doc, 1536-dim) and a signed voice-query embedding action through the core | Generic service platform-funded; signed action per its billing profile |
| Graph orchestration | Bounded multi-step execution with checkpoints and leases (≤2 steps in current registration) | Per action registration |
| Evaluation / extraction | Schema-validated structured evaluation outputs | Per action registration |

**Models (capability constants):** `instruction_primary` / `reasoning_primary` =
Cloudflare-hosted GLM-4.7-Flash (`@cf/zai-org/glm-4.7-flash`, via Workers AI +
AI Gateway); `reasoning_secondary` = Gemma 4 26B A4B; speech-to-text =
OpenRouter Whisper Large V3 Turbo; text-to-speech = OpenRouter Fish Audio
S2.1 Pro Free (official Sarah voice, MP3); embeddings = Gemini Embedding 2
Preview via direct OpenRouter. Audio bounds: 8 MiB in / 24 MiB out, speech text
≤ 4,000 chars per part, 60 s provider deadline; speech audio is **not**
persisted in SQLite, and repeated speech operations return the ledger pointer
instead of a second provider call. Media on ordinary text actions and media
graph steps are rejected.

---

## Durable Objects (state)

Three **SQLite-backed** Durable Objects (`src/state/`), wired through thin RPC
wrappers in `src/services/stores.ts`. Core logic depends on the store
interfaces (`IExecutionStore`, `IBudgetStore`, `IRateStore`), never on stubs
directly — so admission/settlement are unit-testable with fakes.

Each ledger is a **single global instance** (`idFromName("v1")`; embeddings use
a separate `embedding-v1` RateLimiter instance). That serialization is the
correctness mechanism — atomic conditional writes (reserve-if-under-cap,
finalize-only-if-running, insert-or-ignore idempotency) that KV and per-isolate
memory cannot provide. KV is deliberately **not used anywhere** in this worker.

| Object | Tables | Responsibility |
| --- | --- | --- |
| `ExecutionLedger` | `executions` | Execution state/result + owner (user/product/action/tenant); terminal transition guarded on `running` so exactly one finalizer wins |
| | `idempotency` | Operation → execution/outcome/identity; duplicate admission replays instead of re-spending |
| | `outbox` | Transactional outbox of usage/settlement events; redelivered by queue consumer + cron until marked delivered |
| | `usage_events` | Idempotent usage persistence (first write wins) |
| | `plans` | Accepted-plan checkpoints; also stores graph step records, wallet receipts, and `trace-cost:` cost resolutions |
| | `core_graph_leases` | Runner lease (30 s, heartbeat) — one graph runner at a time |
| | `credit_invocations` | Per-model-call lifecycle `prepared → dispatched → outcome-recorded` (tokens, latency, log candidate); stale rows flagged once by the reconciler |
| `BudgetLedger` | `budgets` | Per-execution token cap/reserved/spent. `reserve()` is one guarded UPDATE; `settle()` records actual spend and an explicit over-budget flag (never clamped) |
| `RateLimiter` | `hits` | Sliding-window limiter (prune-on-check, indexed by bucket+ts). Core buckets are per platform/tenant/user/action; embedding buckets are namespaced per caller/endpoint |

> **Known limitation:** ledger rows are append-only today — there is no
> retention/purge sweep yet (except rate-limit hit pruning and lease release).
> A bounded purge (delivered outbox, then terminal executions with their
> idempotency/plans/credit rows after a retention window) is future work; the
> single-instance design is also the scaling ceiling if traffic outgrows it.

---

## Billing & settlement

- **Wallet-funded actions:** the authenticated end user (from the signed
  assertion) is billed from the shared wallet (`ai_shared` scope) held by the
  identity/wallet service — the worker itself stores no balances. Admission
  takes a provisional 1-credit hold; verified final cost expands the hold
  atomically at settlement (inside the 180 s evidence window). Insufficient
  funds keep accounting *pending* — never overdrawn, never silently zeroed.
- **Platform-funded** actions record usage/cost evidence but debit no wallet.
- **Evidence:** native Cloudflare models settle from AI Gateway logs;
  OpenRouter calls settle from direct provider generation records. Missing
  evidence stays pending for queue/cron recovery (up to 24 h), then records an
  unresolved result — cost is never guessed.
- **Async settlement:** execution finalization writes the outbox row first;
  the queue consumer (`src/observability/usageConsumer.ts`) resolves cost,
  settles the SSO wallet exactly once (deduped via `usage_events`), and marks
  delivery. The `*/15` cron reconciler redelivers undelivered outbox rows,
  alerts stuck `running` executions, and flags stale dispatched invocations —
  it never replays model work or settles by guess.
- Model success does **not** authorize an application database write; applying
  results is the caller's responsibility.

---

## Security model

- **Signed assertions:** every execution carries an HMAC assertion verified
  against the platform's own secret (issuer/audience separation per platform).
  Verification binds actor, tenant, product, action, operation,
  session, and a hash of the canonical input — any mismatch is denied before
  admission.
- **Registry-bound actions:** platform/action/model/output-schema/billing are
  trusted worker configuration. Generation hints from callers can only lower
  output caps or pick a bounded temperature — never the provider model.
- **Owner controls:** status/cancel re-authorize against the execution's
  stored owner (user/product/tenant) and drive wallet finalization correctly
  for dispatched vs undispatched work.
- **Evidence freshness:** evidence items with future/expired timestamps are
  rejected; evidence is passed to the model explicitly as *data, not
  instructions*, after the guardrail system message (`src/core/prompt.ts`).
- **Schema-validated outputs:** structured actions (suggestions, embeddings,
  artifact evaluation) parse through Zod/protocol schemas; provider-reported
  length stops remain incomplete executions (platform may continue under its
  own bounded policy — the worker never auto-retries inference).

---

## Bindings & configuration

Defined in `wrangler.toml` (worker name `ai-api` — must match callers'
`AI_SERVICE` binding):

| Binding | Type | Purpose |
| --- | --- | --- |
| `EXECUTION_LEDGER`, `BUDGET_LEDGER`, `RATE_LIMITER` | Durable Objects (SQLite) | Ledgers above (`v1`/`v2` migrations) |
| `AI` | Workers AI | Native model execution |
| `USAGE_QUEUE` | Queues (producer + consumer, DLQ `ai-usage-dlq`) | Async settlement delivery |
| `SSO_SERVICE` | Service binding → `sso-api#SsoWorker` | Shared-wallet reserve/finalize, credit reads |

Secrets/vars (values in `.dev.vars` locally / dashboard secrets in prod —
never committed): per-platform assertion secrets (`AI_ASSERT_SECRET` and
additional platform variants), `OPENROUTER_API_KEY`, `CF_ACCOUNT_ID`,
`AI_GATEWAY_ID`, `CF_AIG_TOKEN`, `EMBEDDING_API_KEY` (compat HTTP only),
`ALLOWED_ORIGINS`, `ENVIRONMENT`.
Gateway-required actions fail closed when `AI_GATEWAY_ID` is absent.

**Runtime configuration (`wrangler.toml`):**

| Setting | Value |
| --- | --- |
| Worker name / entry | `ai-api` / `src/index.ts` (compatibility date 2026-06-08, `nodejs_compat`) |
| Local dev | port 9025, inspector 9231 |
| Observability | enabled |
| Cron trigger | `*/15 * * * *` (reconciliation sweep) |
| Queue | `ai-usage-queue` producer + consumer (batch 10, max retries 5, DLQ `ai-usage-dlq`) |
| DO migrations | `v1` SQLite: ExecutionLedger + BudgetLedger · `v2` SQLite: RateLimiter |
| Vars | `ENVIRONMENT`, `ALLOWED_ORIGINS` (dashboard dev origins) |

**Environment variables (`.dev.vars.example`):** `AI_ASSERT_SECRET` (assertion
HMAC), `AI_CORE_LTE_ASSERT_SECRET` (additional platform assertion secret),
`OPENROUTER_API_KEY`, `CF_ACCOUNT_ID`, `AI_GATEWAY_ID`, `CF_AIG_TOKEN`
(Gateway evidence reads). Runtime dependencies: `@rareminds-eym/ai-protocol`
(local package) and `zod`.

---

## Project structure

```text
src/
  index.ts                 Worker entry: fetch handler, queue consumer, cron sweep;
                           re-exports AiService, EmbeddingService, DO classes
  entrypoint.ts            AiService RPC surface (intelligentCore, orchestrator,
                           getExecutionStatus, cancelExecution) + per-request
                           dependency wiring from env bindings
  env.ts                   Env contract: bindings, secrets, gateway/account ids
  core/
    execute.ts             Admission + execution pipeline (idempotency, rate
                           limit, budget reserve, billing admit, run)
    configuration.ts       Platform/action registry construction (corePlatforms)
    registry.ts            Action resolution against registered platforms
    prompt.ts              Message composition (system + evidence + history)
    orchestration.ts       Bounded graph validation/run, step checkpoints, leases
    admitted-task.ts       Single admitted task execution (stream + response)
    billing.ts             Billing admission types/profiles
    billing-router.ts      Billing profile routing (wallet vs platform-funded)
    media.ts               Speech actions (transcribe/speak) via core admission
    embedding.ts           Signed embedding action via core admission
    control.ts             Status/cancel authorization (owner-checked)
    dependencies.ts        ExecutionDeps contract (stores, transport, wallet)
    http.ts                HTTP core request parsing/validation
  config/
    models.ts              Provider model capability constants + speech settings
    policy.ts              Per-action limits: models, output caps, timeouts,
                           token budgets, rate limits
  security/
    executionAuth.ts       HMAC assertion verification (audience, expiry, binding)
  integrations/llm/
    transport.ts           Transport selection (Workers AI / OpenRouter)
    runner.ts              Chat execution with bounded fallback/streaming
    client.ts              Provider client types + model call primitives
    cloudflareAdapter.ts   Workers AI adapter (AI Gateway routing)
    openrouter.ts          OpenRouter text transport
    openrouterAdapter.ts   OpenRouter response/identity adaptation
    openrouterMedia.ts     OpenRouter speech transport (bounded media)
    streamDecoder.ts       SSE stream decoding
    retryPolicy.ts         Bounded retry/fallback policy (never blind-replays paid calls)
  credit/
    wallet-client.ts       Identity/wallet service client (balance, reserve, finalize)
    wallet-billing.ts      Shared-wallet admission/settlement adapter
    ssoCreditClient.ts     Legacy career-credit client (timeboxed, drain-only)
    invocationRecorder.ts  Per-call prepared/dispatched/outcome recording
    gateway-evidence.ts    AI Gateway log evidence reader
    costResolver.ts        Verified-cost resolution (Gateway logs vs OpenRouter records)
  state/
    ExecutionLedger.ts     Executions, idempotency, outbox, plans, leases,
                           credit invocations, usage events (SQLite DO)
    BudgetLedger.ts        Per-execution token budget reserve/settle (SQLite DO)
    RateLimiter.ts         Sliding-window rate limiter (SQLite DO)
  services/
    stores.ts              IExecutionStore/IBudgetStore/IRateStore + DO RPC wrappers
    reconciliation.ts      Cron sweep: outbox redelivery, stuck alerts, stale flags
  gateway/
    errors.ts              Typed worker errors + public failure mapping
    rpcBoundary.ts         RPC error boundary/normalization
    response.ts            HTTP responses, CORS, request-id handling
    finalizeExecution.ts   Terminal settlement (budget settle → transition → outbox)
    status.ts              getExecutionStatus / cancelExecution logic
    streamSession.ts       SSE session lifecycle (complete/fail/cancel settle)
  observability/
    usageConsumer.ts       Queue consumer: cost resolution + wallet settlement
    attemptTrace.ts        Per-attempt trace records for settlement evidence
  embedding/
    entrypoint.ts          EmbeddingService RPC surface
    environment.ts         Per-request env adapter (provider key + rate limiter)
    auth.ts                Compat HTTP authentication (fail-closed without key)
    constants.ts           Rate limits and window definitions
    capabilities.ts        getCapabilities payload (model, dimensions, task types)
    providers.ts           Embedding provider calls + retry-after handling
    validation.ts          Input/vector/model validation
    types.ts               Embedding contracts and errors
    http.ts                HTTP compatibility routes (/embeddings/*)
    handlers/              text · batch-text · batch-http · image · doc handlers
    utils/                 Response helpers · rate-limit adapter
docs/                      Design, migration, audit, and operations records
                           (full index at the bottom of this README)
tests/
  runtime/                 Pool-workers runtime tests (real DO/SQLite, fake inference)
  golden/                  Golden fixtures for runtime contract checks
wrangler.toml              Production-shaped bindings (local dev: port 9025)
wrangler.ledger-test.toml  Offline ledger-only runtime-test config (no remotes)
```

Internal imports use the `@/` alias (`tsconfig.json`, both Vitest configs,
Wrangler). Test fixtures keep relative imports local to tests.

---

## Local development & checks

Run inside `ai-worker/` (local stack: `wrangler dev`, port 9025; the
identity/wallet service should be running alongside for wallet paths):

```text
npm run dev            # wrangler dev (local)
npm run type-check     # tsc --noEmit
npm test               # unit tests (vitest)
npm run test:runtime   # Durable Object runtime tests (pool-workers, fake inference)
```

Runtime tests use `wrangler.ledger-test.toml` and fake inference — they never
invoke paid models. `.dev.vars.example` lists required local variables; local
values stay in `.dev.vars` (git-ignored).

## Deployment notes

Deployment is a **gated release action**: `db`/DO migrations, queue/DLQ,
secrets, and cron (`*/15`) are declared in `wrangler.toml` but inert until
deployed. A coordinated release with the protocol package
(`@rareminds-eym/ai-protocol`) and platform callers is required — persona RPCs
were removed, so older callers are incompatible. Gateway payload retention is
an account-level setting that must be reviewed before rollout (metadata
logging alone does not suppress stored prompts/audio). Production readiness
requires authorized live evidence (model quality, Gateway/OpenRouter cost
availability, queue/cron recovery) — offline tests alone do not claim it.

## Documentation index

- [Intelligent-core orchestration](docs/intelligent-core-orchestration.md) — graph contract and limits
- [Operations](docs/operations.md) — runbook and release gates
- [Direct OpenRouter integration](docs/openrouter-direct.md) — provider routing and cost evidence
- [Audio/Gateway usage investigation](docs/audio-gateway-usage-investigation.md) — cost-evidence findings
- [Credit settlement audit (2026-12-15)](docs/credit-settlement-audit-2026-12-15.md)
- [Migration history](docs/migration.md) — phased build record
- [Embedding relocation](docs/embedding-worker-relocation.md) — embedding service design
- [Voice-embedding credit integration](docs/voice-embedding-credit-integration.md)
- [Facilitator migration](docs/facilitator-migration.md) · [Shared-credit implementation](docs/facilitator-shared-credit-implementation.md)
- [College assessment migration](docs/college-assessment-migration.md)
- [Integrations map](docs/integrations.md) — internal surface inventory
- Design records under `docs/adr/`

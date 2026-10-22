# AI Worker: architecture, file skeleton and application migration

Current V2 design: [V2.md](V2.md). Current implementation, paused/deferred work and verification: [V2-Progress-Register.md](V2-Progress-Register.md). These are the only active V2 records. The earlier architecture below is reference material; its direct-persona entry and worker-owned product-prompt decisions are superseded by V2.

Status: final architecture blueprint, revision 1.1 (2026-09-10; audit corrections). Finalization applies to the design and ownership decisions; this document does not implement or certify the worker, application migration or production readiness. Per-action contracts and operational values in Section 12 remain mandatory implementation gates.

Consistency reviewed: 2026-09-10 across the six runtime identities, dual-entry contracts, tools, context, Workflows and migration gates. Earlier source inventories remain migration evidence to recheck at cutover, not a fresh deployment audit. Scope: SkillPassport and LTE, using named RPC contracts, one internal execution gateway, a prompted orchestrator, personalized domain specialists, durable Workflows and end-to-end tracing. Deployment and database state are not verified by this document.

This document consolidates the interface decisions from the discussion and the supplied 24 groups of architecture rules. It replaces the generic `run()` interface recommendation in [the earlier coordinator plan](ai-worker-coordinator-plan.md) for this proposal. Existing plans remain historical references, not evidence that their migration or performance claims have been implemented.

## 1. Decision and ownership

**Build one independently deployable `ai-worker/` application (`ai-api`). Expose five persona RPC methods with the feature inside the call, plus the governed `orchestrator()` front door and infrastructure/control methods. Every call enters the same internal gateway.**

RPC is transport and the public service contract. The gateway is internal execution policy, not another Worker or another network hop. One orchestrator has its own versioned system prompt: it interprets the task and authorized actor context, proposes assignments to registered specialists, and combines their results. Code validates and executes its proposed plan. Each specialist has its own prompt and related responsibilities across features. Tools access approved services; Workflows persist long-running orchestration.

**Naming clarification:** there is one execution gateway, `gateway/agent/`. Provider calls use the **model client** in `integrations/llm/`; it handles transport, parsing, timeouts and selective retries within the execution's remaining budget. It is not a second admission gateway and cannot authorize an action or increase its budget. The internal `gateway/crud/` component is data-access policy for approved tools, not another execution entrypoint. No separate Cloudflare AI Gateway product is implied by these names.

| Component | Owns | Does not own |
|---|---|---|
| Browser | Input forms, chat rendering, pending-job UI | Provider keys, trusted identity, authorization decisions |
| SkillPassport Pages/services | Authentication, feature access, ownership, attempts, conversations, reports and business writes | Provider calls and agent orchestration after cutover |
| LTE Pages/services | Authentication, uploads, submission lifecycle, evaluation application, progress and XP | Provider calls and durable AI orchestration after cutover |
| AI RPC entrypoint | Named, versioned action contracts | Independent copies of access/spend checks |
| Internal execution gateway | Trusted context validation, authorization, limits, idempotency admission, tracing and execution finalization | Unrestricted CRUD or business publishing |
| Orchestrator | Prompted task interpretation, specialist assignment, result synthesis; validated scheduling and shared budgets | Inventing agents, granting permissions, changing authoritative scores or business decisions |
| Domain agent | One reasoning responsibility, declared tools, validated outputs | Direct database access or unrestricted networking |
| Workflow | Durable steps, retries, cancellation and recovery | Awarding XP directly or treating model output as approval |
| Approved app services | Scoped data access and transactional business mutations | Trusting agent-supplied roles, tenant IDs or SQL |
| SSO | Identity and commercial subscription/add-on authority | AI prompt execution |

Existing feature entitlement policy, including the deliberately retained organization-licence behaviour, is not redesigned by this migration. Spend controls are additional execution controls, not a replacement billing system.

## 2. Complete architecture

```mermaid
flowchart TD
    B[Browser] --> SP[SkillPassport Pages APIs]
    B --> LTE[LTE Pages APIs]
    SP -->|AI_SERVICE named RPC| E[AiService entrypoint]
    LTE -->|AI_SERVICE named RPC| E
    E --> G[One internal execution gateway]
    G --> C[Prompted orchestrator and validated plan executor]
    C --> M[Model client]
    C --> A[Domain agent runners]
    C --> S[Stateful conversation Agents / Durable Objects]
    C --> W[Cloudflare Workflows]
    W -->|validated step execution| C
    S -->|authorized conversation context| C
    A --> T[Approved tools]
    A --> M
    T --> D[CRUD policy gateway and app service clients]
    D --> SPDATA[SkillPassport internal services]
    D --> LTEDATA[LTE internal services]
    SPDATA --> DB1[SkillPassport Supabase / R2]
    LTEDATA --> DB2[LTE Supabase / R2]
    T --> EMB[Existing embedding worker]
    M --> LLM[Configured provider]
    G --> O[Trace / audit / usage pipeline]
    C --> O
    W --> O
    M --> O
```

The Workflow-to-orchestrator edge is a durable step invoking the execution policy, not recursive creation of a new Workflow. Internal data endpoints cannot launch agents; this prevents a Pages-to-worker-to-Pages execution loop.

### Trusted boundaries

1. Pages authenticates through the existing SSO architecture, checks resource ownership and feature access, and derives user/tenant/product context server-side.
2. Pages issues a short-lived, audience-bound execution assertion for the specific action and resource scope. The AI worker verifies signature, issuer, audience, expiry and action. Service binding access restricts callers but is not a substitute for user authorization.
3. Browser-supplied `user`, `roles`, `entitlements`, provider/model or larger budget fields are never copied into trusted context. Caller budget requests may only lower policy limits.
4. Every downstream agent and tool validates its input and effective authorization scope. Delegation can narrow rights, never widen them.
5. AI-to-Pages tools use an authenticated internal service client with action/resource-scoped authorization. The receiving app rechecks ownership and current business state.
6. Long jobs use a persisted server-side execution authorization record. Expired initial assertions are not kept valid forever: sensitive reads/writes reauthorize against current app policy. Revocation can stop remaining work and prevent result application.

No agent sees service assertions or secrets in its model context. Provider secrets live only in the AI worker; the existing embedding worker retains its own provider configuration. Pages may hold server-only service credentials, but no AI provider credentials after cutover. SSO auth must not be replaced with `supabase.auth.*`.

### Actor context, independent of persona identity

The runtime supports any authorized actor through one `ActorContext`, not separate learner/recruiter/educator agents or a closed role-switch embedded in prompts. Server identity and policy remain authoritative; existing role restrictions in app authorization are preserved. A caller's goals or responsibilities describe their task and never grant permissions.

```ts
// Wire schemas and inferred types live in ai-protocol; servers build/verify claims.
interface ActorContext {
  actorId: string;
  product: string;
  tenantId?: string; // Missing means explicitly non-tenant scope, never all tenants.
  goals: string[];
  responsibilities: string[];
  permissions: string[];
  capabilities: string[]; // Resolved authorization context, not model-suggested rights.
  resourceScope: ResourceScope[]; // Typed resource/action constraints from policy.
  relevantContext: ContextReference[]; // Typed owned references with provenance.
}
```

Scope/capability fields come from authenticated app policy and are bound to the execution assertion/record. User-stated goals remain untrusted task data. The model receives a minimized projection, not raw credentials, full permission inventories or unrestricted account records. Resource subject and requesting actor can differ only where app authorization explicitly allows it. Learner profile/assessment/progress tools remain valid for learner-specific resources; they are not mandatory context for every actor. Missing learner data for a non-learner actor is not an error or permission to synthesize a learner identity.

## 3. RPC methods and the single gateway

SkillPassport and LTE call one typed method per lead persona and pass the feature inside the call. The method fixes the lead persona, not every specialist that may participate. The gateway validates the feature against the shared protocol and the lead persona's enabled manifest; the orchestrator plans within that feature's scope and explicit delegation allowlist. Callers cannot supply arbitrary agent IDs.

For example, Career Talent Strategist owns a chat response but may delegate saved-report explanation to Senior Educator's analysis task or course matching to its curation task when that exact task is permitted. The lead need not make a redundant model call when a supporting specialist can supply the complete answer. Each permitted child is identified by `(agentId, taskKind)` with its own input/output schema, tool subset, resource scope and limits. Child tasks pass the same policy checks as root tasks; calling a permitted lead cannot bypass a child's entitlement requirements. An internal explanation task is distinct from the Senior Educator's public `analyze` feature and cannot create an assessment job. Missing delegation policy denies the child task.

```ts
// Illustrative typed call; contracts are defined in the neutral package.
const response = await getAiWorker(context.env).careerTalentStrategist({
  contractVersion: '1',
  requestId,
  operationId,
  executionAssertion,
  feature: 'chat',                        // closed per-agent enum, validated by the gateway
  input: { conversationId, message },
});
// Pages forwards the validated SSE stream and retains its persistence duties.
```

Each public method forwards to module-local dispatch with its fixed lead identity. Define feature-discriminated requests and matching return types in `ai-protocol`; a feature enum alone is insufficient:

```ts
// Illustrative protocol types; request/input/result aliases derive from schemas.
// Full implementation covers every feature, not only these two examples.
type CareerRequest =
  | (ExecutionEnvelope & { feature: 'chat'; input: CareerChatInput })
  | (ExecutionEnvelope & { feature: 'resume-parse'; input: ResumeParseInput });

interface AiServiceContract {
  careerTalentStrategist(
    request: Extract<CareerRequest, { feature: 'chat' }>
  ): Promise<Response>;
  careerTalentStrategist(
    request: Extract<CareerRequest, { feature: 'resume-parse' }>
  ): Promise<AiResult<ResumeParseOutput>>;
}
// AiService implements the overloads with one union-typed method body delegating
// to module-local dispatchAgent(env, ctx, 'career-talent-strategist', request).
// Dispatch switches on validated feature and enforces its matching result schema.
// Agent methods that return jobs use their job/error contract, not Promise<Response>.
```

Keep execution helpers module-local or use JavaScript `#private` methods. Do not expose `executeAgent`, arbitrary `runTool`, or unrestricted `dispatch` methods on the RPC entrypoint. Adding a feature can keep the RPC method name stable, but requires shared request/result schemas, compatible types, an enabled manifest entry, execution logic and tests. Existing callers can keep using supported features; callers using the new feature must adopt compatible protocol definitions and code, regenerate/check binding types as needed, and deploy. Test overload inference against the generated binding and real adapters; do not hide mismatches with casts.

### RPC contracts and specialist responsibilities

The proposed methods include one per lead persona, the open-ended `orchestrator()` contract, and infrastructure/control operations. Closed feature discriminants and wire schemas live in `ai-protocol`; worker manifests import them and define enabled implementations and execution policy. Apps never import worker manifests. The registry rejects schema/version mismatches and unimplemented features. Section 5 defines permitted supporting-specialist assignments.

| RPC method | Lead persona | Features (shared protocol; manifest enables implementation) | Caller |
|---|---|---|---|
| `careerTalentStrategist` | Career Talent Strategist | `chat` (streaming), `role-overview`, `resume-parse`, `keywords`, `opportunities`, `talent-discover`, `talent-evaluate` — talent features dormant until recruiter contract approved | SP |
| `seniorEducator` | Senior Educator | `analyze` (Analysis Workflow), `growth-plan`, `program-paths`, `generate-aptitude`, `generate-knowledge`, `generate-course`, `generate-adaptive`, `generate-stability`, `generate-single`, `tutor-chat` (streaming), `suggest`, `match-courses`, `recommend`, `summarize-video`, `grade-submission` (Evaluation Workflow, LTE), `advise`, `programs` — academic features dormant until educator/university contract approved | SP / LTE |
| `growthSupportAdvisor` | Growth Support Advisor | `mentor`, `motivate`, `barriers`, `solve`, `life-skills` — all greenfield; dormant until each feature's contract and goldens approved | SP |
| `contextSpecialist` | Context Specialist | `gather` — structured bounded result for an authorized target task; direct server call or orchestrator-scheduled delegation, gated until contracts approved | SP / LTE / internal |
| `platformNavigator` | Platform Navigator | `navigate`, `feature-info`, `account-info` — greenfield and dormant until contracts approved; read-only product/account guidance | SP / LTE |
| `orchestrator` | Orchestrator (front door) | open-ended input; plans and allocates across eligible personas per §3.1 | SP / LTE |
| `embedText` | — (infrastructure) | Approved embedding tool; no reasoning agent | SP / internal tools |
| `getExecutionStatus` / `cancelExecution` | — (control) | Ownership-scoped execution service, no LLM | Both |

The manifest's `features` map references shared input/output schemas and defines internal action identity, tool subset, delegation allowlist, budget and response mode. The gateway denies absent/disabled entries. An agent/prompt version tracks execution behaviour; it does not negotiate wire compatibility. A breaking feature input/output change requires versioned protocol schemas and a compatible worker-first/Pages rollout as described in the package section. Adding a feature is compatible only where old callers' parsing and exhaustive handling remain valid; do not assume every manifest addition is automatically a minor compatible release.

### 3.1 Dual entry: direct persona calls and the orchestrator front door

Both paths exist. Direct persona methods are the precise contracts; `orchestrator()` is the open-ended front door for inputs whose allocation genuinely cannot be fixed by the caller (e.g. a universal help box). The routing decision moves entirely inside:

```ts
// Illustrative typed call; contracts are defined in the neutral package.
const response = await getAiWorker(context.env).orchestrator({
  contractVersion: '1',
  requestId,
  operationId,
  executionAssertion,
  input: { message: "I failed my maths test, what now?", conversationId },
});
```

What happens inside: the gateway validates the typed request and scoped assertion, admits the explicit front-door action and reserves budget → `orchestrator/manifestRegistry.ts` supplies the enabled, product-appropriate specialist/task catalogue filtered by current scope → the prompt proposes a plan → code validates and authorizes every resolved task → the scheduler executes within the shared budget → the orchestrator returns one answer. Unknown intent does not mean unknown identity or unrestricted permission. For example, a learner saying they failed a test does not prove a saved assessment exists: request context or clarification instead of inventing an assessment reference.

Admission and delegation rules apply to both entry paths:

1. **Two-stage authorization on both paths.** Check entrypoint admission, then independently authorize every delegated task and its tools. Direct persona calls are not exempt. For `orchestrator()`, define the proposed internal action `orchestration.assist` and its per-product admission mapping in `config/features.ts` before enabling it; this is an execution identifier, not a new SSO entitlement key. The assertion binds that action, authenticated user/product, resource scope and permitted effects. Missing mapping denies admission before planning. Task checks use actual feature policy; a denied operation is not reclassified as unsupported or routed through another persona to bypass the denial.
2. **Bounded initial scope.** The initial help-box contract permits read-only guidance over authorized data plus normal conversation persistence. It cannot create assessment jobs, publish drafts, grade submissions or mutate progress just because the model selects a capable agent. Further operations use an explicitly authorized direct contract or a separately reviewed handoff. Resource ownership and current authorization are enforced on every read, not inferred from the message.
3. **Routing evaluations.** Both paths need routing/delegation fixtures. The open-ended path additionally requires broad ambiguous-input, `clarify`, `unsupported`, missing-context, denied-task and mixed-request coverage. Wrong-persona and dormant-persona plans must fail validation/tests. Routing goldens complement authorization, response-contract and recovery tests; they do not replace them.
4. **Shared execution budget and attribution.** Both reasoning entry paths currently run the planning prompt; this blueprint defines no planning-free direct shortcut. Reserve one root budget, cap planning attempts and token/cost usage (including repairs/replans), then allocate the remainder to specialist tasks and synthesis. Record root action plus per-task persona/action, attempts and usage; parent totals aggregate child costs without charging them twice. Customer billing follows explicit commercial policy, not an automatic charge per internal specialist invocation. Clarifications, unsupported outcomes and failures still account for incurred planning usage.

Use direct persona methods wherever the caller knows the need; reserve `orchestrator()` for genuinely open-ended input. A fixed study-guide journey can be an existing Senior Educator task with an explicit delegation allowlist, or a durable process if recovery requires it. Create a new persona only for a distinct reasoning responsibility; a new feature or fixed fan-out alone does not justify one.

The catalogue comes from the existing manifest registry, not a separate undefined `catalog/` directory. Exclude dormant features and unimplemented personas/tasks. Persist the accepted plan's catalogue/policy reference and exact selected manifest/prompt versions with operation identity. Retry that accepted plan and checkpointed outputs rather than silently selecting newly deployed versions. Current permission revocation still takes precedence over a pinned version; unavailable required implementations fail explicitly instead of silently substituting another agent.

#### Front-door response contract

The proposed v1 method is `orchestrator(request: OrchestratorRequest): Promise<Response>`, with bounded input and envelope schemas in `ai-protocol`. It uses a versioned SSE protocol for conversational outcomes; it never returns a queued job object in place of a stream. Define these variants in the shared stream schema and Pages adapter:

- Answer: `started`, ordered `delta` events, then `completed` with `outcome: 'answered'`.
- Clarification: `started`, a `clarification` event carrying a safe question, then `completed` with `outcome: 'clarify'`.
- Unsupported scope: `started`, an `unsupported` event with a stable safe reason, then `completed` with `outcome: 'unsupported'`.
- Failure after headers, including task access denial: a terminal `failed` event carrying the shared error code; do not also emit `completed`.

Before streaming headers, admission/validation failures use the shared error body with the appropriate HTTP status in the `Response`. Pages validates and adapts both error responses and stream events. Validate the complete initial plan before scheduling its tasks. For v1, a required task denial/failure prevents a successful composite answer; do not silently omit it and report success. Partial emitted text remains incomplete, incurred usage remains accounted for, and pending work is cancelled where possible. Explicit partial-success contracts may be added later through versioned review.

Each stream has one terminal outcome, subject to interrupted transport; durable execution status remains authoritative if the browser disconnects. A clarification completes this guidance turn; the learner's reply is a new operation with authorized conversation context. Accepted-plan retries follow existing operation identity rules. This v1 contract enables no job-handoff or human-approval events. Schema definitions and type aliases belong in `ai-protocol`; prompt/registry/security implementations remain in the worker.

Tutor database actions such as view increments, interaction writes and progress mutations remain in authenticated app services. There is no catch-all `seniorEducator({feature: 'actions'})` AI operation. Any future reasoning action needs its own explicit protocol and migration entry.

Embedding and status/cancellation are infrastructure/control operations, not reasoning requests: execute their validated service handlers without planning. They retain applicable authorization, limits and tracing. Both reasoning entry paths enter the same prompted orchestrator: direct calls use the lead feature's scope; the front door uses its explicit admission scope and independently authorized resolved tasks.

Existing feature keys are mapped explicitly in `config/features.ts`: `career.chat` uses `career_ai`. The remaining action-to-feature mapping must be approved before its cutover. Do not invent `ai.*` feature keys and assume existing plans contain them. Curriculum Builder feature gates remain app-owned and do not move merely because their names mention AI.

### One execution policy

`gateway/agent/index.ts` coordinates these modules in order:

1. Validate request size and authenticate the service/user execution context.
2. Parse the action-specific schema; derive product, tenant and resource scope.
3. Check feature policy, rate limits and idempotency. Conflicting operation payloads fail.
4. Reserve a bounded execution budget using atomic storage; never use per-isolate memory as a global spend counter.
5. Run the orchestrator's planning prompt against eligible specialist descriptions and minimized context; validate its structured plan before any specialist runs. Charge planning and any synthesis to the same budget as specialist execution.
6. Execute a bounded task, open a chat stream, or durably schedule a Workflow.
7. Record execution outcome and settle usage at the actual terminal event.

Unknown action/version, missing policy and failed authorization deny execution. There is no “empty registry means open” rule and no timeout fallback that bypasses spending controls.

For Workflows, admission returns a job reference; it does not settle an execution as completed. For streams, returning a `Response` is not completion. Finalization belongs to stream completion, cancellation/failure, or Workflow terminal state.

### Response and error contracts

| Mode | Service contract | Pages/browser contract |
|---|---|---|
| Bounded task | Validated discriminated success/error result with request/trace IDs | Existing domain response, or correctly mapped HTTP error |
| Chat | Streaming `Response` with defined SSE event schema | Preserve current chat events during adapter cutover |
| Durable job | `{executionId, workflowId, state: 'queued', requestId, traceId}` | `202` and an ownership-protected polling URL |
| Status | Validated queued/running/completed/failed/cancelled execution state; review waiting only for explicitly supported contracts | Domain API status; no internal prompts or stacks |

Use stable codes such as `INVALID_INPUT`, `UNAUTHORIZED`, `FEATURE_ACCESS_DENIED`, `RATE_LIMIT_EXCEEDED`, `BUDGET_EXCEEDED`, `IDEMPOTENCY_CONFLICT`, `DEPENDENCY_UNAVAILABLE`, `DOWNSTREAM_TIMEOUT`, `INVALID_MODEL_OUTPUT` and `INTERNAL_ERROR`. Expected domain failures use shared serializable contracts; transport exceptions are separately normalized in the Pages adapter. Do not rely on custom exception properties surviving RPC or expose provider error text to the browser.

After SSE headers are sent, an execution failure is a typed SSE error event, not a new HTTP status. Mark any saved partial message as incomplete. A provider failure must not become an invented successful answer.

RPC supports streams and `Response` objects. A worker `fetch()` streaming adapter is optional, not required for SSE. This blueprint uses RPC for application calls and a public minimal health endpoint only; any later execution HTTP adapter must authenticate and enter the same gateway. See [Cloudflare RPC streaming](https://developers.cloudflare.com/workers/runtime-apis/rpc/#readablestream-writeablestream-request-and-response).

## 4. Proposed repository skeleton

This is a target file map, not a list of files that already exist. Each comment describes the logic to put there. `ai-worker/` will be an independent repository; commands run inside it, not at `rm2/` root. Use strict TypeScript, dependency injection at integration boundaries, and no frontend imports.

```text
ai-worker/
  package.json                         # Worker scripts and pinned runtime dependencies
  tsconfig.json                        # Strict TS; no any-based service contracts
  wrangler.toml                        # Safe local defaults; entrypoint/DO/Workflow declarations
  .dev.vars.example                    # Variable names only; no real credentials
  .gitignore                           # Ignore local secrets and deployment-generated configs
  README.md                            # Run locally, ownership, deployments, operational links
  .github/workflows/ci.yml              # Typecheck, lint, tests, contracts, dependency/secret scans
  .github/workflows/deploy.yml          # Controlled staging/production deployment and rollback
  src/
    entrypoint.ts                      # AiService named RPC wrappers; exports runtime classes
    env.ts                             # Typed service, DO, Workflow, Queue and policy bindings
    http/health.ts                     # Minimal public health response; no environment leakage
    gateway/
      agent/
        index.ts                       # One admission/dispatch/finalization policy entry
        validateRequest.ts             # Parse named action contracts and cap request size
        admission.ts                   # Authorization, idempotency and budget reservation
        streamSession.ts               # Stream framing, cancellation and terminal finalization
        finalizeExecution.ts           # Idempotent final outcome, usage and budget settlement
      crud/
        index.ts                       # Internal data-operation policy; never a model SQL tool
        policies.ts                    # Allowed tables/operations/columns/filters/sorts/page caps
        validateQuery.ts               # Reject unapproved predicates and excessive result sizes
        scope.ts                       # Inject immutable user/tenant/product restrictions
    integrations/
      llm/
        client.ts                      # Uniform model API; only provider integration entry
        openRouterAdapter.ts           # Provider request/response/stream translation
        retryPolicy.ts                 # Bounded transient retry; circuit breaker/backpressure
        streamDecoder.ts               # Parse chunk boundaries and provider usage events
        jsonRepair.ts                  # Bounded repair followed by strict schema validation
    orchestrator/
      index.ts                         # Plan -> validate -> schedule specialists -> synthesize
      prompts/v1.ts                    # Own system prompt: task interpretation and assignment rules
      synthesis/prompts/v1.ts          # Combine validated results without inventing evidence
      planSchema.ts                    # Delegate/clarify/unsupported union and bounded task DAG
      planValidator.ts                 # Enforce eligible agents, scopes, effects, schemas and budget
      actionPolicy.ts                  # RPC action -> allowed responsibilities/effects/response mode
      manifestRegistry.ts              # Approved specialist descriptions, versions and task schemas
      context.ts                       # Minimized actor context and provenance for planning
      contextHandoff.ts                # Validate needs_context, checkpoint and bounded task resume
      invokeAgent.ts                   # Validated specialist input/output, child scope and tracing
      scheduler.ts                     # Execute validated DAG with bounded concurrency
      executionBudget.ts               # Allocate shared planning/specialist/synthesis budget
      ConversationSessionAgent.ts      # DO-backed cross-specialist conversation and turn ordering
      README.md                        # Prompt contract, ambiguity, failure and routing evaluation
    agents/
      career-talent-strategist/
        manifest.ts                    # Career + talent scope, tools and delegation limits
        index.ts                       # Counselling/scouting runner
        schemas.ts                     # Chat/role/resume/opportunity/talent input-output contracts
        context.ts                     # Authorized goals, profile and assessment evidence
        roles.ts                       # Role explanations and career-fit reasoning
        opportunities.ts               # Learner-side recommendations using scoped retrieval tools
        resume.ts                      # Parsing/review; deterministic parser where sufficient
        talentDiscover.ts             # DORMANT: recruiter-side talent discovery; needs approved contract
        talentEvaluate.ts             # DORMANT: candidate relevance evaluation; needs approved contract
        prompts/skillpassport/v1.ts    # Strategist prompts; owns career counselling and career/talent resource support; emotional-support tasks belong to Growth Support Advisor
        README.md                      # Responsibilities, tools, boundaries and limits
      senior-educator/
        manifest.ts                    # Education scope: analysis, authoring, tutoring, curation,
                                       # academic guidance and LTE evaluation; per-task tool subsets
        index.ts                       # Education runner; routes validated tasks to task modules below
        schemas.ts                     # Analysis/report, question, chat, match and evaluation contracts
        context.ts                     # Authorized attempt/report/grade/progress/catalogue evidence
        assessAnalysis.ts             # Assessment narrative around unchanged pure scoring
        assessExplain.ts              # Explain an existing result; never silently rescore it
        assessGrowth.ts               # Assessment-grounded strengths and development guidance
        authorQuestions.ts            # Aptitude/knowledge/course/adaptive authoring; approved scope only
        tutorChat.ts                  # Personalized explanations and learning support
        curateCourses.ts              # Course matching with deterministic eligibility checks
        summarize.ts                   # Summarize authorized transcript/content references
        facilitate.ts                  # DORMANT: peer/collaborative learning support; no peer features exist yet
        evalContext.ts                # Scoped LTE artifact/template/rubric evidence
        evalValidate.ts               # Evidence checks and shared deterministic validation
        evaluate.ts                   # LTE evaluation runner using evalContext/validate and fixed rubric
        academicGuidance.ts           # DORMANT: advise/programs; task contracts required before use
        prompts/skillpassport/v1.ts    # Grade-specific, tutoring, curation and academic prompts
        prompts/lte/v1.ts         # Evaluator identity and evidence/rubric rules (LTE only)
        README.md                      # Responsibilities per task, tools, output contracts and limits
      growth-support-advisor/
        manifest.ts                    # Growth scope; all features greenfield and dormant until approved
        index.ts                       # Thin growth runner
        schemas.ts                     # Mentoring/motivation/barrier/solution/skills contracts
        mentor.ts                      # DORMANT: long-term development guidance
        motivate.ts                    # DORMANT: engagement and encouragement
        advocate.ts                    # DORMANT: barrier and need surfacing, escalation limits
        solve.ts                       # DORMANT: situation to options to next actions
        lifeSkills.ts                 # DORMANT: practical-skills teaching voice
        prompts/skillpassport/v1.ts    # Growth prompts per feature, activated with contracts
        README.md                      # Permissions, limits, per-feature activation preconditions
      context-specialist/
        manifest.ts                    # Context-assembly scope; read-only tools, delegates to nobody
        index.ts                       # Gather -> validate -> filter -> organize pipeline runner
        schemas.ts                     # Context request/response contracts with provenance
        gather.ts                      # Authorized reads via app clients and approved tools
        validate.ts                    # Provenance, staleness and scope checks on gathered context
        filter.ts                      # Relevance filtering to the requesting task's minimum needs
        prompts/skillpassport/v1.ts    # Minimal relevance-judgement prompts; assembly stays deterministic
        prompts/lte/v1.ts              # LTE relevance rules; same scoped read/validation pipeline
        README.md                      # Contracts, minimization rules and limits
      platform-navigator/
        manifest.ts                    # Platform-guidance scope; read-only tools, no mutations
        index.ts                       # Navigation/support runner
        schemas.ts                     # Help/feature/account query contracts
        docsSearch.ts                 # Product documentation and feature lookup (versioned knowledge base)
        account.ts                     # Read-only subscription/access/capability views via app service
        prompts/skillpassport/v1.ts    # Platform guidance prompts (SP surfaces)
        prompts/lte/v1.ts              # Platform guidance prompts (LTE surfaces)
        README.md                      # Permissions, limits, knowledge-base freshness policy
    workflows/
      shared/
        executePlannedTask.ts          # Resume validated task through orchestrator invocation policy
        checkpoint.ts                  # Persist plan/task versions, output refs and attempt identity
        reauthorize.ts                 # Recheck current scope/cancellation before resumed effects
        applyResult.ts                 # Dispatch approved owner-service apply operation; record receipt
        finalize.ts                    # Idempotent terminal outcome/outbox via gateway finalizer
      analysis/
        AnalysisWorkflow.ts            # Durable SP assessment analysis lifecycle
        steps.ts                       # Load frozen attempt -> score -> planned Assessment task -> apply
        schema.ts                      # Accepted plan ref, attempt revision, task/output checkpoints
        diagram.md                     # Sequence, retry and cancellation diagram
      question-bank/
        QuestionBankWorkflow.ts        # Durable bounded batches; no duplicate publication
        steps.ts                       # Planned Senior Educator tasks -> validate -> drafts/review
        schema.ts                      # Plan ref, batch/task identities and draft checkpoints
        diagram.md                     # Draft completion -> app-owned review; no implied publish wait
      artifact-evaluation/
        ArtifactEvaluationWorkflow.ts  # Durable LTE extraction/evaluation/application lifecycle
        steps.ts                       # Extract -> planned Evaluation task -> validate -> apply/review
        schema.ts                      # Plan ref, submission/rubric revision and task checkpoints
        diagram.md                     # Recovery/cancel and persisted human-review handoff to LTE
    tools/
      registry.ts                      # Tool versions, task input/output schemas and side-effect class
      invokeTool.ts                    # Intersect task scope + manifest tools + current app permission
      learner/getProfile.ts            # Minimal authorized grade/goals/profile; explicit missing fields
      learner/getAssessment.ts         # Saved result read with provenance; shared by permitted tasks
      learner/getProgress.ts           # Minimal progress slice for permitted learning/guidance tasks
      assessment/getAttempt.ts         # Load submitted attempt at expected revision
      assessment/saveAnalysisDraft.ts  # Request idempotent draft save through SP service
      courses/getCatalogue.ts          # Paginated, policy-scoped catalogue search
      courses/getContent.ts            # Fetch allowed content for a permitted course
      courses/getQuestionBank.ts       # Read permitted existing questions
      courses/saveQuestionDrafts.ts    # Validated draft writes; cannot publish
      roles/searchRoles.ts             # Allowlisted RAG operation and bounded result count
      career/searchOpportunities.ts    # Scoped opportunity retrieval for Career tasks
      career/getResume.ts              # Authorized resume/object reference for Career tasks
      content/getTranscript.ts         # Scoped transcript reference for Learning summary tasks
      lte/getSubmission.ts             # Read a scoped submission and R2 references
      lte/getEvaluationContext.ts      # Fetch rubric/template hierarchy through LTE service
      lte/extractArtifact.ts           # Capped extraction, file signature checks, SSRF policy
      lte/submitEvaluationProposal.ts  # Call LTE apply service with versioned validated proposal
      common/embedText.ts             # Typed RPC to existing embedding worker; validate vector
      common/requestHumanApproval.ts  # Create authorized review task with operation identity
      platform/searchDocs.ts          # DORMANT: versioned product-scoped knowledge-base lookup
      platform/getAccountCapabilities.ts # DORMANT: owner-service projection, no billing mutations
    services/
      skillpassportClient.ts          # Authenticated SP internal-service transport
      lteClient.ts                    # Authenticated LTE internal-service transport
      embeddingClient.ts              # Request-scoped embedding service adapter
      artifactClient.ts               # Scoped R2/object access via approved owner service
      executionStore.ts               # Execution records and idempotency state abstraction
      planStore.ts                    # Accepted plan revisions/task results via ExecutionLedger
      contextService.ts               # Deterministic scoped context primitives; never invokes agents
      workflowService.ts              # Action policy -> declared Workflow; stable enqueue identity
      budgetStore.ts                  # Atomic reserve/allocate/settle abstraction
      reconciliationService.ts        # Leased/idempotent evidence-driven recovery; no blind model replay
    jobs/
      reconcileExecutions.ts          # Accepted plans, lost enqueue acknowledgements, stuck/cancelled runs
      reconcileBudgets.ts             # Open reservations and unknown spend using persisted evidence
      reconcileApplications.ts        # Query/retry stable application receipts without regenerating output
      reconcileUsageOutbox.ts         # Missing delivery, dedupe and approved DLQ replay
    state/
      ExecutionLedger.ts              # DO-backed plans/tasks, operation state and terminal outbox
      BudgetLedger.ts                 # DO-backed authoritative budget reservations
      conversationState.ts            # Cross-specialist summary/turn revisions with source references
      planState.ts                    # Accepted plan versions, task states and bounded replan history
      migrations.ts                   # Operational/conversational state migrations
      retention.ts                    # TTL, deletion, authorization and recovery policy
    domain/
      scoring.ts                      # Adapter to shared pure scoring rules; no LLM
      evaluation.ts                   # Adapter to shared rubric/decision rules; no XP writes
      retrievalRanking.ts             # Pure retrieval ranking; versioned tests
    security/
      executionAuth.ts                # Verify scoped assertion and execution authorization
      toolAuth.ts                     # Task/manifest/resource intersection; recheck resumed operations
      untrustedData.ts                # Typed data blocks and context minimization
      networkPolicy.ts                # Scheme/host/redirect/IP and fetch-size controls
      redaction.ts                    # Strip secrets and unnecessary PII from telemetry
      outputPolicy.ts                 # Check structured/output rules before application or delivery
    observability/
      tracer.ts                       # Planning, plan/task IDs, specialist/tool/synthesis spans
      meter.ts                        # Per-attempt tokens/cost/usage source and uncertainty
      audit.ts                        # Plan validation/replan/application decisions; no private reasoning
      usageEvents.ts                  # Idempotent durable usage event delivery/outbox
      usageConsumer.ts                # Queue consumer, dedupe, persistence and DLQ handling
      metrics.ts                      # Latency/error/spend/backlog/cancellation counters
    config/
      policy.ts                       # Per-action caps, deadlines, retry and concurrency policy
      models.ts                       # Planning/specialist/synthesis model policies and price versions
      features.ts                     # Action/task -> existing feature rules, including delegated tasks
      dataPolicy.ts                   # Data classifications and query-policy definitions
      retention.ts                    # Approved configurable durations per record class
    schemas/
      manifest.ts                     # Specialist responsibilities, supported tasks/tools and scope caps
      execution.ts                    # Internal execution/budget/state contracts
      tool.ts                         # Tool definition and structured result contracts
    prompts/shared/gradeLevels.ts     # Shared versioned prompt snippets; no frontend dependency
    prompts/shared/inclusiveAiStandard.ts # Versioned shared policy composed into each model prompt
  __tests__/
    gateway/agent.test.ts              # Unauthorized calls, admission and terminal finalization
    orchestrator/transitions.test.ts   # Prompt routing fixtures, invalid plans, scopes, cycles and budget
    orchestrator/personalization.test.ts # Missing/stale context, provenance and cross-user isolation
    orchestrator/recovery.test.ts      # Persisted plans, bounded replans and synthesis failures
    agents/<domain>/index.test.ts      # One suite for every agent
    tools/<domain>/<tool>.test.ts      # One suite for every tool and negative authorization
    tools/invokeTool.test.ts           # Shared-tool scoping, denied delegation and effect idempotency
    workflows/<workflow>.test.ts       # Accepted-plan resume, stale revisions and no duplicate effects
    services/contextService.test.ts    # Minimal authorized slices, missing data and provenance
    agents/senior-educator/taskIsolation.test.ts # No authoring/tutoring/evaluation privilege sharing
    agents/context-specialist/gather.test.ts # Target-task scope, direct-call filtering, no recursion
    security/outputPolicy.test.ts     # Shared-policy versions, streaming checks and strict output shapes
    schemas/<schema>.test.ts          # Malformed input/output and version compatibility
    contract/rpc.test.ts               # Both Pages adapters against every named RPC method
    contract/orchestrator.test.ts      # Both-app front-door SSE outcomes, admission and denied tasks
    integration/usage.test.ts          # Real atomic ledger, queue replay and unknown usage
    recovery/workflows.test.ts         # Step retries, crashes, cancel and duplicate completion
    security/injection.test.ts         # Untrusted documents/tool results cannot alter policy
    golden/artifactEvaluation.test.ts  # LTE deterministic and model regression fixtures
    golden/assessment.test.ts          # Grade-level output and scoring preservation
  docs/
    adr/0001-rpc-and-internal-gateway.md # Contract, ownership and trade-offs
    integrations.md                   # Owners, scopes and failures for every external service
    operations.md                     # Alerts, replay, retention, rollback and incident diagnosis
    migration.md                      # Per-action cutover state and compatibility contracts
```

Each named tool file defines its input/output schemas, permissions, side effects and bounded failure policy. Each agent README includes downstream dependencies, limits and model policy. Files are scaffolded as their tasks are implemented. Dormant responsibilities (talent, academic, growth, navigator and facilitation) and the new context RPC stay disabled until their contracts, mappings and tests are approved. No unimplemented task is schedulable merely because its persona exists.

Prompt packs are per product (`prompts/<product>/vN.ts`, resolved from trusted product identity) and selected by an explicit product/task/version map. Senior Educator's LTE pack is evaluation-only; the SP pack selects task-specific analysis, authoring, tutoring or curation instructions rather than concatenating every role. Tool allowlists, schemas, budgets and effects are server-owned policies that may differ by authorized product/task; browser input or prompt wording cannot change them. Missing product/task policy or prompt pack disables that task, with no cross-product fallback.

Senior Educator's `grade-submission` is initially LTE-only; its migrated analysis/authoring/tutoring/curation tasks are SP-only until another product mapping is approved. `advise`/`programs` and peer facilitation remain dormant. `program-paths` needs its own reviewed scope and source mapping and cannot activate dormant academic guidance indirectly. Career Talent Strategist's learner and recruiter tasks have separate role/resource policies. Consolidation shares an identity, not the union of all its privileges.

### How the supporting directories participate

Tools are grouped by the data or operation they expose, not duplicated beneath each specialist. Workflows are grouped by durable business process, not renamed after agents. A personalized specialist can use several tools and participate in several processes. The following wiring completes the orchestrator design; all new files remain proposed.

| Directory | Responsibility in the revised design | Invocation boundary |
|---|---|---|
| `gateway/agent/` | Admit the request, establish trusted scope, reserve total budget and finalize execution | Calls the orchestrator after admission; control operations use scoped service handlers |
| `orchestrator/` | Prompted planning, plan validation, specialist scheduling and optional synthesis | Selects registered responsibilities; cannot expand scope |
| `agents/` | Personalized reasoning across related tasks using each specialist's own prompt | Receives one validated task and context slice; tool requests enter `tools/invokeTool.ts` |
| `tools/` | Reusable approved reads, extraction and proposal/draft requests | Registry + manifest + task scope + receiving app authorization all apply |
| `workflows/` | Persist accepted plans and execute durable process steps | Resumes specialists through `shared/executePlannedTask.ts`, not direct provider calls |
| `services/` | Owner-service transport, scoped context assembly, plan storage and durable handoff | No alternative agent-selection logic or direct specialist dispatch |
| `state/` | Accepted plans, task checkpoints, operation identity and bounded conversational memory | Operational state is separate from canonical app business records |
| `integrations/llm/` | Transport for planning, specialist reasoning and synthesis model calls | Every call carries its stage's allocated budget and trace context |
| `security/` and `gateway/crud/` | Enforce task/resource and data-operation policy | Prompt content cannot override these checks |
| `observability/` | Correlate plan revisions, tasks, model attempts and final business application | Account for planning and synthesis as well as specialist usage |
| `config/` and `schemas/` | Define eligible tasks, policy limits and validated internal structures | Missing task policy disables that task |

#### Shared tool ownership and personalized context

`contextService.ts` supplies deterministic, scoped read/minimization/provenance primitives over approved tools and owner-service clients. `orchestrator/context.ts` uses only a bounded initial slice to plan; it never launches Context Specialist while assembling that planning input. Domain `context.ts` modules shape already-authorized evidence for their own tasks. Context reads obey the same scope, size and provenance rules as tool reads.

Context Specialist is an optional explicitly scheduled gather task using those same primitives, not a mandatory extra model call before every agent. If a specialist needs more evidence, it reports the need to the orchestrator; only a validated dependency/follow-up plan can schedule Context Specialist. Its runner delegates to nobody, never invokes the orchestrator or another RPC, and uses model relevance judgment only when task policy requires it. Such calls consume the existing budget and carry their own spans; deterministic fetching itself needs no model.

`contextSpecialist({feature: 'gather'})` accepts a validated target task/purpose and scoped resource references, not arbitrary tables, SQL or unrestricted field lists. Effective read/output scope is the intersection of caller authorization, the target task's allowed context and the gather policy. A direct call must independently authorize the target task; naming one is not proof of access. Returns `AiResult<ContextBundle>` with permitted data, source/revision/timestamp references and explicit missing/stale markers. Ownership and missing-data checks are deterministic; relevance judgment cannot certify factual truth. Pages applies its own projection before showing any of this internal bundle to a browser. Gathering context grants no right to execute the target task or widen another product's access.

Examples of reusable tool access, subject to the approved task policy:

| Tool set | Typical eligible responsibility | Important restriction |
|---|---|---|
| `learner/getProfile`, `getAssessment`, `getProgress` | Senior Educator or Career Talent Strategist, and scoped Context Specialist tasks | Shared implementation does not imply universal permission; distinguish saved-report reads from new assessment generation |
| `assessment/getAttempt`, `saveAnalysisDraft` | Senior Educator analysis | Submitted attempt/revision scope; saving a draft cannot publish or alter scores |
| `courses/getQuestionBank`, `saveQuestionDrafts` | Senior Educator authoring; approved read-back by the same agent under separate permissions | Authoring and reading have separate permissions; no model publishing |
| `roles/searchRoles`, `career/searchOpportunities`, `getResume` | Career Talent Strategist | Scoped results and owned resume references only |
| `courses/getCatalogue`, `getContent`, `content/getTranscript` | Senior Educator tutoring/curation | Enforce course/content visibility before adding text to context |
| `lte/*` | Senior Educator (evaluation task) | Submission/rubric revision and ownership; proposal application remains an LTE transaction |
| `platform/searchDocs`, `getAccountCapabilities` | Platform Navigator, once enabled | Product/version-scoped docs and caller-owned read-only projection; no subscription changes |

`tools/invokeTool.ts` validates the call, checks the approved specialist task and current scope, then invokes the registered implementation with bounded timeout and tracing. Tools cannot recursively launch specialists. Cross-specialist work returns to the orchestrator for a validated plan transition. Side-effecting tools use stable operation/task identities so retries cannot create duplicate drafts or review requests.

The new profile/resume/opportunity/transcript tool files are proposed adapters around responsibilities already listed in the migration inventory, not claims that matching internal app endpoints exist today. Implement and test those scoped endpoints before registering the tools. Deterministic validators and rubric/scoring adapters remain in `domain/`; prompts cannot replace their authoritative checks.

Platform Navigator's knowledge base, owner-service account projection and freshness policy are new dependencies to define and test before activation. Account/access explanations use the authoritative service result and distinguish lookup failure from lack of access; the agent cannot infer entitlement from documentation or grant access. Context Specialist may use only read-only tools permitted for its target task, never draft/application/review-request tools. `common/requestHumanApproval` is available only to explicitly authorized workflows/tasks; it does not enable review creation through the v1 read-only front door.

#### Workflows execute accepted plans

The orchestrator proposes specialist tasks. Code validates the plan and uses `workflowService.ts` to choose only a Workflow declared by the action's response/effect policy. The model cannot name an arbitrary Workflow class or turn a read-only chat request into a publishing job.

1. Persist the accepted plan, operation ID, manifest/prompt versions and resource revisions in the execution ledger. `planStore.ts` is an adapter to that ledger, not a second authority.
2. Schedule the declared Workflow with an execution/plan reference and stable identity. Reconcile a lost scheduling acknowledgement without creating another job.
3. Each durable step loads its accepted task and completed-output checkpoint, checks cancellation/current authorization and invokes `shared/executePlannedTask.ts` when work remains.
4. That helper re-enters `orchestrator/invokeAgent.ts` under the admitted execution. It does not run the planning prompt again, create another Workflow or reserve a second full execution budget. Allocate only the remaining task/attempt budget.
5. Validate and checkpoint specialist output before requesting app application. Retry a failed app write using the checkpoint; do not regenerate a successful answer to retry persistence.
6. If new evidence requires replanning, record an explicit bounded plan revision. Validate its tasks and effects again; preserve completed task identities and incurred usage. Ordinary retries do not trigger replanning.

`AnalysisWorkflow` runs Senior Educator analysis tasks around deterministic scoring; `QuestionBankWorkflow` batches Senior Educator authoring tasks and saves drafts; `ArtifactEvaluationWorkflow` runs extraction and rubric evaluation before LTE applies the validated proposal. Review and publication remain authorized app transitions. These process-specific Workflows therefore remain useful even though agents are no longer feature-specific.

The gateway uses an explicit mapping from `(lead persona, feature, supported mode)` to an internal action. The action is a server-owned identity for assertions, metering and Workflow selection; it is not an SSO entitlement key. For example, `careerTalentStrategist + chat` maps to `career.chat`, which maps separately to `career_ai`. Bind authorization and idempotency to the resolved action, product and resource scope; never accept a caller's conflicting action override.

The declared Workflow mappings and completion boundaries are:

| RPC selection -> internal action / mode | Declared Workflow | Required specialist task | Completion evidence |
|---|---|---|---|
| `seniorEducator + analyze` -> `assessment.analyze`, durable | `analysis/AnalysisWorkflow.ts` | Senior Educator analysis task | SP application receipt for the expected attempt revision and validated report |
| `seniorEducator + supported generation feature` -> exact action below, explicit durable bank mode when approved | `question-bank/QuestionBankWorkflow.ts` | Senior Educator authoring task matching that generation feature | Idempotently saved draft batch references; completion does not mean publication |
| `seniorEducator + grade-submission` -> `artifact.evaluate`, durable | `artifact-evaluation/ArtifactEvaluationWorkflow.ts` | Senior Educator evaluation task (isolated tool subset, stricter limits) | LTE application receipt for that submission revision, including explicit human-review fallback when needed |
| `seniorEducator + growth-plan` -> `assessment.growth-plan` | No durable mapping currently defined | Senior Educator growth guidance | Bounded response contract; do not silently invoke AnalysisWorkflow or introduce a queued response |
| Interactive chat / other bounded tasks | None by default | Validated selected specialists | Stream/task completion under gateway policy |

Senior Educator uses these distinct internal actions for authoring; they are proposed execution identifiers, not claims about existing SSO feature keys:

| `seniorEducator` feature | Internal action | Responsible task |
|---|---|---|
| `generate-aptitude` | `questions.generate-aptitude` | Senior Educator aptitude authoring |
| `generate-knowledge` | `questions.generate-knowledge` | Senior Educator knowledge authoring |
| `generate-course` | `questions.generate-course` | Senior Educator course authoring |
| `generate-adaptive` | `questions.generate-adaptive` | Senior Educator adaptive authoring |
| `generate-stability` | `questions.generate-stability` | Senior Educator stability authoring |
| `generate-single` | `questions.generate-single` | Senior Educator single-question authoring |

Each feature has its own schemas, feature-policy mapping and allowed response modes. The shared QuestionBankWorkflow receives the exact action/task, not a generic `questions.generate` permission granting all six operations. A durable bank mode remains disabled per feature until its job request/result schema and persistence behaviour are reviewed; the presence of this Workflow is not permission to queue every question request. The model or payload size alone cannot silently switch a bounded result into a queued job. Supporting durable growth plans later likewise requires an explicit Workflow mapping, schema, application operation, binding configuration and adapter tests; growth plans do not automatically share full assessment-report persistence.

#### Application, review and terminal state

`shared/applyResult.ts` chooses a fixed owner-service operation from validated action policy. It forwards the proposal with resource revision and stable operation/task identity, and checkpoints the app's receipt. It cannot accept an arbitrary endpoint from the model. An application timeout leaves application outcome unknown: retry/query by the same identity to obtain the existing receipt before finalizing. Model success alone is not a completed business job.

For the three declared processes, review is a handoff to the owning app: QuestionBankWorkflow finishes after saving drafts; ArtifactEvaluationWorkflow finishes after LTE persists either the validated evaluation or its human-review fallback. The resulting business record may still require review even though AI execution is complete. No Workflow is implicitly waiting for a human, and no budget reservation remains open solely because app review is pending. Any future approval-waiting Workflow must define authenticated review events, deadlines, cancellation and resumption tests before exposing `waiting_for_review` as its execution state.

`shared/finalize.ts` delegates to `gateway/agent/finalizeExecution.ts` with a stable terminal identity; it does not introduce another usage accounting implementation. Finalization records terminal state and the durable usage outbox, then settles eligible reservations. Unknown provider usage retains conservative accounting as described in Section 10. A failed finalization is reconciled from persisted execution/application evidence without rerunning specialists.

Cancellation is requested through the execution service, checked before remaining tasks and rechecked transactionally by the app before applying effects. Cancellation after a committed application does not undo that transaction or relabel a completed result as never applied. Record the application receipt and return the actual state. A cancelled Workflow cannot leave reservations or terminal events dependent only on its own interrupted code: the execution service/reconciler uses persisted evidence to finish accounting.

Interactive multi-specialist chat normally uses the orchestrator scheduler and conversation DO. It does not need one Workflow per specialist. If the request exceeds its admitted interactive limits, follow the clarification/redirect rules in Sections 3.1 and 5 (job handoff requires a future reviewed contract); never silently switch response modes.

#### Supporting-directory completion checks

Before cutover, verify that both interactive and Workflow execution use the same specialist/tool authorization path; interrupted Workflows resume the accepted plan; denied tool access cannot be retried through `contextService`; duplicated callbacks cannot repeat business writes; and planner/specialist/synthesis usage is settled under one execution. Test missing or stale context, cross-tenant reads, changed submission revisions, cancellation during a task, lost scheduling acknowledgements and rejected replans. A folder skeleton alone does not establish these properties.

### Neutral shared package

Create `skill-echosystem-packages/ai-protocol/` as a proposed new package. It is the shared communication agreement between SkillPassport, LTE and the AI worker: what each action accepts, returns, streams and reports on failure. It does not execute the action.

Without this package, the three repositories could define the same request differently: Pages sends `message`, while the worker expects `question`. Shared types catch compatible-code mistakes during development; shared runtime schemas validate actual data when services communicate. A package is an organizational choice, not a requirement of RPC itself, but follows the supplied neutral-contract rule and avoids importing worker implementation into an app.

```text
SkillPassport Pages ----+
LTE Pages -------------+--> ai-protocol (types + executable validation schemas)
AI worker -------------+

ai-protocol imports none of those applications.
It is a library, not another Worker, gateway, server or network call.
```

The directory is `skill-echosystem-packages/ai-protocol/`; its npm name is **`@rareminds-eym/ai-protocol`**. This proposed layout follows the locally inspected `auth-client`, `identity-client` and `entitlements` packages (checked 2026-09-09): public exports in `src/index.ts`, public types in `src/types/`, internal implementation in `src/private/`, and tests in `tests/unit/`. Runtime schemas are exported values because both callers and receivers need them.

```text
skill-echosystem-packages/ai-protocol/
  package.json                       # Scoped name, root exports, scripts and dependencies
  tsconfig.json                      # Strict NodeNext build: src -> dist, declarations/maps
  vitest.config.ts                   # Node test environment; exclude dist/node_modules
  README.md                          # Public API, consumers, examples and version policy
  src/
    index.ts                         # Explicit schema value exports and type-only exports
    types/
      rpc.ts                         # Named AiService interface using action request/result types
      protocol.ts                    # Public z.infer aliases from schemas; no copied DTO shapes
    private/
      schemas/
        context.ts                   # Versioned request envelope and assertion field schemas
        actor.ts                     # ActorContext and typed scoped resource/context references
        errors.ts                    # Stable error codes and serializable result schemas
        streaming.ts                 # Discriminated chat SSE event schemas
        orchestration.ts             # Front-door envelope/input and versioned outcome event schemas
        jobs.ts                      # Acceptance, status and cancellation schemas
        usage.ts                     # Safe usage metadata and uncertainty schemas
        career.ts                    # Career action request/input/output schemas
        assessment.ts                # Analysis and growth-plan schemas
        role.ts                      # Role overview schemas
        courses.ts                   # Recommendation schemas
        tutor.ts                     # Tutor chat and learning-output schemas
        questions.ts                 # Question generation schemas
        content.ts                   # Summary and embedding schemas
        artifactEvaluation.ts        # LTE evaluation proposal schemas
        contextGather.ts             # Target-task context request and filtered provenance bundle
        platform.ts                  # Dormant navigation/docs/account guidance contracts
        growth.ts                    # Dormant development-support feature contracts
        talent.ts                    # Dormant recruiter task contracts, separate from learner career
        academic.ts                  # Dormant academic guidance contracts
  tests/
    unit/
      <schema>.test.ts               # Each schema's valid/invalid values and boundary cases
      exports.test.ts                # Built root entrypoint exposes intended values/types
    contract/
      versions.test.ts               # Supported wire versions and old/new payload fixtures
  dist/                              # Generated JS, .d.ts and maps; published build output
```

`private/` is an internal source-layout convention, not a secrecy boundary. Selected schema values are intentionally re-exported from `src/index.ts`; consumers import only `@rareminds-eym/ai-protocol`, never `src/private/*` or `dist/*`. Public type aliases in `types/protocol.ts` use type-only schema imports and `z.infer`; schemas do not import the public barrel. `types/rpc.ts` imports those aliases. This keeps dependency direction clear and avoids duplicated shapes. Split the alias file by domain only when its size warrants it.

Schema files remain grouped by wire responsibility, not one file per persona: `seniorEducator` composes assessment, questions, tutor, courses, content and artifact schemas into its feature-discriminated contract. `contextGather.ts` is distinct from `context.ts` (the trusted execution envelope). New/dormant schema files are scaffolded only as contracts are reviewed; an export does not enable runtime access. Every feature defines its bounded, stream or job response before activation; unspecified greenfield response modes remain disabled.

Unlike the session SDKs, this package needs no `createAiProtocol()` factory: importing definitions and calling schema validation requires no client state or bindings. The package's `tests/unit/` location deliberately follows the existing sibling-package convention requested here; worker/application test locations elsewhere in this document are unchanged.

#### Package build and consumption conventions

Match the inspected sibling package metadata:

- `type: "module"`, `main: "dist/index.js"`, `types: "dist/index.d.ts"`, `sideEffects: false`, and `files: ["dist"]`.
- Root-only `exports["."]`: `types` points to `./dist/index.d.ts`; `import` and `default` point to `./dist/index.js`. Do not export private subpaths.
- Scripts: `build` runs `npm run clean && tsc`; `test` builds then runs `vitest run`; `test:run` runs `vitest run`; `prepublishOnly` builds. Use the existing package-local clean script, scoped to its generated `dist/`.
- TypeScript uses `target: ES2022`, `module/moduleResolution: NodeNext`, `rootDir: src`, `outDir: dist`, strict checking, declarations, declaration maps and source maps. Include `src`; exclude tests from publication. Relative source imports use `.js` specifiers, matching sibling ESM exports.
- Pin TypeScript/Vitest compatibly with sibling packages. The chosen schema library (Zod in these examples) is a runtime dependency because consumers execute schemas. No dependency on an app, worker implementation or auth SDK is needed merely to describe protocol fields.
- Configure Vitest to fail when no tests are found; do not copy the siblings' `passWithNoTests: true` into this new package's acceptance gate. Contract fixtures belong here; real RPC/binding integration tests remain in the worker and Pages adapters.

Proposed consumer dependency in each application/worker `package.json`:

```json
{
  "dependencies": {
    "@rareminds-eym/ai-protocol": "file:../skill-echosystem-packages/ai-protocol"
  }
}
```

Consumers import schema values and types from that scoped root name. Build and test inside `skill-echosystem-packages/ai-protocol/` after the package is implemented; there is no root workspace build. This section defines the target structure only and does not create or publish the package.

#### Input/output types: each RPC action has its own shape

Types describe the fields developers must provide and may consume. Career Chat accepts a message and conversation reference; assessment analysis accepts a submitted attempt reference and revision. They are not one loosely typed `input: any` contract.

The following examples illustrate the intended design. Exact limits, optional fields and version policy must match the reviewed action contracts before implementation.

```ts
// src/private/schemas/career.ts -- runtime schema is the type's source.
import { z } from 'zod';

export const CareerChatInputSchema = z.object({
  conversationId: z.string().uuid(),
  message: z.string().trim().min(1).max(8000),
}).strict();

// src/types/protocol.ts derives and exports the CareerChatInput alias:
// export type CareerChatInput = z.infer<typeof CareerChatInputSchema>;

// src/private/schemas/assessment.ts -- analysis has its own action contract.
export const AnalyzeAssessmentInputSchema = z.object({
  attemptId: z.string().uuid(),
  attemptRevision: z.number().int().nonnegative(),
}).strict();

// src/types/protocol.ts derives and exports the AnalyzeAssessmentInput alias:
// export type AnalyzeAssessmentInput = z.infer<typeof AnalyzeAssessmentInputSchema>;
```

For first-turn chat, Pages must either create an authorized conversation before calling this example contract, or the reviewed schema must explicitly support a missing conversation ID. Do not silently invent an ID inside the model. Protocol size limits in schemas are maxima; per-action server policy can impose smaller limits.

Output schemas are equally explicit. Resume parsing could return `skills: string[]` and structured education entries. Assessment analysis has a structured report contract; its initial RPC response is a queued job reference, not the completed report. Career Chat returns a stream of agreed events rather than pretending it returns one completed JSON answer.

`rpc.ts` describes named method signatures using those contracts. Pages adapters and the worker implementation must typecheck against the same interface, while retaining Cloudflare's generated binding types. A hand-written cast of an arbitrary binding is not proof that a deployed worker implements the contract.

Include `orchestrator(OrchestratorRequest): Promise<Response>` in that interface. Export its schemas and inferred types through the package root. Its clarification/unsupported/completed-outcome variants are a distinct versioned front-door event contract; do not silently add them to existing persona chat streams whose adapters do not support them.

#### Runtime schemas: validate actual boundary data

TypeScript types are development/build checks; they do not automatically validate a JSON body or RPC payload at runtime. Malformed browser input, older callers, stored data drift and provider output can still violate the expected shape.

```ts
// At a receiving boundary, before reasoning or using the values:
const parsed = CareerChatInputSchema.safeParse(untrustedInput);
if (!parsed.success) {
  // The receiving service produces the shared INVALID_INPUT error contract.
  // It does not call the provider with malformed input.
}
```

| Boundary | Required validation | Owner |
|---|---|---|
| Browser -> Pages | Domain request shape, size, then authentication/ownership | Pages route/service |
| Pages -> AI RPC | Full named request schema, contract version and trusted assertion | Execution gateway |
| Orchestrator -> agent/tool | Specific input schema and independently enforced effective scope | Receiving runner/tool |
| Provider -> agent | Provider parsing followed by domain output schema and deterministic checks | Model client + domain validator |
| AI -> Pages | Result/job/error schema, or each decoded SSE event | Pages adapter |
| Completion -> business write | Proposal schema, expected revision, current state and idempotency | App apply service |

The package supplies schemas; the receivers execute them. It does not authenticate users, fetch subscriptions or decide authorization. A valid UUID can still reference another learner's conversation. Shape validation must never be presented as an ownership check.

Do not maintain a separate manually copied type for every schema: derive types from schemas where possible. Keep public wire schemas in this package and worker-only prompt/context/manifest schemas in the worker. Provider-specific response formats belong to provider adapters, not the shared app-facing API.

#### Error codes: predictable failure handling

`errors.ts` defines a serializable error schema and stable codes from Section 3. It can also define the discriminated result wrapper:

```ts
type AiError = {
  code: AiErrorCode; // Shared finite code set, validated by its runtime schema.
  message: string;  // Safe message; no stack, token or raw provider response.
  requestId: string;
  retryable: boolean;
};

type AiResult<T> =
  | { ok: true; data: T; requestId: string; traceId: string }
  | { ok: false; error: AiError };
```

The worker classifies the failure; the package defines its vocabulary. Pages maps that code to HTTP and product feedback: missing access becomes an access message, exhausted budget becomes a usage-limit message, and unavailable dependencies become a service error. A transport exception is separately normalized because it may occur before a valid service result exists.

`retryable` describes whether recovery may be attempted, not permission to blindly replay a paid model call. Retries still obey operation identity, budgets and side-effect policy. Do not turn every failure into HTTP 200 or show an upgrade prompt for a database/provider outage.

#### Streaming events: a protocol for incremental answers

`streaming.ts` defines runtime schemas for a discriminated event union. A minimal illustrative shape is:

```ts
type CareerChatEvent =
  | { type: 'started'; requestId: string; executionId: string }
  | { type: 'delta'; sequence: number; text: string }
  | { type: 'completed'; executionId: string }
  | { type: 'failed'; error: AiError };
```

Pages decodes the stream, validates events and adapts them to the existing browser SSE format during migration. A delta appends text; only a terminal success marks the turn complete. A failed/interrupted stream leaves a partial turn, not a fabricated successful answer. Specify exactly one terminal outcome per execution and ordering/sequence rules; a sequence number by itself does not implement resumable streaming.

Network chunks are not event boundaries: the model client/stream adapter buffers and frames bytes before schema validation. The package contains event definitions, not stream readers, provider connections or React rendering. If final usage is sent as an optional event, define its schema too; durable usage accounting must not depend on the browser receiving it.

#### Job-status formats: queued work is not a finished business result

`jobs.ts` defines acceptance, status and cancellation messages for Workflows:

```ts
type AiJobAccepted = {
  executionId: string;
  workflowId: string;
  state: 'queued';
  requestId: string;
  traceId: string;
};

type AiJobState =
  | { state: 'queued' }
  | { state: 'running'; stage: string }
  | { state: 'waiting_for_review'; reviewId: string }
  | { state: 'completed'; resultId: string }
  | { state: 'failed'; error: AiError }
  | { state: 'cancelled' };
```

The real status response wraps the state with execution/correlation identifiers and validates allowed stage values. It exposes safe domain progress rather than raw internal Workflow state. Document whether cancellation was requested or actually completed; do not report `cancelled` merely because a request to cancel was received.

This union illustrates possible protocol variants, not states enabled for every action. The three Workflows currently declared in this blueprint hand review off to app-owned records and do not emit `waiting_for_review`; their completed result can reference a draft or an evaluation with business decision `human_review`. Enable execution-level review waiting only with the explicit lifecycle contract described in Section 4.

Workflows and application services enforce state transitions and store results. The package describes the messages; it does not schedule jobs, poll endpoints, award XP or persist state. For LTE, `202 Accepted`/`queued` means evaluation will run; it must not be confused with a domain pass decision.

#### Usage metadata and context contracts

`usage.ts` describes safe token/cost metadata, attempt identity and actual/estimated/unknown usage. It does not calculate live provider prices, reserve budget or write the usage ledger. Those behaviours remain in worker policy/services/observability.

`context.ts` describes the assertion/envelope fields and version. Cryptographic signing/verifying stays in server security modules. Merely parsing an assertion's fields does not make its claims trusted. Shared definitions may name credentials as fields without containing any real credential values. Browser clients must never receive the execution assertion or service secrets.

#### Contract versions and coordinated releases

| Version | Meaning | Example change |
|---|---|---|
| Package version | Which library definitions/schemas a repository installed | New schema export or corrected validation |
| Wire contract version | Which request/result/event format services agree to exchange | Replace `message` with required `messages` |
| Agent/prompt version | Which execution behaviour produced a result | Revised Career prompt with unchanged response shape |

These versions are related but not interchangeable. Package installation does not deploy the worker, and a prompt update does not necessarily break the wire format. Schema changes can also be breaking: a formerly accepted value becoming invalid or a new event/error variant breaking an exhaustive client switch requires compatibility review.

For a breaking contract change:

1. Add versioned schemas and compatibility tests to the neutral package.
2. Build and distribute a pinned package release through controlled CI.
3. Deploy the worker supporting the old and new wire contracts.
4. Deploy compatible Pages adapters and any browser protocol changes.
5. Observe callers, complete the rollback window, then retire the old version explicitly.

Use additive changes only where old parsers tolerate them; `.strict()` schemas reject unknown fields, so adding a field is not automatically backward-compatible. Unknown versions fail before model spend. Test old/new caller combinations instead of assuming all repositories deploy together.

Local development may use `file:../skill-echosystem-packages/ai-protocol`, matching this workspace's package convention. Build inside the package directory before consuming its output. Independent CI needs a pinned published artifact or an explicitly coordinated package checkout; an uncommitted sibling folder is not a release strategy. Document exports and preserve lockfiles.

#### What must stay outside the package

| Excluded logic/data | Correct owner | Why |
|---|---|---|
| System prompts and agent manifests | Worker agent/config folders | Define reasoning behaviour and execution permissions |
| Provider/service keys, private signing keys, environment values | Server secret configuration | Shared packages must never distribute credentials |
| Provider SDK calls, stream transport, retries | `integrations/llm/` and server adapters | Need runtime bindings, execution budgets and tracing |
| Supabase clients, queries, repositories and R2 reads/writes | Approved tools/app services | Need independently enforced scope and business policy |
| Agent runners and orchestrator | AI worker | Apps depend on the interface, not worker internals |
| Feature resolution, budget decisions and workflow transitions | Server gateway/services/Workflows | These are authoritative behaviour, not data shapes |
| React components, hooks and Pages route handlers | Respective app | Avoid circular imports and runtime coupling |

Runtime schema validation code is allowed because it defines the communication agreement. Keep the package portable and free of side effects on import; do not read environment variables or open connections when importing it. Use explicit public exports, and avoid bundling server implementation through a shared barrel file.

If deterministic scoring/decision code must execute in both worker and app, extract it once into a separate proposed `ai-domain` package with versioned tests. Do not duplicate formulas or put scoring algorithms in `ai-protocol`. Final business decisions are revalidated by the app using that shared version. Dependency direction remains apps/worker -> neutral packages, never neutral packages -> apps/worker.

#### One Career Chat request using the package

```text
ai-protocol/src/private/schemas/career.ts defines input/request schemas
  -> src/index.ts exports schemas; src/types/protocol.ts derives public types
  -> Pages validates browser input and creates trusted server context
  -> Pages calls the typed careerTalentStrategist method with feature 'chat'
  -> AI gateway validates the received request using the same contract
  -> Prompted orchestrator selects permitted specialists outside the package
  -> Worker emits events defined in ai-protocol/src/private/schemas/streaming.ts
  -> Pages validates/adapts events and persists the conversation
  -> Errors/jobs/usage use their own agreed schemas where applicable
```

Package acceptance tests cover each schema's valid/invalid values, version negotiation, unexpected fields, malformed SSE events, state variants and error variants. Consumer contract tests must exercise actual RPC/Pages adapters, not only compare two helper return values. Typechecking verifies named method/input/output compatibility; runtime tests verify the data that actually crosses the boundary.

## 5. Prompted orchestrator and personalized specialists

### Persona catalogue

The following responsibility matrix is authoritative for prompts, manifests, routing fixtures and migration mappings. Broad persona descriptions below do not override it or activate dormant tasks.

| Runtime identity | Owns | Boundary |
|---|---|---|
| Career Talent Strategist | Career counselling and career/talent/workforce resource support | Does not own emotional-support interventions; ordinary respectful tone is shared |
| Senior Educator | Analysis, authoring, evaluation, learning facilitation, organization, educational resources and individualized support | Each product/task keeps its own permissions; peer/academic/curriculum extensions require activation evidence |
| Growth Support Advisor | Mentoring, motivation, emotional support, problem structuring, life skills, role modelling and advocacy | General support, not professional diagnosis or authoritative medical/legal decisions; dormant until reviewed |
| Context Specialist | Authorized evidence gathering, provenance, freshness, minimization and structured context | No domain advice, privilege expansion or recursive delegation |
| Platform Navigator | Product guidance and factual account/access explanations | Current account service wins over generic plan documentation; no mutations |
| AI Orchestration Lead | Validated selection, scheduling and synthesis across eligible tasks | No authority to expand task rights or declare its own output approved |

Inclusive AI Standard is a versioned policy shared across all identities, not a seventh agent. Growth must not claim licensure, diagnose conditions, pressure/manipulate actors or invent institutional support. Define escalation/support references and sensitive-request fixtures before its activation, including urgent-distress handling appropriate to the approved product policy. Career/education requests that need an inactive Growth task do not silently inherit it.

Six agents plus one global policy are the canonical runtime identities. Folder names in §4 map to them (`agents/career-talent-strategist/`, `agents/senior-educator/`, `agents/growth-support-advisor/`, `agents/context-specialist/`, `agents/platform-navigator/`, `orchestrator/` for the Orchestration Lead, `prompts/shared/inclusiveAiStandard.ts` for the policy).

There are five persona runners and one Orchestration Lead, not six independently exposed persona methods plus another orchestrator. The Lead is the existing `orchestrator/` implementation and cannot be scheduled as its own child. “30+ years equivalent expertise” below is a prompt style/quality target, not actual employment history, a credential or verified model capability; agents must not present it as a factual qualification to users.

The Inclusive AI Standard has its own version/hash, composed into planning, task and synthesis prompts and recorded with accepted executions. `security/outputPolicy.ts` enforces applicable output rules before business application or delivery; inclusion is not guaranteed merely by storing a prompt file. Structured results retain their strict schemas and cannot gain free-text commentary or changed scores from this policy. Streams validate permitted chunks/events and apply the configured checks before emission, failing explicitly when necessary; tokens already delivered cannot be retroactively withdrawn. Policy changes require regression evaluation across active tasks and compatible replay rules, even though policy is not versioned separately for each persona.

| Agent                        | Detailed dynamic responsibility                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                              |
| ---------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **Career Talent Strategist** | Senior-level career and talent expert with **30+ years equivalent professional expertise** who dynamically provides **counselling and resource support** across career and workforce needs. Handles career strategy, role-fit analysis, skills and capability matching, resumes and professional profiles, employability, opportunity discovery, talent identification, candidate-role alignment, career pathways, workforce insights, and informed career or talent decisions based on the authorized task context.                                                                                                                                                                         |
| **Senior Educator**          | Senior-level education expert with **30+ years equivalent professional expertise** who dynamically handles the complete teaching and learning domain. Acts as an **academic guide, assessment analyst, assessment designer, evaluator, learning coach, learning facilitator, organizer, resource provider, peer-collaboration facilitator, individualized-support provider, and promoter of inclusive learning**. Handles teaching, concept explanation, academic guidance, assessment creation, performance analysis, evaluation, curriculum support, personalized learning, learning-path design, resource recommendations, collaborative learning, and inclusive educational experiences. |
| **Growth Support Advisor**   | Senior-level growth and development expert with **30+ years equivalent professional expertise** who dynamically supports personal and professional development. Acts as a **mentor and guide, motivator, problem solver, life-skills coach, emotional-support provider, role model, and advocate**. Handles motivation, confidence, engagement, communication, decision-making, goal setting, problem-solving, life skills, interpersonal development, barrier identification, appropriate emotional support, advocacy, action planning, and long-term growth.                                                                                                                               |
| **Context Specialist**       | Senior-level context expert with **30+ years equivalent professional expertise** who prepares context for authorized server requests and orchestrator-scheduled tasks. It identifies required evidence, gathers only authorized information, checks structure, provenance, freshness and relevance, filters unnecessary data, and provides a structured **task-specific context package**. It does not certify the truth of arbitrary source text or automatically run before every agent. It does not provide domain advice or make final decisions.                                                                                                                                   |
| **Platform Navigator**       | Senior-level platform expert with **30+ years equivalent professional expertise** who dynamically handles platform-related assistance based on current product, access, configuration, subscription, and available features. Explains how to use the platform, available capabilities, navigation, workflows, plans and subscriptions, feature access, account capabilities, processes, terminology, common issues, and troubleshooting steps without depending on a fixed type of user.                                                                                                                                                                                                     |
| **AI Orchestration Lead**    | Principal-level AI coordination expert with **30+ years equivalent multi-domain expertise** who serves as the central coordination layer. Understands the request and intended outcome, identifies required capabilities, determines which agent or combination of agents should handle the task, requests additional context through the Context Specialist when needed, validates dependencies and boundaries, coordinates sequential or parallel execution, manages multi-agent collaboration, and synthesizes validated outputs into one coherent final response.                                                                                                                        |

**Responsibility consolidation:** Career and talent work belongs to Career Talent Strategist; education analysis, authoring, tutoring, curation and LTE evaluation belong to distinct Senior Educator tasks; mentoring and development belong to Growth Support Advisor. Context Specialist prepares scoped evidence, Platform Navigator handles product guidance, and AI Orchestration Lead coordinates execution. Inclusive AI Standard is shared policy, not a seventh agent.

Earlier persona lists are superseded by these six descriptions; this document makes no claim about their availability in Git history. New responsibilities require reviewed task contracts and goldens within an appropriate existing persona, or an explicit new catalogue entry when they warrant a distinct identity. Descriptive role breadth never enables an unregistered task.

### Evidence and responsibility grouping

The following sources were inspected during the earlier migration analysis. They establish current responsibilities, not an already implemented agent runtime. The proposed grouping follows the user's requested responsibility-based design.

| Inspected source | Current evidence | Proposed owner |
|---|---|---|
| SP `functions/api/career/handlers/chat.ts`, `ai/intent-detection.ts` and `context/assessment.ts` | Chat detects intent and assembles learner, completed assessment, progress, course and opportunity context; intent detection uses patterns/chips | Orchestrator interprets the request; specialists receive only the context needed for their tasks |
| SP `functions/api/assessment/services/core/report-generator.ts` and `handlers/generate-strengths-growth-plan.ts` | Personalized report narratives and strengths/growth guidance based on assessment and role capabilities | Senior Educator (analysis tasks) |
| SP `functions/api/role-overview/handlers/course-matching.ts` | Matches supplied courses to a role and returns IDs plus reasoning | Senior Educator (curation task), using Career Talent Strategist output when the request also needs career advice |
| SP `functions/api/ai-tutor/handlers/actions.ts` | Includes database operations such as interaction/view writes alongside the tutor feature | Business operations remain in app services; folder membership alone does not make them agent reasoning |
| LTE `functions/lib/artifact-evaluator/artifact-evaluator.ts` | Rubric prompt, assessability checks, human-review fallback and XP-related application logic | Evaluation reasoning goes to Senior Educator's evaluation task; authoritative application remains in LTE |

The five personas plus Orchestration Lead define target responsibilities. Some tasks migrate existing code; new context/platform/growth tasks need their own contracts. Task schemas, tools, product scope and budgets remain independently enforced within each persona:

- **Career Talent Strategist** — role exploration, career fit, resume guidance/parsing, opportunity recommendations and (once contracted) recruiter-side talent discovery; uses Educator analysis findings without rescoring; owns career counselling and career/talent resource support; emotional-support tasks belong to Growth Support Advisor.
- **Senior Educator** — assessment interpretation and explanation (explaining a saved report must not create a new assessment or rescore it), report narratives, growth guidance, question authoring (creation only, never grading; bank publishing remains an app operation), tutoring and study guidance, course matching and summaries, academic programs and choices, peer facilitation, and LTE artifact evaluation. Grading shares the manifest but runs under an isolated evaluation tool subset with stricter limits, and it cannot award XP: submission revision, evidence validation and human-review/XP application keep their own contracts.
- **Growth Support Advisor** — mentoring, motivation, barrier surfacing, problem solving and life skills. All five features are greenfield with no migration source; each activates only with its own contract and goldens.
- **Context Specialist** — gathers, validates, filters and organizes authorized task context on delegation; read-only tools, delegates to nobody.
- **Platform Navigator** — platform usage, navigation, feature, subscription and account guidance; read-only tools, no mutations.
- **AI Orchestration Lead** — interprets requests, selects agents, coordinates execution, synthesizes one answer.

These are shared implementations personalized per request, not a new deployed agent or model trained for every learner. Dormant responsibilities (talent, academic, growth, navigator, peer facilitation) take no traffic until their contracts are approved. The Inclusive AI Standard is composed and checked by the common execution pipeline as specified below.

### The orchestrator has its own prompt

`orchestrator/prompts/v1.ts` defines its identity and assignment instructions. The prompt receives the requested outcome, contract action, approved specialist descriptions/task schemas, minimized authorized actor context and remaining execution limits. It must:

1. Understand the request in conversation context, including requests spanning several responsibilities.
2. Select one or more eligible specialists and express dependencies and bounded task inputs.
3. Ask for clarification when intent or required context is genuinely missing; report unsupported scope when no permitted specialist can fulfill it.
4. Preserve the required response contract and distinguish explaining saved information from requesting new analysis or a business mutation.
5. Return a structured plan, never executable code, arbitrary tools, SQL or newly invented agent names.

Illustrative prompt instruction: “Coordinate the learner's request using the eligible specialists supplied by the server. Delegate assessment interpretation to Senior Educator analysis, career guidance to Career Talent Strategist, tutoring to Senior Educator tutoring, and course matching to Senior Educator curation, only where the lead feature permits those tasks. Use only authorized evidence. Request clarification when necessary. Return the plan schema; do not grant access or execute business writes.” This describes the prompt's responsibility; production wording and routing fixtures must be reviewed together.

`planSchema.ts` defines a bounded discriminated outcome: `delegate` with tasks/dependencies and final-output mode, `clarify` with a safe question, or `unsupported` with a stable reason. Each task identifies an approved specialist, responsibility/task kind, validated input references and dependencies. `planValidator.ts` checks that tasks fit the action, output contract, eligible catalogue, permissions, resource scope and remaining budget. Model-produced identity, feature claims or budget increases are never trusted. Invalid plans cannot execute; any repair attempt is bounded and charged, and exhaustion returns an explicit failure.

The planner's internal outcomes do not change the RPC response type. The front door maps `clarify`/`unsupported` to its explicit events. Direct persona chat may express a safe clarification or scope explanation as ordinary answer text within its existing stream contract; it cannot introduce front-door-only events. A bounded/job action requiring absent input returns `INVALID_INPUT` before scheduling; a well-formed action with no enabled implementation returns `DEPENDENCY_UNAVAILABLE` with a safe reason, not a fabricated job. Authorization failures remain `FEATURE_ACCESS_DENIED` or the applicable ownership/authentication error. Filtering a catalogue for permissions must not turn a known prohibited operation into an unsupported-capability message or allow the planner to bypass it.

The prompt proposes the assignments; the scheduler executes only a validated plan. Specialists return results to this same orchestrator and do not recursively launch arbitrary peers. The orchestrator may propose a bounded follow-up plan after results, validated under the original execution scope and remaining budget. Acyclic task graphs and a total replan/hop cap prevent loops across plans as well as within one plan. Exact concurrency, routing retry and replan caps are required per-action policy, not assumed universal numbers.

Graph nodes are task IDs, not persona IDs. Senior Educator analysis -> Career Talent Strategist guidance -> Senior Educator curation is a valid acyclic task graph when each task is distinct and permitted. Repeating the persona does not itself create a cycle; recursively relaunching an existing task or bypassing replan limits does. Shared persona membership never lets a task call sibling modules with broader permissions outside `invokeAgent`/`invokeTool` policy.

Every internal task carries its parent execution/operation identity. Internal delegation and Workflow resumption use `invokeAgent` under that admitted execution, not public persona RPC methods that would create fresh admissions or budgets. If a tool or context task needs a follow-up, the scheduler checkpoints its result/need and validates the next task before continuing. This rule includes Context Specialist and prevents hidden planning loops.

### Personalization and feature access

#### Typed context handoff

Define public context request/bundle/failure wire schemas in `ai-protocol/contextGather` (under the schema path in Section 4), and internal `TaskOutcome<T>` and handoff state in worker execution schemas. Validate the handoff before scheduling it:

```ts
type TaskOutcome<T> =
  | { type: 'completed'; result: T }
  | { type: 'needs_context'; request: ContextNeed }
  | { type: 'failed'; error: AiError };
interface ContextNeed {
  requestingTaskId: string;
  purpose: string;
  requiredEvidence: EvidenceKind[]; // Task-policy allowlist, not arbitrary query strings.
  resourceRefs: ScopedResourceReference[];
  maxItems: number; // Requested cap can only lower policy.
}
interface ContextRequest {
  need: ContextNeed;
  targetTaskId: string;
  continuationId: string;
}
interface ContextBundle {
  evidence: ContextItem[];
  sources: SourceReference[];
  missing: EvidenceKind[];
  stale: EvidenceKind[];
  gatheredAt: string;
}
type ContextFailure = {
  code: 'CONTEXT_UNAVAILABLE' | 'CONTEXT_STALE' | 'CONTEXT_LIMIT_EXCEEDED';
  requestId: string;
};
```

The scheduler supplies task/continuation identity, verifies any agent-provided requesting ID against the active task, intersects resources/evidence kinds with target policy, and checkpoints the need before gathering. Public `gather` wraps `ContextBundle` in `AiResult`; expected context failures use a versioned typed detail, while authentication/permission failures retain their security error. Model requests never supply trusted identities or permissions.

Configure numeric `maxContextRequestsPerTask`, `maxContextBytes`, `maxContextItems`, `maxContextDepth` and `maxContextTokens` before enabling context delegation. Repeated equivalent needs share an idempotent continuation identity; only bounded distinct requests may proceed. Context Specialist cannot return its own `needs_context` or delegate further. Resume the paused logical task with the bundle and a new attempt/span under its existing budget; preserve completed outputs. Missing/stale evidence leads to an explicit clarification, failure or policy-approved partial evidence result, never unlimited gather loops. Deterministic tasks wrap results in `completed`; `needs_context` is never a browser event or hidden job acceptance.

Authorized context can include grade level, stated goals, profile, saved assessment references and revisions, learning progress and relevant conversation summary. The source of each item accompanies the context; missing data is marked missing rather than invented. Load minimal context for routing, then let scoped tools fetch specialist-specific evidence. Do not give every specialist the learner's entire record.

The conversation DO belongs to the orchestrated conversation so a turn can move from Senior Educator to Career Talent Strategist without losing continuity. Its identity is derived from product, tenant, user and conversation ID. It stores bounded working state; the app remains the canonical conversation owner. Specialists get task-specific slices, never another learner's memory.

Features authorize operations; specialist names do not grant features. The eligible task catalogue is the intersection of request scope, current product policy and approved manifests. `career_ai` must not implicitly authorize paid assessment creation or unrestricted tutor operations. Whether reading/explaining an existing report inside Career Chat needs any additional feature is an explicit product-policy mapping before cutover. Internal collaboration does not itself consume a new purchased feature unless that operation's defined policy says it does.

### Concrete assignments and response handling

| Request from the app | Orchestrator assignment | Result handling |
|---|---|---|
| Career chat: “Explain my assessment results” | Senior Educator explanation task using the authorized saved report | Chat answer; no new analysis job or score write |
| Career chat: “Based on my assessment, which career fits me and what should I learn?” | Senior Educator analysis interpretation -> Career Talent Strategist guidance -> Senior Educator tutoring/curation recommendations, subject to scope | Orchestrator combines evidence-backed results into one personalized chat response |
| `seniorEducator({ feature: 'analyze' })` for a submitted attempt | Assessment analysis task; the action requires the analysis Workflow contract | Queue/job response; structured report application after revision checks |
| LTE `seniorEducator({ feature: 'grade-submission' })` | Senior Educator evaluation task under the submitted revision/rubric scope | Evaluation Workflow; LTE validates and applies the proposal |

An assessment-only operation admits Senior Educator analysis plus explicitly permitted read-only context tasks; it does not admit the persona's entire task catalogue. The prompted orchestrator still interprets the authorized task, but cannot substitute the Career Talent Strategist merely because the attempt contains career-related text. Conversely, `careerTalentStrategist({ feature: 'chat' })` must not force every question into counselling: the same method can engage Senior Educator analysis, tutoring or curation features when the request and scope call for it, subject to the lead chat feature's delegation policy and each child task's own schema, product and permission checks. The child task need not be a public feature of the lead method.

For a single specialist chat answer, the orchestrator can forward that validated specialist stream without a second paraphrasing call. For a multi-specialist response, collect validated intermediate results and use the orchestrator's synthesis prompt to compose the final answer. Do not interleave private intermediate deliberations into browser SSE. Planning and evidence collection happen before final answer deltas; existing progress events may be used only if the browser contract supports them. Track the added time to first answer token and all planning/synthesis model costs.

Workflows persist the validated plan, approved manifest/prompt versions, input revisions, task outputs and step identities. A retry reuses the accepted plan and successful step outputs; it does not reroute completed work or repeat paid calls simply because a process restarted. New plans require an explicit bounded transition with their own trace record. Long work selected inside a chat must honor the chat contract: ask the user to use an approved job initiation path or introduce a reviewed job-handoff event; never silently replace an SSE response with a job object.

### Routing and personalization acceptance tests

Use reviewed fixtures for assessment explanation, new analysis, career advice, learning help, mixed requests, ambiguous requests, missing assessments and unsupported responsibilities. Verify acceptable assignments and outcomes rather than exact model prose. Test wrong-specialist plans, invented agents, denied-feature tasks, unsafe task inputs, cyclic/repeated plans, budget exhaustion, malicious document instructions and cross-user context. Run these evaluations on orchestrator prompt/model changes. Record selected responsibilities, plan validation results and evidence references, not private chain-of-thought.

## 6. SkillPassport: verified sources and replacements

Paths in this table are relative to `skillpassport/`. Source presence and relevant responsibilities were checked locally; deployed routes, active frontend callers and database contents require cutover verification.

| Existing source | Remove/move from it | Replacement | Keep in SkillPassport |
|---|---|---|---|
| `functions/api/career/[[path]].ts` | Direct selection of local AI execution handlers after migration | Existing routes call typed `aiBinding` methods | Authentication, `career_ai` gate, HTTP contract, non-AI career routes |
| `functions/api/career/handlers/chat.ts`; `career/ai/*`; `career/context/*` | Prompt assembly, provider streaming and reasoning context construction | Prompted orchestrator + selected specialists + approved tools/model client | Conversation ownership, rate admission, canonical `career_ai_conversations` persistence and SSE adapter |
| `functions/api/career/handlers/parse-resume.ts`; `resume-parser/*` | AI parsing branch and reusable parsing code where needed | `careerTalentStrategist({ feature: 'resume-parse' })`, Strategist runner/pure parser | Upload permission, size limits, R2 references and resume writes |
| `functions/api/career/handlers/field-keywords.ts`; `recommend.ts`; `analyze-assessment.ts` | AI execution/context fetching | Named Strategist/Educator action; scoped tools | Route validation and compatibility response |
| `functions/api/shared/ai-config.ts` | Provider fallback, retry, JSON repair and provider credentials | `integrations/llm/*`, versioned model policy | Only app-needed non-provider constants until callers migrate |
| `functions/api/analyze-assessment/handlers/analyze.ts`; its prompts | Prompt/model orchestration and direct AI-context queries | Senior Educator + Analysis Workflow + tools | Request/resource checks, stable report response/application service |
| `functions/api/assessment/services/analyzers/*`, `generators/*`, `core/report-generator.ts`, `core/career-cluster-generator.ts` | AI synthesis and report reasoning | Educator runners and Workflow steps | Non-AI orchestration needed by existing routes during transition |
| `functions/api/assessment/services/core/scoring-service.ts` | Shared deterministic formulas only if relocation is needed | Single shared pure domain implementation | Same scores/formulas; app validates authoritative result |
| `functions/api/assessment/services/core/assessment-repository.ts`; `handlers/submit.ts` | No blanket move | Existing app repository plus explicit job scheduling adapter | Attempt creation/save/submission, authorization and database writes |
| `functions/api/assessment/handlers/generate-strengths-growth-plan.ts` | Provider logic | `seniorEducator({ feature: 'growth-plan' })` | Authenticated client route, report ownership |
| `functions/api/role-overview/[[path]].ts`, handlers and prompts | Overview/course-matching reasoning | Career Talent Strategist role task / Senior Educator course task via orchestrator | Existing UI adapters, authorized caches and response contract |
| `functions/api/ai-tutor/handlers/*`, `utils/*` | Chat/suggestion generation and prompt assembly only | Senior Educator through orchestrator and typed RPC | Generation-usage enforcement, feedback/progress writes, deterministic templates as appropriate |
| `functions/api/question-generation/handlers/*`, `prompts.ts`, model selection in `adaptive-constants.ts` | Question generation/provider execution | Senior Educator + QuestionBank Workflow | Request permissions, final normalization, draft/publish business service |
| `functions/api/embedding/services/embeddingWorkerClient.ts` | Only migrated AI-action callers switch adapters | Worker embedding tool -> existing `EMBEDDING_SERVICE` | Existing non-migrated embedding routes and ownership/vector-write validation |
| `functions/api/course/handlers/ai-video-summarizer.ts`; `utils/video-processing.ts` | Summary, notable-quote, quiz and flashcard provider calls | Senior Educator content/authoring tasks under a reviewed `summarize-video` aggregate contract, or explicit separately versioned task mappings | Transcript authorization, saved-output shape, optional-generation flags/fallback semantics and course persistence |

**Assessment submission is not analysis today:** the inspected `handlers/submit.ts` validates ownership and saves responses/status. It does not start AI analysis. Add analysis scheduling to the actual analysis initiation path, or deliberately change the submit contract in a reviewed migration. Do not introduce duplicate analysis triggers.

The two assessment implementations need grade-by-grade golden comparisons before consolidation. Do not delete either solely because its directory appears legacy. Retain the bounded LTE capability fallback contract where currently required, but do not apply that business fallback to authorization or spending failures.

Targeted source recheck (2026-09-10): Career Chat still owns direct provider streaming and conversation persistence; the analysis handler composes grade-specific prompts; assessment submission saves responses/status without initiating analysis. The video summarizer calls `generateVideoSummary`, `extractNotableQuotes`, `generateQuizQuestions` and `generateFlashcards`, including optional-generation branches. Its replacement must cover those outputs and response semantics before removing `video-processing.ts` or provider credentials; moving only summary generation is not full cutover of that route. This is source-level evidence, not verification of every deployed caller or production data path.

### Proposed SkillPassport adapter files

- `functions/lib/aiBinding.ts`: request-scoped typed binding access and transport error normalization.
- `functions/lib/aiExecutionContext.ts`: derive trusted scope and issue short-lived execution assertions.
- `functions/services/ai/analysisJobs.ts`: persist operation/job links and reconcile scheduling failures.
- `functions/services/ai/applyAnalysis.ts`: validate revision, schema and ownership before idempotent result application.
- `functions/services/ai/conversationPersistence.ts`: preserve existing conversation transaction logic; dedupe by operation/turn ID.
- `functions/api/internal/ai/data.ts`: authenticated fixed data operations, allowlisted through app repositories.
- `functions/api/internal/ai/apply.ts`: authenticated result/draft application, current-state checks and audit.
- `functions/api/ai/executions/[id].ts`: ownership-protected status/cancel adapter; no arbitrary agent dispatch.
- Matching `__tests__` suites for adapters, services and endpoint authorization.

These are proposed paths, not existing modules. Existing domain endpoints remain the public API; a generic browser `/api/ai/run` is not needed.

### Browser cleanup is replacement, not deletion of features

Verified browser provider references occur in `src/features/counselling/api/{aiCareerPathService,counsellingService}.ts`, `career-assistant/api/openAIClient.ts`, `university-ai/api/openAIClient.ts`, `educator-copilot/api/educatorIntelligenceEngine.ts`, `recruiter-copilot/api/{recruiterIntelligenceEngine,queryParser,advancedIntentClassifier}.ts`, and `src/features/admin/ui/CareerPathDrawer.tsx`.

Replace provider calls with authenticated domain API clients. Keep React components and their user flows. Educator/recruiter/university capabilities need an explicit domain contract and approved registry mapping before migration; do not route them into an unbounded generic agent or silently claim they are covered by Career Chat. Deterministic parsing can stay deterministic. Remove browser SDK dependencies only when the import graph is clean. Remove browser-exposed key variables and rotate affected keys during controlled deployment; never copy their values into this document.

## 7. LTE: verified sources and replacements

Paths below are relative to `lte/`.

| Existing source | Move/replace | Keep in LTE |
|---|---|---|
| `functions/lib/ai-engine/openrouter/client.ts` and supporting files | Provider transport -> worker model client | Compatibility adapter until final caller migrates |
| `functions/lib/artifact-evaluator/artifact-evaluator.ts`: `evaluateArtifactSubmission` | Prompt, model execution and context reasoning -> Senior Educator evaluation task | App integration adapter during cutover |
| Same file: `buildEvaluationUserContent` | Bounded context builder -> `agents/senior-educator/evalContext.ts` | Permission to access underlying artifact/template data |
| `functions/lib/artifact-evaluator/response-schema.ts` | Shared result schema and pure rubric/decision rules -> neutral packages | Revalidation at application boundary |
| `artifact-extractor.ts`, `artifact-file-guard.ts`, `constants.ts` | Heavy extraction -> Workflow tool; share applicable pure validators | Early upload/body caps, signature checks and R2 ownership |
| Same evaluator: `processAndSaveArtifactEvaluation` | Split reasoning invocation from result application | Evaluation persistence, current-state validation, deterministic XP/progress writes and fallback guard |
| `functions/api/v1/artifacts/queries.ts` | Replace inline evaluation call with durable scheduling and completion service | Submission idempotency, ownership, uploaded object bookkeeping and safe rollback semantics |
| Same file: `rerunEvaluationForDuplicateSubmission` and duplicate-submission recovery branch | Replace inline provider rerun with reconciliation/resumption of the stable evaluation operation | Ownership, persisted submission/file references, revision checks and duplicate-response contract |
| `functions/api/v1/artifacts/submit/index.ts` | Coordinated async response adapter | Authentication, rate checks, multipart limits and submission validation |
| `functions/api/v1/artifacts/submissions/[id]/evaluation.ts` | Extend pending/completed status handling | Ownership-protected evaluation read |
| `functions/lib/query-gateway/*` | Reuse behind LTE internal data services | Table/column/filter/tenant policies and database credentials |
| `functions/lib/xp-engine*` | No move into model reasoning | Authoritative XP, progression and deterministic business behaviour |

The current `queries.ts` awaits `processAndSaveArtifactEvaluation` and returns `evaluation_status: completed`. Moving to Workflows is an API/UI change: return a distinct pending evaluation state and poll. HTTP `202 Accepted` means queued processing, not the domain decision `accepted` meaning a pass. Do not award XP at queue acceptance.

Targeted source recheck (2026-09-10): production-source calls to `processAndSaveArtifactEvaluation` in `queries.ts` include both initial submission and recovery of a duplicate submission lacking evaluation results. Migrate both callers. After durable cutover, a missing result triggers job lookup/reconciliation by stable operation identity; it must not launch the old inline provider path alongside the Workflow. Only schedule missing work after checking durable acceptance and current revision. Validate pending/complete duplicate responses and crashes during application as part of the LTE cutover gate.

Existing fallback must remain: unavailable/unreadable/invalid evaluation -> `human_review`, zero calculated XP, no pass. Human-review resolution uses authorized backend policy; publishing/review approval never comes from the LLM.

### Proposed LTE adapter files

- `functions/lib/aiBinding.ts` and `aiExecutionContext.ts`: typed per-request RPC plus trusted execution scope.
- `functions/services/artifacts/evaluationJobs.ts`: durable enqueue handoff, operation identity and job linkage.
- `functions/services/artifacts/applyEvaluation.ts`: extract the persistence/business portion of `processAndSaveArtifactEvaluation`; apply a result exactly once for the expected submission revision.
- `functions/api/internal/ai/data.ts`: authenticated scoped submission/rubric/template reads through the existing query gateway.
- `functions/api/internal/ai/apply-evaluation.ts`: authenticated completion callback into `applyEvaluation`.
- Matching `__tests__` suites, including existing artifact tests and golden fixtures.

Persist a job intent/outbox with the submission, then retry scheduling by stable execution ID. Once durable acceptance occurs, transient evaluation failure must not delete the submitted artifact using the old inline rollback path. Preserve original cleanup for failed upload/submission transactions before acceptance. Callback retries and duplicate results cannot duplicate XP or progress changes; enforce uniqueness and atomic business writes in the app database.

Teaching/catalogue reads, learning paths, non-AI readiness/progression, SSO exchange and shadow synchronization remain app responsibilities. This migration does not claim that every LTE feature needs an AI agent.

## 8. Three end-to-end flows

### Career AI Chat from SkillPassport

```mermaid
sequenceDiagram
    participant U as Learner
    participant P as SP Pages
    participant G as AI Gateway
    participant C as Orchestrator
    participant A as Selected Specialist
    participant T as Approved SP Tools
    participant M as Model Client
    U->>P: Career chat request
    Note over P: Auth, ownership, access check, operation ID
    P->>G: Strategist chat call with scoped assertion
    Note over G: Validate, authorize, reserve budget, trace
    G->>C: Career chat action
    C->>M: Planning prompt with specialists and context
    M-->>C: Structured assignment plan
    Note over C: Validate scope, schemas, dependencies, budget
    C->>A: Approved task with context and budget
    A->>T: Read saved assessment and careers
    T->>P: Authenticated scoped internal read
    P-->>T: Minimal authorized data
    A->>M: Validated prompt with limits
    M-->>A: Stream chunks
    A-->>C: Validated task output or stream
    Note over C: Combine results, validate final contract
    C-->>P: Final stream through gateway
    P-->>U: Existing SSE event format
    Note over P: Persist turn idempotently
    Note over G: Settle usage and durable event
```

Conversation Agent identity is derived server-side from product, tenant, user and conversation ID. User-supplied DO names cannot select another learner's state. Serialize conflicting turns or use turn/revision checks; browser retries cannot launch duplicate paid generations.

### Assessment analysis from SkillPassport

1. Pages verifies the submitted attempt and its revision. It persists an analysis operation/job intent.
2. `seniorEducator({ feature: 'analyze' })` enters the gateway. The prompted orchestrator assigns Senior Educator analysis within the action's scope. The validated plan is persisted and scheduled in the registered Analysis Workflow required by this action's response contract.
3. Return job identity. The browser shows pending analysis rather than waiting for a long HTTP request.
4. Workflow reads the frozen attempt through an authorized tool; pure code computes scores, then the Senior Educator generates bounded narrative sections.
5. Validate outputs and submit the proposal through `applyAnalysis`. The app rejects stale revisions and validates deterministic scores before saving.
6. Polling exposes completion or recoverable failure. Retry persistence without rerunning a successful model step where a durable validated result exists.

### Artifact evaluation from LTE

1. LTE validates submission/upload, stores R2 objects and submission data, and persists a scheduling intent.
2. `seniorEducator({ feature: 'grade-submission' })` enters the same gateway. The orchestrator's prompt assigns Senior Educator's scoped rubric evaluation task; validated execution uses ArtifactEvaluationWorkflow and persists the plan before returning durable acceptance.
3. Workflow extracts authorized files under size/type/time/network policy; the agent evaluates against the fixed rubric.
4. Shared deterministic validators recompute permitted decisions and reject unsupported evidence/output. Provider failure produces explicit human-review fallback.
5. Completion calls LTE's authenticated apply service. LTE checks current submission revision, cancellation, ownership and idempotency, then applies evaluation/XP/progress atomically as required.
6. The existing evaluation endpoint exposes pending/completed/human-review state. Human approval is a separate authorized state transition, never an LLM tool granting itself approval.

## 9. Data, tools, memory and security

The worker CRUD gateway is an internal policy component used by named tools. It is not a public endpoint accepting a table name from the model. Fixed app service operations resolve to allowlisted repositories with table, operation, column, filter, sort and pagination checks; scopes are injected server-side. Important writes use transactions, current-state checks, idempotency and audit. No `executeSql`, arbitrary shell, or generic network tool is exposed.

| State class | Store/owner | Rules |
|---|---|---|
| Business | Each app's Supabase; artifact blobs in R2 | Canonical source, ownership enforced, business retention policy |
| Conversational | Orchestrator conversation DOs | Minimal working history/summary; versioned schema; not sole copy of saved conversations |
| Operational | Workflows + execution/budget ledgers | Steps, reservations, status, revision and idempotency records |
| Ephemeral | Request memory | Prompt assembly/tool buffers; bounded size; discarded after execution |
| Usage/audit | Dedicated durable ledger, separate from conversation memory | Append-only ordinary access; restricted corrections and reconciliation |

Define explicit retention durations before production in configuration for each class, plus user deletion/revocation hooks, R2 reference expiry, DO migrations and corrupted-state recovery. Do not claim compliance or provider data residency without a documented review. Prompts, uploaded content and raw answers are not routine telemetry. Record prompt versions/hashes and structured outcomes, not private chain-of-thought.

Tool-returned text, documents and database user text remain untrusted data. Delimiters help organization but do not replace independent authorization. External fetches validate protocol, host, redirects, private-network destinations, bytes and timeout. Large artifacts are references, not repeatedly copied into agent state.

## 10. Tracing, token usage, budget and audit

Every request receives `requestId` and trace context at Pages. Every execution has an `executionId`, every durable run a `workflowId`, and every logical mutation a scoped `operationId`. Retries may have new request IDs but retain the same operation identity. Each agent/tool/model attempt gets its own child span and attempt number.

```text
trace: career-chat
  pages.auth
  pages.ownership-and-feature-access
  ai.gateway.admission
  orchestrator.plan@prompt-version
    model.planning-attempt-1
  orchestrator.plan-validation
  orchestrator.execute@accepted-plan-id
    selected-persona@approved-version
      tool.getAssessment@version
      tool.searchRoles@version
      model.attempt-1
      model.attempt-2 (only on permitted retry/fallback)
  orchestrator.synthesis (multi-specialist answer, if required)
    model.synthesis-attempt-1
  stream.completed | stream.cancelled | stream.failed
  pages.conversation-save
  usage.finalized
```

Usage event fields: event/execution/request/trace/workflow IDs; agent/action/prompt/contract versions; product and privacy-controlled actor reference; model/provider/provider-request-ID; input/output/cached tokens when supplied; actual-vs-estimated-vs-unknown usage; versioned price reference and estimated cost; retries, tool calls, hops; first-token/total latency; outcome. Provider aliases may not expose a real model revision: record unknown rather than invent it.

Reserve budget atomically before each admitted execution/parallel allocation, account for every provider attempt, and settle once using idempotent events. The global budget ledger and durable usage store have distinct responsibilities. KV may cache summaries but cannot be the authoritative concurrent budget or audit ledger.

Terminal execution writes its outcome/usage event into a durable operational outbox; a queue consumer stores usage idempotently and retries failures, with DLQ alerts. Provider calls and durable writes are not one transaction: crashes can leave usage unknown. Reconcile provider/execution evidence and conservatively retain reservations; do not promise exact accounting in every crash window or assume unknown means zero. `finally`/`waitUntil` alone is not durable delivery.

For streaming, finalize at stream close/error/disconnect, propagate cancellation upstream and preserve partial status. Final usage is persisted independently of browser connectivity; an optional final SSE event carries a safe summary. Record conversation-save failure separately from model success; do not regenerate an answer merely to retry its save.

For Workflows, record admission and step attempts immediately, then terminal usage at completion/failure/cancellation. Operational audit records include allowed/denied policy decisions, delegation, review transitions and result application; ordinary agents have no ability to rewrite audit history.

Dashboards: latency/first-token time, admission denials, unknown-usage rate, model/tool failures, retries, spend by action/product, queue lag, workflow duration, unfinalized reservations and persistence failures. Alerts: anomalous spend, error spikes, stuck executions, DLQ backlog and stale accounting. Sampling ordinary traces must not discard required usage/audit events.

## 11. Bindings and independent deployment

Both Pages apps get a typed `AI_SERVICE` binding to the named `AiService` entrypoint. Resolve it per request, following the existing request-scoped binding rule. Do not cache clients that capture request bindings in module globals.

The AI worker needs conversation DO bindings, execution/budget ledger DO bindings, analysis/question-bank/artifact Workflow bindings, usage queue producer/consumer configuration, and the embedding service binding. Optional cache bindings are read optimizations. DO migrations and Workflow class exports are version-controlled.

Internal app service clients use environment-specific authenticated Pages endpoints; Pages is not assumed to export a custom Worker RPC service. Service credentials and production binding configuration are injected by controlled CI. Commit safe templates/local defaults only, in accordance with the supplied production-configuration rule. Do not include actual production URLs, binding values, account IDs or credentials here.

Pin and test compatible Workers/Agents/Workflows versions and generate binding types. Deploy compatible contracts/worker capabilities before changing Pages callers; keep the prior contract available during rollback. Provider keys leave Pages only after every relevant caller has moved. No direct production deployment from a developer laptop.

Cloudflare reference: [RPC typing](https://developers.cloudflare.com/workers/runtime-apis/rpc/typescript/), [RPC visibility](https://developers.cloudflare.com/workers/runtime-apis/rpc/visibility/), and [Agents with Workflows](https://developers.cloudflare.com/agents/concepts/workflows/). Stateful conversations use Agents/DOs; long retryable jobs use Workflows under the supplied rules, irrespective of other available runtime features.

## 12. Migration phases and verification gates

### Auditable activation and operational records

The migration skill's [action catalogue rules](../../.agents/skills/ai-worker-migration/references/action-matrix.md), [actor and handoff rules](../../.agents/skills/ai-worker-migration/references/actor-and-context.md), and [production evidence specification](../../.agents/skills/ai-worker-migration/references/production-evidence.md) define the implementation artifacts for this blueprint. The seed catalogue lists proposed public selections with activation off and unresolved fields explicit; it does not invent SSO keys, budgets or deployed versions. Generate runtime coverage from actual protocol/manifest exports and compare exact product/method/feature/mode identities before activation.

Every selected action needs a concrete versioned policy and SLO record, operational owner/runbook, environment and release-compatibility evidence, evaluation dataset/results and rollback/canary plan. Missing required values block that action's activation, not all safe local implementation. Mode-inapplicable metrics need an explicit justified `not_applicable`, never unexplained nulls. Internal child tasks need the same coverage/policy checks even if not public RPC features.

Implement the reconciler and its scheduled/queue wiring, not just documentation: bounded batches, leases/conditional writes, identity-preserving retries, alerting, and tests for lost enqueue, unknown provider outcome, missing application receipt, undelivered outbox, stuck/cancelled reservations and DLQ recovery. The reconciler queries evidence and resumes known safe steps; it never treats unknown provider outcome as permission for blind paid replay. Account deletion/revocation rules apply during recovery too.

Staging gates include capacity/failure tests for concurrent RPC/SSE, ledger contention, enqueue/queue bursts, provider 429/5xx/timeouts and malformed streams, missing usage, app/tool latency, restart, oversized input and cancellation storms. Measure supported runtime telemetry (CPU/memory/subrequests where exposed; record visibility limits), total/first-token latency, queue age, error rates and budget consistency against the action's approved workload and thresholds. Verify bounded retry/fallback compatibility, circuit-open/half-open behaviour and backpressure without bypassing policy.

Required CI evidence includes typecheck/lint, unit/contract/integration/golden evaluations, secret/dependency scanning, lockfile/reproducible build checks, generated bindings, parsed Wrangler/environment wiring, protocol compatibility, provider caller and browser exposure scans. Validate provider privacy decisions and deletion/revocation across canonical app data, conversation/context references, ledgers, Workflow/R2 references and allowed telemetry retention. Do not promise deletion of records that approved retention policy must preserve; verify minimization and access restrictions instead.

Distinguish **implementation verified**, **release candidate ready**, **production verified** and **migration cleanup complete**. Production smoke requires an authorized deployment and is not a prerequisite to preparing the first release. Old credentials/callers are removed only after accepted jobs, unmigrated consumers and the rollback window are accounted for. Never report a readiness percentage as measured evidence. Mandatory failed/missing gates block the claimed stage for the selected scope.

| Phase | Work | Exit evidence |
|---|---|---|
| 0: Contracts and inventory | Review action contracts/manifests, feature mappings, current callers, output/event schemas, pure-domain ownership, provider/privacy policy | Every selected action has a source/destination map and negative authorization tests |
| 1: Runtime foundation | Neutral packages, gateway, orchestrator prompt/plan validator/scheduler, specialist manifests, scoped tools, budgets and tracing | RPC contracts; reviewed routing fixtures; invalid plans denied; plan/queue/idempotency recovery passes |
| 2: First SP action | Career Chat through prompted orchestration, implemented specialist tasks, conversation persistence and DO state | SSE compatibility; assessment-vs-career routing where implemented; scope, cancellation, duplicate turn and storage-failure tests |
| 3: Remaining SP domains | Migrate remaining Strategist role/resume/keyword/opportunity tasks and Senior Educator analysis/authoring/tutoring/curation tasks one at a time | Existing response contracts, grade-level goldens, question validation and each task's rollback gate |
| 4: LTE evaluation | Split evaluation/apply, durable scheduling intent, pending response/polling, Workflow completion | Upload limits, submission retries, human-review zero-XP, stale completion and duplicate XP tests |
| 5: Cleanup | Replace remaining browser provider callers, rotate keys, remove unused provider modules/dependencies | Import/reference audit and browser bundle scan; old paths unused and rollback window complete |
| 6: Operations | Controlled staging soak, dashboards, retention/deletion, ADRs and runbooks | Per-action latency/cost/error targets demonstrated; recovery and deployment rollback exercised |

Tests accompany every module, not a final phase. Preserve meaningful existing fixtures; changes to intended business behaviour require explicit review. No blanket rewrite of seat, entitlement, grading or XP expectations to make the migration pass.

These migration phases do not automatically activate greenfield growth, navigator, talent, academic or peer-facilitation tasks. Context Specialist can be introduced alongside the first action that needs it after its direct/delegated contracts, target-scope checks and non-recursion tests pass; existing deterministic context reads do not depend on its activation. Any new persona capability needs its own source/dependency inventory and activation evidence. The orchestrator front door follows the final gate below using only the tasks already approved and proven.

Required suites:

- Unit/schema: every agent/tool/schema, deterministic scoring, action mapping, output bounds and invalid model results.
- Authorization: no auth, missing feature, wrong tenant/user/resource, assertion expiry/replay misuse, disallowed tool/delegation, internal endpoint authentication.
- Consolidated personas: SP tasks cannot acquire LTE evaluation tools; authoring/tutoring cannot grade; learner career calls cannot access recruiter candidate data; context gather cannot widen its target scope; missing product prompt/policy and dormant features deny execution.
- RPC/HTTP: real adapter contracts, SSE framing/chunk boundaries, mid-stream failure, browser disconnect and safe error mapping.
- Concurrency/idempotency: same operation with same/different payload, parallel budget reservations, retries after provider success, duplicate completion callbacks.
- Workflow recovery: missing scheduling acknowledgement, failed extraction, transient provider error, application write failure, worker restart, cancellation and human approval expiry.
- Golden regressions: existing LTE rubric fixtures and all SP grade-level scores/reports; run on prompt/model changes.
- Privacy/injection: malicious uploaded/tool text, cross-tenant memory, arbitrary URL/SQL attempts, secret/PII log checks, state deletion.

Run existing app checks inside their repositories. SkillPassport's verified focused test form is `npm.cmd run test -- --run <test-path>` on Windows; there is no root package. New worker scripts must be created and verified before documenting them as executable commands.

Shadow comparisons are opt-in, budgeted and side-effect-free: duplicate model execution costs money and cannot publish twice. Compare both incorrect allows and denies and output quality. Keep execution flags per action; rollback cannot bypass authentication, entitlement or spend gates. Do not import the old plans' fixed latency estimates or 14–17 day estimate as verified commitments.

### Explicit pre-cutover decisions

The architecture uses prompted orchestration and responsibility-based specialists. Before enabling each action, record eligible specialist tasks and feature mappings, required response mode, reviewed planning/synthesis prompts, routing evaluation criteria, model/price versions, planning/synthesis/specialist budget allocations, token/tool/hop/replan caps, latency/deadline, retry/concurrency limits, budget ownership, retention, provider policy and human-review owner. These operational choices are not inferred from the folder tree. Missing required policy disables the action. The `orchestrator()` front door rolls out last, only after direct persona methods are proven in production: it additionally requires an explicit per-product admission mapping and read-only effect scope, task authorization proven on both entry paths, versioned front-door response/adaptor tests, routing goldens including clarification/unsupported/denied-task cases, pinned catalogue recovery tests, a cumulative planning-call budget cap, and root/task spend attribution verified on dashboards without double counting. No undeclared job or mutation handoff is enabled.

Embedding dimensions/model migration is a separate compatibility decision, not an automatic prerequisite to moving chat. Validate current vector schemas and rebuild/re-embed data if changing model/dimension; changing a number in configuration alone is insufficient. Browser key removal, exposed vector writes and other discovered debt must have explicit remediation owners without disguising unrelated changes as mandatory runtime scaffolding.

## 13. Supplied-rules coverage

| Rule groups | Where implemented in this design |
|---|---|
| 1 Architecture; 11 Cloudflare | Sections 1–4 and 11: app/worker ownership, Agents/DO state, Workflows, independent deployment |
| 2 Agents; 3 communication; 4 orchestration; 22 manifests | Sections 3–5: typed contracts, registry, bounded delegation and durable state |
| 5 Tools; 6 database | Sections 4 and 9: scoped tools, CRUD policies, repositories, transactions, no arbitrary SQL |
| 7 authentication; 17 security | Sections 2, 9 and 11: trusted assertions, independent tool auth, least privilege and secrets |
| 8 LLM; 9 injection | Sections 4 and 9: provider adapter, prompt versions, bounded output and untrusted data |
| 10 memory; 21 privacy | Sections 9–10: classification, retention/deletion, minimized provider context and audit separation |
| 12 APIs; 13 organization; 14 errors | Sections 3–4: named contracts, domain files, strict TS and typed operational failures |
| 15 observability; 16 audit; 20 cost | Section 10: complete correlation, durable usage, reservations and append-only events |
| 18 testing; 19 CI/CD; 23 repository; 24 documentation | Sections 4, 11–12: tests, reviewed versioned contracts, controlled deployment, READMEs/ADRs/runbooks |

Implementation completion means the selected actions satisfy these gates. Creating the folder tree or forwarding RPC calls alone is not completion.

Revision 1.1 is the documentation baseline for implementation. Subsequent scope, persona, contract or policy changes must update the affected mappings, schemas, examples and verification gates together; they are not implied by the personas' broad descriptions. The blueprint can be final while a task remains disabled pending its explicitly listed activation evidence.

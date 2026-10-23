# Generic AI worker: architecture and implementation plan

Date: 23 October 2026. Platforms: SkillPassport and LTE, with an onboarding contract for future platforms.

**Implementation checkpoint — 23 October:** the selected SkillPassport Career chat slice now includes incremental validated streaming, scoped same-turn recovery, bounded history excerpts and response profiles, atomic credit outcome/outbox writes, durable root-finish intents, and embeddings-only role/course RAG SQL. See [the verified batch record](../V2-Progress-Register.md#14-career-chat-implementation-batch---23-october-2026). These are local changes; activation, live latency/relevance measurements, general caching, durable conversation summaries, scaling and LTE integration remain open.

**Recommendation:** evolve the existing ai-worker into one governed orchestration service with product adapters, task policies, durable execution/accounting, authorized retrieval and bounded conversation memory. Keep business data and product instructions in the calling platform. Do not rebuild the working foundation or introduce another wallet.

This is a proposed implementation roadmap, not a claim of deployed functionality. [V2.md](../V2.md) remains the accepted design contract and [V2-Progress-Register.md](../V2-Progress-Register.md) remains the implementation/audit record. This plan extends those requirements for caching, scale, longer conversations and onboarding. The detailed existing RAG implementation is in [career-rag-implementation.md](career-rag-implementation.md). Planning LTE/assessment integration here does not resume paused Batch 4 runtime work or deferred video.

## 1. Required product behavior

The implementation specification for shared retrieval is [section 17](#17-generic-retrieval-functions-and-persona-independent-sources). It supersedes persona-specific naming as the target architecture; existing Career functions remain compatibility interfaces until a verified cutover.

1. A platform can submit a typed task or an open-ended user turn through the orchestrator.
2. The orchestrator chooses an allowed persona/task from trusted context; a persona name never grants permissions.
3. Product backends supply their own versioned system instructions and authorize user/resource access.
4. Answers use relevant current product facts and retrieved documents, with real source references.
5. Conversation history supports follow-ups without resending unlimited transcripts.
6. Users see text as it is generated, with honest pending, partial, failure and cancellation states.
7. Credits are admitted and settled canonically, including all paid attempts; unknown cost stays pending.
8. Caching improves repeat work without leaking another user's data or bypassing current access checks.
9. One busy product, actor or conversation cannot monopolize the service.
10. A new platform integrates through a stable contract and adapter, without editing persona prompt implementations or exposing its database credentials.

“Real-time” initially means streamed interactive text and recoverable background jobs. Voice, audio turn detection and bidirectional live sessions would be separate contracts; SSE is sufficient for the initial text experience.

## 2. Current implementation: reuse versus missing work

| Area | Existing source evidence | Required change |
|---|---|---|
| Protocol | ai-protocol has strict assist/task, evidence, bounded results, events and status contracts | Versioned capabilities discovery; broader product-neutral action registration and onboarding conformance |
| Orchestrator | Explicit tasks map internally; assisted turns use bounded planning; current scheduler is single-task | Retain fast deterministic route; contextual persona selection over enabled capabilities; later bounded multi-step execution |
| Selected app prompts | SkillPassport Career/tutor/material prompts are app-built and signed | Preserve ownership; add LTE-owned prompt packs; never default LTE to SkillPassport text |
| Product evidence | Signed SkillPassport API, nonce protection, ownership checks, bounded evidence and snapshots | Registry-driven adapters and reviewed LTE projections; product/task-keyed requirements |
| RAG | Local role/course retrieval implementation; default-off; model verification corrected locally | Coverage/retry fixes, index lifecycle, actual relevance/latency proof, reusable retrieval contract |
| Context | Bounded history and ten-minute evidence/plan snapshots | Durable conversation manifests, rolling summaries and selective authorized memory with deletion/versioning |
| Credits | SSO Career wallet, per-generation-attempt tracking, outbox and settlement | Fix H1/H2; generic product/scope API and approved LTE policy; embedding/summary attempt attribution |
| Streaming | Worker emits SSE; product handlers currently buffer full worker responses | Incremental validated SSE all the way to the browser |
| Runtime scale | ExecutionLedger, BudgetLedger and RateLimiter use idFromName("v1") | Partition routing and recovery; avoid a global serialization point |
| Cache | Compiled static product knowledge and pinned execution context exist | Explicit layered cache policy; snapshots are not a general cache |
| LTE | Artifact evaluator imports callOpenRouterAI from its local ai-engine | Add an LTE adapter/task contract; preserve rubric validation, score computation, persistence and XP |
| Release | Useful local tests; knowledge revision check currently fails; live gates open | Current build provenance, fault/load/domain tests, staging, canary and rollback proof |

Source anchors: Worker src/{entrypoint,index}.ts, src/adapters/registry.ts, src/config/features.ts, src/context/{requirements,gather}.ts, src/gateway/dispatchOrchestrator.ts and src/orchestrator/root-transport.ts; LTE functions/lib/artifact-evaluator/artifact-evaluator.ts and functions/lib/ai-engine/openrouter/client.ts. This is targeted architecture analysis, not certification of every caller or deployed environment.

## 3. Target ownership and request flow

```mermaid
flowchart TD
    UI[Platform browser] --> APP[Platform backend: identity, entitlement, resource scope, app prompt]
    APP --> EDGE[AI ingress: RPC or authenticated HTTP adapter]
    EDGE --> ROOT[Durable root: identity, limits and credit admission]
    ROOT --> ROUTE[Orchestrator selects allowed task and persona]
    ROUTE --> CTX[Context Specialist: required facts, memory and retrieval]
    CTX --> PRODUCT[Verified product adapter and fresh access checks]
    PRODUCT --> CACHE[Scoped cache lookup or canonical product reads]
    CACHE --> RAG[Model-compatible filtered retrieval when needed]
    RAG --> PACK[Token-budgeted evidence and history]
    PACK --> PERSONA[Selected generic persona and app instructions]
    PERSONA --> MODEL[Tracked provider attempt under root limits]
    MODEL --> EVENTS[Validated incremental stream or typed job result]
    EVENTS --> APPLY[Platform idempotent save or apply receipt]
    APPLY --> UI
    MODEL -.-> OUTBOX[Atomic attempt outcome and settlement outbox]
    ROOT -.-> FINISH[Independent durable root finish intent]
    OUTBOX --> SSO[SSO canonical settlement]
    FINISH --> SSO
```

The worker owns execution and reasoning. The platform owns conversations, catalog access, grades, publication, enrollment, XP and all business effects. SSO owns identity/entitlements and the credit ledger. A provider response is not proof that the platform saved or applied it.

Use Cloudflare service bindings for existing same-environment platform calls. For other hosting environments, add an authenticated HTTPS gateway to the same orchestrator implementation. It must use registered per-platform credentials/audience, signed canonical payloads, replay protection and server-derived actors. Do not expose a public endpoint that accepts a browser-authored trusted actor, entitlement or callback URL.

## 4. Context-based persona routing

| Intent/task | Persona | Required authority |
|---|---|---|
| Career guidance, role/course suggestions | Career Talent Strategist | Product-approved career capability and authorized learner facts |
| Tutoring, learning material | Senior Educator | Exact course/lesson scope and learner/authoring access |
| LTE submission feedback/evaluation | Senior Educator, distinct evaluation task | Submission subject, rubric/version and evaluation-specific permission |
| Approved navigation/account explanation | Platform Navigator | Approved route knowledge; fresh owning-service facts for accounts |
| Supportive growth guidance | Growth Support Advisor | Separately enabled scope, safety policy and evaluated behavior |
| Evidence preparation | Context Specialist | Deterministic, read-only, selected-task-scoped preparation |

Routing algorithm:

1. Validate the platform and actor assertion; intersect platform/task/resource/tool permissions.
2. For explicit actions, map deterministically inside the orchestrator. This remains the fast path.
3. For open-ended messages, inspect minimal routing context: message, bounded recent turns, current task/intent and signed actor capabilities. Do not fetch all personas' private evidence.
4. Use deterministic routing for high-confidence reviewed patterns. Use one bounded router model only when necessary; ambiguous intent clarifies rather than guessing privileged resources.
5. Validate the selected task/persona against the enabled catalogue. Freeze the accepted routing decision and canonical app prompt/input.
6. Gather task evidence and invoke one persona. A second planning/synthesis call is not mandatory.

Remember the current intent for follow-ups such as “explain the second option,” but re-route when the user changes topic. Topic continuity is relevance, not authority. Model confidence does not override authorization. Persona switching never creates another wallet operation for the same root.

Start with single-task execution and current four-physical-generation-attempt maximum. Later multi-step/DAG work must check every dependency, prompt, evidence scope and remaining budget. Paid calls remain serial until parallel cost admission is explicitly designed and verified.

## 5. Easy platform integration

Introduce a reviewed `PlatformDefinition` registry. The following is a proposed configuration shape, not an existing API:

```ts
type PlatformDefinition = {
  productId: string;
  issuer: string;
  acceptedProtocolVersions: string[];
  enabledActions: string[];
  promptVersions: Record<string, string[]>;
  evidenceAdapterId: string;
  retrievalAdapterId?: string;
  creditPolicyIds: Record<string, string>;
  allowedEvidenceKinds: string[];
  privacyPolicyVersion: string;
};
```

Adapter contracts should cover scoped evidence, retrieval, current authorization, conversation history/summary versions and result/application receipts. Implement adapters in reviewed server code with fixed destinations; configuration must not permit arbitrary SQL, arbitrary URLs, unrestricted table access or executable prompt logic.

Onboarding deliverables per platform:

- Register issuer/audience, credential/key version, product ID, endpoints/bindings and quotas.
- Supply versioned app prompt packs and typed task input/result schemas.
- Map existing identity, entitlement and actor/resource rules; unsupported tenant mappings fail closed.
- Provide read-only evidence/retrieval projections with revision and visibility metadata.
- Define monetary, included-use or disabled policy per action; missing commercial policy denies activation.
- Implement incremental streaming, stable request identity, status/cancel, explicit retry and idempotent apply.
- Run the shared conformance suite before enabling the platform/action.

Replace hardcoded product checks incrementally. Registry work must not turn arbitrary strings into executable capabilities: enabling a genuinely new task still requires a schema, executor, evidence policy and tests. Use ai-protocol for portable contracts; proposed ai-client/platform-adapter helpers should contain signing/transport/event parsing, not product business logic or provider credentials.

## 6. RAG architecture and index lifecycle

### Mandatory storage rule: embeddings table only

The user's latest requirement makes **public.embeddings the only persistent vector store** in each platform's owning database. All catalog retrieval, indexing writes, coverage checks, replay verification and vector-cache lookups must use this table. Do not read vectors from courses.embedding, learner/skill/opportunity embedding columns, a second vector database, KV or object storage at final cutover. Product tables remain the authority for text, ownership, publication and eligibility; join them to embeddings for retrieval.

| Entity | Canonical vector location | Source join |
|---|---|---|
| Role context | embeddings.embedding, entity_type='role' | embeddings.entity_id = role_family_roles.id |
| Course | embeddings.embedding, entity_type='course' | embeddings.entity_id = courses.course_id |
| Future lesson/document/skill/opportunity chunks | embeddings.embedding under a reviewed entity/chunk contract | Exact authorized source entity/chunk ID; not arbitrary caller-selected tables |
| Persisted query-vector cache, if enabled | embeddings table under a separately reviewed scoped query-cache entity contract | Actor/product/tenant/query digest, embedding space and expiry |

Embedding-worker may return a newly generated query vector in transient request memory for search. That is generation, not a second persistent store. If query embeddings are persisted or cached, their vector values must also reside in embeddings; other caches may hold authorized IDs/revisions/status only. No query-cache entity type is supported by the current role/course constraint migration yet. Implement its privacy, uniqueness and expiry rules before enabling it.

Store model, dimensions, document/query task, content hash, source revision, index generation and relevant lifecycle metadata on the embeddings record. Do not create a second authoritative courses.rag_embedding_metadata copy. For future chunks/multiple active generations, extend the current unique(entity_type,entity_id) contract deliberately; it currently permits one vector per entity and cannot hold unlimited chunks/generations without schema work.

**Selected Career RAG source is compliant locally:** role and course store/search/pending/verification/invalidation paths now use embeddings. Source tables provide catalog text and eligibility only. The migrations remain unapplied; this does not certify every historical embedding consumer across both platforms.

Use product-owned PostgreSQL/vector storage initially. Existing catalog size does not justify introducing a second vector service before measuring filtered query performance. Each product adapter executes its own authorized queries; the generic worker does not need every platform's database credentials.

Separate two document classes:

| Class | Example | Indexing policy |
|---|---|---|
| Structured entity | Role context, course, capability | One canonical bounded document per entity initially |
| Long document | Lesson, guide, rubric attachment | Structure-aware chunks retaining section/page/source IDs; overlap only when useful |

The course entity-type migration, embeddings-only Career RAG SQL and explicit copy seed exist locally, unapplied. The seed copies existing vectors with unknown provenance and does not make them retrieval-compatible. The activation sequence is:

1. Allow course entities and validate their join to courses.course_id; preserve role entity_id=role_family_roles.id.
2. Copy existing vectors for inspection without attesting model identity.
3. Generate/verify canonical source/model metadata through embedding-worker; build compatible indexes.
4. Deploy the matching course index writes, search, pending coverage, replay verification and invalidation together; these changes are implemented locally.
5. Before activating new RAG, make embeddings the sole canonical reader/writer. Historical source columns can remain temporarily for rollback/migration, but new retrieval must not fall back to them. Retire legacy writers/reads across both platform inventories before claiming universal compliance; do not delete old columns/data incidentally.

Proposed document identity: product, tenant/visibility scope, kind, entity ID, chunk ID, source revision, content hash, embedding model/dimensions, document task type and index generation. Keep canonical text and deletion/publication state linked to the owning record. Existing unknown vectors remain quarantined from same-space retrieval until proven or regenerated.

Embedding-worker remains model authority, currently configured for google/gemini-embedding-2-preview at 1536 dimensions. Its verified metadata must match the index generation. A model change creates a new generation; backfill and compare before atomically switching the active generation. Never mix spaces or relabel old vectors.

Indexing should become event-driven: product transaction -> durable source-change outbox -> bounded worker batches -> hash-checked index commit -> invalidate/version cache. Handle create/update/delete/unpublish, retry, poison documents and periodic bounded reconciliation. An embedding provider timeout is not proof that no paid work occurred; no blind retry after unknown dispatch.

Request retrieval pipeline:

1. Verify current actor/resource access and required facts.
2. Select allowed corpora using task intent; use authorized exact lookups for follow-up entity IDs before paying for another embedding.
3. Build bounded query text. Resolve scoped query-vector cache or make one tracked query embedding.
4. Apply tenant/publication/access filters before candidate ranking; recheck current visibility before returning records to the model.
5. Run hybrid lexical/vector search, then bounded metadata filtering/diversity. Initial candidate and final top-k limits are policy-controlled.
6. Add a model reranker only if measured quality benefit justifies its latency/cost. Default path has no extra reranker call.
7. Return bounded source-linked records/chunks, current revisions and explicit no-match/unavailable distinction.
8. Validate final structured recommendations against allowed IDs/links; streamed prose needs incremental link restrictions plus final validation. Do not claim hard prose grounding merely from a prompt instruction.

Current coverage bug, English keyword-only triggering and incomplete course approval coverage are release blockers/quality limitations. Do not broaden access or approve courses to make coverage look green. Initial shared-query role/course retrieval remains valid v1; a two-stage role-skill-gap-course path is a separate measured feature.

## 7. Long conversations and longer answers

Long conversation memory, a large model context window and long output are three different requirements. Increasing maxTokens alone solves none of the history/relevance problems and raises cost/time.

Proposed context assembly order:

1. Generic worker safety/persona rules and canonical app instruction pack.
2. Current user message and explicit authorized task/resource references.
3. Current mandatory product facts and relevant retrieved evidence.
4. Recent conversation turns within budget.
5. Versioned rolling summary of older turns, including unresolved questions and referenced entities.
6. Optional retrieved older conversation excerpts only when relevant and authorized.

Keep the full canonical transcript in the platform. A worker conversation manifest stores transcript revision/cursor and bounded summary metadata, not an unlimited second transcript. Summary records reference source turn IDs, prompt/model versions and last summarized revision; distinguish reported user preferences from authoritative product facts. Corrections supersede older claims. Summaries cannot authorize access, establish grades/balances or override app instructions.

Start with deterministic compaction of references/task state where possible. If an LLM summary is needed, attribute it to an explicit policy and physical attempt under the current root/background budget; no hidden free model call after response. Generate incrementally at thresholds, never summarize the entire conversation on every turn. Product/session deletion and access revocation invalidate summaries and any private memory index. Retention duration requires a documented product privacy policy; the current ten-minute evidence snapshot is not permanent memory.

Proposed output profiles, subject to model/tokenizer/quality/cost verification:

| Profile | Initial candidate output ceiling | Purpose |
|---|---:|---|
| concise | 500 tokens | Existing interactive Career default |
| standard | 1500 tokens | Explanations and multi-part guidance |
| detailed | 3000 tokens | Explicit requests for deeper explanation |
| artifact | Task-specific | Structured lesson/report work, often asynchronous |

These are proposed ceilings, not enabled policies or output-length promises. Size response from user intent, action and budget, with an explicit detailed option where useful. Never pad to a token ceiling. “Continue” is a new admitted turn referencing prior output, not an invisible unbounded extension.

Budget example for a reviewed detailed profile: 2k instruction tokens + 3k recent history + 1k summary + 4k evidence + 1k current turn = 11k input; reserve 3k visible output plus model-specific hidden reasoning/framing headroom. Verify against the selected primary and fallback models and actual tokenizer behavior before admission. Current root accounting uses conservative byte/framing units, not precise tokenizer measurement; replace/align it with a tested model-aware estimator before expanding context limits.

When over budget, remove optional old excerpts, redundant retrieval and stale optional facts first. Never truncate required instructions, active user intent or mandatory resource evidence silently. Clarify, reduce scope or choose an approved larger-context policy before dispatch; revalidate budget/cost for fallback. Output headroom is reserved before filling input context.

## 8. Layered caching with isolation

Cache expensive repeatable computations, not authority. Every private cache read requires a current authorized scope. Prefer no personalized full-answer cache initially.

| Layer | Proposed storage / initial TTL | Key and invalidation | Important boundary |
|---|---|---|---|
| Static product knowledge | Existing compiled bundle; revision-bound | product, audience, source/prompt version | No live balances/availability |
| Provider prompt-prefix caching | Only when selected provider explicitly supports it | Stable safety/app prefix; provider rules | Not assumed available on current model chain; not response caching |
| Document embeddings | public.embeddings only; source-generation-bound | entity/chunk content hash + model + dimensions + task + generation | Recompute on source/model change; visibility checked independently |
| Exact query vectors | public.embeddings only if scoped query-cache schema is implemented; candidate 10-minute expiry | HMAC of exact normalized query/skill-context digest + product + tenant + actor + model + dimensions + query task/version | Otherwise generate transiently without persistent query-vector caching; no vector payloads in KV, no cross-user sharing initially |
| Retrieval candidates | Scoped cache; candidate 30-60 seconds | Full query/context digest + corpus generation + filters + scope + retrieval-policy version | Rehydrate/recheck current publication/access and revision before model use; never cache authorization |
| Frozen execution evidence | Existing durable snapshots; current ten-minute policy | root/task/input identity and verified scope | Retry consistency, not shared query caching |
| Rolling summary | Platform-owned durable record; policy retention | conversation/owner + transcript revision + summary version | Rebuild/invalidate on correction/deletion; no authority |
| Exact public FAQ response | Optional later; short reviewed TTL | product/audience + prompt/model/options + knowledge revision + exact input | Only explicitly public, nonpersonalized, no live-account facts |

TTL values above are initial proposals to test, not deployed settings. Provider response cache must remain off for personalized chat/evaluation unless a reviewed scope-safe key and exact usage policy exist. Never cache an evaluation decision across submissions or rubric revisions.

Workers KV is eventually consistent and unsuitable for atomic wallet, lock or idempotency decisions. Use it only for stale-tolerant configuration/public data or appropriately isolated caches; authority remains in SSO/transactional state. [Cloudflare KV consistency](https://developers.cloudflare.com/kv/concepts/how-kv-works/)

AI Gateway response caching is exact-request caching; it is volatile and simultaneous misses can both reach the provider. Therefore cache alone does not prevent duplicate spend. Use durable scoped single-flight ownership for expensive misses, with leases and an explicit unknown-dispatch state. Waiters reuse only a completed validated result; lease expiry must not authorize another paid call after uncertain dispatch. [Cloudflare AI Gateway caching](https://developers.cloudflare.com/ai-gateway/features/caching/)

Keyed hashes do not make cached private values public. Protect payload access, retention, encryption policy, export/deletion and logs. Cache hits still pass authentication, entitlement, rate limits, current access, request identity and response validation. Live balance and credit admission are never authorized from cache.

## 9. Generic credits and durable recovery

First close existing H1/H2: atomic invocation outcome/outbox persistence and durable root-finish intents independent of invocation count. A clarification or cache hit with zero model calls must still close its admitted SSO guard after a lost finish acknowledgement.

Then generalize the SSO API around verified product and scope, using a worker-owned configured policy mapping. The platform cannot submit arbitrary prices, markup, grant or waived usage. Existing Career grant/conversion rules remain unchanged. LTE requires an actual approved included-use/credit/rate policy; do not bill its evaluation through career_ai.

Track at least:

- Root: product, tenant, requester, subject, operation/execution IDs, input/prompt hash, policy ID/version and terminal state.
- Physical attempt: unique invocation ID, root/task, purpose (router/answer/summary/embedding/rerank), provider/model, dispatch state, measured usage and canonical cost evidence.
- Settlement: pending/resolved/not-applicable/waived with evidence; append-only debit identity and policy snapshot.
- Application: platform result version, stable apply key, receipt or unknown state.
- Recovery: durable outbox/finish intent, delivery lease, attempt count, next retry and exhausted/unknown operator state.

Transport retries, fallback, repairs, summaries and embeddings are not free because they happen behind one RPC. Record real physical work. Attribute index/backfill spending to a platform indexing budget unless a separate product policy says otherwise. No new learner charge is introduced by this plan.

Cache hits should record the cache outcome and verified incurred cost; do not invent provider charges. Approved billing semantics must distinguish retry replay from a new request using public cached content. Unknown provider/Gateway cost stays pending. Exactly-once charging is achieved through unique settlement identities and database transactions, not a promise that queue delivery happens once.

The existing operation guard is concurrency control, not monetary reservation, and actual debit can overshoot remaining credits. If strict prepaid spending is required, design an additional canonical SSO monetary hold/per-attempt allowance based on a bounded maximum cost, with reconciliation of actuals and unknown-cost holds. This changes commercial/admission semantics and must be reviewed separately; do not present it as already implemented.

Keep answering responsive by settling asynchronously after durable outcome persistence. Synchronously acknowledge root/attempt admission before provider I/O; a brief user wait cannot justify dispatch without durable cost ownership. If prior-cost policy blocks the next paid attempt, return pending instead of adding speculative parallel spend.

## 10. Scaling and partitioning

The current idFromName("v1") pattern routes all executions, budgets and rate checks through one object per namespace. Stateless edge workers do not eliminate that shared-state bottleneck. Cloudflare recommends distributing workload across meaningful Durable Object identities instead of one global object. [Durable Object design guidance](https://developers.cloudflare.com/durable-objects/best-practices/rules-of-durable-objects/)

Proposed partition strategy:

| State | Partition | Reason |
|---|---|---|
| Root execution, operation dedupe, local token budget, outcomes/outbox | HMAC(product, tenant, actor, stable operation ID), or a bounded hash bucket chosen by reviewed routing version | Keep one root's atomic invariants together; avoid cross-object transactions |
| Actor admission/rate/concurrency | product + tenant + actor | Fair use without global serialization |
| Tenant/provider concurrency | Sharded explicit quota allocator | Bound aggregate spend/load; do not assume per-user checks enforce a global cap |
| Optional conversation manifest/compaction ownership | product + tenant + actor + conversation ID | Ordered summary/version updates |
| Canonical wallet | Existing SSO account/product/scope | Preserve transactional accounting ownership |

Represent operation-to-shard routing deterministically before creating an execution ID. Status, cancel, queue delivery and reconciliation must route to the same version/shard; a caller-supplied shard is never authority. Queue messages include validated routing identity and outbox/event ID; consumer verifies persisted root ownership/identity.

Per-root objects need alarms or another durable discovery mechanism for pending recovery. Hash-bucket objects need a durable shard registry and bounded sweep cursor. Do not keep a cron that only inspects the old v1 object and call sharding complete. Keep high-volume logs out of execution storage; impose per-root byte/retention limits.

Shard migration must preserve existing operation IDs. Drain or route old roots to v1 while new roots use v2; retries must not create a new v2 root for an old v1 operation. Keep routing tombstones/receipts for the supported retry lifetime, migrate/drain pending outboxes and validate status/cancel ownership across versions. No cross-DO atomic commit is assumed.

Apply per-platform fair scheduling, provider concurrency limits, request/token/spend quotas, deadlines and backpressure. Cache unavailable can degrade to bounded canonical reads; SSO/authorization unavailable denies paid work. Provider outage returns a typed failure or queued state, never an uncontrolled fallback storm. Quantify admission/control-plane RPS separately from model tokens/sec and concurrent streams.

## 11. Response timing and streaming

Fix full-response buffering before adding more reasoning stages. The app should decode incremental SSE, validate each frame against ai-protocol and forward deltas immediately. Bound bytes and sequence; handle split UTF-8/JSON frames, one terminal, post-terminal rejection, cancellation, idle timeout and backpressure. Persist success only after a valid final terminal and an idempotent application receipt.

Emit non-content progress such as accepted/retrieving when useful; it must not masquerade as generated text or a successful answer. Partial output remains labelled incomplete. A connection loss triggers explicit same-root status/replay, not automatic generation. Retain scoped pending turn identity in the browser and durable product intent for recovery beyond the tab lifetime.

Proposed engineering targets, to validate in staging rather than advertise as guarantees:

| Metric | Initial target |
|---|---|
| Request accepted/progress event | p95 <= 500 ms under agreed normal load |
| First visible answer text, no retrieval | p50 <= 1.5 s; p95 <= 3 s |
| First visible answer text, RAG miss | p50 <= 2.5 s; p95 <= 5 s |
| Retrieval/evidence stage | p95 <= 2 s; preserve current four-second hard evidence wait until reviewed |
| Standard interactive answer completion | p95 <= 15 s at the approved output profile |
| Detailed answer/artifact | Measure separately by output tokens and task; no promise of standard-chat timing |

Stage budgets overlap/constrain one another; they are not additive guarantees. Decompose app prep, SSO admission, routing, evidence, embedding, SQL, model first-token, stream forwarding, save and settlement. Measure warm/cold and hit/miss separately. Longer output inevitably needs more decode time; improve first text and useful structure without claiming that caching accelerates unique generation.

Use the existing model chain initially. Compare latency, output correctness, context support and real cost before changing models. Provider prompt-cache capabilities and routing context windows must be verified against actual selected models; do not assume advertised windows equal affordable per-action budgets.

## 12. Interactive turns versus durable jobs

Keep bounded chat on SSE. Move long reports, multi-artifact generation and LTE evaluation processes into a durable job contract when needed: accepted job/root ID, typed progress, status/cancel and app-owned apply receipt. Use the same orchestrator task policy, not a second generation entrypoint.

Cloudflare Workflows supports persistent multi-step execution and retries. Application steps still need idempotency; workflow retries must reconcile an uncertain provider/app outcome instead of blindly repeating paid inference or applying grades twice. [Cloudflare Workflows](https://developers.cloudflare.com/workflows/)

LTE integration must preserve its existing deterministic validation and application:

1. LTE authenticates requester/subject, binds submission revision and rubric/policy versions.
2. Orchestrator selects a separately authorized Senior Educator evaluation task.
3. LTE evidence adapter provides exact submission/rubric/capability context, not unrestricted learner rows.
4. Worker returns a strictly validated feedback/evaluation proposal with source references.
5. LTE retains recomputeOverallScore/enforceValidatedDecision and all approved pass/review rules.
6. LTE saves/applies idempotently and owns XP/progression/publication. An AI score cannot directly award XP or bypass review.

## 13. Reliability, safety and observability

Maintain one trace with root/task/attempt/event/apply IDs. Record stage timings, chosen persona/action/model, input/output token counts, context trimming, index generation, retrieval relevance/citation metrics, cache hit class, outbox lag and credit state. Do not log raw prompts, learner profiles, vectors, credentials or unredacted submissions by default.

Required runtime controls: per-product/action kill switch; provider circuit breaker; bounded retries/backoff; queue/DLQ ownership and operator replay; durable unknown states; deployment/schema compatibility; encryption/retention/deletion policy; no stored secrets in browser or shared cache; environment-separated keys and storage. Optional public static cache can tolerate expiry; access revocation and private record deletion cannot rely solely on eventual TTL propagation.

Test matrix must include actor/tenant substitution, revoked access on cache hit, prompt injection in retrieved text, stale/missing model provenance, wrong-space vectors, document deletion, no-match versus index outage, summary correction, long histories, budget exhaustion, slow provider, malformed/post-terminal SSE, disconnect, duplicate sends, lost begin/register/outcome/settle/finish/apply acknowledgement, concurrent cancel/newer root, queue redelivery, shard migration and cache stampede. Include child/learner safety and domain quality for enabled personas. Tests cannot establish real relevance/latency without representative fixtures and staging measurements.

## 14. Five implementation batches with exit gates

These are proposed execution slices for this broader architecture, not replacements for the existing V2 batch status board. Record actual changes/results in the progress register when implementation is authorized.

| Slice | Deliverables | Exit gate |
|---|---|---|
| A: correctness and recovery | Fix H1/H2; durable finish intents; invocation outbox atomicity; correct role coverage; embed retry/deadline ownership; validated incremental stream; stable pending turn recovery | Real DO/SQL fault and concurrency tests; no duplicate debit/inference; first chunk forwarded before upstream EOF; typed partial/error handling |
| B: generic contract and platform adapters | Registry/capability negotiation, adapter SDK helpers, product/task-keyed policies, planned LTE evidence/task schema and generic SSO policy API | Two distinct product conformance fixtures; denied unknown product/scope; approved LTE policy before paid activation; no SkillPassport prompt/identity fallback |
| C: trustworthy RAG and cache | Canonical index generation, embeddings-only reader/writer cutover, source outbox, authorized retrieval, scoped query/candidate caches and citation validation | Actual retrieval/store/coverage/replay tests use embeddings only; no legacy vector-column fallback or vector payload caches elsewhere; current coverage/relevance, no stale/revoked leak, model migration/delete tests, cache-hit/miss isolation and bounded provider attempt proof |
| D: memory, response profiles and partitioning | Token-aware context assembler, rolling summary/versioning, approved output profiles, per-root/shard routing and distributed reconciliation | Long-conversation correction tests, profile cost limits, old/new-root compatibility, restart/replay/load tests; no singleton dependency |
| E: integration and release | SkillPassport staged cohort, then LTE when its pause/policy gates are resolved; live binding/Gateway/SSO fault tests, load/relevance/latency dashboards, canary/rollback | Measured targets at agreed load, domain acceptance, cost/queue lag within limits, no unresolved blocking audit findings; rollback preserves in-flight accounting and app receipts |

Do not estimate calendar completion from passing unit-test counts. Dependencies: recovery precedes paid expansion; model/index compatibility precedes RAG activation; generic SSO policy precedes LTE charging; reviewed privacy precedes persistent private memory; routing/reconciliation compatibility precedes shard cutover. Output profile increases and commercial holds are explicit policy changes, not incidental optimization.

## 15. Concrete proposed module changes

| Repository | Proposed work |
|---|---|
| ai-protocol | Capabilities/version negotiation, generic action/result registration, response-profile/context budget metadata, retrieval/source references and durable job/apply contracts |
| ai-worker | platforms registry; task policies; orchestrator route policy; context budget/memory/cache policies; versioned state router; durable invocation and root-finish outboxes; incremental event/replay utilities |
| SkillPassport | Authorized retrieval adapter; event-driven index source outbox; course vector canonical storage cutover; incremental browser adapter; durable pending/apply intents and summary ownership |
| LTE | Platform-owned prompts; scoped submission/rubric evidence; task caller with stable IDs; typed proposal/apply receipt; retain existing scoring/XP authority |
| embedding-worker | Deadline/attempt policy, verified model config metadata, tracked usage identity and index/query budget separation |
| sso-worker | Existing recovery/sync ownership fixes; generic verified product/scope policy API; optional separately reviewed monetary holds |
| Shared SDK packages | Portable server signing/transport and browser event/retry/status helpers; conformance tests; no credentials/prompts embedded in client packages |

New package/module names here are proposals. Prefer extending existing modules where ownership is already correct; avoid scaffolding every component before the first verified vertical slice.

## 16. Decisions and completion criteria

Recommended defaults: SSE for interactive text, single selected persona per ordinary turn, exact scoped computation caches, product-owned vector search, app-owned prompts/transcripts, SSO-owned credits, durable sharded execution and no personalized shared answer cache.

Before broad activation, resolve: LTE commercial scope, supported actor/tenant mappings, persistent memory consent/retention, detailed-output quotas, index operator budgets, strict-prepaid versus actual-cost overspend semantics, staging load profile/regions and operational recovery ownership. Existing unapproved paths remain disabled; these decisions do not require stopping safe planning or correctness fixes.

The service is ready for a platform/action only when its complete path is proven: authenticated app -> admitted orchestrator -> allowed persona -> current authorized context/RAG -> bounded provider attempts -> valid streamed/typed output -> durable product apply -> canonical settled or explicitly pending costs -> recoverable retries/deletions/rollback. A generic interface or a fast provider alone does not establish that result.

## 17. Generic retrieval functions and persona-independent sources

Status: shared contracts, the source-keyed role/course SQL facade, the authorized retrieval service and generic indexing helper are implemented and locally tested on 23 October 2026. See progress sections 15?19. Career uses generic search/verify; unused Career SQL/indexing wrappers were removed after the user confirmed the setup is unapplied remotely. The second-task reuse proof is a fixture; no extra persona is activated. Application migrations, indexing, caching and deployment remain pending. This specification refines batches B/C above; paused assessment/LTE flows remain paused.

### 17.1 Ownership and invariants

Local organization checkpoint: progress section 16 records the domain-independent request engine and document-index loop, separate SkillPassport/catalog adapters, and thin Career compatibility interfaces. Database provenance names remain stable for replay; additional actor/source policies still require explicit adapters and authorization.

Build one retrieval capability used by permitted tasks across personas. A source is identified by product and source key, not by persona. Career and Educator may reuse the same authorized course corpus and the same stored vector. A new kind of data needs a source adapter and domain tests; a new persona using an existing source needs a task-policy registration and tests, not another set of SQL functions.

- App backend owns source adapters, current actor/tenant/resource checks, publication/eligibility rules and database access.
- Generic worker owns orchestrator scheduling, allowed task/source intersection, context limits and evidence verification. It does not receive platform database credentials or execute arbitrary SQL.
- Embedding-worker alone selects the embedding provider/model and returns verified model/dimension metadata. Generation model settings remain separate.
- Every persistent vector, including any future cached query vector, lives in public.embeddings in its owning platform database. Other caches may hold scoped IDs/revisions, never vector payloads. New RAG has no fallback to legacy vector columns.
- App-owned system prompts and SSO-owned inference accounting remain unchanged. A generic retrieval interface does not automatically authorize or charge additional embedding work.

### 17.2 Generic contract

Add versioned strict schemas in ai-protocol; use a new generic contract alongside existing Career evidence schemas during rollout. Requests carry product, sourceKeys, query or scoped entity references, bounded filters, limit and a deadline. Trusted server context carries actor, tenant, action, execution and task identity. Do not accept authoritative roles, tenant identity, SQL, table names, model overrides or arbitrary filter expressions from the browser/model.

Suggested source keys: catalog.roles, catalog.courses, learning.lessons, support.guides and assessment.rubrics. These names are registry entries, not permission grants. Only the first two are initially enabled in SkillPassport; the others are examples awaiting real adapters and approved task policies.

Response contract:

| Field | Meaning |
|---|---|
| sourceKey / entityType / entityId | Registered source and canonical record identity |
| chunkId | Optional future chunk identity; not enabled with today's one-vector-per-entity constraint |
| title / bounded excerpt / canonical link | Product-owned display facts with validated links |
| revision / indexGeneration / model / dimensions | Verifiable source/vector compatibility |
| score / scoreKind | Ranking meaning for that source; do not compare unrelated scores blindly |
| status | Per-source matches, no_matches, index_unavailable, forbidden or timeout |

Keep per-source status and an overall completeness indicator. A required source failure blocks the task or causes clarification according to task policy; optional failures may produce a clearly constrained answer. Never reinterpret forbidden or incomplete indexing as no_matches. Provider timeout remains potentially unknown spend.

### 17.3 Product source adapter registry

Extend existing SkillPassport evidence/indexing modules before introducing a separate framework. Define a server-only RetrievalSourceAdapter interface with authorize(context, operation), document(context, id), pending(context, cursor, limit), search(context, queryVector, filters, limit), verify(context, references) and source lifecycle hooks. Indexing uses a separate operator/service authority; learner authority must not grant store or pending access.

Each registered source declares:

1. Its stable source key, product, entity type and adapter version.
2. An allowlisted set of operations and filter schema.
3. Current visibility, ownership and eligibility checks, including replay verification.
4. Canonical document builder, source hash inputs and change/delete handling.
5. Supported model/dimensions/index generation, coverage scope and search policy.
6. Bounded top-K, excerpts, deadline and required-versus-optional task use.

Unknown product/source/filter/operation fails closed. Authorization executes before embedding generation, on cache hits and during pinned-evidence verification. Generic dispatch selects a registered adapter; it never constructs SQL from caller-supplied identifiers. A registry in ai-worker is not a substitute for app-side authorization.

### 17.4 Generic database facade

Proposed functions below live in the product database. Final signatures must be schema-tested before release. Source-specific static SQL remains behind their dispatch boundary where entity joins and access rules differ.

| Generic function | Responsibility | Initial Career mapping |
|---|---|---|
| rag_document(source_key, entity_id) | Canonical source document and revision | career_rag_document |
| rag_pending(source_key, cursor, limit) | Bounded authorized indexing candidates | career_rag_pending, with source-scoped pagination |
| rag_store(source_key, entity_id, revision, vector, provenance) | Verify compatibility/current source hash, atomically upsert vector/provenance | career_rag_store |
| rag_search(trusted_scope, source_key, query_vector, filters, limit) | Authorized source-specific candidates, compatible coverage and ranking | career_rag_search |
| rag_verify(trusted_scope, references) | Recheck each referenced source, current eligibility and revision | career_rag_verify |
| rag_invalidate_vector_metadata() | Reject or remove untrusted/stale vector provenance on writes | career_rag_invalidate_vector_metadata |

SQL trusted_scope is derived only by the authenticated app backend and checked against domain records; a JSON argument does not establish identity. Restrict these RPCs to service_role unless a separately reviewed RLS/auth binding proves caller scope. Index/store permissions are separate from read/search. Pin search_path and review SECURITY DEFINER use; preserve existing least-privilege grants.

Do not put persona_id in vector identity or make functions such as educator_rag_search and navigator_rag_search. Route the existing Career wrappers to generic functions while keeping their exact signatures, error behavior and result shapes for deployed callers and frozen replay. A source adapter may share an entity/document across personas only when source text and access rules actually match.

Storage identity initially stays unique(entity_type, entity_id), with model, dimensions, document revision, adapter version and generation in embeddings metadata. Source keys must map unambiguously to this identity. If two sources need different documents for one entity, design an additive document/chunk identity migration first; do not overwrite each other's vectors. Tenant visibility is enforced through owning records, not inferred from a globally unique UUID or a persona name.

### 17.5 End-to-end request flow

1. App authenticates actor, checks feature/resource access and signs the request with product-owned instructions.
2. Orchestrator resolves an allowed task/persona and intersects task policy, app capabilities and permitted source keys.
3. Context Specialist asks the product retrieval adapter for those sources using trusted task context.
4. Adapter authorizes the exact scope, validates bounded query/filters and checks whether existing scoped entity references can answer the follow-up directly.
5. If a query vector is needed, use a compatible authorized query-cache reference or call embedding-worker once under the signed remaining deadline/attempt policy. Share the vector only across compatible model spaces and task preprocessing.
6. Search independent authorized sources concurrently with per-source/total result limits. Apply current access filters and recheck selected records before returning evidence.
7. Context Specialist validates and pins generic references; the selected persona receives bounded retrieved text as untrusted evidence under app instructions.
8. Validate emitted recommendation references against returned evidence, stream the response and save only a valid completed result. Recovery verifies pinned records without silently generating a new answer or paid query.

Example: Career requests catalog.roles plus catalog.courses; a permitted Educator task can request catalog.courses through the same adapter/vector rows. Educator access to private lessons still needs a learning.lessons adapter. Planning this example does not activate Educator or resume LTE grading.

### 17.6 Cache, freshness and latency

Cache keys include product/environment, authorization scope or public corpus identity, source key, normalized query hash, adapter version, filters, model/dimensions and index generation. Private query reuse must remain actor/tenant scoped; avoid persisting raw personal queries as keys. Validate current access and source revisions before accepting cached IDs. Define expiry/deletion and consent rules before storing private query vectors.

Use one compatible query vector, concurrent source reads and bounded evidence rather than an extra model call to select every source. Source changes invalidate/version retrieval caches; vector provenance invalidation alone is insufficient for catalog deletion, unpublishing or permission changes. Do not promise a response-time target until measured with real catalogs and service bindings. Generic facade overhead and database filtered-query performance must be measured before adding another search service.

### 17.7 Five refactoring batches and acceptance gates

| Batch | Deliverable | Verification before proceeding |
|---|---|---|
| 1: contracts and registry | Generic retrieval schemas, source/task allowlists and SkillPassport adapter interface; unchanged Career path | Schema bounds, denied unknown sources, actor/tenant spoofing, required/optional failure semantics; no new persona activation |
| 2: database core | Generic SQL facade using embeddings only, static role/course implementations, compatibility Career wrappers and forward migrations | Real disposable SQL: grants, missing vectors, model/revision mismatch, stale concurrent store, deletion/unpublish, role/course identity and source-scoped pagination |
| 3: Career cutover | Generic evidence endpoint and Context Specialist mapping; retain frozen old references and legacy wrappers | Old/new contract fixtures, same-turn replay, identical eligibility/results, no duplicate provider call/debit and no course-column fallback |
| 4: reuse and caches | Prove a second permitted task uses the course adapter in fixtures; optional scoped caches and source lifecycle invalidation | Same vector reused, task/source denial, revoked access on cache hit, generation mismatch, deletion and stampede bounds. Live second-task activation requires its own scope approval |
| 5: integration and cleanup | Compatible deployment order, staged Career evaluation, measured latency and rollback; retire unused wrappers only after replay horizon/caller inventory | Real bindings/index coverage, reference grounding, queue/accounting recovery, canary results; rollback preserves accepted work and historical replay |

The user confirmed the RAG setup has not been applied remotely. Its local migrations are now consolidated into existing 20261023120000_generic_retrieval.sql; see progress section 18. Once applied, retain its history and use forward migrations for subsequent schema changes. Deploy consumers before producers of a new contract, retain supported reference verification and record rollback compatibility. This consolidation does not deploy or run indexing.

Completion means at least two task policies demonstrably share one source implementation under different scopes without new persona-specific SQL, while existing Career replay/auth/accounting behavior remains valid. Full LTE integration, additional corpora, chunking and universal persona support require their own adapters and acceptance evidence.

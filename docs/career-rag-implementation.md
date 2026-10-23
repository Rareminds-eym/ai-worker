# Career RAG: current implementation

Updated 23 October 2026.

This document explains the implemented role/course retrieval path across SkillPassport, ai-worker, ai-protocol and embedding-worker. It is a focused implementation reference; [V2.md](../V2.md) remains the design contract and [V2-Progress-Register.md](../V2-Progress-Register.md) remains the authoritative progress/audit record.

**Current status: implemented and tested locally; no Career-specific enable flag.** Permitted recommendation requests automatically use RAG. The application migration, real catalog backfill and live RPC/provider verification remain prerequisites for successful retrieval. Missing bindings/indexes fail closed; removing the flag does not provision them.

**Storage rule implemented locally:** all persisted Career catalog vectors are read/written through public.embeddings. Both role and course pending/store/search/verification/invalidation SQL paths use that table; courses.embedding is not a retrieval fallback. Application migration and indexing remain pending. The optional legacy copy seed preserves unknown provenance and cannot attest compatibility.

**Consolidated setup:** `20261023120000_generic_retrieval.sql` is the single RAG setup migration. It expands the entity constraint and creates source-keyed rag_document/pending/store/search/verify and one generic invalidation trigger. Unused Career SQL wrappers, the old Career indexing command/helper and superseded migrations were removed after the user confirmed this setup is unapplied remotely. Career uses generic search/verify through task policies. Model metadata remains career-rag-v1 under metadata.career_rag, preserving index compatibility. New personas reuse sources through reviewed policies; new corpora require domain adapters. See progress section 19.

No historical trigger/function migration is required for this fresh setup. The optional course-vector copy seed remains a separate manual operation and cannot establish model provenance. The unused internal Career import shim has been removed.

## 1. Purpose and ownership

RAG retrieves relevant real catalog records before the Career persona answers. It supplements app-owned instructions with factual context; it does not train the answering model or replace authorization.

| Component | Responsibility |
|---|---|
| SkillPassport backend | Authenticate learner, check entitlement/resources, build product prompts, own catalog queries and save conversations |
| Orchestrator | Admit one execution and select the permitted task/persona |
| Context Specialist | Gather, validate, minimize and pin selected-task evidence deterministically |
| embedding-worker | Select embedding model, call provider, validate response and return vectors/metadata |
| Product database | Store catalog vectors/provenance and run bounded retrieval |
| Career persona | Explain retrieved suggestions using the app instructions and authorized evidence |
| ai-protocol | Shared evidence kinds, request/bundle schemas and bounded replay pins |
| SSO | Canonical Career generation wallet/accounting; embedding charges are not automatically included |

## 2. Two separate flows

### Catalog indexing

```mermaid
flowchart LR
    DB[Actual role and course fields] --> DOC[Canonical bounded document and hash]
    DOC --> PENDING[Find missing or outdated index records]
    PENDING --> CLI[Explicit bounded indexing script]
    CLI --> HTTP[Embedding-worker authenticated HTTP endpoint]
    HTTP --> VECTOR[RETRIEVAL_DOCUMENT vector and verified model]
    VECTOR --> STORE[Hash-checked vector and metadata write]
```

Indexing happens outside learner turns. The document includes relevant catalog title/description and role requirements/activities or course outcomes/category. A source hash identifies the document version. The store rechecks that hash before committing, so a concurrent content change rejects the stale write.

Existing storage is reused:

- Roles: `embeddings`, with `entity_type='role'` and `entity_id=role_family_roles.id`.
- Courses: `embeddings`, with `entity_type='course'` and `entity_id=courses.course_id`.
- Metadata: `embeddings.metadata.career_rag` stores source revision, model, dimensions, `career-rag-v1` index version and indexing time. No separate course metadata column is added.

Use node scripts/index-rag.mjs --source=catalog.roles (or catalog.courses). The CLI defaults to a read-only pending report, processes at most 25 documents per slice and supports continuation for the selected source only. Actual embedding/writes require both --execute and RAG_INDEX_EXECUTE=1. Current records are skipped. Unknown provider/write outcomes stop the script; source conflicts require revisiting earlier records. There is no automatic indexing scheduler. node scripts/verify-rag-sql.mjs verifies the isolated database contract without paid calls.

### Learner request

```mermaid
flowchart TD
    Q[Learner question] --> APP[SkillPassport auth, entitlement and app prompt]
    APP --> O[Signed explicit task to orchestrator]
    O --> C[Context Specialist]
    C --> API[Signed SkillPassport evidence endpoint]
    API --> AUTH[Verify task, nonce and learner/resource ownership]
    AUTH --> BASE[Load required profile and skills]
    BASE --> ENABLED{RAG enabled and relevant intent?}
    ENABLED -->|No| NORMAL[Normal selected-task evidence path]
    ENABLED -->|Yes| QUERY[Question plus bounded existing skills]
    QUERY --> RPC[Embedding-worker embedText RPC: RETRIEVAL_QUERY]
    RPC --> SEARCH[Parallel role/course SQL retrieval]
    SEARCH --> RECORDS[Bounded real records with provenance]
    NORMAL --> PIN[Validate and pin context]
    RECORDS --> PIN
    PIN --> ANSWER[Career persona explains evidence]
    ANSWER --> SAVE[App saves and renders successful response]
```

The current Career UI sends an explicit Career chat action. The orchestrator maps that action deterministically to the Career persona; it does not require an extra model-based routing call. Context Specialist gathers evidence before persona inference. Missing mandatory profile/skills produces clarification; forbidden or unavailable evidence stops the selected task.

## 3. Retrieval triggering and query construction

Retrieval is requested when the selected authorized task is Career chat and the current question matches recommendation intent. The Career-specific enable flag has been removed from both services; source/task authorization and intent limits remain.

Current intent detection uses English keyword regexes:

- Role terms include role, career, profession and occupation.
- Course terms include course, learn/learning, training, upskill, study and skill gap.

This is bounded routing logic, not general contextual intent understanding. For example, “Which career roles and courses fit data analysis?” requests both kinds. “How do I become a data scientist?” can miss retrieval because it contains none of the configured terms. Conversation-aware and multilingual coverage needs further work.

The product creates search text from the bounded current question and up to eight bounded existing skill snippets. It does not append the full learner profile, name, email or institution; user-authored question text itself can still contain personal information.

One logical query embedding serves both requested catalogs. The two searches run concurrently against the same query vector. There is no sequential role -> missing skills -> course retrieval engine yet.

## 4. Embedding model and transports

Model selection belongs to embedding-worker:

```ts
const OPENROUTER_MODEL = 'google/gemini-embedding-2-preview';
```

Current dimensions: **1536**.

| Use | Transport | Task type |
|---|---|---|
| Learner query | Service binding: `env.EMBEDDING_SERVICE.embedText(query, 'RETRIEVAL_QUERY')` | RETRIEVAL_QUERY |
| Operator catalog indexing | Authenticated HTTP: `/embeddings/text` | RETRIEVAL_DOCUMENT |

The provider parser now checks actual returned model identity, vector count/index/dimensions and finite nonzero values. The text core returns that verified model through RPC/HTTP. Indexing stores `result.model` rather than substituting a constant.

RAG consumers and SQL still have expected-model/dimension pins to protect the indexed vector space. These are compatibility checks, not independent provider selection. A worker model change requires coordinated compatibility-policy changes and re-indexing. Existing vectors without provenance are not automatically relabelled or accepted just because they have 1536 dimensions. Unreviewed provider model aliases are rejected.

## 5. Database retrieval and initial scope

The consolidated generic migration defines service-only functions with explicit grants. No obsolete Career RPC wrappers are created. It is independently tested against the existing source tables without a preceding Career setup migration.

| Function | Purpose |
|---|---|
| rag_document | Build canonical source document and revision hash |
| rag_pending | Return a bounded source-specific slice needing indexing |
| rag_store | Validate and commit a vector if the source hash still matches |
| rag_search | Filter compatible records and rank bounded matches |
| rag_verify | Recheck pinned record revisions and current visibility |

Triggers invalidate RAG provenance after untracked vector replacement and prevent browser roles from attesting trusted model metadata. Browser roles do not receive execute access to these catalog RPCs.

Initial retrieval scope:

- Roles: active role contexts excluding `Mandatory` degree gates.
- Courses: Active, approved, undeleted, with no school, classification or university restriction.
- Unsupported tenant-scoped requests remain denied.

Search combines 85% cosine similarity with 15% bounded keyword ranking, applies a minimum cosine similarity of 0.25 and returns at most three records per kind. These are implementation defaults requiring relevance evaluation, not established quality metrics.

The status distinction is `matches`, `no_matches` or `index_unavailable`. Role search now counts every eligible role through a left join, including completely absent embedding rows; missing compatible coverage returns index_unavailable. The disposable SQL regression suite covers this case.

## 6. What the answering persona receives

Evidence kinds are `roles.recommended` and `courses.recommended`, separate from the learner's existing course evidence. Records include real IDs/titles, bounded descriptions/requirements/outcomes, source revisions, model/index identity, index time and relevance similarity.

Course links point to the existing `/learner/courses` catalog. No direct enrollment or role-details URL is invented. Raw vectors never enter the answering prompt.

Final prompt composition is:

**Generic persona/safety rules + signed app-owned instructions + bounded conversation + authorized evidence.**

Similarity means search relevance. It does not establish eligibility, enrollment, suitability or career-success probability. Prompt grounding rules request use of retrieved records; strict validation of final prose titles/citations and richer recommendation cards remain future work.

## 7. Context limits, freshness and replay

- At most six requested evidence kinds; RAG kinds take optional slots while required profile/skills remain.
- At most 20 context items and 32000 serialized UTF-8 bytes, with bounded text per item.
- Recommendation evidence has a ten-minute freshness horizon in Context Specialist `validate.ts`.
- Stale required evidence is withheld; stale optional evidence is explicitly marked.
- Context snapshots bind the root/task/input identity and freeze the accepted evidence.
- Snapshot reuse reauthorizes current resources. Signed catalog pins verify record revisions/visibility without another query embedding.
- Enabling RAG does not silently upgrade a previously frozen non-RAG snapshot.

Snapshot reauthorization does not imply that a duplicate root runs inference again: admission returns the existing execution pointer first. The evidence freshness horizon is also separate from source-hash validation of the stored catalog index.

## 8. Latency and accounting boundaries

Speed measures already implemented: precomputed document vectors, one logical query embedding, parallel role/course searches, bounded records and no mandatory extra planning/rewriting call for explicit Career requests.

The evidence endpoint bounds its wait to four seconds; the adapter has a five-second/remaining-root budget. Embedding-backed evidence exchanges are not automatically retried by that adapter. Signed Career query calls now pass a deadline and maxAttempts=1 through embedding-worker to its provider transport. Other embedding callers retain their existing retry policy. A timeout can still represent unknown provider spend; real latency and embedding usage policy require release evidence.

SkillPassport currently buffers the full worker response before forwarding text to the browser. Incremental validated streaming and measured browser time-to-first-text/total latency remain pending. The four-second evidence limit is not a response-time promise.

SSO remains the existing generation wallet. Catalog indexing and query embedding costs are not silently added to Career credits. Embedding usage/commercial policy needs review before activation. Two separately audited generation credit-recovery defects also remain open; see the progress register.

## 9. Existing local data inspected

Read-only local SkillPassport database inspection on 23 October 2026 found:

| Data | Count |
|---|---:|
| Roles | 1922 |
| Role context records, all active | 2280 |
| Role contexts with vectors | 2280 |
| Role contexts eligible for initial RAG scope | 1968 |
| Eligible role contexts with vectors | 1968 |
| Courses | 873 |
| Courses with vectors | 148 |
| Approved courses | 4 |
| Courses pending approval | 869 |
| Courses passing all initial RAG filters | 1 |
| Eligible courses with vectors | 0 |

Role vector metadata did not establish the expected model identity. The new course provenance column and career_rag functions were absent from the local application database. These are local observations, not production counts. No approvals, records or vectors were changed. Existing role vectors require provenance verification or reviewed re-embedding; course availability requires product review without bypassing approval/access filters.

## 10. Source map

Paths below are relative to the workspace root.

| Repository | Main files |
|---|---|
| ai-worker | src/context/{career-rag,gather,render}.ts; src/agents/context-specialist/validate.ts; src/adapters/skillpassport/evidence.ts; src/entrypoint.ts |
| SkillPassport | functions/api/career/context/rag.ts; functions/api/internal/{evidence,evidence-auth}.ts; functions/api/internal/retrieval/; scripts/index-rag.mjs and indexing adapters under scripts/lib/ |
| SkillPassport SQL | Single RAG setup: supabase/migrations/20261023120000_generic_retrieval.sql |
| embedding-worker | src/entrypoint.ts; src/providers.ts; src/handlers/text.ts |
| ai-protocol | skill-echosystem-packages/ai-protocol/src/evidence.ts |

`src/knowledge/generated/products.ts` contains compiled static product guidance. It is a separate context source and is not the role/course vector index.

## 11. Verification and activation still required

Recorded local checks include 55 protocol tests, 393 worker tests with nine skipped, 64 product RAG/evidence/index tests and targeted typechecks. After the model-authority correction, eight mocked provider scenarios and 17 focused RAG/index tests passed. These checkpoints overlap and should not be summed. Eight earlier disposable SQL checks passed but missed the absent-role-embedding coverage defect. No live provider/RPC, paid catalog backfill or deployed latency verification was performed.

Before enabling:

1. Role coverage and selected query deadline/retry policy are fixed and regression-tested locally. Deploy compatible SQL/worker contracts and verify the real service boundary before activation.
2. Resolve the audited Career accounting recovery issues and product stream/recovery gaps.
3. Review and apply the additive RAG migration through the application release process.
4. Inspect pending catalog documents, verify model provenance and execute a reviewed bounded indexing/backfill plan.
5. Prove eligible catalog coverage, current authorization/deletion filtering, relevance, grounding and live service binding behavior.
6. Review embedding usage policy, measure actual latency and resolve the separate knowledge source-revision check failure.
7. Deploy compatible services only after schema/index readiness. There is no Career RAG toggle; validate intent-gated requests and rollback using compatible application releases while preserving accepted execution recovery.

Both flags remain false. Batch 4 remains paused and video deferred. This document explains existing implementation and its limits; it does not authorize deployment, paid indexing or database changes.

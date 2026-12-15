# AI Worker documentation

Current-source review: 15 December 2026. Start here; dated migration logs and
incident records are evidence, not current setup instructions.

| Document | Purpose | Status |
| --- | --- | --- |
| [Integrations](integrations.md) | Current execution, provider, embedding and credit boundaries | Current source/configuration |
| [College assessment](college-assessment-migration.md) | College questions, analysis, tracks and generic RAG embedding execution | Implemented locally; QA and live acceptance pending |
| [Grades 6–8 assessment](../../skillpassport/docs/features/middle-school-assessment-ai-worker.md) | Growth Map report inference, platform validation and correction retries | Implemented locally; live/browser acceptance pending |
| [Generic core decision](adr/0002-generic-core-and-embedding.md) | Generic execution and embedding ownership | Current architectural decision |
| [Orchestration](intelligent-core-orchestration.md) | Signed backend-defined graphs, checkpoints and recovery limits | Implemented; see release limits |
| [Embedding relocation](embedding-worker-relocation.md) | Generic embedding API and Facilitator-only caller cutover | Implemented and offline verified; not deployed in this work |
| [Facilitator migration](facilitator-migration.md) | Registered capabilities, provider routes and remaining scope | Current summary with dated verification |
| [Shared credits](facilitator-shared-credit-implementation.md) | Current wallet boundary plus dated implementation/incidents | Current status first; historical sections explicitly marked |
| [Voice embedding credits](voice-embedding-credit-integration.md) | Only voice-query embedding debits user credits | Implemented; live end-to-end acceptance remains |
| [Direct OpenRouter](openrouter-direct.md) | Direct routing and provider-cost evidence | Current route; dated live-connectivity limits retained |
| [Operations](operations.md) | Diagnosis, rollback, pending costs and release checks | Current runbook; unresolved operational gates explicit |
| [Original migration log](migration.md) | Earlier persona-era implementation history | Historical; not an active interface reference |
| [Audio Gateway investigation](audio-gateway-usage-investigation.md) | Earlier missing audio usage investigation | Historical; new OpenRouter calls bypass Gateway |
| [Original ADR](adr/0001-rpc-and-internal-gateway.md) | Earlier persona RPC design | Superseded by ADR 0002 |

## Current ownership

- Platforms own prompts, authentication, resource access, retrieval, vector writes
  and canonical business records. `ai-protocol` owns portable wire contracts.
- AI Worker owns registered generic execution, provider transport, bounds and
  durable usage evidence. The embedding module owns input processing and vectors,
  not course/Career logic or wallet grants.
- SSO owns customer balances and financial settlement. A provisional hold is not
  a fixed fee; verified zero costs zero, missing evidence remains pending.
- `MODELS.embedding_primary` and 1536 dimensions preserve the existing vector
  contract. No automatic reindexing/model replacement is part of the relocation.
- Facilitator text-query/course-index callers and college assessment RAG queries
  use generic AI Worker embeddings. Voice keeps its existing signed billed path.
  Career, school assessment and other consumers retain their existing routes;
  the old Worker therefore cannot yet be retired globally.

## Verification and release status

Latest full AI Worker unit run: **259 tests passed**. The subsequent generic
capability cleanup passed **16 focused embedding tests**, **2 focused Workers
runtime tests** and typecheck. The earlier complete runtime run passed **19 tests**.
These runs overlap and must not be added together. Facilitator cutover checks
passed **44 focused platform tests**, **8 configuration tests** and Pages Functions
compilation. A local Worker dry-run bundle also passed during relocation.

No new paid model calls or production deployment were performed for these slices.
Live provider media compatibility, browser voice playback, deployed bindings and
complete billing/recovery acceptance still require their release checks. Platform
Pages must restart/redeploy to load new service-binding configuration. The CLI
requires `AI_WORKER_URL` and an internal `EMBEDDING_API_KEY` matching the AI Worker;
it no longer imports the standalone provider or needs an OpenRouter key.

## Caching distinction

Existing eligible platform context uses expiry-based KV caching. This relocation
adds no embedding-result KV cache. Durable execution/checkpoint reuse is separate
from a vector cache. Do not interpret generic embedding reuse as a new cache,
new tenant isolation policy or automatic customer billing for infrastructure calls.

Documentation checks: all 13 Markdown files reviewed for status/routing alignment;
local Markdown link targets resolve and whitespace checks pass. No code tests,
provider calls, database changes or deployment were performed for this docs-only update.

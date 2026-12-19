# Current integrations

Reviewed against source on 14 December 2026. Bindings are resolved per request;
secrets are configuration names only, never values in documentation.

| Integration | Current route and responsibility | Failure/accounting boundary |
| --- | --- | --- |
| Platform AI execution | Backend -> `ai-api#AiService.intelligentCore()` or `POST /v1/ai/execute` | Signed `core/1` action, resource/feature checks, bounded execution and configured billing |
| Generic orchestration | `AiService.orchestrator()` -> the same dispatcher | Backend-defined `graph/1`; no persona dispatcher or Worker-owned product prompts |
| College assessment generation/reasoning | SkillPassport -> signed `assessment.college.questions`, `.analysis`, `.tracks` actions | Hosted shared GLM configuration; platform-funded usage; scoring, RAG and canonical records stay in SkillPassport |
| Grades 6–8 Growth Map report | SkillPassport -> signed `assessment.middle.report` | Hosted shared GLM configuration; platform-funded; prompt, scoring, report validation and persistence remain in SkillPassport |
| Native Cloudflare models | Workers AI binding -> Cloudflare AI Gateway | Registered model policy and verified Gateway evidence for billed calls |
| OpenRouter core models | Fixed direct OpenRouter chat/audio/embedding endpoints | Billed calls persist invocation identity; unknown cost remains pending; no blind paid retry |
| Generic embedding infrastructure | `ai-api#EmbeddingService`: text, batch, image, document and read-only capabilities | No database/retrieval or user-wallet allocation logic; durable rate limits and strict vector/model validation |
| Facilitator text/index embeddings | SkillPassport `FACILITATOR_EMBEDDING_SERVICE` -> `ai-api#EmbeddingService` | Existing platform-funded behavior; no fallback to standalone Worker |
| Facilitator voice query embedding | Signed `facilitator.voice_embedding` action | Existing user-wallet admission and single-dispatch accounting |
| College assessment RAG embedding | SkillPassport `AI_EMBEDDING_SERVICE` -> `ai-api#EmbeddingService` | Platform-funded; same vector space; hybrid retrieval and scoring stay in SkillPassport |
| Remaining embedding callers | Career, school assessment/general endpoints and external indexing retain standalone embedding bindings | Not switched by the scoped migrations; AI Worker itself has no binding to the old Worker |
| SSO credits | Request-scoped `SSO_SERVICE` -> generic wallet APIs | SSO owns balances, allocations, invocation cost evidence and ledger entries |
| Durable usage delivery | ExecutionLedger outbox -> `ai-usage-queue` -> consumer/reconciler | Retry evidence delivery, never regenerate inference to settle a bill |
| Protocol package | `@rareminds-eym/ai-protocol` | Neutral schemas/contracts; provider SDKs, prompts and database clients stay outside |

Provider IDs live in [shared model constants](../src/config/models.ts). Providers
and secrets do not move to browsers. Some unmigrated platform workloads still
have their own provider paths; a migrated slice does not authorize global secret
removal. Existing SSO authentication is preserved.

The generic embedding compatibility entrypoint is trusted backend infrastructure,
not a replacement for signed user-billed action admission. HTTP embedding paths
require `EMBEDDING_API_KEY`; service-binding RPC is internal. Other products can
reuse this interface without adding their business rules to the embedding module.
Current RPC rate buckets are transport-level, not a new per-tenant billing policy.

See [embedding migration](embedding-worker-relocation.md),
[direct OpenRouter](openrouter-direct.md), [credit integration](facilitator-shared-credit-implementation.md)
and [operations](operations.md). Source/configuration changes do not establish
that QA or production deployments have occurred.

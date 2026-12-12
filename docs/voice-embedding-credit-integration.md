# Voice Facilitator embedding credits

Updated 12 December 2026. See [generic embedding relocation](embedding-worker-relocation.md) for current infrastructure routing.

## Scope and behavior

Only embeddings requested while processing a Voice Facilitator conversation now use the authenticated actor's shared wallet. SkillPassport passes its existing validated `inputMode: voice` into evidence preparation; the embedding call uses the signed `facilitator.voice_embedding` action. Text-only query embeddings and background course indexing now use the generic embedding service inside the AI Worker through the Facilitator-specific binding. Their platform-funded billing behavior is unchanged. Only the voice query path described here adds a user-wallet charge. If no embedding call is needed for the selected evidence path, no embedding charge is created.

The generic core's existing signed message/structured-output contract carries the query and embedding result (`embedding/1`), so no protocol wire change or new database table is required. The registered server policy fixes the embedding capability/model and dimensions. Browsers cannot select provider URLs/models. Semantic model compatibility is preserved: Gemini Embedding 2 Preview, 1536 dimensions and `search_query`, matching the prior retrieval-query path. Equal dimensions alone are not accepted as proof of model compatibility.

## Accounting

- User/product/action admission reserves the existing policy's provisional credit amount.
- One direct OpenRouter `/embeddings` call is prepared and marked dispatched before inference. No automatic retry or fallback to an unbilled service occurs.
- Validated generation ID, expected model, input-token usage and outcome are recorded durably. Response vectors and replay identity are validated; prompt/query text is not copied to usage events.
- The existing queue verifies OpenRouter generation cost and settles the SSO wallet. Non-chat completed embeddings can have null finish reason only with matching embedding API type and explicit non-streamed/non-cancelled/non-BYOK evidence. Missing generation IDs, unavailable cost or incomplete provider evidence remain pending.
- A verified zero cost deducts zero and releases the hold. Nonzero cost follows the pinned conversion/markup policy. Costs are not replaced by the one-credit provisional hold.

The same shared wallet now has integrations for Whisper, embedding, reasoning and Fish. These remain separate operations; parent-turn aggregation is not implemented by this slice. Provider fees and the local application's credit balance are separate.

## Local activation

SSO migration `20270328020017_voice_embedding_funding.sql` adds one active funding policy by copying the product's existing active voice-chat policy. It does not grant credits, create tables or modify balances. Applied to local SSO with a transaction fingerprint proving every account row unchanged. Current local policy is shared, one provisional credit, expansion allowed. Local setup script includes migration 17. QA/production are not migrated or deployed.

## Validation

- 245 AI Worker unit tests passed; Worker TypeScript passed.
- 17 offline workerd runtime tests passed.
- 69 focused platform/index/evidence/tutor tests passed, followed by 11 platform/index checks after adding two voice-only routing cases (71 unique focused application tests in total).
- 33 PostgreSQL/PGlite scenarios passed, including idempotent funding registration, unknown dispatched cost held pending, zero-cost release and nonzero shared deduction.
- Pages Functions bundle passed. No paid provider inference or live user debit was performed for verification. Full browser voice flow, live provider embedding-cost evidence and QA/production acceptance remain unverified.

## Files

- AI Worker: `src/core/embedding.ts`, `src/core/configuration.ts`, `src/core/registry.ts`, `src/core/execute.ts`, `src/config/models.ts`, `src/integrations/llm/openrouter.ts`, `src/credit/invocationRecorder.ts`, `src/credit/costResolver.ts`, `src/observability/usageConsumer.ts`.
- SkillPassport: `functions/api/ai/platform/embedding.ts`, `functions/api/ai-tutor/utils/course-index.ts`, `functions/api/ai-tutor/utils/course-evidence.ts`, `functions/api/ai-tutor/handlers/teaching-chat.ts`.
- SSO: funding migration 17, local seed migration inventory, wallet SQL regression suite.
- Tests: `ai-worker/tests/embedding.test.ts`, action configuration assertions, platform embedding adapter tests and course-index voice routing tests.

Official endpoint contract: https://openrouter.ai/docs/api/api-reference/embeddings/create-embeddings

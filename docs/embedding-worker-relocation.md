# Embedding Worker relocation — 2026-12-12

## Scope and sequence

Embedding execution has been relocated into `ai-worker`. The subsequent
Facilitator-only caller cutover is implemented in source and configuration.
Career and other consumers retain the standalone service. Vector storage,
credit allocations and the standalone deployment have not been removed or changed.

1. Preserve text, batch, image and document contracts from the source Worker.
2. Move normalization, MIME checks, conversion, chunking and error envelopes.
3. Replace provider IDs with shared capability constants and use direct OpenRouter.
4. Use the existing durable rate limiter instead of separate embedding KV limits.
5. Export the compatibility RPC entrypoint and protect the HTTP compatibility paths.
6. Share vector/model validation with the existing billed voice embedding executor.
7. Verify offline contracts, Workers runtime and deployment bundle.
8. Cut over Facilitator callers only; retain the old Worker for remaining consumers.

## Implemented interface

`src/index.ts` exports `EmbeddingService`, hosted by `ai-api`. Its RPC methods are
`embedText(input, taskType?, policy?)`, `embedTexts(input)`, `embedImage(input)` and
`embedDoc(input, maxPages?)`. These preserve the old internal service contracts.
The generic read-only `getCapabilities()` method exposes the configured model,
dimensions and task types without invoking a provider. The embedding module has
no platform database clients, feature identifiers, subscription rules or wallet
allocation logic. Batch rate buckets use transport caller identity rather than
course-specific names. Platform authorization, retrieval, persistence and user
billing stay outside this infrastructure service.
They are trusted platform-infrastructure interfaces, not browser/user credit
admission endpoints. Only approved backend service bindings should target them.
The existing signed voice action retains its own admission, recorder and billing.

HTTP compatibility paths are `/embeddings/text`, `/embeddings/batch-text`, `/embeddings/image` and
`/embeddings/doc`. They require the optional `EMBEDDING_API_KEY` secret; without
that secret the paths fail closed. The existing AI HTTP execution route is intact.
No secret was installed or copied during this relocation.

Text arrays produce one joined-input vector. Batch text produces one ordered
vector per string. Query and document task types remain distinct. PDF, DOCX and
XLSX inputs use Workers AI `toMarkdown`, then bounded text chunking and embeddings;
conversion is not available without the AI binding. Image inputs preserve the
existing base64/URL validation and concurrency limits.

The model remains `MODELS.embedding_primary` with `EMBEDDING_DIMENSIONS` (1536).
Only exact configured model aliases are accepted. No vector schema changes or
re-embedding are introduced. The moved provider has no Cloudflare Gateway URL,
gateway credentials, or arbitrary provider endpoint configuration.

Rate limits use the existing `RateLimiter` Durable Object class with a separate
`embedding-v1` instance and namespaced buckets. No additional KV namespace or
Durable Object migration is needed. The original aggregate RPC bucket behavior
is preserved; tenant-level contracts belong to later caller integration.

Legacy infrastructure retry policy is preserved for compatibility methods.
The billed voice executor remains single-dispatch and does not acquire these
retries. No new user charges or provider-cost settlement paths are introduced.

## Verification and cutover boundary

Offline tests cover joined text versus batch semantics, vector compatibility and
ordering, rate denial, image inputs, internal URL rejection, conversion, missing
conversion binding and HTTP denial. Workers tests verify RPC export/validation
and actual Workers HTTP authentication. Provider requests in tests are mocked.

Live media/model compatibility, deployed service-binding cutover and platform
end-to-end testing remain release gates. Do not remove `embedding-worker`
while consumers still bind to it. Rollback requires restoring a matching previously verified platform build and
binding configuration; it is not an automatic runtime fallback. No database
rollback or credit adjustment is introduced by this relocation.

## Facilitator-only cutover

SkillPassport course query retrieval and course chunk indexing now use the
separate `FACILITATOR_EMBEDDING_SERVICE` binding to `ai-api#EmbeddingService`.
The course-index CLI calls the protected AI Worker text/batch HTTP endpoints
instead of importing the standalone Worker's provider module. No legacy fallback
is allowed for Facilitator requests. The existing signed voice-embedding action
and user-credit policy remain unchanged. Career, assessment, general embedding
and external job-index callers remain on their original binding.

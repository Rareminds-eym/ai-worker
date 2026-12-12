# ADR 0002 - generic execution and embedding infrastructure

Status: current source architecture, reviewed 12 December 2026. Supersedes
[ADR 0001](0001-rpc-and-internal-gateway.md). This records implementation boundaries,
not deployment approval or production acceptance.

## Decision

`ai-api` exports `AiService` for signed generic core requests, backend-defined
orchestration and authenticated status/cancel controls. The retired persona RPCs
and product prompt packs are not part of the current service. Platform prompts
and business actions remain in their owning backend.

The same Worker exports a separate generic `EmbeddingService` with `embedText`,
`embedTexts`, `embedImage`, `embedDoc` and read-only `getCapabilities`. Its module
contains no product/feature identifiers, course retrieval, database client,
subscription grant or customer-wallet allocation logic. Model selection comes
from shared server constants; existing vector compatibility is preserved.

Generic embedding RPC is trusted backend infrastructure. Protected compatibility
HTTP paths require the internal embedding secret. Signed user-billed voice
embedding continues through the generic core's admission/recording boundary;
reusing the infrastructure module must never bypass a required wallet policy.

## Provider and accounting boundaries

Native Cloudflare models use Workers AI and Gateway. OpenRouter calls are direct.
Billed core calls persist provider evidence and settle through SSO. Generic
infrastructure embedding calls do not implicitly create user-wallet operations.
The legacy bounded infrastructure retry policy differs from the billed core's
single-dispatch policy and must not be substituted for it.

## Cutover scope and consequences

Only Facilitator text retrieval and course indexing were switched to the new
embedding binding in source/configuration. The course CLI calls the AI Worker.
Voice retains its existing billed action. Career, assessment and other standalone
embedding consumers are unchanged, so global Worker retirement is deferred.

No vector schema migration, new cache, new wallet grant or model-space change is
required by this relocation. Live binding/provider verification and controlled
release remain necessary. Rollback uses matching platform/Worker versions and
configuration, never an automatic fallback after an uncertain paid outcome.

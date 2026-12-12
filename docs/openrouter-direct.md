# Direct OpenRouter integration

Updated 12 December 2026. This supersedes the OpenRouter-through-Cloudflare route.

## Routes and configuration

- Cloudflare-hosted `@cf/` models continue to use Workers AI and Cloudflare AI Gateway.
- Billed core OpenRouter text, transcription and speech call only `https://openrouter.ai/api/v1/chat/completions`, `/audio/transcriptions` and `/audio/speech` respectively. Provider credentials never follow redirects and uncertain inference is never automatically replayed.
- OpenRouter requires `OPENROUTER_API_KEY` only. It no longer requires a Cloudflare account ID, Gateway ID or Gateway token. Those Cloudflare variables remain necessary for native Cloudflare models and their evidence reader.
- Removed the OpenRouter Gateway endpoint builder, Gateway cost-metadata PATCH implementation and write-only `CF_API_TOKEN` setting. No remote secret or deployment was changed.

Generic text/batch/image/document embeddings also use the fixed direct
`https://openrouter.ai/api/v1/embeddings` endpoint. The embedding infrastructure
service preserves its bounded legacy retry policy; it does not automatically
create user-wallet operations or the billed-core trace records below. The signed
voice embedding action retains single-dispatch durable credit accounting.

## Trace and credit evidence (billed core actions)

For credit-accounted core actions, the server creates invocation IDs and records prepared/dispatched/outcome events durably. Text captures the JSON/SSE generation ID and the `X-Generation-Id` header when present; audio captures `X-Generation-Id`. Conflicting text generation IDs fail validation. Internal execution/actor/feature ownership remains in the trusted execution records; an `X-Request-ID` is sent for correlation but provider echo/storage is not assumed.

The queue calls OpenRouter `GET /api/v1/generation?id=...` with the server's API key. It checks generation identity, exact configured model or explicitly allowed alias, completion state and non-BYOK evidence before accepting `total_cost`. Native and normalized token counts are retained when present; absent usage remains null. Successful non-streamed/non-cancelled audio can have a null chat finish reason when its STT/TTS API type matches the validated response.

Verified provider evidence uses the namespaced ID `openrouter:<generation-id>` in the existing SSO invocation `log_id` field. No new table is required. Verified USD cost lives in `ai_credit_wallet_invocations`; detailed usage evidence lives in the execution ledger `trace-cost:<invocation-id>` plan. They are accounting evidence, not full copies of provider request/response logs. Missing IDs/costs remain pending, never free. Provider lookup failures retry verification, not inference.

New OpenRouter calls will no longer appear in Cloudflare Gateway. Their provider logs appear in OpenRouter and link to our execution records. Native Cloudflare model logs remain in Gateway. Historical OpenRouter Gateway records are untouched; unresolved historical outcomes with captured generation IDs can use direct lookup. Outcomes without captured generation IDs remain pending for explicit investigation.

## Verification and limits

The 12 December embedding relocation and Facilitator-only cutover are documented
[separately](embedding-worker-relocation.md). No Cloudflare Gateway log enrichment
is performed for the new direct OpenRouter route.


Unit tests cover fixed direct routes, no Cloudflare headers, header/SSE generation capture, safe redirects, one dispatch, missing evidence, provider lookup errors, identity mismatch and direct cost resolution with no Gateway configuration. Cloudflare native execution remains covered independently. No paid live inference is authorized by this change; a passing mock is not proof of live audio success.

Verification on 11 December: 239 Worker unit tests, 17 workerd runtime tests and 9 platform adapter tests passed; Worker TypeScript and whitespace checks passed. An authorized read-only lookup of an existing generation was attempted using the local API key, but the direct network connection timed out before receiving a provider response. Live direct connectivity, new STT/TTS inference and browser playback therefore remain unverified. No application balances were changed and nothing was deployed. The timeout does not establish that the API key or provider account is invalid.

Official references: [generation metadata](https://openrouter.ai/docs/api/api-reference/generations/get-generation), [transcription response and accounting](https://openrouter.ai/blog/tutorials/transcription-on-openrouter/).

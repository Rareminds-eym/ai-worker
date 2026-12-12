> Documentation status (12 December 2026): historical evidence, not current setup instructions. Start with [current architecture and documentation index](README.md). Earlier routes, removed files, test totals and open incidents below reflect their recorded dates.

> Historical investigation: new OpenRouter calls now bypass Cloudflare Gateway. See [current direct integration](openrouter-direct.md). Earlier findings below describe the retired route.

# OpenRouter audio usage missing from Cloudflare columns

Investigated locally on 10 December 2026. No inference, provider configuration changes, Gateway writes or deployment were performed for this investigation.

## Finding

Successful forwarding through Cloudflare AI Gateway does not establish that its OpenRouter parser extracted audio usage. The latest Whisper request is now reconciled correctly in our application, while the correlated Cloudflare API record still has zero token fields. Fixing the application parser or queue cannot change a Gateway record generated earlier in the request path.

There are two remaining issues: Cloudflare's standard-column extraction gap and an application-side Fish Audio model-alias mismatch. They have different owners and must not be treated as one accounting failure.

## Verified live evidence

### Whisper at 14:15:31 IST

- Execution: `673aa616-9a83-48d2-bed0-928a98bd65e0`.
- Invocation: `396272d8-1199-44d4-9544-85a3dd68cb4f`.
- Gateway log: `01a25f21-0ee2-77a7-9a09-94c9bc7cc524`.
- OpenRouter generation: `gen-stt-1796892332-SO8R54cY2Lc5yJiIizT9`.

| Evidence source | Input tokens | Output tokens | Audio seconds | Cost USD |
| --- | --- | --- | --- | --- |
| Original transcription response retained in outbox | Not supplied | Not supplied | 4.019 | 0.00001338327 |
| Correlated OpenRouter generation, retained in resolved trace-cost plan | Not supplied | 11 | Not obtained from generation | 0.000013383000 |
| Cloudflare Gateway log API | 0 | 0 | Not obtained from log | 0 |

The Cloudflare values are unextracted/default values, not evidence of free transcription or actual zero tokens. Our queue outcome is delivered and its `trace-cost:<invocationId>` plan is resolved. The small difference between response cost and generation cost is retained as distinct provider evidence; the resolver uses the correlated generation cost, not an invented token-derived calculation.

### Fish Audio at 14:15:41 IST

- Execution: `ae36ba57-4664-47e4-85a6-fc4799c0769c`.
- Gateway log: `01a25f21-3567-71f4-a94c-7248ce998a57`.
- Generation: `gen-tts-1796892341-jBQBM481lKp0lmxi0gth`.
- Requested model: `fish-audio/s2.1-pro-free:free`.
- Generation model: `fish-audio/s2.1-pro-free-20260729:free`.
- Provider generation reports 287 input tokens, 287 native input tokens, null output tokens, actual cost 0, `api_type: tts`, `is_byok: false`, null finish reason.
- Public OpenRouter speech catalog reports ID `fish-audio/s2.1-pro-free:free` and canonical slug `fish-audio/s2.1-pro-free-20260729`.
- Current application resolution is rejected with `PROVIDER_COST_IDENTITY_MISMATCH` because the exact model strings differ. This is separate from Cloudflare's blank standard columns.

## Why the dashboard still shows dashes

The path is:

`AI Worker -> Cloudflare Gateway -> OpenRouter -> provider`

Cloudflare parses the upstream response and creates its log. The Worker then reads that response and writes our durable invocation evidence. Later, our usage queue queries the generation endpoint. There is currently no path that sends those later usage values back into Cloudflare's built-in token columns.

For Whisper, the original response in this verified case supplies duration and cost, while output tokens are available through the subsequent generation lookup. For Fish Audio, the immediate successful response is binary audio, not a chat completion JSON body with a usage envelope. Exact Cloudflare parser implementation for these paths is not publicly verified; missing extraction is verified from the correlated API record. Cloudflare's OpenRouter integration guide documents chat completion routing, not guaranteed audio-generation usage enrichment.

Disabling payload storage is not the cause: Cloudflare documents that `cf-aig-collect-log-payload: false` preserves metadata metrics while skipping raw payload storage. Enabling it would store sensitive content without establishing that these audio usage fields will be parsed.

## Supported options and their limits

| Option | Can achieve | Cannot promise |
| --- | --- | --- |
| Keep response usage and query correlated generation | Correct application usage/cost evidence; already verified for Whisper | Updating Cloudflare's built-in columns |
| Patch existing log metadata through `gateway.patchLog()` | Add verified provider usage to the existing Cloudflare log's metadata | Changing built-in `tokens_in`, `tokens_out`, or `cost` |
| `cf-aig-custom-cost` | Override per-token rates for responses with extracted token information | Repairing missing tokens or mapping duration pricing to tokens |
| Request Cloudflare audio parser/enrichment support | A supported path to fixing the native columns | An application-only immediate fix or delivery date |
| Custom proxy/provider that normalizes usage | Potential architecture experiment needing separate validation | Drop-in correctness for binary speech, accurate second-based billing or no additional deployment |

The documented log PATCH API accepts metadata, score and feedback. It does not expose token or cost writes. Do not invent unsupported headers, fabricate token counts from seconds/characters, relabel audio as chat output or replay inference to obtain logging data.

## Recommended implementation follow-up

1. Fix Fish Audio alias validation using an explicit approved requested/canonical model pair, established from the provider catalog. Keep unrelated models, providers, BYOK charges and arbitrary date-suffix substitutions rejected.
2. Recover the existing rejected audio trace-cost records through a bounded, idempotent accounting repair. They are marked delivered, so ordinary undelivered-outbox retry will not revisit them. Do not regenerate speech or reset all delivered events.
3. If visibility inside Cloudflare log details is required, enrich only the existing correlated log metadata after validated provider reconciliation. Preserve existing correlation metadata; omit unknown measurements; preserve verified zero; attach source and generation ID. Use the durable outbox for retry and independent enrichment delivery state so metadata failure does not repeat provider work or double-settle credits.
4. Verify this metadata appears in log details using read-back. Do not call that a fix to the standard token/cost columns.
5. For the actual standard-column requirement, raise a Cloudflare support request with the Whisper log ID, endpoint `/openrouter/audio/transcriptions`, request time, Gateway token fields 0, and correlated OpenRouter output tokens/cost. Ask whether audio usage parsing and generation enrichment are supported and how they should be configured. Prepare the request without secrets, recordings or transcripts; do not submit externally without authorization.

## Existing code and validation status

- Response parser: `src/integrations/llm/openrouterMedia.ts`.
- Audio attempt evidence: `src/core/media.ts`.
- Provider reconciliation: `src/credit/costResolver.ts`.
- Durable usage recovery: `src/observability/usageConsumer.ts`.
- Prior fix verification: 208 unit tests, 16 Workers runtime tests and typecheck passed. The live latest Whisper trace is now resolved; the earlier log-lookup timeout is no longer the explanation for this request's missing dashboard columns.
- This investigation changed documentation only. Fish alias repair, Gateway metadata enrichment and standard-column provider support remain separate work; no deployment or new provider charge occurred.

## Primary references

- [Cloudflare OpenRouter integration](https://developers.cloudflare.com/ai-gateway/usage/providers/openrouter/).
- [Cloudflare cost tracking](https://developers.cloudflare.com/ai-gateway/observability/costs/).
- [Custom costs require token information](https://developers.cloudflare.com/ai-gateway/configuration/custom-costs/).
- [Logging and metadata-only collection](https://developers.cloudflare.com/ai-gateway/observability/logging/).
- [Worker binding patchLog and getLog](https://developers.cloudflare.com/ai-gateway/usage/worker-binding-methods/).
- [Log PATCH request schema](https://developers.cloudflare.com/api/ai-gateway/logs/methods/update/).
- [OpenRouter transcription usage](https://openrouter.ai/blog/tutorials/transcription-on-openrouter/).
- [OpenRouter generation lookup](https://openrouter.ai/docs/api/api-reference/generations/get-generation).
- [Public speech catalog](https://openrouter.ai/api/v1/models?output_modalities=speech).

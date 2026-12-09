# OpenRouter through Cloudflare AI Gateway

## Implemented route

Platform backend -> signed generic AI Worker -> Cloudflare AI Gateway -> OpenRouter -> configured model.

The pre-migration rich Facilitator teaching handler used `openai/gpt-4o-mini`. The following actions now preserve that model through the shared `MODELS.instruction_primary` constant: chat, voice-chat text response, mode selection, evidence compression, worksheet, lesson plan, material outline and title. This is not a free-model substitution; existing OpenRouter pricing applies.

Career and other native text actions keep their current Workers AI model policies. Recorded voice now uses only the previous OpenRouter models: `MODELS.speech_to_text_primary` resolves to `openai/whisper-large-v3-turbo`; `MODELS.text_to_speech_primary` resolves to `heygen/heygen-voice-1-turbo:free`. Remaining legacy document/resource/assessment provider calls in SkillPassport have not been rerouted by this change.

## Recorded voice through Gateway

The Worker calls the fixed provider-native Gateway paths `/openrouter/audio/transcriptions` and `/openrouter/audio/speech`. Transcription reconstructs bounded multipart audio with the original MIME type and an appropriate filename. Speech preserves `nadine`, PCM, 44,100 Hz, mono and 16-bit little-endian samples. The Worker wraps PCM as WAV; SkillPassport forwards the returned audio content type instead of labelling WAV as MPEG. Provider responses with unexpected format, invalid PCM alignment, empty transcripts or oversized bodies fail explicitly.

The existing 8 MiB upload, 4,000-character speech part, 24 MiB final output, per-action rate and signed ownership boundaries remain. An AbortController enforces the full 60-second header/body deadline. There are no automatic retries, direct-OpenRouter bypasses, paid-model fallbacks or native speech fallbacks. Transcripts can replay from the execution ledger; audio bytes are not stored, and completed speech replays return the existing execution pointer without regenerating audio.

Each audio attempt records the Gateway log ID and `X-Generation-Id` when returned. The existing provider-cost recovery reads completed generation evidence; unavailable headers/logs/cost remain unresolved rather than being guessed or replaced with zero. The free-model suffix does not imply that transcription or other operations are free.

## Transport controls and logs

The request URL is fixed to Cloudflare's OpenRouter provider endpoint. Provider credentials remain in the Worker. Gateway authentication uses `CF_AIG_TOKEN` when configured. Metadata contains opaque invocation/execution/operation/session IDs and platform/action names. Logs are explicitly enabled, personalized caching is skipped, and Gateway prompt/response payload storage is disabled for this transport. Logpush/provider retention remains separately configured.

There is one dispatch per attempt: Worker transport retries, Gateway retries and OpenRouter provider fallback are disabled for these requests. There is no direct-provider bypass after a failure. Response bytes, deadline and SSE framing are bounded. Reasoning fields are not rendered. Early completion/cancellation closes the upstream body. Truncation, provider stream errors and missing terminal frames are failures, not successful answers.

Each attempt records durable prepared/dispatched/outcome events through the existing execution outbox. Outcomes include the response `cf-aig-log-id` and OpenRouter generation ID when available. No prompt/response body is copied to these application events.

The queue reads the Gateway log through the existing AI binding and checks invocation/model/provider identity. For OpenRouter it additionally reads the completed generation record with the provider API key and validates its ID/model before accepting `total_cost`. Gateway estimates alone never become authoritative OpenRouter costs. BYOK results are rejected because total cost may omit direct provider charges. Missing or delayed evidence retries through the durable outbox; uncertainty never becomes an invented zero. These routes remain platform-funded and do not debit Career or the new generic wallet.

## Server configuration

- `AI_GATEWAY_ID`: existing Gateway name.
- `CF_ACCOUNT_ID`: Cloudflare account owning that Gateway.
- `OPENROUTER_API_KEY`: existing OpenRouter provider key.
- `CF_AIG_TOKEN`: Gateway token if authenticated Gateway access is enabled.
- Existing Workers AI binding, ledger and usage queue bindings remain required for native text, log reads and recovery.

The local ignored `.dev.vars` already contained the provider key and Gateway name. The missing account setting was copied from the platform's existing configuration only after confirming Gateway names matched; no credential value was printed. `.dev.vars.example` contains placeholders only. Production secrets were not changed.

## Verification and limits

Offline tests cover the fixed Gateway endpoint/auth headers, metadata/privacy controls, body and stream handling, truncation/errors, no automatic redispatch, generation/log correlation, native routing, authoritative provider cost, zero-cost evidence and pending evidence. The funded admission/outbox/queue path is exercised with fake remote endpoints. Real Durable Object regression tests remain part of verification.

No paid inference or live Gateway request has been performed. Model availability, provider routing compatibility, real log visibility and generation API evidence remain live validation gates before deployment. The local server must be restarted to load new variables and code. The generic shared wallet backend remains a separate staged implementation; this provider change does not activate customer billing.

Completed local checks after audio routing: Worker typecheck passed; all 169 unit tests passed; all 14 Workers runtime tests passed; 18 SkillPassport voice/media tests passed; Wrangler Worker dry-run and Pages Functions builds passed; whitespace checks passed. These checks do not establish live provider/log availability or browser playback quality. Cloudflare's OpenRouter provider documentation primarily illustrates chat; actual audio path compatibility and log fields remain explicit live validation gates. The transport fails closed if the Gateway rejects a path.

## Files

- `src/config/models.ts`, `src/config/policy.ts`: central model identity and eight action selections.
- `src/integrations/llm/openrouterAdapter.ts`, `transport.ts`: bounded REST transport and server-model routing.
- `src/integrations/llm/openrouterGateway.ts`: shared fixed endpoint and authenticated metadata-only logging controls for text and audio.
- `src/integrations/llm/openrouterMedia.ts`, `src/core/media.ts`, `src/core/execute.ts`: bounded multipart transcription, PCM-to-WAV speech, request-scoped configuration and durable audio attempt lifecycle.
- `src/integrations/llm/cloudflareAdapter.ts`: compatible completion truncation detection and upstream cancellation.
- `src/entrypoint.ts`, `src/core/dependencies.ts`, `src/core/billing-router.ts`, `src/env.ts`: request-scoped configuration and funded transport wiring.
- `src/credit/invocationRecorder.ts`: optional provider/generation evidence in outcomes.
- `src/credit/costResolver.ts`, `src/observability/usageConsumer.ts`, `src/index.ts`: verified provider cost recovery and queue credentials.
- `.dev.vars.example`: variable names and placeholders.
- `tests/openrouter.test.ts`, `tests/configuration.test.ts`, `tests/attempt-trace.test.ts`: new transport/cost integration checks and compatible native regression fixtures.
- `tests/media.test.ts`, `tests/runtime/intelligent-core.test.ts`: signed Gateway audio/replay, failures, timeouts and real ledger integration.
- `skillpassport/functions/api/ai-tutor/handlers/voice.ts` and its `__tests__/voice.test.ts`: retain the Worker audio MIME type and verify WAV pass-through.
- `README.md`, `docs/facilitator-migration.md`: current provider mapping and remaining migration scope.

Official references: [Cloudflare OpenRouter integration](https://developers.cloudflare.com/ai-gateway/usage/providers/openrouter/), [metadata logging](https://developers.cloudflare.com/ai-gateway/observability/logging/), [request retry controls](https://developers.cloudflare.com/ai-gateway/configuration/request-handling/), [OpenRouter generation evidence](https://openrouter.ai/docs/api/api-reference/generations/get-generation).

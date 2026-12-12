# Facilitator migration - current implementation

Updated 12 December 2026. Implementation and offline verification are complete for the slices below; production deployment and live browser/provider acceptance are not claimed.

Text teaching, mode selection, evidence compression, worksheet/lesson-plan variants, title helpers, recorded transcription and saved-answer speech now use signed Intelligent Core requests. The public RPC surface remains unchanged. Platform prompts and domain persistence remain in SkillPassport. Protocol 0.32.0 adds optional signed media and generation fields; compatible Worker/protocol/platform deployment is required.

## Model capability names

| Constant | Model |
| --- | --- |
| reasoning_primary | GLM-4.7-Flash |
| reasoning_secondary | Gemma 4 26B A4B |
| instruction_primary | Cloudflare-hosted GLM-4.7-Flash through Workers AI and AI Gateway; used by the eight migrated rich teaching actions |
| speech_to_text_primary | OpenRouter Whisper Large V3 Turbo through its direct API |
| embedding_primary | Gemini Embedding 2 Preview, 1536 dimensions, direct OpenRouter |
| text_to_speech_primary | OpenRouter Fish Audio S2.1 Pro Free through its direct API, official Sarah voice, MP3 |

Only `src/config/models.ts` contains provider model IDs and speech settings. Voice matches SkillPassport QA commit `18596cfa9` (10 December 2026): Whisper Large V3 Turbo for English transcription, Fish Audio S2.1 Pro Free pinned to the Fish Audio provider, official Sarah voice and MP3 output. The Worker validates optional reported transcription language and rejects unexpected audio formats. Both audio models call OpenRouter directly; no alternate-model fallback or automatic audio retry is selected. Existing bounded saved-reply parts remain. Live provider compatibility and browser playback remain unverified.

## Accounting and tracing

Registered Facilitator actions and new Career requests use shared-wallet billing. Each model call has durable prepared/dispatched/outcome events. Native Cloudflare models use Gateway evidence; OpenRouter uses direct provider generation evidence and does not require a Gateway log. Missing evidence remains pending. See [direct OpenRouter integration](openrouter-direct.md) and [shared-credit integration](facilitator-shared-credit-implementation.md).

## Historical local verification (9?11 December 2026)

- Protocol build + 23 tests passed.
- Worker typecheck + 169 unit tests passed after OpenRouter voice routing.
- Real local Durable Object/SQLite runtime: 14 tests passed with fake inference.
- SkillPassport affected regression: 259 tests passed; final new media adapter, stream-limit and voice mappings also passed in focused follow-up runs.
- Latest SkillPassport voice/media run: 18 tests passed, including audio MIME preservation.
- Wrangler Worker dry-run and Pages Functions bundles passed.
- Broad SkillPassport Functions typecheck still fails with 6507 repository diagnostics, zero in then-changed files. Full typecheck is not green.

## Remaining scope and cutover gates

Document/resource extraction and saved-assessment helpers still have their existing provider paths. Their multimodal formats, deterministic grading, private rubrics and educator review contracts need a separate migration slice. Do not remove their credentials globally.

The richer teaching invocation group is not yet an app-persisted root intent or wallet-funded graph. Manual new requests remain separate intents; app-persisted exactly-once application receipts are a release limitation. Existing compatibility feature assertions use career_ai pending approved commercial feature mapping. Shared funding is active locally for registered actions; dedicated/combined policy support remains available, and subscription grants are deferred.

Live model quality, language/format compatibility, audio RPC limits, latency, actual Gateway evidence, queue/cron recovery, retention and browser playback remain unverified. No paid inference or deployment was performed. Drain/reconcile existing pinned graphs before coordinated cutover; changed policy manifests intentionally prevent silent resume under different policies.

## Embedding execution - 12 December 2026

The generic `EmbeddingService` lives in this Worker. Facilitator text queries and
course/chunk indexing use SkillPassport's `FACILITATOR_EMBEDDING_SERVICE` binding
to `ai-api#EmbeddingService`. The course-index CLI uses the protected text/batch
HTTP endpoints. Voice query embedding keeps the signed, user-billed
`facilitator.voice_embedding` action. Text queries and background indexing have
not acquired new user charges. Career and other embedding consumers retain their
original binding. See [embedding relocation](embedding-worker-relocation.md).

Latest offline checks: 259 Worker unit tests, 19 Workers runtime tests, 44 focused
platform tests, 8 deployment-configuration tests, Worker typecheck and Pages
Functions compilation passed. Generic capabilities then passed 16 focused
embedding tests and 2 runtime checks. These are separate overlapping runs, not
additive totals. No paid inference or deployment was performed in this slice.

# Facilitator migration ? local implementation, 9 December 2026

Text teaching, mode selection, evidence compression, worksheet/lesson-plan variants, title helpers, recorded transcription and saved-answer speech now use signed Intelligent Core requests. The public RPC surface remains unchanged. Platform prompts and domain persistence remain in SkillPassport. Protocol 0.32.0 adds optional signed media and generation fields; compatible Worker/protocol/platform deployment is required.

## Model capability names

| Constant | Model |
| --- | --- |
| reasoning_primary | GLM-4.7-Flash |
| reasoning_secondary | Gemma 4 26B A4B |
| instruction_primary | Cloudflare-hosted GLM-4.7-Flash through Workers AI and AI Gateway; used by the eight migrated rich teaching actions |
| speech_to_text_primary | OpenRouter Whisper Large V3 Turbo through its direct API |
| text_to_speech_primary | OpenRouter Fish Audio S2.1 Pro Free through its direct API, official Sarah voice, MP3 |

Only `src/config/models.ts` contains provider model IDs and speech settings. Voice matches SkillPassport QA commit `18596cfa9` (10 December 2026): Whisper Large V3 Turbo for English transcription, Fish Audio S2.1 Pro Free pinned to the Fish Audio provider, official Sarah voice and MP3 output. The Worker validates optional reported transcription language and rejects unexpected audio formats. Both audio models run through Cloudflare AI Gateway; no alternate-model fallback or automatic audio retry is selected. Existing bounded saved-reply parts remain. Live provider compatibility and browser playback remain unverified.

## Accounting and tracing

Registered Facilitator actions and new Career requests use shared-wallet billing. Each model call has durable prepared/dispatched/outcome events. Native Cloudflare models use Gateway evidence; OpenRouter uses direct provider generation evidence and does not require a Gateway log. Missing evidence remains pending. See [direct OpenRouter integration](openrouter-direct.md) and [shared-credit integration](facilitator-shared-credit-implementation.md).

## Local verification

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

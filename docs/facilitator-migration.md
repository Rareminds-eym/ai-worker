# Facilitator migration ? local implementation, 9 December 2026

Text teaching, mode selection, evidence compression, worksheet/lesson-plan variants, title helpers, recorded transcription and saved-answer speech now use signed Intelligent Core requests. The public RPC surface remains unchanged. Platform prompts and domain persistence remain in SkillPassport. Protocol 0.32.0 adds optional signed media and generation fields; compatible Worker/protocol/platform deployment is required.

## Model capability names

| Constant | Model |
| --- | --- |
| reasoning_primary | GLM-4.7-Flash |
| reasoning_secondary | Gemma 4 26B A4B |
| instruction_primary | GPT-4o-mini through OpenRouter and Cloudflare AI Gateway; used by the migrated rich teaching actions |
| speech_to_text_primary | OpenRouter Whisper Large V3 Turbo through Cloudflare AI Gateway |
| text_to_speech_primary | OpenRouter HeyGen Voice 1 Turbo free through Cloudflare AI Gateway, nadine voice, PCM wrapped as WAV |

Only src/config/models.ts contains provider IDs. Speech preserves the previous server-selected nadine voice, 44.1 kHz mono PCM wrapped as WAV, and existing bounded saved-reply parts. Whisper and HeyGen run through the OpenRouter Gateway audio paths; no native speech or alternate-model fallback is selected. Language quality and actual Gateway audio compatibility remain unverified. The deprecated Nemotron constant is removed.

## Accounting and tracing

Facilitator remains platform-funded. Existing Career wallet behavior is unchanged. Each actual attempt gets a durable prepared/dispatched/outcome event in the execution outbox and a Gateway invocation ID. OpenRouter outcomes also retain the provider generation ID. Platform-funded actions require AI_GATEWAY_ID. The queue verifies cost correlation and persists resolved/unresolved evidence under a trace-cost plan key without calling SSO settlement. OpenRouter costs require its completed generation evidence rather than the Gateway estimate. Missing evidence is not zero cost. OpenRouter requests explicitly disable Gateway payload storage and retain metadata logs; native binding retention settings still require deployment review. See `openrouter-gateway.md` for the current route and configuration.

## Local verification

- Protocol build + 23 tests passed.
- Worker typecheck + 169 unit tests passed after OpenRouter voice routing.
- Real local Durable Object/SQLite runtime: 14 tests passed with fake inference.
- SkillPassport affected regression: 259 tests passed; final new media adapter, stream-limit and voice mappings also passed in focused follow-up runs.
- Latest SkillPassport voice/media run: 18 tests passed, including WAV MIME preservation.
- Wrangler Worker dry-run and Pages Functions bundles passed.
- Broad SkillPassport Functions typecheck still fails with 6507 repository diagnostics, zero in then-changed files. Full typecheck is not green.

## Remaining scope and cutover gates

Document/resource extraction and saved-assessment helpers still have their existing provider paths. Their multimodal formats, deterministic grading, private rubrics and educator review contracts need a separate migration slice. Do not remove their credentials globally.

The richer teaching invocation group is not yet an app-persisted root intent or wallet-funded graph. Cross-request recovery and exactly-once application receipts must be completed before new user billing. Existing compatibility feature assertions use career_ai pending approved commercial feature mapping. Shared/feature/subscription credit policy is not activated.

Live model quality, language/format compatibility, audio RPC limits, latency, actual Gateway evidence, queue/cron recovery, retention and browser playback remain unverified. No paid inference or deployment was performed. Drain/reconcile existing pinned graphs before coordinated cutover; changed policy manifests intentionally prevent silent resume under different policies.

# AI Worker: Intelligent Core

`ai-api` provides signed, governed model execution to platform backends. Business prompts, user/resource authorization, context queries, conversations and result application belong to the calling platform. No persona selection, product prompt packs or dormant agent trees remain in this Worker.

## Public surface

- `intelligentCore(core/1)`: bounded response or SSE execution.
- `orchestrator(core/1)`: bounded signed graph execution through the same core admission.
- `getExecutionStatus(core/1)` and `cancelExecution(core/1)`: target-bound, ownership-checked controls.
- `POST /v1/ai/execute`: signed HTTP execution adapter. Health routes perform no inference.

Cloudflare Service Binding callers use `AI_SERVICE=ai-api#AiService`. Platform/action registration remains trusted configuration; a prompt cannot register a platform, grant access, choose arbitrary tools or change billing. Platforms use distinct signing configuration. All helper dependencies are request-scoped.

## Ownership

| Component | Responsibility |
| --- | --- |
| `src/core/` | Registry, signed admission, execution, bounded graphs/checkpoints, controls and explicit billing adapters. |
| `src/config/policy.ts` | Neutral action keys, model chains, output caps, timeouts and token/rate ceilings. |
| `src/security/` | HMAC assertion verification. |
| `src/integrations/llm/` | Workers AI transport, decoding and bounded fallback. |
| `src/credit/` | SSO wallet invocation tracking and evidence-based cost resolution. |
| `src/state/` | Durable execution, budget and rate ledgers. |
| `src/observability/` and `src/services/` | Durable usage delivery and reconciliation. |
| `src/gateway/` | Generic RPC errors, SSE framing, terminal settlement, ownership and HTTP responses. |

New Career chat and registered Facilitator actions use the generic SSO shared wallet. Material, video, orchestration and LTE evaluation retain platform-funded accounting. Legacy Career adapters remain for draining earlier requests. Model success does not authorize an application database write. Queue/cron reconciliation and financial ledgers remain; they are required infrastructure, not obsolete persona code.

Prompts for migrated SkillPassport keywords, tutoring, materials and video generation now live in `skillpassport/functions/api/ai/platform/`. New Career turns use the core. Frozen pre-core turns recover saved app answers only; unresolved turns return `TURN_STATE_UNKNOWN` without new inference. Coordinated platform/Worker/protocol release is required because persona RPC methods are removed.

The independent embedding Worker is unchanged. The unused embedding wrapper and binding in this Worker were removed.

Provider model IDs are defined only in `src/config/models.ts` as capability constants. `MODELS.instruction_primary` now selects Cloudflare-hosted GLM-4.7-Flash for Facilitator text actions. Action policies reference constants; transport and usage records retain the resolved provider ID for accurate accounting. Native text requests use Workers AI with AI Gateway; OpenRouter audio requests use its direct API.

Internal source imports use `@/` mapped to `src/` in TypeScript and both Vitest configurations. Wrangler resolves the same alias through `tsconfig.json`. Relative imports between test fixtures remain local to the tests.

## Local checks

Run commands inside `ai-worker/`:

```text
npm run type-check
npm test
npm run test:runtime
```

Runtime tests use the local ledger-only Wrangler configuration and fake inference; they do not invoke paid models. Production model quality, workload performance and deployment state require separate authorized evidence.

See [generic orchestration](docs/intelligent-core-orchestration.md) and the workspace [legacy audit and removal record](../docs/plans/ai-worker-legacy-audit-2026-12-08.md). Historical persona architecture plans do not describe the current runtime.

## Facilitator text and recorded voice

The existing `intelligentCore(core/1)` method accepts a signed optional media input for registered response-mode speech actions. `facilitator.transcribe` uses Whisper Large V3 Turbo; `facilitator.speak` uses Fish Audio S2.1 Pro Free with the server-selected official Sarah voice and MP3 output. Audio is bounded to 8 MiB input / 24 MiB output; speech text is bounded to 4000 characters per part and the provider deadline is 60 seconds. Speech audio is not persisted in SQLite. A repeated speech operation returns an execution pointer, not another provider call. Transcription responses can replay from the ledger. Media graph steps and media on ordinary text actions are rejected.

Richer teaching actions use platform prompts through the same boundary. Signed generation hints can lower the registered output cap and choose a bounded temperature; they cannot choose a provider model. Provider-reported output-length stops remain incomplete Worker executions and are translated by the platform adapter to its existing bounded continuation behavior. Unknown stream failures do not trigger a second inference.

Platform-funded calls require `AI_GATEWAY_ID` and emit content-free prepared/dispatched/outcome records into the existing execution outbox. Each outcome's verified cost evidence is stored under `trace-cost:<invocationId>` in the existing plans store, independent of Career wallets. Missing evidence remains pending for queue/cron recovery for up to 24 hours, then records an unresolved result; it is never silently priced at zero. Gateway payload retention is a separate account/deployment setting and must be reviewed before rollout; metadata logging alone does not suppress stored prompts/audio.

Models: rich Facilitator text actions now use Cloudflare-hosted GLM-4.7-Flash, removing their dependency on OpenRouter for text generation. Career, basic tutor/material/video, suggestions, orchestration and LTE retain GLM-4.7-Flash/Gemma 4. Voice transcription and speech output still use OpenRouter Whisper Large V3 Turbo and Fish Audio S2.1 Pro Free through the direct OpenRouter API, with the official Sarah voice and MP3 output; these remain subject to provider funding. Real model quality, media compatibility and live Gateway cost availability require an authorized evaluation. Facilitator uses shared-wallet settlement; application credits do not fund a provider account. See [shared-credit integration](docs/facilitator-shared-credit-implementation.md) for local activation and release limits. Resource/document extraction and saved-assessment paths remain outside this change. See [Direct OpenRouter implementation](docs/openrouter-direct.md).

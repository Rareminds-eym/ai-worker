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

Career chat retains the existing SSO wallet billing profile. Facilitator, material, video, orchestration and LTE evaluation retain platform-funded accounting. Model success does not authorize an application database write. Queue/cron reconciliation and financial ledgers remain; they are required infrastructure, not obsolete persona code.

Prompts for migrated SkillPassport keywords, tutoring, materials and video generation now live in `skillpassport/functions/api/ai/platform/`. New Career turns use the core. Frozen pre-core turns recover saved app answers only; unresolved turns return `TURN_STATE_UNKNOWN` without new inference. Coordinated platform/Worker/protocol release is required because persona RPC methods are removed.

The independent embedding Worker is unchanged. The unused embedding wrapper and binding in this Worker were removed.

Provider model IDs are defined only in `src/config/models.ts` as `MODELS.reasoning_primary` and `MODELS.reasoning_secondary`. Action policies reference these capability constants in execution order. Transport and usage records retain the resolved provider ID for invocation and accurate accounting.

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

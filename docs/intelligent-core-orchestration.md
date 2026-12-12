# Intelligent Core orchestration

Current architecture reviewed 12 December 2026. See [ADR 0002](adr/0002-generic-core-and-embedding.md). The separately exported generic embedding infrastructure service is not a graph task or a user-wallet admission shortcut.

The platform backend supplies a signed `core/1` request with a `graph/1` definition in `input.orchestration`. The Worker runs registered action IDs, not persona-specific routing. This is a bounded, backend-defined graph. It does not let a browser or model invent actions, tools, database access or provider endpoints.

## Request and execution

- Call `intelligentCore(request)` or `POST /v1/ai/execute`. The `orchestrator(request)` RPC name is an alias for graph requests through this same dispatcher.
- Use `CoreRequestSchema.parse` before computing `serializeCoreIdentity`, hashing and issuing the short-lived assertion. The normalized graph, every step prompt/context, dependency and session are part of the signed identity.
- The root includes the platform synthesis prompt. Each step includes `id`, registered `action`, `actionVersion`, `dependsOn`, and a nonrecursive task input with its own platform prompt/context.
- All steps use the root session, platform, actor and tenant. Each requires its own registered feature entitlement and the root billing profile. No child is a second public admission or separate customer charge.
- Code validates the entire graph, sorts it topologically, executes ready tasks sequentially and supplies only declared dependency results as untrusted data. The final synthesis receives all results. Failure stops subsequent tasks and preserves confirmed partial results.
- Graphs currently use response mode. Existing single-action streaming remains supported; graph token streaming and durable background job scheduling are not part of this contract.

## Initial registration

SkillPassport `orchestration.assist` and `assist.reason` are registered by default in trusted Worker configuration; migration enable flags have been removed. It preserves the former standalone orchestration's platform-funded billing and existing `career_ai` access requirement. It does not change Career chat's wallet policy or Facilitator/LTE billing.

The initial root allows two `assist.reason` steps, each with at most 640 output characters, a 240-second total deadline, the existing 48,000-token root ceiling and configured explicit model fallback. The conservative ceiling includes UTF-8 input, escaped dependency output, synthesis and each fallback; larger inputs can be rejected even with two steps. Child rate/budget limits also apply. The transport makes one attempt per explicit model selection, avoiding hidden transport retries inside the graph's budget.

Prompts remain platform-owned: `skillpassport.assist.step` / version `1` and `skillpassport.assist.synthesis` / version `1`. The backend should instruct steps to produce compact results within the registered limit. The existing SkillPassport `prepareCoreRequest` helper signs this contract. No existing application `.orchestrator()` caller was found, so this change adds no UI route or automatic product cutover.

For another platform, register its issuer/key, root and task policies, prompt/output versions, entitlements and approved billing adapter. The graph runner contains no product-specific branch. Built-in graph transport restoration currently supports platform-funded receipts only; a credit-billed graph needs an approved resume adapter before registration.

## Persistence, retries and cancellation

The ExecutionLedger stores these in its local SQLite database:

| Table | Purpose |
| --- | --- |
| `executions` | Root state, owned actor/product/tenant and final or partial result |
| `idempotency` | One frozen request per namespaced operation |
| `plans` | Pinned policies/input hash and immutable `graph:<executionId>:...` checkpoints |
| `core_graph_leases` | One active runner, renewable 30-second lease and fenced release |
| `outbox`, `usage_events` | Existing terminal usage delivery and root accounting |

Checkpoint keys are `ready`, `dispatch:<stepId>`, `result:<stepId>` and `failure:<stepId>`; final synthesis uses `$synthesis`. Ready records contain the accepted billing receipt and original deadline. Result/failure records contain per-task usage and model-attempt metadata; results also hold validated output. Full request prompts are not copied into these checkpoints.

An authenticated retry of the same operation returns the stored completed result, returns a pointer while another runner owns the lease, or resumes after lease expiry. It restores confirmed results/usage and the original deadline without another billing admission or budget reservation. A changed pinned policy prevents automatic continuation.

A dispatch marker with no confirmed result remains pending reconciliation. The engine never blindly repeats it. Retry-driven recovery is implemented; no automatic background graph reconciler is claimed. Operators must reconcile missing provider/admission evidence before resolving an uncertain step. Existing scheduled stuck-execution alerts remain relevant; do not interpret pending usage as zero cost.

Cancellation and deadline are checked before each task/model selection and after inference. Late output can be checkpointed for evidence, but cannot start the next step or overwrite cancellation with success. Status/cancel access remains authenticated independently of new execution admission. Provider work already dispatched may continue after local timeout/cancellation.

## Removal and rollout

Removed the standalone persona front-door dispatcher and all remaining persona manifests, routing/admission/dispatch code and product prompt packs. The retired `contractVersion: 1` orchestration and persona request contracts are no longer exported. SkillPassport owns the migrated keywords, tutor, material and video prompts/sequencing; all model calls use generic registered actions. Multi-step generic graphs remain in `core/orchestration.ts`. Historical financial records still drain through the existing reconciliation infrastructure. See the workspace [legacy audit](../../docs/plans/ai-worker-legacy-audit-2026-12-08.md) for the complete caller map and saved-turn recovery rules.

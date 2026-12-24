# College assessment execution

Source implementation: 14 December 2026. This is a local migration record, not deployment or model-quality acceptance.

## Boundary

SkillPassport owns authentication, attempt/learner ownership, authoritative stream grade, prompts, canonical question sets, private answer keys, scoring, retrieval, report normalization and persistence. AI Worker executes three registered response actions through the generic core:

| Action | Platform caller | Output allowance |
| --- | --- | --- |
| `assessment.college.questions` | College aptitude and knowledge generation, including the aptitude SSE delivery adapter | 8,192 tokens maximum |
| `assessment.college.analysis` | College profile synthesis and the compatibility assessment-report route | 32,000 maximum; synthesis requests 2,500 |
| `assessment.college.tracks` | College career-cluster narratives and authenticated program career paths | 4,000 maximum |

All use `MODELS.instruction_primary` (currently the shared Cloudflare-hosted GLM configuration), fixed in the Worker. Callers cannot select a model. They require the signed `assessment.college` execution scope rather than Career AI access. This scope attests backend authorization; it does not create a subscription entitlement or bypass the platform's access checks.

Billing remains `platform_funded`. These actions record shared execution usage but do not debit the Career/Facilitator user wallet. A separate commercial-policy change is required before charging assessment credits.

## Identity and failures

The backend hashes actor, resource scope, action, complete prompts and generation parameters into a stable operation ID and session. Identical retries replay the existing result; changed evidence/batches have distinct identities. The platform never falls back to its local provider after uncertain Worker dispatch. College question remediation stops on execution errors. Existing optional synthesis/cluster failure handling remains non-fatal; this does not mean a failed narrative is a complete report.

The portable generation ceiling increases to 32,000 to preserve the existing compatibility report allowance. Each registered action still checks its own lower ceiling before billing. No other action gets a larger policy allowance.

## Scope preserved

- School question and report provider paths remain unchanged.
- College RAG embeddings now use the generic `EmbeddingService` through `AI_EMBEDDING_SERVICE` (15 December follow-up). School and other embedding consumers retain their existing services. Vector model/dimensions and platform-funded behavior are preserved.
- Occupation match scores remain deterministic in SkillPassport; model-selected roles are reconciled against retrieved candidates.
- No database migration, scoring change, answer-key exposure, submission trigger, wallet grant or historical-data rewrite.
- No new durable application workflow: existing report upserts/canonical question transactions remain platform-owned. Execution replay does not replace application-level transactional guarantees.

## Activation and rollback

Deploy the rebuilt local `ai-protocol` dependency and AI Worker registrations before the SkillPassport caller changes, using controlled CI. Existing `AI_SERVICE`, `AI_SERVICE_SECRET`, hosted AI and Gateway configuration are required; no new credentials or flags. A missing binding fails rather than silently routing to the legacy provider.

Rollback the college caller changes and corresponding registration/contract changes as a reviewed release. Preserve recorded execution/usage evidence; do not clear ledgers. Keep shared legacy provider utilities while school and other consumers still use them.

## Verification

Offline tests cover signed actor/scope, request isolation/replay identity, missing bindings, uncertain dispatch, cached questions, canonical persistence, school-path preservation and deterministic track scoring. Worker typechecking and Pages Functions compilation passed. Live GLM quality/latency, full browser submission/regeneration and QA deployment acceptance remain unverified; no paid inference was run for this migration.

Changed Worker files: [action limits](../src/config/policy.ts), [registration](../src/core/configuration.ts), [policy tests](../tests/configuration.test.ts), [Durable Object runtime tests](../tests/runtime/college-assessment.test.ts), [documentation index](README.md) and [integration map](integrations.md). Portable changes: [generation ceiling](../../skill-echosystem-packages/ai-protocol/src/intelligent-core.ts) and [contract tests](../../skill-echosystem-packages/ai-protocol/src/__tests__/intelligent-core.test.ts). [Platform file inventory and checks](../../skillpassport/docs/features/college-assessment-ai-worker.md) records the caller changes.

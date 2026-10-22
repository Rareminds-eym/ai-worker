# Senior Educator (v1: growth-plan + program-paths, both dormant)

Purpose: bounded education reasoning behind the `seniorEducator` RPC method.
Inputs/outputs validated by `ai-protocol` (`GrowthPlan*`, `ProgramPaths*`).
Reads (occupations, capabilities, cached reports) and writes (gemini_results
merges) stay in Pages; the worker generates + validates only.
Tools: none in v1. Permissions: bearer of a valid admission with the
`career_ai` entitlement only (dedicated keys arrive with the features that
need them).
Limits: per-feature budgets/timeouts in manifest + `config/policy.ts`.
Failure modes: provider outage/timeout → typed failure (Pages applies its
existing fallbacks); malformed output → typed denial, never invented data.
Model policy: pinned per-feature chains mirroring each source handler; no
model IDs in runner code. Both features dormant until goldens + cutover gate.

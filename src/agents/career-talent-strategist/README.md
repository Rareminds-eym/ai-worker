# Career Talent Strategist (v1: chat only)

Purpose: career guidance chat turns behind the `careerTalentStrategist` RPC method.
Inputs: `{ conversationId, message }` validated by `ai-protocol`.
Outputs: versioned `ChatEvent` SSE stream (`started`, `delta*`, `completed`/`failed`).
Tools: none in v1. Permissions: bearer of a valid `career_ai` admission only.
Limits: 4000-token request budget, 60s timeout, ~3s first-token SLO.
Failure modes: provider outage/timeout → terminal `failed` event (retryable); malformed plan/output → typed denial, never invented answers.
Model policy: OpenRouter chain per `config/policy.ts`; no model IDs in agent code.
Dormant: `role-overview`, `keywords` — manifest-disabled until contracted (both implemented, awaiting goldens + cutover gate).
Out of scope permanently: `resume-parse` (deterministic script parsing, no LLM) and `opportunities` (deterministic vector-RPC + math matching, no LLM) stay in SkillPassport; the worker never serves them.
`keywords` is implemented (prompt pack mirrors source verbatim, runner parses to a typed list, policy pins the source model/tokens/temperature) but stays manifest-disabled until its goldens and cutover gate pass.
`role-overview` is implemented (prompt pack mirrors source verbatim, runner repairs + section-merges exactly like the source parser against Pages-supplied fallback rows, policy pins the source 4-model chain/4000/0.7) but stays manifest-disabled until its goldens and cutover gate pass. Static fallback stays in Pages.

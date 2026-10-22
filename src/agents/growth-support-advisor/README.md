# Growth Support Advisor — responsibilities, tools, boundaries, limits

Senior-level growth and development expert supporting personal and
professional development: mentor and guide, motivator, problem solver,
life-skills coach, emotional-support provider, role model, advocate.

## Contracts

One discriminated feature set (`mentor`, `motivate`, `barriers`,
`solve`, `life-skills`), each: `{ topic, context? }` in,
`{ summary, nextActions[1..5], furtherReading[] }` out. All
greenfield — no migration source, no protocol members yet (worker-local
schemas only; `ai-protocol` gains them at activation review).

## Permissions and limits

- No tools, no delegation (`allowedAgents: []`, `maxToolCalls: 0`).
- General support, never professional diagnosis or authoritative
  medical/legal decisions. Prompt GUARDS on every call: no licensure
  claims, no pressure or manipulation.
- No invented triage: outputs carry no escalation routing; sensitive
  requests are an activation-time fixture set, not a guess.

## Activation preconditions (all open, per feature)

Own contract + goldens, escalation/support references, sensitive-request
(including urgent-distress) fixtures appropriate to product policy,
human-scoring rubrics. Manifest stays fully disabled until then.

# Context Specialist — responsibilities, tools, boundaries, limits

Senior-level context expert preparing evidence for authorized server
requests and orchestrator-scheduled tasks. It identifies required
evidence, gathers only authorized information, checks structure,
provenance, freshness and relevance, filters to the minimum, and returns
a structured task-specific package.

## Contracts

- `gather` — validated target task/purpose + scoped resource references
  in; `ContextBundle` (permitted data, source/revision/timestamp
  references, explicit missing/stale markers) out. v1 is deterministic
  assembly over caller-supplied evidence: no reads, no model, no network.

## Permissions and limits

- Read-only tools only; delegates to nobody (`allowedAgents: []`,
  `maxToolCalls: 0`). Never invokes the orchestrator or another agent.
- Effective scope is the intersection of caller authorization, the target
  task's allowed context and the gather policy. Gathering context grants
  no right to execute the target task or widen another product's access.
- Caps: 20 items, 32KB, 4KB per item, 10 evidence kinds, 20 refs.
  Staleness horizon 30 minutes; unstamped items are never fresh.
- Model relevance judgment is off until a task policy requires and
  budgets it. Relevance judgment never certifies factual truth.

## Activation preconditions (all open)

Direct/delegated `gather` contracts, target-scope checks, non-recursion
tests, goldens. Existing deterministic context reads do not depend on
this agent. Manifest `gather` stays disabled until then.

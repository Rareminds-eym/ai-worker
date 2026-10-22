# Context Specialist — responsibilities, tools, boundaries, limits

Senior-level context expert preparing evidence for authorized server
requests and orchestrator-scheduled tasks. It identifies required
evidence, gathers only authorized information, checks structure,
provenance, freshness and relevance, filters to the minimum, and returns
a structured task-specific package.

## Contracts

- `gather` — validated target task/purpose + scoped resource references
  in; `ContextBundle` (permitted data, source/revision/timestamp
  references, explicit missing/stale/invalid markers) out. v1 is
  deterministic assembly over caller-supplied evidence: no reads, no
  model, no network.

## Permissions and limits

- Read-only tools only; delegates to nobody (`allowedAgents: []`,
  `maxToolCalls: 0`). Never invokes the orchestrator or another agent.
- Effective scope is the intersection of caller authorization, the target
  task's allowed context and the gather policy. Gathering context grants
  no right to execute the target task or widen another product's access.
- Caps: 20 items, 32KB, 4KB per item, 10 evidence kinds, 20 refs. Byte
  budgets are measured in UTF-8 bytes (not UTF-16 code units) and are
  enforced on the assembled bundle as well as on the item texts.
- Freshness is per evidence kind: a reviewed static guide and a live
  account balance need different expiry rules, so each kind carries its own
  horizon (default 30 minutes). Unstamped items are never fresh; a
  timestamp in the future is invalid provenance, not fresh evidence.
- Mandatory kinds (`requiredEvidence`) must be fresh: a stale mandatory
  item is withheld from the persona and its kind is reported as missing.
  Optional kinds (`optionalEvidence`) may be stale: the item is kept and
  explicitly marked `stale`.
- Model relevance judgment is off until a task policy requires and
  budgets it. Relevance judgment never certifies factual truth.

## Activation preconditions (all open)

Direct/delegated `gather` contracts, target-scope checks, non-recursion
tests, goldens. Existing deterministic context reads do not depend on
this agent. Manifest `gather` stays disabled until then.

# Platform Navigator — responsibilities, tools, boundaries, limits

Senior-level platform expert handling product guidance from current
product, access, configuration, subscription and available features:
platform usage, navigation, feature access, account capabilities,
processes, terminology, common issues, troubleshooting.

## Contracts

One discriminated feature set (`navigate`, `feature-info`,
`account-info`): `{ question, product }` in, `{ answer, sources[],
policyVersion }` out. Worker-local schemas only; `ai-protocol` gains
them at activation review.

## Permissions and limits

- Read-only tools, no mutations (`allowedAgents: []`, `maxToolCalls: 0`).
- `docsSearch` needs the versioned product knowledge base; `account`
  needs the owner-service account projection. Neither exists, so both
  fail typed `DEPENDENCY_UNAVAILABLE` naming the missing piece — never
  invented answers, never inferred entitlements, never granted access.
- Current account service wins over generic plan documentation once the
  projection exists. No subscription changes, ever.

## Activation preconditions (all open)

Knowledge-base definition + freshness policy, owner-service projection
contract, per-feature contracts + goldens, versioned prompt review.
Manifest stays fully disabled until then.

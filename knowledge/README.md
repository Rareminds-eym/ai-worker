# Reviewed product knowledge authoring

Status: static SkillPassport learner navigation pack, available as optional context in the shared gather path. Standalone Navigator documentation search remains unconfigured. No private data, live account values or external browsing.

## Format

`.yml` files and Markdown front matter use the **JSON-compatible YAML 1.2 subset**, parsed with JSON.parse and strict Zod schemas. Ordinary indentation-style YAML, aliases, tags and implicit coercions are intentionally unsupported. No new parser dependency was introduced. Do not silently change parser behavior; adding full YAML support needs schema/duplicate-key/alias tests.

- platform.yml: product/version, source-review metadata and reviewed external-host allowlist.
- links.yml: stable IDs, audience, labels and static verified relative links.
- features.yml: aliases/tags and explicit guide/link references.
- guides/*.md: strict front matter and bounded plain factual Markdown. Use registry link IDs; inline URLs, embedded links/HTML/images are rejected.

The pack contains 40 registered static links, 16 feature definitions and 16 guides. It deliberately omits the coming-soon placeholder and dynamic resource routes. Links are verified against SkillPassport learnerRoutes.jsx; page behavior must also be checked in the page/component implementation. Route existence alone does not verify a guide's claims. No course availability, subscription entitlement, credit balance or assignment ownership is inferred. Learner routes are subscription-protected by the owning platform. `reviewedBy: source-audit` records code inspection, not human product-owner approval.

The 22 October correction aligns Analytics with application statistics, My Skills with technical/soft skill lists, Timeline with profile milestones, and the legacy assessment-report link with the test page. It also removes unsupported rewards, discussion, display-setting and add-on-credit claims. Original review timestamps remain conservative: this correction does not extend their seven-day lifetime. Source revision stays pinned to df91248bb96274e1d2c50f321e677420ad34c596; local uncommitted product changes are not proof of that revision's behavior.

## Commands and release

From ai-worker run `npm.cmd run knowledge:build` then `npm.cmd run knowledge:check`. The compiler verifies referenced route definitions in the sibling SkillPassport checkout; CI must check out the matching product revision. Generated TypeScript is deterministic and hashed; never hand-edit it. CI now checks out the recorded product source revision and runs knowledge:check. Private sibling repositories require read access through WORKSPACE_READ_TOKEN or an appropriately scoped workflow token; no secret value is committed. Remote CI execution and product-owner review remain unverified.

Lookup requires trusted product/audience, returns at most three entries and 6000 serialized UTF-8 payload bytes, and rejects missing/stale knowledge. Review TTL is currently seven days; future review timestamps are not accepted. Model token budget is a separate admission concern. Only links included in the filtered result resolve. Static routes only: dynamic ID interpolation is rejected until an authorized resource resolver is implemented.

Optional guides supplement authorized context; they do not replace mandatory learner evidence or grant resource access. Do not claim an enabled standalone Navigator, deployed behavior or measured response latency from this pack alone.

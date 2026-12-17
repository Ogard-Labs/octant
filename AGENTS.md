# Octant development

## Mission And Precedence

- Follow the maintainer’s request and applicable global permissions. Use
  [Architecture](docs/architecture.md) for system boundaries and principles,
  [DESIGN.md](DESIGN.md) for presentation and the [design index](docs/design/README.md)
  for the owning topic specification. Then consult acceptance criteria and tests.
- A clear maintainer request to change behavior authorizes updating the owning
  specification alongside the implementation. Reconcile stale summaries.
  Record important tradeoffs beside the rule. Keep the decision archive closed.
- Keep tracker IDs and status out of code, comments, test titles and specifications.

## Implementation Discipline

- Use Octant naming, `@octant/*` and `OCTANT_*`. Never copy another product’s
  source, assets, schemas, identifiers, wording or distinctive structure.
  Use only approved, license-compatible dependencies. Name providers and
  integrations only where used. Keep other workspace product names out of
  the repository, branches, commits, issues and PRs.
- Apps consume packages. Contracts are schema-only, domain policies are pure
  and provider payloads stop at adapters. Use Effect where resource safety,
  lifecycle, typed failures or concurrency benefit from it.
- Follow [coding principles](CONTRIBUTING.md#coding-principles). Keep strict
  types, readonly boundaries, branded IDs and `#private` state. Model expected
  failures as discriminated unions. Use `oxfmt`, `oxlint` and `bun run style:check`.
- Fix in-scope regressions and blockers. Report consequential unrelated findings
  once without starting work, creating issues or opening extra PRs.

## Building Within The Product Rules

- Enforce modes, Project binding, thread authority and Done on the server before
  side effects. Preserve thread kind and authority. The journal is authoritative.
  Projections must be rebuildable and idempotent.
- Respect the [current release boundary](docs/architecture.md#current-release-boundary).
  Require explicit scope and a documented boundary for telemetry, external calls,
  credentials or cloud dependencies. Fail closed on unsupported capabilities.
- Use `@octant/provider-sdk`, `@octant/plugin-api` and `@octant/plugin-host`.
  Never extend a separable feature’s reach into host internals. Keep discovery,
  installation, trust and enablement distinct. Discovery grants no authority.
- For a new restriction with Strict off, document the hard line it protects
  in the owning specification. Otherwise put it behind Strict or a setting
  the person can lift.
- Locked visuals, including [cards above the composer](DESIGN.md#cards-above-the-composer),
  require a specific request. Ask before changing a lock or its contract tests.

## Testing And Verification

- Use the [verification matrix](CONTRIBUTING.md#check-your-work), `bun run test`
  for Vitest and `git diff --check`. Use a disposable `OCTANT_DATA_DIR` for
  experiments. For docs, check formatting, links and consistency.
- Verify affected contracts and consumers, server permissions and replay,
  provider conformance, rendered UI or native lifecycle as relevant. Run
  `bun run verify` for broad integration or uncertain dependency impact.
- Preserve required native, packaged, provider and human acceptance. Report
  unavailable evidence. Stop once the relevant checks prove the outcome.

## Delivery And Completion

- Use `feature/*` or `fix/*` targeting `main`. Use a real commit identity and
  [Conventional Commits](CONTRIBUTING.md#commit-messages). Reuse the PR for
  the same outcome. Keep phases and review fixes as commits. Split only on
  request or technical necessity. No automatic rewrites or attribution trailers.
- For tracked work, include the related Linear keys on a single `Delivers:` line
  in the PR body. Omit it for untracked changes. CI must pass on the exact
  head being merged.
- When user guidance changes, link the corresponding
  [guide PR](https://github.com/Ogard-Labs/octant-site/tree/main/docs) both ways.
  Otherwise state why the guide is unaffected.

## Issue Closeout

- Write to Linear only for requested tracker work or closeout. Keep one outcome
  per issue and one dated status block. Record maintainer-only actions once on
  “Maintainer live smokes” when applicable.
- Match the stated delivery target. Implementation normally requires landing
  on `main`, passing checks and evidence for all required acceptance criteria.
  Keep required live checks open. A ready PR alone normally stays In Review.

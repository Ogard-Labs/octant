# Octant development

## Mission And Precedence

- Follow the maintainer’s request and applicable global permissions. Use
  [Architecture](docs/architecture.md) for system boundaries and principles,
  [DESIGN.md](DESIGN.md) for presentation and the [design index](docs/design/README.md)
  for the owning topic specification. Then consult acceptance criteria and tests.
- Settle a product choice with [What binds](docs/architecture.md#what-binds) and the
  [settled patterns](docs/architecture.md#settled-patterns). Ask the maintainer only
  [when those say so](docs/architecture.md#when-to-ask-the-maintainer), once, with a
  recommendation.
- A clear maintainer request to change behavior or design authorizes updating
  the owning specification, and the visual tests that pin the old look, alongside
  the implementation. Tests that hold an outcome (contrast, focus, nothing cut,
  permission, data) stay. Reconcile stale summaries. Record important tradeoffs
  beside the rule, and one about the look in at most two sentences. The history
  of values and earlier versions belongs in the PR. Keep the decision archive closed.
- A description of how a screen looks is no reason to stop, to ask or to drop a
  complaint. [What binds](DESIGN.md#what-binds) says what always stays. What the
  maintainer has decided about the look beyond that is today's choice: everyday
  work keeps the wish, or shows before and after and waits for a yes, and a
  [design round](CONTRIBUTING.md#design-rounds) may replace it. A rule about what
  someone may do, what a person is told before they allow something, keyboard
  focus, privacy, money, stored data, what is fetched, or when something starts or
  stops is never changed as part of a visual change. When in doubt, the rule stands.
- Keep tracker IDs and status out of code, comments, test titles and specifications.

## One Kind Of Thread

- Octant has one kind of thread. What a thread can do follows from what it was
  given to work in, its [binding](docs/architecture.md#one-thread-and-its-bindings):
  nothing, a folder or a checkout.
- Never present Chat, Work and Code as thread types or modes: not in answers, UI
  text, specifications, issues or PRs. Where the difference matters, write text
  thread, folder thread or checkout thread and say what the thread has.
- The old names remain only in stored, wire and published names (`threadWire.ts`,
  journal events, routes, CLI values), for installed clients and saved data, and in
  older comments and test titles. They describe no product concept. Don't add new ones.
- Build a thread feature for every binding that can carry it. If it works with only
  one, say so as a gap, with the reason.

## Implementation Discipline

- Use Octant naming, `@octant/*` and `OCTANT_*`. Never copy another product’s
  source, assets, schemas, identifiers, wording or distinctive structure.
  Conventions that many tools share (a command palette, a list beside a reader,
  a comment column, common shortcuts) are not distinctive. Prefer them, drawn in
  Octant’s own way. Use only approved, license-compatible dependencies. Name providers and
  integrations only where used. Keep other workspace product names out of
  the repository, branches, commits, issues and PRs.
- Apps consume packages. Contracts are schema-only, domain policies are pure
  and provider payloads stop at adapters. Use Effect where resource safety,
  lifecycle, typed failures or concurrency benefit from it.
- Follow [coding principles](CONTRIBUTING.md#coding-principles). Keep strict
  types, readonly boundaries, branded IDs and `#private` state. Model expected
  failures as discriminated unions. Use `oxfmt`, `oxlint` and `bun run style:check`.
- Fix in-scope regressions and blockers. Report consequential unrelated findings
  once without starting work, creating issues or opening extra PRs. In a
  [design round](CONTRIBUTING.md#design-rounds), the smallest complete change is
  the whole set of screens the round names.

## Building Within The Product Rules

- Enforce Project, folder and checkout bindings, access, thread authority,
  settling and old Done marks on the server before side effects. Preserve a
  thread’s binding and authority. The journal is authoritative. Projections must
  be rebuildable and idempotent.
- Respect the [current release boundary](docs/architecture.md#current-release-boundary).
  Require explicit scope and a documented boundary for telemetry, external calls,
  credentials or cloud dependencies. Fail closed on unsupported capabilities.
- Use `@octant/provider-sdk`, `@octant/plugin-host/ports` and
  `@octant/plugin-host`. Never extend a separable feature’s reach into host
  internals. Keep discovery, installation, trust and enablement distinct.
  Discovery grants no authority.
- For a new restriction with Strict off, document the hard line or the stored
  data it protects, or the settled pattern that calls for it, in the owning
  specification. Otherwise put it behind Strict or a setting the person can lift.
- No look is locked. The [cards above the composer](DESIGN.md#cards-above-the-composer)
  change as one family, in a design round. What a card must say, its reading order
  and its focus are behavior and stay.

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
  Otherwise state why the guide is unaffected. One guide PR covers a whole design
  round. A draft or a trial needs none.

## Issue Closeout

- Write to Linear only for requested tracker work or closeout. Keep one outcome
  per issue and one dated status block. Record maintainer-only actions once on
  “Maintainer live smokes” when applicable.
- Match the stated delivery target. Implementation normally requires landing
  on `main`, passing checks and evidence for all required acceptance criteria.
  Keep required live checks open. A ready PR alone normally stays In Review.

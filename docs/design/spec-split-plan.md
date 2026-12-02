# Architecture split plan

This records the Phase 1 proposal. Phase 2 moved the detail into topic
specifications and kept the original anchors in the [architecture overview](../architecture.md).
The [design index](README.md) records the resulting ownership.

## Baseline and section map

On 2026-12-02, `origin/main` at `8da7ffc8e` has a **2,013,892-byte,
25,591-line** [architecture specification](../architecture.md). The inventory
counts UTF-8 bytes from each H2 or H3 heading through the line before the next
heading of equal or higher level, or through EOF. Parents include their
children, so the rows overlap. All 19 sections strictly over 20,000 bytes are
listed below. Line numbers refer to that revision.

The last column identifies the boundary to keep at each original anchor,
alongside links to the owners. Budget at most 2,000 bytes of direct text per
stub and at most 250,000 bytes for Architecture overall. A filename marked
**new** is a proposed topic under `docs/design/`. Ownership of adjacent and
misfiled blocks follows the table.

| Architecture heading                                                                                            |  Line |   Bytes | Proposed detail owner                                                                                                                      | Boundary at the original anchor                                                                                                                    |
| --------------------------------------------------------------------------------------------------------------- | ----: | ------: | ------------------------------------------------------------------------------------------------------------------------------------------ | -------------------------------------------------------------------------------------------------------------------------------------------------- |
| [Overview and principles](../architecture.md#overview-and-principles)                                           |    12 |  23,302 | `host-protocol.md` **new** for protocol detail. Other invariant detail follows its topic below.                                            | Local-first product, six principles, hard lines and package invariants.                                                                            |
| [Process topology](../architecture.md#process-topology)                                                         |   352 | 119,516 | `host-lifecycle.md` **new**, plus the process topics below.                                                                                | Desktop, host and client roles, process ownership and trust boundaries.                                                                            |
| [Keeping the computer awake while agents work](../architecture.md#keeping-the-computer-awake-while-agents-work) |  1082 |  31,893 | `host-lifecycle.md` **new** for the sleep assertion. Renderer and tool material below goes to its own topics.                              | The host reports active work and the desktop holds a user-controlled power assertion.                                                              |
| [Modes: Chat, Work, and Code](../architecture.md#modes-chat-work-and-code)                                      |  1977 | 377,153 | `thread-lifecycle.md` **new**, plus the mode topics below.                                                                                 | Chat's no-folder and no-shell boundary, shared Work and Code authority, Project and checkout binding, immutable thread kind and person-owned Done. |
| [Person memory](../architecture.md#person-memory)                                                               |  2344 | 331,142 | `memory.md` **new** for memory itself. The bulk of this section goes to other mode topics below.                                           | Typed-person provenance, opt-outs and read scope, with separate opt-in sync to enrolled owner computers.                                           |
| [Persistence](../architecture.md#persistence)                                                                   |  7268 | 116,989 | `journal-and-replay.md` **new**, plus the persistence topics below.                                                                        | The host's versioned journal is authoritative, projections are rebuildable, and artifacts sync only to a person-chosen store.                      |
| [Providers](../architecture.md#providers)                                                                       |  8885 | 429,990 | `provider-registry.md` **new**, [Provider runtimes](provider-runtimes.md), and the provider topics below.                                  | Provider SDK boundary, native workflows, honest capabilities and fail-closed admission.                                                            |
| [Provider cloud jobs](../architecture.md#provider-cloud-jobs)                                                   |  8915 | 104,854 | [Provider runtimes](provider-runtimes.md) for cloud sessions and `provider-registry.md` **new** for the unrelated provider-layer material. | Per-instance opt-in and per-job consent, normalized terminal evidence, returned data treated as untrusted.                                         |
| [Context and usage accounting](../architecture.md#context-and-usage-accounting)                                 | 10235 | 117,282 | `provider-usage.md` **new**, [Model benchmarks](model-benchmarks.md), and [Automatic compaction](automatic-compaction.md).                 | Attributed context and measured usage, honest unknowns, and host admission against the person's limits.                                            |
| [Stop reasons](../architecture.md#stop-reasons)                                                                 | 11781 |  41,169 | `provider-sessions.md` and `provider-usage.md`, both **new**.                                                                              | Normalize the runtime's observed outcome, preserve continuation authority, and enforce the person's spend ceiling.                                 |
| [Native harness](../architecture.md#native-harness)                                                             | 12365 |  91,511 | `native-harness.md` **new**, with endpoint Settings in [Providers and model endpoints](model-endpoints.md).                                | Octant owns the loop and tool admission, and journals the conversation and truthful capability evidence.                                           |
| [Harness tool egress rules](../architecture.md#harness-tool-egress-rules)                                       | 13616 |  40,442 | `network-egress.md` **new**.                                                                                                               | Host-mediated command egress under the thread's authority, separate from inference.                                                                |
| [Extensions and skills](../architecture.md#extensions-and-skills)                                               | 14384 | 214,740 | `extensions.md` and `connectors.md`, both **new**, plus the extension topics below.                                                        | Install, trust and enable are separate grants, and discovery grants no authority.                                                                  |
| [Plugin boundaries and remaining extraction](../architecture.md#plugin-boundaries-and-remaining-extraction)     | 16612 |  22,738 | `plugin-boundaries.md` **new**.                                                                                                            | Public seams, trust and activation checks, and the division between host and separable features.                                                   |
| [Security and authority](../architecture.md#security-and-authority)                                             | 16875 | 587,833 | `approvals.md`, `provider-confinement.md`, `remote-client-authority.md` and `credentials.md`, all **new**, plus the security topics below. | Host checks before effects, the guardrail and Strict model, the authenticated principal's ceiling, and brokered credentials.                       |
| [Secret guard](../architecture.md#secret-guard)                                                                 | 23084 |  22,981 | `secret-guard.md` **new**.                                                                                                                 | Protected files and redaction, with coverage and gaps explicit for every posture.                                                                  |
| [Octant Shield](../architecture.md#octant-shield)                                                               | 23405 |  42,555 | `shield.md` **new**.                                                                                                                       | Watcher and Judge operate within the selected level. A verdict grants only the call the host admits.                                               |
| [Current Release Boundary](../architecture.md#current-release-boundary)                                         | 24045 | 106,929 | `release-engineering.md` and `windows-platform.md`, both **new**, and [Octant Nightly](nightly-app.md).                                    | First shipping platform, authorized scope, deferred surfaces and maintainer-owned release gates.                                                   |
| [Windows Strict, phase 1](../architecture.md#windows-strict-phase-1)                                            | 25221 |  24,345 | `windows-confinement.md` **new**.                                                                                                          | Platform and provider admission, current coverage, and the host's refusal on unsupported confinement.                                              |

## Routing the text inside those sections

- **Overview and Process topology.** Send request and response decoding and
  questionnaire contracts to `host-protocol.md`, runtime wire handling to
  [Provider runtimes](provider-runtimes.md), and deployment, startup, crash,
  resource-limit, keep-awake and drain mechanics to `host-lifecycle.md`.
  The power block ends at **Out of scope** before **Renderer** (line 1124).
  Route renderer and local UI context, menus and human editing to
  [Workspace](workspace.md), mobile transport and surfaces to
  [Mobile maturity](mobile-maturity.md), and host-side session authority to
  `remote-client-authority.md`. Use the existing [Language services](language-services.md),
  [Browser](browser-agent-tool.md), [Canvas](canvas.md),
  [Disposable desktops](disposable-desktops.md) and [Device workbench](device-workbench.md)
  owners for their mechanics, and `computer-use.md` **new** for Computer use.
- **Modes and the Person memory spillover.** The memory rules end before
  “Work is not cut off from a person's integrations” (line 2718). Move both
  Project and person memory mechanics to `memory.md`. Send Project defaults
  and mixed folders to [Workspace](workspace.md), remote-root binding to
  [Server Projects](server-projects.md), design systems to
  [Project design systems](design-systems.md), and Work-to-Code, rewind and
  finish receipts to `thread-lifecycle.md`. Use `code-worktrees.md` **new**
  for checkout changes, worktree lifecycle, checkpoints, and hunk operations,
  and `agent-runs.md` **new** for managed children and observed subagents.
  Starting at **Git and pull requests** (line 4371), route forge actions,
  watch, merge, review and guide mechanics to `pull-requests.md` **new**.
  Send the planner and coordinator rules to [Coordinator threads](coordinator-threads.md),
  routines and scheduled starts to `routines.md` **new**, usage-limit recovery
  to `provider-sessions.md`, and mentions, sibling reads and delivery to
  `thread-messaging.md` **new**. Use [Bots](bots.md) for Navigator-specific
  authority. Keep cross-mode defaults and authority reachable from the Modes
  stub.
- **Persistence.** Put database, projection, migration, replay, and diagnostics
  contracts in `journal-and-replay.md`. Move taint lifecycle, purge, export,
  drafts and the accepted-message queue to `thread-data.md` **new**. Keep
  presentation with [Thread view](thread-view.md), Browser-specific retention
  with [Browser captures](browser-captures.md) and
  [Browser profiles](browser-profiles.md), the mirror with [Canvas](canvas.md),
  and replica mechanics with [Artifact replica sync](artifact-replica-sync.md).
  Put Browser flows with [Browser for agents](browser-agent-tool.md).
- **Providers.** The cloud-job block ends at the link to Provider runtimes
  before **CLI turn results** (line 9042). Route that CLI material to
  `native-harness.md`, and driver discovery, account selection, probes and
  catalog policy starting at **Key providers run as themselves** to
  `provider-registry.md`. Use [Provider runtimes](provider-runtimes.md) for
  driver wire protocols, [Outside provider drivers](outside-provider-drivers.md)
  for package admission, [Enterprise provider identity](enterprise-provider-identity.md)
  for enterprise sign-in and [Providers and model endpoints](model-endpoints.md)
  for endpoint Settings. Put context, capacity, limits and turn measurements in
  `provider-usage.md`,
  continuation, held context and session anchors in `provider-sessions.md`,
  benchmark and compaction blocks in their existing owners, and both
  command and provider-runtime network enforcement in `network-egress.md`.
  Keep the per-runtime image capability with
  [Provider runtimes](provider-runtimes.md).
- **Extensions.** Put package and skill lifecycle in `extensions.md`.
  Move the Library, catalog, managed connections, MCP tool/session rules,
  consent and sign-in flows into `connectors.md`. Keep public seams and the
  extraction table together in `plugin-boundaries.md`. Route media and
  artifact behavior to its existing topics, managed devices to
  [Device workbench](device-workbench.md), and Computer use to
  `computer-use.md`.
- **Security.** Keep levels, Strict, grants and pending requests together in
  `approvals.md`. Move launch policy and the confinement matrix beginning
  with the **Runtime (module)** table (line 19178) to `provider-confinement.md`.
  Place the “degraded on” matrix and the following ACP marker together in
  `provider-capabilities.md` **new**. Split host file, terminal and Browser
  effects into their owners above. Route pairing, TLS, client identity and
  route classification to `remote-client-authority.md`, hub grants and the
  entrance to [Hub and spokes](hub-and-spokes.md), and exposed services,
  proxy sessions and port forwards to `remote-server-access.md` **new**.
  Route broker and thread secrets to `credentials.md`, approved cloud
  identity mechanics to [Enterprise provider identity](enterprise-provider-identity.md),
  replica trust to [Artifact replica sync](artifact-replica-sync.md), and release
  signing and fleet update mechanics to `release-engineering.md`. Leave scope
  and status visible when moving deferred or partly built details.
- **Release.** Put build, package, feed, signing and update mechanics in
  `release-engineering.md`. Put Windows installer, CLI, host and native
  storage prerequisites in `windows-platform.md`, and put both the Windows
  confinement design and the Windows Strict subsection in
  `windows-confinement.md`. Send the Nightly details to its existing owner.
  Keep the release and platform scope itself in Architecture.

## Consumers and migration checks

- The baseline has **550** case-insensitive `architecture.md#…` references across
  tracked files outside `docs/legacy/`, with **41** distinct matched fragments.
  Refresh the inventory with
  `git grep -in 'architecture\.md#' origin/main -- ':!docs/legacy/**'`.
  Update links that point to detail in
  [the design index](README.md), [the decision register](decisions.md),
  [AGENTS.md](../../AGENTS.md#start-with-the-smallest-relevant-context),
  [DESIGN.md](../../DESIGN.md), other topic specs, threat models and runbooks,
  and named references in source comments and release workflows. Links to
  boundaries still point to Architecture. Rebase moved relative links to their
  new directories and check its same-file fragment links as well.
- Preserve each old heading fragment, including child headings under a moved
  parent and the H4 `#codexs-own-sandbox-on-windows`. Keep the explicit
  `#native-session-anchors`, `#thread-secrets` and
  `#linked-secret-stores` IDs at their stubs. Compare the full old and new
  rendered anchor sets, including duplicate-heading suffixes if present.
  The companion guide's `docs/providers/native-harness.md` links to
  `#native-harness` (seen in the local `octant-site` `origin/main` at
  `28c31a39d`). Its link should keep resolving to the stub and through to the
  parity checklist.
- [Provider capability matrix test](../../apps/server/src/providers/providerFeatureMatrix.test.ts)
  reads between the exact “Provider capability matrix (\"degraded on\")” and
  “ACP client capabilities” markers. Retarget both markers and the
  first-class-provider assertion to the new owner. Adapt the location assertion
  to verify that the old Security and authority anchor links to the owner.
  [Provider process confinement test](../../apps/server/src/process/providerProcessConfinement.test.ts)
  slices from `## Security and authority` to check exception names and compare
  matrix postures against the provider catalog. Read the confinement owner and
  its matrix directly, preserving both assertions. The native harness
  composition and hostile remote matrix tests reference Architecture in
  comments. Update those references as their checklists move.
- Use `bun run decisions:check`, `bun run paths:check`, formatting and
  `git diff --check`. The monorepo has no dedicated Markdown link checker in
  its scripts. For each move, validate affected local paths and rendered
  fragments, then run the affected Architecture-reading unit tests via
  `bun run --cwd apps/server test:unit` with the two test paths as filters.
  Attach an occurrence-aware comparison of normalized sentences to the PR.
  Allow mechanical relative-link changes and identify newly written stubs
  separately. Account for any identical text already in the destination.
  Keep differing rule text intact and resolve any ownership conflict with the
  maintainer before landing that section.

## Decision register evidence

At the same revision, the [register](decisions.md) has **29** Markdown
list-item lines over 600 Unicode characters, **six** over 1,000, and **four**
over 1,500. Counts use source characters, including the bullet marker and
Markdown markup, excluding the newline. The six over 1,000 are:

| Line | Characters | Entry and item                                              |
| ---: | ---------: | ----------------------------------------------------------- |
|  930 |      1,550 | Device input and agent device tools, `octant_terminal`      |
| 2861 |      2,149 | Visual character, voice and colour, native phone components |
| 2862 |      2,082 | Visual character, voice and colour, wide mobile layout      |
| 3055 |      1,111 | Sidebar status and next waiting thread, row layout          |
| 3932 |      1,372 | The phone is a remote client, Pull requests place           |
| 4064 |      1,722 | Hub public entrance, paired-device relay                    |

The issue's three historical examples are now short. The Library clause
(line 2014) is 199 characters, hosted-server sign-in (line 2021) is 463,
and Octant Nightly's status (line 4146) is 593 and is a status line.
Recheck these at the Phase 2 base. For any remaining overlong items, put detail
in the owner and retain short, linked bullets in the register. Phase 2 adds
Rule J to [the decision check](../../scripts/check-decisions.ts), with a
[regression test](../../scripts/check-decisions.test.ts) and a shrink-only
baseline following the [style ratchet](../../scripts/check-code-style.ts)
and [its baseline](../../scripts/code-style-baseline.json). Measure the whole
Markdown item so wrapping cannot bypass the 1,000-character cap. Preserve
status lines, summary counts, and the distinction between built and planned
behavior.

## Sequence for the quiet window

1. Approve the map on the issue's branch and PR. Before the move, refresh the
   measurements and identify open PRs touching Architecture, the register,
   and destination specs. Agree the window and the section order with the
   maintainer so those branches can land first or rebase once.
2. Move one section at a time in reviewable commits. Start with process and
   persistence, then modes, providers and their security consumers, then
   extensions and release. Finish with overview and principles once the
   detail links have targets. Each commit moves prose verbatim, adds its
   stubs, updates owner references and read paths, and records its checks.
   Keep the issue on one PR by default. Confirm the delivery shape at approval
   if the repository's large-change stack exception is needed.
3. Shorten the current long register items and add Rule J after their owner
   links are stable. Re-measure Architecture, verify byte and anchor budgets,
   run the sentence comparison and doc checks over the combined result, and
   record the results on the issue's PR.

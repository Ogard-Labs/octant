# Current design

[Decisions and requirements](decisions.md) is the one list of every current
product and architecture decision: the rule, its requirements, whether it is
built, and the specification section that owns its detail. Start there, then
read the owner below for the area you are changing. The precedence and
authorization rules for contributors live in
[AGENTS.md](../../AGENTS.md#mission-and-precedence); product rules live in the
specifications below.

Documentation builds and maintainer-owned VPS publication are specified in
[Documentation build and VPS handoff](../docs-deployment.md).

## Sources of truth

| Area                       | Owner                                                                                                       | Read when                                                                                                                                                                                                                                                                               |
| -------------------------- | ----------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Decisions and requirements | [Decisions and requirements](decisions.md)                                                                  | Finding any current decision, its requirements, its build status, or which specification owns it                                                                                                                                                                                        |
| System architecture        | [Architecture](../architecture.md)                                                                          | Checking system boundaries, product principles, hard lines, and release scope                                                                                                                                                                                                           |
| Workspace behavior         | [Workspace](workspace.md)                                                                                   | Changing navigation, Projects, panes, content tabs, tool presentation, or workspace lifecycle                                                                                                                                                                                           |
| Panes of several Projects  | [Threads from several Projects in one window](mixed-project-panes.md)                                       | Changing how a pane keeps its own Project's authority, what a window with several Projects reaches, or how mixed layouts stow and restore                                                                                                                                               |
| Visual design              | [Design system](../../DESIGN.md)                                                                            | Changing a foundation (type, colour, spacing, radii, heights, icons, depth and material, motion, focus, accessibility), a shared component adapter's specification, or a pattern several screens share (menus, tile bar, Settings layout, composer row, dialogs, notices, empty states) |
| Design tokens              | [Design tokens and the app feel](design-tokens.md)                                                          | Reusing the design system in a website or another app: the generated tokens, loading them, using them by role, the app-feel rules, and the minimum recipes                                                                                                                              |
| Thread view                | [Thread view](thread-view.md)                                                                               | Changing the turn header, transcript, Reply detail, subagent and follow-up cards, turn figures, plan meters, the model picker, the context meter, plans, the message queue, or inline credential and approval requests                                                                  |
| Settings                   | [Settings](settings.md)                                                                                     | Changing the Settings sheet, its groups and pages, search, Providers & Models rows, Permissions pages, Secret stores, Save diagnostics, or Usage                                                                                                                                        |
| Application ground         | [Application ground](application-ground.md)                                                                 | Changing the background picture or drawn field behind the start screens or every page, its print effects and motion, or the reading veil over it                                                                                                                                        |
| Start screen               | [Start screen](start-screen.md)                                                                             | Changing start-screen tiles, tabs, cards, or Code's agent home; the rule set is in Workspace                                                                                                                                                                                            |
| Canvas                     | [Canvas](canvas.md)                                                                                         | Changing the Canvas tool, recipes, preview, block catalogue, boards, comments, the `design` block, or the artifact library and its tags                                                                                                                                                 |
| Canvas visuals             | [Canvas visuals](canvas-visuals.md)                                                                         | Changing Canvas charts, tables, metric blocks, mockups, designs, or the design frame kit                                                                                                                                                                                                |
| Design systems             | [Project design systems](design-systems.md)                                                                 | Changing how a Project's DESIGN.md is read, listed, edited, created, given to turns, or lent to Canvas                                                                                                                                                                                  |
| Canvas public links        | [Canvas public links](canvas-public-links.md)                                                               | Changing public share links, their approval card, payload, terms, host records, or the share service                                                                                                                                                                                    |
| Artifact replica sync      | [Artifact replica sync](artifact-replica-sync.md)                                                           | Changing replica entries, stores, membership, publish, pull, restore, the synced library, or store selection                                                                                                                                                                            |
| Provider settings          | [Providers and model endpoints](model-endpoints.md)                                                         | Changing Provider catalog or the Octant Harness model endpoint rows, detail pages, or Add endpoint                                                                                                                                                                                      |
| Automatic compaction       | [Automatic compaction](automatic-compaction.md)                                                             | Changing when Octant compacts a thread by itself, the compaction rules in Settings, or the handover summary a rule writes                                                                                                                                                               |
| Provider runtimes          | [Provider runtimes](provider-runtimes.md)                                                                   | Changing a runtime's version-specific routes, an ACP agent profile or registry coverage, the local-server adapter, or a sign-in dialect                                                                                                                                                 |
| Enterprise identity        | [Enterprise provider identity](enterprise-provider-identity.md)                                             | Changing directory sign-in or cloud-IAM signing for a model endpoint, its broker operations, binding, or threat controls                                                                                                                                                                |
| Outside drivers            | [Outside provider drivers](outside-provider-drivers.md)                                                     | Changing how a provider-driver package from outside Octant is identified, admitted, confined, credentialed, verified, or updated                                                                                                                                                        |
| Device workbench           | [Device workbench](device-workbench.md)                                                                     | Changing Simulator or emulator panes, capture, input delivery, keyboard layouts, or managed device tools                                                                                                                                                                                |
| Bots                       | [Bots](bots.md)                                                                                             | Changing bots, Navigator as the lead bot, the bot rail and list, bot routines, bot desktops, or the logins a bot may use                                                                                                                                                                |
| Disposable desktops        | [Disposable desktops](disposable-desktops.md)                                                               | Changing thread-leased Linux desktops, their providers, lease teardown, artifact transfer, or the Desktop pane                                                                                                                                                                          |
| Browser for agents         | [Browser for agents](browser-agent-tool.md)                                                                 | Changing what the agent's Browser tool does on a page: its operations, results, snapshot and refs, waits, steps, flows, uploads and downloads, device emulation, sign-in handoff, take over, diagnostics, or per-thread pages                                                           |
| Browser captures           | [Browser captures](browser-captures.md)                                                                     | Changing which Browser screenshots and recordings a thread keeps, their retention, the capture routes, the Browser captures strip, the step record, the element picker, or the Browser proof a pull request can include                                                                 |
| Browser profiles           | [Browser profiles and extensions](browser-profiles.md)                                                      | Changing where Browser pages keep sign-ins, profile approvals, cookie import, or browser extension install, import, and enablement                                                                                                                                                      |
| To-dos                     | [To-dos](todos.md)                                                                                          | Changing the person's to-do list, where it lives, how devices and computers share it, its tags and Project links, starting a thread from a to-do, or the To-dos destination                                                                                                             |
| Server Projects            | [Server Projects](server-projects.md)                                                                       | Changing Code and Work Projects bound to a folder on a registered server, their SSH connection, or what a thread there runs                                                                                                                                                             |
| Terminal Browser grant     | [Terminal Browser grant](terminal-browser-grant.md)                                                         | Changing how a CLI typed into a Code thread terminal reaches that thread's Browser, or the grant's lifecycle and refusals                                                                                                                                                               |
| Tainted search queries     | [Search queries on a tainted thread](search-query-taint.md)                                                 | Changing which `web-search` queries the native harness refuses on a tainted thread                                                                                                                                                                                                      |
| Video generation           | [Video generation](video-generation.md)                                                                     | Changing the video provider seam or its drivers, the video card and its price, video limits and spend, clip storage and viewing, or interrupted video jobs                                                                                                                              |
| Web search backends        | [Web search backends and data policy](web-search-backends.md)                                               | Changing where `web-search` sends a query, the backend list, the data policy, fallback, or how a provider's own search sits beside the policy                                                                                                                                           |
| Octant instructions        | [Octant instructions](octant-instructions.md)                                                               | Changing the instructions a person writes for Octant itself, Project instructions, the coordinator orchestration text, or how they reach a turn beside a provider's own files                                                                                                           |
| Language services          | [Language services](language-services.md)                                                                   | Changing Code editor diagnostics or definitions, language-server or debug-adapter processes, their confinement, or their activation                                                                                                                                                     |
| Model benchmarks           | [Model benchmarks](model-benchmarks.md)                                                                     | Changing the prompt digest and Same prompt comparison in Diagnostics, benchmark suites, runs, scoring, or the Benchmarks pages                                                                                                                                                          |
| Mobile maturity            | [Mobile maturity](mobile-maturity.md)                                                                       | Changing Android builds, phone push notifications, phone capture or voice input, or public mobile store distribution                                                                                                                                                                    |
| Coordinator threads        | [Coordinator threads](coordinator-threads.md)                                                               | Changing coordinator threads, the worker threads they start, the start setting, state notices, or how worker requests reach the coordinator                                                                                                                                             |
| Agent access               | [Agent access from other machines](agent-access.md)                                                         | Changing how an agent on another machine reaches Octant: agent grants, agent keys, the agent-access listener surface, or its MCP endpoint                                                                                                                                               |
| Hub and spokes             | [Hub and spokes](hub-and-spokes.md)                                                                         | Changing how hosts enroll with a hub, hub or peer grants, spoke-to-spoke delegation, or the hub's wake and push services                                                                                                                                                                |
| Octant Nightly             | [Octant Nightly](nightly-app.md)                                                                            | Changing the Nightly app's identity, which builds ship as it, or what it shares with Octant                                                                                                                                                                                             |
| Agent tools                | [Agent tools](agent-tools.md)                                                                               | Looking up which tools Octant gives an agent, where each is offered, and how its authority works; each rule stays in its owning specification                                                                                                                                           |
| Host names                 | [Host reads and commands](host-reads-and-commands.md)                                                       | Looking up or renaming a route, server command, or wire value a workspace surface uses                                                                                                                                                                                                  |
| Threat models              | [Security threat models](../security/security-architecture-threat-model.md)                                 | Checking the threats, controls, and residual risks behind a security rule; the rule itself stays in its owning specification                                                                                                                                                            |
| Mobile release runbooks    | [Internal TestFlight](../mobile-testflight.md) and [Android internal builds](../mobile-android-internal.md) | Running or changing an internal phone build; the rules are in Mobile maturity                                                                                                                                                                                                           |
| Direction                  | [Roadmap](../roadmap.md)                                                                                    | Checking which horizon an item sits in; it records direction, not rules                                                                                                                                                                                                                 |
| History                    | `docs/legacy/README.md`                                                                                     | Reading how an earlier choice was reached; nothing there has authority or is cited by current documents                                                                                                                                                                                 |

Architecture owns system and authority boundaries; each architecture topic
specification above owns the implementation detail of one area and links back to
the architecture section that states its boundary. Workspace owns navigation and
interaction behavior. DESIGN.md owns the foundations, the shared component specifications, and the patterns several screens share; what one screen shows lives in that screen's topic file.
A summary elsewhere links to that owner; it does not establish a competing rule.
The start-screen, Canvas-visuals, and provider-settings topics hold the detail
of one area so their owner can state its rules briefly. Host reads and commands
is a lookup of route, command, and wire names, not a behavior owner. Decisions
and requirements lists each decision once and links to its owner; where the
owner states more detail, the owner's detail applies. User guides describe
available behavior, while Linear tracks delivery progress.

## Architecture topics

| Area                       | Owner                                                        | Read when changing                                                                                        |
| -------------------------- | ------------------------------------------------------------ | --------------------------------------------------------------------------------------------------------- |
| Desktop and host lifecycle | [Desktop and host lifecycle](host-lifecycle.md)              | Native ownership, host startup and recovery, resource limits, keep-awake, quit, and update drain          |
| Host protocol              | [Host protocol](host-protocol.md)                            | Host traffic, strict request and tolerant response decoding, and questionnaire contracts                  |
| Thread lifecycle           | [Thread lifecycle and mode authority](thread-lifecycle.md)   | Chat, Work, and Code authority, Project binding, promotion, rewind, finish receipts, and Done             |
| Memory                     | [Project and person memory](memory.md)                       | Provider-owned, Project, and person memory, provenance, controls, and sync                                |
| Checkouts and worktrees    | [Code checkouts and worktrees](code-worktrees.md)            | Checkout binding, managed worktree lifecycle, Git checkpoints, file hunks, and Project commands and hooks |
| Managed agent runs         | [Managed agent runs](agent-runs.md)                          | Child admission and lifecycle, authority, provider-owned observations, and results                        |
| Git and pull requests      | [Pull requests and forge actions](pull-requests.md)          | Git changes, forge actions, watch, merge, review, and review guides                                       |
| Routines                   | [Routines and scheduled starts](routines.md)                 | Routine configuration, schedules, triggers, and agent wake-ups                                            |
| Thread messaging           | [Thread messaging and sibling reads](thread-messaging.md)    | Mentions, Side Chat reads, messages, and sibling-thread observations                                      |
| Journal and replay         | [Journal, projections, and replay](journal-and-replay.md)    | Storage, migrations, projections, diagnostics, replay, and restart recovery                               |
| Thread data                | [Thread data lifecycle](thread-data.md)                      | Taint, tool records, data retention, exports, drafts, and accepted messages                               |
| Provider registry          | [Provider registry and account policy](provider-registry.md) | Provider discovery, probes, catalog, accounts, sign-in, and Project policy                                |
| Provider sessions          | [Provider sessions and continuation](provider-sessions.md)   | Continuation and handoff, compaction, held context, stop reasons, and usage-limit recovery                |
| Provider usage             | [Provider context and usage accounting](provider-usage.md)   | Context attribution, capacity, usage, turn metrics, and spend ceilings                                    |
| Provider capabilities      | [Provider capabilities](provider-capabilities.md)            | First-class providers, capability matrix, and ACP client effects                                          |
| Native harness             | [Octant Harness and CLI](native-harness.md)                  | Harness loop, endpoint and tool admission, session control, CLI, and parity                               |
| Network egress             | [Network egress](network-egress.md)                          | Host mediation of harness command and provider runtime network access                                     |
| Extension activation       | [Extensions and skills](extensions.md)                       | Package and skill discovery, installation, trust, activation, and execution                               |
| Connectors                 | [Connectors and MCP](connectors.md)                          | Library and catalog, MCP sessions and approvals, connector consent, and sign-in                           |
| Plugin boundaries          | [Plugin boundaries and extraction](plugin-boundaries.md)     | Public contribution seams, bundled switches, and remaining extraction                                     |
| Computer use               | [Computer use](computer-use.md)                              | Tool admission, disposable desktops, Computer permissions, and screen input                               |
| Approvals                  | [Guardrail levels, Strict, and approvals](approvals.md)      | Local window authority, guardrail levels, Strict, approvals, pending requests, and turn decisions         |
| Process confinement        | [Provider process confinement](provider-confinement.md)      | Provider launch policy, native sandboxes, the confinement matrix, and exceptions                          |
| Remote client authority    | [Remote client authority](remote-client-authority.md)        | Paired-device grants, client route reach, TLS and identity, device status, and revocation                 |
| Remote service access      | [Remote server access](remote-server-access.md)              | Running services, proxy sessions and grants, and port forwards                                            |
| Credentials                | [Credential broker and secrets](credentials.md)              | Credential references, one-use cards, thread secrets, and linked secret stores                            |
| Secret guard               | [Secret guard and redaction](secret-guard.md)                | Protected files, redaction, and coverage by runtime and posture                                           |
| Octant Shield              | [Octant Shield](shield.md)                                   | Watcher, Judge, safe networks, SSH access, and evaluation                                                 |
| Release engineering        | [Release engineering](release-engineering.md)                | Release artifacts, signing, feed publication, and updates                                                 |
| Windows platform           | [Windows desktop and CLI](windows-platform.md)               | Windows sequence, QA packaging, installer, CLI, and native prerequisites                                  |
| Windows confinement        | [Windows provider confinement](windows-confinement.md)       | Windows provider postures, confinement design, and Strict                                                 |

## Changing the design

1. Read the decision's entry in [Decisions and requirements](decisions.md), its
   owner, and the touched implementation. Identify the requested outcome,
   existing constraints, and observable acceptance criteria.
2. Apply the maintainer's request. A clear request to change the design authorizes
   its corresponding specification update. Resolve routine implementation choices
   within the approved scope.
3. Edit the owning specification in place in the same PR as the implementation.
   Before implementation starts, draft and discuss the proposed rule in the
   Linear issue that owns the outcome; do not open a spec-only PR.
   State the effective rule and the reason for a consequential tradeoff. Update
   conflicting summaries or replace them with links to the owner.
4. Update the decision's entry in Decisions and requirements in that same PR:
   add an entry for a new decision, change the rule or requirements for a changed
   one, move its status when a slice lands, and remove an entry the change
   retires.
5. Update affected user-guide pages in a companion PR in
   [octant-site](https://github.com/Ogard-Labs/octant-site/tree/main/docs). Link
   both PRs in their descriptions, or explain why a guide update is unnecessary.
6. Verify the changed behavior with focused tests, boundary checks, or rendered
   inspection as appropriate. Cite the evidence and any remaining gaps in the PR.

Ask about a consequential ambiguity or an action outside the authorized scope.
A documentation change cannot itself authorize new credential access, weaken
confinement, expand release scope, or grant merge or deployment permission.
Preserve those boundaries unless the maintainer explicitly authorizes a change.

Examples:

- Changing the default interface face updates DESIGN.md, its entry in
  Decisions and requirements, preference behavior, and relevant tests together.
- Changing where files open updates Workspace, its entry, and the
  opening/navigation tests.
- Changing a credential boundary requires explicit scope, an updated architecture
  rule, and permission-negative verification. Its reasons and rejected
  alternatives go in a short rationale beside that rule, not in a new record.

## Writing a topic specification

Create a topic file only when an existing owner is too broad to explain the
behavior clearly. Organize it by the questions a contributor needs answered:

- **Current behavior or approved design:** what the user or caller can rely on.
- **Constraints:** authority, persistence, lifecycle, and accessibility boundaries.
- **Rationale:** reasons and tradeoffs that are not obvious from the rule.
- **Verification:** relevant behavior tests, source entry points, and manual checks.

Add a row for it to the table above and entries for its decisions to Decisions
and requirements.

Approved design and implementation coverage are separate facts. Label an
approved but unfinished design explicitly ("allowed; not built yet", "designed,
not built"), state what is missing, and track its execution in Linear. New
unapproved ideas stay in planning until the maintainer chooses them; they do not
become constraints on unrelated work.

Git and the PR preserve routine change history. Do not write decision records:
the former archive is in `docs/legacy/decisions/`, closed, and has no authority.
When a durable tradeoff needs its alternatives or measurements preserved
(journal authority, plugin trust, a measured confinement grant, update signing),
write a short **Rationale** paragraph beside the rule in its owning
specification. `bun run decisions:check` refuses a new record, a current
document that cites the archive, and a register whose entries and Summary
disagree: every entry has exactly one `Status:` line beginning `Built.`,
`Partly built.` or `Designed, not built.`, each Summary row's counts equal the
entries under its heading, the total row equals their sums, and each row links
to an existing area heading.

Keep Decisions and requirements a register:

- An entry is the rule, its status, and its link to the owner. It is not a
  build log: what landed when stays in Git and the pull request.
- Measurements and pixel values live in the owning specification, not in the
  register.
- A requirement marked "Here only" is moved into its owner the next time that
  owner is edited.

## Missing rules

When a task exposes a rule missing from a current specification, inspect the
relevant code and tests. Preserve authority and data-integrity constraints,
resolve the rule under the current request, and add it to the owner and to
Decisions and requirements in that same change. Escalate only a consequential
choice the evidence and request do not settle.

## Verification and completion

A design change is ready for review when the current specification and its entry
in Decisions and requirements state the resulting behavior, the implementation
and useful verification agree, conflicting summaries are reconciled, and the PR
records any missing evidence. Documentation hygiene checks establish valid
references and preserved history; they do not prove that code follows the
design. No new test is required for prose alone.

Use the [verification and stopping policy](../../AGENTS.md#testing-and-verification)
to bound checks and the [issue closeout policy](../../AGENTS.md#issue-closeout) to
finish delivery. Once the applicable evidence is sufficient, the next action is
delivery or closeout rather than additional tests without a named gap.

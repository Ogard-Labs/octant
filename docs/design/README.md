# Current design

[Architecture](../architecture.md) owns system boundaries, product principles,
hard lines, what is built today, and major product and architecture decisions.
Each topic specification indexed below owns the implementation detail of one
area and links back to the architecture section that states its boundary.
Planned, unfinished, and unstarted work is tracked in Linear rather than in a
separate decisions register. The precedence and authorization rules for
contributors live in [AGENTS.md](../../AGENTS.md#mission-and-precedence);
product rules live in the specifications below.

Workspace owns navigation and interaction behavior. `DESIGN.md` owns the
foundations, the shared component specifications, and the patterns several
screens share; what one screen shows lives in that screen's topic file. A
summary elsewhere links to that owner; it does not establish a competing rule.
Host reads and commands is a lookup of route, command, and wire names, not a
behavior owner. User guides describe available behavior, while Linear tracks
delivery progress.

## Specification index

### Core architecture and governance

| Area                     | Owner                                                         | Read when changing                                                                                         |
| ------------------------ | ------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------- |
| System architecture      | [Architecture](../architecture.md)                            | Checking what is built and why, system boundaries, product principles, hard lines, and release scope       |
| Direction                | [Roadmap](../roadmap.md)                                      | Checking current direction, planned tracks in Linear, and explicit non-goals; records direction, not rules |
| Documentation deployment | [User guide ownership and publication](../docs-deployment.md) | Building or deploying user documentation on the maintainer-owned VPS                                       |
| History                  | [Legacy archive](../legacy/README.md)                         | Reading how an earlier choice was reached; nothing there has authority or is cited by current docs         |

### Visual system, shell, and workspace UI

| Area                      | Owner                                                                 | Read when changing                                                                                                                                                                                                                                                                      |
| ------------------------- | --------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Visual design             | [Design system](../../DESIGN.md)                                      | Changing a foundation (type, colour, spacing, radii, heights, icons, depth and material, motion, focus, accessibility), a shared component adapter's specification, or a pattern several screens share (menus, tile bar, Settings layout, composer row, dialogs, notices, empty states) |
| Design tokens             | [Design tokens and the app feel](design-tokens.md)                    | Reusing the design system in a website or another app: the generated tokens, loading them, using them by role, the app-feel rules, and the minimum recipes                                                                                                                              |
| Application ground        | [Application ground](application-ground.md)                           | Changing the background picture or drawn field behind the start screens or every page, its print effects and motion, or the reading veil over it                                                                                                                                        |
| Decisions                 | [Decisions](decision-inbox.md)                                        | The window and thread queues, suggestions, reminders and source navigation                                                                                                                                                                                                              |
| Workspace behavior        | [Workspace](workspace.md)                                             | Changing navigation, Projects, panes, content tabs, file editing, Active work, boards, hooks, or workspace lifecycle                                                                                                                                                                    |
| Workspace presentation    | [Workspace presentation](workspace-presentation.md)                   | Changing the shell grid, thread header, content tabs, sidebar, icon rail, right dock, bottom panel, side panel tabs, Environment, Browser toolbar, Board, Zen, Review, What's new, guided tour, keybindings, terminal actions, scrollbars, or quitting                                  |
| Workspace tool lifecycles | [Workspace tool lifecycles](workspace-tool-lifecycles.md)             | Changing dock/panel tool lifecycles: Code Review hunk selection, Browser, Terminals, Tests, Debugger, Environment, Routines, or Subagents                                                                                                                                               |
| Panes of several Projects | [Threads from several Projects in one window](mixed-project-panes.md) | Changing how a pane keeps its own Project's authority, what a window with several Projects reaches, or how mixed layouts stow and restore                                                                                                                                               |
| Start screen              | [Start screen](start-screen.md)                                       | Changing New thread, Home, its order or its widgets; the rule set is in Workspace                                                                                                                                                                                                       |
| Thread view               | [Thread view](thread-view.md)                                         | Changing the turn header, transcript, Reply detail, subagent and follow-up cards, turn figures, plan meters, the model picker, the context meter, plans, the message queue, or inline credential and approval requests                                                                  |
| Settings                  | [Settings](settings.md)                                               | Changing the Settings page, its groups and pages, search, Providers & Models rows, Permissions pages, Password manager, Save diagnostics, or Usage                                                                                                                                      |
| To-dos                    | [To-dos](todos.md)                                                    | Changing the person's to-do list, where it lives, how devices and computers share it, its tags and Project links, starting a thread from a to-do, or the Notebook destination                                                                                                           |
| Host names                | [Host reads and commands](host-reads-and-commands.md)                 | Looking up or adding a route, server command, or wire value a workspace surface uses                                                                                                                                                                                                    |

### Threads, Projects, and orchestration

| Area                    | Owner                                                      | Read when changing                                                                                                                                             |
| ----------------------- | ---------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Thread lifecycle        | [Thread lifecycle and binding checks](thread-lifecycle.md) | Shared thread model, Project and folder permissions, checkout authority, promotion, rewind, thread states, and finish receipts                                 |
| Checkouts and worktrees | [Code checkouts and worktrees](code-worktrees.md)          | Checkout binding, managed worktree lifecycle, Git checkpoints, file hunks, and Project commands and hooks                                                      |
| Git and pull requests   | [Pull requests and forge actions](pull-requests.md)        | Git changes, forge actions, watch, merge, review, and review guides                                                                                            |
| Language services       | [Language services](language-services.md)                  | Code editor diagnostics, definitions, references, language-server processes, their confinement, or their activation                                            |
| Code debugger           | [Code debugger](debugger.md)                               | Debug-adapter packages, launch configuration confirmation, confined DAP sessions, child-process debugging, Run and debug panel, or `octant_debug`              |
| Server Projects         | [Server Projects](server-projects.md)                      | Code and Work Projects bound to a folder on a registered server, their SSH connection, or what a thread there runs                                             |
| Managed agent runs      | [Managed agent runs](agent-runs.md)                        | Child admission and lifecycle, authority, provider-owned observations, and results                                                                             |
| Coordinator threads     | [Coordinator threads](coordinator-threads.md)              | Coordinator threads, the worker threads they start, the start setting, state notices, or how worker requests reach the coordinator                             |
| Workflows               | [Workflows](workflows.md)                                  | The host-run script engine: runs and their journal, launch claims and the fence, launch evidence, recovery, pauses and commands, cancel, the worker, or replay |
| Review flows            | [Review flows](review-flows.md)                            | A change's stages and their model roles, where roles and flows apply, which models run a helper, a coordinator's or a thread's own model choices               |
| Thread messaging        | [Thread messaging and sibling reads](thread-messaging.md)  | Mentions, Side Chat reads, messages, and sibling-thread observations                                                                                           |
| Routines                | [Routines and scheduled starts](routines.md)               | Routine configuration, schedules, triggers, and agent wake-ups                                                                                                 |
| Bots                    | [Bots](bots.md)                                            | Bots, Navigator as the lead bot, the bot rail and list, bot routines, bot desktops, or the logins a bot may use                                                |

### Data, memory, Canvas, and sync

| Area                     | Owner                                                        | Read when changing                                                                                                                |
| ------------------------ | ------------------------------------------------------------ | --------------------------------------------------------------------------------------------------------------------------------- |
| Journal and replay       | [Journal, projections, and replay](journal-and-replay.md)    | Storage, migrations, projections, diagnostics, replay, and restart recovery                                                       |
| Thread data              | [Thread data lifecycle](thread-data.md)                      | Taint, tool records, data retention, exports, drafts, and accepted messages                                                       |
| Memory                   | [Project and person memory](memory.md)                       | Provider-owned, Project, and person memory, provenance, controls, and sync                                                        |
| Canvas                   | [Canvas](canvas.md)                                          | Canvas tool, recipes, preview, block catalogue, boards, comments, the `design` block, or the artifact library and its tags        |
| Canvas visuals           | [Canvas visuals](canvas-visuals.md)                          | Canvas charts, tables, metric blocks, mockups, designs, or the design frame kit                                                   |
| Artifact enhancements    | [Artifact enhancements](artifact-enhancements.md)            | The direction: its principles, its decisions, what was rejected, and the open questions; Canvas owns what is built                |
| Design systems           | [Project design systems](design-systems.md)                  | How a Project's `DESIGN.md` is read, listed, edited, created, given to turns, or lent to Canvas                                   |
| Canvas public links      | [Canvas public links](canvas-public-links.md)                | Public share links, their approval card, payload, terms, host records, or the share service                                       |
| Artifact replica sync    | [Artifact replica sync](artifact-replica-sync.md)            | Replica entries, stores, membership, publish, pull, restore, the synced library, or store selection                               |
| Artifact format          | [Artifact format](artifact-format.md)                        | The bytes of a bundle or a replica entry, canonical text, store keys and requests, the member listing, or the vectors             |
| Connect artifact library | [Connect artifact library](connect-artifact-library.md)      | The locked library on Octant Connect: its keys, rows of files, the pictures and videos in artifacts, recovery, or deletion        |
| Connect shared artifacts | [Connect shared artifacts](connect-shared-artifacts.md)      | Sharing an artifact with another person on the same Octant Connect: invitations, rights, the book of a share, or Shared with me   |
| Connect allowances       | [Connect allowances](connect-allowances.md)                  | How much room, how many people and links an account has, what happens when it is full, or what takes room                         |
| Connect terms and data   | [Connect terms and personal data](connect-terms-and-data.md) | The terms a service asks people to accept, the copy of what it keeps about somebody, deleting an account, or accounts nobody uses |

### Providers, harness, and models

| Area                  | Owner                                                           | Read when changing                                                                                                                                                               |
| --------------------- | --------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Provider registry     | [Provider registry and account policy](provider-registry.md)    | Provider discovery, probes, catalog, accounts, sign-in, and Project policy                                                                                                       |
| Provider capabilities | [Provider capabilities](provider-capabilities.md)               | First-class providers, capability matrix, and ACP client effects                                                                                                                 |
| Provider runtimes     | [Provider runtimes](provider-runtimes.md)                       | Shared provider runtime rules, OpenCode, Pi, Mistral Vibe, the local-server adapter, sign-in dialects, channel switches, or cloud jobs                                           |
| Claude Code runtime   | [Claude Code runtime](runtime-claude.md)                        | Claude Code model overrides, permission modes, loop detection, built-in tools, native plan capture, background commands, workflows, fork/rewind, external sessions, or Code Mode |
| Codex runtime         | [Codex runtime](runtime-codex.md)                               | Codex native sandbox and approval mapping, app-server protocol routes, Project configuration, skills/plugin mentions, or review                                                  |
| ACP agent runtimes    | [ACP agent runtimes](runtime-acp.md)                            | Shared ACP stack, managed-home and session persistence, usage accounting, registry coverage, Google Antigravity profile, user-added ACP agents, or profile probes                |
| Provider sessions     | [Provider sessions and continuation](provider-sessions.md)      | Continuation and handoff, compaction, held context, stop reasons, and usage-limit recovery                                                                                       |
| Provider usage        | [Provider context and usage accounting](provider-usage.md)      | Context attribution, capacity, usage, turn metrics, and spend ceilings                                                                                                           |
| Automatic compaction  | [Automatic compaction](automatic-compaction.md)                 | When Octant compacts a thread by itself, the compaction rules in Settings, or the handover summary a rule writes                                                                 |
| Provider settings     | [Providers and model endpoints](model-endpoints.md)             | Provider catalog, Octant Harness's page, its endpoints, models, prices, tools and limits, Add endpoint, or Model roles                                                           |
| Native harness        | [Octant Harness and CLI](native-harness.md)                     | Octant Harness's switch, limits, blocked tools and repository files, its loop, endpoint and tool admission, session control, CLI, and parity                                     |
| Enterprise identity   | [Enterprise provider identity](enterprise-provider-identity.md) | Directory sign-in or cloud-IAM signing for a model endpoint, its broker operations, binding, or threat controls                                                                  |
| Octant instructions   | [Octant instructions](octant-instructions.md)                   | Instructions a person writes for Octant itself, Project instructions, coordinator orchestration text, or how they reach a turn                                                   |

### App-managed tools, Browser, media, and devices

| Area                   | Owner                                                         | Read when changing                                                                                                                                                    |
| ---------------------- | ------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Agent tools            | [Agent tools](agent-tools.md)                                 | Looking up which tools Octant gives an agent, where each is offered, and how its authority works; each rule stays in its owning specification                         |
| Browser for agents     | [Browser for agents](browser-agent-tool.md)                   | Agent Browser operations, results, snapshot and refs, waits, steps, flows, uploads and downloads, device emulation, sign-in handoff, take over, diagnostics, or pages |
| Browser captures       | [Browser captures](browser-captures.md)                       | Which Browser screenshots and recordings a thread keeps, retention, capture routes, captures strip, step record, element picker, or Browser proof on pull requests    |
| Browser profiles       | [Browser profiles and extensions](browser-profiles.md)        | Where Browser pages keep sign-ins, profile approvals, cookie import, or browser extension install, import, and enablement                                             |
| Terminal Browser grant | [Terminal Browser grant](terminal-browser-grant.md)           | How a CLI typed into a Code thread terminal reaches that thread's Browser, or the grant's lifecycle and refusals                                                      |
| Computer use           | [Computer use](computer-use.md)                               | Tool admission, disposable desktops, Computer permissions, and screen input                                                                                           |
| Disposable desktops    | [Disposable desktops](disposable-desktops.md)                 | Thread-leased Linux desktops, host-local and E2B providers, lease settings, recipes and keys, teardown, artifact transfer, or the Desktop pane                        |
| Cua Spaces desktops    | [Cua Spaces desktop provider](disposable-desktops-cua.md)     | `DesktopDaemonPort`, Cua Spaces local/other-computer/cloud placements, monthly spend cap (C5), QEMU isolation (C7), or route verification                             |
| Device workbench       | [Device workbench](device-workbench.md)                       | Simulator or emulator panes, capture, input delivery, keyboard layouts, or managed device tools                                                                       |
| Web search backends    | [Web search backends and data policy](web-search-backends.md) | Where `web-search` sends a query, the backend list, the data policy, fallback, or how a provider's own search sits beside the policy                                  |
| Tainted search queries | [Search queries on a tainted thread](search-query-taint.md)   | Which `web-search` queries the native harness refuses on a tainted thread                                                                                             |
| Video generation       | [Video generation](video-generation.md)                       | Video provider seam or its drivers, the video card and its price, video limits and spend, clip storage and viewing, or interrupted video jobs                         |

### Extensions, connectors, and plugin seams

| Area                 | Owner                                                    | Read when changing                                                              |
| -------------------- | -------------------------------------------------------- | ------------------------------------------------------------------------------- |
| Extension activation | [Extensions and skills](extensions.md)                   | Skill folders, Code packages, activation, confinement and historical replay     |
| Connectors           | [Connectors and MCP](connectors.md)                      | Library and catalog, MCP sessions and approvals, connector consent, and sign-in |
| Plugin boundaries    | [Plugin boundaries and extraction](plugin-boundaries.md) | Bundled features, their switches and host-owned capabilities                    |

### Security, confinement, credentials, and threat models

| Area                | Owner                                                                       | Read when changing                                                                                                           |
| ------------------- | --------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------- |
| Approvals           | [Guardrail levels, Strict, and approvals](approvals.md)                     | Local window authority, guardrail levels, Strict, approvals, pending requests, and turn decisions                            |
| Process confinement | [Provider process confinement](provider-confinement.md)                     | Provider launch policy, native sandboxes, the confinement matrix, and exceptions                                             |
| Windows confinement | [Windows provider confinement](windows-confinement.md)                      | Windows provider postures, confinement design, and Strict                                                                    |
| Network egress      | [Network egress](network-egress.md)                                         | Host mediation of harness command and provider runtime network access                                                        |
| Credentials         | [Credential broker and secrets](credentials.md)                             | Credential references, one-use cards, thread secrets, and linked secret stores                                               |
| Secret guard        | [Secret guard and redaction](secret-guard.md)                               | Protected files, redaction, and coverage by runtime and posture                                                              |
| Octant Shield       | [Octant Shield](shield.md)                                                  | Watcher, Judge, safe networks, SSH access, and evaluation                                                                    |
| Threat models       | [Security threat models](../security/security-architecture-threat-model.md) | Checking the threats, controls, and residual risks behind a security rule; the rule itself stays in its owning specification |

### Host lifecycle, multi-host, mobile, and release

| Area                       | Owner                                                                                                       | Read when changing                                                                                    |
| -------------------------- | ----------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------- |
| Desktop and host lifecycle | [Desktop and host lifecycle](host-lifecycle.md)                                                             | Native ownership, host startup and recovery, resource limits, keep-awake, quit, and update drain      |
| Host protocol              | [Host protocol](host-protocol.md)                                                                           | Host traffic, strict request and tolerant response decoding, and questionnaire contracts              |
| Remote client authority    | [Remote client authority](remote-client-authority.md)                                                       | Paired-device grants, client route reach, TLS and identity, device status, and revocation             |
| Remote service access      | [Remote server access](remote-server-access.md)                                                             | Running services, proxy sessions and grants, and port forwards                                        |
| Linked computers           | [Linked computers](hub-and-spokes.md)                                                                       | Links between computers, moving threads, the public entrance, or wake and push services               |
| Octant Connect             | [Octant Connect](octant-connect.md)                                                                         | Sign-in, the list of computers, the relay, settings sync, phone notifications, or its deployment      |
| Agent access               | [Agent access from other machines](agent-access.md)                                                         | How an agent on another machine reaches Octant: agent grants, keys, listener surface, or MCP endpoint |
| Mobile maturity            | [Mobile maturity](mobile-maturity.md)                                                                       | Android builds, phone push notifications, phone capture or voice input, or public store distribution  |
| Release engineering        | [Release engineering](release-engineering.md)                                                               | Release artifacts, signing, feed publication, and updates                                             |
| Octant Nightly             | [Octant Nightly](nightly-app.md)                                                                            | The Nightly app's identity, which builds ship as it, or what it shares with Octant                    |
| Windows platform           | [Windows desktop and CLI](windows-platform.md)                                                              | Windows sequence, QA packaging, installer, CLI, and native prerequisites                              |
| Mobile release runbooks    | [Internal TestFlight](../mobile-testflight.md) and [Android internal builds](../mobile-android-internal.md) | Running or changing an internal phone build; the rules are in Mobile maturity                         |

## Changing the design

1. Read the relevant section of [Architecture](../architecture.md), the owning
   topic specification, and the touched implementation. Identify the requested
   outcome, existing constraints, and observable acceptance criteria.
2. Apply the maintainer's request. A clear request to change the design authorizes
   its corresponding specification update. Resolve routine implementation choices
   within the approved scope.
3. Edit the owning specification in place in the same PR as the implementation,
   and update [Architecture](../architecture.md) when a system boundary or
   major product decision changes. For a change of authority, data or lifecycle,
   draft the rule in the Linear issue before implementation starts. For a visual
   change, try it first ([Design rounds](../../CONTRIBUTING.md#design-rounds)),
   then write the outcome as the rule. A change of rules the maintainer asks for
   may be a pull request of its own. State the effective rule and the reason for a
   consequential tradeoff. Update conflicting summaries or replace them with
   links to the owner.
4. Update affected user-guide pages in a companion PR in
   [octant-site](https://github.com/Ogard-Labs/octant-site/tree/main/docs). Link
   both PRs in their descriptions, or explain why a guide update is unnecessary.
5. Verify the changed behavior with focused tests, boundary checks, or rendered
   inspection as appropriate. Cite the evidence and any remaining gaps in the PR.

Ask about a consequential ambiguity or an action outside the authorized scope.
A documentation change cannot itself authorize new credential access, weaken
confinement, expand release scope, or grant merge or deployment permission.
Preserve those boundaries unless the maintainer explicitly authorizes a change.

Examples:

- Changing the default interface face updates `DESIGN.md`, preference behavior,
  and relevant tests together.
- Changing where files open updates Workspace and the opening/navigation tests.
- Changing a credential boundary requires explicit scope, an updated architecture
  rule, and permission-negative verification. Its reasons and rejected
  alternatives go in a short rationale beside that rule, not in a new record.

## Writing a topic specification

Create a topic file only when an existing owner is too broad to explain the
behavior clearly. Organize it by the questions a contributor needs answered:

- **Rules:** what the user or caller can rely on: behavior, principles and floors.
- **Decided:** what the maintainer has chosen about the look, under that heading or
  dated in the text. Everyday work keeps the wish, and a design round may replace
  it ([What binds](../../DESIGN.md#what-binds)).
- **Today:** at most a short description of the current screen, which anyone may
  change with the screen.
- **Constraints:** authority, persistence, lifecycle, and accessibility boundaries.
- **Rationale:** reasons and tradeoffs that are not obvious from the rule.
- **Verification:** relevant behavior tests, source entry points, and manual checks.

Add a row for it to the appropriate domain table above.

Keep topic specifications to outcomes, invariants and short reasons. Leave out
pixel values, exact words and lists of what stands on a screen, unless the
maintainer decided that value, word or list. Track planned, unfinished, and
unstarted work in Linear rather than accumulating status checklists in prose. New
unapproved ideas stay in Linear planning until the maintainer chooses them; they
do not become constraints on unrelated work. A description of how a screen happens
to look today is no constraint either.

Git and the PR preserve routine change history. Do not write decision records (a
file's **Decided** list is part of its specification, not a record)
and do not recreate `docs/design/decisions.md`: the former archive in
`docs/legacy/decisions/` is closed and has no authority. When a durable
tradeoff needs its alternatives or measurements preserved (journal authority,
plugin trust, a measured confinement grant, update signing), write a short
**Rationale** paragraph beside the rule in its owning specification.
`bun run decisions:check` refuses a new record in `docs/legacy/decisions/`,
any active document that cites the archive, and recreating
`docs/design/decisions.md`.

## Missing rules

Most gaps are answered by [What binds](../architecture.md#what-binds) and the
settled patterns under it. When a task exposes a missing rule about authority, data
or safety that they do not answer, inspect the relevant code and tests, preserve
authority and data-integrity constraints, and record the rule in its owning
specification in that same change. A consequential one needs the maintainer's answer
first. A missing visual rule is not a gap: decide for the screen at hand, and write
nothing unless the maintainer decides it or three screens need the same answer.
Escalate only what stands under
[When to ask the maintainer](../architecture.md#when-to-ask-the-maintainer).

## Verification and completion

A design change is ready for review when the owning specification (and
[Architecture](../architecture.md) when a boundary changes) states the
resulting behavior, the implementation and useful verification agree,
conflicting summaries are reconciled, and the PR records any missing evidence.
Documentation hygiene checks establish valid references and preserved history;
they do not prove that code follows the design. No new test is required for
prose alone.

Use the [verification and stopping policy](../../AGENTS.md#testing-and-verification)
to bound checks and the [issue closeout policy](../../AGENTS.md#issue-closeout) to
finish delivery. Once the applicable evidence is sufficient, the next action is
delivery or closeout rather than additional tests without a named gap.

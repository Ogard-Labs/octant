# Octant architecture

Octant is a local-first desktop workspace for conversations, files and
software development across many AI providers. The first stable release target is Apple Silicon
macOS; Linux and Windows desktop are the same product, sequenced in the
[Current Release Boundary](#current-release-boundary).

This document is the authoritative specification of what Octant builds today,
its system and authority boundaries, and why each major architectural decision
was made. Topic specifications indexed in the
[design index](design/README.md) own implementation detail for each area;
[DESIGN.md](../DESIGN.md) owns the visual system and shared patterns. Edit the
owning specification in place when approved behavior changes, in the same pull
request as the implementation. Planned, unfinished, and unstarted work is
tracked in Linear rather than carried as open checklists here.

## Overview and principles

Octant is one Electron application that hosts an authoritative Bun HTTP and
SQLite server (`apps/server`), a shared React renderer (`apps/web`, used by
both desktop windows and paired browsers), an Expo companion phone app
(`apps/mobile`), and a headless CLI (`packages/cli`). Everything the person
cares about — Projects, threads, memory, event history, credential references,
layouts — stays on the host machine, apart from what the person chooses to
sync, move or share. Synced artifact versions are copied into a folder or bucket
the person owns. They may also be kept on an Octant Connect server the person
chooses, locked so that whoever runs it cannot read them (maintainer decision,
2026-12-27: [Connect artifact library](design/connect-artifact-library.md)). No
readable copy of an artifact, a thread or a Project goes into an Octant-operated
cloud, except a [link the person publishes](design/canvas-public-links.md). The
event journal never leaves the host. See [Persistence](#persistence).

### Product principles

Six principles are the yardstick for every product rule in the specifications
(maintainer decisions, 2026-10-31). A rule that protects none of them is a
default a person can change, not a law. Octant's purpose is a useful place to
run many agents — every provider in one place, plus app-managed tools the
providers' own apps lack — never a locked-down workspace stricter than the
native apps.

The same test holds for how the app looks. A rule about look, layout, order or
wording alone is today's choice and not a law, unless it protects what always
stays, a principle or a floor in [DESIGN.md](../DESIGN.md#what-binds). A better
design may replace it, shown before and after, and so may another framework or
library. This covers the look alone: what someone may do, what a person is told
before they allow something, keyboard focus, privacy, money, stored data, what is
fetched, and when something starts or stops keep their own rules, also where one
sentence holds both. When it is unclear whether a rule is about the look, it
stands.

1. **The person's ecosystem, the person's call.** Octant runs on their
   machine, with their accounts, folders, and tools. Their explicit choice
   beats Octant's caution.
2. **Privacy and no telemetry are not adjustable.** Nothing leaves the machine
   unless the person sent it or configured where it goes. No usage data
   without opt-in.
3. **Guardrails are on by default and can be lowered to Full access.**
   Protection against malicious tool calls and prompt injection stays strong
   out of the box. A person may relax it per Project, per thread, or globally;
   the choice is visible and journaled
   ([Guardrail levels](design/approvals.md#guardrail-levels-and-strict)). First
   run asks which mode new threads start in and pre-selects Auto, never Full
   access (maintainer decision, 2026-10-31). Full access means what it means in
   the providers' own apps: no sandbox and no prompts, with outside content
   recorded and every hard line holding.
4. **Providers run as themselves; Octant supplements them.** Tier-1 providers
   (Claude Code and Codex) get deep native integration for their workflows, tools, subagents, skills, hooks, and sandboxes inside
   Octant, with Octant adding its journal, views, approvals, and guardrails on
   top (maintainer decisions, 2026-11-14 and 2026-12-11). Octant's own agent,
   Octant Harness, is experimental and off until a person turns it on. OpenCode, Pi and ACP
   agents use the shared provider contracts with native setup enabled.
   Mistral Vibe adds release-gated operations on the same bridge
   ([Driver policy, catalog, and accounts](design/provider-registry.md#driver-policy-catalog-and-accounts)).
   Upstream SDK and protocol ceilings are documented plainly as upstream limits.
5. **Honesty never softens.** Octant always says what a provider or tool can
   and cannot do, fails closed on unsupported capabilities, and records what
   happened.
6. **Never stricter than the native app.** Anything a person can allow in a
   Tier-1 provider's own app, they can allow in Octant, with the same or fewer
   steps. Octant holds back what a native app would allow only for the hard
   lines below, the first-run rule that a new thread never starts at Full
   access (principle 3), protected provider-account credentials
   ([Security and authority](#security-and-authority)), and a thread without a
   folder, which has no shell. _Rationale (compared 2026-10-31):_
   Claude Code and Codex both offer bypass/full-access modes, automatic
   approval reviewers, and native subagents; making Octant stricter than the
   tools it hosts removes the reason to run them here, while Octant still keeps
   its privacy and zero-telemetry boundary.

### Hard lines

**Hard lines.** No setting, guardrail level, or reviewer turns these off:

- No telemetry, no usage data, and no cloud account that Octant needs; nothing
  leaves unless the person sent it or chose where it goes.
- Octant stores no forge token for Git or pull request work, never journals a
  secret value, and redacts secrets from logs, the journal, and exports.
  Credentials reach a provider only through the credential broker; Octant never
  injects ambient keys.
- Updates are signed and verified; anything unverifiable is refused.
- Authority is checked on the host before any side effect; a phone or web
  client never exceeds what the person allowed on the host.
- Providers report capabilities honestly and fail closed.
- The journal records every lowered guardrail, every merge, and every
  force-push, with who allowed it.
- An agent never force-pushes on its own initiative: only when the person asked
  for it, or under a standing setting the person turned on.
- An agent settles a thread only under the checks a person's own Settle passes,
  and a spend ceiling the person set holds at every level.
- Plan access is read-only. That is the definition of Plan, not a guardrail: in
  Plan an agent may look and propose, and changes nothing in the workspace (the
  checkout or the folder thread's folder), on the host, or in the outside world.
  Looking includes the page already open in the thread's own Browser
  ([Browser in Plan](design/browser-agent-tool.md#plan-access)), and proposing
  includes offers the person confirms (a side task, a routine) and a Tier-1
  provider's own plan hand-over: Claude Code's `ExitPlanMode` and Codex's
  proposed plan become the reply under a **Proposed plan** heading, and the
  call that would end Claude Code's plan mode is refused so only the person
  moves the thread out of Plan
  ([Native plan capture](design/runtime-claude.md#native-plan-capture)). The
  one thing Plan writes is the thread's own Canvas documents (`octant_canvas`
  `create` and `revise`), because a Canvas changes only the thread's own
  document, never the checkout, the host, or the outside world; publishing,
  sharing, the artifact mirror, and replica sync of a Plan thread's Canvas stay
  refused ([Canvas](design/canvas.md)). The person may save a copy of it to a
  folder of their own; the agent may not. The host does not allow that copy yet.

The lines on the cloud, forge tokens and settling, and the person's own copy of
a Plan thread's Canvas, have had these words since 2027-01-01 (maintainer
decision). _Rationale:_ the public Octant Connect, connectors that keep their own
GitHub sign-in, and agents that settle threads were decided after the earlier
words, which no longer said what Octant does.

Every other product rule that limits what a person or an agent may do is a
default: on out of the box, lowerable by the person, and journaled when
lowered.

### What binds

The first line here that answers a question settles it. It covers what Octant
does, allows, asks, stores and sends. [DESIGN.md](../DESIGN.md#what-binds) has its
own order for the look.

1. **A hard line.** The list above is the whole list, whatever another page calls
   a hard line. Only the maintainer changes its words.
2. **A dated maintainer decision.** Where two cover the same point the newer one
   stands, and the change that notices it corrects the older text.
3. **A principle** above.
4. **A rule with its reason beside it,** while the reason holds.
5. **A settled pattern** below.
6. **Everything else describes today,** and a change corrects it. A rule that
   refuses, asks or protects is never only a description: it stands until a change
   says why it goes.

A section marked as a proposal settles nothing until the maintainer approves it.
Where a page and the code disagree, this order says which one is wrong. A rule
about permission, privacy, money or stored data is never loosened to match the code.

### Settled patterns

Most choices in a new feature have been made before. These are the usual answers.
Follow them without asking. They undo nothing that is decided: a page that differs,
with a date or a reason, wins. An older difference that has neither stays until a
change gives it a reason or removes it. A new one needs its reason from the start.

**Who decides**

- **A device the person paired at Full is the person.** It does what a window on
  the host does, and the journal names it. What stays at the computer stands under
  [What stays on the host](design/remote-client-authority.md#remote-client-authority-and-pairing)
  or on its own page. A device at a lower level, an agent, a routine and another
  computer get only what the person gave them.
- **Only the person sets** levels, roles, limits, grants and standing permissions.
  Each change is journaled. The host reads a standing permission again at each act, and
  never takes it from the caller. A running turn may keep the level it started with.
- **Work an agent starts runs at its own level or lower.** More takes the person,
  on a card or in the limits they set
  ([Coordinator threads](design/coordinator-threads.md)). A message to a thread that
  exists is no new work: that thread keeps its own level, and only Strict asks
  ([Thread messaging](design/thread-messaging.md#agent-to-agent-messaging-and-sibling-reads)).
- **The nearest choice wins:** the thread, then its Project, then Settings, then
  what Octant ships with. Where nothing is set, the next one out counts. A cap or a
  ban holds everything under it
  ([A Project's highest level](design/approvals.md#a-projects-highest-level)).
- **What the person named is never swapped.** A model, an account or a service that
  cannot be used waits or is refused, with the reason. Octant moves on only along a
  list the person set, or to an account they named for that thread, and says so
  ([Accounts](design/provider-registry.md#driver-policy-catalog-and-accounts)).

**Asking**

- **Outside Strict, Octant's own tools do their work without a card.** Commands
  follow the thread's level, and the provider's sandbox and modes decide the rest.
  Under Strict, below Full access, they ask. Plan refuses what changes something.
  A tool that asks anyway says so on its page
  ([Approval policies](design/approvals.md#approval-policies)).
- **An ask waits.** It ends when someone answers or the work it belongs to ends, never
  because time passed. Outside Strict, a new ask does not end because others wait
  either. Only a live secret, a sign-in or the host's own authority sets a time.
- **An answer covers what the card showed,** and the card says how far it reaches. An
  answer kept for a Project can be seen and taken back. If what was shown has
  changed, Octant asks again. An approval is answered by the person, or by the
  reviewer the level names, and never by another agent. A secret is given by the
  person alone. A reviewer's answer covers one call.
- **The person's own act is its own approval.** What can be taken back runs at once
  and offers Undo. What cannot, and what goes to another service, asks once; a form or
  a button that says what is sent and where is that ask. A thread's level changes in
  one click and is journaled, and the first Full access asks.

**Something new**

- **A new switch starts off** when it lets Octant, by itself, spend, open something to
  others, hand over a credential or delete, or when it is experimental. A switch added
  to something that already runs starts as that runs today. What an agent may do at its
  access level is not covered here. What is on or off today stays as it is.
- **A new setting stores only a real choice.** It is an optional field, and a missing
  value means the default, so a changed default reaches everyone who never chose, and
  nobody who did. Most older settings were saved with their default filled in, so
  changing one of those also needs a step for the stores in use.
- **A limit is a setting,** with today's value as its default, under
  [Limits](design/settings.md#groups-and-pages) or beside what it bounds. It is fixed
  only to protect a hard line or the integrity of stored data, with the reason beside
  it. A new count of what an agent does in one turn holds only under Strict.
  Lowering a limit removes nothing already kept, unless its page says so and the
  person is asked first.
- **Money is stated as known.** Measured, estimated and unknown are told apart, and
  unknown is never zero. A price in advance needs a known rate and a known length
  ([Spend ceilings](design/provider-usage.md#spend-ceilings-and-accounting)).
- **A new call off the computer** needs the maintainer's request. It goes where the
  person chose or starts off, sends only what it needs, and stands in the
  [traffic inventory](design/host-protocol.md#local-first-traffic-inventory).

**When something is missing or fails**

- **Not sure means no.** An authority or an answer that cannot be read counts as the
  stricter one. A setting nobody set has its default. A fact nobody reported is
  unknown, and is said to be.
- **No weaker way instead.** Without a required protection Octant refuses and says why.
- **Never twice by itself.** When Octant cannot prove whether something happened, it
  says so and the person decides. Work a restart cut off goes on by itself only when
  no step is in doubt, and missed work runs at most once
  ([Recovery](design/journal-and-replay.md#diagnostics-recovery-and-reads)).
- **A part is never shown as the whole.** At a limit Octant says what is missing, or
  refuses the whole.
- **A refusal never tells** that something exists which the caller may not see.

**What is kept**

- **Nothing is deleted unless the person asked.** Cleanup that runs by itself is a
  named exception on its page, which says what does not come back
  ([Data lifecycle](design/thread-data.md#data-lifecycle)).
- **Long text stays out of the journal,** in a store a purge can reach, unless the
  owning page names it.
- **Unsent words stay where they were typed.** Read marks, pins and order follow the
  person.
- **Outside content marks the thread that reads it,** and the work it starts. At Full
  access the mark adds no question. Below it, the mark adds one under Strict, for the
  Octant Harness's own tools, before a reviewed
  workflow command, for an automation a text conversation sets up, and where
  [Octant Shield](design/shield.md#octant-shield-1) would otherwise allow something that
  reaches out or cannot be undone. Any other place says so on its page
  ([Untrusted content](design/thread-data.md#untrusted-content-taint)).

**Where it goes**

- **A new feature joins a place that exists,** uses the words and states that exist, and
  has one owning page. Its setting stands on the
  [page of what it changes](design/settings.md#groups-and-pages).
- **What is handed to Octant becomes a draft.** A link, a selection or a failing check
  fills the message box. The person, or a switch they turned on, sends it.
- **A rule that protects nothing goes,** or becomes a default the person can change.
  [When to ask](#when-to-ask-the-maintainer) still holds for it. Old records still
  open.
- **Stored shapes and published names** follow
  [Changing a stored shape](design/journal-and-replay.md#changing-a-stored-shape) and
  [Changing what crosses versions](design/host-protocol.md#changing-what-crosses-versions).

### When to ask the maintainer

Ask when the answer would:

- change a hard line, or settle how one is read;
- undo or narrow a dated decision, or choose between two whose dates do not settle it;
- approve a section marked as a proposal;
- let an agent do without the person what it asks for today, unless the level or the
  answer the person chose already allows it;
- let a credential reach something new, or weaken a sandbox;
- add an ask at Full access, or an ask or a refusal outside Strict that the person
  cannot lift and that neither a hard line nor a pattern above calls for;
- change a default for people who already use Octant;
- start spending in the background, send data to a new place, or rely on a new account,
  service or dependency;
- delete or rename stored data, or add a cleanup that runs by itself;
- take away something a person can do today;
- settle something consequential that neither the order nor a pattern answers.

Ask once, with a recommendation, and group what belongs together. The order above
answers the rest. Say in the pull request which rule settled a choice when a reader
could have expected another.

### Package invariants

The codebase rests on a small set of invariants that every package obeys:

- [Local-first traffic inventory](design/host-protocol.md#local-first-traffic-inventory).
- **The server is the authority.** Every authority check (mode, Project,
  thread, provider, approval, remote principal, optional spend ceiling) runs in
  `apps/server` before a side effect. The renderer and mobile app render what
  the server says is allowed; they never decide it.
- **The event journal is authoritative; projections are rebuildable.** Commands
  append versioned events to a SQLite journal. Read models are idempotent
  projections that can be dropped and rebuilt from the journal at any time.
  _Rationale for a person-operated provider terminal_ (maintainer decision,
  2026-11-21): keystrokes typed into a provider's own terminal program reach
  the provider directly, bypassing Octant's approvals and journal, while
  blocking it locked out workflows only a provider's own CLI offers. A checkout
  thread's terminal tab or a folder task's terminal may therefore run its
  provider's program only as a person-operated terminal: only the person opens
  or types into it, it runs under the thread's posture (outside Strict without
  Octant's sandbox; under Strict confined like the thread's terminals), and the
  thread claims nothing that happens in it so the journal never fabricates a
  record it does not have
  ([Project and provider terminals](design/workspace.md#project-and-provider-terminals)).
- **Contracts are schema-only, domain is pure.** `@octant/contracts` holds
  Effect Schema definitions and nothing else. `@octant/domain` holds pure
  policy and state transitions with no I/O.
- [Request and response decoding](design/host-protocol.md#request-and-response-decoding).
- **Dependencies point inward.** Apps consume packages; contracts and domain
  never import apps. Provider-specific payloads stop at the provider adapter.
- [Question and questionnaire contracts](design/host-protocol.md#question-and-questionnaire-contracts).
- [Honest capabilities and first-class providers](design/provider-capabilities.md#honest-capabilities-and-first-class-providers).
- [Extension activation invariant](design/extensions.md#extension-activation-invariant).
- [Mode and capability invariants](design/thread-lifecycle.md#mode-and-capability-invariants).
- **Core capabilities are app-managed.** Browser/computer use, tests, Apple
  validation, approvals, memory, and subagents are app-managed,
  provider-neutral capabilities. Core Apple development cannot depend on an
  optional extension. App-managed tools sit alongside a provider's own tools,
  never replacing them ([Providers](#providers)).
- **Built-in features compose over typed internal seams.** Providers, forges,
  platform tools, media tools, and integrations reach the host through typed
  internal ports (`@octant/provider-sdk`, `@octant/plugin-host/ports`,
  `@octant/plugin-host`) rather than widening into server internals. User
  extensibility is focused on folder-native **Skills** (`SKILL.md`) and **MCP
  servers / Connectors** rather than a third-party Octant plugin platform.
- **Threads and evidence.** The host reports live work and requests for input.
  Settle puts a thread aside, Snooze defers it and Archive takes it out of use
  until restored. A turn result and its checks are evidence for review.
  The optional Board reads this same state for folder and checkout threads. Historical
  completion marks remain reversible. See [Thread lifecycle](design/thread-lifecycle.md#thread-hierarchy-finish-receipts-and-done).
- [Remote clients and the host's person](design/remote-client-authority.md#remote-clients-and-the-hosts-person).
- [Paired Browser control](design/browser-agent-tool.md#paired-browser-control).
- **Privacy is about third parties.** Preserve local-first and
  privacy-preserving defaults. Add telemetry, external calls, credential
  exposure, or cloud dependencies only when the request authorizes them and the
  current specification documents the boundary. Traffic among a person's own
  devices over their private network is not an external call and may be
  generous, but it is always authenticated, encrypted, and held to the owning
  specification's rules.

## Process topology

The desktop app (`apps/desktop`) owns native windows, OS credential-store
integration, menus, native pickers, signed update handoffs, and the local host
lifecycle. The host (`apps/server`) owns the SQLite journal, rebuildable
projections, authority checks, provider sessions, confined process execution,
and the authenticated remote listener. Desktop windows, paired browsers, and
the mobile companion connect to the host under their own authenticated
authority. Headless computers run the same server through the `octant` CLI
(`packages/cli`) without a desktop window.

Key built runtime components in this topology:

- **Native browser broker and agent Browser.** Embedded browser contexts with
  Private, Project, Personal, and named account profiles, extensions, flows,
  captures, uploads/downloads, sign-in handoff, and live paired-browser/mobile
  control.
- **Code language services and debugger.** Confined LSP language servers and
  DAP debug adapters (`launch` and `attach`, plus child-process debugging) for
  checkout threads.
- **Device workbench.** Native iOS Simulator (macOS, including `describe-ui`
  and tap-by-element) and Android emulator panes with managed streaming tools
  and host-admitted agent device tools.
- **Disposable Linux desktops and cloud machines.** Thread-leased Linux
  desktops across local, E2B, Cua Spaces, and Boat.dev providers, plus
  SSH-backed Server Projects including Boat.dev cloud machines with
  wake-on-open.
- **Companion mobile client.** Expo iOS/Android client focused on everyday
  companion workflows while host administration stays on desktop and paired
  browser ([Mobile maturity](design/mobile-maturity.md)).

Owning topic specifications:

- [Process topology](design/host-lifecycle.md#process-topology)
- [Packaged desktop client and host roles](design/nightly-app.md#packaged-desktop-client-and-host-roles)
- [Renderer startup and read budgets](design/workspace.md#renderer-startup-and-read-budgets)
- [Native browser broker and favicons](design/browser-profiles.md#native-browser-broker-and-favicons)
- [Code language services](design/language-services.md#code-language-services)
- [Code debugger](design/debugger.md)
- [Phone app and offline demo](design/mobile-maturity.md#phone-app-and-offline-demo)
- [Managed runtime tool transport](design/provider-runtimes.md#managed-runtime-tool-transport)
- [Browser and Computer tool admission](design/computer-use.md#browser-and-computer-tool-admission)
- [Canvas tool discovery](design/canvas.md#canvas-tool-discovery)
- [Device transport and evidence](design/device-workbench.md#device-transport-and-evidence)
- [Disposable desktops](design/disposable-desktops.md)
- [Agent tools](design/agent-tools.md)

### Local work resource limits

The host admits work against the person's resource preferences and reports the
workers it owns, preventing runaway local concurrency without inventing hidden
hard caps.

[Local work resource limits](design/host-lifecycle.md#local-work-resource-limits).

### Keeping the computer awake while agents work

The host reports active work, and the desktop holds a power assertion according
to the person's choice so unattended turns finish cleanly. A host the desktop
app does not own holds its own inhibitor under the same choice.

[Keeping the computer awake while agents work](design/host-lifecycle.md#keeping-the-computer-awake-while-agents-work).

### Draining before an update

The host closes new admission and lets accepted work settle cleanly before an
update restarts the server.

[Draining before an update](design/host-lifecycle.md#draining-before-an-update).

### Desktop menu bar

The native menu bar shows bounded host activity and routes every action through
the same window authority as the app.

[Desktop menu bar](design/workspace.md#desktop-menu-bar).

### Desktop context menus

The desktop maps native context menus to actions admitted for the current
surface, never bypassing server authority.

[Desktop context menus](design/workspace.md#desktop-context-menus).

### Canvas documents, designs, and prototypes

Canvas documents belong to a thread or its Project, created and revised through
`octant_canvas` on desktop, paired browser, and mobile. Typed data blocks,
static design frames, and running prototypes have distinct rendering and
authority boundaries so static visuals never execute code and prototypes stay
contained.

[Canvas documents, designs, and prototypes](design/canvas.md#canvas-documents-designs-and-prototypes).

### Device transport and evidence

The host admits device tools (`octant_apple` on macOS, `octant_android` across
platforms) for the thread and binds returned evidence — including screenshots,
logs, `describe-ui` element trees, and tap-by-element actions — to the tool
invocation and device transport.

[Device transport and evidence](design/device-workbench.md#device-transport-and-evidence).

<a id="modes-chat-work-and-code"></a>

## One thread and its bindings

People start a conversation with **New thread** and find it in one list.
The host uses one `Thread` record and one `ThreadId` for every conversation.
Creation, lifecycle edits and the [stored snapshot](design/journal-and-replay.md#thread-snapshots)
are shared. Application commands name the binding and action. The
[thread protocol](../packages/contracts/src/threadProtocol.ts) translates
published command names when talking to installed clients. The host
upgrades saved threads and references before serving requests on the first
start after an update. It checks the actual Project, folder, checkout and
tool grants whenever a thread opens, moves or resumes.

A thread's resources determine what the host can offer.

- **No folder.** A thread can use Project memory and approved research
  tools. It has no filesystem, shell or board. Its Browser opens Private pages
  only. In a Project, scheduled routines support intervals, weekly schedules
  and one-time follow-ups. File arrivals and integration events cannot trigger
  them (maintainer decision, 2026-12-11).
- **Folder grant.** The Project supplies a folder. With **No Project** the
  host can create a private scratch folder at
  `~/.octant/scratch/<date>-<slug>-<id>` and later promote it in place.
  Threads with folders share the access, tool, coordinator and routine
  policies. Git is optional.
- **Checkout.** The host can bind a single repository, a multi-repository
  worktree set or a plain folder unless **Require a Git repository** is on.
  A checkout retains terminals, tests, language services and debugging
  (`launch` and `attach`). Repository features include Git observation,
  diffs, managed worktrees, pull request creation, review and merge, and
  Ship `git-branch` delivery. A multi-repository Project lists committed
  submodules read-only. Committing, pushing and rewinding files inside
  submodules remain out of scope (maintainer decision, 2026-12-11).

[Bots](design/bots.md) use folder authority (maintainer decision,
2026-12-11). Navigator is the built-in lead bot on the rail and thread
dock. The full registry, per-bot home Projects, unattended jobs and channel
bots are planned in Linear.

Owning topic specifications:

- [Thread lifecycle and binding checks](design/thread-lifecycle.md#one-thread-and-its-bindings)
- [Provider behavior with a folder grant](design/provider-runtimes.md#work-driver-posture)
- [Provider-owned memory](design/memory.md#provider-owned-memory)
- [Default Projects and folders](design/workspace.md#default-projects-and-folders)
- [Scratch folders](design/workspace.md#scratch-folders)
- [Binding a Project checkout to a server folder](design/server-projects.md#binding-a-code-project-to-a-server-folder)
- [Repository identity](design/code-worktrees.md#repository-identity)
- [Brand kits and design systems](design/design-systems.md#brand-kits-and-design-systems)
- [Project status files](design/octant-instructions.md#project-status-files)
- [Taint inheritance](design/thread-data.md#taint-inheritance)
- [Delegation and managed child runs](design/agent-runs.md#delegation-and-managed-child-runs)
- [Git and pull requests](design/pull-requests.md#git-and-pull-requests)
- [Coordinator and planner threads](design/coordinator-threads.md#coordinator-and-planner-threads)
- [Routines and the Automation Center](design/routines.md#routines-and-the-automation-center)
- [Thread mentions](design/thread-messaging.md#thread-mentions)
- [Interrupted and usage-limited turns](design/provider-sessions.md#interrupted-and-usage-limited-turns)
- [Agent task display](design/thread-view.md#agent-task-display)
- [Web search](design/web-search-backends.md#web-search)
- [Bots](design/bots.md)
- [Threads from several Projects in one window](design/mixed-project-panes.md)

### Project memory

Project memory reaches threads bound to that Project. Agent writes carry
provenance. They apply without asking at Full access, and below it while the
Project setting **Agents may write Project memory without asking** is on, its
default (maintainer decision, 2026-12-07). Otherwise the person confirms the
exact change before it is written. Plan refuses every agent write.

[Project memory](design/memory.md#project-memory).

### Person memory

Person memory uses typed-person provenance and respects the person's opt-outs
and read scope. Cross-computer sync is a separate opt-in across the person's
own computers. A direct link can allow memory alone. The person enrolls each
computer locally and chooses one to order the shared notes. That role gives
it no authority over other work or links.

[Person memory](design/memory.md#person-memory).

### Repository lessons

The person previews and confirms any change to the bound repository's
instruction file. The host verifies its exact revision and authority before
writing.

[Repository lessons](design/octant-instructions.md#repository-lessons).

### Projects with several folders

A folder or checkout Project has one bound root and may grant extra folders the same
thread access through host-issued picker receipts, supporting multi-repository
checkout Projects and linked worktree sets.

[Projects with several folders](design/workspace.md#projects-with-several-folders).

## Agent task display

Provider tasks are journaled and projected into the thread's task display so
running work stays legible across desktop, paired browser, and mobile.

[Agent task display](design/thread-view.md#agent-task-display).

<a id="tool-calls-in-chat-and-work"></a>

## Tool calls in text and folder threads

The transcript projects tool activity from the host's records, each call where
it happened in the reply. Text threads and child
runs fold runtime-started turns directly into the thread without maintaining a
separate background-task origin marker (maintainer decision, 2026-12-11).

[Tool calls in text and folder threads](design/thread-view.md#tool-calls-in-chat-and-work).

### Tool-call records

A host preference controls bounded, separately stored text and folder tool input
and output, redacted and readable from both desktop windows and paired
browsers. Built-in tools of runtimes that emit no structured payloads (Codex,
OpenCode, Pi, and ACP agents) keep no payload records as an upstream runtime
limit.

[Tool-call records](design/thread-data.md#tool-call-records).

### Web search

Web search follows the selected backend, mode rules, and the thread's
outside-content policy. Generic ACP agents' built-in search cannot be toggled
by Octant because ACP exposes no switch for it (upstream protocol limit).

[Web search](design/web-search-backends.md#web-search).

## Workspace shell

[Workspace behavior](design/workspace.md),
[Workspace presentation](design/workspace-presentation.md), and
[Workspace tool lifecycles](design/workspace-tool-lifecycles.md) own
navigation, Projects, panes, content tabs, dock tools, rendered file previews
(HTML, Markdown, images) with clickable citations across threads, Home and its
custom widgets, and presentation lifecycle. [DESIGN.md](../DESIGN.md) owns the
visual system. Board cards and Project lists intentionally omit extra stack
and host badges to keep high-density views readable (maintainer decision,
2026-12-11). Server authority and durable state remain owned here.

### Zen assistant tool

The Zen assistant acts on the space bound to that text thread and window.

[Zen assistant tool](design/workspace.md#zen-assistant-tool).

## Persistence

The host's versioned SQLite journal is authoritative; projections are
idempotent and rebuildable from the journal at any time. After a crash or
reboot, the host repairs projection-only damage automatically at startup and
opens the desktop recovery screen with backup restore when journal integrity is
refused, without requiring CLI commands. Retention and confirmed purge erase
bulk content and record tombstones so rebuilds never resurrect purged threads.
Outside-content taint is journaled and reviewable/clearable from desktop and
paired browser. Single-thread export works from desktop and paired browser;
whole-host export stays host-local. Artifacts mirror and sync only to a folder
or bucket the person owns, or locked to an Octant Connect server they choose.

- [Persistence](design/journal-and-replay.md#persistence)
- [Desktop and host lifecycle](design/host-lifecycle.md#process-diagram-and-desktop-ownership)
- [Code line attribution](design/code-worktrees.md#code-line-attribution)
- [Untrusted-content taint](design/thread-data.md#untrusted-content-taint)
- [Browser captures](design/browser-captures.md#browser-captures-1)
- [Browser sessions](design/browser-profiles.md#browser-sessions)
- [Browser flows](design/browser-agent-tool.md#browser-flows)
- [Artifact mirror](design/canvas.md#artifact-mirror)
- [Artifact replicas](design/artifact-replica-sync.md#artifact-replicas)
- [Connect artifact library](design/connect-artifact-library.md)
- [Composer placeholder](design/thread-view.md#composer-placeholder)

## Providers

Providers reach the host through `@octant/provider-sdk`, preserving native
workflows, reporting capabilities honestly, and failing closed when an
operation is unsupported.

**Tier-1 deep integrations vs honest generic and ACP runtimes (maintainer
decision, 2026-12-11).** Octant organizes provider support into two clear tiers
so engineering effort matches real protocol depth:

- **Tier-1 deep integrations (Claude Code and Codex).** These two
  carry deep native workflow support: native permission modes and
  reviewers, subagents, native plan capture, session fork/rewind, compaction,
  Server Project placement over SSH, pull-request/issue linkage, and model/tool
  verification.
- **Octant Harness, in neither tier.** It is Octant's own agent, for models a
  person reaches with a key, a sign-in or an address, and it is experimental: a
  provider of its own, off until the person turns it on (maintainer decision,
  2027-01-01). What it can do is stated as honestly as for any other
  ([Octant Harness as a provider](design/native-harness.md#octant-harness-as-a-provider)).
- **Honest generic and ACP runtimes (OpenCode, Pi, Mistral Vibe, and other ACP
  agents).** These run cleanly on the shared provider and ACP contracts with
  the person's own native setup enabled by default, reporting their real
  capabilities per installation. The [Mistral Vibe profile](design/provider-runtimes.md#mistral-vibe-surface)
  adds model selection, requested compaction, session copies and file review
  through `vibe-acp` 3.2.0. Moving a verified child between worktrees also
  uses that release's local companion.
- **Upstream limits are not Octant defects.** Third-party SDK and protocol
  ceilings — such as shared-process runtimes declining single-turn force stop
  (Codex, OpenCode), ACP lacking a built-in search toggle or `stopChildAgent`
  RPC, Claude Agent SDK omitting internal Code Mode blocks, Codex omitting
  structured retry metadata, Gemini CLI lacking a non-mutating telemetry flag,
  and CLIs keeping private folder-trust lists — are documented plainly as
  upstream limits.
- **External servers.** [External OpenCode servers](design/provider-runtimes.md#opencode) run under
  the operator's control. Only trusted folder and checkout Projects with native
  setup outside Strict, Plan and the host sandbox can use them.
- **Provider subscription sign-ins stay with each provider.** The proposed
  `Subscription sign-in inside the provider's terms` design is retired
  (maintainer decision, 2026-12-11); a provider runtime such as Claude Code
  signs in through its own flow, and Octant never mints or copies its
  subscription tokens. API keys stay in the credential broker. For OpenRouter
  and a ChatGPT plan the host can also run the [sign-in those services offer
  apps](design/provider-runtimes.md#subscription-sign-in-dialects) and keep the
  key or grant in the broker.

Owning topic specifications:

- [Providers](design/provider-registry.md#providers)
- [Provider capabilities](design/provider-capabilities.md)
- [Provider runtimes](design/provider-runtimes.md)
- [Claude Code runtime](design/runtime-claude.md)
- [Codex runtime](design/runtime-codex.md)
- [ACP agent runtimes](design/runtime-acp.md)
- [Provider cloud jobs](design/provider-runtimes.md#provider-cloud-jobs)
- [CLI turn results and model selection](design/native-harness.md#cli-turn-results-and-model-selection)
- [Context and usage accounting](design/provider-usage.md#context-and-usage-accounting)
- [Compacting a session on request](design/provider-sessions.md#compacting-a-session-on-request)
- [Compacting a session by a rule](design/automatic-compaction.md#compacting-a-session-by-a-rule)
- [Folder fork](design/thread-lifecycle.md#work-fork)
- [Harness tool egress rules](design/network-egress.md#harness-tool-egress-rules)
- [Providers and model endpoints](design/model-endpoints.md)

### Provider cloud jobs

Cloud jobs require per-instance opt-in and per-job consent. Returned evidence
is normalized, with returned content treated as untrusted.

[Provider cloud jobs](design/provider-runtimes.md#provider-cloud-jobs).

### Sees images

The host admits image understanding under provider capability and the thread's
spend policy.

[Sees images](design/provider-runtimes.md#sees-images).

### Context and usage accounting

Context and usage are attributed to their actual sources. The host reports
unknowns honestly and admits turns against the person's limits.

[Context and usage accounting](design/provider-usage.md#context-and-usage-accounting).

### Held standing context

A provider-owned session reuses standing context only within the recorded
identity and authority.

[Held standing context](design/provider-sessions.md#held-standing-context).

### Stop reasons

A stop reason records the runtime's observed outcome. Continuations preserve
thread authority and remain subject to the person's spend ceiling.

[Stop reasons](design/provider-sessions.md#stop-reasons).

<a id="native-session-anchors"></a>

The host uses a runtime-reported session anchor for continuations that require
one.

[Stop reasons](design/provider-sessions.md#native-session-anchors).

### Native harness

Octant owns the harness loop, tool admission, and journaled conversation.
Endpoint capability evidence governs what models can run tools.

[Native harness](design/native-harness.md#native-harness) and its
[parity checklist](design/native-harness.md#parity-checklist).

### Harness tool egress rules

The host mediates command egress under the thread's authority. Model inference
travels separately.

[Harness tool egress rules](design/network-egress.md#harness-tool-egress-rules).

### Provider runtime network

Optional network limits govern sandboxed runtimes, with separate authority for
inference and command egress.

[Provider runtime network](design/network-egress.md#provider-runtime-network).

## Extensions and skills

User extensibility in Octant centers on **Skills** (`SKILL.md` folders) and
**MCP servers / Connectors** (plus Tier-1 providers running their own native
plugins when _Run as itself_ is on). Trust and enablement remain separate
permissions, and discovery never grants authority. Under **Strict**, `stdio`
MCP servers run confined offline under macOS Seatbelt, Linux Bubblewrap, or
Windows AppContainer (or through a catalog host allow-list proxy). Outside
**Strict**, trusted hand-added `stdio` MCP servers may use standard local
launchers (`npx`, `bunx`, `uvx`, `#!` scripts) and opt into outbound network
access (marked network-capable for tainting and Shield Watcher). Third-party
Octant package formats (`octant-*.json`), external marketplaces, and the
`octant plugin` CLI SDK are retired; existing SQLite journals decode historical
records losslessly.

- [Extensions and skills](design/extensions.md#extensions-and-skills-1)
- [Connectors and MCP session policy](design/connectors.md#mcp-session-policy)
- [Storage locations](design/connectors.md#storage-locations) belong to the
  host. In an active personal thread, including one without a folder, a
  person can link a selected original to one recipient. A file link grants
  no directory access. [File history](design/workspace.md#version-history-for-linked-files)
  and [artifact destinations](design/canvas.md#artifact-destinations) each
  require a separate choice. Host replay and replica sync perform no saves.
- [Cloud documents](design/connectors.md#cloud-document-access) stay with
  their provider. The host brokers direct access separately from agent
  grants. A selection in folder or checkout threads confers no plugin authority and
  creates no Canvas, artifact or replica.
- [Canvas export destinations](design/canvas.md#canvas-export-destinations)
- [Computer use plugin](design/computer-use.md#computer-use-plugin)
- [Composer window capture](design/workspace.md#composer-window-capture)
- [Managed device tools](design/device-workbench.md#managed-device-tools-1)
- [Internal feature boundaries](design/plugin-boundaries.md#plugin-boundaries-and-remaining-extraction)

### Plugin boundaries and remaining extraction

Internal typed ports (`@octant/plugin-host/ports`, `@octant/provider-sdk`)
keep built-in features modular without exposing a third-party plugin platform.
Switchable built-in features (GitHub, GitLab, Thread board, Zen, Git branch
delivery, PR reviewer, PR review guide, Boat.dev cloud machines) are toggled as
plain host switches in their owning Settings pages rather than appearing as
synthetic installed extension packages.
Forges plug in through one typed forge adapter seam, routed by the
request's forge host; GitHub is a host-private bridge over `gh` behind the same
router. Bundled, switchable GitLab signs in through the person's own
`glab` login and reads repositories, the viewer and merge requests (list and
detail, on the Pull requests pages and Home). It declares the create, edit,
comment, resolve, review, request-changes, line-comment, unapprove and
reviewer capabilities. It also supports merging, auto-merge, merge trains
and retargeting a stack layer. The host observes active watches and merge
waits through the adapter. A routine may follow newly opened merge requests
in an active checkout Project. A phone paired by the host's own person at Full
can review and merge through the same host authority. The phone can read
account names for review filters while credentials stay on the host.
The host scopes trace reads and retries to the linked
merge request’s current pipeline and admits each write through a
server-private router surface scoped to that action. The host owns thread
links and checks merge authority, including for an agent's own `glab` commands
where Octant runs them ([Pull requests](design/pull-requests.md#local-actions)).

[Internal feature boundaries](design/plugin-boundaries.md#plugin-boundaries-and-remaining-extraction).

## Security and authority

The host checks authority before every side effect. The guardrail level and
optional Strict govern tools and runtimes, the authenticated principal sets the
ceiling, and the credential broker handles secrets. A server's self-reported
`readOnlyHint` is never trusted and is not used to pre-suggest Plan read-only
marks (maintainer decision, 2026-12-11). A [connector
app](design/connectors.md#connector-apps) is the one exception: a tool it calls
that declares itself read-only runs without a prompt, and any other asks the
person. In Plan the exception does not hold: an app's call is judged as the agent's
own is.

**Linked machines and paired devices for one person (maintainer decision,
2026-12-11).** Octant commits to a simpler one-person model across any number
of the person's own computers, paired browsers, and phones, over private LAN or
Tailscale HTTPS with pinned host identity, per-device keys, and revocable
access levels (`Full`, `Approve and steer`, `Read only`).

- **Paired browsers** are full remote clients for host-owned work and
  administration (Canvas, downloads, Server Project vitals, session handoff,
  taint review and clear, tool-call records, Project memory and one-use
  credential cards, and host administration).
- **Companion-focused mobile app.** Mobile (`apps/mobile`) is a first-class
  companion focused on threads, diffs, Canvas, approvals, Browser, Simulator,
  quick terminal sheet, saved Project actions, and No-project scratch threads.
  Host administration (packages, providers and keys, replica rings, Shield
  routing, listener controls) stays on desktop and paired browser.
- **Host-local-only controls stay local.** Actions that depend on native OS
  controls or unbounded host state — opening an external editor on the host,
  Browser profile management pages, worktree setup, private listener
  administration, whole-host export, native file/folder pickers, and linking a
  secret store — are intentionally local-host only rather than remote gaps.
- **Move a personal conversation.** A local window or a directly paired
  [phone acting as its person](design/hub-and-spokes.md#moving-from-a-phone) may transfer an idle
  [personal conversation](design/hub-and-spokes.md#moving-a-personal-conversation)
  between two of the person's own computers with a direct move grant.
  Review supported sent text and image attachments, text research,
  scratch documents and self-contained Canvas histories before moving.
  Checkout moves may include reviewed linear text commits, tracked text edits
  and individually selected new text files on a shared base. The recipient
  restores the index and working files separately in a fresh managed checkout.
  A durable source release precedes activation. The destination uses its
  own provider and pauses by default. A request to continue on a named
  computer prepares an editable message in the review. Moves with message attachments
  always pause. For eligible moves the person can confirm one message
  during review. The confirming client sends it separately after activation
  under its ordinary turn permissions.
  A refused checkout move can instead lead to a separately approved
  [Git handover](design/code-worktrees.md#git-handover). This publishes
  a branch and note and keeps the original thread independent. Historical
  cross-member moves remain retired.
- **Independent computers.** The person's directly paired clients may use
  several computers at once. Each computer keeps its own identity, data,
  providers and permissions. The person reviews an additional link for work
  between two hosts. Either direction works without a shared account,
  relay or third computer. Pair directly to add a computer. A computer that was in a
  group when it is updated [ends it by itself](design/hub-and-spokes.md#an-earlier-group-of-computers-ends)
  and withdraws the devices only the group introduced. Direct decisions alone
  control discovery, worker launches,
  messages, follow-up reads and moves. Old journal references remain valid
  for the same computer after approval. Existing service configurations
  stay with the computers chosen by the owner.
  [SSH setup](design/hub-and-spokes.md#adding-a-computer-over-ssh)
  verifies the installed host against its private listener. The resulting
  identity supports maintenance. The local owner can also verify and
  enable SSH as a path to that computer's existing pinned private listener.
  [SSH-only sessions](design/hub-and-spokes.md#ssh-only-devbox-sessions)
  can instead reuse a verified loopback host or start a temporary one.
  From the local desktop the person can explicitly open an isolated
  browser as the verified remote user. The single-use handoff requires
  matching loopback ports and grants no pairing or installation rights.
  Client and worker access require their own explicit decisions.
  Independent permissions cover requests to sign in locally and offers
  of configuration to a named computer. The receiving computer keeps
  control of its accounts and decides which offers to apply.
  A window that holds a person-paired session to another computer connects a
  connector on that computer itself, through that computer's own routes, and
  finishes its sign-in there; no key or grant is copied between computers
  ([Connecting on your other computers](design/connectors.md)).
  A computer may choose one directly linked computer to send routine
  reminders and optionally wake it on the LAN. Routine definitions,
  execution and permissions stay with the computer that owns them.
  A separate two-sided permission lets one linked computer deliver phone
  notifications using its own Apple or Google credentials. The owner
  retains the phone registration and checks it for each delivery.
  See [Direct computer links](design/hub-and-spokes.md#direct-computer-links).
- **One coordinator can use the person's other computers.** A desktop,
  paired browser or phone with authority to send work can direct an existing
  folder or checkout coordinator. Its host tracks assignments and wakes. Each
  destination runs a thread in its own Project under its own grants. The
  client may disconnect. This uses signed thread actions between linked
  computers and requires no shared checkout or transfer of a running thread.
  See [Workers on linked computers](design/coordinator-threads.md#workers-on-linked-computers).
- **Octant Connect finds and carries, and grants nothing.** A person may sign
  their computers and apps in to one small service, the public one that Ogard
  Labs runs or one of their own, with an email code, a passkey or a provider
  such as Google. They accept each new device once, by typing the digits on its
  screen on a computer they already use, and it then has all their computers.
  Those computers sign who is accepted between them. The service keeps that
  list, the names of what is signed in and the public keys of passkeys. It
  carries a device's encrypted connection to a computer while away and
  optionally keeps their profile and [signed thread
  settings](design/octant-connect.md#thread-settings) separately. It can keep their
  [artifacts](design/connect-artifact-library.md) in step and [share one with named
  people](design/connect-shared-artifacts.md), locked so that it cannot read
  them. An email code or a provider alone shows no name and changes nothing on
  the account until the new device is accepted. Whoever runs the service can read the
  rest of what it keeps. It cannot accept, pair, approve or open a computer. Without
  it Octant has no account and everything works as before. See [Octant
  Connect](design/octant-connect.md).
- **Retired multi-member complexity.** Groups of computers led by a hub, delegation
  between members, cross-member thread moving, visitor-link comment posting into threads
  (visitor links stay read-only), roster trust migration, boot-without-login
  Mac daemons, and enterprise org-SSO relays for child CLIs are retired.

Owning topic specifications:

- [Security and authority](design/approvals.md#security-and-authority)
- [Sandbox and confinement matrix](design/provider-confinement.md#sandbox-and-confinement-matrix)
- [Provider capability matrix](design/provider-capabilities.md#provider-capability-matrix)
- [Host reads of a bound root](design/code-worktrees.md#host-reads-of-a-bound-root)
- [Project and provider terminals](design/workspace.md#project-and-provider-terminals)
- [Terminal Browser grant](design/terminal-browser-grant.md#terminal-browser-grant-1)
- [Project browsing contexts, pages, and profiles](design/browser-profiles.md#project-browsing-contexts-pages-and-profiles)
- [Side Chat reads](design/thread-messaging.md#side-chat-reads)
- [Child run authority](design/agent-runs.md#child-run-authority)
- [Canvas design image authority](design/canvas.md#canvas-design-image-authority)
- [Remote client authority and pairing](design/remote-client-authority.md#remote-client-authority-and-pairing)
- [Provider keys and the credential broker](design/credentials.md#provider-keys-and-the-credential-broker)
- [Organization sign-in and cloud request signing](design/enterprise-provider-identity.md#organization-sign-in-and-cloud-request-signing)
- [Replica membership and endpoints](design/artifact-replica-sync.md#replica-membership-and-endpoints)
- [Local servers, proxy sessions, and port forwards](design/remote-server-access.md#local-servers-proxy-sessions-and-port-forwards)
- [Provider sign-in and account usage](design/provider-registry.md#provider-sign-in-and-account-usage)
- [Feed signing, publication, and fleet updates](design/release-engineering.md#feed-signing-publication-and-fleet-updates)
- [Secret guard](design/secret-guard.md#secret-guard)
- [Octant Shield](design/shield.md#octant-shield-1)
- [Agent access from other machines](design/agent-access.md)
- [Linked computers](design/hub-and-spokes.md)

### Credential brokers and stores

<a id="thread-secrets"></a>

The host brokers person-approved thread secrets and one-use credential cards
under bounded grants and redacts their values everywhere.

[Thread secrets](design/credentials.md#thread-secrets).

<a id="linked-secret-stores"></a>

A linked external secret store (built for the 1Password CLI) holds only a
pointer in the credential broker; values are fetched at use and never stored.
An optional managed 1Password Service Account connects the broker's isolated,
read-only `@1password/sdk` helper over HTTPS exclusively to `*.1password.{com,eu,ca}`
for one dedicated custom vault, storing its token in a dedicated broker-only OS
credential namespace and requiring fresh in-thread approval before every read.

[Linked secret stores](design/credentials.md#linked-secret-stores).

### Secret guard

The host protects designated sensitive files and redacts secrets under the
documented coverage and gaps of each runtime and platform posture.

[Secret guard](design/secret-guard.md#secret-guard).

### Octant Shield

Shield's Watcher and Judge operate within the selected guardrail level. Every
verdict applies to the call the host admits, and Shield configuration lives on
desktop and paired browser.

[Octant Shield](design/shield.md#octant-shield-1).

## Package map

| Package                   | Responsibility                                                                                                                                                                                                                                                        | Depends on                                                                          |
| ------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------- |
| `packages/contracts`      | Effect Schema entities, commands, events, RPC and wire contracts; no runtime logic                                                                                                                                                                                    | `effect`                                                                            |
| `packages/domain`         | Pure policies and state transitions (modes, tool calls, approvals, remote access, boards, canvas, …)                                                                                                                                                                  | contracts, theme                                                                    |
| `packages/theme`          | Semantic theme schema, presets, backgrounds, typography, importer, contrast                                                                                                                                                                                           | contracts                                                                           |
| `packages/provider-sdk`   | `ProviderDriver` interface, normalized runtime events, discovery, conformance harnesses                                                                                                                                                                               | contracts, `effect`                                                                 |
| `packages/plugin-host`    | Internal feature ports (`@octant/plugin-host/ports`), extension activation ladder, addressing, bundled skills, built-in feature switch catalog, and internal MCP server package loader                                                                                | contracts, `yaml`                                                                   |
| `packages/host-runtime`   | Host paths, owner receipts, service lifecycle, credential broker, host OAuth runners, bridge secret, diagnostics, redaction and bounded Browser capture (shared by desktop and CLI)                                                                                   | contracts, domain                                                                   |
| `packages/push-sender`    | Sends checked and encrypted phone notifications to Apple and Google with an app's push keys; shared by the server and Octant Connect                                                                                                                                  | contracts, domain                                                                   |
| `packages/client-runtime` | Authenticated transport, per-feature clients, reconnect, remote pairing, host federation registry and merged reads                                                                                                                                                    | contracts, domain, provider-sdk                                                     |
| `packages/cli`            | `octant` binary: headless host and service manager, terminal agent client, pairing, settings, Projects, Connect, MCP, diagnostics, `web` launcher, artifact install                                                                                                   | client-runtime, contracts, domain, host-runtime, theme                              |
| `apps/server`             | Authoritative control plane: routes, services, journal, projections, providers, tools, extensions, remote gateway                                                                                                                                                     | cli, contracts, domain, plugin-host, host-runtime, provider-sdk, push-sender, theme |
| `apps/desktop`            | Electron shell: windows, menus, native credential-store integration, pickers, signed updates, server process lifecycle, packaging                                                                                                                                     | cli, client-runtime, contracts, domain, host-runtime                                |
| `apps/web`                | React renderer for desktop and paired browsers                                                                                                                                                                                                                        | client-runtime, contracts, domain, plugin-host, theme                               |
| `apps/mobile`             | Expo iOS/Android companion remote-control client                                                                                                                                                                                                                      | client-runtime, contracts, domain, theme                                            |
| `apps/share`              | Self-hostable public Canvas share service (reference implementation users deploy themselves; Ogard Labs runs one beside the public Octant Connect)                                                                                                                    | contracts, domain                                                                   |
| `apps/connect`            | Self-hostable Octant Connect: sign-in, the list of a person's computers and devices, the relay between them, optional profile and thread settings sync, locked artifacts and sharing them with named people, and phone notifications for computers without a push key | contracts, domain, push-sender                                                      |

Dependencies point inward: no package imports an app, and `contracts` imports
nothing first-party.

## Current Release Boundary

The first stable release is Apple Silicon macOS. The maintainer owns release,
signing, and publication gates. The platform and scope rules below govern
implementation.

- [Stable artifacts and signed feeds](design/release-engineering.md#stable-artifacts-and-signed-feeds)
- [Windows below Full access](design/windows-confinement.md#windows-below-full-access)
- [Desktop platform sequence and Windows QA](design/windows-platform.md#desktop-platform-sequence-and-windows-qa)
- [Development loop](design/host-lifecycle.md#development-loop)

### Release platforms and scope

This section states the current release platform boundary, the product scope
built today, what is explicitly out of scope, and the architectural choices
made on 2026-12-11.

**Release channels and platform floor.** The first stable release target is
Apple Silicon macOS (requiring macOS 15 Sequoia or later because bundled
Simulator accessibility and camera helpers require 15.0; the speech helper
targets macOS 26 and starts only there). The update feed does not block macOS
14 installs from seeing newer builds (maintainer decision, 2026-11-22), so the
user guide and release notes state the OS floor explicitly. Builds of `main`
publish on the `preview` ring as Octant Nightly after passing the secret-free
[usable-client preflight](design/nightly-app.md#the-usable-client-preflight),
and on-demand candidates publish on the `candidate` ring (`v0.1.0-<ring>.<date>.<build>`),
each carrying the signed macOS app, AppImages for Linux x64 and ARM64, a signed
per-user Windows installer and the headless builds. Candidates also carry
desktop `.deb` packages. The first stable release ships when a maintainer approves a
`vMAJOR.MINOR.PATCH` release in the `stable` environment.

**Cross-platform desktop and pragmatic Windows confinement (maintainer
decision, 2026-12-11).** Desktop is one product across macOS, Linux, and
Windows:

- **macOS** ships the full desktop workspace with Seatbelt confinement,
  Keychain integration, iOS Simulator workbench (`describe-ui` and
  tap-by-element), Android emulator pane, Computer use, and signed updates.
- **Linux** ships the desktop shell for x64 and ARM64, AppImages with a signed
  feed, `.deb` packages, Bubblewrap confinement for providers, tools and MCP
  servers, and headless server / Server Project support.
- **Windows** ships Full access with Job Object process-tree reaping, provider
  turns below Full access using each provider's own approvals (with no Octant
  sandbox claimed), packaged signed installer update handoff, AppContainer
  confinement for Octant's confined MCP servers and Strict Codex catalog reads,
  and [Windows Strict, phase 1](#windows-strict-phase-1) for Codex. Arbitrary
  Windows shells and non-Codex CLIs below Full access are not boxed in
  AppContainer — claiming or forcing brittle containerization over arbitrary
  Windows CLIs is dropped.

**Built product scope.** The current built architecture includes:

- **Threads, Projects, and orchestration:** [one kind of thread](#one-thread-and-its-bindings)
  with no folder, a folder (with No-project scratch folders) or a checkout
  (single-repo and multi-repo worktree sets); coordinators in threads with a
  folder; managed subagents; thread messaging; host-local routines (timed,
  file-arrival, event, and webhook with a folder; scheduled-only without one);
  Ship `git-branch` delivery; Git and pull-request workflows (push,
  draft/ready/stacked PRs, merge/auto-merge/stack merge, Babysit; GitLab merge
  requests with thread links, merge, auto-merge, stacks, trains, watches,
  Auto-fix, Babysit, job logs, retries, event routines and phone review), and
  Navigator as the built-in lead bot.
- **Workspace, Canvas, and media:** Home with custom widgets, rendered
  file previews (HTML, Markdown, images) with clickable citations across threads,
  Canvas documents/designs/prototypes with opt-in self-hosted public links
  (`apps/share`, and one beside the public Octant Connect for people signed in there), image generation, and video generation
  (Gemini Omni Flash, Runway, fal) on the person's own keys.
- **Tools, Browser, devices, and cloud machines:** Agent Browser (profiles,
  extensions, flows, captures, uploads/downloads, sign-in handoff), Computer
  use, disposable Linux desktops (local, E2B, Cua Spaces, Boat.dev), Server
  Projects over SSH (including Boat.dev cloud machines with wake-on-open),
  confined LSP language services and DAP debugger (`launch` and `attach`), iOS
  Simulator (`describe-ui` and tap-by-element) and Android emulator panes, and
  linked 1Password CLI secret stores.
- **Remote access and mobile:** One-person linked machines and paired devices
  over private LAN/Tailscale HTTPS, full paired-browser client (Canvas,
  downloads, Server Project vitals, session handoff, taint review/clear,
  tool-call records, Project memory and one-use credential cards, host
  administration), companion-focused Expo mobile app (threads, diffs, Canvas,
  approvals, Browser, Simulator, quick terminal sheet, saved actions,
  No-project scratch threads, APNs/FCM push on the person's own credentials or
  through a phone notification service), a public entrance on the chosen computer (read-only visitor links,
  signed webhooks, end-to-end encrypted device relay), and self-hosted Octant
  Connect (`apps/connect`: one optional sign-in and one accept for each device to
  have all the person's computers, at home and away, optionally sync the profile,
  thread settings and locked artifacts, optionally [share an artifact with named
  people](design/connect-shared-artifacts.md), and [phone
  notifications](design/octant-connect.md#phone-notifications) without an
  account). Ogard Labs runs one public Connect at `connect.octant.sh` (maintainer
  decision, 2026-12-27), [the address Octant comes
  with](design/octant-connect.md#the-address-octant-comes-with).
- **Guardrails, security, and recovery:** Ask first, Accept edits, Auto, Full
  access, Plan, optional Strict confinement, Secret guard, Octant Shield
  (Watcher and Judge), automatic startup projection recovery and desktop
  recovery screen, and opt-in user-owned artifact mirror and replica sync.

The earlier 2026-11-12 **Scope hold** is retired (maintainer decision,
2026-12-11). Active planned tracks — full Bots (registry, home Projects,
unattended jobs, channel bots), checks of the one kind of thread, and maintainer
live smokes — live in Linear.

**Out of scope and retired.** The following are explicitly out of scope and
require an approved design change to revisit:

- An agent starting a force-push on its own initiative, cloud scheduling, a
  cloud account Octant needs, telemetry, or an Octant-operated hosted service
  other than the one public Octant Connect above. Everything in Octant works
  without a Connect, and anyone can run their own. A Connect server is held to one rule whoever runs it, Ogard Labs
  included: it never holds a copy of an artifact, a thread or a Project that it
  could read. A [link the person publishes](design/canvas-public-links.md) is a
  readable copy, and the approval says so. An artifact can be [shared with named
  people](design/connect-shared-artifacts.md) on the same Connect, locked in the
  same way (maintainer decision, 2026-12-28; off until whoever runs the service
  turns it on).
- Apple physical devices and App Store Connect upload, submission, and release
  (maintainer decision, 2026-10-29: Octant drives the iOS Simulator only).
- Groups of computers led by a hub, delegation between members, cross-member thread
  moving, visitor-link comment posting into threads, boot-without-login Mac daemons,
  and enterprise org-SSO relays for child CLIs (retired December 2026).
- Mobile host administration screens (packages, providers/keys, replica rings,
  Shield routing, listener controls) and remote endpoints for intentionally
  host-local actions (external editor, Browser profile pages, worktree setup,
  listener administration, whole-host export) (settled 2026-12-11).
- AppContainer-boxing arbitrary Windows shells and non-Codex CLIs below Full
  access (dropped 2026-12-11).
- General per-CLI parity for OpenCode, Pi and ACP agents beyond the
  [reviewed Vibe operations](design/provider-runtimes.md#mistral-vibe-surface),
  and the proposed `Subscription sign-in inside the provider's terms`
  mechanism (settled 2026-12-11).
- File/event routines in text threads, `readOnlyHint` pre-suggestion, multi-repo
  submodule commits/rewinds, deferred board stack/host badges, a separate text
  background-task origin marker, and non-driver package admission through the
  provider-driver path (retired 2026-12-11).

Creating an external account, spending money, submitting to an app store,
deploying a hosted service, or weakening a hard line always requires a separate
explicit maintainer action.

### Windows Strict, phase 1

Windows Strict covers Codex folder and checkout turns at Full access (using Codex's
own elevated sandbox) and Strict Codex catalog reads (using Octant's
AppContainer launcher), alongside AppContainer confinement for Octant's
confined MCP servers. Arbitrary Windows shells and non-Codex CLIs below Full
access are not boxed in AppContainer and remain refused under Strict by name.

[Windows Strict, phase 1](design/windows-confinement.md#windows-strict-phase-1).

#### Codex's own sandbox on Windows

Windows Strict uses Codex's own elevated sandbox for Codex threads with the
documented workspace, identity, and lifecycle constraints.

[Codex's own sandbox on Windows](design/windows-confinement.md#codexs-own-sandbox-on-windows).

## Development loop

Use the pinned Bun toolchain and the repository's development and verification
commands.

[Development loop](design/host-lifecycle.md#development-loop).

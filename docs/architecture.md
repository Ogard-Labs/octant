# Octant architecture

Octant is an original, local-first desktop workspace for Chat, Work, and Code
across many AI providers. The first shipping surface is Apple Silicon macOS; Linux and Windows
desktop are the same product, sequenced in the
[Current Release Boundary](#current-release-boundary).
This is the current architecture specification. Read the relevant section for
system boundaries; use the [design index](design/README.md) for topic owners.
Edit the current rule with an approved change in the same PR.
Sections explicitly label approved designs that are not yet fully implemented.

## Overview and principles

Octant is one Electron application that hosts a Bun HTTP server, a React
renderer, and (optionally) remote clients that connect to that same server.
Everything the user cares about — Projects, threads, memory, event history,
credential references, layouts — stays on the host machine. Artifact versions
are the exception once sync is on: they are copied into a store the user owns,
not into a store Octant operates. The journal does not leave. See
[Persistence](#persistence).

Six principles are the yardstick for every product rule in the
specifications (maintainer decisions, 2026-10-31). A rule that protects none of
them is a default a person can change, not a law. Octant's purpose is a useful
place to run many agents: every provider in one place, plus tools the native
apps lack. It is not a locked-down workspace; one stricter than the native
apps gives nobody a reason to use it.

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
   ([Guardrail levels](#security-and-authority)). The first run asks which
   mode new threads start in and pre-selects Auto, never Full access
   (maintainer decision, 2026-10-31). Full access means what it means in the
   providers' own apps: no sandbox and no prompts. Outside content is only
   recorded there, and every hard line holds.
4. **Key providers run as themselves; Octant supplements them.** Claude Code,
   Codex, Mistral Vibe, OpenCode, and every other ACP agent keep their native
   tools, subagents, skills, hooks, and sandboxes inside Octant. Octant
   supplements a provider and never replaces it: any workflow that works in
   the provider's own app (Claude Code first) works in Octant, and Octant adds
   its journal, views, approvals, and guardrails on top (maintainer decision,
   2026-11-14). Where Octant cannot yet carry a provider's workflow, that is a
   recorded gap to close, not a rule; a specification states it as "not built
   yet" with its reason, never as a refusal Octant chose
   ([Key providers run as themselves](#providers)).
5. **Honesty never softens.** Octant always says what a provider or tool can
   and cannot do, and records what happened.
6. **Never stricter than the native app.** Anything a person can allow in a
   key provider's own app, they can allow in Octant, with the same or fewer
   steps, and a workflow the provider's own app carries is a workflow Octant
   carries (principle 4). Octant holds back what a native app would allow
   only for the hard lines below, the first-run rule that a new thread never
   starts at Full access (principle 3), the protected provider-account
   credentials ([Security and authority](#security-and-authority)), and Chat, a mode of Octant's
   own with no folder and no shell. Rationale (compared 2026-10-31): Claude Code offers a bypass mode,
   an automatic mode whose classifier reviews each call, its sandbox off by
   default, and merge-when-ready in its desktop app; Codex offers no
   approvals with full access, an automatic approval reviewer, and its own
   subagents on by default; other agent workspace apps start threads in full
   access and merge, auto-merge, and merge whole stacks. Those apps also send
   telemetry by default, which Octant never does (principle 2).

**Hard lines.** No setting, guardrail level, or reviewer turns these
off:

- No telemetry, no usage data, no Octant cloud; nothing leaves unless the
  person sent it or chose where it goes.
- Octant stores no forge token, never journals a secret value, and redacts
  secrets from logs, the journal, and exports. Credentials reach a provider
  only through the credential broker; Octant never injects ambient keys.
- Updates are signed and verified; anything unverifiable is refused.
- Authority is checked on the host before any side effect; a phone or web
  client never exceeds what the person allowed on the host.
- Providers report capabilities honestly and fail closed.
- The journal records every lowered guardrail, every merge, and every
  force-push, with who allowed it.
- An agent never merges or force-pushes on its own initiative: only when the
  person asked for it, or under a standing setting the person turned on.
- An agent never marks a thread Done, and a spend ceiling the person set
  holds at every level.
- Plan mode is read-only. That is the definition of Plan, not a guardrail:
  in Plan an agent may look and propose, and changes nothing in the
  workspace (the Code checkout or the Work folder), on the host, or in the
  outside world. Looking includes the page already open in the thread's own
  Browser ([Browser in Plan](design/browser-agent-tool.md#plan-mode)), and
  proposing includes an offer the person confirms (a side task, a routine)
  and a key provider's own plan hand-over: Claude Code's `ExitPlanMode` and
  Codex's proposed plan become the reply under a **Proposed plan** heading,
  and the call that would end Claude Code's plan mode is refused, so only the
  person moves the thread out of Plan
  ([Provider runtimes](design/provider-runtimes.md#native-plan-capture)).
  The one thing Plan writes is the thread's own Canvas documents
  (`octant_canvas` `create` and `revise`), because a Canvas changes only the
  thread's own document, never the checkout, the host, or the outside world;
  publishing, sharing, the artifact mirror, and replica sync of a Plan
  thread's Canvas stay refused ([Canvas](design/canvas.md)).

Every other product rule that limits what a person or an agent may do is a
default: on out of the box, lowerable by the person, and journaled when
lowered. A rule that is allowed
but not built says so ("allowed; not built yet"), so a specification never
claims a feature exists.

The design rests on a small set of invariants that every package obeys:

- **Local-first.** No Octant cloud account, relay, or telemetry is required.
  Artifact sync, when the person turns it on, uses a store that person owns.
  Octant operates none of it; an S3-compatible store is contacted only at the
  endpoint the person configured and only while the Settings › Sync switch is
  on. Remote access is host-to-device over the user's
  own network; traffic among a person's own hub and spokes there is not a
  third-party call ([Hub and spokes](design/hub-and-spokes.md), built). A
  person may also open their hub's narrow
  [public entrance](design/hub-and-spokes.md#public-entrance) to the internet
  through a front they control (the hub's Tailscale Funnel switch on their
  own tailnet, or their own tunnel or proxy) for visitor links, webhook
  triggers, and their own paired devices; it takes inbound requests only,
  adds no outbound call, and Octant runs no part of it (maintainer decision,
  2026-11-26; partly built and run only on loopback; desktop and phone apps use
  the device relay, with no WebSocket routes inside a relay or relay through a
  standby yet). Four host-initiated
  HTTPS calls exist in code: desktop update checks against a signed feed (the
  same feed serves a host the headless build it installs on a server over SSH,
  only while the person has that sheet open and no suitable build is on the
  host), managed
  device-tool update checks against the npm registry, server marketplace
  fetches when the person searches, inspects, previews, or installs from the
  catalog, calls to the public Canvas share service when the person
  publishes, updates, or revokes a public link (and the host retries a revoke
  it could not complete). Each has a Settings off switch. The switches: Public links starts
  off and off means no share-service request except finishing a revoke; marketplace off means no catalog
  request; Updates off disables automatic update checks (manual Check for
  updates may still contact the signed feed); device tools' automatic updates
  start off, and off means no registry request (a manual check may still
  contact it). An in-app
  changelog rides that update path and bundled notes rather than adding a
  separate call.
  Opening Updates reads the desktop's current local update state so the installed
  version and saved preferences appear without requesting the signed feed.
  One more call exists on any host whose person turned on Phone notifications
  (off by default, local desktop window only): the host calls Apple's push
  service (`api.push.apple.com`, or `api.sandbox.push.apple.com` when the
  person marked the build as development), `oauth2.googleapis.com`, and
  `fcm.googleapis.com` directly with the person's own Apple and Firebase
  credentials, kept in the credential store, to deliver checked v2 status
  notifications (and, for a hub with Push sender on, spokes' checked status
  notifications) to paired phones. No Octant push gateway exists, no other
  host is contacted, no redirect is followed, ten seconds at most, and every
  free-text field passes the host-side secret check before leaving
  ([Phase C: host-originated push](design/mobile-maturity.md#phase-c-host-originated-push)).
- **The server is the authority.** Every authority check (mode, Project,
  thread, provider, approval, remote principal, optional spend ceiling) runs in
  `apps/server` before a side effect. The renderer and mobile app render what
  the server says is allowed; they never decide it.
- **The event journal is authoritative; projections are rebuildable.** Commands
  append versioned events to a SQLite journal. Read models are idempotent
  projections that can be dropped and rebuilt from the journal at any time.
  _Rationale for a person-operated provider terminal_ (maintainer decision,
  2026-11-21, replacing the 2026-11-14 exclusion): keystrokes typed into a
  provider's own terminal program reach the provider directly, so its tool
  calls bypass Octant's approvals and never reach the journal. Excluding it
  also blocked workflows only a provider's own interface offers. A Code
  thread's terminal tab, or a Work task's terminal, may therefore run its
  provider's program, but only as a person-operated terminal: only the person opens or types into it, it runs
  the way the thread's turns do (outside Strict without Octant's sandbox, on
  the provider's own approvals; under Strict confined as that thread's
  terminals are), and the thread claims nothing that happens in it, so the
  journal never holds a record it does not have
  ([Workspace: provider terminal](design/workspace.md)).
- **Contracts are schema-only, domain is pure.** `@octant/contracts` holds
  Effect Schema definitions and nothing else. `@octant/domain` holds pure
  policy and state transitions with no I/O.
- **The host reads strictly; a client ignores what it does not know.**
  The host refuses unknown fields in requests and commands from any client,
  the journal, projections it rebuilds, extension payloads, and plugin
  manifests. What a provider runtime sends is read tolerantly (maintainer
  decision, 2026-11-25): an unknown message, subtype, field or value is
  dropped, or read as a neutral value, and the turn continues, because each
  runtime release adds or reorders some. The authority checks on a runtime's
  output stay fatal: a launch that reports another working directory,
  permission mode, tool server or tool than it was given, a call to a tool the
  session was not offered, a write Plan disabled that the runtime reports as
  made, an approval or question that cannot be tied to its call (never
  answered allow), and a corrupt transport (malformed framing, an oversize
  line)
  ([Provider runtimes: Reading what a runtime sends](design/provider-runtimes.md#reading-what-a-runtime-sends)).
  A client reading a host answer (a response
  body or a stream frame) decodes it with `decodeHostAnswer`, which drops fields
  it does not know, so a newer host can add an optional field without an older
  phone, browser, or CLI losing the thread. A known field with the wrong type
  still fails. Asks a person decides on (approvals, questions, and proposals,
  marked `personDecides` in the contracts) stay strict inside an answer: an
  unknown field there refuses the whole answer, so a person is never shown less
  than the ask authorizes. A thread's service offers are the one list read in
  two steps: the list decodes each offer's envelope only (its id, kind, thread
  and request time), and the kind's card decodes that whole offer with its
  strict schema before it shows or answers anything. An offer that decode
  refuses, or whose kind the client does not know, shows no card and takes no
  answer, and the thread's other offers are still asked. Versions are not
  negotiated per field.
- **Dependencies point inward.** Apps consume packages; contracts and domain
  never import apps. Provider-specific payloads stop at the provider adapter.
- **A provider question has one answer identity.** Each question in a provider
  flat question set reaches Chat, Work, and Code with a distinct request id. The
  adapter collects answers in the provider's original question order, rejects
  duplicate answers, and settles the underlying callback only when complete.
  A native grouped form instead carries the shared bounded questionnaire under
  one request identity, with its entire structural response validated before
  settling the one-use callback. Provider wire shapes stay in the adapter;
  Work keeps its sanitized text and no-path/no-URL response boundary.
- **App-owned questionnaires stay in their thread.** The provider-neutral
  `ask-user` tool can collect a bounded group of single- or multiple-choice
  answers and an optional comment. The host validates the complete response
  against the journaled ask before settling its one-use request. It conveys
  preferences, never permission. [Workspace: inline questionnaires](design/workspace.md#inline-questionnaires)
  owns presentation and submitted summaries; provider-native question adapters
  retain their existing callback contracts.
- **Capabilities are honest and fail closed.** Every provider reports what it
  supports in every mode; an unsupported capability is disabled or refused,
  never silently emulated. Claude Code, Codex, Mistral Vibe, and OpenCode are
  the first-class providers, with one promise: full native capability,
  documented. A capability may be built for Claude Code and Codex first; what
  Mistral Vibe and OpenCode still lack is listed as not built yet, not as a
  lower tier. Every other provider gets a documented degraded form, listed in
  the [provider capability matrix](#security-and-authority) ("degraded on"),
  or reports the capability unsupported. The app-managed tools below stay provider-neutral, and a seam is
  never widened for one vendor.
- **Install ≠ trust ≠ enable.** Extensions contribute nothing until each of
  those steps has been taken explicitly, and even then only within the mode,
  Project, thread, and provider policy that applies. Extension installation
  never implies trust, activation, enablement, or authority. Disabled
  components contribute no context; executable components remain quarantined
  and subject to ordinary sandbox and approval policy. Structured extension or
  plugin references cannot install, trust, enable, elevate, or bypass policy.
  The three steps stay separate by default; one confirmation may cover the
  install and the trust, or all three (built: **Install and trust** and
  **Install, trust and turn on** beside **Confirm install**), and the journal
  still holds each step as its own event.
  Skills are discovered only from valid `.agents/skills/` and
  `.claude/skills/` packages in the permitted repository ancestry (the closed
  `PROJECT_SKILL_ROOTS` allow-list), from the user-global `~/.agents/skills/`
  directory, and also from the key providers' own skill folders and any
  folder a person adds in Settings (built), all under the same activation
  ladder. Discovery reads the home folder's own `.claude` only when the person
  turns that provider's folder on ([Extensions and skills](#extensions-and-skills)).
- **Modes are server-enforced.** Chat, Work, and Code are server-enforced
  domain modes, not renderer flags. Code is always available; disabling Chat or
  Work never deletes their data. The shell presents Chat and Work as one
  visible Work mode beside Code: its new-thread composer chooses Chat (no
  folder) or Work in a folder, and the server keeps both domains unchanged.
  The server enforces Work and Code as a focus: which surfaces and tool sets
  a thread starts with, under one shared
  [guardrail level](#security-and-authority), not as different authority
  ceilings (maintainer decision, 2026-10-31). A thread keeps the kind it was
  created with; the choice never converts a thread, and moving work between
  Work and Code is a person's choice
  ([Modes](#modes-chat-work-and-code)).
- **Work and Code share one capability set.** Chat Projects are virtual,
  memory-scoped containers with no implicit filesystem or shell authority.
  Work binds one project root and Code binds one directory (each with any extra
  folders the person adds, granted the same access). Each binds its root:
  commands run OS-confined to it by default, and reaching outside its folders
  asks below Full access, is allowed at Full access, and is refused in Plan
  (maintainer decision, 2026-11-14; see
  [Approvals](#security-and-authority)). Both run under the same guardrail levels: shell, local
  command-line tools, SSH to the person's own machines, file reads and
  writes, Git, provider-native tools, subagents, routines, and Full access
  are governed identically in both. Work is for documents,
  artifacts, and local tasks, and keeps its board and Done by a person; Code
  is for coding, shows checkouts and worktrees, and keeps the objective
  delivery target. Work hides developer surfaces (Git panels, pull request and review
  surfaces, issue-tracker integrations, worktrees and checkouts) until the
  person turns them on for that Project. Defaults may differ for people who
  are not developers, such as plain-language approval prompts in Work; the
  authority never does. New threads start at the level the person picked at
  first run (or later set in Settings › Code › Access), and Plan mode is always
  read-only. Below Full access, Octant's
  own tool launches are OS-confined; one provider runtime is not yet
  (Claude outside Plan) and relies on the runtime's own sandbox, per the confinement matrix in
  [Security and authority](#security-and-authority). A provider with a
  sandbox of its own is to run in it below Full access, with Octant's sandbox
  as the opt-in Strict setting and the fallback (the Strict setting is
  built; the provider's own sandbox outside Strict is designed, not built;
  [Providers run in their own sandbox](#security-and-authority)). Every driver starts a
  Work session with its shell and Git at the thread's level, as in Code, and
  Work threads reach Full access
  ([Modes](#modes-chat-work-and-code) lists what each driver does).
- **Core capabilities are app-managed.** Browser/computer use, tests, Apple
  validation, approvals, memory, and subagents are app-managed,
  provider-neutral capabilities. Core Apple development cannot depend on an
  optional extension. App-managed is in addition to a key provider's own
  tools, never instead of them: its native subagents, web tools, and skills
  stay available beside Octant's ([Providers](#providers)).
- **New providers, tools, and capabilities are plugin-shaped.** They reach the
  system through the published seams (`@octant/provider-sdk`,
  `@octant/plugin-api`, `@octant/plugin-host`) and take no shortcut a
  third-party plugin could not take. Shipping in-tree is allowed; wiring a
  provider or tool directly into server internals, or widening a seam for one
  vendor, is not. A capability that cannot be expressed through a seam is a
  reason to extend the seam in its own change, not to bypass it.
- **Threads, boards, and Done.** Use the unified real-thread hierarchy and
  server-authoritative Work/Code boards. Chat has no board. A Code thread is
  Done when its user-confirmed delivery target is objectively satisfied, or
  when a person marks it Done as their own override. A
  Work thread is Done when a person marks it Done. An agent cannot mark any
  thread Done.
- **Remote clients never exceed what the host granted.** Remote clients never
  exceed host, mode, provider, Project, or thread authority. A hub or peer host
  acting on another host is a remote client there, held to the grant that
  host's person chose. A person's own paired device, once authenticated, is
  the person: a device the host's own person paired may do on the host what a
  local window may, on every route the private listener forwards, with no
  owner-device requirement and no extra unlock (maintainer decision,
  2026-11-12). So is an owner device: one the host's person confirmed onto
  that host's own owner list acts there as the person, with no unlock, unless
  the person requires an unlock of that device (maintainer decision,
  2026-11-30). So is an owner computer's desktop window, which presents a note
  its computer signed and is judged by that same rule for the computer
  (maintainer decision, 2026-12-01). Agents, routines, and peer hosts never
  gain that, and any other device the host knows only through the hub's
  roster keeps the hub grant
  ([Hub and spokes: owner devices](design/hub-and-spokes.md#owner-devices)).
- **Browser control belongs to the person's own device.** A device the
  host's own person paired, or an owner device the host honors as its person,
  navigates and types in the Browser as a local window does. There is no
  separate owner unlock for a Browser page: the former 60-second owner control
  path was removed when the paired-device hold shipped, and a device held to
  the hub grant is refused. Not built yet: no paired device takes the page
  over from the agent or hands it back. The owning rules are
  [A paired device holds the page](design/browser-agent-tool.md#a-paired-device-holds-the-page).
- **Privacy is about third parties.** Preserve local-first and
  privacy-preserving defaults. Add telemetry, external calls, credential
  exposure, or cloud dependencies only when the request authorizes them and the
  current specification documents the boundary. Traffic among a person's own
  devices over their private network is not an external call and may be
  generous, but it is always authenticated, encrypted, and held to the owning
  specification's rules.

Packaged macOS hosts use a restricted executable search path containing system
utilities and standard package-manager locations. `/usr/sbin` is included so
local-server discovery can invoke the system `lsof`; arbitrary inherited PATH
entries are excluded.

## Process topology

The desktop owns native windows and the local host lifecycle. The host journals events, checks authority, and dispatches work. The desktop, browser, and phone render host state under their own authenticated authority.

[Process topology](design/host-lifecycle.md#process-topology), [Packaged desktop client and host roles](design/nightly-app.md#packaged-desktop-client-and-host-roles), [Renderer startup and read budgets](design/workspace.md#renderer-startup-and-read-budgets), [Native browser broker and favicons](design/browser-profiles.md#native-browser-broker-and-favicons), [Code language services](design/language-services.md#code-language-services), [Phone app and offline demo](design/mobile-maturity.md#phone-app-and-offline-demo), [Managed runtime tool transport](design/provider-runtimes.md#managed-runtime-tool-transport), [Browser and Computer tool admission](design/computer-use.md#browser-and-computer-tool-admission), [Canvas tool discovery](design/canvas.md#canvas-tool-discovery), [Device transport and evidence](design/device-workbench.md#device-transport-and-evidence).

### Local work resource limits

The host admits work against the person's resource preferences and reports the workers it owns.

[Local work resource limits](design/host-lifecycle.md#local-work-resource-limits).

### Keeping the computer awake while agents work

The host reports active work, and the desktop holds a power assertion according to the person's choice.

[Keeping the computer awake while agents work](design/host-lifecycle.md#keeping-the-computer-awake-while-agents-work).

### Draining before an update

The host can close admission and let accepted work settle before an update.

[Draining before an update](design/host-lifecycle.md#draining-before-an-update).

### Desktop menu bar

The native menu bar shows bounded activity and sends each action through the same window authority as the app.

[Desktop menu bar](design/workspace.md#desktop-menu-bar).

### Desktop context menus

The desktop maps native context menus to actions admitted for the current surface.

[Desktop context menus](design/workspace.md#desktop-context-menus).

### Canvas documents, designs, and prototypes

Canvas documents belong to a thread or its Project. Typed data, static design frames, and running prototypes have distinct rendering and authority boundaries.

[Canvas documents, designs, and prototypes](design/canvas.md#canvas-documents-designs-and-prototypes).

### Device transport and evidence

The host admits device tools for the thread and binds returned evidence to the tool invocation and device transport.

[Device transport and evidence](design/device-workbench.md#device-transport-and-evidence).

## Modes: Chat, Work, and Code

The host enforces each thread's immutable kind. Chat has no folder or shell. Work and Code share one authority model. Work binds a Project root, and Code binds a checkout. A person controls Done, with objective delivery evidence also available in Code.

[Modes: Chat, Work, and Code](design/thread-lifecycle.md#modes-chat-work-and-code), [Work driver posture](design/provider-runtimes.md#work-driver-posture), [Provider-owned memory](design/memory.md#provider-owned-memory), [Default Projects and folders](design/workspace.md#default-projects-and-folders), [Binding a Code Project to a server folder](design/server-projects.md#binding-a-code-project-to-a-server-folder), [Repository identity](design/code-worktrees.md#repository-identity), [Brand kits and design systems](design/design-systems.md#brand-kits-and-design-systems), [Project status files](design/octant-instructions.md#project-status-files), [Taint inheritance](design/thread-data.md#taint-inheritance), [Delegation and managed child runs](design/agent-runs.md#delegation-and-managed-child-runs), [Git and pull requests](design/pull-requests.md#git-and-pull-requests-1), [Coordinator and planner threads](design/coordinator-threads.md#coordinator-and-planner-threads), [Routines and the Automation Center](design/routines.md#routines-and-the-automation-center), [Thread mentions](design/thread-messaging.md#thread-mentions), [Interrupted and usage-limited turns](design/provider-sessions.md#interrupted-and-usage-limited-turns), [Agent task display](design/thread-view.md#agent-task-display), [Web search](design/web-search-backends.md#web-search).

### Project memory

Project memory reaches threads bound to that Project. Agent proposals carry provenance and need the person's confirmation to write.

[Project memory](design/memory.md#project-memory).

### Person memory

Person memory uses typed-person provenance and applies the person's opt-outs and read scope. Cross-computer sync is a separate opt-in for enrolled owner computers.

[Person memory](design/memory.md#person-memory).

#### Repository lessons

The person previews and confirms a change to the bound repository's instruction file. The host checks its exact revision and authority before writing.

[Repository lessons](design/octant-instructions.md#repository-lessons).

### Projects with several folders

A Work or Code Project has one bound root and may grant extra folders the same thread access.

[Projects with several folders](design/workspace.md#projects-with-several-folders).

## Agent task display

Provider tasks are journaled and projected into the thread's task display.

[Agent task display](design/thread-view.md#agent-task-display).

## Tool calls in Chat and Work

The transcript projects tool activity from the host's records.

[Tool calls in Chat and Work](design/thread-view.md#tool-calls-in-chat-and-work).

### Tool-call records

A host preference controls bounded, separately stored Chat and Work tool input and output.

[Tool-call records](design/thread-data.md#tool-call-records).

### Web search

Web search follows the selected backend, mode rules, and the thread's outside-content policy.

[Web search](design/web-search-backends.md#web-search).

## Workspace shell

[Workspace behavior](design/workspace.md) owns navigation, Projects, panes,
content tabs, dock tools, and their presentation lifecycle. [DESIGN.md](../DESIGN.md)
owns their visual treatment. Those current specifications replace the earlier
shell and visual-language migration descriptions; server authority and durable
state remain owned by the architectural sections here.

### Zen assistant tool

The Zen assistant acts on the space bound to that Chat thread and window.

[Zen assistant tool](design/workspace.md#zen-assistant-tool).

## Persistence

The host's versioned journal is authoritative. Projections are idempotent and rebuildable. Artifacts sync only to a store the person chooses.

[Persistence](design/journal-and-replay.md#persistence), [Code line attribution](design/code-worktrees.md#code-line-attribution), [Untrusted-content taint](design/thread-data.md#untrusted-content-taint), [Browser captures](design/browser-captures.md#browser-captures-1), [Browser sessions](design/browser-profiles.md#browser-sessions), [Browser flows](design/browser-agent-tool.md#browser-flows), [Artifact mirror](design/canvas.md#artifact-mirror), [Artifact replicas](design/artifact-replica-sync.md#artifact-replicas), [Composer placeholder](design/thread-view.md#composer-placeholder).

## Providers

Providers reach the host through the Provider SDK. The host preserves native workflows, reports capabilities honestly, and refuses unsupported operations.

[Providers](design/provider-registry.md#providers), [Provider cloud jobs](design/provider-runtimes.md#provider-cloud-jobs), [CLI turn results and model selection](design/native-harness.md#cli-turn-results-and-model-selection), [Context and usage accounting](design/provider-usage.md#context-and-usage-accounting), [Benchmarks and Code cases](design/model-benchmarks.md#benchmarks-and-code-cases), [Compacting a session on request](design/provider-sessions.md#compacting-a-session-on-request), [Compacting a session by a rule](design/automatic-compaction.md#compacting-a-session-by-a-rule), [Work fork](design/thread-lifecycle.md#work-fork), [Harness tool egress rules](design/network-egress.md#harness-tool-egress-rules).

### Provider cloud jobs

Cloud jobs require per-instance opt-in and per-job consent. Returned evidence is normalized, with returned content treated as untrusted.

[Provider cloud jobs](design/provider-runtimes.md#provider-cloud-jobs).

### Sees images

The host admits image understanding under provider capability and the thread's spend policy.

[Sees images](design/provider-runtimes.md#sees-images).

### Context and usage accounting

Context and usage are attributed to their actual sources. The host reports unknowns and admits turns against the person's limits.

[Context and usage accounting](design/provider-usage.md#context-and-usage-accounting).

### Held standing context

A provider-owned session reuses standing context only within the recorded identity and authority.

[Held standing context](design/provider-sessions.md#held-standing-context).

### Stop reasons

A stop reason records the runtime's observed outcome. Continuations preserve thread authority and remain subject to the person's spend ceiling.

[Stop reasons](design/provider-sessions.md#stop-reasons).

<a id="native-session-anchors"></a>

The host uses a runtime-reported session anchor for continuations that require one.

[Stop reasons](design/provider-sessions.md#native-session-anchors).

### Native harness

Octant owns the harness loop, tool admission, and journaled conversation. Endpoint capability evidence governs what it can offer.

[Native harness](design/native-harness.md#native-harness).

### Harness tool egress rules

The host mediates command egress under the thread's authority. Inference travels separately.

[Harness tool egress rules](design/network-egress.md#harness-tool-egress-rules).

### Provider runtime network

Optional network limits govern sandboxed runtimes, with separate authority for inference and command egress.

[Provider runtime network](design/network-egress.md#provider-runtime-network).

## Extensions and skills

Install, trust, and enable grant separate permissions. Discovery itself grants no authority.

[Extensions and skills](design/extensions.md#extensions-and-skills-1), [Marketplace and MCP session policy](design/connectors.md#marketplace-and-mcp-session-policy), [Canvas export destinations](design/canvas.md#canvas-export-destinations), [Computer use plugin](design/computer-use.md#computer-use-plugin), [Composer window capture](design/workspace.md#composer-window-capture), [Managed device tools](design/device-workbench.md#managed-device-tools-1), [Plugin boundaries and remaining extraction](design/plugin-boundaries.md#plugin-boundaries-and-remaining-extraction).

### Plugin boundaries and remaining extraction

Public plugin seams enforce trust and activation. The extraction table records which capabilities stay in the host and which can move behind a seam.

[Plugin boundaries and remaining extraction](design/plugin-boundaries.md#plugin-boundaries-and-remaining-extraction).

## Security and authority

The host checks authority before effects. The guardrail level and Strict govern tools and runtimes, the authenticated principal sets the ceiling, and the credential broker handles secrets.

[Security and authority](design/approvals.md#security-and-authority), [Sandbox and confinement matrix](design/provider-confinement.md#sandbox-and-confinement-matrix), [Provider capability matrix](design/provider-capabilities.md#provider-capability-matrix-1), [Host reads of a bound root](design/code-worktrees.md#host-reads-of-a-bound-root), [Project and provider terminals](design/workspace.md#project-and-provider-terminals), [Terminal Browser grant](design/terminal-browser-grant.md#terminal-browser-grant-1), [Project browsing contexts, pages, and profiles](design/browser-profiles.md#project-browsing-contexts-pages-and-profiles), [Side Chat reads](design/thread-messaging.md#side-chat-reads), [Child run authority](design/agent-runs.md#child-run-authority), [Canvas design image authority](design/canvas.md#canvas-design-image-authority), [Remote client authority and pairing](design/remote-client-authority.md#remote-client-authority-and-pairing), [Provider keys and the credential broker](design/credentials.md#provider-keys-and-the-credential-broker), [Organization sign-in and cloud request signing](design/enterprise-provider-identity.md#organization-sign-in-and-cloud-request-signing), [Replica membership and endpoints](design/artifact-replica-sync.md#replica-membership-and-endpoints), [Local servers, proxy sessions, and port forwards](design/remote-server-access.md#local-servers-proxy-sessions-and-port-forwards), [Provider sign-in and account usage](design/provider-registry.md#provider-sign-in-and-account-usage), [Feed signing, publication, and fleet updates](design/release-engineering.md#feed-signing-publication-and-fleet-updates), [Secret guard](design/secret-guard.md#secret-guard), [Octant Shield](design/shield.md#octant-shield-1).

<a id="thread-secrets"></a>

The host brokers person-approved thread secrets under bounded grants and redacts their values.

[Thread secrets](design/credentials.md#thread-secrets).

<a id="linked-secret-stores"></a>

A linked store grants only the access the person approved, mediated by the host's credential broker.

[Linked secret stores](design/credentials.md#linked-secret-stores).

### Secret guard

The host protects designated files and redacts secrets under the documented coverage and gaps of each posture.

[Secret guard](design/secret-guard.md#secret-guard).

### Octant Shield

Shield's Watcher and Judge operate within the selected level. A verdict applies to the call the host admits.

[Octant Shield](design/shield.md#octant-shield-1).

## Package map

| Package                   | Responsibility                                                                                                                                                                      | Depends on                                                        |
| ------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------- |
| `packages/contracts`      | Effect Schema entities, commands, events, RPC and wire contracts; no runtime logic                                                                                                  | `effect`                                                          |
| `packages/domain`         | Pure policies and state transitions (modes, tool calls, approvals, remote access, boards, canvas, …)                                                                                | contracts, theme                                                  |
| `packages/theme`          | Semantic theme schema, presets, backgrounds, typography, importer, contrast                                                                                                         | contracts                                                         |
| `packages/provider-sdk`   | `ProviderDriver` interface, normalized runtime events, discovery, conformance harnesses                                                                                             | contracts, `effect`                                               |
| `packages/plugin-host`    | Extension manifests, component model, activation ladder, addressing, bundled skills and provider-driver plugins, Agent Plugins loader                                               | contracts, `yaml`                                                 |
| `packages/plugin-api`     | Public plugin manifest, component, and contribution schemas for third parties (re-exports contracts/extensions)                                                                     | contracts                                                         |
| `packages/host-runtime`   | Host paths, owner receipts, service lifecycle, credential broker, host OAuth runners, bridge secret, diagnostics, redaction and bounded Browser capture (shared by desktop and CLI) | —                                                                 |
| `packages/client-runtime` | Authenticated transport, per-feature clients, reconnect, remote pairing, host federation registry and merged reads                                                                  | contracts, domain                                                 |
| `packages/cli`            | `octant` binary: headless server run, service manager, status, `web` launcher, artifact install                                                                                     | contracts, host-runtime                                           |
| `apps/server`             | Authoritative control plane: routes, services, journal, projections, providers, tools, extensions, remote gateway                                                                   | contracts, domain, plugin-host, host-runtime, provider-sdk, theme |
| `apps/desktop`            | Electron shell: windows, menus, native credential-store integration, pickers, signed updates, server process lifecycle, packaging                                                   | contracts, domain, host-runtime                                   |
| `apps/web`                | React renderer for desktop and paired browsers                                                                                                                                      | client-runtime, contracts, domain, plugin-host, theme             |
| `apps/mobile`             | Expo iOS/Android remote-control client                                                                                                                                              | client-runtime, contracts, domain                                 |

Dependencies point inward: no package imports an app, and `contracts` imports
nothing first-party.

## Current Release Boundary

This section is the one statement of what the first release includes and
defers, and it owns the architectural rules behind it.

**Where the release stands (2026-11-05).** The first release is the Apple
Silicon technical preview with the provider-neutral plugin/skill marketplace.
It needs macOS 15 Sequoia or later: the app bundle declares 15.0 because the
bundled Simulator accessibility and camera tools need it, while the core
helpers declare 14.0 and are covered by the app's floor. The speech helper
declares macOS 26 and is started only there; packaging builds it with an
installed Xcode that has the macOS 26 SDK and fails without one. Macs on macOS 14
must not update past the last version released before this requirement. The
update feed does not guard against it (maintainer decision, 2026-11-22): an
older installed copy on macOS 14 can still download a newer build, through the
updater or its Install Octant Nightly button, and that build will not launch
there. Whether Squirrel keeps the existing app when macOS refuses the new one
is unverified. The guide and every release's notes say so instead.
Builds of `main` are meant to publish daily on the `preview` ring as the second
app Octant Nightly, and on-demand pre-releases of the next stable on the
`candidate` ring as Octant's Preview channel, as GitHub pre-releases named
`v0.1.0-<ring>.<date>.<build>` (until the first stable release, the newest
Preview is promoted out of prerelease to carry the public download link,
below); each carries a macOS zip, a linux-x64
AppImage and a signed per-user Windows installer. Nightly is a usable client; a scheduled or rollback Nightly run is
built and published only after its secret-free
[usable-client preflight](design/nightly-app.md#the-usable-client-preflight)
passes, and the first scheduled publication still needs a maintainer's
approval. The stable ring (a `vMAJOR.MINOR.PATCH` tag, approved
in the `stable` environment) has not been used, so Octant itself has not
shipped. The first release counts as shipped when a maintainer approves the
first stable version; daily builds stay previews. That first stable release is
the Apple Silicon build, and Linux is not part of it.

The release is signed with a Developer ID, notarized, and updates itself.
Those three are one deliverable: an updater on an unsigned app is an
unauthenticated code-delivery channel, and on macOS Squirrel.Mac refuses a
replacement that does not satisfy the running app's designated requirement. A
ring publishes a signed feed or publishes none. A local package built without
signing credentials a maintainer holds is unsigned. The headless build is
attached to Octant's candidate and stable releases only when signed with that
ring's key, and no feed lists it ([Process topology](#process-topology)).

The Octant app also ships as a disk image for first install,
`Octant-<version>-darwin-arm64.dmg`: the app, an Applications link, and a
prebuilt Finder layout (picture background, fixed icon positions, volume
`Octant`), made with `hdiutil` and files in `scripts/dmg/`, with no Finder
automation at build time. The disk image is signed, notarized and stapled on
the same condition as the app, and unsigned when the app is. The zip stays the
only artifact the update feed lists; the disk image is a download, never an
update source. Octant Nightly builds no disk image.

GitHub's latest release carries the public download link,
`https://github.com/Ogard-Labs/octant/releases/latest/download/Octant-darwin-arm64.dmg`.
Only stable may hold it once the first stable release exists; until then the
newest Preview holds it (maintainer decision, 2026-11-22). Only a last release
job, `scripts/publish-latest-download.sh`, moves the link: release creation
stays off latest. It runs only after every build row has published, refuses
a disk image that is empty or not fully uploaded, attaches that image a second
time under the fixed name `Octant-darwin-arm64.dmg`, checks the copy, and then
marks the release latest. A new copy is uploaded under a temporary name and
checked before it replaces an earlier one, so a failed replacement leaves the
old copy serving. A Preview builds as a GitHub prerelease and stops
being one only when this job promotes it, because `releases/latest` skips
prereleases. A promoted Preview stays a non-prerelease after stable takes the
link, so the job orders releases by tag, never by the prerelease flag. The
Preview and stable promotion jobs share one concurrency group; when three
overlap, GitHub cancels the one still waiting, and rerunning that job is
safe. A candidate
after the first stable release, or a release older than the one holding the
link, is left as it is, so rerunning an old run's job cannot move the link
backward. Re-promoting the release that holds the link changes nothing.
Nightly builds and the `feed-*` mailbox releases stay prereleases, so the
link never resolves to them. Whether an unauthenticated download of that URL
works is verified only after a real release, not by the workflow's tests.

Cross-platform desktop (macOS, Linux, Windows) remains authorized: the Linux
desktop shell, then the Linux AppImage with its signed feed, then Windows.
Work and Code run on Windows at Full access with the sandbox off (step 3 of
the [Windows sequence](#current-release-boundary) below; maintainer request,
2026-11-15), and below Full access with the provider's own approvals and no
Octant sandbox claimed, under
[Windows below Full access](#current-release-boundary) below (partly built);
Strict at every level, and Full access with the sandbox kept, stay refused
there until the Windows confinement launcher has run a real provider on a
person's Windows machine. Finding and removing worktrees on this computer is
authorized on Windows hosts too (maintainer request, 2026-11-11): it runs
host-side Git and file operations a person confirms, starts no agent, and so
does not lift that confinement gate. Everything on the work board is in scope for the first
proper preview release (maintainer decision, 2026-11-06, which replaces the
2026-10-26 post-preview track): mobile maturity (Android internal builds,
redacted push, capture and voice, public store distribution), a full LSP /
extension host / debugger companion, enterprise directory OAuth and cloud-IAM
provider identity, disposable Linux desktops for headless hosts, third-party
provider-driver plugins, and the terms and privacy documentation for MIT self-hosted distribution
(final legal publication review remains required). There is no separate post-preview track.
Public store distribution, the Windows sequence below, and the full
LSP / extension host / debugger companion are release-scope choices the
maintainers schedule, not safety rules; none of them protects an invariant by
itself.

**Windows below Full access** (maintainer decision, 2026-11-16; partly built,
as the end of this paragraph says; this widens the release boundary above). On Windows the levels below
Full access are allowed using each provider's own approvals and, where it has
one, its own sandbox, with no Octant sandbox claimed: the mode picker and the
thread say that Octant's sandbox does not run there, and Strict, which needs
it, stays unavailable on Windows until the confinement launcher has run a
real provider. The Claude, OpenCode, Pi and ACP agent families are to be
built on Windows, and Project actions are allowed there, run in the terminal
shell Settings › Code names. Plan stays read-only through the provider's own
plan mode, and an Octant tool keeps its own refusals. Rationale: a person on
Windows gets the same provider behaviour the provider's own CLI gives there;
claiming a sandbox Octant cannot enforce would be the dishonest part, so the
picker names what is missing instead of refusing the level.

Built (2026-11-16, updated 2026-11-21 for [Windows Strict, phase 1](#windows-strict-phase-1)):
a Work or Code provider turn on Windows below Full access starts outside Strict
with the provider's own approvals, every ask still answered and journaled on the
server (`hostProviderTurnRefusal` in the domain's `guardrailPolicy.ts`). Under
[Windows Strict, phase 1](#windows-strict-phase-1) (**Partly built** —
implemented and verified in hosted Windows CI, pending Gate 5 real standard-user
Windows 11 desktop smoke), the shared Strict control is accepted on Windows for
Work and Code at Full access on a verified native Codex runtime through the
packaged AppContainer and Job Object launcher (`octant-windows-confine.exe`).
Every other Windows Strict case — Chat, Plan, levels below Full access, every
other provider family, provider shims, and Octant-operated tools — keeps
refusing by name before anything is journaled or started, and so does the legacy
Full-access-only sandbox choice without Strict.
The mode picker offers those levels with the line "On Windows the provider's
own approvals decide; Octant's sandbox does not run here", and shows them
unavailable on a Strict thread. Each provider launch decides again from its
own mode, level and Strict value (`windowsProviderLaunch`), so no earlier
launch or cached read admits another: Claude, Codex, OpenCode, Pi and the ACP
agents start unconfined there, read their version unconfined, and are stopped
with their whole process tree, each launch keeping its ownership receipt. A
launch that does not carry its Strict value is Strict. Below Full access an ACP
launch whose person turned the agent's own setup off is refused, with a reason,
wherever the profile holds setup back, since no sandbox can hold that setup back
there (maintainer decision, 2026-11-22;
[Windows launches](design/provider-runtimes.md#windows-launches)). Codex below Full access
is told to keep its own sandbox (`workspace-write`, `read-only` in Plan) with
its own approvals rather than an external one; a Codex or OpenCode process
started outside Strict is never reused by a Strict session at the same level.
Project actions run there in the terminal shell Settings › Code names.

Built (2026-11-18, maintainer request: providers and Octant's tools on
Windows work as on macOS and Linux, restricted no more than in other agent
workspaces there):

- **Chat.** A Chat thread keeps no folder and no shell. On Windows outside
  Strict it starts unconfined on every provider family (maintainer decision,
  2026-11-19: outside Strict, the provider's own rules apply and Octant adds
  none of its own), except an ACP agent whose own setup is turned off while it
  holds back setup in the home folder, which is refused with a reason
  (maintainer decision, 2026-11-22): Codex, whose Chat threads get no execution environment and
  start with the shell, image, plugin and app features off on every platform;
  Pi, which starts in Chat with no built-in tool, no extension and none of the
  person's resources; Claude, whose Chat session on Windows holds no file or
  shell tool at all (`Read`, `Grep`, `Glob`, `LS`, `Edit`, `Write`,
  `NotebookEdit`, `Bash` and its task tools are left out of the session's tool
  list), where elsewhere those tools ask and are declined inside Octant's
  sandbox; OpenCode, which launches unconfined with a deny-everything Chat
  permission ruleset of its own (`*` denied, keeping only Octant's session tool
  bridge and 2.x `question` open) and no Octant isolation; and ACP agents,
  which launch unconfined on their own permission handling with no Octant
  isolation. Provider cards and Settings capability copy state honestly that on
  Windows outside Strict OpenCode's own permission rules, not Octant, keep its
  file and shell tools off in Chat (and its command templates and plugins run
  as they do in OpenCode itself), and that an ACP agent's own permission
  handling, not Octant confinement, applies in Chat. Chat under Strict is
  refused on Windows like every Strict launch there ("Strict needs a sandbox
  Windows doesn't have yet").
- **Octant's own terminals and harness shell.** Outside Strict they run on
  Windows unconfined at every level: a thread or Project terminal, which the
  person types into, opens the configured shell at every level but Plan, and
  the harness shell runs each command in that shell, still asking the person
  below Full access as it does elsewhere (`resolveThreadElevation`). Under Strict, or with the sandbox kept at Full
  access, they refuse before anything is journaled or started
  (`hostSandboxRefusal`, read with the thread's resolved Strict value; work
  that names no thread counts as Strict), and a harness command is refused
  at the moment it runs, so Strict turned on mid-turn holds the next one. A
  Windows command has no Octant egress rules or registered-server relays,
  having no sandbox to hold them to, and a child run without network
  authority runs no command there. The Code thread terminal elsewhere keeps
  the confinement it has at every setting.
- **App-managed tools for OpenCode and the ACP agents.** A Windows launch
  has no Octant sandbox, so it reaches the host's loopback tool bridge (an
  HTTP endpoint opened only with its per-bridge bearer token) directly, and
  the tools are reported and offered there as on macOS and Linux
  (`appToolBridgeReachesLaunchOn`); no named pipe or relay is needed.

Also in scope, each design-first (build it only once its owning specification
documents its authority, privacy, and release boundaries):

- Remote SSH development environments (maintainer decision, 2026-10-31,
  replacing the 2026-10-29 out-of-scope rule): a Code or Work Project bound to
  a folder on a registered server is built ([Server Projects](design/server-projects.md)).
  An agent in a local Project reaches another machine with `ssh` through its
  shell with the person's own SSH agent and configuration
  ([Modes](#modes-chat-work-and-code)).
- A hub-and-spoke topology on a person's own devices (maintainer decision,
  2026-10-28): one Octant server (running without the desktop app and serving
  the web app over a private network such as Tailscale) enrolls the person's
  other computers and phones, introduces them, fails over to a standby, and
  runs their wake and push services, including a self-hosted wake service
  ([Hub and spokes](design/hub-and-spokes.md#wake-service)). A person can
  move a thread from one member to another before a planned shutdown
  ([moving a thread](design/hub-and-spokes.md#moving-a-thread-to-another-member)),
  and start and manage a coding session on whichever member they choose from
  any window, phone or browser connected through the hub, while each member
  keeps running and authorizing its own work and the hub carries no session
  traffic (maintainer decision, 2026-11-19; designed, not built;
  [The hub coordinates](design/hub-and-spokes.md#the-hub-coordinates-each-member-runs-its-own-work)). An
  Octant-operated wake service is not in scope. The hub may open one narrow
  [public entrance](design/hub-and-spokes.md#public-entrance) through the
  person's own front for read-only or comment-only visitor links to one
  thread, signed webhook triggers that start a defined routine on a spoke,
  and an end-to-end encrypted channel for the person's own paired devices,
  with failover to the standby (maintainer decision, 2026-11-26, replacing
  the private-only rule for these routes; partly built and run only on
  loopback; desktop and phone apps use the device relay, with no WebSocket
  routes inside a relay or relay through a standby yet). An
  Octant-run relay or tunnel is not in scope; phone push for the store build
  stays on the minimal push gateway.
- Connectors (MCP servers added by hand, imported from other tools on this Mac,
  signed in to, or chosen from the bundled catalog): user-added packages
  through the published seams and the credential broker, never a hosted
  service ([connector rules](#extensions-and-skills)).
- A Code thread's own Git and pull-request work (push, draft, ready, stacked,
  and force-with-lease on its own branch, a plain force-push the person asks
  for, title, body, labels, comments and review replies, close or reopen
  with approval, and merge, auto-merge, or a stack merge the person allowed), a
  person's merge from any of their windows, phone, or web client, and
  host-local routines (Automation Center, Chat routines included), under the
  rules in [Modes](#modes-chat-work-and-code). Built: a fast-forward push;
  opening a draft, ready, or stacked pull request and editing its title, body,
  or draft state; a person's merge of one pull request from a local window; a
  person's approval or request for changes there; an agent's merge on the
  person's request in the turn, after the person approves that one merge; an
  agent's merge on a Project setting or routine; the Merge when ready and
  Auto-fix switches the person turns on there; and a thread's watch on its own
  pull request, which needs no approval (maintainer request, 2026-11-12).
  The rest of the allowed
  actions are not built yet.
- Short video clips from a video provider the person set up, through video
  driver plugins on the same seam pattern as image generation and the same
  card with the price shown, on the person's own provider key with no
  Octant-operated service ([Video generation](design/video-generation.md);
  approved 2026-11-22 with Gemini Omni Flash, Runway and fal as first-party
  drivers; being built).
- Linked external secret stores, built for the 1Password CLI
  ([linked secret stores](#linked-secret-stores)): a pointer in the credential
  broker, the value fetched at use and never kept.
- The [guardrail levels](#security-and-authority) and the
  [key providers' native features](#providers). Built in Code: Ask first,
  Accept edits, Auto (with the key CLI providers' own reviewers), Plan and Full
  access. Built in Work: Auto, Ask first, Accept edits, Plan and Full access.
  [Octant Shield](#octant-shield) is in scope; its Judge is built for every
  runtime that routes approvals through Octant, and its Watcher for the
  results Octant hands a model.
- Recovering after a crash or reboot without the terminal (maintainer
  decision, 2026-11-12): projection-only damage rebuilds at startup, other
  refusals open the desktop recovery screen, and a default-off background host
  and open-at-login item keep the host available
  ([process topology](#process-topology)), the desktop keeps local crash
  records (an unwatched host keeps its own at its next start), the next
  start's notice names them, and the recovery screen saves a support bundle.
  Code thread and Project terminals, debug sessions, saved Project action runs
  and the person's Browser page a restart ended are offered back: the first four
  through their ordinary start, the page through a **Reopen page** control that
  opens a blank page in the same profile
  ([Browser sessions](#browser-sessions);
  [Decisions and requirements](design/decisions.md#recovering-after-a-crash-without-the-terminal)).
- Public Canvas links, under
  [Canvas public links](design/canvas-public-links.md), served by the
  self-hostable reference app at `apps/share` in this repository. Ogard Labs
  operates no share-service instance; each user runs one or points Octant at
  another service they choose.

Out of scope: a merge or force-push an agent starts on its own initiative,
cloud scheduling, an Octant-operated hosted service, Apple physical devices,
and App Store Connect upload, submission and release (maintainer decision,
2026-10-29: Octant drives the iOS Simulator only, and an agent that needs a
device or the store uses its own provider tools).

The authorization covers design and implementation. Creating an account,
spending money, submitting to a store, deploying a hosted service,
or weakening an invariant each still needs a separate explicit action
by a maintainer. Existing scoped exceptions remain documented in this
architecture.

**Scope hold** (maintainer request, 2026-11-12). Bots, the Nightly shared-host
client, public Canvas links, and Browser upload and download manifests take no
new scope until [the Full access rule](#security-and-authority) is built. What
is built or specified for them stays as it is. The hold on the Windows building
blocks is lifted (maintainer decision, 2026-11-14): Windows work takes new
scope again under the sequence and confinement gate below. Work and Code run
there at Full access only (step 3).

Also out of scope, kept on 2026-11-14: physical phones and tablets and
app-store upload (above). A person-operated provider terminal, excluded on
2026-11-14, is in scope since 2026-11-21; its rationale sits beside [the
journal principle](#overview-and-principles).

Desktop is one product on macOS, Linux, and Windows; platform differences are
fail-closed posture, never a second app. The desktop process owns its local
server on every OS. server. The sequence is the Linux desktop shell, then the Linux
AppImage with its signed feed, then Windows. Windows packaging, installer,
feed, and packaging CI work may start now (maintainer decision, 2026-11-06,
which lifts the 2026-10-16 ordering gate that held Windows until the macOS
preview had shipped and a Linux self-update from the signed feed had been seen
on a real image). That ordering was a release-scope choice, not a safety
rule. The Linux signed-feed update path is still the shared trust root for
every non-macOS platform, so a Windows feed builds on it and is not trusted
before the path has been exercised on a real image. Windows x64 QA packaging uses a matching native build host and emits a portable
ZIP through `OCTANT_PACKAGE_TARGET=win32-x64`. The hosted Windows job rebuilds
native dependencies and verifies them inside the packaged Electron runtime.
The archive builds the existing native Windows owner and credential helper
from source and includes only `resources/native/octant-windows-host-owner.node`
and `resources/native/octant-credential-helper.exe`. The build uses the locked
node-gyp dependency to verify the official Node-API SDK before CMake compilation;
QA readers and build directories never enter the archive. Packaged Electron
loads the native owner without acquiring a profile, and the credential fixture
uses only owned synthetic entries and verifies their removal.
This unsigned QA archive is not an installer, a usable Windows release, or an
enabled signed-update channel, and no workflow publishes it to a release;
native host admission and credentials remain separate prerequisites. The
release form is the signed per-user installer of step 5 below. Windows Work and
Code provider turns below Full access run with the provider's own approvals and
no Octant sandbox claimed
([Windows below Full access](#current-release-boundary), partly built); the
confinement port still refuses Windows unless its caller opts into the dormant
launcher, which no production caller does, so every launch that would need
Octant's sandbox (Strict at every level, including Octant's own terminals and
commands, and a kept sandbox) fails closed there. Simulator and the Apple
workbench stay macOS-only. Window Glass draws Windows 11's Mica (22H2 and
later) where macOS draws Liquid Glass or vibrancy; Linux keeps an opaque framed
window ([DESIGN.md: Translucency](../DESIGN.md#translucency)).

**Windows sequence** (maintainer decision, 2026-11-14). Each step is its own
deliverable and keeps every gate above:

1. Built: the [secret guard](#secret-guard) names the Windows locations and
   refuses a path it cannot judge, and the platform-independent domain and
   contract suites also run on a hosted Windows runner (not a required check
   until they have been seen green there).
2. A Windows confinement design for the confined launches (process, file,
   and network boundary equivalent to Seatbelt and Bubblewrap, with the
   secret guard as an OS rule), approved and documented here before any
   guarded level is admitted. Until then every guarded level stays refused
   on Windows.
   Partly built: the design below is documented and its launcher is built
   dormant (maintainer decision, 2026-11-15). It has run only on a hosted
   Windows runner, so every confined Windows launch stays refused; provider
   turns below Full access run unconfined with the provider's own approvals
   instead, under [Windows below Full access](#current-release-boundary).
3. Work and Code at Full access on Windows. Partly built (maintainer request,
   2026-11-15: build it now, without waiting for the launcher):
   - **The level gate.** A Work turn, a Code turn and every Code operation on
     a thread (terminal, tests, and the rest) on a Windows host run outside
     Strict, at Full access with the sandbox off and, since 2026-11-18, at
     every level below it. A provider turn below Full access runs
     outside Strict with the provider's own approvals
     (`hostProviderTurnRefusal`, under
     [Windows below Full access](#current-release-boundary)); Octant's own
     operations under Strict or with the sandbox kept are refused on the
     server before they are journaled or start a process, with the reason
     that Windows has no Octant sandbox yet (`hostSandboxRefusal` in the
     domain's `guardrailPolicy.ts`, read with the thread's resolved Strict
     value). The gate reads the level the work runs at: a Work
     turn's level clamped to its caller's ceiling, a Code turn's composer
     level, recorded start or coordinator Plan clamped to the thread, and a
     live turn's narrower posture, never only the thread's stored level. A
     Code command that only journals (creating, renaming, moving a thread) and
     host-side Git a person confirms are not process launches and run at any
     level. The mode picker reads the host's reported platform: it offers each
     guarded level with the provider's-own-approvals line, shows them
     unavailable on a Strict thread with the Strict reason, and shows Keep the
     sandbox unavailable with its reason; the one-time Full access warning
     shows as on every platform.
   - **Terminals.** A Code or Project terminal on Windows opens the shell
     Settings › Code › Terminal shell names (`windowsTerminalShell`): Windows
     PowerShell by default (`System32\WindowsPowerShell\v1.0\powershell.exe`),
     PowerShell 7 (`%ProgramFiles%\PowerShell\7\pwsh.exe`) or Command Prompt,
     each by absolute path with its own arguments (`-NoLogo`, `-Command`;
     `/D /S /C`), never a guessed POSIX shell and never POSIX `-l`. It runs
     unconfined outside Strict at every level but Plan, and is refused under
     Strict or a protection policy (a launch that does not carry its Strict
     value counts as Strict), through node-pty's ConPTY, with the
     inherited environment names a Windows shell needs (`SYSTEMROOT`,
     `USERPROFILE`, `PSMODULEPATH` and their kin) added to the terminal's
     allowlist. A Project action runs in that shell, written in its own words
     (`Set-Location -LiteralPath '…' -ErrorAction Stop` then the action's
     lines in PowerShell, `cd /d "…" && …` in Command Prompt, which runs only
     the action's first line), and is refused before it is journaled when the
     configured shell is none of the three. Close confirms the stop by the shell's pid, because ConPTY
     reports a shell's exit about 25 seconds after the process ends
     (measured on `windows-2025`).
   - **Ownership receipts.** An owned process's identity on Windows is its
     pid and creation time, read through System32's Windows PowerShell with
     an exact argument list and no shell
     (`(Get-Process -Id <pid>).StartTime.ToFileTimeUtc()`), so a reused pid
     never matches. The read may take 60 seconds, because Windows
     PowerShell's first start on a fresh machine is slow and a failed read
     fails the receipt, which stops a live harness command. Provider runtimes and terminals keep their receipts there
     as elsewhere, and so do the harness shell's Windows commands (supervisor
     `windows-harness-shell`, beside the other harness receipts). A host
     restart finds and stops what it left behind, through the tree stop, and
     a receipt whose process cannot be shown stopped is kept for the next
     start instead of holding up this one. Without the identity every receipt
     failed on Windows, and a provider launch, which waits for its receipt,
     never started. A tree stop that has not answered within 10 seconds
     counts as failed, and a harness command whose stop failed ends its call
     10 seconds later as timed out or cancelled, marked cleanup-uncertain,
     rather than leaving the call waiting.
   - **Process-tree stop.** Windows has no process groups, and
     `ChildProcess.kill` there ends only the root. Every stop that signals a
     process group elsewhere (each provider family's runtime, owned-process
     receipts, agent runs, terminals, repository tests and scaffolds,
     language servers and debug sessions) ends the whole tree on Windows with
     `System32\taskkill.exe /PID <pid> /T /F`, run by absolute path through no
     shell (`process/windowsProcessTree.ts`). Rationale: the launcher's
     `--full-access` job object would end a tree that re-parented itself too,
     but it is not packaged and has not run on a person's machine; taskkill
     follows parent links, so a descendant whose parent already exited
     survives it, a residual recorded here.
   - **Paths.** Provider launches at Full access take the thread's folder and
     the OS temporary directory (`os.tmpdir()`), never `/tmp`; terminal paths
     are judged by the host's own path rules.
   - **Providers.** Every provider family (Claude, Codex, OpenCode, Pi and the
     ACP agents) reads its `--version` and starts unconfined on Windows at
     Full access with the sandbox off, and below Full access outside Strict
     (maintainer requests, 2026-11-15 and 2026-11-16): the runtime the read
     precedes has the same reach, and the confined read has no Windows form.
     The decision is made per launch, from that launch's own mode, level and
     Strict value (`windowsProviderLaunch`), so no earlier read or cached
     result admits another launch; Strict at every level (Chat included) and a
     kept sandbox are refused by name, and the server gate above refuses
     those turns first. A read that serves no one thread (Codex's model
     catalog lease, OpenCode's and an ACP agent's readiness check) runs
     unconfined only while
     the host's new threads run with no Octant sandbox: neither Settings ›
     Code's default nor Work's on Settings › Chat & Work is Strict, or either default is
     Full access with the sandbox off (`hostReadsProviderCatalogUnconfined`),
     and is refused otherwise. A version read keeps a Windows host's `Path`,
     `SystemRoot` and profile names whatever their case, and its tree is
     stopped when the read settles. A Windows launch takes no egress proxy
     and no registered-server folder, having no Octant wall to hold them to.
     Pi links its sign-in files into its managed home with a hard link where
     Windows refuses a standard account a file symlink.
   - **npm shims.** A provider installed by npm is a `.cmd` shim, which
     Windows starts only through a shell, which Octant never uses for a
     provider. The shim is read instead (`windowsProviderProgram.ts`): its
     last quoted `%dp0%` path is the program it starts, a `.exe` started
     directly and a `.js` script started with the `node.exe` beside the shim,
     else the first on `Path`, as the shim itself does. Settings naming npm's
     extensionless script or its `.ps1` means the `.cmd` beside it. A shim
     Octant cannot read a program from, or a script with no `node.exe`, is
     refused with the reason, naming the `.exe` to point Settings at (for
     Codex, the `codex.exe` its package carries).
   - **Harness shell.** The Octant Harness's shell tool on Windows runs each
     command, at Full access and, outside Strict, below it (since 2026-11-18;
     before then the composition still routed a Windows lead's commands to
     the POSIX sandboxed shell, which refused every one), in the terminal
     shell Settings › Code names
     (Windows PowerShell by default) from a `.ps1` (`-NoProfile
-NonInteractive -ExecutionPolicy Bypass -File`) or `.cmd` script in its
     own script folder, with the Windows names a shell needs in its
     environment, and ends the command's tree on timeout or cancellation. A
     command's failure reaches the result: PowerShell running a `-File`
     script reports exit 0 when a native program inside it failed, so the
     script ends with the last native program's exit code when one set it, 1
     when the last command failed, and 0 otherwise, and a cmdlet's error stops
     it with exit 1 (`$ErrorActionPreference = 'Stop'`). In Windows
     PowerShell 5.1 a native program's error output the command redirects
     itself (`2>&1`) counts as such an error, which can read a success as a
     failure, never the reverse. A Command Prompt script ends with
     `exit /b %errorlevel%`. A command that ends before its identity is
     read needs no receipt and keeps its result; only a live command whose
     receipt cannot be kept is stopped and reported unavailable. The tool
     keeps its name, and a Work or Code lead on a Windows host is told
     which shell runs its commands (Windows PowerShell 5.1, PowerShell 7 or a
     Command Prompt batch script), read from the same setting. Under Strict
     or with the sandbox kept a command is refused when it runs, with the
     reason, and nothing starts.
   - **Tests, scaffolds, language servers and debug sessions** (since
     2026-11-18; before then each was refused on Windows, its runner or
     launch policy admitting only a Seatbelt or Bubblewrap capsule and owned
     process groups) run unconfined outside Strict, as a thread terminal
     does, and are refused under Strict with the reason. A repository test
     or scaffold starts the program it names with no shell, a bare name
     found on `Path` with `PATHEXT`'s extensions and an npm `.cmd` shim
     read for the program it starts (as above), with the Windows names a
     program needs in its environment, and ends its whole tree on timeout
     or cancellation. A scaffold's generator counts as installed when
     `Path` holds it under one of `PATHEXT`'s extensions (`bunx.exe`), as
     Windows finds it. A
     [language server](design/language-services.md#launch-classes), a
     Project's own toolchain copy among them, starts for a thread outside
     Strict (`decideLanguageServerLaunch` answers confinement `none`);
     `repo-tooling` still needs the person's start and approval and gets no
     egress proxy, having no wall to hold it to, and a crash restart is
     held to the watched thread's Strict value as it is then. A
     [debug session](design/language-services.md#approval-and-starting),
     the agent's `octant_debug` tool included, starts after the level's
     confirmation on the open network, its child connecting on loopback,
     and ends when Strict turns on. Each keeps its receipt, private cache
     or state folder, and the tree stop. A server's or session's receipt
     (and a session's state folder) goes only once the tree stop ran and the
     root was seen to exit (`stopWindowsTreeConfirmed`); a failed or
     unconfirmed stop keeps them, so a restarted host still stops the tree,
     and the stop is tried again when the root exits.
   - **Not yet on Windows.** A Chat thread on OpenCode or an ACP agent
     (above), and every launch under Strict at any level or with the
     sandbox kept, until the confinement launcher has run a real provider
     on a person's Windows machine.
     A provider that starts no local process before its
     turn (an Octant Harness model over an endpoint) runs turns there
     outside Strict, at Full access and below it, with Octant's own file
     tools and the harness shell.
   - **Evidence.** The level gate, the picker, the settings and the launch
     rules are tested on Linux CI with the host's platform set to Windows.
     The `server-windows` CI job runs against real processes on
     `windows-2025`: the tree stop (a PowerShell root and the program it
     started both end), a running process's identity read twice alike and
     its receipt kept and removed, a live shell stopped from its receipt when
     the terminal port starts again, a long harness command a "crashed" port
     left running stopped from its receipt by a fresh port, the production Codex driver reading its
     catalog through a runtime registry that keeps receipts, a failed native
     program, cmdlet and Command Prompt command each reported as a failure, a PowerShell terminal below Full access outside Strict that writes a file
     and a live one that close ends, the harness shell running a turn's
     PowerShell command that writes a file in the checkout and returns its
     output and ending a timed-out command's tree, and a fake Codex app-server
     compiled to a Windows program (`bun build --compile`) started at Full
     access and at a guarded level outside Strict with an unconfined version
     read, started through an npm `.cmd` shim by the program it names, refused
     under Strict and with a kept sandbox, and its catalog read only for a host
     whose new threads run unconfined; fake Claude and OpenCode runtimes
     compiled the same way read their version, and OpenCode starts at Full
     access and outside Strict and is stopped with its tree; fake Pi and Kilo
     ACP runtimes compiled the same way start at Full access and below it
     outside Strict (Pi in Chat too) with an unconfined version read, the
     Kilo agent answering ACP's `initialize`, are stopped with their tree, and
     are refused under Strict, a Kilo Chat thread by Chat's reason; a
     repository test outside Strict runs a real program and returns its output
     and exit code, and a timed-out one is ended with the program it started;
     and a language server and a debug adapter start unconfined, answer on
     their pipes and are stopped. Chat on
     Codex and Claude, the harness shell's level routing and app-managed tools
     on Windows, and the language server, debug and test launch policies under
     Strict, are tested on Linux CI with the host's platform set to
     Windows. A whole Work, Code or Chat turn through a real provider on a
     person's Windows machine has not run.
4. The `octant` CLI on Windows: native host paths, a browser opener that runs
   no shell, and a service manager equivalent. Partly built (maintainer
   request, 2026-11-15); detail in the next paragraph. It has run only on a
   hosted Windows runner, whose account holds an administrator token, so a
   standard account and a person's Windows machine remain unverified.

**Windows CLI** (step 4). The CLI opens Octant's host through the native
profile the desktop app and server use (`%LOCALAPPDATA%\Octant\hosts\octant`,
from the known-folder lookup, never an environment string), so all three share
one host; the generic POSIX host paths still refuse `win32`, and
`OCTANT_DATA_DIR` and `OCTANT_LOGS_DIR` refuse as they do for the server. It
loads the native binding from the same `native` folder the server it starts
loads (four folders above each module), and talks to the owner over the
authenticated native pipe. `octant server start|stop|restart|status|enable|
disable|logs|run` and `octant web [--no-open]` run there; `web` attaches to a
running host only and sends the bridge secret only to the address the native
host-info projection names for the owner the pipe authenticated. Every other
command, `--pair`, the headless `install|upgrade|uninstall` and the hub role
refuse by name on Windows.

- **Browser.** A launch link opens through
  `%SystemRoot%\System32\rundll32.exe url.dll,FileProtocolHandler <link>`,
  started directly with no shell, and only for plain http(s) to loopback
  with no user info. `cmd /c start` would read `&`, `^` and `%` in the link
  as command syntax, and Explorer splits its argument at commas.
- **Service.** The service is a `REG_SZ` value named `Octant` under
  `HKCU\Software\Microsoft\Windows\CurrentVersion\Run`. The desktop registers
  its windowless launch from General. The CLI writes its own `server start`
  command with `reg.exe`, quoting each argument for Windows' standard
  argument parsing. CLI install and enable write the entry, disable removes
  it, and uninstall stops the host and removes it. The server reads the entry
  for lifecycle Settings and `octant server status`. The desktop switch also
  checks whether Windows Startup Apps allows its registered executable and
  arguments to launch. The server lifecycle controls direct the person to
  `octant server enable` and `octant server disable`. Settings' restart is
  unavailable too and names `octant server restart`: a drain would leave the
  host down until sign-in, since the value restarts nothing. The host's
  native service-policy record is not consulted on Windows. Start launches the server entry hidden and detached and returns
  once the native pipe authenticates its owner, or fails when the process
  exits first. Stop sends the authenticated graceful stop and, only when the
  owner outlives it by ten seconds, ends the owner's whole process tree with
  `taskkill /PID <pid> /T /F`, using only a PID the pipe has just
  authenticated (PID and process birth) and never one from an unanswered
  record. Status reads the Run value and the native lookup.
- **Why a Run value rather than a Scheduled Task.** Writing the current user's
  Run key needs no administrator rights or logon-type privilege on any
  Windows edition, while an at-logon task created through `schtasks.exe` can
  need elevation, and an interactive-token task cannot run from a
  non-interactive session such as a hosted runner. The Run value only has to
  start the host at sign-in; start, stop and status go through the native
  owner either way. The cost: nothing restarts a Windows host that exits
  unexpectedly until the next `octant server start` or sign-in, where launchd
  and systemd restart it, and a process the host started whose parent already
  exited is outside the tree `taskkill /T` ends.
- **Evidence.** The `Windows CLI service lifecycle` workflow builds the native
  binding and credential helper beside the checkout and drives the real CLI
  on `windows-2025`, under the owner reader's restricted token whose default
  owner is the user (the runner's elevated token is refused by the profile
  check, as an elevated prompt is): it checks the resolved profile folders, the refused data
  override, a ready start under the Run value with its exact command line, a
  `/health` answer with storage ready, a minted `web --no-open` link, status
  diagnostics and the service log over the pipe, a stop that leaves no
  process of the host's tree and clears its published address, disable and
  enable of the Run value, and an uninstall that stops a running host.

5. An installer, Authenticode signing, and a signed update feed that builds
   on the Linux signed-feed trust root once that path has been exercised on a
   real image; the unsigned QA ZIP stays QA-only. Partly built (maintainer
   request, 2026-11-15: build it now, with the signing certificate in Azure).
   The installer and signing are built and the feed is signed and published;
   the app does not read the Windows feed yet, because the Linux path it
   builds on has not been exercised on a real image. Detail below.

**Windows installer and signing** (step 5).

- **Installer.** An NSIS installer (`scripts/windows-installer/octant.nsi`,
  built by `scripts/package-windows-installer.ts` from the packaged
  `win32-x64` directory) installs for the current user only: its manifest
  asks for no elevation, it writes only
  `%LOCALAPPDATA%\Programs\<product>` (a fixed location, so an update always
  finds the copy it replaces), a Start menu entry and an Apps list entry under
  `HKCU`, and nothing machine-wide. `/S` installs silently. The data folders
  (`%LOCALAPPDATA%\<product>`, `%APPDATA%\<product>`) are never touched. The
  uninstaller deletes exactly the files its version installed, then each of
  their folders only if empty (never a recursive delete), the Start menu and
  Apps list entries, and the `octant:` link and login item the app registered,
  only while they still name this copy's program; it refuses to act from
  anywhere but the fixed location. An install or uninstall waits up to a
  minute for the installed program to stop running (a window or a host), then
  refuses and changes nothing. Installing over an existing copy first runs
  that copy's own uninstaller in update mode, which keeps the Start menu and
  Apps list entries. A package path containing `$`, a quote, a control
  character, or one that would pass 259 characters under the longest
  possible user profile refuses the build. NSIS 3.11 is fetched per job and
  pinned by SHA-256, because the hosted Windows images carry none.
- **Signing.** Every Windows program in a release is signed with Authenticode
  through Azure Artifact Signing, in `release-windows.yml`, called by every
  release workflow. The job that builds runs the source with no credential
  (a Nightly rollback packages its tag but runs this revision's installer
  tooling, and a tag from before Windows packaging gets no installer);
  the job that signs runs only the workflow's own scripts, signs in with
  GitHub's OIDC token (`azure/login` with `allow-no-subscriptions`) in the ring's
  environment (`preview` or the approval-gated `stable`), and signs, with
  RFC 3161 timestamps, every program in the package that Windows does not
  already accept as validly signed (found by PE headers, so native modules
  and helpers are included) plus the uninstaller, builds the installer from
  those signed files (the uninstaller is written by a first build that only
  writes it, so it can be signed before the installer carries it), then signs
  the installer. Each program must then read Valid, and every program it
  signed must name the certificate's exact common name, `Henrik Øgård`
  (`OCTANT_WINDOWS_PUBLISHER`); signtool also verifies the installer under the
  default Authenticode policy. Any unset Azure variable
  (`AZURE_CLIENT_ID`, `AZURE_TENANT_ID`,
  `AZURE_ARTIFACT_SIGNING_ENDPOINT`, `AZURE_ARTIFACT_SIGNING_ACCOUNT`,
  `AZURE_ARTIFACT_SIGNING_PROFILE`) or failed check fails the release: a
  Windows release is signed or not built. Only the signed installer is
  attached to a release, and the ring's `win32-x64` feed is signed over its
  hash with the ring's own key, as for the other platforms.
- **Update hand-off (built, not wired in).** A Windows copy updates only
  through the installer. Given the hand-off (`windowsInstallerUpdate.ts`), the
  updater offers releases only to a copy at the installer's own location with
  its uninstaller beside it; after the feed signature and artifact hash verify
  and the person relaunches with no work in flight, it writes the installer to
  a new private temporary folder, hashes it again from disk, and asks Windows
  (`Get-AuthenticodeSignature`, through PowerShell by absolute path, no shell,
  the path in an environment variable) for its signature, which must be
  Valid and name exactly Octant's publisher. That is the Windows counterpart
  of the macOS code-signature check, never "validly signed" alone. Only then
  does it start the installer detached with `/S /relaunch` and quit; the
  installer waits for the app to exit, replaces it and starts it again, or
  refuses, leaves the copy as it was and starts it again. Any other result
  removes the download and starts nothing. The packaged app is not given the
  hand-off, so Windows still refuses with "untrusted-signature" before any
  request; wiring it is the step that trusts the Windows feed, after the
  Linux signed-feed path has been exercised on a real image.
- **Not yet known.** No release has been signed: the certificate's subject,
  and so the exact publisher name, is first seen on the first release run
  (a different name fails that run, not an install). Whether a detached
  installer survives the app's quit, and an update over a running host, have
  not been exercised on a person's machine. Installers carry NSIS's default
  icon.
- **Evidence.** The hand-off's refusals, the file lists, the build commands
  and the signing decisions are pure tests on Linux CI. The `Windows
installer` workflow builds the package and both installer builds unsigned on
  `windows-2025`, refuses that installer through the real signature check,
  installs it silently for the runner's user, starts the installed app (with
  a user-owned token, since the runner's elevated token is refused by the
  native profile) until it shows a window and creates its host profile,
  refuses an install while the installed program runs, installs over the
  stopped copy, and uninstalls, keeping a file the person added and the data
  folders. Signing runs only in a release run with the Azure federation
  configured.

**Windows confinement design** (step 2; maintainer decision, 2026-11-15:
write it now, knowing it cannot yet run on a person's Windows machine). A
confined launch on Windows starts through a fixed native launcher,
`octant-windows-confine.exe` (source in `apps/desktop/native/windows-confine`),
the counterpart of `sandbox-exec` and `bwrap`. The shared confinement port
builds its arguments from the same `ProcessConfinementPrepareInput`
(`process/windowsConfinement.ts`, with the pure plan in the domain's
`windowsConfinementPolicy.ts`); the launcher runs unconfined as the broker,
starts the command, and removes what it added when the command ends.

- **Process.** Each launch gets a fresh AppContainer profile,
  `Octant.Confined.<32 hex>`, created at start and deleted at exit, and a job
  object with kill-on-close, die-on-unhandled-exception, no breakaway and the
  desktop, clipboard, global-atom and system-setting UI limits. The job is
  attached at creation (`PROC_THREAD_ATTRIBUTE_JOB_LIST`), so the command runs
  no instruction outside it and no child escapes it. Ending or losing the
  launcher closes the job and ends the whole tree: the Windows stop that
  process groups give elsewhere, so `refuseNewSession` needs no rule. A launch
  that may neither fork nor exec (Plan, Chat) gets an active-process limit of
  one, since on Windows both are one call. When the command exits, the rest
  of its job ends with it, as a capsule's PID namespace does on Linux.
- **Files.** An AppContainer is deny-by-default: its SID reaches only objects
  whose DACL names it or ALL APPLICATION PACKAGES, which system folders carry
  and the person's profile does not. The launcher adds one inheritable allow
  entry for the container's SID per grant: the bound root and extra folders
  (modify, or read when the launch may not write them), the temporary
  directory and extra write roots (modify), read roots and the program's own
  folder (read, which also lists and runs). A grant ALL APPLICATION PACKAGES
  already holds, as on System32 and Program Files, writes nothing, so Octant
  never edits a folder it does not own. A grant whose path passes through a
  junction or link anywhere, not only at its last name, is refused, because
  an entry set through it lands on what it points at (`C:\alias\.aws`, with
  `C:\alias` a junction to the home folder, would grant the real `.aws`).
  The launcher opens every component from the drive root down as itself and
  without delete sharing, holds them while it edits, and requires the held
  object's final path to be the path asked for.
  A file is not carved out of a grant: on Windows Server 2025 the launcher
  wrote an explicit access-denied entry (all file rights) for the container's
  SID on a file beneath its grant, `icacls` listed it first, and the
  container still read the file. Why is not established (the read ran in the
  confined process, which opened the file after the entry was written), so
  no design relies on a deny entry. So a carve-out the launch
  asks for inside a grant (isolated roots and extra denials) refuses the
  launch; one outside every grant needs nothing, since the container already
  misses it. The other direction keeps the shared port's meaning: an isolated
  root denies its whole subtree and an extra write denial the writes beneath
  it, and only the launch's own write roots are allowed past them (a
  capture's one writer carries its directory as both), so any other grant
  beneath an isolated root, and any other writable grant beneath a write
  denial, refuses the launch. For the same reason a read-only bound root
  beneath a folder the launch may write (a checkout under its temporary
  directory) refuses the launch: the writable folder's inheritable entry
  would reach the checkout, and nothing on Windows takes it back. A write
  root inside a read-only checkout is its own explicit grant and is allowed,
  as the other platforms re-allow it. At exit the launcher removes its
  entries by rewriting the object's explicit entries itself, because the
  standard revoke mode leaves deny entries behind. Every grant and removal
  reads a DACL and writes it back whole, so launchers in one session take a
  shared lock (`Local\octant-windows-confine-acl`) from the read through the
  write: two launches on one checkout would otherwise drop each other's
  entry, or one's cleanup erase the other's live grant. Removal takes out
  only entries naming its own container's SID. A lock not had within a
  minute refuses the edit.
- **Secret guard as an OS rule.** No grant is made at, inside or above a
  protected location; the plan refuses such a launch, so every protected file
  stays outside every grant and the container's default denial refuses it. A
  runtime's own account home is the one exception, from inside it, as on the
  other platforms. A pattern entry (browser stores under `AppData`) refuses a
  grant at or above its folder, and a grant that is itself a match or sits
  inside one (a read root naming a `Cookies` file); a grant inside it with
  levels of the pattern left is walked at launch, and a match, a walk past
  4,096 entries, or a folder the host cannot list refuses the launch. A file
  grant (`~/.ssh/config`) has nothing beneath it to walk, so the check of the
  file itself is all it gets. Its entry names the file alone; the parent folder
  gets none, so the file's siblings stay unreachable. Measured on Windows
  Server 2025: a program that opens the file by its path reads it (curl did),
  and one that first lists the parent folder is refused (cmd's `type` was). A path the guard cannot spell is
  refused: a share, device or drive-relative path, a rewritten name (`.`,
  `..`, a trailing dot or space, a stream) and an 8.3 short name, which opens
  the same folder under a spelling no entry names. A whole drive is never
  granted.
- **Network.** `none` gives the container no capability, so no socket
  reaches anything. `allow` gives the `internetClient` and
  `privateNetworkClientServer` capabilities; the host's own loopback stays
  unreachable, stricter than Linux `allow`. `proxied` is refused: an
  AppContainer reaches the host's loopback, where the egress proxy listens,
  only after an administrator exempts it, so the proxy-only boundary has no
  Windows form yet and a launch is never widened to open network instead. The
  inbound, loopback and server relays are refused for the same reason.
- **Refused, not dropped.** A read-everywhere grant (it would take an
  inheritable entry on every drive), Seatbelt `extraRules`, simulator
  control, a pinned credential recipient (it needs `proxied`), and a program
  that is not a `.exe` (a `.cmd` shim or script needs an interpreter chosen
  on purpose, which step 3 decides). Each refusal is `incompatible`, so a
  launch never runs with less confinement than it asked for.
- **Full access** is full access here too: no AppContainer, no grants, no
  network rule. The launcher's form of it is the job object alone
  (`--full-access`), so a stop ends every process the launch started. Step 3
  does not use it yet: until the launcher is packaged, a Full access launch on
  Windows starts directly and stops through the tree stop described there.
- **Not confined or not yet known.** The registry and named objects are what
  an AppContainer gives by default (its own hive view and object namespace;
  no per-launch rule is added). Writing an inheritable entry walks every
  existing file under the grant, and that cost on a large checkout is not
  measured. A pattern match created inside a grant after the launch starts
  is reachable: it can arise only in a grant inside a pattern entry's folder,
  and a read grant cannot create one. A launcher killed outright leaves its entries and
  profile behind, naming a SID no later launch receives. The child inherits
  the launcher's environment, so its caller must point `TEMP` and `TMP` into
  the granted temporary directory. Interactive terminals (ConPTY) under the
  container are not measured.
- **Off by default.** `makeProcessConfinementLive` refuses `win32` exactly as
  before unless its caller passes `unverifiedWindowsConfinement` with the
  launcher's path, and no production caller does, and the launcher is not
  packaged. Step 3 lifted only Full access with the sandbox off; every
  confined launch, and so every guarded level, stays refused until the
  launcher has run a real provider on a person's Windows machine.
- **Evidence.** The plan, argument building, refusals and the off-by-default
  gate are pure tests that run on Linux CI, and the plan's also on the hosted
  Windows package job. The `launcher` job of the Windows native confinement
  workflow builds the launcher on `windows-2025` and drives it through the
  server's own port against owned fixtures: exit-code relay, reads and writes
  inside the bound root, a read root that refuses writes, refusal of an
  ungranted folder and of a file in the home folder (each by Windows'
  access-denied answer), a file granted on its own being readable by its
  path while its parent folder gets no entry, the port
  refusing a folder that holds a browser store, the launcher refusing a grant through a junction and leaving the
  junction's target untouched, a child refused by the job's quota under the process limit and
  allowed without it, curl failing to resolve a host without a capability
  and fetching the same page with one, the container's entry present while
  it runs and gone after, two launches on one checkout at once keeping both
  entries and removing both, and the whole tree ending when the launcher is
  killed. That runner
  is an administrator account on Windows Server; an ordinary account, a
  desktop Windows release and a real provider remain unverified.

The Windows owned-control prerequisite is an original in-process Node-API
binding, not a separate owner daemon. Only a host-selected scope UUID reaches
its fixed per-user `LocalAppData/Octant/runtime` namespace. Native code derives
the current user, process ID and `GetProcessTimes` birth identity; it holds
canonical directory ancestors without delete sharing, refuses reparse points
and unsafe ownership/ACLs, and creates a first-instance named pipe with an
explicit user-plus-SYSTEM DACL and remote clients refused. A client checks the
actual pipe server's PID/birth and account before sending host-control data.
The existing authenticated control schema is shared with the Unix transport;
16 KiB is the complete wire-frame bound, including its newline, so a Windows
JSON payload is at most 16,383 UTF-8 bytes. Oversized frames are refused, never
truncated.

Nonblocking byte-pipe polling has a two-second connection/request deadline and
retains no overlapped kernel I/O buffer after a call returns. Only an explicitly
busy connection that has dispatched no bytes may retry within that original
deadline; a pending, refused or uncertain dispatched request is never replayed. The host strongly
anchors its owner lease. Closing the endpoint, GC or environment/worker teardown
cannot remove the native PID/birth record or release its retained directory and
record guards while that process lives: the first-party module is pinned for
that process's lifetime. A later claimant refuses a live or unverifiable writer,
even when the endpoint no longer answers; only an OS-verified dead birth permits
replacement. Host command callbacks retain their existing host-owned lifecycle;
a late response cannot dispatch to a closed lease or a different connection.
Only this control nonce/receipt is stored here, never provider credentials or an
arbitrary secret selected by a caller.

This prerequisite has no ordinary Windows host-path/startup admission. The
binding must be proven on native Bun, Node and Electron with synthetic owned
fixtures; missing or incompatible native code stays unavailable. Full data-path,
control/lifecycle and credential integration remain separate Windows host
requirements. It does not enable Chat, Work, Code, a native provider or a release.

The dependent Windows persistent-profile boundary uses the native current user's
LocalAppData known folder, with closed profiles at `Octant/hosts/octant` and
`Octant/hosts/nightly-test-data`. Their `data`, `config`, `state` and `logs`
directories have protected owner-plus-SYSTEM DACLs with object/container
inheritance, so ordinary descendants do not acquire the process token's broader
default DACL. The separate transient control namespace retains its existing
non-inheriting DACLs. Native-held canonical directory handles exclude reparse
points and prevent rename/replacement for the writer process's lifetime.
Before any profile mutation the native boundary requires the process token's
default owner to equal its user SID: inherited ACLs alone do not determine a
new file's owner. A context whose default owner is an administrator group is
unsupported and refused; production never changes the host or account token.

A bounded, private native profile record binds a random persistent UUID to its
profile kind and physical profile/data directory identities. A missing record can be
created; a malformed, aliased, transplanted or unsafe record is refused rather
than replaced. That UUID selects the control scope and owner receipt's runtime
host identifier. It is not the cryptographic remote host/member identity:
the private-listener signing port, key generation and journaled remote identity
remain separate and receive no Windows admission from this boundary. The
profile-aware owner consumer uses only these native facts. Windows external
`OCTANT_DATA_DIR` and `OCTANT_LOGS_DIR` overrides are not supported and refuse
explicitly; environment strings never select another profile store. Persistent
guards and the profile record remain held until actual process exit, including
owner release or environment teardown. This boundary still admits no Windows
desktop/server startup, migration/restore path, provider, Chat, Work or Code.

The Windows server/member P-256 identity storage prerequisite consumes that
native-held profile boundary through the existing private-listener signing port.
Only its fixed host-id and private-key files are admitted; the native operation
revalidates current filesystem authority on every read/create, independent of
JavaScript path facts. The public signer still exposes only SPKI, fingerprint
and signatures; profile/control UUID, desktop HMAC identity and roster/TLS keys
remain distinct. See [boot-key storage](design/hub-and-spokes.md#the-hub-is-a-server-first) for the
owner, format, creation and refusal rules. The existing remote/member and push
consumers carry a host-internal storage dependency; absence refuses on Windows.
The dependent listener TLS store carries its own closed native dependency for
the two fixed TLS key/certificate files. It reuses the profile admission
boundary, exclusively creates and retains the separate P-256 key, exclusively
creates the first certificate (a concurrent first use adopts the winner), and
renews only private regular certificates through a flushed native staging handle and
atomic rename into the held remote directory. The reopened file identity is
checked before use. Renewal and restart preserve the SPKI pin; unsafe keys or
certificate entries refuse without ordinary-file fallback or silent key rotation.
Explicit listener key transitions refuse on this native store, because their
staged key and key replacement use ordinary owner-only files.
The dependent roster signer admits only its fixed `hub/roster-signing-key.pem`
through a separate closed native operation on the same profile boundary.
Exclusive creation preserves the existing P-256 key across restart or competing
first-use. Unsafe, malformed and wrong-curve keys refuse without replacement or
permission repair. Public SPKI and SHA-256/P1363 signatures retain their format;
private transfer buffers are erased after import. Windows without this internal
storage dependency refuses before ordinary-file access.
The three existing hub, delegation and Tailscale-certificate authority records
use closed native profile storage with bounded chunk sessions and their existing
domain schemas and retention rules. Only the active claimed owner in the same
native environment/profile/current PID-birth may commit a flushed private atomic
replacement. Stable read snapshots do not block newer authority commits; corrupt
or unsafe records refuse instead of becoming empty state. Detail and ownership:
[boot-key and authority storage](design/hub-and-spokes.md#the-hub-is-a-server-first).
These individual storage prerequisites alone do not admit Windows startup,
encryption warnings, service integration or execution confinement. The Windows
foreground entry composes their actual native owner and profile with the journal,
usage cache, closed credential stores, policy, logs and discovery projections
before importing server/persistence runtimes. Its loopback Chat lifecycle requires
actual ready, authority-refusal, verified-backup and joined-shutdown proof for both
profiles. Executable providers/extensions and Work/Code remain unavailable;
desktop/Nightly bootstrap and service/encryption integration retain separate gates.
The owning rules and local-owner trust limits are in
[foreground storage and lifecycle](design/hub-and-spokes.md#the-hub-is-a-server-first).

Packaged stable Windows desktop resolves that native profile without claiming
the child server's owner. Its physical profile UUID supplies the runtime host
identity and credential scope. Only positive native absence permits launching
the normal server entry; unsafe or unknown discovery refuses. An attachment
must match the authenticated native owner's instance and pipe endpoint, retain
one host-info/bridge-secret generation around the health probe, and leave the
separately managed host running when the desktop closes. Desktop main reads
native policy but never writes native boot projections: its actual child owner
publishes and clears those from the existing private launch seed. It passes no
POSIX data/log override and starts no generic linked-state credential broker.
Missing native code or closed storage ports stay unavailable. This composition
requires a native packaged startup, second-attachment and owned-stop smoke;
normal Nightly native window registration, service integration and effective
Work/Code confinement remain distinct requirements. Normal owned shutdown authenticates the native
owner and matches the exact launch instance before requesting its graceful
control stop, then awaits the held child with bounded force escalation.
Windows SIGTERM alone force-terminates a Node child and cannot prove projection
cleanup; borrowed or replacement owners never receive this stop request.

The Windows credential building block uses an Octant native helper
with `CredWriteW`, `CredReadW` and `CredDeleteW`, never a secret in `cmdkey`
arguments or a PowerShell script. A generic credential's protected blob holds
one UTF-8 value, at most 2,560 bytes; an empty, malformed or oversized value is
refused before mutation. The broker's 12 KiB transport bound for other
backends is unchanged. There is no truncation, chunking, attribute spill or
file fallback. Targets use closed fixed-purpose namespaces, the host's store-scope
UUID and the existing Octant or Nightly-test-data service family; no unscoped legacy target is read, copied or deleted
implicitly. Secrets cross only bounded private child-process pipes, never
arguments, environment variables, diagnostics or journal entries. Calls use a
fixed absolute local helper path, an empty environment, a five-second operation
deadline and joined owned-process cleanup. The standard Windows vault protects
the user's account; it does not promise isolation from other programs running
as that same account.

The desktop backend supplies seven distinct auxiliary stores: replica device
keys, replica-store credentials, Canvas public-share secrets, MCP-server
credentials, desktop-provider credentials, push-platform credentials and SSH
keys. Their fixed purpose prefixes cannot reach provider targets or one another,
including when the same UUID is used. All purposes use the same atomic blob cap;
a larger auxiliary value is refused without modifying the stored value. There
is no separate overflow store. The private frame is versioned; an unknown
version or purpose is refused before any native credential operation. Existing
provider target names are unchanged; no migration is implied.

Native vault operations serialize across helper processes with one fixed
user-SID-derived global mutex shared by all eight purposes, families and stores.
The native token supplies the SID, never a caller or environment path. Both new
and existing objects require that User owner and exactly User plus SYSTEM access,
with a protected DACL. Coordination waits at most three seconds inside the
existing five-second adapter deadline. Unsafe, blocked or abandoned coordination
refuses as unavailable before any vault operation; no mutation is retried. Owned
mutex handles are released on every return or by the OS on process death. This
boundary preserves concurrent callers: native Windows Server 2025 acceptance
observed parallel deletes reporting success while some owned entries remained
present; ordered fixture cleanup alone did not satisfy that contract.

A separate desktop HMAC identity protocol uses the same fixed native helper
and per-user serialization, but a closed `desktop-host-identity` namespace
outside every generic provider/auxiliary purpose. Native CNG generates its
32-byte raw key (well below the 2,560-byte blob cap), hashes it with SHA-256 and
signs with HMAC-SHA256; only the public fingerprint and MAC leave native code.
A malformed existing blob refuses ensure/sign without replacing it; explicit
rotation intentionally recovers it with one atomic replacement. No production
operation imports, exports or deletes the key, and no unscoped or other
namespace is read or migrated. Its existing normalized request bound remains
16 KiB; the blob cap does not restrict sign payloads to 2,560 bytes. A fixed
Windows executor uses empty arguments/environment and a five-second joined
operation lifetime. Missing helper configuration stays recovery-only. macOS
behavior and the existing Linux recovery-only path are unchanged.

These credential building blocks remain distinct from native ownership/profile
paths and server/member/roster P-256 identity. A missing trusted helper leaves
the credential store unavailable. Native CI exercises synthetic targets on an
ephemeral Windows runner. Complete foreground boot and lifecycle composition,
owner-presence unlock and Windows app packaging remain separate work.
Work and Code below Full access remain refused until their native confinement boundary is proven.

**Updates** (`apps/desktop/src/appUpdateService.ts`, `appUpdateFeed.ts`,
`packages/domain` `appUpdatePolicy`):

- Trust comes from the feed signature, never the host. Octant verifies an
  Ed25519 signature over the canonical encoding of the feed's `release`
  object (the wrapper's `schemaVersion` is validated, not signed) against a
  public key compiled into the app, then requires the offered release to be strictly newer and to name
  this app (`product`: `octant` or `octant-nightly`), platform, architecture,
  and the ring the app asked for. A release for the other app is refused as
  `wrong-app` ("This update is for Octant Nightly, not Octant."), on Linux
  too, where nothing after the feed checks which app an image is. Every
  signer emits `product` and every reader requires it; a feed without it is
  malformed. The artifact's
  SHA-256 is inside the signature and the downloaded bytes are hashed before
  anything installs.
- On macOS the platform updater is then handed the verified bytes through a
  loopback feed Octant serves for the install, never the public feed, and
  checks the code signature as an independent second gate. A Linux AppImage
  is not code-signed, so the feed signature and artifact hash are its whole
  trust root: Octant replaces only the image it was launched from (`APPIMAGE`)
  atomically, and refuses a package or archive launch before any request. The
  relaunched image is told which process it replaces
  (`OCTANT_REPLACED_PROCESS_ID`, removed from its environment as it starts) and
  waits, for at most a minute, until that process has exited (on Linux, exited but
  not yet reaped counts) before it asks for
  the single-instance lock, so it never starts a host while the old one is
  still stopping; the old instance keeps its lock until it exits. A Windows
  copy updates only through the signed installer, after its Authenticode
  signature names Octant's publisher
  ([Windows installer and signing](#current-release-boundary)); that hand-off
  is not wired in yet. A platform with no signed channel
  (`supportsSignedDesktopUpdateChannel`: macOS and Linux today, Windows only
  once its installer hand-off is wired in) refuses with "untrusted-signature".
- Unverifiable is refused, never downgraded: an unparseable feed, unknown key,
  version that is not strictly newer, wrong app, platform or ring, unreachable
  service, or mismatched artifact yields no install, no override, and a
  refusal naming the check. The exact two-field empty document
  (`"status": "empty"`, schema version 1) means no release in this channel,
  not that the build is current.
- Rings are `stable` (tags), `preview` (scheduled `main` builds), and
  `candidate` (on-demand builds of a chosen ref, so a test install exercises
  the real update path) at `<base>/stable/<platform>-<arch>.json`,
  `<base>/candidate/<platform>-<arch>.octant.json` and
  `<base>/preview/<platform>-<arch>.octant-nightly.json`. Settings labels
  the rings Stable, Preview (`candidate`), and Nightly (`preview`); the ids
  stay, since feed paths and version tags that installed builds follow carry
  them. A build's default ring is read from
  its version; the signed ring field is what separates the streams. The base
  is overridable but must be HTTPS. Stable and candidate ship as Octant, one
  binary whose ring is the person's in-app channel choice (Stable or Preview);
  preview ships as a second app, Octant Nightly, with its own bundle id, link
  scheme, command-line name, and icon (maintainer decision, 2026-11-05). Nightly
  never runs a host on Octant's folder, so that journal keeps one writer and no
  nightly migrates data Octant must still open. On macOS and Linux it runs its
  own host on its own data by default, so it needs no Octant installed; set to
  Octant's data, it shares that data through Octant's running host
  (maintainer decision, 2026-11-27). Its command-line tool, `octant-nightly`,
  follows the same rule: it attaches to Nightly's own host or Octant's, and
  never starts or migrates one
  ([the `octant-nightly` command](design/nightly-app.md#the-octant-nightly-command);
  [Octant Nightly](design/nightly-app.md)). The channel split and the
  Nightly-channel install row (packaged macOS Octant, person-started,
  feed signature, artifact hash and a Nightly-specific code requirement) are
  built; a signed install from a published Nightly build has not been
  exercised. Nightly's own host on its own data (macOS and Linux: its own
  folder, port, logs and Keychain service names or Secret Service `service`
  values, the default with Octant's data the Settings opt-in, decided once at
  launch) is built; a signed Nightly running it has not been
  exercised. Identity and packaging foundations
  now stamp separate app flavors and restrict each packaged updater to its
  identity's rings. A separate authenticated native window bootstrap can load
  Nightly's own renderer with a short server-enforced lease. It never loads
  the host-owning module, owns a host or migrates shared data; it can ask a
  validated installed Stable to start without a window. Incompatible
  builds refuse; macOS additionally requires the signed application identity.
  Linux and Windows use the explicitly stated local-user kernel trust floor
  ([Linux](design/nightly-app.md#linux-client-trust),
  [Windows](design/nightly-app.md#windows-client-trust)), which does not attest
  application code. Bounded embedded frames and human input use the
  existing native Browser owner; complete Browser parity, other native brokers
  remain unfinished. Current-client retention precedes the existing terminal
  shutdown path; full signed lifecycle acceptance remains separate.
  Packaged macOS Nightly additionally seals its JavaScript entry in ASAR and
  disables alternate Node/loader entry paths. Its existing scoped terminal MCP
  command runs through a fixed bundled role. Stable uses a separately identified
  Node worker for host/tool execution and its fixed physical scoped terminal CLI;
  Code confinement does not acquire GUI-service permissions. This is a prerequisite for peer admission, not
  evidence that a signed Nightly peer or embedded Browser bridge is usable;
  the owning [fixed-entry rules](design/nightly-app.md#fixed-packaged-entry)
  preserve authenticated registration and the functional publication gate.
- Rollback is a roll-forward. The updater accepts only a strictly newer
  version, so a bad Nightly is replaced by dispatching `Release (nightly)`
  from `main` with `rollback_ref`: it rebuilds a published `v*-preview.*` tag
  whose commit is on `main` as Nightly under a new version from the workflow's
  own date and run number. Any other ref is refused before checkout, because
  the build runs the source's own code beside the Apple credentials. The feed
  key lives only in a separate `feed` job that runs the workflow's own commit
  against the uploaded archive. Each published Octant release
  (stable and candidate) also carries `octant-host-features.json`: the native
  client protocol and the brokered features its host offers a Nightly window
  (`NIGHTLY_HOST_FEATURES`), for the Nightly preflight's compatibility check
  ([Octant Nightly](design/nightly-app.md#nightlys-own-updates)). It is
  unsigned and advisory; it must be signed or hash-pinned before it gates a
  release outside CI.
- Release notes for an offered update ride inside the signed release (at
  most 4,096 characters) and fail with it; notes for the running build are a
  bundled file read from disk (with optional bundled announcements, one to five, and their pictures read the same way), so What's New never adds a request.
- The person controls application: an update is staged and applied on a
  relaunch they start, and install waits while agents are active (a thread
  parked on an approval or question is still an active agent) or while the
  desktop cannot confirm what the host is running. A provider that is not
  signed in, not installed, or disabled never holds an install back: quitting
  asks on the same terms, because both read the one `workInFlight` reading of
  the host rather than its `attentionRequired` flag, which also marks the menu
  bar for provider readiness. This conservative reading currently counts open
  provider sessions, including idle sessions kept for another turn, so the quit
  warning describes sessions rather than claiming that each is running work.
  Automatic checks are a setting that defaults to off — a store
  that never recorded the choice decodes to off, and the host starts with
  them off until the persisted choice arrives — then checks daily once the
  person turns the switch on. First run asks once whether to check for
  updates (maintainer request, 2026-11-12): the readiness view of setup in
  the desktop app carries the question, off until answered, and writes the
  same setting. A check is a
  plain GET carrying only version, platform, and architecture (the ring is in
  the path); it is not a telemetry channel.

An older ban on any updater for an unsigned build
predates the Linux AppImage feed; the rule above, where
the signed feed is the trust root for an image that has no platform signing,
is current.

Artifact replicas, when the person turns sync on, go only to a store that
person owns — a synced folder or an S3-compatible bucket. Octant operates no
storage and no relay for them. The storage provider can read the files. That
does not open an Octant cloud account.

Public Canvas links are in scope under the rules in
[Canvas public links](design/canvas-public-links.md), served by the reference
share app at `apps/share` in this repository, which each user self-hosts (or
they point Octant at another service they choose; no service address is set by
default). Ogard Labs operates no share-service instance: it is not an Octant
account, a relay, or a sync store, and nothing reaches any service until the
person turns Public links on, sets an address, and approves a publish. Running
the service — its host, DNS, TLS, and operator contact — is the user's own
deployment step, documented in the `apps/share` README.

The connector / OAuth marketplace hold was lifted on 2026-10-20 under the
[Connectors and user-added MCP servers](#extensions-and-skills) rules: a
bundled first-party catalog, sign-in through the MCP authorization flow, and
servers imported from other tools' configuration on this Mac, all as
user-added packages through the published seams and the credential broker.

### Windows Strict, phase 1

**Partly built.** Phase 1 makes the one shared Strict control accepted on native
Windows for Work and Code at Full access on a verified native Codex runtime.
The commands Codex runs are confined by Codex's own elevated Windows sandbox,
with the thread's folders as its writable roots and every protected store
denied (see [Codex's own sandbox](#codexs-own-sandbox-on-windows) below). The
packaged AppContainer and kill-on-close Job Object launcher
(`octant-windows-confine.exe`), with durable pre-ACL lease recovery, now
confines only Codex catalog reads under Strict. Hosted Windows CI covers the
launcher, ACL/profile recovery, and native Codex smoke; Gate 5 real
standard-user Windows 11 desktop verification remains pending before promoting
the status to Built. This reframes the earlier proposal to keep the sandbox at
Full access on Windows as a separate choice (maintainer decision, 2026-11-21).

#### Codex's own sandbox on Windows

**Rule (maintainer decision, 2026-11-22).** Under Windows Strict, Octant no
longer confines the Codex process. The process runs with its own home, sign-in
and history, and is started with Codex's elevated Windows sandbox selected
(`windows.sandbox = "elevated"`). Every thread hands that sandbox a named
permissions profile: the thread's bound folder, extra folders and a chosen
policy's writable folders as its only writable roots, and every store the
secret guard protects denied to its commands, the account's own `auth.json`
included (the process reads it outside the sandbox; no command needs it).
Turns run with no approvals inside it, and a command it refuses fails rather
than leaving it. Before a thread starts, the server asks Codex
`windowsSandbox/readiness`; anything but `ready`, an older Codex without that
request, a Codex before permission profiles, or a protected store Codex's
globs cannot name refuses the thread by name before it starts. The two version
checks guard different things. Permission profiles have a measured floor:
0.169.0 is the first release that took a named profile from a thread's config
and refused its `deny` paths (the same floor as the guarded levels outside
Strict, `CODEX_PERMISSION_PROFILES_RELEASE`), and without a profile the deny
list cannot reach Codex at all. The elevated sandbox's own floor is not pinned,
so it is never inferred from a version: the readiness request is the check, and
a Codex that cannot answer it is refused. Nothing
retries without the sandbox, and Codex still works with Strict off. A writable
folder that overlaps `CODEX_HOME` and a profile-root `CODEX_HOME` keep
refusing: Codex leaves its home out of its commands' writable roots
(`filter_sensitive_write_roots`) only when the home is not itself granted. A read-only
folder beneath a writable one refuses too: the profile carries writable roots
and denials only, so it could not stay read-only. So does a writable folder
whose name holds a character Codex reads as a pattern (`*?[]{}`), which Codex
cannot take literally, and a `CODEX_HOME` at or inside a location Strict
denies to everyone (a runtime's own sign-in folder excepted), which cannot be
carved around without also denying the helpers Codex's commands start from.
Codex's `/review` runs in the same profile, so the reviewer reads no protected
file either.

**Limit: Git metadata.** The profile extends Codex's built-in workspace
profile, which keeps each writable root's `.git` read-only. Commands can edit
the checkout but cannot stage or commit, and with no approvals that fails
rather than asking. This is kept on purpose: a writable `.git` would let a
confined command plant hooks that the person's own unconfined Git later runs.
Git operations stay with the person, or with Strict off. Gate 5 confirms the
behavior on a real machine.

**Exception to the no-administrator rule.** The elevated backend runs commands
as Codex's own local sandbox accounts, created by Codex's one-time setup, which
asks an administrator to approve it. That approval is Codex's own setup and is
never requested by Octant. A person who has not done it, or cannot, gets the
refusal "Windows Strict runs Codex's commands in Codex's own Windows sandbox,
and its one-time setup has not been done" with the way forward.

**Rationale.** Confining the whole Codex process forced shared `CODEX_HOME`
writes: Codex writes rollouts into date folders every thread shares, takes
thread writer locks in one shared folder, and compresses other threads' old
rollouts. Anything the process could write, its commands could write too, so a
confined command could change or delete another thread's history (a finding on
the phase 1 build). Confining only the commands matches how Codex itself
confines them, and how other apps that run Codex pass its sandbox settings
through. The unelevated backend is not used: its restricted token cannot make
deny-read entries take part in read checks, and it refuses a profile with
deny-read paths, so protected stores would stay readable.

**Two postures, one control.** Outside Strict the provider holds the level with
no Octant sandbox, on Windows as on macOS and Linux
([Octant adds no restrictions of its own unless Strict is on](design/decisions.md#octant-adds-no-restrictions-of-its-own-unless-strict-is-on)).
Strict is Octant's confinement at every level. Phase 1 adds no Windows-only
label, switch or preference: the person turns on the same Strict control at
thread, Project and Settings scopes, with its existing resolution (the thread's
choice, else its Project's, else Settings', else off), explicit Off, replay
rules and the protections Strict adds beyond the sandbox on every platform.
The legacy Full-access-only sandbox preference is not reused and never returns
as a Windows control. On Windows a saved or inherited Full-access-only choice
without Strict keeps refusing by name, as today; it is never read as Strict,
reinterpreted or migrated into it. With Strict off nothing changes: open Full
access, the levels below it with the provider's own approvals, warnings, and
other platforms behave as they do today.

**What phase 1 accepts.** Each Windows Strict case below is decided on the
server before anything is journaled or started, and again at each launch from
that launch's own mode, level, provider and Strict value. The mode picker and
the Strict control show the server's answer: on a Windows Strict thread they
offer Full access only for a verified Codex runtime and show every other level,
and Strict on another provider, unavailable with the refusal.

| Windows Strict case                                                                                     | Phase 1 result                                                                                                                                                                                                                             |
| ------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Work or Code at Full access on a verified native Codex app-server executable and version                | Accepted. Native shell commands and edits run inside Codex's own elevated sandbox ([rule](#codexs-own-sandbox-on-windows)). Missing sandbox setup, an incompatible build, account layout or policy refuses by name before a thread starts. |
| Chat, Plan and every level below Full access, on any provider                                           | Keeps refusing by name ("Strict needs a sandbox Windows doesn't have yet").                                                                                                                                                                |
| Claude Code, OpenCode, Pi, ACP agents, Octant Harness, other runtimes or provider shims, at every level | Keeps refusing by name before probe or spawn. Admission is per runtime and version, not per family of executable files.                                                                                                                    |
| Octant-operated file reads and writes, terminals, checks, Project actions, language and debug processes | Keep today's refusal under Strict, unadvertised and enforced on direct tool and command routes before host-side I/O or spawn: "This operation cannot run inside the Windows sandbox yet."                                                  |
| The legacy Full-access-only sandbox choice without Strict                                               | Keeps refusing by name. It never returns as a Windows control.                                                                                                                                                                             |

Every other Windows Strict case is admitted one runtime at a time, each only
after that runtime passes the same gates on Windows, and each admission updates
this table and the decision entry. A later admission for Octant operations must
run the file or command effect under the same or narrower OS-enforced grants; a
lexical check followed by host-authority I/O, a host tool bridge, or the
person's separate terminal is not equivalent.

**Boundary.** For a Codex thread, [Codex's own sandbox](#codexs-own-sandbox-on-windows)
replaces the launcher described in this paragraph and the next; the launcher
rules still govern Strict catalog reads and any later runtime admitted through
it. The server resolves the effective turn, bound checkout or Work
folder, explicit grants, protected locations, network policy and provider before
starting a thread runtime or accepting an executable tool operation. A window,
catalog probe or saved preference cannot grant launch authority. The existing
fixed native launcher, supplied by the Windows package and selected only by the
host, starts the runtime with a fresh AppContainer SID and a non-breakaway,
kill-on-close Job Object attached at process creation. The AppContainer and
filesystem ACLs enforce file access; the Job Object contains the process tree and
owns stop, not file permissions. Require both for the runtime and its descendants,
with no inherited host authority or handles beyond the admitted I/O. Strict at
Full access on Windows is therefore the container and grants, never the job
object alone that today's launcher applies to Full access. If the launcher,
policy, token or job cannot be verified, refuse before workload code runs. Never
substitute a provider sandbox, an unrestricted process or an unrestricted probe
for this admission, and never retry unconfined after failure.

Use only the bound folder, explicitly authorized grants and the smallest
declared support paths (read-only runtime/toolchain, launch-private scratch and
provider state). The OS must deny writes outside that set and reads of protected
personal files and other accounts; a narrow provider-owned account grant, if
needed, follows the existing credential broker rules. Verify the effective ACLs,
including ambient package access, rather than assuming an AppContainer excludes
every host file. Accept only supported local path and filesystem forms. Require
native object identity and reparse-aware checks for the executable and every
grant component at admission, and hold the admitted objects through setup. For
the lifetime of the run, access through a link, junction or changed path must
still be checked by the OS against the actual destination object's rights. A
string comparison or a one-time scan is not proof of that invariant. Refuse a
root or layout if inherited ACLs, aliases or concurrent changes cannot preserve
it. Do not solve this by granting a broader parent directory.

**Codex admission.** For a Codex thread this paragraph is superseded by
[Codex's own sandbox](#codexs-own-sandbox-on-windows): the app-server starts
directly, and its commands, not the process, are confined by Codex's sandbox.
What follows still governs the confined catalog read and any later runtime
admitted through the launcher. Admit only an explicitly verified native Codex app-server
executable and version, told the sandbox is external as Strict tells it on other
platforms, with no routine approvals inside the boundary beyond the asks Strict
keeps everywhere. The admitted program must start and use shell and edit from
inside the container with the exact supported package, account and toolchain
layout; no command shim, alternate Windows launcher or guessed interpreter.
Use its existing stdio channel. When effective policy allows direct network,
give the launcher only the capabilities for that mode, with host loopback still
unavailable. A no-network launch never gets network to make a provider work; if
the runtime cannot operate in the requested mode, refuse it. No ambient keys,
loopback exemptions or new relay in phase 1. Do not expose any provider
configuration or integration that can dispatch the turn's work to an
unconfined host process or another service in place of this boundary.

Report named reasons before dispatch, with actionable choices and no sensitive
paths or credentials in receipts. Handshake or start failure must clean up the
attempt and say the confined runtime did not start successfully; never claim
that no process started if setup had progressed past process creation. Keep
independently authorized person actions separate from runtime authority.

**Lifecycle.** Use a new launch for each admitted provider session; never adopt an
open provider session or share with catalog, another thread, a session outside
Strict, or a different policy. Resume uses a fresh confined process, even when
reusing conversation history. Bind active work to an immutable receipt for the
owning thread/session, provider identity, Strict value, verified grant
identities and policy. A permission change cannot widen an active job; stop on
revocation, and apply the new policy only after verified teardown and fresh
admission. On Stop, cancellation, completion, initialization failure, or loss of
the host owner, revoke the lease and stop the whole job; require verified
descendant exit before normal cleanup. Do not use a PID-only tree walk as the
confined path's authority.

Record the private, durable launch identity, profile and verified grant
identities before changing ACLs. Clean up owned SID entries (including inherited
effects) and profile on normal exit. After an abrupt loss, recover under the
same serialization used for grants, before any affected new admission. Prove
the old launch is dead, remove only the recorded SID's entries on verified
objects, preserve unrelated ACL changes and live launches, and verify profile
removal. Recovery is bounded and idempotent; refuse affected launches and report
cleanup pending if identity, termination or restoration cannot be verified.
The runtime cannot write the ownership record. A stale entry or a killed
launcher is not evidence of successful cleanup.

**Limits in phase 1.** These are limits or prerequisites, not changes to the
existing Windows launcher or a commitment to fix all Windows workflows.

| Known gap                            | Proposed disposition                                                                                                                                                                                                                                                                                                   |
| ------------------------------------ | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Protected store inside a grant       | Keep whole-launch refusal and identify the conflicting grant category. Suggest a narrower clean grant or another host, not weakening the protected list. Do not rely on deny entries or runtime exceptions to carve out protected content. Refuse writable layouts where a later protected match cannot remain denied. |
| Lone file and parent enumeration     | Direct access only when the file grant is supported; never add parent listing or sibling access implicitly. An adapter requiring enumeration of an ungranted parent is not admitted.                                                                                                                                   |
| Read roots under a write grant       | No change to existing overlap semantics elsewhere. In phase 1, refuse an effective requirement for read-only access that the proposed write grant cannot represent; do not change generic read-root precedence.                                                                                                        |
| ConPTY and large checkouts           | Interactive Octant terminals stay unavailable under Strict until native containment and stop are proven. Measure grant, stop and cleanup cost on a representative large checkout; bound setup and refuse partial or timed-out grants. Do not claim a performance floor from hosted fixtures.                           |
| Launcher killed outright             | Whole-job stop and verified ACL/profile recovery are separate requirements; recovery is a prerequisite for phase 1, not a separate approved repair to other routes.                                                                                                                                                    |
| Proxied network and host relays      | Refuse by name when required: "The requested network limits are not supported by the Windows sandbox." Never replace proxy-only access with direct access or turn off the person's Network limits.                                                                                                                     |
| Other providers and real Codex turns | Existing native Windows paths outside Strict are unchanged. Fake-provider launch, version and stop evidence does not establish a whole confined turn; the real-provider gate below is required.                                                                                                                        |

**Verification for the build phase (not run by this proposal).** Use disposable
folders and synthetic protected-file fixtures for denials. Capture exact source
and package identity, Windows version, account privilege, provider version,
case and outcome; an administrator-hosted runner is not a standard-user smoke.

| Gate                       | Evidence required before accepting Strict on Windows                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                  |
| -------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 1. Admission and defaults  | Windows server CI tests Code and Work at Full access with Strict on and off, inherited On, explicit Off and old journal absent, and asserts that Strict below Full access, in Chat and Plan, on every other provider, and the legacy Full-access-only choice without Strict still refuse by name. With Strict off, existing Full access and the levels below it launch and ask as before. Provider tests cover a supported executable fixture and unsupported runtime, executable, policy and missing-launcher cases; refusal reaches the caller and no unrestricted probe, spawn or retry occurs.                                                                                                                                    |
| 2. Native boundary         | Windows launcher CI proves in-root and explicit-grant effects succeed, read-only paths stay read-only, ungranted sibling writes and synthetic protected-file reads are denied, and access remains denied for child processes and junction destinations. Check unsafe or changed grant identities, unsupported policy overlaps and network modes, and no partial grants on setup failure.                                                                                                                                                                                                                                                                                                                                              |
| 3. Octant operations       | Windows server tests assert terminal, file and other tool requests stay unavailable in advertised capabilities under Strict and fail before host-side I/O or spawn when sent directly. Compare the corresponding behavior with Strict off.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                            |
| 4. Lifecycle and recovery  | Windows CI switches Strict off, on and off again, changes grant authority, and interrupts both initialization and a live turn. Verify new process identity, whole-job exit on Stop and owner loss, normal cleanup, interrupted recovery on restart, and preservation of unrelated ACLs and another live launch. Include a bounded failure when cleanup cannot be proved.                                                                                                                                                                                                                                                                                                                                                              |
| 5. Windows 11 release gate | On an ordinary Windows 11 account with the candidate package and real supported Codex, after Codex's one-time elevated sandbox setup, run a complete Strict turn at Full access in Code and Work, and check the named refusal on an account where that setup was not done: command and edits in the checkout and an explicit grant without routine prompts; verify synthetic sibling/protected denials, stop and descendant/ACL/profile cleanup, the refusals for other levels and providers, and Full access and Codex's native Auto with Strict off. Record bounded grant/cleanup timings for a large checkout. Track this smoke once in the maintainer acceptance list. No support claim until this and the Windows CI gates pass. |

Stop and ask the maintainer if this would require administrator rights, a
driver or privileged helper; change behavior with Strict off; weaken the
boundary to admit a runtime; add a Windows-only control or label; or read the
legacy Full-access-only preference as anything but a refused previous choice.
Do not proceed from proposal to build without explicit approval.

## Development loop

Use Node 24 or later with the Bun version pinned in `package.json`. The
`.node-version` selects Node 24 for local development and CI test jobs. A
separate CI job runs the web and server unit suites on a pinned Node 26 release
to catch runtime changes before updating the default.

```sh
bun install --frozen-lockfile
bun run dev        # Vite renderer + Electron with hot reload; server spawned from source
bun run verify     # paths:check, wiring:check, ui:check, style:check, decisions:check, fmt:check, lint, typecheck, test, build
```

- Native CI checks first use Electron's unchanged installer. If its upstream
  release download fails, the CI-only recovery fetches the same installed
  version, platform and architecture through the official GitHub release API,
  verifies its archive against the installed package's checksums, and populates
  the ordinary public Electron download cache, including the checksum manifest.
  The normal installer then verifies and installs it. Its bounded installer
  process control uses an owned process group on macOS and Linux, and the held
  Node child process on Windows. The pinned Windows installer and native
  extractor do not spawn helper processes; cancellation joins that process
  after bounded termination, without selecting a numeric PID or process group.
  Unsupported hosts refuse before spawning. Windows CI checks real cancellation,
  the shared recovery boundaries and the installed pinned Electron runtime in
  an isolated runner dependency folder. Recovery refuses custom
  targets or mirrors, forwards API authorization to GitHub's API only, and
  changes no runtime trust, packaging or release behavior.
- Two stalls are logged once per occurrence so the next one is visible: a
  SQLite statement slower than `OCTANT_SLOW_STATEMENT_MS` (default 20) logs
  its SQL shape and duration, never bound values, and an event-loop lag over
  `OCTANT_EVENT_LOOP_LAG_MS` (default 100) logs the lag. Both log lines are off
  under tests unless the variable is set. The diagnostics export carries
  `hostHealth` counters (a version 2 or 3 packet) since process start: slow statement count and worst
  duration, lag event count and worst lag, in milliseconds, with no SQL text or
  route names.
- `bun run dev` starts Vite for `apps/web` and launches Electron against it.
  Renderer edits hot-reload; server edits apply on the next relaunch. On
  startup the dev script rebuilds `apps/desktop/dist/entry.mjs` whenever
  `apps/desktop/src` is newer, so `apps/desktop/src` edits need only a
  restart of `bun run dev` rather than a manual
  `bun run --cwd apps/desktop build`. It rebuilds the Canvas preview page
  (`apps/web/dist/canvas-preview/`) the same way whenever `apps/web` or the contracts, domain or theme packages
  are newer,
  and hands the host it starts `OCTANT_WEB_DIST_PATH=apps/web/dist`, so an
  agent's Canvas preview returns a picture on a development host; `octant web
--dev` does both as well.
- The server is composed by a root in `apps/server/src/server.ts` that calls
  the per-area wiring modules under `apps/server/src/wiring/` in a fixed
  order, and every module declares the reach it has as a `Pick` of the
  upstream modules' wiring types. The order is the dependency order: a value
  that depends on persistence and options alone is built first
  (`foundations`, `harnessState`, `workRequestState`), an area that holds
  per-window state registers its revocation with the authority, and an area
  that reacts to another's change subscribes to it (GitHub sign-in, pull
  request refreshes, harness questions, a person's harness pause stopping a
  Work goal loop, Chat's attachment purge and tools) instead of holding it.
  A value written at runtime has one owned holder with a read-only accessor:
  the access each running Work turn holds is recorded in `workRequestState`,
  written by the Work turn service and read by the native harness, and the
  Code runtime's running turns are kept in a registry the authority area
  builds and reads a running turn's posture from. The gateway and listener
  the remote area rebuilds at runtime live in that area behind `remoteHost`.
  The Code runtime is built from the Code and device areas, which also need
  it: the Code area hands over a builder for the Code service, which asks the
  runtime for fork points and merge-backs, and the device area hands over a
  binder for its context resolvers and routes, which ask the runtime to check
  a device action's approval. The runtime's area calls both once the runtime
  exists, so every approval and fork answer still comes from the runtime. Canvas is built right after
  the Code area, from the Work artifact projection (a foundation) and the
  image jobs the providers area owns, so Chat, Work, and the Code runtime
  take its agent tool port as a value. Agent runs come before it: Canvas adds
  a managed child's Canvas tools through the agent-run area's tool
  contributions, and the agent-run routes are built where they are
  dispatched, with the Canvas snapshot. Thread hand-off, which writes a
  Canvas from a thread export, is built with thread export in Work. The
  native harness is built right after the providers area and before Code:
  its lead fallback lives in the providers area, beside the driver options it
  builds drivers from and whose lead hook asks it; the harness owns the
  per-turn hooks every mode's turns pass through; it adds a managed child's
  harness tools through the agent-run tool contributions, ahead of Canvas;
  it reads a running Code turn's posture the way the authority does; and the
  Code runtime subscribes to a session leaving recovery. An agent run reads
  its Chat parent through the same persistence-only read `ChatService.read`
  uses.
- No module assigns a value after another has captured it (the composition
  root has no late cells). One forward reference remains, and
  `bun run wiring:check` pins its number so one can be removed but not added:
  dependency getters marked "Wired by wireX; read only after startup", which
  read a value a later module creates per use. Each marks a cycle between
  areas that needs a seam of its own to remove (Chat and the Code runtime
  against Work and Chat's thread-mention and Side Chat reads, and agent runs
  against the provider driver options); lower the ceiling in
  `scripts/check-module-wiring.ts` in the change that removes one.
- A headless Linux station: `octant server run`, then `octant web` (or
  `octant web --dev` for Vite), run as the OS user that started the host so
  it can read the bridge secret and mint the browser's launch link. Linux requires `bubblewrap` and Git 2.36 or
  newer; without `bubblewrap`, Work and Code fail closed. Stored provider
  credentials also need an unlocked freedesktop Secret Service session and
  the `secret-tool` client; without them the host still runs Chat, Work, and
  Code but reports its secret store unavailable. ADE and other boot-managed hosts should run
  `scripts/ade/start-secret-service-session.sh` on each start so the session
  bus and keyring are live (never a snapshotted socket path alone). The start
  script writes `~/.config/octant-host/session.env`; when `start` and
  `server run` are separate processes, source that file in the server-launch
  shell before the host — start-script exports do not cross the subprocess
  boundary. Until a Cloud Agent Saved environment executes the `start` hook,
  run the script manually and source `session.env` the same way. Provider
  CLIs are ordinary host binaries: install one to a user-writable path such
  as `~/.local/bin` and point the provider instance at that absolute path.
- `octant web --dev` changes only the renderer: it starts Vite and attaches it
  to the canonical Machine host. Browser QA and Electron share the same store,
  Projects, threads, and live journal. Destructive tests use an explicit
  `OCTANT_DATA_DIR`; development mode never creates an implicit profile. The
  Vite page is not the host, so the tab remembers the `serverUrl` it was
  launched with (per renderer origin, in tab session storage, judged again like
  a typed address); a reload or in-tab navigation that loses the query keeps
  its Machine instead of reading the Vite origin as one.
- `bun run package:desktop` packages the peer Machine for the build host:
  `out/Octant.app` on Apple Silicon macOS, or an unsigned
  `out/Octant-<version>-linux-x64.AppImage` on x64 Linux (with
  `out/Octant-linux-x64/` kept for inspection). Linux packages skip Darwin
  helpers. The macOS Keychain, Code-file, and device Swift helpers explicitly
  target `arm64-apple-macos14.0`, so a newer compiler host cannot raise their
  deployment target. A dogfood AppImage is not code-signed. Its launcher preserves
  Chromium's sandbox and lets Chromium refuse when the host cannot establish
  it; it never adds `--no-sandbox`. A separate `unshare` executable has a
  different AppArmor identity and is not a prerequisite probe for Octant.
  On restricted Ubuntu hosts, direct packaged acceptance requires an
  administrator-reviewed profile for the installed executable and a real
  sandboxed launch. An existing isolated environment that already supports
  Chromium's sandbox may be used without relaxing host policy; the
  [Linux host guide](https://github.com/Ogard-Labs/octant-site/blob/main/docs/guide/linux-host.md#isolated-desktop-installation)
  records the tested rootless Space installation and its evidence boundary.
  The Linux ADE remains available while desktop prerequisites are unmet.
  An AppImage launch checks
  the signed `<base>/<ring>/linux-x64.json` feed, verifies the signature and
  hash before use, replaces the image atomically (write beside, fsync,
  rename), and relaunches; the new build starts after the old one has stopped.
  A bad signature, a non-writable location, or a
  launch that is not that image fails closed, and the reason is shown in
  Settings. Windows stays out. Override with
  `OCTANT_PACKAGE_TARGET=darwin-arm64|linux-x64|win32-x64` on a matching host only;
  Windows emits only the QA archive described above. Windows PE resource versions
  use the numeric core; the staged application manifest and archive retain
  the full preview/candidate version and flavor.
- Focused checks: `bun run --filter <package> test|typecheck`; the store can be
  inspected with `bun run --cwd apps/server db:verify`.
- Formatting is `oxfmt`, linting is `oxlint`; Turbo runs the per-package
  scripts. Always run `git diff --check` before opening a PR.

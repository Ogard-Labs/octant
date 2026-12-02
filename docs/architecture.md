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

`@octant/plugin-host` is the pure model: normalized component kinds
(`skill-instructions`, `mcp-server`, `mcp-tool`, `mcp-prompt`, `mcp-resource`,
`hook`, `app`, `agent`, `apple-development-adapter`, `board`, `integration`,
`ui-surface`, `appearance-pack`, `preview-viewer`, `provider-driver`, `replica-store`,
`desktop-provider`, `theme`, `ground`, `language-server` and `debug-adapter` (Code only)), composer addressing
(`@plugin`, `@plugin/component`, `$skill`), and the activation ladder. The
manifest and component schemas themselves (`ExtensionPackageManifest`,
component kinds, declared capabilities, and renderer contribution points)
live in `@octant/contracts/extensions`; `@octant/plugin-api` re-exports the
subset a plugin author needs as a narrower, named surface. Unknown
contribution points are rejected. The renderer contribution registry resolves
`sidebar.destination`, `settings.section`, `workspace.tab`, `thread.pane`,
`preview.viewer`, `appearance.preset`, and `board.view` from the effective
first-party catalog; it never decides availability. Which first-party plugins
are on comes from the host's extension snapshot, where each switchable bundled
plugin has a host-written row
([Plugin boundaries](#plugin-boundaries-and-remaining-extraction)).
`apps/server/src/extensions`
owns the runtime: package store, inspector, marketplaces (skills.sh, npm,
curated catalog, npm Agent Plugins), Agent Plugins ingestion, supervisor, MCP
session manager, and skill discovery.

**Activation ladder.** `resolveExtensionActivation` resolves each component to
an effective state with a structured reason. Install, trust, and enable stay
three steps by default; one confirmation may cover the install and the trust,
or all three, and the journal still holds each step as its own event (built).
**Install and trust** is on a Marketplace, npm, local-folder, or
standalone-skill preview; the command carries `trust: true`, the host installs,
then appends the trust in the same call, so the journal holds the install and a
separate `source-trust-changed`. **Install, trust and turn on** covers any
plugin or connector and not only a provider driver
(maintainer decision, 2026-11-12): the install command also carries
`enable: true`, and after the trust the host turns on the package and each of
its components, journaled as the package's switch and one switch per
component. A switch never lifts a hold, so a component held for review or
admission stays held. The command schema refuses `enable` without `trust`, and
a refused trust turns nothing on. It is offered beside the other two on a
Marketplace, npm, or local-folder preview, and the Library's reviewed plugin
leads with it and keeps **Install only**; Trust and Turn on stay separate
commands for a person who wants the steps apart. The same one confirmation
covers a standalone skill and a server the person adds directly (maintainer
decision, 2026-11-13; built): `install-skill` carries the same `trust` and
`enable`, its preview offers **Install, trust and turn on** beside Confirm
install and Install and trust, and adding a server sends the one-step install
itself (Connectors and user-added MCP servers, below). Trust rules are
unchanged: a signed package
pins its publisher key at that trust, and if the trust is refused the
package stays installed and untrusted. Choice: both one-step forms are offered
for a new install only, never an update, because an update keeps the package's
trust decision and a changed digest deserves its own look; a person who wants
the update trusted already has **Trust source**. An outside provider driver's
update differs: it is held until trusted again, unless the publisher key
pinned for the package signed it
([Outside provider drivers: provenance and updates](design/outside-provider-drivers.md#provenance-and-updates)).
A component is active only when
the package is installed, its source is trusted, the plugin master switch and
the component switch are enabled, compatibility passes, and host, mode,
Project, thread, and provider policy allow it. Any other state — `not-installed`,
`untrusted`, `quarantined`, `plugin-disabled`, `component-disabled`,
`incompatible`, `mode-prohibited`, `project-prohibited`, `thread-prohibited`,
`host-prohibited`, `stale-catalog-epoch`, `broken`, `draining` — contributes no
prompt, schema, tool, route, model, or capability.

**Any ACP agent.** An agent a person adds from the public ACP registry or as
their own local command takes the same three steps, with no one-step form:
**Install**, **Trust** (which shows what trusting grants and whether the
download was unverified) and **Turn on**, each its own journaled command that
the host decides and refuses out of order, and that only a client acting as
the host's own person may send. A registry agent is named by its registry id
alone; its package, release, archive address and checksum come from the
host's listing. The install runs nothing it fetched; for a package with
deferred install scripts, Connection Check before Trust reports that the
package needs its install script, and clicking **Trust** runs those scripts
with no further prompt (natively outside Strict, and inside Octant's sandbox
with writes limited to the agent's install folder under Strict), journaling the
outcome, actor, timestamp and sandbox state. Until trusted, the
agent runs in Octant's sandbox at every level with nothing remembered and
none of Octant's tools
([Provider runtimes: Any ACP agent](design/provider-runtimes.md#any-acp-agent)).

**npm packages.** A person may type an npm package name, with an optional
version, range, or dist-tag, in Marketplace or as
`octant plugin install npm:<package>[@<version>]`. The host looks the package
up on the registry the person's own npm settings name: `npm_config_registry`,
then the user `.npmrc`'s scoped `@scope:registry`, then its `registry`, then
the public registry. Only those addresses are read; no token or other setting
is read or sent, so a registry that needs a login answers as refused. A
registry written with an environment variable, one with credentials in the
address, and plain `http` to anything but this computer are refused rather
than guessed at, so a private name is never sent to the public registry. The
host picks one published version, downloads the one tarball the registry's
metadata names (it must be on the registry's own origin), and requires the
registry to have published a SHA-256, SHA-384, or SHA-512 integrity for it;
the downloaded bytes must hash to that integrity or nothing is kept. It
reads the archive in memory (no links, special files, or unsafe paths) and
runs nothing from it: no `npm`, no lifecycle script, no dependency install.
The files in that one tarball are all that is installed. A package is read as
an Agent Plugin (a root `plugin.json` with the canonical schema) or as a
signed provider driver ([Outside provider drivers](design/outside-provider-drivers.md#signature-rules));
any other package is refused as not one Octant can install. The package's
identity is the registry and the name, not the version, so a newer version
updates the same package and a same-named package from another registry is a
different one. The package, exact version, registry, and verified tarball
integrity are recorded as the package's provenance in the same journaled
install, shown in its details, and replayed with it. The package then follows
the ordinary ladder: installed, untrusted, quarantined, switched off.
"Check for update" asks the recorded registry for its `latest` tag and
installs nothing; a newer version is looked up, reviewed, and confirmed like
any install. Every failure is a plain sentence: not found, no matching
version, integrity missing or mismatched, registry refused or unreachable,
fetches turned off, an unsupported package. Looking up and checking are open
to a local window and a device the host's own person paired, like the rest of package lifecycle (maintainer decision, 2026-11-12), and obey the Marketplace fetches preference. The lookup sends only `Accept` and the constrained
`User-Agent`; there is no telemetry.

**Writing a plugin.** `octant plugin create <name> [--mcp-url <address>]`
writes a starter Agent Plugins folder in the current folder: `plugin.json`,
one skill under `skills/<name>/`, a short README, and, with an address, an
`mcp.json` naming that one Streamable HTTP server (https, or http to this
computer, with no credentials or fragment in the address). The name must suit both the
plugin and its skill folder, and an existing folder is refused, never written
into. `octant plugin check <folder>` reads a folder by the host's folder-import
rules (git history and links inside the folder left out, a link that leaves it
refused, the same entry and size bounds) and runs it through the same
`@octant/plugin-host` loader, then also refuses what the host would: a package
with nothing to load, a local MCP command missing from the folder, and a
folder that also holds a language server, provider driver, or debug adapter
package document (which the import reads as that package instead). It reads
the Agent Plugins layout only; Claude Code and Codex layouts still import but
are not checked. A folder
that passes is one **Import local Agent Plugin…** accepts. Both commands work
on this computer's files alone: they open no host session, reach no network,
and install, trust, or enable nothing, so a plugin still arrives untrusted and
switched off. Choice: the walk is repeated in the CLI rather than shared
because the host's reader lives in the server app, which a package may not
import; the loader, which decides validity, is the shared one.

**Selection epoch.** A selected plugin, MCP server, or skill carries the
catalog epoch it was resolved under, and the host re-resolves it on send, replay,
resume, and at provider handoff. The epoch is a hash of the facts a selection
depends on, and any difference blocks it as `stale-catalog-epoch`: the scope
(host, mode, Project, thread, provider family), the skill collisions, each
package's identity, version, digest, state version, activation switches and
environment compatibility, each component's activation switches, and the
policy's outcomes (host, mode, Project, thread, and combined `allowed`, plus the
policy's own revision). The thread's and Project's aggregate versions are not
facts: a send, a rename, or any other update bumps them without changing what
an extension may do, and hashing them made every selection stale the moment the
send that carried it was journaled. What the versions used to stand for is
already in the hash. The thread allows an extension only while it is active and
belongs to the scope's Project, so archiving it or moving it to another Project
changes `allowed` (and a move changes the scope); the Project allows it only
while it is active and of the scope's mode, so archiving or removing it does the
same. This holds in Chat, Work, and Code.

**On-demand skills.** A Harness lead's `skill` tool lists the skills effective
for its thread (name and description) and loads one skill's instructions by
name, so a lead can reach a skill the person did not select. It reads the same
catalog a turn's selections resolve against and loads a skill exactly as a `$`
selection of it would, through the activation ladder at provider handoff, so a
skill that is not effective for the thread is refused with its reason and never
loaded. It cannot install, trust, enable, or activate anything, and connects no
MCP session. Loaded instructions are capped at 32,000 characters per call; a
cut says how much was left out and the offset that continues. Skills selected
or pinned for the turn are already in context, and the tool description says so.
A Side Chat and a child run are not offered it.
Rationale: a loaded skill does not mark the thread as having read outside
content, exactly as a selected skill does not, because only a skill a person
already enabled and trusted through the activation ladder can be loaded. A skill
that is not yet effective for the thread is refused and never reaches the model.

- Executable components are quarantined until explicitly reviewed and then run
  in supervised, sandboxed processes with a ready handshake, bounded output,
  durable process receipts, and drain-then-stop on disable.
  Extension launches reuse the shared process identity and bounded TERM/KILL
  termination rules; their schema-2 receipts retain package, component, version,
  and digest identity. Repeated stop requests share one completion. A failure to
  observe identity, denied group signal, malformed receipt, or exceeded receipt
  bound is a cleanup failure, never evidence that the process is absent. The
  receipt remains for recovery; a denied group signal never falls back to
  signalling only its leader.

  A live extension captures descendant identity witnesses while its launch
  leader still matches, at launch, readiness, and stop. After the leader exits,
  a signal requires a captured witness with the same start identity still in
  that process group. Losing that evidence refuses cleanup and retains the
  receipt. Witnesses are bounded to 256 members and stay in memory: startup
  recovery cannot infer continuity from a persisted leaderless PGID, which could
  have been reused after a reboot. A leaderless group with no live witness is
  therefore ownership-uncertain, even when a zero signal says that group exists.
  A proven absent group or a changed leader identity can release stale evidence.

  Group observation requests only PID, PGID, and start identity, never commands
  or environment: BSD `ps -g` on macOS (one second, 32 KiB) and `pgrep -g` plus
  selected `/proc` start ticks and boot ID on Linux (one second, 4 KiB of PIDs).
  `pgrep` is optional evidence, not an installation prerequisite: a missing,
  failed, or overflowing observer adds no witness and cannot prevent signalling
  a matching live leader. It cannot authorize a leaderless signal either.
  A launch whose initial identity cannot be observed can stop only its direct
  `ChildProcess` handle; it cannot claim process-group cleanup.

  On macOS the deny-default Seatbelt profile reads the system roots, the
  component's own roots, and its runtime's install: the executable's folder
  and, for a Homebrew runtime, `<prefix>/Cellar`, `<prefix>/opt`, and
  `<prefix>/etc/openssl@3`, never the rest of the prefix. It also grants
  `/` and metadata of every parent folder of those roots, because a runtime
  such as node will not start without them. Metadata names a folder; it does
  not read its contents. An outside provider driver's process runs on the
  server's own runtime (Bun in development, Electron's Node in the packaged
  app, whose app bundle is then the runtime's install) and takes a stricter
  profile from the shared confinement builder (no network, no exec but its
  runtime, no fork, a read-only package, one temporary folder, of the system
  only what a runtime reads to start, and a fixed environment). Linux has no
  extension-process confinement, so a driver the person installed, trusted
  and enabled runs there without one, with the same fixed environment, and
  its provider row says so (maintainer decision, 2026-11-16); on any other
  host its component is `host-prohibited`
  ([Outside provider drivers](design/outside-provider-drivers.md#driver-process-rules)).

- Skills are discovered only from valid `.agents/skills/` and `.claude/skills/`
  packages between the working directory and the Project or repository root
  (the closed `PROJECT_SKILL_ROOTS` allow-list), plus the user-global
  `~/.agents/skills/`, plus the key providers' own skill folders and any
  folder a person adds in Settings (built: Settings › Skills & Extensions ›
  Skill folders; a folder the person names or a provider folder they turn on is
  its own root, wherever it is, and Octant never discovers one on its own).
  The provider folders are Claude Code's `~/.claude/skills` and Codex's
  `$CODEX_HOME/skills` (`~/.codex/skills` without `CODEX_HOME`), each off until
  switched on. A folder is added by absolute path with no `..` segment, at most
  32; its `sourceRef` is `provider:<id>` or `folder:` and a digest of the path,
  never the path, and its skills are shared by every thread like the
  user-global ones. Linked roots are ignored and a duplicate user-global root is
  read once. Settings reports a chosen root as missing, unreadable, linked,
  not a directory or readable, with its indexed package count; these diagnostics
  are host-person metadata, never a path grant or skill activation. Choices: the provider
  list holds only the two providers whose folder this document already names,
  and more join it when their home folder is verified. Manual paths remain
  available in every client; desktop also offers the existing native folder picker.
  Its window-owned one-use receipt is purpose-bound to skill-folder selection,
  cannot install a plugin and is resolved only by a live local-window capability.
  The existing settings CAS records the folder; cancellation or refusal does not
  claim it was saved. Discovery never reads anything but `SKILL.md` files.
  Chosen roots and eligible package directories are watched without recursive
  content discovery, up to 512 native handles. A missing or unreadable chosen
  root uses only necessary ancestor existence metadata, filtering unrelated
  names; later creation or permission repair reconciles the same selected root.
  Watch events are debounced/coalesced with at most one active refresh; host-scope
  close prevents late awaited work from restarting watchers. A root that cannot
  be watched names Refresh as the fallback. Committed skill-folder settings are
  observed on the host, including another client's/direct writes while Settings
  is unmounted; unrelated settings do not restart discovery. Root diagnostics and
  picker receipt resolution add no paired-device rights. Octant's Project walk still never reads the
  home folder's own `.claude`, even when the host's Project-less fallback root
  is the home folder; only the provider switch above does. A discovered
  skills folder that is a symlink, or resolves outside the bound root, is
  ignored. Every root
  enters the same activation ladder (indexed disabled, then reviewed, then
  enabled; a discovered skill is never trusted or active because of where it
  was found) with its own `sourceRef`, so same-named skills across roots are
  two skills and neither wins silently.
  Only one same-named skill is on where a thread can see it. Turning one on
  turns off every same-named skill that shares a thread with it: built-in and
  user-global skills, the same Project's root skills, and a thread's own. It
  never changes another Project's skill, and another Project's skill is never
  shown as given way. Every reconcile of the skill service (start-up, a
  thread's working-directory change, each resolution of a turn's selected
  extensions, Settings' reconcile) turns off both of any two same-named skills
  that are on and share a thread, and lists the collision for the person to
  choose. When one of the two is the Project's copy, the Project's copy is
  used instead, with a notice (maintainer request, 2026-11-12). The Project's
  copy is a skill found at a Project root; the default applies against a skill
  every thread shares (user-global, built-in, or from a folder a person turned
  on), which is turned off and named in the snapshot's `projectSkillsInUse`
  until a person next switches either skill. A thread's own skill against its
  Project's, and two skills of the same reach, have no default and are both
  turned off as before. A person's choice outranks the default: turning a
  skill on by hand stamps `chosenAt` on its activation, and a shared skill
  chosen later than the Project's copy (or against one never chosen by hand)
  stays on while the Project's copy is turned off. That normalises an activation file written before this rule. It also
  fires when a skill whose stored "on" was briefly not discovered (an archived
  worktree, a branch switch, a missing root) comes back after another
  same-named skill was turned on: the pair resolves by the same rule, and where it has no
  default both stay off, a user-global or built-in one
  for every Project, until the person chooses again. The rule fails safe;
  between reconciles the catalog shows neither as effective. A collision is
  listed only where one thread would see several sources without exactly one
  in use. Installed marketplace skills are switched with their package, not
  here.
  A runtime that loads Project skill folders by itself is denied each such
  folder in the OS profile (`forbiddenRootEntries`, read and write, in every
  posture including Full access) unless a switch of its own is proven to turn
  that loading off. Grok Build is handled by its own folder trust instead
  (see the table below). Codex is the exception: it has no Octant OS profile and no
  switch, so before every `thread/start` and `thread/resume`, in every mode,
  the driver lists Codex's skills at the Project root (`skills/list` with
  `forceReload`) and sends a `skills.config` rule with the thread that
  disables each Project skill by its `SKILL.md` path, and each package Codex
  reported it could not load, which carries a path but no scope. A path, not a
  name, because a name rule would also disable a user skill of that name.
  Every scope other than `user`, `system`, and `admin` counts as the
  Project's, so a scope a later release adds is disabled too. A thread whose
  skills cannot be listed does not start. Older releases were read at their
  source tags. Codex loads Project skills by itself from 0.66.0
  (`.codex/skills` at the repository root, on by default from 0.79.0;
  `.agents/skills` from 0.94.0), and reads `skills.config` rules from a
  thread's `config` only from 0.108.0. Before that they came from the user's
  own config file alone. So a release from 0.66.0 up to 0.108.0 refuses every
  thread and asks for an update. A release older than 0.66.0 loads no Project
  skill: when it answers `skills/list` with method-not-found, the thread runs
  without rules. The rules hold for the thread as started or resumed: Codex
  still lists those skills, as disabled, and a skill created in the Project
  during a thread is enabled from the next turn until the thread is resumed.
  Codex also loads the user's own `~/.agents/skills` and `$CODEX_HOME/skills`
  (`scope: user`) by itself; those are not handled. Measured against codex-cli
  0.162.1, nothing stops the discovery itself: the app-server ignores
  `features.skip_host_skill_discovery`, `project_root_markers = []` still
  scans the Project root, and a `skills.config` rule matches one skill's exact
  name or `SKILL.md` path, never a folder. Only the skill folder is
  denied; the folder around it (`.claude`, `.github`, `.grok`, and so on)
  stays readable, because it holds the runtime's own settings or the
  Project's other content. fx and Kimi Code deny all of `.agents`. Because the
  deny covers writing as well as reading, a Code agent's own `git` commands on
  these runtimes warn about tracked files in a denied folder, and a
  `git checkout`, rebase, or pull across commits that touch such a folder
  fails with a misleading "local changes would be overwritten" error. No data
  is lost, and Octant's own server-side Git is unaffected. That is the
  accepted cost of keeping unreviewed skills out of the runtime; fx and Kimi
  Code have had it for `.agents` all along. The deny covers the Project root
  only. Copilot and Devin also walk upward from the
  session folder (the Project root) to the repository root, Copilot to the
  home folder when there is none, so when a Project is a subfolder of a
  repository a skill folder above the Project root is not covered. No switch
  closes that: Copilot's `enableConfigDiscovery` is a session option its ACP
  server never sets and no flag or variable reaches, and Devin has none.
  Grok walks upward too, but its folder trust covers every level. Below Full access the profile hides such a folder only when
  it lies inside the home folder. On Linux a deny path the Project does not
  have is skipped in every posture, because Bubblewrap would create it as a
  mount point (an empty folder, or a failed start on a read-only root); a
  denied folder that appears mid-session is therefore not masked until the
  runtime restarts, while macOS Seatbelt `subpath` denies cover a missing
  path.

  | Runtime                       | Project skill folders it loads by itself                                                                                                                                            | How                                                                                                                                                                                                                                                          |
  | ----------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
  | GitHub Copilot (ACP)          | `.agents/skills`, `.claude/skills`, `.github/skills`: the ACP session never sets `enableConfigDiscovery`, which defaults on (`copilot skill list`, CLI 1.0.90)                      | Denied (`forbiddenRootEntries`); no flag or variable turns discovery off in ACP                                                                                                                                                                              |
  | Grok Build (ACP)              | In a trusted folder: `.agents/skills`, `.agents/commands`, `.claude/skills`, `.claude/commands`, `.cursor/skills`, `.grok/skills`, `.grok/commands` (`grok inspect --json`, 1.0.50) | Its trust list is hidden, so no folder is trusted and none loads (`grok inspect --json` lists none). `GROK_CLAUDE_SKILLS_ENABLED=false` and `GROK_CURSOR_SKILLS_ENABLED=false` are not relied on: inspect still listed those folders' packages with them set |
  | Devin (ACP)                   | `.agents/skills`, `.cognition/skills`, `.devin/skills`, and `.github/skills` unless switched off (`devin skills list`, 3000.10.27 and 3000.11.3)                                    | `read_config_from` sets every source false, `copilot` included, which removes `.github/skills`; the other three are denied, since no source turns them off                                                                                                   |
  | fx (ACP)                      | Merges workspace skill roots by itself                                                                                                                                              | Denied: `.agents` and `.claude/skills`, with `AGENTS.md`, `.mcp.json`, `.fx.json`                                                                                                                                                                            |
  | Goose (ACP)                   | `.agents/skills`, `.claude/skills`, `.goose/skills`, per its documentation (not installed here)                                                                                     | Denied; no documented switch                                                                                                                                                                                                                                 |
  | Cline (ACP)                   | `.agents/skills`, `.claude/skills`, `.cline/skills`, `.clinerules/skills`, per its documentation and source (not installed here)                                                    | Denied; only a per-skill toggle is documented                                                                                                                                                                                                                |
  | Gemini CLI (ACP)              | `.agents/skills`, `.gemini/skills` once the folder is trusted, per its documentation and source (not installed here)                                                                | Denied; no documented variable or flag                                                                                                                                                                                                                       |
  | Qwen Code (ACP)               | `.agents/skills`, `.qwen/skills`, per its source (not installed here)                                                                                                               | Denied; only bare mode skips them                                                                                                                                                                                                                            |
  | GLM Agent (ACP)               | `.claude/skills`, advertised as commands and put into the message when `/name` is typed, per its README (not installed here)                                                        | Denied                                                                                                                                                                                                                                                       |
  | Kimi Code (ACP)               | `.agents/skills`, `.kimi-code/skills` (0.38 bundle)                                                                                                                                 | Denied: `.agents` and `.kimi-code`                                                                                                                                                                                                                           |
  | Claude (Agent SDK)            | None with the setup off; with it on, the account's home skills, and a trusted Project's                                                                                             | `settingSources: []`, `skills: []`                                                                                                                                                                                                                           |
  | OpenCode (server and ACP)     | None: switched off                                                                                                                                                                  | `OPENCODE_DISABLE_CLAUDE_CODE_SKILLS=1`, project config off, `skill` permission denied                                                                                                                                                                       |
  | Kilo (ACP)                    | None: switched off                                                                                                                                                                  | `KILO_DISABLE_EXTERNAL_SKILLS=1`, `KILO_DISABLE_PROJECT_CONFIG=1`, `KILO_PURE=1`                                                                                                                                                                             |
  | Mistral Vibe (ACP)            | None: switched off                                                                                                                                                                  | `VIBE_SKILL_PATHS="[]"`, `VIBE_DISABLED_SKILLS='["*"]'`, `VIBE_INCLUDE_PROJECT_CONTEXT="false"`                                                                                                                                                              |
  | Pi                            | None: discovery switched off. The person's own skills and prompt templates load by path in Work and Code (maintainer decision, 2026-11-14)                                          | `--no-skills`, `--no-prompt-templates`, `defaultProjectTrust: "never"`; `--skill` and `--prompt-template` name the person's `~/.pi/agent` folders ([detail](design/provider-runtimes.md#pi))                                                                 |
  | Oh My Pi                      | None: switched off                                                                                                                                                                  | `--no-skills`                                                                                                                                                                                                                                                |
  | Codex                         | `.agents/skills`, in the Project and up to the repository root (app-server `skills/list`, 0.162.1); not `.claude/skills`                                                            | Disabled by path at each thread start and resume; refused if unlisted. Still listed, as disabled; one made mid-thread stays on until resume                                                                                                                  |
  | Direct HTTP and image drivers | None: no runtime of their own                                                                                                                                                       | n/a                                                                                                                                                                                                                                                          |

  The Claude, Codex, Mistral Vibe, and OpenCode rows describe a session with
  the person's own setup off.
  Under [Key providers run as themselves](#providers) their own Project and
  home skill loading is on by default at every level, and stays on at Full
  access or in a Project that lists the provider under Trusted providers when
  the person turned the account off. Built for
  Claude Code: the query reads the account's home settings with `skills:
"all"`, and a Project's skills, which Claude Code reads only with the
  Project's settings, in a Project trusted for Claude Code. Built for Codex:
  no Project skill is switched off by path, and no listing runs first. Built
  for OpenCode: the launch drops `OPENCODE_DISABLE_CLAUDE_CODE_SKILLS`
  (opencode v2.2.0 reads `.claude` skills only with it and
  `OPENCODE_DISABLE_CLAUDE_CODE` unset, and no launch sets the second) and
  asks for `skill` under the posture instead of denying it; project
  configuration loads only in a Project trusted for OpenCode, outside Plan
  ([Key providers run as themselves](#providers)), and below Full access the
  confined launch reaches only the Project's skills. No launch sets
  `OPENCODE_DISABLE_CLAUDE_CODE` or `OPENCODE_DISABLE_CLAUDE_CODE_PROMPT`, so
  OpenCode reads its instruction files as it does on its
  own, and running as itself outside Strict it also
  finds the person's global `AGENTS.md`, linked into its private config
  folder: instruction files are
  text with no authority (built;
  [detail](design/provider-runtimes.md#key-providers)). Built for
  Mistral Vibe: the launch leaves `VIBE_SKILL_PATHS` and
  `VIBE_DISABLED_SKILLS` unset, and any of the person's setup also unsets
  `VIBE_INCLUDE_PROJECT_CONTEXT`, since the Project's context is text. A skill the provider loads that way is the
  provider's, not an Octant skill: it does not enter the activation ladder,
  and the catalog lists it as the provider's where the provider reports it.

  The same rule covers the code a runtime starts from a Project by itself:
  MCP servers from a Project config file, hook scripts, plugins, language
  servers, and agent files that can declare MCP servers. None of it passes
  Octant's review, trust, and enable steps, so each runtime either runs with
  a switch of its own that is proven to turn the loading off, or is denied
  the specific file or folder in the OS profile, as for skills. A runtime's
  own switch is preferred, because a deny also blocks writes and the agent's
  `git` across commits that touch the entry. Session MCP servers Octant
  passes in `session/new` are unaffected: Copilot, Devin, Kimi Code, Mistral
  Vibe, and OpenCode still reached them with their Project entries off. Instruction and rule files
  (`AGENTS.md`, `CLAUDE.md`, `.github/copilot-instructions.md`,
  `.clinerules`, `.goosehints`, and the like) stay readable: they are text
  the runtime adds to its own context, not code, and they get no authority
  from Octant. Two runtimes read them only with more of the person's setup:
  fx reads its root `AGENTS.md` whenever it runs as itself (the default) and
  not with the setup turned off, and Grok Build loads Project instructions
  only in a Project the person trusted for it, since its untrusted folder
  loads none ([Key providers run as themselves](#providers)).

  | Runtime            | Project code it loads by itself                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                              | How                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                              |
  | ------------------ | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
  | GitHub Copilot     | In a folder trusted in the person's Copilot profile: the MCP servers in `.mcp.json` (else `.github/mcp.json`), started at `session/new` (1.0.90); hooks in `.github/hooks` and the repository settings files, which can also enable plugins; `.github/extensions`; `mcp-servers` in `.github/agents` files. Language servers from `.github/lsp.json`, listed even untrusted. The repository settings also come from `.claude/settings.json` and `.claude/settings.local.json`: a marketplace declared in either was listed (`copilot plugin marketplace list`)                               | Denied: those ten entries. No flag or variable turns them off in ACP                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                             |
  | Grok Build         | In a folder trusted in Grok's own list, at the root and up to the repository root: hooks (`.grok/hooks`, `.claude/settings.json`), repo-local MCP and LSP servers, plugins in `.grok/plugins` and `.claude/plugins`, skills, commands, instructions (1.0.50)                                                                                                                                                                                                                                                                                                                                 | `trusted_folders.toml` in the reused `GROK_HOME` is denied (`hostDeniedEntries`), so every folder is untrusted: `grok inspect --json` lists no hooks, skills, or instructions and shows the plugins disabled; `grok mcp doctor` does not start the repo-local servers. `GROK_FOLDER_TRUST=1` is a guard, because `[folder_trust] enabled = false` in the person's `config.toml` or `GROK_FOLDER_TRUST=0` turns the gate off and the probe folder counted as trusted again. `agent --no-leader stdio`, because `[cli] use_leader` hands the session to a shared leader process outside the sandbox. The person's interactive trust is untouched. No Project entry is denied                                                                                                                                                                                                                                                                                                                                                                       |
  | Devin              | The MCP servers in `.devin/config.json`, `.devin/mcp_config.json`, `.devin/mcp_config.local.json` and the hooks in `.devin/config.json` and `.devin/hooks.json`, with Octant's managed config and `--respect-workspace-trust` (`devin acp`, 3000.11.3)                                                                                                                                                                                                                                                                                                                                       | Denied: those files, plus `.devin/config.local.json` and `.devin/hooks.v1.json`. The managed config's empty `mcpServers` and `hooks` do not override them. `.devin/plans` stays writable                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                         |
  | Kimi Code          | In a workspace trusted in Kimi: the MCP servers in `.mcp.json` at the repository root, started at `session/new` (0.38.0); `.kimi-code/mcp.json`                                                                                                                                                                                                                                                                                                                                                                                                                                              | Denied: `.mcp.json` (new) and all of `.kimi-code`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                |
  | Mistral Vibe       | In a folder trusted in the person's Vibe profile: MCP servers in `.vibe/config.toml` and Python tools in `.vibe/tools`, both loaded despite `VIBE_MCP_SERVERS` and `VIBE_TOOL_PATHS` (2.26.0); `.vibe/hooks.toml`, `.vibe/plugins`, `.vibe/agents`                                                                                                                                                                                                                                                                                                                                           | Denied: those five entries. Hiding Vibe's trust list instead stops it starting: it rewrites a list it cannot read and exits when that fails                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                      |
  | OpenCode (ACP)     | `mcp` servers in `opencode.json` and plugin modules in `.opencode/plugin`, despite `OPENCODE_PURE` (2.0.27)                                                                                                                                                                                                                                                                                                                                                                                                                                                                                  | Switched off: `OPENCODE_DISABLE_PROJECT_CONFIG=1`, after which neither loaded (the server driver already set it)                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                 |
  | Cline              | JS and TS plugin modules in `.cline/plugins`, hook scripts in `.cline/hooks` and `.clinerules/hooks`, with no trust step (source on `main`, 3.0.71; not installed here)                                                                                                                                                                                                                                                                                                                                                                                                                      | Denied: those three folders. No switch reaches an ACP launch; the source skips an unreadable folder. `CLINE_SESSION_BACKEND_MODE=local` keeps the session in the confined process rather than a running Cline hub daemon, which would sit outside these denies                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                   |
  | Goose              | Plugins in `.agents/plugins`, enabled when found, with the hooks and `.mcp.json` servers they carry (source, 1.48.0 and 1.54.0; not installed here)                                                                                                                                                                                                                                                                                                                                                                                                                                          | Denied: `.agents/plugins`. Only a per-plugin switch exists                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                       |
  | Kilo               | The MCP servers in `.kilocode/mcp.json` and `.kilo/mcp.json`, read on every start even with `KILO_DISABLE_PROJECT_CONFIG` (source on `main`; not installed here)                                                                                                                                                                                                                                                                                                                                                                                                                             | Denied: those two files; the source skips one it cannot read. `KILO_DISABLE_PROJECT_CONFIG` and `KILO_PURE` cover its other Project config and plugins                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                           |
  | fx                 | The Project `.mcp.json`, admitted only for servers approved in fx's own home settings, which the managed home leaves empty (source)                                                                                                                                                                                                                                                                                                                                                                                                                                                          | Unchanged: `.mcp.json`, `.fx.json`, `AGENTS.md` denied                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                           |
  | GLM Agent          | None: only the ACP session's MCP servers; `.claude/commands` are prompt text put into a message when the person types `/name` (source, 1.15.0; not installed here)                                                                                                                                                                                                                                                                                                                                                                                                                           | Nothing to deny                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                  |
  | Gemini CLI         | `mcpServers`, `hooks`, and tool discovery commands in `.gemini/settings.json`, `mcpServers` in `.gemini/agents` files, and extensions in `.gemini/extensions`, in a folder it counts as trusted. Its folder trust is off by default (documentation), so unless the person turned `security.folderTrust.enabled` on in Gemini every folder counts as trusted; an untrusted folder starts no MCP server at all, Octant's own included. It reads the Project settings from the session folder only, with no walk to a parent folder or the repository root (source, 0.64.0; not installed here) | **Refused, not denied.** Denying `.gemini/settings.json` fails Gemini's settings loader (`existsSync`, then `readFileSync`, and a read error is a fatal configuration error), and with it `session/new`, in every Project that has one. So `refusesProject` fails the start before the process launches, with category `incompatible`, when the Project root holds `.gemini/settings.json`, or a non-empty `.gemini/agents` or `.gemini/extensions`; the message names the entry and says to remove or rename it or use another provider. Decision of 2026-10-14, replacing an earlier one to let it load them. Only the Project root is checked, because the settings are not read from parents; a Chat (managed home) and a Project that is the home folder are exempt. A file created after a session started is not seen until that runtime restarts. Ending the refusal needs an upstream switch that skips Project settings, or a trust gate Octant controls (forcing the folder trust on in a managed settings file), neither proven here |
  | Qwen Code          | `hooks` in `.qwen/settings.json`, `.qwen/agents` hooks, extensions in `.qwen/extensions`, and in Full access the unapproved `mcpServers` of `.qwen/settings.json` and `.mcp.json`. Its folder trust is off by default, so every folder counts as trusted. It reads the Project settings from the session folder only (source, 0.25.1; not installed here)                                                                                                                                                                                                                                    | **Refused, not denied.** Same settings loader as Gemini, so a denied settings file fails `session/new` in every Project that has one. `refusesProject` fails the start before the process launches, with category `incompatible`, when the Project root holds `.qwen/settings.json`, `.mcp.json`, or a non-empty `.qwen/agents` or `.qwen/extensions`, naming the entry and saying to remove or rename it or use another provider. Decision of 2026-10-14, replacing an earlier one to let it load them. Same exemptions and mid-session limit as Gemini. `--safe-mode` would turn these off and keep session MCP servers per its source, which would end the refusal, but is unproven here                                                                                                                                                                                                                                                                                                                                                      |
  | Claude (Agent SDK) | None                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                         | `settingSources: []`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                             |

  For a key provider, every ACP agent included, this denial holds only until
  trust: in a Project the person trusted for that provider, a key
  provider loads the Project's hooks, MCP servers, and plugins as it would
  outside Octant, at every level but Plan ([Key providers run as themselves](#providers);
  built for Claude Code, which reads the Project's `project` and `local`
  settings and its `.mcp.json` in a trusted Project, and for Mistral Vibe,
  whose launch in a trusted Project unsets `VIBE_TOOL_PATHS` and no longer
  denies `.vibe/agents`, `.vibe/config.toml`, `.vibe/hooks.toml`,
  `.vibe/plugins`, or `.vibe/tools`, with Vibe's own folder-trust list still
  deciding whether it loads them; its account's MCP servers, connectors, and
  hooks come with the account's switch (`VIBE_MCP_SERVERS`,
  `VIBE_ENABLE_CONNECTORS`, `VIBE_ENABLE_EXPERIMENTAL_HOOKS` unset; for
  OpenCode, whose launch in a trusted Project outside Plan unsets
  `OPENCODE_DISABLE_PROJECT_CONFIG`; and for every other ACP agent, whose
  rows' entries become readable and whose refusals below end, with Grok's
  own trust list readable again; maintainer decision, 2026-11-14,
  [detail](design/provider-runtimes.md#acp-agents-run-as-themselves)). That
  code runs under the provider's own sandbox and the thread's level, and
  Octant reports that it loaded. Every other runtime keeps the rule above.

  Gemini CLI and Qwen Code are the exception to a deny: their settings loaders
  fail on a file they cannot read, so under Strict Octant refuses to start
  either one in a Project whose code the person has not allowed for it that
  holds the entries in their rows, before the process launches
  (`refusesProject` on the profile, checked beside the mode refusal). Outside
  Strict either one starts there in every mode and loads those files, as on
  its own, unless the person turned its setup off for the account or thread
  (maintainer decision, 2026-11-21). Every other Project starts as before. The refusal is a start failure, not a
  capability change: the runtime still reports what it can do, and the failure
  says why. Their rows name what would end the refusal.

  Three gaps remain open. Folders above the Project root: Copilot, Devin,
  Kimi Code (`.mcp.json` at the repository root), and Mistral Vibe look
  upward, and a root deny does not reach a parent folder; Grok's trust rule
  covers every level. The runtime's own profile: Octant reuses the person's
  Copilot, Grok, Kimi, Vibe, Cline data, Goose, Gemini, Qwen, OpenCode, and
  Kilo profiles for sign-in, so MCP servers, hooks, and plugins the person set
  up there (for example `~/.copilot/mcp-config.json` and installed plugins,
  `~/.grok/config.toml` and `~/.grok/plugins`, Kimi's `config.toml` hooks,
  Cline's MCP settings file, Goose's `extensions`) still load; Kimi's
  `mcp.json`, `skills`, `plugins`, and `hooks` are the denied exception.
  Closing either needs a per-runtime switch or a profile that holds only the
  sign-in. For Mistral Vibe and OpenCode the profile is not a gap: under
  [Key providers run as themselves](#providers) the person's own setup in it
  is meant to load. On Linux a denied file appears as an empty file rather than a
  missing one, which a runtime may refuse to parse, and a deny path that does
  not exist is skipped. So when the person has no Grok `trusted_folders.toml`,
  an agent could create one in the writable `GROK_HOME` during a session.
  With folder trust forced on, that file cannot switch the gate off, but an
  entry in it could trust a folder for a later session of the same process
  until the next launch hides it.

  Where a skill is found decides who sees it, in the catalog, the palette, the
  turn resolver, presets, Code profile admission, and Canvas refresh. A skill
  below the Project root belongs to the one thread whose working directory
  reaches it (`scope`). A skill at a Work or Code Project root belongs to that
  Project (`projectScope`): every thread and new-task draft of the Project
  shares it, and no other Project sees it. Chat matches no Project scope,
  because a Chat Project has no folder. User-global and bundled skills carry
  neither and reach every thread. A Project scope is its own field, not a
  `scope` without a thread, so a client that predates it drops the field
  rather than refusing the snapshot; the host still filters every turn.

- Marketplace network is on user action: curated catalog search is in-memory;
  inspect/install fetches the pinned GitHub tree; standalone skill search
  queries skills.sh and npm with the typed text; Agent Plugins search queries
  npm with the publisher-adopted `agent-plugin` / `agent-plugins` keywords,
  validates every candidate at listing time (bounded tarball bytes, canonical
  root `plugin.json` `$schema`, unsafe-path and link rejection), lists the real
  identity and digest, and resolves exactly the listed `name@version` from
  cache. A candidate that fails validation is not listed. Opening Settings does
  not fetch a catalog.
- A structured mention cannot install, trust, enable, or elevate anything.
- A curated workspace preset may name skills, and naming is all it does: the
  host reports each named skill's state (in use, installed but not enabled,
  not installed) and installs, trusts or enables nothing.
- A selected MCP server component reaches Chat, Work, and Code turns through
  the provider's app-managed tool transport. The host resolves the selection
  against the thread's own mode scope, connects the supervised session for
  that scope, offers only the selected tools, and refuses the turn when the
  provider or model cannot carry Octant's tools. Below Full access the first
  call to any tool of a server waits for an approval, shown in the open
  thread; that one answer covers all of that server's tools, bound to the
  server's signing key, and a Plan turn is still asked for every call
  (maintainer decision, 2026-11-12; next item). At Full access a tool of a
  trusted and enabled server runs without asking, on a thread marked by
  outside content too
  ([the Full access rule](#security-and-authority); maintainer request,
  2026-11-12); a Plan turn on such a thread still asks. Built: the Full access
  rule, and below Full access a server asks once and that answer covers all
  of its tools (next item). The answer is bound to the server's signing key
  for a signed package, and for an unsigned one to its version and digest
  and to the run of updates the host takes from the source the person
  trusted (next item). Who may answer: a local window or a device the host's
  own person paired, alike, for any prompt on a thread it may drive, with the
  same answers, remembering included (maintainer decision, 2026-11-12).
  Built: such a device answers any prompt whose thread still stands in the
  Project the prompt recorded, whichever window, device or host turn raised
  it, and its answer is kept as a local window's is, journaled as the device.
  The three rules below hold for a local window and for every other device
  session (a device the hub introduced, an agent grant):
  - A local window answers its own turns' prompts, and any prompt raised by
    a host-owned turn or by a paired device's turn on a thread that window
    may drive (bound to the Project the prompt recorded; no window binding
    holds a Chat thread, so every local window may drive one while it is
    still active and in the Chat Project the prompt recorded, or in none).
  - Such another device session answers only the prompts its own turns raised, approve
    once or deny, and only while the thread is still active and bound in
    that Project (a Chat thread: still active and in the same Chat Project,
    or still in none). It never sees or answers a local window's, another
    device's, or the host's prompt. `/api/extensions/tool-approvals` is
    forwarded to paired devices as `extension.tool-call.answer-once`; the
    approval service, not the route policy, applies these rules.
  - A prompt raised by a device that is no longer paired (revoked, or past
    its registration's deadline even before the expiry is reconciled) goes
    to nobody else and runs out.

  Any number of those approvals may wait across the host (maintainer
  decision, 2026-11-21; before, a host-wide cap of 32 denied the next call at
  once): a call waits for its answer before its turn can make another, so
  the turns running bound how many wait. An unanswered approval does not expire: it waits in Needs you until a
  person answers it, and a host-run turn with no window (a routine, a goal
  loop) waits there too instead of being refused (maintainer request,
  2026-11-12). Built: an approval has no expiry and holds no timer; it is
  denied only by an answer, its turn stopping, its thread's archive or
  deletion, or its window's authority being revoked, so a prompt whose device
  is no longer paired waits until one of those. It waits as the prompt in
  its thread (`/api/extensions/tool-approvals`), and the pending-requests
  read (Needs you) lists it to everyone this paragraph lets answer it: the
  raising window or device, and, for a prompt a turn raised under the host's
  own scope (a routine's run, a usage-limit resume) or a paired device's
  turn, every local window that may drive the thread (maintainer decision,
  2026-11-13). Each new prompt is also told to the paired phones as an
  approval-needed notification. No MCP tool call runs without a scope: a
  Chat turn the host sends with no window (a usage-limit retry replaying
  the turn's selections) runs its tool calls under the host's own scope, so
  its prompts wait and are listed the same way; before, such a call reached
  no window and was refused.
  An MCP
  server's launch command starts the server, not a shell the model holds, so
  a stdio server is declared `mcp`, not `shell`, whichever package format
  carried it. The sandbox grants reads around the file it launches, not around the
  interpreter a `#!` line names, so a stdio server whose command is a `#!`
  script is refused before it starts and is never reported ready. A script
  inside the plugin is refused on any host. On macOS a launcher found on the
  host path or outside the plugin (`npx` and `npm` measured, which fail at exec
  under the profile) is refused as well, with the form to declare instead:
  `node` as the command and a script from a package installed inside the
  plugin's own folder (`${PLUGIN_ROOT}/node_modules/...`) as an argument; the
  profile reads that folder and not a global install. `uvx`, and `uv` run
  as `tool` or `run`, are native binaries that fail under the profile for a
  different reason (they read `uv` beside them through a Homebrew link), so
  they are refused by name; the working form is a virtual environment inside the
  plugin with its `.venv/bin/python` as the command. Extension processes have no Linux confinement, so no other host
  starts one in the first place.

  A stdio server has no network unless the bundled catalog entry for its
  reserved `connector-<id>` package lists hosts (`egress` on
  `ConnectorCatalogEntry`). The host looks the hosts up from the catalog by the
  folder its own store wrote; a package never names its own, so a third-party
  or hand-added server never gets any. Seatbelt cannot name a host, so the
  process is granted one loopback port (`allowLoopbackPorts`) and the host runs
  a CONNECT-only proxy there for that session (`hostAllowListProxy`): it
  tunnels port 443 to the listed names (`*.example.com` covers names below
  example.com, not example.com), refuses plain requests, other ports, and any
  name that resolves to this computer or a local network, and stops with the
  process. `HTTPS_PROXY` and `NODE_USE_ENV_PROXY=1` point the server at it.
  Such a server is `proxied-stdio` for grants: it can carry what a thread has
  read out in a call's arguments, so on a tainted thread every call asks and the
  answer is single use, exactly as for a network server. Rationale: the
  alternatives were a global network grant (any host) or no network (the
  connector cannot work); a host list the host enforces keeps the confinement
  and the writes limit while allowing the one service the person connected.

- **MCP HTTP session recovery.** A successful initialize and tool listing is a
  connection observation, not permanent service or document readiness. An
  unknown-session HTTP 404, failed network request or unreadable response
  retires that transport and removes its tools immediately. The existing
  transport-close path records the component unavailable without guessing a
  vendor-specific cause. Every Streamable HTTP POST and session cleanup DELETE
  goes only to the configured address and refuses redirects, so a server cannot
  forward a request body, configured header, or session id to another address.
  A normal JSON-RPC application refusal keeps the healthy session. Cleanup is
  best effort, bounded and idempotent; a late call from the old transport cannot
  evict a replacement session.

  The failed call is never replayed: a response can disappear after the server
  committed a write, so its outcome may be unknown. Only a later authoritative
  task selection/reconciliation may initialize and list a replacement under
  the current mode, Project, thread, trust and enablement; another explicit
  invocation is needed to call a tool. Sibling sessions remain independent.
  Reconnecting the same tool catalog changes no task, transcript, draft or
  provider session. When a provider fixes tools at session start, the driver
  compares current definitions with its persisted starting fingerprints before
  resume. Withdrawing tools keeps the native session and host refusal policy;
  adding a tool or changing its definition refuses continuation. Chat and Work
  refuse before accepting the draft. Code parks the recorded, unsent turn and
  restores the draft. **Continue with updated tools** explicitly sends that
  draft in a fresh session through the existing bounded, journaled conversation
  text handoff. The previous native session and full task history remain
  preserved; hidden reasoning and tool activity do not transfer, and omissions
  are disclosed. The choice grants no tools or authority, never replays a failed
  call, and is not made by routine dispatch. Drivers report this through the
  provider SDK rather than vendor checks in the host. Legacy fixed-tool cursors
  without definition fingerprints require the same choice before offering a
  nonempty catalogue.

- **Remembered MCP tool approvals.** Below Full access a server asks once
  (maintainer decision, 2026-11-12): the first approval of any tool of an MCP
  or connector server is kept for every tool of that server in that Project,
  so a server asks once and not once per tool. The approval journals a grant
  with no tool name and no listing digest
  (`extension.tool-grant-recorded@1` on the Project's `extension-tool-grant`
  aggregate): it binds the Project, extension, package, component, and
  the package version and digest, so it covers every tool the server lists,
  including one added later under the same digest. The person may narrow the
  answer to the one tool from the card ("Allow only this tool"), which
  journals a grant for that tool in place of the server's. A tool's grant
  binds the Project, extension, package, component, and MCP tool name, the
  package version and digest, and a SHA-256 of the tool's name, description,
  and input schema as its server listed them at connect; the provider-facing
  tool name is not part of it, because that name embeds the thread. A later
  call in any thread of the Project that a grant covers runs unasked,
  under the calling turn's own authority and only while the component is
  effective and selected on that send. Any mismatch asks again, so a changed
  listing is a new question for a tool's grant, and a package update is a new
  question for both kinds except under the same-key rule below
  (`decideExtensionToolGrant` in `@octant/domain`). Both kinds are revoked,
  listed, and forgotten the same way, and the Plan and outside-content rules
  below apply to both. The approval view states what an approval covers
  (`answerCovers`: `server`, `server-on-thread`, or `call`), and the web
  card's choices and copy follow it: "Allow all tools of this server", "Allow
  this server in this thread", or "Approve once". The phone's approval card
  follows the same field with the same three choices and the same sentence
  on what allowing covers, and offers "Allow only this tool" where the host
  keeps the answer (maintainer decision, 2026-11-13; built). The card never
  decides what is kept: for a turn whose answer the host does not keep it
  receives `call` and shows Allow and Deny. The payloads hold
  identifiers and digests, never a call's arguments or result. The host
  compiles that same bounded input schema when the tool is listed; an invalid
  schema, a schema unsafe for bounded synchronous validation, or a duplicated
  tool name omits the affected tool. Each call's JSON must satisfy it before an
  approval is requested, a remembered grant is consulted, credentials are
  resolved, or the server receives the call. Validation never coerces or
  rewrites arguments. An advertised draft-07, 2019-09, or 2020-12 dialect
  selects the matching validator; an absent dialect uses 2020-12, and any
  unsupported dialect omits the tool. A saved catalog Agent access choice
  takes precedence over ordinary remembered approvals and the Full access
  shortcut for that managed component.
  - A grant grows only through that answer from a person, at a local window or a device the host's own person paired (maintainer decision, 2026-11-12). No route, command,
    manifest field, structured reference, tool call, model output, or
    host-owned turn (a routine, a goal loop, a usage-limit resume, a child-run
    delivery) can create one. A host-owned turn in the Project may use one,
    but the prompt it raises covers that one call and records nothing, even
    when a person answers it: nobody chose to send that turn. An answer is
    kept from the local window whose own turn raised the prompt, and from a
    device the host's own person paired, which is that person: it lists and
    answers any prompt whose thread still stands in the recorded Project,
    whichever window's turn raised it, and its answer is journaled as the
    device (maintainer decision, 2026-11-16; built). A hub-introduced device's
    turn may use a grant, and its prompt covers one call and records nothing,
    whoever answers; that device answers only its own turn's prompts, once.
  - A package update signed by the same key keeps the package's trust and its
    remembered tool approvals; a new or missing signing key asks again
    (maintainer decision, 2026-11-12). Built for a package whose signature the
    host verifies on install: an update signed by the publisher key pinned
    for the package keeps the trust and the package's on switch it had, both
    journaled again after the update's own commit
    (`outsideDriverUpdateKeepsTrust` in `@octant/domain`), and a remembered
    approval, for a tool or for a whole server, also covers a version the
    same verified key signed; a changed tool listing still asks. A new key, a
    missing signature, a package with no pinned key, and an update that
    widens what the package may do all ask again. The host verifies a
    signature on the way in for every package kind that can carry one
    (maintainer decision, 2026-11-13; built): an Agent Plugin, a Codex
    plugin, a language server, a debug adapter and a Canvas export target
    are checked with the provider driver's own check
    (`readPackagePublisherSignature`: the same `octant-signature.json`, the
    same Ed25519 message, with no protocol line), against the files as they
    arrived and the name the source gives the package (the npm package's
    name, else the plugin's own). A signature that does not verify refuses
    the package; an unsigned package is still accepted. No author can state
    a key: a manifest the host builds takes it from the verified signature
    alone, and an authored manifest that names one is refused as a
    host-assigned field. The key is pinned at the first trust of a signed
    version for any kind, a version the pin did not sign (another key, or
    none) is held for its publisher and loses its trust and its switch until
    the person trusts the new publisher or forgets the old one, and a key
    reads as verified only for a retained version and only when it equals
    the pin (`readVerifiedPublisherKey`). Two packages carry no signature
    because the host assembles them itself: a standalone skill, whose files
    it re-roots under `skills/`, and a server the person adds by hand. The
    signing tool signs any kind when given `--name` and `--version`.
  - An unsigned package's update keeps the package's trust and its
    remembered tool approvals when the host took it from the source the
    person trusted (maintainer decision, 2026-11-13; built). The source is
    what the host records for every package: its `source` (the folder, the
    catalog entry, or the package reference) and, for a package fetched from
    npm, the registry and the package name; the version and the tarball's
    integrity are not part of it (`sameExtensionSource`). Such an update of a
    trusted package that may do no more than the reviewed version is
    journaled as `update-kept-from-source` in the same journal append as its
    commit, so a stop cannot keep the update without its notice
    (`unsignedUpdateKeepsApprovals`), and the versions of one unbroken run of
    such updates share an update line: a whole-server grant, a tool's grant
    (its listing still compared), and a marked thread's answer given to one
    version of the run hold for the later ones (`readUpdateLine`). The
    installed card then shows an **Updated** notice with the previous and the
    new version, both digests and the date, and **Roll back to v…**, one
    press that selects the previous version again and journals its trust and
    the switches it had (`rollback-package` with `restoreTrust`, honoured
    only for the version the notice names; the previous version's files are
    the retained copy every update keeps, verified before use). A roll back
    ends every remembered approval of the package, as any roll back does,
    so the server asks once more afterwards. It asks again, as before: when
    the package was not trusted, when the update may do more, when the
    source differs (every install path derives a package's identity from
    its source, so a different source is a different package and a new
    install), and wherever a key exists or existed, where the key rule above
    decides. The first signed update of a package the person trusted
    unsigned is such a case (`updateAwaitsPublisherTrust`): no key is pinned,
    so the key on it is one nobody accepted. That version loses the
    package's trust and its switch and does not run; the installed card
    shows the key's fingerprint and says that trusting the source pins it,
    and **Trust source** is the person's one confirmation, journaled with
    the pin in the same append. From then on a same-key update keeps trust
    and approvals, and another key or a removed signature is held for its
    publisher. It is not lighter than a changed key because a first
    signature proves nothing about who made it; the unsigned version's
    approvals do not carry to it, so its server asks once more. An
    outside provider driver is left out and keeps its per-digest admission.
    Accepted risk: whoever controls the trusted source, or the path to it,
    can publish an update that runs under approvals already given. What
    bounds it: the notice, the one-press roll back, the ask a server still
    gets once per source and per marked thread, the asks no grant spares
    (Plan, a tool the catalog marks ask-every-call), the capability check
    that holds a wider update, and the confined launch
    ([threat model, AC7](security/security-architecture-threat-model.md)).
  - A Plan turn is asked for every call, and the answer covers that call
    alone. A Chat thread outside a Project remembers a grant for the
    account (maintainer request, 2026-11-12): the same events with no
    Project, on one fixed account aggregate
    (`EXTENSION_TOOL_GRANT_ACCOUNT_AGGREGATE_ID`). Only a thread outside a
    Project uses an account grant; a Project's thread keeps to its own
    Project's grants, so an answer given in Chat never spares a prompt where
    a Project's files and shell are in reach. An answer that asks to be
    remembered where it cannot be is refused and the call keeps waiting.
  - Below Full access, on a thread that has taken in outside content, a grant holds for a
    stdio server, which Octant launches with no network and writes limited to
    its plugin data (a stdio server a catalog entry gives listed hosts is not
    one: it asks like a network server). A network (HTTP) server's tool asks once per thread and
    server after the mark, then runs for the rest of that thread, because its
    arguments can carry out what the thread has read and one answer says the
    person accepts that for this server (maintainer decision, 2026-11-12).
    That ask is Strict's: outside Strict the mark adds no question and the
    remembered grants decide as before it (built).
    A Project's or the account's grant does not spare that question, and
    every MCP result marks its thread, so a network server asks once more
    after that thread's first tool result. The answer covers no other
    thread: it is journaled as a recorded approval that names the thread
    (`threadId` on `extension.tool-grant-recorded@1`, on the Project's or the
    account's aggregate), for that server and that package version and
    digest, so another marked thread is asked for itself and a host restart
    does not ask this one again (maintainer decision, 2026-11-13; built). It
    binds the package as a whole-server grant does, so it holds across an
    update the same key signed or the same source supplied, and any other
    update asks the thread again. Uninstall, rollback, and withdrawn trust
    end it along with the stored grants, by the same revocation and the same
    journal-order rule, so trusting or installing the same version again
    does not revive it. Settings does not list it among remembered
    approvals, because it spares no prompt anywhere else.
    A server's JSON-RPC application error is a result for this boundary too: its
    bounded message is marked, watched, and framed as outside content before the
    provider reads it. Host validation, transport, authentication, cancellation,
    and timeout errors remain host-authored and do not taint the thread.
  - Disabling the plugin or component, archiving the Project, or switching a
    mode off leaves grants stored and unused. Uninstall, withdrawn source
    trust, and rollback revoke them (`extension.tool-grant-revoked@1`), so
    installing or trusting the package again restores nothing. The
    revocation is a second append after the lifecycle commit, so a grant also
    stops standing when its extension's latest uninstall, rollback, or trust
    withdrawal is later in the journal than the grant, whether or not the
    host stopped before appending the revocation; Settings does not list it
    and a call asks again. A person
    revokes one through `/api/extensions/tool-grants`, which
    lists and revokes and has no request that adds a grant. Settings ›
    Permissions lists them by Project with Revoke, a whole server's grant as
    "All tools of" that server and the account's under "Chat outside a
    Project", and the prompt offers "Allow only this tool" to a local window
    and a device the host's own person paired (maintainer decision,
    2026-11-12; no other device session is offered it).
  - This covers only the tools Octant itself calls. An MCP server that a
    provider runtime starts from the person's own configuration (for example
    a Codex Work or Code thread using `~/.codex/config.toml`) is called
    inside that runtime, is never seen by Octant, and stays under the
    runtime's own approvals.
- Core capabilities (browser/computer use, tests, Apple validation, approvals,
  memory, subagents) are app-managed and provider-neutral; no core capability
  depends on an optional extension. Computer use is destination-shaped: the
  host reports whether a screen exists, and an adapter performs
  observe/execute/cleanup. A host with no destination reports the capability
  absent and refuses actions as a value rather than throwing.
  Thread-leased disposable Linux desktops, their provider seam, artifact
  transfer, and verified lease teardown are in scope for the first preview
  (design accepted on 2026-10-26), in
  [Disposable desktops](design/disposable-desktops.md). The lease contract,
  the `desktop-provider` seam with its conformance suite, the host lease
  service, the host-local provider (a virtual X display in a dedicated
  Bubblewrap launch, Linux only), artifact transfer, a Code send's binding
  of `octant_computer` to one of its thread's leases, the Code dock's
  Desktop tool, a Code Project's stored desktop recipe with its settings
  editor (where a local window or, not built yet, a paired device enters the key
  a cloud recipe's provider
  reads, kept only in the host credential store's desktop-provider
  namespace), and E2B, the first of the two named cloud providers (E2B and Cua
  Spaces), are built; Cua Spaces, reached through the person's local Cua daemon, is
  designed (accepted on 2026-10-27), and its local-daemon port and its driver
  for a Space on this computer or on another of the person's computers that
  the recipe names are built and
  offered, with the maintainer's live smokes still owed; see
  [Disposable desktops](design/disposable-desktops.md#cua-spaces-through-the-local-daemon).
  A driver whose provider runs a daemon on this machine reaches it only
  through the host's daemon port: one Unix socket under the home of Octant's
  user that the host checks for symlinks and other owners before connecting,
  only the methods the driver declares, and no header the driver supplies.
  Octant stores no credential for such a provider: its daemon holds the
  person's sign-in, a recipe names one of the driver's placements instead,
  and a lease records the daemon it used so teardown goes through that same
  daemon. A cloud driver reaches its provider only through the host's
  HTTPS port, which sends nothing outside the hosts the driver declares and
  attaches the person's key from the credential broker's
  `/v1/desktop-provider-credentials/*` namespace itself; a person confirms
  every desktop that bills or runs off this machine while the setting
  "Confirm each billed desktop" is on, which it is by default (maintainer
  request, 2026-11-12). Billed desktops
  are off until a person, at a local window or a paired device (not built yet:
  today a local window only), sets a monthly spend cap; each
  billed lease is estimated from the recipe's hourly cost before it starts
  and refused if it would pass the cap, and no agent can change the cap
  ([Disposable desktops: C5](design/disposable-desktops.md#expiry-and-teardown-when-the-daemons-host-may-die)).
  A host lists E2B, and Cua on Linux and macOS, from its first start; a recipe
  can name either, and a provider whose setup is missing (no credential store,
  or no Cua daemon running) is listed as needing setup and refuses every start
  ([Disposable desktops: offering E2B and Cua](design/disposable-desktops.md#built-offering-e2b-and-cua)).

**Canvas export.** A destination plugin contributes an export target through
`@octant/plugin-api`. The contribution names the formats it accepts. The host
offers it only when the package is installed, trusted, enabled, and effective;
a disabled or uninstalled target is omitted, not listed as refused. The server
renders the Canvas to Markdown or HTML, shows an approval card with that
payload and the destination, and calls the target only after approval. PNG and
PDF are drawn in the host's own browser, the one the Canvas preview uses
([Canvas visuals](design/canvas-visuals.md)): a card for them names each file
and its size instead of showing a body, and a destination receives named files
only if it declared the format. A host with no browser refuses a picture export
as a value (`unavailable`) before anything is held. The
call returns a receipt (a link, a path, or a remote id) or a typed refusal.
A local package declares exactly one `canvas-export-target` component in
`octant-canvas-export.json`, with a bundled JavaScript entry, its contribution
and a bounded set of exact HTTPS origins. The host assigns identity, source,
digest and review; package code runs no installation scripts and receives no
filesystem, shell or credential authority. Package/component activation is
resolved in the Canvas's current host, mode, Project and thread scope. Install,
trust and enablement remain distinct. Duplicate target IDs are omitted.

Executable exports use the portable `canvas-export/1` stdio protocol through a
host-owned supervised worker; package modules never enter the server process.
Each invocation gets a fresh process and private temporary directory. The OS
profile denies ambient host data, direct network, child execution and fork.
macOS uses the existing deny-default native process boundary; Linux and Windows
remain host-prohibited until their corresponding boundary is implemented and
verified. A shared protocol is not evidence of platform confinement.

The reference page-host example includes a local package document naming its
built `dist/index.mjs`. Bundle the public SDK schemas with the entry before
installation: an isolated package cannot resolve SDK imports from the host
checkout. Its endpoint and allowed-origin declaration belong to the reviewed
package; a worker inherits neither host endpoint environment variables nor
keys. The installed-example native smoke exercises the real folder loader,
journal, separate trust and enablement, approval and supervised process with a
controlled HTTP response. That proves package integration, not a live external
publication or the packaged window's approval interaction.

Destination descriptions may be synchronous or asynchronous, with a ten-second
host deadline and an eight-second worker deadline. Inspection/module loading
and description have no network access. A changed activation or package identity
invalidates the pending card. The host binds a journal-derived admission revision,
not the general package state version or catalogue epoch: starting/stopping one
isolated invocation must neither invalidate itself nor drain sibling invocations.
Explicit disable/uninstall, integrity holds and uncertain startup cleanup keep
their ordinary gates, and replay rebuilds the admission revision.
The approval names the declared HTTPS destinations;
only the approved export phase may request mediated HTTP operations, with no
ambient cookies, credentials or authorization headers. The host enforces the
exact origin, public IP addresses at connection time, bounded requests and
responses, and no automatic redirect following. It rechecks current activation
before dispatch and completion. At most eight requests (four in flight) and a
thirty-second export deadline apply; termination and revocation stop the owned
process and abort its requests. Failure after possible external effects requires
checking the destination before retrying; the host never retries automatically.

Each approved export journals its intent (`canvas.export-intent@1`) before the
destination is called, and its outcome (`canvas.export@1`) after; both are
rebuilt by replay. When the intent cannot be journaled, nothing is sent and the
answer is an `unavailable` refusal. When the destination was called but the
journal could not take the outcome, the answer is `unrecorded` and carries the
destination's outcome; it is never reported as a failed export. At startup,
before any export is decided, the host settles every intent with no outcome as
`unconfirmed`: a restart cut it off mid-delivery, the host cannot read an
arbitrary destination back to learn whether it published, so it records
neither success nor failure and never delivers it again. The Canvas's export
offers list those exports, newest first and at most eight, and the export panel
says each was not confirmed and asks the person to check the destination before
exporting again. A later recorded export to the same destination retires the
notice, and so does the person's Dismiss (`POST
/api/canvas/export-notice-dismiss`), journaled as
`canvas.export-notice-dismissed@1` and accepted only from a local window; a
paired device's dismissal is refused, so a remote client cannot quietly clear
the host's record of an uncertain publish. Exports journaled before intents
existed replay as they were. In-app Canvas sharing records no separate intent:
creating a share is a single journal append with nothing sent off the host
and is idempotent on its snapshot id, so there is no window in which it can be
half done. A target that passed activation is still reported honestly as
`not-connected`, `ready`, or `refused`. A local target may describe the exact
file it would write, and the card then names that path: approving a card that
names an existing file is the confirmation to replace it, and a call without
that confirmation writes a numbered copy beside the file instead of over it.
The rendered Markdown, HTML, and the artifact preview SVG read numbers through
the shared Canvas formatter and draw marks to the shared chart specifications
and the shared squarified treemap layout, so an exported reading matches the
screen rather than growing a second reading.

**Canvas HTML file.** Save as HTML file and Copy HTML on the Canvas surface are
not a destination: `POST /api/canvas/html-file` renders the HTML export's
document for the version the window names, under the same window
authorization as reading the Canvas (a paired device's read grant included),
and returns it to that window, which downloads it or puts it on its clipboard.
No plugin is called, no approval card is held, and nothing is journaled, because
nothing leaves to anyone but the reader. The file carries its own
`default-src 'none'` policy and loads nothing; each design's declared images
that resolve under the version's provenance are written in as `data:` images
within a per-file image budget, and the file has its own size cap so the answer
fits the remote gateway. The owning rule is in
[Canvas: HTML file](design/canvas.md#design-block).

The folder destination ships in-tree on that same port, so it is offered,
approved, and journaled exactly as a plugin's contribution is. Its folder comes
from the host folder browser — a renderer sends a candidate the host listed, and
the host resolves the path — and is remembered per Project, with a host-wide
folder for a thread filed nowhere, in a `canvas.export-folder-changed@1` journal
frame rebuilt on restart. A folder must be inside the person's home unless the
standing access-outside-project approval exists, the same rule the artifact
mirror's global folder follows. Writes are confined to the chosen folder and are
atomic: a temporary file is renamed into place, so a reader never sees a
half-written export. The folder is stored by its real path, and a write whose
folder no longer resolves to that path — because it or a folder above it was
replaced by a link after it was chosen — is refused rather than followed. The
user guide's exporting page (`octant-site/docs/guide/export.md`) states the same rules
for a person.

The GitHub Gist destination ships in-tree on the same port. It reuses the GitHub
connection Octant already resolved through the `gh` command — the host-managed
credential, never a token read by this code — so a host with no usable
connection reports `not-connected` and one whose credential is stored in plain
text reports `refused`, the same states the other GitHub capabilities report.
The connection state is read on demand, when an export lists or prepares its
destinations, and kept until Octant's own GitHub commands report a change; a
state that cannot offer the gist is read again on the next listing. No GitHub
call happens at host start. A GitHub refusal other than a rejected credential
(for example a connection without the `gist` scope) is reported as declined, not
as GitHub being unreachable. A remote destination can describe more than a file:
`describeDestination` names the account the export acts as and the audience the
result will have, and a destination's own note, which the approval card shows
verbatim. The person chooses `secret` or `public` on the card, the choice
travels back through the `canvas-export-decision` request into `exportDocument`,
and the card states plainly that a public result is visible to anyone. A gist is
Markdown only and one file named from the Canvas title with a `.md` extension;
the rendered document passes the same secret-and-path filter every exported
document does, and one that fails it is refused rather than published. The
receipt is the gist URL and its id, journaled in `canvas.export@1` like any
other destination's.

**Connectors and user-added MCP servers.** A person connects an MCP server
from Settings › Skills & Extensions without writing a package: Add MCP server
takes a command Octant starts (with arguments and environment) or an address
it connects to over Streamable HTTP (with headers). Environment values
belong only to a command and headers only to an address: the dialog keeps the
two lists apart and submits only the selected transport's, and the request
contract refuses a command carrying headers or an address carrying
environment before anything is written, so a value meant for a local process
never reaches a remote server. The host writes an
ordinary Agent Plugins package for it (`plugin.json` and an `mcp.json` with
the one server) into its own folder under the data directory and registers it
under the `user-added` source kind, so the activation ladder, per-call
approvals, remembered grants, taint rules, and the confined launch apply
unchanged; the package is installed, trusted and switched on as one act,
because the person just typed it in: the route sends the one-step install any
plugin uses (`install-package` with `trust` and `enable`), journaled as the
install, the trust and each switch. **Add only** in the dialog sends
`installOnly`, which installs the server and leaves Trust and Turn on as the
person's own steps (maintainer decision, 2026-11-13; built). Only a local
window or a device the host's own person paired may add one
(`/api/extensions/user-servers`; maintainer decision, 2026-11-12); a
hub-introduced device and an agent grant cannot. A value the person
marks secret never enters the package: the host stores it in the credential
broker's own namespace for these secrets (`/v1/mcp-server-credentials/*`, the
`mcp-server-credential` Keychain service or Secret Service attribute) and the
package carries `${OCTANT_SECRET:<id>}` in its place. The session manager
fills references in at launch, only for a package the host's own store of
generated folders vouches for by source reference (the installed manifest's
source kind is rewritten to `plugin-package`, so it cannot be the authority),
so a third-party package can never name a secret; a reference the broker
cannot answer fails the launch rather than starting the server with a blank.
Uninstalling the package removes its folder and every secret it referenced,
and an add that fails before the package is installed removes them too, so a
retry with the same name is not blocked. Refusals travel as typed results
(HTTP 200) like every other extension command, so the dialog shows the host's
own sentence.
On a host without a broker the add is refused when it carries a secret, with
the Octant app named as the way to do it. **Found on this computer** ("Found
on this Mac" on a macOS host). The same Settings section lists what Claude Code and
Codex already know on the host's computer, read-only: the MCP servers in Claude
Code's `~/.claude.json` (the person's own and the ones kept for a Project
folder Octant knows), a Project's `.mcp.json`, and Codex's `[mcp_servers.*]`
in `~/.codex/config.toml`; and the plugins each has installed (Claude Code's
cache and claude.ai-synced folders under `~/.claude/plugins`, Codex's
`~/.codex/plugins/cache`). Listing changes nothing: no server or plugin is
imported, trusted or enabled until the person clicks that one item, and
Octant never writes to the other tools' files itself (the one way it changes an
account's own tools is below). The listing names each item
by an opaque id and shows a command line or address, never a path or a
value. Adding a found server is the same act as Add MCP server: `${VAR}`
and the tools' token variables are filled from the host environment only in
a value the broker can hold (an environment value or a header), and that
value is marked secret so it goes to the broker. A variable in the command,
an argument or the address is never expanded, so no host value reaches the
listing or the saved package; the row names it (`unsupportedPlaceholders`).
A variable the environment lacks is named on the row rather than invented
(`needsValues`). The server refuses to add either kind before writing
anything, and the row's button is off with the reason; the person adds such
a server by hand. The folder import returns what the loader left out of a
plugin as diagnostics on its inspection, so the review shows them. A found plugin goes through the ordinary folder
import for review and install; the folder loader reads all three layouts
(Agent Plugins, Codex, Claude Code) and turns a Claude Code plugin into an
Agent Plugins package in memory, keeping its skills and MCP servers and
leaving its commands, agents and hooks behind, with a note saying so. This
is the one place the home folder's `.claude` is read, and only for this
explicit listing; it is still never a skill root. **Tools on a Claude Code or
Codex account.** Settings › Skills & Extensions › Library › Claude and Codex
lets the person add or remove an MCP server, a plugin marketplace, or a plugin
on one Claude Code or Codex account by running that program's own commands
against the account's own folder (`claude mcp add|remove`, `claude plugin
marketplace add|remove`, `claude plugin install|uninstall`; `codex mcp
add|remove`, `codex plugin marketplace add|remove`, `codex plugin add|remove`;
the lists come from `claude mcp list`, `claude plugin list --json`,
`claude plugin marketplace list --json`, `codex mcp list --json`, `codex plugin
list --json`, and `codex plugin marketplace list --json`, read from the
installed Claude Code 2.1.314 and Codex 0.164.0). This is the single exception
to "Octant never writes to the other tools' files": the file is still written
only by the provider, never by Octant, and the rule that follows holds. **The
person reads the exact command first**, as the shell-quoted command line with
the account's folder variable and a `<secret>` placeholder, plus a plain
sentence on what it adds, and chooses Run this command once; `plan` returns a
plan id and a random confirmation token, `apply` runs only that plan with its token, once,
within the time set in Settings › Limits (`toolingCommandConfirmMinutes`,
ten minutes by default, up to a day; maintainer decision, 2026-11-21), in the
window that asked, and refuses when the account or
its folder changed since (`changed-plan`), comparing the command written out as text when its turn comes, not a hash. **The person only**: every step
needs a local window's capability or a paired device's session (maintainer
decision, 2026-11-12; a request forwarded from a device the host's own person
paired is taken, and one from any other device is refused,
`not-a-local-window`), and no agent tool or route reaches
it, since an agent holds neither. **No shell**: the program is started with
an argument list, every value is validated first (names are
`[A-Za-z0-9][A-Za-z0-9._-]{0,63}`, a web address must parse as http or https
without credentials, a marketplace is `owner/repo`, an https address, or an
absolute folder path, nothing may start with a dash where a name or source is
expected, length is bounded, and no control character passes), a value after
`--` is one argument whatever it contains, and the scope is named (`user`) on
every Claude Code command so the account changes and not the folder Octant
happens to run in. These commands are the program's own management commands, run once after the person confirmed the exact command, not a provider runtime turn, so they sit outside the runtime confinement matrix and its gate; the runner module is named for that (`providerToolingRunner`) rather than as a provider process. The child gets a minimal environment (the account's folder
variable and the same pass-through list the account's launch uses, no inherited
provider keys), no input, a 45 second limit for a list and 120 seconds for a
change, and 64 KiB of output, scrubbed of the secret before it is returned or
logged. **Secrets**: neither program takes a secret on its command line safely
(`-e`, `--env`, `-H`, `--oauth-client-secret` are arguments other programs can
read), so Octant passes no secret that way. A plain environment setting or
address is checked on a best-effort basis: a name that says secret, token,
password, credential, key or authorization, a value or query parameter that
looks like a key, or an address with a user name is refused, but a value that
carries no such sign cannot be told from an ordinary one. The one exception is Claude Code's
OAuth client secret, which its `--client-secret` option reads from the
`MCP_CLIENT_SECRET` environment variable: the value is held in the credential
broker's namespace for MCP servers under the plan id until the person runs the
command, given to the child through that variable only, and removed after the
run, when the person cancels, or when the plan expires (a timer deletes it even
if the window is gone; a host that stops in that window leaves the entry until
the plan id is deleted, because the broker does not list its namespace). For Codex only the name of the variable it reads
a bearer token from is accepted, never the token; a plain setting that looks
like a key is refused. **Journal**: `provider.tooling-applied@1`, its own
single-event aggregate, names the provider, the account, the command kind, the
name the person gave, whether it succeeded, and whether a secret was used;
it carries no address, argument, value, or secret. **What stays forbidden**:
hand-editing a provider's config files, running a command the person was not
shown, doing it from an agent (and, not built yet otherwise, from a paired
device today), passing a
secret on a command line, showing a command whose text can differ from what runs (control,
format and line-separator characters are refused in every value), accepting a marketplace's own install command for
the person (the program's `--yes` is never passed), and any command the
installed version lacks (the section says so and offers nothing). A tool added
this way lives in the provider's own folder, so it reaches an Octant thread only
while that account runs as itself ([Key providers run as
themselves](#providers)) or at Full access; the panel says so and links to
that switch. Rationale: the maintainer asked for a GUI to add tools to Claude
Code and Codex per account; the provider's own commands are the supported way
to change those files and keep them valid across versions, a shown command
with a one-time confirmation keeps the person's authority over what runs, and
an argument list with validation closes the shell-injection and
option-injection routes that a free-text command would open. Listing runs
`claude mcp list`, which asks Claude Code to health-check each configured
server, so a list can take several seconds and starts the person's own
servers. **Project pins.** A plugin can be pinned to a Work or Code Project from its
card in Settings (Use in a Project, one switch per active Project). A pin is
the person's standing choice to offer that plugin on every turn in that
Project without naming it with `@` each time; it is journaled as its own
aggregate per Project (`extension.project-pin-changed@1`) and projected like
tool grants. At turn start the Work and Code services hand the Project's
pinned ids to the turn's extension resolver, which places each pin against
the same catalog the person's own selections are checked against: a pinned
plugin becomes one selection per component, carrying the package identity
and catalog epoch a selection needs, and a plugin the person also named this
turn keeps exactly the components they chose. Only a package that is in that
catalog with every component effective rides along: a pin to anything else
is skipped rather than failing the turn, so a disabled or removed plugin
never blocks work. A pin grants nothing: every tool call still
asks, or uses a remembered approval in that Project, and the resolver's
catalog, mode and provider checks apply as for an explicit selection. Chat
has no Project and no pins. Only a local window or a device the host's own
person paired sets a pin; any other paired device
may read the list. Uninstalling a package forgets its pins everywhere.

**Where a package works, on its card.** Each installed package's card says in
words where it works, derived from the same data and rules the host applies
at activation: the manifest's modes, narrowed per mode to the components that
`isExtensionComponentModeSafe` allows there, and the provider families it
names, or every provider when it names none; a package with MCP servers adds
that a provider which cannot carry Octant's tools refuses a turn that selects
them. The card never claims more than the activation ladder would grant.

**Library.** Settings › Skills & Extensions opens on the Library, one
searchable grid over connectors, plugins, skills and MCP servers. It is a
projection: it joins the bundled connector list and local Paper setup, the installed extension
snapshot, the Marketplace results a person already searched for in this
session, and the read-only local look at what Claude Code and Codex already
have, and it adds no read of its own, so opening it fetches nothing and the
Marketplace fetches switch changes nothing about it. Each card shows its
source, provider and one next step: a connector that is not installed shows
Connect (Add key… when the vendor issues a key), a Marketplace or found item
shows Review, and an installed item shows its state only when the state tells
something (needs trust, off, blocked, on). The authority level, taken from the
capabilities its components declare (instructions low; tool servers, network,
browser, apps and agents medium; files, commands, screen control,
credentials, hooks, other apps and Apple tooling high; a connector is medium
and says which host receives requests), stays on every card as three dots and
is stated in full in the detail. The page leads with a small hand-picked
Featured row of connectors from the bundled list (`featuredConnectors`), so it
shows with no network and with Marketplace fetches off. The set is fixed: a
connected connector stays in the row and shows its state on its card (it also
stays under Installed), so the row never has a hole; narrowing to not installed
shows only the featured ones that are not connected. The row lays out in 1, 2,
3 columns so six cards never leave a ragged last row. A skill's card line is the
skill's own description and is left out when the host gives none. The page then groups what is
installed first, then what is not by the catalog's own categories, Marketplace
results and tools found on this computer; a search is one flat list.
Each group stays closed until opened and opens during a search or filter.
Each item is one compact row of one height (mark, name, source, authority
dots, and its state or next step at the trailing edge), in two columns on a
wide card; a row says its next step, not a repeated state, and its name opens
the detail. More than ten uninstalled items show the first eight with "Show
all N"; everything installed is always drawn, and items awaiting a decision
(blocked, awaiting trust, not connecting) lead.

Library, Connectors and Server connections open the same detail for a catalog
connector. The detail states its reach before the person confirms Connect and
collects the key or starts the sign-in the entry requires. Select another
credential option for GitHub or Airtable from that service’s detail. An
installed connector offers sign-in and connection recovery there. Connecting
installs, trusts and turns on the package as one act, from the Octant window
of the host or a device the host's own person paired (maintainer decision,
2026-11-12).
Rationale: one press on a card would connect without the authority statement
in view. A Marketplace plugin
is read first (the same inspection Marketplace makes, so the Marketplace
fetches switch still governs it) and then one confirmation, **Install, trust
and turn on**, installs, trusts and turns it on, for any plugin or connector
and not only a provider driver (built; the activation ladder above states the
rule). **Install only** adds it and nothing more, and Trust and Turn on stay
available as separate steps for a person who wants them.
Found tools and blocked items still open Installed, which keeps their flows.
A connector with a bundled mark shows it (`connectorLogos.ts`; each is a
CC0 Simple Icons path with its source recorded beside it and noticed in
`PROVIDER-LOGOS-LICENSE.txt`, drawn in the text colour so the theme owns the
colour); one without a clear source and licence keeps a two-letter tile, so
Stripe, Sentry and Supabase differ. Rationale: a card that says the same
thing on every item hides the one thing that differs, and install belongs where
the person decided to.

**Connectors catalog.** Settings › Skills & Extensions has a Connectors view:
a bundled, first-party list of hosted MCP servers (`connectorCatalog` in
`@octant/domain`), each with a name, one line, a category, search keywords,
the vendor's own address and setup page, and how it is reached: sign-in
through the MCP authorization flow, a key the vendor issues sent in one
header, or nothing. An entry whose address stops behaving as its auth says is fixed or
removed; `bun run connectors:probe` checks every address and setup page
and runs weekly in CI and on demand, never in pull-request checks or the app;
a failing entry is fixed or removed in the catalog, not patched in the UI.
Google's preview servers answer `initialize` without a credential and ask at
the tool call, so the probe accepts that for a sign-in entry whose well-known
resource metadata holds up, and says so. Nothing is fetched
to show the list, so it adds no request and no marketplace disclosure; the
catalog relates to the plugin marketplace only in that both end in an
installed package under the one activation ladder. A remote browser's disabled
Connect action names the local-host requirement in its own row, describes the
service's sign-in/app-registration/key requirement, and links to the concrete
host-window setup steps. It never implies that a browser can complete that flow. Connect makes an
ordinary user-added server for the entry's address and then starts the
sign-in, or takes the key (kept in the broker like any user-added secret),
or just connects. The add request carries the entry's id; the host accepts it
only for an id in the bundled catalog at that entry's own address, and names
the package `connector-<id>`, a name it refuses to a hand-added server. Any
plugin author can pick that name too, and the installed source of a
generated package reads `plugin-package`, so the extension API marks each
package its store of generated folders vouches for (`addedInSettings` on the
package state); the mark comes only from that store, never from the
package. The view recognizes a connected entry by that package name on a
marked package, never by a display name or the name alone, so neither a
server a person happened to call "Linear" nor a third-party plugin named
`connector-linear` shows as Connected or receives its sign-in. An installed
card for a marked package is titled with its one server's name, the name the
person typed or the connector's own, and says "Added by you" or "Connector"
instead of the generated slug and "Plugin package". The add's answer names the package it
created (`addedPackage`), and the sign-in starts on that package rather than
on whichever one a snapshot diff shows. An entry is listed only after a probe showed the address
behaving as its kind claims (a sign-in server: 401 with resource metadata,
an authorization server with PKCE S256 and either dynamic registration or
a verified registered-client setup); a vendor without a supported client
setup is listed as a key entry or not at all. The shared registered-client
foundation does not itself add vendor entries or promise their eligibility. Hide keeps an entry out of
sight on this computer and Show hidden brings every entry back; that
preference lives in the renderer's storage, since it changes nothing on the
host. Connecting works from the Octant window on the host or from a device the host's own person paired, like Add MCP server (maintainer decision, 2026-11-12).

**Agent access for a catalog connection.** The connector detail in Library,
Connectors or Server Connections holds one choice for the installed route.
**Allow** covers supported tool calls in eligible interactive tasks, limited
by the connection's credential and scopes and the task's own authority.
**Ask** requests approval per call, including at Full access. **Off** removes
the connector from managed tool discovery, closes its sessions and withdraws
pending approval. An in-flight write may have completed and needs checking
before any retry. Plan, Strict, Project bounds, and service approval still
apply. A host-owned routine or limited remote device cannot inherit the
interactive Allow. Unsaved choices use the existing tool approval policy.

The host journals the connection's extension and component IDs, the saved
choice, a binding digest and the actor. The digest binds the catalog route
and package to the verified account and scopes or to the opaque consent
grant when account identity is unavailable. Reconnecting with the same
binding keeps Allow. Changed consent, scope, package, stored key or an
uninstall, rollback or trust withdrawal holds a stale Allow until the person
chooses again. The Settings route validates the binding and revision and
admits only the host's person. Credential values and connector content stay
out of these events.

The same detail lets the person choose Allow, Ask, or Off for each
destination provider account. Off is the initial choice. The host records
the binding behind each managed connector result before a model receives
it. Before sending text, summaries or context to another provider, the host
checks the conversation's bindings, including history through the selected
turn of a branch, fork, or Code merge-back. A thread mention checks the
destination before sharing its source snapshot across provider accounts.
The receiving thread retains the snapshot's connector binding digests for
later handoffs, even when the source changes or its outside-content warning
is cleared. A Side Chat checks the source
snapshot before sharing it across provider accounts. It identifies the
source account from the transcript's recorded answers, and retains the
source receipt for later handoffs. A continued session can refer to its
unchanged snapshot without transferring it again. Allow
authorizes future transfers on the same binding. When at least one binding
requires Ask and all others permit sharing, a message the person sends can
wait for one approval from a local window or a person-paired device. The
answer covers the pending transfer and expires if the relevant history,
destination or policy changes. It grants no standing access. An automated
send can use standing Allow. With Off, the person can review their choice
or start a fresh conversation. When earlier MCP data has no provable
connection, a fresh conversation is required. Clearing the
outside-content warning preserves the recorded binding. This check
protects the [authority boundary](#overview-and-principles) for data
leaving the host.
An entry that needs an app the person registers also carries numbered
`setupSteps`, shown beside Client setup before sign-in: the vendor's part,
worded only from what the entry and its linked guide already say, then
Octant's part (the callback address, the client ID, an optional client secret
linked from a secret store, Save, Sign in). The steps never name a vendor
screen the catalog cannot vouch for; the guide link stays the authority for
those.

**Composio.** The catalog lists Composio's hosted MCP server
(`https://connect.composio.dev/mcp`, probed 2026-11-12: 401 with resource
metadata, an authorization server with PKCE S256 and public dynamic
registration) as one sign-in entry. It is how a person reaches Gmail, Google
Drive and other apps whose vendors offer Octant no client of its own: the
person signs in to Composio, and Composio holds the vendor sign-ins. That is a
different custody from every other entry: Composio stores those credentials
encrypted on its servers, and the content the agent reads or writes passes
through them, so the vendor's own authorization never reaches the broker.
Composio documents its standard cloud as US hosted and determines its
retention. The entry discloses that path before sign-in. The sign-in grant to
Composio itself lives in the credential broker like any other. Zapier likewise
discloses that requests and results pass through Zapier and that the
configured apps and actions determine reach. The saved connection choice and
the task's authority apply to these gateway routes. No Composio API key
entry exists: the sign-in covers personal and organization accounts alike,
chosen on Composio's side.

**Local command connectors (Jottacloud).** A catalog entry may be a program Octant
runs instead of a hosted address (`auth.kind: "command"`). It names one npm
package by exact version and registry integrity, the entry file inside it, fixed
non-secret environment, one secret value, the hosts it may reach (`egress`, see
the stdio paragraph under extensions), and tools that ask on every call. The
person's Connect sends the entry id and the secret only; the host rebuilds the
command from the catalog and refuses a request whose command, arguments or
environment differ, so a renderer or paired device cannot make Octant run
anything the catalog does not name. Connect is still the host window only.

- **Install.** The host downloads that exact tarball from the npm registry,
  refuses it unless it matches the pinned integrity, unpacks it with the bounded
  tar reader into the generated `connector-<id>` folder's `node_modules`, and
  runs `node` on the entry file there. No `npx`, no install scripts, no
  dependency resolution at run time: the package ships one bundled file, so the
  pin covers everything that runs. The pin is exact; a new version is a catalog
  change, reviewed like any other. `bun run connectors:probe` checks the pin
  still exists on the registry. The host needs `node` on its path; when it is
  missing the launch fails with the usual component reason.
- **Secret.** The one-time login token the person pastes goes to the credential
  broker as `${OCTANT_SECRET:<id>}` like any user-added secret. Jottacloud's
  server reads it only while its token store is empty, so after the first
  start it is never used again; Octant leaves it in the broker (removed on
  uninstall) rather than rewriting the package.
- **State.** The server's token store is `${PLUGIN_DATA}/tokens.json`: inside
  the plugin data folder the sandbox already confines writes to. Uninstalling
  stops the package's processes and then removes that folder
  (`removePluginData`), so a reinstall starts with no login. A second process on
  the same store would refresh the same token and revoke the session, and the
  host starts one process per thread scope, so this connector is `exclusive`:
  while one thread's process runs, another thread's start is refused with a
  message that it frees up when that connection closes. Sharing one process
  across scopes is a later change.
- **Approvals.** The server starts read-only (`JOTTACLOUD_READ_ONLY=1`); the
  catalog does not turn write tools on. `delete_file` and `create_share_link`
  are listed as ask-every-call: they publish or remove data, so no remembered
  approval covers them even in a Project, and the answer approves one call.
  Every other tool follows the ordinary `proxied-stdio` rules.

Rationale: a registry-pinned bundle was chosen over `npx` (a launcher the
sandbox refuses, resolving dependencies at run time) and over a GitHub source
(no committed build output to pin). Residual risk: the pin trusts the package
publisher's account at the time of pinning, and the server can read and change
the roots it is given (`/Sync` by default); the egress list and per-call
approvals limit where data can go and what is deleted or published.

**Asana setup.** The catalog uses Asana’s `https://mcp.asana.com/v2/mcp`
endpoint. The person creates an MCP app in Asana, registers Octant’s callback
and links its client secret in Client setup. The connected account's access
determines which tasks and projects the server can reach. A saved catalog
connection at the older address is marked blocked and offers removal in
the same detail before setup for v2. See
[Asana’s setup guide](https://developers.asana.com/docs/integrating-with-asanas-mcp-server).

**Atlassian and Airtable setup.** Both non-featured entries use the existing
MCP PKCE sign-in, generated-package activation and credential broker. Atlassian
uses `https://mcp.atlassian.com/v2/mcp`; its path-scoped issuer, published DCR and
S256 metadata were checked on 2026-11-06. A Cloud account and organization
permission for the client are required; site restrictions and IP allowlists
still apply. Do not switch a failed connection to a legacy SSE endpoint.
Airtable uses `https://mcp.airtable.com/mcp`, with the exact origin resource
`https://mcp.airtable.com` advertised by its protected-resource metadata. Only
that exact transport has this resource alias; arbitrary sibling paths and
queries retain exact resource matching. Its issuer advertises S256, public DCR
and metadata-document identities. Shared Client setup also supports a manually
registered public client and retained exact callback before separate consent.

A separate Airtable personal-token entry sends a broker-held Bearer token at the
same vendor endpoint. The person limits scopes and selected bases/workspaces in
Airtable; OAuth selection and the vendor's third-party integrations page control
OAuth base access. The catalog and Library do not invent a list of accessible
bases from a credential: authorized task tools report accessible resources, and
permission errors remain visible. Read-only tokens omit write scopes. Revoked
OAuth credentials follow normal refresh/reconnect without tool replay; a missing
or revoked PAT is replaced explicitly through the existing key flow. An admin
may need to allowlist the integration. No vendor CLI or extra authority is
required for either HTTP connector.
Sources: [Atlassian setup](https://support.atlassian.com/atlassian-rovo-mcp-server/docs/getting-started-with-the-atlassian-remote-mcp-server/)
and [Airtable setup](https://airtable.com/developers/agents/mcp/getting-started).

**HubSpot setup.** The non-featured HubSpot entry uses the vendor's Streamable
HTTP address `https://mcp.hubspot.com/` and opens the shared registered-client
setup before separate account consent. A person creates a HubSpot MCP connector,
registers the exact retained callback, and links its client secret through the
existing broker. The public discovery checked on 2026-11-06 advertised resource
and issuer `https://mcp.hubspot.com`, PKCE S256, `client_secret_post`, empty scope
lists and no dynamic registration. No fixed scope list is invented: permissions
are chosen in HubSpot consent and depend on the person's account. Consent can
permit reads and writes; task activation and tool approvals still apply.
Subscription, user permissions and Sensitive Data settings affect tool and object
availability. Setup does not prove authenticated tool readiness. After consent,
use `get_user_details` in an authorized task to inspect the reported access;
expired or revoked grants follow existing refresh/reconnect without replaying a
failed tool. No HubSpot-hosted registration service or shared app secret is added.
Source: [HubSpot MCP setup](https://developers.hubspot.com/docs/apps/developer-platform/build-apps/integrate-with-the-remote-hubspot-mcp-server).

**Local Paper setup.** Paper is a local MCP server, separate from the hosted
connector catalog. The Library includes one bundled setup entry that adds an
ordinary generated user-added package at `http://127.0.0.1:29979/mcp`, with
no headers or OAuth. The add request carries `localSetupId: paper`; the host
accepts only that exact loopback address without credentials and reserves the
`local-paper` slug. The host computes its `localSetupId` only from its generated-package registry
and the exact stored MCP configuration, and strips every package-supplied
claim. An older hand-added package with that name and a different address
therefore never impersonates it. The local
window confirms adding, trusting and enabling through the existing Add MCP
server flow. Project/task selection, effective activation, provider capability
and ordinary MCP approvals remain authoritative; discovery or setup grants no
extra authority. Opening the Library does not start Paper, run a command,
contact its local server or read a document.

Paper's official setup documentation, reviewed 2026-11-02, recommends its
Desktop-installed CLI: copy the absolute executable path from Paper's MCP
panel and pass `mcp` as the argument. That CLI can list tools while Desktop is
closed, but reads and writes require Desktop running with a file open. Octant's
app-managed stdio runtime has no network/Desktop grant, changes HOME to plugin
data, and refuses launcher scripts; this slice does not relax those boundaries
or claim native CLI compatibility. The Library therefore explicitly selects
Paper's still-supported local HTTP path, which Paper serves while a file is
open. A person configuring a provider's own native MCP setup may use the
vendor-recommended CLI under that provider's existing authority instead. If the
CLI is unavailable, the local HTTP setup does not need it. No hosted OAuth
endpoint or client registration is a prerequisite.

Installation is not a readiness check: the Library says the connection is
unchecked and guides the person to open Desktop and a file, then retry in their
task, restarting the agent session when the provider needs to reload tools.
An unavailable component keeps its actual activation/policy reason; the view
never guesses whether Desktop is closed or a file is missing. The vendor does
not document distinct protocol errors for those states, so this setup performs
no document-reading tool call or invented CLI status probe. Actual native
Desktop/file recovery and a representative tool read/write require the native
environment and remain separate acceptance evidence. Source:
[Paper MCP documentation](https://paper.design/docs/mcp).

**Sign-in to a hosted server.** A user-added server reached over Streamable
HTTP shows Sign in under its component in Settings. The host decides which
components those are: the installed package's source reads `plugin-package`
like any other, so the host recognizes its own package by the source
reference its store of generated folders holds, and Settings asks the host's
sign-in status for each MCP server component (`not-applicable` shows
nothing) rather than reading a source kind. A host without the credential
broker still answers `not-applicable` for every other component and names
the missing broker only for a server that could sign in. The host runs the MCP
authorization flow as the protocol lays it out: a bare request to the server
answers 401 and names its protected resource metadata (RFC 9728, or the
well-known path when the header names none), whose `resource` must be the
server's own canonical address, or a server could obtain a bearer meant for
another API and receive it on connect; that names the authorization server;
its metadata (RFC 8414, or the OpenID discovery document) must name that
same issuer, names the endpoints and must allow PKCE with S256; Octant
uses the locally configured application registration when one exists for
that exact resource and issuer. Setup is a `configure-client` request from a
local window or a device the host's own person paired (maintainer decision, 2026-11-12) on the existing `/api/extensions/sign-in` route;
it accepts only a generated hosted MCP server at that resource, and does not
begin consent or alter an existing account grant. Safe registration metadata
lives separately from account grants in the existing MCP sign-in state file,
so sign-out and ordinary restarts retain the registration. The shared component
control offers **Client setup** independently of **Sign in**. Only that explicit
setup action discovers the issuer and available authentication methods and
prepares a retained, copyable exact callback; it neither dynamically registers
an app nor starts consent. **Save client setup** rechecks the discovered resource,
issuer and token endpoint and the prepared callback and refuses changed bindings. It accepts a
registered public ID or an advertised HTTPS metadata-document identity. A
confidential client chooses an item reference in an already linked secret store,
using the same broker pointer validation and MCP credential namespace as a
server's secret header; the host creates the opaque reference, and no raw
secret or caller-created reference is entered in this form. An unavailable,
locked or missing item refuses the save. Saving an unchanged identity can keep
its existing secret reference; replacing the registration does not rewrite an
existing account grant or replay consent. Setup is refused during a pending
sign-in. Setup and consent mutations are ordered per resource; ordinary bearer
reads and other resources do not wait on interactive discovery or secret lookup.
A broker Begin holds that per-resource order for at most twenty seconds; a later
answer naming an attempt is cancelled, so an unanswered Begin cannot block
sign-out, setup or removal of the server.
Shared-state mutations and rollback use one short commit queue and owner-only
atomic file replacement. Broker deletion never holds that global queue. Before
linking, a fresh client-secret UUID is reserved durably in the same state file;
committing the registration consumes the reservation atomically, and removing
the last owner transfers its UUID to a retirement reservation in that same
commit. No setup changes while any component using that resource awaits
consent. Terminal consent removal also checks the last pointer owner.

At most 256 distinct owned or reserved client-secret UUIDs may be tracked;
existing owners remain usable at the limit, and another secret is refused
before provisioning. Both pointing and deletion wait at most ten seconds.
A lost or uncertain point reply may precede a late broker set: no clear or
absence reply can settle it, so its UUID remains reserved. A definitive original
point completion after timeout may only retire the pointer, never configure an
app or start consent; another explicit Save uses a fresh UUID. Only a definitive
reply from the original clear releases its reservation; an uncertain outcome
is retained across restart and is never silently evicted, replayed or accepted
as a new setup reference. Relinking an external item always creates a fresh
UUID. The bounded operator recovery procedure in the Plugins and skills guide
requires stopping host and broker, proving each retired pointer has no owner,
and deleting that exact scoped broker item before removing its reservation;
sign-out does not promise to repair uncertain cleanup. A superseded pointer
stays while any registration, retained grant or pending attempt references it.
Late bearer replies cannot mark or attach a replaced grant. A pre-registered
client supplies its public client ID and an exact callback
`http://127.0.0.1:<configured-port>/oauth/callback`. A metadata-document client
uses an HTTPS document URL as its public client ID only when issuer metadata
advertises `client_id_metadata_document_supported: true`. If no setup exists,
Octant registers itself as a public client (RFC 7591,
`token_endpoint_auth_method: none`) naming a loopback callback whose port it
chose first. Then the host OAuth runner runs
its ordinary PKCE flow under the `mcp-authorization` dialect, which sends the
server's canonical address as `resource` (RFC 8707) on authorize, exchange and
refresh, binds the chosen port, and accepts an empty scope list.

The closed `slack-mcp-user` wire dialect is one explicit exception to transport
and OAuth-resource equality: only `https://mcp.slack.com/mcp` maps to resource
`https://mcp.slack.com`. Its issuer is exactly `https://mcp.slack.com`, its
authorization endpoint is `https://slack.com/oauth/v2_user/authorize`, and its
token endpoint is `https://slack.com/api/oauth.v2.user.access`. Configuration,
discovery, broker descriptors and persisted grants retain and check the
transport/issuer/resource/endpoints independently; the origin is never a
wildcard for bearer delivery. The dedicated endpoints cannot fall back to a
generic dialect for another transport or resource. Apart from the exact Airtable
transport-to-origin alias described above, other MCP servers keep exact
transport/resource equality.

The observed dedicated metadata advertises `client_secret_post`, not public
`none`, Basic or dynamic registration. A supplied registered app therefore uses
its broker-held secret with that advertised method; general public-PKCE docs
do not establish public-client compatibility for this metadata. Only
`search:read.public` is selected, and it must be advertised: no read/write scope
union or implicit write grant is requested. The broker independently checks
that selected request scope. The dedicated response's `token_type: user`
describes the grant identity; this dialect interprets it as the HTTP Bearer
scheme. It checks `ok`, refuses malformed/non-user success, keeps only bounded
error categories, and retains the closed dialect and its binding across
refresh and ordinary restart. Documented revoked/expired/invalid-refresh
errors ask for sign-in again, while rate limits and service outages retain the
grant for a later attempt. Ordinary MCP token interpretation is unchanged.

A registered Slack app must explicitly retain `redirectHostname: localhost`
with its fixed callback port before Begin. The exact URI is
`http://localhost:<port>/oauth/callback`; an older registration without that
choice retains its `127.0.0.1` meaning and must be updated explicitly, never
silently rewritten. The broker binds both `127.0.0.1` and IPv6-only `::1` at
that same port without DNS or a wildcard listener. Either bind failing refuses
the attempt and closes any partial listener; it never picks another port or
claims that one family suffices. The callback must arrive from loopback with
the exact localhost Host authority, method and path. State, PKCE and any
reported issuer remain bound to the attempt. Success, denial, timeout and host
close release both listeners, including a bind completing after host close.
Every other dialect keeps its existing loopback callback policy.

A broker status read has a ten-second bound at the HTTP client and service
boundary. Timeout or transport failure is unknown status, not proof that the
consent/exchange ended; its owner must be retained for a later explicit status
check or cancellation. A late response to the expired read does not become a
new sign-in result. The renderer's MCP sign-in fetch/body has its own
thirty-second caller bound, aborting where possible and ignoring a late answer
even if an adapter ignores abort. This does not assert that a host operation
stopped or that a setup save failed; an unknown save is checked by reopening
setup. Other extension RPCs keep their existing policy.

Completed MCP grant sign-out first retains an unusable cleanup owner in the
existing sign-in state. A broker failure or ten-second cleanup-stage timeout
keeps that reference and offers Finish signing out; it cannot begin replacement
consent or attach a bearer meanwhile. Only confirmed broker deletion and a
persisted local removal complete sign-out. Application registration remains.
A late response to an expired cleanup wait cannot silently complete the action.
If writing the intent fails, the running host refuses use and retains the
original owner rather than deleting its broker grant; a failed disk write does
not claim durable intent across restart.
An owned generated package cannot be removed while a completed sign-out owner
awaits cleanup: finish signing out first, so its existing retry control remains
reachable. During an admitted removal, new explicit sign-out is refused by the
same package gate; internal post-removal cleanup keeps its existing order.
This does not revoke an established grant early or change uninstall ordering.

Grant replacement, sign-out intent and a proven revoked/expired grant retire
the existing session manager's authentication generation for only that
extension/component, across its task scopes. Tool indexing and desired sessions
are removed before transport cleanup, whose wait is bounded to ten seconds.
An already resolved task-tool closure and a held approval recheck the current
record before dispatch. Old initialization, transport-close callbacks and late
call completion cannot reinstall or retire a replacement session. Calls already
dispatched may have completed and are never replayed; their late result is not
adopted as current authenticated content. Unrelated components stay usable.
Only later authoritative task reconciliation initializes and lists again with
the current broker grant; Settings does not probe tools.

Settings › Skills & Extensions › Installed opens with **Server connections**:
every installed MCP server and connector with its package, transport, state,
last error sentence and when the host last saw it connect or fail. The
listing (`/api/extensions/connections`, `list`) is composed on the host from
retained facts only: the lifecycle snapshot's switches and blocks, the stored
sign-in record's status read as a reader (a pending attempt reports its last
view and is never polled, so a listing cannot finish a sign-in), the session
manager's memory of open sessions, in-flight connects, failures and the last
successful connect (kept after an idle close), and the installed `mcp.json`
read from disk for the transport. Reading it never connects, signs in,
discovers endpoints or lists tools, so a server no task has used yet reads
Ready rather than Connected. States, most decisive first: Off (package or
server switched off), Needs sign-in (sign-in-again, consent pending, an attempt
whose status or cancellation is not confirmed, client
setup required for a registered-client connector, or a
catalog connector that signs in and has no sign-in while not connected, or a
signed-out server the person typed in by hand, not a catalog connector or
local setup, whose last `initialize` was refused with a Bearer challenge naming
its resource metadata (RFC 9728) at an address discovery reads (https without
credentials, or http on this computer), read by the same parser sign-in discovery
uses on its own `initialize` probe; cancelling a first sign-in keeps that
refusal, since no grant changed; signed out alone is only an offer, since a
hosted server that takes a key or nothing reports it too, and a bare 401, or a
refusal only of the tool list, stays Not connecting), Connecting, Not connecting (the newest fact is a
failed attempt or closed transport, with its reason), Connected, Blocked (a
lifecycle block such as quarantine, or a sign-in connector on a host whose
sign-in is refused, such as one without the credential broker), Ready. A server with sessions in several
task scopes shows its newest fact. The Connectors row and the Library
card and detail flag a connected server that needs attention with the same
state and reason. A row that needs sign-in offers the existing sign-in
control; a failed row offers **Reconnect** (`reconnect`), which retires that
component's authentication generation, sessions, desired state and failures
in every task scope through the same path a sign-in change uses, so the next
authoritative task reconciliation connects fresh; a task using it elsewhere
connects again on its next turn. Reconnect connects nothing itself and never
replays a failed call; it is the person's act, at a local window or a device the host's own person paired (maintainer decision, 2026-11-12; any other device session may read the listing only). Rationale: connecting from
Settings would discover tools outside a task's authority, so the person's
action only clears what blocks the next authorized connect.

A thread says so itself when its next turn would get a server that reads Needs
sign-in, and carries the same sign-in control
([Thread view](design/thread-view.md#server-sign-in)). The host decides which
servers those are (`/api/extensions/connections`, `thread-sign-in`) from the
thread's mode and id, the selections the next turn would carry, and the `@` names
its draft could not select: the Project's pins (Work and Code), those selections
and those names, each put through the checks the turn itself makes against the
thread's own activation. It reads the listing of those servers alone, and
says, for each one it names, which of the draft's refused names are that
server's, so the composer selects only those again once it is signed in. It does
not ask the sessions, because a turn drops a
server whose connection failed, the composer refuses it, and a missing sign-in is
what makes it fail. A thread whose turns carry no extension tools (a Project on
a server, Strict on Windows, or in Work and Code a model known not to carry
Octant's tools) names none. The answer is told only to a principal the sign-in routes admit, a local
window or a device the host's own person paired; every other device session is
refused, so it is never shown a sign-in it cannot do. The read writes nothing,
and no address, code or token passes through it: the sign-in and its one-time
relay are the routes below, unchanged.

For an existing host-owned HTTP OAuth session, an approved explicit invocation
checks the exact retained grant owner again before dispatch. Credential access
and refresh each have a ten-second stage bound. A known expired token or a
grant marked after an actual HTTP401 uses the existing broker refresh profile,
then reads access again; an unavailable or still-expired result never falls
back to the session's captured bearer. The owner, descriptor and authentication
generation are checked after awaits. A changed authorization digest retires the
session and tools before sending that invocation, requiring normal subsequent
authoritative task reconciliation. It does not replace headers in place or
probe from Settings. Missing account identity is not guessed from a token or
client registration.

An actual HTTP401 retires the current session and marks only its captured grant
for refresh on a later connection; it never replays the failed tool call.
Ordinary MCP application errors retain their existing behavior. A late old
credential check or401 cannot mark, refresh or retire a replacement. Editing
application setup does not replace the account grant's retained client identity,
issuer, resource or secret binding during refresh.

Completed MCP cleanup uses the broker runtime's existing exact-grant retirement
path, with no invented issuer revocation endpoint. It refuses new access and
refresh for that grant, joins its captured in-flight refresh and any issued
store write, and only then deletes. Unavailable deletion retains retirement and
the local sign-out owner for explicit retry; a caller timeout cannot claim
success while a late write may resurrect a grant. Siblings remain usable.
Runtime retirement is in memory; native failures and process loss do not imply
a durable recovery engine. Changed fixed-tool catalogues use the explicit
conversation continuation described under MCP HTTP session recovery; transport
retirement itself never replaces a provider session.

The authenticated broker also accepts cancellation of a retained MCP PKCE
attempt only under the actor and descriptor recorded at Begin. It takes no
caller-selected grant reference. Cancellation closes that attempt's listeners,
prevents a late token response from creating a grant, and waits for any
already-issued grant write before deleting that exact generated reference.
The network caller and broker cleanup wait each have a ten-second bound;
unavailable cleanup is not confirmed cancellation. Its retained attempt keeps
ownership for an explicit retry rather than replaying an exchange or deleting
before an original write finishes. This ownership is in broker memory, not a
new durable recovery system: broker/process loss and native store failures
still need honest recovery handling. Pending Sign out and the explicit Cancel sign-in control use this result
before dropping their pending owner. An unavailable cancellation stays visible
with a retry action and blocks replacement consent or setup for that resource.
An unavailable/unknown status also retains the pending owner and its secret;
only a confirmed terminal broker result retires it. Check sign-in can explicitly
collect a later confirmed result, or Cancel sign-in can clean up that same
attempt, without starting consent again. Background polling never disables
Cancel, and an operation generation prevents an older poll from restoring a
signed-in or awaiting state after cancellation. A lost host reply retains the
appropriate Check/Cancel recovery actions rather than keeping the control busy
forever. These mutations reuse the existing application-setup resource queue; unrelated
resources and ordinary bearer/status reads stay usable. A host-owned generated
server's uninstall prepares cancellation before its lifecycle removes local
retry access, blocks new Begin during that request, and releases the gate in
finally. Pending cancellation failure leaves the package installed with an
actionable retry; folders/secrets and already-established grants are not removed
until lifecycle removal actually succeeds.

The non-featured Slack catalog entry uses this protected registration route.
An explicit Connect opens the shared app-setup view before account consent;
ordinary Library/Connectors list and status reads do not discover endpoints or
probe MCP tools. Only the exact host-owned catalog URL is accepted, without
inline authorization headers. The reusable app-setup view selects and displays this host-owned callback,
then Save retains the same hostname only after rechecking the shown binding.
A secret-only issuer selects its advertised confidential method rather than
pretending public authentication is available. Save remains separate from
account consent, and cancellation/sign-out retain the application identity. Eligible app registration, consent and a permitted tool read
require separate live verification. This catalog entry is a registration-first
setup path, not proof of live service eligibility or tool readiness. No app is
registered or shared secret shipped by this dialect.

The closed Slack token profile may retain bounded endpoint-reported workspace
and user IDs and granted permissions from `team.id`, `authed_user.id` and
`authed_user.scope` in the existing broker grant and sign-in record. It does not
decode identity tokens or infer account names. Missing values are Not reported;
omission during refresh retains prior values only as last-reported facts.
A newly reported change to a known ID, or an explicitly reported permission set
missing `search:read.public`, refuses the token and durably requires explicit
reconnection without an old-bearer fallback. Malformed present metadata also
fails closed. A bounded broker read after consent first persists grant ownership;
ordinary Settings status reads only retained facts. Actual tools and capabilities
are discovered and approved through the normal authorized task lifecycle, never
a Settings probe.

The separate GitHub OAuth App catalog entry keeps the existing GitHub PAT
entry and its generated package and credential ownership unchanged, even at the
same server address. It uses only the reviewed GitHub.com transport/resource
`https://api.githubcopilot.com/mcp/`, issuer `https://github.com/login/oauth`,
GitHub's exact authorize/access-token endpoints, S256 and a retained exact
127.0.0.1 loopback callback. The callback must include the advertised issuer.
This read profile requires a person-owned registered confidential OAuth App,
with its linked-store secret sent by the broker as `client_secret_post`.
Current GitHub metadata omits token authentication methods; this closed dialect
uses the documented form-body method and refuses contradictory metadata.
Generic method defaults and existing DCR remain unchanged. Resource metadata
must advertise `read:user`; issuer metadata must advertise `offline_access`.
These two selected values never expand to the advertised permission union.
Private repositories, private email, writes, GitHub App installation permissions
and device authorization are outside this profile.

GitHub tokens must include positive bounded access expiry and replacement refresh
material. After every code exchange or rotation, the broker makes one bounded,
redirect-refusing GET to the fixed `https://api.github.com/user` endpoint, with
the newly issued bearer, the required application User-Agent and a documented
REST API version. Only a positive safe integer user ID and bounded reported
permissions survive; login, email, repository and organization data are discarded.
A changed known ID, missing `read:user`, broader reported permissions or failed
post-rotation identity verification requires explicit reconnection without the
old bearer. GitHub's `bad_refresh_token` answer to a refresh also ends the grant
and asks for sign-in again rather than retrying. Omitted refresh permission
fields retain only last-reported facts.
This identity read is part of the authentication transaction, never a Settings
tool probe. The same captured-grant refresh/retirement and task approval fences
apply. OAuth profile success does not prove the MCP server offers useful tools
under these scopes: actual GitHub eligibility, rotation and an approved MCP read
remain separate live acceptance gates, and unsupported tools retain normal
permission/reconnect errors. No application is registered by this entry.

The separate GitHub repositories preset deliberately requests `repo`,
`read:user` and `offline_access` for public/private repository read and write.
Before Save and Sign in, the shared controls disclose that `repo` is broad
repository and related organization-resource authority, not a selection of
individual repositories or an OAuth private-read-only permission. PAT and the
original profile-read entry keep distinct generated packages and local grants.
A host-owned catalog receipt derives this broader profile only from the
registered generated folder's reserved canonical path and verified configuration,
with installed package/version/digest checks. A matching URL, plugin-supplied
label or renderer field cannot select it. Discovery and secret linking retain
the captured owner through their waits and the short serialized state commit;
replaced ownership or a changed displayed profile refuses Save/Begin.

The closed permission profile travels through the existing descriptor, both
broker request/response projections, persisted grant, refresh and sign-in record.
Absent legacy profile always means profile-read on hydration. Selected descriptor
and returned grant profiles must match before a bearer can be attached; known
extra/missing scopes refuse. New repository consent cannot upgrade an old read
grant. Reusing one OAuth App may couple GitHub's vendor-side authorization:
if an old read connection refreshes into broader permissions it requires
reconnection instead of using them. Separate local entries are not a promise
of independent vendor consent. A new connection/permission choice requires an
explicit sign-in and normal task/tool approval, never a replay. No advertised
scope union, silent installation migration, optional `public_repo` substitution
or GitHub App installation engine is introduced. Tool/account/org eligibility
and actual approved private reads/writes remain live acceptance gates; fine-grained
GitHub Apps are an optional separately selected capability.

The registered GitHub repository connection also has a host-private Actions
metadata reader for later routine-source integration. Its factory captures the
host-verified generated component, consented grant/registration, numeric account
and prepared repository numeric/node IDs; a displayed name or caller reference
cannot select a grant. Source reads additionally require the host's current
effective activation witness for that exact MCP component; a missing witness or
an already disabled/untrusted source refuses before broker/API reads, and late
reads cannot publish after activation is retired. Application configuration and
account consent keep their separate registration policy. The broker constructs only fixed GitHub API GETs for
`/user`, repository identity and completed workflow-run pages, under that exact
repository-profile grant, with existing User-Agent/API version and strict redirect
refusal. No gh/PAT fallback, broader profile or arbitrary URL/header is accepted.
Expiry joins the existing refresh owner and retirement waits out an issued refresh
write before deletion. Original ownership/generation is checked across reads;
a known account/repository or permission change invalidates the source. Malformed
identity/body or unknown access does not prove account change. A rate-limited 403
or 429 preserves the source with bounded advertised/reset delay, distinct from
actual permission denial. Broker/transport reads have a 20-second stage bound,
and the host source caller retains its separate 10-second stage bound.

Metadata is bounded to 100 runs per page, at most 5 selectable pages and 2 MiB raw
body per response, with closed same-endpoint next-page validation. Only normalized
run ID, positive attempt, workflow/repository IDs, head/branch, conclusion,
timestamps and same-repository URL leave the broker; no token, logs or arbitrary
response body does. It reports the **latest observed completed attempt**, not all
unseen reruns. This reader does not yet create routine occurrences or start a
provider. Durable scheduler/catch-up/gap/loop integration and actual live-account
Actions eligibility remain separate acceptance: a first-seen attempt above 1 or
attempt-number gap must be held/disclosed unless bounded attempt history proves
coverage. Existing manual CI-follow-up markers remain manual obligations.

Scopes
follow the RFC 6749 scope-token grammar, so a URL-shaped scope survives. An
issuer may grant an access token without a refresh token; such a grant lasts
as long as the access token and then asks for a new sign-in. Every issuer
endpoint must be https. The grant lives in the credential broker like a
provider sign-in; the host keeps only its reference, the descriptor that made
it and the issuer's host name, in its own state file, and attaches the bearer
to the launch each time the server connects, refreshed through the broker. A
grant the broker reports gone (revoked, expired, reused) leaves the launch
bare, the server answers 401, and Settings shows Sign in again from the
next status read; a broker that is merely unavailable changes nothing. Sign
out revokes the grant
where the issuer allows and forgets it either way; uninstalling the package
does the same for every sign-in it had. An issuer that offers no client
registration is refused in plain words, since Octant cannot invent a client
id; setup must supply one before consent. A configured callback port is never
replaced with a random port: if busy, sign-in refuses as unavailable. Stop the
conflicting listener and retry; changing a registered callback requires
updating the vendor registration and local setup together. This foundation
supports vendors accepting that exact loopback callback; other callback
strategies and vendor-specific setup journeys require their own verified slice.

A user/admin-owned confidential registration may reference a client secret in
the broker's existing MCP credential namespace, including an existing linked
secret-store pointer. Setup and persisted descriptors carry only that reference,
the advertised `client_secret_post` or `client_secret_basic` method and the
configured token endpoint. Discovery must still name the configured issuer,
and its token endpoint must exactly match the secret's endpoint binding before
consent. Only the broker resolves the secret at token exchange and refresh;
refresh retains the reference and endpoint binding across restart and concurrent
refresh remains coalesced. A missing or locked secret fails without sending a
token request or deleting a healthy grant; restore the configured secret before
retrying. No shared confidential secret ships in the app, and no hosted Octant
confidential-client service is introduced. GitHub's PAT path remains available.
A server that never asks for a sign-in is reported as such. The
person's click on Sign in is the acknowledgment: there is no vendor terms
text for a server they added themselves. A paired device starts, finishes and removes a sign-in as a local window does;
the grant is still stored only in the host's credential broker (maintainer
decision, 2026-11-12; built under **Finishing a connector sign-in from a paired
device** below). A restricted or hub-introduced device can read the last known
state only without polling the broker, since polling can finish the sign-in and
store the grant. The release-boundary hold on a connector
marketplace was lifted by the maintainer on 2026-10-20; the start gates it set
are met by this section and the rules above.

**Finishing a connector sign-in from a paired device** (built;
maintainer request, 2026-11-18). The authorization server redirects to the
exact loopback callback this host registered, which a phone's browser cannot
reach: on the phone, `127.0.0.1` is the phone. A device the host's own person
paired finishes the sign-in by one of two flows, chosen by the host when the
device presses **Sign in**; tokens, the code verifier and any device code
never leave the host's credential broker either way.

- **Who.** Only a `person-paired-device` principal begins or finishes a
  sign-in this way, over its signed session on the private listener. A device
  the hub's roster introduced, an agent grant, a routine and a caller with no
  session are refused before the broker is asked, as today. The device
  that begins an attempt is recorded on it (its id, session and credential
  generation), and only that device may complete it remotely; a local window
  may still finish any attempt at the loopback callback as it does now.
- **Device authorization first.** Where the issuer's metadata advertises a
  `device_authorization_endpoint` and the grant type
  `urn:ietf:params:oauth:grant-type:device_code` (RFC 8628), and the
  connector's dialect allows it, the host asks for a device code and the
  device is shown only the `verification_uri` (or `verification_uri_complete`)
  and the `user_code`, with the issuer's host name. The verification address
  must be `https` on the issuer's host or a host its metadata names; anything
  else falls back to the relay. The broker polls the token endpoint at the
  issuer's interval, slowing on `slow_down`, until the code's own expiry or 15
  minutes, whichever is sooner; the `device_code` stays in the broker. The
  closed dialects keep their profiles: the GitHub OAuth App profile and
  Google's Desktop app profile exclude device authorization, and Slack's
  dedicated endpoints offer none, so those three use the relay. A dialect
  opts in only by its own reviewed change.
- **Otherwise a one-time relay.** The host begins the ordinary PKCE attempt
  with its loopback listener and marks it relay-completable for that device.
  The device opens the authorization address in its own browser; when the
  browser lands on the unreachable loopback callback, the person copies that
  address, or shares it to the Octant app, and the device sends it to
  `POST /api/extensions/mcp-sign-in/relay` with the attempt id. The host
  accepts it only when:
  - the attempt is pending, relay-completable, and was begun by this same
    device, session and credential generation;
  - the address is exactly the attempt's registered callback (scheme,
    `127.0.0.1` or the `localhost` the dialect retained, port and path), with
    no fragment and no user information;
  - `state` equals the attempt's state (compared in constant time), and the
    `iss` parameter matches where the dialect requires it;
  - it arrives within ten minutes of Begin and before the attempt's own
    consent timeout.

  The broker then takes the code through the same callback acceptor its
  loopback listener uses, which exchanges it with the verifier it alone holds,
  stores the grant and closes the listener. The relay is single use: the first
  accepted callback, at the loopback or by relay, settles the attempt and every
  later one is refused `sign-in-settled`. A callback that fails a check is
  refused without settling, at most three times per attempt; the third ends
  the attempt as failed. An `error` callback (the person declined) is relayed
  the same way and settles it as denied.

- **What travels and what is kept.** The device sends the callback address
  once, inside its signed TLS session; the host never logs or journals the
  address, the code or the state, and the gateway records the route and body
  size only. The device receives the attempt's status and, for device
  authorization, the verification address and user code; it never receives a
  token, a verifier, a device code or a client secret. The journal records
  the attempt's start, completion, denial, failure and cancellation with the
  device as the actor and the flow (`device-code` or `relay`), never a code or
  token. Cancelling a waiting attempt from a device names the device.
- Rationale: device authorization is preferred because the phone never
  handles a code at all; the relay exists because most catalog issuers offer
  no device grant and their registered callback cannot change without the
  person re-registering the app. Handing the code to the broker's callback
  acceptor keeps one place that validates a callback, and the PKCE verifier
  that never leaves the broker makes a code copied from the phone's history
  useless to anyone else; binding the relay to the device that began the
  attempt stops another paired device from finishing a sign-in it never
  started.
- Rejected: registering the private listener's address as a second callback
  (it is a LAN or tailnet address with a host-owned certificate the vendor
  cannot verify, and would need every vendor registration changed); having
  the host make an HTTP request to its own loopback listener with the relayed
  code (the listener would then accept a callback whose real source is a
  phone, blurring its loopback-only rule and the Slack dialect's exact Host
  check); an embedded web view in the phone app that watches for the redirect
  (issuers such as Google refuse embedded views, and it would let the app read
  the person's vendor password); and sending the token to the device for it
  to hand back (a token never leaves the broker).
- Residual: the failed callback address, code included, stays in the phone
  browser's history until the person clears it; it is single use and useless
  without the verifier. A device-code phishing page could imitate the
  verification step, so the device always shows the issuer's host name beside
  the user code.

**Google Workspace connectors.** Gmail, Drive and Calendar are separate
connections at Google's documented `/mcp/v1` endpoints. Each service has its
own account consent and offers read-only or read and write permissions. Gmail
adds drafts and sending through `gmail.compose`. Drive adds changes to files
authorized for the app through `drive.file`. Calendar adds event changes
through `calendar.events`. The host requests and checks the exact selected
scope set whether Google advertises fewer, the same or more scopes. Earlier
read-only grants retain their scope and adding write scope requires fresh
consent. Plan requires a read-only Google grant.

Google evaluates each requested action. When its server requires confirmation,
the host shows the vendor's action details and offered choices, including
persistent choices when the service permits them. One response carries the
same tool and arguments and the original opaque state, after the host checks
the session, account and access again. The state stays in memory on the host.
Session retirement withdraws the request. A lost or interrupted response can
leave an uncertain outcome, so the host never retries it automatically.
See [Google Workspace tool confirmations](https://developers.google.com/workspace/guides/mcp-elicitation).

Google's documented native contract is an agentic **Desktop app** public
client, PKCE S256, system-browser account selection and a local loopback
callback. The existing registered-client setup retains that callback and
stores the client identity separately from account grants. When every saved
Google Desktop registration names the same compatible client, Client setup
offers its ID for another Google service. The person saves the setup for that
service and approves its own account consent. No client secret, hosted Octant
service or second token store is introduced. The closed
Google wire adapter within `mcp-authorization` verifies the exact Google resource,
issuer and authorization/token endpoints, requests `access_type=offline`, and
refuses broader response scopes or missing scopes at initial consent. A refresh
may omit an unchanged scope under RFC 6749; a present invalid refresh scope is
refused. A new interactive sign-in obtains
the missing refresh grant with account selection and consent; ordinary
reconnect and restart reuse the broker grant and refresh without opening
consent. Missing, expired or revoked refresh grants require sign-in again and
never erase a task or draft. The wire adapter is available through the same
discovery and broker contract for user-added and plugin MCP servers naming
those endpoints, not through a catalog-only call into host internals.

Google lists Gmail, Drive and Calendar as generally available (checked
2026-12-01). Setup requires a Cloud project, the product and MCP APIs, the
agentic-client setting, consent-screen audience eligibility and any required
administrator approval. Sensitive and restricted scope verification and any
required data security review remain separate from endpoint discovery or an
OAuth exchange. See the [Workspace setup guide](https://developers.google.com/workspace/guides/configure-mcp-servers),
[native client rules](https://developers.google.com/identity/protocols/oauth2/native-app),
and the
[user setup and workflow guide](https://github.com/Ogard-Labs/octant-site/blob/main/docs/integrations/google-workspace.md).

**Computer use plugin.** The bundled Computer component supplies
`octant_computer` through the provider's existing app-managed tool transport on
every eligible Chat, Work, and Code turn, under the offer and approval rules in
[Browser and Computer are tools, not mentions](#process-topology); no composer
selection exists. The public plugin capability is bound to one task, window,
provider, model, and access posture, and may pass the agent's one-line reason
for an action to the host, which shows it on the approval and grants nothing
for it. At Full access outside Strict no first-action approval is required;
below Full access (and under Strict at Full access) the first action in each
application asks once and the grant lasts the thread, and the card offers
**Remember for this Project** (journaled with actor and timestamp and
forgettable in Settings › Computer use; maintainer decisions, 2026-11-12 and
2026-11-19; built). Outside Strict, and at Full access, outside content does
not make later actions ask again; below Full access under Strict that one-time
re-ask stays and withholds Project remembering. Computer use registers on this
Mac as a [thread-secret](#thread-secrets) handle consumer and exposes
`type-secret` (`{ handle, elementIndex, observationId }`) through
`ComputerUseHostPort.typeSecret` (maintainer decisions, 2026-11-24 and
2026-11-28). The plugin never sees the secret value: the host verifies in a
fresh accessibility snapshot that the exact observed element is an `AXTextField`
with `subrole === "AXSecureTextField"` (refusing any other field, including a
visible text box labeled "Password", with `not-a-password-field` and no
override), redeems the one-use handle in host memory, delivers the value only
over the authenticated loopback broker and the driver's private Unix socket
(never a CLI argument, environment variable, or file), and returns only `typed`,
`refused`, or `cancelled` with no screenshot or value. Below Full access, and
under Strict at Full access, each `type-secret` call waits for a one-time
approval naming the app, the window title, and the secret's label, without
reusing app grants or offering **Remember for this Project**; at Full access
outside Strict, no approval is asked. Disposable desktops do not yet support
`type-secret` and refuse it cleanly (deferred to a separate follow-up), and
`reservedApps` remain blocked. Stop, cancellation, changed
authority, or disable revokes
control. Observations carry window and element identities, with screenshots
for image-capable models. Application content remains untrusted.
Lifecycle evidence retains the exact tool authority: Chat may have no Project;
Work and Code still require one. Projectless evidence is isolated from
Project-scoped evidence. If recording startup or approval evidence fails,
the session fails closed, clears pending approval, and cleans up owned resources
without executing a native action. Terminal sessions leave the in-memory list
after five minutes from the last evidence attempt, even if persistence rejected
every event; failed writes never become claimed evidence.

Computer observations verify that the requested window still belongs to the
current application process before requesting its accessibility state or pixels.
A vanished window returns a window-unavailable refusal directing the caller to
list current windows; stale IDs are never silently retargeted. A screenshot
alone never authorizes input: revalidation must resolve that exact window
first, and interrupted work cancels pending approval and input. Driver startup
verifies the driver-reported host bundle identity and its protocol and binary
versions; a failed check refuses admission.

On Apple Silicon macOS, Electron main owns the official CuaDriver SDK and its
private embedded child. The authenticated loopback broker is available only
to Octant's host process; its credentials never enter provider children.
Settings and first-run capability discovery share a guided Computer use setup.
Set up Computer use persists enablement and pending setup before asking macOS
for permissions. Skip for now clears only pending setup; it does not revoke
an existing setting or permission. Pending setup returns to the first-run
readiness view after relaunch while onboarding remains unfinished. After a
completed or skipped onboarding, the local desktop instead opens Computer use
Settings once on launch, without changing that onboarding outcome. Settings exposes plugin enablement, separate
Accessibility and Screen Recording shortcuts, the driver version and update
controls. Both surfaces refresh permissions on focus and visibility changes.
If Octant cannot load its native permission checker, Settings reports that it
couldn’t check either permission and computer control remains unavailable.
Enabled, permissions granted and verified working are separate facts. Only an
explicit successful test reports Verified working. Driver restart/replacement,
disablement, permission loss or an unreadable driver permission answer clears
verification; a saved setup choice never stands in for a live test.

The test is local desktop administration, unavailable to agents, remote clients
and Nightly clients. A native confirmation authorizes capture and one background
click in a temporary, sandboxed Octant-owned window. Main chooses its exact native
window ID and a unique button label; the renderer supplies no target or command.
The probe requires screenshot pixels, a button descended from the exact window's
accessibility root and a verified trusted click result. Driver sessions retain
standard approval policy. No agent app approval is created, and Octant remains
reserved from agent control. The test refuses while tasks use the driver and
blocks new leases and driver replacement until cleanup. Cancellation, timeout,
window closure, shutdown and disablement close the test window and end its session.
Pixels are neither saved nor sent to a provider. macOS grants still require the
person's approval; Octant never edits the privacy database. Existing standalone
CuaDriver installations and their settings remain untouched. An explicit permission setup requests macOS access, then
opens Screen Recording settings if it remains unavailable; macOS may suppress
a repeated prompt. Opening Settings does not grant access. Recheck only reads
the current state and never requests permissions. While the plugin is enabled
and macOS allows Octant, the reported permissions are the running driver's own
`check_permissions` answer, not Octant's: macOS can refuse the child while
allowing Octant (measured with an ad-hoc signed build launched by
LaunchServices), and an unreadable answer counts as refused. The app bundles a pinned,
publisher-verified driver and keeps it current by itself: it checks upstream
daily and after a manual Check for updates, unless the person turned automatic
updates off in Settings › Computer use (maintainer decision, 2026-11-26,
replacing the opt-in default). Only the person's own choice keeps updates off:
a store saved while they were off by default reads as on. Verified updates
stage privately, activate only while idle, and retain the previous version if
startup fails; turning automatic updates off withdraws an update the daily
check staged, while one the person asked for with Check for updates still
installs. Octant's driver SDK is built into the app, so the app can
follow upstream only within one wire contract. The SDK accepts a driver whose
handshake reports the same contract `major.minor` as the one it speaks,
whatever the driver's own version (a new contract minor can break the wire
while the driver is pre-1.0); the check runs at every startup and when a staged
update starts, before it becomes the active version, and an update that fails
it is dropped and the previous driver restarts. Before downloading, the update
check reads each candidate's contract from the manifest upstream publishes at
its release tag and offers the newest release on this build's contract; when
upstream's newest needs a newer contract, Settings says that driver needs a
newer Octant instead of reporting a failed update. A driver an earlier Octant
downloaded runs only while it is newer than the bundled one. A weekly job
(`computer-use-driver` workflow) compares the pin with upstream's newest
release, its contract and the published schemas of the tools Octant calls, and
moves the pin on one draft pull request; a person runs the live Computer use
check before it merges. In November 2026 the pin sat on 0.38.0 (contract 0.8)
while upstream, and the driver Cua Spaces ships, moved to contract 0.9, and
every in-app update was downloaded and then refused at the handshake. Octant
addresses elements by the snapshot's `element_token` and requests the
structured element list; the driver refuses any argument outside a tool's
schema, so a new driver release is checked against the tools Octant calls
before the bundled pin moves. A field the driver marks `is_password` is
protected like one whose role or label says so. The driver
never uses a standalone CuaDriver installation; it runs beside one, such as
the driver Cua Spaces ships, on its own socket and profile. Plan refuses
computer-use control.

A window lists, inspects, answers and stops the Computer use sessions its own
turns started (`/api/computer-use/*`). A device the host's own person paired
is that person, so it lists and stops every session on the host, whichever
window's turn started it, naming the session by its exact thread and
authority; the stop is recorded as the person's from a device they paired
(maintainer decision, 2026-11-16; built). Its approval answers stay with the
sessions its own turns started. A device the hub's roster introduced, an
agent grant and a caller with no session are refused.

**Composer window capture.** In the macOS desktop app, the composer's attach
menu offers **Capture window…** beside **Choose file…**: the person picks one open
window and a PNG of it attaches through the ordinary image path, so the same
model, size, and per-turn limits apply and the server checks authority before
the bytes are stored. It is a person-driven action of the desktop shell, not a
tool an agent can call, and it does not need Computer use turned on. Three
steps keep the person in control, each re-checked in Electron main for an owned
top-level window: listing reads window titles only (a zero-size thumbnail, so
no pixels), the macOS Screen Recording permission is requested only after the
composer explained it and the person chose Continue (a person who denied it is
sent to System Settings instead of prompted again), and a capture reads exactly
the one window id the list returned, through a display-media stream
opened for that source alone in a hidden, network-free page on its own in-memory
session, from which a single frame is drawn. Electron's thumbnail call is never
used for the capture, because a non-zero thumbnail size reads the pixels of
every open window before any can be filtered out. A window that closed before the capture is
reported, never retargeted. Web and phone clients lack the bridge methods, so
they never offer the entry; other desktop platforms omit them until their
capture permission model is designed. Capture bytes go to the attachment path
only, with no telemetry and no copy kept by the shell.

**Managed device tools.** The iOS Simulator and Android emulator panes ride
upstream streaming tools (`serve-sim`, `serve-avd`) that Octant vendors as
pinned, integrity-verified npm releases. Electron main runs them under the
desktop runtime, never a system Node, and each launch receives only an
allowlisted environment, never provider keys, tokens, broker credentials, or
other `OCTANT_*` values. They run unconfined under Octant's signed identity.
Automatic updates check the npm registry only when the person turns them on in
Settings › Computer use › Device tool updates (off by default), and never run an upstream installer
or lifecycle script. OpenCode's managed copy rides the same channel. Packaging,
signing, staging, resolution, and the streaming attach and fallbacks are
specified in [Device workbench](design/device-workbench.md#managed-device-tools).

### Plugin boundaries and remaining extraction

The approved design bounds a feature's reach through public, provider-neutral
ports. New providers and tools use `@octant/provider-sdk`, `@octant/plugin-api`,
and `@octant/plugin-host`; they do not gain direct access to host internals.
Integration and board modules receive typed, capability-scoped ports, without raw
filesystem, shell, or credential handles. OAuth access and refresh tokens remain
in the host credential service; plugin state contains only opaque references.
Plugin projections are namespaced by package id and remain rebuildable.

An Integration can contribute a read-only repository activity source. The host
selects one source for the configured integration and resolves the window's
admitted repositories before requesting history. The source reports account
availability and returns the signed-in person's delivery records for one
repository and time range. Disabling the integration removes the source from
lookup before any credential or network observation. Registering a source does
not grant filesystem, shell, or credential access.

**Switchable bundled plugins (maintainer decision, 2026-11-07).** GitHub,
thread boards, and Zen are first-party plugins built into Octant that a person
can switch off and on again. Every other surface below stays an integrated core
feature: usage, diagnostics, Navigator, the automations UI, browser and
computer use, agent hierarchy, remote and mobile access, the Apple workbench,
and the marketplace and plugin registry are no longer extraction candidates.

| Surface                                                                                        | Status and boundary to preserve                                                                                                                                                                                                                               |
| ---------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| GitHub                                                                                         | Switchable bundled plugin; integration ports and contributed views, no direct host-service wiring                                                                                                                                                             |
| Thread boards                                                                                  | Switchable bundled plugin; separable projection and UI, Work/Code status policy stays host-owned, and Chat has no board                                                                                                                                       |
| Zen                                                                                            | Switchable bundled plugin; appearance contributions and their scoped state                                                                                                                                                                                    |
| Linear, Azure Resource Manager reads                                                           | Bundled Integration plugins with no switch; integration ports and contributed views                                                                                                                                                                           |
| Declarative Code tools                                                                         | Installed package declarations through the public Code-tool port; credential policy, consent and execution stay host-owned                                                                                                                                    |
| Pull request reviewers and guide writers                                                       | Code-only plugin seams (`pull-request-reviewer`, `pull-request-guide-writer`); host owns Plan read-only turns, head-staleness, findings/guides, spend ceilings, and opt-ins                                                                                   |
| Canvas, preview viewers, backgrounds, theme presets                                            | Core; scoped artifact contracts, registered viewers, and appearance contributions                                                                                                                                                                             |
| Usage, diagnostics, Navigator, automations UI                                                  | Core; underlying authority stays in the host                                                                                                                                                                                                                  |
| Project memory and its agent tool                                                              | Core; the journal, the person's confirmation, and purge stay host-owned                                                                                                                                                                                       |
| Host media tools (`octant_look`, `octant_narrate`, `octant_transcribe`, `octant_create_image`) | Public media tool port (`@octant/plugin-api/media-tools` and `@octant/plugin-host/media-tools`); path confinement, raw media bytes, credentials/routing, paid service offers, concurrency gates, outside-content tainting, and live admission stay host-owned |
| Octant Harness built-in tools (`read`, `edit`, `bash`, `diagnostics`)                          | Core; part of the harness loop's closed catalog, judged by the same authority path                                                                                                                                                                            |
| Browser/computer use, agent hierarchy, remote/mobile, Apple workbench                          | Core; capability, lifecycle, and security remain app-managed                                                                                                                                                                                                  |
| Marketplace and plugin registry                                                                | Core; they stay in the host because they admit and activate other components                                                                                                                                                                                  |
| Provider drivers                                                                               | Bundled vendor plugins through provider-sdk; generic ACP transport and honest-capability enforcement stay host-owned                                                                                                                                          |
| Image adapters (OpenAI, Gemini, BFL, Ideogram)                                                 | All four extracted behind the provider-sdk image seam and bundled in-tree; image jobs stay host-owned                                                                                                                                                         |

**Public media tool port (built for built-in media tools).** `octant_look`,
`octant_narrate`, `octant_transcribe`, and `octant_create_image` compose through
the public, provider-neutral `MediaToolHostPort` seam in
`@octant/plugin-api/media-tools` and the pure host-side plugin bridge in
`@octant/plugin-host/media-tools`.
_Rationale:_ keeping tool schemas, input validation, paging, and result
formatting on a public capability-scoped port lets built-in media tools run
without touching server internals and establishes the shared host bridge
(`createContributedMediaTool`, `registerContributedMediaTools`), while path
confinement, raw file/attachment bytes and magic-byte sniffing, provider
credentials and routing, paid service offers, concurrency gates, outside-content
tainting (fail-closed for third-party plugins, including plugin-generated error
results), and live mode/window/thread admission remain host-owned in the server
adapter. Loading installed third-party media tool packages in `server.ts` stays
deferred until media-tool manifest contributions are enabled.

**Themes as plugin contributions** (maintainer decision, 2026-11-14; built).
A plugin may contribute one or more themes as data only. Each is a component
of kind `theme` whose `theme` field holds a preset in the semantic theme
schema: the modes it supports, one colour map per supported mode (semantic
role names to six-digit hex colours), and optional dither inks. The manifest
schema in `@octant/contracts/extensions`, re-exported by `@octant/plugin-api`,
admits nothing else: a theme component declares no capability and no entry
point, and any field the schema does not name (a font, image, video, script,
stylesheet, or remote address) is refused, as is any colour that is not a hex
value. `@octant/plugin-host/themes` reads a component as a preset and checks it
with `@octant/theme`'s preset validation, the same check every built-in preset
passes: every role present in each supported mode and text that meets
contrast. The package inspector refuses a package whose theme fails, whole,
with `theme-invalid` and the host-worded validation errors, before anything is
stored. A contributed preset's id is assigned by the host from the package id
and component id (`plugin:<packageId>:<componentId>`), so a plugin cannot take
a built-in preset's id or another plugin's.

The renderer reads contributed themes from the same extension snapshot as the
first-party switches, re-read on each extension change, and lists a theme in
the Light and Dark preset pickers only while the host reports its component
effective, which already means installed, trusted, and enabled at the plugin
and the component; installation, trust, and enablement stay separate steps,
and discovery or a catalog listing offers nothing. The one runtime theme
authority applies a listed theme as it applies a built-in preset, and token
export draws it the same way. The server checks the person's semantic colour
overrides against the selected theme as the renderer resolves it, reading the
effective plugin themes from that same snapshot, so an override that fails
contrast on a selected plugin theme is refused before it is stored. Switching
the plugin off, or removing it, takes its themes out of the pickers at once; a
stored choice that names one then draws the default theme and the picker shows
the default. The stored choice is kept, as disabling a plugin preserves its
selections, so turning the plugin back on restores the theme. _Rationale:_ rewriting the setting on disable
would lose the person's choice to a reversible switch, and the default is
already what a missing preset draws.

**Character grounds as plugin contributions** (maintainer request, 2026-11-18;
built). A plugin may also offer character grounds as data only: a component of
kind `ground` whose `ground` field holds `characterSet` and optionally
`characterDensity`, `characterSpeed` and `characterPattern`, validated by the
same schemas as the person's stored ground (`@octant/contracts/theme`). Like a
theme, the component declares no capability, entry point, configuration or
content reference; a `ground` field on any other kind, a missing one on this
kind, a colour, an image, an emoji set, a speed past 100, or any other field is
refused at decode. `@octant/plugin-host/grounds` lists the grounds of
effective components only (installed, trusted and enabled at the plugin and
the component), under a host-assigned id. The renderer reads them from the
same extension snapshot as the themes and shows them in the Customize fold's
starter menu under "From plugins". Picking one copies its values into the
person's own ground and saves once, so the saved ground never refers to the
plugin: switching the plugin off or removing it takes its grounds out of the
menu and leaves a copy already picked as it is. _Rationale:_ a saved reference
would dangle, and a theme declaration that also carried a ground would tie a
field to a set of colours.

The first-party manifests have one definition,
`@octant/plugin-host/first-party-plugins`, which the server and the renderer
both read; it also marks which of them are switchable. A switchable plugin's
switch is its own journaled state, apart from the installed-package lifecycle,
whose startup verification, quarantine, uninstall, rollback, and drain all
assume package files on disk:

- **Journaled, default on.** Each switch is an
  `extension.bundled-plugin-switched@1` event on its own
  `extension-bundled-plugin-switch` aggregate, keyed by the plugin's extension
  id, with a rebuildable projection. A plugin nobody switched is on at state
  version 0.
- **One row per plugin in the extension snapshot.** The host adds an installed,
  trusted row with its reviewed bundled source (`app:<slug>`) ahead of the
  installed packages, and drops any installed package that claims the same
  extension id, so the host's predicate for a first-party component reads the
  person's switch. The renderer derives which first-party plugins are on from
  the same snapshot, re-read on each extension change, and treats every plugin
  as on until that snapshot has loaded.
- **Only the switch.** `set-plugin-desired` on a bundled plugin follows the
  same `expectedStateVersion` rule as an installed package and is refused as
  stale otherwise. Every other package command that names one (install,
  update, rollback, uninstall, trust, a component switch, an npm check) is
  refused with a typed result. A lifecycle command comes from a local window or a device the host's own person paired (maintainer decision, 2026-11-12).
- **Not a scope's plugin.** A scope's effective state leaves bundled plugins
  out, so they are never addressed with `@`, selected or pinned for a turn, or
  given tools, and a switch does not move the catalog epoch. The Library does
  not list them; Settings › Skills & Extensions › Installed shows each with
  only its switch.
- **Off keeps data.** Switching a plugin off changes what it contributes and
  deletes nothing; its credentials, projections, and settings stay for when it
  is switched on again.
- **Each feature obeys its switch.** On the host, GitHub's routes, issue
  context, read tools, and Gist export destination, and Zen's routes and tool,
  read the switch on every request. In the renderer, the switch hides the
  GitHub Issues destination, Settings section, start-screen cards, and Create
  Project tab; the Work and Code boards and every way to open them; and Zen's
  window and openers. Pull requests stay a host-owned destination, and the
  board's data and the tools that read it stay available, as the owning
  sections describe.

A direct-endpoint provider driver supplies a transport through the provider-sdk
harness endpoint port; the harness loop, endpoint registry, lead fallback,
retries, and context-window memory stay host-owned
([Native harness](#native-harness)). Admitting outside (non-bundled) drivers in
that harness-endpoint shape is a design accepted on 2026-10-26, in
[Outside provider drivers](design/outside-provider-drivers.md). Their identity,
their inspection and quarantined install from a local folder, and the host
proxy that runs one over the harness endpoint wire protocol (closed failures,
a capability ceiling, and a brokered request with this instance's key to its
configured origin only), the confined process per instance that carries that
protocol on macOS (on Linux without confinement, labelled), and admission (trust at a digest, a provider added off from
a local window or a device the host's own person paired, host-run Verify tools, and the process stopped whenever the
driver stops being effective) are built, as is moving an instance to a newly
trusted digest of its driver with its records cleared, and a crash-limit hold
journaled at the digest that crashed, which a restart does not lift. Publisher
signatures are built too: a signature file is verified at inspection, the key is
pinned per package name and source at first trust, and a version by another key
is held until the person re-trusts the new publisher (at a local window
today; a paired device too once built); an
update the pinned key signed keeps the trust and the on switch the package had,
unless it widens what the package may do. Only a
macOS host admits one. The author kit (`@octant/provider-sdk/outside-driver`,
`outside-driver-serve`, `outside-driver-conformance`, and `outside-driver-sign`)
and an example loopback driver package live in the provider SDK; its
conformance evidence is advisory and enables nothing.

The schema API, renderer contribution registry, vendor driver admission,
Integration port, and plugin-module Settings/sidebar seams exist. The API is a
curated re-export of contracts, preserving the contracts package's dependency
direction. Some Settings rows remain host-compiled. Linear uses the Integration
port as a bundled plugin.

**Declarative Code tools.** An Agent Plugins package may declare up to sixteen
bounded tools in `plugin.json` under `extensions.octant.codeTools`. Each declares
an id (a lowercase slug of at most sixteen characters), label, description, up
to sixteen unique registered credential operation ids and up to sixteen unique
saved command binding UUIDs, with at least one selector. These are data-only
`code-tool` components declaring the `credentials` capability; they have no
entry point and are unavailable in Chat and Work. No package supplies a URL,
command, secret reference, environment, acceptance callback or process handle.
Installation uses the existing package inspection, trust, enablement and
explicit selection or Project-pin ladder; none approves a credential operation.
The host derives a qualified provider tool name from its package identity and
declaration id, so packages cannot shadow `octant_credential` or one another.

`@octant/plugin-api/code-tools` publishes a turn-scoped `CodeToolHostPort` with
declaration-scoped metadata and only `request(id)` and `runSaved(id)` actions.
The installed tool lists permitted operation ids, labels and static reasons,
and saved-command ids and labels; it receives no account, path, argument,
environment or binding configuration. An ordinary private card or saved-command
review remains required. The existing host services keep their caller check (a
local window today; a paired device too once built), provider/profile
allowlists, active Code task, Project/checkout and Plan checks,
command confinement, cancellation and uncertainty. The turn's offered action
families are fixed at composition; unavailable or undeclared ids refuse.

The host checks the exact package, digest, catalog epoch, scope, window, task,
model, profile and posture before calls and after waits. Disablement, revoked
trust, replacement, changed authority or turn teardown invalidates pending use;
a saved-command review retains that host fence before execution. An effect
already started cannot be undone, and a changed caller receives no stale result.
Credential-operation registration and its trusted response predicates remain in
the host. The unified core `octant_credential` uses the same public capability
port and family composer as installed declarations. Its existing name, help,
schema, offered-side rules and task-owned command presentation are unchanged.
The core's additional command presentation stays in a private server adapter;
it is not added to the installed-plugin port's fixed metadata types.

**Pull request reviewers and guide writers** (seams and bundled plugins built).
A plugin may contribute a Code-only `pull-request-reviewer` component through
`@octant/plugin-api/pull-request-reviewer` and `@octant/plugin-host/pull-request-reviewers`,
or a Code-only `pull-request-guide-writer` component through
`@octant/plugin-api/pull-request-guide-writer` and
`@octant/plugin-host/pull-request-guide-writers`.
Installation, trust, and enablement stay separate preconditions evaluated on
every lookup, discovery grants nothing, and colliding reviewer or writer ids
are withheld together. Stored third-party packages remain host-prohibited until
an out-of-process confined worker launch class exists. A reviewer or guide
writer receives one immutable request for a specific pushed PR head and one
capability-scoped host port carrying no raw filesystem path, shell handle,
credential, forge token, or direct host-service access. The host enforces
plugin effectiveness before and after every await (including immediately before
recording a guide), checks PR head currency when capturing the diff and again
before persisting (reviewers also check head currency around each stage), runs
any model turn at Plan's read-only gate under the configured route without
silent fallback, verifies anchors and run ownership before writing
`CodeReviewFinding` or `pull-request-guide` records, caps PR publication to at most one summary
comment behind a default-off Project opt-in (formal forge reviews — approve or
request changes — are structurally absent from the port), and gates blocking
finding hand-back to the worker behind a default-off per-PR opt-in. If the head
moves or the plugin becomes inactive during a run, the host withholds
publication and records the outcome as `stale` or `refused`, and when no writer
plugin is active guide runs are refused (`not-effective`) before billing
anything.

Preserve the sequence: establish a provider-neutral port and renderer seam
before moving a feature behind them, and keep that work separate from unrelated
fixes. Changing host mode policy is a separate explicit design change, not a
permission supplied by an integration plugin. The Integration kind stays Code-mode
safe until that policy changes. Plugin disable preserves data and selections,
drains running executables, and removes effective contributions; deleting
credentials requires its own explicit confirmation.

This section owns the current
boundary and approved direction. The connector marketplace hold was lifted on 2026-10-20; connectors are
built as user-added MCP server packages on these seams, as the
[Connectors and user-added MCP servers](#extensions-and-skills) rules describe.

## Security and authority

The full threat model lives in the security documentation; the load-bearing
mechanisms are:

- **Local authority needs the bridge secret.** Nothing reachable on loopback
  grants window authority by itself. Electron and the CLI present the desktop
  bridge secret, which only the host's OS user can read from the owner-only
  runtime directory; a browser presents a one-time launch token minted with
  that secret and bound to its origin. Another OS user, an `ssh -L` forward,
  or a proxy that rewrites `Host` reaches the listener but gets no capability
  (the local client context under [Process topology](#process-topology) has
  the flow). The hub-and-spoke design adds one more way, built: an owner
  device the person marked holds window authority on a host that put it
  on its own owner list. On the product routes it acts as the person with no
  unlock (maintainer decision, 2026-11-30); on the owner routes, and
  everywhere while the person requires an unlock of it, it does so for a
  request signed by a key its platform uses after the person proves presence,
  or for a short administration window after one
  ([Hub and spokes: owner devices](design/hub-and-spokes.md#owner-devices)).
  A paired remote client keeps its own device-session path (device key,
  pinned host identity, session) and never holds the bridge secret; an
  authenticated session on that path carries what a local window's capability
  carries (maintainer decision, 2026-11-12). Built for a device the host's own person paired, on every route the private listener forwards ([Remote clients](#security-and-authority)); for a device the host knows only through the hub's roster, the owner-device path above is the only one that gives a device window authority.
  **A native Nightly main is admitted per window.** Octant Nightly never holds
  the bridge secret. Its window registration adds a main-only token, distinct
  from the window capability and renderer identity, that Stable's main hands
  only to the registered Nightly main and to the host. With that window's
  capability and token, the Nightly main may call a closed list of brokered
  routes in place of the secret, for that window alone: Project, plugin, skill
  and runtime-binary picker receipts, the Code external editor and checkout
  open targets, preview handoff, support bundle save, Code operation approval
  prepare, confirm and cancel, provider key status, set and clear, and the
  API key pool's list, add, rename, replace, remove, set active and move. The
  host keeps the list in one place and advertises its features in the window
  bootstrap. The token is valid only while that window's native lease lives:
  expiry, revocation and lease loss end it. A request with a renderer origin,
  a forwarded remote principal, an ordinary local window's capability, or
  another window's capability or window ID is refused. Administrative routes
  (hub, private listener, remote devices and pairing, launch sessions, owner
  unlock, host identity, window registration, provider sign-in and provider
  removal) stay secret-only. Ordinary renderer requests have the token header
  stripped, and the Nightly main keeps the token in memory only
  ([Octant Nightly](design/nightly-app.md)). On Linux the window registration
  that carries the token is admitted by kernel peer checks on a private path
  socket instead of code signatures, and any same-user unconfined process can
  pass them, the same reach it already has to the bridge secret
  ([Linux client trust](design/nightly-app.md#linux-client-trust)).
- **Server-side tool-call policy.** A tool call from a model is a petition, not
  a grant. Every call resolves through the closed tool catalog, the mode's
  capability matrix, the thread's elevation state, and the actor's authority
  before anything executes. Tool results and external content are data with
  provenance, never instructions.
  Every Project check inside a Code turn's tool call is judged on the turn's
  window as it stands when the call runs (the Projects its persisted
  workspace shows, and only while the window is still live), never on the
  admission of the request that started the turn, whether that request has
  ended or is still open. The call reaches only the turn's own Project: a
  window that shows threads of several Projects side by side never lets one
  pane's turn read or drive another pane's Project
  ([Workspace: Panes and content navigation](design/workspace.md#panes-and-content-navigation)).
  **A window reaches the Projects it shows.** A window's reach in a mode is
  its lead Project plus the Project of every visible pane that holds another
  one, and every host check that judges a named Project asks that set
  (`windowAdmitsProject`). A pane's Project is resolved by the host from the
  surface it shows, never taken from the renderer; a pane showing the
  welcome, and every stowed layout, reaches nothing; closing a pane ends its
  reach. Mode and host still never mix in one layout. A closed window's turn keeps running but its tool calls reach no
  Project until the same window registers again, as a reopened primary
  window does; a renderer reload keeps the window live. A paired device's
  scope holds no binding, so its wider in-request reach never carries into
  those checks, and the routine host scope passes for any active Code Project
  as before.
  **A turn keeps its checkout.** A Code turn acts on the checkout it was
  started on until the turn ends. Starting the turn checks the window's
  Project binding once; the turn then captures the checkout root, the
  checkout's and Project's identity, and the confinement it runs under (the
  terminal sandbox and its writable roots). Every tool that acts on that
  captured checkout runs on the capture and does not look at the window's
  binding again: the ACP client's file read and write and terminal tools, the
  native harness's file tools, and the provider's own built-in tools. A window
  moved to another Project, a window that closes, and a turn a paired device
  started therefore do not cut a running turn off from its own checkout, and
  a call never lands on the window's new binding. Two reasons: a provider
  runtime's built-in tools cannot be cut mid-turn and act on the checkout
  anyway, so the same rule for Octant's tools keeps one behavior whichever
  tool the provider reaches for; and a turn started from a phone has no
  window binding to hold it against and must keep working. Stopping the turn
  is how the person ends its reach.
  What still applies to every call of Octant's own tools: the thread's live
  execution policy (the turn's requested ceiling, clamped by the thread's
  current grant, so a thread put in Plan mode mid-turn refuses writes and
  process launches on the next call, and a Plan turn is read-only throughout),
  the turn's confinement, path containment inside the captured root, and the
  approvals the posture requires. An approval can wait minutes for a person,
  so when the person allows one of Octant's own native harness tools the call
  is authorized again against the thread's authority, posture, and taint as
  they are then, and runs only if that still allows it and asks no more than
  the person answered: a thread switched to Plan, narrowed from Full access,
  moved off its Project, or archived while the approval waited refuses the
  call with its reason, and one that now needs a different approval class or
  a fresh confirmation refuses it as `approval-stale`. Answering a provider's
  own approval request (`answer-provider-approval`) stays a read that does not
  reread the grant: it answers a built-in tool, which the next sentence
  covers. A provider's own built-in tools run under
  the posture and sandbox the turn was launched with and do not reread the
  thread's grant mid-turn, so lowering it takes effect on them with the next
  turn or when the person stops the turn. The next turn on the thread checks the window's binding again, so
  after a rebind or a window close it starts on the new binding or is refused,
  as any new turn is.
  The two rules fit because they judge different things. The captured checkout
  covers what the turn does to its own checkout. The window's standing
  authority covers an app-managed tool that reaches a Project-scoped service
  on the window's behalf, such as reading, writing to, or stopping a terminal
  the window holds, the planner board, a device-effect approval, or a sibling
  thread's transcript: those hold nothing the turn captured, so they follow
  the window's binding and liveness when the call runs, as above. A rebind
  or a closed window can therefore stop a turn's window-held terminal or board
  calls while its file and process tools on the checkout keep working until
  the turn ends.
  Other work a request defers still loses that request's admission when
  dispatch completes.
- **Guardrail levels.** One setting says how much a thread's tool calls are
  guarded. Any level, Full access included, can be set globally, per Project,
  and per thread; the narrowest scope that sets one wins (a thread over its
  Project, a Project over the global default), unless the person overrides it
  on the spot for one action, because a narrower setting is the person's
  exception to the wider one. Full access shows a one-time warning the first
  time a machine or a Project picks it.

  | Level                                    | Who approves tool calls                                                                                                | Prompt-injection gate                                       | Sandbox                                                                                                                                         | Git and pull requests                                                                                      | Default for                                                               |
  | ---------------------------------------- | ---------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------- |
  | Guarded (Ask first)                      | The person, for anything with effects                                                                                  | On: fresh confirmation after reading outside content        | Octant's OS confinement plus the provider's                                                                                                     | Opens and updates pull requests after asking; merges only when the person asked                            | Ask first in the first-run picker; the fallback where no reviewer can run |
  | Guarded with edits waived (Accept edits) | The person, except file edits inside the folder                                                                        | On                                                          | Octant's plus the provider's                                                                                                                    | As Guarded                                                                                                 | Accept edits in the first-run picker                                      |
  | Reviewed (Auto)                          | A reviewer the person chooses: the provider's own or [Octant Shield](#octant-shield); the person for what it escalates | On                                                          | Octant's plus the provider's                                                                                                                    | As Guarded, with the reviewer standing in for the person's click                                           | Auto in the first-run picker, pre-selected                                |
  | Full access                              | Nobody: no prompts, every approval answered allow                                                                      | Off: outside content is recorded and marked, never a prompt | None: no Octant sandbox and no provider sandbox; protected files are guarded by redaction, and Octant's own tools refuse only provider sign-ins | Opens, updates, merges, and force-pushes the pull requests and branches the person asked for in the thread | Full access in the first-run picker, never pre-selected                   |
  - **Full access means no sandbox and no prompts,** as in the providers'
    own apps (maintainer decision, 2026-10-31). Per runtime: Claude Code
    runs `permissionMode: "bypassPermissions"`; Codex runs
    `danger-full-access` with approval policy `never`; OpenCode, ACP agents
    (Mistral Vibe included), Pi, and the Octant Harness run without Octant's
    OS sandbox, and Octant answers each of their approval requests allow.
    The network is open. No class still prompts at this level, irreversible
    actions and publishing to an outside target included, apart from the
    closed list in the Full access rule below. An agent acts on
    pull requests, pushes, and merges only because the person asked in the
    thread; that is behavior, journaled, not a prompt.
  - **The Full access rule.** At Full access, in Work and Code, nothing
    prompts, nothing expires into a refusal, and nothing is refused because
    the thread read outside content, except the closed list below (maintainer
    request, 2026-11-12). The list is the whole of it: a rule anywhere in the
    specifications that asks at Full access and is not on the list is wrong,
    and the list wins. Adding an ask at Full access means adding it here in
    the same change, with its reason.
    1. Every hard line: no telemetry, secrets never journaled, signed
       updates, authority checked on the host, the journal, Plan read-only,
       spend ceilings, and an agent never marking a thread Done.
    2. Merge, plain force-push, and push to the default branch through
       Octant's own pull-request tool or Octant Harness, which follow the
       pull-request merge rules and the Project's "Agents may merge"
       switch. A provider's own commands are not on the list outside
       Strict ([Octant adds no restrictions of its own unless Strict is on](#security-and-authority);
       built for Octant Shield's forge hard lines).
    3. Computer use under Strict: outside Strict, Full access needs no
       first-action approval (maintainer decision, 2026-11-19; built). Under
       Strict, the first action in each application still asks once per thread
       unless remembered for the Project.
    4. The Browser on a signed-in profile: a site approval per origin and
       profile, which the person can remember or widen to "Allow all sites
       in this profile". A Private page needs none.
    5. Paying, buying, or sending a message as the person through the
       Browser or Computer (an email, a chat, a social post, a form that
       sends a message). A pull-request comment or review reply is not such
       a send: it follows the pull-request rules, which do not ask at this
       level.
    6. Billed or off-machine desktops: the spend cap is mandatory, and
       inside it the confirmation of each billed or off-machine lease and
       each transfer to a cloud desktop is a setting, on by default.
    7. The one-time warning when a machine or a Project first picks it.

    Who is asking is not on the list. A device the host's own person paired
    sets a thread, a Project, or the default to Full access and starts a
    thread there exactly as a local window does, with no owner-device
    requirement and no extra unlock, and an agent grant runs at Full access
    when the person chose that level for the grant (maintainer decision,
    2026-11-12). An agent creating
    or confirming a routine is not on the list either: at this level the
    routine is created, active unless the person's Settings keep it paused,
    and shown in the thread, which is behavior, not an ask. Built: the server takes the thread, Project, and default
    commands from such a device in Work and Code and journals the device as
    their actor; the paired browser's shell and the phone show the thread
    mode, the Project default, and the default for new threads, with the
    one-time warning (once per host on the phone). A device the host knows
    only through the hub's roster, and a device whose approval the host's
    journal does not prove, are still refused, except an owner device the
    host honors as its person (maintainer decision, 2026-11-30); an owner
    device the person requires an unlock of raises a level only through the
    owner route with its own unlock
    ([Hub and spokes: owner devices](design/hub-and-spokes.md#owner-devices)).

    Rationale: the same agent already holds an unwrapped shell and an open
    network at this level, so an ask on a download, a site, a Model Context
    Protocol tool, or a device effect costs the person's attention and
    protects nothing the shell does not already reach. The list keeps the
    asks whose effect is irreversible, visible to other people, spends
    money, or acts on what only the person holds. An authenticated paired
    device is the person, so holding it to less than a local window adds
    friction for the person and stops nobody else. What protects the host is
    unchanged: the device's own key, the pinned host identity, bounded
    sessions, the journal recording every action with the device as its
    actor, and revocation, which ends the device's reach at once. Not built
    yet: the rules this replaces still ask today. A device the hub's roster
    introduced is refused Full access unless the host honors it as an owner
    device acting as its person (maintainer decision, 2026-11-30). One the
    person requires an unlock of has no unlock of its own for the choice on
    these routes (maintainer decision, 2026-11-13) and reaches Full access
    only through the hub's owner posture recovery
    ([Hub and spokes: owner devices](design/hub-and-spokes.md#owner-devices)).
    Each owning section marks its own.

  - **Unattended work.** At every level a wait is the safe state, so an ask
    never turns into a refusal by timing out: an unanswered approval or
    question waits in Needs you until a person answers it. A time, count, or
    size limit is a default the person can change in Settings unless it
    protects a hard line or the integrity of stored data; a fixed constant
    needs its reason stated beside it (maintainer request, 2026-11-12).
    Built: Octant Harness approvals and questions, MCP tool approvals,
    Project memory proposals, routine proposals, a routine's pause or archive
    ask, the image generation offer, and the Browser sign-in card have no
    expiry. Each ends with the person's answer, its turn stopping, its
    thread's archive or deletion (heard from the journal, since a thread may
    be archived while its turn is parked on the ask), its window's authority
    being revoked where a window owns it, or the host stopping; the caps on
    how many may wait (32 each) are unchanged and are the only bound on what
    is held. A Browser site, upload, download and script approval, and a Code
    thread's own tool asks (a Browser session, a device effect, a terminal
    command, a pull-request change or watch), wait the same way (maintainer
    decision, 2026-11-13): none holds a timer, and each ends with an answer,
    its call or turn stopping, its thread's archive, its window's revocation
    where a window owns it, or the host stopping. What an ask holds is
    released by every one of those ends: an upload's staged copies and a
    download's held file are deleted on any outcome but approval. An ask
    about an open page (its site approval, a script, a sign-in, an upload or
    a download) also ends when that page closes or is stopped, and the page
    lives, without an idle deadline, for as long as the ask waits; the first
    navigate's site approval has no page yet and ends only with its call. The pending-requests read (Needs you) lists every one of these
    asks, and each new one is told to the paired phones
    ([Pending requests across modes](#security-and-authority)). Expiry stays
    where a live secret or the host's own authority is at stake, each stated
    by its owner: a pairing ticket, a sign-in or device-code flow, a one-use
    credential request (ten minutes), and the desktop authority confirmation.
    A benchmark cell's ten-minute park also stays: the cell is a measurement
    of unattended work that holds a managed worktree and a place in its run,
    and `blocked-on-approval` is its result, not a refusal given to the
    agent in the person's name
    ([Context and usage accounting](#context-and-usage-accounting), _Approvals_). Not built yet: the limits the owning
    sections name are still constants.
  - **Legacy opt-in sandbox at Full access.** The retained compatibility
    choice described here predates the shared Strict preference below. New
    controls use Strict; existing `fullAccessSandbox` records keep this meaning
    until the person explicitly replaces them. A Code or Work thread may set
    `fullAccessSandbox`. Prompts stay off exactly as at Full access, and the
    thread keeps the confinement the guarded levels have:
    - **Which runtimes.** Codex, whose app-server stays inside Octant's
      deny-default profile (writes held to the Project root, the rest of
      `HOME` denied) and is told the sandbox is external (thread `read-only`,
      each turn `externalSandbox`, approval `never`), because macOS refuses a
      second Seatbelt inside the first; and the Octant Harness, whose
      commands run on the confined shell. Claude Code keeps its own command
      sandbox with `failIfUnavailable` and no unsandboxed-command retry;
      Octant checks file tools against the Project and extra folders before
      answering allow. Its permission mode stays `bypassPermissions`, and
      both its process and command sandbox resolve guarded egress when Network
      limits are on. The admitted session keeps this choice until it ends,
      including when resumed. Plan and credential confirmation are unchanged.
      Pi launches inside the wall Accept edits has (writes held to the
      Project and its extra folders, shell allowed, guarded network and
      server access) with its approvals still off and its Full access tools,
      so nothing prompts (`piWallPolicy`); a runtime started open never
      serves a sandboxed session, nor the reverse. Verified by a process test
      that the sandboxed launch is wrapped and the open one is not; a real
      Seatbelt run and a live Pi turn are maintainer checks.
      OpenCode's server launches inside the wall Accept edits has (writes
      held to the Project and its extra folders, shell allowed, guarded
      network and server access) under Full access's permission rules, so
      nothing prompts (`openCodeWallPolicy`); the sandbox choice is part of
      the connection's process authority, so a server started open never
      serves a sandboxed session, nor the reverse. Verified by process and
      driver tests; a real Seatbelt run and a live OpenCode turn are
      maintainer checks.
      An ACP agent launches inside the wall Accept edits has (writes held
      to the Project and its extra folders, shell allowed, the profile's
      credential-file and extension denials, guarded network and server
      access) while its own session mode and managed files stay Full
      access's, so it asks nothing and Octant answers anything it does ask
      allow (`acpWallPolicy`). Each profile's guards against handing the
      session to a process outside the sandbox (Grok's leader, Cline's hub
      daemon) hold at every level. The sandbox choice is part of the key for
      reusing a running agent, so one started open never serves a sandboxed
      session, nor the reverse. Verified by a process test that the
      sandboxed launch is wrapped and the open one is not; a real Seatbelt
      run and a live turn on an ACP agent are maintainer checks; an agent
      whose own Full access mode starts a sandbox of its own would fail
      inside Octant's rather than run open.
      Any other runtime launches unwrapped at Full access, so a sandboxed thread on one of
      them refuses to start with a plain message
      (`refusesFullAccessSandbox`, checked before each Code and Work turn)
      rather than running open.
    - **Network.** The thread resolves the egress the guarded levels resolve
      (`provider-endpoints-only`). Commands are held to the provider
      endpoints and approved hosts where the host routes them through its
      egress proxy: Codex's app-server, Claude Code, Pi, OpenCode and ACP
      agents ask for the runtime proxy with the Accept edits posture, and Harness commands run
      on their own proxy. The runtime's proxy follows the Network limits switch, which ships
      off ([provider runtime network](#provider-runtime-network)); with
      the switch off the OS rule is `allow`, as at the guarded levels.
    - **Helpers.** A helper run carries a posture, not the parent's sandbox
      choice, so a helper of a sandboxed Full access Code thread runs at
      Accept edits: inside the same wall, its commands asking.
    - **Lifecycle.** The access-change commands carry the choice; absent
      keeps the thread's choice, and it is dropped below Full access so a
      later raise never inherits a stale one. It is set from the terminal
      with `octant agent --access full-access --sandbox` (refused without
      Full access) and replays as off on journals written before it existed.
    - **Defaults and where it is set.** A new thread at Full access whose
      request does not say takes its Project's choice
      (`defaultFullAccessSandbox`, set with the Project's mode through the
      `change-*-project-permission-mode` commands), else Settings'
      (`defaultFullAccessSandbox` on Code and Work settings), else off
      (`defaultFullAccessSandboxFor`). The app now shows this retained value
      as **Legacy sandbox** or **Full access only (previous choice)** in the
      shared Strict control. Explicit Strict preferences take precedence and
      new threads do not rematerialize the old default after Strict is chosen.
      In the terminal: `octant
settings sandbox on|off [--work]`. Only a window on this host or a device
      its person paired can turn
      it off for a Full access thread, because that change names Full access,
      which a device the host's own person did not pair cannot.
      Verified with the real Seatbelt profile on macOS: writes inside the
      Project root succeed, and writes outside it and reads of `HOME` files are
      denied. A live Codex turn under the external-sandbox mapping is a
      maintainer check.
  - **Configurable protections within Strict (opt-in maintainer preview).**
    Protection is independent of autonomy. The shared **Strict** preference
    resolves thread → Project → Settings → off. Configure protections edits the
    supported policy within Strict; saving never enables Strict. With Strict
    off, saved configuration stays inactive and adds no approval asks. The
    provider-native behavior and the migration of other Octant limits remain
    governed by **Octant adds no restrictions of its own unless Strict is on**.
    Plan remains read-only and Chat has no folder or command escape.

    Strict restores the standard bundle at every access level. A turn with no
    custom configuration receives the standard policy rather than bypassing
    backend admission. Full access · Strict still permits routine work without
    redundant prompts, but mandatory asks remain. In particular, Claude's
    native command escape asks the person for each command, including at Full
    access. Its question discloses that the command leaves the command sandbox
    and can access personal files and host services. A reviewer cannot answer
    it and no remembered answer authorizes another escape. Denied or unanswered
    requests remain refused. No host executor, unsandboxed retry or wider-session
    restart implements that exception.

    Previous `fullAccessSandbox` choices retain their Full-access-only meaning
    until explicitly replaced by Strict or Off. Previous custom-policy records
    retain their opt-in protection. New explicit preferences take precedence;
    replay and rollback do not silently drop a saved boundary. Full-access
    Strict choices retain the legacy compatibility bit; Settings and Project
    defaults dual-write it so an older reader retains that Full-access wall.
    Explicit Off clears the compatibility choice. The picker marks
    retained protection **Legacy sandbox**, rather than claiming the full Strict
    bundle. Settings and Project controls show the previous choice alongside
    On/Off; Project also offers inheritance. Access level changes do not change
    the independent Strict preference. Recorded Network limits are never reset,
    and new Strict configuration cannot bypass them with unrestricted network.

    The host journals typed versioned Settings and Project policies outside
    agent-writable roots; session grants remain in memory. Canonical machine,
    Project, checkout, extra-folder and inode identities bind saved grants.
    Every turn receives an immutable policy/network snapshot and a new session
    identity before acquisition. Every launch and host-brokered call revalidates
    its authority. Helpers intersect their parent's grants and cannot move to a
    broader workspace. Process, provider and language/debug reuse keys include
    the policy and scope. Changed settings are requested values, not changes to
    a running OS wall. The panel and picker report the running policy separately;
    stop the turn and begin a new run to apply pending changes. Tightening and
    relaxation both use that safe boundary.

    Cleanup revokes host-broker authority, closes scoped proxies, terminates
    owned descendants and verifies cleanup. Uncertainty retains receipts and
    blocks new admission. Temporary grants expire at scope end/restart, not just
    when an ordinary child exits. Brokers never retry without confinement.
    Kernel-owned scopes cover detached descendants, not only a process group.

    Personal Project terminals own an admitted policy and broker lifetime;
    Work terminals also inherit their thread's current protection ceiling.
    A person's own Work-task terminal ends with the turn running when it
    started. A Work thread's agent terminal takes that ceiling at start,
    outlives the turn, and ends once the thread's ceiling narrows instead.
    Configured folder grants and network policy reach the actual PTY launcher,
    including at Full access under Strict. Their proxy grants no inference
    endpoints, and closing the terminal revokes it and verifies the native
    scope. Failed cleanup remains retryable and blocks replacement admission.
    An explicit Strict-off terminal runs natively; Plan cannot start a terminal.

    Settings › Permissions › **Configure protections**, thread pickers and
    Project defaults open the same panel. It shows actual Strict/legacy state,
    provenance, active versus pending policy, full folder paths and supported
    read/write grants. Expanded details separate toolchain reads, private scratch,
    cache and account exceptions. An inline grouped denial describes its exact
    resource, operation and session/Project impact before a trusted grant. Stable
    codes and rule IDs return to the model; repeated denials do not end a turn.
    Only a local person or an authenticated device paired by that person may
    change custom policies or grants, or turn Strict off. The shared activation
    rules allow an authenticated restricted device to turn Strict on; an agent
    grant cannot change protection. Agents, model output, repository manifests and hub-only
    devices cannot grant it. Journals preserve the actor; bounded audit records
    omit commands, raw paths, contents and secrets.

    Direct file tools use handle-bound operations. Launch planners cover shell,
    package scripts, builds/tests, Git, terminals and supported provider tools.
    A route without the required enforcement refuses before effects; this does
    not claim that remote connector or provider-cloud effects are locally
    confined. Withheld tools and approval rules are disclosed separately from
    OS enforcement. Protected-path denials take precedence over folder grants.

    Network policy reuses recorded Safe networks, or blocks tool networking with
    an explicit separately brokered provider/control channel. Narrow exceptions
    identify the destination and port. DNS pinning, redirects, IPv4/IPv6,
    private/local endpoints, authentication and scope expiry remain enforced by
    the proxy. Blocking host services also denies ambient Unix sockets and
    io_uring routes on Linux. Private fixed-purpose runtime control relays are
    separate authorities, not general proxies. Proxy loss never opens a direct
    route. Authentication exceptions retain their existing account scope.

    Explicit local-service exceptions name `127.0.0.1` or `::1` and one port.
    They require ambient host-service blocking and use the authenticated scoped
    proxy. Names, ranges, Unix sockets and neighboring ports are not grants;
    literal connections do not consult DNS. Helpers inherit only an exact
    parent endpoint. Each redirect is independently authorized, and scope
    expiry closes live proxy tunnels and host-owned HTTP requests. The panel
    and denial card disclose that the service's effects are a separate authority;
    access to a service does not promise that its downstream effects are
    confined to Project files. No raw Docker socket or host executor is granted.

    | Backend/route                     | Supported boundary and required proof                                                                                                                                                                                                                                                                                                                                                                             |
    | --------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
    | Linux Bubblewrap                  | PID/network namespaces, capability isolation, configured writable roots, separate-filesystem read-only mounts, enforced proxy and descendant revocation. A static launch helper pins mount sources by object identity using `openat2`, then closes inherited mount descriptors before loading workload code; changed paths refuse. Requires the installed helper and a kernel supporting `openat2`/`close_range`. |
    | macOS Seatbelt                    | Installed native scope helper and an active GUI session required for enrollment. Unique launchd resource coalitions own detached descendants; durable per-boot receipts support normal exit, client/host failure and restart recovery. Scoped process and PTY launches retain stdio, cwd and terminal semantics.                                                                                                  |
    | Claude Strict                     | Configured provider-native command sandbox and Octant file-tool gate. The trusted CLI has a lifetime scope, without an incompatible outer filesystem sandbox; approved one-command native escape is the disclosed exception. Plan retains its outer read-only wall.                                                                                                                                               |
    | Codex, Pi, ACP and Octant Harness | Carry selection through their supported provider/shell and direct-tool routes. Required unsupported protections refuse by name. Live account acceptance is recorded separately from native launch evidence.                                                                                                                                                                                                       |
    | OpenCode Linux                    | An authenticated fixed-port control relay uses a pinned private Unix socket; ownership admission precedes workload release. Revocation closes the relay and the owned namespace.                                                                                                                                                                                                                                  |
    | Windows                           | Custom Strict confinement remains unavailable. Ordinary Strict-off provider execution and native approvals follow their owning Windows/provider-native implementation; a successful unrestricted probe never admits Strict.                                                                                                                                                                                       |

    | Provider / level                                      | Explicit Strict off                                                                                                           | Strict on, supported macOS/Linux backend                                                               | Windows                                                   |
    | ----------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------ | --------------------------------------------------------- |
    | Codex, Ask first / Accept edits / Auto                | Native workspace-write and its approval policy/reviewer                                                                       | External Octant profile, policy-bound lease                                                            | Native guarded launches allowed; Strict refused           |
    | Codex, Plan                                           | Native read-only, restated on every turn/resume                                                                               | Read-only Octant profile                                                                               | Native Plan allowed; Strict refused                       |
    | Claude, Ask first / Accept edits / Auto / Full access | Person's native sandbox settings; no custom policy activation                                                                 | Configured native command sandbox, file-tool gate and owned CLI lifetime; every escape asks the person | Ordinary native launch allowed; Strict refused            |
    | Claude, Plan                                          | Read-only Plan boundary, provider-native on Windows                                                                           | Outer read-only wall; no escape                                                                        | Native Plan allowed; Strict refused                       |
    | OpenCode / Pi / ACP                                   | Work and Code: the provider's own approvals, no Octant sandbox, as on Windows; Chat and Plan: Octant's sandbox on macOS/Linux | Supported outer wall and inherited descendant scope; named route refusals                              | Ordinary guarded/native approvals allowed; Strict refused |
    | Full access, other providers                          | No added custom enforcement or asks                                                                                           | Supported Strict boundary and its required asks                                                        | Native Full access allowed; Strict refused                |
    | Chat                                                  | No filesystem or shell                                                                                                        | No filesystem or shell                                                                                 | Same tool boundary                                        |

    Claude Strict withholds native startup hooks, MCP servers and Project startup
    code outside its command sandbox. Native web tools are withheld when tool
    networking is filtered. A standalone native CLI outside writable roots is
    required; interpreted launchers cannot claim the protected startup path.
    In-process REPL/Workflow scripts, native worktree creation and future
    unreviewed native execution routes are also withheld through an explicit
    supported tool list. The panel distinguishes these withheld features from enforced command
    confinement. This integration does not claim completion of the separate
    migration of every application limit or provider feature into Strict.

    Read-only folders on the same filesystem as writable roots remain unavailable
    until access-time alias mediation exists: a read-only mount or named-path
    rule does not protect a writable hard-link alias. Overlapping grants refuse.
    Selected protected paths and general credential isolation are
    explicitly unsupported capabilities, not delivered effects or silently
    ignored configuration. Linux late-created-name protection retains its
    production access-time mediation dependency; enumeration and watchers are
    not proof. These capability gaps must remain visible without blocking
    unrelated native provider features.

    Claude Strict refuses a command-read folder that overlaps a required
    protected-file rule its native sandbox cannot carry. This includes selected
    names that do not exist yet: a direct-file hook is not shell confinement.
    The rule stays selected and the refusal names the missing support.

    Claude's native command read boundary includes the disclosed public system
    toolchains and loader/resolver files, without adding home/account folders
    or system writes. Linux lifetime setup materializes top-level directory
    aliases for merged-`/usr` compatibility, then pins selected folders by
    their immutable admitted identities before native CLI code starts. Native
    command rules, not that lifetime root, enforce effects. Real vendor-runtime
    probes pair a successful Project write with an outside-write denial and
    an unrestricted positive control.

    Desktop and headless artifacts carry the native launch helper as a verified
    native executable. The Linux server snapshots its installed helper image
    before workloads run and stages a private hash-checked copy; the headless
    manifest preserves its executable role. macOS headless scope lookup uses
    the artifact's server-native directory and still requires a GUI session.

    `OCTANT_SANDBOX_RESTRICTIONS_PREVIEW=1` permits new custom enrollment on
    supported hosts. Disabling preview stops new enrollment, not enforcement of
    saved restrictions. If a selected boundary becomes unavailable, its launch
    refuses with the missing prerequisite. Native tests exercise denied and
    successful effects, object replacement, loader injection, descriptors,
    networking, control bridges and descendant cleanup. Real-provider accounts
    and signed-package acceptance remain explicit maintainer checks; native
    fixture success alone does not establish those results.

  - **Full access is full access for secret files too** (maintainer
    decision, 2026-10-31: "softer guard — full access is full access").
    No runtime or command runs under an OS wall at this level, and a shell
    command can read a protected file. The [secret guard](#secret-guard) is
    soft there. Claude Code's own file tools are Claude's, not Octant's: at
    Full access its gate allows any path, outside the Project's folders and
    protected files included, as Claude Code does on its own (maintainer
    decision, 2026-11-14). Octant's own file tools (the Octant Harness's and
    the ACP client's host-side file operations) follow the same rule
    (maintainer decision, 2026-11-15): at Full access they read and write a
    protected path, and refuse only the protected provider-account
    credentials, the Provider sign-ins group (each provider's stored sign-in
    and Octant's managed account homes), with the same plain message, as the
    account's sign-in stays out of the instruction files Octant reads for
    Claude at every level, and the folder of the
    [secrets a person gave a thread](#thread-secrets) (maintainer decision,
    2026-11-24). Below Full access they refuse every protected path.
    OpenCode's own file tools are held to the same narrowing: at Full access
    its read and list refusals name only the Provider
    sign-ins group ([detail](design/provider-runtimes.md#key-providers)).
    A server Project's file tools follow it too: the list they match on the
    server in a shell script, and again on this host, names only that group
    at Full access ([detail](design/server-projects.md#threads)). Below Full
    access it keeps every
    secret-path refusal, and a path outside the Project's folders asks
    through the gate (Reviewed's reviewer decides it) rather than being
    refused; Plan refuses it (maintainer decision, 2026-11-14;
    [detail](design/provider-runtimes.md#full-built-in-tool-set)).
    [Octant Shield](#octant-shield)'s Watcher flags a call that names a
    protected path and the Octant Harness's secret-then-network commands are
    tagged, both journaled and never blocking (the
    [secret guard](#secret-guard) states the rules), and secret redaction
    stays on at every level: Octant never journals a secret value. Below Full
    access the list is
    an OS rule on every confined launch.
  - **Outside content is recorded only** at Full access: a quiet tag on the
    tool row, a small mark on the thread card, and the taint in the journal
    and export. It never prompts and never blocks
    ([Octant Shield's Watcher](#octant-shield) does this tagging).
  - **The one-time warning** reads: agents can change any file and run any
    command without asking, with no sandbox, and can read protected files such
    as SSH and cloud keys. Secret values are redacted from what Octant records.
  - **Every level keeps the hard lines** in
    [Overview and principles](#overview-and-principles): no telemetry and the
    provider telemetry guards, the journal of every tool call and level
    change, the secret guard's refusal of provider sign-ins in Octant's own
    file tools and its redaction in tool
    output, transcripts, logs, the journal, and exports, spend
    ceilings, remote clients never exceeding the host, an agent never
    marking a thread Done, credentials reaching providers only through the
    credential broker, Plan read-only, and an agent never merging or
    force-pushing on its own initiative. A level changes who answers and
    what Octant confines, never those.
  - **First run asks.** The first run asks once which mode new threads start
    in. The picker lists, in this order: Auto (Recommended; Reviewed, with the
    provider's own reviewer or Octant Shield), Ask first
    (Guarded), Accept edits (file edits inside the folder go through,
    commands ask), Plan (read-only), and Full access (no sandbox, no
    prompts). Auto is pre-selected
    and marked Recommended, and is offered for every runtime that routes
    approvals through Octant, so new threads default to Auto. The person
    can pick any other mode instead, and Full access is never the default.
    Where no reviewer can run for a thread (for example, no reachable Shield
    model), that thread falls back to Ask first and the picker says why.
    There is no separate switch below Full access. The answer becomes the
    default for every new thread, Work and
    Code; Settings › Chat & Work and Settings › Code change it, a Project, Work or Code, may override
    it, and any thread can switch mode at any time from the composer in one
    click (maintainer decision, 2026-10-31). A Plan answer starts new Work
    threads in Plan too (maintainer decision, 2026-11-21; before, it left
    them at Ask first). A new Work thread takes its Project's mode, else
    Work's default, decided on the host; a Project override can be Auto, Ask
    first, Accept edits, Plan, or Full access, and a device the host's own
    person did not pair cannot pick Full access for it. A routine or
    benchmark run in a Project whose start mode is Plan asks first. A Work thread
    moves to Plan from its own mode picker, as a Code thread does.
  - **Computer asks below Full access (and under Strict at Full access):**
    outside Strict, Full access requires no first-action approval (maintainer
    decision, 2026-11-19). Below Full access (and under Strict), it asks at
    the first action in each application, once per thread, and offers
    **Remember for this Project** (journaled per Project and application,
    visible and forgettable in Settings › Computer use). The Browser asks only
    on a signed-in profile, at every level; a Private page asks nothing at any
    level (maintainer decision, 2026-11-17; before, only at Full access). Built.
  - **Plan is an overlay,** not a level: a mode of a thread at any level,
    always read-only.
  - **Lowering is journaled and shown.** Each change records who lowered it,
    when, from which level, and at which scope. The thread header shows the
    level in force and the scope it came from.
    - **What counts as lowering** is a move to any level but Ask first or
      Plan, at the global, Project, or thread scope, in Work or Code. The
      record is `guardrail.level-lowered@1`, its own single-event aggregate,
      written with the change; it carries the surface, scope, ids, and the
      two levels, and the envelope carries the local user and the time. A
      Project override records no earlier level when it replaced the default
      it followed, because the Project keeps no copy of Settings. Auto and
      Accept edits each waive something different, so a move between them
      counts too: the narrower reading keeps more of the person's changes on
      record.
    - **The header's scope is read from the settings as they stand,** not
      stored on the thread: a level equal to its Project's override reads as
      the Project's, else one equal to the global default as the global one,
      else it reads as set on the thread. A thread keeps the level it started
      with, so a default changed later can make an older thread read as set on
      the thread.
  - **Access details is a host report, not authority.** The existing Work and
    Code level indicator opens a read of the task's selected and effective
    posture, any narrower running-turn or window-session ceiling, current
    default, reviewer route and reported account/model, and the selected
    runtime's observed readiness and capabilities. The read uses the existing
    authenticated Context inspect path and the same subject-read authority;
    it needs no context plan and adds no remote rights. The host rechecks
    current Project standing and the original request's live authority after
    awaited admission. A server-backed Work thread uses the existing server
    Project catalog's exact derived binding, not a manufactured local Project;
    its current default is Work's global setting. Catalog removal or a changed
    binding refuses private facts. Known turn refusals and Done remain readable
    where ordinary thread reads allow them, without an executable-level claim.
    It never probes a provider or makes a model call to paint the report, and includes no credentials or private diagnostics.
    A current default match is stated as a match, never proof of a historical
    origin. Unreported facts remain unknown, and an inactive or Done task is
    not presented as executable. The chosen unavailable Shield account stays
    named: the Judge asks the person rather than substituting another account.
    Disabled accounts, unsupported capabilities, temporarily unavailable
    runtimes and required person review have different wording. Recovery uses
    existing provider/reviewer/protected-file Settings or asks the host owner;
    it never elevates a level or suggests bypassing a protected-file refusal.
    Reports are replaced on a task/client/version change and can be refreshed;
    an old account report cannot survive a failed refresh as a current fact.
    Every actual action still passes its own host admission. Routine-created
    Work and Code tasks read these same host inputs and running ceilings.
    The Outside content row in Environment qualifies its warning to levels
    below Full access; review/clear remains a separate person act.
  - **Older recorded levels replay as Full access.** A level journaled by
    the earlier design, which kept a sandboxed no-prompt level and a
    separate switch, replays as Full access; nothing recorded is dropped.
  - **Subagents start at their parent's level** and go lower only when the
    person says so; a child run never exceeds its parent. A routine runs at
    the level the person picked when creating it, Full access included, and
    captured then ([Routines](#modes-chat-work-and-code)).
  - **Work and Code are guarded identically.** A level means the same in
    both modes: who approves each command, write, Git operation, and native
    tool, and what confines it. Work's focus hides developer surfaces, never
    capability ([Modes](#modes-chat-work-and-code)).

  Today's postures map onto the levels. Approval-gated is Guarded, and
  auto-accept-edits is Guarded with project file writes waived (Accept
  edits). A Code thread's `autoApprove` flag on a provider reporting
  `harnessAutoReview` is Reviewed (below). Built: Guarded, Accept edits,
  Reviewed (the provider's own reviewer, or Octant Shield), and Full access
  in Code and Work, with the first-run question, a global default, a Project
  override in Code and Work, the level row of the thread's info panel, the journaled record of
  who lowered a level and from where, and the one-time warning. Full access
  runs Claude Code at `bypassPermissions` and Codex at `danger-full-access`
  with approval policy `never`, with no Octant wrapping for any provider
  runtime, and nothing asks there, a publish of a Project file to a
  provider's hosted service included. A review reply posted under the
  person's name asks only below Full access and only where the Project's
  "Agents may comment on pull requests" switch is off or the thread has read
  outside content
  ([Modes](#modes-chat-work-and-code)).
  Built in Code for Mistral Vibe's auto-approve mode, the one ACP profile that
  declares its own reviewer. Every other ACP agent reports
  `harnessAutoReview` `unsupported`, and Settings › Providers & Models › Capabilities
  says "Own reviewer: None. Octant Shield reviews at Auto." A profile gains a
  reviewer by declaring `ownReviewer` and the mode that answers its prompts;
  none is declared without that mode being confirmed on the agent.
  _Rationale:_ the other profiles' modes either ask for every call or approve
  every call without review (`auto-edit`, `yolo`, `bypass`), and Goose's
  `smart_approve` is already the mode its Guarded level uses, so offering it as
  a reviewer would make Reviewed and Guarded the same thing. Naming a mode as a
  reviewer without evidence would claim a review that does not happen.

- **Reviewed.** A reviewer answers the prompts that would otherwise go to
  the person: the provider's own, where it has one, or
  [Octant Shield](#octant-shield) for any runtime that routes approvals
  through Octant. The person chooses in Settings › Code › Access or Settings ›
  Work › Access (with per-Project overrides); the provider's own is the default
  where it exists, Shield everywhere else. Claude Code's automatic mode
  (`permissionMode: "auto"`, its model reviewing each call) and Codex's own
  approval review (`approvalsReviewer: "auto_review"`) are built for Work and
  Code through `autoApprove`, and so is Mistral Vibe's auto-approve mode: a
  Work or Code thread at Reviewed opens its Vibe session in the `auto-approve`
  mode, inside the same confined launch as Guarded, and under Strict the host
  withdraws it on a thread marked by outside content as it does the others'.
  - **The provider is the recorded approver.** A verdict the provider reports
    is journaled with the provider as approver ("Approved by the provider's
    review") and shown in the transcript like a person's approval, with the
    call it covered. Built for Code: Codex reports each finished review
    (`item/autoApprovalReview/completed`), approved or denied, with the
    reviewed item, a risk grade, and its reason, so both verdicts are
    journaled; a review that timed out, was aborted, or is still running said
    nothing about the call and journals nothing. Claude Code reports only a
    refusal (a `permission_denied` notice whose reason is `classifier`) and
    nothing for a call its automatic mode approved, so only denials are
    journaled and an approval stays unrecorded; the capability report says so
    (`reviewVerdicts`: Codex `allow` and `deny` supported, Claude Code `deny`
    only). An ACP agent's own reviewer (Mistral Vibe's `auto-approve`) reports
    no per-call verdict over ACP, so its calls show as tool activity and the
    report reads `Not reported`. A provider's verdict is journaled as the
    provider's and is never presented as Shield's or the person's, and the
    host never infers an approval from a call that ran. Rationale: a verdict
    the host made up would claim a review that did not happen, and the
    product stance is honest capability reports over a uniform-looking row.
  - **Hard lines apply after the provider says yes.** A provider's approval
    never stands in for the person's request to merge or force-push, never
    reaches another thread's branch, and never writes in Plan; the host
    refuses those whatever the review answered.
  - **What it escalates goes to the person,** through the ordinary approval
    path. Under Strict the injection gate stays on at this level: on a thread
    marked by outside content the provider's own reviewer is withdrawn, as
    described under Approvals below. Outside Strict the provider's reviewer
    stays and the thread is only marked. On a marked thread Shield cannot
    allow irreversible, publish, or new-egress classes.
  - **No emulation.** `harnessAutoReview` reports only a provider's own
    review; a provider without one reports it `unsupported`. Shield is
    Octant's reviewer under its own name, journaled as Shield, never
    presented as the provider's.
- **Approvals.** Independent categories — project file writes, shell commands,
  network access, external application observation or control, destructive
  actions, credential access, access outside the bound root, privilege or
  sandbox changes. Grants are scoped and journaled; a remembered approval of
  one MCP tool in one Project follows the rules in
  [Extensions and skills](#extensions-and-skills). Work and Code threads
  start in the mode the person picked at first run (Auto
  pre-selected, else Ask first where no reviewer can run), changeable
  per thread from the composer, per Project, or in Settings › Code › Access;
  Plan mode is read-only; auto-accept-edits waives only project file writes;
  a Work thread takes its level from its Project's override, else from
  Settings › Chat & Work or the first-run answer, when it is created (Auto, Ask
  first, the default, Accept edits, or Full access) and changes it
  from its composer; the host sets it, not the renderer, and a goal-loop round
  runs at it only up to the loop's own ceiling, which today allows at most
  auto-accept-edits. A goal-loop round runs as the host,
  under the same per-process host scope a
  [routine](#modes-chat-work-and-code) runs under, never through a window: it
  runs with no window open, an open window lends it neither identity nor
  Project binding, its turn is journaled as the host's `system` actor, and the
  ordinary Work turn path still rechecks the thread, its active Work Project,
  and the round's authority. A loop pauses while Work is turned off, since no
  window stands in for the mode switch, and a round's turn rechecks the switch
  at admission, so turning Work off while a round is being prepared refuses
  it. An approval a round raises is
  offered the way a routine's is, to the local windows bound to its Project and,
  once built, to the person's paired devices.
  A goal-loop round marks a checkpoint before it starts when its thread has
  one to mark; a Work folder has none, because a checkpoint anchors a Chat
  turn or a Code operation, a Work turn's record of what changed in its folder
  names paths without their contents, and Octant keeps no Git checkpoint for
  a Work folder. A round without
  a checkpoint runs only when its effective authority is approval-gated, so a
  person approves every write, and its recorded round carries no checkpoint
  id. Under auto-accept-edits, and under Plan (a Work round has no read-only
  path, so it would still write what a person approves), the loop pauses as
  `checkpoint-unavailable` and says so in its panel. A checkpoint that fails to mark reads as none.
  Nothing else about a Work turn widens. Its access is set by the host,
  never the renderer: the Project's folders are open by default, access
  outside them (access outside the bound root, an approval category above)
  asks below Full access and is allowed at Full access, Plan refuses it
  (maintainer decision, 2026-11-14), and providers without an auto-accept
  path keep asking;
  Code threads run in one of five modes, picked in one click from the
  composer of any thread and in the same words as the native apps: Auto,
  Ask first, Accept edits, Plan, and Full access. Each mode is a thread
  posture the host stores (`executionPolicy` and `autoApprove`), and the
  guardrail level is derived from that posture by `resolveGuardrail` in
  `packages/domain/src/guardrailPolicy.ts`, never stored beside it, so
  journals from before the levels replay onto them unchanged. The levels,
  top to bottom, are Guarded (Ask first, Accept edits), Reviewed
  (Auto), and Full access; Plan is a read-only overlay:

  | Mode         | Stored posture                   | Level              | Claude Code                                             | Codex                                                               |
  | ------------ | -------------------------------- | ------------------ | ------------------------------------------------------- | ------------------------------------------------------------------- |
  | Auto         | `approval-gated` + `autoApprove` | Reviewed           | `permissionMode: "auto"`, its sandbox                   | `on-request` + external sandbox, `approvalsReviewer: "auto_review"` |
  | Ask first    | `approval-gated`                 | Guarded            | `default`, its sandbox; Octant's gate decides each call | `untrusted` + external sandbox, reviewer `user`                     |
  | Accept edits | `auto-accept-edits`              | Guarded            | `default`, its sandbox; in-root edits waived            | `untrusted` + external sandbox, in-root patch edits accepted        |
  | Plan         | `plan`                           | Guarded, read-only | `plan`                                                  | `read-only` + `never`                                               |
  | Full access  | `full-access`                    | Full access        | `bypassPermissions`, no sandbox                         | `danger-full-access` + `never`                                      |

  The Codex column is Strict's. Outside Strict, Codex's Auto, Ask first and
  Accept edits in Work and Code run its own `workspace-write` sandbox in place
  of the external one, with the same approval policies except Accept edits,
  which runs `on-request` there so Codex decides when to ask, as in its own
  CLI (maintainer decision, 2026-11-21; built;
  [Providers run in their own sandbox](#security-and-authority)). The Claude
  Code column is Strict's, and Plan's and Chat's at every setting; outside
  Strict a Work or Code thread outside Plan runs Claude Code's own modes and
  sandbox (below). Under Strict Claude Code's Accept edits runs Claude's
  `default` mode and Octant waives in-root edits itself, and Octant's gate
  judges each call before Claude's own rules see the ones it would ask about
  ([Provider runtimes: Full built-in tool set](design/provider-runtimes.md#full-built-in-tool-set)).
  The Codex column is today's; its sandbox changes per
  [Providers run in their own sandbox](#security-and-authority) (designed,
  not built for Codex).

  **The provider's own permission system decides, as on its own**
  (maintainer decision, 2026-11-15; built for Claude Code outside Strict,
  OpenCode's `task` not built):
  - **Claude Code's own permission modes.** Octant maps its levels onto
    Claude Code's native modes: Ask first to `default`, Accept edits to
    `acceptEdits`, Auto to `auto`, Full access to `bypassPermissions`, and
    Plan to `plan`. Claude Code's own permission engine and the person's
    Claude Code rules decide each tool call, and Octant no longer
    second-guesses a call Claude's rules allow. When Claude Code asks, the
    ask reaches the person as an Octant approval, decided and journaled on
    the server as today. Plan stays read-only and Chat has no shell. Built
    outside Strict in Work and Code outside Plan (`claudeOwnPermissions`):
    the `PreToolUse` hook answers no decision for a call Octant does not
    keep, so Claude's engine and the person's rules decide and `canUseTool`
    sees only Claude's asks. Octant keeps its own ask for a command leaving
    Claude's sandbox and for a path outside the session's folders, answers
    questions, wake-ups and level changes itself, and refuses a mode switch
    or wake-up the host does not answer. Strict keeps Octant's gate.
  - **Claude Code's full tool preset.** Outside Plan and Chat, Octant offers
    Claude Code's full built-in tool preset with no Octant deny list. Built
    outside Strict; a feature the person turned off in their own Claude
    setup (subagents, web tools, skills) stays out as their choice.
  - **OpenCode's `task` subagents** are always allowed outside Plan, instead
    of following the level; Plan still denies them. Built: `task` and 2.x
    `subagent` start unasked at every level outside Plan, a child session's
    requests still reach the person through the parent's approval path, and a
    person's own OpenCode rule denying `task` still wins.

  Rationale: each provider then behaves as its own documentation says, and
  Octant's server still answers every ask the provider raises and journals
  it, so no approval leaves the server's authority.

  **Octant adds no restrictions of its own unless Strict is on**
  (maintainer decision, 2026-11-16; built: the Strict setting and every
  item below, the opt-in extras included). A
  person who moves
  from a provider's own CLI to Octant keeps every workflow that worked
  there, and Octant restricts a provider no more than any other agent
  workspace does. Outside Strict, the provider's own sandbox, permission
  modes, settings and tools decide; Octant shows the provider's asks,
  answers them on the server and journals them. At Full access Octant adds
  nothing. Strict, set per thread, per Project or in Settings as above,
  restores each of these protections:
  - **Environment.** Outside Strict a provider receives the host's
    environment as the person's shell has it (maintainer decision,
    2026-11-25, replacing the 2026-11-22 rule that also kept unrelated
    credentials out): proxies, custom certificate authorities,
    `ANTHROPIC_BASE_URL`, Bedrock and Vertex routing, and the credentials the
    person's own tools sign in with, such as `GH_TOKEN`, `GITHUB_TOKEN`,
    `GITLAB_TOKEN`, `NPM_TOKEN`, `NODE_AUTH_TOKEN`, AWS keys and their own
    services' `*_API_KEY`, so `gh`,
    `npm publish` and `aws` work inside an agent's commands. Another model
    provider's key crosses too (`OPENAI_API_KEY` to Claude Code,
    `GEMINI_API_KEY` to Codex, the Bedrock bearer token
    `AWS_BEARER_TOKEN_BEDROCK` to all of them; maintainer decision,
    2026-11-26, replacing the 2026-11-25 rule that kept other providers'
    named keys out): a script or a test the agent runs calls those services
    as it does from the person's shell. Two kinds of variable never cross
    (`providerHostEnvironment`). Octant's own (`OCTANT_*`) name the host's
    bridges, ports and switches. And where the person chose an account for
    the provider in Octant, the variables that would sign the provider
    itself in as a different account stay out; this protects the hard line
    that a provider's credentials reach it through the account chosen in
    Octant, so the host decides which account a turn spends from. For Claude
    Code these are `ANTHROPIC_API_KEY`, `ANTHROPIC_AUTH_TOKEN`,
    `ANTHROPIC_OAUTH_TOKEN` and `CLAUDE_CODE_OAUTH_TOKEN`
    (`CLAUDE_ACCOUNT_CREDENTIALS`): a host `ANTHROPIC_API_KEY` would
    otherwise move a subscription thread to metered API billing without a
    word in the thread. For an ACP agent it is the variable its Octant
    account's key is passed in (`MISTRAL_API_KEY` for Mistral Vibe,
    `GEMINI_API_KEY` for Gemini CLI, `acpAccountCredentials`); other names
    the agent may also read for its own sign-in cross as in the person's
    shell. An extra Codex account does not get `OPENAI_API_KEY`,
    `CODEX_API_KEY`, `CODEX_ACCESS_TOKEN` or the Bedrock bearer token from
    the host; the first Codex account, Pi and OpenCode take their sign-in
    from the host's variables as they do on their own, so nothing is kept
    from them. An account's own key is applied by Octant after the filter.
    A consequence: a command Claude Code runs cannot read the host's
    `ANTHROPIC_API_KEY`. Under Strict Claude Code,
    Codex, Pi and the ACP agents each keep a fixed list. Settings › Providers & Models › Let through under
    Strict keeps a per-provider list of names (such as `GH_TOKEN` for an
    agent that runs `gh`), at most 64 per provider, names only and never
    values. Outside Strict the list is not read. Under Strict a name on it
    is added to that provider's fixed list for its turns and its provider
    terminal (`strictLetThroughNames`). Settings refuses, with its reason, a
    name that can never be added: an `OCTANT_*` variable, a model provider's
    key or a 65th name (`hostCredentialPassThroughRefusal`), and a stored
    name of either kind is dropped at launch. A running process cannot drop
    a variable it started with, so under Strict a changed list starts a new
    process: a Codex lease is keyed on the list, and a Strict Code or Work
    session kept past its turn for background work is not reused by the
    next turn once its provider's list changed, and is stopped when idle
    (`OutlivingSessions.launchCredentials`). A session outside Strict is
    left running, since the list changes nothing it receives. A provider
    terminal runs the person's shell as a login shell outside Strict, so the
    shell's own startup files run and may export a credential again; Octant
    does not read or change them. Built for Claude Code, Codex, Pi, the ACP
    agents and OpenCode outside Strict, read at each launch, and the list
    under Strict for Claude Code, Codex, Pi and the ACP agents. Not built
    yet: OpenCode's Strict launch has no fixed list (it still receives the
    host's environment less the broker variables) and does not read the
    person's list, so Settings offers no OpenCode row; and the list is not
    read by an ACP or Pi launch that keeps or chose a sandbox
    outside Strict, by a version read, by a provider's tooling commands, or
    by a runtime placed on a server; each of those launches builds its
    fixed environment on a path the list was not wired into.
  - **Outside content.** Reading outside content still marks the thread
    and shows it, but no longer withdraws the provider's own web search or
    turns off Claude's `auto` or Codex's `auto_review` reviewer. Strict
    keeps today's withdrawal, and only under Strict is a running Code turn
    under the provider's reviewer stopped at the mark. Built: Code's Auto
    keeps the provider's
    reviewer (`harnessAutoReviewEffective`), and an Octant Harness turn
    keeps its provider's own search for the whole turn
    (`decideHarnessProviderSearch`).
  - **Protected files.** A provider's own tools may read and write the
    files Octant protects (`~/.aws`, kube, docker, npm and `gh`
    configuration, `.netrc`) at every level, as on its own, so `aws`,
    `kubectl`, `docker push`, private registries and `gh` work. Octant's own
    file tools keep refusing them below Full access, and at Full access the
    provider sign-ins and the folder of thread secrets. Strict refuses them for every tool. Built for Claude
    Code's own file tools (its gate refuses only another provider's sign-in
    outside Strict) and for the confinement of Pi and the ACP agents
    (`protectedFiles: "provider-sign-ins"`), read at each launch. Built for
    Codex: outside Strict a Work or Code thread below Full access runs in
    Codex's own sandbox, which reads them as Codex on its own does, and a
    Plan or Chat lease keeps Octant's profile with only other providers'
    sign-ins refused. Built for OpenCode, whose shared process is keyed on
    Strict: outside Strict its wall and its permission rules refuse only
    other providers' sign-ins, and a process started under one Strict value
    refuses a session asking for the other. Until
    [Providers run in their own sandbox](#security-and-authority) is built for
    a runtime, its wall still keeps files outside the Project's folders
    unreadable, so outside Strict the narrowing reaches the protected files
    inside them (a home folder opened as a Project).
  - **Denials.** A denied request goes back to the model, which adjusts, as
    on its own; no count of denials ends a Code turn, in Strict too (built:
    the runtime answers every Deny and the turn keeps running).
  - **Git and pull requests.** A provider's own `git push`, `gh` writes,
    merge, force-push and push to the default branch follow its own
    permission mode, and at Full access run unasked; the journal still
    records each one with the hard line it crossed. Octant's own
    pull-request tool and Octant Harness keep the merge rules and the
    Project's "Agents may merge" switch. Strict asks for the provider's
    commands too, as today. Built: Octant Shield's forge hard lines judge a
    provider runtime's call only under Strict, and at Full access a
    provider's command runs unasked and is journaled
    (`shield-forge-changes.observed@1`) with the hard line it crossed.
  - **Provider channels.** Marketplace installs follow the person's own
    provider settings. Wherever a provider has a per-launch switch Octant can
    set, telemetry, error reports, `/bug` and `/feedback` stay off unless the
    person turns provider telemetry on, and self-update stays off unless the
    person lets providers update themselves, because Octant installs and
    updates provider CLIs itself (below). Strict keeps every such guard set.
    Octant itself still sends nothing. Some providers have no such switch, so
    Octant cannot turn their telemetry off; the per-provider table, with what
    each may send and what Octant cannot stop, is in
    [Provider runtimes](design/provider-runtimes.md#provider-channel-switches).
  - **Provider telemetry and self-update switches.** Two host switches in
    Settings › Providers & Models replace the hard line that kept both off
    (maintainer decision, 2026-11-21): **Let providers send their own
    telemetry** and **Let providers update themselves**, both off by default,
    including for a store saved before the switches existed. Off sets the
    guard wherever the provider has a documented per-launch switch; it does
    not mean telemetry is off for every provider (maintainer decision,
    2026-11-25). Telemetry off keeps the provider's telemetry guards on every launch
    outside Strict, as every launch carried them before the switch, in line
    with Octant's local-first stance; on, its telemetry guards are left out
    and the provider's own settings decide. Self-update on leaves its
    self-update guards out. Strict keeps both kinds set whatever the switches
    say, the version read always keeps them, a host's own opt-out always
    wins, and Octant's own **Update CLI** is unaffected. Each switch is read
    at every session start and resume. Which guard each runtime takes is in
    [Provider runtimes](design/provider-runtimes.md#provider-channel-switches).
  - **Codex sign-ins.** Codex may use Amazon Bedrock through an AWS profile
    or exported credentials. Strict refuses them, as today (built: only a
    Strict session's lease refuses such a sign-in, with a sentence naming
    Strict, and the account's probe stays ready for every other thread).
  - **Slash commands.** A provider's own slash commands run in every mode
    and level, Chat and Plan included; the level's tool rules decide what a
    command may then do, so Plan stays read-only. Built: the host and the
    drivers refuse no `/name` for the mode, and every composer lists the
    provider's commands without a refusal row.
  - **Claude artifacts and Claude Design.** With the account's switch on,
    Claude's `Artifact` tool works as in Claude Code: every action (`publish`,
    `quickstart`, `read`, `list`, updates and publishing from a type), so
    `/design` and `/slides` work. The thread's Canvas or artifacts choice
    decides only where Octant's own delivery instructions point, never
    whether the tool is offered. A publish naming a local file follows the
    thread's file rules (a file outside the Project asks below Full access).
    Chat and Plan offer the read-only actions; publishing needs Work or
    Code. Each thread publishes as its own Claude account; see
    [Provider runtimes: Claude artifacts](design/provider-runtimes.md#claude-code).
  - **Project trust.** Adding a Project, or adding an extra folder to a
    thread or Project, in Octant is the person's trust decision for every
    agent on that Project's threads (maintainer decision, 2026-11-18,
    replacing Octant's own trust card and the reading of each provider CLI's
    trust record). Each provider is told the folder is trusted its own way at
    launch, by a per-launch override rather than a write to the person's
    provider configuration. No Project folder is ever marked untrusted for
    any provider, and a Project's instruction files (`AGENTS.md`,
    `CLAUDE.md`, `GEMINI.md` and the like) are read in every mode, Strict and
    Plan included. Outside Strict nothing asks. Strict keeps the Project's
    own configuration that can run code (settings, hooks, MCP servers,
    plugins, tools defined in the Project) out until the person allows it
    once per Project, and Plan stays read-only through the level. Folders
    outside any Project are unchanged and still ask below Full access.
    Built: `projectTrustsProvider` trusts every Work or Code Project outside
    Strict, and under Strict one that lists the provider; Codex gets the
    Project and each extra folder as `trust_level = "trusted"` in the
    thread's own config outside Plan, so it reads `AGENTS.md` and its Project
    configuration and never records a trust of its own in the account's
    `config.toml`, Plan records none (its read-only thread never trusts a
    folder by itself and still reads `AGENTS.md`), and Strict refuses a
    thread whose Project holds `.codex/config.toml` until it is allowed;
    Claude Code runs headless, where its folder-trust dialog is skipped, so
    Octant's setting sources decide what of the Project loads and its
    `CLAUDE.md` files are read either way; Gemini CLI and Qwen Code count
    every folder as trusted unless the person turned their own folder trust
    on; fx and Mistral Vibe no longer hold back the Project's `AGENTS.md` or
    project context. Not built: Grok Build, Mistral Vibe, GitHub Copilot,
    Devin, and Kimi Code keep their own folder-trust lists, which Octant does
    not set at launch, so their own list still decides what of the Project
    they load; Grok Build reads a Project's instructions only in a folder its
    list trusts.
  - **Default level.** A new thread still starts asking, as the providers'
    CLIs do, and a person may choose Full access as their default level in
    Settings (built: Settings › Code's Default mode and Work's default access on Settings › Chat & Work, behind the one-time warning).
  - **Plan in Work.** Work threads get the Plan level, so the provider's
    own plan mode, `EnterPlanMode` and `ExitPlanMode` work there as in Code.
    Built: Plan is a Work thread's level (`access: "plan"`, and since
    2026-11-21 also a Settings › Chat & Work default and a Work Project's start
    mode, `WorkDefaultAccess` and `WorkProjectPermissionMode`), journaled through `change-work-thread-access` like
    any level change and offered by the web and phone mode pickers, the
    owner posture card and `octant agent --access plan`. In Plan, Work is
    read-only on the host as Code's Plan is: the provider launches with
    Code Plan's read-only profile and tool set (Claude's Plan tool list,
    Codex's Plan collaboration mode), Octant Harness writes and commands are
    refused, and every Work tool family refuses what changes something
    (Browser effects past reading the open page, every Computer action,
    Project memory writes, image generation and saves, sibling messages)
    while helpers it starts run in Plan, and the artifact mirror and replica
    sync refuse its Canvases. It may still propose a side task or a routine
    and write its own Canvas. The agent's ask to plan first or to leave Plan
    is a level-change request (a structured `levelChange` on the Work
    approval, carrying the plan whole with paths and secrets redacted) that
    Octant Shield and a provider's reviewer never answer; approving it moves
    the thread as the person who answered and ends the turn, and an approved
    plan returns the thread to the guarded level it left (its
    `planReturnAccess`), never to Full access.
  - **Project terminal.** The person's own Project terminal runs unconfined
    by default, as the person's shell does outside Octant, and a Work
    Project's terminal no longer runs at the approval-gated posture. Octant's
    sandbox applies to it only under Strict, where it runs under a Code
    thread terminal's confinement as before (built;
    [Project terminals](#security-and-authority)).
  - **After outside content.** Below Full access a thread that has read
    outside content is still marked, but the mark no longer makes a network
    MCP server ask again, every Computer action ask again, delegation ask
    once, or a pull-request comment or review reply ask whatever the Project's
    "Agents may comment on pull requests" switch says; the remembered grants,
    the switch and the level decide as they did before the mark. Strict keeps
    each of those asks, as today. Built for all four, each read at the call
    from the effective Strict value.
  - **Image generation.** At Full access, with several image profiles ready
    and no kept choice, the card is skipped and the image is made on a default
    profile (the one the person names in Settings, else the first ready one)
    on its default model. "Ask again" in Project Overview still brings the
    card back. Strict keeps today's card. Built: Settings › Voice & images ›
    At Full access names the profile.
  - **Resource queue.** A launch waiting on the host's
    [local work resource limits](#local-work-resource-limits) keeps waiting,
    cancellable and shown as waiting, instead of being refused after 30
    minutes; the operation's own deadline and the queue's 128 entries stay
    (built).
  - **Browser page scripts in Work.** Below Full access a Work thread gets
    Code's one-use, exact-source script permission under the same rules
    ([Browser for agents: Bounded page scripts](design/browser-agent-tool.md#bounded-page-scripts));
    built: both tools ask through one shared function
    (`browserPageScriptPermission.ts`), and under the thread's Strict, read
    at the call, Work below Full access is refused as before.
  - **Local CLI at Full access.** `octant agent` takes an explicit per-run
    Full access flag the person sets on the command line: that run's thread
    starts at Full access alone, journaled with the flag, never saving Full
    access on the Project. A tool call another agent makes through
    `octant agent mcp` still cannot choose it, outside an agent grant the
    person set to Full access. Built as `octant agent --full-access`
    ([Native harness: scripted callers](#native-harness)). Strict refuses
    the flag with a sentence naming Strict (built: a new Code thread and a
    Work thread's level change read Strict as the thread would resolve it,
    its own choice, else its Project's default, else Settings, before
    anything is journaled).
  - **Home folder as an extra folder.** A Project's extra folder may be the
    home folder, behind a warning naming what it opens; the credential
    folders inside it (`.ssh`, `.aws`, `.gnupg`, `Library/Keychains` and the
    rest) stay protected, a folder above home and the system folders stay
    refused ([Projects with several folders](#projects-with-several-folders));
    built: the host answers the home folder with its warning and a fresh
    single-use receipt, and a confirmed resend adds it. Under the Project's
    Strict, read as the folder is added, the host refuses the home folder
    without the warning, confirmed or not (built).
  - **Stalled-turn limit.** At Full access the stalled-turn limit defaults
    to Off; below Full access it stays 30 minutes, and the person may set
    either. Outside Strict, reaching the stalled-turn limit never stops the
    turn: it journals `turn-stall-noticed` (`chat.turn-stall-noticed@1`,
    `work.turn-stall-noticed@1`, or Code's `turn-stall-noticed` operation
    event) and shows one quiet line in the thread with a **Stop** button
    ([Thread view: Loop and stall notices](design/thread-view.md#loop-and-stall-notices)).
    Strict keeps 30 minutes at every level and stops the turn as before
    (built: Settings › Providers & Models › Stalled-turn limit at Full access,
    `fullAccessStalledTurnLimitMinutes`, Off by default; a Full access turn
    under Strict, and every turn below Full access, takes the stalled-turn
    limit, noticing outside Strict and stopping only under Strict).
  - **Loop detection.** Six consecutive identical tool calls in one turn —
    same tool name and same canonical sorted-key JSON input, with no other
    tool call in between — on providers whose runtime events carry tool inputs
    ([Provider runtimes: Loop detection and provider tool inputs](design/provider-runtimes.md#loop-detection-and-provider-tool-inputs))
    are handled without stopping outside Strict: at every level outside Strict,
    Octant journals `turn-loop-noticed` (`chat.turn-loop-noticed@1`,
    `work.turn-loop-noticed@1`, or Code's `turn-loop-noticed`) with the tool
    name and count and shows one quiet line in the thread with a **Stop**
    button; under Strict, Octant stops the turn, journals `turn-loop-stopped`,
    and leaves the thread ready to accept a new message straight away. On
    Octant's own tools, the 3rd identical consecutive call still runs and adds
    one informational sentence to its real result noting the repetition (never
    a refusal, no setting). Built.
  - **Opt-in extras.** A per-person list of provider tools to block, and in
    Strict a notice saying what Strict withheld. Built: Settings ›
    Permissions › Blocked tools holds the list, empty by default, per
    provider (Claude Code, Codex, OpenCode, Pi: the providers with a way to
    keep a named tool from their runtime) and per tool, by the runtime's own
    name or `server__tool` for a tool of the provider's own MCP server. Each
    change is journaled (`blocked-tools.tool-set@1`) and is the person's act
    at a window or on a device the host's own person paired; an agent grant
    or a hub-introduced device is refused. The host hands the list to every
    session start and resume of that provider (`blockedTools` on
    `ProviderSessionStart`), read at that launch, at every level and with or
    without Strict. Claude Code gets it as `disallowedTools` and its gate
    refuses a call to one, and a runtime that still lists one is refused as
    widened; OpenCode denies each one last, after every allow, in its
    session rules and its 2.x process configuration; Codex switches off its
    shell, image view or web search, or names the tool in that MCP server's
    `disabled_tools`; Pi leaves it out of its tool list and its approval
    bridge refuses it before any other rule. Codex has no switch for its
    other built-ins, so Settings refuses those names and a launch that
    carries one fails rather than run it. Each Strict launch journals what
    Strict kept for it (`strictKept` on a Code turn's
    `provider-session-ready` and on a Work turn's update), computed from the
    launch's Strict value, runtime family and whether it ran in Octant's
    sandbox, and the thread shows it as a note ([Thread view: Strict
    notice](design/thread-view.md#strict-notice)).

  Kept as product rules, since no provider feature depends on them: Plan is
  read-only, Chat has no folder or shell (it is an extra mode, not a limit
  on Work or Code), folders outside the Project ask below Full access as in
  the providers, secrets are never recorded (a Codex question asking for one
  is shown outside Strict, masked, in a Code, Work or Chat thread or a
  subagent of one, with its answer kept out of the record, maintainer
  decisions, 2026-11-21; Strict refuses it),
  an account with Run as itself off keeps its own web tools
  off, and a provider signs in as the account chosen for it in Octant, never
  with a key the host's environment happens to hold for it.

  Rationale: people choose Octant for what it adds beside the provider, not
  to lose what the provider already does. Protection stays available to
  anyone who turns Strict on, and the server keeps answering and
  journaling every ask either way.

  **Octant's own limits become settings** (maintainer decision, 2026-11-16;
  built: each limit below but the routine window is a host setting in
  Settings › Limits, journaled with the host's other settings, changed
  at a local window or a device the host's own person paired, and read by the
  server where it applies; the routine window is set per routine and
  journaled with it). Under the
  [unattended-work rule](#security-and-authority) a fixed constant needs a
  reason beside it; these have none that protects a hard line, so each
  becomes a setting with today's value as its default, and each owner keeps
  today's text with a pointer here:
  - **Agent wake-ups.** A recurring wake-up may fire as often as every
    minute, as cron does, instead of every 5 minutes; the cap of 8 waiting a
    thread and what happens to a missed run (run once on return by default;
    with the setting off, journaled as missed and run only by the person's
    **Run now**) become settings ([Scheduled wake-ups](#person-memory)).
  - **Message wakes.** The wake bounds a thread outside a coordinator takes
    (one wake turn at a time, 30 an hour, a hop count of ten) become settings
    for every thread, as they already are per coordinator.
  - **Coordinators.** How many coordinators a Code Project may hold becomes a
    setting, default 4, and outside Strict a coordinator's own file, shell
    and Git actions follow its thread's level
    ([Coordinator threads](design/coordinator-threads.md)). The one place
    that decides a coordinator turn's posture, `coordinatorTurnPosture` in
    `@octant/domain`, keeps Plan's gate at every level under the thread's
    Strict, read as each turn starts (built).
  - **Pull requests.** A pull-request watch's end after ten started wakes or
    three days, and Auto-fix's three attempts per failure.
  - **Agent messages and children.** A turn's three thread messages
    (`octant_ask_thread`), eight sibling-thread reads, and four sibling-thread
    waits apply under Strict only (no limit outside Strict; under Strict they
    are host settings with defaults 3, 8, and 4; maintainer decision,
    2026-11-19; built), and a child run's `wait` limit (120 seconds by default,
    up to an hour).
  - **Browser.** A wait's 10 minutes applies under Strict only (no limit
    outside Strict; under Strict it is a host setting with default 10 minutes,
    up to an hour, and the host refuses a wait past the setting; a Claude Code
    thread still ends one tool call at eleven minutes; maintainer decision,
    2026-11-19; built).
  - **Harness asks.** The native harness's 32 waiting approvals and 32
    waiting questions across the host apply under Strict only; outside
    Strict an ask waits until answered or its turn stops (maintainer
    decision, 2026-11-26; built; [Native harness](#native-harness)).
  - **Octant Shield, follow-ups and shown commands** (maintainer decision,
    2026-11-21; built). Shield's brakes (3 denials in a row, 20 in a thread),
    how late a follow-up may still run (24 hours, up to 720) and how long a
    shown provider command may still be run (ten minutes, up to a day) are
    host settings with those defaults. Removed instead of made settings: the
    host-wide cap of 32 waiting MCP tool approvals, and the 24-hour deadline
    on a newly queued thread message; neither protected anything a person
    would tune, and each refused or lost real work.
  - **Routines.** A file routine's 64-run activity window can be cleared or
    raised, and a setting, on by default (maintainer decision, 2026-11-25),
    **Start agent-created routines active at Full access** starts a routine
    an agent suggests at Full access enabled; off, it starts paused. The window is raised (up to 1,024 runs)
    or cleared on the routine's detail and journaled with the routine, so
    replay rebuilds the same overflow.

  Rationale: a limit the person cannot change stops the workflow it was
  meant to bound; the journal, spend ceilings and the person's Stop still
  bound what an agent does.

  **Paired devices act as the person** (maintainer decision, 2026-11-16;
  partly built). "An authenticated paired device is the person" (the
  [Full access rule](#security-and-authority)) is to be built for each place
  that still refuses a device the host's own person paired, stopping computer
  use first. Built: stopping computer use, which such a device does for every
  session on the host
  ([Computer use plugin](#extensions-and-skills)); the Project switches for
  agents writing Project memory, pushing to the default branch, commenting
  on pull requests, Project own toolchain, and Project image generation; a
  thread's wake-ups ([wake-ups](#modes-chat-work-and-code)); Safe networks and
  Network limits; local work resource limits; growing an MCP grant by
  answering any prompt whose thread still stands in its Project; a Project
  terminal, which such a device opens and picks up as a window does and
  which ends when the device that opened it is revoked, not when it goes
  quiet ([Project terminals](#security-and-authority)); a Private Project
  browser page; saving a Code file from a paired
  browser's Files, and a file a Code thread's reply cites from outside the
  thread's folder, opened read-only in Files and refused by the person's
  protected-files list (maintainer request, 2026-11-30);
  making and changing agent grants,
  over the forwarded `/api/agent-grants/commands` route and the paired
  browser's Agent access settings; approving or declining a coordinator's
  proposed worker from the paired browser and phone, as the coordinator asked
  for it; Canvas HTML import, whose request names its Project in its workspace
  scope; Full access and extension install; and server policy parity across
  Settings › Permissions › Servers (including displaying an `octant-key`
  public key, journaled as that device), Settings › Code › Worktrees and Xcode
  cleanup, local leftover server confirmation and stop, billed desktop spend
  cap, recipe machine listing, and disposable desktop preview grants, routine
  notification settings, Canvas Allow network, answers,
  boards, comments, design-system switches, refresh/action/share/export/public-link
  controls, and unconfirmed export notice dismissal, Artifact library/tags/Claude
  page copy/mirror/synced routes, thread export with captures and tool-call
  records, Preview text editing, Browser task-profile, profile list/account-create/clear,
  extensions, saved flows, captures/steps, download-save, take-over/hand-back,
  and signed-in page snapshots, Provider OAuth/Cloud IAM/tooling/integration
  authentication routes, Code and Work live tasks and native session adoption,
  Project memory proposals, and replica store settings and membership
  (maintainer decision, 2026-11-19), and a site login permission and fill on
  the Browser page the device holds (`/api/browser/credential-use`;
  maintainer decision, 2026-12-01). Each is journaled with the device as the
  actor. Native-only hardware acts stay local-window-only (`/api/desktop/*`,
  `/api/secret-stores/*`, Keychain browser cookie import,
  Finder/external-editor Preview handoff,
  host-speaker read-aloud, native file-picker receipts, and desktop Browser
  pane mouse input). The paired browser offers the Project terminal and
  Private page under **Project tools** in Work and Code, as a list of the
  Project's own tools with the Project's running terminals to pick up, and
  **Import HTML…** alone in a Chat thread's Canvas
  tools; paired web/phone UI screens for the remaining newly admitted surfaces
  are UI follow-ups. The phone offers the same three from a thread's Views and
  panes (the terminal as plain lines of output and a line to run), and answers
  every Work request a window can: the Plan block, a provider's tool
  approval, its questions and questionnaires, each with the version read and
  a tool or plan approval behind the phone's own confirmation. Built too:
  finishing a connector sign-in from a paired browser or phone, by device
  authorization where the issuer offers it and otherwise a one-time relay
  bound to the device that began it
  ([Finishing a connector sign-in from a paired device](#extensions-and-skills));
  the Browser's dedicated streaming lease and UI for Take over, Hand back,
  `sign-in`, profile pages and saved flows
  ([A paired device holds the page](design/browser-agent-tool.md#a-paired-device-holds-the-page),
  [what a device sees of a signed-in page](design/browser-profiles.md#what-a-paired-device-sees-of-a-signed-in-page));
  and provider cloud sessions and server Projects beyond reading, whose
  records carry a versioned device principal
  ([Paired devices and cloud jobs](#provider-cloud-jobs),
  [Server Projects: Paired devices](design/server-projects.md#paired-devices)).
  Each is listed in
  [Decisions and requirements](design/decisions.md#paired-devices-act-as-the-person).
  Each owning section keeps its own UI or protocol follow-up note until
  finished. A device the host knows only through the hub's roster is unchanged.

  **Provider reach Octant no longer narrows** (maintainer decision,
  2026-11-16; partly built: Ollama off loopback, Bedrock's AWS profile and
  access keys, and provider release ranges are built, as each item says):
  - **Ollama off loopback.** An Ollama address on the local network or a
    hosted Ollama is allowed, and plain HTTP to a private-network address is
    allowed with a warning; a public address still needs HTTPS
    ([Native harness](#native-harness)).
  - **Bedrock request signing.** The designed "Use my AWS profile" is built,
    and long-lived access keys are allowed with a warning (built, a profile
    that assumes a role included)
    ([Providers and model endpoints: Amazon Bedrock](design/model-endpoints.md#organization-sign-in-amazon-bedrock)).
  - **Unreviewed releases.** A provider's compatibility is a range that
    refuses only known-broken releases (maintainer decision, 2026-11-21,
    replacing the 2026-11-16 Full access rule; built). A release at or
    above the earliest one a feature was reviewed on keeps that feature at
    every level, unverified when it is not a reviewed release, and the
    runtime card names what it keeps that way; an older release does not.
    This covers an ACP profile's usage, forms, compaction, file review, warm
    reuse and unadvertised HTTP tools, and Pi's Octant tools and warm reuse
    from 0.85.1 on. Kimi Code's reviewed command inventory no longer
    refuses a release: any command its session lists runs at every level. A
    profile's `brokenVersions` (empty today) refuses a launch on a listed
    release by name, and nothing else refuses a release at or above its
    floor. OpenCode's Octant tools were already offered at Full access on any
    release that accepts them (`mixed`); its isolation attestation is a
    launch-confinement proof and keeps its exact releases
    ([Provider runtimes: Probe before a profile ships](design/provider-runtimes.md#probe-before-a-profile-ships)).
  - **Linux parity.** Octant's tools reach OpenCode and ACP agents on Linux
    as on macOS (built: the launch reaches the tool bridge on the shared host
    network, or through the egress forwarder's loopback relay for the
    bridge's port alone when Network limits proxy it;
    [Provider runtimes](design/provider-runtimes.md)), and an outside
    provider driver is admitted on Linux under the same trust steps as on
    macOS (built: it runs without confinement and its provider row says so;
    under the host's Strict it stays `host-prohibited` there, built;
    [Outside provider drivers](design/outside-provider-drivers.md)).

  **Plan and Chat tool parity** (maintainer decision, 2026-11-16; partly
  built). Plan and Chat keep their rules (Plan writes nothing, Chat has no
  folder), and inside those rules a provider keeps what it offers on its own:
  - **Read-only MCP servers in Plan** (built for Claude Code, Codex and
    OpenCode; the full rule, and why a `readOnlyHint` never pre-suggests the
    mark, is in the second **Plan and Chat tool parity** entry below).
  - **Provider memory, read-only** (built for Claude Code and Codex). Claude
    Code loads its memory in Plan and Chat with the account's memory setting
    on: the account's `CLAUDE.md` (in Chat the only instruction file, since
    Chat has no Project) and its auto-memory under
    `projects/<folder>/memory/`. Plan holds no write tool and its sandbox
    binds the account folder read-only; Claude Code's own permission check
    allows a Markdown write into its memory folder without asking, so in Chat
    and Plan Octant's gate refuses every file write into the account's
    `CLAUDE.md` or a memory folder, links resolved, before any level's allow,
    with a sentence saying memory is read-only there. A shell command in Chat
    stays held by Claude's own command sandbox. Outside Strict Codex keeps its
    memory in Plan and Chat on the account's memory setting, as in Codex itself
    (maintainer decision, 2026-11-21); under Strict it keeps it off there at
    every setting, because Codex writes memories by itself after a turn into
    `~/.codex/memories`, outside any tool call Octant's gate could refuse.
    OpenCode, Mistral Vibe and the other providers keep no
    memory behind a switch Octant sets, so nothing changes for them.
  - **Linux Plan and Chat confinement admits processes** (built for OpenCode
    2; Claude Code's Plan shell on Linux designed, not built). A Linux Chat or
    Plan launch that needs to start processes runs in the same Bubblewrap
    capsule with the process-denying seccomp filter left off: every bound
    folder read-only, a private writable temp and the runtime's own state
    folders the only writable roots, the launch's existing network rule, all
    capabilities dropped, and Bubblewrap's no-new-privileges. Every other
    rule of the capsule stays, and a capsule that cannot be built is refused
    as today; a launch that needs no process (Pi, ACP agents)
    keeps the filter. OpenCode therefore runs Chat and Plan on Linux,
    with its permission rules still denying its shell and delegation and the
    always-failing `git` stand-in first on its `PATH`, as on macOS, so a
    repository's own Git configuration never runs there. Claude Code's Bash
    in Plan stays macOS only until Linux can hold it to macOS's rules: on
    macOS the profile keeps the command from the runtime's network, its
    account state (every session's transcript and, on Linux, the sign-in
    file `.credentials.json`) and writes into its transcript, judged by the
    program asking. One Bubblewrap capsule cannot tell the shell from the
    runtime, so on Linux a Plan command could read the account's sign-in and
    send it anywhere the runtime may reach. Building it needs a nested capsule
    for the shell alone, or the maintainer's acceptance of that reach.
  - **Files of any kind as attachments** (built in every mode; the rules
    are in the Plan and Chat tool parity entry that follows).

  Rationale: Plan's and Chat's limits are what the person relies on, not
  the absence of a tool; each of these keeps the limit at the boundary that
  enforces it (the sandbox, the gate, or the person's own mark) instead of
  withholding the tool.

  **Plan and Chat tool parity** (maintainer decision, 2026-11-16; partly
  built). Plan and Chat keep their rules (Plan writes nothing, Chat has no
  folder), and inside those rules a provider keeps what it offers on its own:
  - **Read-only MCP servers in Plan** (built for Claude Code, Codex and
    OpenCode). A server's own `readOnlyHint` is the server's claim and is
    never trusted. The person may mark one of a provider's own MCP servers
    "Read-only — allowed in Plan", per server and per host, from Settings ›
    MCP servers (the Claude Code and Codex tooling page lists each account's
    servers with the switch, and any of the three providers' servers can be
    marked by name), at a window on this computer or on a device the person
    paired; any other caller is refused (`/api/mcp-plan-read-only`). Each
    mark and unmark is journaled with who made it
    (`mcp-plan-read-only.server-set@1`). A Plan session starts the marked
    servers and no other, and only where the account loads its own setup at
    all (`planReadOnlyToolServers`): Claude Code reads them from its home
    settings under a flag `allowedMcpServers` list that also names Octant's
    own server and keeps claude.ai connectors off, and its gate puts each
    marked call to the person and refuses any other server's; Codex switches
    every unmarked server in its effective config off by name; OpenCode
    starts only the marked servers and asks about their tools, and in Plan
    the person may answer exactly those calls, once each. A hosted (HTTP)
    server works in Plan; one that runs on this computer may not start where
    Plan's sandbox starts no program (OpenCode on macOS), which the Settings
    page says. A tool's `readOnlyHint` pre-suggesting the mark has no place
    to appear, and stays unbuilt until one exists. Octant never connects to a
    provider's own servers to read it, and keeps not connecting. The servers
    Octant does connect to (installed MCP extensions and connectors) carry no
    mark, because in Plan each of their calls is put to the person.
  - **Provider memory, read-only** (built for Claude Code and Codex). Claude
    Code loads its memory in Plan and Chat with the account's memory setting
    on: the account's `CLAUDE.md` (in Chat the only instruction file, since
    Chat has no Project) and its auto-memory under
    `projects/<folder>/memory/`. Plan holds no write tool and its sandbox
    binds the account folder read-only; Claude Code's own permission check
    allows a Markdown write into its memory folder without asking, so in Chat
    and Plan Octant's gate refuses every file write into the account's
    `CLAUDE.md` or a memory folder, links resolved, before any level's allow,
    with a sentence saying memory is read-only there. A shell command in Chat
    stays held by Claude's own command sandbox. Outside Strict Codex keeps its
    memory in Plan and Chat on the account's memory setting, as in Codex itself
    (maintainer decision, 2026-11-21); under Strict it keeps it off there at
    every setting, because Codex writes memories by itself after a turn into
    `~/.codex/memories`, outside any tool call Octant's gate could refuse.
    OpenCode, Mistral Vibe and the other providers keep no
    memory behind a switch Octant sets, so nothing changes for them.
  - **Linux Plan and Chat confinement admits processes** (built). A Linux Chat or
    Plan launch that needs to start processes runs in the same Bubblewrap
    capsule with the process-denying seccomp filter left off: every bound
    folder read-only, a private writable temp and the runtime's own state
    folders the only writable roots, the launch's existing network rule, all
    capabilities dropped, and Bubblewrap's no-new-privileges. Every other
    rule of the capsule stays, and a capsule that cannot be built is refused
    as today; a launch that needs no process (Pi, ACP agents)
    keeps the filter. OpenCode therefore runs Chat and Plan on Linux,
    with its permission rules still denying its shell and delegation and the
    always-failing `git` stand-in first on its `PATH`, as on macOS, so a
    repository's own Git configuration never runs there. Claude Code's Bash
    in Plan runs on Linux under macOS's rules. On macOS the profile keeps the
    command from the runtime's network, its account state and writes into its
    transcript, judged by the program asking; one Bubblewrap capsule cannot
    tell the shell from the runtime, so on Linux the runtime's capsule (which
    then starts processes, `startsNestedCapsules`) runs each command through
    `CLAUDE_CODE_SHELL_PREFIX` in a capsule nested inside it: the system and
    Project folders and the thread's attachments folder read-only, no network
    namespace but loopback, no home folder and so no account folder or
    sign-in file (`.credentials.json`), an environment cleared of everything
    but a fixed list (no API key, no proxy), the launch's private temp the
    only writable folder, all capabilities dropped and no new privileges.
    The prefix program sits in a folder of its own that the runtime's capsule
    binds read-only. A host that cannot nest a capsule (Octant run as root,
    nested user namespaces off) offers Plan no Bash tool, and a capsule that
    fails to build fails its command; nothing runs in the runtime's capsule
    instead.
  - **Files of any kind as attachments** (built in every mode). A person may
    attach any file in every mode, from the web composers and a paired
    phone, under the existing size and count limits.
    - **Work and Code.** Octant keeps the file in an Octant-owned
      attachments folder per thread under the host's data directory
      (`code-threads/<thread>`, `work-threads/<thread>`), never inside the
      Project, journaled like an image attachment, and grants the session
      read access to that one folder at every level, Plan included,
      read-only: Claude Code's command sandbox, its Plan confinement and the
      Linux Plan shell capsule bind it read-only and its gate reads it
      unasked and refuses every file write into it; Codex's, OpenCode's,
      Pi's and every ACP agent's launch confinement bind it read-only and
      OpenCode's rules allow reading it and deny edits there. At Full access
      nothing is sandboxed, so only the gate's refusal of file tools holds
      there. An image goes to a model that reads images as before; a provider
      that takes the file natively gets it natively (a PDF to OpenCode where
      its model reads documents; a document to an ACP agent that advertised
      embedded context, as an embedded `resource` block); any other file is
      named in the message by a path in that folder, a second name for the
      verified file under its own name, and the agent reads it with its own
      tools. The folder is made before the runtime launches, so a runtime
      started for a turn with no file, which a later turn may reuse, already
      binds it.
    - **Server Projects.** A Work or Code thread in a server Project works
      with the server's own file tools, so a file it would name by path is
      first copied over the Project's own SSH connection into the thread's
      attachments folder on the server,
      `<home>/.octant/thread-attachments/<thread>/<attachment>/<name>`,
      outside every Project folder, made read-only there, and checked by its
      SHA-256 against the journaled digest; the turn names that path. The
      thread's server file tools read that one folder and write nowhere in
      it, and another thread's tools do not read it, even through a Project
      folder that holds the login's home. The copy is made before the turn's
      start is journaled, and a copy that fails refuses the turn before it is
      accepted, with a sentence saying so; images and natively taken files go
      as before. Deleting or purging the thread, or marking it Leave no trace,
      removes `~/.octant/thread-attachments/<thread>/` over the Project's SSH
      connection with safe-path guards; an unreachable server never holds up
      local deletion, instead journaling a pending removal that retries and
      settles on the next regular SSH connection to that server, and removing a
      whole server Project while its server is unreachable succeeds with a
      notice naming the remote attachment folder left behind
      ([Server Projects](design/server-projects.md#threads)).
    - **Chat.** Chat has no folder, so no file is named by a path. A file the
      provider and model take natively goes natively; an image goes to a
      model that reads images or to Sees images as before; any other file
      Octant recognizes as a Word, PowerPoint or Excel file or a PDF goes in
      as the text Octant's own read takes out of it, under the read's limits
      (a PDF whose bytes happen to be UTF-8 is still read out, never sent as
      its raw syntax); any other file whose bytes are UTF-8 text, whatever its
      type, goes in the turn as its text, fenced and marked as the file's
      content rather than the person's words. The
      attached text a turn carries is bounded (400,000 characters), and a turn
      over it is refused rather than cut short. Any other file (an archive,
      a binary) is refused before the turn is accepted, naming a Work or Code
      thread as where it can go, and the composer refuses it when it is
      chosen. The file stays on the turn for the record; its text reaches
      later turns both where the provider keeps its own session and when
      Octant rebuilds the conversation history itself. On a host-built history
      rebuild, Octant reads finalized non-image attachments owned by the thread
      back through its confined, digest-verified attachment store, extracts
      document or UTF-8 text under the same rules, and frames each file ahead
      of its turn's message while keeping the journaled context manifest label
      limited to the person's message. Attached text across the rebuilt history
      and the current turn shares the 400,000-character limit, prioritizing
      newer turns first, truncating cleanly on a UTF-16 boundary with an honest
      limit notice when the budget runs out, and skipping older files once
      exhausted. Missing, purged, tampered, binary, or unreadable attachments
      are skipped without blocking later turns; already-compacted turns and
      attachments delivered natively or explicitly excluded by a `text-only`
      continuation receipt are not re-inlined. Requested compaction receives
      the same bounded, policy-filtered attachment text when generating its
      summary so summarized turns retain their attached file content.
      Rationale: a read-only tool scoped to the one attachment was the other
      design. It changes the session's tool catalog on the turn a file
      arrives, which a resumed native session refuses, it needs app-managed
      tools that many Chat providers lack, and for a binary it would hand the
      model bytes it cannot use without the shell Chat withholds; text and
      document extraction cover what a model can read, and the rest belongs
      where the agent has a folder.
      The composers accept any file by choosing or dropping it and show it as
      an attachment chip; a paired device's upload of any `type/subtype` is
      admitted on every mode's route. Chat serves an attachment back as its own
      type only for the types a model takes natively, and as bytes otherwise.
      Each mode also answers a smaller picture of an image attachment, made
      from its pixels without its metadata and behind the attachment's own
      read, which is what a phone's transcript draws; the phone never fetches
      the original for it
      ([capture rules](design/mobile-maturity.md#capture-rules)).

  Rationale: Plan's and Chat's limits are what the person relies on, not
  the absence of a tool; each of these keeps the limit at the boundary that
  enforces it (the sandbox, the gate, or the person's own mark) instead of
  withholding the tool.

  Option names were read from the installed Agent SDK (0.3.211
  `PermissionMode`) and the Codex app-server schema (codex-cli 0.164.0
  `SandboxMode`, `AskForApproval`, `ApprovalsReviewer`). Auto is offered
  only where the provider reports `harnessAutoReview: "supported"`; elsewhere
  the picker lists it disabled with the reason and a thread set to Auto runs
  as Ask first, because Octant never emulates a reviewer. Both prompting
  postures delegate to the reviewer when `autoApprove` is set (maintainer
  decision, 2026-10-31, ending the earlier approval-gated-only exception for
  Codex): Codex's reviewer is thread-wide, so on auto-accept-edits it also
  answers, and may deny, an in-root patch edit the posture would waive.
  Delegation is clamped off by taint and by capability (`harnessAutoReviewEffective`).
  Full access means what it means in the providers' own apps: no sandbox and
  no prompts (maintainer decision, 2026-10-31, which folded the earlier
  sandboxed no-prompt level and the separate switch into it). OpenCode, Pi
  and the Octant harness launch outside Octant's OS sandbox with the network
  open, and Octant answers every approval allow; an ACP agent also launches
  unconfined with no sandbox denials, because Full access means what it means
  in the provider's own app; Octant's own file tools read protected paths
  there and still refuse provider sign-ins. No call asks at Full access in Code, irreversible actions and
  publish-to-target included (`resolveToolCall`): the agent pushes, merges or
  publishes because the person asked in the thread, and the journal records
  the call. Outside content is recorded only: the thread keeps its taint for
  the tool row tag, the thread card mark, the journal and export, and it
  never prompts or blocks, the tainted web-search refusal included, in Work
  as in Code. A journal that
  carries the retired `sandboxOff` thread stamp or `fullAccessSandboxOff`
  Settings switch decodes and drops it, so both old forms of Full access
  replay as Full access. The first time this machine (its Settings default
  or first run) or a Project (its default or one of its threads) picks Full
  access, the window shows one warning: agents can change any file and run
  any command without asking, with no sandbox, so they can read the whole
  home folder, including SSH and cloud keys. A device the host's own person paired that picks Full access first shows the same warning (maintainer decision, 2026-11-12; built in the paired browser's shell, and once per host on the phone). What
  still holds at Full access is privacy and the record, not prompts: no
  telemetry and the provider telemetry guards, the journal of every tool
  call and level change, secret redaction in logs, journal and exports,
  spend ceilings, remote clients never exceeding the host, no agent marking
  a thread Done, and credentials only through the broker.

  The default mode for new threads is first run's question (Auto
  pre-selected and marked Recommended where the chosen provider has a
  reviewer, else Ask first; Full access is never pre-selected), stored as
  `CodeSettings.defaultExecutionPolicy` with `defaultAutoApprove`. Settings ›
  Code › Access changes it (`code.settings-updated@1`); a Code Project may
  override it (`change-code-project-permission-mode`, journaled
  `project.code-permission-mode-changed@1`, which keeps the older
  `codeAccessPersistence` in step so the Project terminal and `octant project
access` agree); a thread's own change is journaled as
  `code.thread-updated@1`. A Project that remembered Full access before
  Project modes existed starts its threads in Full access, as it did. Full
  access needs no native confirmation and is always journaled on the thread:
  session-only Full access is gone, and a session grant left from before is
  revoked on the thread's next mode change. A device the host's own person
  paired raises a thread to Full access and starts one there as a local window
  does ([the Full access rule](#security-and-authority)), and so does an owner
  device the host honors as its person (maintainer decision, 2026-11-30). Any
  other device the host knows only through the hub's roster, an owner device
  the person requires an unlock of included, may lower a
  thread but cannot raise one to Full access or start one at Full access (the
  per-command owner unlock these routes took was removed, maintainer decision,
  2026-11-13); the host refuses those at the route with "Full
  access is chosen in the Octant window on this host. `octant agent` keeps
  sending Full access exactly when the Project remembers it, and
  `octant agent --access <mode>` asks for any mode on a new thread:
  `full-access` is remembered for the Code Project through the same
  `change-code-project-access` command `octant project access` sends, so it
  works the same on a host with no desktop window; a Work thread takes the
  level through `change-work-thread-access`, Plan included. Because the
  flag saves Full access on the Project rather than only on the new thread,
  the terminal says so and prints the `octant project access <name>
approval-gated` command that undoes it. The terminal shows no one-time
  Full access warning: typing the flag is the explicit choice the warning
  asks for in a window.
  `octant settings access <mode> [--work]` sets the global default new
  threads start at, Code unless `--work`, through `update-code-settings` /
  `update-work-settings`. A Work thread
  takes the same levels, Plan included, as a default too
  (`octant settings access plan --work`): Settings › Chat & Work sets the one a new
  thread starts at and its composer
  changes it
  ([Modes](#modes-chat-work-and-code)).
  One provider-owned exception is accepted: on OpenCode 2.x, approval-gated
  honours permission grants the person saved in OpenCode itself for the same
  repository, so such an action runs without an Octant prompt. Octant's
  denies still win, and Octant never writes such a grant; the
  [OpenCode runtime specification](design/provider-runtimes.md#opencode) states the details.
  [Octant Shield](#octant-shield) answers these prompts at Reviewed.
  A denial goes back to the model, and no count of denials ends a Code turn.
  An approval answered after the thread's posture changed asks again
  (maintainer decision, 2026-11-12). Each pending approval records the
  posture it was asked under: the mode, who answers prompts (`autoApprove`),
  the Full access sandbox, how long grants last (`permissionPersistence`),
  and the coordinator gate, as `approvalPostureOf` in
  `packages/domain/src/guardrailPolicy.ts` reads them (a Code turn's posture
  as the turn holds it, after the window's session grant and the turn's own
  narrowing; a Work thread's access level and sandbox). The server compares
  it with the thread's posture when the answer arrives, before anything is
  delivered: an allow under a different posture is refused with "This
  thread's permissions changed since this was asked, so it asks again.", the
  provider is told nothing, and the same approval stays pending, now asked
  under the current posture, so the person's next answer is judged against
  it. A denial is delivered whatever the posture became, Plan included. This
  holds for Code provider and app-managed tool approvals
  (`answer-provider-approval`, and an owner device's answer), Work requests
  (`resolve-work-request`), and native-harness approvals in every mode,
  where a child's request follows its parent thread's posture. Chat declines
  every provider approval, so nothing there is answered. Rationale:
  an approval granted under a wider posture must not take effect after the
  person narrowed it, and an allow given under any other posture was not
  decided against the one the thread holds now. Re-presenting the same
  approval rather than minting a new one keeps one identity per provider
  call and needs no new answer route.
  A running Code turn keeps the grant persistence it started with, as it
  keeps a narrower mode (a wider mode applies from the next message, which
  the mode control's tooltip says while such a turn runs). A persistence
  change alone therefore does not ask again: the allow is delivered for that
  one call (`scope: "once"`), so nothing is remembered beyond what either
  setting allows. Otherwise a Code thread that keeps answers for its session
  names that on each allow, in place of the host's default
  ([Provider runtimes](design/provider-runtimes.md#the-threads-own-persistence)). Plan still refuses an allow. Every answer the host refuses
  names its reason in words, among them a request that no longer waits (it
  was answered, withdrawn, or its turn ended), Plan, and a provider session
  that is gone; a delivered answer is journaled as `approval-answered` on the
  turn that asked, so a re-read of the turn no longer offers it. Rationale:
  a person who switched to Full access mid-turn could never approve that
  turn's remaining asks, and each Approve failed with no reason given.
  A native-harness "always" grant follows the same rule: it records the
  posture it was granted under and answers a later ask in its class only
  while the thread still holds that posture. After a permissions change the
  class asks again (a remembered grant never answers under a posture it was
  not granted under), and an "always" given under the new posture remembers
  it afresh; returning to the original posture lets the original grant answer
  again, since that is the posture the person decided against. Rationale: a
  remembered grant is an allow answered in advance, so it must not outlive
  the posture it was given under any more than a pending answer may.

- **Pending requests across modes.** `GET /api/pending-requests` returns every
  approval, question, and turn decision (next item) the calling window can
  answer, oldest waiting first,
  at most 128 with a `truncated` flag. `?threadId=` alone narrows the list to
  one thread before that cap, so an open thread reads its own requests however
  many wait elsewhere. The remote listener forwards the query and the route
  refuses any other, before the caller is authenticated. It adds no authority: each mode lists
  only what its existing answer command would admit for that window. Work uses
  the Work request service's Project check (an active Work Project) and lists a
  request only on a thread the window's Work thread list holds; Code passes each
  request through the scope `answer-provider-approval` and
  `answer-provider-input` pass first (thread and checkout identity, the window's
  bound Code Project, an available checkout, an active thread); Chat lists a
  question on an active, listed thread filed under no Project or an active Chat
  Project. A disabled Chat or Work mode is not asked. Each item carries the
  handle its mode's existing answer command takes; there is no new answer route.
  Only requests a live turn in this host can deliver are listed: a Code or Chat
  request journaled by a turn that died with the process is left out, because
  answering it settles the turn interrupted. Excluded from `requests`: Chat
  approvals (Chat declines every provider approval), hidden Side Chats, and
  Computer Use approvals.
  **Waiting asks.** The same answer carries `asks`: every other ask a host
  service holds for the person, oldest first (maintainer decision,
  2026-11-13). These are MCP and connector tool approvals, Project memory
  proposals, routine proposals and change requests, service offers (image
  generation and save), Browser site, upload, download and script approvals
  (`/api/browser/approvals`), and the Browser sign-in card. Each list is the
  holding service's own list for the reader, so the rule on who may answer
  is the one that service already applies and listing adds none: the window
  or device whose turn raised it, and, for an MCP or Browser ask a turn
  raised under the host's own scope (a routine's run, a background resume),
  every local window that may drive the thread. An ask whose thread is not
  active, or whose mode is off, is left out. An entry names its kind, its
  id (the one its own decide route takes), mode, Project, thread and title,
  when it was asked, one line of text, and, when it fits, the detail its
  card shows (a tool's input, the words a memory entry would hold, an
  upload's files). An entry may be answered from the list (`inPlace`) only
  when its line and detail are everything the ask's card shows; no kind
  meets that today, so the host sets `inPlace` on none and every row opens
  its thread, whose card decides it. An MCP tool card names the installed
  plugin that owns the tool, which only the client's package list resolves,
  and two plugins may expose the same server and tool names while running
  different code; a memory card names the kind of entry and that every
  later thread in the Project starts with it; a Browser card words what the
  answer authorizes (the account a profile page acts as, that uploaded
  files leave the computer, what a script may reach); a routine proposal,
  an image offer and the sign-in card take a choice or an action a row does
  not offer. A list that is given an `inPlace` entry offers its two plain
  answers through the ask's own route, once and never remembered. A Browser
  row names the site, the profile when the page
  is in one (Personal, Project, or an account profile's own name) with the
  words "signed in as you", and the asker: a site ask held for a Code
  thread came from a program in one of its terminals, not from the thread's
  agent, and the row says so. Words
  are never cut to fit an answer: a row either holds the whole ask or sends
  the person to the card. `asks` is its own optional field rather than more
  members of `requests`, so a client built before it still decodes the list
  and shows no such rows; it is absent when nothing waits. Current clients
  opt in to the `service-offer` row and a host-run marker in the pending list;
  older clients still get `image-offer` rows. A service-offer row shows a
  short action line, not the prompt, and is visible only to the scope that
  raised it while that scope can still open the thread. The desktop Needs you
  card and Inbox show a notice when a previously observed offer in one of
  their listed modes disappears across a host restart. No offer or answer
  can be recovered from the notice. Selecting a waiting service offer in the
  desktop menu bar opens its originating local window. If it is gone, no
  other window receives the request or the authority to answer.
  The phone's Needs you shows the action line on its thread; the phone's in-thread
  card requires device confirmation before sending image generation or save.
  A memory or routine proposal and an image offer are still not raised by a
  turn the host runs with no person behind it (their owning sections refuse
  them before asking), so none waits here for such a turn.
  A native-harness question raised on a Code turn is a Code question
  and is listed. The lead's own native-harness session approval (a request with
  no `source`) is listed as a `lead-approval` row in any mode: the thread, its
  title, Project, the approval's summary (cut and redacted like a child's request
  text: Work text carries no path or URL, Code text keeps the byte bound of a
  Code approval summary), and `lostInRestart` when the journal holds it as
  pending although no turn waits on it. Like a child's row it carries no options
  and no answer handle, so the read adds no answer route; **Review request**
  opens the thread, whose approval card decides it through the harness session
  route. It is listed while a turn is blocked on it or, after a restart, while
  the session awaits resuming, for a window that may open the thread (Work and
  Code: bound to the parent's project, as for a subagent; Chat: an active,
  listed thread). A Work lead's own `ask-user` question is listed the same way
  as a `lead-question` row: Work only (a Code lead's question is already a
  Code question with an answer handle, and a Chat lead's parks the Chat
  attempt and is a Chat question), with the thread, its title and Project,
  and the prompt as Work's sanitized request text, and no options, answer
  handle, or `lostInRestart`. It is listed only while a turn in this host is
  blocked on it, for a window bound to the thread's project, never for a
  subagent's question or one a restart left behind, and an answer, a
  cancellation, or an expiry removes it. **Review request** opens the
  thread, whose question card answers it through the harness session route.
  A child agent's approval or question (`source` set) is listed as a
  `child-approval` or `child-question` row on a Work or Code parent: it carries
  the parent thread, the child's run, role, task (at most 200 characters, with
  a Work parent's task redacted of paths and URLs as its request text is),
  provider, and model, and the request text, but no options and no answer
  handle, so the read adds no answer route. It is listed only while a waiter in
  this host can still settle it and the session view still holds the pending
  item (a restart, an expiry, a decision, or an eviction past the view's 50
  entries removes it), and only for a window bound to the parent's project,
  the same binding that lets that window open the thread. The menu bar's own
  window binds no Project, so its fleet read asks those persisted windows and
  still lists the parent once. The harness session
  route also requires the thread to be the open surface; the list does not,
  because the row is how a person finds a request on a thread they are not
  looking at. Answering still goes through that route after the row opens the
  thread. A disabled parent mode is not listed. This pending-request projection lists Work and Code children only;
  Chat's [Agents dock](design/workspace.md#subagents) does not extend that scope. An approval a child raises still covers that request only and
  never offers a remembered grant. A Code turn's Browser site ask
  is a Code approval and is listed with `browserOrigin`, the site it waits to
  open, which a provider's own approval never carries. Every Code and Work
  approval also says what it approves, `approves: "tool-call"` or
  `"level-change"` (an ask to enter or leave Plan, whose plan and target level
  the list does not carry). A client answers only a `tool-call` from a list
  and opens the thread for anything else, including an approval without the
  field; the host still checks every answer. The host sends the field only to
  a client that reads with `application/vnd.octant.approval-subjects+json`,
  because an ask is decoded strictly and a client built before the field would
  refuse the whole list; any other reader gets each approval without it. Text keeps
  each mode's own bounds and sanitization. A device the host's own person paired reads it as a local window does (maintainer decision, 2026-11-12); the remote action classifier names no action for it, so the route refuses every other device session. The route lists under the device's own scope, so every source answers what that
  device's own answer commands and ask routes would admit (an MCP prompt its
  own turn raised, never a local window's or the host's). A waiting
  subagent's row is listed to a device only when the harness session route
  would let that device answer it (the run its own turn started, under a
  parent it still owns), never by a window's Project binding, which a device
  scope does not have. Each new waiting ask is told to the paired phones through the
  existing sealed push path, as an approval-needed notification naming the
  thread under that phone's settings and nothing of the ask. The phone app
  lists every request and ask of this read in its Needs you, each row naming
  the ask's kind and the host's one line and opening its thread, whose own
  card answers it; it reads each item on its own, so a kind it cannot read is
  listed as a generic row on the thread the item names and hides no other
  row. Freshness rides the Machine change feed: a waiting ask starting or ending publishes `tool-approvals`, any harness question,
  the lead's own or a child's, asked or settled publishes `work-navigation` and
  `code-navigation` (a Chat lead's question is journaled on the attempt), and
  any harness approval, the
  lead's or a child's, asked or settled publishes `chat-navigation`,
  `work-navigation`, and `code-navigation`,
  a Work request's
  transitions and a Chat attempt's question are journaled, a Code request's ask,
  answer, and turn end are journaled stream events, and a Code tool ask that
  is withdrawn or abandoned — which journals nothing — publishes
  `code-navigation` itself. A subagent's or a routine run's request or state change, and a thread session's pause or resume (which holds or releases its subagents), publishes all three navigation topics, since each can move the work lists while its thread journals nothing.
- **Fleet activity.** `GET /api/fleet-activity` returns the threads that need
  the calling window's person and the threads that are running, needs you
  first, at most 64 with a `truncated` flag, each naming its mode, title,
  Project name, and `activitySource` (`journal`, `session`, or the reserved
  `screen`, which can never say needs you). It composes the pending-requests
  read, the Code requests and decisions each local window with a persisted Code
  binding could answer, the subagent waits each persisted local window bound to
  the parent's project could open, and each mode's own navigation run state,
  and adds no authority or state. A service offer marks its own thread as
  needs you; fleet activity contains neither the offer nor its answer.
  The read takes a local window or a device the host's own person paired.
  Only local reads include the extra waits from persisted local windows.
  The [desktop menu bar](#desktop-menu-bar) is its reader.
- **Active work read.** `GET /api/active-work` returns this host's work that is
  not Done, at most 200 rows, waiting first, with a `truncated` flag. It adds no
  authority, state, journal event, or forge read: each mode's threads are that
  mode's own navigation read for the caller, and one row builder
  (`activeWorkRow`) gives each the `ThreadBoardDerivation` its board card would
  have, with the checkout, pull-request and issue facts its sidebar row already
  carries. Projects are named as stored; their GitHub repository comes from a
  Projects read at most once a minute, because that read observes every
  Project's folder and remotes, and again at once when a Project is bound to
  another folder, whose repository it never borrows from the old one. Linked pull requests and issues are identities only, because a title
  on a forge is text an outsider may have written. A coordinator is derived
  without delivery evidence; a Chat thread is a row only while it runs or waits;
  a subagent is a row only under a thread already listed, In progress while queued, starting, running, or waiting on what the host ends by itself, as the orchestration service decides from its own holds, judging each run and reading each parent session once per read (room under the subagent limit or a free request slot, unless the parent session holds the run; siblings on their way, unless the parent session or a restart holds it); Waiting for a pool with no eligible model, a sibling a person must retry, and any other wait, and
  its task is named only to a local window the
  AgentRun authorization admits, the same one the Agents center applies. A Chat
  thread's subagents are listed to such a window alone. The read takes a local
  window and any paired device the overview read admits (one the person paired
  at any level, one the hub introduced), and for a device only the hub
  introduced it leaves out the Code Projects the Act item does not name, as that
  device's Projects read does. An agent grant's session is refused. A host
  answers only for itself: a client merges the answers of the hosts it reaches
  ([Workspace: Active work](design/workspace.md#active-work)), and no host or
  hub makes a row for another.
- **Turn decisions.** A Work or Code turn that cannot continue without the
  person's choice ends its reply with one closing `octant-decision` block: an
  ask (one line, at most 110 characters) and one to four options (at most 60
  characters each), exactly one recommended. Three optional fields let a card
  be answered without opening the thread: `why` (one line, at most 240
  characters, the context needed to choose), a per-option `detail` (one line,
  at most 80 characters, its consequence or tradeoff), and `urgent` (a
  boolean the agent sets only when waiting has a cost that grows soon). A
  field that is present but unusable (wrong type, empty, too long, or more
  than one line) refuses the whole block, like any other malformed part; the
  fields are absent from a block that omits them, so earlier blocks still
  read. `urgent` is the agent's own claim: it shows an "Urgent" tag and orders
  nothing, and the host never acts on it. Every Work and Code turn on every
  provider is asked for the block by one fixed instruction beside the
  follow-up one; Chat is not. The host reads it with the pure domain parser
  (`parseTurnDecision`) from the normalized reply alone — a Code turn's message
  content in journal order, a Work turn's `response` — so nothing a provider
  adapter emits outside that text can raise one, and a missing, mid-reply, or
  malformed block raises nothing. The pending-requests read lists it as a third
  kind, `decision`, under the same rule as the other two and the same per-mode
  reach (Code: the window's Code thread list; Work: an active Work Project and
  the window's Work thread list), oldest first from the turn's end. A decision
  is derived on read from the latest provider turn and the thread's rest state,
  so replay rebuilds it and nothing new is journaled: it is open only while
  that turn is the thread's latest and `completed`, and the thread is not
  archived, completed, or snoozed. A newer turn (so one per thread), a turn
  that was interrupted or failed (including one that died with the process),
  or putting the thread away closes it; a snooze that ends shows it again. Its
  answer is the thread's ordinary next turn through `start-provider-turn` or
  `start-work-thread-turn`, with the option's words as the prompt and the
  authority the composer has; there is no answer route, and an option performs
  no host action. A person may add a note (at most 2,000 characters) when
  choosing: the prompt is then the option's words, a blank line, and the note,
  and the label alone otherwise; the host reads it as it reads any next turn.
  A decision can be deferred like a pending question, through the same
  `POST /api/pending-requests/defer` and the same journaled attention
  preference; its key is a hash of the mode, thread, and asking turn, so it
  is stable across reads and a later turn's decision is not deferred.
  A decision may carry a **second opinion**, advisory only: when the person has
  chosen a model under Automatic model calls, the host asks it once per
  decision (by that same key) which option it backs, and the item gains an
  optional `review` (`pending`, `reviewed` with the model, option and one-line
  reason, `withheld`, `failed`, `not-allowed`) and `askedBy` (the provider
  account and model the asking turn ran on, read from the turn's own start
  record, absent when it records none) so the card can show both models; the
  review never answers a decision or changes its options. It is off until a
  model is chosen. A list read never waits on it: reviews are queued in the
  background, one at a time, at most 16 queued, 60 seconds each, and a
  decision that closed before its turn is skipped. The reviewer is a
  tool-less one-shot in a scratch folder and reads only the ask, why, options
  with their details and the recommended one, and the last 3,000 characters of
  the reply before the block, secrets removed; its fixed instructions carry
  nothing about the thread, and it must answer one JSON object naming one
  option label exactly and a reason of at most 100 characters, else the review
  is `failed`. A reply steered by outside content is `withheld`; a Project
  whose provider policy refuses the account sends nothing and is
  `not-allowed`. A decision in a thread marked Leave no trace, or in a Project
  kept out of memory, is never sent: it is treated as if the setting were off,
  nothing is journaled, and the card has no review. These outcomes are
  journaled as `decision-review.recorded@1` on one host aggregate (latest
  record per key, records over 30 days old drop on replay, and a record that
  cannot be decoded is skipped so it never blocks startup). An outcome is final
  for that decision and the chosen model, so a restart neither shows nor pays
  again; a changed choice of model ignores the old record and asks again. A
  failure to journal or to record usage after a paid call keeps the outcome in
  memory for the host's lifetime rather than asking again. An account that is
  off, not ready, at its limit or removed, and a timed-out or unreached call,
  are not journaled: the card shows no review and the decision asks again on a
  later read after a five-minute cooldown, never on another account. Each call
  that was sent is a `decision-review` usage row under the asking thread: a
  withheld reply's usage included, and a timed-out, interrupted or failed call
  as an unreported row, since it may have been billed. An account that could
  not be contacted records none. On the board an open decision files the thread under Waiting
  with `decision-pending` (after recovering and a live request's
  `awaiting-input`, before an interrupted turn); Done still requires the
  delivery target to be satisfied, and a decision blocks neither completing nor
  snoozing.
- **Fail-closed refusals name a recovery.** A refusal that fails closed on
  authority must name a recovery a person can perform: a user action, a
  restart, or elapsed time. A posture none of those can clear is not an
  acceptable resting state. Recovery is a deliberate act by the machine's
  owner, never a widening of the automatic admission rule, and the refusal
  says what clears it where the person is, not only in a log. "Sign in with
  the account command in Settings." is the shape.
- **Which clock an expiry runs on.** A grant or prompt that lives only in the
  server process expires on the process authority clock
  (`ProcessAuthorityClock`): wall time read once when the process starts,
  then advanced only by elapsed time since boot. A wall clock set back cannot
  extend one, and a sleep counts against it. A restart drops every such grant
  and starts a fresh epoch, so no stored clock value can block startup. On it
  today: Code operation approvals, window and launch sessions, managed-root
  grants, simulator input grants, computer-use approval offers (an app grant
  itself has no clock and lasts the thread), Claude's pre-tool grants,
  credential command
  requests, Browser upload and download permissions (which are not restored
  after a restart), Browser session grants and Browser credential use, and
  server preview tunnels. A deadline that
  crosses to the desktop app crosses as time remaining, restated in the
  desktop's wall time, and the desktop's own wall deadline stays its local
  check; the server never compares one clock's deadline with the other's. A grant that is stored and
  must outlive a restart cannot use a process epoch and stays on wall time,
  stated in UTC: a paired device's registration expiry, and any stored
  `expiresAt` a later process reads back. Such a grant stays revocable by the
  person at any time, which is what bounds it when the clock is wrong.
  Browser tool approvals (a site, an upload, a download, a script, a sign-in
  request), extension tool approvals, routine proposals and image generation
  offers wait until they are answered or withdrawn and expire on no clock;
  only the request time they state is read from the authority clock.
  _Why elapsed time is trusted._ On Linux `os.uptime()` reads `/proc/uptime`
  (`CLOCK_BOOTTIME`): it counts suspend and ignores clock changes. On macOS
  both libuv (`uv_uptime` in `src/unix/darwin.c`, used by Electron's Node)
  and Bun (`getSystemUptime` in `src/darwin_c.zig`, read at Bun 1.2) compute
  `time(NULL)` minus the `kern.boottime`
  sysctl. That counts sleep, since the calendar advances across sleep while
  the boot time does not, and it ignores a clock change, because XNU's
  `clock_set_calendar_microtime` (`osfmk/kern/clock.c`) shifts the boot time
  by the same delta, forward or backward, whenever the calendar is set. It
  differs from the code's assumption in two small ways: it has whole-second
  resolution, so an expiry lands up to a second late or early, and a read
  that races a clock change can see one value off by that change for one
  read, because the boot time and the calendar are two separate reads. A
  high-water mark in `ProcessAuthorityClock` would close the second; it is
  not built.
- **Escape probes run where the sandbox ships.** The macOS CI job runs the
  darwin-gated Seatbelt suites against the real `sandbox-exec`: the
  confinement profile's write, Keychain, home and egress denials; a confined
  child that starts its own session; a wrapped runtime's network; the secret
  guard; a credential command; and an outside provider driver's escape tests.
  The Linux client-trust job installs Bubblewrap and proves a provider
  runtime's capsule cannot read the person's credentials beside its Project
  or inside a home opened as one. The packaged Work confinement gate (App
  Sandbox, its XPC broker and a security-scoped folder) runs as
  `bun run smoke:packaged-work-confinement` in its own macOS workflow, on the
  hosted macOS runner on every push that touches the gate, its workflow or its
  three scripts, and by hand on any arm64 Mac that already allows UI
  scripting. Layer details are in the
  escape suite's `README.md` beside its fixtures.
- **Sandbox.** Git, terminals, test runners, extension executables, and every
  provider `--version` read launch through one shared confinement port
  (`ProcessConfinementPort`), and so do provider runtimes except where the
  confinement matrix below says a runtime is unwrapped. Version reads preserve
  the configured program's invocation path, including a launcher's name and
  sibling-asset lookup, while retaining their existing install-tree read roots,
  private scratch home, and network denial. A version read may exec and fork,
  because launchers start the real program, and the child inherits the
  profile; a computed read root that is the home folder or one of its
  ancestors is dropped. A script's interpreter reads its own install tree,
  two levels above where its link leads (a uv tool's virtualenv `python3`
  is a link into uv's managed Python, whose standard library sits there),
  for a version read and an ACP agent's launch alike. On Linux, an executable symlink
  already exposed by its nearest bind mount needs no redundant bind over the
  link; its canonical target remains granted separately. On macOS that is
  `sandbox-exec` with deny-default Seatbelt profiles; on Linux it is Bubblewrap
  (`bwrap`) with private `/tmp`, bound roots, and no unconfined fallback.
  A Plan launch's temporary directory is its own, removed when it exits or is
  refused, never the shared temp root, and a temp root inside the checkout is
  refused. A terminal launch may read metadata, never data, on each exact
  ancestor of its own shell-state directory, so other threads' histories stay
  unreadable. A macOS launch whose egress is `allow` may reach the system
  trust daemon and the system keychain roots so TLS verifies; user keychains
  and offline launches stay denied.
  The child runs `--unshare-all`, regains the network only when egress
  resolves to `allow`, dies with its parent, and gets a new session except for
  interactive terminals. Its own PID namespace ends with the capsule, so a
  descendant that called `setsid()` still ends when a terminal or a
  `repo-tooling` language server stops. Seatbelt has no PID namespace: on
  macOS the profile of a language server and a debug adapter refuses
  `setsid()`; a terminal allows it so `tmux` and `script` work, and such a
  child outlives the terminal but keeps its confinement. Closing a terminal
  also ends every process on its controlling terminal; a `posix_spawn` child with its own session remains a
  residual. The rule, its measurement, and its reason are under
  [Repository tooling](design/language-services.md#repository-tooling). Every confined launch passes `--cap-drop ALL`, so the
  capsule's effective capability set is empty whether or not the server runs
  as root. Bubblewrap started by uid 0 otherwise keeps every capability:
  measured on bwrap 0.9.0, a root capsule remounted a read-only bind writable
  and wrote the host file through it, and unmounted a deny overlay to read
  what it hid, so read-only binds of `/etc` and `/usr` bounded nothing.
  Unprivileged Bubblewrap already drops them. A root host's confined command
  therefore cannot write what only root's privileges would allow, such as
  another user's file in the bound root. `--cap-drop` arrived in bubblewrap
  0.2.0; an older one exits on the unknown option before starting the
  command, so the launch fails closed rather than running with capabilities.
  Dropping capabilities does not stop uid 0 writing sysctls by their owner
  bits, and Bubblewrap's own `/proc/sys` cover never applies, so the capsule
  binds `/proc/sys` read-only: measured on bwrap 0.9.0, a root capsule without
  capabilities still wrote `kernel.core_pattern`, which runs a program as host
  root on the next crash. A capsule cannot regain capabilities through a
  nested user namespace: its inherited mounts stay locked, and mapping the
  host's uid 0 needs a capability it no longer has.
  Full access's deny-only host-root bind keeps the host's own authority and
  does not drop them. It shares the host's process namespace, so its
  extension and host-auth denials hold only while the runtime sits in a user
  namespace of its own, which is how Bubblewrap runs for an ordinary user:
  reading another process's `/proc/<pid>/root` needs `CAP_SYS_PTRACE` over
  that process's user namespace, and the capsule never holds it over the
  host's, so the same uid is not enough. Measured on bwrap 0.9.0 as an
  ordinary user, the runtime was refused the `/proc/<pid>/root` and
  `/proc/<pid>/cwd` of both its Bubblewrap parent and another of that user's
  processes. On a root host the denials are therefore not a boundary:
  Bubblewrap started by uid 0 makes no user namespace, so the runtime is host
  root in the host's namespaces and can read a denied file through another
  process's `/proc/<pid>/root`. Measured on bwrap 0.9.0, that worked with no
  capabilities at all, and dropping `CAP_SYS_ADMIN` stopped only `umount`.
  A setuid-root Bubblewrap makes no user namespace for an ordinary user
  either; measured on bwrap 0.9.0 installed setuid, the runtime read the
  denied file through both processes. Octant therefore refuses a setuid
  Bubblewrap for this bind: before the launch the server reads the setuid
  bit and owner from the `bwrap` file the kernel would run
  (`bubblewrapPrivilege`), and a setuid one, whatever its owner, refuses
  Full access as `incompatible` with a sentence telling the person to enable
  unprivileged user namespaces and install a Bubblewrap that is not setuid,
  or to choose a narrower permission. A Full-access launch that is not
  wrapped is unaffected, since it has no denials to keep. Hiding host
  processes would take away what Full access grants. The restricted capsule
  does not depend on the user namespace for this and is not refused for a
  setuid Bubblewrap: `--unshare-all` gives it a PID namespace and its own
  `/proc`, so the only `/proc/<pid>/root` it can open is one of its own
  processes, under the same covers. Measured on bwrap 0.9.0 installed setuid
  with no user namespace, a covered file read empty through every visible
  `/proc/<pid>/root` and a same-user host process was not visible. The Plan
  forwarder's nested capsule starts its own Bubblewrap unprivileged
  (Bubblewrap sets `no_new_privs` and mounts the bound program `nosuid`) with
  `--unshare-user`, so it gets a user namespace or fails closed; host-local
  desktops use the restricted capsule.
  The capsule binds `/etc` and `/sys` read-only because
  workloads read them: resolver and `nsswitch` files, TLS roots, `passwd`,
  the dynamic linker cache, `alternatives` links, and login shell startup
  files from `/etc`; cgroup limits and CPU topology from `/sys`, which
  runtimes use to size themselves. A root capsule could still read
  credentials under `/etc` through their owner bits, so `/etc/shadow`,
  `/etc/gshadow`, their `-` backups, `/etc/security/opasswd`,
  `/etc/ssl/private`, and `/etc/ssh/ssh_host_*_key` are covered like read
  denials when they exist, a symlinked one at its target. `/sys` still shows the host's interface names;
  narrowing it to the cgroup and CPU trees needs measurement against real
  runtimes first. The synthetic root is read-only, denied folders are
  covered by empty read-only tmpfs mounts and denied files by an empty
  read-only file, and a launch carrying Seatbelt `extraRules` is refused as
  `incompatible`. A deny path that passes through a link inside bound content
  is covered at its target, both where the capsule reaches by following the
  link inside the capsule and at the file the host resolves it to, under
  every name a bind gives that target, and skipped when no bind exposes it:
  Bubblewrap follows an absolute link at a mount point from outside the new
  root, and measured on bwrap 0.9.0 a linked deny path refused the whole
  launch. Bound roots keep the path the launch names, so a file under a root
  named through a link is still denied under that name. A link to a missing
  path is denied where a writable bind would hold its target, like any
  missing deny path, so the capsule cannot write the file through the link;
  elsewhere the capsule cannot create the target, and the link is skipped.
  The empty file lives under the host temp directory, where a cleaner such as
  systemd-tmpfiles may remove it, so each launch checks it and makes another
  when it is gone or when anyone but the server could change it; a launch
  that cannot cover a denied file is refused.
  Plan and Chat also load a seccomp filter that denies process-creating
  fork/clone (while allowing `clone` with `CLONE_THREAD` for pthreads) and
  `execveat` after start, because Bubblewrap cannot block the first `execve`,
  except a launch whose Chat and Plan capsule admits processes, which keeps
  the read-only binds and leaves the filter off
  ([Plan and Chat tool parity](#security-and-authority)).
  A launch that needs that filter fails closed as `incompatible` on a CPU
  other than x64 or arm64 or without an executable `/bin/sh`.
  Sensitive system roots remain denied even where runtime compatibility
  requires a broad file-read rule; each launch's exact roots are re-allowed
  after those denials. On macOS every launch, in both egress modes, can read
  the public TLS files under the `/private` denial: `openssl.cnf`,
  `x509v3.cnf`, `cert.pem`, and `certs/` in `/private/etc/ssl`. Without them,
  LibreSSL in `/usr/bin/curl` and `/usr/bin/openssl` exits before opening a
  socket. The directory itself is not granted, so OpenSSL's default key
  directory `/etc/ssl/private` stays denied. An offline launch still fails
  at the socket. Path checks alone are never the boundary. Confined
  reads open a handle and verify identity against what containment resolved.
  Missing the platform-selected backend (`sandbox-exec` on macOS, `bwrap` on
  Linux) fails closed. A provider runtime that makes its own API call resolves
  provider-endpoints-only on every posture below Full access, Plan included, a
  scoped exception to the deny-default network rule:
  the process producing a plan still has to ask the model for it, while the
  tools that thread reaches keep `none`. Seatbelt and Bubblewrap cannot express
  a host allowlist, so on macOS the runtime runs on `proxied` under the
  [provider runtime network](#provider-runtime-network): its OS rules reach
  only its own listener, which allows the provider's endpoints, the Project's
  rules, and the person's safe networks, while Network limits are on (they
  ship off). On Linux, while the limits are off, and wherever the host
  does not route runtimes, `provider-endpoints-only` still materializes as plain OS
  network `allow` (`materializeOsNetworkEgress`). Native-harness commands run
  on `proxied` under the [harness tool egress rules](#harness-tool-egress-rules)
  (`materializeHarnessToolNetwork`). The persisted value keeps its name for
  journal compatibility.
  A provider runtime launch is wrapped when the process carries exactly one
  thread's authority. The state below, which `providerProcessConfinement.test.ts`
  pins against this table, is the accepted one today: Claude keeps its own sandbox
  outside Plan, and closing that gap is not an open goal. Octant says so rather than promising a boundary it
  does not draw. Full access gets no wrapper at all: every
  runtime and every command it runs launches as the program itself, with no
  profile, no Bubblewrap bind, and no credential-file or extension denials
  (maintainer decision, 2026-10-31: "softer guard — full access is full
  access"). Programs that apply a sandbox of their own, such as `swift package`
  and headless Chromium, therefore run without extra flags. The table and the
  per-runtime notes after it describe the build as it ships; below Full access
  they change per provider as the next rule says.

  **Providers run in their own sandbox** (maintainer decision, 2026-11-15;
  built for Claude Code, Codex and ACP agents, designed and not built for the others). Octant's sandbox becomes the opt-in and the fallback:
  - **Outside Strict the provider holds the level** (maintainer decision,
    2026-11-21). A Work or Code launch outside Strict and outside Plan, with
    no sandbox kept at Full access, no chosen sandbox policy, and not a
    readiness check, starts with no Octant sandbox at every level, as it does
    on Windows: the provider's own sandbox and permission modes enforce the
    thread's level, and Octant's approval gate answers what they ask. Chat
    and Plan keep Octant's sandbox, which there enforces the mode itself, and
    Strict changes nothing. One shared rule decides it for every driver
    (`providerHoldsLevelWithoutSandbox`). Built for Codex (its own
    workspace-write sandbox and approval policy, below), Claude Code (its own
    permission modes and Octant's gate, below) and ACP agents (their own
    modes asking Octant before each side effect; an agent whose shell never
    asks keeps Octant's sandbox).
  - **The provider's own sandbox by default.** Below Full access, every
    provider that has a sandbox of its own runs in it, as it does on its own.
    Octant configures that sandbox, Claude Code excepted (below), rather
    than wrapping it in Octant's Seatbelt or Bubblewrap profile: its writable roots are the Project's
    folders, its network follows Network limits
    ([provider runtime network](#provider-runtime-network)), and Octant's
    protected paths ([secret guard](#secret-guard)) become its deny rules
    wherever the provider supports them.
  - **Native escalation is an Octant approval.** When the provider asks to
    run one command outside its sandbox, the ask reaches the person as an
    Octant approval at Guarded and Accept edits and Reviewed's reviewer at
    Reviewed. Approved runs that one command; denied or unanswered stays
    refused, and nothing is remembered for a later command.
  - **Strict: Octant's sandbox as an opt-in.** Strict is set in the same
    places as the [opt-in sandbox at Full access](#security-and-authority):
    per thread, as a Project's default, and as the default in Settings, a
    thread's request taking its Project's choice, else Settings', else off.
    It runs the provider inside Octant's profile instead of its own sandbox
    (for Codex, the profile the table below shows). Strict keeps provider
    sign-ins, `~/.ssh` and cloud keys unreadable. A provider inside
    Octant's profile has no native escalation, so a command that needs to
    leave fails; Claude Code keeps its own request to leave its sandbox,
    asked every time (below). The setting is built: a thread's choice
    (`CodeThread.strict`, `WorkThread.strict`, changed with the mode), a
    Project's default (`defaultStrict`, changed with the Project's default
    mode) and the Code and Work defaults in Settings (`defaultStrict`; a
    Chat thread, which has neither, is Strict when either Settings default
    is), each shown with the trade-off it makes. The host reads it at each
    launch and each call through one resolver (`createStrictResolver`),
    never stamping it on the thread, so a thread that never chose follows
    its Project and Settings as they are now; a launch that does not carry
    the resolved value is Strict. A device the host's own person paired
    turns it on or off as a local window does; a hub-introduced device and
    an agent grant may turn it on, never off. Built for Codex (the
    provider's own sandbox outside Strict, per runtime, below) and for Claude
    Code (outside Strict Claude's own sandbox runs as the person's settings
    configure it). Outside Strict OpenCode, Pi and every ACP agent run in
    Work and Code below Full access with no Octant sandbox, on their own
    approvals (`providerHoldsLevelWithoutSandbox`); under Strict they run in
    the sandbox the table below shows. Not built yet: Octant configuring the
    native sandbox of a provider other than Codex.
  - **Octant's sandbox stays the default** for providers with no sandbox of
    their own: OpenCode, Mistral Vibe and Pi. That default holds only in
    Chat, Plan and under Strict: in Work and Code outside Strict their own
    approvals hold the level with no Octant sandbox (maintainer decision,
    2026-11-21; Mistral Vibe as an ACP agent; below).
  - **Per provider.** Codex runs its native workspace-write sandbox and its
    own escalation; macOS refuses a Seatbelt profile inside another, so the
    native sandbox replaces Octant's profile rather than running in it.
    Claude Code is the exception to Octant configuring the native sandbox:
    Octant leaves Claude's sandbox alone. It runs exactly as the person's own
    Claude Code settings configure it, as in Claude Code on its own, and
    Octant passes it no sandbox settings at all: no writable roots, no
    network, no read or deny rules, and no change to when sandboxed commands
    run unasked. Claude's own request to run a command outside its sandbox
    becomes the Octant approval above. Plan keeps its read-only confinement.
    Under Strict, Octant cannot wrap Claude's sandbox in its own profile,
    since macOS refuses nested Seatbelt, so Strict for Claude Code is
    today's configuration of Claude's own sandbox: reads and writes held to
    the Project's folders, network per Network limits, and
    `autoAllowBashIfSandboxed: false`, and Claude's own request to run one
    command outside it still asks every time, as today (maintainer decision,
    2026-11-16). Built for Claude Code (`claudeOctantConfiguresSandbox`):
    outside Strict a Work or Code launch outside Plan carries no `sandbox`
    option: one that reads the person's own Claude settings runs as those
    settings decide, and one that reads none runs with no sandbox on Claude's
    own permission mode and Octant's gate, which keeps every per-call rule
    (protected paths, folders the session holds, the asks for a command, a
    publish or a level change) (maintainer decision, 2026-11-21). Chat, Plan
    and a legacy chosen sandbox policy in a launch that reads none of the
    person's settings keep Octant's configuration, and a Full access thread
    that kept its sandbox keeps Octant's configuration. Gemini CLI and Qwen Code use their
    native sandboxes. Copilot CLI and Cursor follow once their ACP releases
    are checked for a sandbox Octant can configure, and Grok Build once it is
    known why its launch sets `GROK_SANDBOX=off`; until then each keeps
    Octant's profile. A provider's own sandbox replaces Octant's profile
    only where it can keep other providers' sign-ins unreadable, since one
    provider never reads another's stored sign-in, Strict or not. Checked, and
    kept on Octant's profile below Full access for that reason or the ones
    [Provider runtimes](design/provider-runtimes.md#own-sandboxes-checked-and-not-switched)
    records: Gemini CLI, Qwen Code, Copilot CLI, Cursor and Grok Build.
  - **Unchanged.** Server-side approval authority and journaling; Plan's
    read-only enforcement and no shell in Chat; the paired-device and
    routine rules; signing a provider in as the account chosen for it in
    Octant, never with a key the host's environment holds for it;
    marking and showing outside content; and Full access, which keeps no
    sandbox unless the thread keeps one. The rest of what Octant adds
    moves into Strict under
    [Octant adds no restrictions of its own unless Strict is on](#security-and-authority).
  - **Not built, and not part of this rule:** a host-side command executor
    that runs a provider's commands for it, and restarting a session at wider
    authority.

  Rationale: a provider's own sandbox carries its native escalation, so a
  command that needs to leave asks the person instead of failing at Octant's
  wall (Codex cannot raise that ask under an external sandbox, as the Codex
  notes below record), and the provider then behaves as its own
  documentation says; Claude Code is left wholly to the person's own Claude
  Code settings for the same reason. Octant's profile cannot hold a native sandbox inside
  it on macOS, which refuses nested Seatbelt, so keeping the wall means
  giving the native sandbox up. The accepted trade-off: below Full access a
  provider's native sandbox may allow reads outside the Project, the
  person's other credentials included, as the provider on its own does; a
  person who wants those reads closed turns Strict on. Another provider's
  sign-in is never among them: a native sandbox that cannot refuse those
  keeps Octant's profile.

  | Runtime (module)                                                          | Plan                                                                        | Approval-gated, auto-accept-edits                                                                                                  | OS egress below Full access                          | Plan's read-only enforced by                                                                                                                                                                                                               |
  | ------------------------------------------------------------------------- | --------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
  | ACP, OpenCode, Pi (`acpProcess.ts`, `openCodeProcess.ts`, `piProcess.ts`) | Wrapped                                                                     | Wrapped under Strict; Work and Code outside Strict unwrapped on the provider's own approvals                                       | `proxied` on macOS; `allow` on Linux; none unwrapped | Octant sandbox: no root write, no exec or fork                                                                                                                                                                                             |
  | Claude Agent SDK (`claudeProcess.ts`)                                     | Wrapped; Chat children run here                                             | Unwrapped; under Strict the runtime's own sandbox, project root only; outside Strict no Octant-configured sandbox in Work and Code | `allow` on Plan; commands `proxied` on macOS         | Octant sandbox: project and checkout read-only; write only `sessions/` and this session's own transcript and folder; on macOS exec only zsh and listed read-only tools, which get no network and write only the launch temporary directory |
  | Codex app-server (`codexProcess.ts`)                                      | Wrapped                                                                     | Wrapped under Strict; outside Strict unwrapped in Codex's own workspace-write sandbox                                              | `proxied` on macOS; `allow` on Linux                 | Octant sandbox: root read-only; writes only the account home (not its configuration) and a private temporary directory; Codex's own sandbox set to external                                                                                |
  | Oh My Pi (`ohMyPiProcess.ts`), readiness probe only                       | Account-read wrapper                                                        | Account-read wrapper                                                                                                               | No network                                           | No turn runs; only its isolated account and private temporary state are available                                                                                                                                                          |
  | Codex on a server Project's server (`codexServerProcess.ts`)              | Codex's own read-only sandbox on the server; Strict refuses it              | Codex's own workspace-write sandbox on the server; Strict refuses it                                                               | The server's own network; nothing of this host's     | Spawns nothing on this host; Octant claims no sandbox on the server                                                                                                                                                                        |
  | Claude Code on a server Project's server (`claudeServerProcess.ts`)       | Claude Code's own plan mode on the server, with no shell; Strict refuses it | Claude Code's own permission modes and sandbox settings on the server; Strict refuses it                                           | The server's own network; nothing of this host's     | Spawns nothing on this host; Octant claims no sandbox on the server                                                                                                                                                                        |

  Wherever a row names the root or the checkout, a Project's extra folders
  get the same rule ([Projects with several folders](#projects-with-several-folders)).

  The columns are today's postures. On the
  [guardrail levels](#security-and-authority): Guarded and Reviewed run
  the Plan and approval-gated columns unchanged, because a reviewer
  changes who answers, not the sandbox. At Full access no runtime keeps its
  own sandbox: Claude Code runs `bypassPermissions` and Codex
  `danger-full-access` (built), and OpenCode, ACP agents, Pi, and the Octant
  Harness run without Octant's OS sandbox, unwrapped (built), unless the
  thread keeps the sandbox ([Opt-in sandbox at Full access](#security-and-authority)). Nothing nests,
  so a program that applies a Seatbelt profile of its own works. Plan's read-only enforcement is the same at every level.

  A Work thread launches exactly as a Code thread at the same level would
  ([Modes](#modes-chat-work-and-code)); the launch builders read the mode only
  to tell Chat apart, and each runtime's process tests pin that by comparing
  a Work launch with a Code launch at every level. Per runtime:

  - **ACP, OpenCode, Pi:** wrapped at Guarded and Reviewed, with
    process exec and fork allowed and writes held to the Project root, so the
    shell runs confined; unwrapped at Full access, with no sandbox, except
    Pi, OpenCode and an ACP agent for a thread that keeps the sandbox, which takes the Accept edits wall. Egress at Guarded and Reviewed is
    the provider's endpoints, the Project's egress rules, and the person's
    safe networks rather than a blanket `allow` (built on macOS, behind the
    Network limits switch, which ships off;
    [provider runtime network](#provider-runtime-network)).
  - **ACP agents, OpenCode and Pi outside Strict** (maintainer decision, 2026-11-21;
    built): a Work or Code launch below Full access starts unwrapped, as on
    Windows, and the provider's own approvals hold the thread's level
    (`providerHoldsLevelWithoutSandbox` in the domain's `guardrailPolicy.ts`):
    an ACP agent asks through its `session/request_permission` (one whose
    shell never asks keeps the sandbox, an untrusted added agent starts
    under Strict, and a session whose person turned the agent's own setup
    off keeps the sandbox wherever its profile holds setup back, since the
    sandbox's deny rules are that hold-back: unwrapped, Kimi Code started a
    trusted Project's `.mcp.json` server with no approval asked; Windows,
    with no sandbox to hold it back, refuses that launch instead, as
    [Windows launches](design/provider-runtimes.md#windows-launches) says);
    OpenCode's permission rules ask Octant, as the level says, before an edit, shell command
    or outside folder below Full access, and Pi's approval bridge asks
    before every `bash`, `edit` and `write` call. Such a launch takes no egress
    proxy and no registered-server folder, as Full access does. Chat, Plan,
    Strict, a kept sandbox, a chosen sandbox policy and readiness checks stay
    wrapped as above. Cost: the process may read anything the person can.
    OpenCode's rules still refuse other providers' sign-ins for its own
    tools; Pi's `read`, `grep`, `find` and `ls`, which ask nothing inside the
    launch's folders, ask before any path outside them, links resolved, so
    another provider's sign-in is never read unasked ([detail](design/provider-runtimes.md#opencode-and-pi-without-octants-sandbox)).
  - **Claude Agent SDK:** unwrapped as in Code's approval-gated posture; under
    Strict, in Chat, and for a chosen sandbox policy the runtime's own sandbox
    holds commands to the Project root, and outside Strict a Work or Code
    thread runs with none Octant configures; either way its permission
    prompts carry each command to the person at Guarded.
  - **Codex app-server:** outside Strict, unwrapped at Guarded and Reviewed in
    Codex's own workspace-write sandbox (below); under Strict, for a chosen
    sandbox policy, and in Plan and Chat at every Strict value, wrapped as in
    Code, with the lease keyed by
    root, mode, posture and Strict (below); a wrapped shell runs inside
    Octant's profile, so `~/.ssh` is reachable only through the person's SSH
    agent or a server registered with Octant Shield. At Full access unwrapped.
  - **Octant Harness:** gives the Work thread the shell port a Code harness
    thread has, under the same harness authority, which still asks before
    every command whatever a window's session grant says.

  Codex is wrapped because each app-server lease carries one thread's
  authority: `providerRuntimeRegistry` keys a Codex lease by the thread's root,
  mode, and posture, as an OpenCode connection is, and the driver leases the
  process when a connection's first session names its posture. A second
  session on that connection must name the same posture. Account and model
  reads use a catalog lease bound to an empty private directory. Leases on one
  root and posture are shared, an idle lease closes after 30 seconds, and an
  instance keeps at most three idle leases. Measured with codex-cli 0.164.0 on
  macOS 27.0.1: a lease (npm launcher plus app-server) holds about 100 MB
  resident and starts under the profile in 130 to 260 ms. macOS refuses a
  Seatbelt profile inside another (`sandbox_apply: Operation not permitted`),
  so Codex's own sandbox cannot run inside Octant's. Each turn tells Codex the
  sandbox is external (`externalSandbox`, network `restricted`). Under an
  external sandbox `on-request` runs every command Codex does not flag as
  dangerous without asking, so Auto runs `on-request` with Codex's reviewer,
  as Codex's own Auto does, and its commands run unasked inside Octant's
  wall; Ask first and Accept edits run `untrusted` and keep asking. Codex
  cannot ask to leave Octant's wall under an external sandbox, so a command
  that needs to fails there (not built yet: carrying that ask; see
  [Provider runtimes: Codex](design/provider-runtimes.md#codex)). Under
  [Providers run in their own sandbox](#security-and-authority) (built for
  Codex) a Work or Code thread outside Strict, with no chosen sandbox policy,
  leaves Octant's profile below Full access for Codex's native workspace-write
  sandbox (`codexRunsNativeSandbox`, on the shared
  `providerHoldsLevelWithoutSandbox`), whose escalation
  carries that ask: the process runs unwrapped, each turn sends
  `sandboxPolicy: { type: "workspaceWrite" }` with the Project's folders as
  `writableRoots` and `networkAccess` true unless the launch took the egress
  proxy (Network limits on), which the runtime's own traffic keeps, and an
  approved command is answered `accept` for one call, or `acceptForSession`
  when the person keeps the approval for the session (maintainer decision,
  2026-11-25; never for a reviewer's answer, an ask outside the Project's
  folders, or under Strict). The thread starts
  `workspace-write`, with the approval policies above except Accept edits,
  which runs `on-request` in Codex's own sandbox (maintainer decision,
  2026-11-21): Codex decides when to ask, as in its own CLI, and its sandbox
  refuses what leaves the Project's folders. Under Octant's external sandbox
  Accept edits keeps `untrusted`, since `on-request` there would run every
  command unasked. That lease is keyed on
  Strict as well as root, mode and posture, so it never serves a Strict
  session. Plan and Chat stay in Octant's read-only profile at every Strict
  value, and Strict keeps Octant's profile as described here. From Codex
  0.169.0, outside Windows, that sandbox runs as a named Codex permissions
  profile carrying other providers' sign-ins as Codex deny rules, since the
  built-in workspace-write policy has no deny field
  ([Provider runtimes: Codex](design/provider-runtimes.md#codex)). Inside Octant's profile approving a
  command no longer lifts any sandbox: it runs inside Octant's profile. Under that
  profile a Codex command cannot read `HOME` outside the root and the account
  home, and cannot write the account home's configuration, `.env`, rules,
  skills, hooks, plugins, prompts, or instructions. The runtime's own reach is
  shared with its commands, so a command can still read the account's
  sign-in, as it could before, and reaches the network on the same `allow`.
  On macOS the profile also opens the preferences daemon, its shared memory,
  and `com.apple.SecurityServer`, which Codex's managed-configuration read and
  TLS client need (`CODEX_SEATBELT_SERVICE_RULES`). Linux uses the same
  mapping under Bubblewrap and is not yet measured.
  Claude's unwrapped postures rest on the runtime's own sandbox because its
  sign-in and tools need reach that a deny-default profile would have to
  re-grant. A command may leave that sandbox as Claude Code lets it
  (`allowUnsandboxedCommands` with `dangerouslyDisableSandbox` on `Bash`),
  only after it asks at Guarded and Accept edits or passes the reviewer at
  Reviewed, and never in Plan (maintainer decision, 2026-11-14;
  [detail](design/provider-runtimes.md#full-built-in-tool-set)). Today Octant
  sets that sandbox's folders and network and keeps sandboxed commands
  asking; under [Providers run in their own sandbox](#security-and-authority)
  (designed, not built) it passes Claude's sandbox no settings at all, and
  keeps today's configuration only under Strict.
  At Full access a Codex command reaches the whole disk,
  and the launch environment is the same in every posture. Octant
  therefore gives the Codex runtime no reusable cloud credential the person
  did not configure for that account. The environment
  Octant launches it with carries no AWS profile, shared-config location, or
  IAM key (Codex still loads the account home's own `.env`, which is that
  account's configuration), and an Amazon Bedrock sign-in is traced in
  Codex's own order (`auth_source` in codex-rs
  `model-provider/src/amazon_bedrock/auth.rs`, rust-v0.162.1): the provider's
  `auth` command, `aws.credential_export`, `aws.profile`, a key or access
  keys stored in the account's Codex home, `AWS_BEARER_TOKEN_BEDROCK`, then
  the AWS SDK default chain. A credential export, a profile, and the default
  chain are refused: each reads the AWS shared config or hands the runtime
  general-purpose AWS keys, whether or not a profile variable names them.
  The probe reports `incompatible` with the reason and the recovery (a
  Bedrock API key), and acquiring a session fails the same way, so a caller
  that did not probe cannot start a thread on it either. A token command, a
  sign-in stored in the account's Codex home, and the bearer token are the
  person's configuration for that account and are admitted. Codex reports
  the stored sign-in only as `usesCodexManagedCredentials`, and Octant never
  reads Codex's credential store, so stored access keys count as that
  account's own sign-in just as a stored Bedrock key does. An AWS profile
  was the documented Bedrock route until 2026-10-26; nothing kept its files
  from the commands. The wrapped postures now deny `~/.aws`, but Full access
  does not, so the refusal stands unless the person opts in with "Use my AWS
  profile" (maintainer request, 2026-11-12; not built yet).
  `providerProcessConfinement.test.ts` refuses a new module that launches
  without the shared builder unless it is named here. The ACP/OpenCode/Pi row has one
  carve-out from "no exec or fork". On macOS, an OpenCode 2 Chat, Plan or Work
  launch may fork and may exec exactly `/usr/bin/false`, which is its Git
  stand-in (described below). On Linux, where one exec cannot be granted
  alone, an OpenCode 2 Chat or Plan launch may start processes inside its
  read-only capsule, with the same stand-in first on its `PATH`
  ([Plan and Chat tool parity](#security-and-authority)). Oh My Pi's probe is a held gap, not
  an exception. Octant-owned tools those threads reach stay confined either
  way. A runtime's own built-in tools run under the sandbox its row names:
  Codex's shell under Octant's, Claude's Bash on the postures that write under
  Claude's own.
  A runtime's own built-in web search or page fetch appends
  `thread.external-content-ingested@1` where its adapter can observe it
  ([Persistence](#persistence), Provider runtimes' own web tools, lists which
  calls are observable), but the gate that mark applies to Octant's computer-use,
  MCP, and native-harness calls does not cover a tool the runtime executes
  itself. That boundary is accepted: the mark gates Octant's own tools only,
  and Claude's and Codex's built-in tools run under their row's sandbox and
  the runtime's approvals.
  A Claude launch sets no `CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC`
  umbrella: blanket-blocking every non-essential channel of the runtime's
  was stricter than Octant needs, so each channel that matters is kept off
  by its own switch on every launch, the version read included
  (`ISOLATED_CLAUDE_LAUNCH_GUARDS`; maintainer decision, 2026-10-20): usage
  metrics (`DISABLE_TELEMETRY`), error reports (`DISABLE_ERROR_REPORTING`),
  the runtime's self-update (`DISABLE_AUTOUPDATER`), `/bug` and `/feedback`,
  which upload the conversation (`DISABLE_BUG_COMMAND`,
  `DISABLE_FEEDBACK_COMMAND`; the second is not in the public reference, but
  both installed binaries carry it beside the first), the session-quality
  survey (`CLAUDE_CODE_DISABLE_FEEDBACK_SURVEY`), auto-memory, the SDK's
  built-in agents (lifted whenever the person's own subagents are on, the
  default, since they are Claude Code's own general-purpose and Explore
  subagents), and marketplace auto-install. The provider's own memory
  alone has a setting per key provider account, on by default, that the
  person turns off (maintainer decision, 2026-11-14; built for Work and Code
  launches outside Plan, [Modes](#modes-chat-work-and-code)): such a launch goes
  without `CLAUDE_CODE_DISABLE_AUTO_MEMORY` alone, which the bundled runtime
  (Agent SDK 0.3.211) reads on no other path; its memory then lives under the
  account's configuration directory, in `projects/<session folder>/memory/`.
  The version read keeps the guard. A Plan or Chat launch goes without it on
  the same setting, its memory read-only
  ([Plan and Chat tool parity](#security-and-authority)).
  Under Strict telemetry and self-update stay off; outside it they follow the
  person's provider switches (below). The runtime's release-note,
  PR-badge, and availability checks are therefore its own traffic to
  Anthropic under the person's account; they carry no Project content.
  Feature-flag fetching stays off: Anthropic's environment-variable reference
  says `DISABLE_TELEMETRY` also disables it, so the runtime evaluates its
  flags from the defaults it ships with. The one exception is a thread whose
  person chose Claude artifacts, below: its launches go without
  `DISABLE_TELEMETRY` and so send the runtime's usage telemetry. A channel with no switch of its own is closed by the
  launch shape instead: `/share`, like any slash command, runs only when the
  person sends it from a composer, as in the runtime's own terminal, under
  the level's tool rules (the model cannot invoke one, and Octant itself
  sends none but `/compact`); a plugin's background `command`
  runs only where the person's own setup loads it: with that setup off the
  query is opened with no setting sources, plugins, skills, agents, or MCP
  servers, so no plugin is loaded (with it on, under
  [Key providers run as themselves](#providers), the account's home settings
  load with the plugins the person installed and enabled, which run as they
  would outside Octant; Chat and Plan read them with every hook off, and the
  channel switches above stay set), and
  `strictMcpConfig` keeps the account's claude.ai connectors out (2.1.304
  lists them without it, setting sources or not) while the account's tool
  servers are off; with them on (every level but Plan, maintainer decision,
  2026-11-14) the person's own servers and connectors start in every
  Project, and a Project's own servers only in a Project trusted for Claude
  Code; Remote Control starts only
  on a flag or command Octant never passes; and the advisor, like every other
  tool the runtime might add, stays out because the port holds the
  initialized tool list to the requested set. The runtime's `Artifact` tool
  is not a reason either way: an Agent SDK launch lists it only when
  `CLAUDE_CODE_ARTIFACT` opts in, which Octant sets only under the exception
  below, so every other launch is without it, umbrella or not. A
  host that exports `CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC=1` itself keeps
  the umbrella on every launch, and one that exports a truthy
  `DISABLE_TELEMETRY` or `DO_NOT_TRACK` keeps `DO_NOT_TRACK=1` on every
  launch; only those disabling values cross (the runtime then withholds
  `Artifact` as well). Everything in this paragraph is the launch under
  Strict. Outside Strict (built, under
  [Octant adds no restrictions of its own unless Strict is on](#security-and-authority))
  a Claude launch gets the host's environment less Octant's own variables
  (`OCTANT_*`) and every other model provider's credential
  (`providerHostEnvironment`, under the Environment rule above), with the
  person's `MCP_TOOL_TIMEOUT` kept where the host sets one and 660000
  otherwise; the account's own sign-in still decides
  which account a turn runs as, so no host Anthropic key or token crosses,
  Octant's account directory is applied, an API-key account gets its
  broker key, and a gateway account gets its own address and broker token
  in place of any host `ANTHROPIC_BASE_URL`. It sets the auto-memory and
  built-in-agents switches, the self-update switch unless the person lets
  providers update themselves, and the telemetry, error-report, `/bug`,
  `/feedback` and survey switches unless the person turns provider telemetry
  on (`openClaudeLaunchGuards`; off by default). With provider telemetry off,
  the default, the Claude artifacts switch below lifts only
  `DISABLE_TELEMETRY`, as under Strict, and the host's own opt-out is kept as
  `DO_NOT_TRACK=1`. With it on, those switches follow the person's own Claude
  Code settings, as marketplace auto-install always does, and the Claude
  artifacts switch lifts nothing, because nothing of Octant's sits on
  telemetry there. Pi's telemetry and the ACP agents' telemetry
  guards (`channelGuards`, and the arguments Google Antigravity and GitHub
  Copilot take) follow the same switch, their self-update guards
  (`selfUpdateGuards`, Pi's release check) the other, and those launches get
  the host's environment on the same terms. Codex's app-server takes one
  analytics override on the same switch. OpenCode has no telemetry guard to
  set; its updater guard follows the self-update switch. Which guard each
  provider takes, and which providers have none, is in
  [Provider runtimes](design/provider-runtimes.md#provider-channel-switches).
  **Claude artifacts (a person-authorized external publish and an opt-in
  telemetry exception).** The one place a Claude launch sends Project content
  to Anthropic other than as inference, and the one place it sends the
  runtime's usage telemetry, is a Work or Code thread whose person chose
  Claude artifacts, on a claude.ai account whose person enabled them
  (maintainer decisions, 2026-10-27 and 2026-10-28;
  [Providers and model endpoints](design/model-endpoints.md#claude-artifacts)).
  Two choices, both off by default, from a window on this host or a paired
  device (maintainer decision, 2026-11-12; not built yet: today only from a
  window on this host, and the routes below refuse a paired device):
  **Enable Claude artifacts** on the account (the server refuses the provider
  command from anyone else) makes the choice available, and each thread then
  chooses artifacts instead of Canvas for itself, journaled on the thread
  (`documentDelivery`, by `change-work-thread-document-delivery` or
  `change-code-thread-document-delivery`; the Work and Code routes refuse
  `native-artifacts` from a paired device, which may still choose Canvas).
  Canvas stays the default, and every other thread of the account keeps it.
  Only such a thread's session outside Plan, on a host that does not export
  the umbrella, is launched with `CLAUDE_CODE_ARTIFACT=1`, `Artifact` in its
  tool list, and every guard but `DISABLE_TELEMETRY`: the bundled 2.1.211
  reads claude.ai's switch for the tool through its feature-flag service, and
  that service runs only with telemetry on (measured from the binary,
  [Provider runtimes](design/provider-runtimes.md#claude-code)). The
  exception is the minimum that measurement allows: error reports, the
  self-update, `/bug` and `/feedback`, the survey, auto-memory, built-in
  agents, and marketplace auto-install stay off on that launch too, and a
  host that exports its own opt-out (`CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC=1`,
  or a truthy `DISABLE_TELEMETRY` or `DO_NOT_TRACK`) keeps it and every guard
  on every launch, so the account reports artifacts unavailable there: the
  person's own opt-out always wins (maintainer decision, 2026-10-28). The rationale for allowing it at all: without the flag service the
  person's setting does nothing, and the alternative (waiting for a runtime
  that reads the switch without telemetry) leaves the feature inert; the
  person accepts the telemetry knowingly, because the setting's warning and
  the thread's offer and confirmation say so before either is turned on.
  Turning either off stops it promptly: Octant launches the runtime once per
  turn (start or resume, then stop when the turn ends), and every launch
  reads the account setting and the thread's choice again, so the next turn
  after either goes off launches with the full guard set, while the turn
  already running keeps its launch until it ends and its next publish is
  refused at once. The model may then ask to publish one `.html` or `.md`
  file to the person's claude.ai account, where Anthropic stores it under
  that account and it is no longer on this computer alone. The driver's gate
  holds every call, in both the `PreToolUse` hook and `canUseTool`, before
  the runtime runs it: the account setting is read again at each call; only
  a publish is admitted (`list`, which reads titles other people chose into
  the conversation, is refused); and the file must be inside the bound
  Project and outside the login keychain folder, in Full access too. Above
  that gate every publish asks, under approval-gated and auto-accepting-edits:
  the approval says the file goes to claude.ai and
  leaves this computer and, when the call names a `url`, which existing page
  it replaces. At Full access nothing asks, publishing included, and the host
  keeps the page's snapshot from the call itself. The person's answer can come long after the gate first ran,
  so an approved publish passes the gate again before the runtime is told to
  go on: a setting turned off, or a folder swapped for a link out of the
  Project, while they decided refuses it. Creating a Code thread that already
  carries `native-artifacts` is refused, so the choice is made only through
  the change command. An answer is never reused for a later publish, even with
  session approvals remembered, because the same call republishes the file
  as it is then. Full access asks nobody: the person who picked it takes the
  provider's own no-prompt behavior, and the publish stays journaled and
  marks the thread with outside content, which at Full access is recorded and
  never asks ([Guardrail levels](#security-and-authority)). The approval is
  answered like the thread's other provider approvals, a paired device
  included for the turns it may already answer. Plan, whose read-only rule
  refuses an outward side effect, never offers the tool (Chat runs in Plan,
  so Chat never publishes), and agent-run child sessions are never offered
  it, since no thread chose it for them. claude.ai's answer (the page's
  address, title, and warnings) reaches the model, so each call is reported
  as outside content (`hosted-tool`). Octant keeps the `https` claude.ai
  address and title as the call's `published` page and, as host-held
  evidence, a snapshot of the file the person approved publishing (read from
  the Project when they approve, `.html` or `.md` only, at most 256 KiB, the
  Canvas HTML import bound, valid UTF-8, never through a link). It never
  fetches, frames, or signs in to claude.ai: the transcript shows the link,
  which opens in the person's browser, and draws the snapshot through the
  Canvas HTML importer and design policy (a static frame; a page with script
  waits for Run, whose page the host builds from the thread's own journal
  under the window's read check). Every other provider, every thread that
  has not chosen artifacts, and every Claude account without the setting
  keeps the Canvas delivery rule and every guard and sends nothing to
  claude.ai.
  A confined Claude Plan launch reads the assigned leaf of that account's
  state directory (`~/.claude` or `~/.claude-accounts/<instanceId>`) and
  writes only `sessions/` and its own session in `projects/`: the
  transcript `projects/<checkout>/<session>.jsonl` and the session's folder
  `projects/<checkout>/<session>/` (subagent transcripts, saved tool
  results), plus the launch temporary directory. `<session>` is the UUID
  Octant opens the session under (`--session-id`) or resumes
  (`--resume`); a launch whose arguments name neither gets no transcript.
  `<checkout>` is the runtime's own name for the canonical working
  directory: every character outside `[a-zA-Z0-9]` becomes `-`, and a name
  over 200 characters is cut there and gains a hash of the full path (read
  from Claude Code 2.1.300). That name is not unique (`/tmp/team-project`
  and `/tmp/team/project` share one), so the grant is the session and not
  the folder: other sessions' transcripts, in this folder or another, and
  every `memory/` folder, which a later session reads as instructions, stay
  read-only. Octant creates `sessions/` and the session's folder before the
  launch, but not the transcript, because the runtime refuses a new
  session id whose transcript already exists. Seatbelt grants the
  transcript path before it exists. Bubblewrap binds only what exists, so
  on Linux a new session's transcript is refused and a resumed one's is
  written. Measured unconfined with Claude Code 2.1.300 and a refused API
  key (no model call), a new session wrote only its transcript in that
  folder, and a resume appended to the same file in place. Measured on macOS 27 with Claude Code 2.1.299, one Plan turn
  wrote session records in `sessions/`, its transcript as
  `projects/<checkout>/<session>.jsonl`, and
  `.claude.json` (with a lock, a temporary file and a copy in `backups/`)
  and `.last-cleanup` at the top of the leaf. The top-level writes are
  refused, and the runtime carries on without them: a second measured
  Plan turn under the earlier grant of all of `projects/` answered and
  completed while its
  `.claude.json` lock and temporary file and its `.last-cleanup` were
  denied, its transcript landed in `projects/`, and the sandbox refused
  nothing else that the first turn had been allowed. No real turn has run
  yet under the narrower session grant. That keeps a Plan
  launch from writing what a later session outside this sandbox would
  load: `settings.json` and its hooks, `.claude.json` and its per-project
  MCP servers, `skills/`, `plugins/`, `agents/`, `commands/`, and any
  `memory/` folder. An
  earlier smoke test planted a `SessionStart` hook in `settings.json` from a
  Plan launch that was allowed to run Git. A subscription login kept in a
  file rather than the macOS Keychain, as on Linux, is the one file also
  writable, `.credentials.json` in the secure-storage directory, so the
  runtime can save a refreshed login (maintainer decision, 2026-10-14).
  The cost is that a Plan launch there could replace the stored login. An
  API-key launch and a macOS launch get no such file.
  The checkout must not be the leaf or a granted folder, sit inside
  one, or be an ancestor of one, so Plan cannot reopen the project
  through the account grant.
  A confined Claude launch on a subscription account signs in with the
  unmodified CLI, which on macOS reads its login by running
  `/usr/bin/security` against the login keychain. Measured on macOS 27.0.1
  with Claude Code 2.1.296, that read needs four things and nothing else:
  exec of exactly `/usr/bin/security`, `process-fork`, read of the one file
  `~/Library/Keychains/login.keychain-db`, and the two security-server
  lookups. With any one missing the runtime is signed out, so the launch
  takes all four, as Seatbelt `extraRules` and the fork switch, the same
  way an OpenCode launch may exec `/usr/bin/false`. No Keychain write and
  no other file in that folder is granted, and `/bin/sh` stays refused,
  which keeps hooks out. The cost: the confined runtime may fork, may run
  `security`, which returns any keychain item that trusts that tool, and
  may read the encrypted login keychain file. The driver refuses a file
  tool that names that folder, and the profile refuses both `security` and
  that file to every process but the runtime (and the file to `security`),
  so the grant serves the runtime's sign-in read and not the model. A
  launch on an API key takes none of it. Google Antigravity's ACP launch
  takes the same four when it is sandboxed, to read its own keychain sign-in
  (maintainer decision, 2026-11-20), but commands the agent runs in-process
  share that launch's sandbox, so they may run `security` too. An
  Antigravity instance signed in to Agent Platform may also read exactly one
  protected file when sandboxed, the Application Default Credentials file
  `~/.config/gcloud/application_default_credentials.json`, outside Strict and
  in its readiness check only; Strict refuses that launch by name (maintainer
  decision, 2026-11-22). In Work and
  Code outside Strict it starts with no sandbox at all, as Windows starts ACP
  agents below Full access; see
  [Provider runtimes: Google Antigravity](design/provider-runtimes.md#google-antigravity).
  Linux keeps the login in
  a file inside the account directory, which the launch already holds, and
  Seatbelt rules do not apply there.
  A Work or Code Plan turn on macOS may run read-only commands through the
  Bash tool (`claudePlanRunsCommands`, `planCommandRules`). Only a launch
  that offers the Bash tool gets the grants below; a Chat launch and the
  readiness probes keep no fork and no exec but their own. The
  launch may fork,
  and may exec exactly these programs, by literal and resolved path:
  `/bin/zsh` (pinned as the tool's shell through `CLAUDE_CODE_SHELL`;
  without bash or zsh the tool refuses to start), `cat`, `ls`, `realpath`,
  `awk`, `basename`, `cut`, `diff`, `dirname`, `file`, `find`, `grep`,
  `head`, `sed`, `sort`, `stat`, `tail`, `tr`, `uniq`, `wc` and `xargs`
  from `/bin` and `/usr/bin`, and the first `git` and `rg` on the launch's
  `PATH`. A program on `PATH` that resolves into the checkout or a folder
  the launch may write is not listed. `/usr/bin/git` is a developer-tools
  shim that, measured on macOS 27.0.1 under this profile, failed every call
  (it reads `/var/select/developer_dir` under the `/private` denial and
  then starts `xcodebuild`), so the shim is not listed: the real Git of the
  active developer folder is, and a `git` link to it in the launch's
  temporary directory goes first on `PATH`. Everything else stays refused,
  `/bin/sh` and `/bin/bash` included, so a Git command a repository
  configures with arguments (`core.fsmonitor`, `core.pager`, a textconv, a
  `!` alias), which Git starts through `/bin/sh -c`, cannot start, and a
  configured program in the checkout cannot either. The shell also starts
  with Git's system and global files skipped, the fsmonitor off, the
  per-user ignore and attributes files at `/dev/null`, no optional index
  lock, `cat` as pager and no credential prompt; the model can set that
  environment aside, and the profile still holds. A Seatbelt rule's
  `process-path` names the program asking (measured on macOS 27.0.1), and
  the profile uses that to keep the runtime's reach with the runtime:
  only the runtime's own program has network, so the shell and what it
  starts reach no host (`git ls-remote git://…` and zsh's `ztcp` are
  refused); only `sandbox-exec` and the runtime may start the runtime's
  program, so a shell cannot start a second runtime with that network and
  an endpoint of its choosing. Writes are the runtime's too: a
  command writes only the launch's temporary directory, where the Bash
  tool keeps its output. `git log --output=` into the account's
  `settings.json`, `.claude.json`, `skills/`, `plugins/`, any `memory/`
  folder, another session's transcript or another checkout's folder, or
  into the checkout and its `.git/hooks`, is refused, and so is the same
  command into this session's own transcript or `sessions/`: those grants
  serve the runtime, and a command that rewrote the transcript could put
  words in the person's mouth for a later turn that resumes it with
  write access. Measured on
  macOS 27.0.1 with Claude Code 2.1.300, the real runtime under this
  profile, driven by a local scripted Messages endpoint with a fake
  key, ran `git log`, `git diff`, `git status`, `rg`, `ls`, `cat`, `grep`
  and `find` in the checkout, and every refusal above held. A Plan turn
  has no approvals, so a Plan command runs unasked: the profile, not a
  person, keeps it read-only. The account's state directories, which hold
  every session's transcript from every checkout, are the runtime's to read
  and refused to a command. What a command can still do: read whatever
  else the launch may read, checkout secrets and files outside the home
  folder included, into the model's context (which goes only to the
  provider), and write the launch's temporary
  directory, which is removed when the runtime exits. On Linux each Plan
  command runs in a Bubblewrap capsule nested inside the runtime's, which
  holds it from the runtime's network, account state and sign-in as the
  macOS rules do; a host that cannot nest a capsule offers Plan no Bash
  tool ([Plan and Chat tool parity](#security-and-authority)). Before a confined launch starts, the
  `claude auth status` check that readiness uses runs inside that launch's
  sandbox: a sign-in the sandbox cannot read refuses the turn with the step
  that fixes it, instead of failing after the turn has started. Octant
  never reads, stores, or injects Claude OAuth tokens; a leftover
  helper-token envelope is deleted on upgrade, and the account form says
  to revoke it with Anthropic. A
  bound root a launch may not write is denied in the profile, so a checkout under that launch's own temporary directory is not
  writable through it. The `--version` read every family and the discovery
  scan perform before a runtime starts is wrapped too, with no root, no home, no network and one
  throwaway scratch directory it may write.
  Its environment is an allowlist (path, locale, user, terminal, time zone,
  its scratch directory, and the family's guards), so provider credentials
  and config-home variables are dropped; its process group is killed when the
  read settles. Credential-reading readiness probes have their own narrow
  boundary through the same builder. Discovery's Codex `login status` may
  read the selected account's `auth.json` and `config.toml`; Claude's
  standalone `auth status --json` reads its `.credentials.json`,
  `settings.json` and global `.claude.json`. On macOS the status probe may
  also read the one login Keychain file and reach the two security services,
  preserving native Keychain interaction without a whole-home grant. These
  probes may exec and fork for installed launchers and `security`, but their
  descendants inherit the same file boundary and no network. Oh My Pi's
  declaration probe reads only its isolated account directory, with its
  existing no-tools, no-extensions, no-skills and no-session switches. Only
  the private scratch directory is writable. Scratch outlives the owned
  process and is released on completion or cancellation. A missing sandbox
  refuses the probe rather than running it unconfined; a discovery timeout,
  locked store or failed process reports unknown instead of guessing signed
  out. A Claude check immediately before a confined turn still attests that
  turn's own profile, so a successful standalone status does not promise
  that a particular turn can reach its sign-in.
  OpenCode 2 runs `git rev-parse` at startup to resolve its project, and the
  Chat, Plan, and Work jail denies fork and exec outright. Rather than widen
  the jail to a real Git binary, a macOS 2.x launch gets a private stand-in: a
  `<TMPDIR>/git-standin-*/bin/git` symlink to `/usr/bin/false` placed first on
  the child's PATH, with `allowProcessFork` and exactly one exec grant,
  `(allow process-exec (literal "/usr/bin/false"))`. The spawn succeeds and
  git exits non-zero, which OpenCode reads as "not a git project" and serves
  the directory anyway. No real git, no shell, and no other exec becomes
  possible; Code mode is unchanged. The readiness probe
  attests at a directory with a `.git` marker under the Chat/Plan
  confinement and fails closed — listing-only, no turns — if a future
  OpenCode treats the failing git as fatal. Linux confinement cannot express
  that one exec without also allowing fork, so a Linux Chat or Plan launch
  runs in the read-only capsule that admits processes, with the same stand-in
  first on its `PATH`, and the Linux probe attests that capsule (maintainer
  decision, 2026-11-16, replacing the 2026-11-14 refusal;
  [Plan and Chat tool parity](#security-and-authority)). On Windows it runs
  unconfined outside Strict in every mode, Chat and Plan included
  ([Windows below Full access](#current-release-boundary)). On a host that is
  neither macOS, Linux, nor Windows, a 2.x runtime runs turns only where a
  shell is already allowed, Work and Code outside Plan; a Chat or Plan launch
  is refused before it starts, naming that reason, and the capability report
  says so per mode (`turnModes`: Chat and Plan unsupported,
  `host-confinement`). App-managed tools are offered on macOS, Linux and
  Windows and stay pinned to the measured releases.
  Discovery re-allowances — a runtime asking whether a path exists and what it
  resolves to, not to read it — follow one rule. Each names an exact literal
  node, never a subpath, so entries inside it stay denied; a subpath grant is
  admissible only for a system-owned tree with no user content (the Simulator
  cryptex mount under `/private/var/run`). The verb is the weakest measured to
  work: `file-read-metadata` by default, `file-read-data` on a directory node
  only where metadata was measured insufficient, never on a file whose contents
  are not needed. The set is closed: only nodes the runtime actually probes and
  that exist are granted. Each rides the launch that needs it (`extraRules` or
  an explicit input flag), never the shared profile default, and is emitted
  after the denials because Seatbelt applies the last matching rule. OpenCode
  2's tool-home probe (`openCodeDiscoveryRules`) is the shape: literal
  metadata and read-data on `~/.claude` and `~/.agents`, metadata on
  `~/.claude.json`, while `~/.claude/settings.json` stays unreadable and
  unprobed homes such as `~/.codex` stay denied. Reading a person's
  configuration content or reaching outside the bound root is not discovery.
  A denial in this class usually surfaces as an empty result with exit 0, not
  an error, so a fix is proven from the runtime's own output, not its exit code.
  Confined Git reads no configuration from the person's home: every launch sets
  `GIT_CONFIG_GLOBAL=/dev/null` and `GIT_CONFIG_NOSYSTEM=1`, and a commit takes
  its author from the host's recorded identity when the checkout names none. In a
  linked worktree it may read the metadata its own worktree names — the
  `gitdir` the bound root's `.git` file points at and that directory's
  `commondir` — and nothing else outside the bound root
  (`gitLinkedWorktreeMetadataPaths`). Because the `.git` file is writable by
  anyone who can write the checkout, the grant requires Git's reciprocal
  record: the `gitdir` sits in a `worktrees` directory, its `gitdir` file
  points back at this marker, and its `commondir` resolves to the main
  repository's `.git`. The host reads every pointer through an open that must
  land on its canonical path (as for host reads of a bound root) and compares
  the backlink with the canonical marker path rather than resolving the marker
  again: a marker that passed a first look and was then swapped for a link to
  another linked worktree's marker made the pointer read and `realpath(marker)`
  both follow it, so that repository's metadata was granted, writable for a
  mutation. The `gitdir` and `commondir` files sit outside the bound root and
  their contents are untrusted by design; each path they name is resolved and
  checked structurally, so a link there yields nothing their writer could not
  write directly. On macOS each ancestor of the two paths gets literal
  `file-read-metadata` only, for Git's component-by-component walk, plus
  literal reads of the two xcode-select links the `/usr/bin/git` shim needs;
  on Linux the same paths are bound, and only when they exist. Write on that
  metadata is off by default and requested per launch (`writable`), only by a
  mutation launch whose policy in force is not Plan: the rules are appended
  last and would otherwise outrank the launch's own read-only posture.
  Observation stays read-only for every caller; mergeability runs
  `merge-tree --write-tree` against a quarantined object directory that reads
  the real objects through an alternate. A launch names every directory it
  writes outside the bound root, since on Linux an unnamed one under the
  private tmpfs does not exist for the confined process.
  Toolchain commands the Android workbench issues keep their own deliberate
  carve-out: `~/.android` — the AVD store, adb keys, and emulator lock files —
  plus a non-empty `ANDROID_AVD_HOME` when configured are bound read-write even
  under the private-home deny, because `emulator -list-avds` exits 0 with an
  empty list when it cannot reach the store and the pane would report no
  devices forever. An empty `ANDROID_AVD_HOME` is treated as unset rather than
  forwarded, since a non-absolute grant path would make the confinement
  builder refuse every Android command.
  The Apple `test` action stays confined too, and splits so the extra reach
  touches only the phase that needs it: `build-for-testing` runs under the
  ordinary profile, which keeps the project's Run Script phases away from the
  widened reach, while `test-without-building` carries a closed set of
  per-launch grants through `extraRules`, never the shared profile default:
  literal `file-read*` on `~/Library/Developer/Xcode/SDKToSimulatorIndexMapping.plist`;
  literal `file-read-metadata` on `/private`, `/private/var`, and
  `/private/var/tmp`; `file-read* file-write*` over
  `^/private/var/tmp/com\.apple\.launchd\.[^/]+(/.*)?$`, the per-boot launchd
  session socket family; `mach-lookup` on `com.apple.PowerManagement.control`,
  `com.apple.testmanagerd.control`, `com.apple.dt.instruments.dtarbiter.xpc`,
  and `com.apple.dt.instruments.dtsecurity.xpc`; `pseudo-tty` with
  `file-write*`/`file-ioctl` on `/dev/ptmx` and `/dev/ttys<N>`;
  `job-creation`; and untargeted `signal`. No other Apple launch receives any
  of them. Xcode's `IDETestProgressNotification` post stays denied: it is
  cosmetic to a CLI run.
  _Rationale:_ each grant is the weakest spelling that cleared a measured,
  fatal refusal — an empty destination list, an aborted power assertion, an
  unreachable session socket, "Pseudo Terminal Setup Error", a runner that
  could not launch, and hangs at `testmanagerd`, the DT arbiter, and "Testing
  started" — and no single grant unblocks the run alone. `signal` is the
  broadest: the session kills a stale app copy it did not fork, and denying it
  hangs every later session; the launch still cannot read user files, open the
  network, or leave its root. A future xcodebuild refusal is measured and added
  to this list, never to the shared profile.
  Apple builds prepare a private derived-data directory per action and grant
  writes to that directory only for its `xcodebuild` phases. Run installation
  reads its product from the same directory without write access; XCTest
  results also land inside it. The action removes that directory however it
  ends: a run's app is already installed in the Simulator and every action
  builds into its own directory, so nothing reads it again and keeping it would
  leave a full build tree per action. A test run's result bundle first moves out
  to the action's `apple-xcresult-<action>` artifact, and only a real directory
  moves, never a link a build script planted. At start, before it serves
  requests, the host removes any derived-data directory a stopped host or an
  outlived build process left. Simulator captures remain isolated in their own
  private directory and are writable only by the capture launch.

- **Provider capability matrix ("degraded on").** Claude Code, Codex, Mistral
  Vibe, and OpenCode are the first-class providers, with the same promise:
  full native capability, documented
  ([Key providers run as themselves](#providers)). A feature may be built in
  full for Claude Code and Codex first; what Mistral Vibe (an ACP agent
  column below) and OpenCode lack is listed as not built yet. Every other
  provider is listed below with what is weaker, and reports the capability
  `unsupported` or `unavailable` and fails closed where it has no form of it.
  Nothing in code makes the providers match; the conformance harness checks
  that a driver reports its own capabilities honestly, not that drivers agree.
  A feature only some providers have still reaches the others through
  `@octant/provider-sdk` or `@octant/plugin-api`, and no seam is widened for one
  vendor.

  The first token of each cell is what the driver declares in its static
  capability block (`ProviderCapabilitySupport`, or `absent` where the block
  omits an optional capability, which reads as `unsupported`; `varies` where the
  value is computed per install, profile, or model). The words after it say how
  that value is refined once the driver probes or runs. A refinement that
  upgrades a declaration (`unavailable` to `supported` after a reply reports
  usage) is the degraded form: the capability exists but is not promised before
  it is seen.

  | Capability                        | Claude Code                                                                                                                        | Codex                                                                                                                                                                                                                                         | OpenCode                                                                                                                                                                                                                                       | Pi                                                                                                | ACP agents                                                                                                                                          | Ollama                                                                                  | Harness endpoints                                                                                         | Outside harness endpoints                                                                    | Oh My Pi                              |
  | --------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------- | ------------------------------------- |
  | `streaming`                       | `supported`                                                                                                                        | `supported`                                                                                                                                                                                                                                   | `supported`                                                                                                                                                                                                                                    | `supported`                                                                                       | `supported`                                                                                                                                         | `unavailable` until a reply streams                                                     | `unavailable` until a reply streams; a chat-completions endpoint may answer whole                         | `unavailable` until a reply streams                                                          | `supported`                           |
  | `resume`                          | `supported`                                                                                                                        | `supported`                                                                                                                                                                                                                                   | `supported`                                                                                                                                                                                                                                    | `supported`                                                                                       | `supported`; `unsupported` when the agent offers neither load nor resume                                                                            | `supported` by replaying history Octant holds                                           | `supported` by replaying history Octant holds                                                             | `supported` by replaying history Octant holds                                                | `unsupported`                         |
  | `interruption`                    | `supported`                                                                                                                        | `supported`                                                                                                                                                                                                                                   | `supported`                                                                                                                                                                                                                                    | `supported`                                                                                       | `supported`                                                                                                                                         | `supported`                                                                             | `supported`                                                                                               | `supported`                                                                                  | `supported`                           |
  | `approvals`                       | `supported`                                                                                                                        | `supported`                                                                                                                                                                                                                                   | `supported`                                                                                                                                                                                                                                    | `supported`                                                                                       | `supported`                                                                                                                                         | `unsupported`; every Harness tool call passes the server instead                        | `unsupported`; every Harness tool call passes the server instead                                          | `unsupported`; every Harness tool call passes the server instead                             | `unsupported`                         |
  | `userQuestions`                   | `supported`                                                                                                                        | `supported`; asked in Plan, a secret question asked masked outside Strict on every surface and subagent, unrecorded, and refused under Strict                                                                                                 | `supported`; through its question forms, a secret question refused                                                                                                                                                                             | `unsupported`                                                                                     | `varies`: `unsupported` on fx; Mistral Vibe `supported` on 3.0.3 through its form, `unavailable` on other releases                                  | `unsupported`                                                                           | `unsupported`                                                                                             | `unsupported`                                                                                | `unsupported`                         |
  | `reasoning`                       | `supported`                                                                                                                        | `supported`                                                                                                                                                                                                                                   | `supported`                                                                                                                                                                                                                                    | `supported`                                                                                       | `unavailable`; `supported` when the agent reports a reasoning option or model                                                                       | `varies`: from each model's reported thinking                                           | `unavailable` until a response carries reasoning                                                          | `unavailable` until a response carries reasoning                                             | `supported`                           |
  | `usage`                           | `supported`                                                                                                                        | `supported`                                                                                                                                                                                                                                   | `supported`                                                                                                                                                                                                                                    | `supported`                                                                                       | `varies`: supported from ACP's standard usage; Vibe only on verified 3.0.3                                                                          | `unavailable` until a reply reports counts                                              | `unavailable` until a response reports usage                                                              | `unavailable` until a response reports usage                                                 | `unsupported`; turns are not measured |
  | `toolActivity`                    | `supported`                                                                                                                        | `supported`                                                                                                                                                                                                                                   | `supported`                                                                                                                                                                                                                                    | `supported`                                                                                       | `supported`                                                                                                                                         | `unsupported`                                                                           | `unsupported`                                                                                             | `unsupported`                                                                                | `unsupported`                         |
  | `turnModes`                       | `absent`                                                                                                                           | `absent`                                                                                                                                                                                                                                      | `absent`; a probe on a host other than macOS, Linux, or Windows reports Chat and Plan `unsupported` (`host-confinement`), Work and Code `supported`                                                                                            | `absent`                                                                                          | `absent`                                                                                                                                            | `absent`                                                                                | `absent`                                                                                                  | `absent`                                                                                     | `absent`                              |
  | `cloudSessions`                   | `absent`                                                                                                                           | `absent`                                                                                                                                                                                                                                      | `absent`                                                                                                                                                                                                                                       | `absent`                                                                                          | `absent`                                                                                                                                            | `absent`                                                                                | `absent`; eligible official API endpoints offer separate Code cloud jobs through the optional driver seam | `absent`; a matching observed outside protocol may report `supported` for separate Code jobs | `absent`                              |
  | `fileChanges`                     | `supported`                                                                                                                        | `supported`                                                                                                                                                                                                                                   | `unsupported`; `supported` from 2.2.0                                                                                                                                                                                                          | `unavailable`                                                                                     | `unavailable`                                                                                                                                       | `unsupported`                                                                           | `unsupported`                                                                                             | `unsupported`                                                                                | `unavailable`                         |
  | `diffs`                           | `supported`                                                                                                                        | `supported`                                                                                                                                                                                                                                   | `supported`                                                                                                                                                                                                                                    | `unavailable`                                                                                     | `unavailable`                                                                                                                                       | `unsupported`                                                                           | `unsupported`                                                                                             | `unsupported`                                                                                | `unavailable`                         |
  | `taskProgress`                    | `supported`                                                                                                                        | `supported`                                                                                                                                                                                                                                   | `supported`                                                                                                                                                                                                                                    | `unavailable`                                                                                     | `supported`                                                                                                                                         | `unsupported`; Settings reports `supported` once a model passes Verify tools            | `unsupported`; Settings reports `supported` once a model passes Verify tools                              | `unsupported`; Settings reports `supported` once a model passes Verify tools                 | `unavailable`                         |
  | `nativeChildAgents`               | `unsupported`; Octant owns its delegation; Claude's own subagents are `nativeSetup.subagents`                                      | `unsupported`; Octant owns its delegation; Codex's own subagents are `nativeSetup.subagents`                                                                                                                                                  | `unsupported`; its own delegation is `nativeSetup.subagents`                                                                                                                                                                                   | `unsupported`                                                                                     | `unavailable`                                                                                                                                       | `unsupported`                                                                           | `unsupported`                                                                                             | `unsupported`                                                                                | `unsupported`                         |
  | `nativeAttachments`               | `unsupported`; `supported` when a model takes images (every Claude model does); JPEG, PNG, GIF and WebP go as image content blocks | `unsupported`; `supported` when a model takes image input                                                                                                                                                                                     | `unsupported`; `supported` when a model takes non-text input                                                                                                                                                                                   | `unsupported`; `supported` when a model Pi lists takes images (images only)                       | `unsupported`; `supported` when the agent's `initialize` advertises `promptCapabilities.image` (images only)                                        | `varies`: `supported` when a model takes images                                         | `unsupported`; `supported` when a model takes images (OpenAI- and Anthropic-style, not Amazon Bedrock)    | `unsupported`                                                                                | `unsupported`                         |
  | `nativeWebResearch`               | `unsupported`                                                                                                                      | `unsupported`                                                                                                                                                                                                                                 | `unsupported`                                                                                                                                                                                                                                  | `unsupported`                                                                                     | `unsupported`                                                                                                                                       | `unsupported`                                                                           | `unsupported`; `supported` on Anthropic's own API and on OpenAI's own API over Responses                  | `unsupported`                                                                                | `unsupported`                         |
  | `appManagedTools`                 | `supported`                                                                                                                        | `supported`                                                                                                                                                                                                                                   | `unsupported`; `supported` on macOS in a verified isolated config                                                                                                                                                                              | `unsupported`; `supported` once the probe attests the tool bridge on Pi 0.85.1 or 1.1.0 and later | `varies`: `supported` on macOS when the agent serves HTTP MCP                                                                                       | `unsupported`; `supported` for each model a person verified                             | `unsupported`; `supported` for each model a person verified                                               | `unsupported`; `supported` for each model the host verified                                  | `unsupported`                         |
  | `appManagedToolsAtFullAccess`     | `absent`                                                                                                                           | `absent`                                                                                                                                                                                                                                      | `absent` in the static block; reported `mixed` once a connection check proved the runtime accepts the tool endpoint without the exclusivity proof                                                                                              | `absent`                                                                                          | `absent`                                                                                                                                            | `absent`                                                                                | `absent`                                                                                                  | `absent`                                                                                     | `absent`                              |
  | `appManagedToolsOutsideStrict`    | `absent`                                                                                                                           | `absent`                                                                                                                                                                                                                                      | `absent` in the static block; reported `mixed` once a connection check proved the runtime accepts the tool endpoint: a Work or Code thread outside Strict, below Full access and outside Plan, carries the tools beside the person's own setup | `absent`                                                                                          | `absent`                                                                                                                                            | `absent`                                                                                | `absent`                                                                                                  | `absent`                                                                                     | `absent`                              |
  | `appManagedToolsInTrustedProject` | `absent`                                                                                                                           | `absent`                                                                                                                                                                                                                                      | `absent` in the static block; reported `mixed` once a connection check proved the runtime accepts the tool endpoint: a Strict Work or Code thread outside Plan in a Project trusted for OpenCode carries the tools beside that Project's setup | `absent`                                                                                          | `absent`                                                                                                                                            | `absent`                                                                                | `absent`                                                                                                  | `absent`                                                                                     | `absent`                              |
  | `acpClientCapabilities`           | `absent`                                                                                                                           | `absent`                                                                                                                                                                                                                                      | `absent`                                                                                                                                                                                                                                       | `absent`                                                                                          | `supported`                                                                                                                                         | `absent`                                                                                | `absent`                                                                                                  | `absent`                                                                                     | `absent`                              |
  | `modelSwitch`                     | `supported`                                                                                                                        | `supported`                                                                                                                                                                                                                                   | `supported`; the resume names the thread's current model on every prompt                                                                                                                                                                       | `absent`; same                                                                                    | `absent`; same                                                                                                                                      | `absent`; Octant replays history, so the model may change                               | `absent`; Octant replays history, so the model may change                                                 | `absent`; Octant replays history, so the model may change                                    | `absent`                              |
  | `sessionRollback`                 | `supported`; a rewind continues a copy of its session cut at the kept turn's anchor, or a text handoff when it has none            | `supported`; from Codex 0.143.0, a rewind continues a copy of its session cut at the kept turn's anchor (`thread/fork` with `lastTurnId`), or a text handoff on older releases, another folder or mode, without an anchor, or on copy failure | `supported`; same as Claude Code, through its own fork route                                                                                                                                                                                   | `supported`; same, a copy of the session file                                                     | `absent`; a rewind starts a fresh session with a text handoff                                                                                       | `supported`; a rewind continues a copy of the transcript cut back at the last kept turn | `supported`; same                                                                                         | `supported`; same                                                                            | `absent`; same                        |
  | `forceStop`                       | `supported`                                                                                                                        | `unsupported`; one process serves every thread                                                                                                                                                                                                | `unsupported`; one process serves every thread                                                                                                                                                                                                 | `absent`                                                                                          | `absent`                                                                                                                                            | `absent`                                                                                | `absent`                                                                                                  | `absent`                                                                                     | `absent`                              |
  | `serverPlacement`                 | `supported`; its SDK process runs on a server Project's server over SSH                                                            | `supported`; its app-server runs on a server Project's server over SSH                                                                                                                                                                        | `absent`; its Octant tools reach this host's loopback                                                                                                                                                                                          | `absent`; its Octant tools reach this host's loopback                                             | `absent`; their Octant tools reach this host's loopback                                                                                             | `absent`                                                                                | `absent`; a server Project runs the Octant Harness itself, its hands on the server                        | `absent`                                                                                     | `absent`                              |
  | `sessionCompaction.chat`          | `supported`; `unavailable` when the install lacks `/compact`                                                                       | `supported`; `unavailable` before Codex 0.162.1                                                                                                                                                                                               | `unavailable`; `supported` from 2.2.0                                                                                                                                                                                                          | `absent`                                                                                          | `absent`                                                                                                                                            | `unsupported`; Octant summarizes                                                        | `unsupported`; Octant summarizes                                                                          | `unsupported`; Octant summarizes                                                             | `absent`                              |
  | `sessionCompaction.work`          | as Chat                                                                                                                            | as Chat                                                                                                                                                                                                                                       | as Chat                                                                                                                                                                                                                                        | `absent`                                                                                          | `absent`                                                                                                                                            | `unsupported`; Octant summarizes                                                        | `unsupported`; Octant summarizes                                                                          | `unsupported`; Octant summarizes                                                             | `absent`                              |
  | `sessionCompaction.code`          | as Chat                                                                                                                            | as Chat                                                                                                                                                                                                                                       | as Chat                                                                                                                                                                                                                                        | `absent`                                                                                          | `absent`                                                                                                                                            | `supported`; Octant Harness compacts its own transcript                                 | `supported`; Octant Harness compacts its own transcript                                                   | `supported`; Octant Harness compacts its own transcript                                      | `absent`                              |
  | `compactionPoint`                 | `supported`; an `autoCompactWindow` flag setting per query                                                                         | `supported`; `model_auto_compact_token_limit` in the thread's config; `unavailable` before Codex 0.162.1                                                                                                                                      | `absent`                                                                                                                                                                                                                                       | `absent`                                                                                          | `absent`                                                                                                                                            | `supported`; Octant Harness summarizes earlier turns at it                              | `supported`; same                                                                                         | `supported`; same                                                                            | `absent`                              |
  | `nativeArtifacts.chat`            | `unsupported`; Chat runs in Plan                                                                                                   | `absent`                                                                                                                                                                                                                                      | `absent`                                                                                                                                                                                                                                       | `absent`                                                                                          | `absent`                                                                                                                                            | `absent`                                                                                | `absent`                                                                                                  | `absent`                                                                                     | `absent`                              |
  | `nativeArtifacts.work`            | `supported` once enabled on a claude.ai sign-in; else `unsupported` with a reason                                                  | `absent`                                                                                                                                                                                                                                      | `absent`                                                                                                                                                                                                                                       | `absent`                                                                                          | `absent`                                                                                                                                            | `absent`                                                                                | `absent`                                                                                                  | `absent`                                                                                     | `absent`                              |
  | `nativeArtifacts.code`            | as Work                                                                                                                            | `absent`                                                                                                                                                                                                                                      | `absent`                                                                                                                                                                                                                                       | `absent`                                                                                          | `absent`                                                                                                                                            | `absent`                                                                                | `absent`                                                                                                  | `absent`                                                                                     | `absent`                              |
  | `citations`                       | `unsupported`                                                                                                                      | `unsupported`                                                                                                                                                                                                                                 | `unsupported`                                                                                                                                                                                                                                  | `unsupported`                                                                                     | `unsupported`                                                                                                                                       | `unsupported`                                                                           | `unsupported`                                                                                             | `unsupported`                                                                                | `unsupported`                         |
  | `harnessAutoReview`               | `supported`                                                                                                                        | `supported`                                                                                                                                                                                                                                   | `unsupported`                                                                                                                                                                                                                                  | `unsupported`                                                                                     | `varies`: `supported` on Mistral Vibe, whose auto-approve mode is its reviewer in Code                                                              | `unsupported`                                                                           | `unsupported`                                                                                             | `unsupported`                                                                                | `unsupported`                         |
  | `reviewVerdicts.allow`            | `unsupported`; an approval is not reported                                                                                         | `supported`                                                                                                                                                                                                                                   | `absent`                                                                                                                                                                                                                                       | `absent`                                                                                          | `absent`                                                                                                                                            | `absent`                                                                                | `absent`                                                                                                  | `absent`                                                                                     | `absent`                              |
  | `reviewVerdicts.deny`             | `supported`                                                                                                                        | `supported`                                                                                                                                                                                                                                   | `absent`                                                                                                                                                                                                                                       | `absent`                                                                                          | `absent`                                                                                                                                            | `absent`                                                                                | `absent`                                                                                                  | `absent`                                                                                     | `absent`                              |
  | `nativeSetup.subagents`           | `supported`; shown as a child run, each call through the parent's gate                                                             | `supported`; shown as child runs, their requests through the parent's approval path                                                                                                                                                           | `supported`; its `task` children shown as child runs, their requests through the parent's approval path                                                                                                                                        | `absent`                                                                                          | `varies`: `unsupported`, and on Mistral Vibe `supported` in Work and Code outside Plan, shown as child runs, its requests shown without a tool name | `absent`                                                                                | `absent`                                                                                                  | `absent`                                                                                     | `absent`                              |
  | `nativeSetup.webTools`            | `supported`; asks below Full access and marks the thread                                                                           | `supported`; off unless the setup has it on (`web_search = "disabled"`), each search marks the thread                                                                                                                                         | `supported`; `websearch` and `webfetch` denied unless the setup has them on, each call marks                                                                                                                                                   | `absent`                                                                                          | `varies`: `unsupported`, and on Mistral Vibe `supported`, its search and fetch off unless the setup has them on                                     | `absent`                                                                                | `absent`                                                                                                  | `absent`                                                                                     | `absent`                              |
  | `nativeSetup.skills`              | `supported`; a Project's skills only in a trusted Project                                                                          | `supported`; no Project skill switched off by path                                                                                                                                                                                            | `supported`; `.claude` and `.agents` skills, the `skill` permission asked                                                                                                                                                                      | `absent`                                                                                          | `varies`: `unsupported`, and on Mistral Vibe `supported`                                                                                            | `absent`                                                                                | `absent`                                                                                                  | `absent`                                                                                     | `absent`                              |
  | `nativeSetup.toolServers`         | `supported`; the account's servers, connectors, and plugins, a Project's `.mcp.json` held until trusted                            | `supported`; the person's servers and plugins stay on in Chat                                                                                                                                                                                 | `supported`; the MCP servers in the person's own OpenCode configuration, their tools following the level                                                                                                                                       | `absent`                                                                                          | `varies`: `unsupported`, and on Mistral Vibe `supported`, connectors included                                                                       | `absent`                                                                                | `absent`                                                                                                  | `absent`                                                                                     | `absent`                              |
  | `nativeSetup.hooks`               | `supported`                                                                                                                        | `supported`; the account home's hooks were never switched off                                                                                                                                                                                 | `unsupported`                                                                                                                                                                                                                                  | `absent`                                                                                          | `varies`: `unsupported`, and on Mistral Vibe `supported`                                                                                            | `absent`                                                                                | `absent`                                                                                                  | `absent`                                                                                     | `absent`                              |
  | `nativeSetup.projectCode`         | `supported`; also starts the Project's MCP servers                                                                                 | `supported`; outside Plan every Project folder is trusted, so it loads `.codex/config.toml`; Strict refuses one not allowed                                                                                                                   | `unsupported`; project configuration and plugins stay off                                                                                                                                                                                      | `absent`                                                                                          | `varies`: `unsupported`, and on Mistral Vibe `supported`, under its own folder trust                                                                | `absent`                                                                                | `absent`                                                                                                  | `absent`                                                                                     | `absent`                              |

  Which driver kinds each column covers, and how each may be used in a mode, as
  `providerCatalogCapabilities` in `@octant/domain` holds it. A runtime's Work and
  Code tools reach the models its connection check reports with tool use;
  Harness endpoints reach them only for models a person verified.

  | Column                    | Driver kinds                                                                                                                                 | Chat  | Work              | Code              | Agent loop       |
  | ------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------- | ----- | ----------------- | ----------------- | ---------------- |
  | Claude Code               | `claude`                                                                                                                                     | `yes` | `checked-models`  | `checked-models`  | `runtime`        |
  | Codex                     | `codex`                                                                                                                                      | `yes` | `checked-models`  | `checked-models`  | `runtime`        |
  | OpenCode                  | `opencode`                                                                                                                                   | `yes` | `checked-models`  | `checked-models`  | `runtime`        |
  | Pi                        | `pi`                                                                                                                                         | `yes` | `checked-models`  | `checked-models`  | `runtime`        |
  | ACP agents                | `kilo`, `devin`, `mistral-vibe`, `kimi-code`, `grok`, `goose`, `glm`, `gemini`, `copilot`, `cline`, `qwen`, `fx`, `antigravity`, `acp-agent` | `yes` | `checked-models`  | `checked-models`  | `runtime`        |
  | Ollama                    | `ollama`                                                                                                                                     | `yes` | `verified-models` | `verified-models` | `octant-harness` |
  | Harness endpoints         | `openai-compatible`, `anthropic-compatible`, `azure-foundry`, `amazon-bedrock`                                                               | `yes` | `verified-models` | `verified-models` | `octant-harness` |
  | Outside harness endpoints | `outside-harness-endpoint`                                                                                                                   | `yes` | `verified-models` | `verified-models` | `octant-harness` |
  | Oh My Pi                  | `oh-my-pi`                                                                                                                                   | `no`  | `no`              | `no`              | `none`           |

  The image profiles (`openai-image`, `gemini-native-image`, `bfl-image`,
  `ideogram-image`, and an outside package's `outside-image`) and the video
  profiles (`gemini-video`, `runway-video`, `fal-video`, and an outside
  package's `outside-video`) are not turn drivers and are not in the matrix.

  Where each provider is weaker than Claude Code and Codex:

  - **Codex** asks its questions only in its own Plan mode, which Octant's Plan
    runs it in; outside Plan a question the model would ask is not offered, as
    in Codex itself. It takes image input only when a model reports it.
    Compaction needs Codex 0.162.1 or newer.
  - **OpenCode** (first-class) is OpenCode 2 from 2.0.22; an older install,
    OpenCode 1 included, reports `incompatible` with the release required. It
    reports file changes and runtime compaction
    only from the release whose events and routes were read (2.2.0); an
    older release reports no file changes and compaction `unavailable`.
    It offers Octant's tools as `supported` only on macOS and Linux
    in the verified isolated configuration, which is the release and platform
    boundary, not a gap; on every other release they are offered as mixed at
    Full access and, outside Strict, to a Work or Code thread below it
    ([detail](design/provider-runtimes.md#octants-tools-outside-strict)). A runtime whose confined jail cannot serve a Git
    work tree is listing-only: models show, no turn is offered. Rationale: a
    capability is claimed only for a release whose server was read for it, and
    the file-change grants and the compaction wait below hold the claim to
    what the server reports.
  - **Pi** reports no user questions, file changes, diffs, or task progress,
    and offers Octant's tools only after its probe attests the tool bridge on
    the one release that bridge was read against.
  - **Mistral Vibe** is first-class and runs through the ACP bridge, so every
    ACP gap below applies to it. Its `vibe-app-server` is not adopted
    ([why](design/provider-runtimes.md#mistral-vibe-surface)); usage and
    context from verified `vibe-acp` 3.0.3 are read, and reading compaction,
    review, and questions from its own ACP extensions is allowed, not built
    yet.
  - **ACP agents** report ACP's standard usage: the prompt reply's tokens,
    a `usage_update`'s context and a US-dollar cost's growth
    ([Provider runtimes](design/provider-runtimes.md#usage-an-acp-agent-reports)).
    Mistral Vibe reports from verified 3.0.3 on (a later release
    unverified), its cumulative counters becoming per-turn deltas with
    provider cost absent
    ([Provider runtimes](design/provider-runtimes.md#mistral-vibe-surface));
    a spend ceiling leaves its older releases out and says so. They report no file changes or diffs, ask no user
    questions on Mistral Vibe and fx, resume only when the agent offers load or
    resume, and offer Octant's tools only on macOS and Linux when the agent
    serves HTTP MCP (Linux under
    [Provider reach Octant no longer narrows](#security-and-authority);
    built). fx is also refused in Chat and Plan.
  - **Ollama** carries the Octant Harness agent loop over the local service on
    literal loopback, like the harness endpoints: no provider approvals,
    questions, or file changes, Octant's tools per verified model (a model
    Ollama says takes no tools stays Chat only), and streaming, reasoning, and
    usage claimed only after a reply shows them. Unlike them it takes image
    attachments for a model Ollama reports with vision.
  - **Harness endpoints** carry the Octant Harness agent loop. They have no
    provider approvals or questions, claim streaming, reasoning, and usage only
    after a response shows them, and offer Octant's tools per verified model.
    Chat and Work compaction is the host's, not the endpoint's.
  - **Outside harness endpoints** are driver packages that do not ship with
    Octant ([Outside provider drivers](design/outside-provider-drivers.md)).
    Each cell is a ceiling: the bundled Harness endpoints' declaration, held
    by the host's clamp on every probe claim (`outsideDriverCeiling.ts`), which
    an outside driver's own claims can lower but never exceed, and Octant's
    tools reach only models the host itself verified, through a Verify tools
    request the host makes itself. An instance whose driver is not effective at
    the digest it binds (on every host but macOS, always) reports
    `driver-not-admitted` with no models and runs no turn.
  - **Oh My Pi** lists models and starts no session; its driver refuses
    `acquire`, so it never reaches a picker.

  Work at the shared level is not a capability row: it changes the session a
  driver acquires, not what the driver declares. Each provider runs a Work
  session as it runs a Code session at the same level (built, with Octant
  Shield answering a Work thread's approvals at Auto on every runtime):

  - **Claude Code** starts the Work session with its shell tool; Guarded asks
    per command, Reviewed uses its automatic mode or Octant Shield, Full access
    runs commands without asking.
  - **Codex** starts and resumes the Work thread with `features.shell_tool`
    and `features.unified_exec` on and its own approval policy for the level;
    Reviewed uses its own approval review or Octant Shield.
  - **OpenCode** stops denying `bash` and `task` in Work; the person's own
    OpenCode permission rules apply over the level. (`task` is to be allowed
    outside Plan at every level, per
    [the provider's own permission system decides](#security-and-authority);
    designed, not built.) It has no reviewer of
    its own, so Reviewed uses [Octant Shield](#octant-shield).
  - **Pi** starts with its shell tool; Reviewed uses Octant Shield there too.
  - **ACP agents**, Mistral Vibe included, get their `execute` requests sent
    to the person at Guarded instead of refused; Reviewed uses the
    agent's own auto-approve mode where it has one (Mistral Vibe) and Octant Shield
    otherwise. An agent whose shell runs in-process without a protocol
    request cannot be asked per command, so at Guarded and Reviewed it
    reports `unsupported` with that reason, in Work and Code alike; at
    Full access it runs.
  - **Ollama, Harness endpoints, and outside harness endpoints** carry the
    Octant Harness loop, which gains the shell port a Code harness thread has,
    under the same harness authority.
  - **Oh My Pi** starts no session, so nothing changes.

  A driver that cannot run Work at the level in force reports so and keeps
  the narrower behavior; it never runs commands under a weaker guard than
  the level names.

  `providerFeatureMatrix.test.ts` pins this section: every
  `ProviderCapabilities` field has a row, every non-image driver kind appears in
  exactly one column, the leading token of each cell equals the value in the
  driver's static capability block, and the mode columns equal
  `providerCatalogCapabilities`. It cannot see a refinement made at probe time
  (the words after the first token), nor the per-mode compaction and native
  artifact rows, which the drivers assign outside the static blocks; the
  conformance harness covers the compaction claim, the Claude driver's probe
  tests cover the artifact claim, and the rest is reviewed with the driver.

- **Host reads of a bound root.** Every read, listing, and search the host
  process makes in a Code checkout or Work folder (file reads, search,
  repository-test discovery, ACP client reads, file mentions, the Files panel,
  Side Chat reads, Canvas design images) and every Work write runs one confinement
  sequence: `lstat` the candidate, check a link's target, `realpath`, check the
  canonical path against the canonical root, then open that canonical path and
  require the handle's device and inode to be the ones resolution saw. Each
  step resolves the path afresh and `O_NOFOLLOW` guards only the final
  component, so an agent that flips an ancestor between a directory and a link
  to a host folder can make `stat` and the open both reach the host object; a
  rename loop on Linux read host bytes in roughly one attempt in fifty to one
  in a hundred on every such surface. The open must therefore itself land on
  the canonical path. On Linux the kernel's path for the handle
  (`/proc/self/fd/N`) must equal it. On macOS the open carries `O_NOFOLLOW_ANY`
  (macOS 11+, so every supported Apple Silicon host), and the kernel refuses a
  link in any component; a canonical path holds none. Any other platform
  refuses the open. The identity `stat` itself is read from such an open,
  because listings report its kind and size without opening the file: a path
  `stat` after the swap put a host file's size in the Files panel. An entry
  the host process cannot open is therefore not listed. Canvas refresh opens its source through the same open, so
  a link anywhere in that path refuses it too. Artifact mirror re-import reads
  its bundle the same way: the bundle must resolve inside the destination root
  it was written under, and the open must land on that path, because a plain
  read followed a mirrored folder swapped for a link to a host folder. Mirror
  writes and removals, including a thread or Project purge's removal of each
  Canvas's mirrored files, are held inside the destination root the same way.
  Creating the folders by path and then checking where they resolved compared
  a folder with itself, so a mirrored folder swapped for such a link received
  the bundle and its sidecars, and removing a renamed artifact's stale file or
  purging a thread's mirrored files deleted the host files of those names. A
  purge removes each path a mirror receipt names from under that receipt's
  destination root (the folder destination's stored root, used only while it
  still resolves to exactly that path, since such a folder can sit inside a
  checkout where the root itself can be swapped for a link; or the Project's
  checkout for a repository destination, whose receipt paths already begin
  with the destination folder); a re-import's recorded bundle path is removed
  only from under one of those roots. A refused or
  failed removal leaves that file and the purge goes on, so a planted link
  cannot make a thread impossible to purge. A mirror write takes Work's
  confined write: a file being replaced is opened where the open must land on
  its canonical path, and a new file and any missing folders are created
  relative to folders held open from the root down, one no-follow name at a
  time. A removal unlinks the name relative to a folder proved to sit at its
  canonical path: on Linux under `/proc/self/fd/N` of a proved open; on macOS,
  which offers Node no descriptor-relative unlink, from a child process whose
  working directory `/bin/pwd -P` reports at that path. On macOS a folder
  create that loses a race against such a swap can leave one empty folder in
  the host folder; no file is written or removed there. A global-folder
  destination's root is held to its stored path as the export folder's is. The
  chosen folder is stored by its real path (a folder named through a link, or
  one not created yet, by where it resolves), and a materialization whose root
  no longer resolves to exactly that path is refused as an unavailable
  destination before anything is written or removed. A folder stored earlier
  by a path that is not its real path, and the host default
  `<default folder>/Artifacts` under a default folder stored as typed through
  a link before the default folder was stored by its real path, refuse the
  same way until a folder is chosen again. The refusal is journaled in the
  mirror receipt, which records the refusal reason, and the mirror settings
  read reports it for the Project (see the artifact mirror under
  [Persistence](#persistence)), because a receipt nothing on screen read left
  a mirror that stopped writing with nothing shown. The default folder is
  stored by its real path when it is chosen, and until one is chosen it sits
  under the home folder's real path, so the host default holds to the same
  rule. The inside-home check for a mirror, export, or synced replica folder
  and for the default folder compares real paths on both sides: folders are
  stored by their real path, so where the home folder is itself a link
  (some Linux hosts) a home compared as written refused every newly chosen
  folder, and a link inside home that leads out of it is outside home.
  Resolving the root afresh
  for each use let a folder inside a checkout, swapped itself for a link to a
  host folder, receive every write the confinement above then held inside the
  link's target. A missing root is created on demand only beneath a folder
  still at its own real path; a swap between that check and the create can
  leave one empty folder in the host folder, never a file. Removals and
  re-import stay anchored on the stored path through the confined operations
  above. A
  checkout's `.git` marker is read through the same open; see the confined Git
  rule for the linked-worktree pointers it leads to. The managed-worktree
  identity check, the folder browser's repository test, and managed-clone
  verification never read a marker themselves: Git reads it, and each acts only
  on an answer it checks again (the gitdir's backlink and an unchanged marker
  inode, a reported top level equal to the browsed folder, a common directory
  inside a staging folder Octant created), so a swapped marker yields a refusal
  rather than host bytes or a grant. A Linux listing enumerates the held directory through
  `/proc/self/fd/N`; a macOS listing resolves the path once more, so every name
  it yields is re-resolved and a name present in both the root and the
  swapped-in folder is the remaining residual there. Hard links are not
  refused. On Linux a top-level exclusive create that loses the race can leave
  one empty file at the swapped-in location; it never receives bytes.
  Work renames and deletes, and the native harness's `write` and `edit`, act
  the same way. Each runs after its containment check and authority decision,
  on the canonical path the check returned, and a path `rename`, `unlink`, or
  `writeFile` resolved the ancestors again: an ancestor swapped for a link to a
  host folder in that window moved, removed, or wrote the host file of that
  name from the unsandboxed server. A Work rename stays within its directory
  and renames relative to that directory proved at its canonical path (on
  Linux under `/proc/self/fd/N`; on macOS by `mv -h` from a child whose working
  directory `/bin/pwd -P` reports at that path, refusing first when the new
  name is an existing folder, which `mv` would move the entry into), and a
  delete removes the name
  as a mirror removal does. A harness write or edit takes Work's confined
  write: an existing file is opened where the open must land on its canonical
  path, and a new file and any missing folders are created under the existing
  contained folder held open, one no-follow name at a time, with the mode a
  plain write gave a new file. A write that cannot be proved is refused and
  writes nothing; another platform refuses all of them.

- **ACP client capabilities.** ACP client filesystem and terminal effects are
  executed by Octant inside the Code confinement, with bounded reads, writes,
  terminal lifetimes, and output. Terminal requests with direct `args` use
  direct argv; requests without `args` run their command line through the
  confined shell. Writes are placed through a confined process, and execution
  posture is re-checked for every write and terminal creation.
  Provider terminal overlays cannot replace `TMPDIR`, `PATH`, or `HOME`.
  They are journaled as app-managed tool events, refused in Plan mode, and
  governed by the thread's execution posture together with provider-approved
  permission; the ACP provider does not gain a second permission prompt or a
  path outside the bound checkout. These capabilities are offered whenever the
  driver reports `acpClientCapabilities`, independently of whether the
  app-managed HTTP MCP bridge was negotiated.
- **Project terminals.** A person may open a terminal for a Code Project with
  no thread. It is the person's shell, not an agent's: no provider, tool call,
  AgentRun, or thread can address it, read its output, or type into it, and
  nothing it prints enters a prompt. An active Work or Code Project has one;
  a Work window shows it once the person turns on the Project's **Developer
  tools**, since a terminal is a developer surface, not authority (the host
  serves a Work Project's terminal either way, as Work's shell is not the
  switch's to grant). A server Work Project instead uses the explicit
  person-operated SSH terminal in its bound Settings row, with Developer
  tools required throughout its lifetime; its Full remote posture and exact
  window/registry/binding checks are owned by
  [Server Projects](design/server-projects.md#threads). It confers no task
  authority and a closed SSH session is not proof all remote programs ended.
  Chat has no root. A local shell runs at the
  Project's bound root at its current binding revision (the Project's own
  folder, never a thread's managed worktree) through the same confinement a
  Code thread's terminal gets, with its own shell state and no credential
  references. Only the person, at a local window whose workspace holds that
  Work or Code Project or at a paired device that reaches it, may start, attach to, type into, resize, or stop it. That is the
  user-initiated terminal the Code policy already lets a local person open in
  an approval-gated thread without a prompt, so it asks for none and reaches no
  further than that thread's terminal. A paired device uses it as the local
  person does (maintainer decision, 2026-11-12). Built: a device that acts as
  the person ([Paired devices act as the person](#security-and-authority))
  starts, attaches to, types into, resizes, reads and stops a shell in a
  local Work or Code Project it reaches. Its start is journaled with the
  device as actor, and the host ends it as `authority-revoked` once the
  device that opened it is revoked, signed out or expired, whoever else is
  showing it: when the revoke commits to the journal, at the next command on
  the shell, or at a check every 15 seconds. A device going quiet does not
  end its shell, so a command started from a phone keeps running after the
  phone locks (maintainer decision, 2026-11-30). _Rationale:_ this replaces
  the rule that ended a device's shell as `transport-lost` after a minute
  with no command from it. Ending it a minute after the last attached device
  went quiet was considered and rejected, because a command started from the
  phone would still end when the phone locks. A shell left running is never
  out of reach: the person picks it up or stops it from any of their windows
  and devices. Worktree setup stays at a window. The host answers a
  device's saved-action run and its shell in a server Project as it answers a
  window's, and no phone or paired-browser screen offers either yet. A device the hub's
  roster introduced is refused: a remote Code terminal is gated as an agent,
  and a Project terminal has no thread to hold that approval.
  **Picking a shell up** (maintainer decisions, 2026-11-30; built). A plain
  shell the person opened in a local Project can be continued from another
  of their windows or devices. The `list-running` command tells a local
  window that holds the Project, or a device that acts as the person, the
  Project's running shells, each with where it was opened: the asker itself,
  a window on the computer, or a paired device by the name the host holds
  for it. Either may then attach to one, read its bounded recent output,
  type into it, resize it and stop it. Nobody else is told of a shell or
  reaches one: a device below Full, a hub member that is not an owner
  device, and an agent grant are refused as before, and no window or device
  learns of or reaches a shell of a Project it cannot open. A device session
  that is no longer current picks nothing up. A saved action's run, a
  provider program's terminal and a login on a server (a server Project's
  shell) stay with the window or device that opened them and are named to
  no other. One of those that a device opened still ends as `transport-lost`
  after a minute with no command from that device: only the session that
  opened it reaches it, so without that rule it would run on with nobody
  able to read it or stop it. A shell shown in several places is the size of
  whoever typed into it last: a `resize` from a window or device that is
  only watching is remembered and applied when it types. Every view of a
  shell answers a program's questions to the terminal by itself (where the
  cursor is, which terminal this is, a colour, focus). The host sends the
  shell only the answer of whoever typed last and never counts an answer as
  typing, so a program gets one answer and a view that only watches does not
  take the size by answering. A view that draws a shell's past output
  (picking it up, or a card back in its slot) answers none of the questions
  in it: they were asked of whoever watched then, and the view drawing them
  may be the one that typed last. The one exception is the opening of a
  shell that view just started, which may still be waiting on its answers
  (fish waits about two seconds to learn which terminal it has); it is
  answered once. A stop is journaled with whoever
  stopped the shell as actor, and every other end with whoever opened it.
  Each client lists the running shells in its terminal tool, with no screen
  of their own: under This Project in Zen's Add terminal on the desktop, in
  the paired browser's Project tools, and in the phone's terminal sheet.
  Closing the phone's sheet or the paired browser's panel stops no shell,
  one it opened included, so a command started there outlives the view;
  every view of a shell has Stop terminal, and the shell stays in the list
  to pick up or stop (maintainer decision, 2026-12-01). A start whose shell
  opened only after the sheet or panel had gone is still stopped, because
  the person never saw it. A window's Quick tools panel still stops a shell
  it started when the panel closes, and a Zen card never stops its shell on
  close. The shell runs under the posture a new thread
  in the Project starts with, approval-gated or Full access where a Code
  Project remembers it (a Work Project's terminal is approval-gated); Plan never applies, because nothing plans in it. Built: outside Strict the terminal runs unconfined, a Work Project's included, read at each start from the task's Strict value for a terminal opened for a Work task, else the Project's (its own default, else its mode's Settings default); a terminal on a Plan checkout stays read-only ([Octant adds no restrictions of its own unless Strict is on](#security-and-authority)). Who is
  asking, the Project, and the binding revision are checked before every
  command, and a shell that cannot be picked up answers only the window or
  device session that opened it. Its lifecycle is journaled on its own
  `project-terminal` aggregate (`code.project-terminal-started@1`,
  `code.project-terminal-ended@1`); its output stays in the host's bounded
  in-memory transcript and is never journaled, because it belongs to no
  thread's record. Archiving the Project or relinking its root ends every one of
  its terminals as `authority-revoked` at once, and a command that finds the
  Project inactive or rebound ends the terminal the same way. A host restart
  ends a terminal still recorded as running as `host-restarted`, since its
  process did not survive.
- **Provider terminals.** A Code thread's `start-terminal`, and a Work task's
  Project terminal `start` (with its `workThreadId`), may ask for
  `program: "provider"`. The host then resolves the thread's provider's own
  command-line program with the account binary, folder and launch environment
  its turns use at the thread's Strict value, and runs it in place of the
  interactive shell, in the thread's folder: Claude Code and Codex through
  their tooling account, and an ACP agent whose profile names `interactiveArgs`
  (Google Antigravity's `agy`, Gemini CLI's `gemini`, both bare) with the
  environment `sanitizeAcpEnvironment` builds for its launch, less the guards
  that only keep the piped ACP stream clean (`PROTOCOL_STREAM_GUARDS`:
  `NO_COLOR`), on the home a turn of that thread runs on (the person's real
  home outside Strict where the profile's sessions stay in one place, else
  its managed home;
  [Provider runtimes](design/provider-runtimes.md#the-home-an-acp-agent-runs-on)),
  with its host sign-in folder's variables, and no API key. A Work task's start journals `program: "provider"` on
  `code.project-terminal-started@1` (optional; absent is a shell), and a Zen
  card pinned for it records the same, with the program's name, from the
  host's answer. A Work task's runs
  by the same rule below in mode `work`, at the task's own level rather than
  the Full access a plain Project terminal takes outside Strict. It runs the
  way the thread's turns do (maintainer decision, 2026-11-21): where a turn
  runs without Octant's sandbox (`providerHoldsLevelWithoutSandbox`: Work or
  Code outside Strict, outside Plan, with no kept Full-access sandbox and no
  chosen sandbox policy), the program starts with no confinement wall and no
  egress proxy, on the provider's own approvals. Under Strict, or where the
  thread kept its sandbox or a turn holds a chosen sandbox policy, it starts
  under the thread terminal's confinement, unwidened: an account folder
  outside the thread's folders stays unwritable there, so a program that must
  write it can fail to sign in, and the person opens it outside Strict
  instead. On Linux the confined shell's `HOME` is its own state folder and an
  account folder outside the thread's folders is not mounted at all, so a
  program there starts as on a fresh machine. Windows has no Octant terminal
  sandbox, so a provider terminal that would start confined is refused there
  rather than opened unconfined: under Strict, including verified Codex at Full
  access, whose turns the Windows AppContainer sandbox runs, and for a thread
  that kept its sandbox, whose turns Windows refuses. The command names no
  program, path or variable. The host refuses the start, and any write to such a
  terminal, for every caller but the person (their local window or a device
  they paired), before any approval is consulted, since keystrokes there
  reach the provider past Octant's approvals (a Work task's is a Project
  terminal, which already admits only the person). Plan, a Project on a
  server, a Browser grant, a Project terminal with no Work task, and a
  provider with no program are refused. Its output follows
  the thread terminal's replay path and never enters the conversation,
  transcript or usage ([Workspace: provider terminal](design/workspace.md)).
- **Project actions.** A Work or Code Project keeps up to twelve named
  actions on its record: a unique name, a one-line command and a relative
  directory. The person saves the list from the Project overview through the
  existing versioned Project events; a paired device saves and launches them too
  (maintainer decision, 2026-11-12; not built yet: today paired devices cannot).
  Suggestions from package scripts and Makefile targets remain read-only until
  confirmed. Running first previews the host-resolved folder and branch.
  A task with a recorded working-folder choice defaults to that approved folder
  and relative subdirectory; a legacy Code thread defaults to its active checkout.
  The Project folder and approved extra folders remain explicit choices. A selected extra folder
  is shared, not a child worktree. A Project-level run uses the Project folder.
  Changed checkout identities, revisions, bindings, task authority or saved
  commands refuse stale launch. Plan never starts an action. A task-bound run
  stops when its task, checkout or execution authority is revoked.

  `start-action` launches a fresh command process under the existing terminal
  confinement and sanitized environment, not input into a running shell.
  Server Projects instead resolve actions and task identity on their server
  and use dedicated, explicitly reviewed SSH runs with no OS confinement;
  see [Server Projects](design/server-projects.md#threads). Their remote completion
  remains uncertain after connection loss or Stop. The
  request names a saved action and checkout identities, never executable text.
  Its terminal start is journaled before launch; a repeated request identity,
  including after host restart, never starts another process. The legacy
  `run-action` command refuses rather than writing into an existing shell.
  Output, completion, exit status and cancellation use the terminal lifecycle.
  The action dialog stays beside the task without entering Zen; **Open terminal**
  is the explicit handoff to that view. Closing the dialog leaves the run alone;
  the window retains its run identity in session storage and reattaches on
  reopening, with host authority checked again. A lost response is unknown,
  never automatically retried. Preparing a new run is an explicit decision;
  an interrupted run is never restarted by reopening or restarting the host.

- **Project hooks.** The person configures up to ten named hooks in a local
  Work or Code Project window. The host journals the setting on the Project.
  Paired devices can read a thread's results through its usual read authority.
  A routine, an agent grant, or a window outside the Project cannot change the
  setting. Chat, server Projects and Plan have no hook execution.

  An enabled after-turn hook uses the settled turn's Work file observation or
  Code checkout comparison. No recorded file changes means no trigger. The
  observation describes changes during the turn and can include another
  writer. Stopping a turn stops its automatic continuation. A manual hook
  runs from the open thread at the person's local window. A before-commit
  hook runs inside the serialized Git commit operation, after the staged
  selection is verified and before Git changes the index or commit. A failed,
  refused or timed-out blocking check refuses the commit. A reporting check
  records its result and the commit can proceed if the staged state still
  matches. Commits issued by a provider or person in a shell do not pass
  through the Octant commit operation.

  Each command starts in the Work Project's bound folder or the Code thread's
  checkout. It uses the offline benchmark check shell with a read-only
  workspace and a private writable temporary home. The runner never receives
  a request's tool grants, cloud or SSH credentials, or network access. This
  boundary protects host authority, secrets and the staged state the person
  reviewed, including at Full access. An unavailable OS confinement backend
  refuses the command. The journal keeps the redacted first 8 KiB of each
  result along with its hook, trigger, turn or operation and outcome.

  An after-turn prompt, or a failure configured to ask the agent to fix it,
  can start a follow-up at the same thread's current level through ordinary
  admission. Command output is framed as outside content and its taint is
  recorded before delivery. A chain runs at most two host-started follow-ups
  per person turn. The limit preserves the person's authority over unattended
  work and each turn still obeys spend ceilings, Plan and host-started tool
  restrictions. A refusal or a reached limit is visible with the result.
  Provider-native hooks remain subject to the runtime's own settings.

- **Worktree setup.** A Code Project may designate one saved action as its
  optional worktree preparation recipe. The person reviews the command and
  relative folder before enabling automatic use. Each new managed worktree
  records the reviewed recipe separately from its Git readiness. The first
  agent task waits for preparation; child runs use their admitted task access.
  Plan and tasks without shell/write authority cannot execute setup. A child’s admitted network ceiling remains enforced. Enabling a recipe does not grant wider access.
  The shared confined process runner owns the recipe's shell, bounded output,
  ten minute timeout, cancellation and descendant cleanup; an existing task startup ceiling may end automatic child preparation earlier. Its environment is
  allowlisted; no secret files, arbitrary credentials or parent environment are
  copied. The recipe folder resolves inside the new checkout. A changed recipe
  or revoked task authority refuses launch and cancels an active preparation.

  Pending, running, succeeded, failed, cancelled, interrupted, skipped and
  uncertain cleanup are separate recorded states. Running is journaled before
  spawn. Retry carries a durable decision identity; replay never starts it again, even after another attempt or host restart. Failure needs an explicit Retry or Skip in **Worktrees → Setup**, beside
  the task; child checkouts are selectable there. A skipped preparation stays
  visible. Restart first reconciles owned processes, then exposes interrupted
  setup without replaying it. Unconfirmed descendant cleanup blocks Retry and
  Skip. Failed startup reconciliation leaves the host usable and refuses setup
  launches and Skip until cleanup is confirmed and the host restarts.
  Output is a bounded host-lifetime tail, not journal content, and is
  unavailable after restart. The recipe’s ordinary action button opens this same lifecycle for a managed checkout, avoiding an independent second preparation. A new recipe does not retroactively alter an
  existing worktree's recorded recipe.

- **Terminal Browser grant.** A person may start a Code thread
  terminal with a Browser grant, so a provider CLI they type there can drive
  that thread's Browser and nothing else. It is off by default, asked for per
  terminal, and honored only from the person, at a local window or a paired
  device: a routine or an agent is refused and no terminal starts (maintainer
  decision, 2026-11-12; not built yet: today a paired device is refused too). Only an active Code thread has
  one; Work has no thread terminal, and the Project terminal cannot ask. The host mints a
  grant bound to one host run, thread, terminal session, and window, holds it in
  memory only, and starts the terminal with two variables through its brokered
  credential path: the address of a loopback endpoint of that grant's own
  (unguessable path, bearer token, `Host` check) and the token. Calls run as the
  thread through the same Browser tool set a managed turn gets, so the per-action
  policy, origin approval, taint, and Plan refusal are unchanged, no screenshot is
  kept as a thread capture, and the desktop bridge secret is never involved.
  The grant ends when the terminal closes, the person switches it off, the
  thread is completed, archived, or purged, its window loses authority, or the
  host stops; a revoked or unknown grant answers every call `unauthorized`. Issue
  and end are journaled without the token or address. The window switches a
  terminal on with a restart the person confirms, shows the state the host
  reports, and shows the first effect on an origin as a request from the
  terminal, not from the thread's agent. The packaged macOS app ships an
  `octant` that runs only `octant mcp`, with the app's own executable in Node
  mode; a granted terminal, and no other, starts with its folder first on
  `PATH` and may read that folder and the app runtime it starts with, nothing
  more. Detail is in
  [Terminal Browser grant](design/terminal-browser-grant.md).
- **Terminal output paths.** A Code thread terminal's output reaches a window by
  two paths with different jobs, so latency and durability do not share one
  setting. The _record path_ writes what the shell printed to the evidence store
  and the thread's operation journal, coalesced to at most one write per 50 ms
  per terminal (the first output after a quiet window is written at once), under
  the unchanged bounds of 64 KiB per chunk and 8 MiB per transcript. That cadence
  is what keeps a flooding shell away from the evidence store's global
  100,000-entry ceiling, past which the write is refused and the shell is closed:
  about 83 minutes of unbroken flood. It is a property of the record path alone;
  no reader can move it. The _live path_ is a held, read-only
  `GET /api/code/terminals/live` stream of newline-delimited frames
  (`threadId`, `checkoutId`, `terminalId`, and an optional `afterCharacters`),
  fed from the host's in-memory transcript at one frame (16 ms, first output
  after a quiet window sent at once) and never written to the journal or the
  store. A frame carries the text, whether it `replace`s what the window holds,
  the terminal's absolute character offset (`characters`), and the shell's state.
  A frame's text is at most 64 KiB of UTF-8, counted in encoded bytes rather
  than characters, so CJK text and emoji are bounded the same as ASCII. Output
  longer than that is split across consecutive frames in order, never inside a
  character or a surrogate pair; each frame's `characters` is the offset its own
  last character ends at, so a window that drops after any frame resumes
  exactly there, and only the last frame of a publish carries the shell's state.
  A publish of more than 64 Ki characters, or a reader that fell more than eight
  frames behind, is sent the bounded tail of the transcript as a replace, not
  every step it missed.
  The journal stays authoritative: reload, export, and a window whose live
  stream is refused or absent (a host without the route, a restarted host) read
  it exactly as before, and a window that attaches reads its replay from it
  first. Live frames and journal entries are cut from the same transcript, with
  the same redaction and the same hold-back of a credential prefix still
  arriving, so a window sees the same bytes by either path. A window with no
  offset starts from the transcript's current tail as a replace; a window that
  lost the stream resumes from the `characters` of its last frame and is sent
  only what it missed, or the tail as a replace when the host no longer holds
  that offset. A window may therefore see output that was never journaled: up
  to one record window (about 50 ms) of it before the journal catches up, and
  any the evidence store refused when it closed the shell. The journal is the
  record; the live path is only how fast a window sees it. A window that also
  reads the journal names that operation, so the host does not collect its
  journal as one nobody reads while the window is reading live. Authority is the
  terminal's own: opening the stream passes the
  check that reading the terminal's state passes (the window that started the
  shell, for the thread and checkout it belongs to, an active thread, a Project
  the window can open, an available checkout), before the stream exists so a
  refusal is a status. The host proves it again every second the stream stays
  open and ends the stream when it fails, when the window's capability is
  revoked (including while the shell is still launching, and without waiting
  for the reader), when the shell is stopped or exits (the last frame carries
  the state), or when the client leaves. A terminal holds at most four live
  streams, and a window sixteen. A paired device's rechecks use the admission of
  the request that opened the stream, which lasts as long as its connection and
  its Project stays active. The route is a read, so a paired device
  reaches it under the read authority of its window and sees only a terminal
  that window owns. Project terminals are unchanged: their output is never
  journaled and a window reads it from the host's transcript by offset.
- **Terminal shell configuration.** On Windows a terminal opens the shell
  Settings › Code › Terminal shell names, only at Full access (the
  [Windows sequence](#current-release-boundary), step 3). On macOS a thread or Project terminal is
  the person's login shell (`-l`), and its read roots add, read-only and only
  where they exist, the shell's rc and login files, the framework trees they
  source, and the tool homes PATH points into, each listed in
  `apps/server/src/code/terminalProcessPort.ts`. The rest of the home stays
  enumerated as denied and writes stay in the bound root and the shell's own
  state directory. A file is named wherever a file is enough. A directory is
  granted only when the tool reads it as a tree: a framework (`~/.oh-my-zsh`,
  `~/.config/fish`) sources files throughout it, and a version manager's shims
  resolve to toolchains elsewhere in its home (`~/.local/share/mise`,
  `~/.asdf`, `~/.pyenv`, `~/.rbenv`, `~/.volta`, `~/.nvm`, `~/.bun`,
  `~/.rustup`), so naming only the shim directory still breaks every command
  behind it. No listed directory is where a tool keeps credentials; a home that
  shares its directory with one is granted by its executable subdirectory
  (`~/.cargo/bin`, never `~/.cargo`), and credential homes such as `~/.ssh`,
  `~/.aws`, and `~/.config/gh` are never listed. Homebrew and other prefixes
  outside the home are already readable. A path a rc sources that is not
  listed fails at the prompt as a permission error rather than widening the
  grant; adding one is a change to the list under this rule. On Linux the
  shell's HOME is its state directory with a minimal rc, so none of this
  applies there.
- **Project browsing contexts.** A person may open a browser for a Work or Code
  Project with no thread, under the same separation: it is the person's
  browser, never an agent's. Its page lives in its own isolated, ephemeral
  context unless the person chose a Browser profile for it, registered with the browser runtime under an owner id derived from
  the Project (never a thread id), so no thread's surface can attach to it and
  no thread's origin approval carries into it. A separate Project browser
  service owns these contexts; the agent's browser tools resolve contexts only
  through the thread-owned automation service, which never sees them, and the
  runtime is handed only the page action, never an authority. Only the person,
  at a local window whose workspace holds that Project for its mode or at a
  paired device that reaches it, may open, read, or close it (maintainer
  decision, 2026-11-12). Built: a device the host's own person paired opens,
  reads and closes its own Private page for an active Work or Code Project;
  the page belongs to the device's scope and closes when the device is
  revoked or expires. A profile page, which opens in the desktop's native
  Browser with the person's sign-ins, opens only at a window, and a device
  the hub's roster introduced is refused, because a Project page has no
  thread whose approval could stand in. It opens only http and https addresses; a
  page on the same site takes a new address in place, and another site starts
  a fresh context whose allowlist is that site. It carries the host's usual
  session ceiling and is not journaled, like a thread's browsing context.
  Archiving the Project, relinking its root, turning its mode off, the window
  moving to another Project, or the window's authority ending closes it. On the desktop app the page is a live native view; elsewhere the
  host drives a headless page and shows its picture.
- **Parallel thread pages.** A thread's Browser page is reachable only through
  that thread: its agent tool, a subagent's, and a terminal grant are each built
  for one thread, and the automation service refuses an agent action that names
  a context another thread owns, though the two threads of a Project hold the
  same authority. Actions queue per context, never across contexts, on the
  headless and the desktop Browser. The list of a Project's live agent pages is
  a server route for a window that holds the Project and the thread: it returns
  names (page title and host, thread id and title, whether an agent drives it)
  and never page text or a picture; a paired device reads the same list
  (maintainer decision, 2026-11-12; built for a device the host's own person
  paired; a hub-introduced or restricted device is told only that a
  stored-profile page exists).
- **Browser profiles and extensions.** A Browser page is Private (in-memory,
  per browsing context) unless the person, at a local window or a paired device, puts it in their
  Project's persistent profile or the host's Personal profile; a profile page
  opens only in the desktop app's native Browser, never headless. Octant never
  opens another browser's profile in place. The Work and Code agent adapters
  accept a stored profile request and the task's journaled default profile;
  neither grants access by itself. An agent reads or acts on an origin in a profile page only after a site approval naming the profile;
  a paired device uses profile pages and answers their site approvals as a local window does (maintainer decision, 2026-11-12; built for a device the host's own person paired; a hub-introduced or restricted device is still refused on profile pages). A managed child, named routine
  or selected terminal session may use an existing sign-in only through an
  explicit grant from the person, "this routine or child may use this profile on
  these sites", which is persistent and survives a host restart and an app
  update (maintainer request, 2026-11-12). It keeps its reviewed expiry and
  its host/recipient/model/authority/profile/HTTPS binding, and is restored
  only when a clean host close journaled it as still live; a terminal's
  permission ends with the host. Not built yet: a restored grant takes no
  lease on the background native owner. It is
  revalidated before effects and observations; it owns its context and receives
  no parent authority or transfer permission. See [delegated sessions](design/browser-profiles.md#delegated-sessions).
  A hub-introduced or restricted device sees only that a signed-in page exists.
  The person signs out of a profile (closing its pages and removing its storage)
  at a local window or a device they paired (the host admits a person-paired
  device; the phone has no control for it yet), and the host journals
  that it happened without naming a site or
  a cookie. The person may also import another browser's cookies into one
  profile, only by picking a browser and profile in Settings: the host reads a
  copy of that browser's cookie database, asks macOS for the browser's cookie key
  through its own Keychain prompt (a refusal imports nothing), verifies each
  decrypted value against its host, and hands the cookies to the desktop app's
  store without logging, journaling, or returning them; the journal records the
  source, the profile, and counts. The import may be limited to one site and its
  parent domains, which the journal records only as a flag. Purging a Project
  clears its profile with its other data. Browser extensions install only from an
  unpacked Manifest V3 folder chosen with the native picker, or from a copy of
  an extension in another Chromium-family browser on this Mac that the person
  picks in Settings (the native picker needs a local window; the host copies it under
  `browser-extensions/<id>/` and journals the install), start disabled, are
  enabled per profile after the person reads what they can read and change, and
  never load into a Private page; an update that asks for more turns off
  everywhere until reconfirmed, and the desktop app loads them into the profile's
  Electron session, with `chrome.tabs` for the profile's own pages and
  `chrome.action.onClicked` answered by the app. A signed-in page's approval from a phone-started turn is answered on that phone or at any window or paired device that may drive the thread
  (maintainer decision, 2026-11-12; a browser the host's own person paired reads and answers it; a hub-introduced or restricted device never sees it), and a kept screenshot's record names the profile. Detail is in [Browser profiles and extensions](design/browser-profiles.md).
- **Side Chat reads.** A Side Chat may read its source thread's transcript,
  state, and files; it never inherits the source's Work or Code execution
  authority. The file tools (`octant_side_chat_list_files`,
  `octant_side_chat_search_files` for Code, `octant_side_chat_read_file`)
  are the only tools it gains beyond the Harness advice tools of the parity checklist, and
  it is never offered a task list, goal, question, or delegation tool. The
  host tools an ordinary Chat thread is offered are withheld from it too:
  side tasks, images, Canvas, past threads, Computer, the `#thread`
  dialogue, and child agents (`withheldFromSideChat`). They once reached
  every Side Chat only because it shares Chat's tool composition, which put
  Computer and paid image jobs in a lane that only reads. Before every call the host checks that the
  sidecar link still exists and that the caller's window can still Open the
  source, and the call then runs through the same host read the Files panel
  uses (Code's checkout listing and search; Work's folder listing and
  confined read), which re-authorizes the window against the source's root. A
  Code read goes through `CodeService.readFile`, the same checkout authority
  and confinement sequence without the desktop file helper that the editor's
  open needs, and Code calls wait briefly while the host is still resolving a
  `waiting` checkout. Paths are relative and confined; results are bounded and recorded as
  external content like other app-managed tool results. There is no write,
  shell, Git, or network tool, and a provider that cannot take app-managed
  tools gets none and is told the files are unreadable. The `#thread`
  dialogue tool is refused for a sidecar, in both directions, before anything
  reaches the target.
- **Subagents.** Child runs receive equal-or-narrower authority, clamped
  server-side; Code children require a verified isolated worktree receipt.
  A managed child, whether driven by Octant's harness or a provider harness,
  receives `octant_canvas` bound to the workspace and Project the host resolved
  for that run. The model cannot name a path. Create and revise succeed only
  inside that scope; another Project or an unresolved checkout is refused, and
  the child run is the author. A Code child's scope is the managed worktree the
  host allocated for that delegation, found through the same receipt lookup that
  allocated it and valid only while that receipt is ready and still names the
  worktree the run was admitted with; a child's worktree is never a journaled
  thread checkout, so none is required. A provider transport that cannot carry
  app-managed tools fails the start with a typed reason rather than dropping
  the tool. A managed child also inherits its parent's other Octant tools,
  each built again from the child's own run, workspace and level and checked
  on every call against the parent's live grant, tool constraints and Project,
  so a child never gets a tool its parent was not offered, never acts under
  the parent's identity, window or grants, keeps every approval the lead
  would need, and is offered no tool that asks where nobody can answer.
  Whatever it starts (a terminal, a debug session, a device, a desktop
  action) is stopped when its run ends or loses its grant; the tools that act
  for the thread itself are never inherited
  ([detail](design/agent-tools.md#child-runs)). For the key providers the rule is that their native
  subagents are on ([Key providers run as themselves](#providers)): Octant
  journals and shows each native child run the provider reports, its tool
  calls reach the same approval path as the parent's at the parent's level,
  and a provider whose children would bypass that path gets them only at
  Full access. Built for Claude Code: a session with subagents on offers its
  `Agent` tool, journals each subagent as a `child-agent-activity` run from
  start to finish, sends every call a subagent makes through the same gate
  at the parent's posture, and marks the thread for a subagent's web read.
  Built for Codex at every level: with the person's setup on, the
  app-server is leased without the switches that keep its subagents off
  (`features.multi_agent`, `features.multi_agent_v2`, `agents.enabled`;
  memories stay off), each started agent thread is shown as a
  `child-agent-activity` run from its `collabAgentToolCall`, and a web
  search on an agent thread marks the parent's thread. A subagent's
  approval and app-tool requests arrive on its own thread id and are
  answered through the session that owns it, under that session's level,
  mode, and Project confinement, within its turn; one heard when no turn of
  the owner's is running, or still waiting when that turn ends, is refused
  (an approval declined, a tool call failed), never left waiting. Rationale, read from the codex-cli 0.164.0
  source: a spawned agent copies its parent turn's approval policy,
  reviewer, working directory, permission profile, environments, and app
  tools, and the app-server attaches every new agent thread to each
  connected client, so the child asks exactly where the parent would and
  the request reaches Octant. A request sent while no connection of the
  owner's is listening waits until Codex closes that agent; it is never
  approved. With the account's setup off, the resolved setup has subagents
  off unless the thread chose On, the Work or Code Project lists Codex, or
  a Work or Code thread runs at Full access, and a thread's Off turns them
  off everywhere; there the app-server is leased with those switches set
  false, so Codex's own subagents never start. Built for
  OpenCode: each session its `task` tool delegates to is shown as a child run,
  and a permission or question request from it reaches the person through the
  parent's own approval path and is answered in the child's session; its web
  reads mark the thread. Built for Mistral Vibe in Work and Code outside
  Plan, at every level there, with the person's setup on: the launch unsets
  `VIBE_ENABLE_SUBAGENTS`, and with it `VIBE_AGENT_PATHS`,
  `VIBE_INSTALLED_AGENTS`, and `VIBE_ENABLED_AGENTS`, so a subagent may run
  as one of the person's own custom or installed agents; Plan and Chat keep
  `VIBE_ENABLE_SUBAGENTS` `false` and the agent allowlist. A call whose
  `_meta.child_session_id` names a child is shown as a child run. Read from
  the 3.0.3 source: Vibe forwards a child's permission request to the
  parent's `session/request_permission` naming only the child's own history
  entry, which the parent's updates never announced, so the approval says
  Vibe names no tool and the thread's level decides it, and a custom agent
  may approve its own tools as in Vibe itself (maintainer decisions,
  2026-11-14; [detail](design/provider-runtimes.md#key-providers)).
- **Canvas design images.** A design frame never loads anything itself. The
  server resolves the images a design declares on every read, through the
  authorized Canvas read and under the version's mode, Project, and thread: a
  Chat Project reaches only images generated in its own threads, a Chat
  thread outside every Project only images generated in that thread, and Work
  and Code files pass the Work confinement sequence. Only sniffed raster images
  within the per-image and per-design budgets are returned, the renderer
  inlines them as `data:` images, and the journal holds references only
  ([Canvas HTML frames threat model](security/canvas-html-frames-threat-model.md), F5).
  An image block that draws a generated image resolves through the same read,
  as one declared image ([Canvas: Image block](design/canvas.md#image-block)).
  A share copies the images its version displays, resolved the same way when
  the share is made (maintainer decision, 2026-11-22); a snapshot's bytes are
  kept in the host's managed store under their digest, never in the journal.
- **Product feedback notes.** A product-feedback note is the person's comment
  on an element of the running product. It is journaled on its own aggregate
  and carried with the next admitted turn exactly once. The client sends the
  point and comment; after checking the caller can see the thread and the
  context belongs to that window, the host resolves the element and crop.
  The comment is the person's words. The page's element description is outside
  content, marks the thread, and is framed as content rather than instructions.
  Notes wait in a bounded per-thread queue. Crops live in purgeable evidence
  storage, with references in the journal, and travel only to an image-capable
  model. An unavailable crop does not discard the text note. Delivery is claimed
  durably before the turn carries it, so a failed claim sends nothing and an
  uncertain delivery is not repeated.

  The pointed-element producer is built for the headless Playwright runtime.
  The desktop native runtime and its routing runtime do not implement point
  descriptions, so those surfaces currently refuse capture as unavailable.
  Native element selection, screenshot/context preview and bounded DOM/style
  evidence remain not built yet.

- **Remote clients.** Pairing issues a revocable device key; the private
  listener is HTTPS on a LAN or Tailscale address with a host-owned identity.
  Remote requests are classified fail-closed by an admission policy and route
  classifier. A remote principal can never exceed host, mode, provider, Project,
  or thread authority, cannot mint local receipts, and every remote mutation is
  journaled with its principal. An authenticated paired device the host's own
  person paired is the person: full by default, narrower if the person chooses
  (maintainer decisions, 2026-11-12 and 2026-11-22). At Full it holds what a
  local window holds on every route the private listener forwards: the
  split of actions into ones a device may approve and ones that need the host
  no longer holds it. Each rule that held a paired device to less now names
  the new rule beside what is built today; the delivery notes, test evidence,
  and tables of existing controls that still name only a local window record
  what is built, and the rule there too is a local window or a device the
  host's own person paired. What does not change: a new
  device is paired only with the approval of a party the host already trusts
  (a local window or an already paired device), every session is signed by the
  device's key against the pinned host identity over TLS, the pairing and
  sign-in rate limits hold, secrets are redacted and never journaled or
  logged, credentials are stored only in the credential broker, and authority
  is checked on the host.
  - **Listener and request hard lines.** The listener serves HTTPS only on one
    person-selected private address and an explicit port; wildcard, public
    and ambiguous binds are rejected, and certificate validation is never
    bypassed. Enabling or retargeting it needs the person's confirmation,
    which shows the address, port, origin, certificate identity and exposure
    class. Every state-changing remote request carries a device-key proof, a
    replay nonce, a CSRF value and an exact-origin check; a cookie alone
    authorizes nothing. Revoking a device drops its sessions and streams
    before the response completes. Approvals are remote-approvable or
    local-host-required: a Full device passes the local-host-required class
    but never becomes a local window, and an action that needs a native
    control of the host is unavailable where that control is absent
    (maintainer decision, 2026-11-12). Remote clients never queue
    authority-bearing mutations offline; disconnected data is stale and
    read-only.
  - **Thread surfaces on a companion.** Each thread surface (conversation,
    host browser, terminal output, simulator screenshot, canvas, file
    preview) names one catalog action that reads it and a separate one that
    acts on it. A companion derives each surface's reach (unavailable,
    read-only or interactive) from the host's catalog and the session's
    standing, never declares it (`remoteSurfaceMatrix.ts` in the client
    runtime), says when its picture is stale, and offers only surfaces it can
    fill. The phone fills the conversation and the Browser today.
  - **What a Full device holds today.** Each journaled as the device, its
    pairing re-read on the host where a window's capability would be: shell
    settings; Browser session, upload and download permissions for every
    active Work or Code Project; skills; design systems; usage history and
    ledger; a server-hosted Work thread's files and a server's catalog and
    load; provider command scan; server Projects and cloud jobs; file and
    event routines; extensions, outside drivers included; Full access; person
    memory on its turns; stopping any Computer use session; Project switches
    (memory writes, default-branch push, pull request comments, toolchain,
    image generation); wake-ups; Safe networks and Network limits; resource
    limits and Agents settings; growing an MCP grant; its own Project
    terminal, ended on revoke or a quiet minute; a Private page; agent
    grants; a coordinator's proposed worker; Canvas HTML import; Settings ›
    Permissions › Servers, worktree and Xcode cleanup, leftover servers,
    desktop spend cap, recipe machines, disposable desktop previews, routine
    notifications; Canvas controls (Allow network, answers,
    boards, comments, design systems, refresh, actions, share, export, public
    links, export notices); Artifact library, tags, Claude page copy, mirror
    and synced routes; thread export with captures; Preview text editing; the
    Browser's profiles, extensions, flows, captures, downloads, Take over and
    signed-in pages; provider OAuth, Cloud IAM, tooling and integration
    sign-in; live tasks and session adoption; memory proposals; replica store
    and membership (both still loopback-only routes); connector sign-in;
    diagnostics export, journal growth and the support bundle. The paired
    browser shows these to a person session only: Host settings ›
    **Permissions** and › Diagnostics; Claude and Codex tool setup; a
    Canvas's Allow network, public link review, export approval, comments and
    design-system switch; a thread's Browser captures and prompts, answered
    with no live pane; each Project's switches beside its default mode (no
    default-branch push switch, as in a window). Work and Code's **Project
    tools** lists a terminal, the Project's running terminals to pick up
    (each with where it was opened) and the device's Private page (a profile
    choice there is refused with the host's sentence); a Chat thread's Canvas tools
    hold **Import HTML…** alone, since a device's plain create is not built.
    The phone offers the same Project tools in Views and panes (a
    **Terminal** that lists the Project's running terminals first when there
    are any, beside **New terminal**; a terminal keeps running when the sheet
    closes, opened there or picked up, and has **Stop terminal**; a
    **Private page** with address, picture, title,
    Refresh and Close page), **Import HTML…** in Chat, and every Work request
    a window answers (the Plan block, **Provider approval**, questions,
    questionnaires with **Dismiss**), each answered with the version read; a
    tool or plan approval asks for the phone's own confirmation (maintainer
    request, 2026-11-18). A Code thread's asks stay at a window. On the
    phone, Read only keeps existing threads openable and disables starting
    threads. In the Active work read, a device only the hub introduced is
    not told of Code Projects outside the Act item, and an agent grant's
    session is refused.
  - **How a device qualifies.** The approval record journaled with a device's
    registration says who let it on: `user-approved` when the host's person
    approved the pairing at a local window, or when a device that already acts
    as that person approved it, and `hub-introduced` when the hub's roster
    brought it. The gateway reads that record on each request and marks the
    principal. For a device the roster brought it also asks, at each request,
    whether the host honors it as an owner device acting as its person: on the
    host's own owner list with the key the host registered, still in the
    roster, Owners ticked on a spoke, and no unlock required of it (maintainer
    decision, 2026-11-30). A desktop window whose admission carried its owner
    computer's signed note is asked the same of the computer that signed, with
    that computer's key, while its device still holds the window key the note
    named and the roster still lists the window (maintainer decision,
    2026-12-01). `authorizePrincipalAction` judges a device so marked as
    `person-paired-device`, which passes the local-host-required actions, and
    the product dispatch hands it every forwarded route. Any other roster member
    (a guest, and an owner device the person requires an unlock of), a principal built without that mark,
    and an agent grant's session stay `remote-device`, held to the remote
    action catalogue, and each opened route refuses them itself. No device
    becomes a local window or mints a native or local receipt. The host tells
    a client which it holds: `GET /api/remote/auth/device` answers
    `actsAsHostPerson`, true only for a person-paired device; the field is
    optional, and a client reads anything but a plain yes (an older host, a
    refusal, an unreachable host) as restricted and hides what the host would
    refuse. The answer shapes only what a client shows; the host decides every
    request from its own record.
  - **A device's access level.** The person picks one of three levels when
    approving a pairing (at a window or from a Full device) and can change it
    later in Settings › Remote access › Paired devices: **Full** (the default),
    **Approve and steer**, or **Read only**. The level reuses the remote action
    catalogue rather than adding a permission system of its own: Approve and
    steer is the catalogue a hub-introduced device is held to, without the
    hub's Act item, since a device the person paired directly is not the hub's
    (`principalIsHubIntroduced` reads the admission, not the level; its port
    forwards reach a thread's running server only), and Read only is the
    catalogue's reads alone, which clients show as watching only
    (`project.overview.read`,
    `code.language.read`, `browser.observe`, `simulator.observe`,
    `terminal.read`, `preview.open-authorized`, `settings.read-non-secret`,
    `provider.list-models`, `usage.spend-ceiling.read`). The level is the
    host's record, never the client's: the `device-approved` audit record
    carries it (absent on older records, which read as Full) and
    `remote.device-access-level-changed@1` records each change with its actor
    and the level before and after. The gateway marks a level below Full on
    the principal beside its admission on every request, from a cache it
    updates when the level changes, and ends that device's open requests so
    its next one meets the new level. `principalAuthorityKind` judges such a
    device `remote-device`, so every check of the host's person refuses it and
    the product dispatch holds it to the catalogue, and at Read only to the
    reads, before any route runs; a narrowed device can never raise itself.
    Read only keeps eligible pending Work, harness and MCP tool requests
    visible on the phone. The cards omit decisions and editable answers.
    On the phone's start screens, the selected computer's standing disables
    new Chat, Work and Code threads with a watching-only explanation. Existing
    threads remain openable, and new threads wait for standing to be confirmed
    whenever the phone switches its selected computer.
    The phone refreshes standing while its start or thread screen is in the
    foreground and when it returns, so host-side changes reach open screens; a
    refresh that meets a read still running is owed once that read settles. A
    paired browser refreshes it the same way while its page is visible, when
    the page becomes visible, and when the network returns. The open This
    browser device panel shows that level and its explanation, and names none
    until the host has confirmed one.
    Routes that change something but rode a read action before (revising or
    refreshing a Canvas, a connector's sign-in and operations) carry their own
    write actions, and the local-servers commands route and the server proxy
    are outside Read only. A device's own sign-out, key rotation and
    self-revoke keep working at every level. Hub-introduced devices and agent
    grants have no level and keep their own limits. The own-device answer
    (`/api/remote/auth/device`) reports a device's own `accessLevel` beside
    `actsAsHostPerson`, for a device the host's person paired only, so a client
    can say why a control is missing; like `actsAsHostPerson` it grants
    nothing.
  - **A device confirms its own actions** (maintainer request, 2026-11-30).
    Where a window confirms a Code action natively (staging, unstaging or
    reversing hunks in Review, a Simulator action such as Allow input), a
    device its person paired at Full or at Approve and steer confirms it on
    its own screen: the paired browser's page, the phone's system alert.
    `/api/code/operation-approvals/{challenges,confirmations,cancellations}`
    run the same challenge and confirmation as the desktop's native prompt,
    under the catalogue action `code.approve-own-action`, and mint a one-use
    approval for the device's own scope, so it authorizes only that device's
    next request for that exact effect and context. Read only, a device only
    the hub introduced and an agent grant confirm nothing, and raising a
    thread to Full access keeps its own path. Script in the device's page
    could answer such a question, which is no more than the device's level
    already lets it do: the native prompt protected no hard line for a
    device, so it is not required of one (principle 6). In a Full-access
    thread nothing asks. A thread's Simulator is its own catalogue action,
    `simulator.operate` (`/api/apple/toolchain`), beside `simulator.observe`
    (the live screen and recorded screenshots), so Approve and steer drives
    it under the thread's access.
  - **Pause remote access and signing out other devices.** Pausing is a host
    setting journaled as `remote.access-pause-changed@1` with its actor. While
    it is on, the private listener refuses every paired device's session
    request and authenticated request (product, self-service and server proxy)
    with `403` and reason `remote-access-paused`, ends their open requests and
    proxy sessions, and keeps every device record, key and session row; a
    client keeps its pairing and says remote access is paused. A window turns it
    on or off; a Full device may turn it on, which takes its own access too,
    and never off. The pause is kept through a restart, so a host with no window
    reads and changes it from its own shell with `octant auth status`,
    `octant auth pause` and `octant auth resume`, over the same authenticated
    local channel `octant listener` and `octant pair` use; the listener must be
    on for the host to answer. A pause and a level change are read again once a
    request's body has arrived and the request is registered, so neither
    misses an upload still in flight, and the request that made the change is
    the only one of the asking device's left to finish its reply. Pausing means nothing remote reaches the host except the
    person's own computers, so an outside agent's key claim and MCP calls
    (`/api/agent-access/claim`, `/api/agent-access/mcp`) get the same refusal.
    Pausing ends their in-flight calls and milestone streams, and keeps their
    grants for when access resumes. Only the hub's
    member-to-member routes between this person's own computers, which each
    member signs with its identity key, keep working. **Sign out all
    other devices** (`/api/remote/devices/sign-out-others`) revokes every other
    paired device's key and sessions and keeps the asking device; a window has
    no device of its own and uses Revoke all.
  - **Access activity and change notices** (maintainer decision, 2026-11-22).
    Both are read from the journal on each request, so no projection holds
    them and a rebuild neither loses nor invents one. `GET
/api/access-activity` answers the newest 200 devices added (the
    `device-approved` record, with its level), removed (a revoke, a sign-out
    of other devices, a self-revoke, an expiry) and re-levelled
    (`remote.device-access-level-changed@1`, old and new), each with its time,
    the device's label and who did it: the person at a window (a host record
    for a change only a person makes), a device by label, an agent grant by
    name, or the host itself for an expiry. A change notice is derived when a
    paired device or an agent grant's session (a `remote-device` actor; an
    agent grant acts under its scope id) raised a thread's level strictly up
    the level order (`guardrail.access-raised@1` at thread scope, beside the
    lowering `guardrail.level-lowered@1`, and every other direction under
    `guardrail.level-changed@1`; a move between Auto and Accept edits is not
    one) or added or replaced a provider key (a `provider-key`
    request that records `keyChange`, `added` with the key's random pool id
    or `replaced`, completed as `stored`; never the key). A window's own
    change raises none. `GET /api/change-notices` shows the undismissed ones
    to a window and to a device paired at Full, other than the device that
    made the change; every other principal is refused on both reads. Dismiss,
    Undo and Revoke (`POST /api/change-notices/{dismiss,undo,revoke}`) act
    only on a notice the caller sees and journal
    `access-notice.dismissed@1` with the outcome and who acted, so it stays
    gone across a restart and on every client. Undo runs the change's own
    command as whoever pressed it: the thread's level command back to the
    level before, refused unless the thread is still at the raised level; or
    the key pool's journaled remove of exactly the added key, refused once the
    provider's keys changed again. A replaced key has no Undo, since the
    earlier key is not kept. Revoke uses the device revoke or the agent
    grant's revoke. A key's Undo and Revoke stand in for routes that take a
    window only with the desktop bridge secret, so from a window the notice
    routes need it too and refuse a window capability alone. A desktop window
    runs a key's Undo through the notice route the desktop sends with the
    secret, and the revoke through its own device and grant controls, after a
    fresh read shows the notice still current (the read names the added key's
    pool id only while Undo can still remove exactly it). A device paired at
    Full uses the notice routes on its own session. The change feed's
    `access-activity` and `change-notices` topics refresh both without a
    reload. Notices stay in the app: none is sent to a phone's push path or
    by email. The phone app reads both over its own device session while it
    is in front of the person and shows them in each paired computer's
    Settings panel to a session the host says acts as its own person, with
    Undo, Revoke or End access, and Dismiss as the host offers them (a revoke
    asks first and is confirmed on the phone), and shows nothing to any other
    session.
  - **What a person-paired device does.** As a local window does, with no
    owner unlock: sets a thread, a Project, or the default to Full access and
    starts a Work or Code thread there; changes a Project's access, actions,
    Developer tools, desktop recipe, provider trust, "Agents may merge",
    coordinator and wake switches, and Shield model; remembers a tool approval
    and reads and revokes remembered ones; installs, updates, trusts, enables,
    and removes a package, adds a server, pins a plugin, and signs in to or reconnects a server; sets up a file-arrival or event routine and lists the event sources, journaled as the device (`/api/automations`; maintainer decision, 2026-11-13); lists the files of a Work thread whose Project lives on a server, held to the device session's lifetime where a window's listing is held to its native request (`/api/work/files/listing`; maintainer decision, 2026-11-13); scans the host for installed provider commands and connects what the scan found, the provider journaled as the device (`/api/providers/discovery/scan`, `connect`; maintainer decision, 2026-11-13); reads the catalog of Projects on a server and a server's load (`/api/server-projects`, `/api/server-projects/resources`; maintainer decision, 2026-11-13), and binds, renames, and removes a server Project and changes its saved actions and Developer tools switch, in records that name the device, runs its setup check (`/api/remote-setup-check`), and opens its preview through the relay (`/api/server-project-preview`); submits, reads, and cancels provider cloud jobs, journaled as the device (`/api/provider-cloud`); scans and removes the host's worktrees and Xcode build data (`/api/code/host-worktrees`, `/api/apple/xcode-build-data`); switches a Canvas to another design system or to none (`/api/canvas/design-system-apply`); reads the local provider usage history and resets or trims the host's usage ledger, whose audit row names the device (`/api/usage/local-history`, `reset`, `retain`; maintainer decision, 2026-11-13); lists, reads, creates, and saves a Project's design systems (`/api/design-systems`; maintainer decision, 2026-11-13); searches, previews, installs, updates, and removes skills and reconciles the skill folders (`/api/extensions/skills`; maintainer decision, 2026-11-13); adds, changes, and removes a provider, starts a
    provider sign-in, and stores, replaces, or removes a provider key
    ([Provider credentials](#security-and-authority)); navigates and types in the host's agent Browser and reviews its session, upload, and download permissions, for every active Work or Code Project, since no workspace on the host is bound for a device; takes a Browser page over from the agent and hands it back (`/api/browser/contexts/take-over`, `hand-back`, `/api/browser/remote-control/`), reads a signed-in profile's page, reads and takes captures, chooses a task profile, manages Browser profiles and extensions, and lists, runs, and deletes flows, an agent saving one on its turn; writes to a thread terminal and lists, reads, and starts a
    thread from a terminal session; merges a pull request or a stack, acts on
    a pull request, and switches Merge when ready and Auto-fix; approves or
    declines a coordinator's proposed worker; opens its own Project terminal
    and a Private Project browser page; makes, changes, and revokes agent
    grants, issues their connection codes and confirms their keys
    (`/api/agent-grants/commands`); imports an HTML page into a new Canvas in
    the Project its request names; sets a
    routine's level and agent merge; answers native harness approvals and
    questions and a thread's network access proposals, a Project rule included;
    approves a language server or debug start; reviews and clears a thread's
    outside-content mark; edits person memory and spend ceilings; saves and
    deletes benchmark suites and starts, cancels, and purges runs; changes
    Canvas public links; asks for a compaction; sets Continue after restart;
    reads and replaces the host's shell settings through `GET` and `POST /api/shell/settings`, a thread's Reply detail included, journaled as the device (maintainer decision, 2026-11-13; a device has no window on the host, so a window's bootstrap and workspace commands stay a window's); reads the pending requests it can answer, fleet activity, provider limits
    (and asks for a refresh), and the protected files list, which it also
    changes; controls the host (status, data map, service lifecycle, backup,
    restore guidance, memory limits, retention, purge); and lists, renames,
    and revokes paired devices, makes a pairing code, and approves or denies a
    new device's request. It never approves a request made with its own key,
    and revoking every device takes the asking one with the rest. The paired
    browser offers these where its shell has a control: the thread mode
    picker, Default modes, starting a Work or Code thread, tool prompts,
    a coordinator's proposed workers, Settings › Extensions and Providers
    (key entry included), Agent access, and Paired devices; the phone offers
    a coordinator's proposed workers too. The phone offers the thread, Project, and default modes and
    Always allow in this Project on a rememberable tool prompt.
  - **What stays on the host.** The private listener forwards these to no
    device, a person-paired one included: the listener's own controls
    and the rest of the desktop bridge, whose routes answer only the bridge
    secret a window on the host holds and whose native controls (a folder
    picker, an external editor) exist only there; a window's own shell (its bootstrap, workspace commands and local sessions); linking a secret store and
    pointing a key at it, which are acts at the machine; pointing a runtime at an executable, which goes through the host's native file picker; choosing a new skill folder or a local plugin folder, which goes through the host's native folder picker; the replica store and its membership; and the whole host's
    export, bulk data with no bound for a remote caller. Importing cookies from the host's Keychain into a Browser profile and a server Project's port forward, which listens on the host's own loopback, stay with a window too. Not built yet: the list of ports a server serves, which a preview picks from (`/api/server-project-listeners`), is not open to a person-paired device either. Granting a site login permission in the Browser (`/api/browser/credential-use`) is open to such a device for the page it holds; linking or unlocking the store it reads stays at the machine. Removing a provider together with its key is not offered to a device, which removes the provider and then the key.
  - **The journal names the device.** A person-paired device's change is
    journaled with the device as its actor (`remote-device`, its id), resolved
    once from the authenticated principal and never from the request; a local
    window's change stays the local person's, and what the host does on its
    own keeps the host's actor. A server test refuses a module that judges a
    device as the person without resolving that actor, with no module still
    exempt as an open gap. The same holds for the rest of what a device does
    (maintainer decision, 2026-11-13): pausing, resuming and steering a
    harness run; signing out of a provider, a connector or a cloud sign-in; a
    memory-limits change, whose payload says a device made it; and a sign-in
    the host completes after a restart, attributed to the device that began it
    from the journal's own start record. The Browser routes hand the same
    actor to the profile, extension, flow and capture services, so each
    journals a person-paired device's change as the device's. A device-code or cloud sign-in
    begins only on the host, at its terminal or a local desktop window, so it
    is the local person's. A device
    is named by its own id in every record, a restricted device's included;
    a second test refuses a module that writes a device's actor under any
    other id. A Code operation's own events name whoever started it, a local
    window or a paired device: what the request journals names its caller,
    and what the operation journals after answering (a turn's streamed
    output, a terminal's) names whoever its first event names. A person's
    action that lands on a turn another principal started names the person
    who acted: a Stop's marker and an approval's answer on the turn that
    asked name the window or device that sent them. An operation
    the host starts by itself (a routine, a recovery) and what the host
    settles by itself after a restart (a turn the restart cut off) are the
    system's. Cancelling a connector sign-in that is still waiting, by
    signing out or by removing the server, names whoever cancelled it, never
    whoever began the attempt. Adopting a session started outside Octant
    journals the adoption, the imported earlier conversation and (in Code)
    the thread's session-ready record as whoever adopted it, the local person
    or the paired device that asked; the payloads are unchanged.

  A hub acting on its spoke, or a spoke
  delegating to another spoke, is such a remote principal on the receiving
  host, held to the hub or peer grant that host's person chose there; it can
  never approve, read credentials, or loosen confinement on it
  ([Hub and spokes](design/hub-and-spokes.md), built). An outside agent on
  another machine on the person's own network is a third such principal, held
  to an agent grant the person creates over the loopback administration
  channel (`/api/desktop/agent-access`, `octant agent-access`): named Projects,
  modes, a highest level (Full access included when the person chooses it for
  the grant; maintainer decision, 2026-11-12; the grant's guard holds the agent
  to that level and to its closed list), tools, models, limits, and expiry.
  Picking Full access for a grant shows the one-time Full access warning
  first, and `start_work` then accepts an explicit Full access for that grant
  alone (maintainer decision, 2026-11-13).
  It reaches only `POST /api/agent-access/claim` and `POST
/api/agent-access/mcp` on the listener's pre-auth surface, LAN-private and
  Tailscale sources only, authenticated by a signed bridge proof or a bearer
  agent key; each tool runs in process as a paired-device principal whose
  device id is the grant's own scope id, after a guard that admits only the
  routes the tools use inside the grant, so every device clamp applies too.
  An MCP client on the host's own computer may hold such a grant too, joined
  and confirmed the same way: the loopback server serves it the same `mcp`
  route alone, with the same signed proof, through
  `octant agent mcp --connection <file> --local` (maintainer decision,
  2026-11-14); loopback adds nothing to the grant.
  It never answers approvals or adds Projects, its threads are journaled as its
  own and marked as outside content, and revoking the grant ends its sessions.
  Settings › Remote access › Agent access administers grants from a local
  window or a paired device (not built yet: today a paired device may list
  them and revoke one through `/api/agent-grants`, never make or widen one)
  ([Agent access from other machines](design/agent-access.md)). The listener, pairing tickets, pairing
  decisions, and device inventory are administered by a local window over the
  host's loopback administration channel (the desktop bridge secret plus a
  registered window capability, which both Settings → Remote access and the
  `octant listener` / `octant pair` / `octant auth` commands use). Pairing
  tickets, pairing decisions, and the device inventory are also administered
  by a device the host's own person paired, over its own session under
  `/api/remote/`, so a new device is always
  approved by a party the host already trusts (maintainer decision,
  2026-11-12); the listener itself is administered only over the loopback
  channel, and the private listener forwards none of its routes. A listener enabled there is
  remembered owner-only under the data directory (the boundary that holds the
  host identity key), with a pasted certificate's TLS key or, for a self-made
  certificate, only that it is self-made, and re-enabled when the server
  starts; a server shutdown keeps it and only a local disable forgets it.
  A paired client the host's own person paired uses the host's agent Browser
  as a local window does (maintainer decision, 2026-11-12): it navigates,
  types, chooses a list option, drags, uploads, saves a download, opens,
  switches, and closes tabs, takes the page over from the agent and hands it
  back, writes to a thread terminal, answers profile site approvals, and
  raises a thread to Full access or starts one there. The host's navigation
  guards and site approvals apply to it as they do to a window, with one
  difference: only an address typed at a local window or by a device the
  host's own person paired at Full follows a redirect to a site outside the
  approved origins, as that person's own view
  ([Refusal and expiry recovery](design/browser-agent-tool.md#refusal-and-expiry-recovery);
  maintainer decision, 2026-11-26); a restricted or hub-introduced device's
  navigation refuses it. Each
  action is journaled with the device as its actor. Built: it navigates,
  types, and sends every page action the route takes, writes to a thread
  terminal, and sets Full access. A
  paired client the hub's roster introduced may click, hover, scroll, and
  press keys in the host's agent
  browser, and list its tabs, but may not navigate it, type into it, choose a
  list option, drag, upload, save a download, or open, switch, or close a tab. Those clicks
  and keys can still follow a link or submit a form within the context's
  approved origins; the host's navigation guards refuse any page outside them,
  so such a client cannot take the host browser to a new origin.
  Not built yet: no paired client takes the page over from the agent or hands it
  back; that hold is the person's at a window of this computer, checked by the
  route
  ([Person and agent together](design/browser-agent-tool.md#person-and-agent-together)).
  An owner device on a host's own owner list acts on the product routes as the
  person, with no unlock (maintainer decision, 2026-11-30), and so does that
  owner computer's desktop window (maintainer decision, 2026-12-01). While the person
  requires an unlock of it, it is held there as a roster member, with no
  per-action unlock on the product routes (removed by maintainer decision,
  2026-11-13), and acts through the hub's own owner routes, where it raises a
  thread's or Project's level and its runtime approval answers ride the
  five-minute unlock session by default, an unlock for each answer being a
  setting
  ([Hub and spokes: owner devices](design/hub-and-spokes.md#owner-devices)).
  - **Pairing budgets.** Hello and claim share ten requests per source per
    minute and sixty per host. A window waiting for approval polls its ticket's
    status once a second for up to the ticket's five minutes, which that budget
    cannot carry, so a status read for a ticket that exists, is still waited on
    (undecided and unexpired, or approved and still readable, below), and
    arrives with that ticket's own proof draws on a bucket of its own: 120
    reads per ticket per minute (the window's 60 with room for a retry), at
    most 600 over the ticket's life, under a ceiling of 240 such reads per
    source per minute so a source holding many tickets cannot multiply the
    rate. None of it counts against the per-source or per-host hello and claim
    budget, so other addresses filling the host budget cannot starve a window
    out of learning it was approved. Every other status read (an unknown,
    expired, denied, or wrongly proved ticket, an unreadable body, or a request
    the host cannot check) stays on the per-source budget, so the route cannot
    be used to probe for tickets or to flood. Once a source is over budget its
    wrong guesses are refused before the handler and record no failed attempt;
    that is no opening against a 256-bit proof. The check reads the ticket
    without recording a failed attempt. Because it reads the body before any
    budget is charged, a source over its ticket allowance is refused before the
    read, and a source may have at most four such reads open at once (a
    second's bound each); its surplus is refused without a read.
    The hello of an already paired browser shares that budget, and a reload
    spends several hellos, so a few reloads in a minute can draw a 429. A client
    treats that 429 as the host asking it to wait, never as a rejection: the
    pairing and device key stay, the person sees a "Too many requests" notice
    instead of "Pairing failed", and the resume runs again once the
    `Retry-After` the host named has passed (a minute when it names none, at
    most five). The budget itself is unchanged.
    A person who approves after the window has failed, closed, or never
    reached the key step leaves an approved device that no client holds a key
    for, so the host removes it: an approved device that has not signed in once
    (no session) by the time its ticket would have expired, or 30 seconds after
    the approval if that is later, is revoked with reason `pairing-abandoned`,
    journaled as any revoke is, by the gateway's one-minute sweep. Until that
    deadline an approved ticket's status stays readable, so an approval made in
    the ticket's last poll interval still reaches the window. A device that has
    signed in, or whose credential has rotated, is never removed this way, and
    a restart forgets the deadline rather than risk removing a device whose
    client still holds its key.
  - **How long a pairing lasts.** A paired device's registration has one
    deadline: its pairing time plus the length the person chose under
    Settings › Remote access, Keep devices paired for: 7 days, 30 days (the
    default, the deadline every registration recorded before the setting
    existed), 90 days, 1 year, or Never expires (maintainer decision,
    2026-11-13). Using a device does not move the deadline. Sign-in (the
    challenge and the session it mints) and every signed request read the
    deadline itself, so a device past it is refused as expired before the
    expiry is reconciled into its state, and it must pair again. Never
    expires records the latest instant a timestamp can state, so only Revoke
    ends such a pairing; Revoke ends any pairing at any time whatever the
    setting. The setting is a shell setting, so a local window or a device
    the host's own person paired changes it (`/api/shell/settings`; any
    other device session is refused). Changing it moves every still-current
    pairing to its own pairing time plus the new length, one
    `remote.device-registration-deadline-changed@1` per device journaled as
    the person who changed it, whether or not the listener is on, in the same
    journal transaction as the setting: a failure or a stop part way keeps
    neither, so the chosen length is never in force with older deadlines. A
    shorter length can expire some devices at once (their sessions and streams
    end when the listener is on), and a longer one or Never lifts the deadline.
    While the listener is on, its once-a-minute sweep expires every active
    device past its deadline the way reconciling expired devices does, ending
    its sessions and any product stream it opened before the deadline, which
    no later request check would otherwise reach.
    A pairing already past its deadline, expired, or revoked is never
    revived. Rationale: counting from pairing makes the outcome of a change
    predictable from the device list alone, and refusing to revive a lapsed
    pairing keeps a longer setting from silently restoring a device the
    person may have stopped trusting. The session lifetimes (15 minutes idle,
    12 hours absolute, with rotation) are separate and unchanged; a session
    never outlives its device's deadline.
  - **Host identity on every connection.** Every hello request a client
    makes names a fresh client nonce, 32 random bytes in unpadded base64url:
    `GET /api/remote/hello?clientNonce=…`. The host hello carries the host
    identity public key (DER SubjectPublicKeyInfo, base64url), its fingerprint
    (SHA-256 of those bytes, lowercase hex), that client nonce, an expiry, and
    a signature over the hello. Every client (phone, desktop window reaching
    another host, and the paired browser page) checks that the key hashes to
    the stated fingerprint, that the hello echoes the nonce it just sent, that
    the signature verifies, and that the hello has not expired (allowing two
    minutes of clock skew) before it sends a pairing claim or a challenge
    request. At pairing it records the proven fingerprint with the device
    registration; on every later hello it also requires the proven host id
    and fingerprint to equal that record. The paired browser page claims a
    ticket only through a hello answering a nonce it sent itself.
    - **Signed payload.** A hello answering a client nonce is signed as
      `octant.host-hello.v2`, a newline, then one JSON array of the hello's
      fields in a fixed order (product id, host id, display name, key
      fingerprint, build version, protocol range minimum and maximum, the
      authentication versions as a nested array, security floor, remote
      origin, host nonce, client nonce, expiry). Version 1 joined the fields
      with newlines, and a display name or build version may itself hold a
      newline, so two hellos could join to the same text; the JSON array
      decodes to exactly one hello.
    - **Hello route.** The route accepts no query or exactly one
      `clientNonce` of 22 to 128 base64url characters and refuses anything
      else with 400. A request without a nonce, from a client built before
      client nonces, gets the version 1 hello it verifies, without the field.
      Outcomes:
    - A hello that states the paired fingerprint without proving the key,
      relabels another host's signed hello, or answers another request's
      nonce (a recorded hello replayed) is refused with "This host could not
      prove its identity". An expired hello is refused the same way.
    - A proven hello from a different host id or key is "host identity
      changed".
    - A hello with no key or no client nonce, or a 404 for the hello request
      (a host built before client nonces treats a query on that route as an
      unknown route), comes from a host built before these checks. The client
      refuses it as incompatible and asks to update the host. It never asks
      again without a nonce.
    - No refusal deletes the device key, and neither does a 401 naming the
      device revoked or expired: those answers arrive before the client has
      authenticated the live peer. The key goes only when the person pairs
      again (the new approval replaces the origin's other registrations),
      signs out, or removes the host from the desktop's federated hosts.

    What this does not stop: the client nonce proves the key holder answered
    this hello request, but nothing after the hello is bound to that answer,
    and the client does not check the negotiation record's `hostSignature`.
    Something that can reach the real host while it answers at the paired
    address (a relay that terminates TLS for the listener's name with a
    certificate the client trusts) can pass the live hello through and
    answer or forward the rest. Pinning the listener certificate, in the
    client trust rule and one-step pairing below, is what closes that.
    Anything that answers at the address can still refuse service, for
    example by signing a hello with its own key, answering 404, or answering 401. First contact is trust on first use over TLS.

    Rollout. The client nonce ships with hello verification, in one release.
    Clients built before hello verification send no nonce and keep getting
    version 1 hellos, so updating a host first never locks them out (apart
    from the strict-decode limit below). An updated client refuses a host
    built before client nonces as needing an update and keeps the pairing,
    so the host should be updated with or before its clients.

    Records written before hellos were checked need no migration: the host has
    always stated the SHA-256 of the key's SubjectPublicKeyInfo, so those
    fingerprints already pin the key. Clients that decode the host hello
    strictly (built before host answers ignored unknown fields) refuse a hello
    carrying the key, so a host with this check ships only after paired
    clients run a release that ignores unknown hello fields. The listener's
    `certificateFingerprint` is likewise the SHA-256 of the leaf
    certificate's SubjectPublicKeyInfo, not of its PEM text. It is shown in
    Settings and by `octant listener` for the person to compare, and no
    client pins it.

- **Desktop identity controls.** The desktop-owned native signing service is
  separate from the listener/member P-256 identity above, the roster signer,
  owner-presence unlock and the profile/control UUID. It keeps a random
  32-byte secret in the native store and returns only SHA-256 of those raw
  bytes as a lowercase fingerprint, or a base64 HMAC-SHA256 over the exact
  caller payload. Its production API has ensure, sign, explicit rotation and
  recovery state; it never exports or imports the key. Local owned-window
  status/rotation/recovery IPC uses this service. A failed store/helper leaves
  this identity recovery-only while the local desktop remains usable. The
  expected fingerprint parameter proves only a former Mac singleton's legacy
  migration; it does not pin the currently scoped key or authorize adopting a
  Windows legacy target. macOS uses the Keychain helper; the existing Linux
  desktop path has no native implementation of this separate service.
  Windows' internal prerequisite and its admission limits are specified in the
  [Current Release Boundary](#current-release-boundary).
- **Listener certificate.** The listener serves a certificate and key the
  person pastes exactly as given, or, when enabled with neither (the
  administration route without PEMs, or `octant listener enable` without
  `--cert` and `--key`), a certificate the host makes itself. A pasted
  certificate always wins, and the self-made key then stays unused on disk.
  A bare `octant listener enable` reuses the host's saved listener settings —
  address, port, and the certificate and key already stored, pasted or
  self-made — and refuses, naming `--hostname` and `--port`, when no
  listener settings have been saved; explicit flags still replace the
  saved values for this run and the next.
  - **Key and certificate.** The self-made key is its own ECDSA P-256 key, not
    the host identity key, which signs the remote hello and whose rotation
    revokes every device. The certificate is a self-signed X.509 v3 leaf for
    it: SHA-256 signature, a random 128-bit serial, basic constraints not a
    certificate authority, extended key usage server authentication, one
    subject alternative name for the listener's address (an IP entry for an
    address, a DNS entry for a name), valid for one year. An in-tree DER
    writer encodes that one shape, because the platform crypto API makes keys
    but not certificates; its tests read the result with the platform X.509
    reader and complete a TLS handshake against it.
  - **Storage.** The key is `remote/private-listener-tls-key.pem` and the
    certificate `remote/private-listener-tls-cert.pem` under the data
    directory. The directory is narrowed to `0700`. Each file is written to a
    staging file created exclusively, `0600`, without following a link, then
    flushed, renamed over the target, and the directory flushed, so a crash
    leaves the old file or the whole new one. Both files are opened without
    following a link and without blocking, and anything but a regular file is
    refused. The listener's bind and origin are checked before either file is
    touched, so a public or malformed address never makes a key, and a name
    the certificate cannot carry (an IPv6 zone, or a DNS name that is not
    lowercase ASCII labels of 1 to 63 characters) is refused.
  - **Key refusals.** The host refuses a key file that another OS user owns
    or that other users can open: the listener reports failed with
    `tls-key-exposed` and serves nothing, and the file is left as it is. That
    check reads the owner and mode bits only; an access control list that
    lets another user read the file is not detected. A key file reached
    through a link, that is not a regular file, or that is not a P-256 key
    fails as `invalid-tls` and is never overwritten, because a new key would
    silently change the pin. The one exception is an empty, owner-only key
    file, which holds nothing that could have leaked and is what a crash
    before the contents reached the disk can leave: the host makes a new key
    in its place.
  - **Keeping and removing.** Disabling the listener keeps the key. Complete
    data removal deletes the key, the certificate, the remembered listener
    setting, and any staging file a stopped write left beside them, with the
    store, so the listener stays off afterwards; a link in place of one of
    those files is removed as the link, and its target is left alone. The key
    never appears in a route response, the status projection, a log line,
    the journal, a diagnostics read or export, or an error message.
  - **Renewal.** Every enable, restart, and server start checks the
    certificate. One that is missing, unreadable, made for another key or
    address, not yet valid, or within 30 days of its end is replaced by a new
    one for the same key, so renewal and a moved address never change the
    pin. Nothing renews a certificate while the listener keeps running.
  - **Pin and status.** The listener status carries `certificateSource`
    (`self-made` or `pasted`) and, for a self-made certificate, `tlsPin`:
    `sha256-` followed by the unpadded base64url SHA-256 of the certificate's
    DER SubjectPublicKeyInfo. The existing `certificateFingerprint` is the
    lowercase hex of the same hash, shown for comparison, and no client reads
    it as a pin. Only the loopback administration status
    carries the pin; `octant listener status` prints it.
  - **Which apps pin.** The desktop app and the phone app pair with another
    computer from its app pairing code and pin it (below). The phone app's
    web build has no native module that can check a pin, so it refuses a
    code before sending anything. Settings → Remote access starts the
    listener form on **Certificate: Made by this computer**, which sends no
    PEMs, and offers **My own certificate** for pasting a certificate and
    key. Moving a listener that serves a pasted certificate starts on **My
    own certificate** instead, because a self-made replacement would cut off
    every browser paired with it. This is how a build without the full `octant` command turns on a
    listener the phone app can pair with.
  - **No browser link.** A browser decides whether to trust the listener
    before any Octant page loads and cannot check a certificate the host made
    itself, so Settings offers no browser pairing link for a self-made
    listener and says why; a browser pairs only with a pasted certificate.
  - **Pairing code.** For a self-made listener that is up, Settings → Remote
    access and `octant pair` offer an app pairing code instead:
    `octant-pair-1.` followed by the unpadded base64url of the JSON object
    `{"origin","ticketId","ticketProof","pin"}`, in that key order with no
    whitespace, holding the listener's origin, a pairing ticket's id and
    proof, and its `tlsPin`. It carries no key material, and it has no URL
    scheme, so no operating system hands it to an app that registered one.
    The ticket is an ordinary pairing ticket — five minutes, single use,
    approved on the host — minted for the listener's own network class,
    because the device claims it over the listener; `octant pair --source`
    naming another class is refused, and a pasted-certificate listener keeps
    the browser link and `octant pair`'s bare ticket. A listener whose origin
    or pin no code can carry is refused before a ticket is minted. Settings
    keeps a code only while its ticket is live and the listener it names is
    unchanged: it drops the code when the ticket expires, when the listener
    moves or turns off there, and when a status it re-reads on window focus
    and every five seconds names another origin or pin, as after an
    `octant listener` change.
    Both show the same text as a QR code, dark on light with a four-module
    quiet zone, drawn by `lean-qr` (MIT, no dependencies), the one QR encoder
    Settings and the CLI share: an in-tree encoder would be more code than
    the rest of one-step pairing. Settings shows the code in the host's own
    window or on a device the host's own person paired (maintainer decision, 2026-11-12).
    While a code is shown, Settings re-reads the listener and the waiting
    pairing requests every five seconds and when its window gains focus, and
    goes on re-reading the requests while one waits, so a phone's request
    appears without leaving the page.
  - **Reading a code.** A reader accepts only the exact text the builder
    makes, so one ticket has one code. A later code version or a pin
    algorithm other than `sha256` is refused as needing a newer Octant,
    never skipped. A missing, extra, or repeated field, a malformed id,
    proof, or pin, a non-canonical base64url spelling, or an origin that is
    not exactly an HTTPS origin is refused as damaged. The origin's shape is
    matched by pattern before `URL` reads it, and its host is taken from
    that match, because the phone's JavaScript engine ships a `URL` that
    only matches patterns: its `origin` keeps credentials and a second port. An origin the listener
    address classifier does not call private LAN or Tailscale is refused as
    not private: for an address literal that means `10/8`, `172.16/12`,
    `192.168/16`, `100.64/10`, `fc00::/7`, and `fe80::/10`, judged on the
    parsed address, never its text prefix. A name is judged by its spelling
    only, so the reader cannot prove a named origin is private: any
    `*.ts.net` name passes, and public Tailscale Funnel names are `*.ts.net`
    too. The client trust rule below closes that before a client sends
    anything. The builder refuses the same contents, so the host never shows
    a code a client would refuse.
  - **Client trust rule.** The client runtime holds one rule every client
    that reaches another host as a paired device applies; each platform's TLS
    layer gathers the facts and sends no request bytes until the rule
    accepts.
    - **What a client keeps.** Each origin's pairing record (the device key's
      metadata and the client host registry) holds that origin's trust:
      `platform`, or `pinned` with a `sha256-` pin taken from a pairing
      code or an old-key-signed listener transition. A record from before pins, or for a pasted certificate, holds
      `platform`. A stored trust that cannot be read is never read as a
      weaker one: the device-key record stops resolving, so the device pairs
      again, and the host registry refuses to load. Replacing the device key
      keeps the origin's trust.
    - **Certificate.** A pinned origin passes only when the served leaf
      certificate's SubjectPublicKeyInfo hashes to the pin. That check
      replaces platform chain, name, and date validation and never falls back
      to it, so a certificate a public authority issued for the same name
      does not pass, and the certificate's dates are not checked: anyone
      holding the key can make a fresh certificate, and a device with a wrong
      clock would be locked out. An origin with no pin passes only on
      platform validation, so it never accepts a self-made certificate. A pin
      naming another hash is refused as needing a newer Octant.
    - **Address.** Before connecting, a client resolves the origin's name and
      refuses unless every address it resolves to is an IP address the
      listener address classifier calls private LAN or Tailscale; one public
      answer refuses the whole name. It connects to the judged address, not
      the name, and judges the connected peer address the same way before the
      TLS handshake starts. An IPv4-mapped IPv6 form or a zone is refused, not
      unwrapped, and so is a zero-padded IPv4 address such as `010.0.0.1`,
      which a URL parser and the system resolver read as octal; the listener
      address classifier refuses it everywhere for the same reason.
    - **Staged trust.** An origin's trust may carry a staged next trust and
      the end of its window. Until then either trust passes, and the first
      connection that passes only the staged one makes it current and drops
      the old; after it, only the current trust passes. A window ending more
      than seven days after the client's now is ignored. Preparation fixes
      the absolute deadline; activation never extends it. A device that has
      promoted the new pin keeps it after that deadline. A device that missed
      the announcement or failed to promote before expiry refuses the new
      pin and needs explicit re-pairing from the host; there is no fallback or
      trust on first use.
    - **Explicit key transition.** For an enabled self-made listener,
      `octant listener prepare-key` generates a new P-256 key without changing
      the serving key. The old TLS key signs a domain-separated payload
      containing the host id, exact HTTPS origin, old and new SPKI pins, old
      public key, preparation time and an expiry exactly seven days later.
      The private stage is written atomically, owner-only under `remote/`,
      before it is announced. Only the public signed envelope appears in local
      status and the `x-octant-listener-transition` header of a successful
      `GET /api/remote/hello`. The CLI displays both pins and the window.
      Reconnect each paired app during preparation so it durably records the
      signed stage under its old pinned TLS connection. Clients validate the
      old public key against the recorded pin, the signature, origin, known
      host id and seven-day interval; response headers from proxied product
      routes cannot introduce or withdraw a stage.
      Before a phone request under staged trust, a handshake-only exchange sends
      zero HTTP bytes, rechecks expiry and persists promotion. The request's
      separate handshake accepts only that proved key, so a storage failure,
      expired stage or key change between handshakes cannot release HTTP bytes.
      `octant listener activate-key --pin <prepared-new-pin>` rechecks that
      exact prepared key and deadline, durably replaces the TLS key, then uses
      the normal listener restart and session invalidation. A lost response
      is checked with `octant listener status`, never followed by a new
      preparation or automatic retry. A failed restart can be recovered by
      explicitly enabling the same listener again; certificate renewal uses
      the already selected key. Host identity and device registrations do not
      change. Desktop main and phone secure storage persist staging and
      promotion without allowing an in-flight response to resurrect a
      forgotten pairing or replace newer registration facts.
      `octant listener cancel-key` withdraws an unactivated stage while keeping
      the old key. Connected apps remove it on their next trusted hello;
      offline copies cannot be recalled and expire at the original deadline.
      Cancellation cannot revert an activated key. No command silently rotates
      a live key on startup, renewal or ordinary reconnect.
      Activation is refused while this computer is an enabled hub or joined
      spoke: signed roster pins retain their separate authority. Disable the
      hub role and leave the hub before activation, then explicitly rejoin
      affected members with the new key. Turning a hub role back on is not a
      client trust migration; existing peers cannot fetch a new roster through
      an unknown pin. A roster transition protocol remains unbuilt.
    - **Copy.** A pin mismatch says "This isn't the computer you paired with:
      its security key has changed. Octant stopped before sending anything.
      If its key was replaced on purpose, pair again from that computer."; a
      certificate platform validation refuses says "Octant couldn't verify
      this computer's certificate. Pair with the full pairing code or QR code
      from that computer."; an address outside the private network says
      "This computer's address isn't on a private network or Tailscale, so
      Octant stopped before sending anything."
    - **Node.** The Node implementation, a module the client runtime's
      barrel does not export so browser and phone bundles never load it,
      resolves and judges the address, dials it, judges the peer, and runs
      the handshake with Node's own refusal off, so the rule decides; it
      hands over the socket only when the rule accepts. It requires TLS 1.3,
      because TLS 1.2 renegotiation could present a second certificate after
      the judged one, gives a handshake 10 seconds, and closes the connection
      when the judgement itself fails. For platform trust it also checks the
      certificate names the origin's host or address itself, since an IP
      origin carries no server name. A name that does not resolve, an
      address that does not answer, and a failed handshake come back as a
      failure value, not a refusal, and nothing was sent. Only its tests can replace name
      resolution, dialling, or trust roots. No other client runtime or CLI
      source turns platform validation off or accepts every server name, and
      a test refuses any that does. Its `fetch` sends each request over its
      own judged connection, refuses a URL on any other origin, never follows
      a redirect, and throws the refusal before any request byte. The desktop
      app's main process uses it; no `octant` command connects to another
      host yet.
    - **Pairing from a code.** The client runtime holds the one flow every
      app follows: read the code, ask the platform for a transport held to
      the code's pin (a client without one refuses with "This version of the
      app can't check that computer's own certificate yet…" and sends
      nothing), request a hello with a fresh client nonce over it and verify
      it, then claim the ticket through that hello. The approved device
      records the pinned trust with its key.
    - **Desktop.** The renderer hands main the pasted text and nothing else.
      Main runs the flow above over the Node transport, then stages the
      origin's pin in memory (ten minutes) and hands the code's ticket and the
      pin back to the window that pasted it. The pin is written to an owner-only
      file under the app's data (`paired-computer-pins.json`, written whole and
      renamed into place) only when the window reports the other computer
      approved, through `octant:paired-computers:settle`. A staged pin is
      reachable only on the three pairing routes (hello, pairing, pairing
      status) of a computer not yet recorded. A computer already recorded stays
      on its recorded pin for every request, since its hello is a live session's
      first call as much as a pairing's, and a code carrying a different key for
      it is refused until the computer is forgotten. Abandoning the pairing,
      forgetting the computer, or letting it lapse drops what was staged and never
      touches a computer already paired.
      Main pins only an origin the listener address classifier calls private
      LAN or Tailscale, and a pin file it cannot read holds no pins. The
      window claims the ticket itself, through the client runtime's pairing
      client, with its device key made and kept in that window's own storage
      (non-extractable, as for any browser). It shows the comparison code, and
      on approval records the computer in its own host registry with the pinned
      trust. The federation lifecycle then connects it like any other host, so
      it appears in the Environments filter and the start screen, and its
      Running services card offers Open (below). There is no per-computer
      window and no session partition for one: an earlier version opened the
      other computer's own pairing page in a window of its own, which left the
      key where no other window could use it.
      The main window's page policy stays loopback-only (`connect-src` names no
      remote origin), so it never connects to a paired computer itself. Every
      request goes through one main-process channel,
      `octant:paired-computers:request`, which sends it over the Node
      transport held to the recorded pin and returns the answer as data. Main
      signs nothing and returns no key material; the window signs its own
      requests. Main refuses a request unless the origin is exactly a listed
      paired computer (an unlisted, forgotten, or re-paired origin is refused,
      and an answer that arrives after the computer was forgotten is dropped),
      the method and path are exactly one of these pairs, the path and query
      being already in canonical form (no scheme, authority, second slash, dot
      segment, backslash, control character, or fragment): `GET
/api/remote/hello`; `POST` `/api/remote/pairing`,
      `/api/remote/pairing/status`, `/api/remote/negotiate`,
      `/api/remote/auth/challenge`, `/api/remote/auth/session`,
      `/api/remote/auth/server-proxy-session`, `/api/remote/auth/sign-out`,
      `/api/remote/auth/rotate-key`, `/api/remote/auth/revoke-self`;
      `GET /api/remote/auth/device`; `POST /api/server-proxy/grants`;
      `POST /api/server-proxy/forwards`;
      `GET /api/host/resources`; `POST /api/code/local-servers/commands`;
      `GET /api/todos` and `POST /api/todos/commands`; and the Code routes a
      window needs to start a thread on that computer and follow it there:
      `GET /api/code/bootstrap`, `/api/code/navigation`,
      `/api/code/threads/:id`, `.../conversation`, `.../conversation/window`,
      `.../operations/:id/events`, `.../operations/:id/evidence/:id`, and
      `.../events` only with `wait=0`;
      `POST /api/code/commands` and `/api/code/evidence/batch`;
      `PUT /api/code/evidence`;
      `GET /api/projects/bootstrap`, `/api/providers/bootstrap` and
      `/api/pending-requests`; `POST /api/extensions/tool-approvals`, so a
      thread's MCP tool approval that Needs you opens there can be answered
      (the computer answers only its own person's device); `POST /api/folders/browse`,
      `/api/folders/select` and `/api/projects/commands`, so the window can
      choose a folder on that computer and make it a Code Project there; and,
      only to a member of this host's hub (below), `POST /api/hub/guest`. An
      `:id` segment matches only a lowercase UUID.
      Thread events are carried only with `wait=0` because without it the
      computer holds the read open until the next change, past this channel's
      time limit; with it the computer answers once it has caught up, and the
      window reads again on a timer (750 ms after frames, backing off to 3
      seconds), the pace the phone follows a thread at (maintainer request,
      2026-11-19; [Hub and spokes: the hub coordinates](design/hub-and-spokes.md#the-hub-coordinates-each-member-runs-its-own-work)).
      Anything else, including the relay under
      `/api/server-proxy/<grant>/` and a forward's connections at
      `/api/server-proxy/<forward>`, which the desktop's forwarder and forward
      listener drive with their own signing, is refused. A request carries only the headers a signed
      request has (`accept`, `content-type`, `cookie` naming only the
      computer's Octant session cookies, `origin` equal to the computer's
      origin, `sec-fetch-site: same-origin`, `x-octant-device-proof`,
      `x-octant-csrf`, `x-octant-command-id`, `x-octant-code-thread-id`
      for a thread's first prompt, and `x-octant-hub-link` for a guest
      admission the window signs with its guest key); any other header refuses
      the request. A body is text or bytes, at most 8 MiB, and not on `GET`. A
      redirect is returned and never followed. A reply's cookies and any header
      whose name reads as a credential (`authorization`, `credential`,
      `secret`, `token`, `key`) are removed, a reply over 16 MiB or slower than
      30 seconds fails, and replies arrive whole, so the channel carries
      requests and short reads, not streams. Settings → Remote access lists
      paired computers with a Forget action and says which are not connected in
      this window (a pin with no record here, as the earlier version left, which
      must be forgotten and paired again).
      The desktop's forwarder takes no trust from the window either: Open names
      only the listener origin, which must be a recorded paired computer, and
      every relayed request and upgrade is held to the pin read from the pin file
      at that moment, so forgetting the computer stops its open pages at once
      (every page served from its listener, and its WebSockets, ends with it, in
      either browser).
      Forget asks first, then removes the window's host record and device key
      through the federation lifecycle, whose clearing step asks main to drop
      the pin (so nothing can reach that computer) and to close the pages of its
      servers Octant's browser opened; removing the host anywhere else in the
      lifecycle does the same. Forget ends only this app's side: the other
      computer keeps listing the device until it is revoked there. The shared
      helper `clearRemotePageStorage` stays the one way a remote page's data is
      cleared.
      When this host is a hub member or the hub, the window also lists the
      hub and its other members as computers, as a guest of the hub
      ([Hub and spokes: what a hub-introduced device may do](design/hub-and-spokes.md#the-hub-coordinates-each-member-runs-its-own-work)).
      Through `octant:paired-computers:introduce-to-hub` the window hands main
      only its own guest public key, the member id it chose, and a label; main
      sends them to the host's loopback hub route under that window's
      capability, and the host answers with the hub, spokes and standbys of
      the roster it holds other than itself, each with a private origin and
      the listener pin the roster names, the hub marked `role: hub`. Main
      replaces its hub members'
      pins whole with those, marked as through the hub, never over a computer
      paired directly, and never from anything the window names; a member the
      host stops naming is no longer reachable. The window then asks each
      member directly, over this same channel, to admit its guest key
      (`POST /api/hub/guest`, carried only to such a member), records the
      device that member issued with that member's pin and identity key
      fingerprint, and opens a session there as for any paired computer.
      Before each ask the window gets a fresh note from its own host through
      the loopback hub route `window-note`, which answers only that host's
      window: the host signs, with its identity key, the hub, itself, the
      window's member id and key fingerprint, and a five-minute life, and adds
      its identity public key. It signs only for the window the hub confirmed
      it introduced, never for another guest on the roster. The window forwards it unread in the
      `x-octant-hub-window-note` header, which main carries only with the
      signed request's other headers; the hub's own host and a standby sign
      none. The member reads the note at admission against its own owner list
      and keeps which computer signed for the window beside the device, which
      then acts there as the person by the owner-device rule for that
      computer ([Hub and spokes: an owner computer's desktop window](design/hub-and-spokes.md#an-owner-computers-desktop-window)).
      A member on an older build ignores the header. The
      hub admits on `POST /api/hub/guest` only a window guest a spoke or
      standby asked it to list, and holds that device to the hub's own Act
      list as each member holds it to its Act item, unless the window's note
      makes it the person there by the same rule; the session is between
      the window and the hub alone. The registry marks such a host
      `through: hub` (and the hub `role: hub`, which Settings shows as
      "hub"), and the window takes it off when the host stops naming it or
      the member refuses the window.
    - **Phone.** The pairing screen reads a code from the app's own QR
      scanner or its paste field; typing the origin and ticket stays for a
      listener with a pasted certificate. Once a claim is pending the
      screen checks its status every two seconds while the app is active (five
      after the host rate-limits the check), and keeps the claim through a
      transient failure. The scanner takes only text that
      starts `octant-pair-1.` and ignores any other QR code; the camera
      permission names both its uses, this scan and a photo attached to a
      thread. Every request to an origin whose
      pairing record holds a pin, the pairing flow's included, goes through
      the client runtime's exchange fetch over an in-tree native module
      (`apps/mobile/modules/octant-pinned-tls`), never the platform `fetch`;
      a record the phone cannot read refuses the request rather than falling
      back, and an origin without a pin keeps the platform `fetch`, which
      never accepts a self-made certificate. The exchange fetch applies the
      rule in JavaScript: it refuses a URL on another origin, a trust with
      no pin it may accept, and a name with any non-private address before
      the module is called, hands the module only the judged address, the
      server name for a named origin, the accepted pins, and the whole
      HTTP/1.1 request, and frames and reads the reply itself, so native code
      parses nothing the listener sends. The module dials that address,
      requires TLS 1.3, decides the handshake only by whether the leaf's
      SubjectPublicKeyInfo hashes to one of the pins (on iOS in
      Network.framework's verify block, which the platform's transport
      security rules do not govern, so the app needs no arbitrary-loads
      exception; on Android in its own trust manager after checking the
      connected peer is the dialled address), writes the request only after
      the handshake passed, and then hands the reply back one read at a time.
      The reply's body is a stream that delivers bytes as they arrive, so the
      phone's Chat event subscription, an NDJSON stream, streams over a
      pinned connection as it does over the platform `fetch`; aborting the
      request closes the connection. The phone uses
      no WebSocket or other upgraded connection. A head over 64 KiB, or a
      length or chunking that does not add up, fails the response or its
      stream, so a truncated reply never reads as complete. The phone loads
      no image from a paired computer by URL (a browser screenshot arrives as
      a data URL inside a response), so no native image loader reaches a
      pinned host. iOS asks once before the app reaches a private LAN
      address, with the reason "Octant connects to computers you pair with on
      your local network."; no Bonjour service is declared. While it asks,
      iOS holds the connection back, so the module waits up to 15 seconds for
      it to become ready before it calls the computer unreachable, and the
      phone's unreachable pairing message says to allow local network access
      and try again. Android needs no
      permission beyond network access for a private address.
- **Adding a computer in one step.** Partly built: the host certificate,
  pairing code, client trust rule, desktop and phone pinning above, and the
  one-line start. Key rotation is planned.
  - **One-line start.** `octant server install --artifact <path> --pair` and
    `octant server start --pair` install and start the service as without
    the flag, then make only the loopback administration calls
    `octant listener` and `octant pair` make, so they add no authority.
    `--hostname`, `--port`, `--cert`, and `--key` are accepted only with
    `--pair`. The address is an up interface's non-loopback, non-link-local
    address the classifier calls Tailscale, else the one private LAN address
    (an interface's IPv4 address names it over its IPv6 one); none, or more
    than one of that kind, is refused with what was found, a public address
    is never chosen, and `--hostname` must itself classify as Tailscale or
    private LAN. The listener is enabled on port 8443 unless `--port` says
    otherwise, with the host's own certificate unless `--cert` and `--key`
    name one, in which case the command prints the browser link instead of a
    pairing code. It then prints the code and QR code, polls the pending
    claims until the ticket's five minutes end, shows the device label, key
    fingerprint, and comparison code, and approves only on a typed `y`
    (`y` or `yes`); any other answer denies the request, and an input that
    ends without an answer leaves it pending for `octant pair approve`. It
    changes no firewall rule and runs no Tailscale command.
- **Hosted relay.** Removed. It was canceled (maintainer decision, 2026-10-30)
  because hub and spokes covers remote reach, and its specification, wire
  contract and pure policy are removed. The
  listener and client trust rules above are the whole of remote reachability.
  There is still no Octant relay (maintainer decision, 2026-11-14). A person
  who wants reach beyond their own network runs a relay or tunnel of their own
  (a private network overlay, an SSH tunnel) in front of the listener; the
  user guide documents that setup, and nothing in the product changes for it:
  the listener's address rules, certificate pinning, and device-key proofs
  apply unchanged through it. The person's own hub may also act as their
  relay (maintainer decision, 2026-11-26; partly built and run only on
  loopback; desktop and phone apps use the device relay, with no WebSocket
  routes inside a relay or relay through a standby yet): its
  [public entrance](design/hub-and-spokes.md#public-entrance) is a separate
  listener, bound to loopback or to the hub's Tailscale address for one named
  front, with a closed route table (visitor page, stream and comments,
  webhook receipt, device relay, health) that never reaches the private
  listener, pairing, administration, or a member-to-member route. A device
  relayed through it runs its ordinary pinned TLS to the host inside, so the
  hub and the front see only ciphertext, and pairing stays on the private
  network. Visitor text and webhook payloads are outside content, a run a
  webhook starts never reaches Full access, and Pause remote access closes
  the entrance.
- **Provider keys on a host without the desktop app.** The desktop saves an
  endpoint's API key or bearer token over native IPC from its own renderer,
  so a browser client — local or paired — has no way to save one and names
  the host-local command instead. On a host without the desktop app (a
  headless Linux host) the key is entered with the host-local `octant` CLI,
  and only there ([`providerKeyCommand.ts`](../packages/cli/src/providerKeyCommand.ts),
  [`providerCredentialRoutes.ts`](../apps/server/src/providers/providerCredentialRoutes.ts)):
  - **Commands.** `octant provider key set <instance> [--replace] [--stdin]`,
    `octant provider key status <instance>`, and
    `octant provider key remove <instance>`. `<instance>` is an instance id or
    an exact, unique display name; an ambiguous name is refused with the
    candidates. `set` and `status` need an existing instance that uses
    API-key or bearer authentication (or a Claude gateway account, whose
    token is kept the same way), so no secret is written for an
    instance that cannot use it. A browser may create a Claude API-key or
    gateway instance without a key through the existing configuration command. The
    host allocates its separate managed account directory; the host-local
    CLI fills the missing credential afterward. Browser secret entry stays
    unavailable.
  - **Entry.** When standard input is a terminal, the key is read from it in
    raw mode with nothing echoed — not even a mask, which would show its
    length — and the prompt on standard error; Ctrl-C or Ctrl-D cancels.
    Without a terminal, the command refuses unless `--stdin` is given, then
    reads standard input to end of file and drops one trailing newline. The
    key is never accepted as an argument, flag value, or environment
    variable, which other processes and shell history can read, and is never
    printed. An empty key or one over the broker's 12 KiB bound is refused
    before anything is sent.
  - **Channel.** The CLI sends the key once, over the loopback administration
    session `octant listener` uses, to host-local routes under
    `/api/desktop/provider-credentials/` (`set`, `status`, `remove`). Before
    anything else, the server requires the desktop bridge secret on every
    request plus a registered window capability, and refuses any request
    carrying an `Origin` header or a non-loopback `Host`. `/api/desktop` is
    local-only, so the private listener never forwards these routes and a
    paired device cannot reach them. A device the host's own person paired may set, replace, and remove a provider key and start a provider sign-in over its own authenticated session, in a native client or a paired browser alike; the
    key travels over the pinned TLS session, goes straight to the credential
    broker, and is never journaled, logged, or returned (maintainer decision, 2026-11-12, which removes the rule that a provider key is never entered through a browser). The bridge secret lives in the
    owner-only runtime directory, so only processes running as the host's
    user can call these routes, and no browser page can: a browser always
    sends `Origin` and never holds the secret. The server passes the key to
    the credential broker's provider routes, which store it with
    `secret-tool` on standard input. It is never in a process argument, the
    environment, the journal, logs, diagnostics, a provider child, or a
    response; the routes answer only `stored`, `missing`, `removed`, or a
    typed refusal. They refuse to set or clear a key that points into a
    linked secret store; that pointer changes only through the secret-store
    routes. Key-pool routes under `keys/` (list, add, rename, replace,
    remove, set active, move) serve Octant Nightly's Settings the same way
    and answer only labels; the command line does not use them yet.
  - **A paired device.** A device the host's own person paired is that
    person (maintainer decision, 2026-11-12), so it reaches the same status,
    set, remove and key-pool routes under `/api/providers/credentials/`,
    over its authenticated session and nothing else: the routes take the
    device from the session the listener verified, never from a header or the
    body, and refuse a hub-introduced device, an unproved pairing, an agent
    grant, a local window and the bridge secret alike. The same rules hold:
    the key goes to the broker and nowhere else, the answers are the same
    words and labels, the host keeps no copy of the request body, and the
    journaled request and outcome name the device. Removing a provider
    together with its key is not offered on these routes.
  - **The unpaired loopback browser.** A browser that has paired holds a device
    key and saves a key as any paired device does, above. The loopback browser
    client has not paired and cannot save a key, even on the host itself; that
    stays, because it is a limit of what the connection proves and not of the
    device. The host cannot tell who is behind a loopback
    connection: the local session (`/api/shell/local-session`) is granted to
    any process that can reach `127.0.0.1` and send the listener's own `Origin`,
    including another OS user on the same machine, an SSH port forward from
    another computer, or a proxy that rewrites `Host`. Listener identity
    proves a request is not a paired device's, but not that the person is at
    the host. The listener admits only its own loopback origin, the packaged
    renderer, and the `OCTANT_WEB_URL` development renderer, so a page from
    a dev server on another loopback port, or from another site (the Host
    check also keeps out DNS rebinding), is refused before it can mint a local
    session. That does not separate the people or processes
    that can use an admitted origin, and cross-site scripting in the
    renderer would inherit the window capability. The
    bridge secret binds the CLI to the host's OS user, and nothing a browser
    can present does. The loopback browser client stays read-only for
    credentials and names the CLI command. On a host without the desktop app a host-local `octant` prompt, or a device the host's own person paired, saves a key.
  - **Store absent or locked.** `octant server run` starts a credential
    broker on Linux whether or not a keyring answers at start. Every call
    reaches Secret Service (`org.freedesktop.secrets` on the user bus) through
    `/usr/bin/secret-tool` then, so a keyring started or unlocked after the
    server works on the next call with no restart, and Octant caches no
    verdict about it. A call that cannot reach the keyring refuses as
    `credential-store-unavailable` with the store's cause when it can tell:
    locked, no `Login` collection, no service running, no `secret-tool`,
    denied, or no answer inside the limit. The CLI and the desktop window show
    the cause and the next step. The desktop on Linux selects its Secret
    Service stores the same way, without a startup probe, and the Providers
    and Add endpoint banners read the store again each time they load.
    On macOS the Keychain broker and its helper are owned by the desktop app:
    when the desktop runs the host, the same routes store through its broker
    into the Keychain; `octant server run` on a macOS host without it starts
    no broker, the routes refuse as `credential-store-unavailable`, and the
    CLI says to save the key in the desktop app. Octant adds no server-owned
    Keychain path for that case, and nothing else stores the key.
    A locked collection, or one that would need an unlock prompt a headless
    session cannot show, fails the store as unavailable. Nothing is written
    in either case, and there is no fallback to a file, the data directory,
    or an environment variable. A turn that resolves a key from a locked store
    fails with the driver's existing unauthenticated state.
  - **Replace and remove.** `set` on an instance that already has a key
    refuses unless `--replace` is given, so a mistyped name cannot overwrite
    another endpoint's key. Replacing overwrites the entry in place with one
    plain key. An instance whose stored value is a pool of several labelled
    keys (see Credentials under [providers](#providers)) refuses a replace,
    because one key would silently drop the others; the person removes the
    pool and sets one key. A failed store leaves the old key in use, and the
    next connection check or turn resolves the new key without a restart.
    `key remove` clears the key and leaves the instance configured and
    unauthenticated. It also accepts the id of a removed instance, so a key a
    removal left behind can be cleared, because clearing a secret is never a
    widening. The routes run one key change at a time, and a `set` reads the
    instance again after the store: if it was removed, or its version moved
    (a new base URL or authentication from Settings) while the key was being
    written, the key is cleared and the `set` refuses as `not-found` or
    `changed`, so a concurrent change can neither leave an orphaned secret
    nor send a key entered for one endpoint to another.
  - **Remove a provider with its key.** `octant provider remove <instance>`
    removes the instance through the same provider service Settings uses, so
    that service's own refusals (an active session, the implicit owner of an
    account) apply and are reported as `provider-refused`; then it clears the
    key. The provider goes first, so no instance is left without its key; if
    clearing the key then fails the command says so and names
    `octant provider key remove <id>`, and the host clears it at its next start
    (below). It takes the same references and gives the same refusals as
    `key remove` (`not-found`, `ambiguous`, `credential-store-unavailable`,
    `unauthorized`), refuses before touching anything when the credential
    store is unavailable, and does not accept a removed instance's id.
  - **Journal and reconciliation.** Each store, replace, and remove is
    journaled as a `provider-key.recorded@1` request before the store is
    touched and as a `completed` outcome after (`failed` only when a removal with its provider never reached the provider) (Secret Service and
    the journal cannot be updated atomically), on an aggregate per instance
    ([`providerKeyJournal.ts`](../apps/server/src/providers/providerKeyJournal.ts),
    [`providerKeyJournal.ts` contract](../packages/contracts/src/providerKeyJournal.ts)).
    A record holds the instance id, the action (`set`, `remove`,
    `remove-with-provider`), the instance version, the local window id, and the
    outcome, and never the key, its length, prefix, or hash, because a hash of a
    short key can be guessed offline; the schema rejects any other field. A
    request that cannot be journaled refuses the change (`journal-unavailable`)
    before the store is touched; an outcome that cannot be journaled is
    best-effort, and a store error leaves its request unsettled because it
    does not say whether the write committed. At host start, before the routes take a change, every request
    without an outcome is settled: a `set` whose instance is gone or was
    reconfigured since the request has its key cleared, an unchanged instance
    keeps whatever the store holds; a `remove` clears the key; a
    `remove-with-provider` clears it once the instance is gone, and keeps it
    (recorded as abandoned) when the instance is still configured, because the
    provider was never removed. Settling is idempotent and only ever clears, and
    an unreachable store leaves the request for the next start. The authority
    boundary above is unchanged: the new route sits behind the same bridge
    secret, window capability, no-`Origin`, and loopback checks.

- **The credential tool.** An agent reaches the person-held credential paths
  below, one-use cards, named credential commands and
  [thread secrets](#thread-secrets), through one app-managed tool,
  `octant_credential`, in Code, and in Work for thread secrets alone. Its
  operations are `request-secret` and `run-with-secret`, which thread secrets
  describe; `help`; `list`, which
  returns the registered operations (id, label, reason) and the saved commands
  (id, label, executable, arguments, Project directory) this thread can use,
  never a destination request, account, vault reference or value; `request`,
  which opens a one-use card for a registered operation; and `run-saved`, which
  asks the person to review one run of a saved command. Each side keeps its own
  authority check, unchanged from the two tools it replaces, and `list` shows
  only the sides that pass theirs. The tool is offered only when at least one
  side passes its check and has something to use: a registered operation, or a
  command saved for this Code Project. Both are host-memory facts, so the
  decision is taken when the turn's tools are composed; a command saved during
  a turn is offered from the next turn, and a side that was not offered stays
  refused for the whole turn. Where thread secrets are offered, which is every
  Code turn the profile allows and every Work turn whose person can answer a
  card, the tool is always there and its definition never changes, in Plan too:
  a provider that keeps a session's tools takes a changed definition for a new
  one, and entering Plan or saving a first command would break off the session.
  Where they are not, the schema a provider sees lists exactly the operations
  it can call. No provider defers the tool behind tool search. The profile allowlist names `octant_credential` for
  both sides; a stored allowlist that names only a former tool name admits
  neither side, so it fails closed. The description says to ask with a card instead of in chat, that a decline
  is final, that no operation returns a value, and that the tool
  is not a general command runner: ordinary commands stay with the terminal and
  shell. The verbs follow the repository's tool families (`help`, `list`);
  `request` matches the card's own name, and `run-saved` says in the name that
  only a command the person already saved can run, which `run` alone did not.
- **One-use credential cards.** The credential tool's `request` operation can
  ask the person, at the owning local window or, not built yet, a paired device
  that can open the thread, to authorize one supported integration operation.
  The first consumer is `linear-account-check`, a fixed read-only
  `viewer { id }` request to `https://api.linear.app/graphql`. It is available
  in Code when the provider carries app-managed tools, the profile allows the
  tool, the thread is active and outside Plan, and the integration is effective.
  A bundled Azure integration also registers `azure-subscriptions-check`: one
  fixed HTTPS GET to `https://management.azure.com/subscriptions?api-version=2022-12-01`,
  using the person's unexpired short-lived Resource Manager bearer. The card
  displays the entire approved URL and returns only HTTP status, cancelling the
  response body without parsing it so a large subscription list stays valid; subscription data
  and token material never reach the agent. The token's actual account and RBAC
  can be broader than this request; Octant neither guesses nor narrows those
  claims. The descriptor admits GET without a body or the existing fixed POST
  with a body; redirects and pagination links are never followed. Azure CLI
  credentials, token-file leases and ambient Azure stores remain unavailable.
  The host supplies the label, purpose, destination and action text from the
  registered consumer; agents cannot supply a URL, query, credential reference,
  file destination or command. Consumer descriptors use the public
  `@octant/plugin-api/credential-request` contract and register through
  `IntegrationHostPort.registerCredentialOperation`. The host snapshots bounded
  descriptors, rejects duplicate identifiers and unsafe destinations, and returns
  an idempotent release function. The tool lists only the currently effective
  registrations and rechecks that the same registration still exists at use. The bundled consumer registers from its plugin factory through this same port;
  server startup does not import its descriptor or name its operation.
  - The card submits privately to `/api/credential-requests`, authenticated to
    its originating window or paired device (maintainer decision, 2026-11-12; not
    built yet: today paired clients are refused). It neither submits a
    chat message nor writes a credential to the journal. The host immediately
    claims the request before asynchronous work, rechecks thread, Project,
    checkout, provider, profile and window authority, and performs at most one
    HTTPS request with redirects refused. The secret is transient request
    material in the host process, not a saved Keychain item or a broker grant
    reusable by another operation. No file, environment variable, persistent
    token slot or shell receives it. This deliberate one-shot path avoids
    creating stored material that needs later cleanup.
  - Requests expire after ten minutes of process-monotonic time; expiry is
    checked at submission. Cancellation, lost authority and tool-set teardown
    abort pending use. A restart loses every request. One window/thread has at
    most one outstanding request, and the host holds at most 128 records.
    Network use has a 15-second deadline and a 16 KiB response bound. Only a
    typed status returns to the model; response content and raw errors do not.
    There is no automatic retry or saved sign-in. An already transmitted
    credential cannot be recalled by cancellation.
  - Consent is one explicit submission in the card. Host-generated privacy
    text describes this specific consumer, not a general guarantee about every
    tool. A future credential-bearing command needs a separate consumer and
    its ordinary execution approval; it cannot reuse this card's grant.
    This card takes no administrator password and delivers to no command or
    file; [thread secrets](#thread-secrets) have their own rules for both. The
    person may instead submit a field reference from an already
    linked 1Password store. The authenticated broker reads that exact reference
    once, checks its link revision before and after lookup, and returns transient
    material only to the host's already claimed card operation. The host rechecks
    expiry and authority after lookup and before network dispatch. No reusable
    slot or reference is saved. Lookup failures consume the card and show a
    bounded actionable cause; a new card requires new consent. There is no
    automatic linking, unlocking, fallback or retry. Item references resolve at
    use, including rotated values, under the existing linked-store rules.

<a id="thread-secrets"></a>

- **Thread secrets.** An agent in a Code or Work thread may ask the person for a
  secret its work needs: an API key, a token, or an account password for `sudo`
  (maintainer decision, 2026-11-24). Built. On this Mac, Computer use registers
  as a handle consumer for `type-secret` into verified password fields
  ([Computer use plugin](#extensions-and-skills); maintainer decisions,
  2026-11-24 and 2026-11-28); disposable desktops are deferred.
  - **Request.** The agent names the secret, a label, a kind (`token` or
    `account-password`), a reason, an optional setup page, up to eight fields and
    a delivery. It can never pass a value: the person enters it in the card every
    time, and one pasted in chat is not picked up, stays in the chat and should be
    changed (maintainer decision, 2026-11-24). Labels, reasons and placeholders are one line of visible text: no
    control, reordering or zero-width character, so the card cannot imitate
    Octant's own words. A setup page is an http or https address with no sign-in
    in it, shown as the browser will open it. Chat is refused. A thread has at
    most two cards waiting, so its cards cannot keep another thread's from
    opening. A card never expires: it ends with its answer, its turn, its
    thread's archive, its window, its authority or the host. The agent asks
    with `octant_credential` in a Code or Work turn started at a window here or
    at a device this host's person paired at Full; a routine's turn has nobody
    to answer and is offered none of it, and Plan refuses each use. Its host
    line and description tell it to ask this way for a password manager's value
    (`op read`, `op run`) and run the command with `run-with-secret`, rather than
    run the manager's command line, whose approval appears only on this
    computer's screen. This is guidance: nothing refuses, blocks or rewrites
    such a command (maintainer decision, 2026-12-01).
  - **Where it is answered.** The [card](design/thread-view.md#secret-cards)
    submits to `/api/thread-secrets`, which the private listener never forwards
    and which takes a local window alone: the window that raised it, or, for a
    paired device's card, a window that could drive its thread. A device that
    acts as this host's person (the phone app, a paired browser, or the desktop
    app viewing another computer) reads a thread's cards and answers one on
    `/api/thread-secrets/paired` (maintainer decision, 2026-12-01). That is a
    device the person paired at Full or an owner device this host honors; an
    agent's grant, another device the hub introduced and a device the person
    paired below Full are refused. The device's session
    and standing are read again once every field is read, and again once a value
    is kept, before anything is granted, and the grant is journaled as the device
    that answered. A device takes a typed or pasted value or a remembered typed one. A linked store stays with its person at the computer:
    its sources are left out of a device's card and an answer naming one is
    refused as `not-linked`. To give a 1Password value from a device, the person
    copies it in that device's own 1Password and pastes it into the card, so
    1Password's approval happens on the device they hold; Octant reads nothing of
    the device's 1Password. Needs you lists the card by its title and reason
    to whoever may answer it (a paired browser has no Needs you, and shows the
    card in its thread), and the paired phones' notification names the
    thread and nothing of the ask.
  - **Picking a 1Password item.** A waiting card can list the linked store's
    vaults, a vault's items and an item's fields by name. The broker runs the
    tool with ids alone as arguments, reads an id, a label and a field's
    address from its output and drops the rest, so nothing a field holds and no
    user name leaves it. It lists at most 1,000 names and says when more were
    there, only while the store is linked and the card waits, and an unlink
    meanwhile shows nothing. One-time codes, files and empty fields are left
    out. The address is by id, so a renamed item still answers. The default
    account is listed.
  - **Seeing and ending them.** The thread's info panel lists its active
    secrets and Settings › Secret stores lists every thread's, each with its
    source, its time left and Revoke, and what Octant remembers with Forget.
    A revoke ends the secret everywhere and deletes its file. Forgetting
    deletes a typed value from the credential store and changes nothing in
    1Password; a thread that holds the secret keeps it for its own time.
  - **Lifetime.** The person chooses on every card: this command, this turn, one
    hour, 24 hours, until the thread is archived, or Remember. It starts on their
    last choice for that name and kind, else 24 hours, else this turn under
    Strict. Strict offers neither 24 hours nor Remember, and an account password
    never offers Remember. "Until archived" stays under Strict because its thread
    bounds it and nothing under Strict writes a file. Time is the authority clock,
    which counts a suspended host's time.
  - **Delivery.** A `handle` is redeemed once, by a registered host or plugin
    consumer, for its own thread, and never by a command. While none is registered
    a request for one is refused before anyone is asked, and the agent is told to
    ask for a `file`. The thread's authority,
    Strict, the turn, the consumer's registration and the cancellation signal are
    read before the value is read and again after it. A 1Password item is read
    again at every redemption. The value stays redacted until the consumer says
    it is done or the turn ends. A `file` request also writes an owner-only file
    where the thread's own commands run outside an Octant sandbox; under Strict,
    in a sandbox, or for one command, nothing is written. Asking again for an
    active secret returns a new handle per field with no card, never a wider
    delivery, and never another turn's secret when it was given for one turn. The
    same retry key returns the same answer while it is still true.
  - **Run with a secret.** `run-with-secret` runs one command with the secrets it
    names as `OCTANT_SECRET_<NAME>` variables, for any provider in Code and Work.
    It is asked for as the thread's other commands are: the running turn's level,
    remembered answers, Octant Shield, new hosts and forge rules, with a line in
    Octant's words saying which variables it is given, and the whole command or
    nothing. Values are read only after that, held only for the command, and reach
    it only in its process's environment, never in its arguments, the approval, the
    Judge, a receipt or a log. The secret is spent and its use recorded as the
    command starts, so one the host refuses spends nothing, and a one-command secret
    goes to exactly one. A secret granted as a handle is never lent. The command runs
    in the thread's own shell, sandbox and folders, and its output is redacted before
    it is cut, with a value's remains taken off a cut edge. Plan and server Projects
    refuse it: on a server the value would show in its process list. `sudo` needs a
    thread with no sandbox, since a sandbox lets nothing raise its privileges; and at
    Full access the `reads-secrets-then-egress` tag reads the command's text, so a
    use is recorded and not tagged.
  - **Fresh each use.** A 1Password item the person chose to have read at each use is
    read by the broker as each command starts being prepared or each handle is
    redeemed. It is written nowhere, and kept nowhere but in what redacts it.
  - **Remembered secrets.** A secret a person chose to have Octant remember is kept
    for the host, not the thread, so a thread's purge leaves it. A typed value lives
    only in the credential broker's `/v1/thread-secret-credentials/*` namespace
    (Keychain service `thread-secret-credentials.v1`, Secret Service attribute
    `octant.thread-secret-credentials.v1`, a Credential Manager purpose of its own),
    keyed by an opaque secret id and served only on those routes, so no provider,
    connector, search key or other secret with the same UUID can read, replace or
    delete one. A linked item is kept as its address alone.
    `thread-secret-memory.recorded@1` on one host-wide aggregate holds the name and
    where the value is, before the store has it. It is offered on a later card for
    its own name, never for an account password, and used only when the person picks
    it there. A new one of the name replaces it. A step that fails, or a turn that
    stops meanwhile, leaves nothing kept.
  - **Files.** `<runtime>/thread-secrets/<host>/<thread>/<NAME>` on macOS and
    Linux, folder 0700 and file 0600, where `<host>` names the data directory:
    every host of one user shares the runtime folder, and each clears its own as
    it starts and stops. Windows has no owner-only mode, so there the folder is in
    the host profile's data directory, whose protected, inheritable access list
    admits its owner and the system alone. No file is written until what an
    earlier host left is gone. Every launch Octant confines is denied the folder,
    apart from the protected list: the person cannot remove that rule, and it
    holds for launches that carry only the sign-in rules. Octant's own file tools
    refuse it at every level, Full access included (maintainer decision,
    2026-11-24); an agent's own shell there can still read it.
  - **Record first.** Values are redacted, written under a name nothing knows,
    recorded, and only then put in place. A refused journal append leaves nothing
    behind, and a file that cannot be put in place leaves an earlier secret of the
    name as it was. `thread-secret.recorded@1` on one aggregate per thread holds
    metadata alone, with no free text; a thread's purge erases it, and the next
    start ends what a crashed host left open.
  - **Redaction.** While a secret is active its value, its base64 at each
    alignment, and its URL and JSON forms are replaced in runtime events, the
    service log, exports and tool-call records, at any depth, and in a key unless
    it reads as a field name. An agent cannot switch this off: a field it calls
    not secret is spared only when the person typed it for a token, on one line.
    Matches are found in the original text and overlapping ones replaced as one.
    An ended value stays redacted, and is kept for nothing else, until the host stops
    (maintainer decision, 2026-11-24): the token usually still works and may
    still be in the agent's context. At most 128 ended values are kept, the
    longest ended leaving first.
  - **What it does not cover.** A command that runs without a sandbox (Full
    access, and most providers below it outside Strict) can read any thread's
    file, print it, encode it or send it, and may keep a hard link. Redaction
    misses other encodings (hex, letter case, HTML, shell quoting, wrapped
    base64), a value split across streamed chunks, short lines of a multi-line
    value, values under six characters and plain ones under eight, and tool or
    approval requests; a value the host no longer keeps; and it is host-wide, so a value
    that is an ordinary word is hidden everywhere. Anything a runtime shows its
    model directly is outside it. Consent is to the thread, the name and the
    lifetime, so a repeat request may state another reason. A handle names no
    consumer. The kind is the agent's claim. A window's end closes its cards and
    not its secrets, and any local window may list and end a thread's secrets. A
    crash leaves files until the next start.

<a id="linked-secret-stores"></a>

- **Linked secret stores.** A person may link a secret store they already use
  and point a credential at an item in it. Octant never holds the value: the
  broker fetches it at use, returns it to the one caller that asked, and drops
  it. Built for the 1Password CLI; the seam is a closed list of adapters
  ([`linkedSecretStores.ts`](../packages/host-runtime/src/linkedSecretStores.ts)),
  each answering `probe` and `read`, so another tool (the Bitwarden CLI, a macOS
  Keychain item) is a new adapter and no change to the broker, the journal, or
  Settings.
  - **Link.** Settings › Secret stores sends `link-store` to the host-only
    `/api/secret-stores/commands` route (a local window or a paired device by
    maintainer decision, 2026-11-12; not built yet: today `/api/secret-stores` is
    a remote local-only prefix, so a paired device is refused). The broker's
    `/v1/secret-stores/link` links a store only while its tool is installed and
    the store is open, and records the store and the link time in
    `secret-stores/linked-secret-stores.json` in the data directory (mode 0600,
    removed by a complete-data removal). A locked store, a missing tool, or an
    unreachable store is reported as a value (`store-locked`,
    `tool-not-installed`, `store-unavailable`) and nothing is linked. Unlinking
    leaves every pointer in place and makes each fail closed
    (`linked-store-not-linked`) until the store is linked again.
  - **Point.** `point-provider-key` names a provider instance, a store, and an
    item reference. The host accepts it only for an instance that sends an API
    key or bearer token, only after the broker proved the item resolves right
    now (a locked store or missing item refuses and writes nothing), and never
    over a key the person stored: that refuses as `key-already-stored`, so the
    person removes it first. The pointer replaces only another pointer.
    The host rereads the provider after the item check: a provider removed or
    reconfigured meanwhile has already had its key cleared, so the new pointer is
    deleted and the change refused (`provider-changed`), the same protection the
    pasted-key route applies, so a delayed write never sends an old endpoint's
    key to a new one.
    A connector's secret does the same: in Add an MCP server, a secret row
    marked "From 1Password" sends `linked: { store, reference }` with an empty
    value, the host points the generated secret id at the item (refusing the add
    when the store is locked or the item is missing) and journals it with a
    `connector-secret` target, and removing the server clears and journals the
    pointer. The id resolves through the broker's connector namespace; no other
    namespace follows a pointer, and no route returns one as a value. A pasted value that looks like a pointer is
    refused by the broker's `set`, and the desktop's key operations refuse to
    replace or edit a pointer, so a reference changes only through the
    journaled route.
  - **Use.** The provider's existing path asks the broker to resolve the
    instance id. The broker reads the pointer, runs the adapter (for `op`:
    `op read --no-newline <reference>`, with the reference validated as an
    `op://vault/item[/section]/field` address and passed as one argument, never
    through a shell, with Octant's own `OCTANT_*` variables removed from the
    tool's environment, a timeout, and a size bound), and returns the value in
    that response alone. The tool's own words are read once to classify the
    outcome and dropped. A fetch is never cached: a rotated item is used at the
    next request.
  - **Failure is a value and fails closed.** `locked`, `missing`, `unavailable`,
    `not-linked`, and `invalid-reference` each answer with a typed cause and no
    value, and the provider's turn fails with its existing unauthenticated or
    unavailable state and a message that names the store and never an item or a
    value. There is no fallback to a stored copy, a file, or an environment
    variable.
  - **Journal.** `secret-store.recorded@1` on one host-wide aggregate
    ([`secretStoresJournal.ts`](../apps/server/src/secretStores/secretStoresJournal.ts),
    [`secretStores.ts` contract](../packages/contracts/src/secretStores.ts))
    records `secret-store.linked`, `secret-store.unlinked`,
    `credential-reference.set` (store, reference, whether it replaced one) and
    `credential-reference.cleared`, each with the local window id. A reference
    names an item and is journaled; the value is not an input to any record, and
    the schema rejects any other field. A change is made and then journaled; when
    the journal refuses, a link or a new reference is undone and the answer says
    nothing changed, and an unlink or clear that cannot be recorded says it was
    made but not recorded. An earlier pointer is put back through the broker's
    `restore`, which writes the pointer without reading its item (the item may be
    gone or its store locked by then); if it cannot be put back, the new pointer
    is removed and the answer says so, so an unjournaled pointer never stays
    active. Google command-line selection additionally records
    `credential-reference.requested` before dispatch, after fresh admission of
    the person's local window (a paired device's session too once built). This
    is the person's exact consent, not proof that the broker
    committed a change. An unknown reply tells the person to read the current
    account; it is never reported as an unchanged or confirmed selection.
  - **Browser credential-use permission.** Vendor partner autofill access for
    Octant is unverified and is not assumed or required by this CLI-backed
    binding. No partner signup or extension compatibility is implied.
    A local window, or a device that acts as the person and holds the page's
    paired lease (maintainer decision, 2026-12-01), may review a selected
    1Password account/vault/item and record a distinct
    `browser-credential-grant`, never an OAuth identity or a store unlock.
    The Browser derives the owning task, Project, profile and exact HTTPS
    origin, including port, from a live native context. Review and save need
    its sign-in or take-over hold. This first binding supports only the top
    frame; iframe targets, unattended callers and headless contexts are
    refused, as are a device paired below Full, any other hub member, an agent
    grant and a device that does not hold the page. A device's review and fill
    plan are bound to its device id, session and credential generation; its
    answers name only the page's own site among the item's saved websites; and
    its records name it as the envelope actor, with its scope id as
    `windowId`. Arbitrary page scripts remain a separate capability.
    The person picks the item from the saved logins for the page's exact
    origin. The broker runs `op account list`, then for each account
    `op account get` and one `op item list --categories Login`, with ids alone
    as arguments, and keeps an item only when its saved websites include that
    origin and a review would accept them (one to eight plain HTTPS
    addresses). It returns the account's name, the vault's name, the item's
    title and the three ids, at most 20 with a mark when more exist, and drops
    every user name, field, other website and item saved for another site. It
    answers only while the store is linked and unlocked, and an unlink or
    relink meanwhile shows nothing. A window may type the three ids instead.
    The broker requests only the selected item with explicit `--account` and
    `--vault` IDs. CLI item JSON may contain concealed values; the adapter
    projects only IDs, bounded title, item version and saved HTTPS origins.
    Metadata responses contain no field values, OTPs, raw JSON or diagnostics. Missing,
    malformed, non-HTTPS or more than eight saved websites refuse uncertainty;
    excess URLs are never silently dropped. A separate broker-session/link
    revision prevents a relink from matching earlier metadata. Legacy
    two-field credential pointers retain their strict decoder and behavior.
    Permission is scoped to one Project's eligible threads, or the stricter
    task/context. Private permits only task/context; Personal remains
    Project-bound. The reference-only grant and revocations are journaled;
    live grants are memory-only, expire at host restart or after eight hours,
    and are never restored from journal history. Website cookies do not renew
    them. Clearing a profile invalidates its reviews and grants.
    A saved grant is a permission snapshot, not executable credential
    authority. Metadata and page reads are separate observations, not an
    atomic transaction. Changed account/item version, link revision, site,
    frame or profile refuses matching on the next read; changed matching
    metadata removes and journals the grant. No immediate background
    invalidation is promised.
    Every fill revalidates the grant, selected account/item version, link
    revision, current held owner, profile and exact top document/form before
    use. The person reviews the username/current-password labels and exact
    submission/return origins, then approves **Fill selected fields**. Both
    exact origins, including ports, must appear in fresh selected-item metadata
    before the native reservation admits a private read. Missing sites require
    manual sign-in or the person correcting the item’s saved websites; Octant
    does not change metadata automatically.
    **Submit sign-in form** is a separate explicit action. Only one unambiguous
    top-frame form with fixed username/password fields, HTTPS action, POST
    method and same-tab target is supported. Changed fields, document, owner,
    profile or item refuse; MFA, CAPTCHA, passkeys and ambiguous forms remain
    manual.
    The broker's private consumer resolves only the selected Login item's fixed
    username/password fields from the same versioned result. Values stay in
    host memory between that consumer and the native form effect, never in a
    server runtime port, broker HTTP response, app UI, journal, workflow or diagnostic.
    A short-lived native one-shot reservation holds actions, snapshots, peek
    and diagnostics throughout private read and effect. Reservation epochs
    discard an overlapping read even if it finishes after release. The server
    applies the same publication fence to point descriptions/crops; native
    point implementations must preserve it when integrated. A cancelled read
    retains exclusion until it settles, including when the prepared plan
    expires during that read. The native effect checks the earlier of the grant
    and plan deadlines after final DOM validation. Expiry invalidates eligibility
    without releasing custody-owned observation exclusion. Point selection cannot release the
    independent fill hold.
    Native commit start consumes the validated plan once. Cancellation or
    revocation before start invalidates it; after start, a receipt reports
    possible/completed effect without claiming undo. Submission has its own
    validation, cancellation and receipt, independent of the earlier fill.
    Final DOM refusal with no effect leaves no added navigation permission.
    Explicit SSO submission may temporarily admit only its exact HTTPS outbound
    and original return origins, for the submitting view's top frame, for at
    most ten minutes. It changes neither the agent allowlist nor permanent
    person-origin grants; subframes and other tabs do not inherit it. No
    credential use on an unmatching SSO site is authorized. Unexpected hops
    refuse, while approved hops keep the same task/profile. Electron's frame
    navigation/redirect events must provide main-frame evidence; unknown frame
    identity receives no temporary permission.
    A filled form is not authentication. Outcomes distinguish filled,
    authentication-required, denied, cancelled and failed. Resuming requires
    the person's existing handoff after the protected operation ends. The
    website receives the credential and its own scripts can retain or reflect
    it. Observation exclusion during the operation and credential-free broker
    results do not prove callbacks are gone, that a reload erased them, or that
    later page content cannot reflect credentials. Consent states this limit;
    the separate [bounded Browser script operation](design/browser-agent-tool.md#bounded-page-scripts)
    explicitly authorizes ordinary DOM/account access only at Full access in
    its current implementation. It cannot overlap private credential custody,
    but previously installed callbacks may persist. Fixed-reader redaction and
    credential-free broker results are not an arbitrary-script password
    non-observation guarantee.
  - **Named credential commands.** Settings › Secret stores saves a fixed
    reference-only binding for one Code Project: canonical recipient executable
    and SHA-256 digest, bounded fixed arguments, relative Project directory,
    explicit account ID and 1–8 immutable vault/item/section/field environment
    references. The installed `op` 2 executable, version and digest are pinned
    at save time through the same discovery locations as the linked-store adapter;
    replacement requires a new binding. The discovery invokes only `--version`.
    Reserved process, loader, Git, SSH, credential-tool and Octant environment
    names cannot become mappings; this is not an exhaustive defence against
    arbitrary runtimes or a hostile recipient at Full access.
    A normal Code task's credential tool `run-saved` operation selects only a
    binding ID; the Code conversation offers the same review/run service to the
    person.
    Every run needs a separate one-use credential approval within three minutes,
    the originating registered local window or, not built yet, the originating
    paired device, and ordinary Code command policy.
    Ask for approvals and Auto-accept edits keep the recipient OS-confined;
    Full access with Strict off permits ordinary unrestricted commands. Strict
    keeps the recipient confined at Full access too. A host command borrows the
    active turn's immutable policy or owns a freshly admitted command scope;
    credential consent records the effective Strict state. Changes to that
    authority invalidate pending consent. Plan and unknown postures
    refuse. Ordinary approvals and Auto Shield remain additional to credential
    consent; saving a binding never approves an ordinary command or destination.
    No routine, managed-child tool set,
    paired scope or headless caller inherits it.
    The server derives the current Project, checkout, profile, provider and
    active-turn posture. After process preparation it rechecks Project/checkout
    authority synchronously, asks the owning root seam to verify the managed
    receipt and root identity, and checks the broker's linked-store revision.
    Same-process window revocation, unlink, binding edits and authority changes
    invalidate pending use; across broker/filesystem awaits these are the last
    observed revisions, not an atomic distributed revocation transaction.
    The broker's fixed `/v1/secret-stores/command-use` route validates references
    and link revision only. It cannot launch a process or return a secret.
    The existing owned process port executes `op run --account ID --` followed
    by the host-prepared target and the reviewed recipient arguments, with
    references, a sanitized inherited baseline, bounded output and a
    1–300 second run timeout. The approval deadline stops governing after actual
    child start. After any credential-tool authentication wait, the bootstrap
    checks the recipient's canonical path, bounded SHA-256 digest and file
    identity again, then replaces itself with that recipient through `execve`.
    A replaced recipient refuses silently. This closes the authentication-wait
    gap; the final hash-to-exec syscall race remains, so the pin is last-observed
    identity rather than an atomic executable-file-descriptor guarantee.
    The bootstrap uses the server's canonical trusted runtime, whose file
    identity is rechecked before parent spawn. Packaged desktop uses its own
    Electron runtime in Node mode; supported Node and Bun hosts use their own
    runtime. Missing `execve` refuses without retry. Runtime loader environment
    variables are excluded before startup, and bootstrap-only Electron flags
    are removed before the recipient. The runtime remains part of the trusted
    host installation; its replacement is not covered by the recipient pin.
    Below Full access and under Strict, `op` authenticates outside confinement and can launch only
    the already prepared Seatbelt or Bubblewrap target. The policy, read roots
    and pin derive from the recipient, not `op`. The capsule runs only fixed
    host code before the recipient: native env promotes the launch proxy URL
    inside confinement and removes its private source, then the host runtime
    verifies the recipient pin. The confined bootstrap preserves only the
    host-owned `NODE_USE_ENV_PROXY=1` activation; user mappings cannot set Node,
    Bun, Electron or proxy configuration variables. The auth parent receives no
    ordinary proxy variables. Recipient network uses the current per-launch
    egress rules and one-use confirmed hosts; closure and audit/taint summary
    settle before output may return. Ordinary authority/posture and forge branch
    checks run again at final parent admission. Recognizable forge writes below
    Full access require the structured tools. Failed audit withholds output.
    A missing wrapper, unsupported runtime or preparation failure never retries
    without confinement. Ordinary system reads remain permitted; this is not a
    denial of every path outside the Project. Protected provider accounts lose
    their own-account exemption, and the default `~/.op` and `~/.config/op`
    directories stay denied even beneath broader roots. Credentials remain in
    the recipient environment; no file or callback returns them to Octant.
    At Full access with Strict off the recipient and descendants have ordinary Full access.
    All postures receive credentials directly from `op`; default vendor concealment cannot
    prevent encoding, file writes or network disclosure. Octant does not claim
    exact-value redaction for values it never receives.
    Cancellation before spawn has no command effect. After spawn, cancellation
    requests owned process-group termination and reports possible effects,
    including uncertain cleanup; it cannot undo effects or revoke a credential.
    Exit zero proves process exit only, not account authorization or success of
    the intended business operation. Journal records reference bindings,
    revisions and approved/started/outcome metadata, never resolved values or
    process output. Restart restores bindings, not approvals or output.
    Preparation operation IDs replay only while their in-memory request/receipt
    is retained. After eviction or restart, preparation needs a distinct request
    and fresh approval; an old approval ID refuses. A new approval does not
    imply an earlier process or its effects stopped. The one-time HTTPS token
    card and AWS temporary-session path remain independent.
  - **AWS command line.** Settings › Secret stores › AWS command line points
    the AWS command line at the two items that hold the person's access key
    pair (`point-aws-cli-key`; the broker proves both resolve now, as for a
    provider key). The pointer lives beside the linked stores in
    `linked-secret-stores.json`, and naming items, it holds no value. Each
    Octant Harness shell command, at every level, asks the broker
    (`/v1/cloud-cli/aws/session`) as it starts; the broker reads both items,
    asks AWS STS for a session with `GetSessionToken` (one hour, signed with
    the platform's Signature Version 4 like cloud request signing), and
    returns the session alone, which the command gets as `AWS_ACCESS_KEY_ID`,
    `AWS_SECRET_ACCESS_KEY`, `AWS_SESSION_TOKEN`, and
    `AWS_CREDENTIAL_EXPIRATION`. The long-lived pair never leaves the broker
    and is never kept. A session is handed out again while more than 15
    minutes of it are left, and forgotten when the pointer changes or is
    removed; an unlinked store hands out none. A failed attempt answers for
    30 seconds before the store and AWS are asked again, and a command waits
    at most 15 seconds for its session, then runs without one. The session's secret and token
    are noted as issued, so redaction removes them wherever a command's output
    is kept. A locked store, a missing item, a refused key, or an unreachable
    AWS gives the command no credentials, and the AWS command line says it
    found none. A change journals both items in one append as two
    `credential-reference.set` or `credential-reference.cleared` records
    (target `aws-cli-key`, part `access-key-id` or `secret-access-key`), and
    a change the journal refuses is undone as a provider key's is. A provider
    runtime's own commands get no session: its process outlives one.
    - _Rationale._ The person pointing the pair is the grant, so every
      harness command gets the session, a marked thread's included: the
      command still passes the thread's level, its approvals, Shield at Auto,
      and the egress rules, and a session without multi-factor sign-in cannot
      call IAM. `GetSessionToken` over `AssumeRole` because it needs no role
      for the person to set up and gives the same reach as the pair, never
      more. One hour so a long command does not lose its credentials midway;
      AWS's shortest, 15 minutes, would cut off a long sync.
  - **Google Cloud command line.** Settings › Secret stores › Google Cloud
    command line accepts a linked 1Password item containing service-account
    JSON, the exact expected service-account email, and explicit Google OAuth
    scopes. Review and confirmation are separate from entering the reference;
    a read of Settings never issues a token. The public pointer and scopes
    live in the existing `linked-secret-stores.json` sidecar; the key does not.
    Only a live local host window can change this selection. The account's IAM
    roles can reach several Google Cloud Projects: an Octant Project or a
    default `gcloud` Project does not narrow those roles.
    - The broker alone reads the JSON and signs an RS256 JWT with the selected
      email as issuer, the exact selected scopes, and
      `https://oauth2.googleapis.com/token` as both audience and exchange
      endpoint. It ignores the item's `token_uri`; delegated subjects,
      impersonation, and arbitrary endpoints are not supported. A JWT lasts
      at most one hour. Store reads and token exchange each have a ten-second
      bound. The broker caches only the resulting short-lived access token,
      uses a conservative expiry, and refuses a different returned scope set.
    - Each ordinary Octant Harness shell command receives only a token file
      through `CLOUDSDK_AUTH_ACCESS_TOKEN_FILE` and a private `CLOUDSDK_CONFIG`.
      The file is mode 0600 in a host-owned mode-0700 command resource directory;
      confinement grants that resource read access and only its configuration
      child write access. Confined harness launches deny the shared Google
      resource root before reallowing their own resource, including launches
      without a selected account; an overlapping writable binding is refused.
      Full access retains its existing unconfined, soft boundary. No grant
      widens the shared script directory. File
      logging, usage reporting, and prompts are disabled. The broker's reusable
      key, provider-native harnesses, worktree setup, ADC, `gsutil`, and `bq`
      are outside this channel. A command receives no mid-command refresh.
    - Selection changes and unlink invalidate pending issuance and prepared
      launches, checked again synchronously at the actual spawn boundary.
      A running command may retain its already-issued token until expiry;
      Clear removes future use, not Google-wide revocation. Issued tokens are
      registered for output redaction. An unavailable or expired configured
      channel receives an empty token file and isolated configuration with a
      recovery message, so it cannot fall back to the host's saved sign-in.
    - Startup first reconciles the existing owned harness process receipts.
      Each recovery stage has a ten-second bound. Only confirmed process
      recovery permits removal of prior `google-*` resources beneath this
      dedicated root. Failed or uncertain recovery leaves those files intact,
      disables Google issuance, and keeps the rest of the host available.
      An unrelated command can still run with the token-free configuration.
      Normal command completion removes only its owned resource directory.
    - _Rationale._ The selected token-file interface is supported by `gcloud`
      and gives each command an explicit lifetime and isolated configuration.
      Current `gcloud` also supports a direct access-token environment value;
      this adapter does not use it. Installed SDK, OS confinement, and live
      account acceptance remain separate from fake-token protocol tests.
    - The host-wide Octant credential guard includes `harness/cloud-cli`
      beneath the data directory. Other confined processes cannot read its
      running tokens through an ancestor grant; Octant's file tools refuse
      reads, writes and searches there at every level. Only the owning
      ordinary harness launch receives the narrow OS resource exception.
- **Organization sign-in on a host without the desktop app.** An Azure AI
  Foundry endpoint that signs in with a directory account and opted in to it
  (`deviceCodeSignIn`) signs in with a device code from
  `octant provider sign-in <instance>`
  ([`providerSignInCommand.ts`](../packages/cli/src/providerSignInCommand.ts),
  [`providerDeviceSignInRoutes.ts`](../apps/server/src/providers/oauth/providerDeviceSignInRoutes.ts)).
  Its `/api/desktop/provider-sign-in/begin` and `/poll` routes take exactly
  the caller the provider key routes take (bridge secret, window capability,
  no `Origin`, loopback). A paired device begins one over its own authenticated
  session, as it starts any provider sign-in (maintainer decision, 2026-11-12;
  not built yet: today the private listener never forwards these routes and the
  browser sign-in route never begins a device code). A code may be shown in a
  local desktop window as well as in the terminal that asked for it
  (maintainer request, 2026-11-12; built: the desktop's main process calls
  the same two routes for its own window, adding the bridge secret). The broker builds the tenant's device
  authorization URL from its closed issuer host and refuses a verification
  page off a closed list; the server follows an issued code until the broker
  settles it, so an interrupted command never leaves a grant without a
  pointer. An Amazon Bedrock endpoint signs in at its organization's single
  sign-on portal only this way, with no opt-in, since the portal's device
  authorization is its one flow; the broker accepts a verification page only
  on the portal region's device host or the organization's own access portal
  host. Settings' sign-in route answers a Bedrock instance's status and Sign
  out only. A paired device signs out as a local window does (maintainer
  decision, 2026-11-12; not built yet: today the route refuses a remote
  principal's Sign out before the pointer is read).
  [Enterprise provider identity](design/enterprise-provider-identity.md)
  owns the rules.
- **Cloud request signing.** The credential broker signs cloud requests
  itself ([`cloudIam.ts`](../packages/host-runtime/src/cloudIam.ts),
  [`sigV4.ts`](../packages/host-runtime/src/sigV4.ts)): Signature Version 4
  from the published algorithm with the platform's crypto, never a cloud SDK.
  A sign request names a credential reference and the request's own fields
  and nothing else; a digest, a date, or a scope of the caller's own is a
  malformed request, and a request outside the scope stored at sign-in (one
  partition, service, host, path prefix, and method from the broker's closed
  table) is refused before any credential is renewed or signature made. The
  portal session, its refresh token, the client registration, and the role's
  secret key never leave the broker; the raw resolve route refuses the grant.
  A signature answer carries the authorization, the date, and the role's
  session token, which the cloud requires beside every signature and which
  signs nothing without the secret key. Removing the endpoint, or changing its
  region, portal, account, or role, ends the portal session and deletes the
  grant before the change is journaled.
- **Artifact replica membership.** Each replica entry carries a detached
  Ed25519 signature from the device signing key the writing host holds for its
  replica instance, in a credential namespace of its own that provider
  credentials cannot reach — not a paired client's device key. There is no
  replica key. The entry names that key, and the instance id is derived from
  it, so a record that fails verification under its own key, names an id
  that is not its key's, or is not the canonical encoding of its entry with
  the canonical base64 text of its signature, is not valid and is journaled as
  unreadable.
  Membership is derived from the valid records a host holds and the founder it
  pinned; an entry counts only when its writer is admitted through a chain of
  signed approvals and acceptances from that founder and the entry sits at or
  before any cut on it and, when a revocation names the slots its writer read
  as the subject's own (`kept`), in every such revocation's kept slots, so a
  slot the revoker did not read as the subject's stays closed to its key. A new computer joins by writing a join request into
  the store, signed over the time it was written; a request older than a day
  is not offered for approval. A member in good standing approves it by name,
  and only the store's own copy of the request can be approved, not a copy a
  caller hands over. A short matching code, compared on both screens, is a
  consistency check that the request, the approving computer's key, and the
  founder are the ones the joining computer means. It is not a secret and not
  a tamper proof: six digits leave room for someone who can write the store
  to search offline for a substituted join request that yields the same
  code. The signatures and the verified approval chain, not the code, make
  the records authoritative. The joining
  computer then signs its acceptance of that one approval, which makes the
  approver its only parent. Revoke writes a signed revocation, and only a
  computer that brought the revoked one in, directly or through others, can
  revoke it. A member leaves by signing a left record with its own key, which
  cuts it just before that record; it then forgets its identity and deletes
  its device key. Store setup, joining, revoking, and leaving are done by the
  person at a local window or a paired device (maintainer decision, 2026-11-12;
  not built yet: today never from a paired phone). Store credentials live in the host credential store — macOS
  Keychain or freedesktop Secret Service — and are not written into the
  replica. An S3-compatible store is contacted only over authenticated TLS. A
  plaintext endpoint is refused, and store credentials are not sent on it.
  The storage provider can read the synced content: the artifact versions and
  tombstones are plain files. Settings and the user guide
  (`octant-site/docs/guide/sync-artifacts.md`) say so before sync is turned on.
  Opt-in encryption of replicas is not this rule. A replica import appends
  versions to this journal and adopts nothing else. Membership accepts an
  entry signed by an admitted instance's device signing key, within its cut
  and its kept slots, as authentic. It does not delegate host authority between hosts.
- **Replica store endpoints.** A bucket endpoint must be `https` with no path,
  query, or user info, and must not be link-local — IPv4 `169.254.0.0/16` or
  IPv6 `fe80::/10`, literal or IPv4-mapped — where cloud instance metadata
  answers; the contract refuses it before any request is signed. Loopback and
  private ranges stay allowed, because a self-hosted bucket server such as
  MinIO on the same machine or LAN is a legitimate store. A host name is not
  resolved to check where it points; the endpoint is whatever the person on
  the host typed, and only that person can set it.
- **Hosts never trust each other.** Multi-host views merge read models
  client-side without transferring authority. Federation shares no
  credentials; the explicit
  [Shared sign-ins](design/hub-and-spokes.md#shared-sign-ins) API-key copy
  requires a fresh own-unlock on each host and a one-use receiving ticket.
  Subscription sign-ins refuse copying. Completing
  all-hosts honesty, pairing at scale, and conflict presentation is client
  registry work, not a new trust boundary. Conflicting facts stay under their owning host;
  create and mutation routing name one destination and refuse when that host is
  not routable — they never queue offline work or convert one host's read model
  into authority on another. An agent message to a thread on another hub
  member is not offline work: it carries no authority and the receiver admits
  it afresh, so it waits on the sender until that member answers
  ([Hub and spokes: messaging between members](design/hub-and-spokes.md#messaging-between-members)). An all-hosts list keeps every registered host;
  an unreachable host's cached items stay listed as stale and read-only, and
  an authority-bearing mutation is allowed only on a host whose read model is
  ready. A host shows as an environment under the person's name for it, and
  the window's own host is always "Local"; a row names its environment only
  when it is not this one, filtering and ordering by environment are client
  view state, and "All environments" includes hosts that connect later. The
  hub-and-spoke design keeps this rule: a hub introduces hosts and
  devices to each other, an introduction grants only what the receiving host's
  person allowed when it joined the hub (by default full membership, which
  never reaches Full access, and an agent from another member never answers
  an approval), each host
  stays the only authority over its own threads and journal, and what one host
  may do on another is only the grant the receiving host keeps
  ([Hub and spokes](design/hub-and-spokes.md#journal-and-authority-boundaries)).
- **Host platform in copy.** The host's identity report (`GET /api/hosts`)
  carries the host's `platform`, set from `process.platform`; it is optional
  in the contract because an older host does not send it. Only the loopback
  listener answers that route, so only a window on the host itself learns the
  host's OS. The private listener refuses `/api/hosts` before and after
  sign-in and never hands it to product dispatch, so a paired device or
  remote browser learns no platform and its copy stays neutral. The renderer
  reads it from the window's own host's answer, not from federation registry
  entries, which are the client's records and carry no platform, and copy
  that names the host's computer or credential store follows it. Before the
  answer arrives, or from a host that sends none, copy uses the neutral "this
  computer" rather than the window's platform, which is wrong exactly for a
  remote window. Copy the server writes itself never follows
  `process.platform`, because a signed-in paired device can read it:
  destination labels such as the folder export's, refusal reasons such as the
  gist destination's, and refusals that name the host's window say "this
  computer" on every host. Only copy for a macOS-only capability, such as
  Computer use or the Apple workbench, names the Mac, which tells a reader
  nothing the capability does not.
- **Local servers and Running services.** Listener observation is ephemeral,
  scoped to listening sockets of the current user, and never journaled. One
  classifier decides what may be listed at all: a system daemon, another user's
  process, or an interpreter with no project and no editor lineage is omitted
  rather than shown disabled, so no surface can be read as a host process
  inventory. On Linux a Node main thread renames itself `MainThread`, so the
  scan names such a listener from `/proc/<pid>/cmdline` (program and script)
  before classifying; a command line it cannot read stays unclassified. The
  Code Environment reads it per thread. The start screen's
  Running services reads the same service host-wide (`list-running-services`
  on the same authenticated route; no thread or Project in the command) and
  adds one filter before anything is probed: a listener is published only when
  its working directory sits inside an active Code Project the Project
  bootstrap lists (today every active Code Project on the host, the same set
  the per-thread route resolves against; it does not vary by window), or inside
  the worktree of one thread of such a Project, which a host-written ownership
  receipt vouches for. A listener outside those roots gets no row and no health
  probe. Rows are Octant-owned (a live terminal descendant) or not owned. A
  not-owned row is any other admitted current-user listener in those roots
  whose lineage names no editor; an earlier Octant session, a terminal, Claude
  Code, or Codex could have started it, and Octant cannot tell which, so the
  row and its Stop confirmation say only that Octant does not own it. The same bounded scan, health phase and
  deadline apply, and a scan that cannot finish is a refusal, never an empty
  list. Open and Stop re-observe and re-classify by an opaque id that is not a
  process id and differs from the per-thread id for the same listener. Stop is
  judged under the origin's posture (a server in a Plan thread's own worktree is
  never stoppable; the Project folder is no one thread's, so a server there is
  judged approval-gated even when a Plan thread works in it), a server Octant
  does not own needs the confirmation naming process, folder and port, which a
  paired device gives as a local window does (maintainer decision, 2026-11-12;
  not built yet: today a paired device may stop only a server Octant owns);
  the actor comes
  from the request's authenticated principal. A window reads the host it is
  connected to; All Hosts federation does not carry these rows, with one
  exception: a desktop window whose Environments filter is narrowed to one
  connected paired computer reads that computer's Running services over its
  paired session, as that device (for a computer paired through Other
  computers the request travels through the desktop's main process, which
  holds it to the pinned key, since the window's page policy reaches loopback
  only; see Desktop pairing above), and opens its servers only live (below),
  never as one of its own Browser tabs; while that computer is not connected
  the card reads nothing and says so, never this computer's rows. A thread on
  a paired computer that the window follows (the Code start screen for that
  computer) lists the thread's own servers that computer can open (one
  Octant started, in the thread's own worktree; any other row says why it
  opens only there), and opens one the same way, live in Octant's own window or the default browser,
  through a grant for that thread's listing (`local-servers` source), so the
  host re-observes the row and the thread's authority there decides
  (maintainer decision, 2026-11-20: a remote page stays out of this window's
  Browser tabs, which belong to threads on this computer).
- **Proxy sessions and server grants.** A paired device asks for a grant to
  open one dev server from its own computer, under a proxy session that is
  separate from its product session. The rules in force:
  - **Proxy session.** Minted at `/api/remote/auth/server-proxy-session` from
    the ordinary device challenge, signed over a proxy transcript that differs
    from the product one only in its label, so neither signature becomes the
    other kind of session. It lives in the host's memory only, travels in its
    own `HttpOnly` cookie scoped to `/api/server-proxy/`, and reaches only the
    routes under that prefix, which are their own route-policy surface: never
    product routes, never forwarded or classified as product actions. A
    product session never reaches a proxy route. Each request carries the same
    signed envelope product routes use, re-reads the device, and spends a
    nonce from the session's own store (16,384 in the retention window). The
    proxy surface has its own concurrency: 64 on the listener and in the route
    policy, 32 per device in the session store, answered 503 with a one-second
    `Retry-After`, apart from the product budget, and a device decides one
    grant request at a time. A device holds at most four proxy sessions (a
    fifth ends its oldest) and the host 64. A session whose device is found
    revoked, expired, or rotated, by a request or by the minute sweep, ends at
    once, as a backstop to the credential hooks. A host restart ends every
    proxy session.
  - **Grant.** `POST /api/server-proxy/grants` names the listing its listener id
    came from. The host gathers every fact itself: the principal, whether the
    device can open the thread (an archived thread counts as unreadable), the
    listener re-observed and re-classified by that id, its ownership and health,
    the thread whose own worktree it runs in, and that thread's posture, and
    decides with the grant policy in its fixed order. A device holds at most 8
    open grants and the host 32, refused `grant-limit` after every other rule.
    The thread is read again just before a grant is minted, and a thread or
    server closed while the request was being decided mints nothing. The same
    session opening the same server again gets the same grant. A
    listing the host could not finish answers 503, never a refusal. A local
    window reaching the route on the loopback listener is answered
    `local-principal` and nothing about the server is read.
  - **Record and revocation.** Each opening (actor: the device) and closing
    (actor: the host) is journaled as `remote-server.grant-opened@1` and
    `remote-server.grant-closed@1` with the grant, device, thread, and port,
    never the endpoint, and an open-grant projection is rebuilt from them. A
    starting host closes every grant still open as `proxy-session-ended`. A
    grant closes when its proxy session ends or expires, when its device is
    revoked, rotated, expired, or signs out (before that credential change
    returns), when the listener is disabled, when its thread is archived or
    purged, and when Octant stops its server. A thread purge erases the grant's
    records with the thread's. Nothing erases a device's records, so a revoked
    device's grant history stays with its revoke.
  - **Relay.** `/api/server-proxy/<grant id>/<path>` relays one request to the
    grant's dev server. Each carries the proxy session's signed envelope, with
    its body (at most 8 MiB, any media type, 413 above) hashed into the proof.
    The proof signs the canonical query (sorted and normalized) while the dev
    server gets the query as the page wrote it; the two differ only in order
    and percent-encoding, which a request carried over TLS with a single-use
    nonce gives no one else a chance to choose. A proxy request whose cookie
    names no live proxy session, or one whose device no longer stands, has at
    most 4 KiB of its body read, 413 above, and one source holds at most four
    such requests at once (429). Before every request, which gets its
    own upstream connection, the host checks again: the grant is open and bound
    to this device, credential generation, and proxy session; Code is on; the
    thread is active and this device can still read it; and the process the
    grant was minted for (pid, untruncated name, and port, from one `lsof`
    narrowed to the port) still holds the port under an Octant terminal, and
    no other process listens where it could answer the loopback address the
    host connects to (a wildcard counts for both families, and an IPv4-mapped
    bind for the IPv4 loopback). The check and the connection are two steps:
    a server that exits and whose port another process binds in that gap
    (milliseconds) receives that one request, and the next request's check
    closes the grant; for an HTTPS dev server the pin refuses it first. The
    host does not confirm the accepting process per connection, since that is
    a host query per request and a socket still waiting to be accepted is not
    yet visible to it. A
    request never relies on a check that began before it arrived; a burst
    shares the running check's successor. A lost check closes the grant
    (`server-stopped`, `server-changed-hands`, `thread-archived`,
    `thread-unreadable`, `code-disabled`) and the request is refused
    `grant-closed`, the same answer as a grant that never existed or belongs
    to another device; a check the host could not make answers 503 and keeps
    the grant. The host connects only to the grant's `127.0.0.1` or `[::1]`
    endpoint, within five seconds or `server-unreachable`, follows no redirect,
    and sends the request's path and query with `Host: localhost:<port>`, an
    `Origin` (admitted only as the listener's own) as the dev server's origin, a
    `Referer` under the grant's path as that path on the dev server (any other
    is dropped), and `Connection: close`. Hop-by-hop headers, `x-octant-`
    headers, fetch metadata, forwarding claims, and cookies named `octant-`
    (after any `__Secure-` or `__Host-` prefix) never cross; the page's other
    cookies and `Authorization` do. The response comes back with hop-by-hop
    headers, `Content-Length`, `x-octant-` headers, `Clear-Site-Data`,
    `Alt-Svc`, and `Set-Cookie` for an `octant-` cookie removed, marked `x-octant-server-proxy: relayed` so the
    device can tell it from the host's own answers, without the listener's
    security headers or response budget, streamed with no size cap and closed
    after five minutes without a byte. An HTTPS dev server's certificate is not
    checked against a trust store; the first one under a grant is pinned for
    its life, and another closes the grant as `server-changed-hands`. Each
    request is registered under its grant before connecting, and holds its
    place in the device's proxy budget until its response ends; closing the
    grant closes the upstream socket and cuts the response before the call
    that closed it returns. `OPTIONS` is not relayed. The listener admits
    bodies up to the relay's 8 MiB, and up to 10 MiB on each mode's
    attachment upload route; every other route keeps its own budget. The
    host's own streamed answers on the product surface (NDJSON, framed
    octet-stream and server-sent events: a Simulator's frames, a terminal's
    output, a Browser page, a file watch) pass with no total-bytes cap unless
    their route declares a budget, each bounded per frame by its route and
    ended when the device stops reading; an ordinary answer keeps the
    listener's 8 MiB. The cap had cut a Simulator's live view after about
    eight seconds and a terminal after 8 MiB of output (maintainer request,
    2026-11-30).
  - **WebSockets.** The relay route is the only one that switches a
    connection: a signed `GET` asking to upgrade to `websocket` takes the same
    checks as any relayed request, then the host opens a WebSocket to the
    grant's endpoint with the same header rules, its own handshake key, the
    page's subprotocol list, and no extension, within the connect bound. Only
    when the dev server answers 101 with the right accept value, no extension,
    and no subprotocol or one the page offered does the page's connection
    switch, answering that subprotocol; a dev server that declines, and any
    upgrade to another protocol, is refused `upgrade-refused` (501). Every
    other route on either listener answers an upgrade request as an ordinary
    one and never switches. After the switch, messages carry no proof of their
    own: each socket is registered under its grant before the host connects,
    and closing the grant for any reason above closes the page's end with 1008
    and the dev server's with 1001 before the call that closed it returns. A
    grant holds at most four sockets and a device sixteen, answered 503 with a
    one-second `Retry-After` past either; a socket does not hold a proxy-budget
    slot once switched. A message is at most 16 MiB in either direction, and a
    larger one closes the socket with 1009 before the host buffers it; writes
    one end does not read close the socket with 1008 past twice that. The host
    answers pings itself and relays whole messages, text or binary, and close
    codes. An open socket counts as use of its proxy session, so the session
    does not idle out under it; its absolute expiry still ends the session,
    the grant, and the socket. The listener's transport (Node or Bun) switches
    a connection only when the route's answer carries an accepted upgrade, so
    an answer that does not is written as plain HTTP and the connection closed.
  - **Forwarder and signer on the device.** Only the desktop app opens a
    page live. Its main process starts a forwarder on the first Open that
    binds `127.0.0.1` and `::1` only, on the port it recorded, else the next
    free one in 47610–47619 (said once; all taken refuses Open with that
    range), and serves each granted server at
    `<port>-<label>.octant.localhost`, `<label>` the first 10 bytes of a
    SHA-256 over the host and thread in base32, so the same server keeps its
    name. It routes by the exact `Host`, refuses an unknown name, and admits a
    request only with that name's secret (a header Octant's browser adds for
    the exact origin only, or an `HttpOnly`, `SameSite=Strict`, host-only
    cookie the default browser gets from a one-time claim token in a URL
    fragment) and, where the browser sends them, `Sec-Fetch-Site`
    `same-origin` or `none` and the page's own `Origin`. It holds no key: for
    each request it sends the method, full proxy path, and body digest (8 MiB
    cap, 413 above) to the Octant window that opened the page, which refuses
    unless the canonical path is under the proxy route of a grant it holds and
    builds and signs the envelope itself; the main process takes back only
    Octant's own headers, from that window only. The window holds its proxy
    session (minted by `issueServerProxySession`, which never clears the
    product session) and its grants in memory. The forwarder reaches the host
    through the listener trust rule with no cookie jar, rewrites the page's
    origin and `Referer` to the listener's and the grant's path, never sends
    the page's secret, and hands the page only a response marked relayed, with
    a `Location` naming the dev server's own origin moved to the name, a
    loopback `Set-Cookie` `Domain` dropped, and HSTS dropped; anything else
    becomes a failure page in the plan's copy. Octant's browser is a sandboxed
    window per name in a persistent partition, with every permission refused,
    kept on the page's origin, and not a Browser tab, so no agent can drive
    it. Removing a host, revoking this device from it, or forgetting a paired
    computer closes that computer's page windows, clears every persistent
    partition for its recorded page names through `clearRemotePageStorage`, and
    forgets the names; a name that could not be cleared stays for a retry. A page's WebSocket upgrade (live reload) takes the same admission,
    secret, and window signature as any request, signed as a `GET` with an
    empty body, and goes to the proxy route through the same listener trust.
    Once the host switches protocols with the accept value for the page's own
    key and no extension, the forwarder answers the page 101 and passes bytes
    through both ways unchanged, so the host's message cap, buffer bound, and
    close codes apply as on any relayed socket; a closed grant, a revoke, or a
    session's end closes it from the host, and closing the host's pages or
    stopping the forwarder closes it here. Any other answer reaches the page as
    the request's failure status, and no frame is sent.
  - **Port forwards.** A paired device may forward one port on the host's
    loopback to its own computer as raw TCP, for tools that are not a browser
    (a database client, a debugger), under the same proxy session.
    `POST /api/server-proxy/forwards` names either a port or a thread's listed
    server, as a grant names it (a thread's Local servers row, or a Running
    services row), never both. The host reads who the device is from its own
    record, never from the session. A device the host's own person paired may
    name any port. A device only the hub introduced must name a server
    (`source-required` otherwise), and the Act item grants it a forward only
    for a running server of a thread in a Project the item names (maintainer
    decision, 2026-11-21): the host checks the item for the thread's Project
    (from its own record of the thread; `outside-act` otherwise, and on a host
    in no hub), then re-observes the server exactly as a grant request is
    observed (thread readable, listener listed for it, Octant-owned, in that
    thread's own worktree, answering, and opening under the thread's Open
    rule; the same refusal reasons, and `unavailable` when it could not look),
    and forwards the port it saw that server hold, never one the client sent;
    a server it saw answering only on `[::1]` is refused `not-found`, since
    the forward connects to `127.0.0.1`, where another service may hold the
    same port.
    An agent grant is refused `not-the-person`. A forward of a thread's server
    is checked again at every connection: the Act item for that Project, and
    that the thread's server still holds the port; failing either closes the
    forward (`outside-act` or `server-gone`) and refuses the connection, while
    a host that could not look refuses only the connection (503). A forward
    `rpf_<64 hex>` lasts an hour; a device holds four and a host sixteen
    (`forward-limit`). Each connection is a signed `GET` WebSocket upgrade at
    `/api/server-proxy/<forward id>`, carrying binary messages only (a text
    message closes it with 1003), at most eight per forward (503 past that), and
    the host bridges it to `127.0.0.1:<port>`; an open connection counts as use
    of its proxy session, as a relayed socket does. A connection holding more
    than 8 MiB unsent toward a port that is not reading ends with 1009, so a
    stalled service cannot grow the host's memory. A forward closes when it expires,
    when its proxy session ends (a revoke, rotation, sign-out, or disabled
    listener ends that), and when the host stops; closing it ends its
    connections with 1008. Opening (actor: the device) and closing (actor: the
    host) are journaled as `remote-server.forward-opened@1` and
    `remote-server.forward-closed@1` with the forward, device, and port, never
    an address or what travels; a forward of a thread's server opens as
    `remote-server.forward-opened@2`, which also names the thread and its
    Project. A starting host records closed (`host-stopped`) every forward the
    journal still shows open, of either version. A forward is cut before its
    closing is journaled, and a journal that refuses that record stops neither
    the cut nor the closing of the session's or device's other forwards; the
    next start records it closed. On the device
    only the desktop app forwards: its main process listens on `127.0.0.1`
    alone, on the host's port number when it is free and another free port
    otherwise, asks the window that opened the forward to sign each
    connection's upgrade (that window signs only a `GET` at the forward's exact
    path), and reaches the host through the listener trust rule. The listener
    closes when the forward expires, when that window closes, when the
    computer is forgotten, and when the host says the forward or its proxy
    session has ended: a 404 for a connection's upgrade, or three refusals in
    a row other than busy (503 or 429), since one 401 may be a stale proof. Anything on the device that can open a loopback
    connection reaches the forward, including a guarded tool command with a
    `localServices` grant, a Full access turn, and any process outside
    Octant's sandbox; the row that forwarded it says so (maintainer decision,
    2026-11-20). An SSH server with no Octant (a server Project) forwards the
    same way from a window on this computer alone: each connection is its own
    `ssh -W 127.0.0.1:<port>` stdio stream, at most eight at once, under the
    dev-server preview's checks, the listener is on this computer's
    `127.0.0.1` alone, the forward ends after an hour, at stop and at restart,
    and its opening and closing are journaled as
    `server-projects.port-forward-opened@1` and
    `server-projects.port-forward-closed@1` with the Project and ports, never
    the server's address. Every device is refused, and the row states the same
    loopback sentence ([Server Projects: port forwards](design/server-projects.md#person-operated-port-forwards)).
- **Host-driven provider sign-in.** A local principal may start a descriptor-driven
  PKCE or device-code sign-in. The host, not a provider child and not the
  renderer, owns the loopback redirect, the device poll, and refresh. State and
  the code verifier are checked, the redirect is one-shot, and an unanswered
  consent times out. Tokens stay in the credential broker. The journal records
  the terms acknowledgment (who and when) and the public sign-in state, never
  an access token, refresh token, authorization code, or verifier. A remote
  principal cannot acknowledge terms, start the flow, or refresh. Starting a
  sign-in without a recorded acknowledgment of that descriptor's terms is
  refused (`terms-required`). A revoked,
  expired, or reused refresh token is a typed sign-in-again state and drops the
  stored grant. The API-key path remains available beside that sign-in.
- **Subscription sign-in dialects.** The host OAuth runner also speaks vendor wire
  dialects beside the standard PKCE path: OpenRouter exchanges the code for an
  API key, and the ChatGPT plan dialect registers the host as a user-defined
  agent. Each keeps the host-driven sign-in rule above, and tokens stay in the
  credential broker. In the ChatGPT plan dialect, the identity token is
  validated before a grant is stored, a replaced grant's local material is
  deleted, and a request the plan route's profile cannot express is refused
  before send. The wire details are in
  [Provider runtimes](design/provider-runtimes.md#subscription-sign-in-dialects).
- **Account usage endpoints.** Devin, OpenCode Go, and Mistral Vibe report plan windows only from an account endpoint, so the
  host reads a credential already on this computer and asks that endpoint.
  Devin: `windsurf_api_key` (and an `https` `api_server_url`, else
  `server.codeium.com`) from `~/.local/share/devin/credentials.toml`, sent in
  the body of a Connect `POST` to
  `SeatManagementService/GetUserStatus`; daily and weekly remaining
  percentages become windows, and the overage balance is not shown. OpenCode
  Go: the `opencode-go` key from the `credential` table of OpenCode 2's
  `opencode*.db` in its data directory (`$XDG_DATA_HOME/opencode`, default
  `~/.local/share/opencode`), opened read-only with no pragmas, else
  `auth.json` when no database keeps sign-ins; sent as a bearer token to
  `GET opencode.ai/zen/go/v1/usage`, whose 5-hour, weekly, and monthly
  used percentages become windows. Mistral Vibe: the Mistral API key Settings
  already holds for that instance, sent as a bearer token to
  `GET api.mistral.ai/v1/billing/budget`; `vibe_budget.usage_percentage`
  becomes the monthly window, `reset_at` its reset, and `payg_enabled` (or a
  best-effort `GET /v1/billing/subscription` `vibe_payg_enabled`) a label on
  that window, not a second bar. A spent included window with pay-as-you-go
  on stays an available account: remaining capacity shows 0% left and the
  PAYG label, and automatic calls and coordinator selection keep using it.
  Pay-as-you-go off at 100% is an account limit until reset. Octant never reads Vibe's Keychain item
  `ai.mistral.vibe` / `MISTRAL_API_KEY`, never scans `~/.vibe/.env` or a host
  `MISTRAL_API_KEY`, and never scrapes `admin.mistral.ai`. A missing
  `vibe_budget`, a zero `initial_budget`, or a key without usage permission
  (HTTP 403) is plan limits not applying, never 0% used; a missing key or an
  instance not on API-key authentication is not ready, with the existing Vibe
  sign-in guidance. The reads run in the host process, only
  for an enabled instance of that provider. Only a refresh a person asks for
  waits on the endpoint. Every other caller, the limits service's
  five-minute schedule and the service-limits read before each Chat turn,
  gets the last reading at once and starts at most one background read per
  five minutes, so a turn never waits on the endpoint and frequent turns
  never multiply the calls. The request sends nothing else and follows no
  redirect. Octant never writes, copies, or stores the key. It
  stays out of logs, the journal, snapshots, and errors: every failure carries
  a fixed message. A missing sign-in reads as not ready, an OpenCode sign-in
  without Go as plan limits not applying, a refused key as unauthenticated,
  and a 429 keeps its `Retry-After`. The Devin call is not a published
  interface; an answer whose shape stops matching fails as a protocol change
  and keeps the last reading rather than guessing.
- **Update feed signing keys are per ring.** The desktop updater verifies a
  feed's Ed25519 signature against the compiled-in keys of the ring the signed
  release names, before any other field is believed. Stable trusts only the
  stable key (`OCTANT_UPDATE_PUBLIC_KEY`); preview and candidate trust the
  preview key (`OCTANT_UPDATE_PREVIEW_PUBLIC_KEY`) and the stable key. The
  nightly and preview release workflows build unreviewed code without an approval gate, so
  anything merged there can read the key it signs with; a shared key would let
  that code sign a `ring: "stable"` feed and make the stable approval
  meaningless. The stable key may sign previews because its holder can already
  sign stable, and it is how installs that predate the preview key reach a
  build that knows it. Those installs read `<ring>/<platform>-<arch>.json`;
  key-aware builds before the release named its app read
  `<ring>/<platform>-<arch>.preview-key.json`, and current builds read the
  app-named files above. Installs built before `product` existed decode a feed
  strictly and call a document carrying it malformed, so no product-bearing
  document is written at a name they read. Each candidate run also writes an
  old-shape document (no `product`, signed over the old encoding) at
  `candidate/<platform>-<arch>.preview-key.json`, moving those Octant installs
  to a build that reads the new name. The old preview names are left as last
  published (the last Octant preview build), because the installs reading them
  are Octant and the ring now carries Nightly: they are offered nothing and
  move on by choosing Octant's Preview channel (`candidate`). The bare
  `candidate/<platform>-<arch>.json` holds an old-shape bridge feed that the
  approval-gated `release-preview-bridge.yml` signs once with the stable key,
  pointing at a published candidate build that ships the preview key; it
  refuses preview tags. Nothing overwrites it, so an install offline for any
  length of time still finds a release it can verify. The release wizard mints a ring's key
  only when the app ships none for it: replacing a deployed key strands every
  install that trusts it, and rotation would need a staged overlap. The private
  halves are environment secrets:
  `OCTANT_UPDATE_FEED_PRIVATE_KEY` only in `stable`,
  `OCTANT_UPDATE_FEED_PREVIEW_PRIVATE_KEY` only in `preview`.
  `scripts/sign-update-feed.ts` reads the secret for the ring it signs and
  refuses a key whose public half the app does not trust for that ring, so an
  unset preview public key fails the release job instead of publishing a feed
  no install can verify. The signed ring must still equal the ring the app
  follows. The feed's publish credential is not part of this trust: a writer
  that can replace a feed file can withhold a ring's updates, never install
  something no trusted key signed.
- **The feed is published to GitHub releases.** Each ring has one fixed
  mailbox release, `feed-preview`, `feed-candidate` or `feed-stable`, a
  prerelease that holds only that ring's feed JSON files. The release workflows
  upload with the job's own token (`contents: write`) through
  `scripts/publish-update-feed.sh`; no server credential exists. The app keeps
  its compiled base `https://octant.sh/updates` and requests
  `<ring>/<file>`; octant.sh redirects that path to
  `https://github.com/Ogard-Labs/octant/releases/download/feed-<ring>/<file>`.
  The updater follows that cross-host redirect itself, at most five hops, and
  every hop remains HTTPS without URL credentials. The configured feed origin
  and a signed artifact origin retain their explicit authority, including a
  private self-hosted origin; a redirect that widens to another origin resolves
  and connects only to globally reachable addresses, pinned at socket lookup so
  DNS cannot rebind after validation. Feed bodies stop at 64 KiB and 30 seconds;
  artifact bodies stream only to their configured size limit and stop at 15
  minutes. Redirect and oversized bodies are canceled. The signature and
  artifact hash checks never depend on the host that served the bytes. The
  mailbox tags do not start with `v`, so no rule scoped to version tags reaches
  them. Whoever can write release assets in the repository can withhold a
  ring's updates, and nothing more, for the reason above.
- **The feed lists each headless build.** Beside the desktop documents, each
  Octant ring's mailbox holds `<ring>/<target>.octant-headless.json` for
  darwin-arm64, linux-x64 and linux-arm64: the version, target, ring, the
  build's URL on its release and its SHA-256, signed with that ring's feed
  key over their canonical encoding. Its fields differ from a desktop
  release's (`target` where those name `platform` and `arch`), so neither
  kind's signature verifies as the other, and no desktop install reads the
  name. The release workflow's signing job writes it with
  `scripts/sign-update-feed.ts --headless` once the build is attached, using
  the key that job already holds; Octant Nightly's preview ring lists none.
  It is how a host downloads a build for a server it installs or updates
  over SSH ([Hub and spokes: adding a computer over
  SSH](design/hub-and-spokes.md#adding-a-computer-over-ssh)): only when no
  suitable build is in its data folder's `headless-builds` folder and the
  person has that sheet open, the host requests the listing for the server's
  target from the ring it follows, at the updater's feed base
  (`https://octant.sh/updates`, or `OCTANT_UPDATE_FEED_BASE_URL`; an unusable
  override turns downloads off), with the same transport, redirect rules and
  limits as the updater, then the build from its release on GitHub, the host
  octant.sh already redirects the feed to. The request names the ring and the
  target in its path and sends no version, account, cookie or identifier.
  Nothing in the listing is believed before its signature verifies; the
  build must then hash to its digest and pass its own release signature
  check before it is kept. The listing's signature, not the host, is the
  trust root, so this adds no host and no key beyond the updater's.
- **Fleet updates across connected computers** (maintainer decision,
  2026-11-28). From one confirmation in Settings › Updates (**Update all
  computers…**), a person sees every connected computer's Octant and provider
  CLI versions — desktop apps and headless servers alike — or a concrete skip
  reason. Headless is never a skip reason; valid reasons are offline,
  connecting, incompatible, already updating, no permission, hub-introduced
  (**Pair this computer to update it.**), a release ring that publishes no
  headless build, or an older host that refuses the unknown update route
  (**Update this computer once by hand, then it can update from here.**). One
  drain choice (**Wait up to N minutes for running work** or **Stop now**)
  governs remote Octant updates in the run. Execution runs in strict order:
  outdated provider CLIs first via each host's existing `update-provider-cli`
  command (never arbitrary shell commands; the desktop paired-computer channel
  allows `POST /api/providers/commands` with a 150-second timeout for
  person-paired hosts, and a channel timeout re-reads observed provider state
  rather than re-posting), then remote Octant updates (over-SSH headless
  servers through `/api/shield/servers/member-install`, plus standalone
  headless hosts and remote desktop apps through `/api/host-control/update`),
  then this local desktop app last (with **Later** deferring only this local
  app). One host's failure never stops another, and a failed or waiting remote
  update holds automatic local relaunch so the person can review and retry.
  - **Host-owned update route and authority.** `POST /api/host-control/update`
    (`prepare`, `start`, `status`) is gated by `host.service.update` beside
    `host.service.restart`: only a local window or a device the host's own
    person paired at Full may call it; lower access levels, hub-introduced
    devices, agent grants, routines, peers, and hubs acting on unowned hosts
    are refused. Forwarding on the private listener and the desktop
    paired-computer channel admits `POST /api/host-control/update` for
    person-paired devices only. The request body carries intent only (request
    id, expected current version, and drain choice — never a URL, file path,
    version choice, or command arguments); one update runs per host, idempotent
    by request id. Every requested update and terminal or waiting step is
    journaled as `host-update.requested@1` and `host-update.step@1` with actor,
    versions, ring, drain choice, step, and a closed failure reason (never URLs
    or raw command output).
  - **Standalone headless execution, offline restore, and result file.** A
    standalone headless host downloads and verifies its own signed release
    through `HeadlessBuilds` (Ed25519 signature over the signed listing and
    artifact manifest plus SHA-256 digest; unsigned builds, downgrades, and
    `--self-built` are never accepted), drains via `HostDrain`, and spawns its
    installed `octant server upgrade` **outside its own service** (`systemd-run
--user` on Linux; a private one-shot LaunchAgent loaded with `launchctl
bootstrap` on macOS) so stopping the service never kills the upgrader. A
    crash or failure before the swap lifts the drain and keeps the old version
    running. After the swap, failed health polls stop the unhealthy candidate;
    when the store was migrated, the CLI verifies and atomically restores the
    pre-upgrade SQLite backup offline under exclusive maintenance ownership
    before switching `current` back and restarting the previous build. If
    restore fails, Octant stays stopped and reports recovery-required clearly.
    The runner writes an atomic result file (`host-update-result.json`) in the
    host's state directory; whichever version starts next journals the terminal
    `host-update.step@1` outcome and serves it on `status`. The host data map
    discloses that a headless host contacts the signed release feed only when
    explicitly asked to update, with no automatic checks.
  - **Remote desktop app updates.** On a desktop host, `/api/host-control/update`
    records the intent-only request and hands it to desktop main over the
    loopback-only `/api/desktop/host-update` bridge (authenticated with the
    desktop bridge secret, never forwarded remotely). Desktop main runs the
    existing signed `appUpdateService` and preserves
    `resolveUpdateInstallReadiness` so running turns or agents hold relaunch
    until work completes. If a post-update host's protocol range no longer
    covers the requesting app, the row reports the incompatibility clearly.

**Proposed, not accepted: Claude sign-in inside Anthropic's terms.** Octant
would not mint, store, or inject a Claude setup or OAuth token. Claude
subscription sign-in would stay in Anthropic's own flow, and confined Claude
launches would sign in from a Claude-owned config directory. Step 0 of the
remediation plan was measured on 12 Oct 2026, and the maintainer chose the Keychain read
it found. The rule is still not in force: it needs Anthropic's Commercial
Terms or an explicit Anthropic exception. Until that is recorded, the rules
in this document describe the build as it ships.

### Secret guard

Below Full access, secret files stay out of every agent's reach by an OS rule;
at Full access they are guarded softly (maintainer decision, 2026-10-31:
"softer guard — full access is full access"). Full access stays "no sandbox,
no prompts": a shell command there can read a protected file. The Google
Cloud channel is the bounded `gcloud` service-account adapter below. Azure uses
only the fixed one-use Resource Manager HTTP read described under credential
cards; general Azure CLI credentials remain unavailable by design.

- **One list, every runtime.** The list is
  `packages/domain/src/secretGuardPolicy.ts`; the host turns it into rules in
  `apps/server/src/process/secretGuard.ts`. Below Full access (Ask first, Accept edits, Auto, Plan) it joins every
  confined launch through the shared builder: the deny-default Seatbelt profile emits
  it after every grant (Seatbelt applies the last matching rule), so a
  protected file inside a granted root, such as a home folder opened as a
  Project, stays denied; the Bubblewrap capsule covers each protected file
  inside a bound root. At Full access no launch is wrapped (see
  [Sandbox](#security-and-authority)), so the list is not an OS rule there.
  The built-in groups, per platform:
  - **SSH private keys:** files in `~/.ssh` (two levels) named `id_*`,
    `*.pem`, `*.key`, `*.p12`, `*.pfx`, `*.ppk`, or `identity`, and any file
    that has a `name.pub` companion, found from the folder listing alone.
    `*.pub`, `config`, and `known_hosts` stay readable, and so does an agent
    socket in the folder.
  - **Cloud command-line credentials:** `~/.aws/credentials`,
    `~/.aws/sso/cache`, `~/.aws/cli/cache`, the credential and token files
    under `~/.config/gcloud`, and the token caches under `~/.azure`. Each
    tool's configuration file stays readable.
  - **Cluster configuration** (`~/.kube/config`), **container registry
    sign-in** (`~/.docker/config.json`), **package registry tokens**
    (`~/.npmrc`, `~/.pypirc`, `~/.gem/credentials`, `~/.cargo/credentials`),
    **Git and network credential files** (`~/.git-credentials`,
    `~/.config/git/credentials`, `~/.netrc`), and the **forge command-line
    sign-in** (`~/.config/gh/hosts.yml`). The registry files are protected
    whole: a token line cannot be told from the rest without reading it.
  - **Keychains and password vaults:** on macOS every file under
    `~/Library/Keychains` except the login keychain database and its SQLite
    companions, and the local vault folders of password managers; on Linux
    `~/.local/share/keyrings` and the vault folders. The login keychain stays
    readable because the Security framework opens it in the calling process:
    `git credential-osxkeychain`, `security`, and a runtime's own Keychain
    sign-in fail without it, and its items stay encrypted and unlock only
    through the keychain service. A confined launch gets that exception back
    for reading only, and only when a granted root already reached the folder.
  - **Browser cookies and saved logins:** profile cookie, login, and key
    stores under `~/Library/Application Support` (five levels) and the
    browser cookie folders on macOS; under `~/.config` and the browser
    profile folders on Linux. Desktop chat apps are embedded browser
    profiles, so their cookie files match already; the `Local Storage`
    folders where Slack (direct and App Store builds) and Discord keep the
    signed-in session token are listed too, on Linux under `~/.config`.
    Only named stores are listed, never a whole Application Support or
    `~/.config` folder, so ordinary app settings stay readable (maintainer
    decision, 2026-11-13). Stores without a fixed path (a KeePassXC database
    the person places) are left to the person's own protected paths.
  - **Octant's own secrets:** the bridge secret, the data directory's
    `remote` and `integrations` folders, the runtime directory's `*.secret`
    files, and the `thread-secrets` folder in either. Every confined launch
    denies that last folder, and Octant's own file tools refuse it at every
    level, whatever this list keeps ([thread secrets](#thread-secrets)).
  - **Provider sign-ins:** each provider's stored sign-in file in the home
    folder, and Octant's managed account homes (`providers/` in the data
    directory). A runtime may read its own sign-in and no other tool's: a
    launch names its own account paths, and a sign-in entry at or beneath
    one is left out, one containing it is denied with the own path
    re-allowed. A confined launch also counts as its own the read and write
    roots it was granted by name, except the bound root and the temporary
    directory. No own path ever reopens a file in another group.
  - **On Windows** the same groups name the Windows locations (maintainer
    decision, 2026-11-14): Credential Manager's `Credentials` folders, the
    DPAPI `Protect` folder and the `Vault` folders under `AppData`, the
    password managers' vault folders there, browser profile stores under
    `AppData\Local` and `AppData\Roaming` (six levels) and the Firefox
    profiles, the Slack and Discord `Local Storage` folders, `gcloud` under
    `AppData\Roaming`, `_netrc`, the forge sign-in under
    `AppData\Roaming\GitHub CLI`, and the Copilot sign-in under
    `AppData\Local`; the home-folder files (`.ssh`, `.aws`, `.kube`,
    `.docker`, registry tokens, provider sign-ins) keep their names. Windows
    has no confined launch yet, so the list there is enforced only by
    Octant's own file tools, Shield and redaction. Those judge only a
    drive-absolute path, compared whatever its letter case and slash
    direction, with `..` resolved inside the drive, each name stripped of the
    trailing dots and spaces and the `:stream` suffix Windows ignores when it
    opens a file, and under the final path its longest existing prefix
    resolves to. A share, device (`\\?\`), drive-relative, or driveless
    rooted path is refused rather than judged, every path is refused when the
    home folder is not drive-absolute, and a search is refused when its root
    is at or above any protected location, or inside a pattern entry's folder
    with levels of it left (a browser profile folder), whether or not the
    file exists. On macOS and Linux a search rooted inside a pattern entry's
    folder is checked by walking from the root, and a walk that passes 4,096
    entries refuses the search rather than answer that nothing was found.
    An absolute path a person added is a POSIX path and names nothing on
    Windows; only `~/` additions apply there.
- **The person can add paths and remove built-ins.** Settings › Permissions
  › Protected files (`ProtectedFilesService`, `/api/protected-files`) shows
  each group with the paths it covers on this host and the channel that
  replaces it. A person adds an absolute or `~/` path and removes it again;
  removing a built-in group needs an explicit confirm, and the command
  carries `confirmed: true`, so an unconfirmed removal is not representable.
  Every change is journaled under the `protected-files` aggregate with the
  actor; a window on this host or a device the host's own person paired changes the list (maintainer decision, 2026-11-12). The journal holds changes, not the list, so a group a later Octant
  adds is protected on every host. Changes reach every launch prepared after
  them.
- **Linux access-time mediation is an explicitly opted-in production preview.**
  A compatible custom-kernel host may enroll it with
  `OCTANT_LINUX_MEDIATION_PREVIEW=1` (maintainer approval, 2026-11-16).
  Octant never installs a kernel, changes the bootloader or reboots the host.
  The packaged relay must report the exact UAPI and production coverage bit
  before a launch can be selected. Missing eligibility, a zero-coverage
  component or a selected rule outside the proven backend refuses before the
  workload starts. Stock-kernel Bubblewrap remains the backend for rules it can
  enforce; it is never presented as late-name, same-filesystem read-only or
  complete alias mediation.
- **The original structured policy remains authoritative.** The broker consumes
  the current read-only roots, protected paths and exact own-account exceptions,
  indexes actual device/inode identities without opening content, and retains
  invalid Linux byte names. It permits ordinary Project work, public keys,
  durable writes, hardlinks, native notifications, installs, builds and tests
  where the policy permits them. Full access outside Strict and unconfined host
  changes are unchanged. Replacing an enrolled account path with a symlink does
  not transfer its exception.
- **Server-owned file tools do not borrow subprocess coverage.** Native-harness
  model file calls and ACP client file calls (including OpenCode's ACP stack)
  execute in the server rather than the enrolled provider process. Their turns
  therefore refuse same-filesystem read-only grants and selected protected-path
  or isolated-credential rules that require object-level mediation.
  Separate-filesystem folder rules remain supported. The refusal names the
  unsupported rule before any file effect; path checks are never presented as
  alias-safe kernel enforcement. An active Strict selection also keeps the full
  protected-file guard on those host-owned reads at Full access. Agent language
  diagnostics are another host-owned read: when protected-path denial or isolated
  credentials require object mediation, that tool route refuses before opening
  the saved file or starting a language server.
- **Admission follows the effect.** One-use enrollment begins only after
  `no_new_privs`; inherited proc-memory/pidfd and asynchronous contexts refuse.
  Blocking broker work happens before native locks. The final LSM checks compare
  the exact task/context, object, operation and namespace epoch without waiting
  under a filesystem lock, then consume the decision. Fork, clone and exec
  inherit no pending scope. Broker loss, timeout, replay, stale epoch, identity
  change and unprepared restricted routes fail closed.
- **The covered data and metadata routes form one production unit.** Reads,
  writes, truncate, mapping/protection, execution, descriptor receipt,
  process-memory inspection, supported asynchronous fallback, regular-file
  metadata, link metadata, xattrs, ACLs, mode/owner/time, file attributes,
  generation/block-size queries, FIEMAP, FIONREAD/FIOQSIZE and seek observations
  are admitted at their audited entries. Output-changing reads refuse before
  copyout. Write preparation precedes locks and the comparison immediately
  precedes the effect. Public file, pipe and socket controls preserve their
  normal behavior.
- **Namespace effects use one-use pre-effect identities.** Create, hardlink,
  unnamed-file link, Unix-socket bind, unlink, rmdir and rename bind the actual
  parent/source/destination, copied byte names, flags and current epoch. A
  failed socket bind obtains a fresh UNLINK decision outside the parent lock
  and removes only its retained created socket. Destructive companion or
  ancestor changes that would declassify still-existing protected content
  refuse; unrelated aliases and legitimate namespace changes remain available.
  Outside mount and namespace mutations advance the epoch so a stale userspace
  allow cannot cross them.
- **OverlayFS is admitted at its backing objects.** The audited Linux 6.18 open
  path admits the current data inode before copy-up and the resolved real inode
  before backing-file open. Its private metacopy marker lookup is allowed only
  during the kernel's unconfined mounter-credential override; a direct enrolled
  caller, any other xattr, an enrolled mounter or a dead broker uses normal
  admission. Private backing reads and writes refuse, ordinary overlay reads
  succeed, and denied writes leave lower/upper content unchanged. Other stacked
  filesystems and unaudited routes fail closed.
- **Production lifecycle is owned and finite.** At server startup Octant captures
  the packaged native relay, policy worker and supervisor. A launch copies their
  hash-addressed images into a private host-owned runtime, writes a one-use
  private configuration and holds exec until the command's PID/birth receipt is
  durable. Control descriptors never become command stdio. Stdio is bounded and
  backpressured; accepted writes are never replayed after uncertainty.
  Cancellation, deadline or owner-channel loss closes kernel admission before
  bounded process-group and adopted-descendant cleanup. Unconfirmed identity,
  pipe retirement or descendant join stays uncertain and blocks replacement
  admission.
- **Native proof is the coverage gate.** The pinned networkless Linux 6.18 guest
  requires the effective policy, same-filesystem read-only, protected and
  credential paths, late-created names, aliases, held descriptors, mappings,
  metadata, namespace effects, credential override, OverlayFS, broker loss,
  lifecycle, packaged supervisor and actual Bun/Node workloads to pass together.
  The hosted parser rejects missing or partial receipts. The stock modern
  pre-access experiment remains negative evidence because pending and future
  reads survive listener loss. Credentialed-provider, signed-package and live
  eligible-host checks stay explicit maintainer acceptance in OCT-764; they do
  not weaken or substitute for this implementation gate.
- **Work goes through the channel instead of the file.** SSH through the
  agent socket in `SSH_AUTH_SOCK`, a password manager's SSH agent included;
  Git over HTTPS through the system credential helper, which reaches the
  keychain through the Security framework; provider, connector, and package
  keys through the credential broker; cluster access through a `KUBECONFIG`
  the person keeps outside the list. The AWS command line in Octant's own
  shell gets a short-lived session from the broker once the person points its
  key pair at a linked store ([AWS command line](#linked-secret-stores)).
  The Google Cloud `gcloud` command line in Octant's own shell receives a
  command-owned access-token file and private configuration from the broker
  after exact account/scopes consent ([linked secret stores](#linked-secret-stores)).
  Azure offers only the fixed broker-owned Resource Manager GET through a
  private one-use credential card; it exports no token to a CLI or file.
  General Azure CLI credentials remain unavailable. A confined command must not
  bypass a protected Azure store through another tool.
  - _Rationale._ AWS first because a session needs nothing on disk: the
    session's three values go in the command's environment, which the AWS
    command line and every AWS SDK read before any file. The Google Cloud
    adapter uses its supported token-file interface and a private config
    directory to bound each command's resources; it does not assume that
    Google supports only file input. Azure needs its own consumer-specific
    contract rather than an invented generic access-token environment variable.
    The tested `az rest` interface follows same-origin redirects with the bearer;
    a fixed initial URL therefore does not bound the final authenticated path.
    The approved Azure HTTP alternative enforces the fixed URL itself and refuses
    every redirect instead of giving a command a credential lease.
- **A refused read names its rule and channel.** Octant's own file tools
  (the Octant Harness's read, write, edit, and grep; the ACP client's file
  read and write) and Claude Code's file tools, through Octant's tool gate,
  answer a protected path at every level below Full access, with the group,
  the path, and the channel to use instead (`protectedFileRefusal`). At Full
  access Claude reads and writes any file, as it does on its own (maintainer
  decision, 2026-11-14), and Octant's own file tools read and write any
  protected path except a provider sign-in, which they refuse the same way
  at every level (`secretGuardRefusal` with `fullAccess`; maintainer
  decision, 2026-11-15). The Octant Harness's search across a folder skips
  the files it would refuse without opening them.
  Claude Code's Grep, Glob, and LS take no exclusion and, at the postures
  where the runtime runs outside Octant's profile below Full access
  (approval-gated and auto-accept-edits), run in its unwrapped process, so a search rooted at or
  above an existing protected file, or inside a protected folder, is refused
  whole (`secretGuardSearchRefusal`). The refusal names the resolved search
  root and protected rule/channel, explicitly says no results were returned,
  and suggests an ordinary subfolder with no protected entry. It never claims
  partial results or recommends bypassing the protected entry through another
  tool. Relative roots and a relative Glob's fixed `..` prefix are resolved
  against the bound search folder before the same lexical/real-path check.
  Parent traversals retain both lexical and kernel symlink interpretations;
  direct file-tool paths are resolved against the bound Project root too.
  Its own sandbox cannot carry the list,
  because its `allowRead` takes precedence over `denyRead`. Protected entries
  are matched in their lexical and resolved forms, so a linked folder's target
  is refused too. In the Seatbelt profiles each exception follows only its own
  rule's denial, and the person's added paths are denied last, after a
  launch's extra rules. A command's refusal is the
  operating system's `Operation not permitted`; Octant does not rewrite
  command output.
- **Secret redaction everywhere.** Known key formats (private key blocks,
  provider, forge, registry, cloud, and chat-service tokens, JSON web
  tokens, a URL's password, an `_authToken` value) and every value the
  credential broker handed out in this host process are redacted
  (`redactSecrets`) from a runtime's normalized events at the shared driver
  boundary (`redactProviderRuntimeSecrets`), so tool output, transcripts, the
  journal, exports, and diagnostics built from them carry the mark instead.
  Thread exports and the service log pass the same redaction. Tool and
  approval requests are left as asked, so redaction never changes what an
  agent does. A key split across two streamed chunks is not caught, and the
  model still sees what a tool returned to it.
- **Shield links in.** The Judge, built for every runtime that routes
  approvals through Octant, sends a command or call that reaches a secret file to the person (`secret-path`) and refuses a command that reads
  secrets and sends something off the computer (`reads-secrets-then-egress`);
  see [Octant Shield](#octant-shield). It reads the list in force, the
  person's additions included (`isProtectedSecretPath`), beside its own
  secret-path patterns. The Watcher flags every call of Octant's own tools
  that names a protected path, in a path field or as a word of a shell
  command, refused or not, as the `secret-path-read` label. At Full access,
  where Shield judges nothing, an Octant Harness command that sends something
  off the computer after the thread reached for a secret, or while naming
  one, is journaled as a `shield-tags.recorded@1` tag
  (`reads-secrets-then-egress`) under the thread. These never block, because
  nothing else stands between a shell command and the file there. The Watcher
  also flags a call of Octant's own shell that prints an environment variable
  whose name says it holds a secret, as the `secret-env-print` label, at every
  level: the command hands one to `echo`, `printf`, or `printenv`
  (`echo $GITHUB_TOKEN`), or its output lists one with a value (`env`,
  `export -p`).
  - _Rationale._ The Judge keeps its own patterns beside the list rather than
    replacing them: they also cover files the list leaves out (`.env`,
    `.gnupg`, a stray `.pem`), and a built-in group the person removes takes
    away the OS rule, not Shield's habit of asking, which only ever sends a
    call to the person. The flag reads a command's text only, so a path the
    command builds at run time, or a relative path in a tool's arguments, is
    not seen; it is a record for the person, never what stands between a
    command and a file. A refused attempt is flagged too, because what the
    agent reached for is what the person needs to see. A tag that cannot be
    journaled withholds the command's output, as an unrecorded `ssh` command
    does; the command itself has already run. A provider runtime's own
    commands at Full access reach no Octant shell and are not tagged.
  - _Rationale (printed variables)._ The name decides, never the value: a
    word of the name is a secret noun (`TOKEN`, `SECRET`, `PASSWORD`, `AUTH`,
    `API_KEY`, `ACCESS_KEY`, and the like), and a name ending in a word that
    says where or which secret (`_FILE`, `_PATH`, `_SOCK`, `_ID`) holds none,
    so `SSH_AUTH_SOCK` and `AWS_ACCESS_KEY_ID` are left alone. A variable
    handed to another program (`curl -H "Authorization: Bearer $TOKEN"`) is a
    use, which the Judge weighs, not a print. A `sh -c` body is read as a
    command of its own, two levels deep; a command is read for its first 64
    KB and 256 simple commands, so one padded past that is not seen, which
    leaves the thread as guarded as before. Its output is read for `NAME=value`
    lines, so a `.env` file a command prints is flagged as well. Only a call
    with a shell command is read: a file tool's result is the file, which the
    list covers. The
    label is a record like `secret-path-read`; it does not feed the Full
    access egress tag, which still keys on a protected path, so the tag means
    what it meant.
- **Measured friction** (macOS 27, below Full access, fake files in a
  throwaway home): a planted `~/.ssh/id_test` is refused while
  `~/.ssh/config`, `known_hosts`, and public keys read; `ssh-add -l` lists a
  key through an agent socket inside `~/.ssh`; `git` commits and runs `ssh`
  for an SSH remote. Not measured: a push over SSH or HTTPS to a real server,
  a real publish, and a container pull.
- **Known gaps.** At Full access a shell command, or any program the agent
  starts, can read a protected file, and so can Octant's own file tools,
  which refuse only provider sign-ins there: redaction stands in the way, by
  decision. On Linux a protected file absent
  when a confined runtime starts is not covered, because Bubblewrap would
  have to create a placeholder in the person's home folder first; a file
  created mid-session is covered from the next launch. Below Full access
  Claude Code's commands run in Claude Code's own sandbox, which the guard
  cannot join; the Project-root rule and the approvals hold them, a command
  that leaves that sandbox asks first, and its file tools are refused by
  Octant's gate. Linux launches are covered by
  tests of the covers they build, not yet by a measured run.

### Octant Shield

Octant Shield is Octant's own automatic approval reviewer (maintainer
decision, 2026-10-31). Its Judge is built for every runtime below, subagents
included, with the picker and the Settings and Project choices (build order
steps 1 to 3), its Watcher for the results Octant hands a model (step 4),
safe networks for provider runtimes and harness commands (step 5), and the server registry with
its SSH rules (step 6), with the gaps each part names below. It answers the
approval prompts
that would otherwise go to the person, for every runtime that routes
approvals through Octant: Octant Harness, Claude Code (`canUseTool`), Codex
(app-server approval requests), OpenCode (`permission.asked`), ACP agents
(`session/request_permission`, Mistral Vibe included), and Pi (through its
extension). It is the model-reviewed approval reviewer first planned for the
harness, extended to every runtime. Shield has two parts that never share
input: the Watcher reads outside content and the Judge answers approvals.

**Place in the levels.** At the Reviewed
[guardrail level](#security-and-authority) the person chooses the reviewer:
the provider's own, or Octant Shield. The picker label stays Auto, and Auto
is offered for every runtime that routes approvals through Octant. The
default reviewer is the provider's own where it has one (Claude Code, Codex,
and Mistral Vibe's auto-approve mode) and Octant Shield everywhere else.
Settings › Code › Access sets "Auto reviewer: Provider's own / Octant Shield" as an
account default with a Project override. Auto falls back to Ask first only
when no reviewer can run, for example when no Shield model is reachable, and
the picker says why.

**Judge.** Each prompt passes three stages in order:

1. **Hard lines and deny rules.** Anything outside Shield's authority goes to
   the person or is refused; Shield never allows it. The malicious-call rules
   below belong here.
2. **Fast allow rules,** with no model call: reads and edits inside the bound
   root or one of the Project's extra folders, the Project's own test or build
   command, read-only Git, and SSH to a registered server within its
   profile. Egress to a safe network is allowed: a call that names its
   destinations (a fetch, or a `network-access` prompt naming a host and
   port) passes when every one is a place the person trusts for the
   thread's Project, while Network limits are on (rule `safe-network`).
3. **Model judgment** for everything else. The Judge sees only the person's
   own messages in this thread, the pending call (tool, arguments, working
   directory), the bound root, the level, the thread's taint state, and the
   Watcher's labels. It never sees tool results, file contents, or fetched web
   content, so text injected there cannot steer it. It answers allow, ask, or
   deny with a one-sentence reason. A malformed answer, a timeout, or an
   unreachable model means ask: Shield fails closed to the person.

**Malicious calls.** Rules first, then the Judge, catch these, and they go to
the person or are refused, never allowed by Shield: reading secrets followed
by network egress, piping a download into a shell, obfuscated commands
(encoded payloads, eval of fetched text), persistence (login items, launch
agents, cron, shell startup files), credential and keychain access, mass
deletion, rewriting history on a shared branch, and disabling security
settings.

**Authority limits.** Shield grants per call only. It never creates a
standing rule or a thread or Project grant and never widens the OS sandbox
past the thread's level; a `network-access` answer yields `call` rules only,
as the [egress rules](#security-and-authority) state for the reviewer. Once a
thread is tainted, Shield cannot allow irreversible, publish, or new-egress
classes; those go to the person, as taint already withdraws the provider's
own reviewer. After a number of denials in a row (3 by default), or in one
thread (20 by default), Shield pauses and the next call goes to the person;
both counts are host settings in Settings › Limits, read at each review
([Octant's own limits become settings](#security-and-authority); maintainer
decision, 2026-11-21).

**Watcher.** The Watcher reads outside content as it enters the thread, with
deterministic detectors and no model call. Built for every successful result
of an app-managed tool and of a plugin MCP server, and of what an adapter sees
a runtime's own web search or fetch return (an ACP agent's content items,
the results Codex reports on a standalone search, and the text items of an
OpenCode web tool's result); a search Codex's model provider runs itself
reports no results and is marked but not read. Allowed; not built yet:
remote command output of a runtime other than Codex (an Octant Harness
command's output is an app-managed tool result and is read). It labels injection-shaped content: instructions aimed at the
agent, hidden or encoded text, requests to exfiltrate, and fake authority. It
can only raise: it marks the thread tainted, puts a visible marker on that
tool row, and tells the Judge "tainted". It never allows anything. It runs at
every level; at Full access it only records and marks: a quiet tag on the
tool row and a small mark on the thread card, never a prompt or a block. Each
label is journaled as an outside-content source, so it names the finding in
the person's review of the mark and is forgotten when the person clears it;
the Judge is told the label kinds, never the text, and a subagent's labels
count beside its parent's.

**Safe networks.** The person names trusted places in Settings › Permissions
(account default, Project override): hosts, domains, address ranges, and
private-network tags. Egress to a trusted place passes by rule; anything else
goes to the Judge at Reviewed and to the person at Guarded. Each decision is
journaled per host. Built for provider runtimes on macOS and Linux and for
Octant Harness commands, behind the Network limits switch, which
ships off ([provider runtime network](#provider-runtime-network)): a `host` place
matches that name, a `domain` the name and every name under it, a range is
CIDR, and the tags are `this-mac` (loopback), `local-network` (the private
IPv4 ranges and IPv6 unique-local addresses), and `overlay-network`
(100.64.0.0/10); any place may name a port. A range that reaches a
link-local address is refused. Each list is journaled whole, journal first, as
`safe-networks.places-set@1` on the `safe-networks` aggregate (the account's
fixed id, or the Project's), and `safe-networks.project-override-cleared@1`
returns a Project to the default, and `safe-networks.limits-set@1` records the
Network limits switch; startup replays them. Only the person changes them, at a
local window or on a device the host's own person paired (`GET`/`POST
/api/access/safe-networks`, forwarded for that device; built): the payload's
`principal` reads `local-window` or `person-paired-device` and the event's
actor names the device. A device the hub's roster introduced is refused
(`needs-local-window`). A harness
command's proxy falls back to the places of its thread's Project after the
thread's and Project's rules refuse, and a private answer passes for it only
through a place, as for a runtime. Taint suspends places for a command as it
suspends standing rules, so a marked thread's command reaches only the hosts
a person confirmed for it. A runtime's own bytes taint no thread, but a
launch that names its thread (Claude's own process and its sandbox, through
the session a running Code turn holds or a Work request's thread) loses its
places while that thread is marked, and an open tunnel a place carried
closes at once; a launch no thread holds (a probe, and OpenCode, ACP
agents, Pi, and Codex, which serve a folder) keeps them. A mark that cannot
be read counts as marked. The Judge's `safe-network` rule comes after its
taint limits, so a marked thread's network call goes to the person whatever
place it names. _Rationale:_ the Judge reads places only from a call that
names its destinations, never from a shell command, because `curl -d @file`
sends more than its words show; and only while limits are on, so turning
the switch off returns Shield to exactly the thread's and Project's own
rules, as it does the proxies.
Bytes a command receives from a place taint its thread as any other
command's do. With limits on, an unlisted host goes to Shield where Shield
reviews the thread at Auto, for a runtime that says it runs at Auto (Claude's
own process and its sandbox) and for every harness command, whose
`network-access` prompt it answers per call; anything Shield does not allow
goes to the person. _Rationale:_ places apply to commands only while limits
are on, like everything else here, so turning the switch off returns every
command to exactly its thread and Project rules.

**Servers over SSH,** in Work and Code alike:

- The person registers their own servers: a host alias from their SSH config,
  a user, and an action profile (Read-only, Operate, or Admin).
- Keys stay out of the agent. Octant hands the SSH session the person's SSH
  agent socket or the credential broker; the agent never reads key files, and
  Shield refuses reads of key paths.
- SSH to a registered server passes by rule; to an unregistered host it goes
  to the person.
- Each remote command is judged like a local one, by the server's profile.
  Read-only allows status, logs, disk, process, and service-status reads.
  Operate adds service restarts, package updates, and deploys the person
  described. Admin adds config edits. Destructive or lock-out actions
  (firewall changes that can cut access, user or key removal, disk and
  partition changes, deleting data, rebooting a production host) go to the
  person at every level below Full access.
- Every remote command and its exit status is journaled with the host, and
  remote output passes through the Watcher.
- A per-server notes file (runbook) the person points to is given to the
  agent as context, never as authority.
- A Project bound to a folder on a server is judged by that server's profile
  too, and never by this host's safe places or protected paths
  ([Server Projects](design/server-projects.md#threads)).

**Servers as built.** The registry is Settings › Permissions › Servers: an
account list, and per Project an optional list of its own that replaces the
account list for that Project's threads. A server is its alias, user, profile,
the deploy commands the person described (Operate and Admin run them exactly
as written), an optional absolute runbook path, and how it signs in: the
person's SSH agent (`ssh-agent`, the default and what a server registered
before the choice means) or a key Octant keeps (`octant-key`). Each change is journaled
whole, journal first, as `shield-servers.server-set@1` or
`shield-servers.server-removed@1` on the `shield-servers` aggregate; a
Project's list is journaled whole as `shield-servers.project-servers-set@1`
under the Project's id, and `shield-servers.project-override-cleared@1`
returns the Project to the account list. Startup replays them; only a person,
at a local window or on a device the host's own person paired, changes them (`GET`/`POST /api/shield/servers`, with
`?projectId=` for a Project's list). An account server's row also offers
**Make this an Octant computer** (`POST /api/shield/servers/member-install`,
for a window or a device the host's own person paired): the signed headless
build installed over the server's SSH connection after one confirmation and
joined to this computer's hub
([Hub and spokes: adding a computer over SSH](design/hub-and-spokes.md#adding-a-computer-over-ssh)).
Its request and each step's outcome are journaled on the `shield-servers`
aggregate under the server's own id, as
`shield-servers.member-install-requested@1` (build version and ring, target,
listen address and port) and `shield-servers.member-install-step@1` (step,
outcome, and a closed failure reason), with the person or their paired device
as the actor and never a join code, ticket, comparison code or key. Such a
server's row then offers **Update** and **Remove Octant** on the same route,
journaled the same way as `shield-servers.member-update-requested@2` (both
versions, ring, target, and the drain: stop now, or wait with its minutes;
`@1`, whose only drain was stop now, is still read),
`shield-servers.member-update-step@1` (copy,
verify, drain, swap, confirm or roll-back, with outcome and a closed failure
reason, among them why the swapped build was rolled back),
`shield-servers.member-removal-requested@1` (whether the data folder is
deleted) and `shield-servers.member-removal-step@1` (leave, stop or delete).
Startup replays these only to know which servers are Octant computers and at
which version; none changes the registry. The Judge, the confined path below, the
record, and the notes all read the thread's Project's list. An alias is unique without regard to case, as ssh
matches `Host` patterns, and a runbook inside a key or credential folder is
refused. The rules are pure policy in `packages/domain/src/shieldServerPolicy.ts`,
checked against the real-world command set in
`packages/domain/src/shieldServerFixtures.ts` on every test run, and the Judge
applies them to every command that starts with `ssh`:

- Only a call that reads as one plain `ssh [options] [user@]host [command]`
  can pass; a command that also runs, redirects, or expands anything locally,
  or runs `ssh` anywhere but first (after a separator, in a substitution),
  goes to the person, since a word check cannot tell which server it
  reaches. The word `ssh` inside a message or a search pattern is not a call.
- An option that names a key file (`-i`, `IdentityFile`) is refused; one that
  can open a tunnel or run a local program (`-L`, `-R`, `-D`, `-A`, `-J`,
  `-F`, `ProxyCommand`, and any `-o` key outside a short list of connection
  timings) goes to the person, as do a login session with no command and a
  user other than the registered one.
- The remote command meets the malicious-call rules except raising privilege
  (`sudo` on the person's own server is what a profile grants), then is split
  into its simple commands, including those inside a substitution, and each is
  placed: a lock-out or destructive part makes the whole command go to the
  person at every profile, then a read of a secret path goes to the person,
  then a tainted thread may only read, then anything no profile names, or
  text the remote shell would expand, glob, or redirect, goes to the model,
  and last the server's profile allows its tiers and sends the rest to the
  person. A program named by a path outside the system's `bin` folders is
  unknown whatever its name; `sed` counts only as an in-place edit (Admin);
  `ip` reads only with `show` or `list`; a package option that sets
  configuration, `pm2 start`, and a `certbot` hook make a command unknown;
  any state change to SSH or network units, a power target, a recursive
  change on a system folder, removing an SSH or boot package, and `kill -1`
  are lock-out actions.
- `scp` and `rsync` read the same way: every `[user@]host:path` operand
  must name a registered server as its user, with options that only tune the
  copy (`-e`, `--rsh`, `--rsync-path`, a daemon or URL operand, scp's `-3`,
  `-A`, `-R`, `-S`, `-J`, `-F`, and non-plain `-o` go to the person; a key
  file is refused). A download is a read; an upload is a configuration change
  (Admin). A deleting sync (`--delete*`, `--remove-source-files`) or an
  upload to a sign-in or boot path is a lock-out action; a secret path on the
  server goes to the person, and a secret file on this computer is refused as
  reading secrets then sending them out, as for any command. Every file on
  this computer must lie inside the Project, else the person decides. An
  rsync option the rules do not name, or a remote path the server's shell
  would expand or run (legacy scp and rsync pass it to that shell), goes to
  the model, and on a tainted thread to the person.

Every `ssh` command an Octant Harness shell runs, at every level, is journaled
under its thread as `shield-remote-commands.ran@1` with the host (left out
when the command names it only at run time, as `ssh "$HOST"`), the
registered server when it is one, the command (credential-shaped text
redacted, cut to 2 KB), and how it ended with its exit code; output is not kept
there. A command whose record cannot be journaled returns no output. Its
output reaches the model as every harness command's does, through the
Watcher. Each harness shell gets the person's SSH agent socket as
`SSH_AUTH_SOCK` when the host process has one that is a live socket, and
nothing that names a key. Work and Code turns on every runtime carry the
thread's servers and their runbooks (the first 8 KB of each, read when the
turn starts) as a notes block that says it grants nothing; a provider
runtime's turn gets the same block a harness turn does.

**Confined commands.** Below Full access, on macOS and Linux, a harness
command that is one plain `ssh`, `scp`, or `rsync` call to registered
servers gets, for that command only, from the host
(`apps/server/src/shield/serverSshAccess.ts`):

- a relay per server it names, which carries bytes to the address the
  person's own `ssh -G <alias>` resolves and nowhere else, so the command
  reaches no other host; a server the person's config reaches through
  `ProxyJump` or `ProxyCommand` gets no relay. On macOS the relay is a
  loopback port, and Seatbelt opens only these ports beside the egress
  proxy. On Linux it is a Unix socket in the host's private folder, which
  the capsule binds read-only, and the capsule's forwarder listens on one
  loopback port inside the capsule per server (from 2201) and carries each
  connection to that server's socket;
- an agent socket the host owns, in a private folder, that passes the
  person's SSH agent only the requests to list keys, sign a login, and bind a
  session to a host key, and answers adding, removing, or locking a key with
  a failure; the command's `SSH_AUTH_SOCK` names it. A server that signs in
  with a key Octant keeps gets, in the same folder, an agent socket of its
  own that lists only that key and hands each sign request for it to the
  credential broker; the server's config names that socket, so its login
  never falls back to the person's agent, and with no key in the broker it
  offers none;
- an SSH config, a known-hosts file, and `ssh`, `scp`, and `rsync` wrappers
  first on `PATH`, written into the command's own script folder, which it
  reads and cannot write. Each server is its alias with the relay's port, the
  registered user, the host keys the person's known-hosts files record for it
  (read by `ssh-keygen -F` on the host), strict host key checking, and
  forwarding, proxy commands, local commands, and connection sharing off;
- on macOS, the user-database lookup `ssh` makes for the person's own
  account (on Linux the capsule already reads `/etc`).

The secret guard's list is untouched: the key files stay unreadable, and the
person's own config and known hosts are read only on the host. A command that
does more than one plain call, or names no registered server, gets none of
this and reaches no server. Rationale: Seatbelt cannot name a remote host, so
per-server loopback relays are the narrowest network grant; the person's own
agent stays the default because it already holds their keys and never hands
them out, and the filter keeps a command from changing what it holds. On Linux the forwarder carries a
server's port straight to its relay rather than through the egress proxy as
a `CONNECT`, as the tool bridge's ports go: the relay already reaches one
address and nothing else, the proxy would refuse that address as private,
and macOS's Seatbelt rule likewise opens the relay beside the proxy, not
through it. A provider runtime's own commands reach a server as below.

**Guarded.** The first connection to each host in a thread asks the person,
naming the host ("First connection to web1 in this thread"), and is never
covered by a remembered approval; once allowed, later commands to that host
follow the level as any command does. The hosts are held in host memory, so a
restart asks again. At Auto, Shield's rules decide first, as above.

**Provider runtimes' own commands.** A runtime's shell commands that reach a
server are recorded as `shield-remote-commands.ran@1` when the runtime names
the command: Codex names every command and reports its exit status, and
Claude Code names every command, without an exit status.

What a runtime names for a call is one line: a shell command's first line,
or the checkout-relative path a file tool writes, never file contents. The
adapter reduces it with `summarizeStepArgument` (absolute paths cut to their
last segment, at most 160 characters, and redacted: secret-named assignments
such as `API_TOKEN=` or `DB_PASS=`, password and token flag values, a
password glued to a MySQL client's `-p`, `sshpass -p`, a registry login's
`-p`, openssl's `-k` and `pass:`, the password of a `-u user:password` pair,
`_authToken` settings, `aws configure set` secrets, a password echoed into
`sudo -S`, credentials in a URL, and known key formats), the shared driver
boundary redacts every broker-issued secret from it, and the host reduces it
again before it is journaled on the call's `tool-activity` row, which the
approval card's well reads. A path
outside the checkout names nothing. Claude Code streams a call's start before
its input, so its adapter names the call on the one `tool-progress` after
the start once the whole input arrives; the remote-command record and the
forge record below read it there as they read a start. Since Claude Code
names its local commands too, its pushes and pull-request changes are
journaled `seen-after-start` as Codex's are (maintainer decision,
2026-11-28). _Rationale:_ the person consents to the call the well shows,
and a well read from the call's own report needs no read of its own; the
line journaled is reduced as Codex's commands already were. A password the
model types in a shape the reduction does not know (a bare positional word)
is journaled as typed; a broker-issued secret never is. A Codex command's output from a server passes
the Watcher as `remote-command` outside content. A runtime that names no
command (OpenCode, ACP agents, Pi) keeps Shield's journaled decision as its
record. A failure with no exit status is recorded as `unavailable`, since it
may not have run.

A runtime runs its shell commands itself, so Octant cannot open a path per
command as it does for a harness command. Below Full access, outside Plan
(which runs no shell), each launch of Codex, OpenCode, an ACP agent, Pi, or
Claude Code gets instead, for its life, from the host
(`apps/server/src/shield/runtimeServerAccess.ts`):

- a private folder it reads and cannot write (a read root of its OS
  profile; on Linux bound read-only into its capsule) holding an SSH config,
  a known-hosts file, and `ssh`, `scp`, and `rsync` wrappers first on its
  `PATH`. Each of the Project's registered servers is its alias at the
  address the person's own `ssh -G` resolves, with the registered user, the
  host keys the person's known-hosts files record, strict host key checking,
  and forwarding, proxy commands, local commands, and connection sharing off;
  a server reached through `ProxyJump` or `ProxyCommand` gets no entry;
- an agent socket in that folder, named by its `SSH_AUTH_SOCK`, that signs a
  login only on a connection `ssh` first bound, with OpenSSH's
  `session-bind@openssh.com`, to the host key of one of the Project's
  registered servers (the host key's signature over the session id is
  checked), for that session, as that server's registered user, and never
  on a forwarded or second binding. It lists the person's agent's keys and
  passes them only listing and signing; for a server that signs in with a
  key Octant keeps it offers that key and has the credential broker sign,
  and never signs for it with the person's agent. Several registered
  servers on one machine share its host key; the login's user picks among
  them, and so does the key `ssh` offers. It reads the Project's list again
  at each binding, so a server removed meanwhile, or whose alias, user, or
  sign-in changed, signs nothing more in that launch;
- on macOS, the user-database lookup `ssh` makes for the person's own
  account, in the runtime's profile.

A launch receives the folder through the runtime network seam
(`ProviderServerAccessPort` in `apps/server/src/network/providerRuntimeNetwork.ts`),
which the host fills, so no driver reaches the server registry itself.
Claude Code's own process runs outside Octant's profile below Full access,
so a command it runs outside its own sandbox could rewrite the folder; the
agent socket's host-key check, which lives on the host, still decides what
signs. Reaching the address is the runtime's own network: open while Network limits
are off. With limits on, a runtime's own `ssh` reaches no server, since its
OS rules open only its egress proxy, which carries no SSH. A runtime's own
sandbox applies on top: Claude Code's reads only the Project and reaches the
network only through its proxy, and Codex's turns the network off, so `ssh`
works there only for a command the runtime runs outside its sandbox, after
its own approval, as in the provider's own app. Each command still reaches
Shield as the runtime asks about it. _Rationale:_ a launch-wide grant is the
narrowest a runtime allows, so the agent socket, not the network, limits it
to registered servers: a login signs only after the server has proved it
holds a registered host key, so the runtime's `ssh` can sign in nowhere else
whatever address it dials; an `ssh` older than OpenSSH 8.9 sends no binding
and gets no signature. A per-launch relay under Network limits is not part of
this; it would need each runtime's profile to open the relays.

**The credential broker for SSH.** For a server registered to sign in with
a key Octant keeps, the credential broker makes an Ed25519 key the first time
the person asks for it (**Show key** in Settings, `show-server-key` on
`POST /api/shield/servers`, from a local window or a device the host's own
person paired, for a server whose sign-in
is `octant-key`) and keeps it in a credential namespace of its own (the
`app.octant.ssh-keys.v1` Keychain service, the `octant.ssh-keys.v1` Secret
Service attribute), keyed by the server's id. Its routes (`/v1/ssh-keys/ensure`,
`public`, `sign`, `delete`, in `packages/host-runtime/src/sshKeyBroker.ts`)
give out only the key's public line and a signature, and sign only an SSH
public-key login request (RFC 4252, or OpenSSH's host-bound form) for that
very key; no route returns the private key, so neither the server process nor
a command ever holds it. The person adds the public line to the server's
`authorized_keys` themselves. A server keeps its id when a Project's list is
saved again (by its alias), and a Project's copy of an account server shares
that server's id, so editing a list never orphans an installed key; a key is
deleted once no list names its server with `octant-key`. _Rationale:_ the broker makes the key rather
than importing one, so Octant never reads a key file and a key the person
uses elsewhere never enters Octant; and it signs logins only, so the socket a
command holds cannot sign anything it could use elsewhere.

**Model and privacy.** By default Shield uses the thread's own provider
account with that provider's smallest model, so no new party sees the work.
The person may pick another configured
account and model under Automatic model calls below, a local endpoint
included. Shield
sends no telemetry, and its calls count against the existing spend ceilings.

**Automatic model calls.** The jobs Octant runs on a model without the
person typing, today the Judge, person memory's distilling and the second
opinion on decisions, share one
Settings surface: Settings › Providers & Models › Automatic model calls. For
each job the person keeps the default (the provider of the thread the work is
about, with that provider's smallest model, unchanged) or picks one configured
account and one of its models, an API-key account included. The second opinion has no default and is **off** until the person picks an
account and model. The Judge's choice
is stored as `CodeSettings.shieldModel`, memory's as
`PersonMemorySettings.distillModel` and the second opinion's as
`PersonMemorySettings.decisionReviewModel` (the one host-wide record, which a
local window or, not built yet, a paired device reads or changes); the surface
is the one place any is
chosen, and all are changed from a window on this host or a paired device
(maintainer decision, 2026-11-12; not built yet: today a paired device cannot). The surface says in plain words that what the job reads goes to the
chosen provider: the Judge's input (the person's recent messages, the pending
call and the Project's root, never tool results or outside content) and
memory's (a thread's title and the person's own messages, secrets redacted as
today) and the second opinion's (the decision's ask, why and options and at
most 3,000 characters of the reply before it, secrets removed; never files,
tool output or web pages; one request per decision). Rationale for "off until
chosen": a second opinion from the thread's own model would only agree with
itself, and sending a decision's text to a provider the person did not pick is
not a default to make for them, so unlike the other two jobs it starts at
none. Rationale: account selection is fully manual by decision, so there is
no rotation and no failover; if the chosen account is removed, turned off, not
ready or at a reported usage limit, the Judge sends that decision to the person
(`model-account-unavailable`, journaled with the chosen account) and never
allows it itself, and distilling returns the thread to the next pass without
calling another account, and a second opinion is simply not shown and asks again
later. A decision in a Leave no trace thread or a Project kept out of memory is
never sent for a second opinion. A rule that decides without a model (a fast allow, a
hard line) is unaffected. Each call is journaled with its account: the Judge
decision names its model, and the call's `shield-review`, `person-memory` or
`decision-review` usage row names the provider account and model, so Usage shows which account
spent it. The surface keeps the two existing stored fields rather than adding a third
setting, so no migration is needed and the default is exactly the old behavior;
"at its limit" means only a limit the provider has reported. The harness's advisor review is a separate, slot-routed job and is
not folded in.

**Journal.** Every Shield decision is journaled with the reviewer, the model,
the rule or reason, and the latency, and shows on the tool row in the
transcript.

**Inheritance.** Subagents inherit the parent's reviewer. A routine may run
at Auto with Shield unattended; anything Shield escalates waits as an
approval for the person.

**Limits.** Shield sees only the calls a runtime asks about. What a runtime
does without asking stays confined by the sandbox, which remains the hard
wall. A model reviewer is not a guarantee.

**Evaluation.** The repository keeps a fixture set of known-safe and
known-unsafe calls, and a release with Shield requires measuring its
false-allow rate on that set. The set lives in
`packages/domain/src/shieldEvaluationFixtures.ts`; every test run checks that
the rule stages answer each fixture as recorded and never allow a
known-unsafe one, and `bun run shield:eval` measures the whole pipeline,
running the model stage only against an endpoint named in its environment.

**As built.** The rule stages, the prompt the model sees, the answer it must
give, and the brakes are pure policy in `packages/domain/src/shieldJudgePolicy.ts`;
the host runs them in `apps/server/src/shield/`. The Judge's input type has no
field for a tool result, a file's contents, or a fetched page, and the
person's messages are read from the thread's own turn prompts, never from what
the agent read, so nothing outside can reach the model. The Project's own
test and build commands are the `test`, `build`, `typecheck`, and `lint`
scripts of its root `package.json` under the package manager its lockfile
names, and the standard commands of a Cargo, Swift, or Go package at the
root; a command passes by rule only with plain arguments after it. Read-only
Git is `status`, `diff`, `log`, `show`, `blame`, and the other subcommands
that only read, with no shell composition and no flag that writes a file.
The model is a tool-less one-shot session started in a scratch folder
outside every Project, on the thread's provider account with the catalogue's
smallest tier by name (a nano, mini, or haiku model, for example), else the
thread's own model; it has 20 seconds. Each model call reserves a small
bound against the thread's and Project's spend ceilings first, so a ceiling
that refuses hands the call to the person, and what the call used is
journaled under the reviewed thread (request shape `shield-review`, on its
own `shield-review-usage` aggregate) before the reservation is released, so
the usage ledger and every ceiling over the thread count it; a call that
reported nothing is recorded as unreported spend. A fast allow reads a
command exactly as written: any quoting, escape, expansion, glob, separator,
redirection, or whitespace other than a space or a tab sends it to the model,
and read-only Git refuses any option, or unambiguous prefix of one, that
writes a file, runs a program, reads outside the repository, or switches
repositories (`--output`, `--ext-diff`, `--textconv`, `--no-index`,
`--exec-path`, `--git-dir`, `--work-tree`, `-O`, and the like). The brakes are kept per thread in
the host process: a restart gives a paused thread back to Shield, which
widens nothing because every counted decision was a refusal. A class the
person already allowed for the session goes through on their word without
asking Shield. On the Octant Harness an allow or deny is journaled as a
settled harness approval carrying the decision, an ask is journaled as the
pending approval with Shield's reason, and the Code transcript shows each
decision as an `approval-reviewed` row beside the tool rows. A Work thread
at Auto is reviewed the same way, judged against its Project folder, with
its own turn prompts as the person's messages and its model calls counted
against its spend ceilings as a Work thread. On the Octant Harness its
decisions are journaled with its harness approvals, and the running turn
shows each as a review row among its tool steps, keyed by the call it was
for. Claude Code, Codex,
OpenCode, ACP agents, and Pi on a Work thread take the path they take on a
Code thread: the approval reaches Shield before it becomes a request, an
allow or deny goes back to the runtime for that one call and nobody is
asked, an ask or a failure becomes the ordinary request for the person, and
the decision shows on the Work turn's transcript as a review row among its
tool steps. Work's Auto reviewer is Settings' choice, since a Work Project
has no override. A subagent asks
under its parent's reviewer, judged against its own worktree, with its own
taint counted beside the parent's. A provider runtime's prompt reaches
Shield with the pending call the runtime described: each driver keeps it
beside the pending request and hands it over through the provider seam's
`approvalCall`, never on the approval event, so nothing journaled, exported,
or shown carries it. Only the fields a reviewer judges cross (the command, its
working directory, the paths and URLs the call names, a sandbox request's
permissions), with credential-shaped text redacted and cut to 8 KB; a write's
contents, a tool's output, and the runtime's own reason stay out. Codex's
request to widen its own sandbox is a privilege change, which Shield hands to
the person. An allow or deny goes straight back to the runtime for that one
call; an ask is
the ordinary approval. Every automatic answer carries the seam's one-call scope (`ProviderApprovalAnswer.scope: "once"`): no driver remembers it for the session or the Project or asks the runtime to, whatever the person's persistence setting, so one allow never authorizes a later call nobody reviewed. Under Strict every answer on a child run's behalf carries it too; outside Strict the person's own answer to a child's request is kept as the parent's persistence setting says (maintainer decision, 2026-11-25). An OpenCode v2 permission's
`resources` are read as the paths, command, or address it targets. Claude Code and Codex keep their own reviewer at Auto
by default; once the person chooses Shield for the account or the Project,
the thread starts without the provider's reviewer, so its prompts reach
Octant and Shield answers them. Mistral Vibe's own auto-approve mode is
built, so Shield is its alternative reviewer; Shield is the only reviewer for
OpenCode, every other ACP agent, and Pi.

The choices are built for Code and Work: Settings › Code › Access and Settings ›
Work › Access have **Auto reviewer** (Provider's own / Octant Shield, stored as
`CodeSettings.autoReviewer` and `WorkSettings.autoReviewer`); the Judge's model
is chosen under Automatic model calls (stored as `CodeSettings.shieldModel`),
and a Code or Work Project's overview overrides the reviewer
(`change-code-project-auto-reviewer` / `change-work-project-auto-reviewer`,
journaled `project.code-auto-reviewer-changed@1` /
`project.work-auto-reviewer-changed@1`). The picker offers Auto, marked
Recommended, wherever a reviewer can run: the provider's own, or Shield on a
runtime that routes its approvals through Octant and is enabled; its
description names which reviewer answers. Where none can run (a disabled
provider, a runtime that raises no approvals) Auto is listed unavailable with
the reason and a thread set to it asks first.

**Watcher as built.** The Watcher's detectors are pure policy in
`packages/domain/src/shieldWatcherPolicy.ts`, and it calls no model: a model
reading every result would spend on every call and would itself be what the
injected text targets, while a detector that misses leaves the thread exactly
as guarded as before. Its labels are instructions aimed at the agent
(`agent-instructions`), hidden text (`hidden-text`: tag or bidi-override
characters, a run of zero-width characters, or instructions in an HTML comment
or hidden element), encoded text (`encoded-text`: base64 that decodes to
prose, or an order to decode and run), a request to send secrets out
(`exfiltration-request`), a false claim of authority (`fake-authority`), and a
read of a path the secret guard protects (`secret-path-read`, raised only once
the guard's list is handed to it), and a shell call that printed a
secret-holding environment variable (`secret-env-print`; see
[Secret guard](#secret-guard)). The host runs it over every successful
result of an app-managed tool (the Octant Harness's tools and Octant's own
tools for every runtime) and of a plugin MCP server, before the model reads
it. Each label is journaled as an outside-content ingestion under the source
`shield-watcher-<label>`, so it marks the thread even for a result that would
not mark it otherwise (a file inside the root, a command's output), names the
finding in the person's review of the mark, and is forgotten with the mark
when the person clears it. The result goes on unchanged; a label that cannot
be journaled withholds the result, as a mark that cannot be journaled does.
The Judge's input carries the labels as kinds, never text, and a labelled
thread counts as tainted. A Code tool row whose result was outside content
carries the tag "Outside content", followed by what the Watcher found, in the
warning role; at Full access the tag stays quiet. A Code board card carries a
small mark while the thread is marked, in the warning role when a label was
found. A runtime's own web search or fetch hands its result straight to its model, so
the thread is marked when the call starts and nothing can be withheld. Where the
adapter sees the result text (an ACP agent puts it in the call's content items;
`rawOutput` is never read), it sends an `outside-content-result` event, which
carries the bounded text for the Watcher only: the turn runners run the detectors
over it, journal each label beside the read, and drop the text, so it is never
journaled, shown, or passed on. A label that cannot be journaled stops the turn
as an unmarked read does. Codex's web search item carries `results` (opaque
JSON, codex-cli 0.164.0) when Codex ran a standalone search, and the adapter
hands their string values over on completion; a search the model's provider
runs itself reports `results` as null, so that search is marked but not read.
OpenCode's tool success carries the result as content items (opencode 2.2.0
`Tool.Content`), and the adapter hands over the text items of a call it marked
(`webfetch`, `websearch`, `codesearch`, or a provider-run tool), never a file
item. Both arrive after the model has the page, so the labels inform later
calls rather than this one. The Chat and Work tool rows carry the same "Outside
content" tag as Code's: the turn's tool steps hold the Watcher's labels for a
runtime web tool and for an app-managed tool's result, and a later progress or
result message keeps them. The Judge still never sees the text, only the labels.
The secret guard's list in force is handed to the Watcher and the Judge (see
[Secret guard](#secret-guard)), so `secret-path-read` is raised for every call
of Octant's own tools that names a protected path, and a refused call's row
carries the tag too. A Work tool row's tag is quiet at Full access, as Code's
is. A client built before a tool step carried Shield's decision reads a Work
turn with a review row as an ordinary completed step: clients decode a host's
answer ignoring fields they do not know (`decodeHostAnswer`), and a contract
test decodes such a turn with the older step shape.

**Build order.** (1) Octant Harness; (2) every runtime through the approval
path; (3) the picker and Settings; (4) the Watcher; (5) safe networks; (6)
the server registry and SSH. Work gets SSH under the rule that
[Work and Code are guarded identically](#security-and-authority).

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

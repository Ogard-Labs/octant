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

### Product principles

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
   ([Guardrail levels](design/approvals.md#guardrail-levels-and-strict)). The first run asks which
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
   ([Key providers run as themselves](design/provider-registry.md#driver-policy-catalog-and-accounts)).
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

### Hard lines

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
- An agent never force-pushes on its own initiative: only when the person asked
  for it, or under a standing setting the person turned on.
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

### Package invariants

The design rests on a small set of invariants that every package obeys:

- [Local-first traffic inventory](design/host-protocol.md#local-first-traffic-inventory).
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
- [Remote clients and owner devices](design/remote-client-authority.md#remote-clients-and-owner-devices).
- [Paired Browser control](design/browser-agent-tool.md#paired-browser-control).
- **Privacy is about third parties.** Preserve local-first and
  privacy-preserving defaults. Add telemetry, external calls, credential
  exposure, or cloud dependencies only when the request authorizes them and the
  current specification documents the boundary. Traffic among a person's own
  devices over their private network is not an external call and may be
  generous, but it is always authenticated, encrypted, and held to the owning
  specification's rules.

## Process topology

The desktop owns native windows and the local host lifecycle. The host journals events, checks authority, and dispatches work. The desktop, browser, and phone render host state under their own authenticated authority.

- [Process topology](design/host-lifecycle.md#process-topology)
- [Packaged desktop client and host roles](design/nightly-app.md#packaged-desktop-client-and-host-roles)
- [Renderer startup and read budgets](design/workspace.md#renderer-startup-and-read-budgets)
- [Native browser broker and favicons](design/browser-profiles.md#native-browser-broker-and-favicons)
- [Code language services](design/language-services.md#code-language-services)
- [Phone app and offline demo](design/mobile-maturity.md#phone-app-and-offline-demo)
- [Managed runtime tool transport](design/provider-runtimes.md#managed-runtime-tool-transport)
- [Browser and Computer tool admission](design/computer-use.md#browser-and-computer-tool-admission)
- [Canvas tool discovery](design/canvas.md#canvas-tool-discovery)
- [Device transport and evidence](design/device-workbench.md#device-transport-and-evidence)
- [Disposable desktops](design/disposable-desktops.md)
- [Agent tools](design/agent-tools.md)

### Local work resource limits

The host admits work against the person's resource preferences and reports the workers it owns.

[Local work resource limits](design/host-lifecycle.md#local-work-resource-limits).

### Keeping the computer awake while agents work

The host reports active work, and the desktop holds a power assertion according to the person's choice. A host the desktop app does not own holds its own inhibitor under the same choice.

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

The host enforces each thread's immutable kind. Chat has no folder or shell. Work and Code share one authority model. Work binds a Project root (for a thread with no Project, a scratch folder the host makes for it), and Code binds a checkout. A person controls Done, with objective delivery evidence also available in Code.

- [Modes: Chat, Work, and Code](design/thread-lifecycle.md#modes-chat-work-and-code)
- [Work driver posture](design/provider-runtimes.md#work-driver-posture)
- [Provider-owned memory](design/memory.md#provider-owned-memory)
- [Default Projects and folders](design/workspace.md#default-projects-and-folders)
- [Scratch folders](design/workspace.md#scratch-folders)
- [Binding a Code Project to a server folder](design/server-projects.md#binding-a-code-project-to-a-server-folder)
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

Project memory reaches threads bound to that Project. Agent proposals carry provenance and need the person's confirmation to write.

[Project memory](design/memory.md#project-memory).

### Person memory

Person memory uses typed-person provenance and applies the person's opt-outs and read scope. Cross-computer sync is a separate opt-in for enrolled owner computers.

[Person memory](design/memory.md#person-memory).

### Repository lessons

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

- [Persistence](design/journal-and-replay.md#persistence)
- [Code line attribution](design/code-worktrees.md#code-line-attribution)
- [Untrusted-content taint](design/thread-data.md#untrusted-content-taint)
- [Browser captures](design/browser-captures.md#browser-captures-1)
- [Browser sessions](design/browser-profiles.md#browser-sessions)
- [Browser flows](design/browser-agent-tool.md#browser-flows)
- [Artifact mirror](design/canvas.md#artifact-mirror)
- [Artifact replicas](design/artifact-replica-sync.md#artifact-replicas)
- [Composer placeholder](design/thread-view.md#composer-placeholder)

## Providers

Providers reach the host through the Provider SDK. The host preserves native workflows, reports capabilities honestly, and refuses unsupported operations.

- [Providers](design/provider-registry.md#providers)
- [Provider cloud jobs](design/provider-runtimes.md#provider-cloud-jobs)
- [CLI turn results and model selection](design/native-harness.md#cli-turn-results-and-model-selection)
- [Context and usage accounting](design/provider-usage.md#context-and-usage-accounting)
- [Benchmarks and Code cases](design/model-benchmarks.md#benchmarks-and-code-cases)
- [Compacting a session on request](design/provider-sessions.md#compacting-a-session-on-request)
- [Compacting a session by a rule](design/automatic-compaction.md#compacting-a-session-by-a-rule)
- [Work fork](design/thread-lifecycle.md#work-fork)
- [Harness tool egress rules](design/network-egress.md#harness-tool-egress-rules)
- [Outside provider drivers](design/outside-provider-drivers.md)
- [Providers and model endpoints](design/model-endpoints.md)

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

[Native harness](design/native-harness.md#native-harness) and its [parity checklist](design/native-harness.md#parity-checklist).

### Harness tool egress rules

The host mediates command egress under the thread's authority. Inference travels separately.

[Harness tool egress rules](design/network-egress.md#harness-tool-egress-rules).

### Provider runtime network

Optional network limits govern sandboxed runtimes, with separate authority for inference and command egress.

[Provider runtime network](design/network-egress.md#provider-runtime-network).

## Extensions and skills

Install, trust, and enable grant separate permissions. Discovery itself grants no authority.

- [Extensions and skills](design/extensions.md#extensions-and-skills-1)
- [Marketplace and MCP session policy](design/connectors.md#marketplace-and-mcp-session-policy)
- [Canvas export destinations](design/canvas.md#canvas-export-destinations)
- [Computer use plugin](design/computer-use.md#computer-use-plugin)
- [Composer window capture](design/workspace.md#composer-window-capture)
- [Managed device tools](design/device-workbench.md#managed-device-tools-1)
- [Plugin boundaries and remaining extraction](design/plugin-boundaries.md#plugin-boundaries-and-remaining-extraction)

### Plugin boundaries and remaining extraction

Public plugin seams enforce trust and activation. The extraction table records which capabilities stay in the host and which can move behind a seam.

[Plugin boundaries and remaining extraction](design/plugin-boundaries.md#plugin-boundaries-and-remaining-extraction).

## Security and authority

The host checks authority before effects. The guardrail level and Strict govern tools and runtimes, the authenticated principal sets the ceiling, and the credential broker handles secrets.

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
- [Hub and spokes](design/hub-and-spokes.md)

### Credential brokers and stores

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
| `apps/share`              | Self-hostable public Canvas share service (reference implementation users deploy themselves)                                                                                        | contracts, domain                                                 |

Dependencies point inward: no package imports an app, and `contracts` imports
nothing first-party.

## Current Release Boundary

The first stable release is Apple Silicon macOS. The maintainer owns release, signing, and publication gates. The platform and scope rules below govern implementation.

- [Stable artifacts and signed feeds](design/release-engineering.md#stable-artifacts-and-signed-feeds)
- [Windows below Full access](design/windows-confinement.md#windows-below-full-access)
- [Desktop platform sequence and Windows QA](design/windows-platform.md#desktop-platform-sequence-and-windows-qa)
- [Development loop](design/host-lifecycle.md#development-loop)

### Release platforms and scope

This section is the one statement of what the first release includes and
defers, and it owns the architectural rules behind it.

**Where the release stands (2026-12-11).** The first release is the Apple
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

Cross-platform desktop (macOS, Linux, Windows) remains authorized: the Linux
desktop shell, then the Linux AppImage with its signed feed, then Windows.
Work and Code run on Windows at Full access with the sandbox off (step 3 of
the [Windows sequence](design/windows-platform.md#windows-sequence); maintainer request,
2026-11-15), and below Full access with the provider's own approvals and no
Octant sandbox claimed, under
[Windows below Full access](design/windows-confinement.md#windows-below-full-access).
Strict Codex catalog reads use Octant's AppContainer launcher, and supported
Codex Work and Code threads at Full access run under Codex's own elevated
sandbox ([Windows Strict, phase 1](design/windows-confinement.md#windows-strict-phase-1),
partly built). Other Strict launches and launches that require a kept Octant
sandbox remain refused until the Windows confinement launcher has run a real
provider on a person's Windows machine. Finding and removing worktrees on this computer is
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
  traffic (maintainer decision, 2026-11-19; partly built;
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
  service ([connector rules](design/connectors.md#connectors-and-user-added-mcp-servers)).
- A Code thread's own Git and pull-request work (push, draft, ready, stacked,
  and force-with-lease on its own branch, a plain force-push the person asks
  for, title, body, labels, comments and review replies, close or reopen
  with approval, and merge, auto-merge, or a stack merge the person allowed), a
  person's merge from any of their windows, phone, or web client, and
  host-local routines (Automation Center, Chat routines included), under the
  rules in [Modes](#modes-chat-work-and-code). Built: a fast-forward push;
  opening a draft, ready, or stacked pull request and editing its title, body,
  or draft state; a person's merge of one pull request from a local window; a
  person's approval or request for changes there; an agent's review, which shows
  no card outside Strict; an agent's merge or auto-merge with no card while the
  Project's Agents may merge switch is on, as it is by default, and, with it
  off, after the person approves that one merge or under a routine's merge
  choice; the Merge when ready and
  Auto-fix switches the person turns on there; and a thread's watch on its own
  pull request, which needs no approval (maintainer request, 2026-11-12).
  The rest of the allowed
  actions are not built yet.
- Short video clips from a video provider the person set up, through video
  driver plugins on the same seam pattern as image generation and the same
  card with the price shown, on the person's own provider key with no
  Octant-operated service ([Video generation](design/video-generation.md);
  approved 2026-11-22 with Gemini Omni Flash, Runway and fal as first-party
  drivers; built).
- Linked external secret stores, built for the 1Password CLI
  ([linked secret stores](design/credentials.md#linked-secret-stores)): a pointer in the credential
  broker, the value fetched at use and never kept.
- The [guardrail levels](design/approvals.md#guardrail-levels-and-strict) and the
  [key providers' native features](#providers). Built in Code: Ask first,
  Accept edits, Auto (with the key CLI providers' own reviewers), Plan and Full
  access. Built in Work: Auto, Ask first, Accept edits, Plan and Full access.
  [Octant Shield](design/shield.md#octant-shield-1) is in scope; its Judge is built for every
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
  ([Browser sessions](design/browser-profiles.md#browser-sessions);
  [Decisions and requirements](design/decisions.md#recovering-after-a-crash-without-the-terminal)).
- Public Canvas links, under
  [Canvas public links](design/canvas-public-links.md), served by the
  self-hostable reference app at `apps/share` in this repository (or another
  service the person chooses; no service address is set by default). Ogard Labs
  operates no share-service instance: it is not an Octant account, a relay, or
  a sync store, and nothing reaches any service until the person turns Public
  links on, sets an address, and approves a publish. Running the service — its
  host, DNS, TLS, and operator contact — is the user's own deployment step,
  documented in the `apps/share` README.

Out of scope: a force-push an agent starts on its own initiative,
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
new scope until [the Full access rule](design/approvals.md#guardrail-levels-and-strict) is built. What
is built or specified for them stays as it is. Navigator's own panel and its
face on the rail, the first step of Bots, are not held (maintainer request,
2026-12-01). Windows work is not held (maintainer decision, 2026-11-14): it
takes new scope under the [Windows sequence](design/windows-platform.md#windows-sequence)
and confinement gates above.

Also out of scope, kept on 2026-11-14: physical phones and tablets and
app-store upload (above). A person-operated provider terminal, excluded on
2026-11-14, is in scope since 2026-11-21; its rationale sits beside [the
journal principle](#overview-and-principles).

Artifact replicas, when the person turns sync on, go only to a store that
person owns — a synced folder or an S3-compatible bucket. Octant operates no
storage and no relay for them. The storage provider can read the files. That
does not open an Octant cloud account.

The connector / OAuth marketplace hold was lifted on 2026-10-20 under the
[Connectors and user-added MCP servers](design/connectors.md#connectors-and-user-added-mcp-servers) rules: a
bundled first-party catalog, sign-in through the MCP authorization flow, and
servers imported from other tools' configuration on this Mac, all as
user-added packages through the published seams and the credential broker.

### Windows Strict, phase 1

Windows Strict is partly built. The host admits supported provider postures and refuses launches that would require unproven confinement.

[Windows Strict, phase 1](design/windows-confinement.md#windows-strict-phase-1).

#### Codex's own sandbox on Windows

Windows Strict uses Codex's own sandbox for Codex threads with the documented workspace, identity, and lifecycle constraints.

[Codex's own sandbox on Windows](design/windows-confinement.md#codexs-own-sandbox-on-windows).

## Development loop

Use the pinned Bun toolchain and the repository's development and verification commands.

[Development loop](design/host-lifecycle.md#development-loop).

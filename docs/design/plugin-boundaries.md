# Plugin boundaries and extraction

[Architecture](../architecture.md#extensions-and-skills) states the system boundary.

## Plugin boundaries and remaining extraction

The approved design bounds a feature's reach through typed, provider-neutral
internal ports (`@octant/provider-sdk`, `@octant/plugin-host/ports`,
`@octant/plugin-host`). Integration and board modules receive capability-scoped
ports without raw filesystem, shell, or credential handles. OAuth access and
refresh tokens remain in the host credential service; feature state contains
only opaque references. Projections remain rebuildable. `@octant/plugin-api`
is retired as a public third-party SDK; user extensibility centers on
folder-native **Skills** (`SKILL.md`) and **MCP servers / Connectors**.

An Integration can contribute a read-only repository activity source. The host
selects one source for the configured integration and resolves the window's
admitted repositories before requesting history. The source reports account
availability and returns the signed-in person's delivery records for one
repository and time range. The host names the repository's forge host when it
is not `github.com`, after asking the source which login it is signed in as on
that host; the source then reads, and counts the deliveries of, that account,
and a host with no sign-in is not read. Disabling the integration removes the source from
lookup before any credential or network observation. Registering a source does
not grant filesystem, shell, or credential access.

An Integration can also contribute a read-only pull request merge source. The
host resolves the repository from the thread's authorized Project and checkout,
then asks the effective source about one repository and PR number, naming the
repository's forge host when it is not `github.com`. The source
returns the PR's identity and state, including the target branch and commit
when merged. The host owns the watch, checks that the answer still belongs to
the authorized request, and decides whether to start the thread's follow-up.

**Switchable built-in features.** GitHub, GitLab, thread boards, Zen, Git
branch delivery, second-model pull-request reviewer, pull-request review guide,
and Boat.dev cloud machines are switchable built-in Octant features controlled
by plain host toggles in their owning Settings pages (Integrations, General,
and Experimental). Every other surface below stays an integrated core feature:
usage, diagnostics, Navigator, the automations UI, browser and computer use,
agent hierarchy, remote and mobile access, and the Apple workbench. The
dedicated "Plugin extraction" roadmap track and external third-party Octant
plugin marketplaces are retired.

| Surface                                                                                                                                                                                                                                        | Status and boundary to preserve                                                                                                                                                                                                                                        |
| ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| GitHub                                                                                                                                                                                                                                         | Switchable bundled plugin; integration ports and contributed views, no direct host-service wiring                                                                                                                                                                      |
| Thread boards                                                                                                                                                                                                                                  | Switchable bundled plugin; separable projection and UI, folder/checkout status policy stays host-owned, and a text thread has no board                                                                                                                                 |
| Zen                                                                                                                                                                                                                                            | Switchable bundled plugin; appearance contributions and their scoped state                                                                                                                                                                                             |
| Linear, Azure Resource Manager reads                                                                                                                                                                                                           | Bundled Integration plugins with no switch; integration ports and contributed views                                                                                                                                                                                    |
| Declarative Code tools                                                                                                                                                                                                                         | Installed package declarations through the public Code-tool port; credential policy, consent and execution stay host-owned                                                                                                                                             |
| Pull request reviewers and guide writers                                                                                                                                                                                                       | checkout-only plugin seams (`pull-request-reviewer`, `pull-request-guide-writer`); host owns Plan read-only turns, head-staleness, findings/guides, spend ceilings, and opt-ins                                                                                        |
| Forge adapters                                                                                                                                                                                                                                 | Public `forge-adapter` seam registered through the integration host port; the host routes by forge host and keeps authority, merge rules, the journal, watches and spend; GitHub is a host-private bridge over `gh`                                                    |
| Canvas, preview viewers, backgrounds, theme presets                                                                                                                                                                                            | Core; scoped artifact contracts, registered viewers, and appearance contributions                                                                                                                                                                                      |
| Home widgets                                                                                                                                                                                                                                   | Core page; a plugin adds widgets as data-only `home-widget` components, and the reads, the pieces, every control and each read's availability stay host-owned                                                                                                          |
| Usage, diagnostics, Navigator, automations UI                                                                                                                                                                                                  | Core; underlying authority stays in the host                                                                                                                                                                                                                           |
| Project memory and its agent tool                                                                                                                                                                                                              | Core; the journal, the person's confirmation, and purge stay host-owned                                                                                                                                                                                                |
| Host media tools (`octant_look`, `octant_narrate`, `octant_transcribe`, `octant_create_image`, `octant_create_video`)                                                                                                                          | Built-in media tools compose over the `MediaToolHostPort` seam; third-party `octant-media-tool.json` packages and workers are retired (external tools connect via MCP)                                                                                                 |
| Host platform tools (`octant_projects`, `octant_environment`, `octant_theme`, `octant_html`, `octant_submit_output`, `octant_send_to_user`, `octant_playbooks`, `octant_workflows`, `octant_propose_plan`, `organize_threads`, `file_threads`) | Typed platform tool port (`@octant/plugin-host/ports/platform-tools` and `@octant/plugin-host/platform-tools`); window/thread authority, persistence, workspace confinement, git clone, secret redaction, confirmation prompts, and journaled delivery stay host-owned |
| Octant Harness built-in tools (`read`, `edit`, `bash`, `diagnostics`)                                                                                                                                                                          | Core; part of the harness loop's closed catalog, judged by the same authority path                                                                                                                                                                                     |
| Browser/computer use, agent hierarchy, remote/mobile, Apple workbench                                                                                                                                                                          | Core; capability, lifecycle, and security remain app-managed                                                                                                                                                                                                           |
| Provider drivers                                                                                                                                                                                                                               | Bundled drivers through `@octant/provider-sdk`; generic ACP transport and honest-capability enforcement stay host-owned                                                                                                                                                |
| Image adapters (OpenAI, Gemini, BFL, Ideogram)                                                                                                                                                                                                 | All four extracted behind the provider-sdk image seam and bundled in-tree; image jobs stay host-owned                                                                                                                                                                  |

**Selected document region (optional platform port).**
[`PlatformToolHostPort.selectedDocument`](../../packages/plugin-host/src/ports/platformTools.ts)
in `@octant/plugin-host/ports/platform-tools` is absent by default. The contract adds
no tool, connection, provider permission or host operation. A plugin omits its
document tools when the port is absent and omits replacement when only
`read` is present.

- `read(signal?)` accepts no target. It returns `refused` or one selected
  paragraph, formula or shape with its text and two host-issued handles.
  `opaqueRef` binds the item and native anchor. `revision` identifies the
  observed version. Each handle is 1–256 ASCII letters, digits, underscores
  or hyphens. Text in either direction is at most 65,536 UTF-16 code units.
  Refuse oversized regions. Replacing a truncated selection could lose text.
- `replace({ opaqueRef, revision, text }, signal?)` proposes one change using
  the handles from that read. Plugins cannot choose accounts, locations,
  anchors, credentials, endpoints or provider operations. There is no browsing,
  mail, binary transfer, background work or general tool call through this port.

Use `decodePlatformSelectedDocumentReplaceInput` for changes and
`decodePlatformSelectedDocumentReadOutcome` and
`decodePlatformSelectedDocumentReplaceOutcome` for results. These decoders
reject extra fields. Keep raw errors out of responses and logs.

The host supplies the capability only to the admitted tool on a current local
folder or checkout turn with an explicit selection. Keep it off ports shared with
other plugins in the same registration call. Apply the
[operation checks](connectors.md#operation-authority-and-handoff) on each call,
after waits, before dispatch and before returning content. Recheck the live
principal, Project, thread, Done, applicable folder or checkout, turn and tool
constraints, selection, verified account, service, item and grant generation.
Require the agent's own registration and grant. Enforce Agent access
Off/Ask/Allow independently of the person's Save. Apply the ordinary
[approval rules](approvals.md#approval-policies), transfer consent, Shield and
outside-content labels. In Plan offer only separately approved reads under
an existing eligible read-only grant.

For replacement the host binds one approval and journal claim to the turn,
account, service, item, anchor, observed revision and exact change digest.
Withhold replacement without a provider-enforced condition at final commit.
Follow the [save and recovery rules](connectors.md#one-save-and-its-outcome).
Report `replaced` with a new revision only after verifying the same item and
region by read-back. Refuse a changed selection or grant. Preserve proposed
edits on `conflict` or `unconfirmed`. An ambiguous dispatch requires
reconciliation. Never retry or replay it.

**Media tool port (built-in media tools).**
`octant_look`, `octant_narrate`, `octant_transcribe`, `octant_create_image`, and
`octant_create_video` compose through the provider-neutral `MediaToolHostPort`
seam. Third-party `octant-media-tool.json` packages and out-of-process
media-tool workers are retired; custom external tools integrate as MCP servers.

**Retired data-only third-party contributions.** Third-party `theme`, `ground`,
`home-widget`, and declarative `code-tool` (`extensions.octant.codeTools`)
contributions are retired. Built-in themes, backgrounds, Home widgets, personal
custom Home widgets, and core `octant_credential` remain intact; persisted
journal records with retired component kinds decode losslessly and resolve as
`host-prohibited`.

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
- **Plain switch entries in the extension snapshot.** Rather than prepending
  synthetic bundled `ExtensionPackageState` rows into `snapshot.packages`, the
  host publishes each switchable built-in feature on
  `snapshot.bundledFeatureSwitches` (and still drops any installed package
  claiming a built-in extension id). The renderer derives which built-in
  features are on from `snapshot.bundledFeatureSwitches`, re-read on each
  extension change, and treats every feature as on until that snapshot loads.
- **Only the switch.** `set-plugin-desired` on a built-in feature follows the
  same `expectedStateVersion` rule and is refused as stale otherwise. Every
  other package command that names a built-in feature id is refused with a
  typed result. A lifecycle command comes from a local window or a device the
  host's own person paired (maintainer decision, 2026-11-12).
- **Not a scope's plugin.** A scope's effective state leaves built-in features
  out, so they are never addressed with `@`, selected or pinned for a turn, or
  given tools, and a switch does not move the catalog epoch. Built-in feature
  toggles live as plain switches in their owning Settings pages (GitHub,
  GitLab, Git branch delivery, PR reviewer, and PR review guide under
  **Settings › Integrations**; Thread board and Zen under **Settings ›
  General**; Boat.dev cloud machines under **Settings › Experimental**) rather
  than in Connectors, MCP servers or Skills.
- **Off keeps data.** Switching a plugin off changes what it contributes and
  deletes nothing; its credentials, projections, and settings stay for when it
  is switched on again.
- **Each feature obeys its switch.** On the host, GitHub's routes, catalogue,
  managed clones, capability reads, activity observer, issue context, read
  tools, and Gist export destination compose through typed integration ports and
  read the switch on every request (and across async awaits), keeping stored
  recent repositories, clone history, and credentials intact when switched off;
  Zen's routes and tool likewise read its switch on every request. Folder and checkout
  thread board services compose through typed projection ports without direct
  concrete projection coupling. In the renderer, the switch hides the
  GitHub Issues destination, Settings section, and Add Project tab, and
  Home's GitHub widgets say it is off; the folder and checkout boards and every way to open them; and Zen's
  window and openers. Pull requests stay a host-owned destination, and the
  board's data and the tools that read it stay available, as the owning
  sections describe.

A direct-endpoint provider driver supplies a transport through the provider-sdk
harness endpoint port; the harness loop, endpoint registry, lead fallback,
retries, and context-window memory stay host-owned
([Native harness](native-harness.md#native-harness)). Third-party outside
provider-driver packages (`octant-provider-driver.json`) and their out-of-process
wire proxy are retired.

The schema API, renderer contribution registry, vendor driver admission,
Integration port, and plugin-module Settings/sidebar seams exist. The API is a
curated re-export of contracts, preserving the contracts package's dependency
direction. Some Settings rows remain host-compiled. Linear uses the Integration
port as a bundled plugin. Its issue page reaches one host seam beyond its reads:
**Start a thread** hands the issue to a New thread draft through the same
draft-start callback the GitHub Issues destination uses, and nothing more.

**Core `octant_credential` tool.** The unified core `octant_credential` uses the
capability-scoped `CodeToolHostPort` seam while third-party declarative
`code-tool` declarations (`extensions.octant.codeTools`) are retired. Its
existing name, help, schema, offered-side rules and task-owned command
presentation are unchanged.

**Pull request reviewers and guide writers** (seams and bundled features built).
Built-in checkout-only `pull-request-reviewer` components compose through
`@octant/plugin-host/ports/pull-request-reviewer` and `@octant/plugin-host/pull-request-reviewers`,
and checkout-only `pull-request-guide-writer` components compose through
`@octant/plugin-host/ports/pull-request-guide-writer` and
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

**Forge adapters** (seam built; GitHub routed through it; GitLab bundled, reading repositories, lists and single merge requests, and writing merge-request actions). A forge adapter
answers for change requests (pull requests, merge requests) on one forge
through `@octant/plugin-host/ports/forge`: four reads every adapter has (repository,
viewer, list, read; a list may name a `headBranch` and then holds only change
requests from that branch, which the host asks to find one branch's change
request in a repository with many open). A single change request read
can report `mergeMethods`, `rebaseNeeded` and `train`. GitHub leaves these
fields absent. Optional methods are tied to a closed list of
capabilities (`change-request.create`, `change-request.edit`,
`change-request.retarget`, `comment`, `thread.resolve`, `review`,
`review.request-changes`, `review.line-comments`, `review.unapprove` (an
agent withdrawing its own approval, where a forge keeps approvals apart from
reviews; GitHub does not declare it), `reviewers`, `merge`,
`merge.auto`, `merge.queue`, `watch`, `ci.logs`, `ci.rerun`,
`viewer-permissions`). Requests name the forge-neutral repository
`{ forge, host, path }` and change request `{ number, forgeId? }`; every
result includes an `unavailable` answer. An integration registers its adapter
through `IntegrationHostPort.registerForgeAdapter`; `@octant/plugin-host/forges`
decides which adapters are offered. Each call gets a host port scoped to the
request's forge host: HTTPS to that host only, at most three redirects on the
same origin and none to another, an opaque single-call sign-in reference, and
nothing else (no shell, filesystem, token, other host, journal, thread or
Project); the port is revoked when the call settles or the plugin stops being
effective. The server's forge router picks the adapter for each call by its
host, with the remote-parsing rule that exactly one offered forge must claim
it, and refuses an undeclared capability or an ineffective plugin before any
forge call, answering with the method's existing `unavailable` value. An
unknown host is never sent to GitHub. The host keeps authority, Plan's refusal
of forge writes, Agents may merge and Agents may comment, the reviewed-head
and required-checks checks, the journal, watches and their wakes, spend and
the rerun cap, and the Project-bound repository; it drops an adapter result
that names another host or repository. When an adapter declares
`viewer-permissions`, the host hides an action the viewer may not take
(merge, approve, push to the head) even though the forge supports it. GitHub
is a host-private bridge over the unchanged `gh` ports: it runs the person's
`gh`, which no plugin may run, holds every capability GitHub has, including the
host-only `labels`, `reactions`, `viewed-files`, `merge.fast-forward`,
`head-push-target` and `issue-closure` that stay out of the public list, is
present only when `gh` validates, and is not gated by the GitHub plugin
switch. This replaces the server-internal forge port as the seam forges plug
into. The interface changes additively only, and a capability value a host
does not know is ignored, so an adapter built for a newer Octant still works
with what this host knows. Stored third-party adapters stay host-prohibited
until an out-of-process worker class exists; only bundled plugins register
adapters. The bundled **GitLab** plugin (`builtin:gitlab`, switchable, in
`apps/server/src/plugins/gitlab/`) is the first registered adapter. It reads
the repository, the viewer and merge requests, and declares
`change-request.create`, `change-request.edit`, `comment`, `thread.resolve`,
`review`, `review.request-changes`, `review.line-comments`,
`review.unapprove`, `reviewers`, `change-request.retarget`, `merge`,
`merge.auto`, `merge.queue`, `watch`, `ci.logs`, `ci.rerun` and
`viewer-permissions`, all through its call's `fetch` alone. The host owns
the watch schedule. The optional `activity` read adds review, job, discussion
and train evidence to `observe`. A missing block cannot prove readiness.
Member reads are scoped to the resolved project. A list can request creation
order and descriptions. The default remains update order without bodies.
For a routine the host binds the numeric account from its own sign-in read
and the resolved GitLab project. The plugin gains no account endpoint.
Any incomplete page, malformed item or different project fails that look.
The host redacts job traces
inside the credential lifetime and verifies the current pipeline and each
planned job before admitting a bodyless retry. Retarget is available only
during stack merge. The shared pull-request actions reach the reviewer,
sharing with a linked computer and the Project ports and stay GitHub-only. A separate
server-private router surface, held only by the host's GitLab authority,
checks every capability a write needs before the sign-in is read and gives
the call a port that admits only that one action's method, path and closed
JSON keys, with values the router fixed. For a merge the port also checks
the project's train setting and, before a rebase, the merge request's head,
source and target projects and rebase state from its own reads. A call
that rebases cannot merge. GitLab's write rules sit beside its
sign-in, as its GraphQL allowlist does, so the port stays forge-neutral
([Pull requests: GitLab actions](pull-requests.md#git-and-pull-requests)). The host, not the plugin, runs `glab` and holds the login, and
the plugin sees only an opaque single-call reference
([Pull requests](pull-requests.md#local-actions) has the sign-in, the scoped
`fetch` and the switch-off rules). Each call has a 60-second deadline, after
which it answers `unavailable` and the port is revoked even if the adapter
ignores its abort. The GitLab review hides merge actions when
`viewer-permissions` reports that this viewer cannot merge. The adapter
reads approval permission separately and reports `pushToHead: false`,
which no control uses.

Preserve the sequence: establish a provider-neutral port and renderer seam
before moving a feature behind them, and keep that work separate from unrelated
fixes. Changing host mode policy is a separate explicit design change, not a
permission supplied by an integration plugin. The Integration kind stays checkout-thread
safe until that policy changes. Plugin disable preserves data and selections,
drains running executables, and removes effective contributions; deleting
credentials requires its own explicit confirmation.

This section owns the current
boundary and approved direction. The connector marketplace hold was lifted on 2026-10-20; connectors are
built as user-added MCP server packages on these seams, as the
[Connectors and user-added MCP servers](connectors.md#connectors-and-user-added-mcp-servers) rules describe.

# Plugin boundaries and extraction

[Architecture](../architecture.md#extensions-and-skills) states the system boundary.

## Plugin boundaries and remaining extraction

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

**Switchable bundled plugins (maintainer decision, 2026-11-07).** GitHub,
thread boards, and Zen are first-party plugins built into Octant that a person
can switch off and on again. Every other surface below stays an integrated core
feature: usage, diagnostics, Navigator, the automations UI, browser and
computer use, agent hierarchy, remote and mobile access, the Apple workbench,
and the marketplace and plugin registry are no longer extraction candidates.

| Surface                                                                                                                                                                                                                                        | Status and boundary to preserve                                                                                                                                                                                                                                                                                                                                           |
| ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| GitHub                                                                                                                                                                                                                                         | Switchable bundled plugin; integration ports and contributed views, no direct host-service wiring                                                                                                                                                                                                                                                                         |
| Thread boards                                                                                                                                                                                                                                  | Switchable bundled plugin; separable projection and UI, Work/Code status policy stays host-owned, and Chat has no board                                                                                                                                                                                                                                                   |
| Zen                                                                                                                                                                                                                                            | Switchable bundled plugin; appearance contributions and their scoped state                                                                                                                                                                                                                                                                                                |
| Linear, Azure Resource Manager reads                                                                                                                                                                                                           | Bundled Integration plugins with no switch; integration ports and contributed views                                                                                                                                                                                                                                                                                       |
| Declarative Code tools                                                                                                                                                                                                                         | Installed package declarations through the public Code-tool port; credential policy, consent and execution stay host-owned                                                                                                                                                                                                                                                |
| Pull request reviewers and guide writers                                                                                                                                                                                                       | Code-only plugin seams (`pull-request-reviewer`, `pull-request-guide-writer`); host owns Plan read-only turns, head-staleness, findings/guides, spend ceilings, and opt-ins                                                                                                                                                                                               |
| Forge adapters                                                                                                                                                                                                                                 | Public `forge-adapter` seam registered through the integration host port; the host routes by forge host and keeps authority, merge rules, the journal, watches and spend; GitHub is a host-private bridge over `gh`                                                                                                                                                       |
| Canvas, preview viewers, backgrounds, theme presets                                                                                                                                                                                            | Core; scoped artifact contracts, registered viewers, and appearance contributions                                                                                                                                                                                                                                                                                         |
| Home widgets                                                                                                                                                                                                                                   | Core page; a plugin adds widgets as data-only `home-widget` components, and the reads, the pieces, every control and each read's availability stay host-owned                                                                                                                                                                                                             |
| Usage, diagnostics, Navigator, automations UI                                                                                                                                                                                                  | Core; underlying authority stays in the host                                                                                                                                                                                                                                                                                                                              |
| Project memory and its agent tool                                                                                                                                                                                                              | Core; the journal, the person's confirmation, and purge stay host-owned                                                                                                                                                                                                                                                                                                   |
| Host media tools (`octant_look`, `octant_narrate`, `octant_transcribe`, `octant_create_image`, `octant_create_video`) and third-party `media-tool` packages                                                                                    | Public media tool port (`@octant/plugin-api/media-tools` and `@octant/plugin-host/media-tools`); third-party packages run in confined out-of-process workers over `MediaToolHostPort`, while path confinement, raw media bytes, credentials/routing, paid service offers, concurrency gates, spend ceilings, outside-content tainting, and live admission stay host-owned |
| Host platform tools (`octant_projects`, `octant_environment`, `octant_theme`, `octant_html`, `octant_submit_output`, `octant_send_to_user`, `octant_playbooks`, `octant_workflows`, `octant_propose_plan`, `organize_threads`, `file_threads`) | Public platform tool port (`@octant/plugin-api/platform-tools` and `@octant/plugin-host/platform-tools`); window/thread authority, persistence, workspace confinement, git clone, secret redaction, confirmation prompts, and journaled delivery stay host-owned                                                                                                          |
| Octant Harness built-in tools (`read`, `edit`, `bash`, `diagnostics`)                                                                                                                                                                          | Core; part of the harness loop's closed catalog, judged by the same authority path                                                                                                                                                                                                                                                                                        |
| Browser/computer use, agent hierarchy, remote/mobile, Apple workbench                                                                                                                                                                          | Core; capability, lifecycle, and security remain app-managed                                                                                                                                                                                                                                                                                                              |
| Marketplace and plugin registry                                                                                                                                                                                                                | Core; they stay in the host because they admit and activate other components                                                                                                                                                                                                                                                                                              |
| Provider drivers                                                                                                                                                                                                                               | Bundled vendor plugins through provider-sdk; generic ACP transport and honest-capability enforcement stay host-owned                                                                                                                                                                                                                                                      |
| Image adapters (OpenAI, Gemini, BFL, Ideogram)                                                                                                                                                                                                 | All four extracted behind the provider-sdk image seam and bundled in-tree; image jobs stay host-owned                                                                                                                                                                                                                                                                     |

**Selected document region (optional platform port).**
[`PlatformToolHostPort.selectedDocument`](../../packages/plugin-api/src/platformTools.ts)
in `@octant/plugin-api/platform-tools` is absent by default. The contract adds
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
Work or Code turn with an explicit selection. Keep it off ports shared with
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

**Public media tool port (built for built-in media tools and installed third-party packages).**
`octant_look`, `octant_narrate`, `octant_transcribe`, `octant_create_image`, and
`octant_create_video` compose through the public, provider-neutral
`MediaToolHostPort` seam in `@octant/plugin-api/media-tools` and the pure
host-side plugin bridge in `@octant/plugin-host/media-tools`.
Installed third-party packages declare one `media-tool` component in
`octant-media-tool.json` (`@octant/plugin-api/media-tool-package`), with empty
raw capabilities (`declaredCapabilities: []`), an explicit allowlist of
`MediaToolHostPort` capabilities (`transcription`, `narration`,
`image-description`, `image-generation`, `video-generation`), 1 to 8 bounded
tool declarations (`inputSchema` plain JSON object, at most 16 KiB), and a
non-executable package-relative `.js`/`.mjs` entry point. No package scripts run
at install, and installation, trust, and enablement stay separate preconditions.
Effective third-party `media-tool` packages are loaded into attended Chat
(outside Side Chat), Work, and Code turns through `registerContributedMediaTools`
with host-assigned tool names (`octant_plugin_<packageId>_<componentId>`), Code
`toolConstraints` enforcement, and live disable/revocation polling that aborts
in-flight calls immediately without deleting stored package data.
Third-party `media-tool` code never runs inside the server process: each
invocation runs in a finite confined out-of-process worker (`mediaToolWorker.mjs`
over `@octant/plugin-api/media-tool-worker`) under macOS Seatbelt or Linux
Bubblewrap + Landlock + process-deny seccomp (no direct network, exec, fork,
host filesystem, or credential handles; Windows stays `host-prohibited`). Every
port call is re-checked against the manifest's declared `portCapabilities` and
live turn authority before invoking the host's `MediaToolHostPort`, so path
confinement, secret guard, raw file/attachment bytes and magic-byte sniffing,
provider credentials and routing, paid service offers, concurrency gates, spend
ceilings, and fail-closed outside-content tainting plus Watcher inspection
(including plugin-generated `isError: true` results, with forged `hostRefused`
rejected at the protocol boundary) remain host-owned in the server adapter.
_Rationale:_ keeping tool schemas, input validation, paging, and result
formatting on a public capability-scoped port lets built-in and third-party
media tools compose over one narrow contract while untrusted code remains
isolated behind OS confinement and host-enforced authority.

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
contrast. A theme written before the strong and faint ink steps (2026-12-04)
names neither, so the reader fills strong from its primary ink and faint from
its muted ink, and it draws as it did rather than being refused. The package
inspector refuses a package whose theme fails, whole,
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

**Home widgets as plugin contributions** (maintainer decisions, 2026-12-04; built). A plugin may offer widgets for Home
as data only: a component of kind `home-widget` whose `homeWidget` field names
a glyph from the host's icons, the sizes the widget can take (Small, Wide,
Large) and the one it starts at, one read from the closed list Octant owns, and
the host-drawn piece that read fills: a `list` of its rows, one to four `figures`, or one `chart`
series. The vocabulary lives in `@octant/contracts/home-widgets`, and
`HOME_WIDGET_READ_SHAPES` there says which pieces, figures, series and sizes
each read can fill. A declaration that asks for anything else, a starting size
outside its own sizes, or a field the schema does not name (markup, text, an
address, an action) is refused at decode, and like a ground the component
declares no capability, entry point, configuration or content reference. The
name in the section's heading is the component's own. Home draws every widget as
a section of its page and gives it the room its content takes, so it no longer
reads the sizes; they stay in the vocabulary, required and checked, so a package
that is already installed still decodes (maintainer decision, 2026-12-23). A widget names a read and never
fetches, so it adds no request, event or polling, and a read's availability
(GitHub off, no desktop app) is decided by the read whichever widget declares
it. A widget that declares `waiting-requests`, `local-servers` or `handovers`
gets the host's own answer, Stop and Continue controls, with its plugin named
in the section's heading and its read stated when the person trusts the plugin.
`@octant/plugin-host/home-widgets` lists the widgets of effective components
only, under a host-assigned id (`plugin:<packageId>:<componentId>`), and the
renderer reads them in the same extension snapshot request as the grounds,
reporting them unread until the host first answers so a placed widget waits
rather than reading as off. Octant's own widgets are one bundled package of
`home-widget` components in `@octant/plugin-host/octant-home-widgets`, decoded
by the same schema and listed by the same rule under bare ids, so neither a
plugin nor Octant can take the other's ids. That package is not a first-party
plugin: the first-party catalog is decoded with the window's start-up code and
its component ids are the switches a person turns. Only Home's page imports
it, so the widgets load with the page that shows them. _Rationale:_ a widget
that drew itself would need plugin code in the renderer; a closed list of reads
keeps Home on the sources Octant already reads, and one schema for Octant's
widgets and a plugin's keeps any first-party privilege visible in the schema
rather than in the page.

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
- **Each feature obeys its switch.** On the host, GitHub's routes, catalogue,
  managed clones, capability reads, activity observer, issue context, read
  tools, and Gist export destination compose through typed integration ports and
  read the switch on every request (and across async awaits), keeping stored
  recent repositories, clone history, and credentials intact when switched off;
  Zen's routes and tool likewise read its switch on every request. Work and Code
  thread board services compose through typed projection ports without direct
  concrete projection coupling. In the renderer, the switch hides the
  GitHub Issues destination, Settings section, and Add Project tab, and
  Home's GitHub widgets say it is off; the Work and Code boards and every way to open them; and Zen's
  window and openers. Pull requests stay a host-owned destination, and the
  board's data and the tools that read it stay available, as the owning
  sections describe.

A direct-endpoint provider driver supplies a transport through the provider-sdk
harness endpoint port; the harness loop, endpoint registry, lead fallback,
retries, and context-window memory stay host-owned
([Native harness](native-harness.md#native-harness)). Admitting outside (non-bundled) drivers in
that harness-endpoint shape is a design accepted on 2026-10-26, in
[Outside provider drivers](outside-provider-drivers.md). Their identity,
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
port as a bundled plugin. Its issue page reaches one host seam beyond its reads:
**Start a thread** hands the issue to a New thread draft through the same
draft-start callback the GitHub Issues destination uses, and nothing more.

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

**Forge adapters** (seam built; GitHub routed through it; GitLab bundled, reading repositories, lists and single merge requests, and writing merge-request actions). A forge plugin
answers for change requests (pull requests, merge requests) on one forge
through `@octant/plugin-api/forge`: four reads every adapter has (repository,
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
hub sharing and the Project ports and stay GitHub-only. A separate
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
permission supplied by an integration plugin. The Integration kind stays Code-mode
safe until that policy changes. Plugin disable preserves data and selections,
drains running executables, and removes effective contributions; deleting
credentials requires its own explicit confirmation.

This section owns the current
boundary and approved direction. The connector marketplace hold was lifted on 2026-10-20; connectors are
built as user-added MCP server packages on these seams, as the
[Connectors and user-added MCP servers](connectors.md#connectors-and-user-added-mcp-servers) rules describe.

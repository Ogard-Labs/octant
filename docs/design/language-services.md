# Language services and debugging companion

This topic specification owns how a Code thread's editor gets language
services (diagnostics, definitions, references and capability-aware editing intelligence) and,
in later slices, a debugger, from separately launched processes that run under
Code Project and thread authority. Architecture owns the boundaries it builds
on: [process topology](../architecture.md#process-topology), the
[sandbox and approvals](approvals.md#approval-policies), and the
[extension activation ladder](extensions.md#extensions-and-skills-1). The
start gates this design answers are the companion process model (separately
launched, not an in-process Monaco expansion), how language-server and debug
children sit under Code Project and thread authority, whether language tooling
uses the existing plugin ladder or a distinct host, and that language services
and debugger actions cannot escalate mode, Project, or thread authority or go
around sandbox and approval policy.

**Scope and delivery state.** The maintainer authorized this scope on
2026-10-26 and brought it into the first preview on 2026-11-06. The maintainer
accepted the language-services design and its [decisions](#maintainer-decisions)
on 2026-10-26, the [Debugger addendum](debugger.md) on 2026-10-27, and
child-process debugging (`debugpyAttach`, decision DB9) on 2026-10-28. Language
services (seam and policy, companion and bundled TypeScript server, Monaco
editor wiring, packaged binary, user-added `static` and `repo-tooling` servers,
and the read-only `octant_code` agent tool) and the debugger (seam, session
host, Run and debug panel, child processes, and `octant_debug`) are built;
signed Apple Silicon packaging smoke, real-provider Plan smoke for
`octant_code`, and macOS Seatbelt debugger smoke remain maintainer gates.
Monaco editing and the explicit external-editor handoff stay the primary Code
editing paths.

The editor also offers explicit checkout references when its current initialized
server reports support. References are a read-only snapshot; explicit rename and
command-free quick fixes prepare bounded, reviewed text edits through the same
acknowledged document boundary. Applying uses the existing file-save authority. Installed-server and native confinement acceptance is separate
from controlled protocol and editor verification.

## Outcome

A person editing a TypeScript or JavaScript file in a Code thread sees the
Project's real type errors in the editor and can jump to a definition in
another file of the same checkout. The analysis runs in a confined child
process the host launches for that checkout. It cannot write, run other
programs, or reach the network, and it acts only for callers that already hold
that thread. Later slices add other languages, servers that must run the
repository's own tooling, an agent-facing read tool, and a debugger, each
behind its own approval and confinement rules.

## What exists today

- **Editor.** `apps/web/src/checkout/MonacoEditorPane.tsx` and
  `MonacoEditorAdapter.tsx` mount Monaco on `octant-code:` model URIs
  (`monacoRuntime.ts` refuses any other scheme). The pane loads content through
  the Code client (`content`, `save`), keeps drafts in the thread draft store,
  and is read-only in Plan. Monaco's own language workers
  (`monacoEnvironment.ts`: TypeScript, JSON, CSS, HTML) run in the renderer on
  the models open there. They do not read the checkout, its `tsconfig`, or its
  dependencies, so they cannot report Project type errors or resolve a
  definition in an unopened file.
- **External editor.** `apps/server/src/codeExternalEditorRoutes.ts` hands one
  file to the person's editor after `isCodeExternalEditorTargetCurrent` checks
  the thread, checkout and file reference. Opening an external editor on the
  host is intentionally local-host only (`code.open-external-editor` in
  `packages/domain/src/remoteAccessPolicy.ts`; maintainer decision,
  2026-12-11).
- **Confined children.** Terminals (`apps/server/src/checkout/terminalProcessPort.ts`),
  repository tests (`repositoryTestProcessPort.ts`), Git, and provider version
  reads launch through `ProcessConfinementPort`
  (`apps/server/src/process/seatbeltProfile.ts`). That is Seatbelt on macOS and
  Bubblewrap on Linux. Other platforms are refused. Terminals refuse Plan.
  Durable process receipts (`process/nodeOwnedProcessReceipt.ts`) let a
  restarted host reap orphans.
- **Executable extensions.** `apps/server/src/extensions/extensionSupervisor.ts`
  supervises reviewed executable components: ready handshake, bounded output,
  crash budget (two restarts a minute), receipts, drain-then-stop. Component
  kinds live in `packages/contracts/src/extensions.ts`
  (`ExtensionComponentKind`). Slice 1 added the `language-server` kind and
  sub-slice 8a the `debug-adapter` kind.
- **Debugger seam (8a).** `packages/contracts/src/extensions.ts` keeps the
  `debug-adapter` declaration schema (for custom adapters and lossless replay);
  `packages/contracts/src/codeToolchain.ts` holds `CodeToolchainSettings` and
  `CodeToolchainInventory`; `packages/contracts/src/codeDebug.ts` holds the
  configuration, proposal, and start refusal schemas; and
  `packages/domain/src/debugSessionStartPolicy.ts` and
  `debugLaunchFileImport.ts` decide a start and map a launch file. The rules
  are under [Debugger seam rules](debugger.md#debugger-seam-rules).
- **Debugger session host (8b).** `apps/server/src/checkout/codeToolchainRegistry.ts`
  detects built-in host PATH presets (Python `debugpy`, Node.js `js-debug`, Go
  `dlv`, LLDB `lldb-dap`) and resolves host-owner custom debug adapters from
  `CheckoutSettings.codeToolchains` (configured in **Settings › Editor & terminal**
  from a local window only), hashing each binary with SHA-256 on every start so
  any binary change invalidates prior confirmations; `debugConfigurationApprovals.ts`
  journals confirmations; `debugAdapterProcess.ts` launches the capsule with
  its receipt and `debugSessionEgress.ts` its proxy; `debugAdapterConnection.ts`
  holds the protocol; `debugSessionResults.ts` turns answers into contracts;
  `debugSessionRecords.ts` journals each session's start and end; and
  `codeDebugService.ts` authorizes every request and ends sessions (including
  immediately on `checkout-settings` changes). The local-only routes are
  `POST /api/code/debug/configurations`, `/approvals`, `/start`, `/attach`,
  `/session`, and read-only `GET /api/code/toolchains`. The rules are under
  [Debugger session rules](debugger.md#debugger-session-rules).
- **Agent debug tool.** `packages/contracts/src/codeDebug.ts` holds the
  `octant_debug` definition, its argument schemas, and its bounds;
  `packages/contracts/src/toolCatalog.ts` the `code-debug` and
  `code-debug-evaluate` entries; and
  `apps/server/src/checkout/codeDebugAgentTools.ts` the tool, contributed to a
  Code turn as the language tool is. The rules are under
  [Agent debug tool rules](debugger.md#agent-debug-tool-rules).
- **Language seam & host toolchains.** `packages/contracts/src/codeToolchain.ts`
  and `apps/server/src/checkout/codeToolchainRegistry.ts` detect built-in host PATH
  language-server presets (`pyright-langserver`, `rust-analyzer`, `gopls`,
  `sourcekit-lsp`) without auto-installing anything and resolve host-owner
  custom language servers configured in **Settings › Editor & terminal**
  (mutating `CheckoutSettings.codeToolchains` requires a local window on the host).
  The known servers that were not found on the host's `PATH` are named together
  in one **Not found** row there, with **Check again**, which looks there once
  more and starts nothing. One installed outside that `PATH` is not found, so the
  row points to the custom entry, which takes its full path.
  Legacy stored `language-server` extension packages (`octant-language-server.json`)
  are retired: historical journal records decode losslessly and resolve as
  `host-prohibited`. `packages/domain/src/languageServerLaunchPolicy.ts`
  decides a launch; `packages/contracts/src/codeLanguage.ts` holds the read,
  document, and refusal contracts; and `code.language.read` is remote-approvable
  in `remoteAccessPolicy.ts`.
- **Companion (slice 2).** `apps/server/src/checkout/codeLanguageService.ts`
  authorizes each request and runs one server per checkout and component;
  `languageServerProcess.ts` launches it confined and keeps its receipt;
  `languageServerConnection.ts` holds the protocol; and
  `languageServerResults.ts` turns answers into Octant contracts.
  `packages/plugin-host/src/bundledLanguageServers.ts` declares the bundled
  TypeScript server, and `wiring/checkoutTooling.ts` resolves its binary from the
  pinned `typescript` package. `POST /api/code/language/documents` and
  `POST /api/code/language/read` serve them.
- **Editor wiring (slice 3).** The Code client's `syncLanguageDocument` and
  `readLanguage` call those routes. `apps/web/src/checkout/useCodeLanguageServices.ts`
  keeps the editor's file open and reads its diagnostics,
  `codeLanguageEditor.ts` turns Octant contracts into Monaco's shapes and the
  editor's states, `monacoRuntime.ts` shows the markers and answers
  definitions, and `CheckoutSettingsView.tsx` holds the Settings › Editor & terminal switch
  (`bundledLanguageServer` in the Code settings).
- **User-added servers (slice 5).** `apps/server/src/wiring/checkoutTooling.ts`
  supplies the language service with the bundled servers and the host toolchains
  available to the checkout. The thread's current access determines which
  operations it can run.
- **Repository tooling (slice 6).** `apps/server/src/checkout/languageServerApprovals.ts`
  journals a local window's approval of a `repo-tooling` server for a
  checkout or Project, `POST /api/code/language/approvals` records it,
  `languageServerEgress.ts` gives each start its own `proxied` egress proxy
  under the Project's rules, and the editor offers **Allow in this checkout**
  and **Allow in this Project** when the host answers `approval-required`.
- **Agent read tool (slice 7).** `apps/server/src/checkout/codeLanguageAgentTools.ts`
  offers `octant_code` to a checkout turn whose provider carries Octant's tools
  when `CodeLanguageService.servesAgentsIn` finds a server an agent may start
  for a file of the checkout (`codeLanguageCoverage.ts` bounds the scan), and
  `CodeLanguageService.readForAgent` answers each operation for the saved file
  through the same checks and per-request launch decision as an editor's read,
  as a start the person at the machine did not make.
- **Network levels.** `apps/server/src/process/threadEgressPolicy.ts` resolves
  `none`, `provider-endpoints-only`, and `unrestricted`. The
  [harness tool egress rules](network-egress.md#harness-tool-egress-rules)
  materialize `proxied` for commands.
- **Packaging (slice 4).** `scripts/package-desktop.ts` stages the target's
  native package beside the server's runtime packages, `sign-desktop.ts`
  signs its binary, `package-headless.ts` vendors it into the headless
  artifact, and `scripts/smoke-packaged-language-services.ts` serves the
  editor's scenario from a package outside any checkout.
- **A server already present.** The repository's pinned `typescript` 7.1.2
  dependency ships a native binary per platform
  (`@typescript/typescript-<platform>-<arch>`, about 24 MB) that speaks the
  Language Server Protocol over stdio (`tsc --lsp --stdio`). On 2026-10-26 a
  scratch smoke on Linux x64 ran it under `bwrap --unshare-all` (no network) on
  a read-only bind of a two-file project with no writable root but a private
  tmpfs. `textDocument/definition` resolved across files and a pulled
  `textDocument/diagnostic` returned the expected type error. Its only
  server-to-client request was `client/registerCapability` for
  configuration. The seccomp no-fork filter and Seatbelt were not tried.

## Design

### Process model

- **A companion is a confined child of the server.** The server, not the
  renderer, the Electron main process, or a separate broker, launches each
  language server through `ProcessConfinementPort`. Authority already lives in
  the server, a headless host has no desktop process, and confinement is per
  launch, so an intermediate host process would add a hop without adding a
  boundary. Monaco only talks to the server through the Code client.
- **One server per checkout, component, and launch class.** Threads on the
  same checkout share it, and every request is authorized on its own. No server
  ever spans two checkouts, so one repository's server never reads another's
  files or cache.
- **Lazy start, bounded life.** A server starts when an authorized caller asks
  for a language read on a file whose language an enabled component declares.
  It never starts at host start or because a repository file asks. It stops
  after ten minutes without an open document, at once when its checkout becomes
  unavailable or the last active thread on it is archived or completed, with
  drain-then-stop when its component is disabled, and at host shutdown. The
  supervisor's crash budget applies. After the budget the server reports
  `crashed` until the person retries from the editor.
- **Protocol stays at the adapter.** The Language Server Protocol wire is
  JSON-RPC on stdio. Frames are capped at 4 MiB, a frame over the cap stops the
  child, and each request has a 10-second deadline that returns `timed-out`.
  The renderer never sees protocol payloads. It sees Octant contracts: a
  diagnostic is a checkout-relative path, a range, a severity, a bounded message
  and a source label, and a definition is a checkout-relative location or an
  `outside-checkout` result (below). Later servers and protocol versions change
  only the adapter.
- **What Octant sends.** Slice 2's allow-list: `initialize`, `initialized`,
  `shutdown`, `exit`, `textDocument/didOpen`, `didChange`, `didClose`, pulled
  `textDocument/diagnostic` (a pushed `publishDiagnostics` is also accepted),
  `textDocument/definition`, `textDocument/references`, `workspace/didChangeWatchedFiles` fed from
  `codeFileWatchService`, and `$/cancelRequest`. Each later request type is
  added on purpose with its own contract.
- **What a server may ask.** `client/registerCapability` is accepted only for
  methods on the allow-list. Exact matching `client/unregisterCapability` removes
  known registrations; both operations are bounded to 256 registrations. `workspace/configuration` gets Octant's fixed
  values. `window/workDoneProgress/create` is accepted. Every other request,
  including `workspace/applyEdit`, `window/showDocument`, and
  `workspace/executeCommand`, gets a method-not-found error and has no effect.
  `window/logMessage` goes to a bounded in-memory log shown under Diagnostics;
  `telemetry/event` is dropped.

### Launch classes

The component declares a class and confinement enforces it. A server that
declares the narrow class and needs more fails; it does not get more.

| Class          | Reads                                                        | Writes                             | Runs other programs                                                                    | Network                                                  | Code postures                                                | Approval                                                     |
| -------------- | ------------------------------------------------------------ | ---------------------------------- | -------------------------------------------------------------------------------------- | -------------------------------------------------------- | ------------------------------------------------------------ | ------------------------------------------------------------ |
| `static`       | Checkout (read-only), the component's own install, its cache | Its private cache only             | No: exec only its own binary; Linux loads the no-fork seccomp filter Plan already uses | `none`                                                   | All, Plan included                                           | None (see below)                                             |
| `repo-tooling` | Checkout, toolchain roots it declares, its cache             | Checkout and cache, after approval | Yes, confined as a terminal is                                                         | `proxied` under the Project's egress rules (decision D6) | Approval-gated, auto-accept-edits, Full access; Plan refuses | Shell-command category, per checkout and component (slice 6) |

A `static` server needs no approval because it falls in no approval category.
It writes nothing in the checkout, runs nothing from it, reaches no network,
and reads only what the thread can already read. The person's act is opening a
file in an editor with an enabled component. That is also why it may serve a
Plan thread, whose read-only rule it cannot breach.

### Seam and launch decision

Slice 1 settled these details. Where the design left a choice open, the more
restrictive one was taken.

- **Declaration.** A `language-server` component carries
  `languageServer: { languages, launchClass }`, present exactly when the kind
  is `language-server`. `languages` holds 1 to 32 Language Server Protocol
  identifiers (`^[a-z][a-z0-9-]{0,63}$`), which normalization sorts and
  de-duplicates. The kind is executable, so it needs an entry point. An
  unknown class, an unknown field, or an unknown kind is refused when the
  manifest is decoded. The class decides confinement, so a class the host does
  not know is never mapped to a nearby one.
- **Updates.** An update that moves a component to `repo-tooling` counts as a
  capability expansion even when its kind and declared capabilities are
  unchanged. The package is quarantined and its trust and switches are
  cleared, as for any other expansion. Reason: the class alone lets the
  server write the checkout, run tooling, and reach the network. Adding or
  removing languages, or moving to `static`, is not an expansion.
- **Launch decision.** `decideLanguageServerLaunch` takes the class, the
  thread's posture, the host platform, who caused the start (local window or
  paired device), and whether the shell-command approval for this checkout and
  component is on record. It returns a launch shape or the first refusal in
  this order: `unsupported-platform` (neither macOS nor Linux, nor Windows
  for a thread outside Strict),
  `plan-read-only`, `local-host-required`, `approval-required`. The last three
  apply only to `repo-tooling`. A `static` server may start when a paired
  device's authorized read asks for one, because starting it grants nothing
  beyond that read. A device the host's own person paired starts and approves `repo-tooling` as a local window does (D4), and at Full access a `repo-tooling` start needs no
  approval, read from the level the turn runs at and never only the thread's
  stored level (maintainer decision, 2026-11-12; [the Full access
  rule](approvals.md#guardrail-levels-and-strict)). Built: a device the host's own person paired starts and approves one, and at Full access a start needs no approval (read from the window's session grant clamped to any active turn posture); there is no remote action for it, so every other device session is refused (`local-host-required`) even with an approval on record.
- **Read contracts** (`@octant/contracts/code-language`). A read names a thread,
  checkout, and file reference, never a path. Diagnostics and definitions use
  zero-based lines and UTF-16 character offsets. A result is diagnostics (at
  most 1,000, with a `truncated` flag; messages at most 2,048 characters;
  source labels at most 64 and holding no path separator), definition
  targets (at most 64), `unavailable`
  (`starting`, `crashed`, `timed-out`: states to wait out or retry), or
  `refused` with one reason. The refusal reasons are `thread-inactive`,
  `checkout-unavailable`, `checkout-mismatch`, `file-outside-thread`,
  `path-outside-checkout`, `no-reach`, `turned-off` (the Settings switch,
  D2), `no-language-server`, `confinement-unavailable`, and the four launch
  refusals unchanged. An installed component that is not effective reads as
  `no-language-server`, so a read never shows which disabled or unreviewed
  components exist.
- **Host paths in message text.** Structured paths are checkout-relative by
  schema, but a diagnostic message is the server's free text and can name a
  host path, such as a `tsconfig` it could not read outside the checkout. The
  adapter rewrites every absolute path or `file:` URI in a message: one inside
  the checkout becomes checkout-relative, and any other becomes
  `<outside checkout>`. The schema cannot enforce this, so slice 2 tests it.
  A quoted span that starts like a path is rewritten whole, spaces included,
  because the TypeScript server quotes the paths it names. An unquoted path
  with a space in it is cut at the space, and the words after it stay.
- **Read before start.** Every authority check of a read, `no-reach`
  included, runs before the launch decision is consulted. A refused read never
  starts a server, so a paired device can start a `static` server only for a
  thread it already reaches (D4).

### Companion rules

Slice 2 settled these details, taking the more restrictive option where the
design left a choice open.

- **Open documents.** The editor opens a document with
  `POST /api/code/language/documents` (`open`), naming a checkout-relative path
  and its current text. The host confines the path, derives the file reference
  the editor's other Code surfaces use, and sends `didOpen`. `change` and
  `close` name that reference. A read names only the reference, and a
  reference this thread has not opened on this checkout is refused as
  `file-outside-thread`. Reason: a read must never name a path, and the host
  cannot turn a file reference back into one. Two threads on one checkout
  share one server document; it closes when the last of them closes it. A
  document whose text would not fit a 4 MiB frame is answered `too-large` and
  not sent.
- **Which language a file is.** Octant's own table maps file extensions to
  languages (`.ts`, `.mts`, `.cts`, `.tsx`, `.js`, `.mjs`, `.cjs`, `.jsx`).
  Repository configuration never changes it, so it never picks a server.
- **Refusal order.** `no-reach` comes first, and a thread that does not exist
  reads the same, so a refusal never says which threads a host has. Then
  `thread-inactive` (archived, waiting, interrupted, or completed: only an
  active thread may read, as only it may save), `checkout-mismatch`,
  `checkout-unavailable`. A change or read then needs a document this thread
  opened (`file-outside-thread`). The path is contained again on every open
  and read, symlinks resolved, and must be a regular file
  (`path-outside-checkout`). Then `no-language-server`, the launch refusals,
  and last `confinement-unavailable`. Nothing is launched until all of them
  pass.
- **Repository tooling.** The launch decision is asked with the approval the
  store holds for this checkout and component; slice 6's rules are under
  [Repository tooling](#repository-tooling). A launch class this host cannot
  confine is refused as `confinement-unavailable`, never run as `static`.
- **Registrations.** A server's `client/registerCapability` is accepted only
  when every method in it is one Octant sends; otherwise the whole request is
  refused. TypeScript's request for configuration-change notices is refused
  this way and the server carries on. `workspace/didChangeWatchedFiles` is
  sent only after the server registered for it, with each changed path from
  the checkout's file watch.
- **Answers that are not results.** A request the server answers with an error
  is reported as `timed-out`, as one it did not answer in time is: no result
  arrived, and retrying is the remedy. A connection that ends mid-request reads
  as `crashed`. A server that does not offer pulled diagnostics is read from
  what it last pushed, and reads as `starting` until it pushes something.
- **Crash budget and retry.** Two restarts a minute, as the extension
  supervisor allows. A restart reopens every document still held. Past the
  budget the server stays `crashed` for reads until the editor opens a
  document again, which is the retry. A frame over the cap or one that is not
  a frame counts as a crash.
- **Idle.** A document no request has touched for ten minutes is closed, so a
  window that vanished without closing its documents cannot keep a server
  alive. A server with no open document stops ten minutes after it was last
  used.
- **Lifecycle stops.** Each committed `thread.checkout` or `code-checkout` event
  runs the stop check at once, and a timed check runs every minute. A server
  stops when its checkout is unavailable, when no active thread is left on its
  checkout, or when its component is no longer effective (drained with
  `shutdown` and `exit` first). Host shutdown stops every server.
- **Launch.** The checkout is the read-only bound root, the component's install
  is a read root, and its cache is the only write root; the cache parent is
  denied so no server reads a sibling's cache. The temporary directory inside
  the cache is made anew at every start, because the server may write there
  and confinement grants a launch root's resolved target: a link it left
  would otherwise grant the next run whatever folder the link names. Network
  is `none`. On macOS Seatbelt lets the server exec only its own binary. On
  Linux the filter refuses fork, clone, and `execveat`, and the host's program
  folders are hidden. Bubblewrap applies the filter before it starts the
  server, so it cannot refuse `execve`, and the server could replace itself
  with another file it can see. That file runs with the same confinement:
  no fork, no network, and writes only to the cache. Seatbelt also
  gets the broad system read every other confined launch uses, because a
  binary cannot start without the system libraries, while the home folder and
  the private system paths stay denied. The environment holds only `HOME` and
  `TMPDIR` (the cache) and a minimal `PATH`.
- **Cache bound.** A cache past 512 MB is cleared before the server's next
  start. A cache holds nothing a server cannot rebuild, so clearing all of it
  is the simplest eviction that keeps the bound.
- **Receipts.** Each server's process group is recorded before the server is
  used, under its own supervisor name. A server whose receipt cannot be
  written does not run. The host reaps last run's servers at startup, before
  it starts any.
- **Remote.** `POST /api/code/language/documents` and
  `POST /api/code/language/read` are both `code.language.read`: syncing the
  editor's text feeds a read and writes nothing. A paired device with Code
  reach may start a `static` server through them.
- **Diagnostics and cache cleanup.** Each connection keeps a bounded, redacted
  in-memory ring buffer of `window/logMessage` entries (up to 200 entries,
  single-line and bounded in length, with checkout/install paths and secrets
  stripped) surfaced in support bundles, and records lifecycle counts (running,
  starts, crashes, and closed refusal reasons) for Diagnostics v4 evidence
  packets and support bundles. Private per-server cache directories are indexed
  in a host-only `cache-index.json` (`0600`) and deleted when their checkout is
  removed, reclaimed, or purged, or when their language-server package is
  uninstalled.

### Editor intelligence

The existing acknowledged-document read seam also serves completion, hover,
signature help, document symbols and current-document formatting. Each request
names the exact document version and revision and consumes an already ready
connection; it never starts, retargets or upgrades a server. The same deadline,
physical root, holder, Project binding, component activation, caller and launch
checks used by explicit references run before publication. Initialized server
capabilities decide which features are offered; older hosts without the
capability list provide no project intelligence. The read-only agent tool does
not gain these editor features.

Only bounded application shapes cross the seam: at most 256 items, 512-character
labels, 16,384-character insertions and 8,192-character detail, validated ranges,
and bounded signature parameters. Server commands, resource operations,
completion imports/additional edits and snippets requiring resolution are not
accepted. Hover documentation is displayed as untrusted escaped text. Symbols
are flattened to a bounded outline; completion and symbol kinds retain their
protocol meaning. Signature help retains the active signature and parameter.

Formatting takes the editor's indentation options and returns only edits to
that current document. The renderer rejects an incomplete, malformed,
out-of-bounds or overlapping edit set in full, and drops any answer for a
changed model, document session or cancelled request. Applying formatting edits
a draft; the ordinary save route owns disk changes. Format on save is opt-in and
uses the same path for the Save button and keyboard shortcut. Monaco's own
single-file services remain available where the host supplies no project
service. This adds no extension host, server command execution, or agent write
operation.

### Reviewed rename and quick fixes

The editor offers **Preview rename** and **Find quick fixes** at the current
cursor. A request checks the actual initialized capability, confirms the current
text in memory and names its version and revision. It uses the references read's
current caller, connection, component, root and deadline checks; it never starts
a server. Missing support stays explicit and offers the configured external
editor. Older hosts without these capability fields report unknown.

Only text changes to existing files within the exact current root are accepted.
The adapter refuses resource operations, commands, annotated edits, symlink
aliases, overlapping/invalid ranges and mismatched versioned documents. A
quick fix requiring a command or resolve is not offered. Each candidate is
bounded to 16 files, 256 edits per file and 256 KiB per file; the complete
response is bounded to 1 Mi UTF-16 units of before/after text. An open document
that differs from its saved bytes refuses the preview instead of replacing a
draft. Targets retain the ordinary checkout-relative or extra-folder identity.

Each candidate shows every affected file with expandable before/after text.
Source changes invalidate the preview. Plan can prepare changes but cannot
apply them. Application requires the workspace's draft store and checks every
affected draft before writing, and again before each file. Each write uses the
ordinary authoritative file-save command with the preview's digest and physical
identity, so changed bytes, revoked authority and a replaced checkout refuse
it. The operation stops at the first failure and reports how many files were
saved. This is deliberately a sequence of existing atomic per-file saves, not
a multi-file transaction: earlier successful files remain and are never rolled
back over concurrent work. An uncertain response never retries automatically.
No edit is applied through a language-server command or workspace/applyEdit.
Before asking the server, the host takes a bounded confined source listing and
retains file metadata revisions (reading no file content, under existing depth
and entry bounds); any returned target absent from that snapshot, replaced, or
changed while the request was in flight is refused so the preview never treats
post-response bytes as the original baseline. Quick-fix context uses current
pull diagnostics when the server advertises that path, otherwise its current
pushed diagnostics.

### Explicit checkout references

- The person invokes **Find references in checkout** at the current cursor, from
  the editor toolbar, context menu, or **⌘/Ctrl+Alt+F12**. Monaco's own single-file
  references shortcut stays unchanged. No passive polling discovers support.
- A `capabilities` read reports references as `supported`, `unsupported`, or
  `unknown` from the actual initialized connection and matching dynamic
  registrations. Missing or false declarations are unsupported; unrecognized
  selector patterns remain unknown. Rename and quick-fix support are reported
  separately from their initialized capabilities. These reads require an already-ready exact connection,
  document, component, and physical root; they never start or retarget a server.
  Existing document open/sync and diagnostics/definition behavior is unchanged.
- Before a query the renderer syncs the current draft in memory, without saving.
  That foreground change carries the last acknowledged `expectedRevision`. It
  requires the exact ready document/connection/component/root and the host's
  current original request proof, checked again after awaits before `didChange`;
  missing or retired proof refuses. A mismatch returns `stale` without starting,
  retargeting or changing a document. Ordinary open/change syncing is unchanged.
  A successful sync may acknowledge a numeric `documentVersion` and ephemeral
  `documentRevision`, bound to that connection and document instance. References
  name both, and a close/reopen, replacement connection, or intervening edit
  invalidates the old acknowledgement even if the numeric version is reused.
  An older host with no acknowledgement cannot confirm a references query.
  Closing a query does not undo a foreground memory sync already admitted by
  the host. A usable late acknowledgement advances only the exact original
  client/file/session/text and prior revision; it never publishes cancelled
  references or replaces a newer acknowledgement. If the reply is genuinely
  lost or stale, Find/Recheck refuses rather than looping with an obsolete
  revision. **Reload language document** explicitly invokes the existing
  person-controlled open/retry path under current root, launch approval and
  authority; Find/Recheck never invokes that path implicitly.
- The adapter accepts Locations only, with at most 1,000 candidate locations and
  64 distinct inside-root files. It removes exact duplicates and marks omitted
  work `truncated`. Paths and ranges reuse definition containment and outside
  labels; an outside location never exposes its host path or opens a file.
  Extra-folder targets stay within the current authorized folder and use the
  existing file-open representation. No workspace edits or commands are accepted.
- Thread, Project, checkout, physical root, current component, posture, document,
  connection and capability are checked across awaited boundaries and before
  publication. A local route revalidates the original window capability after
  reading the body and after the service answer; paired reads retain existing
  remote scope and transport cancellation. No new remote rights. An agent
  reaches references only through `octant_code`'s `references` operation, for
  the saved file ([Agent read rules](#agent-read-rules)).
- The renderer allows 15 seconds total and checks absolute elapsed time after
  every awaited boundary, aborts optional transport, and ignores late or
  superseded results. The companion's existing 10-second request bound remains.
  A query never automatically retries or starts a language server. Unsupported,
  unknown, stale, unavailable, or timed-out answers offer explicit recheck and
  the existing external-editor handoff where available.
- The bounded, scrollable list names its checkout and labels locations as a
  snapshot. Selection uses existing file-open/reveal; it neither saves nor
  applies changes. Source text, file, thread, checkout or client replacement
  hides the old list. Recheck removes old locations while waiting, and Escape
  closes the list and returns focus to its trigger.

### Editor rules

Slice 3 settled these details, taking the more restrictive option where the
design left a choice open.

- **The switch.** Settings › Editor & terminal › Language services is the bundled
  component's own desired switch on the activation ladder, not a second gate.
  It is stored as `bundledLanguageServer` in the Code settings, so changing it
  is the existing journaled `checkout.settings-updated@1` event; there is no new
  event. A store without the value reads as on (D2). Off, the component
  contributes nothing, the host drains its running servers at once (the
  settings event runs the stop check), and a file only it would read is
  refused `turned-off`. A file no component declares stays
  `no-language-server`, so the refusal names only the switch the person
  holds. A window's update carries the switch only when it changes it; the
  host keeps the stored value otherwise. A switch or pick in Settings › Editor & terminal
  that is not saved—whether the host refuses it, refuses it as stale after
  another change, or the window holds it back for an unfinished editor
  path—returns to what the host holds while typed text stays.
- **Diagnostics.** Markers show only diagnostics for the editor's own file.
  While the server serves a file its markers are the only ones on that model:
  Monaco's worker reads one file without the Project, and its errors (an
  import it cannot resolve) would contradict the server's. The worker's
  markers are cleared each time it sets them; once the server stops serving
  the file they come back with the worker's next check, on the next edit,
  since Monaco offers no way to ask it for one model. A read-only editor draws them too: Monaco's default
  hid every diagnostic in Plan.
- **Definitions.** Monaco merges every provider's definitions, and the worker's
  answer for an imported name (the import's own binding) turned each jump into
  a two-entry peek beside the server's location. The worker's definition
  provider is therefore turned off before any model exists, and Octant's
  provider answers: from the server while it serves the file, and from the
  worker, within that file only, while it does not. The worker's jumps into
  its bundled library files are not offered.
- **Opening a definition elsewhere.** A target in another checkout file opens
  through the ordinary file-open path as a Code file tab, which then reveals
  the target. The renderer holds that place for 30 seconds; a later, unrelated
  open of the file does not jump. Monaco only ever sees a placeholder link for
  the target, never a model with its text. A target outside the checkout opens
  nothing and shows a notice naming only its label.
- **Syncing drafts.** The editor sends the whole text 300 ms after typing
  stops, then reads diagnostics again; text typed while the file was opening
  is sent once the open settles. It reads diagnostics again when focus comes
  back to the pane from elsewhere, since another file's edits may have
  changed them. Closing the editor closes the document.
- **States.** `starting` shows only when the first answer takes over 400 ms; a
  server still `starting` is asked again each second, and after 30 tries is
  shown as not answering. `crashed` and `timed-out` offer Retry, which closes
  and reopens the document, the retry the companion already honours. Because
  opening resets the crash budget, an edit never reopens a document on its
  own; only a `too-large` file is opened again when its text changes. A
  document the host no longer holds (after a restart or the idle close) is
  reopened once on its own before it is reported. Any other refusal stands:
  the editor sends no more text until a retry, and focus coming back to an
  editor whose services are off reopens it, so turning the switch back on
  needs no reload. A file no server reads shows nothing, and every state
  leaves editing and saving untouched.

### User-added servers

Slice 5 settled these details, taking the more restrictive option where the
design left a choice open.

- **Package.** A person adds a server as a folder with
  `octant-language-server.json` at its root, imported from Settings › Skills &
  Extensions with the native folder picker, so the folder's path
  stays with the desktop and the server. The document is
  `{ manifest }`, an ordinary package manifest without the facts only the host
  states: an author who writes `extensionId`, `packageId`, `digest`, `source`,
  or `provenance.reviewed` is refused, not overwritten. The host derives the
  identity from the folder and the slug, so a folder can never take the
  bundled server's identity or another package's, and records it unreviewed.
  A folder that also holds `octant-debug-adapter.json` is ambiguous and
  refused. Only local folders can supply a language server.
- **What a package may hold.** Exactly one `language-server` component, Code
  only, for no provider family, with no contributions, whose entry point is a
  file in the package. A `static` server declares at most the `filesystem`
  capability; a `repo-tooling` server at most `filesystem`, `shell`, and
  `network` (slice 6), because those are what its class grants. The binary is
  the package's only executable file; another is refused, because a `static`
  server may run its own binary and nothing else, and a `repo-tooling` server
  runs the repository's tooling, not programs its package brings. The slug
  and `builtin:` entry points of the bundled server are refused. The class is
  never narrowed to `static` for the author. The package store's bounds apply
  (16 MiB per file, 64 MiB per package).
- **Launch.** The server starts with no arguments: the schema has no field for
  them, so nothing but the binary decides how it runs. It is confined exactly
  as the bundled server is, with its stored package version as the read-only
  install root.
- **Review.** The inspection preview names the binary by its path in the
  package, the binary file's own SHA-256 digest (beside the package digest,
  so it can be checked against the author's release), the languages, the
  class, and, for `static`, that the server reads the checkout, keeps a
  private cache, and cannot write, run other programs, or reach the network.
  For `repo-tooling` it says that the server runs the repository's own
  tools, starts only after the person allows it for a checkout or a Project,
  can then write that checkout, run programs, and reach the hosts the
  Project's network rules allow, and never runs in Plan or for a paired
  device. Confirm install stores it untrusted with its switches off. At narrow
  widths (390 px), review labels keep their column, the component kind wraps
  under the name, and only a package's own launch request or skill instructions
  scroll so the grant sentence stays in view.
- **Effective.** The companion offers an installed server only while the
  ladder makes it effective in Code: installed, not quarantined, trusted, the
  plugin and component switched on, compatible with this host's platform and
  app version. Withdrawing any of them commits an extension event, which runs
  the stop check at once and stops a running server. Project and thread
  policy is the read's own authority check, so it is not asked twice.
- **Verified at every start.** The binary's path is resolved from the stored
  version only after the whole version verifies against its digest. A binary
  changed after review does not run; the start counts against the crash
  budget and reads as `crashed`, and the next host start quarantines the
  version.
- **Identity per digest.** An installed server's key includes its package
  digest, so an update starts a new server with its own cache rather than
  serving from the old binary's process or files.
- **Which server reads a file.** Octant's extension table now lists the
  common languages by the protocol specification's identifiers (C and C++,
  C#, CSS, Dart, Elixir, Erlang, Go, HTML, Java, JSON, Lua, Markdown,
  Objective-C, PHP, Python, Ruby, Rust, Scala, SCSS, shell, SQL, Swift, XML,
  YAML); `.h` reads as C. When more than one effective server declares a
  file's language, the bundled server serves it, then installed servers by
  package name, so install order never decides.

- **The Project's own toolchain.** A Code Project's switch **Use the
  Project's own toolchain** (`ownToolchain` on the Project, off by default,
  `change-code-project-own-toolchain`, journaled as
  `project.code-own-toolchain-changed@1`) is set only from a window on the
  host; the route answers 403 to a paired device. With it on, a component
  that can run from the Project's own copy serves that Project as a
  `repo-tooling` server under a key, cache, and approval of its own, in place
  of the bundled copy, so every rule under
  [Repository tooling](#repository-tooling) applies unchanged: an approval
  per checkout or Project at every posture, refused in Plan, started only by
  the person at a local window, the checkout writable, and the network
  `proxied` under the Project's rules. The bundled TypeScript server is the
  one such component: its own copy is the native binary for this host in
  the checkout's `node_modules` (`@typescript/typescript-<platform>-<arch>/lib/tsc`,
  hoisted or beside a linked `typescript` package), named only when the file
  really lies inside the folder the server reads
  (`apps/server/src/checkout/projectTypeScriptToolchain.ts`). A checkout that
  holds no such copy (an older TypeScript, or another platform's install)
  starts nothing and the editor reads `crashed`; it never falls back to the
  bundled copy. Reason: falling back would let a file in the checkout choose
  between two launch classes, and the class must come from the person's
  setting alone. Changing the switch stops the other copy's server at once.
  The Settings › Editor & terminal switch still wins: with the bundled server turned off
  there is nothing to run from either copy.

### Repository tooling

Slice 6 settled these details, taking the more restrictive option where the
design left a choice open. The approval store is
`apps/server/src/checkout/languageServerApprovals.ts`, the class's network is
`languageServerEgress.ts`, and `languageServerProcess.ts` launches both
classes.

- **Asking.** A `repo-tooling` server with no approval on record answers
  `approval-required`. The editor of a local window then names what allowing
  it grants (writing this checkout, running programs, and reaching the hosts
  the Project's network rules allow) and offers **Allow in this checkout** and
  **Allow in this Project**. `POST /api/code/language/approvals` names the
  thread, checkout, file path, and scope, never a server: the host confines
  the path and picks the server from its own table, as `open` does, because a
  server waiting for its approval never opened the document. A server that
  is `static` answers `not-required`.
- **Who approves.** Only the person, at a local window or on a device the host's own person paired (maintainer decision, 2026-11-12; built); no agent does. At Full access nothing is
  asked: the server starts under the level the turn runs at, never only the
  thread's stored level, as a command there runs unasked ([the Full access
  rule](approvals.md#guardrail-levels-and-strict); built: an unapproved server stops on sweep once no active thread on its checkout still holds Full access). Any other device session is refused before anything is read (`local-host-required`); the route has no remote action, so
  the remote gate denies it, and the route answers 403 to a device that reached
  it anyway. Every check a read makes runs next, then the
  launch decision with the approval granted, so Plan refuses
  (`plan-read-only`) and nothing is recorded for a server the thread could
  not start.
- **Journal first.** An approval is `checkout.language-server-approval-granted@1`
  on the Project's `code-language-server-approval` aggregate, in the
  `shell-commands` approval class, scoped to one checkout or to the Project.
  One that cannot be appended answers `not-recorded` and is not in force. A
  restarted host rebuilds the approvals from the journal. The record names no
  thread, so a thread purge leaves it, and a Project erase removes it and
  ends it in the running host at once, since the Project lives on after an
  erase.
- **What an approval covers.** One server in one package state: its
  extension, component, package digest, and the package's lifecycle version.
  Any later change to the package (an update, a switch, trust given or
  withdrawn, an uninstall) leaves the approval covering a state that no longer
  exists, so a running server stops at once (the change is an extension
  event, which runs the stop check) and the next start asks again. Reason:
  that is the one revocation a crash between two appends cannot lose, and it
  is how a person takes an approval back: switch the server off in Settings.
- **Decided on every request.** A Plan thread is refused a `repo-tooling` server
  even while it runs for another thread, and a device session the host's own person did not pair is too, because the
  document a caller opens is what the server then runs the repository's
  tooling on. A running server stops when no approval covers its current
  package state, and a restart after a crash, which no request decided, starts
  it only while one does.
- **Launch.** As a terminal is confined: the checkout writable, programs and
  child processes allowed, the server's install readable, and its private
  cache as for `static`. The environment holds `HOME` and `TMPDIR` (the
  cache), a minimal `PATH`, and the proxy variables below. The declaration has
  no field for toolchain roots yet, so a server reads the system folders a
  terminal's launch reads and nothing under the home folder; a toolchain
  installed there is out of reach until such a field exists.
- **Swift on macOS.** Only the built-in Swift preset requests
  [in-process SourceKit](https://github.com/swiftlang/sourcekit-lsp/blob/main/Contributor%20Documentation/Using%20a%20Local%20Build%20of%20SourceKit.md#sourcekit-modes-on-macos)
  with `SOURCEKIT_LSP_RUN_SOURCEKITD_IN_PROCESS=1`. The default XPC lookup
  fails under Seatbelt and can abort the server on its first Swift request.
  [Swift 6.4](https://github.com/swiftlang/sourcekit-lsp/blob/release/6.4.2/Sources/ToolchainRegistry/Toolchain.swift#L363-L386)
  ignores that switch and prefers the XPC library. When the in-process library
  is installed, the host sets `SOURCEKIT_TOOLCHAIN_PATH` to a fresh directory
  under the server's private `TMPDIR`. It links the same toolchain's binaries,
  in-process library, index store and available Swift plugins, leaving out
  the XPC library. A direct server uses its adjacent tools. The system shim
  uses the selected developer tools or the default installation. This keeps
  the checkout approval, Seatbelt profile and network policy unchanged.
- **Ending its children.** Stopping the server ends its process group, and
  then its proxy closes. On Linux that ends every descendant: Bubblewrap's
  `--unshare-all` gives the server its own PID namespace and
  `--die-with-parent` ends the namespace with the capsule, so a child that
  called `setsid()` dies with it. Seatbelt has no PID namespace, so on macOS
  the profile of a language server and a debug adapter refuses `setsid()`, and
  a child stays in the group the stop ends. A terminal's profile allows it,
  so `tmux` and `script` work. A terminal's
  shell gives each job a group of its own, so closing a terminal also ends
  every process whose controlling terminal is the shell's: read while the
  shell still runs, and each checked again by its start time before the
  kill. Measured on macOS 27.0.1 on 2026-10-30: before this rule, a child
  that forked, called `setsid()`, and outlived its parent survived a
  `repo-tooling` server's stop and a restarted host's receipt reap; with it,
  both end it. A background job in its own group on the terminal ends on
  close.
  Reason: refusing the call holds without following any process. Following
  descendants does not hold on macOS: `ps` hides the environment of system
  programs, so an environment marker never showed on a `/bin/sleep` child,
  and an orphan's parent is `launchd`, so a process-tree walk loses it once
  its own parent exits. Reading which sandbox another process runs in needs
  a native helper the server does not have. The cost for servers and
  adapters: a program that starts a session of its own this way (`tmux`,
  `script`, Python's `start_new_session`) fails in those launches on macOS
  rather than escaping.
  Terminals are the exception: a person runs `tmux` and `script` there, and
  a session child outliving its terminal is ordinary terminal-app behavior.
  Such a child keeps the sandbox it inherited (the folder and its own
  writable roots, no home folder), so outliving the terminal gains it no
  authority.
  Residual on macOS: `posix_spawn` with `POSIX_SPAWN_SETSID` is a separate
  system call and still starts a new session (measured with Python's
  `os.posix_spawn(setsid=True)`), so such a child outlives the stop once its
  parent has exited. It keeps the launch's confinement (for a server, the
  checkout and cache writable, no home folder), and a server's only network
  was the proxy, which has closed. A terminal whose shell exited by itself
  has no terminal left to read, so its background jobs outlive it, as in
  any terminal app.
- **Network (D6).** Each start gets its own egress proxy, the one harness
  commands use, and the `proxied` OS level: loopback on macOS, a Unix socket
  and in-capsule forwarder on Linux. Its connections are decided on the Code
  Project's rules alone. Those rules are suspended while any active thread
  that can write the server's folder has taken in outside content, because
  that thread's agent may have written the tooling the server runs. That is
  every thread on the checkout and every thread of any Code Project whose
  folder is the server's, holds it, or lies inside it, compared by canonical
  real path on the host: two Projects bound to one folder give their threads
  different checkout ids, and a tainted thread in either can write the
  files. A thread whose folder the host cannot tell counts as writing it. The
  proxy joins the egress rules' active recheck, so a Project rule revoked, or
  a thread taking in outside content, closes an idle tunnel at once rather
  than at its next chunk. A proxy whose listener or start record fails, or
  that cannot join the recheck, means the server does not start; a host with
  no proxy refuses the class as `confinement-unavailable`, never runs it with
  no network or an open one.
- **Audit.** Each start is journaled the way a `proxied` command's launch is,
  with the same payloads and limits, under
  `checkout.language-server-egress-launch-started@1`,
  `-decisions-recorded@1`, and `-launch-summarized@1` on a
  `code-language-server-egress` aggregate of its own. The launch names the
  Project and the thread whose read started the server. A server's bytes
  reach no model, so they taint no thread, and nothing is proposed: a
  proposal surfaces on a thread, and this server serves a checkout. A person
  adds a Project rule from a thread's Network access list. A launch the host
  stopped before its summary keeps its start and batches, and nothing is
  reconstructed, since no taint depends on it. A thread purge leaves these
  records and a Project erase removes them.

### Authority

- **Extra folders.** A file in one of the Project's extra folders is named by
  its absolute path. After the checkout resolves as for any file, the root
  authority places the path in a current extra folder or refuses it, so the
  rest of this section holds for the folder as for a checkout: the same
  containment, launch decision and posture rules, one server per component
  and folder, a debug session rooted in the folder its program runs in. The
  folder has no file watch.
- **Code only.** The component kind is `mode-prohibited` in Chat and Work. Work
  has a Project terminal and actions but no language environment, and Chat has no folder.
- **Every read is checked when it runs.** The thread is an active Code thread.
  Its checkout is available and is the one the request names. The file
  reference belongs to that thread and checkout, and its path is contained by
  `codePathConfinement.ts` with symlinks resolved. The caller is either a local
  window whose Project binding holds the thread (a window-held service, judged
  on the binding and liveness at call time like a terminal) or a paired device
  with Code reach under a new remote-approvable `code.language.read` action.
  Starting a `repo-tooling` server or a debug session is open to a device the host's own person paired too, like `terminal.write` (maintainer decision, 2026-11-12; built).
- **The repository never picks what runs.** The executable, arguments,
  environment, and class come only from the enabled component. Repository files
  are data the server parses inside confinement: compiler configuration and its
  plugin lists, editor settings folders that name a server or SDK path,
  repository-declared server lists (the architecture already denies a
  provider's `.github/lsp.json` servers), and recommended-extension lists. They
  never choose an executable or widen a class.
- **Environment is allow-listed.** `HOME` is the private cache and `PATH` is
  minimal. No provider key, token, broker credential, or other `OCTANT_*`
  value reaches the child, which is the managed-device-tools rule.
- **Results outside the checkout.** A definition in the server's bundled
  standard library or anywhere outside the checkout is returned as
  `outside-checkout` with a label (`bundled-library` or `elsewhere`) and no path
  or content. A dependency inside the checkout, such as `node_modules`, is an
  ordinary location.
- **Plugin-shaped.** Language servers are a new executable component kind,
  `language-server` (declared languages and class), on the existing activation
  ladder, published through `@octant/contracts/extensions` and
  `@octant/plugin-api`. The bundled TypeScript server is an in-tree package of
  that kind and takes no path a third-party package could not. A user-added
  server is installed, quarantined, reviewed, and enabled like any executable
  component. Installing it never trusts or enables it.
- **Platforms.** macOS and Linux, and Windows for a thread outside Strict.
  Windows has no sandbox Octant can use yet, so there a server of either
  class starts with confinement `none`, with the person's own reach as an
  editor there starts it: `repo-tooling` keeps Plan's refusal, the
  person's start and the approval, and gets no egress proxy; every read is
  decided again with its thread's Strict value, and a crash restart with the
  watched thread's (maintainer request, 2026-11-18; [Windows below Full
  access](windows-confinement.md#windows-below-full-access)). Strict on Windows
  and any other platform refuse with `unsupported-platform`. A missing
  Seatbelt or Bubblewrap backend fails closed and names the recovery, as
  confinement already does.

### Packaging rules

Slice 4 settled these details, taking the more restrictive option where the
design left a choice open.

- **What ships.** Each package carries the native package for its own target,
  `@typescript/typescript-<platform>-<arch>`, resolved through the pinned
  `typescript` package so its version is the lockfile's. It ships whole and
  unchanged, neither stripped nor rebuilt: the binary (`lib/tsc`), the
  standard library declarations it reads from its own folder (`lib/*.d.ts`),
  and the package's `LICENSE` and `NOTICE.txt`, which are its license notice.
  The desktop app holds it under the server's runtime packages
  (`Resources/app/apps/server/node_modules`) and the headless artifact under
  its top-level `node_modules`, where the server's existing resolution finds
  it. A package build refuses to finish when the binary, the standard
  library, the license, or the notices are missing, or when the copy it
  resolved is not the version `typescript` pins (resolution walks up past the
  repository, so a nested checkout could reach an outer install's). Reason: the server finds
  the binary by walking up from its bundle, so a package without its own copy
  would serve whichever copy sat above wherever the app was put, a checkout's
  or a stranger's.
- **Headless artifact.** The artifact's general rule drops type declarations
  from vendored packages; the language server's are kept, since without them
  every file reports missing global types. The binary is recorded as a
  `native-module` component, the role that installs executable, so it is
  verified by digest at install and at every start like the others.
- **macOS signing.** A release build signs the binary with the Developer ID,
  the hardened runtime, and a secure timestamp, before it seals the app, and
  with none of Octant's entitlements. Reason: notarization refuses an
  unsigned executable in the bundle, and the entitlements (JIT, unsigned
  executable memory, audio input) exist for Electron and dictation; a server
  that compiles nothing and records nothing gains only reach from them.
- **Linux.** The binary ships unsigned, as the image does. Packaging checks
  that it is an executable 64-bit ELF file.
- **Evidence.** `scripts/smoke-packaged-language-services.ts` starts a
  package's own server from a copy outside the repository, with no
  `node_modules` above it, and serves slice 3's scenario for a Plan thread: the
  cross-file type error, the definition in the other file, and a standard
  library name read as `bundled-library`. It also checks that the process
  that answered runs the package's binary and that stopping the host stops it.
  It takes `desktop` (the packaged app for this host) or `headless` (an
  artifact tarball).

### Agent read rules

Slice 7 settled these details, taking the more restrictive option where the
design left a choice open.

- **Tool.** One tool, `octant_code`, with an `operation`: `diagnostics` (the
  file's errors and warnings), `definition` (where the name at a line and
  column is defined), and `references` (where it is used across the checkout,
  with `includeDeclaration` off unless asked). It is the closed catalog's
  `code-language` (`packages/contracts/src/toolCatalog.ts`); its argument
  schema and definition are in `@octant/contracts/code-language`. It is Code
  only, `filesystem`, and `project-file-reads`, so Plan keeps every
  operation, no posture asks, and a marked thread is not asked afresh: it
  reads only what the thread can already read, through a server that cannot
  write, run other programs, or reach the network. Its results mark nothing,
  as a file read marks nothing. A profile allowlist names it `octant_code`,
  all operations together. Rationale: every other Octant capability family
  is one tool with an operation, and these reads share one authority, one
  input, and one refusal vocabulary. Two tools (`octant_code_diagnostics`,
  `octant_code_definition`) preceded it and were removed with no alias; a
  profile that named them now allows nothing here until it names
  `octant_code`.
- **Offered only where it can answer.** A Code turn is offered `octant_code`
  only when a server an agent may start covers a file of the turn's checkout
  or extra folders: an effective `static` server (so a bundled server the
  Settings switch turned off, or one a Project runs from its own toolchain
  instead, counts for nothing) on macOS or Linux, and a file whose name maps
  to one of that server's languages. A `repo-tooling` server counts only
  while it is running on one of those folders when a turn outside Plan
  starts, since an agent reads through one but never starts it. The
  host knows this when it composes the turn's tools from a bounded scan
  (`codeLanguageCoverage.ts`): names only, breadth first, at most 2,000
  entries and six folders deep, skipping hidden folders and `node_modules`,
  never following a link, stopping at the first covered file. A scan that
  runs out of bounds offers nothing. Reason: before this rule a Python or Rust
  checkout was offered two tools that could only answer `no-language-server`
  or `turned-off`. The offer is not the boundary: each call is still checked
  as it runs, and a file no server reads is still refused.
- **Transport.** They travel through the provider SDK's ordinary app-managed
  tool transport (`apps/server/src/checkout/codeLanguageAgentTools.ts`, added to
  every Code turn through the runtime's contributed tools), so every runtime
  that carries Octant's tools carries them. A provider without app-managed
  tools is never offered them and refuses a turn that carries them as
  `unsupported`. The SDK's chat conformance now also fails a driver that asks
  for a tool its turn did not offer, since the host answers no other name.
- **By path, as saved.** An agent names a file by its checkout-relative path,
  as its other file tools do; it holds no editor document, so it has no file
  reference. The read answers for the file as saved, and lines and columns
  are one-based, as the agent's own reads and searches number them; the host
  converts them. Reason: an agent reads and edits the saved file, so an answer
  for other text, or counted from zero, points at the wrong line.
- **Never an editor's draft.** When an editor holds the file with text other
  than the saved file's, the read answers `unsaved-edits` and changes nothing:
  the person's draft is neither replaced on the server nor read out to a
  provider. A file only agents hold is brought up to the saved text on the
  next read, and an agent's hold closes under the ten-minute idle rule. When
  the last editor closes a file, the agents' holds on it close too, so a
  draft the person discards is not kept on the server for the agent's reads
  of other files; the agent's next read reopens the saved file. An answer
  computed while an editor changed the file's text is `unsaved-edits`.
  Residual: a diagnostic for a saved file can still name something from
  another file's unsaved draft, since one server reads the whole checkout.
- **Checks.** Each call is decoded against its schema, wrapped as a
  `ToolActionRequest` under the thread's authority as it stands, and passed
  through the tool-call choke point. The language service then runs every
  check an editor's read passes, in the same order, on the turn's window as
  it stands when the call runs (the standing authority other Project-scoped
  app-managed tools use). A refused read starts nothing.
- **Starts.** The launch decision is asked on every read as a request the
  person did not make, so below Full access an agent can start a `static` server
  and never starts a `repo-tooling` one (`local-host-required`). At Full access,
  read from the level the turn runs at and never only the thread's stored level,
  an agent's read starts a `repo-tooling` server with no approval, since its
  shell could run the same tooling unasked there ([the Full access
  rule](approvals.md#guardrail-levels-and-strict); maintainer decision,
  2026-11-12; built: offered when a `repo-tooling` server covers a file of the
  turn's folders, starts without approval, and marks the answer as outside
  content). Below Full access, its code
  tool may read through a
  `repo-tooling` server that is already approved and running, which starts
  nothing (maintainer request, 2026-11-12). Built: the read is answered only
  while the server for that checkout and component is up, on the same folder,
  in the package state the approval covers; a server that is stopped,
  crashed, or still starting answers `local-host-required` and is left as it
  is, an approval that no longer covers it answers `approval-required`, and
  Plan answers `plan-read-only`
  (`decideAgentReadThroughRepositoryTooling`). Reason, below Full access:
  starting repository tooling stays the person's act (D4), and an agent's
  call is not that act. An agent's read never resets the crash budget either;
  reopening the file in the editor stays the person's retry.
- **Outside content.** An answer a `repo-tooling` server computed is the
  repository's own programs speaking, so the tool marks it as every other
  app-managed tool's outside content is marked: the result is journaled as
  thread external-content ingestion under `octant_code`, passes Octant
  Shield's Watcher, and carries the mark on its tool row; one that cannot be
  journaled is withheld (`tool-unavailable`). A `static` server's answer is
  Octant's own reading of the checkout and marks nothing.
- **Answers.** Results keep the editor's bounds, and a definition or
  reference outside the checkout is only its label. `references` returns at
  most 200 places, fewer than the editor's 1,000, and `references` and
  `diagnostics` stop adding entries once the list would pass 48 KiB, so a
  result fits the provider's 64 KiB tool result budget whole even for long
  paths and messages; `truncated` says when either bound left entries out.
  An agent holds no acknowledged revision, so its `references` read is
  answered for the saved text it just brought the server up to, never through
  the editor's revision-staged path; a server that does not report
  references answers `references-unsupported`, and one whose support is not
  yet known asks the agent to try again. `starting`, `crashed`, `timed-out`, `too-large`,
  `unsaved-edits`, and each refusal come back as a tool error with one
  sentence saying what to do next. Slice 7 adds no journal events.
- **Errors returned with Octant's own edits (maintainer decision, 2026-11-19).**
  After Octant Harness's `write`, `edit`, or `editFiles` writes a file in a
  Code thread (`apps/server/src/checkout/codeEditDiagnostics.ts`,
  `packages/domain/src/editDiagnosticsPolicy.ts`), the host queries the
  language server for the edited file through `CodeLanguageService.readForAgent`:
  using a server already running for that language in that checkout, or
  starting one when the thread's posture allows it (`static` servers at every
  level, and `repo-tooling` servers without approval at Full access). Below
  Full access, an unapproved or stopped `repo-tooling` server is never started
  and never blocks for approval; the edit returns immediately with nothing
  extra. The check waits at most 3.5 seconds (one shared 3.5-second budget
  across every file in an `editFiles` call, supporting both pulled and pushed
  diagnostics), reports errors only (excluding warnings, information, and
  hints), lists the first 5 as `path:line:col message` with one-based
  positions and each message truncated to 200 characters followed by `and N more`
  when more than 5 errors exist, and returns `No errors in <file>` when a
  server responds in time with zero errors. When no server is available or
  eligible, the file has unsaved editor edits, or the 3.5-second deadline
  expires, nothing extra is added and the edit succeeds cleanly. Diagnostics
  from a `repo-tooling` server follow the same outside-content rule: journaled
  under `octant_code`, passed through Octant Shield's Watcher, and withheld if
  recording fails without turning the succeeded edit into an error.
- **Limit for providers that edit with their own tools.** Claude Code and
  Codex edit files with their own tools, so Octant cannot add diagnostics to
  their edit results and adds no delay or wrapper to them. Those providers can
  ask `octant_code` for a saved file's diagnostics directly (to be noted in
  the shared tool guide once that guide exists across providers).

### Data lifecycle and privacy

- **Drafts.** Unsaved editor text goes from the renderer to the server over the
  existing authenticated transport, then to the child's stdin. Octant keeps it
  in memory and writes none of it to disk for this feature. The draft store is
  unchanged.
- **Results** are ephemeral reads, like Git history: not journaled, not
  projected, recomputed on demand.
- **Cache.** Each server gets its own owner-only directory under the host data
  directory, keyed by checkout and component, capped at 512 MB with the oldest
  entries evicted. Other servers' cache directories are denied, as terminal
  state directories are. The directory is removed when its checkout is removed
  or its component is uninstalled.
- **Journal.** Slices 1 to 5 add no journal events. Slice 6 journals each
  `repo-tooling` approval and each such server's egress launch records
  ([Repository tooling](#repository-tooling)); they hold identifiers, hosts,
  ports, and counts, never paths or file content. Approvals later slices add
  are journaled the same way. Diagnostics exports carry
  lifecycle counts (starts, crashes, refusals by reason) and no paths or file
  content.
- **Network.** No telemetry and no outbound calls. `static` servers have none.
  The bundled server changes version only with an Octant update and never
  updates itself.

### Threat model

| Threat                                                                                                                          | Mitigation                                                                                                                                                                                     | Residual                                                                                             |
| ------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------- |
| A hostile repository makes the server run its code: compiler plugins, build scripts, macros, or a settings file naming a binary | The component alone picks the executable. A `static` server cannot exec or fork. A server that runs repository tooling is `repo-tooling`: approved, refused in Plan, confined as a terminal is | A bug in the server's parser runs inside the `static` sandbox: no write, no exec, no network         |
| Source leaves the machine                                                                                                       | `static`: network `none`. `repo-tooling`: `proxied` under the Project's rules, so only hosts a person allowed                                                                                  | A `repo-tooling` server can send source to an allowed host, the same as an approved terminal command |
| The server writes into the checkout or elsewhere                                                                                | `static` writes only its cache. `repo-tooling` writes the checkout only after approval                                                                                                         | None beyond the class                                                                                |
| The server asks for edits, commands, or to open documents or URLs                                                               | Server-to-client requests are allow-listed. `applyEdit`, `executeCommand`, and `showDocument` get method-not-found. A person's save stays the only write path                                  | None                                                                                                 |
| Results point outside the checkout or through a symlink                                                                         | Locations are resolved and contained. Anything outside becomes `outside-checkout` with no path or content                                                                                      | The label says a definition exists outside the checkout                                              |
| Authority drifts: archived thread, rebound window, swapped checkout, paired device                                              | Each request is checked when it runs. The server stops when its checkout or last active thread goes. Remote reads need Code reach, and remote starts are refused                               | A request already answered stays answered                                                            |
| Resource exhaustion                                                                                                             | Frame cap, request deadline, bounded diagnostics and logs, idle stop, crash budget, receipts reaped after a restart                                                                            | No OS memory cap on macOS. A runaway server is stopped by the person or the idle timer               |
| Cross-checkout leakage                                                                                                          | One server per checkout. Sibling cache directories are denied                                                                                                                                  | None                                                                                                 |
| Injected text reaches an agent (slice 7)                                                                                        | Results are repository-derived data with provenance, never instructions, under the server-side tool-call policy                                                                                | The same as an agent reading the file                                                                |
| The bundled binary is compromised                                                                                               | Pinned in the lockfile, shipped inside the signed app, changed only by an Octant update                                                                                                        | Trust in the pinned release                                                                          |

## Debugger addendum

The Code debugger—`debug-adapter` packages, launch configuration confirmation,
confined DAP sessions, child-process debugging (DB9), the Run and debug panel,
and `octant_debug`—lives in [Code debugger](debugger.md).

## Settled by existing specifications

- Authority is checked on the server before effects, and the renderer holds
  none ([architecture](../architecture.md#security-and-authority)).
- One confinement port. A missing backend fails closed, and on Windows,
  which has no confinement Octant can use yet, a server or session runs
  unconfined outside Strict and is refused under it
  ([architecture](../architecture.md#current-release-boundary)).
- Executable components are quarantined until reviewed, then supervised.
  Installing never implies trust or enablement, and disabled components
  contribute nothing ([activation ladder](extensions.md#extensions-and-skills-1)).
- New capabilities reach the host through published seams. A seam is widened
  in its own change ([architecture principles](../architecture.md#overview-and-principles)).
- Plan is read-only, Code starts approval-gated, and approvals are categorized
  and journaled ([security and authority](../architecture.md#security-and-authority)).
- Remote clients never exceed host authority, and running commands on the host
  stays with the person at the machine (`remoteAccessPolicy.ts`).
- Repository-controlled configuration never activates a tool. Skills discovery
  uses a closed allow-list, and provider runtimes are kept off repository-declared
  servers ([extensions and skills](../architecture.md#extensions-and-skills)).
- Ephemeral reads are not a second journal
  ([Workspace: tool lifecycles](workspace-tool-lifecycles.md)).

## Maintainer decisions

The maintainer accepted these on 2026-10-26. Each states the rule; the
alternatives considered and the reason for the choice follow it.

1. **D1. Source of the first server.** Octant bundles the pinned `typescript`
   native binary, about 24 MB per architecture. It is already a dependency, it
   speaks LSP natively, and it runs no repository code. The Project's own
   installed TypeScript runs a repository-supplied binary and so is
   `repo-tooling`; it is used only as the person's explicit choice, a
   per-Project setting "Use the Project's own toolchain" (maintainer request,
   2026-11-12), which a local window or a paired device switches (maintainer
   decision, 2026-11-12; not built yet: today only a window on the host
   switches it). Built: [the Project's own toolchain](#user-added-servers).
   Not run yet: a real Project copy of the binary under Seatbelt or
   Bubblewrap. Rejected: a third-party language-server dependency, which
   adds a dependency for nothing the bundled binary lacks.

2. **D2. Bundled server on by default.** The bundled server is on for Code,
   with a Settings › Editor & terminal switch to turn it off. It ships inside the signed app,
   as Monaco does, and as a `static` server it grants nothing beyond what the
   thread can already read. User-added servers always follow the full ladder.
   Rejected: off until the person turns it on.

3. **D3. Plan threads.** Plan threads are served by `static` servers, and
   `repo-tooling` servers are refused there. Rejected: refusing every server in
   Plan.
4. **D4. Paired devices.** Paired devices may read (`code.language.read`) for
   threads they can already reach, and start and approve `repo-tooling` servers
   and debug sessions as a local window does (maintainer decision, 2026-11-12, which replaces the first choice that kept those local-host only; built for a device the host's own person paired). Rejected: local windows
   only.
5. **D5. Agent access** (slice 7). Agents get read-only app-managed tools in
   the closed catalog, available in Plan and provider-neutral, after the editor
   slices ship. Rejected: never, with agents running checks through their own
   tools.
6. **D6. Network for `repo-tooling` servers.** `proxied` under the Code
   Project's egress rules. A thread rule does not apply because the server
   serves the checkout, not one thread. Rejected: `none`, and following the
   starting thread's posture.

7. **D7. Extension host.** Octant hosts no other editor's extension API.
   Language-server and debug-adapter component kinds on the existing ladder
   satisfy the "extension host" scope. Rejected: a distinct extension host. A
   foreign extension API is a very large, fast-moving surface; emulating it
   imports another product's API, and its install-equals-run model conflicts
   with the activation ladder.

Debugger decisions (DB1–DB9, including child-process debugging via debugpy's
`debugpyAttach`, accepted 2026-10-28) live under
[Debugger addendum](debugger.md).

## Verification

Automated suites cover the launch policy (`languageServerLaunchPolicy.test.ts`),
extension lifecycle and review (`extensionLifecycleService.test.ts`,
`ExtensionsSettingsView.test.tsx`), companion confinement under Bubblewrap and
Seatbelt (`codeLanguageServiceProcess.test.ts`,
`installedLanguageServersProcess.test.ts`), repository-tooling approvals and
egress (`languageServerApprovals.test.ts`, `nativeHarnessEgress.hostile.test.ts`,
`checkoutThreadRoutes.test.ts`), editor wiring (`MonacoEditorPane.test.tsx`,
`CheckoutSettingsView.test.tsx`), and `octant_code` provider conformance
(`threadConformance.test.ts`, `codeOperationRuntime.test.ts`,
`codeLanguageCoverage.test.ts`, `codeLanguageAgentTools.test.ts`,
`codeLanguageReferences.test.ts`).

Remaining maintainer gates: signed Apple Silicon desktop smoke
(`bun scripts/smoke-packaged-language-services.ts desktop`), real-provider Plan
smoke for `octant_code` on signed-in Claude Code and Codex accounts, and a real
Project `ownToolchain` copy under Seatbelt or Bubblewrap.

## Code language services

**Language services.** Code editor language services and, later, a debugger
run as confined children the server launches per checkout, under the
[Language services](#language-services-and-debugging-companion) design accepted on 2026-10-26.
The desktop app and the headless artifact carry the bundled server's binary for
their target with its license notice, signed with the app on macOS
([packaging rules](#packaging-rules)).
Its seam and companion are built: the `language-server` component kind, the
pure launch policy, the read and document contracts, the remote-approvable
`code.language.read` action, and the server's confined, receipted,
crash-limited language servers behind `POST /api/code/language/documents` and
`POST /api/code/language/read`. Besides the bundled TypeScript server, a
person can add a `static` server from a local folder holding an
`octant-language-server.json` package document: it installs through the
extension package store untrusted and disabled, its review names the binary,
its digest, its languages, and its class, and it serves only once trusted and
switched on, verified against that digest at every start. The Monaco editor
calls those routes through the Code client: it shows the server's diagnostics
as markers and opens a definition in another file through the ordinary
file-open path, locally and from a paired device. Explicit checkout references
consume the already-initialized server's actual capability and acknowledged
current draft, return bounded snapshot locations, and reuse that file-open path;
these reads never start or retarget a server. Unsupported or unknown support
stays explicit, with no save, new agent tool or write authority
([references rules](#explicit-checkout-references)). A Settings › Editor & terminal switch,
stored in the journaled Code settings, turns the bundled server off, and the
host then answers `turned-off`. A person can also add a `repo-tooling` server,
which runs the repository's own tooling: it starts only after the person at a
local window approves it for a checkout or the Code Project (a journaled
`shell-commands` approval through
`POST /api/code/language/approvals`, which a device the host's own person
paired also answers and is journaled for; maintainer decision, 2026-11-12),
with no approval at Full access, read from the level the turn runs at
([the Full access rule](approvals.md#guardrail-levels-and-strict); built), never in Plan or for any other
device session,
may then write the checkout and run programs as a terminal does, and reaches
the network through its own `proxied` egress proxy under the Project's rules,
audited like a harness command's launch
([Repository tooling](#repository-tooling)).
A Code Project's switch, "Use the Project's own toolchain" (`ownToolchain`,
off by default, journaled as `project.code-own-toolchain-changed@1`), runs
that Project's TypeScript server from the checkout's own install instead, as
a `repo-tooling` server under the same approval, Plan refusal, start rule,
and confinement (maintainer request, 2026-11-12;
[rules](#user-added-servers)). A local window or a
paired device sets the switch (maintainer decision, 2026-11-12; not built
yet: today it is set only from a window on this host).
Agents read the same servers through one read-only app-managed tool,
`octant_code` (`code-language` in the closed catalog), whose `diagnostics`,
`definition`, and `references` operations are allowed in Plan and ask nothing.
It is offered on a Code turn whose provider carries Octant's tools only when a
server an agent may start (`static` and effective, or `repo-tooling` at Full
access, so the Settings switch is honoured) covers a file a bounded scan finds
in the turn's checkout or extra folders, or an approved server that runs
repository tooling is already running there for a turn outside Plan. It reads
the saved file, never an editor's draft, returns at most 200 references, starts
a `repo-tooling` server with no approval at Full access, and below Full access
never starts one and reads through one only while it is already approved and
running, outside Plan, marking that answer as outside content
(maintainer request, 2026-11-12)
([agent read rules](#agent-read-rules)).
The debugger's seam and session host are built: the `debug-adapter`
component kind (Code only, quarantined like any executable component), the
`octant-debug-adapter.json` package document, which installs from a local
folder untrusted and disabled with a review of its binary, digest, runtimes,
and `launch` body, the pure start policy, the configuration schema, and the
mapping from a repository launch file to proposals. A person at a local
window confirms a configuration (a journaled `shell-commands` approval for one
configuration digest and adapter package state) and starts it; the adapter and
the program run in one capsule confined as a terminal, on the session's own
`proxied` egress under the thread's rules below Full access, and the session
ends at once when the thread, its posture, its checkout, the confirmation, or
the Project goes. An agent starts, controls, reads and stops a debug session
through one plugin-shaped app-managed tool, `octant_debug` (`code-debug` and
`code-debug-evaluate` in the closed catalog): unasked at Full access,
approval-gated below it, and refused in Plan (maintainer decision,
2026-11-12). Below Full access the gate is one answer in the thread per
session, on a card that shows the configuration (program, arguments, working
directory, and the names of its environment variables, never their values),
so no confirmation on record is needed first, and that answer covers every
expression the agent evaluates in the session, after the thread has read
outside content too (maintainer decision, 2026-11-13). The tool starts only a
configuration the Project already holds, is offered only outside Plan where a
debug adapter is effective, and returns bounded, redacted results marked as
outside content
([Agent debug tool rules](debugger.md#agent-debug-tool-rules)).
The agent may also attach to a process that already runs, by process id or
by loopback port, at Full access only: an attached process cannot be put in
the session's capsule, so below Full access attach is refused, not asked
(maintainer decision, 2026-11-13; not built yet: today the tool offers no
attach;
[Attach to a running process](debugger.md#attach-to-a-running-process)).
A device the host's own person paired drives a session as a local window does,
and every other device session stays refused (maintainer decisions, 2026-11-12
and 2026-11-13; built on the server). Nothing a session
shows is journaled. The Code dock's Run and debug tool calls them: it lists
and confirms configurations, starts a session with the window's gutter
breakpoints (configuration saved locally per endpoint/window/thread/checkout,
revalidated before use; no session state is restored), and shows the stack,
variables, and a debug console, deciding no refusal itself
([Debugger session rules](debugger.md#debugger-session-rules),
[Debugger panel rules](debugger.md#debugger-panel-rules)).

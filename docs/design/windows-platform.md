# Windows desktop and CLI

[Architecture](../architecture.md#current-release-boundary) states the system boundary.

## Desktop platform sequence and Windows QA

Desktop is one product on macOS, Linux, and Windows; platform differences are
fail-closed posture, never a second app. The desktop process owns its local
server on every OS. The sequence is the Linux desktop shell, then the Linux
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
Ready pull requests exercise the package on desktop, Windows, host runtime,
native, server launch and process handling, web startup, build and public
assets, packaging, the bundled license, toolchain or dependency changes.
Ordinary renderer and server feature edits, unit tests and baseline
pictures alone skip the package. Uncertain diffs in
the workflow always build. A weekly run on `main` covers interactions across
the full tree. Manual runs retain the installer-only option.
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
release form is the signed per-user installer of step 5 below. Under the
**pragmatic Windows confinement model** (maintainer decision, 2026-12-11),
Windows ships Full access with Job Object process-tree reaping, provider turns
below Full access using each provider's own approvals with no Octant sandbox
claimed ([Windows below Full access](windows-confinement.md#windows-below-full-access)),
packaged signed installer update handoff, AppContainer confinement for Octant's
stdio MCP servers and Strict Codex catalog reads,
and [Windows Strict, phase 1](windows-confinement.md#windows-strict-phase-1)
using Codex's own elevated sandbox for supported Codex Work and Code threads at
Full access. Local Windows Git operations also use bounded parallel checkout
workers for large managed worktrees, command-local `maintenance.auto=false` on
local commits, and single-process diff and history reads where supported
([Repository identity](code-worktrees.md#repository-identity)). AppContainer-boxing arbitrary Windows shells and non-Codex CLIs
below Full access is dropped; other Strict launches and launches requiring a
kept Octant sandbox stay refused by name. Simulator and the Apple workbench
stay macOS-only. Window Glass draws Windows 11's Mica (22H2 and later) where
macOS draws Liquid Glass or vibrancy; Linux keeps an opaque framed window
([DESIGN.md: Translucency](../../DESIGN.md#translucency)).

## Windows sequence

[Scratch folders](workspace.md#scratch-folders) are designed, not built, on
Windows: `%USERPROFILE%\.octant\scratch` from the Profile known folder, never an
environment string, with an owner-plus-SYSTEM ACL and reparse points refused,
as for the Windows profile directories. Until then No Project is refused there.

**Windows sequence** (maintainer decision, 2026-11-14). Each step is its own
deliverable and keeps every gate above:

1. Built: the [secret guard](secret-guard.md#secret-guard) names the Windows locations and
   refuses a path it cannot judge, and the platform-independent domain and
   contract suites also run on a hosted Windows runner (not a required check
   until they have been seen green there).
2. A Windows confinement design for the confined launches (process, file,
   and network boundary equivalent to Seatbelt and Bubblewrap, with the
   secret guard as an OS rule), approved and documented here before any
   level requiring Octant's sandbox is admitted. The launcher introduced on
   2026-11-15 now confines Strict Codex catalog reads. Below Full access,
   provider turns outside Strict run with the provider's own approvals under
   [Windows below Full access](windows-confinement.md#windows-below-full-access).
3. Work and Code at Full access on Windows. Partly built (maintainer request,
   2026-11-15: build it now, without waiting for the launcher):
   - **The level gate.** A Work turn, a Code turn and every Code operation on
     a thread (terminal, tests, and the rest) on a Windows host run outside
     Strict, at Full access with the sandbox off and, since 2026-11-18, at
     every level below it. A provider turn below Full access runs
     outside Strict with the provider's own approvals
     (`hostProviderTurnRefusal`, under
     [Windows below Full access](windows-confinement.md#windows-below-full-access)); Octant's own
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
     level. The Access menu reads the host's reported platform: it offers each
     guarded level with the provider's-own-approvals line, shows them
     unavailable on a Strict thread with the Strict reason, and shows Keep the
     sandbox unavailable with its reason; the one-time Full access warning
     shows as on every platform.
   - **Terminals.** A Code or Project terminal on Windows opens the shell
     Settings › Editor & terminal › Terminal shell names (`windowsTerminalShell`): Windows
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
     general threads' default nor folder threads' on Settings › Threads is Strict, or either default is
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
     shell Settings › Editor & terminal names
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
     [language server](language-services.md#launch-classes), a
     Project's own toolchain copy among them, starts for a thread outside
     Strict (`decideLanguageServerLaunch` answers confinement `none`);
     `repo-tooling` still needs the person's start and approval and gets no
     egress proxy, having no wall to hold it to, and a crash restart is
     held to the watched thread's Strict value as it is then. A
     [debug session](debugger.md#approval-and-starting),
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

## Open in on Windows

Open in finds each application by its executable: VS Code, Cursor and Zed under
`%LOCALAPPDATA%\Programs` and then `%ProgramFiles%`. The file manager entry
reads **File Explorer** and reveals the folder or file through the system
shell, as Finder does on a Mac, and never hands a path to `explorer.exe`,
which splits its argument at commas. The terminal entry reads
**Windows Terminal** and starts `wt.exe -d <folder>`, since a bare path would be
run as a command; a `;` in the folder is written `\;`, because Windows
Terminal reads a bare one as the start of a new command. `wt.exe` is an App
Execution Alias under `%LOCALAPPDATA%\Microsoft\WindowsApps`, a reparse point
that `stat` cannot follow, so Open in looks for every Windows application with
`lstat`. Ghostty and Xcode stay unavailable. Every other launch is an
`execFile`-style spawn with no shell and the path as one argument. The shared
setting keeps one list of ids across platforms. A client keeps an id it does
not know, shows and launches only the ones it knows, and writes the unknown
ones back unchanged, so a later release can add applications without an older
phone or window erasing them or failing to read the settings. The host refuses
a written list that adds an id it does not know, and keeps one the saved
settings already hold, so a person who goes back to an earlier release can
still change their settings.

## Windows CLI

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
- **Evidence.** The `cli` job of **Windows native** builds the native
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

## Windows installer and signing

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
  refuses and changes nothing. On uninstall, if Windows holds the Start menu
  shortcut open, Octant retries for up to ten seconds before removing any
  installed files. If removal still fails, Octant leaves the application and
  its Apps entry in place so the person can retry. Installing over an existing
  copy first runs that copy's own uninstaller in update mode, which keeps the
  Start menu and Apps list entries. A package path containing `$`, a quote,
  a control character, or one that would pass 259 characters under the longest
  possible user profile refuses the build. NSIS 3.13 is fetched per job and
  pinned by SHA-256, because the hosted Windows images carry none.
- **Company name.** The installer and desktop executable show `Ogard Labs AS`
  in file properties. Installed Apps shows the same company as publisher.
  Octant checks the signer separately against the certificate name below.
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
- **Update hand-off (built).** A Windows copy updates only through the installer,
  and only when the person explicitly asks to install an update. Packaged
  Windows builds wire `windowsInstallerUpdate.ts` through
  `createPackagedWindowsInstallerPort`, while unpacked/dev builds leave the
  hand-off absent and refuse cleanly without failing startup. The updater
  offers releases only to a packaged copy at the installer's own location with
  its uninstaller beside it; after the feed signature and artifact SHA-256
  verify and the person confirms install with no work in flight, it writes the
  installer to a new private temporary folder, verifies PE headers, hashes it
  again from disk, and asks Windows (`Get-AuthenticodeSignature`, through
  PowerShell by absolute path, no shell, the path in an environment variable,
  with command auto-loading off so no module search costs time) for its
  signature, which must be Valid and name exactly Octant's publisher
  (`OCTANT_WINDOWS_PUBLISHER`). That is the Windows counterpart of the macOS
  code-signature check, never "validly signed" alone, so unsigned QA or dev
  installers are discarded and reported honestly. Only after every check passes
  does the desktop cleanly stop its own desktop-owned host (leaving any
  separately managed host untouched), launch the installer detached with
  `/S /relaunch`, and quit; the installer waits for the app to exit, replaces
  it and starts it again, or refuses, leaves the copy as it was and starts it
  again. Any earlier failure removes the download, releases the host-stop hold
  if needed, and starts nothing. Live signed-release acceptance on a real
  Windows machine remains a maintainer check.
- **Not yet known.** No release has been signed: the certificate's subject,
  and so the exact publisher name, is first seen on the first release run
  (a different name fails that run, not an install). Whether a detached
  installer survives the app's quit, and an update over a running host, have
  not been exercised on a person's machine. Installers carry NSIS's default
  icon.
- **Evidence.** The hand-off's refusals, the file lists, the build commands
  and the signing decisions are pure tests on Linux CI. The
  `Windows desktop package` workflow builds both unsigned installer stages
  on `windows-2025`, refuses that installer through the real signature check,
  installs it silently for the runner's user, starts the installed app (with
  a user-owned token, since the runner's elevated token is refused by the
  native profile) until it shows a window and creates its host profile,
  refuses an install while the installed program runs, installs over the
  stopped copy and checks that a locked shortcut leaves the installation
  intact. After the lock is released, uninstall keeps a file the person
  added and the data folders. This check uses the extracted Stable ZIP on
  the same runner, before the desktop checks create app data. A manual
  dispatch can run just the installer with `installer_only`. Successful pull
  requests keep the desktop and Nightly lifecycle reports. Failures and
  manual runs also keep the available unsigned installer and QA archives
  for three days (just the installer on a successful installer-only run).
  Signing runs only in a release run with the Azure federation configured.

## Native Windows owner, profile, and credential storage

**Windows native** selects the CLI, host owner, credential and confinement
checks independently by changed path. A manual run can choose one suite or
all four. The confinement suite runs both the native fixture and the launcher.
The host owner suite covers foreground startup, SQLite, backup and restore.
The credential checks exercise the helper, stores and broker directly.
Changes to the desktop entry point alone exercise startup and the packaged
credential helper in **Windows desktop package**.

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
remain distinct. See [boot-key storage](hub-and-spokes.md#the-hub-is-a-server-first) for the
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
[boot-key and authority storage](hub-and-spokes.md#the-hub-is-a-server-first).
These individual storage prerequisites alone do not admit Windows startup,
encryption warnings, service integration or execution confinement. The Windows
foreground entry composes their actual native owner and profile with the journal,
usage cache, closed credential stores, policy, logs and discovery projections
before importing server/persistence runtimes. Its loopback Chat lifecycle requires
actual ready, authority-refusal, verified-backup and joined-shutdown proof for both
profiles. Executable providers/extensions and Work/Code remain unavailable;
desktop/Nightly bootstrap and service/encryption integration retain separate gates.
The owning rules and local-owner trust limits are in
[foreground storage and lifecycle](hub-and-spokes.md#the-hub-is-a-server-first).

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

The desktop backend supplies eleven distinct auxiliary stores: replica device
keys, replica-store credentials, Canvas public-share secrets, MCP-server
credentials, desktop-provider credentials, push-platform credentials, SSH keys,
web-search credentials, thread secrets, cloud-machine credentials and the Octant
Connect key. Their fixed purpose prefixes cannot reach provider targets or one another,
including when the same UUID is used. All purposes use the same atomic blob cap;
a larger auxiliary value is refused without modifying the stored value. There
is no separate overflow store. The private frame is versioned; an unknown
version or purpose is refused before any native credential operation. Existing
provider target names are unchanged; no migration is implied.

Native vault operations serialize across helper processes with one fixed
user-SID-derived global mutex shared by all twelve purposes, families and stores.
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

## Windows headless host

**Approved Windows headless baseline** (maintainer decision, 2026-12-18):

- **Supported target:** Windows 11 x64 (`win32-x64`) first. ARM64 headless and
  running from an elevated Administrator prompt or as `SYSTEM` are refused.
- **Artifact & swap:** Built via `scripts/package-headless.ts win32-x64`
  (reusing `buildWindowsNativeArtifacts` for `octant-windows-host-owner.node`
  and `octant-credential-helper.exe`, plus `bin/octant.cmd`, `lib/runtime/bun.exe`,
  and a Task Scheduler XML template). Installed under
  `%LOCALAPPDATA%\Octant\headless\install` with ordinary-user NTFS directory
  junctions for `current` (no Developer Mode or elevation required).
- **Lifecycle boundary:** `packages/cli/src/windowsHeadlessTask.ts` registers a
  hidden per-user Task Scheduler task (`Octant\OctantHeadless-<user>`) with
  `LogonTrigger`, `LogonType=InteractiveToken`, `RunLevel=LeastPrivilege`, and
  `RestartOnFailure` (up to 5 retries at 1-minute intervals). It starts when the
  user signs in and does **not** run before sign-in after a reboot.
- **Credentials & desktop conflict:** Credentials remain in Windows DPAPI
  (`CurrentUser`) via the native helper and are unavailable without an active
  user session. Headless setup and `octant uninstall` refuse to overwrite or
  remove a conflicting desktop `HKCU\...\Run` entry.
- **Bootstrap:** `scripts/install-headless.ps1` (served at
  `https://octant.sh/install.ps1`) verifies the pinned Ed25519 listing signature
  and archive SHA-256 before unpacking or running `octant.cmd server install`.

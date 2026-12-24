# Extensions and skills

[Architecture](../architecture.md#extensions-and-skills) states the system boundary.

## Extensions and skills

`@octant/plugin-host` is the pure model: normalized component kinds
(`skill-instructions`, `mcp-server`, `mcp-tool`, `mcp-prompt`, `mcp-resource`,
`hook`, `app`, `agent`, `apple-development-adapter`, `board`, `integration`,
`ui-surface`, `appearance-pack`, `preview-viewer`, `provider-driver`,
`canvas-export-target`, `cloud-machine-target`, `media-tool`, `replica-store`,
`desktop-provider`, `theme`, `ground`, `home-widget`, `language-server` and `debug-adapter` (Code only)), composer addressing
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
([Plugin boundaries](plugin-boundaries.md#plugin-boundaries-and-remaining-extraction)).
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
([Outside provider drivers: provenance and updates](outside-provider-drivers.md#provenance-and-updates)).
A component is active only when
the package is installed, its source is trusted, the plugin master switch and
the component switch are enabled, compatibility passes, and host, mode,
Project, thread, and provider policy allow it. Any other state — `not-installed`,
`untrusted`, `quarantined`, `plugin-disabled`, `component-disabled`,
`incompatible`, `mode-prohibited`, `project-prohibited`, `thread-prohibited`,
`host-prohibited`, `stale-catalog-epoch`, `broken`, `draining` — contributes no
prompt, schema, tool, route, model, or capability.

**Any ACP agent.** In Settings › Providers & Models › Advanced › **ACP
agents**, an agent a person adds from the public ACP registry or as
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
([Provider runtimes: Any ACP agent](runtime-acp.md#any-acp-agent)).

**npm packages.** A person may type an npm package name, with an optional
version, range, or dist-tag, in Marketplace (behind **Add by package name**,
after the catalog search that leads the view) or as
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
signed provider driver ([Outside provider drivers](outside-provider-drivers.md#signature-rules));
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
  not read its contents. On Linux, plugin MCP servers run under the shared
  Bubblewrap builder (`--unshare-all`, read-only system and plugin roots,
  writable plugin data folder only, private `/tmp`, and either no network or
  a host allow-list CONNECT proxy bridged over a private Unix socket into
  `127.0.0.1:3128` inside the capsule). Outside provider drivers, Canvas
  export workers, third-party cloud-machine workers, and third-party media-tool
  workers run on the server's
  own runtime (Bun in development, Electron's Node in the packaged app, whose
  app bundle on macOS or install folder on Linux is the runtime's install)
  and take the stricter deny-default profile from the shared confinement
  builder on both macOS (Seatbelt) and Linux (Bubblewrap + Landlock
  `LANDLOCK_ACCESS_FS_EXECUTE` + process-deny seccomp): no network, no exec
  beyond the runtime, no fork, a read-only package, one private temporary
  folder, and a fixed minimal environment. On Windows, supervised stdio
  plugin MCP servers, outside provider drivers, Canvas export workers, and
  third-party cloud-machine workers run under AppContainer and kill-on-close
  Job Object confinement (`octant-windows-confine.exe`, failing closed as
  `host-prohibited` when the launcher is absent; maintainer decision,
  2026-12-11;
  [Windows provider confinement](windows-confinement.md#windows-strict-phase-1),
  [Outside provider drivers](outside-provider-drivers.md#driver-process-rules),
  [Server Projects](server-projects.md#machines-in-the-persons-cloud-account)),
  while third-party media-tool workers remain `host-prohibited` on Windows.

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
  | Pi                            | None: discovery switched off. The person's own skills and prompt templates load by path in Work and Code (maintainer decision, 2026-11-14)                                          | `--no-skills`, `--no-prompt-templates`, `defaultProjectTrust: "never"`; `--skill` and `--prompt-template` name the person's `~/.pi/agent` folders ([detail](provider-runtimes.md#pi))                                                                        |
  | Oh My Pi                      | None: switched off                                                                                                                                                                  | `--no-skills`                                                                                                                                                                                                                                                |
  | Codex                         | `.agents/skills`, in the Project and up to the repository root (app-server `skills/list`, 0.162.1); not `.claude/skills`                                                            | Disabled by path at each thread start and resume; refused if unlisted. Still listed, as disabled; one made mid-thread stays on until resume                                                                                                                  |
  | Direct HTTP and image drivers | None: no runtime of their own                                                                                                                                                       | n/a                                                                                                                                                                                                                                                          |

  The Claude, Codex, Mistral Vibe, and OpenCode rows describe a session with
  the person's own setup off.
  Under [Key providers run as themselves](provider-registry.md#driver-policy-catalog-and-accounts) their own Project and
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
  ([Key providers run as themselves](provider-registry.md#driver-policy-catalog-and-accounts)), and below Full access the
  confined launch reaches only the Project's skills. No launch sets
  `OPENCODE_DISABLE_CLAUDE_CODE` or `OPENCODE_DISABLE_CLAUDE_CODE_PROMPT`, so
  OpenCode reads its instruction files as it does on its
  own, and running as itself outside Strict it also
  finds the person's global `AGENTS.md`, linked into its private config
  folder: instruction files are
  text with no authority (built;
  [detail](provider-runtimes.md#key-providers)). Built for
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
  loads none ([Key providers run as themselves](provider-registry.md#driver-policy-catalog-and-accounts)).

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
  outside Octant, at every level but Plan ([Key providers run as themselves](provider-registry.md#driver-policy-catalog-and-accounts);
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
  [detail](runtime-acp.md#acp-agents-run-as-themselves)). That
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
  [Key providers run as themselves](provider-registry.md#driver-policy-catalog-and-accounts) the person's own setup in it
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

  **Bundled skills** ship with the app: `review-in-parallel` and
  `writing-workflows`. A bundled skill reaches every thread, Chat included. The
  `modes` line in its `SKILL.md` is advice to the reader, not a scope, so
  `writing-workflows` (`modes: work, code`) also reaches Chat, where it is
  harmless. It carries its text on the record (`instructions`), so the
  harness `skill` tool loads it in Work and Code without reading a package; the
  Code profile resolver finds a bundled skill's text by its bundled name. The
  web renderer cannot read files, so each bundled skill's text also lives in a
  browser-safe copy (`bundledSkillData.ts`) that a test keeps equal to its
  `SKILL.md`; `writing-workflows` also records the sha256 of its text as its
  digest, and a skill's digest is part of its qualified id, so changing a
  shipped digest changes the id a person's choice is stored under. The skill
  teaches the workflow file rules and holds the editor types and three recipes;
  [Workflows](workflows.md) owns the rules, and a test describes each recipe in
  the real worker.

## Extension activation invariant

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
  A forge adapter an integration registers through its host port
  (`registerForgeAdapter`) follows the same ladder: it is refused at
  registration when it declares a capability without its method, and offered
  only while its plugin is installed, trusted and enabled, re-read on every
  lookup. Two adapters that name one forge are both withheld, and a plugin
  never takes a forge the host answers for itself (`github`); the bundled GitLab
  plugin is installed, trusted and enabled like any bundled integration and can be
  switched off without deleting anything
  ([Plugin boundaries](plugin-boundaries.md#plugin-boundaries-and-remaining-extraction)).
  Skills are discovered only from valid `.agents/skills/` and
  `.claude/skills/` packages in the permitted repository ancestry (the closed
  `PROJECT_SKILL_ROOTS` allow-list), from the user-global `~/.agents/skills/`
  directory, and also from the key providers' own skill folders and any
  folder a person adds in Settings (built), all under the same activation
  ladder. Discovery reads the home folder's own `.claude` only when the person
  turns that provider's folder on ([Extensions and skills](../architecture.md#extensions-and-skills)).

## A skill's Canvas contribution

A skill's record may carry a Canvas contribution: data in the Canvas skill
vocabulary that `@octant/plugin-api/canvas-skill` exposes
(`CanvasSkillContribution`), never code. It may hint how blocks are presented,
add document recipes, and offer up to eight looks and eight templates a person
may start from ([Canvas: Your looks and templates](canvas.md#your-looks-and-templates)).

- **Admission follows the ladder.** The record carries the contribution as an
  opaque value. The host decodes it at its own boundary each time it reads it,
  and `@octant/plugin-host` admits it only for a skill that is installed,
  trusted, turned on, and effective, whose identity matches the record it came
  with (`admitCanvasSkillContribution`). A skill scoped to a Project or a
  thread contributes nothing, because recipes, looks, and templates are offered
  on every surface. Being discovered, or carrying a contribution, grants
  nothing.
- **Each entry is read on its own.** The contribution carries its looks and
  templates as a list of entries the host reads one at a time, so a look or
  template it cannot read (an unknown token, a block kind, or a schema version
  newer than the host's) never withholds the skill's other looks, templates,
  recipes, layouts, or presentation rules, or its part in a refresh. The
  host reads at most 32 entries of each kind from one skill. Because the
  contribution's own decoder takes any entry in those lists, an author checks
  each one with `decodeCanvasSkillLook` and `decodeCanvasSkillTemplate` from
  `@octant/plugin-api/canvas-skill`, which hold it to the schema the host
  reads it with, so a misspelt token fails for the author rather than going
  missing.
- **Looks and templates pass the person's checks.** `canvasSkillLooksFromAdmitted`
  and `canvasSkillTemplatesFromAdmitted` take each look and template of the
  admitted skills, skip one that takes the id of one of Octant's own looks or
  recipes or repeats an id the skill already listed, and take at most eight of
  each from one skill and 32 of each from every skill together. The server holds a look to the
  checks a kept look passes (`checkCanvasLook`, every look token named, hex
  colours, a named scheme), removes its Project faces, and refuses a look
  named as one of Octant's own. It strips a template's blocks as a kept
  template is stripped, checks the result as a Canvas definition at the
  template's own schema version, and refuses a template with a recipe's
  title. What fails, and what is past a limit, is left out with its reason
  (`unreadable`, `duplicate`, `reserved`, `failed-checks`, or `over-limit`),
  so one bad entry does not withhold the rest. The server logs each entry it
  leaves out once, by its skill, kind, place in the list, id, and reason,
  never what the entry holds. It remembers only what the latest listing left
  out, so an edited skill's entries are logged anew and the old ones forgotten.
- **Nothing is kept for the skill.** Offered looks and templates are never
  journaled. The host re-reads them for each library listing under ids
  derived from the skill and the entry's own id, so turning the skill off,
  distrusting it, or removing it takes them away. A Canvas that wears one, or
  was made from one, holds its own copy. Wearing or starting from one goes
  through the person's own library routes. An agent cannot list, wear, or
  keep one.
- **Where a contribution comes from.** The contribution travels on the
  skill's record from the source that publishes it. Folder discovery reads
  only `SKILL.md`, and a skill's digest covers only that file, so a folder
  skill carries no contribution yet: reading another file from its folder
  would change what a trusted skill offers without changing the digest its
  trust was given for.

# ACP agent runtimes

This specification owns the shared Agent Client Protocol (ACP) runtime stack,
managed-home and session persistence rules, usage accounting, registry
coverage, the Google Antigravity profile, user-added ACP agents, and profile
probing rules. Shared provider runtime rules live in
[Provider runtimes](provider-runtimes.md); capability reporting lives in
[Provider capabilities](provider-capabilities.md), and confinement lives in
[Provider process confinement](provider-confinement.md).

Every ACP agent runs on one shared stack: `acpDriver.ts`, `acpProcess.ts`,
`acpProtocol.ts`, `acpEventMapper.ts`, and `acpManagedTools.ts` in
`apps/server/src/providers`. A vendor is a profile in two halves. Its row in
`ACP_AGENT_PROFILES` (`packages/contracts/src/acpAgentProfiles.ts`) says what
the rest of Octant knows before it runs: name, executable, version probe,
authentication postures, key label, sign-in guidance, update command, and
bundled-plugin serial. Its runtime profile in `acpProfiles.ts` holds its
version contract, launch argv, environment guards, managed-home layout,
host-profile reads and denials, project-root denials, mode mapping, and
capability quirks. A new agent is those two halves, its logo, and
conformance evidence: the driver kind, schemas, commands, discovery,
bundled plugin, labels, and Settings forms are derived from the row, and the
compiler asks for the runtime profile and for the agent's entries in the
provider matrix and `acpProcess.test.ts` fixtures. It never adds a transport,
process supervisor, protocol client, or event mapper. Claude Code (Agent SDK), Codex
(app-server), OpenCode (native routes, ACP turns on 2.x), and Pi (RPC) keep
their own runtimes and do not move onto this stack, although the registry
lists ACP wrappers for them.

One ACP process belongs to one Octant session and is never shared. An
unknown required method, a malformed frame, a duplicate response id, an
uncorrelated approval, an impossible ordering or a contradictory outcome is a
protocol error; an unknown optional notification never promotes a
capability, and a version string alone proves nothing. A permission request
carrying only a tool-call id shows the latest description from that session
and grants nothing. A checkout thread journals the opaque provider session
reference before its first prompt and resumes with only the new message,
failing explicitly, never into a fresh session, when the reference is
missing or rejected. A configured provider CLI is always the provider-owned
executable at its stored absolute path: Octant never copies, downloads,
replaces or bundles a duplicate binary, stores no provider token and needs no
second login, except for a registry agent the person's own Install step puts
in Octant's managed folder. Reusing a host profile exposes only allowlisted
profile paths; roots, temporary state, network, tool callbacks, approvals and
confinement stay app-managed.

## Images and long lines

An attached image goes to an agent that takes them as an `image` block in
`session/prompt`, in base64. An agent repeats it back as one
`user_message_chunk` update, one block to a line: Mistral Vibe 3.1.5 repeats
the whole image in the turn that sent it and again on `session/load`, and
OpenCode 2.4.2 repeats its own smaller re-encoding on `session/load`
(measured against a local model: a 5.9 MB image came back as a 7.8 MB line
from Vibe and a 3.6 MB line from OpenCode). The transport's line bound is
therefore 1 MiB for what an agent says of its own, plus one attachment of the
largest size Octant hands a provider, in base64, about 36 MiB in all. A flat
1 MiB ended the transport on any such line, which failed the turn on Vibe,
the resume of every agent that resumes through `session/load`, and the read
of an earlier session's conversation. The allowance is flat, not what Octant
sent this process as it is for Codex and Pi, because a `session/load` runs in
a new process that was sent nothing. A session made outside Octant with a
larger image still fails its read, and imports nothing.

## Where an agent message ends

ACP gives an agent message no ID and no end, and a turn's text is stored as
one string. The mapper takes a tool call or tool call update as the end of
the agent's message: the first text after one starts a new paragraph, unless
the text so far ends in a line break or the new text starts with one.
Thought, plan, and usage updates end nothing. Rationale: without the break,
an agent's note before a tool step and its text after it read as one
sentence. Turns recorded before this rule keep their text as stored.

Claude Code and OpenCode follow the same rule from their own signals, because
neither puts a break between one agent message and the next. For Claude Code
a tool-use block or a tool result ends the agent's message. For OpenCode a
tool part or a tool event ends it, and text that continues a part already
streaming is never broken. Codex names each agent message, so its mapper
breaks between any two. The Octant Harness sends one request per agent
message, so the first text of a later request in a turn starts a new
paragraph, under the same line-break exception; the history the model reads
keeps each message as sent. Pi passes an agent's text on as sent.

## ACP agents run as themselves

The 2026-12-11 provider policy keeps ACP agents on the shared bridge with
their native setup. The [Mistral Vibe profile](provider-runtimes.md#mistral-vibe-surface)
also uses its own versioned command, session and review behavior on that bridge.
Every ACP agent's account and thread switches work as
the other providers' do, and a trusted Project loads that Project's own files
in folder and checkout threads outside Plan. Every Project the person added is trusted
outside Strict; under Strict only one whose code the person allowed (maintainer
decision, 2026-11-18). Each profile's `nativeSetup` releases what its launch
otherwise holds back, and its `nativeSetupSupport` reports only those
features:

- **A trusted Project.** The profile's `forbiddenRootEntries` become
  readable, so the agent loads the Project's skills, settings, MCP servers,
  hooks, plugins, and agent files as it does on its own, under its own folder
  trust where it keeps one. Each agent's entries are listed in
  `PROJECT_CODE_ENTRIES` (`packages/domain/src/projectCodeTrustPolicy.ts`),
  so the Strict prompt names them; a test holds the two lists together, and
  another that no profile holds back a Project instruction file.
  Gemini CLI and Qwen Code start in a trusted Project instead of refusing it.
  Grok Build's `trusted_folders.toml` becomes readable, so its own trust list
  decides; Grok reads a Project's instructions only in a folder that list
  trusts, so a folder the person never trusted in Grok gets none (not
  built: telling Grok the folder is trusted at launch).
- **Nothing held back outside Strict.** Outside Strict a session that carries
  the person's setup holds back none of the profile's `forbiddenRootEntries`,
  `hostDeniedEntries` or home `forbiddenEntries`, in every thread, Plan and
  text included, and Gemini CLI and Qwen Code start in every Project
  (`acpLoadsAllOwnSetup` in `apps/server/src/providers/acpProfiles.ts`,
  maintainer decision, 2026-11-21, as Google Antigravity's profile already
  did). Plan stays read-only through its OS wall. The profile's environment
  guards still follow its `nativeSetup`. Under Strict, in Plan, in text threads and
  in a thread whose Project's code is not allowed, every entry the setup does
  not release stays held, and the two refusals stay; so they do outside
  Strict for an account or thread whose person turned the setup off.
- **The person's own home.** Kimi Code reads its home `AGENTS.md` with any of
  the setup, `skills` with skills, `mcp.json` and `plugins` with tool servers,
  and `hooks` with hooks (never in text threads or Plan). Kilo unsets
  `KILO_DISABLE_EXTERNAL_SKILLS` with skills. Grok Build unsets its external
  compatibility guards (`GROK_CLAUDE_*_ENABLED` and `GROK_CURSOR_*_ENABLED`)
  for skills, tool servers, and hooks with the matching switches, and unsets
  `GROK_SUBAGENTS` and `GROK_CURSOR_AGENTS_ENABLED` when subagents run;
  `GROK_CLAUDE_AGENTS_ENABLED` scans `CLAUDE.md` project instructions and is
  never held back.
- **Instruction files.** A Project's instruction text is never held back:
  fx reads the Project's `AGENTS.md`, and Mistral Vibe its Project context
  (no `VIBE_INCLUDE_PROJECT_CONTEXT` guard), in every thread, with or without
  the person's setup, Strict and Plan included.
- **Not lifted.** Kilo's and Devin's managed configuration stays, because it
  carries the level's permission and the agent or mode Octant selects, which
  the person's own configuration would replace; so their home configuration
  and Devin's own subagents stay off, and Kilo's other Project configuration
  stays off because no Kilo release was read for the files it would load.
  What an agent reads from its own profile folder by itself (Goose's, Gemini
  CLI's, GitHub Copilot's, Cline's, Qwen Code's, GLM Agent's, and Grok
  Build's) loads as before; the switch cannot hold it back, so it is not
  reported as a setup feature.

Each agent's own subagents run in folder and checkout threads outside Plan, at every level
there, wherever the person's setup carries them (maintainer decision,
2026-11-14), as Mistral Vibe's do; Plan and text run none (`acpSubagentsRun`).
Octant releases the switch it holds: Grok Build's `GROK_SUBAGENTS` guard, and
Devin's `subagents_enabled` in its managed configuration; these two report the
`subagents` feature. The others keep no switch Octant sets, so their own
subagents run as they always did and are not reported as a setup feature. A
permission request that names a call Octant never saw is a subagent's: in a
session whose subagents run it is shown through the ordinary approval path as
"An agent <agent> started asks to run a tool. <agent> doesn't say which." with Allow
and Deny under the thread's level, instead of failing the turn; in Plan and
text threads it still fails the turn. Vibe names the child's session and
[Antigravity](#google-antigravity) reports a delegation batch. Both are
observations. The driver cannot dispatch a child on the host's behalf, so
`nativeChildAgents` stays unavailable for every ACP agent. The first
such request for a call Octant never saw journals a child run keyed by that
call, before its approval card: it says "<agent> is running an agent.
Octant cannot see its tool calls or when it ends, only the approvals it asks
for.", as a Mistral Vibe custom-agent run says what Octant cannot see, and it
marks the thread as having read outside content under `hosted-tool`, since
the subagent may have done so unseen (maintainer decision, 2026-11-14). A
later request naming the same call adds only its card. The run stays shown
as running, because nothing reports its end.

Kimi Code's own slash commands run in every thread, text threads and Plan included, as
in its own app (maintainer decisions, 2026-11-14 and 2026-11-16; built). No
reviewed command inventory gates a release (maintainer decision, 2026-11-21;
built): whatever commands a release lists, the readiness check keeps the
listing and passes, and a prompt opening with `/` runs a command the session
listed, or the readiness check listed until the session lists any, at every
level (`listedCommandsOnly`); an unlisted one is refused before it reaches the
agent. In
Plan and text threads the session's own mode, set for the level, decides what a
command such as `update-config` may do. The earlier refusal everywhere was
Octant's default, not a protocol limit: ACP carries the command as prompt
text.

## The home an ACP agent runs on

Outside Strict an ACP agent runs on the person's real home, with the host's
`HOME` and XDG folders, so its commands find `~/.gitconfig`, `~/.ssh` and
`~/.npmrc` as the person's own do (maintainer decision, 2026-11-25; built,
`acpRunsOnOwnHome`). Three things must all hold:

1. The session carries the person's setup (`acpLoadsAllOwnSetup`).
2. The launch has no Octant sandbox.
3. The agent's session store is the same place on both homes, and a confined
   launch can write it.

Every other launch keeps the profile's managed home: Strict, a session whose
person turned the setup off, text threads, Plan, a kept or chosen sandbox, and a
readiness check. The managed home holds an agent's own configuration back and
is the one home folder Octant's sandbox opens for writing. A profile's own
variable for the agent's data folder (`GEMINI_CLI_HOME`, `COPILOT_HOME`,
`VIBE_HOME` and the like) applies on either home, and is what keeps the
agent's sessions in one place.

The managed home sits under Octant's provider data, which every confined
launch is denied but for its own account home; the launch names the managed
home as its own account path, so it is reopened even when it is also the bound
root. A readiness check binds it as the root, and a bound root is never counted
as an account home, so before this Mistral Vibe could not start under the
check ("PermissionError: [Errno 1] Operation not permitted", Vibe 3.1.5,
2026-12-01) and never passed one.

Rationale for the third condition: one thread alternates between the two
homes (plan then act, act then plan, a level that adds a sandbox, a thread
older than this rule). An agent whose sessions follow `HOME` or an XDG folder
answers `session/load` on one home as if the session written on the other
never existed, which parks the thread as a stale resume for good. So no
thread changes its session location between launches.

Not built yet: Devin, Goose, fx and any added ACP agent on the person's real
home. They keep the managed home on every launch, as before
(`sessionsFollowHome`), because nothing confirmed can pin their session
stores to one place. In the table, class 1 is a store independent of the
home, class 3 a store that follows the home with nothing confirmed to pin it,
and class 4 a store whose place is not confirmed.

| Agent                                                | Where sessions live                                                   | Controlling variable or flag                                                                      | Source and release                                  | Class | Real home outside Strict     |
| ---------------------------------------------------- | --------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------- | --------------------------------------------------- | ----- | ---------------------------- |
| OpenCode 2 (ACP)                                     | `$XDG_DATA_HOME/opencode/opencode.db`                                 | `XDG_DATA_HOME`; the profile sets neither it nor `HOME`                                           | Installed binary 2.4.1                              | 1     | Yes                          |
| Kilo                                                 | Under `$XDG_DATA_HOME/kilo` (database location inferred, unconfirmed) | `XDG_DATA_HOME`; the profile sets no home variable                                                | Vendor source on main, read 2026-11-25              | 1     | Yes                          |
| Devin                                                | `$XDG_DATA_HOME/devin/cli/sessions.db`                                | Follows `HOME`; `DEVIN_SESSIONS_DIR` exists from 3000.11.92, layout unconfirmed                   | `devin acp --help` 3000.14.30821; vendor changelog  | 3     | No                           |
| Mistral Vibe                                         | `$VIBE_HOME/logs/session`                                             | `VIBE_HOME` points to a private config from 3.2.0. Sessions stay in the original profile          | Installed source 3.1.4 and 3.2.0                    | 1     | Yes                          |
| Kimi Code                                            | `$KIMI_CODE_HOME/sessions/...`                                        | `KIMI_CODE_HOME`, set to the real `~/.kimi-code`                                                  | Vendor "Data locations" page, read 2026-11-25       | 1     | Yes                          |
| Grok Build                                           | `~/.grok/sessions`                                                    | `GROK_HOME`, set to the real `~/.grok`                                                            | Bundled guide, 1.0.92                               | 1     | Yes                          |
| Goose                                                | `$XDG_DATA_HOME/goose/sessions/sessions.db`                           | Follows `XDG_DATA_HOME` and `HOME`; only `GOOSE_PATH_ROOT` moves it, with configuration and state | Vendor source on main, read 2026-11-25              | 3     | No                           |
| GLM Agent                                            | `ACP_GLM_SESSION_DIR`                                                 | Set to the managed path on every launch                                                           | Its README and source on main, read 2026-11-25      | 1     | Yes                          |
| Gemini CLI                                           | `<GEMINI_CLI_HOME>/.gemini/tmp/<project>/chats`                       | `GEMINI_CLI_HOME`, set to the real home                                                           | Vendor source on main, read 2026-11-25              | 1     | Yes                          |
| GitHub Copilot                                       | `$COPILOT_HOME/session-state`                                         | `COPILOT_HOME`, set to the real `~/.copilot`                                                      | GitHub CLI configuration reference, read 2026-11-25 | 1     | Yes                          |
| Cline                                                | `$CLINE_DATA_DIR/sessions`                                            | `CLINE_DATA_DIR`, set to the real `~/.cline/data`                                                 | Vendor source on main, read 2026-11-25              | 1     | Yes                          |
| Qwen Code                                            | `<QWEN_HOME>/projects/<cwd>/chats`                                    | `QWEN_HOME`, set to the real `~/.qwen` (unconfirmed on the 0.23.0 minimum)                        | Vendor source on main, read 2026-11-25              | 1     | Yes                          |
| fx                                                   | `$HOME/.fx`                                                           | None                                                                                              | The profile's own probe note, 0.0.10 and 0.0.13     | 3     | No                           |
| Google Antigravity                                   | Under `~/.gemini` (exact subfolder unconfirmed)                       | `GEMINI_HOME` or `--gemini-dir`; the profile sets no home variable                                | `agy acp --help` 1.5.13                             | 1     | Yes                          |
| Added agent (any ACP)                                | Unknown                                                               | Unknown                                                                                           | Not confirmed                                       | 4     | No (managed home, as before) |
| Pi (not an ACP agent; [Pi](provider-runtimes.md#pi)) | `<managed Pi home>/sessions`                                          | `--session-dir` on every launch                                                                   | `pi --help` 1.6.0                                   | n/a   | Yes                          |

Two caveats. If the person exports `XDG_DATA_HOME`, the OpenCode, Kilo and
Devin stores differ between a Strict and a non-Strict launch, as they did
before this rule. A Mistral Vibe `save_dir` that starts with `~` in the
person's own configuration would follow `HOME`.

A [provider terminal](workspace.md) for an ACP agent (only Gemini CLI and
Google Antigravity have one) opens on the same home a turn of that thread
runs on: the thread's own setup decides it, a kept sandbox counts only at
Full access, and a chosen sandbox policy closes the terminal's environment as
it does for turns.

## Approvals kept for the session, and steering

Decided (maintainer decision, 2026-11-21; built): both apply to every ACP
agent, shipped profile or added.

- **Allow always.** Where a permission request offers the agent's own
  `allow_always` option and the person answers Allow for this session (which
  a card offers only where approvals are kept for the session, permission
  persistence `current-session`), the answer chooses it, so the agent stops
  asking for that call as Octant itself would. A one-call answer
  (`scope: "once"`: Allow once, on a helper's card too, and an automatic
  reviewer's)
  and persistence `project-default` choose `allow_once`. Every ACP driver
  (shipped profile or added agent) is given the host's default persistence
  for an answer that names none; one built without it fails closed to
  `project-default`. A checkout thread keeps its own persistence, as
  [The thread's own persistence](#the-threads-own-persistence) describes.
  Offered
  `allow_always` with no `allow_once`, any other approval is refused and
  nothing is sent, and where a helper run keeps no answers such a request is
  denied without asking anyone, as described for [Google Antigravity](#google-antigravity). A plain allow is
  such an approval, so a reader that is not shown Allow for this session (an
  older client, a row that answers in place) can only deny the ask, and the
  refusal names Allow for this session and where to give it. The refusal
  protects two hard lines ([Architecture](../architecture.md#overview-and-principles)):
  providers report capabilities honestly and fail closed, because the agent
  offers no one-call answer, and a phone or web client never exceeds what the
  person allowed on the host, because `allow_always` keeps more than a
  one-call allow. Before this, only
  Google Antigravity chose it.
- **Steering.** A profile whose agent folds a second `session/prompt` into
  the turn already running (`steersMidTurn`; Google Antigravity, per
  Google's ACP guide) offers the provider SDK's `steer`: the note goes as
  another `session/prompt` on the same session, as text only, while the
  first is still open, and its events continue on the same Octant turn.
  The turn ends when the last open prompt answers: an earlier prompt's
  answer, whatever its stop reason (the agent may end it `cancelled` once
  the note takes over), is part of the turn, and the last answer decides
  completed, interrupted or failed and settles the turn's usage (its token
  counts stand for the turn; an earlier answer's are not added, while a
  cost read from the session's running total still covers both). A prompt
  that fails ends the turn at once. `steer` answers `unsupported` with no
  turn running, while compacting, for an empty note, and for a note that
  opens with `/`, which would run an agent command no review admitted.
  The host steers through it where it steers any runtime: a person's note
  to a running child run, a finished child's result into a running parent
  turn, and a message the person sends into a running folder or checkout thread
  (maintainer decision, 2026-11-21; the queue offers it,
  [Architecture](../architecture.md#persistence)). Every other ACP agent
  offers no `steer`, so those wait for a turn of their own, and a prompt
  `send` delivers while a turn runs is refused for every ACP agent; a
  person's message to such an agent's running thread waits in the host's
  queue for the next turn. Rationale: other ACP
  clients either steer this way or cancel the turn and resend; cancelling
  would discard the work under way, and an agent that does not take a
  second prompt would fail the turn, so the flag is per profile.

## The thread's own persistence

A checkout answer carries the thread's own permission persistence through the
provider SDK, so the host's default neither widens nor narrows it (built, for
every provider). A thread set to `project-default` sends each answer as a
one-call answer. A thread set to `current-session` sends an allow the person
chose to keep (Allow for this session) with
`ProviderApprovalAnswer.persistence`, and every other allow as a one-call
answer; a driver uses the persistence in place of the host's default: an ACP
agent gets its `allow_always`, Codex is answered `acceptForSession` (from its
own sandbox only outside Strict, above), and Claude Code's gate reuses the
answer, so the runtime is not asked again for the same action while that
session lives. Claude Code's reuse is the live session's and is not carried
into the session a later turn resumes. A folder thread keeps an answer the same way
under the host's default: where it is `current-session` a plain allow is
sent as a one-call answer, and where it is `project-default` an allow names
neither, as before.

A driver says which asks it can keep with the `approval-request` event's
`sessionAnswer` (`offered`, or `only` where the agent offers no one-call
answer), set only where a kept allow changes a later ask: Claude Code when the
answer can be reused for the same call, the ask carries `sessionPermissions`,
or it asks for a folder outside the working directory, never on a level
change; Codex except a `permissions` ask, an ask outside the Project and any
ask under Strict in Codex's own sandbox; an ACP agent when it offers
`allow_always`. OpenCode and Pi never set it. The host copies it into the
ask's `answers.session` (a helper's into `approvalAnswers` beside its
session's asks) only where answers are kept for the session where the
ask stands, and sends persistence only for an ask that offered it; a
conforming driver remembers nothing for the session otherwise
(`runApprovalAnswerConformance`). A kept answer ends with the provider
session. A level change stops a kept session before the next turn, so its
kept answers end with it. Where keeping an answer allows more than the call
asked about, the event's `sessionDescription` says so, and the host shows it in
place of `description` only on a card that offers the longer answer. Within a Claude Code turn that enters Plan in
place, the gate refuses whatever Plan would not hold before it reuses a kept
answer, in its tool hook as well as its permission callback.

`scope: "once"` wins over it: a reviewer's answer, one on a child
run's behalf that the person did not choose to keep, and one given after the setting changed mid-turn
still hold for one call. Anyone who may answer the ask may keep it for the
session; where an agent offers only `allow_always`, anyone who may answer
approves it with Allow for this session. A denial carries none. A driver that cannot hold an
answer to the session keeps asking: OpenCode is answered `once`, because its
`always` covers a pattern wider than the approved call and outlives the
session, and Pi has no remembered answer. The Octant Harness remembers its
own session answers and reads no persistence.

A refusal may carry the answerer's reason (`ProviderApprovalAnswer.reason`,
read only on a denial). Claude Code adds it to its deny message and answers
`{ reasonDelivered: true }`, so the host journals the reason as the
answerer's message on the asking turn. Codex, ACP agents, OpenCode and Pi
take no reason with a denial and answer nothing, so the answering client
sends the reason as its next queue message
([Drafts and accepted messages](thread-data.md#drafts-and-accepted-messages)).

A runtime process kept between turns that may hold session answers never
serves the thread's next turn once it is set to `project-default` (a running
turn keeps the setting it started with): the acquire input names the thread's
setting, which the Codex lease and the retained ACP session take into account.
While another thread of the folder still runs on the old Codex process, the
switched thread's next turn waits briefly and then reports the conflict, as
after a level change. An agent outside Strict follows the host's setting the
same way when its session starts or resumes. Octant ends the process; what an
agent itself saved under `allow_always` is the agent's own. Both fields are optional, so a driver
that ignores them follows the host's default as before, and
`runApprovalAnswerConformance` holds a driver to these rules.

## Own sandboxes checked and not switched

Under [Providers run in their own sandbox](provider-confinement.md#sandbox-and-confinement-matrix)
an agent's own sandbox replaces Octant's profile only where it keeps other
providers' sign-ins unreadable: one provider never reads another's
credentials, Strict or not, as OpenCode's launch outside Strict keeps the
Provider sign-ins group refused (`protectedFiles: "provider-sign-ins"`).
No agent below was switched to its own sandbox. Each keeps Octant's profile
wherever a launch below Full access has one: in text threads and Plan, under Strict,
with a kept or chosen sandbox, and where the agent cannot hold the level
itself. Any other folder or checkout launch outside Strict starts with no Octant
sandbox, on the agent's own approvals
([Sandbox and confinement matrix](provider-confinement.md#sandbox-and-confinement-matrix)).

- **Gemini CLI** 0.68.0 runs each tool command in its own sandbox when
  `security.toolSandboxing` is set (Seatbelt on macOS, Bubblewrap on Linux),
  and a command that needs more raises a `sandbox_expansion` confirmation
  its ACP server sends as `session/request_permission`. Its sandbox reads
  every file but the Project's `.geminiignore` entries: no setting takes a
  deny list Octant could write (`tools.sandboxAllowedPaths` only widens),
  and an expansion can widen reads to any path, so `~/.codex/auth.json` or
  another provider's managed home would be readable.
- **Qwen Code** 0.27.4 relaunches itself, ACP included, under `sandbox-exec`
  when `QWEN_SANDBOX` names it, but every built-in Seatbelt profile it ships
  allows all reads (`permissive-*` allow everything, `restrictive-*` keep
  `(allow file-read*)`), and a custom profile is read only from the
  Project's `.qwen` folder, which Octant does not write. On Linux its sandbox
  is Docker or Podman, which Octant does not start.

- **Copilot CLI** 1.0.112 has a command sandbox (its MXC layer: Seatbelt on
  macOS; Bubblewrap with a private network namespace on Linux, needing
  `slirp4netns`, `iptables` and `/dev/net/tun`) and a per-command bypass.
  Its help says `--sandbox` enables it for one session, but `copilot --help`
  on 1.0.112 does not list that flag, the setting otherwise lives in the
  person's own `settings.json`, which Octant does not write, and whether a
  bypass reaches an ACP client as a permission request needs a signed-in
  probe. It keeps Octant's profile.
- **Cursor** has no probed release on this stack, so it keeps Octant's
  profile wherever it is added as [any ACP agent](#any-acp-agent).
- **Grok Build** 1.0.77 applies its own sandbox to its own process
  (Seatbelt on macOS, Landlock on Linux), so inside Octant's Seatbelt profile
  it would nest one Seatbelt profile in another, which macOS refuses:
  `GROK_SANDBOX=off` keeps the person's `[sandbox] profile` from making it
  try. Switching to Grok's own sandbox outside Strict was checked and not
  done: its built-in profiles log a warning and run unenforced where the
  kernel cannot apply them, write only the folder Grok starts in (not the
  Project's extra folders), and the custom profiles that refuse to start
  when they cannot be applied live only in the person's `~/.grok/sandbox.toml`
  or the Project's `.grok/sandbox.toml`, neither of which Octant writes; no
  per-command grant reaching an ACP client could be read from the release.

## Usage an ACP agent reports

Every ACP agent records its usage in Octant (maintainer decision,
2026-11-20). A profile that names a reviewed reading (`usageVersions`:
Mistral Vibe 3.0.3, whose figures are cumulative, under
[Mistral Vibe surface](provider-runtimes.md#mistral-vibe-surface)) is read only by that rule,
on those releases and, unverified, on every later one
([Probe before a profile ships](#probe-before-a-profile-ships)). Every other agent, built-in or added, is read
by ACP's standard usage, and its probe declares `usage: "supported"`
(`acpTurnUsage` and `finishAcpReportedTurn` in
`apps/server/src/providers/acpUsage.ts`). The schema is ACP's unstable
`Usage`, `UsageUpdate` and `Cost` as published in
`@agentclientprotocol/sdk` 2.8.0 (`schema/v1/schema.unstable.json`).

- **Tokens.** The `session/prompt` reply's `usage` is "token usage for this
  turn" and is the turn's figure, emitted once, before the turn's terminal
  event. Its `totalTokens` is the "sum of all token types", and the schema
  does not say whether `inputTokens` already counts `cachedReadTokens` and
  `cachedWriteTokens`, or whether `outputTokens` already counts
  `thoughtTokens`. The total decides: Octant takes the first reading whose
  parts add up to it, every type disjoint first (as the schema's sum
  describes), then cache inside input and thought inside output, then each
  mixed nesting. Octant's input is all input, cached or not, kept also as
  cache reads and writes, and its output counts thinking, with
  `thoughtTokens` kept as its reasoning part (`reasoningTokens`), as every
  provider's usage reads it: a spend reservation settles at input plus
  output and never adds reasoning a second time. A reply whose
  parts fit no reading, or with no total (the schema requires one) and no
  reviewed rule for that (`turnUsageWithoutTotal`), reports nothing.
- **Context.** A `usage_update`'s `used` of `size` during the turn becomes
  the turn's context reading; an update from an earlier turn is not carried
  into a later one.
- **Cost.** `cost` is the session's cumulative cost. A turn is charged what
  it grew by since the last settled turn, so an update that arrives after a
  reply is charged to the next turn rather than lost. A turn with no cost
  update since the last settlement is left without a provider cost rather
  than charged zero, so the ledger estimates it. The next cost update then
  grows across that turn as well, and charging it to one turn would count
  the estimated turn twice: that turn is left without a provider cost too
  (it is estimated), its update only resets the baseline, and exact
  charging resumes on the turn after it. An update restating the same
  total charges zero. A
  session Octant opened
  with `session/new` starts from zero; one it loaded or resumed is priced
  from the second cost it sees, and a cost the agent reports while
  `session/load` or `session/resume` runs counts as the first (Octant reads
  usage updates from before it opens the session). Only `currency: "USD"` becomes `costUsd`;
  another currency or unit ("credits"), a cost that fell or a changed unit
  leaves the turn without a provider cost, so the ledger estimates it or
  refuses a money ceiling as unknown spend.
- **No report.** A reply without whole counts records the turn as
  unreported. Because the capability is supported, a money or token
  ceiling refuses after such a turn as unknown spend, as for any measuring
  provider, where it used to leave ACP turns out as Not measured.
- **Failed turns.** A turn's consumer stops reading at its failure, so a
  failure the driver raises mid-turn (a protocol fault, a refused question,
  an undeliverable form answer) or a rejected prompt first offers the usage
  observed so far. Only a pinned reading has any before the reply (its
  cumulative snapshots since the turn began, and none until the agent sends
  a snapshot after the turn began, so a turn that failed first records
  unreported rather than zero); a standard agent's failed
  turn records unreported, and its reply, if one still comes, settles the
  session cost so the next turn is charged only its own share.

Not verified: the schema also calls these figures "total ... across all
turns", and Mistral Vibe's reply is cumulative. An unpinned agent whose
reply is cumulative would be over-counted, and the usage contracts carry no
confidence marker to flag that per row; a profile pins its reading once a
probe shows otherwise. Each built-in profile's reply shape remains a
live-probe check.

## What an ACP agent cannot do

These are upstream ACP protocol or agent ceilings — Octant reports them as
absent or unsupported honestly rather than imitating them or tracking them as
unfinished Octant work (maintainer decision, 2026-12-11):

- **Requested compaction depends on the profile.** ACP has no shared
  compaction method. [Vibe 3.2.0 and later](provider-runtimes.md#mistral-vibe-surface)
  and [Antigravity 1.5.30 and later](#google-antigravity) can run an advertised
  `/compact` command with profile-specific confirmation. Other agents report
  `runtime-cannot-compact` and the thread explains why the action is absent.
- **Opaque history.** The agent keeps its own conversation and says nothing
  about what it keeps or drops, so `promptRetention` is absent and Octant
  never estimates the window. Resume is `precise` only where the agent
  advertises `loadSession` or session resume.
- **No `stopChildAgent`, built-in search toggle, or structured tool payloads.**
  ACP does not define a `stopChildAgent` RPC, a switch for an agent's built-in
  web search, or structured tool-call input/output payload events, and several
  ACP CLIs keep private folder-trust lists or omit non-mutating telemetry
  flags. Octant surfaces those limits honestly in its capability readouts.

An agent whose shell runs in-process and sends no `session/request_permission`
or `terminal/*` request before a command leaves Octant nothing to ask about.
Its profile sets `shellWithoutRequest`, and a folder or checkout session at Guarded
or Reviewed is refused as `unsupported` before its process starts, with a
sentence pointing to Full access; Full access runs it, and text threads and Plan have
no shell. Rationale: an approval Octant never sees is no approval, and
running it anyway would put a weaker guard under the level than the level
names. No
shipped profile sets it.

These are read from `ProviderRuntimeIntegration.context`, which the host
derives from the driver's reported capabilities
(`packages/domain/src/providerRuntimeIntegration.ts`); a renderer never
infers them from the driver kind.

Octant's tools reach an ACP session only through the session MCP bridge, and
only when the agent's `initialize` result advertises `mcpCapabilities.http`
(or the profile names a reviewed release that accepts it unadvertised, and
the running release is that one or later) and the
host is macOS, Linux or Windows (Linux built under
[Provider reach Octant no longer narrows](approvals.md#approval-policies),
maintainer decision, 2026-11-16; Windows under
[Windows launches](provider-runtimes.md#windows-launches)). A Linux launch reaches the bridge on the
shared host network, or through the egress forwarder's loopback relay for
the bridge's port alone when Network limits proxy it; a Windows launch has no
Octant sandbox and reaches it directly.
Otherwise the session reports app-managed tools `unsupported`,
and a session that is offered tools is refused before `session/new` rather
than started without them.

An ACP agent takes a file natively only as a prompt block its own
`initialize` result advertises (maintainer decision, 2026-11-14; any-type
attachments, 2026-11-16). With `promptCapabilities.image` every listed model
takes images, and each image goes as an ACP `image` content block after the
prompt text. With `promptCapabilities.embeddedContext` every listed model
takes documents (text, PDF and office files), and each goes as an embedded
`resource` block: its text as `TextResourceContents` when its bytes are UTF-8
text and it is not a PDF or office file, otherwise its bytes as
`BlobResourceContents` (a PDF stays bytes even when they decode), under an
`attachment:<id>/<name>` URI that names the attachment, not a path. ACP states
these for the agent, not per model. With `promptCapabilities.audio` every
listed model takes audio, and each recording goes as an ACP `audio` block
with its bytes in base64 (built, 2026-11-20). The
[Antigravity profile](#google-antigravity) also checks the selected model
before offering an embedded video. The probe reports
`nativeAttachments` supported when any of the three is advertised. In folder and checkout any other file (an
archive, a binary, or a document to an agent without embedded context) is
named by its path in the thread's attachments folder, which the agent's launch
confinement reads and never writes, at every level; an ACP `resource_link`
block is not sent, since the path in the message already reaches every agent.
In text threads a file the agent does not take natively follows a text thread's rule
([Plan and text tool parity](approvals.md#approval-policies)). An
attachment of a kind the agent advertised no block for is refused rather than
dropped; audio to an agent without the `audio` block goes as an embedded
resource where it advertises embedded context.

A turn's `session/prompt` has a budget of silence, not of total time (built,
2026-11-20; 15 minutes and the tool-call pause by maintainer decision,
2026-11-22): 15 minutes, restarted by every message the agent sends, and
standing still while the agent waits on an answer from Octant (an approval,
a question, a client request) or while a tool call it started in that
session is still running (a `tool_call` or `tool_call_update` that is
`pending` or `in_progress`; a native subagent runs as such a call). The clock
restarts from zero when the last running call completes or fails, and the
turn ending or being cancelled forgets calls left running. A turn that keeps
streaming is never cut; before, a fixed ten minutes failed long agentic turns
that were still working. It stays a hard cut-off in every thread, Strict or
not, because ACP agents do leave `session/prompt` pending forever after their
last output; the pause exists because a long build or subagent can be silent
for longer than any quiet budget while it is still working. The stalled-turn
limit is separate and unchanged. A session config option that is not a `select` (ACP also defines a
boolean toggle) is left out of what Octant reads, since Octant sets none,
instead of failing the whole `session/new`, load or update reply that
carried it.

## Registry coverage

Snapshot of the official ACP registry
(`https://cdn.agentclientprotocol.com/registry/v1/latest/registry.json`,
read from its source repository `agentclientprotocol/registry` at commit
`814a241`, 2026-10-25). **Shipped** has a profile; **probe next** needs the
live probe below before a profile ships; **blocked** will not ship as an ACP
profile for the stated reason. The registry command is its macOS
distribution. Since the 2026-11-21 maintainer decision a probe next agent may
also ship as an unverified profile without the live probe (below).

| Registry id               | Agent                      | Registry command                                       | Octant status                                                                                       |
| ------------------------- | -------------------------- | ------------------------------------------------------ | --------------------------------------------------------------------------------------------------- |
| `cline`                   | Cline                      | `npx cline --acp`                                      | Shipped (`cline`)                                                                                   |
| `devin`                   | Devin                      | `devin acp` (binary)                                   | Shipped (`devin`)                                                                                   |
| `gemini`                  | Gemini CLI                 | `npx @google/gemini-cli --acp`                         | Shipped (`gemini`)                                                                                  |
| `github-copilot-cli`      | Copilot                    | `npx @github/copilot --acp`                            | Shipped (`copilot`)                                                                                 |
| `glm-acp-agent`           | GLM Agent                  | `npx glm-acp-agent`                                    | Shipped (`glm`)                                                                                     |
| `goose`                   | goose                      | `goose acp` (binary)                                   | Shipped (`goose`)                                                                                   |
| `grok-build`              | Grok Build                 | `npx @xai-official/grok agent stdio`                   | Shipped (`grok`; Octant adds `--no-leader`)                                                         |
| `kilo`                    | Kilo                       | `kilo acp` (binary or `npx @kilocode/cli`)             | Shipped (`kilo`)                                                                                    |
| `kimi`                    | Kimi CLI                   | `kimi acp` (binary, Apple Silicon only)                | Shipped (`kimi-code`)                                                                               |
| `mistral-vibe`            | Mistral Vibe               | `vibe-acp` (binary)                                    | Shipped (`mistral-vibe`)                                                                            |
| `qwen-code`               | Qwen Code                  | `npx @qwen-code/qwen-code --acp --experimental-skills` | Shipped (`qwen`; Octant does not pass `--experimental-skills`)                                      |
| `opencode`, `opencode-v2` | OpenCode                   | `opencode acp` (binary)                                | Shipped as the native OpenCode driver, not an ACP profile                                           |
| `antigravity-acp`         | Google Antigravity         | `agy_acp_server.par` (binary)                          | Shipped as `antigravity` on the official `agy` CLI; adding the registry server points to it         |
| `junie`                   | Junie                      | `junie --acp=true` (binary inside `junie.app`)         | Listed for adding as any ACP agent; profile needs the probe                                         |
| `amp-acp`                 | Amp                        | `amp-acp` (binary)                                     | Listed for adding as any ACP agent; profile needs the probe                                         |
| `auggie`                  | Auggie CLI                 | `npx @augmentcode/auggie --acp`                        | Listed for adding as any ACP agent; profile needs the probe                                         |
| `factory-droid`           | Factory Droid              | `npx droid exec --output-format acp-daemon`            | Listed for adding as any ACP agent; profile needs the probe                                         |
| `autohand`                | Autohand checkout threads  | `npx @autohandai/autohand-acp`                         | Probe next                                                                                          |
| `bob`                     | Bob                        | `npx @ibm/bob acp`                                     | Probe next                                                                                          |
| `codebuddy-code`          | Codebuddy checkout threads | `npx @tencent-ai/codebuddy-code --acp`                 | Probe next                                                                                          |
| `cortex-code`             | Cortex checkout threads    | `cortex acp serve` (binary)                            | Probe next                                                                                          |
| `corust-agent`            | Corust Agent               | `corust-agent-acp` (binary)                            | Probe next                                                                                          |
| `dimcode`                 | DimCode                    | `npx dimcode acp`                                      | Probe next                                                                                          |
| `dirac`                   | Dirac                      | `npx dirac-cli --acp`                                  | Probe next                                                                                          |
| `harn`                    | Harn                       | `harn serve acp` (binary)                              | Probe next                                                                                          |
| `kimchi`                  | Kimchi                     | `kimchi --mode acp` (binary)                           | Probe next                                                                                          |
| `minimax-code`            | MiniMax checkout threads   | `npx @minimax-ai/code acp`                             | Probe next                                                                                          |
| `nova`                    | Nova                       | `npx @compass-ai/nova acp`                             | Probe next                                                                                          |
| `poolside`                | Poolside                   | `pool acp` (binary)                                    | Probe next                                                                                          |
| `sigit`                   | siGit checkout threads     | `sigit` (binary or `npx @smbcloud/sigit`)              | Probe next                                                                                          |
| `stakpak`                 | Stakpak                    | `stakpak acp` (binary)                                 | Probe next                                                                                          |
| `claude-acp`              | Claude Agent               | `npx @agentclientprotocol/claude-agent-acp`            | Blocked: Claude Code stays on the Agent SDK driver                                                  |
| `codex-acp`               | Codex                      | `npx @agentclientprotocol/codex-acp`                   | Blocked: Codex stays on the app-server driver                                                       |
| `pi-acp`                  | pi ACP                     | `npx pi-acp`                                           | Blocked: Pi stays on the RPC driver                                                                 |
| `cursor`                  | Cursor                     | `cursor-agent acp` (binary)                            | Listed for adding as any ACP agent; profile needs the probe                                         |
| `github-copilot`          | Copilot                    | `npx @github/copilot-language-server --acp`            | Blocked: Copilot ships through the Copilot CLI entry; the language server is not a coding-agent CLI |
| `agoragentic-acp`         | Agoragentic                | `npx agoragentic-mcp --acp`                            | Blocked: registry quarantine (postinstall script)                                                   |
| `crow-cli`                | crow-cli                   | `crow-cli acp` (binary)                                | Blocked: registry quarantine (initialize fails)                                                     |
| `deepagents`              | DeepAgents                 | `npx deepagents-acp`                                   | Blocked: registry quarantine (missing dependency)                                                   |
| `fast-agent`              | fast-agent                 | `uvx fast-agent-acp -x`                                | Blocked: registry quarantine (initialize times out)                                                 |
| `minion-code`             | Minion checkout threads    | `uvx minion-code acp`                                  | Blocked: registry quarantine (Python dependency)                                                    |
| `qoder`                   | Qoder CLI                  | `npx @qoder-ai/qodercli --acp`                         | Blocked: registry quarantine (initialize fails)                                                     |
| `vtcode`                  | VT checkout threads        | `vtcode acp` (binary)                                  | Blocked: registry quarantine (missing Windows builds) until it is lifted                            |

Decided (maintainer decision, 2026-11-16; Google Antigravity built, the
rest designed, not built): the probe
next agents Google Antigravity, Factory Droid, Junie, Amp and Auggie, and
Kiro, Trae and Muse (not in the snapshot above), are to become first-class
profiles, each through the probe below; Cursor's block is to be rechecked
against the current release and lifted if its reason no longer holds. Every
other agent can be added as [any ACP agent](#any-acp-agent).

The [public registry](https://cdn.agentclientprotocol.com/registry/v1/latest/registry.json)
snapshot of 2026-12-26 supplies the macOS Apple Silicon distributions for
`ACP_REGISTRY_AGENTS`. Google Antigravity 1.6.2 now lists
`antigravity acp --process-per-session`. Octant still directs that entry
to the built-in profile with its personal sign-in limits.

Factory Droid 1.42.0 (`droid exec --output-format acp-daemon`), Junie
4327.12.0 (`junie --acp=true`), Amp 0.14.0 (the third-party `amp-acp`
wrapper), Auggie 1.3.1 (`@augmentcode/auggie --acp`), Kiro 3.14.0
(`kiro-cli acp`), Muse Code 1.5.5 (`muse acp`) and Cursor 2026.12.23
(`cursor-agent acp`) remain optional agents. Their entries supply install
details only. A profile still needs the signed-in probe below. Trae remains
a local command.

Octant pins the npm package version for Factory Droid and Auggie. For binary
downloads it pins the archive and the registry's SHA-256 when supplied
(Google Antigravity, Amp, Kiro and Muse Code). Junie and Cursor have no
published checksum in the registry and install as unverified downloads.

fx ships as an ACP profile (`fx`) but is not in the registry.

fx is offered. Measured 2026-10-28 on fx 0.0.15, under the deny-default
Seatbelt profile, fx's HTTP pool aborts certificate loading when its read of
`/Library/Keychains/System.keychain` is denied, instead of falling back to
`/etc/ssl/cert.pem`, so it cannot reach the Vercel AI Gateway. `fxProfile`
therefore sets `readsSystemKeychain`, and a sandboxed macOS launch below Full
access gets one extra rule, `(allow file-read* (literal
"/Library/Keychains/System.keychain"))`, emitted after the Keychain and built-in
secret-file denials so neither overrides it; a path the person protects still
does. No other profile sets it, nothing grants a
write there, and the rest of `/Library/Keychains`, `~/Library/Keychains`, and
`/var/db/SystemKey` stay denied. The file is world-readable on macOS and its
item secrets are encrypted with the root-only SystemKey, so the read yields no
secret. `WITHHELD_BUNDLED_PROVIDER_DRIVERS` in
`packages/plugin-host/src/bundledProviderDrivers.ts` holds no driver; an entry
there keeps a driver out of the activation ladder while stored instances and
threads stay.

## Separate ACP account sign-in

**Separate account** (`isolated-account`) assigns the instance an
`account-<hash>` folder. Login, probes, terminals and turns all use that
folder as home and derive the XDG directories from it. The launcher removes
inherited credentials and account paths. The client sees a display path and
the host's sign-in capability in Settings. Neither belongs to configuration
commands, provider events or shared settings.

A local window or a directly paired Full device can choose **Sign in** or
**Change account** on these hosts. The selected host starts the fixed
command with the configured executable, the connection check's confinement
and its network guard. It opens no shell and grants no login keychain access.

| Separate account                                                                         | Host           | Sign-in                                                                                                                                                                                                                           |
| ---------------------------------------------------------------------------------------- | -------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| [Grok Build](https://docs.grok.com/build/cli/reference)                                  | macOS or Linux | `grok login --device-auth` prints either a 1.x verification page and code or a 2.0 direct browser sign-in URL.                                                                                                                    |
| [Kimi Code](https://www.kimi.com/code/docs/en/kimi-code-cli/reference/kimi-command.html) | macOS or Linux | `kimi login` can include the device code in the verification URL.                                                                                                                                                                 |
| [Kilo](https://kilo.ai/docs/getting-started/setup-authentication)                        | Linux          | `kilo account login --device` selects `KILO_ACCOUNT_BACKEND=file` for new logins. Kilo keeps an existing backend choice.                                                                                                          |
| [Devin](https://docs.devin.ai/cli/reference/commands)                                    | macOS or Linux | `devin auth login --force-manual-token-flow --process-model in-process` must offer a PKCE authorization code. A private pseudo-terminal delivers that code to the waiting CLI once. Older prompts asking for a token are refused. |

Kilo can commit the personal login and then request a second approval for
an organization. The same attempt displays the new code for the same page.
The first login is already in effect even if the person cancels the second
approval. Kilo requires **Add account** for another login while one is active.

Device codes go only to the provider's verification page. The adapter
matches the page to the selected agent and accepts only its device code
parameter. Devin's code goes in the other direction. The host retains
the [sign-in lifecycle and account checks](provider-registry.md#driver-policy-catalog-and-accounts)
through cancellation, expiry and disconnect. Standalone logout is unavailable
because these agents can also have a shared personal login.

Windows lacks the connection-check sandbox these flows rely on to keep
the login separate and prevent a browser opening on the host. Other
agents and hosts retain the quoted command for that account. A setup
wizard, a request for a durable token or a shared keychain entry cannot
be treated as a one-time browser code. The API key choices stay available
through the host credential broker where supported.

When the working directory is the assigned home, Kimi's `.kimi-code`
contains the login. The sandbox still blocks that folder's hooks, skills,
plugins, MCP configuration and instructions. A Project's separate
`.kimi-code` override stays subject to the Project rules.

## Grok Build

Grok Build (`grok`) runs unmodified as `grok agent --no-leader stdio` on
Octant's shared ACP stack, supporting both legacy 1.x npm releases and unified
2.0+ releases (`grok 2.0.31 (...) [unified]`):

- **Identity and version parsing.** Legacy 1.x reports `_meta.grokShell: true`.
  Unified 2.0+ reports `_meta.grokShell: false` alongside `authMethods`
  containing `grok.com` and `agentCapabilities._meta` carrying `x.ai/fs_notify`
  or `x.ai/capabilities`; both forms are verified at `initialize`. When
  discovery finds multiple `grok` binaries (such as an older 1.x install on
  `PATH` alongside a 2.x install in `~/.local/bin/grok`), `selectPreferredCandidate`
  prefers the highest semver release.
- **Modes, permissions, and Auto-review.** Grok Build 2.0 removed
  `bypassPermissions` from `session/set_mode`, offering `default` (Agent),
  `plan`, and `ask` (used for text threads), and carries per-session permission modes
  in `_meta` on `session/new`, `session/load`, and `session/resume`:
  `yoloMode: true` for Full access outside text threads, and `autoMode: true` for
  Grok's built-in Auto-review classifier when a Reviewed checkout thread selects
  the agent's own reviewer (`ownReviewerVersions: ["2.0.31"]`). Legacy 1.x
  keeps its `session/set_mode` mapping (`default`, `plan`, `bypassPermissions`).
- **Models, context windows, and switching.** Grok Build 2.0 returns
  `configOptions` (`model`, `reasoning_effort`) alongside per-model metadata in
  `models.availableModels[]._meta` (`reasoningEfforts`, `totalContextTokens`).
  Per-model reasoning levels take precedence over the session-wide active
  option so non-reasoning models do not inherit the active model's effort
  choices, and `totalContextTokens` populates discovered `contextLimit`. Model
  switching uses `session/set_config_option` (`modelSwitchVersions: ["2.0.31"]`)
  while 1.x keeps `session/set_model`.
- **Sessions, usage, and plan limits.** On 2.0.31+, warm sessions stay open
  between turns (`retainedSessionVersions: ["2.0.31"]`), tolerate delayed
  `usage_update` and `session_info_update` notifications while parked,
  reattach without replay via `session/resume` (with legacy `thinking` saved
  settings normalized to `reasoning_effort`, and `autoMode: false` verified to
  re-enable approval prompts when moving from Reviewed back to Guarded),
  support importing existing sessions via `session/list` + `session/load`
  (`importsSessions`), and lead slash commands as their own first prompt block
  (`commandLeadsPrompt`). Turn usage in `session/prompt` arrives under
  `result._meta.usage` (with `reasoningTokens` and `cacheCreationTokens`) and
  is read by `acpTurnUsage` for Grok only. Account plan limits come from
  running the unmodified `grok usage --json` command through a confined,
  sanitized launch pinned to the chosen account (`~/.grok` or the isolated
  account's `.grok`, stripping ambient Grok/Cursor credential variables and
  terminating the process group on timeout/cancel; zero prompts, zero tokens;
  `usedPercent` on the 0–100 scale; `payAsYouGo` modes `unlimited`,
  `noPersonalLimit`, and `limited`), cached in memory and invalidated
  immediately on authentication change. Standard `session/fork` is unsupported
  on 2.0.31 and `/compact` does not emit standard ACP reduction receipts, so
  neither rollback nor compaction is claimed.
- **Sign-in, terminal, confinement, and updates.** Both shared subscription
  accounts (`~/.grok`) and separate `isolated-account` instances support
  Settings sign-in via `grok login --device-auth` (handling both 1.x
  device-code pages and 2.0 direct canonical browser sign-in URLs on
  `cursor.com/api/auth/login` with `surface=grok-build`) and interactive
  Provider Terminal (`interactiveArgs: []`); shared subscription accounts also
  support Settings sign-out (`grok logout`). Strict runtime network rules allow
  `x.ai`, `grok.com`, `cursor.com`, and `cursor.sh`. `GROK_CONFIG` keeps
  `remote_fetch: false` on legacy 1.x and leaves `remote_fetch` enabled on 2.0+
  so the hosted model catalog loads, while `GROK_DISABLE_EXPERIMENTS=1`,
  `GROK_CAMPAIGNS=0`, `GROK_SHARED_DAEMON=0`, `GROK_MODEL_LIST_REFRESH=0`,
  `GROK_CURSOR_PROJECT_POLICY=0`, telemetry, feedback, and auto-updater guards
  remain closed. On macOS for Grok 2.0+, Octant unpacks any missing runtime in
  an offline, fork-free, exec-free Seatbelt step (walking multi-hop executable
  symlinks into empty isolated homes), locks `<GROK_HOME>/runtime`,
  `<GROK_HOME>/bin`, and `<GROK_HOME>/downloads` read-only, denies unlinking or
  renaming `<GROK_HOME>` and `<GROK_HOME>/agent-host`, denies pre-existing peer
  `agent-host/daemon-*.sock*` and `leader*.sock*` sockets, scopes proxied Unix
  sockets to `<GROK_HOME>/agent-host`, and in probes, folderless threads, and
  Plan narrows `process-exec` to `/bin/sh`, `/bin/bash`, `/bin/dash`, and exact
  verified literal `<GROK_HOME>/runtime/<sha256>/node/bin/node` paths (legacy
  1.x keeps fork and exec denied; Linux Bubblewrap keeps fork and exec denied
  and is not yet live-verified on unified 2.0). Subscription OAuth tokens are never
  extracted for Octant Harness; direct xAI API use in Octant Harness goes
  through the `xAI API` API-key preset (`https://api.x.ai/v1`).

## Google Antigravity

Built (maintainer decision, 2026-11-20): Google Antigravity is a shipped ACP
profile, `antigravity`, on Google's official CLI, `agy`, run unmodified as
`agy acp --process-per-session` with `AGY_CLI_DISABLE_AUTO_UPDATE=1`, in the
project directory. `--disable-telemetry` is added under Strict and while the
person keeps provider telemetry off, and the self-update guard is left out only
when the person lets providers update themselves outside Strict
([Provider channel switches](provider-runtimes.md#provider-channel-switches)).

It stays inside Google's terms. Official sources, read 2026-11-20 and again
2026-11-21:

- **The ACP guide** (`antigravity.google/docs/ide/extensions/acp`, "Other
  editors (ACP)") is the sanctioned path: any editor that supports ACP can run
  `agy acp`, which "talks JSON-RPC over stdin and stdout"; "Every client
  except Android Studio registers the same command: agy with the single
  argument acp", and "The agent, its tools, and your settings come from
  Antigravity CLI". Its flag list is `--add-dir`, `--agent`, `--sandbox`,
  `--dangerously-skip-permissions`, `--process-per-session`,
  `--ide-mcp-port`, `--login`, `--log-file` and `--disable-telemetry`; Octant
  passes only `--process-per-session` ("Required for HTTP MCP servers that
  your editor configures", which is how Octant offers its tools) and
  `--disable-telemetry`, both listed, and never
  `--dangerously-skip-permissions`. "Gemini models are available in every
  client. Third-party models are only offered to JetBrains IDEs (including
  JetBrains Air), Android Studio, Android Performance Analyzer, Zed, and
  Xcode", so Octant gets Gemini models alone and sends no other client's
  identity. Its sign-in methods are `oauth-personal` (a personal Google
  account), `oauth-business` (Gemini Enterprise), `gemini-api-key`
  (`GEMINI_API_KEY` in the agent's environment), `agent-platform` (formerly
  Vertex AI, Application Default Credentials) and `terminal-login`; `agy acp`
  reuses the credentials cached by an interactive `agy` session.
- **The FAQ** (`antigravity.google/docs/faq`, re-read 2026-12-01): forbids
  using Antigravity OAuth tokens/entitlements directly in third-party software
  outside the official runtime, modifying/bypassing the runtime, repurposing
  the harness as a raw model proxy for an external agent loop or inference
  backend, or sharing/pooling/reselling individual entitlements across multiple
  users; explicitly permits _"running the unmodified Antigravity harness
  through its supported interfaces ... including wrapping it with a third-party
  UI (for example, via Agent Client Protocol), calling it as a tool or subagent
  from another harness, using the Antigravity CLI in headless mode (`agy -p`),
  or configuring it through supported customization and extension mechanisms
  (such as custom agents, MCP servers, skills, rules, hooks, plugins, or
  supported prompt extensions)"_.
- **The Antigravity Additional Terms of Service** (`antigravity.google/terms`,
  re-read 2026-12-01): repeats the same explicit permission for running the
  unmodified Antigravity harness through supported interfaces (ACP UIs,
  subagent/tool calls from another harness, headless CLI, and supported
  extensions/hooks), still prohibits OAuth token extraction, raw-model-proxy
  repurposing, and multi-user sharing/pooling, and states that _"Violations may
  result in suspension of your Antigravity access with an appeal path for
  re-enablement. This will have no impact on your broader Google account."_
  Access _"through Gemini Enterprise (Google Cloud), Gemini Enterprise for
  Business or a Google Workspace subscription ..., or with an API Key in Gemini
  for business"_ remains governed by the administrator's accepted terms.

Octant is the ACP client the guide describes and does nothing outside it: it
never reads, copies or replays the CLI's OAuth credentials.

**Sign-in choice** (maintainer decision, 2026-11-22). Each `antigravity`
instance names how it signs in, in its provider Settings (Authentication) and
in Add provider:

- **Personal Google sign-in** (`provider-owned`), the default and the only
  behavior before this choice existed; an instance saved without a sign-in
  reads as this one. Octant passes nothing and calls no `authenticate`: the
  CLI uses its saved login. Settings and Add provider can run
  [`agy login --no-browser`](https://antigravity.google/docs/cli/reference/)
  on the selected computer. A local window or Full paired device opens or
  copies the Google sign-in link and passes the returned code to the CLI.
  Confirmed **Sign out** runs `agy logout`. These commands use the computer's
  shared personal login, so they apply to every personal Google profile there.
  CLIs without those commands still support sign-in through a terminal.
- **Separate Google account** (`isolated-google`). In Settings and Add
  provider, a local window or a Full device paired by the host's person
  can start [`agy acp --login`](https://antigravity.google/docs/ide/extensions/acp/)
  on the selected computer for a personal Google Account. The CLI prints a
  Google sign-in page. The person opens or copies the link and pastes Google's
  one-time code back into Octant. Only the waiting CLI gets that code, once.
  **Change account…** affects just this profile. The standalone `agy login`
  and `agy logout` commands could change the personal keyring entry, so
  neither is available to this profile. Older versions have a terminal
  command for the same separate account.
  The host derives a `google-<hash>` folder inside the managed home from
  the exact instance ID. A client cannot choose it. The sign-in process
  starts there with the same confinement and network access as a connection
  check. The network guard stays with the waiting CLI after the link is
  returned and closes on exit, cancellation or timeout.
  On Windows the same permission to run an unconfined check is
  required. The launcher strips inherited account, home and XDG variables
  and assigns `HOME`, `USERPROFILE`, `GEMINI_HOME` and the ACP Gemini
  directory to this profile. Sign-in, probes, terminal sessions and turns
  request file storage with `AGY_CLI_FORCE_FILE_TOKEN_STORAGE=true` and
  the older `AGY_ACP_FORCE_FILE_STORAGE=1`. The sandbox grants no access
  to the personal login keychain. Octant never reads the CLI's tokens.
  This profile reports no limits from the personal account, so its
  refusals stay plain failures.
  As with [other separate ACP accounts](#separate-acp-account-sign-in),
  the account sets `sessionsFollowHome: true`. **Add account** remains
  available across ACP agent and OpenCode rows in Settings › Providers & Models.
- **Gemini API key** (`api-key`). The key is stored like every provider key
  (the host credential broker, the macOS Keychain on desktop), is resolved
  only when a process starts, and reaches `agy acp` as `GEMINI_API_KEY` in
  its environment, the variable the ACP guide names for the
  `gemini-api-key` method. It never enters a command, the journal, the
  observed state or the instance record.
- **Agent Platform** (`agent-platform`, formerly Vertex AI). The instance
  records a Google Cloud project and location (`googleCloud`, neither of
  them secret), passed as `GOOGLE_CLOUD_PROJECT` and `GOOGLE_CLOUD_LOCATION`,
  the variables the guide names for the `agent-platform` method; the
  credentials are the host's own Application Default Credentials, which
  Octant neither reads nor stores. Saving the account's settings without the
  project or the location says so in one red line under that field, which
  goes as soon as a value is typed (a warning card under the form named the
  field from elsewhere).

For the last two, Octant also selects the method on every launch, readiness
checks included: after `initialize`, it sends ACP `authenticate` with
`gemini-api-key` or `agent-platform`, the method ids the guide lists, before
any session opens, because the guide says `agy acp` otherwise reuses the
cached sign-in and the environment alone would not decide which login a run
uses. A launch whose `initialize` does not list that method, or whose
`authenticate` the CLI refuses, fails as not signed in and opens no session
(`signInMethods` in the runtime profile), and the two are told apart so the
person gets the right next step: a method `initialize` never listed carries
the `signInNotOffered` detail beside `authentication-required`, which
Settings reads as "update the CLI or choose another sign-in", while a refused
`authenticate` stays a bare `authentication-required`, which keeps the
check-the-credential advice. The reason stays `authentication-required`
rather than a literal of its own because a client that predates the detail
(an older phone decoding the provider catalog) drops the unknown field and
still decodes the catalog and shows the generic sign-in advice, where an
unknown reason value would refuse the whole answer. A
launch on either needs no prior personal sign-in: where `~/.gemini` does not exist yet, Octant creates it
owner-only, as the CLI would on its first run, instead of refusing the launch
as not signed in; an existing folder is used as it is. Business sign-in
(`oauth-business`) is not offered: like the personal sign-in it is a browser
login the CLI caches, so Octant could not tell the two apart.

Which sign-in
a run uses is read from what the instance is configured with, which is what
Octant itself passes at launch, never from what the agent reports. One knob is not
in Google's documentation: `AGY_CLI_DISABLE_AUTO_UPDATE=1` (absent from the
ACP guide, the CLI reference, settings, install, troubleshooting and
changelog pages read 2026-11-21, which document other `AGY_CLI_*`
variables). It is kept because it only stops the CLI updating itself
mid-session, which the person controls through the provider's self-update
switch. Octant never rotates or switches Antigravity accounts by itself; one
person's own sign-in serves their own threads. On the personal Google sign-in,
Octant reads account quota directly from `agy`'s official `agy usage --json`
command (introduced in `agy` 1.5.22; zero prompts and zero model tokens),
caching background checks through `readAccountUsage` and querying on demand
when the person clicks Refresh. Individual model-family buckets
(`gemini:five_hour`, `gemini:seven_day`, `claude_gpt:five_hour`,
`claude_gpt:seven_day`) are displayed without setting an account-wide exhausted
stop so one family's exhaustion never blocks unrelated models; a turn's own
refusal, checked against its family's buckets, is the one case that becomes a
usage-limit stop, and it marks that turn, not the account (maintainer decision,
2026-12-13). On older `agy`
builds without `agy usage --json`, Octant falls back to any unexpired passive
`statusLine` reading already on disk; if a legacy `statusLine` hook is still
installed in `~/.gemini/antigravity-cli/settings.json`, **Disconnect** remains
reachable in Provider Limits (even after switching sign-in to an API key or
Agent Platform) and restores the prior `statusLine` entry only when the
installed command is still unchanged.
Discovery finds `agy` on the PATH. It speaks standard ACP over stdio, and Octant does nothing to the CLI's
identity. The CLI manages its own sign-in in the selected home and talks to Google itself.

**Personal sign-in policy** (maintainer decision, 2026-11-21; refined
2026-11-25 and 2026-11-29; all restrictions lifted 2026-12-01). On 2026-12-01
Google updated the Antigravity Terms of Service and FAQ to explicitly permit
running the unmodified Antigravity harness through its supported interfaces —
wrapping it with a third-party UI via ACP, calling it as a tool or subagent
from another harness, running headless `agy -p`, and configuring it via
supported hooks/extensions — while scoping violations to Antigravity access
only with no impact on the broader Google account. Because Octant runs the
unmodified `agy acp` binary over ACP (never reading OAuth tokens, never acting
as a raw model proxy for an external agent loop, and never pooling entitlements
across users), all personal sign-in restrictions on `ACP_AGENT_PROFILES.antigravity.personalSignIn`
in `packages/contracts/src/acpAgentProfiles.ts` are lifted (`personalSignIn: {}`):

- **What works on personal Google sign-in now:** Direct interactive threads,
  scheduled routines, Coordinator worker selection and execution, helper runs
  (`agentRun`) in both directions, background/single-shot host model calls,
  text multi-model pool and fallback routing, outside-agent grants, and manual
  cross-model handoffs all run on a personal Google sign-in without artificial
  blocks.
- **What stays prohibited and unchanged:** Octant still never reads/replays
  Antigravity OAuth credentials, never calls internal Google backend endpoints,
  never spoofs another client's `clientInfo`, never uses `agy` as a raw model
  proxy for Octant's native harness, and never shares or rotates accounts.
- **Reversible enforcement hooks kept wired:** The `AcpPersonalSignInRefusals`
  policy contract (`personalSignInRefusals`) and all server enforcement sites
  (`automationDispatchService`, `coordinatorWorkerFacts`, `codeOperationService`,
  `folderTurnService`, `folderlessThreadService`, `automaticModelAccount`, `agentRunDelegation`,
  `authorizeAgentRunCreation`, `acpDriver`,
  `pullRequestReviewHostRuntime`, `personMemoryWiring`, `imageDescriber`,
  `hostShield`) remain intact, and `ACP_AGENT_PROFILES.antigravity.personalSignIn`
  stays `{}` (so legacy saved instances without `authentication` continue to
  decode cleanly and `addedAcpAgentLimitedProfile` still directs users to the
  built-in Google Antigravity provider). Re-enabling any restriction later is a
  one-line addition to `ACP_AGENT_PROFILES.antigravity.personalSignIn`:

  | Property in `ACP_AGENT_PROFILES.antigravity.personalSignIn` | What setting it gates on personal Google sign-in                                                                    |
  | ----------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------- |
  | `refusesHelperRuns`                                         | Cross-model helper/subagent delegation (`agentRun`) in both directions                                              |
  | `refusesUnattendedRuns` (+ `routineConfirmation`)           | Coordinator workers, unattended scheduled routines, wakes, Auto-fix, goal rounds, and continuations                 |
  | `refusesBackgroundModelCalls`                               | Host background/single-shot calls (titles, Shield Judge, memory, PR reviewers, commit/PR drafts, image description) |
  | `refusesAutomaticCrossModelRouting`                         | Text multi-model pool selection and automatic provider fallback                                                     |
  | `refusesOutsideAgents`                                      | Agent-grant sessions driving Antigravity threads                                                                    |
  | `refusesManualCrossModelHandoff`                            | Human-triggered cross-provider switches                                                                             |

- **Helper runs by sign-in:**
  - **Personal Google sign-in & Gemini API key:** ordinary helper targets.
  - **Agent Platform:** still not a helper target (`helperRunRefusalOf`),
    because a confined helper cannot read Application Default Credentials
    (independent of `personalSignIn`). The target list names it unavailable as
    `helper-runs-refused`, with the sentence "Google Antigravity can't run as
    another thread's agent when it signs in with Agent Platform: such an agent
    can't read your Application Default Credentials. Use a Gemini API key
    account for it." This holds even though its Check connection reads the file
    and reports Ready.
  - **A thread on either sign-in:** may start helpers on other providers.

- **No sandbox in folder and checkout threads outside Strict.** There the CLI starts as the
  person's own terminal would start it, at every level: no Octant sandbox, no
  network allowlist, the person's environment less Octant's own variables
  and the key of the agent's own Octant account
  ([Architecture: Security and authority](../architecture.md#security-and-authority),
  the Environment rule), and its own sign-in read as it reads it. Every ACP agent now runs this way
  (`providerHoldsLevelWithoutSandbox`, maintainer decision, 2026-11-21), the
  rule Windows already applied to ACP agents below Full access: the CLI's
  `default` mode asks Octant before every edit and command, so the thread's
  level holds through Octant's approvals rather than the OS. Rationale: other
  ACP clients of the CLI run it this way, and the person asked for the same
  reach. Cost: below Full access the process itself may read and write
  anything the person can, and Octant's protected files and network limits do
  not bind it; only the approvals it asks for do.
- **Where the sandbox stays.** A readiness check, text threads (which has no folder),
  Plan (which writes nothing), Strict, an explicit sandbox policy, and a Full
  access thread that keeps the sandbox start inside Octant's deny-default
  sandbox. Under Strict, Network limits still reach only Google's sign-in and
  model hosts (`cloudcode-pa.googleapis.com`,
  `daily-cloudcode-pa.googleapis.com`, `oauth2.googleapis.com`,
  `www.googleapis.com`, `accounts.google.com`, `antigravity.google`), and the
  Gemini API and Agent Platform services an API-key or Agent Platform
  instance calls instead (`generativelanguage.googleapis.com`,
  `aiplatform.googleapis.com`, each with its subdomains, and for Agent
  Platform the one regional host of its configured location, such as
  `us-central1-aiplatform.googleapis.com`, which the instance's own profile
  derives from its configured location — `runtimeHosts` — and hands the
  launch as named hosts, matched like every listed endpoint (the host and
  its subdomains), never patterns or wildcards, so the network allowlist
  carries no vendor field of its own).
- **Strict and credentials.** Strict does for Antigravity's credentials what
  it did before the sign-in choice: the launch keeps the narrow keychain read
  for the personal sign-in and gains no other credential read. A Gemini API
  key reaches the CLI in its environment, so it works in every launch.
- **Agent Platform's one file** (maintainer decision, 2026-11-22: "Allow one
  file, outside Strict"). Agent Platform signs in with the host's Application
  Default Credentials, which `gcloud auth application-default login` writes
  to `~/.config/gcloud/application_default_credentials.json`, under a
  built-in protected path. Where the CLI starts unconfined (folder and checkout threads
  outside Strict, Full access, Windows) it reads the file as on its own. A
  sandboxed launch of an Agent Platform instance may read exactly that file,
  by its literal and resolved path, and nothing else in `~/.config/gcloud`,
  never with a write: outside Strict (text threads and Plan, as the AWS profile is
  readable there, but not inside a sandbox the thread keeps or one the person
  chose) and in its readiness check, which otherwise runs Strict-shaped, so
  **Check connection** can reach Ready on macOS and Linux. On macOS the grant
  is a literal read rule placed after the built-in secret-file denials and
  before the paths the person protects, which still win; on Linux the file
  alone is bound read-only (`guardedReadFiles`). Under Strict, and inside a
  sandbox the thread keeps, the launch is refused before `agy` starts:
  "Google Antigravity can't sign in to Agent Platform under Strict, because
  Strict doesn't let it read your Application Default Credentials. Turn
  Strict off for this thread, or switch this provider to a Gemini API key."
  Only the default location is granted, since Octant's provider launches
  honour `CLOUDSDK_CONFIG` nowhere else, and the personal sign-in and Gemini
  API key get no gcloud read. Nothing records the file's contents.
- **Personal sign-in.** The person signs in with their own Google account
  through Settings or a terminal. Octant reuses
  that sign-in as the CLI reads it, in the person's own threads only (turns
  no person sent, helper runs and outside agents are refused, above). On macOS the CLI keeps it in the login
  keychain and reads it by running `/usr/bin/security`. Unconfined, that read
  needs nothing from Octant. A sandboxed launch sets `readsLoginKeychain`: the
  grant Claude Code's runtime measured as the least that reads a keychain
  sign-in (exec of `/usr/bin/security`, the `com.apple.SecurityServer` and
  `com.apple.securityd.xpc` lookups, a literal read of
  `~/Library/Keychains/login.keychain-db`, and process-fork, which text threads and
  Plan otherwise deny). The rules follow the built-in secret-file denials, so
  a path the person protects in Settings still wins; nothing grants a Keychain
  write, no other file in that folder is readable, and no other profile gets
  the grant. Unlike Claude Code's, it is not held to the runtime alone:
  commands the agent runs in-process share its sandbox. Octant never reads the
  keychain item itself.
- **Own setup.** Nothing of the CLI's own setup is held back, at any level or
  under Strict: it reads and writes `~/.gemini` (`GEMINI_HOME` names it), and
  loads the person's `AGENTS.md`, `GEMINI.md` and skills there and a Project's
  `.agents/skills` and `.gemini/skills` as it does on its own. Its own-setup
  switches report nothing, and Strict has no Project code to ask about for it.
- **Release and identity.** The version is the first `x.y.z` anywhere in
  `agy --version`; releases before 1.5.0 are refused, as other ACP clients of
  the CLI refuse them. Any `agentInfo.name` is accepted (1.1.x reported
  `antigravity-acp`, 1.5.x `Antigravity ACP Server`), and `initialize` may
  report protocol version 1 or 2 (1.1.1 reported 2 with version 1 shapes);
  every other profile accepts exactly 1.
- **Modes, approvals and questions.** The CLI offers `default`, `auto_edit`,
  `yolo` and, for some accounts, `auto`, and refuses `auto_edit` and `yolo`
  from an ACP client. The profile selects no mode (`selectsNoMode`): the
  session keeps `default` and Octant answers its approvals for the thread's
  level, Full access included. Its own `allow_always` is chosen as for
  [every ACP agent](#approvals-kept-for-the-session-and-steering). Its
  questions arrive as permission requests whose tool call id starts with
  `interaction_`: one with no allow option is asked as a question whose
  answers are its other options, and a reject option among them is not an
  answer but what skipping the question sends. An allow option beside a
  reject is an approval, so Plan and the approval policy apply to it. An
  allow option is never a question's answer, and allow options with no
  reject fail the turn. Offered `allow_always` with no
  `allow_once`, an approval chooses it only where approvals hold for the
  session. Any other approval is refused as unsupported and nothing reaches
  the CLI, so no approval is recorded that the CLI never got: the request
  stays pending, and a checkout thread keeps the ask open for a denial, which sends the
  reject; a folder thread keeps the request pending and shows the person the agent's
  reason. A helper run's answers each cover one action (maintainer
  decision, 2026-12-29), except where the person chooses Allow for this
  session. Outside Strict, while the host's How long approvals last is Up to the
  whole session, such a request's card offers Deny and Allow for this session
  alone, and a reviewer's allow, which covers one call, puts it to the person, and
  the parent thread then shows no answer from the reviewer.
  Anywhere else no answer could approve such a request: the host denies it
  without asking anyone, the agent gets the reject and carries on, nothing is
  recorded approved, and the call shows "Denied: this agent can only be
  allowed for its whole session. To be asked, have Strict off and How long
  approvals last at Up to the whole session.", as a step of its own when Octant
  never saw the call start (one a subagent of the agent's own makes).
- **A warm process that survives stray updates** (`toleratesStrayUpdates`).
  Every ACP agent's session updates are read tolerantly
  ([Reading what a runtime sends](provider-runtimes.md#reading-what-a-runtime-sends)): updates
  after the prompt answered (usage, background-command replies, scheduled
  wakes), a subagent's updates under its own session id, a repeated tool
  start, a repeated finish and an update for a call never started are
  ignored or read as the start they imply, and a call still running when the
  turn ends (a subagent's read the CLI never finishes) is marked done with
  it. The flag now decides two things only. A late update that reaches this
  CLI's process parked between turns, or a tool-call update for a turn that
  has finished, is dropped and the process stays warm; a request there still
  closes it. Every other profile closes a parked process on any message, and
  closes at stop a process that sent a tool-call update for a finished turn.
  And a permission request with no plain allow option is read as above. A turn the CLI ends with `refusal` says the account's
  usage limit may be reached (`refusalMessage`). On the personal Google
  sign-in, Octant reads `agy usage --json` right after such a refusal. When the
  turn's model family has an empty five-hour or weekly bucket, the turn stops as
  a usage limit with that reset, so Resume at reset and the account handoff
  apply. Otherwise it stays this failure (maintainer decision, 2026-12-13;
  [Provider sessions](provider-sessions.md#interrupted-and-usage-limited-turns)).
- **Prompts.** A prompt that opens with `/` is one of the CLI's own commands
  (`/plan`, `/goal`, `/compact`), which it runs only from the start of the
  prompt: the command goes as the first text block and Octant's context as
  the next (`commandLeadsPrompt`). Octant does not offer it `fs/write_text_file`
  (`withholdsClientWrites`): offered it, the CLI rewrites whole files through
  it instead of making its own edits, which its edit approvals already ask
  for. Octant's instructions reach it in the prompt as they reach every
  agent, not through the `_meta.antigravity.systemPrompt.append` it
  advertises, because Octant's context arrives with each turn, after
  `session/new`.
- **Model and thinking.** From 1.5.1, session loading and an advertised
  `model` selector allow a model change on the same native session. Discovery
  selects each model in a disposable session to learn its own `thought_level`
  values. On a resumed turn the actual process must confirm both choices
  before the host updates its binding. A removed model, stale level or
  ignored selection stops the turn before sending the prompt.
- **Native commands.** The probe waits for the session's command list and
  the running CLI can replace it. When the session offers `/goal`, Octant
  tracks a submitted objective as a command alongside the provider's plan.
  Its completion means the final prompt returned normally. ACP exposes no
  separate objective verification or goal state to import into Octant's
  goal loop. Steering and interruption address the same turn.
- **Compact session.** From 1.5.30 both the probe and the current session
  must advertise `compact`. The host needs the live session's occupied
  context and capacity before it sends the command. On an isolated, idle
  connection, a successful `/compact` must end with `end_turn` and a smaller,
  positive `usage_update.used` at the same capacity. Text cannot certify
  compaction. Other session traffic, tools, requests, a changed capacity or
  missing evidence fail with `sessionMayHaveChanged`. Only a verified
  reduction emits a requested boundary and reports the two token counts.
- **Delegation.** Parent tool calls for native subagent batches and swarm
  additions surface as child activity. The bounded task excerpt identifies
  the requested work. A terminal status describes the call, including when
  a background launch returns before the work finishes. MCP tools with the
  same name and another session's messages do not become native child runs.
  The child is observable only through what the parent reports.
- **Attachments.** With embedded context, Gemini models also accept MP4,
  WebM, QuickTime, MPEG and Ogg video as base64 resource bytes. The probe
  and the sending process each check the model and negotiated inputs. Folder and checkout threads keep path delivery for other models and containers. The desktop
  text composer accepts native audio and video for models that list them.
- **Fork and rewind.** CLI 1.5.28 introduced message anchors. A checkout thread records
  the last assistant message ID only with load, fork and close support.
  A copy requires an idle source with the same instance, folder, mode and
  model. Octant replays the source under Plan and passes the assistant ID as
  the version 1 fork point in `session/fork` metadata. It closes and reloads
  the child and checks the visible message digest through that answer.
  An absent, ambiguous or unverifiable cut falls back to a text handoff.
  The source session and checkout stay untouched.
- **Sessions.** A follow-up reattaches with `session/resume`, because
  `session/load` replays the whole history. Earlier releases do not advertise
  `session/close`, so ordinary teardown closes the process instead. The process stays open between turns on
  every release (`retainsSessions`), as other clients keep it, since each
  launch unpacks the CLI again before it answers. A thread may start from
  one of the CLI's own sessions for its folder, listed through `session/list`
  when `initialize` advertises it, leaving out any an Octant thread holds
  (`importsSessions`). Octant follows the list's `nextCursor` through its
  pages, up to 20 pages and 2,000 sessions and stopping at a cursor it has
  already followed, before it filters by folder and held sessions and offers
  the newest 50. A read that stops at one of those bounds with sessions left
  unread cannot tell a missing session from one it never reached, so
  adopting a session it did not find then says the session is past what
  Octant can read and to open it in the CLI, rather than that it is not the
  folder's. Its earlier conversation is imported by loading it once in a
  separate readiness-check process over `agy acp`, which replays it, and
  closing that process ([Imported history](runtime-claude.md#imported-history)).
- **Usage and limits.** The `session/prompt` reply's `usage` is that turn's
  own, read as [any ACP agent's](#usage-an-acp-agent-reports); a reply
  without `totalTokens` is read by the reviewed rule that its `inputTokens`
  leaves out cached reads, so Octant's input is input plus
  `cachedReadTokens`, kept also as cache reads (`turnUsageWithoutTotal`). The
  personal account's five-hour and weekly windows come from `agy usage --json`
  on 1.5.22 and later, as described above.

Kept, where other ACP clients of the CLI differ: the self-update guard (other
clients both set and leave it), `--disable-telemetry` where the launch keeps
telemetry closed, Strict and Network
limits as the person sets them, and text threads and Plan, which those clients do not
have. Google's guide says a prompt sent while a turn runs steers that turn
instead of starting a new one, so the profile steers (`steersMidTurn`, see
[Approvals kept for the session, and steering](#approvals-kept-for-the-session-and-steering)).

The [official ACP guide](https://antigravity.google/docs/ide/extensions/acp/)
describes the model selector, thinking levels, inputs and session operations.
The 1.5.30 handshake advertises load, resume, list, fork, close, embedded
context, image and audio. A handshake alone cannot establish signed-in
behavior. The host requires the session responses above before recording a
successful operation. Questions still use the permission channel.

## Any ACP agent

Decided (maintainer decision, 2026-11-16; built, except the profile
promotions below; this replaces
the rule that only a reviewed profile runs): a person may add an agent from
the public ACP registry, or their own local command, through the plugin
model ([Architecture: extensions and skills](../architecture.md#extensions-and-skills)).
Installation, trust and enablement stay separate steps, and discovering an
agent in the registry grants it nothing. A custom agent runs on the shared
stack above with no runtime profile of its own: every capability is what its
own `initialize` reports, and nothing is claimed that a probe would have to
show. Until the person trusts it, it starts in Octant's sandbox at the
thread's level, nothing about it is remembered (no remembered approvals, no
Project trust for it), and Octant's tools reach it only as the transport rules
above allow. Trusting it lifts the sandbox outside Strict, as for a shipped
profile. A reviewed profile stays the way an agent gets Octant's deeper fit
(mode mapping, managed home, usage and the probe's evidence).

Built: the launch policy, `decideAcpAgentLaunch` in
`packages/plugin-host/src/acpAgents.ts`, pure like the rest of the
activation policy there:

| Steps the person took                  | Strict or level                 | Starts                                      |
| -------------------------------------- | ------------------------------- | ------------------------------------------- |
| None (found in the registry, or typed) | Any                             | Nothing (`not-installed`)                   |
| Installed, not enabled                 | Any                             | Nothing (`disabled`)                        |
| Installed and enabled, not trusted     | Any, Full access included       | In Octant's sandbox, remembering none       |
| Trusted                                | Full access                     | With no sandbox                             |
| Trusted                                | Plan, or Strict (or unresolved) | In Octant's sandbox                         |
| Trusted                                | Outside Strict, below Full      | As a shipped profile outside Strict (`own`) |

An untrusted agent at Full access gets the wall Accept edits has, since it
is not yet trusted to run open. `own` is the launch every shipped ACP
profile gets outside Strict below Full access: the agent's own settings
decide what Strict would fix (its channels, the fixed environment, Octant's
protected files inside its folders). In folder and checkout threads it starts with no
Octant sandbox, on the agent's own approvals
([Sandbox and confinement matrix](provider-confinement.md#sandbox-and-confinement-matrix)).
A command is an absolute executable path with
literal arguments, never run through a shell; a relative path, a control
character, more than 32 arguments, or an argument that names a key, token,
secret or password is refused before the agent is added
(`acpAgentCommandRefusal`), because the arguments are journaled with the
agent. Under Octant's sandbox the home folder is unreadable, so an agent
that keeps its sign-in there reaches its provider only through a key in its
environment or in a launch without that sandbox.

Built, the host side: one driver kind, `acp-agent`, for every added agent,
outside the closed rows of `ACP_AGENT_PROFILES` and admitted by one bundled
plugin ("Added ACP agents"). Its instance configuration
(`AddedAcpAgentConfiguration` in `@octant/contracts/providers`) holds the
source (a registry id, the exact release the host's listing pinned and its
distribution kind, or a local absolute command), the arguments and, for a
registry agent, the registry entry's environment, the install record (the
executable and how it was checked), and the trust; the instance's own
`enabled` is the third step. Settings' Providers page has an **Any ACP
agent** section: **Add ACP agent** picks a registry entry or a local
command, then each agent shows **Install**, **Trust** and **Turn on** in
that order, with **Stop trusting**, **Turn off**, **Reinstall** and
**Remove**. The commands are `add-acp-agent`, `install-acp-agent` and
`set-acp-agent-trust`, beside the existing `set-provider-enabled` and
`remove-provider`, and each step is journaled as its own instance event.
The host decides every step:

- **Add.** A registry agent is named by its registry id alone; its name,
  release, distribution, arguments and environment come from the host's own
  listing (`ACP_REGISTRY_AGENTS`), so no client can point an install at
  another package, address or checksum, and a request carrying any of them
  fails to decode. A local agent carries no environment, so no key travels
  in it. An added agent starts not installed, untrusted and off.
- **Install** (`acpAgentInstall.ts`). Nothing the install puts on disk is
  run. See the rationale below for how each distribution is checked.
- **Trust.** Shows what trusting grants and how the install vouched for the
  bytes; an unverified download is said plainly. Trust is refused before an
  install, and a reinstall drops it. When an installed npm package declares
  deferred install scripts (`preinstall`, `install`, `postinstall`, or
  `binding.gyp`) that have not yet completed for that install, clicking
  **Trust** runs them (`npm rebuild --prefix <folder> --ignore-scripts=false`)
  with no further prompt (maintainer decision, 2026-11-19): natively outside
  Strict, and inside Octant's sandbox with writes limited to the agent's own
  install folder under Strict. On macOS, confined npm uses the absolute
  system shell `/bin/sh` for lifecycle scripts. A bare `sh` search failed
  with `EPERM` on macOS 27 before reaching the shell. Each run is journaled as
  `provider.acp-agent-install-scripts-ran@1` with its outcome, actor, timestamp
  and whether it was sandboxed. A failed script journals the failure, returns a
  clear failure value and leaves the agent untrusted so the person can retry or
  reinstall; non-package agents and packages with no install script stay clean
  no-ops. Before Trust, if Connection Check fails because a package's install
  script has not run yet, Octant reports: `"This package needs its install
  script, which runs when you trust it."`
- **Enable.** Refused until the agent is installed and trusted
  (`acpAgentEnableRefusal`). Stopping trust later leaves the agent on; its
  next launch is held as an untrusted one.
- **Authority.** Adding, installing and trusting are steps of admitting a
  program Octant did not review, so the route refuses them from any client
  that does not act as the host's own person.
- **Remove** deletes what the install put in Octant's managed folder; a
  local command is the person's and stays.

The launch (`withAddedAcpAgentLaunch` in `addedAcpAgent.ts`) holds the
driver to `decideAcpAgentLaunch`: an agent that is not installed or not on
starts nothing, and an untrusted one is started under Strict, with the
sandbox kept at Full access, with none of the person's own setup, with
Octant's tools taken out (its probe reports app tools unsupported) and with
every approval answered for one call and no ask marked as one it can keep, so no
card offers more than it gets. An added agent is not a key provider:
Octant holds no switch for its own setup, so no Project trust is recorded
for it. Its network below Full access reaches the common model providers,
the endpoints its environment names and the Project's own rules, since its
vendor's hosts are not known.

The generic profile (`addedAcpAgentProfile`) claims nothing a probe would
have to show. Its identity is the configured command, so any
`agentInfo.name` is accepted while ACP's protocol version must still be 1.
Its version is read from `--version` where the agent answers and is
otherwise taken from the `initialize` reply's `agentInfo.version`
(`versionProbe: "best-effort"`). Every capability is what `initialize`
advertises. The model is set in the spelling the session reported
(`modelSelection: "follow-session"`): its `model` config option, or else
`session/set_model` when it reports `models`, and not at all when the
session already opened on that model. No mode is selected (`selectsNoMode`), since no mapping of
every thread and Plan onto the agent's own modes was read; Plan's
read-only wall and the level's approvals are Octant's sandbox and approval
bridge. It names no reviewed-release feature (compaction, file review,
forms, warm reuse, unadvertised HTTP tools), so none is offered at any level,
and the release-range rule has nothing to offer it. Its usage is read as
[any ACP agent's](#usage-an-acp-agent-reports). An
agent whose session lists no model has nothing to select and cannot start a
thread.

Rationale (lead decision, 2026-11-18; Trust install-script rule, maintainer
decision, 2026-11-19), install integrity: an `npx` or `uvx` distribution
installs the exact pinned release with the package manager into Octant's
managed folder for that agent (`<data>/acp-agent-installs/<instance>`), relying
on the package manager's own lockfile and integrity checks; npm runs with
`--ignore-scripts` and uv with `--no-build`, so no package code runs at install
time. Before Trust, a package that needs its install script to fetch its real
binary fails Connection Check with `"This package needs its install script,
which runs when you trust it."` Clicking **Trust** then runs its install
scripts with no further prompt (natively outside Strict, and inside Octant's
sandbox with writes limited to the agent's install folder under Strict) and
journals the run. A binary distribution downloads only over HTTPS
(a redirect included) from the URL the listing names, capped at 1 GiB. The
registry schema's `sha256` is optional: an archive that carries one is
checked and refused on a mismatch, leaving nothing on disk; one without is
installed as an unverified download, which the Trust step says plainly.
A download that cannot be written (a full or unwritable disk) is refused and
its partial file removed. Archives are unpacked with the system's `tar` or `unzip` after every entry
is listed and the archive refused when one is absolute or climbs out with
`..`; the executable must resolve inside the install folder. Downloads
require **Package downloads** on the host. Each install goes into a fresh
folder and the earlier ones are removed only once it is on disk, so a
failed reinstall leaves the agent as it was. Rejected: verifying only what
HTTPS gives for every binary (it would hide the registry's checksum where
one exists), and refusing every binary without a checksum (it would leave
out Cursor and Junie, whose entries carry none).

Rationale, driver kind: one generic `acp-agent` kind, whose instance
configuration holds the source, the trust and (in `enabled`) the switch,
keeps `ProviderDriverKind` closed. Giving each added agent its own driver
kind would turn the vocabulary into `string`.

Not built: the probe next agents' first-class profiles and the recheck of
Cursor's block (below). Each may ship as an unverified profile without a live
probe (maintainer decision, 2026-11-21); until one does, each is added as any
ACP agent.

## Probe before a profile ships

A profile states compatibility as a range, not as exact releases
(maintainer decision, 2026-11-21; built). A feature a profile reviewed on
named releases (`usageVersions`, `elicitationVersions`,
`compactionVersions`, `fileReviewVersions`, `modelSwitchVersions`,
`forkVersions`, `retainedSessionVersions`,
`unadvertisedHttpMcpVersions`; `acpReleaseClaim` in
`apps/server/src/providers/acpProfiles.ts`) is kept, at every level alike,
on each of those releases and on every later one; a later release that is
not one of them keeps it unverified, and the probe's runtime card names
what it keeps that way ("Mistral Vibe 3.0.4 keeps usage, forms, Octant's
tools, its process open between turns, unverified: Octant reviewed them on
another release."). A release older than the earliest of them, or one whose
version cannot be read, never inherits newer evidence. The Vibe profile alone
uses its release-specific compaction, review, fork and model behavior.
Capabilities carry no separate Full access value for such a
release, since every level reads the same one, so a spend ceiling counts
such a release's turns as measured at every level.

A release found to break with Octant is refused by name: a profile's
`process.brokenVersions` (empty for every profile today) lists it, and
Connection Check and every launch on it fail as `runtime-incompatible` with
"`<agent> <version>` is known to break with Octant. Install another
release." Nothing else refuses a release at or above the profile's
`minimumVersion`. That floor is the earliest release the profile was probed
on, kept because nothing shows an older one speaks the wire the profile
reads; Mistral Vibe's 2.24.1 is also a protocol requirement, since its mode
ids moved in 2.23.3 and 2.24.1. Pi keeps the same shape: Octant's tools run
from 0.85.1 on where the probe attests them, unverified between 0.85.1 and
1.1.0, and warm reuse of a settled process holds from 0.85.1 on, while
the `+name` tool list stays from 1.1.0, the release that added that syntax.

Rationale: an exact pin turned every agent update into an Octant release and
kept features off on releases nobody had found broken; at Full access the
person already ran the agent open, and below it the sandbox and the
approval bridge, not the release number, bound what the agent reaches.
Rejected: keeping the pin below Full access (the 2026-11-16 rule), which
left a guarded thread without usage, forms or Octant's tools on every
update.

A profile is reviewed once a live probe against a signed-in install on Apple
Silicon shows each of the following, recorded as a smoke test beside
`devinSmoke.integration.test.ts` and a case in `acpConformance.test.ts`.
A profile may ship before that probe as an unverified profile (maintainer
decision, 2026-11-21; designed, not built: no profile ships this way yet):
it claims only what its `initialize` reply and its sessions show, names no
reviewed release, and says on its runtime card that it is unverified.
Nothing is inferred from the registry entry alone.

1. **Locate and version.** The binary is found where the registry
   distribution or the vendor installer puts it, `--version` (or the npm
   `package.json`) matches the profile's pattern, and an older release is
   refused as incompatible by Connection Check.
2. **Authentication.** Sign-in happens in the agent's own flow (registry
   Agent Auth or Terminal Auth), outside Octant. The probe names the profile
   directory or credential file the agent reads and the variable that points
   it there, and shows a signed-out install fails Connection Check as
   unauthenticated before any session starts.
3. **Initialize.** The `agentInfo.name` the profile pins, and the advertised
   `loadSession`, session resume, `promptCapabilities`, and
   `mcpCapabilities.http`.
4. **Session.** `session/new` in the project root, the models and modes or
   config options it returns, and the mapping of every thread and Plan to them; a mode with no safe mapping is refused by the profile.
5. **Prompt.** A streamed reply, tool calls with their declared kinds, a
   permission request answered once, an `execute` request refused at the
   agent, and the stop reason. A shell command that runs with no request
   first sets `shellWithoutRequest` on the profile.
6. **Cancel.** `session/cancel` during a running turn ends it as cancelled
   and leaves the process usable for the next prompt.
7. **Confinement.** Below Full access the agent runs under the deny-default
   Seatbelt profile: it cannot write outside the root and managed home, the
   project and home skill, MCP, and configuration roots it would load are
   denied (and added to the architecture's skill-root table), and any child
   server it spawns is declared.
8. **Tools and resume.** Where `mcpCapabilities.http` is advertised, an
   Octant tool round-trips through the session bridge; where it is not, the
   integration reports tools unavailable. Where resume is advertised, a
   follow-up reopens the agent's session.

For the shortlist the probe must also settle: for Google Antigravity, the
signed-in items listed under [Google Antigravity](#google-antigravity); for Junie,
whether the executable inside `junie.app` launches under Seatbelt from its
bundle path, and which JetBrains account state it reads.

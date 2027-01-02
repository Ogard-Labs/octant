# Provider runtimes

This topic specification owns runtime-specific wire behaviour that the provider
boundary normalizes: OpenCode's version-selected routes, the Pi release
gate, the shared ACP stack and its registry coverage, the local-server adapter, and the vendor sign-in dialects of the host OAuth runner. Architecture
owns the driver interface, honest capability, credentials, and confinement
([Architecture: providers](../architecture.md#providers) and
[security and authority](../architecture.md#security-and-authority)).

## Provider cloud sessions

The first remote-job adapter uses the official OpenAI Agents API beta protocol
`openai-agents-v1`, independently of Codex subscription sessions. Eligibility
requires an enabled bearer API-key endpoint at exactly
`https://api.openai.com/v1`, without an OAuth identity, a configured model and
separate cloud opt-in. Compatible gateways and subscription identities are not
treated as that API. Unsupported protocols remain unavailable.

The host seals each operation with the shared public SDK codec. Create is
`POST /v1/agents/sessions` with `OpenAI-Beta: agents=v1`, the reviewed input
string and exact model, `review:none`, `stream:false`, and a fresh small
`openai_hosted` environment. Tools, multi-agent execution, desktop, network,
initial files, environment additions, setup commands, plugins and capability
directories are disabled or empty. No local tool callback is implemented.
Read uses the owned session, latest turn and bounded item list. Idle is not
terminal turn evidence. Unexpected required local actions are unsupported and
cause a cancellation request. Cancel posts an
`agent.session.input.cancel` event to the owned session with a stable job
idempotency key; success means requested, not stopped. Initial create has no
assumed idempotency or automatic retry.

Each host request has an exact method/path/body permit, no redirect, a
thirty-second transport deadline and a 2 MiB response limit. Create is
one-use. The host records the remote session ID from the response before
replying to the driver, so a lost reply cannot discard recovery authority.
The driver receives bounded responses without the credential. Normalized
text is escaped, capped at 32,000 characters and marked truncated when the
bounded list or text is incomplete.

Public documentation checked on 2026-11-04:
[sessions](https://developers.openai.com/api/docs/guides/agents-api/sessions),
[hosted environments](https://developers.openai.com/api/docs/guides/agents-api/environments/openai-hosted),
and [create-session fields](https://developers.openai.com/api/reference/resources/beta/subresources/agents/subresources/sessions/methods/create).
Account/model/API-key permissions, actual provider sandbox enforcement, billing
and a live remote turn require a separately authorized provider check. Synthetic
HTTP, journal, route, client and rendered tests establish local
behavior only. No hard per-job spend enforcement is claimed; the
[cloud-job authority rule](#provider-cloud-jobs) refuses any
current thread or Project spend ceiling.

## Key providers

Claude Code and Codex are Octant's **Tier-1 deep
integrations** (maintainer decision, 2026-12-11), while OpenCode, Pi and ACP
agents use the shared provider contracts. [Mistral Vibe](#mistral-vibe-surface),
[Google Antigravity](runtime-acp.md#google-antigravity), and
[Grok Build](runtime-acp.md#grok-build) support
release-gated ACP operations on that bridge
([Driver policy, catalog, and accounts](provider-registry.md#driver-policy-catalog-and-accounts);
the other ACP agents are in
[ACP agents run as themselves](runtime-acp.md#acp-agents-run-as-themselves)).
The person's own setup is on by default, so the switch-offs below apply only
where the person turned the setup off for an account or a thread. Each key
provider's wire behaviour, gated by the thread's
[guardrail level](approvals.md#guardrail-levels-and-strict) (on by default at
every level; the person turns it off per account or per thread):

| Provider     | With the setup off                                                                                                                                  | With the setup on                                                                                                                                                                                        | Built                                                                                                                                                                                                                                                                                                                                                                                                            |
| ------------ | --------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Claude Code  | `settingSources: []`, `skills: []`, no subagent tool; `WebSearch` and `WebFetch` only in folder and checkout threads outside Plan                   | The person's setting sources (home and trusted Project), skills, plugins, hooks, and MCP servers; its subagent tool; `WebSearch` and `WebFetch`; `permissionMode: "auto"` as Reviewed's default reviewer | Reviewed with its own reviewer, in checkout threads                                                                                                                                                                                                                                                                                                                                                              |
| Codex        | Its subagents; Project skills disabled by path; in text threads each named MCP server switched off; `web_search = "disabled"`                       | Its subagents; Project skills; the person's MCP servers in text threads; `approvalsReviewer: "auto_review"` as Reviewed's default reviewer                                                               | Reviewed with its own reviewer, in checkout threads                                                                                                                                                                                                                                                                                                                                                              |
| Mistral Vibe | `VIBE_SKILL_PATHS="[]"`, `VIBE_DISABLED_SKILLS='["*"]'`, `VIBE_INCLUDE_PROJECT_CONTEXT="false"`, `VIBE_DISABLED_TOOLS='["web_search","web_fetch"]'` | Its own skills and Project context; a trusted Project's tools and MCP servers; its auto-approve mode as Reviewed's default reviewer                                                                      | Reviewed with `auto-approve`, in checkout threads (`harnessAutoReview` supported); with the setup on, the skill (registry skills included), Project context, MCP server, connector, and hook guards unset, and in a trusted Project `VIBE_TOOL_PATHS` unset and the `.vibe` entries readable; `accept-edits` at Accept edits; questions on 3.0.3 through the questionnaire                                       |
| OpenCode     | Skills and project config off, `skill` denied; `websearch` and `webfetch` denied at every level; Octant's denies outrank saved grants; `once` only  | The person's own permission rules; "always" answers in folder threads; its `subagent` delegation; its skills; `bash` and `task` in folder threads as in checkout threads; Reviewed through Octant Shield | With the setup on: `skill` asked rather than denied with the skill switch unset, a remembered approval in folder threads answered `always`, its delegation followed as child runs, the MCP servers and permission rules in the person's own configuration, and in a trusted Project outside Plan `OPENCODE_DISABLE_PROJECT_CONFIG` unset; outside folders at Full access; Reviewed through Octant Shield at Auto |

OpenCode reads its instruction files as it does on its own, at every level
and with the setup on or off: no launch sets `OPENCODE_DISABLE_CLAUDE_CODE`
or `OPENCODE_DISABLE_CLAUDE_CODE_PROMPT` (maintainer decision, 2026-11-15).
The launch keeps `OPENCODE_DISABLE_CLAUDE_CODE_SKILLS`, which alone holds
`.claude` skills off, unset only with the person's own setup on. OpenCode
(2.0.22, 2.2.0 and 2.3.0 read) reads only `AGENTS.md`; the 2.2.0 and 2.3.0
servers gate `.claude` skills on either switch, which the skills switch
covers, and 2.0.22 reads neither switch. It reads
`<global config>/AGENTS.md`, where the global config folder is
`$OPENCODE_CONFIG_DIR`, else `$XDG_CONFIG_HOME/opencode`, else
`~/.config/opencode` (opencode 2.0.22 and 2.2.0,
`core/src/config/plugin/instruction.ts` and `util/src/global.ts`). A launch
on Octant's private configuration sets `OPENCODE_CONFIG_DIR` to its private
folder, which holds none. Outside Strict, with the person's own setup on,
that launch links the person's global `AGENTS.md`, found where their own
environment names that folder, into the private one, and OpenCode reads it
as it does on its own; under Strict a launch links nothing. Below Full
access the launch's wall opens that one `AGENTS.md` for reading and nothing
else in its folder (the person's `opencode.json`, plugins and agents stay
out): a literal Seatbelt rule on macOS and a read-only bind on Linux. A
protected file, a link, or a file reached through a linked folder is not
linked or opened. No launch opens anything in `~/.claude` for instructions.
The text grants nothing: Plan stays read-only, and the protected-file rules
and the account's sign-in file exemptions apply to reads as before.

With the setup on, Claude Code starts with `settingSources: ["user"]` (plus
`project` and `local` in a trusted Project), `skills: "all"`, and the `Agent`,
`WebSearch`, `WebFetch`, and `Skill` tools, with every hook off by flag in text threads
and Plan. With its tool servers on (every level but Plan) it starts with
`strictMcpConfig: false` in every Project, so the account's own MCP servers,
its claude.ai connectors, and its plugins' servers start
(maintainer decision, 2026-11-14), apart from the servers the person switched off for
Octant ([MCP servers page](connectors.md#mcp-servers-page)). In Plan, with tool servers off, a session
whose person marked some of the account's servers "Read-only — allowed with
Plan access" also starts with `strictMcpConfig: false` and `user`, under a flag
`allowedMcpServers` list of those servers and Octant's own and
`disableClaudeAiConnectors`, so only the marked servers start; Codex switches
every unmarked server off by name in a Plan thread's config, and OpenCode's
Plan launch carries only the marked servers
([Plan and text tool parity](approvals.md#approval-policies)). A Project's `.mcp.json` stays held until
the person trusts the Project: Claude Code 2.1.211 reads `.mcp.json` only
while the `project` setting source is on, its home servers only while `user`
is, and its per-folder servers only while `local` is (read from the bundled
binary, 2026-11-14). The `enabledMcpjsonServers`, `disabledMcpjsonServers`,
and `enableAllProjectMcpServers` settings are not the hold: a launch with no
terminal approves every pending Project server once the `project` source is
on, so leaving that source off is what keeps them out. The plugins the
person installed and enabled in home settings load whenever the launch reads
them: the SDK's `plugins` option, which Octant leaves empty, only adds
session plugin folders, and Claude Code loads every plugin its merged
settings enable. A plugin's hooks follow the hooks switch (`disableAllHooks`
holds them in text threads and Plan), and its MCP servers follow the tool-server
switch. Codex starts
with no `skills.config` rules, no per-name `mcp_servers` switch-off,
plugins and apps on in text threads, and an app-server that has no subagent
switches, at every level; a subagent's requests come back on its own thread
id and are answered through the parent's session. With Run as itself off for
the account, the resolved setup has `subagents` off in text threads, in Plan, and at
Guarded, Accept edits, and Reviewed, unless the thread chose On or the Project
trusts Codex; Full access in folder and checkout threads still turns it on, and a thread's
Off keeps it off everywhere. Where `subagents` is off, Codex's app-server is
leased with `features.multi_agent=false`, `features.multi_agent_v2=false`, and,
from 0.145.0, `agents.enabled=false` (`codexAppServerArgs`), so Codex's own
subagents never start. Each runtime's own web
search and fetch run only where the setup has `webTools` on: Claude Code gains
`WebSearch` and `WebFetch`, Codex starts without `web_search = "disabled"`,
OpenCode stops denying `websearch` and `webfetch`, and Mistral Vibe launches
without `VIBE_DISABLED_TOOLS`. The web search data policy does not change
`webTools`: it governs Octant's own backends only
([Web search backends](web-search-backends.md#in-a-vendor-runtime)). Mistral Vibe unsets
`VIBE_ENABLE_SUBAGENTS` in folder and checkout threads outside Plan, so its subagents
follow the person's setup at every level there (maintainer decision,
2026-11-14). Read from the 3.0.3 source on 2026-11-14, a subagent's
approval reaches `session/request_permission` on the parent's session as
`ToolCallUpdate(tool_call_id=related_entry_id)` alone, with no title, kind,
or input, and the child's entries never reach the parent's updates. The
maintainer accepted that: such a request, one naming a tool call Octant
never saw and carrying no title, is shown through the ordinary approval path
as "An agent Mistral Vibe started asks to run a tool. Vibe doesn't say which." with
Allow and Deny, and the thread's level decides it as any other request
(`unnamedPermissionDescription` on the profile; another agent's such request
still fails the turn). Wherever the subagents run, `VIBE_AGENT_PATHS`,
`VIBE_INSTALLED_AGENTS`, and `VIBE_ENABLED_AGENTS` are unset too, so a
subagent runs as one of the person's own agents at every level outside
Plan. Such an agent may approve its own tools, as it does in Vibe itself;
the maintainer accepted that (2026-11-14). Its calls stay in the child's
history, which Octant never sees, so `unseenChildCalls` on the profile makes
each child run name the agent it ran as (from the call's `agent`) and say
that Octant cannot see its tool calls and that the agent may approve them
itself; a run as any agent but Vibe's read-only built-in `explore` (grep,
read_file and skill in 3.0.3) also marks the thread as having read outside
content, under `hosted-tool`, since it may have done so unseen. In Plan and
text threads the allowlist keeps a session opening and switching only on the modes
Octant selects: `ask`, `plan`, `accept-edits` (Accept edits in folder and checkout threads; it approves Vibe's own writes and edits and asks for the rest, inside
the Accept edits wall), and `auto-approve` (maintainer decision,
2026-11-14). With the allowlist unset, a person whose own agent lists leave
out a mode Octant selects gets a refused session start, not a different
mode.

OpenCode in a trusted Project outside Plan loads the Project's own
configuration exactly as it does on its own: the launch leaves
`OPENCODE_DISABLE_PROJECT_CONFIG` unset, so OpenCode reads the Project's
`opencode.json(c)` and its `.opencode` agents, commands, plugins, and tools
(maintainer decision, 2026-11-14). In Plan, in text threads, and in a Project not
trusted for OpenCode the variable stays set and none of it loads, so Plan
stays read-only. Rationale: OpenCode loads a Project's files after the
launch's private configuration (v2.0.27 `packages/core/src/config.ts:230-237`
and `config/plugin/agent.ts:84-123`),
and a rule decides by last match, so a Project agent's `*: allow` or a Project
agent made the default can override Octant's level rules in that Project. The
maintainer accepted that: trusting a Project for OpenCode is trusting its own
rules, as OpenCode's own users do, and Plan, where the variable stays set, is
the hard line. The earlier build read only the files' rules and MCP servers
into the private configuration under the level's denies and kept plugins,
agents, and commands off; it is removed. Because a Project's plugins and MCP
servers then share the process, such a launch is never attested as isolated,
and Octant's app-managed tools are offered beside them below Full access, as
at Full access, instead of being refused.

Claude always reads the person's global `CLAUDE.md` and the Project's, in
every Project and in folder threads, even before the Project is trusted (maintainer
decision, 2026-11-14). Claude Code loads them only through the `user` and
`project` setting sources, and the `project` source also loads the Project's
settings and hooks, so it still waits for trust. Where a source is off,
Octant reads the files itself (`claudeSessionInstructions` in
`apps/server/src/providers/claudeDriver.ts`), as text with no authority,
and appends them to Claude Code's own system prompt. Every Claude launch
sends `systemPrompt: { type: "preset", preset: "claude_code" }`, with
Octant's additions only in `append`: agent-sdk 0.3.211 reads a missing
`systemPrompt` as the custom prompt `""`, which the runtime put in place of
its default prompt (output styles, commit and pull-request guidance,
environment details), so until 2026-11-14 Claude ran without its own prompt.
The appended text is fixed for the session, so it never moves a turn's
cached prefix. The account's file is
`CLAUDE.md` in its config folder (`CLAUDE_CONFIG_DIR`, else `~/.claude`);
the Project's are the files Claude Code's loader reads at its root
(`CLAUDE.md`, `.claude/CLAUDE.md`, `.claude/rules/*.md`, `CLAUDE.local.md`)
and the files they import with `@path`, expanded as below. Ancestors above
the Project root are outside the Project and are not read, and Claude Code
loads a nested folder's file only once it reads inside it, so neither is
added. Where the source is on, Claude Code loads the files itself and Octant
adds nothing, so nothing doubles. A file over 64 KiB, past 256 KiB in all,
not UTF-8 text, or resolving through a symlink outside its folder, or
through an import outside the account's and the Project's folders, is skipped
and the reason logged. The host reads these files outside every
gate, so below Full access a file or import the secret guard protects (the
check a `Read` of it meets) is skipped as `protected` before it is opened,
and at every level so is the account's own sign-in (`.credentials.json`,
`.claude.json` and its backups, a secure-storage folder of its own); at Full
access the secret guard does not apply, as for Claude's own tools. Text threads (no folder) and single-use sessions
read none.

The setup is on by default for every key provider account at every level;
the person turns it off per account or per thread
([Architecture: providers](../architecture.md#providers)). An account the
person turned off carries none of it below Full access, and never the
runtime's own web search and fetch: `webTools` resolves off in every thread and
at every level, Full access, a trusted Project, and the thread's On included
(maintainer decision, 2026-11-15). Each driver honors it with the web-tools
switch in the table above.

Plan's read-only rule and a text thread's withheld filesystem and shell stay at every
level, and the provider's telemetry and self-update follow the person's two
provider switches ([Provider channel switches](#provider-channel-switches)),
which no native feature turns on. The provider's own memory is on by default in folder and checkout threads outside
Plan, as in the provider's own app, and the person turns it off per
provider account (maintainer decision, 2026-11-14; the account stores only
the off, as `ownMemory: false`, and an older stored `true` reads as on).
With it on, Claude Code launches without `CLAUDE_CODE_DISABLE_AUTO_MEMORY`,
in Plan and text threads too with its memory read-only (Octant's gate refuses a file
write into the account's `CLAUDE.md` or a `projects/<folder>/memory/` folder
there, since Claude Code's own check allows one unasked), and Codex's
app-server starts without the `features.memories=false` override, on a
process of its own: outside Strict in every thread, Plan and text threads included, as
in Codex itself (maintainer decision, 2026-11-21); under Strict in folder and checkout threads outside Plan only, because Codex writes `~/.codex/memories` by itself
after a turn (maintainer decision, 2026-11-16;
[architecture](../architecture.md#security-and-authority));
OpenCode and Mistral Vibe have no such memory and no setting
([architecture](../architecture.md#one-thread-and-its-bindings)). Folder and checkout threads share one capability set, so each runtime starts a folder
session with its shell at the thread's level exactly as it starts a checkout
session, as the
[architecture's folder rules](../architecture.md#one-thread-and-its-bindings)
state per provider. A native child run, a native
web read, and a provider's review verdict are journaled where the runtime
reports them; where it does not, the capability report says so.

Codex reports each finished review of its own reviewer as
`item/autoApprovalReview/completed` (observed in the codex-cli 0.164.0
app-server schema, where it is marked unstable, so the adapter reads only the
ids, the status, the reviewed item, the risk grade, and the rationale, and
treats the rest as optional). `approved` and `denied` are verdicts; `timedOut`,
`aborted`, and `inProgress` are not. Claude Code reports a refusal by its
automatic-mode reviewer as a `permission_denied` system message with the reason
type `classifier` (Agent SDK 0.3.211), and nothing for a call it approved. A
denial for any other reason is ignored. Mistral Vibe's
`auto-approve` mode sends no per-call verdict over ACP.

### Mistral Vibe surface

Mistral Vibe uses `vibe-acp`. Its second stdio interface, `vibe-app-server`,
has no negotiated protocol version and expects its client to ship with the
server. Octant uses that companion only for a verified worktree move,
with both executables pinned to the reviewed release. The shared ACP
driver handles Vibe's other extensions within its profile.
The 2026-12-11 general ACP policy still applies to other profiles.

Usage, context and forms start at 3.0.3. The model, compaction, session copy
and file review behavior below was reviewed on 3.2.0. Later releases keep
each feature unverified, subject to the same live checks. Older or unreadable
releases cannot claim it on the strength of a newer release.

The ACP usage update omits the remaining Vibe Code allowance. For an API-key
instance Octant reads the monthly window from Mistral's billing endpoint
with the key Settings already holds under the
[account usage endpoint](provider-registry.md#provider-sign-in-and-account-usage) rule.
When the included allowance runs out with pay-as-you-go enabled, further
use counts as extra usage and the account remains available.

**Questions.** The adapter advertises ACP `elicitation.form` on 3.0.3 and
later releases and declines URL elicitation. Only an active originating
native session may ask; one form callback is pending at a time. It maps the
runtime's bounded string/array choice schema to the shared questionnaire,
refusing unsupported constraints, oversized asks, duplicate choices and
mismatched sessions rather than shortening the ask. Single and multiple
selections and written alternatives return to the original property names and
choice values only after validating the complete answer. The adapter keeps the native callback/property mapping privately; public
question and option identities are generated by Octant. A global comment
is unavailable because this wire has no place to return it. Invalid answers
leave the question pending; accepted answers are one-use. Interrupt, turn end
and scope closure cancel the owned callback, and late answers are refused.
Text, folder and checkout threads use their existing questionnaire surface. A folder thread additionally
sanitizes displayed text and accepts a structural response under its existing
no-path/no-URL boundary before private SDK serialization. No account call,
source fixture or empty-history probe constitutes signed-in acceptance.

**Model selection.** When the agent advertises session loading and a selectable
model, a resumed turn can change models. Vibe writes model and thinking choices
to `config.toml`. Each process gets a private copy under a temporary `VIBE_HOME`,
retained with the process and removed when it closes. The account's sign-in,
native setup and session store stay in place. A linked, protected or unreadable
configuration refuses the launch to protect the person's files and account.

**Fork and rewind.** A checkout thread records the last live assistant message ID when the
agent offers load, fork and close. A same-folder rewind uses an isolated Plan
process to load the recorded session and locate the user message whose final
answer matches that ID. Vibe takes the user ID in `session/fork`'s
`_meta.messageId`. A top-level field would silently copy later turns too.
Octant closes and reloads the child and compares a digest of the visible user
and assistant content through the selected answer. Vibe renumbers the copied
messages. The original conversation and workspace stay untouched. A missing
or ambiguous anchor, busy source, changed instance, folder, mode or model, or
unverified copy uses the [text handoff](provider-sessions.md#native-session-anchors).
For a new managed worktree of the same bound repository, Octant can move
a verified child. It rechecks access and both checkout roots and closes the
copy before starting the same installation's local `vibe-app-server` under
Plan. Both entry points must report 3.2.0. The companion must confirm an
idle child of the recorded source in its original folder with no extra roots.
Only that child's ID goes to `session/relocate`. Its response, the destination
session list and a fresh ACP replay must agree on the copy and its history.
A failed check uses the [worktree handoff](provider-sessions.md#native-session-anchors).
An unused copy may remain. No direct session-file edits or trust changes occur.

**Requested compaction.** The probe and the session must advertise `compact`.
The host calls the provider SDK's `compact` port for the existing session.

The command runs only while the session is idle, exclusively from ordinary
turn traffic. Its private connection stays quarantined until the owning host
closes it; a later turn resumes the saved native history on a fresh connection.
It sends `/compact` once and requires one structured start and
one completed update with the same native tool-call identity. `end_turn`,
English progress/refusal text, duplicate or mismatched receipts, another
session's updates, failed status and unexpected client requests cannot prove
compaction or prove that history was unchanged. Ambiguous outcomes fail with
`sessionMayHaveChanged`; the owning host service closes the runtime. A proved
completion emits one requested `context-compacted` boundary, with no invented
turn/tool activity, token figures, cost or command exit status. Native usage
updates retain their existing accounting rules. The command has the host's
five-minute operation bound; cancellation addresses only its owned native
session and removes the temporary observers before scoped process cleanup.
This request adapter does not implement an automatic-compaction policy.

**Native file review.** Current checkout Changes can read Vibe's checkpoint,
edit scopes, comparisons and line anchors only while the original checkout
session is idle and retained. The pool normally keeps a process for 30 seconds
and holds at most four across providers. Eviction, another turn or process
exit can end availability earlier. Processes bound to a per-turn sandbox
policy end with that turn and offer no idle checkpoint. Vibe 3.2.0 loses the review checkpoint on
cold load. Octant never recreates it from Git, starts a new session or sends
a prompt for review. After eviction, [saved checkout comparisons](code-worktrees.md#saved-file-review)
remain available independently of Vibe's decisions.

Only a person in a local window with write access to checkout threads can approve or
revert an eligible pending text edit for the selected file and provider
scope. Revert needs explicit confirmation. Octant rechecks authority, the
bound checkout and working folder, session, provider, model, current policy,
native review state and file contents before acting. Changes after preview,
manual or opaque edits, dependent edits, linked paths and protected files
are refused to prevent overwriting someone else's work. Git still owns the
checkout comparison and discard. Historical comparisons keep their Git
evidence.

**Usage.** A read-only signed-in ACP probe on 2026-11-03 confirmed 3.0.3's
`usage_update` with `used`, `size` and cumulative `promptTokens`,
`completionTokens` and `cachedTokens` in `_meta`, including an initial
zero-token snapshot. Its installed source confirms that loading a session
restores these cumulative counters, while `used` measures the current context
independently of billed tokens. The adapter captures the new/load snapshot
before sending a prompt, then reports only the counters added since that
baseline. Accounting is emitted once when the prompt settles, using its final
cumulative `usage` receipt. The final receipt also seeds the next baseline, so
a delayed notification cannot charge the preceding turn again. Context is
included only when the latest valid snapshot's token totals match that receipt;
otherwise the older occupancy is omitted. A missing baseline or final receipt,
or a malformed, partial or regressing snapshot, leaves usage unavailable for that turn.
Later valid updates cannot repair an invalidated turn. A turn that fails
before its reply (a rejected prompt or a failure raised mid-turn) reports the
counters its latest valid snapshot added since the baseline, with that
snapshot's context, before the failure. Late snapshots update
the next turn's baseline without producing a turn event. Startup captures at
most one native identity; mixed or mismatched identities leave no baseline.
An older release has no verified baseline and reports no usage.

The runtime's `cost` reprices cumulative tokens at the current model's rates.
The adapter leaves provider cost absent because this is not a verified
turn-cost receipt. Ordinary token-based estimates and unknown-spend rules
still apply. Existing ceilings use the provider's current usage capability for
historical rows too. Once this release reports usage support, older unreported
Vibe turns in the active budget window can refuse further turns as unknown
spend; reported tokens with no applicable price also refuse a money ceiling.
No budget policy or historical ledger value is changed. It infers no compaction
event, review verdict or command exit
from a usage update. The probe sent no model prompt, so nonzero usage and
packaged-app turn accounting remain live-smoke scenarios.

Both surfaces run a short allowlist of read-only shell commands (`ls`,
`cat`, `grep`, `git status`, and the like) without a permission request in
its `ask` agent, as Vibe's own app does. Its profile does not set
`shellWithoutRequest`: every other command still reaches Octant as a request,
and below Full access the launch's Seatbelt profile confines those reads to
what the session may already read. Refusing Vibe at Guarded over them would
be stricter than Vibe's own app.

## Provider question sets

When an agent asks several things at once, the person answers one
questionnaire, whichever provider asked (maintainer decision, 2026-11-28). The
adapter turns the provider's set into one `user-input-request` carrying a
[questionnaire](workspace.md#inline-questionnaires) and replies to the
provider once, in the provider's own answer shape, when the person sends it:

| Provider          | Asked through                    | Kept per question                                                                      | One reply                                                                                            |
| ----------------- | -------------------------------- | -------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------- |
| Claude Code       | `AskUserQuestion` (at most four) | header, choices with descriptions, multi-select, a written answer                      | the callback's `answers` map, keyed by question text; several choices are one comma-separated answer |
| Codex             | `item/tool/requestUserInput`     | header, choices with descriptions, a written answer (Codex's own `isOther`)            | `{ answers: { [id]: { answers: [...] } } }` for the whole set                                        |
| OpenCode          | the `question` tool's form (2.x) | header (the field title), choices with descriptions, multiselect, the field's `custom` | the form reply, a list for a multiselect field and one value for any other                           |
| ACP session forms | `elicitation.form`               | the field title as header, each choice's `description`, single or multiple             | the form's property names and choice values ([Mistral Vibe surface](#mistral-vibe-surface))          |
| Octant's harness  | the `ask-user` tool              | as the agent wrote it                                                                  | the decoded response, as the tool's result                                                           |

The managed question tool accepts files when the person writes an answer.
Direct endpoints use `ask-user`. A text, folder or checkout lead with
[managed tools](#managed-runtime-tool-transport) can call `octant_ask_user`
through a dynamic tool (Codex), the SDK server (Claude Code), a session MCP
bridge (local OpenCode and capable ACP agents), the Pi extension, or
Oh My Pi's session host tools over standard input and output. Each call uses
the same questionnaire and [upload limits](host-protocol.md#question-and-questionnaire-contracts).
The registry's model capabilities govern images. Pi's bridge takes PNG and
JPEG only. A session without a suitable transport, including a resumed
session that never registered the tool, keeps its existing question path.
Provider-native forms above keep their native replies.

The tool result contains the answer and per-question receipts. Separate
text blocks identify the matching receipt, and image blocks follow the
one-based index on each image receipt. Only the live request gets the file
contents. Octant records no file bytes in its question history. An external
runtime or service can retain tool results under its own session policy.
Child runs keep their existing questions. A cancelled request cannot pass
files into a later call or message.

- Question ids are `q0`, `q1`, ... and choice ids `o0`, `o1`, ..., by
  position. A "(Recommended)" mark at either end of a choice's label becomes
  the choice's recommended flag; the provider still gets back its own label,
  mark included.
- A provider's own form returns no comment, so these questionnaires offer
  none.
- The card's title is the one question, or the set's headers joined with
  " · ", or "N questions" when a question has no header.
- One validated response answers the whole set; an answer that leaves out a
  question, names a choice the question does not offer, or breaks a
  selection limit answers nothing and the question stays open. A set of one
  question also takes a plain written answer, for a surface that sends only
  text.
- A set a questionnaire cannot hold keeps one request per question, so
  nothing the provider asked is cut or reworded: more than four questions, a
  question with no choices (Codex), or a question asking for a secret
  outside Strict, which is answered in a masked field and kept out of every
  record (Codex). Every question path shares one ceiling of twenty choices;
  a provider that offers more is refused rather than cut.
- A subagent's set is asked on its parent's thread as the same one
  questionnaire, and its one answer goes back to the subagent's provider.
- An ACP profile that reports `userQuestions: "unsupported"` keeps refusing
  questions honestly; this rule does not widen what it may ask.

## Reading what a runtime sends

What a provider runtime sends is read tolerantly (maintainer decision,
2026-11-25; built for Claude Code, Codex, OpenCode and the ACP agents). An
unknown message type, subtype, field or value is dropped, or read as a neutral
value, and never fails the turn or closes the connection. Rationale: each
runtime release adds or reorders some, and each one used to fail the turn, on
OpenCode for every session of the server. The host still reads its own inputs
strictly
([Architecture: Overview and principles](../architecture.md#overview-and-principles)).

What stays fatal is what guards authority or the transport:

- A Claude Code launch that reports another working directory, permission
  mode, MCP server or tool than it was given; a status naming another
  permission mode; a `tool_use` for a tool the session was not offered; and a
  write Plan disabled that the runtime reports as succeeded.
- A running Claude Code session that announces itself again as something else.
  The runtime repeats its announcement in a session that goes on: after a
  steer, a finished background command or a move to Plan. The session goes on
  while the announcement names the same session, version and model, the access
  the host last gave it, and no tool or connection beyond what it was granted.
  Its folder is judged as [every tool call is](runtime-claude.md): a folder the
  session holds, or outside Strict in folder and checkout threads any other, where each call
  still asks. Anything wider, or another identity, ends the session.
- A malformed approval or question request. It is never answered allow.
- Transport corruption: malformed JSON framing or an oversize line.

Per runtime:

- **Claude Code.** A frame that does not follow from what the turn knows (a
  result for a call it never saw, a second report under one id, an unknown
  task, a frame after the turn ended, a message kind this build does not
  know) is dropped, and the first report stands. Usage figures the runtime
  left out, or sent in a shape this build cannot count, are omitted: the
  spend for that frame is unreported, never zero, and the turn's running
  total stands.
- **Codex.** A notification that cannot be read is dropped, a request that
  cannot be read is answered `-32601` (method not found), and a response
  nobody waits for is dropped. Only transport corruption closes the
  app-server connection. `turn/completed` always ends the turn, also when
  it cannot be read in full: with a readable thread and turn it ends by its
  status, or fails when it carries an error of any shape or an unreadable
  status; with only the thread readable, that thread's running turn fails;
  with neither, the connection closes. An unreadable
  `thread/tokenUsage/updated` is dropped, so that usage is not counted.
- **OpenCode.** An unknown event or status reports nothing. A permission
  request Octant cannot classify becomes an ordinary approval, its action
  shown as `unknown` when the request names none. A form that
  is not a question is cancelled back to OpenCode with a message saying this
  client cannot show it; the turn fails only when that cancel cannot be
  sent. A file change no grant names is recorded and the turn continues
  outside Strict, and fails the turn under Strict.
- **ACP agents.** Every agent's session updates are read tolerantly: an
  update after the prompt answered, an update under another session id, a
  repeated start or finish, and an update for a call never started are
  ignored or read as the start they imply. A tool-call update that arrives
  for a finished turn is applied to no turn and does not fail the finished
  one; the driver closes that process at stop instead of keeping it warm,
  because the agent is still working for a turn that is over. A profile with
  `toleratesStrayUpdates` keeps its process there
  ([Google Antigravity](runtime-acp.md#google-antigravity)).

## Claude Code

Claude Code's runtime rules—model overrides, permission modes, loop detection,
full built-in tool set, native plan capture, background commands, workflows,
fork/rewind, external sessions, scheduled wake-ups, and Code Mode—live in
[Claude Code runtime](runtime-claude.md).

## Codex

Codex's runtime rules—native workspace-write sandbox mapping, app-server
routes, Project configuration, skills and plugin mentions, and review—live in
[Codex runtime](runtime-codex.md).

## OpenCode

Octant runs OpenCode 2 from 2.0.22, the first release whose server routes,
permission events and question forms were read; the minimum is stated once,
in the launch (`OPENCODE_MINIMUM_VERSION`). An install whose version read
names an older release, OpenCode 1 or one of the first OpenCode 2 builds,
speaks another protocol: nothing is started for it. The provider reports
`incompatible` (`runtime-incompatible`) with the release it found and
"Provider runtime 2.0.22 or later is required.", the sentence every runtime
below its minimum gets, and a session that reaches the launch is refused with
"This OpenCode is too old for Octant. Upgrade to OpenCode 2 (2.0.22 or
later), then check the provider again." A thread whose stored session such an install created resumes as a
session that is no longer available, and starts on a new one. A feature that
needs a later release is switched off on an older supported one and never
refuses the session: file changes and compaction from 2.2.0, the person's
own configuration and steering from 2.4.1.

**Native goals.** From OpenCode 2.2.5 the driver subscribes to the session
before reading its goal with `opencode.goal/get`. A newer
`rpc.opencode.goal.changed` wins over the read. The task list shows the
objective, status, rounds and any reason alongside OpenCode's todos. Idle
between rounds leaves the turn open while the goal is active. Pausing,
clearing or completing the goal releases an idle turn. `/goal`, `/goal pause`
and `/goal clear` need no new execution. These are OpenCode's own goals.
They never set or complete an Octant thread goal.

**Project models.** Opening the model picker in a folder or checkout thread asks the host for the
chosen account's models in the authorized Project or checkout. This requires
native Project configuration. The local driver reads static model
entries under `providers` or the legacy `provider` key in regular
`opencode.json` and `opencode.jsonc` files at the root and
under `.opencode/`. It skips links and files over 2 MiB and runs no Project
code for the picker. Extra rows marked **Project** are unverified. Admission
checks the selected model against OpenCode's connected providers for that
folder. On Windows this check requires a non-Strict launch and keeps all tools denied.
A verified model can make the selection ready even when the account has no
connected models outside the Project. No Project row enters the account
catalogue or another Project.

**External servers.** A separate account can connect to an existing OpenCode
2.x server from 2.4.1. Its fixed address is an HTTPS origin or HTTP on
loopback. The server must reject anonymous access to `/api/info` with 401.
Octant then uses the account's stored password with the default `opencode`
username and refuses redirects. The server must see the same absolute
Project paths. Only trusted folder and checkout sessions with native Project
configuration outside Strict, Plan and the local sandbox can run there.
Octant applies session permissions but cannot confine that process or
control the server's plugins. It never adopts its PID, installs a local
tool bridge, imports local sessions or manages that server's installation.
The launch and isolation rules below apply to local servers.

A session's events come from the server's event stream (`/api/event`), one
subscription per server. Ending it cancels the open stream rather than
aborting its request; an abort while the stream is still opening cancels the
request. Bun's fetch errors the body of a request whose signal aborts, and the
SDK's own cancel of its reader then rejected with that error where nothing
could catch it: the host ended on the unhandled rejection as each turn
released its session, and a restart re-ran the turn and ended again (OpenCode
SDK 1.18.0 on Bun 1.4.4, 2026-12-01).

Session create takes no ruleset, so on its private configuration each launch
writes its session posture — the level's rules in OpenCode's action names
(`shell`, `subagent`, with the older `bash` and `task` spellings denied
alike), every namespaced tool and skill denied, and only that
connection's app-managed tool bridge allowed — into the private
configuration, where OpenCode appends it after every agent's built-in rules
(its default agent otherwise allows everything); a launch that names no
posture denies all. File reads (`read`, `glob`, `grep`, `list`) are allowed
at every level, Plan included, so OpenCode reads inside the
Project and its extra folders without asking, as Octant's Claude Code file
gate does. `external_directory` asks for every other folder below Full
access, on the native launch and the ACP launch's configuration alike, is allowed at
Full access, as OpenCode allows it on its own, and stays denied in Plan, which
cannot approve anything (maintainer decision, 2026-11-14); the protected-file
refusals below still apply. Below Full access the launch's OS sandbox still
holds writes to the Project's folders, so an approved edit outside them fails
there. The outside-folder rules come after the person's own rules and the
namespaced-tool deny, whose `*_*` also matches `external_directory`. Under the
catch-all `ask` they had asked at Guarded and never ran in Plan, which
cannot approve anything (maintainer decision, 2026-11-14). Refusals come last
so nothing reopens them: OpenCode's own `.env` refusal (its default agent's
rules come before Octant's, so the read allow would otherwise lift it), and,
for `read` and `list`, each entry of Octant's protected-file list in force
(`openCodeProtectedReadRefusals`), a name pattern refused as its whole folder
since OpenCode's wildcards cannot say a regular expression. At Full access
the secret-path refusals do not apply, as for Octant's own file tools: only
the Provider sign-ins group stays refused there, still
last, and the person's added paths and every other group are readable
(maintainer decision, 2026-11-15). The host narrows the list
(`protectedAtLevel`) and passes the driver both lists, below and at Full
access, as plain paths; the driver only picks one by level and by Strict
(`openCodeProtectedPathsFor`) and imports no host policy. Outside Strict the
Full access list applies at every level, so OpenCode's own tools use the
other protected files as on their own, and its wall drops the same files
(`protectedFiles: "provider-sign-ins"`); Strict keeps the whole list below
Full access ([Architecture: Octant adds no restrictions of its own unless
Strict is on](approvals.md#approval-policies)). A Full access launch
runs outside Octant's sandbox, so no OS rule narrows with it; one that kept
its sandbox keeps the Accept edits wall and its whole OS deny list. Plan also allows
OpenCode's other read-only tools without asking: `todowrite`, `todoread`,
`codesearch`, `lsp`, `webfetch`, and `websearch` (maintainer decision,
2026-11-14), and outside Strict so do Ask first and Accept edits
(maintainer decision, 2026-11-25; built); under Strict those two levels
keep asking for them. A web read or code search still marks the thread as outside
content, as in folder and checkout threads; in Plan edits, the shell, delegation, and outside
folders stay denied, and the person's own deny rules still apply. OpenCode
has no per-launch MCP flag; it registers runtime MCP servers through
`PUT /api/experimental/mcp/{server}` (removed with `DELETE`), which Octant
uses for the bridge. A config-file `mcp` entry also works but connects
lazily after the first turn has started, so it is not used. Registration
turns Code Mode off for the bridge, so each tool is offered by name as
`<server>_<tool>` and matches the bridge allow rather than OpenCode's own
`execute` tool, and it waits until `GET /api/mcp` reports the server
`connected`, because the add answers while the server is pending and its
tools join a session only once connected; any other status fails the
registration closed. 2.0.22 names the calling session in the call's
`ai.opencode/sessionID` metadata, and the bridge refuses a call that names
another session. App-managed tools are reported `supported` only for 2.0.22 and 2.0.27 exactly,
the releases the hostile-configuration check was repeated against (2.0.27
passed the same check and the same app-tool round trip through a real launch
as 2.0.22, with no change to routes or events), on macOS and Linux, where
the probe registers an empty bridge and OpenCode lists its tools (Linux
built under [Provider reach Octant no longer narrows](approvals.md#approval-policies),
maintainer decision, 2026-11-16). A Linux launch reaches the bridge as Pi's
does: on the shared host network a provider launch has by default, or, when
Network limits proxy the launch, through the egress forwarder's loopback
relay, which opens only the bridge's port; a Windows launch, which has no
Octant sandbox, reaches it directly ([Windows launches](#windows-launches)).
Those two exact releases are a launch-confinement attestation (the
hostile-configuration check proves no other tool enters the launch), not a
feature claim, so the release-range rule under
[Probe before a profile ships](runtime-acp.md#probe-before-a-profile-ships) does not widen
them: on any other release a Full access thread is offered the tools as
mixed, and so is a folder or checkout thread outside Strict below Full access
([Octant's tools outside Strict](#octants-tools-outside-strict)). OpenCode's
other floors (native file-change and compaction routes from 2.2.0, the
person's own configuration and steering from 2.4.1) are the earliest releases
whose server was read for those routes, and every later release keeps them;
each switches its feature off on an older release and reports it as
unavailable there. Project resolution
starts Git, which the text-thread, Plan, and folder-thread jail refuses; on macOS those
launches get the failing `git` stand-in described under
[Security and authority](../architecture.md#security-and-authority), so OpenCode offers turns in every thread there. On Linux it runs turns in every thread too (maintainer
decision, 2026-11-16, replacing the 2026-11-14 refusal of text threads and Plan): its
text thread and Plan launches start processes inside a read-only capsule with the
same stand-in first on `PATH`, and the probe attests that capsule
([Plan and text tool parity](approvals.md#approval-policies)). On Windows
it runs turns in every thread outside Strict without an Octant jail (below). A
host that is neither macOS, Linux, nor Windows refuses a text thread or Plan launch before
it starts with a sentence naming why and reports `turnModes` with text threads and
Plan unsupported (`host-confinement`), which the provider's Settings page
shows as where it runs turns. Rationale: there the jail text threads and Plan need can
start no process, so it cannot give them the `git` the runtime starts. 2.0.22 names its turn events without the `session.next.`
prefix earlier 2.x builds used (`session.text.*`, `session.reasoning.*`,
`session.tool.*`, `session.step.*`, `session.execution.*`), identifies a
tool call by `id`, and names the tool only on `session.tool.input.started`;
Octant folds them onto the earlier names, so one mapping reads them. `session.execution.succeeded` completes the turn, its
`failed` and `interrupted` outcomes fail or interrupt it (a `shutdown`
interruption holds it, below), and a scheduled retry reports nothing, so
the turn keeps running while OpenCode retries. Queueing, lifecycle, part start and end, and running
usage totals report nothing (each step reports its own usage); any other
event is ignored ([Reading what a runtime sends](#reading-what-a-runtime-sends)). Approvals map
through 2.0.22's `permission.asked` event and its reply route, whose body
is `{decision}`. An approval is answered `once` unless the host's default is
`project-default` and the person let OpenCode run as itself
([Key providers](#key-providers)): `always` saves a grant in OpenCode's data
directory, which it shares with the person's own use, outside Octant's
revocation. A checkout thread's approval is answered `once` on either of the
thread's settings, whatever the host's default
([The thread's own persistence](runtime-acp.md#the-threads-own-persistence)), and does not
say a grant is saved. In a folder thread it is answered `always` (built): the answer is journaled
like any other, and the approval's description says the grant lives in
OpenCode's own settings for the repository, where clearing it is the way to
revoke it. It is the one case where a plain allow is kept at **One action at a
time**, so the info mark of How long approvals last says it too, beside the
general threads and Octant's own agent, which offer Allow for this session at
either choice (2026-12-28). A helper's allow is answered `once` on either
setting (maintainer decision, 2026-12-29).
OpenCode then makes later matching edits without asking and
settles other pending requests the grant covers, so the files an `always`
answer names, and those of a request OpenCode settled by itself, stay
admitted by the file-change check while the native process that earned them
runs; the admission is a ledger of that process's generation, retired with
it, so a later connection of the same Project admits nothing the earlier
process remembered, and after a host restart or process exit such an edit
fails the turn until it is approved again. The ledger holds at most 1,024
file names per process and fails closed: a request whose new names would not
fit whole is answered `once` instead of being remembered by half, and a
request OpenCode settles by itself cannot be re-answered, so the same full
ledger leaves it the one-use admission a `once` answer gives rather than
nothing. Approval-gated
honours permission grants the person saved in OpenCode itself for the
same repository: OpenCode keys them by the repository's root commit, keeps
them in its own data store (shared with the person's own use because
provider credentials live there), and applies them as allow after Octant's
rules. Octant's denies still win, so Plan's denials hold (a folder thread's shell
and subagents follow the level as a checkout thread's do), and Octant itself never writes such a grant because
it answers approvals `once`. With the setup on, the person's OpenCode rules
apply over Octant's level rules, with Plan and a mode's withheld tools still
Octant's denies and the outside-directory ask below Full access still
Octant's (built). Octant reads the
`permission` rules (and the `permissions` list) from the person's
OpenCode configuration when a session starts, in the order they wrote them,
and places them ahead of the level's first deny. It drops a catch-all allow
or ask, because only the guardrail level may lift a whole thread, and the
allow and ask rules for `external_directory`, `question`, and `*_*`, which
Octant owns. Their `skill` rules are read apart: outside Strict with
skills on they apply in place of the level's ask for every skill, so an
allow loads a skill unasked and a deny holds (maintainer decision,
2026-11-25; built); elsewhere they are dropped.

A person's deny is honoured at every level, Full access included, because it
is their own choice and only narrows (maintainer decision, 2026-11-25;
built). A catch-all deny is kept where they wrote it among their rules, so
an allowlist-style configuration (refuse everything, then allow reads and a
few commands) refuses in Octant what it refuses in OpenCode, and the allows
written after it still open what they open there; it is restated for skills
as a skill deny. Their deny of `*_*` is kept with their other rules. Their
rules for folders outside the Project, `external_directory` and any wildcard
action that covers it, are replayed after the level's own outside-folder
rules from their first deny on: a deny stays a deny, and a later allow or ask
of theirs, which carves a folder back out of the deny, is replayed as the
level's own answer for that folder (ask below Full access, allow at it,
deny in Plan), so their allow never opens more than the level does. Their
deny also wins over a Project's extra folder. The thread's attachments
folder, the `question` tool and Octant's own tool bridge stay Octant's to
decide and are not refused by a person's catch-all. Rationale: OpenCode
applies the last matching rule over the agent's rules and then the session's
(`Permission.evaluate` in the opencode v2.4.1 binary concatenates the two
and takes the last match), so a rule keeps its meaning only in its place;
the catch-all deny and the outside-folder deny used to be dropped, which
left someone with an allowlist-style configuration more allowed in Octant
than in OpenCode itself. At most 200 rules are read. An edit their rules allow for a file is admitted by the file-change
check, as OpenCode itself would make it; a shell command allowed this way
runs without an approval card and without Reviewed's reviewer. Clearing the
saved grants or the rules in OpenCode restores the prompts. A reject settles every pending request
in the session, so each settled request is forgotten. With the setup on, the
MCP servers in the person's own configuration (local commands and remote URLs,
at most 32, read in both shapes OpenCode has written them: `mcp.<name>` with
`enabled: false`, and OpenCode 2's `mcp.servers.<name>` with `disabled: true`)
are written into the launch's private configuration as `mcp.<name>`, which
2.4.1 still reads, and their
tools follow the level instead of being denied outright; a server's environment and
headers keep only a reference to a variable the host has (`{env:NAME}`), and a
server whose command line or URL carries a credential is left out, so the
secret stays where the person keeps it. Plan keeps them off, and a text thread's confinement still applies to
what they run. `task` is always allowed outside Plan, and Plan still denies it
(maintainer decision, 2026-11-15; built;
[the provider's own permission system decides](approvals.md#approval-policies)).
Sessions OpenCode's `task` tool delegates to are followed from
their `session.created` event, which names the parent: each is shown as a
child run (starting, running, completed or failed), its permission and
question requests are handled as the parent's own, so the person answers them
at the same level and the reply goes to the child's session, and a web read it
makes marks the thread. Nothing else a child says joins the parent's
transcript. Questions reach the person through the thread's questionnaire
(maintainer decision, 2026-11-14: Octant adds capabilities to a
provider and never takes its core features away). 2.0.22 serves no question
routes; its `question` tool publishes a `form.created` form marked
`metadata.kind: "question"` with one field per question, keyed `q0`, `q1`, ...
(the question as the description, its header as the title, its choices as
options), and takes the answer at
`POST /api/session/{id}/form/{form}/reply` as `{ answer: { q0: ... } }`
(read from the v2.0.22 and v2.0.27 source). The whole form is one
questionnaire answered once ([Provider question sets](#provider-question-sets)):
a multiselect field takes a list of the chosen labels, any other field one
value, as the form's `Form.Value` allows (read from the 2.4.2 build). A subagent's form is asked the
same way and answered in the subagent's own session. The written posture
allows `question` at every level, Plan included, since a question changes
nothing, and the capability is reported `supported`. A question asking for
several answers (a multiselect field) is asked as one, and only a set the
questionnaire cannot hold that has one, or a question offering more than twenty
choices, fails the turn as too large to show. A form with a question that asks for a password,
passphrase, API key, access token, or private key is never shown or
journaled: each of its fields is answered at once with the refusal Codex
gets, telling the model Octant does not collect secrets in chat. Any other form (a sign-in, a server's own request)
is cancelled back to OpenCode with a message saying this client cannot show
it, and the turn continues; it fails only when the cancel cannot be sent,
rather than hang on an unanswerable form. Resume,
interruption, and tool activity are reported. A Stop the person asked for
(`user`) and OpenCode's own `superseded` and `inactivity` interruptions stay
ordinary interruptions; a `shutdown` interruption, or the OpenCode process
exiting under a running turn, is nobody's Stop, so the adapter reports
`waiting` with a reason naming what happened, the turn ends as failed with
those words, and nothing sends it again on its own; each allowed or approved edit
request admits one reported change to each file it names (resolved against
the project root; `*` admits one change to any file), rejecting one request
never withdraws another's grant, and a change to a file no remaining grant
names fails the turn under Strict; outside Strict it is recorded as a change
the runtime made and the turn continues, since OpenCode holds its own
permission rules there (maintainer decision, 2026-11-25). An event Octant
does not map is ignored. The probe also asks the confined server to answer for a
directory carrying a Git marker, made in the launch's own scratch directory
because every launch profile denies the host temporary directory beneath
`/private`; it attests by creating a session there and then deletes that
session, best effort, because OpenCode keeps sessions in the data directory
it shares with the person's own use and their provider credentials. A
failed delete leaves one empty session and does not change the result. A
runtime that cannot answer (observed with 2.0.22 on macOS as HTTP 500
without the stand-in) reports `incompatible` with its models listed and
every capability unsupported, and no turn is offered.

File changes and runtime compaction are claimed only from 2.2.0, the
release whose server was read for them; an older release reports no file
changes and compaction `unavailable`. Reading a local 2.2.0 server with no prompt sent showed
the `file.edited` and `session.diff` events, `GET /api/session/{id}/diff`,
and `POST /api/session/{id}/compact`. A reported file change is held to the
grants described above, so the capability adds no authority: under Strict a
change no grant names still fails the turn. Compaction sends the route with
`delivery: "queue"`, which returns the queued item at once; the compaction is
reported by `session.compaction.ended` or `session.compaction.failed` and then
the idle that closes its run. The adapter holds the request open until that
idle and keeps it out of the turn mapper, so a compaction is never read as a
completed turn. `ended` is a compaction that happened and emits a requested
`context-compacted`; a `compaction.unavailable` failure (a session with nothing
to compact yet) is refused `nothing-to-compact` and attests the history was
left alone; another named failure says the same; a run that closes without a
report, a stop, or a lost runtime may have changed the history. A missing
route (404 or 405) is refused as too old, a refusal from the server is a
failure that changed nothing, and a lost answer is a failure that may have.
A turn is refused while a compaction is pending, and a compaction is
refused while a turn is running. Rationale: the narrower reading holds the
claim to the one release read, because the route and the completion events
differ between 2.x releases and a later one that changes them would otherwise
be trusted unseen. The summary and token figures were read only as event
shapes, never from a model run, so no before-and-after figure is reported.
A session carried on to another of the instance's models needs no further
work: every prompt names the thread's model (`modelSwitch`).

From 2.3.1 OpenCode prepares a compaction's summary in the background by
default (2.3.0 named it `precompute` and kept it off) and reads
`compaction.background` from each configuration document, the last winning
(`config/plugin/compaction.ts` at v2.3.1; the installed 2.5.1 binary reads the
same key). With the person's Background compaction switch off, a server
Octant starts on such a release sets it `false` in the inline
`OPENCODE_CONFIG_CONTENT`, the document OpenCode reads last, so a Project's
own configuration cannot turn it back on: alone beside Octant's private
configuration, and merged beside the person's other keys on a launch on their
own configuration, JSONC included.
Inline text that does not parse is replaced by Octant's rules, as before. With
the switch on OpenCode's own setting stands. A running server keeps the value
it started with, and a parked one is reused only by a session with the same
switch. An external server is never changed (`backgroundCompaction:
unsupported`). A compaction that uses a prepared summary is announced like any
automatic one (`session.compaction.started`, then `ended`), and is journaled
as an automatic `context-compacted`. Its `ended` event carries the cost and
tokens of every summary call it used, the background ones included, and that
figure is added once to the prompt's running usage; `session.usage.recorded`
repeats it inside OpenCode and stays bookkeeping. A prepared summary OpenCode
discards is billed by it but never announced, so Octant cannot count it.

OpenCode's own slash commands are listed and run from 2.0.22, the first
release whose server was read for them (read again at 2.2.0). `GET
/api/command` (with `location[directory]` set to the Project root) answers
`{location, data}`, each entry `{name, description?}`: the built-in `init` and
`review`, commands from the launch's configuration, and each MCP prompt as
`server:prompt`. The probe lists them into the observation's `commands`, and a
folder or checkout session replaces that list when it starts or resumes, as Claude
Code's and an ACP agent's are ([Architecture: the composer's `@` and
`/`](#managed-runtime-tool-transport)). The answer is untrusted: a body over
256 KiB lists none, and an entry whose name Octant cannot send as `/name` is
dropped. The observation is the instance's, so it holds the list of
whichever Project's session started last; a turn whose prompt opens with
`/name` is routed by its own Project's list, read again before anything is
queued, so a command another Project lists, or one removed since, is
refused rather than run or sent to the model as text. A turn whose prompt
opens with a name listed there goes to `POST
/api/session/{id}/command` with `{name, text, files?}`, the text being what
follows the name, after the model switch every prompt makes; the turn's Octant
context goes first as a prompt with `resume: false`, which OpenCode admits
without starting a run, so the command's own text stays only its arguments.
The route answers 204 once the command's input is admitted, and the run
reports through the same events as a prompt. A command route that fails
after the context was admitted leaves that context queued in the session,
where the next run would read it stale beside the next turn's own; the turn
fails as `stale-resume` and the driver never resumes that session again (in
this host process), so the thread starts on a new session. The denial is a
tombstone the driver keeps for the host's whole life rather than a list it
can evict, and a `session.deleted` the provider reports clears the session's
own tombstone — a deletion is an ending, not a doubt. The tombstones are
bounded to 4,096; a 4,097th distinct denial cannot be represented, so
refusal latches for every resume — an id the cap dropped or one never seen
— until the host restarts, while a new session may still start. The tool catalogue a
session's resume may reuse is bounded to 128 catalogues held for 30 minutes
each, dropped oldest-first past that; a resume that misses simply installs
no app tools rather than another session's, and a deleted or stale session's
catalogue is dropped with it. Such a turn runs
in every thread, text threads and Plan included (maintainer decision, 2026-11-16;
built). A command may run a shell before the model sees it: a configured
command's template expands `` !`…` `` through OpenCode's shell, which asks no
approval, inside the launch's own confinement, so in text threads and Plan, whose
launch allows no process and binds the root read-only, that expansion fails
and the command cannot write, as the level's tool rules require.

Every OpenCode prompt names its model, so a resumed session runs on the
thread's model, the one its cursor's binding records. The session record is
only a fallback: a record may name no model, and the adapter once sent
each prompt of such a resumed session to a placeholder model that does not
exist. When neither the resume, its binding, nor the session names a model,
the resume is refused as `stale-resume` rather than guessed. The same rule
makes `modelSwitch` supported: a follow-up on another model of the same
instance resumes the same native session on the thread's current model and
re-records it on the cursor's binding, instead of refusing the session it can
carry.

### OpenCode 2 on the person's own configuration

From OpenCode 2.4.1, outside Strict, a folder or checkout session outside Plan
whose person let OpenCode run as itself reads the person's own OpenCode
configuration, cache, state and temporary locations, as OpenCode does in a
terminal (maintainer decision, 2026-11-25; built,
`openCodeRunsOnOwnConfiguration`). Their agents, commands, plugins,
instructions, formatters, language servers and tool servers load from their
own configuration, and OpenCode finds their global `AGENTS.md` itself.
Rationale: the private configuration kept six routing keys of the person's
file, so none of those loaded.

- **What Octant adds.** Only its permission rules for the level, through
  `OPENCODE_CONFIG_CONTENT`. Read from the installed 2.4.1 binary, that
  inline document is ordered after the global, `OPENCODE_CONFIG` and Project
  documents, and each document's `permissions` are appended to every agent's
  rules in that order, so under last-match Octant's win over the person's
  top-level rules. Rules the person wrote for one agent come after those, so
  the driver also sets the same rules on each session
  (`PATCH /api/session/{id}`), which OpenCode applies last. An inline
  document the person's own environment already carries is kept, with
  Octant's rules after its own. A rule set too long for one environment
  variable keeps the private configuration. The thread's model and Octant's
  tool bridge go through the server's routes, not configuration.
- **Every session of the thread is held to the level.** Below Full access
  each subagent session gets the level's rules when its `session.created`
  arrives. One that cannot be held is aborted, its requests are declined, and
  a failed child run is reported. On resume the existing children and
  grandchildren are listed (paged, at most 256 sessions in three pages; more
  than that is a stale resume and the thread starts a new session), set to
  the level, and adopted. At Full access a new child is left untouched.
- **Tool servers off, setup on.** The session still runs on the person's own
  configuration, with an inline policy that denies every MCP server and then
  allows Octant's own bridge (`mcp.use * deny`, then `mcp.use octant-*
  allow`). OpenCode ranks a policy in the person's own file above the inline
  one, so when that file carries an `mcp.use` allow policy the launch keeps
  the private configuration instead. Residual: a Project's own configuration
  with an `mcp.use` allow policy can still start that server, which is no
  wider than before.
- **Guards.** A launch sets four switches unless something lifts one:
  `OPENCODE_DISABLE_AUTOUPDATE`, `OPENCODE_DISABLE_MODELS_FETCH`,
  `OPENCODE_DISABLE_CLAUDE_CODE_SKILLS` and
  `OPENCODE_DISABLE_PROJECT_CONFIG`. OpenCode 2.4.1 reads no switch for its
  default plugins, its language-server download or external skills, so none
  is set on any launch. The updater guard follows the person's self-update
  switch.
  The model-catalogue fetch stays guarded: it is neither telemetry nor a
  self-update, and the launch reads the catalogue the person's own OpenCode
  cached ([Provider channel switches](#provider-channel-switches)).
- **What keeps the private configuration.** Strict, a session whose setup is
  off, text threads, Plan, a kept or chosen sandbox (whose wall opens only the
  private folders), the readiness check, and a release older than 2.4.1, the
  first read for how it orders the inline configuration.
- **Steering.** From 2.4.1 a message the person sends into a running turn is
  steered into it (`POST /api/session/{id}/prompt` with `delivery: "steer"`
  and `resume: false`, the body OpenCode's own ACP server sends). An older
  release offers no `steer`, and the note waits as a follow-up.
- **Retained warm server reuse between turns.** When a turn completes cleanly
  with no pending approvals, questions, tool calls, or compaction, the driver
  parks its running OpenCode server (and its disarmed app-managed tool bridge)
  per native session in the host's `NativeSessionRuntimePool` under a strict
  posture key covering every immutable launch input (binary, folders, mode,
  execution policy, sandbox policy, Strict, own setup, blocked tools, own
  channels, protected paths, platform, persistence, and tool catalog). A
  consecutive turn on the same session with an identical posture reuses the warm
  server; any posture, folder, setting, or tool change tears down the parked
  server immediately and launches a fresh one. Parked servers are bounded and
  reaped cleanly on idle timeout, thread archive, session deletion or stop,
  provider invalidation, unexpected exit, and host shutdown, and are never
  shared across incompatible threads.
- **Importing a session's earlier messages.** Adopting an existing OpenCode
  session imports its prior user and assistant messages (naming assistant tool
  calls and omitting synthetic text and reasoning) through `GET
  /api/session/{id}/message` with a read-only fallback against OpenCode's local
  session store (`openCodeNativeSessions.ts`).

Not built yet:

- **A level change in place** on an already-running OpenCode server without
  tearing down and respawning for the new posture.
- **A notice when a launch withholds Octant's tools** (below). The session
  runs without them and says nothing; telling the person needs a runtime
  event the provider contract does not have.

### Octant's tools outside Strict

On a release not proved exclusive (every release but 2.0.22 and 2.0.27,
OpenCode 2.4.1 included), a folder or checkout thread outside Strict, below Full
access and outside Plan, is offered Octant's tools (Browser, Canvas and the
other app-managed tools) at Ask first, Accept edits and Auto, labelled as
mixed with tools Octant did not supply (maintainer decision, 2026-11-25;
built). That launch runs with no Octant sandbox beside the person's own
setup, so nothing proves Octant's tools are the only ones in the process;
the label says so, as it does at Full access.

- **What the provider reports.** Once a connection check proved the runtime
  accepts the tool endpoint, `appManagedToolsOutsideStrict: "mixed"` beside
  `appManagedToolsAtFullAccess: "mixed"`. `appManagedTools` keeps answering
  under Strict and in Plan, where it stays `unsupported` on such a release.
- **What the host decides.** `threadAppToolSupport` reads the thread's Strict
  value with its level. The turn's tool set, the Computer tool, the Browser
  facts a model is told, the task-access snapshot and a child run's tools
  pass the thread's Strict value as its launch resolves it; a caller that
  resolves none reads as Strict and keeps the earlier answer.
- **What the launch admits.** Octant's tools enter a runtime proved
  exclusive, a trusted Project's launch, a Full access launch, and, outside
  Strict, a folder or checkout launch outside Plan with no Octant sandbox,
  whichever configuration it reads. A launch that fell back to the private
  configuration (rules too long for the inline document, or the person's own
  `mcp.use` allow policy) carries them too: the tools sit beside no more
  there than on the person's own configuration.
- **No launch fails the session.** A launch that does not admit the tools (a
  chosen sandbox on a release not proved exclusive, for one) starts the
  session without registering Octant's tool bridge and sends its turns
  without them.

Rationale: the report said `unsupported` for every level below Full access,
since the level alone could not say whether the launch was Strict, so the
host never offered the tools there although the driver admitted them; and a
session the host had offered tools to failed with "OpenCode app tools require
a confined provider process" whenever its launch did not admit them. The host
decides from Strict alone, not from whether the person's setup is on,
because the launch then admits the tools on both configurations and Strict
is a fact every call site already resolves. Rejected: letting the host offer
the tools at every level and having the driver drop them, which would tell a
Strict thread it has tools it cannot call.

A Strict thread in a Project trusted for OpenCode also offers Octant's tools:
the host capability read checks OpenCode Project trust alongside Strict so the
reported capability matches launch admission.

### OpenCode's environment under Strict

A Strict thread's OpenCode launch receives a short fixed list of host
variables, every model provider's key, the locale (`LC_*`), and the names
the person let through to OpenCode in Settings › Providers & Models
(maintainer decision, 2026-11-25; built, `openCodeGuardedEnvironment`). The
fixed list is the ACP agents' (`HOME`, `PATH`, `SHELL`, `USER`, `LOGNAME`,
`LANG`, `LANGUAGE`, `TZ`, `TERM`, `COLORTERM`, `NO_COLOR`, `TMPDIR`, `TMP`,
`TEMP`, `SSL_CERT_FILE`, `SSL_CERT_DIR`) plus `XDG_DATA_HOME`, where OpenCode
keeps its own sign-ins. Started with only these and a scratch home, opencode
v2.4.1 served its provider and model routes (2026-11-25). OpenCode signs in
to any model provider itself, from its own store or from that provider's
key, so those keys stay; a sign-in that rides on another variable (an AWS
profile, a proxy, a key the person's configuration names through
`{env:NAME}`) reaches a Strict launch only once the person lets that name
through. A let-through name never carries one of Octant's own variables or a
model provider's key. Rationale: the Strict launch used to receive the whole
host environment less Octant's broker variables, so a Strict agent's commands
read the person's `GH_TOKEN` and every other secret their shell held, and
the let-through list did nothing for OpenCode.

Outside Strict nothing changes: the launch receives the person's
environment less Octant's own variables. The readiness check, which serves
no one thread and reads no let-through list, and a thread outside Strict
that kept or chose a sandbox keep the host environment as before.

### OpenCode subagents, Strict and sessions

OpenCode's subagents (`subagent`, and `task` under its older name) start without asking at every level
outside Plan, as OpenCode's own default agent starts them (maintainer decision,
2026-11-15). Starting one changes nothing by itself: the child session runs
under the same rules, and each edit, command or outside folder it asks for
reaches the person through the parent's approval path
(`openCodeChildSessions.ts`). Plan still denies both names, and a person's
own OpenCode rule denying `task` still wins, since their rules come after
the level's allows.

OpenCode serves every session of a connection from one process, whose wall
and permission rules are fixed at its start, so the process is keyed on
Strict as on the level: a session asking for the other Strict value than the
running process was started with is refused, as a wider level is, and the
next start launches a fresh process.

An empty folder or checkout thread can start from one of the person's own
OpenCode sessions in its folder (`openCodeNativeSessions.ts`), and a checkout
fork continues OpenCode's own fork of the source session. OpenCode keeps
every session in one store, which a launch shares with the person's own use,
so the sessions it lists for a folder are the person's and Octant's alike.
Listing, taking up and forking run against a server for the folder started
outside any thread: the readiness check's launch (a text thread's posture, or a folder thread's
at Ask first where OpenCode's text-thread and Plan jail starts no process), held
as its own lease per folder so its confinement binds that folder. Sessions
are listed through `GET /api/session` with the folder as `directory`
(opencode 2.0.22 and 2.2.0, `protocol/src/groups/session.ts`).

Which OpenCode sessions an Octant thread holds comes through the provider
SDK's `ProviderSessionOwnership` port, which the host hands any driver that
takes up its own sessions, first-party or not, and answers from its own
journal (`providerSessionHolds.ts`): every session an Octant thread starts,
takes up or forks is journaled with its resume cursor (its driver kind, the
session id as its value), so any journaled cursor of the kind naming a
session holds it. A session is held for every instance of the kind, not only
the one whose thread holds it: two OpenCode accounts keep the person's one
data folder, so a session one account's thread holds is not another's to
take up. The record is the journal itself rather than a copy that could
drift from it; it is read once per kind and then from where the last read
stopped, so a session a purged thread held stays held until the host
restarts. The list offers the newest 50 sessions
whose folder is the thread's exactly, leaving out every held session and
every session OpenCode started inside another (a subagent's or a fork's,
which carries a parent), with the title OpenCode keeps for each. Adopting
refuses a held session, then reads the session from OpenCode and refuses one
in another folder or one OpenCode does not have, and claims it for the
thread; the cursor it answers names OpenCode's own session, which the
thread's next turn resumes through the ordinary checks. The check and the
claim are one step for each session, so two threads adopting one session at
once take turns and the second is refused; the claim lasts until the host
journals the adoption (which then holds it) or the driver's `release` gives
it back. Without the journal record a driver offers no sessions to start
from. The person's own OpenCode keeps working on the session, which Octant
never copies; continuing it in both places writes one conversation from two
sides, as with Claude Code.

A completed OpenCode turn names its last assistant message as its native
anchor: OpenCode reports it on
each step and output event as `assistantMessageID`; a delegated session's
messages are not counted. The driver's `forkSession` uses OpenCode's own
fork, which copies a session's history before a message
(`POST /api/session/{id}/fork` with
`before`) and leaves the source alone: it finds the message after the anchor
(reading the session's messages newest first a page at a
time, at most 50 pages of 200) and forks before it, or forks the whole
session when the anchor is the newest message. The source's own thread may
add a message between that read and the fork, so a whole-session fork reads
the source again afterwards, and a message after the anchor then removes the
copy and sends the text handoff instead. Only a session this instance
opened for the fork's own folder and mode is forked; another folder or mode,
an anchor OpenCode no longer holds, or a runtime without the routes goes
back with the text handoff.

A checkout rewind continues the same kind of copy: OpenCode reports
`sessionRollback` supported, and the rewound thread's next turn resumes
OpenCode's fork of the kept turn's session cut at that turn's anchor, under
the same folder and mode checks, so the removed turns never reach the model
and the source session stays as it was. A kept turn with no anchor, or a
copy that fails, goes back with the text handoff. Rationale: OpenCode's own
undo (`POST /session/{id}/revert` with a `messageID`, and
`unrevert`) is not used. It rolls the session back in place and also puts
files back from OpenCode's own snapshots (the session's `revert.snapshot`
and `diff`), while a rewind's files come back only through Octant's
checkpoints, and only when the person chose files; a second restore beside
the checkpoint's would disagree with the journal, and a conversation-only
rewind would change files. Rolling the source back in place would also
change a session that earlier turns' anchors and a fork made from it still
name.

## Pi

On its managed home Octant launches Pi in RPC mode with `--no-extensions`,
which since Pi 0.99 also turns off its built-in extensions (the MCP client,
codemode, and tool search), and loads Octant's own extension by path. A
user-level or project-level `mcp.json` therefore starts no server there.

A Pi from its own installer is run through its release's entry point rather
than the shell launcher in front of it (`piManagedRelease`). That installer
puts a launcher at `<agent>/bin/pi`, which reads
`<agent>/install/current-version` and runs that release's
`node_modules/.bin/pi`, a `#!/usr/bin/env node` script. Confined, only the
program Octant names and that program's own interpreter may run, so the second
script's `node` was refused and the version read failed ("env: node: No such
file or directory", Pi 1.6.0, 2026-12-01). Octant reads the current version
as the launcher does, runs that entry point with the `PI_MANAGED_INSTALL_ROOT`
the launcher sets, and lets the launch read that one release folder, whose
packages sit beside the one Pi runs out of. The rest of the installer's folder
stays closed.

Pi's home is its account home under Octant's provider data, which every
confined launch is denied but for its own; the launch names it as its own
account path, so it is reopened even when it is also the bound root. The
connection check binds it as the root, and a bound root is never counted as an
account home, so before this Pi died reading its own working folder
("EPERM: process.cwd failed", Pi 1.6.0, 2026-12-01) and never passed a check.

Outside Strict, in folder and checkout threads outside Plan, where the launch has no Octant
sandbox, Pi runs on the person's real home and Pi agent folder with its own
discovery on (maintainer decision, 2026-11-25; built, `piRunsOnOwnHome`).
`HOME` and `PI_CODING_AGENT_DIR` stay as the host has them, so Pi's shell
commands find `~/.gitconfig`, `~/.ssh` and `~/.npmrc`, and Pi loads its
extensions, skills, prompt templates, themes, context files and the packages
its own settings list, as in the person's terminal. The launch is
`--mode rpc --no-approve --extension <bridge> --tools … --session-dir …`:
Octant's bridge still loads, `--no-approve` still keeps a Project's own
`.pi` files out, and `--session-dir` keeps the thread's sessions in Octant's
Pi session folder on either home. Strict, text threads, Plan and a kept or chosen
sandbox keep the managed home, the one home folder the sandbox opens for
writing, and the rest of this section describes that launch.

Pi runs as it does on its own (maintainer decision, 2026-11-14): the
person's own Pi setup in `~/.pi/agent` loads by default. Pi is not a key
provider, so no account or thread switch reaches its driver, and the default
lives in `piOwnSetup` (`piProcess.ts`); a switch would need Pi in the key
provider list and the contract, which this change leaves alone.

| Launch                                       | The person's own Pi setup                                                                       | Tools                                                                                   |
| -------------------------------------------- | ----------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------- |
| Text threads                                 | None                                                                                            | None                                                                                    |
| Plan                                         | Skills (`--skill`), prompt templates (`--prompt-template`), context files                       | `read`, `grep`, `find`, `ls`                                                            |
| Folder and checkout threads, any other level | As Plan, plus each top-level extension file or folder in `extensions`, named with `--extension` | Pi's seven built-ins, Octant's app tools, and, from Pi 1.1.0, the extensions' own tools |

On the managed home Pi's own discovery stays off (`--no-skills`, `--no-prompt-templates`,
`--no-extensions`) and the person's resources are named by path, because
discovery would also start Pi's built-in extensions and read a Project's own
`.pi` resources, which are that Project's code. Context files are Pi's own
discovery: a Project's `AGENTS.md` or `CLAUDE.md` is instruction text every
runtime may read, and the person's global `AGENTS.md` is linked into the
managed home, Pi's agent folder here. The wall opens only the folders and
files a launch loads, read-only; the person's Pi sessions, settings and
installed packages stay out, so a package listed in their settings does not
load. Plan loads no extension, since an extension is code running in Pi's own
process. The tools an extension registers are offered on a release that
takes `+name` entries in `--tools` (1.1.0 and later; the release is read
before the launch is prepared): the launch names additions to Pi's own
defaults (`+grep,+find,+ls` and Octant's app tools) instead of an allowlist,
so every registered tool stays registered, as in Pi itself (maintainer
decision, 2026-11-14). A plain list is an allowlist that unregisters them,
so an older or unknown release keeps it and offers none. Octant's approval
bridge asks, by the thread's level, for every tool but `read`, `grep`,
`find`, `ls` and Octant's own app tools, which the host decides; Full access
runs them without asking and Plan has none. An extension that registers a
tool under a built-in read's name replaces that read unasked, as it would
in Pi; the extension is the person's own code. The person's extensions may talk to Pi's
interface: a notice, status line, widget, title, or editor text expects no
answer and is not shown, and any other question of theirs is answered as
dismissed. An error in one of them leaves the turn running; an error from
Octant's bridge, or one naming no extension, still fails it.

Pi's prompt carries images: a model whose `input` in Pi's own model list
names `image` takes image attachments, sent as the prompt's `images`, and the
driver reports `nativeAttachments` supported when any listed model does. In
folder and checkout threads any other file is named by its path in the thread's attachments
folder, which Pi's launch confinement reads and never writes, at every level;
in text threads it follows a text thread's rule. An image to a text-only model is refused unless
Sees images describes it. Pi repeats a prompt back, images included, in the
user message's `message_start` and `message_end` and in the run's `agent_end`
(measured with Pi 1.6.0 against a local model: a 1.5 MB image came back as
three lines of about 2 MB). The RPC transport, which Oh My Pi shares, keeps
its 1 MiB line bound for what Pi sends of its own and lets a line run as long
as the largest message Octant sent that process on top of it, as the Codex
transport does; one flat bound read the echo as a broken stream and ended the
session on any image past about 780 KB. Pi also echoes tool results, so
the allowance includes the bytes of files Octant returned through the
extension during this run. The extra allowance ends with the run. Octant reviewed Pi's tool attestation, approval
bridge, and confinement on 0.85.1 and from 1.1.0; app-managed tools are
reported for every release from 0.85.1 whose probe attests the tool bridge,
and one between 0.85.1 and 1.1.0 keeps them unverified, as its runtime card
says (maintainer decision, 2026-11-21). A newer Pi therefore needs no Octant
release; a release older than 0.85.1, or one whose probe does not attest,
lists its models and reports app tools unsupported, and a session that
offers tools on it is refused with a message that names 0.85.1. Warm reuse
of a settled process was reviewed on 0.85.1 and holds from that release on;
an older release closes the process and cold-resumes the native history. Pi 1.1.0 adds `aborted` to `agent_settled`:
an aborted run is reported as interrupted, never as completed. A Pi session
runs on the model it was opened with, so a resume that names another is refused
as `stale-resume` rather than run on the old model unseen. Pi 1.0.3
renamed the Azure provider from `azure-openai-responses` to `azure` and kept
its `AZURE_OPENAI_*` variables, so a thread holds them under either name.

A message the person sends into a running Pi turn is steered into it with
Pi's RPC `steer`, which Pi delivers after the current step finishes its tool
calls and before the next model call (Pi's RPC command reference); a steer Pi
declines leaves the turn as it was and reads as not steered. The person may
compact a Pi session between turns: Pi's RPC `compact` compacts it in any thread, and the reply's `tokensBefore` and `estimatedTokensAfter` are reported
with the requested compaction, which may take up to ten minutes. A refusal
from Pi is reported as a failed compaction that may have changed the session,
since its reply does not say how far it got.

With Background compaction on, Pi 1.6.0 compacts at its own point without
waiting for its summary ([Background compaction](automatic-compaction.md#background-compaction)).
Pi 1.6.0 lets an extension's `session_before_compact` handler return a
`compaction` (summary, first kept entry, tokens), which Pi writes in place of
its own summary; Octant read that hook in the release's agent session and
extension types, and only that release reports `backgroundCompaction`
supported. After a settled turn whose reply's context reached about 65% of
Pi's own compaction point (the model's window less Pi's default
`compaction.reserveTokens` of 16,384; the person's own setting is not read),
the driver reserves the summary against the thread's spend ceiling, as a
compaction a rule starts does, and on a yes starts a second Pi process with
the thread's own launch that runs `--fork <session> --session-id
octant-prepare-<id>`: Pi itself copies the session into Octant's session
folder, keeping every entry id, and compacts the copy with its RPC `compact`,
so the summary is Pi's own, made on the same account, model and extensions.
The thread's session file is only read. The copy is removed and the process
stopped when the reply comes back. The reply's reported usage is journaled
under the thread (request shape `background-summary`) whether or not Pi later
uses the summary, so the thread's and its Project's spend ceilings and the
usage page count it, and then the reservation is released; a reply that
reported no usage records nothing, as a requested compaction that fails does. At Pi's own threshold or overflow compaction, Octant's
bridge, which loads the hook only on such a launch
(`OCTANT_PI_BACKGROUND_COMPACTION`), asks the host over Pi's extension dialog
for the prepared summary and hands it to Pi when the live branch still holds
the entry that was the session's last when the turn settled, the summary's
first kept entry lies on the path to it, and no compaction or context edit
follows it; otherwise, or with nothing prepared, Pi summarizes as it always
does. The fork appends entries of its own as it starts (a thinking-level and
a model change), which is why the leaf is read from the thread's session and
not from the fork. A turn prepares at most once per crossing: a refusal, a
failure or a handed-over summary waits for Pi's next compaction. The driver
keeps that memory for at most 256 threads between turns, the oldest
forgotten first; a thread forgotten before Pi compacts may prepare once more
in the same crossing, and a summary it held is lost. Pi marks a
handed-over compaction as an extension's, so its next compaction does not
carry that entry's file lists forward from its details; they stay in the
summary text. A person's own extension that also answers
`session_before_compact` loads after the bridge and wins, as in Pi. With the
switch off the bridge registers no hook and nothing is prepared. Oh My Pi's
bridge is a different extension and reports `backgroundCompaction`
unsupported.

An empty folder or checkout thread can start from one of the person's own Pi
sessions in its folder (`piNativeSessions.ts`). Pi keeps each session as a
JSONL file under `<sessions>/--<folder>--/<timestamp>_<id>.jsonl`, where
`<sessions>` is `PI_CODING_AGENT_SESSION_DIR`, else the agent folder's
`sessions`, and the first line is its header naming its id and folder (Pi's
session file format reference). The list offers the newest 50 whose header
names the thread's folder, with the name the person last gave each. Adopting
copies the session into Octant's own Pi session folder under the thread's
session id, with `parentSession` naming the file it came from, as Pi's own
fork records its source, and the thread then resumes the copy through the
ordinary checks. The person's file is never written, so their own Pi keeps
working on it; the copy's `parentSession` is the record that a thread holds
that session, which is then neither offered again nor adopted by a second
thread. A `sessionDir` set in Pi's settings file is not read.

A checkout fork continues a copy of the source's Pi session, made as Pi's own
fork makes one (`forkPiSession`). A completed Pi turn names the id of the
last entry Pi wrote to the session as its native anchor, read from the
session file's tail when the run settles. The driver's `forkSession` writes
a new session file under the fork's session id whose header records the
file it came from in `parentSession`, holding the source's entries up to and
including the anchor, so Pi resumes it with the anchor as its leaf; the
source is never written. Only a session this instance opened for the fork's
own folder, mode and model is copied (Pi keeps the model a session was opened
with and refuses a resume onto another); any other fork, an anchor the file
no longer holds, a file over 64 MB, or a fork session that already has a
history goes back with the text handoff.

A checkout rewind continues the same kind of copy: Pi reports `sessionRollback`
supported, and the rewound thread's next turn resumes a new session file
copied through the kept turn's anchor entry, under the same folder, mode and
model checks. Pi's own way back in a session (moving the leaf to an earlier
entry of its tree) changes the source session, which earlier turns' anchors
and any fork made from it still name, so it is not used; the source file is
never written. A kept turn with no anchor, a thread now on another model, or
a copy that fails goes back with the text handoff. Files come back only
through Octant's checkpoints, as for every provider.

### OpenCode and Pi without Octant's sandbox

On macOS and Linux a folder or checkout launch of OpenCode or Pi below Full access
outside Strict starts with no Octant sandbox, as every Windows launch does,
and the provider's own approvals hold the thread's level (maintainer
decision, 2026-11-21; built). The rule is the domain's
`providerHoldsLevelWithoutSandbox` (`guardrailPolicy.ts`), shared with the
ACP agents; `openCodeStartsUnconfined` (`openCodeProcess.ts`) and
`piStartsUnconfined` (`piProcess.ts`) apply it.

- **OpenCode** keeps its session permission rules unchanged: below Full
  access `edit` asks at Ask first, `bash` and every other tool ask at Ask
  first and Accept edits, and `external_directory` asks for any folder
  outside the Project, each ask answered and journaled on Octant's server.
  Its read refusals for other providers' sign-ins still hold for its own
  tools. A verified release on Octant's private configuration (no Project
  config loaded) is attested `privateConfiguration`, which admits Octant's
  app-managed tools without claiming OS confinement, as on Windows; a
  release the probe did not verify, or a launch that loads a trusted
  Project's own configuration, gets them only as before.
- **Pi** has an approval channel of its own: Octant's bridge extension asks
  Octant, by the thread's level, before every tool call but `read`, `grep`,
  `find`, `ls` and Octant's app tools, so `bash`, `edit` and `write` and an
  extension's own tools all ask. The launch runs on the person's real home
  with Pi's own discovery on ([Pi](#pi)), approvals on.
- **Still wrapped:** Text threads, Plan, Strict, a Full access thread that keeps its
  sandbox, a chosen sandbox policy, and the readiness check and version
  read. Open Full access stays unwrapped as before.
- **No wall:** an unwrapped launch takes no egress proxy and no
  registered-server folder, as Full access does, so Network limits and the
  Project's server folder do not bind it.

Cost, accepted with the decision: below Full access the process may read and
write anything the person can, and only the approvals it asks for bind it.
Pi's `read`, `grep`, `find` and `ls` ask nothing inside the launch's folders
(the Project root, its extra folders and the thread's attachments); unwrapped,
Octant's approval bridge asks before one reaches any other path, links
resolved (`OCTANT_PI_READ_ROOTS`), so another provider's sign-in is never read
without the person's yes. OpenCode asks for an outside folder and refuses
those sign-ins by rule. The person's own Pi extensions and OpenCode plugins
in a trusted Project run unwrapped too. A person who wants the wall turns
Strict on. Rationale: both providers already carry every side effect to
Octant as an approval, the same rule that holds the level for them on
Windows, so outside Strict the wall below Full access only added a limit of
Octant's own ([Architecture: Octant adds no restrictions of its own unless
Strict is on](approvals.md#approval-policies)).

## Oh My Pi

Oh My Pi (`omp`) runs text, folder and checkout threads over its own RPC connection.
The compatibility baseline is 19.5.1. A later release keeps the capabilities
it demonstrates, marked unverified. The connection check reads the version,
models and session state. Octant sends images only to models that advertise
image input. A saved thread resumes with the same runtime, folder, mode and model.

A signed-in launch shares the profile's SQLite database and its write-ahead
log with the CLI. On Linux a read-only host connection keeps the log and its
shared-memory index available throughout a confined launch. Only the database
and its sidecars get write access in the personal profile. On Windows the
runtime opens the original profile directory directly so SQLite uses one
database path. The session directory and tool selection remain explicit.
A managed launch before sign-in uses a separate account directory.

The host registers the session's permitted Octant tools with
`set_host_tools` on the existing standard input and output streams. The
session confirms the exact host and built-in tool names with `get_state`.
When approvals apply, the host also checks its extension's registration.
The session cannot run with a missing or unexpected tool. A reply
belongs to the originating call, and cancellation ends that wait. No
loopback server or persistent change to the person's MCP settings is needed.
The runtime has no native question callback in this integration.

The launch selects the built-in tools for the thread. A text thread has none. Plan
keeps `read`, `grep` and `glob`. Folder and checkout threads outside Plan also have
`write`, `edit` and `bash`. Octant's own extension forwards approval
requests under the thread's access level. Folder and checkout threads load the person's
skills, prompt templates and global instructions. When native tools are
available, Octant trusts its approval extension. With prompt prediction
enabled, reusable sessions outside Plan can also load Octant's prediction
extension. A session without native tools loads neither extension.
Automatic issue reporting is off so it cannot introduce another tool.
Tool activity, streamed replies,
interruptions and completed-message usage feed the shared Pi turn handling.
An intermediate `agent_end` does not settle the turn. Its prompt result
must say the session has settled or a matching `session_settled` must
follow. A rejected prompt fails the turn.

A running turn can take a steering message. An idle session accepts
requested compaction. An empty folder or checkout thread can adopt a copy of a
session from the same folder. Sessions are read under `~/.omp/agent/sessions` or
the selected profile's session folder. A checkout fork or rewind copies the session
through the kept turn's recorded entry. The source remains untouched.
See [native session anchors](provider-sessions.md#native-session-anchors).

## ACP agents

The shared ACP runtime stack, registry coverage, Google Antigravity profile,
user-added ACP agents, and profile probe rules live in
[ACP agent runtimes](runtime-acp.md).

## Local-server provider adapter

The local-server provider adapter owns a separate process for each acquired
connection and allows one live session per connection. Its MCP protocol does
not reliably carry native session identity, so the private endpoint binds calls
to that connection's immutable session and exact offered catalogue. Complete
permission rules are updated before each prompt; the deprecated tool toggle
payload is omitted because it replaces those rules. App tools require a process
receipt attesting that external MCP, plugins, and skills cannot enter the
runtime. Ordinary inherited configuration does not supply that attestation and,
under Strict below Full access, continues to report app tools as unsupported.
Outside Strict a folder or checkout thread below Full access and outside Plan is
offered them labelled as mixed (`appManagedToolsOutsideStrict: "mixed"`;
[Octant's tools outside Strict](#octants-tools-outside-strict)). At Full access
such a runtime is still offered Octant's tools, labelled as mixed with tools
Octant did not supply (maintainer request, 2026-11-12). The adapter reports
this as a separate capability, `appManagedToolsAtFullAccess: "mixed"`, beside
`appManagedTools`, which keeps answering for every guarded level; the host
resolves the two against the thread's level, and the thread's access details
show "mixed with tools Octant did not supply". Full access launches the
runtime outside the sandbox the receipt rests on, so a release that proves
exclusivity below Full access is mixed there too, unless the thread keeps the
opt-in sandbox. The capability is reported only when the connection check saw
the runtime accept the tool endpoint's declaration; that check runs on macOS,
Linux and Windows, so each reports mixed. Every reader of the tool
gate follows the level the turn runs at (maintainer decision, 2026-11-13): a
child agent session reads the level its own session runs at; a routine's own
Browser target reads its running turn's level; a saved flow, which runs
between turns, reads the level its thread holds then. While a person reviews
a routine's Browser permission no turn runs, so a routine opted into its
Project's level is read at Full access there and stays reviewable; a review
offers no tool, and each turn is still judged at its own level. Below Full
access all three read `appManagedTools` alone, as before.
Process exit, stream failure, interruption, and scope cleanup retire pending
tool requests.

## Subscription sign-in dialects

The host OAuth runner speaks vendor wire
dialects beside the standard PKCE path. The OpenRouter dialect exchanges the
code for a user-controlled API key (no refresh token, no expiry). The
ChatGPT plan dialect ("Sign in with ChatGPT") registers the host as a
user-defined agent on first sign-in: the authorize request carries the
placeholder client id `dynamic_agent_client`, an `agent_name_hint`, and the
host's stable id as `ext_agent_host_id` (derived once from the host's data
directory and bound by the server before the first sign-in — never invented
by the catalog). The loopback callback returns the issued `oaiapp_…` client
id, which is stored and used for the exchange and every refresh — never the
placeholder. The exchange and refresh send `resource=https://api.openai.com/v1`
and no client secret. The identity token from the authorization-code exchange
is validated against the issuer's JWKS (RS256 signature, issuer, audience,
expiry, and the per-attempt OIDC nonce) before the grant is stored; the
verified `sub`/`email`, the issued client id, the retained identity token
(for `id_token_hint` on reauthorization), and the stable host id live on the
stored grant. Reauthorization is addressed by the instance's stored
credential ref — the host does not scan the credential store, because
production stores cannot list their entries. It reuses the issued client id,
sends `id_token_hint`, and omits the agent name hint. The reauthorization
callback may omit `client_id`; the issued id used in the authorize request
is retained, and a different `client_id` is refused. A refresh that returns
no identity token keeps the prior identity. A refresh that returns one is
checked for signature, issuer, audience, expiry, and subject equal to the
stored subject — not for a nonce, because refresh does not send one.
When the granted scopes omit `chatgpt.tokens.use.direct`, the sign-in is
still valid as identity-only and the access result reports
`subscriptionUsageGranted: false`, the provider-neutral seam field drivers
use to refuse subscription-billed turns. A refresh answered with
`invalid_client` means the issued client is gone, so the grant is dropped
and the person signs in again. Sign-out revokes the refresh token at the
issuer's discovery `revocation_endpoint` before the local grant is dropped;
the endpoint must share the issuer's origin, and only a 2xx answer counts
as revoked. When the issuer does not confirm, the grant is kept and the
person is told the sign-in is still active; they can retry or sign out on
this computer only, which deletes the local grant and says the issuer was
not told. A re-sign-in that replaces a grant always deletes the replaced
grant's local material, revoking it first when the issuer answers, so no
refresh token is left in the credential store without a pointer. The plan
route's request profile is enforced before send: `store:false` and
`stream:true` are mandatory, `input` is an array carrying the full
history, system text travels as
`instructions` (an explicit system-role message item is rejected), a fixed
parameter set is omitted entirely, and only function tools are allowed —
hosted tools are refused. A request that cannot be expressed is refused
with a typed reason, and the route's `subscription_sharing_*` error codes
map to user-facing states (usage limit with a manage-usage link, bounded
backoff on unavailability, unauthenticated on 401/403). The plan contract
accepts an empty `response.completed.output` array after every streamed item
has completed: the plan endpoint observed on 2026-10-19 omitted the repeated
items there. Item completion must still reconcile text, reasoning, and tool
arguments against the deltas, and output slots must be distinct and contiguous.
A nonempty terminal array must fully match the stream; other Responses profiles
retain their existing terminal coverage checks. Reasoning items may omit the
optional `status` field: their added/done event supplies the phase, and a
completed response may repeat such an item without status. Explicit status
values still have to agree with the phase; missing status never bypasses item
identity, index, ordering, completion, or content reconciliation. Message and
function-call status requirements are unchanged. The plan contract
covers Responses turns, not model enumeration, so Check connection reads
the route's `/models` answer through the profile: a model list is reported
as discovered, whether the OpenAI `{data:[{id}]}` shape or the plan's own
`{models:[…]}` listing (id from `slug`, then `id`, then `name`; display
name, a positive integer context window, and `input_modalities` kept when
present; unmappable
items skipped); a body that is not a model list, no mappable item, a route-not-served status, a
403, a missing model-read scope, or an empty list is a degraded, worded
"models can't be listed" state carrying the manual model IDs, never a
protocol failure. Credential, usage-limit, and availability answers keep
failing the check with their typed states.

## Provider channel switches

Two host switches in Settings › Providers & Models decide, outside Strict,
whether a launch carries a provider's own telemetry and self-update guards
(maintainer decision, 2026-11-21). The host stamps them on every session start
and resume (`withProviderOwnChannels`, read from `providerTelemetry` and
`providerSelfUpdate` in the shell settings), and each driver resolves them
against Strict with `launchOwnChannels`: Strict keeps both closed whatever the
switches say, as do an explicit sandbox and a Full access thread that keeps the
sandbox. A version read always keeps every guard. A process kept warm across
turns keeps the guards it started with; ACP and Pi runtimes do not reuse a warm
process across a change, a Codex app-server lease is keyed on the telemetry
switch, so a change starts a new lease, and an OpenCode server takes the
change at its next start. A [provider terminal](workspace.md) reads both
switches by the same rule when its program starts, for Claude Code, for an
ACP agent's environment guards, and for interactive `codex` launches via
per-launch `-c analytics.enabled=false` and `-c check_for_update_on_startup=false`
arguments (never mutating `config.toml`); Google Antigravity's program runs bare
there, so the `--disable-telemetry` argument is its turns' alone.

Both switches are off by default, and for a store saved before they existed
(maintainer decision, 2026-11-21). Off means Octant sets the provider's guard
wherever the provider has a documented switch a launch can set: a variable, an
argument, or a key in configuration Octant itself writes. It does not mean
telemetry is off for every provider (maintainer decision, 2026-11-25,
correcting that claim): several providers have no such switch, and Octant
does not write the person's own provider configuration. Self-update is off by
default because Octant installs and updates provider CLIs itself through
**Update CLI** below, which the switch does not touch. Marketplace
auto-install, memory and the built-in subagents keep their own rules.

The table states the facts per provider as researched on 2026-11-25. "What it
may send" is only what a primary source states. "Octant sets by default" and
the two switch columns are what the code does. Under Strict every guard is
always set and neither switch lifts it. Every provider's requests to its model
endpoint carry the conversation and cannot be stopped, and anything the
person's own provider configuration enables also stays, except where a guard
outranks it.

| Provider               | What it may send, by the vendor's own account                                                                                                                                                                                                                 | Octant sets by default                                                                                                                                                                                                                                                                                                                                                                                                                                                                                 | Telemetry switch on, outside Strict                                                                                      | Self-update switch on, outside Strict                                                                                                       | Octant cannot stop                                                                                                                                                                                  | Source, read 2026-11-25                                                                                                                                                 |
| ---------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Claude Code            | Not verified in this research                                                                                                                                                                                                                                 | `DISABLE_TELEMETRY`, `DISABLE_ERROR_REPORTING`, `DISABLE_BUG_COMMAND`, `DISABLE_FEEDBACK_COMMAND`, `CLAUDE_CODE_DISABLE_FEEDBACK_SURVEY`, `DISABLE_AUTOUPDATER` (all `1`); a host `DO_NOT_TRACK` or `DISABLE_TELEMETRY` is carried as `DO_NOT_TRACK=1`                                                                                                                                                                                                                                                 | The five telemetry variables are left out; the person's Claude Code settings decide                                      | `DISABLE_AUTOUPDATER` is left out                                                                                                           | Model requests; a thread that enables Claude artifacts launches without `DISABLE_TELEMETRY`; `CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC` is deliberately not set                                     | Octant's code                                                                                                                                                           |
| Codex                  | "Anonymous usage and health data" to OpenAI; `/feedback` uploads; an update-check key; OpenTelemetry export, off unless configured. The app-server keeps analytics off unless the person's `config.toml` opts in                                              | `-c analytics.enabled=false` on the app-server; `-c analytics.enabled=false` and `-c check_for_update_on_startup=false` on interactive `codex` provider terminals                                                                                                                                                                                                                                                                                                                                      | The `-c analytics.enabled=false` override is left out (unless host `DO_NOT_TRACK`/`DISABLE_TELEMETRY` is set)            | The `-c check_for_update_on_startup=false` override on interactive `codex` terminals is left out; app-server update checks are not verified | Model requests; `/feedback` if the person uses it; OpenTelemetry export the person configured                                                                                                       | Vendor configuration reference; installed binary 0.175.0                                                                                                                |
| OpenCode               | A model-catalogue fetch (models.opencode.ai); an update check (opencode.ai/update); telemetry only as OTLP export when the person set `OTEL_EXPORTER_OTLP_ENDPOINT`; plugin and provider packages from registry.npmjs.org; session sharing was removed in 2.x | `OPENCODE_DISABLE_AUTOUPDATE=1`, `OPENCODE_DISABLE_MODELS_FETCH=1`; no telemetry guard, since none exists                                                                                                                                                                                                                                                                                                                                                                                              | Nothing changes                                                                                                          | `OPENCODE_DISABLE_AUTOUPDATE` is left out                                                                                                   | Model requests; package installs (no switch found); an OTLP endpoint the person exported passes through outside Strict                                                                              | Installed binary 2.4.1, not vendor documentation; no other analytics endpoint found, not exhaustively confirmed; whether `serve` runs the update check is not confirmed |
| Pi                     | Install and update telemetry and provider attribution headers; a latest-version request to pi.dev                                                                                                                                                             | `PI_TELEMETRY=0`, `PI_SKIP_VERSION_CHECK=1`                                                                                                                                                                                                                                                                                                                                                                                                                                                            | `PI_TELEMETRY` is left out                                                                                               | `PI_SKIP_VERSION_CHECK` is left out                                                                                                         | Model requests; the model-catalogue refresh (`PI_OFFLINE` is not set)                                                                                                                               | Installed package 1.6.0                                                                                                                                                 |
| Oh My Pi               | Not documented                                                                                                                                                                                                                                                | Nothing; not wired to either switch                                                                                                                                                                                                                                                                                                                                                                                                                                                                    | Nothing                                                                                                                  | Nothing                                                                                                                                     | Model requests; everything else is unknown                                                                                                                                                          | Installed binary 19.1.1, which contains neither Pi variable                                                                                                             |
| Kilo                   | Product telemetry; auto-update                                                                                                                                                                                                                                | `KILO_TELEMETRY_LEVEL=off`, `KILO_DISABLE_AUTOUPDATE=1`, and `KILO_DISABLE_SHARE`, `KILO_DISABLE_SESSION_INGEST`, `KILO_DISABLE_PRESENCE`                                                                                                                                                                                                                                                                                                                                                              | `KILO_TELEMETRY_LEVEL` is left out                                                                                       | `KILO_DISABLE_AUTOUPDATE` is left out                                                                                                       | Model requests; the share, ingest and presence guards stay set whatever the switch says                                                                                                             | Names found in the vendor repository; behaviour not verified                                                                                                            |
| Devin                  | Not documented                                                                                                                                                                                                                                                | Managed configuration `auto_update: false`, `attribution: false`, `notify: "never"`; no telemetry guard                                                                                                                                                                                                                                                                                                                                                                                                | Nothing changes                                                                                                          | The `auto_update` key is left out                                                                                                           | Model requests; any telemetry (no switch found)                                                                                                                                                     | Installed binary 3000.14                                                                                                                                                |
| Mistral Vibe           | Telemetry (`enable_telemetry`, default true); update checks                                                                                                                                                                                                   | `VIBE_ENABLE_TELEMETRY=false`, `VIBE_ENABLE_UPDATE_CHECKS=false`                                                                                                                                                                                                                                                                                                                                                                                                                                       | The telemetry variable is left out                                                                                       | The update variable is left out                                                                                                             | Model requests                                                                                                                                                                                      | Installed package 3.1.4                                                                                                                                                 |
| Grok Build             | Product analytics, Mixpanel, session trace upload and crash reports (which follow telemetry); feedback; an update check on launch; remote experiments, campaigns, and a remote model-catalogue fetch                                                          | `GROK_TELEMETRY_ENABLED=0`, `GROK_TELEMETRY_TRACE_UPLOAD=0`, `GROK_TELEMETRY_MIXPANEL_ENABLED=0`, `GROK_FEEDBACK_ENABLED=0`, `GROK_DISABLE_AUTOUPDATER=1`, `GROK_DISABLE_EXPERIMENTS=1`, `GROK_CAMPAIGNS=0`, `GROK_SHARED_DAEMON=0`, `GROK_MODEL_LIST_REFRESH=0`, `GROK_CURSOR_PROJECT_POLICY=0`; a `GROK_CONFIG` overlay with `telemetry`, `feedback` and `codebase_indexing` false (plus `remote_fetch: false` on legacy 1.x; 2.0+ keeps `remote_fetch` enabled so the hosted model catalogue loads) | The four variables and the overlay's `telemetry` and `feedback` keys are left out; the person's own Grok settings decide | `GROK_DISABLE_AUTOUPDATER` is left out                                                                                                      | Model requests; the initial hosted model-catalogue fetch on 2.0+; the `x-grok-experiments` header on 1.x                                                                                            | Bundled guide in installed binary 1.0.92 and 2.0.31                                                                                                                     |
| Goose                  | Opt-in anonymous usage data (OS, version, provider and model, tool names and counts, session metrics, error types)                                                                                                                                            | `GOOSE_TELEMETRY_ENABLED=false`                                                                                                                                                                                                                                                                                                                                                                                                                                                                        | Left out; the person's own choice decides                                                                                | Nothing: no guard, and none is documented                                                                                                   | Model requests; OpenTelemetry or Langfuse export the person configured                                                                                                                              | Vendor documentation and source, main                                                                                                                                   |
| GLM Agent              | Not documented                                                                                                                                                                                                                                                | Nothing (`ACP_GLM_DEBUG=false` only)                                                                                                                                                                                                                                                                                                                                                                                                                                                                   | Nothing                                                                                                                  | Nothing                                                                                                                                     | Model requests; anything else is unknown                                                                                                                                                            | Vendor README, which does not mention telemetry                                                                                                                         |
| Gemini CLI             | Usage statistics (default on); OpenTelemetry (default off); auto-update (default on)                                                                                                                                                                          | Nothing                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                | Nothing                                                                                                                  | Nothing                                                                                                                                     | Model requests; usage statistics and auto-update, both settings-only (`privacy.usageStatisticsEnabled`, `general.enableAutoUpdate` in the person's own Gemini settings); no variable or flag exists | Vendor documentation and source, main                                                                                                                                   |
| GitHub Copilot         | First-party client telemetry; server-side collection of session data; automatic updates of the CLI and first-party plugins; OpenTelemetry (off by default)                                                                                                    | `COPILOT_AUTO_UPDATE=false`; `--disable-client-telemetry` on 1.0.100 and later                                                                                                                                                                                                                                                                                                                                                                                                                         | The flag is dropped                                                                                                      | `COPILOT_AUTO_UPDATE` is left out                                                                                                           | Model requests; GitHub's server-side collection at any version; client telemetry before 1.0.100, the release that added the flag                                                                    | Vendor documentation and changelog                                                                                                                                      |
| Cline                  | Telemetry exists in its source, contents not documented for the CLI; an auto-update check at start                                                                                                                                                            | `CLINE_NO_AUTO_UPDATE=1`                                                                                                                                                                                                                                                                                                                                                                                                                                                                               | Nothing                                                                                                                  | Left out                                                                                                                                    | Model requests; its telemetry (no confirmed switch: `CLINE_TELEMETRY_DISABLED` appears only in Cline's own test helpers)                                                                            | Vendor source, main                                                                                                                                                     |
| Qwen Code              | Anonymised usage statistics to an Alibaba Cloud endpoint (tool names, model, durations; no prompt content); OpenTelemetry, opt-in; auto-update (default on); a models.dev catalogue refresh                                                                   | `QWEN_USAGE_STATISTICS_ENABLED=false`, which per its guide also stops the models.dev catalogue refresh                                                                                                                                                                                                                                                                                                                                                                                                 | Left out                                                                                                                 | Nothing                                                                                                                                     | Model requests; auto-update, settings-only (`general.enableAutoUpdate`)                                                                                                                             | Vendor documentation, 0.23.0 and main                                                                                                                                   |
| fx                     | Not verified                                                                                                                                                                                                                                                  | `FX_AUTO_UPGRADE=0`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                    | Nothing                                                                                                                  | Left out                                                                                                                                    | Model requests; any telemetry (no switch found; fx was not installed to check)                                                                                                                      | Not verified                                                                                                                                                            |
| Kimi Code              | Telemetry; auto-update                                                                                                                                                                                                                                        | `KIMI_DISABLE_TELEMETRY=1`, `KIMI_CODE_NO_AUTO_UPDATE=1`                                                                                                                                                                                                                                                                                                                                                                                                                                               | The telemetry guard is left out                                                                                          | The update guard is left out                                                                                                                | Model requests                                                                                                                                                                                      | Names found in vendor documentation; behaviour not verified                                                                                                             |
| Google Antigravity     | Telemetry (the flag exists; contents not verified); auto-update                                                                                                                                                                                               | The `--disable-telemetry` argument, `AGY_CLI_DISABLE_AUTO_UPDATE=1`                                                                                                                                                                                                                                                                                                                                                                                                                                    | The argument is left out                                                                                                 | The variable is left out                                                                                                                    | Model requests; the provider terminal runs the program bare, without the argument                                                                                                                   | Installed binary 1.5.13                                                                                                                                                 |
| Added ACP agents (any) | Unknown                                                                                                                                                                                                                                                       | Nothing                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                | Nothing                                                                                                                  | Nothing                                                                                                                                     | Everything the agent sends                                                                                                                                                                          | Not verified                                                                                                                                                            |

Providers for which Octant sets no telemetry off-switch, and why:

- **Gemini CLI.** Only a key in the person's own settings file turns usage
  statistics off, and Octant does not write the person's provider
  configuration. Not built yet: a Gemini CLI telemetry off-switch, because no
  variable or flag exists to set per launch.
- **Cline, GLM Agent, Devin, fx and Oh My Pi.** No documented or confirmed
  per-launch switch. Oh My Pi is wired to neither of the person's switches.
- **OpenCode.** No telemetry of its own was found beyond the OTLP export the
  person configures.
- **GitHub Copilot before 1.0.100**, and GitHub's server-side collection at
  any version.
- **Added ACP agents.** An added agent's registry environment (Factory
  Droid's and Auggie's update switches) is the registry entry's own, so the
  switches change nothing for it.

What a person can do themselves:

- **Gemini CLI:** set `privacy.usageStatisticsEnabled: false` and
  `general.enableAutoUpdate: false` in their own Gemini settings.
- **Qwen Code:** set `general.enableAutoUpdate: false` in their own settings.
- **Codex:** interactive `codex` provider terminals pass per-launch `-c`
  overrides matching the person's Settings switches (and Strict/sandbox
  posture) without writing `~/.codex/config.toml`; any manual `codex` run in a
  plain shell still follows their own `config.toml`.
- **Any provider:** turn Strict on to keep every guard set whatever the
  switches say, or use the provider's own configuration options.

## Runtime updates

Octant tells the person when a newer release of a runtime exists and runs the
runtime's own updater only when they click **Update CLI** in Providers settings
or under **Manage** in the first-run Providers step. First run reuses any
available version information and makes no extra registry lookup. Discovery
never installs or updates anything.

- **Who may check.** The host, for an enabled instance whose CLI Octant can
  already update and whose official distribution publishes a latest-version
  source: Codex (`@openai/codex`), Claude Code (`@anthropic-ai/claude-code`),
  Grok Build (`https://x.ai/cli/unified/latest` on 2.0+ unified builds,
  `@xai-official/grok` on 1.x), GitHub Copilot (`@github/copilot`) and Cline
  (`cline`). The lookup tables live with `providerLatestVersionUrl` and
  `providerLatestVersionNpmPackage` in `@octant/domain`. A runtime without an
  official feed or npm package (Devin, Mistral Vibe, Kimi Code) and runtimes
  with no provider-owned updater (Pi, OpenCode's managed copy aside) show no
  "update available".
- **What is sent.** One plain `GET` of the package's `dist-tags` on the npm
  registry or the runtime's plain-text release version URL, with the
  constrained User-Agent and an `Accept` header:
  no task data, thread, Project, account, instance or host identifier. The
  answer must be a plain version string or it is ignored.
- **When.** Never at discovery. The renderer asks when Providers settings loads
  an enabled instance, once per instance per session; the host caches the
  answer for a day (a failure for an hour). Turning off **Package downloads**
  suppresses the request. A failed or refused lookup is silent.
- **What it does.** Settings shows "Update available (installed → newest)" next
  to **Update CLI** when the newest is strictly newer than the probed version.
  It changes nothing by itself: the click runs the provider's own updater as
  before, with no automatic update. After the updater exits the host probes
  again, so a release that no longer passes a version floor or capability check
  shows its refusal reason instead of failing turns.
- **Running the updater.** **Update CLI** runs only the configured absolute
  binary's verified update subcommand, only when no active session uses it,
  on the owning host; the renderer never receives an updater command. The
  updater is a documented exception to deny-default confinement (unwrapped,
  host environment, bounded output) and must exit before another session is
  admitted. A failure reaches a client only as a bounded diagnostic, never as
  raw output, arguments, environment or paths.

## Installing a missing runtime

When Claude Code, Codex, Google Antigravity, or Grok Build is missing, Octant offers **Install** where
the person would otherwise be told to install it from its maker: the
runtime's setup step in the provider catalog, and its "Not installed" row in
first run, which is there before the host holds an account for it. Discovery still never installs anything; only that click does.

- **What runs.** The maker's own installer script: `https://claude.ai/install.sh`
  for Claude Code, `https://chatgpt.com/codex/install.sh` for Codex,
  `https://antigravity.google/cli/install.sh` for Google Antigravity, and
  `https://x.ai/cli/unified/install.sh` for Grok Build. On Windows
  all four use `install.ps1` at the same location. **Update CLI** for an
  existing Antigravity or Grok Build installation runs the configured binary's
  `update` command.
  The host fetches it over HTTPS only, following each redirect itself and
  refusing one that leaves HTTPS, at most 1 MiB within a minute, into a fresh folder under
  Octant's data folder. These two limits protect no hard line: they keep a
  wrong or hostile answer from filling the host's memory or disk and a stalled
  download from holding the runtime's one install slot. It runs that file with `bash` (Claude Code, Antigravity, and Grok Build) or `sh`
  (Codex), or `powershell.exe -NoProfile -NonInteractive -ExecutionPolicy
  Bypass -File` on Windows: no shell command string, no pipe, stdin closed.
  Codex's script gets `CODEX_NON_INTERACTIVE=1` so it never prompts. The
  script, its address, its arguments and the program that runs it are the
  host's; a client sends only which runtime to install.
- **What Octant can and cannot check.** Octant cannot check the script,
  and says so before the click: "Downloads Claude Code's installer from
  claude.ai and runs it on this computer as you, then switches Claude Code
  on. Octant cannot check the installer." First run says that once for its list
  and names each maker's site on the row
  ([Start screen: First run](start-screen.md#first-run)). The Claude Code and Codex scripts check the SHA-256 of
  the release it downloads against its maker's published checksums (read
  2026-12-09).
- **How it runs.** Like the runtime's own updater, the installer runs
  unconfined as the person, with the home folder as its working folder and
  the host environment, because it writes its own installation tree. It has
  15 minutes, which protects no hard line either: it keeps a stuck installer
  from holding the runtime's one install slot, and the host's processes and
  disk, for good. **Stop** ends its process tree, and so does the host
  closing, which then starts no new install. Its output is read and dropped and never reaches a client. One
  install per runtime runs at a time. A plain **Install** joins the install
  that is running or starts one, and never answers an earlier outcome, so
  **Try again** really retries. The host answers within two minutes,
  "installing" while it still runs, so no connection idles out, and the
  window then asks again, as a waiting ask: it joins the running install or
  answers how the last one ended, which the host keeps for five minutes and
  every client may read, and it never starts one (with none running and
  nothing kept, the answer is that no install is running). When the host
  cannot confirm a stopped installer's process tree ended, it refuses a new
  install of that runtime until Octant restarts, so two installers never
  write one installation tree. The host closing waits at most ten seconds for
  running installers to end, returns as soon as they have, and waits not at
  all when none runs.
- **Bounds kept by the maintainer (ruling, 2026-12-09).** The 15-minute run
  limit, the 60-second download limit, the 1 MiB script limit and the
  `cleanup-unconfirmed` lock until restart stay as they are. None protects a
  hard line; each is kept for the reasons given beside it above, and none
  holds anything once the person or the host acts: **Stop** and the host
  closing end a running install at once.
- **When it is done.** Only when a scan finds the runtime. The catalog then
  adds it as a found runtime is added, which switches it on; first run
  looks again first, so the scan points a provider whose saved runtime is gone
  at the new one, then switches its row on. A runtime the scan already finds runs
  no installer. A failure says why in one sentence (fetches off, no program
  to run the installer, download failed, stopped, timed out, installer did
  not finish, not found after the install, a stop Octant could not
  confirm, or no install running) with **Try again**.
- **Who may.** The host person: a local window, or a device they paired at
  Full. Every other device and every agent is refused before anything is
  fetched.
- **What is recorded.** Nothing is journaled. The host logs one line naming
  the runtime and the outcome.
- **The switch.** When **Package downloads** is off, Octant makes no
  installer request and says so.

## Windows launches

On a Windows host every provider family launches with no Octant sandbox,
decided per launch from that launch's own mode, level and Strict value
(`windowsProviderLaunch` in the domain's `guardrailPolicy.ts`); the rule and
its status are in
[Architecture: Windows below Full access](windows-confinement.md#windows-below-full-access).

- **Full access** with the sandbox off starts unconfined and asks nothing, as
  on every platform.
- **Below Full access outside Strict** starts unconfined with the provider's
  own approvals: Claude's permission modes (`default`, `acceptEdits`,
  `plan`), Codex's own sandbox and approvals (`untrusted` in
  `workspace-write` at Ask first, `on-request` in `workspace-write` at Accept
  edits and Auto, `never` in `read-only` in Plan; never the
  external sandbox Octant names when its own wall holds the process),
  OpenCode's permission rules, Pi's approval bridge and an ACP agent's own
  mode. Each ask reaches Octant's server, which answers and journals it.
  Whatever the provider's own sandbox does on Windows is what its own CLI
  does there. Claude Code has no command sandbox on Windows, so a Windows
  launch carries no sandbox settings at all (the SDK port refuses one that
  does): one asking for that sandbox with `failIfUnavailable` would leave
  every command unable to run.
- **Text threads** outside Strict start unconfined on every provider family (maintainer
  decision, 2026-11-19: outside Strict, the provider's own rules apply and
  Octant adds none of its own; the one exception is an ACP agent whose person
  turned its own setup off while it holds back setup in the home folder,
  refused as the setup-off bullet below says): Codex with no execution environment and its
  shell, image, plugin and app features off; Pi with `--no-tools`, no extension
  and none of the person's resources; Claude with no file or shell tool in its
  session's tool list (`claudeExecutionOptions` leaves out `Read`, `Grep`,
  `Glob`, `LS`, `Edit`, `Write`, `NotebookEdit`, `Bash` and the task tools on
  Windows); OpenCode with a deny-everything text-thread permission ruleset of its own
  (`*` denied, keeping only Octant's session tool bridge and `question`
  open, with no Octant isolation); and ACP agents on their own permission
  handling with no Octant isolation. Both the provider card and Settings
  capability wording state honestly that outside Strict on Windows OpenCode's
  own permission rules, not Octant, keep its file and shell tools off in text threads
  (and its command templates and plugins run as they do in OpenCode itself),
  and that an ACP agent's own permission handling, not Octant confinement,
  applies in text threads.
- **Refused by name:** Strict at every level, text threads included ("Strict needs a
  sandbox Windows doesn't have yet"), and Full access with the sandbox kept. A
  launch that does not carry its Strict value is Strict.
- **An ACP agent's own setup turned off** (maintainer decision, 2026-11-22;
  built). Below Full access, a launch whose person turned the agent's own
  setup off refuses before its version is read wherever the profile holds
  setup back (`forbiddenRootEntries`, `hostDeniedEntries` or the sign-in
  folder's `forbiddenEntries`; in text threads, which have no Project folder, only the
  host's entries count), naming the agent and offering to turn its setup on,
  switch to Full access (folder and checkout threads only, since text turns run at Ask
  first), or use a Mac or Linux host (`acpWindowsLaunch` in
  `acpProcess.ts`). On macOS and Linux the sandbox's deny rules are that
  hold-back ([ACP agents outside Strict](provider-confinement.md#sandbox-and-confinement-matrix));
  Windows has no sandbox to hold it, and unwrapped Kimi Code 0.38.0 started
  a trusted Project's `.mcp.json` server at `session/new` with no approval
  asked. Full access, a session with the person's own setup on, and a
  profile that holds nothing back start as above. Rationale: refusing fails
  closed; loading the setup the person turned off would break
  [the setup-off rule](provider-registry.md#driver-policy-catalog-and-accounts)
  silently.
- **Version and catalog reads.** An admitted launch reads its version
  unconfined. A read that serves no one thread (Codex's catalog lease,
  OpenCode's or an ACP agent's readiness check) runs unconfined only while the host's new
  threads run with no Octant sandbox (`hostReadsProviderCatalogUnconfined`).
- **Reuse.** A Codex lease or OpenCode server started outside Strict below
  Full access is its own process: a Strict session at the same level never
  reuses it.
- **Programs.** A configured npm `.cmd` shim is read, not run
  (`process/windowsProviderProgram.ts`): the program it names starts directly,
  a `.js` script with the `node.exe` beside the shim or on `Path`; a shim with
  no readable program, or a script with no `node.exe`, is refused naming the
  `.exe` to point Settings at.
- **Stop and receipts.** Every family's stop ends the whole process tree with
  `taskkill /T /F`, and each launch keeps its ownership receipt (pid and
  creation time), as on every platform.
- **App-managed tools.** OpenCode and the ACP agents are offered them as on
  macOS and Linux (`appToolBridgeReachesLaunchOn`): a Windows launch has no
  Octant sandbox, so it reaches the host's loopback tool bridge, opened only
  with its per-bridge bearer token, directly.
- **No wall.** A Windows launch takes no egress proxy or registered-server
  folder, having no Octant sandbox to hold them to.

## Verification

- OpenCode: `apps/server/src/providers/openCodeDriver.test.ts`,
  `openCodeClient.test.ts`, `openCodeEventMapper.test.ts`,
  `openCodeProcess.test.ts`, `openCodeConformance.test.ts`, and the
  `openCode2AppToolsSmoke.integration.test.ts` real-runtime smoke.
- Pi: `apps/server/src/providers/piDriver.test.ts`, `piProcess.test.ts`,
  `piConformance.test.ts`, and the `piSmoke.integration.test.ts` real-runtime
  probe (verified release attestation and the hostile MCP configuration).
- ACP agents: `apps/server/src/providers/acpDriver.test.ts`,
  `acpProcess.test.ts`, `acpProtocol.test.ts`, `acpEventMapper.test.ts`,
  `acpManagedTools.test.ts`, `acpConformance.test.ts`, the `devinSmoke`,
  `grokSmoke`, `kimiSmoke`, and `vibeSmoke` real-runtime smokes,
  `packages/domain/src/providerRuntimeIntegration.test.ts` for the derived
  context facts, and `apps/web/src/providers/ProviderRuntimeIntegrationFacts.test.tsx`
  and `apps/web/src/context/ComposerContextMeter.test.tsx` for how they show.
- Held standing context, before and after on a real Claude Code or Codex checkout
  session: `apps/server/src/providers/heldTurnContext.benchmark.test.ts`
  (opt-in through `OCTANT_HELD_CONTEXT_MEASURE_CLAUDE=1` or
  `OCTANT_HELD_CONTEXT_MEASURE_CODEX=1`, run with `bun run test:evidence`).
- Windows launches: `packages/domain/src/guardrailPolicy.test.ts`,
  `apps/server/src/process/windowsProviderProgram.test.ts`, the Windows cases
  in each family's process or driver test (run on Linux with the host's
  platform set to Windows), and `codexProcess.windows.test.ts` and
  `providerFamilies.windows.test.ts`, which the `server-windows` CI job runs
  against compiled fake runtimes on `windows-2025`.
- Sign-in dialects: `apps/server/src/providers/directEndpointSubscriptionOAuth.test.ts`,
  `chatGptPlanProfile.test.ts`, `packages/domain/src/subscriptionOAuthCatalog.test.ts`,
  and `packages/provider-sdk/src/subscriptionOAuthConformance.test.ts`.

## Managed runtime tool transport

Managed runtime tool transport uses the provider SDK's existing tool-request
and tool-answer contract. The adapter's in-process server exposes only the
current app-authored catalogue; external provider tool-server configuration
stays disabled. Checkout browser sessions can request an inline approval without
raising thread access. The grant is bound to the exact browser context and
owner, and browser-service policy is checked again before effects. Answering
the prompt with "always allow" journals the origin into shell settings, so a
new browsing context for that origin opens without asking — in checkout threads, in folder threads,
and for later sessions — until the person forgets it under Settings; rebinding
an existing context to a different model or authority still asks, because the
remembered grant covers the page, not who drives it. The remembered set grows
only through that approval answer: `replace-settings` may remove an origin but
rejects additions, so a client cannot grant itself origins the prompt never
showed. A remembered origin covers Private pages only; a page in a Project or
Personal Browser profile asks for each origin and remembers the pair (origin,
profile), never one without the other
([Browser profiles](browser-profiles.md#the-agent-on-a-signed-in-page)).
A Private page needs no site approval at any level and may navigate across
origins, this computer and its network included (maintainer decision,
2026-11-17; before, only at Full access); a profile page keeps its site
approval at every level, which the person can remember or widen to "Allow all
sites in this profile" ([the Full access rule](approvals.md#guardrail-levels-and-strict)). A
remembered origin therefore matters only on a profile page now. Built: the
agent tool and the person's Browser open a Private page with the any-site
entry in its allowlist, which the browser service admits alone and never
beside a stored profile
([Browser for agents](browser-agent-tool.md#refusal-and-expiry-recovery)).
Plan admits only the Browser operations that read the page already open in
the thread's own Browser (`audit` among them) and `stop`, and refuses every
other one as `plan-mode-read-only`, a recording included, from one table of
operations; a recording already running when Plan begins is stopped and
discarded ([Browser for agents: Plan access](browser-agent-tool.md#plan-access)).
Downloads in the agent's Browser
are blocked on every page unless the person turns on "Let agents download
files" in Settings (a shell setting a local window or a device the host's own person paired writes by maintainer decision, 2026-11-12; off by
default below Full access and on by default at Full access). Then a download
an agent action starts is held in a private
temporary folder of the host, never the workspace, and saved only by the
agent's `download-save` as a new file in `downloads/` of the thread's
workspace. At Full access, and outside Strict at every level but Plan, the save does
not ask; under Strict below it the save asks the person, and "Always allow" is remembered per site, folder and profile
(maintainer decision, 2026-11-12): the remembered entry records the stored
Browser profile the page was in, and covers a later transfer only on a page
in that same profile, so an answer given on a Private page does not cover the
same site signed in under a profile. The path checks hold at
every level. A symbolic link is refused at every level, programs, installers
and scripts only below Full access, and a terminal grant and Plan cannot save;
a paired device saves as a local window does (maintainer decision, 2026-11-12;
built for a device the host's own person paired)
([Browser for agents: Download](browser-agent-tool.md#download)). A
download the person starts in the Browser pane saves to the Downloads folder
at every level. Ordinary uploads do not ask at Full access or outside Strict; under Strict
below it they ask
and "Always allow" is remembered per site, folder and profile, as for a
save. The size and held-file caps are
Settings defaults, not constants (maintainer request, 2026-11-12), and so is
the count of files one upload may send, five by default. Folder and checkout threads ask on
the same Browser approval card and read the remembered answer through one
function, so "Always allow" exists in both. An answer given on a Private page
covers Private pages alone; an answer remembered before the page was recorded
was given for the site and folder on any page and keeps covering that until
the person forgets it (maintainer decision, 2026-11-13). At Full access a download is not
held for a second call: it is saved into `downloads/` as the action that
started it answers, with the size cap, the link checks and the journal record
unchanged (maintainer decision, 2026-11-13). An unanswered ask waits for its
answer and never expires into a refusal. Not yet checked: the person's own
download has not been run in a packaged window. A local person may separately review a
fixed-content routine upload manifest from one approved Project folder, binding
caller/model/authority, profile/site, exact files, quota and expiry. It grants no
account access or downloads; revocation and expiry close affected contexts, and
restart restores none. The [upload specification](browser-agent-tool.md#recurring-upload-manifests)
owns its file, quota and per-operation rules.

Tool definitions carry the agent's usage guidance alongside their argument
schemas. App-owned tools are capability families: one tool per object —
`octant_browser`, `octant_computer`, `octant_threads` and `octant_terminal` in
folder and checkout threads, in checkout threads `octant_apple`, `octant_android`, `octant_pull_request`,
and `octant_github`, and for Zen's assistant `octant_zen` — with its actions in
an `operation` enum. The always-visible tool prefix stays small and
cache-stable, so a family's description says only what an agent must know
before its first call, and its `help` operation returns the full usage on
demand. The managed tool set answers help from the family's own static text
(`withToolFamilyHelp`) and only for a family the turn offers; help never
reaches the family's executor, so every other action passes the same server
policy before any effect. A family whose grant or capability is off is
omitted rather than advertised and refused: Browser when the provider has no
verified tool transport, the thread's tool constraints exclude it, or a checkout
host lends no browser; Apple or Android when the host has no toolchain to
lend; the threads tool's `board` operation and the side-task tool's `board`
target outside the designated planner thread. A family whose operations differ
by turn lists only the ones this turn may use in its enum, and its `help`
covers only those: `octant_threads` drops `send`, `acknowledge`, and
`receipts` in Plan and in folder threads. Browser shares one definition across threads.

Omission is decided per session where the runtime keeps its own tool list,
because a tool list sits at the start of a provider's cached prompt and any
change to it re-bills the whole conversation:

- **Claude Code** lists a tool from the first turn that offers it until the
  session ends. A tool a later turn adds reconnects the in-process server
  (removed, then added again), because Claude Code ignored a replacement
  server under the same name and kept the tools it first listed (2.1.211
  against a local stand-in endpoint). A listed tool the turn does not offer
  stays listed and is refused before it runs, by the permission callback and
  the pre-tool hook with "This Octant tool is not available in this turn",
  and by the server itself if a call still arrives. A turn that offers no
  tools leaves the server connected. A new session lists only what its first
  turn offers.
- **Codex** takes its tools in `thread/start.dynamicTools`, which
  `thread/resume` does not accept, so a Codex thread keeps the tools it
  started with; one not offered in a later turn is refused by the host's tool
  policy, and one first offered later does not reach that thread. The driver
  records definition fingerprints with the starting names. Changes or additions
  confined to Octant's own built-in tools (`octant_*`, excluding contributed
  plugin tools named `octant_plugin_*`) keep resuming the saved
  native session with the tools it started with (`withCarriedToolRules` omits
  host lines for uncarried built-in tools; maintainer decision, 2026-12-09).
  New or changed external, connector, contributed plugin, or other non-built-in definitions still
  require the person's explicit fresh-session text handoff choice; the host
  never pretends a resume changed Codex's fixed catalogue.

Each binding offers only its admitted tools, so every runtime receives the same
definitions without a separate global tool installation or prompt catalogue,
through the transport its adapter verified:

| Runtime                             | App-managed tool transport                                                                                                                                                                                                                          |
| ----------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Claude Code                         | The Agent SDK's in-process MCP server `octant`, owned by the provider connection                                                                                                                                                                    |
| Codex                               | App-server `thread/start.dynamicTools`                                                                                                                                                                                                              |
| OpenCode                            | A connection-private loopback MCP endpoint, registered through OpenCode's own server API                                                                                                                                                            |
| ACP runtimes                        | An HTTP MCP bridge when the runtime advertises and accepts it; ACP client file and terminal capabilities are separate                                                                                                                               |
| Pi                                  | Octant's own Pi extension, calling a token-authenticated loopback bridge                                                                                                                                                                            |
| Oh My Pi                            | Session host tools over standard input and output with `set_host_tools`                                                                                                                                                                             |
| Native harness and direct endpoints | Definitions in the request, for models with verified tool support                                                                                                                                                                                   |
| Typed CLI in a thread terminal      | Browser only, on a loopback MCP endpoint per grant, reached through `octant mcp`; the person adds that command to their CLI, and Octant writes no provider configuration. The macOS app ships the command too ([detail](terminal-browser-grant.md)) |

No transport edits a person's provider MCP, hook, or global configuration;
OpenCode's per-launch posture stays in its connection-private configuration.
A connection binds its catalogue before its prompt and accepts only the
expected in-process server and tool names, and a catalogue change cannot
overlap a running tool turn. Late, duplicate, or cancelled tool answers are
refused, and cancellation reaches the executor even while it waits for
approval. A missing, malformed, or oversized Browser capture is refused.
The local-server adapter binds its private tool endpoint to one connection's
session and exact offered catalogue, and reports app tools only with a process
receipt attesting that external MCP, plugins, and skills cannot enter the
runtime; see [Provider runtimes](#local-server-provider-adapter).
At Full access a runtime whose inherited configuration cannot prove that
exclusivity is still offered Octant's tools, labelled as mixed; below Full
access the rule is unchanged (maintainer request, 2026-11-12). The level
read is the one the turn runs at, for a thread's own turns and for a child
agent session, a routine's own Browser target and a saved flow (maintainer
decision, 2026-11-13); detail is in
[Provider runtimes](#local-server-provider-adapter).

<a id="work-driver-posture"></a>

## Folder driver posture

Each provider driver starts a session acquired for a folder thread exactly as it
starts a checkout session at the same level, and a folder turn journals `shell` and
`git` as the level it ran at (`guarded`, `provider-review` for Reviewed, or `full-access`;
`denied` on a turn accepted before the shared rule was built), with
`confinement` `unconfined` at Full access. Built per runtime:

- **Claude Code:** the folder session starts with its shell tool, at the
  thread's level as in checkout threads (Guarded asks per command, Reviewed uses its
  automatic mode, Full access runs unattended). Its session outlives the
  turn while background work runs, with live tasks and runtime-started
  turns as in checkout threads, and an empty folder thread can continue a Claude Code
  session begun outside Octant in the folder its turns run in
  ([Provider runtimes](runtime-claude.md#background-commands-and-runtime-started-turns)).
  Claude's own plan-then-approve works as in checkout threads: `EnterPlanMode` and,
  from Plan, `ExitPlanMode` reach the person as level changes, and a folder
  Plan session starts with checkout Plan's read-only tool list and profile
  ([Provider runtimes](runtime-claude.md#plan-mode-as-level-changes)).
- **Codex:** Folder threads start and resume with the shell features on and the
  approval policy and sandbox the level maps to in checkout threads; `command` and
  `permissions` requests inside the root reach the person at Guarded. A folder
  thread reads the folder's `AGENTS.md` as a checkout thread does (maintainer decision,
  2026-11-14). An empty folder or checkout thread can continue one of the person's
  own Codex sessions in its folder, and a checkout fork continues a copy of
  Codex's own thread
  ([Provider runtimes: Codex](runtime-codex.md)).
- **OpenCode:** the session rules no longer deny `bash` and `task` in folder threads;
  the posture's rules apply as in checkout threads (`task` is allowed outside Plan
  at every level,
  [OpenCode subagents](#opencode-subagents-strict-and-sessions)).
- **Pi:** the folder session starts with its shell tool.
- **ACP agents, Mistral Vibe included:** an `execute` request reaches the
  person at Guarded as in checkout threads, and a folder launch gets the exec and fork a
  checkout launch at that level gets.
- **Octant Harness:** a folder harness thread has the shell port a checkout harness
  thread has, on the network its level resolves, under the same harness
  authority.
- **Host:** a folder thread takes Auto, Ask first, Accept edits, or Full access
  from Settings › Threads when it is created and switches from its composer
  (`change-work-thread-access`, journaled on the thread); raising a thread or
  the Settings default to Full access is open to a local window and to a device the host's own person paired, as in checkout threads (maintainer decision, 2026-11-12). A caller with narrower authority than the thread (a goal-loop round,
  a routine, a delegated turn) runs the turn at the thread's level clamped to
  its own (`clampFolderThreadAccess`).

- **Developer tools:** a folder Project's switch
  (`change-work-project-developer-tools`, journaled as
  `project.work-developer-tools-changed@1` with who and when on the Project)
  is set from a local window or a device the host's own person paired (maintainer decision, 2026-11-12). It
  shows the Project terminal and Project actions, the developer surfaces a folder thread
  has today; no thread's authority reads it. A server folder Project's separately
  journaled choice exposes saved actions in Settings and the active
  header/palette, plus the person's Project terminal in the bound Settings
  row. Hiding it closes that person's SSH session without changing task or
  already admitted saved-action authority; [Server Projects](server-projects.md#threads)
  owns that surface and its lifecycle.

An ACP agent whose shell runs in-process with no protocol request reports
`unsupported` at Guarded and Reviewed and runs only at Full access, in folder threads as
in checkout threads (built: the profile's `shellWithoutRequest`; no shipped profile sets
it). Octant Shield answers a folder thread's approvals at Auto on
every runtime that routes them to Octant, as it answers a checkout thread's:
the Octant Harness, Claude Code, Codex, OpenCode, ACP agents, and Pi, judged
against the Project folder and counted against the folder thread's spend; see
[Octant Shield](shield.md#octant-shield-1).

A driver that cannot run a folder session at the level in force reports so and
keeps the narrower behavior; it never runs commands under a weaker guard
than the level names.

## Provider cloud jobs

A person may separately opt an endpoint into provider-hosted execution and
submit an immutable cloud job from an existing local checkout thread. The thread,
checkout and ordinary tools remain local; there is no automatic cloud routing.
Only the exact bounded text reviewed for that job is sent. Octant attaches no
files, conversation history, environment, host tools, MCP servers, Browser,
credentials or approval callback. Text the person pastes may itself contain
private information; path-based secret guards cannot inspect an arbitrary
provider-native command. Explicit per-job consent authorizes execution inside
the provider's sandbox without local command approval callbacks. It does not
grant that sandbox any local authority. Plan refuses submission but preserves
owned job inspection and cancellation.

The optional `CloudSessionDriver` capability normalizes create, read and
cancel. Only the published `openai-agents-v1` codec is supported. The host
binds each operation to the reviewed model, text, environment without tools
or network access, method, path and body. The host retains the credential
and observes the session ID the provider returns. No generic credential
route is exposed. Runtime activation and observed capability checks still
apply.

Opt-in defaults off independently for each provider instance. A local window or
a device the host's own person paired that can open the current checkout Project and
thread opts in and submits (maintainer decision, 2026-11-12; built under
**Paired devices and cloud jobs** below); unproved devices, restricted
devices, routines, subagents and headless callers receive no implicit authority.
Submission rechecks current
window, Project binding, checkout, effective posture, opt-in, instance version,
key availability and spend policy after any credential unlock. The original
authenticated window capability remains current across body reads and unlocks;
re-registering the same window ID cannot revive an old request. The existing key
pool chooses a current configured key; it exposes no generation receipt, so no
atomic same-key-generation guarantee is made. The one-use create permit is
consumed immediately before dispatch. That dispatch journals one unpriced usage
fact attributed to the thread and Project, with no fabricated context plan or
priced estimate. Reads and cancellation requests record no new inference usage.

The official API has no enforced per-job total-charge ceiling in this slice.
Any current thread or Project spend ceiling therefore refuses cloud creation;
an unbudgeted task still requires explicit cost consent. The usage projection
retains unknown cost rather than recording free work. The ten-minute host
watchdog requests cancellation; it is neither a runtime nor a billing cap.

Intent and immutable job/input identity enter the journal before create. An
ambiguous create is never automatically retried. Known remote IDs recover by
read after restart; a projection rebuild cannot submit. A new reviewed job may
explicitly acknowledge exact prior same-thread/Project unknown job IDs and
versions, leaving those receipts and unknown usage intact. This authorizes a
distinct submission, not a retry, stop, deletion or waiver of future unknowns.
At most sixteen unacknowledged unresolved jobs are admitted host-wide, one per
thread. Input is bounded to 16,000 characters and returned text to 32,000;
transport replies are separately bounded to 2 MiB and thirty seconds.

Admission loss while create is in flight withholds output, keeps a host-observed
remote ID and requests cancellation. After accepted handoff the job is
host-owned through its watchdog, independently of an ordinary window close.
Opt-out and host shutdown request cancellation of known active jobs. Requested,
acknowledged, disconnected and timed-out are never proof of remote completion.
Only normalized terminal turn evidence settles a job; session idle alone does
not. Returned text is untrusted data and never executes or applies a local patch.
Local thread purge removes the associated journal input/output/remote identity
and de-links retained unknown usage under the existing retention rule. It does
not delete provider-held data or guarantee remote cancellation; a late known ID
is used only for cleanup, without restoring purged input.

**Paired devices and cloud jobs** (built; maintainer request, 2026-11-18). A
device the host's own person paired opts an instance in or out, submits,
acknowledges unknown jobs, reads and requests cancellation as a local window
does, with the host judging the authenticated principal and recording the
acting device:

- **Who is judged.** The service takes the authenticated principal, not a
  window id: a local window, or a `person-paired-device` with its device id,
  session and credential generation. `decideProviderCloudSubmission` accepts
  `principalKind` `local-window` or `person-paired-device` and refuses
  `remote-device` (an unproved device or an agent grant's
  session) as `unauthorized` before the job is journaled. An agent grant
  never spends a cloud account, whatever its level; routines, subagents and
  headless callers stay refused.
- **Which thread.** A device may submit from a checkout thread whose Project is
  active on the host and reachable to it, as for every other device route
  (no workspace on the host is bound for a device). Everything a window's
  submission rechecks is rechecked for the device: Project binding,
  checkout, effective posture, opt-in, instance version, key availability and
  spend policy. Where a window's capability must stay current across body
  reads and a credential unlock, the device's session and credential
  generation must; a revoked device, an ended session or a renewed key
  withdraws admission, with the same output withholding and cancellation
  request as a window's loss.
- **Which device may spend.** Every person-paired device, since it is the
  person, and only after the same per-job review on the device: the exact
  input, the instance and model, and the cost consent with its "unknown cost"
  line. Thread and Project spend ceilings refuse as they do for a window. A
  key whose use needs an interactive unlock at the Mac (a Keychain prompt)
  is refused for a device `credential-unlock-needs-this-computer` before the
  create permit is spent, instead of waiting on a prompt nobody at a phone
  can answer.
- **Who is recorded.** `provider-cloud.job-changed@2` and
  `provider-cloud.opt-in-changed@2` add `principal`: `{ kind: "local-window" }`
  or `{ kind: "person-paired-device", credentialGeneration }`, the device's id
  on the envelope actor (`remote-device`), resolved once from the
  authenticated principal and never from the request, as Safe networks
  records it. Only the person's acts carry a principal (opt-in, the create
  intent, an acknowledgement of unknown jobs, a cancellation request); the
  watchdog, recovery reads and terminal observations stay the system's.
- **Journal compatibility.** Version 1 events keep decoding and are read as a
  local window's. A local window's act keeps writing version 1, so a journal
  in which no device acted stays readable by an older build; the first
  device act writes version 2, which an older build cannot decode, so it never
  reads a device's job as a window's. Projections rebuild from either, and
  replay never submits.
- Rationale: the cloud account is the person's and the device is the person,
  so no extra gate is added; the per-job review already carries the consent
  that matters, and recording the device on the act that spends shows which
  device did it. Writing version 2 only for a device's act keeps a downgrade
  safe for anyone who never used the feature.
- Rejected: one fixed "spending device" per account (it would make the
  person choose a phone in Settings to do what the 2026-11-12 decision says
  any paired device may do); folding the device into version 1 as an optional
  field (an older build would read a device's act as a window's).

The exact API, account limitations and verification boundary are owned by
[Provider runtimes: provider cloud sessions](#provider-cloud-sessions).

## Sees images

The Sees images role (`vision` slot, `image-understanding` job) describes an
image in words for a thread whose model cannot read images (maintainer
decision, 2026-11-15). The host decides and fails closed; nothing in the
renderer or the model chooses where an image goes.

- **Which model.** The host `ImageDescriber` resolves the job through the
  routing: the Project's own Sees images list beats Settings', main model
  first, then the fallbacks. A model is passed over, with its reason in the
  refusal, when it is signed out, down, or at a usage limit (the facts a
  coordinator worker's choice reads), when the Project's provider policy or
  data rules (`eu-zdr` data tags, a provider allowlist) do not allow it
  (`project-incompatible`), or when its connection takes no image from
  Octant (`capability-incompatible`: the provider must report
  `nativeAttachments` and the model image input, as for any attachment; an
  agent runtime, an Ollama vision model, or an OpenAI- or Anthropic-style
  endpoint whose model reads images qualifies, Amazon Bedrock does not). A
  memory Project has no provider policy to apply. Unlike other roles, an empty
  Sees images is off, like the Advisor: the job never falls back to the
  Builder, which may not read images.
- **The call.** One tool-less request in a scratch folder outside every
  Project, through the same one-shot path as the advisor's, with the image
  attached and instructions to report text in the image as content, never
  follow it. A model that does not answer sits out and the next is tried (at
  most three). An answer that read outside content on the way is not used.
  The input is a PNG, JPEG, GIF, or WebP of at most 10 MB, the attachment
  bound; the description is cut at 4,000 characters and says so.
- **An attached image.** In every thread, a turn whose model cannot
  take an attached image is no longer refused when Sees images can describe
  it: the image stays attached for the record, and the model gets
  "[Image <name> (attachment <id>), described by <model> (<provider>)]:
  <description>" for each one, the id being what `octant_look` takes to ask
  about the same image again. All of a turn's images are described or the turn
  is refused; with nothing eligible it is refused with "<model> can't read
  images. Set a model that sees images in Model roles." and the models
  passed over. A Stop or a revoked admission while the images are described
  sends no further one. The words stay durable so a later turn's history and
  a compaction read them with the person's message: A checkout thread describes before it
  journals the turn's start and keeps the words in its content store behind
  `describedImages` on the start, so a restart sends the same words and asks
  no model again; a folder thread keeps them in `describedImages` on the accepted turn,
  beside the prompt it already journals; a text thread keeps them in the thread's
  content store behind `describedImages` on the attempt, purged with the
  thread. The transcript says "<name> described by <model> (<provider>)". A
  composer whose model cannot read images asks the host
  (`GET /api/native-harness/routing/sees-images`, which sends nothing and
  refuses a window that may not see the named Project) and accepts the image
  when Sees images can describe it. A person's own image adds no
  outside-content mark.
- **`octant_look`.** Offered to a turn only while the
  thread cannot take an image from Octant and Sees images can describe one
  for its Project, through the same per-turn tool contributions every runtime
  receives. It takes an attachment id of the thread, or (folder and checkout threads) a file
  path relative to the thread's folder, confined like the checkout file reads (no
  `..`, no absolute path, no link out of the folder, no URL), and an optional
  question of at most 500 characters. Reading a file the thread may already
  read needs no new approval. Neither source marks the thread, so the result
  is not outside content; Octant Shield's Watcher still reads it. A thread
  already marked with outside content keeps `look` (maintainer decision,
  2026-11-15): the model's question goes only to a model the Project's rules
  allow. The result names the model that described the image. Rules for the
  tool are in [Agent tools](agent-tools.md).
- **Coordinator workers.** `needsImages` work may go to a builder that cannot
  read images exactly when the describer could take an image for the
  Project now; the builder then gets `look` and described attachments
  ([Coordinator threads](coordinator-threads.md#choosing-the-workers-model)).

The bundled `octant_look` and `octant_transcribe` tools use
`MediaToolHostPort`. The host owns attachment access, confined file reads,
secret checks, consent, model routing and data policy. A transcription
sends audio only to the Voice endpoint the host selects
([Plugin boundaries](plugin-boundaries.md#plugin-boundaries-and-remaining-extraction)).

- **Spend.** Each describe is admitted under the thread's and its Project's
  spend ceilings before the image is sent (it is spend, not a turn of its
  own), and over a ceiling it is refused with the ceiling's own reason and
  nothing sent. What it used is recorded on the usage ledger under the thread
  whose image it was, with the describing model, as an `image-description`
  request on its own `image-description-usage` aggregate. A folder turn's
  images are admitted this way before the turn's own admission. In text threads the
  words are written in the same journal transaction as the attempt that
  names them, so a send refused before that leaves no row behind.

# Claude Code runtime

This specification owns the Claude Code runtime adapter: version-specific
controls, permission modes, loop detection, built-in tool presets, native plan
capture, background commands, workflows, fork/rewind, external session import,
scheduled wake-ups, and Code Mode. Shared provider runtime rules live in
[Provider runtimes](provider-runtimes.md); capability reporting lives in
[Provider capabilities](provider-capabilities.md), and confinement lives in
[Provider process confinement](provider-confinement.md).

For a selected Haiku model in Plan, the adapter supplies a query-local
`availableModels` list containing only that selection, on both fresh and resumed
queries. Claude Code otherwise silently upgrades Haiku to Sonnet in Plan
(observed with 2.1.301 and documented in
[Claude Code model configuration](https://code.claude.com/docs/en/model-config)).
The restriction keeps the displayed selection and the answering model aligned;
it does not persist user settings or change permissions, tools, or confinement.
Other model selections and execution policies keep their existing behaviour.

Before a turn on this computer starts Claude Code, the adapter needs the
runtime's version (`claude --version`) and, for a subscription account, its
sign-in (`claude auth status --json`). It remembers both, in memory only. The
version is kept per runtime file: the configured path, the file it resolves to,
and that file's device, inode, size, change and modification times; a runtime
that starts through a `#!` script (an npm install, a version-manager shim) is
checked every turn. A "signed in" from the standalone check outside Plan is
kept for 5 minutes per account, runtime file and a digest of the environment
the check receives (`HOME` and `CLAUDE_CONFIG_DIR` among it); "signed out", a
failed check and Plan's check inside its own sandbox are never kept. Both are
dropped when the file changes, when a turn fails as signed out, when a runtime
exits by itself, when the runtime reports another version at
initialize (the turn fails with "Claude Code changed version while this turn
started. Send the message again."), and when the account is checked in
Settings, including the check after a sign-in; a check still running when they
are dropped keeps nothing. After a sign-out outside Octant, a person sees one
failed turn; the failure also clears the account's reading, so the next send
checks the account first and is refused before anything starts. A session that
dies takes only itself: the account's reading stays, because every other session
on it and the next turn take their tools from it. Only a runtime that exits
before it initializes, with no other session running on the account, clears it.

Claude Code's result `total_cost_usd` is cumulative for the session, including
cost restored on resume (observed with 2.1.301). Before each prompt, the adapter
asks the runtime's existing `get_usage` control for the session total and
reports only the nonnegative increment on the final result. It consumes that
baseline once. It never subtracts only the previous successful turn: failed or
interrupted turns can also have spent money. Those turns keep their own reported
tokens and the usual estimate/unpriced treatment; their spend is not charged
again on resume.

A missing, invalid, or timed-out baseline, a falling total, or overlapping
prompts leaves provider cost absent. After a missing or timed-out control answer,
the query stops requesting snapshots so later prompts do not repeat the wait.
A new query tries again. The ordinary token-based estimate or
unknown-spend rules still apply; no cumulative total is presented as a turn's
cost. This control adds no credential-file access or confinement exception.

A Claude Plan turn may report an attempted `Write` or `Edit` before the runtime
returns its disabled-tool error (observed with Claude Code 2.1.301). The adapter
recognizes those two unoffered file tools only in Plan and records their failed
activity without treating their inputs as an applied file change. A success
result for either disabled tool, or a successful turn that omits the refusal,
fails closed, and so does a call to any other tool the session was not
offered. A changed tool correlation and a malformed or unknown message are
dropped, and the turn continues
([Reading what a runtime sends](provider-runtimes.md#reading-what-a-runtime-sends)). Recognition
grants no tool authority: the
launch tool list, permission hooks, OS confinement, and Keychain policy remain
as specified in [Security and authority](../architecture.md#security-and-authority).

Claude Code retries a model request it lost on its own, and says so before
each wait with an `api_retry` system message (SDK 0.3.211) carrying the retry
number, its limit and the wait in milliseconds. The adapter reads those three
counters, the HTTP status and the closed error code, and no message text, and
reports a `retrying` event, so text, folder and checkout threads show the same retry line as an endpoint retry
([Native harness: Endpoint failures](native-harness.md#native-harness)): the
runtime's first retry of ten is attempt 2 of 11. Attempts and the limit are
clamped to 16 and the wait to an hour, never dropped; a 429 status or a
`rate_limit` error reads as rate-limited, anything else as unavailable. The
line clears at the next text, reasoning or tool call, and a turn that fails
shows its own failure. A retry message whose counters are not whole numbers of
at least 1, or whose wait is not a non-negative number, is dropped and the
turn goes on ([Reading what a runtime sends](provider-runtimes.md#reading-what-a-runtime-sends)).

A model writing one very large tool call streams its input for minutes with
nothing a person can see (observed with a Canvas document on Opus). The stream
still moves: `input_json_delta` chunks arrive, and the API interleaves `ping`
keep-alives. The adapter turns both into the normalized `liveness` event, at
most one every five seconds per turn. The text, folder and checkout runners count it
as activity, so their idle timeout measures a session that stopped producing
anything rather than one that is still writing. Every other consumer ignores
it: it carries no content and reaches no transcript, journal, usage figure, or
turn event budget. A session that goes fully silent still times out, at the
stalled-turn limit: a setting in Settings › Orchestration › Stalled turns, 30 minutes by
default, from 5 minutes to 8 hours, which may be turned off. A provider tool
call the runtime reports as running pauses that clock, as an app-managed call
does, for at most **Time allowed for a running tool**: a second setting there, two
hours by default, from 5 minutes to 24 hours, which may be turned off
(maintainer decision, 2026-11-12). A turn that waits for the person's answer
to an approval or a question is not silent, in every thread: the
clock stands still until the request is settled, and then the whole limit
starts again. Force stop is unchanged (maintainer
request, 2026-11-12).

The limit is a host setting (`stalledTurnLimitMinutes`, `null` for Off),
journaled with the other shell settings and changed at a local window or a
device the host's own person paired, through `/api/shell/settings`, journaled
as the device (maintainer decisions, 2026-11-12 and 2026-11-13; built). An unproved device, and a restricted one, cannot change it.
Text, folder and checkout threads read it when a turn starts: a change applies from the
next turn, and a running turn keeps the limit it started with. Outside Strict,
reaching the limit does not cut the turn off: the host journals
`turn-stall-noticed` and the thread shows one quiet line with a **Stop**
button ([Thread view: Loop and stall notices](thread-view.md#loop-and-stall-notices)).
Under Strict, a turn cut off by the limit ends as it did under the fixed
limit. With the setting Off, only Stop and Force stop end a silent turn. The
tool-call pause limit (**Time allowed for a running tool**,
`providerToolCallPauseLimitMinutes`, `null` for Off) is stored, changed and
read the same way.

A provider tool call is running from its normalized `tool-start` until the
`tool-success` or `tool-failure` with the same `toolCallId`. Claude Code,
Codex, OpenCode, Pi and the ACP agents report these for their own tools.
Octant Harness and the direct model endpoints run no tools of their own:
their tools are app-managed calls, which already pause the clock. A tool the model's
provider runs on its own servers is reported as outside content, not as a
tool call, so the clock keeps running through it.

One call pauses the clock for no longer than the tool-call pause limit,
counted from its start. When that passes the clock runs again from that
moment, so a turn whose provider stays silent is cut off one stalled-turn
limit later; an event from the provider, the call's late finish included, is
activity as usual, and another call that started later still pauses for its
own time. With the pause Off a call pauses the clock until it finishes.
Rationale: a runtime that reports a start and never the finish would hold its
turn open until the person stops it. Two hours covers a long build or test
run, and Off keeps the unbounded pause for work that runs longer; Stop and
Force stop still end such a turn.

An app-managed tool call in text threads keeps its own deadline of five minutes,
apart from the stalled-turn limit; it does not follow the setting. The
deadline counts only the call's running time: it stands still while an
approval the call asks before it is dispatched waits for its person, and runs
on from where it stood once the person answers. An unanswered approval waits
in Needs you and never turns into a refusal by timing out; Stop still ends the
wait. For the same reason, while an MCP tool call in a scope (a scope
includes its thread) waits for its approval, none of that scope's MCP
sessions idle out: the turn's tool set was fixed at its start, so a connector
that idled out under the wait would refuse the turn's next call to it. Only
MCP tool approvals hold the scope; other asks, such as a Browser approval,
do not. When the scope's last waiting MCP approval ends (answered, refused,
cancelled or failed), its sessions idle on as usual. Disabling a connector in
Settings, an authentication change and an authority reconciliation still
close a session at once and refuse its calls; when the closed session is the
one that asked, its prompt is withdrawn from Needs you, the call is refused,
and its share of the hold ends with it. Folder and checkout threads have no per-call deadline; their app-managed calls pause
the stalled-turn limit instead.

## Loop detection and provider tool inputs

Text, folder and checkout threads track consecutive identical tool calls within a turn using
canonical sorted-key JSON comparison of the tool input (same tool name, same
normalized JSON input, no other tool call in between; pure policy in
`@octant/domain`).

- **Early warning on Octant's own tools.** On the 3rd identical consecutive
  call to one of Octant's own app-managed tools (`tool-request`), the tool
  still runs normally and its result adds one informational sentence noting
  that it has been called the same way three times. It is information, never a
  refusal, and has no setting.
- **Loop threshold (6 consecutive calls).** Outside Strict, at every level,
  Octant does not stop the turn: it journals `turn-loop-noticed` (tool name
  and count) once for that streak and the thread shows one quiet line with a
  **Stop** button. Under Strict, Octant stops the turn immediately, interrupts
  the provider session, journals `turn-loop-stopped`, and settles the turn so
  the thread accepts the next message straight away.
- **Which providers carry tool inputs on normalized runtime events:**
  - **Octant Harness and direct model endpoints** (OpenAI-compatible,
    Anthropic-compatible, Ollama, Amazon Bedrock, Azure Foundry): every tool
    call emits `tool-request` with `toolName` and full `inputJson`, so all
    calls are loop-checked and receive the 3rd-call early warning.
  - **Claude Code:** provider-native tools emit `tool-start` paired with
    `tool-call-content` (`part: "input"`). A `Bash` or `Monitor` start also
    carries the command's redacted first line as its display `argument`, and
    an `Edit`, `Write`, or `NotebookEdit` start the checkout-relative path; a
    start streamed before its input names it instead on one `tool-progress`
    once the whole input arrives
    ([Octant Shield](shield.md#octant-shield-1)). A read or a search says what
    it looks at (a checkout-relative path, a pattern, a query or a page,
    redacted to one line) in the text of its progress and its result, never as
    an `argument`, which Shield reads as a command; a path outside the
    Project's folders is not named. They are loop-checked except
    `Edit`, `Write`, and `NotebookEdit` (whose `tool-call-content` intentionally
    omits file contents and keeps only the path, marked `partial: true`, so
    each call resets the consecutive streak instead of falsely matching on path
    alone) and inputs truncated past `MAX_TOOL_CALL_CONTENT_EVENT_CHARACTERS`.
    Octant's app-managed tools bridged into Claude emit `tool-request` and are
    checked with the 3rd-call early warning.
  - **Codex, OpenCode, Pi, Oh-My-Pi, and ACP agents:** provider-native tools
    emit `tool-start` (at most a redacted one-line display `argument` on Codex)
    without JSON input on normalized runtime events, so their native tools are
    not loop-checked and completing one resets any consecutive streak. Octant's
    app-managed tools bridged into them emit `tool-request` with full
    `inputJson` and are checked with the 3rd-call early warning.

Codex sends nothing while the model streams a tool call's arguments: the
installed 0.163.0 app-server schema has no argument-delta notification, and
`item/started` arrives only after the arguments are complete. Once a tool runs,
the app-server reports progress, and the adapter turns `item/commandExecution/outputDelta`,
`item/mcpToolCall/progress`, and `item/fileChange/patchUpdated` into the same
throttled `liveness` event. It decodes only their thread, turn, and item
correlation, never the output, message, or patch. The legacy
`item/fileChange/outputDelta` is never emitted, and the `process/*`,
`command/exec/*`, and `model/safetyBuffering/updated` notifications are not tied
to a turn item, so they stay ignored. A single Codex tool call whose arguments
take longer than the idle timeout to write can therefore still end as timed out.

The launch environment sets no `CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC`
umbrella and names each channel it keeps off, as
[Architecture: security and authority](../architecture.md#security-and-authority)
lists them (maintainer decision, 2026-10-20: the blanket block was stricter
than Octant needs); a person's own `CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC=1`
in the host environment still passes through, and a host that exports a
truthy `DISABLE_TELEMETRY` or `DO_NOT_TRACK` keeps it as `DO_NOT_TRACK=1`, a
switch the Claude artifacts launch never removes (maintainer decision,
2026-10-28: the person's own opt-out always wins over the artifacts setting). The decision changes no
session's tool list. Measured with the Agent SDK (`query({ tools: ["Read",
"Artifact"] })`, reading the `system/init` message's `tools`) on Claude Code
2.1.211 (bundled) and 2.1.304 (on `PATH`), 2026-10-20, the runtime offers its
`Artifact` tool only when launched by Anthropic's own desktop app (it keys on
the launching entrypoint), so a query from Octant lists `["Read"]` with the
umbrella and without it alike. Reading the bundled 2.1.211 binary
(2026-10-27) found the opt-in that measurement did not set: an Agent SDK
launch lists `Artifact` once `CLAUDE_CODE_ARTIFACT` is set, and then only for
a claude.ai sign-in on a Pro, Max, Team, or Enterprise plan whose
organization allows it, on the first-party API, with nonessential traffic
allowed, and while claude.ai's own feature switch is on.

Which launch variables gate that feature switch was measured from the bundled
2.1.211 binary (2026-10-28) by evaluating its own gate functions, copied
verbatim from the binary, under each launch environment. The switch is read by
`et("tengu_cobalt_plinth")` through `rRc`, which returns the shipped default
(off) when `!Yee() && !$Fh()`. `Yee()` is `!DISABLE_GROWTHBOOK && !lY()`, and
`lY()` is true when the provider is not first-party, a gateway sign-in is in
use, or `wve()` is true; `wve()` is true when `kol()` reads
`CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC`, `DISABLE_TELEMETRY`, or a truthy
`DO_NOT_TRACK`. (`$Fh()`, a disk-cache path for telemetry-off launches, needs
`CLAUDE_CODE_GB_DISK_CACHE_WHEN_TELEMETRY_OFF`, which Octant never sets.) Of
Octant's guards only `DISABLE_TELEMETRY` is read on that path: removing any
other one from the full set leaves the service off, and removing
`DISABLE_TELEMETRY` alone turns it on. `DISABLE_ERROR_REPORTING` gates error
reports (`xe()`) and the issue explainer on its own, not the flag service, so
it stays set. `Yee()` also gates the runtime's usage telemetry (first-party
event logging, its metrics exporter, and Datadog batches), which is why the
one lifted guard turns telemetry on; the feedback survey keeps its own switch.
The umbrella keeps the service off and, through `V7c()`, the tool too.

So Octant lifts exactly `DISABLE_TELEMETRY` (`CLAUDE_ARTIFACT_LIFTED_GUARD`)
and sets `CLAUDE_CODE_ARTIFACT=1` and adds `Artifact` to the tool list, all
three only for a launch that offers the tool: a folder or checkout session outside
Plan, on a claude.ai sign-in, on an account whose person enabled
[Claude artifacts](model-endpoints.md#claude-artifacts), for a thread that
chose them, on a host that does not export the umbrella. Every other launch
of every account keeps the full guard set, and a host's umbrella is never
removed. The decision rests with the person, because that launch sends the
runtime's usage telemetry to Anthropic
([Architecture: security and authority](../architecture.md#security-and-authority)).
The launch environment is fixed when the runtime starts, and Octant starts
it once per turn (start or resume, then stop when the turn ends), reading
the account setting and the thread's choice at each start, so turning either
off reaches the next turn with every guard; nothing restarts a running turn,
and its next publish is refused at once. `CLAUDE_CODE_ARTIFACT` is an internal
switch of the runtime, not a documented interface: a runtime that ignores or
renames it leaves the tool out, and Octant admits `Artifact` only in a session
that offers it ([full built-in tool set](#full-built-in-tool-set)).

Under [Octant adds no restrictions of its own unless Strict is on](approvals.md#approval-policies)
(maintainer decision, 2026-11-16; built), the account switch
alone decides whether a folder or checkout launch offers `Artifact`; the thread's
Canvas or artifacts choice only points Octant's delivery instructions. The
tool keeps every action, so Claude Design's `/design` and `/slides` run as
in Claude Code: `quickstart`, publishing from a type with no local file,
`read`, `list` and updates. A publish naming a local file follows the
thread's file rules. Text threads and Plan launches offer the read-only actions and
refuse publishing. The telemetry guard follows the person's provider
telemetry switch outside Strict (built: with it off, the default, the launch
carries Octant's telemetry guards and lifts only `DISABLE_TELEMETRY`, as under
Strict, the host's own opt-out still kept as `DO_NOT_TRACK=1`; with it on, the
launch carries no telemetry guard of Octant's, the switch only opts the runtime
in with `CLAUDE_CODE_ARTIFACT`, and a host's own telemetry opt-out keeps the
tool off). Built too (`claudeOffersArtifacts` and
`claudeArtifactCallRefusal` with Strict off): the offer on the switch alone in every thread, every action in folder and checkout threads, a publish naming a local file asking
outside the session's folders below Full access as a `Write` would (the login
keychain folder always refused), and text threads and Plan holding only `read`, `list`
and `quickstart`. A publish from a type with no local file is judged at the
Project root and its approval says it sends a page Claude made. Under Strict
the thread's choice still decides and the tool publishes one Project file only.

**Bedrock and AWS profiles outside Strict.** Provider runtimes that support
Amazon Bedrock natively (including Claude Code with `CLAUDE_CODE_USE_BEDROCK=1`
and Codex's Bedrock providers) read the person's AWS profile, environment, and
own refresh settings exactly as in their own CLIs (maintainer decision,
2026-11-19). Octant never resolves, copies, or replaces AWS credentials for a
provider runtime. Outside Strict, the launch environment preserves the person's
AWS variables (`AWS_PROFILE`, `AWS_REGION`, `AWS_DEFAULT_REGION`,
`AWS_CONFIG_FILE`, `AWS_SHARED_CREDENTIALS_FILE`, `AWS_ROLE_ARN`,
`AWS_WEB_IDENTITY_TOKEN_FILE`, `AWS_CONTAINER_CREDENTIALS_*`,
`CLAUDE_CODE_USE_BEDROCK`, and the rest), confined Plan and text launches
narrow protected files to other providers' sign-ins and keep read access to
existing `~/.aws` and configured AWS config/credential/token files, and Claude
Code admits Bedrock account routing (`apiProvider: "bedrock"`) on both probe
and session start. Under Strict, each runtime keeps its fixed environment list,
protected-file wall, and first-party routing rule.

**Several Claude accounts.** Each Claude account is its own provider
instance with its own `CLAUDE_CONFIG_DIR` and secure-storage folder, its own
claude.ai sign-in and its own artifacts switch. A thread runs on one
account at a time, and its `Artifact` calls publish to, read from and list
that account's claude.ai gallery and design systems only; Octant never
lends one account's sign-in to another's session. The published page's
address and the account that published it are journaled on the call
(`ThreadPublishedPage.account`, the provider instance id), with the Claude
artifact type the call named (`artifactType`, read from the last segment of its
`type_url`; absent for a plain page). A `read` or `list` answer carries a page
address too and journals no page: the driver reads each Artifact call's action
at its `PreToolUse`, which every call passes. When
a thread later runs on a different account, it may still update a page an
earlier account published only where claude.ai gives the new account
access, and claude.ai's refusal reaches the model as the call's result.
An account with the switch off offers no `Artifact`, whatever another
account allows, and an API-key account never offers it.

Each Claude session owns its runtime process, so the connection implements
`forceStop`, reported as the `forceStop` capability: it sends `SIGKILL` to that
session's own process group, ends the session `interrupted`, and touches no other
session. Codex and OpenCode serve every thread from one process and report it
unsupported; their connections omit `forceStop` and a host fails closed.

The account reports `nativeArtifacts` per binding from the setting and the
probe's launch: supported in folder and checkout threads once enabled on a claude.ai
sign-in, otherwise unsupported with `unsupportedReason` (`turned-off`,
`no-publishing-account` for an API key, `host-traffic-disabled` for the
host's own umbrella or telemetry opt-out), and unsupported in text threads everywhere; the provider service reports a
change of the setting at once, without a probe. No probe can read claude.ai's
own plan checks without a turn, so a session whose runtime still leaves the
tool out delivers as a Canvas. The tool publishes a local `.html` or `.md`
file and answers with the page's claude.ai address; the decoder keeps that
address and title from the structured result (an `https` claude.ai address
only), the driver adds the snapshot it read when the person approved the
publish, the mapper attaches both to the call's `tool-success` as
`published`, and the call is reported as outside
content (`hosted-tool`), because claude.ai's answer reaches the model. In
the same way a `tool-success` may carry `forgeReferences`: the pull requests
and issues the call wrote to (created, merged, reviewed, commented on, edited,
closed or reopened) and the pull requests it read one at a time (`viewed`), at
most ten, which the adapter reads from the call's own
command or arguments and its result with the shared
`forgeReferencesFromToolCall` rules in `@octant/provider-sdk`. A write whose
identity the call does not pin down is left out, and a shell write
counts only when the call's exit status speaks for that command (it is in the
last `;`-separated list, joined by `&&` alone, with no earlier successful exit)
or `gh`'s own output says that very write happened. A read is `gh pr view`,
`diff`, `checks` or `checkout` of a pull request the command names, or a
GitHub tool whose name says it gets one and whose arguments give owner,
repository and number; a list, a status, a search and a read of an issue
record nothing. A read is not held to the exit-status rule, because it changes
nothing and most are piped (`gh pr view 12 --json title | jq`): the call
succeeding is enough, provided the read surely ran: it opens its list or
follows only pipes, or the call's last list joins its commands with `&&` and
`|` alone, so the call's success means each of them ran. A read after `||`,
or behind an `exit`, records nothing. A read's result names its pull request
only in gh's own field for it (the `url:` line, the address `--web` opens, or
a top-level `url` in `--json` output); an address it merely cites, in a body
or a comment, names nothing. When neither the command nor its result names the
repository (`--json` output and a diff name none), the read is recorded as a
`pull-request-number` reference, the number alone, which the host places in
the thread's own repository
([Workspace](workspace-presentation.md#sidebar)).
A failed call keeps one read and nothing else: a `gh pr checks` that opens the
call's last list when the call ended with status 8, which gh documents for
checks that are still pending, so an agent that looks at a pull request mid-run
still links it. Opening the list, it surely ran and read its pull request,
whether the 8 is its own or a later command's; in a failed `a && b`, `b` may
never have run. Its `tool-failure` carries that read as `forgeReferences`. A
GitHub reference records the host the call names: an address
`https://HOST/OWNER/REPO/pull/N` (or `/issues/N`) on any GitHub or GitHub
Enterprise host, `--repo HOST/OWNER/REPO` or `GH_REPO`, or `GH_HOST` with a
repository named without a host. A call that names no host (`gh pr create`,
`gh pr merge 12`, `--repo OWNER/REPO`) records none, because `gh` chose it: the
host reads such a reference as the thread's own repository when its owner and
name are that repository's, and github.com otherwise, which is how every
reference journaled before hosts were recorded reads. A reference with a host
matches only that host. A read of a bare number on another host (`GH_HOST`
with no repository, as in `GH_HOST=HOST gh pr view 12`) records nothing,
because nothing in it names a repository Octant can place. A write there
(`GH_HOST=HOST gh pr merge 12`) is recorded with that host once gh's output
names the repository it wrote. Accepted limit: a command that names `OWNER/REPO` without a host, run
where the same owner and name exist on github.com and on the Project's
Enterprise host, is read as the thread's own repository. The Claude runtime
reports a failed call without its exit status, so there that read records
nothing. The Claude
mapper keeps a shell, GitHub or Linear call's input until its result arrives
for this; the Codex mapper reads a finished command, its exit status and its
printed output, because its tool-server items arrive without arguments or
result. The
same probe showed that
`strictMcpConfig: true`, which a query sets while the account's tool servers
are off, keeps the account's claude.ai connectors (listed by 2.1.304 with
`settingSources: []` when the option is absent) out of the session; with the
tool servers on they start as the account's own servers. The decoder tolerates the narrower list
(the runtime may drop a requested tool, never add one the launch does not
allow), so a launch that lacks a requested tool still runs.

### GitLab merge request references

Only `glab mr create` (alias `new`) can link a GitLab merge request from a
shell command. Claude Code and Codex use the same provider SDK reader. A
successful create must identify the merge request by the HTTPS address
glab prints on its own line, `https://HOST/PATH/-/merge_requests/N`.
The `merge-request` reference carries `forge: "gitlab"`, action `created`,
the normalised host including a non-default port, the entire path including
nested groups and the number. It carries no title or state. A bare number,
`-R`, `GITLAB_REPO`, a read, another write or a connector call never
establishes the link. A repository override must agree with the address.

The reader skips ambiguous output, including two addresses for one create,
more addresses than creates, a script that also runs `glab api` or
another `glab mr` action such as `list`, and a number already named in
the command. The host requires a
[confirming GitLab read](pull-requests.md#local-actions) on the Project's
own host and path before linking, so another repository or a look-alike
host links nothing. The shell merge and journal rules apply independently
of the reference, including on runtimes without shell linking.

## Full built-in tool set

Decided under [the provider's own permission system decides](approvals.md#approval-policies)
(maintainer decision, 2026-11-15; built outside Strict): outside Plan and text threads
Octant offers Claude Code's full built-in tool preset with no Octant deny
list, and maps its levels onto Claude Code's own permission modes (Ask first
`default`, Accept edits `acceptEdits`, Auto `auto`, Full access
`bypassPermissions`, Plan `plan`). Claude Code's permission engine and the
person's Claude Code rules then decide each call; Octant no longer
second-guesses a call those rules allow, and an ask Claude Code raises
reaches the person as an Octant approval, decided and journaled on the
server. Plan stays read-only and a text thread has no shell. The withheld list and the
gate's own rules described in this section, and Octant's in-root edit waiver
at Accept edits, are Strict's, and Plan's and a text thread's at every setting. Outside
Strict the withheld list holds only what the person's own setup turned off
(`Agent` and `Workflow`, the web tools, `Skill`); the mode switches, the
wake-up tools and `Artifact` are offered and the gate refuses a mode switch or
a wake-up the host does not answer with a reason the model reads
(`CLAUDE_LEVEL_CHANGE_REFUSAL`, `CLAUDE_WAKEUP_UNAVAILABLE`). The hook leaves
every other call to Claude's engine and the person's rules, Octant keeping its
own ask only for a command leaving Claude's sandbox and a path outside the
session's folders; Octant sends Claude no sandbox settings, so Claude's own
sandbox runs as the person's settings configure it.

That hand-over needs the person's settings loaded. Their sandbox and their
`permissions.allow`, `ask` and `deny` rules live in the account's home
settings, which Claude Code reads only with the `user` setting source, and
that source cannot be read for those alone: it also brings the plugins,
agents and commands the person's own Octant switches keep out. So a launch
outside Strict whose setup reads no home settings (none of skills, hooks,
tool servers or the Project's code on; subagents and web tools alone read
none) keeps Octant's gate, as under Strict (`claudeOwnPermissions`, which
`claudeReadsPersonSettings` gates). The SDK port refuses a launch asking for
Claude's own permissions that would read no person's settings, so the rule
fails closed at both ends. Such a launch in folder or checkout threads outside Plan carries
no sandbox settings either (maintainer decision, 2026-11-21; built,
`claudeOctantConfiguresSandbox` on the shared
`providerHoldsLevelWithoutSandbox`, which the SDK port reads for the same
launch, so a launch that owes a sandbox and carries none is refused): as on Windows, Claude's own permission
mode and the gate hold the level, and the gate keeps every per-call rule (the
secret guard's protected paths, the folders the session holds, its own ask
for a command, a publish, a workflow start or a level change). Text threads, Plan, a
Full access thread that kept its sandbox, and a legacy chosen sandbox policy
keep Octant's configured sandbox; Strict keeps it as described above.

A folder or checkout session outside Plan launches with Claude Code's own tool
preset (`tools: { type: "preset", preset: "claude_code" }`) rather than a
fixed list, so it holds what Claude Code holds in its own app (maintainer
decision, 2026-11-14). `disallowedTools` withholds only what would break a
rule the server enforces, and the decoder refuses a runtime or a call that
names a withheld tool:

| Withheld                                                 | Why                                                                                                                                                                                                                          |
| -------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `EnterPlanMode`, `ExitPlanMode`                          | The thread's binding and level are the server's: both in a session whose host does not answer level changes (child runs), and `ExitPlanMode` outside Plan everywhere; Plan's read-only list holds `ExitPlanMode` (see below) |
| `Agent`, `WebSearch`, `WebFetch`, `Skill`                | Only while the person's own setup has that feature off                                                                                                                                                                       |
| `Workflow`                                               | Only while the person's own setup has subagents off: a workflow starts agents                                                                                                                                                |
| `ScheduleWakeup`, `CronCreate`, `CronList`, `CronDelete` | Only in a session the host keeps no wake-up schedule for (a single-use session); Octant answers them everywhere else (below)                                                                                                 |
| `Artifact`                                               | Unless the session offers Claude artifacts                                                                                                                                                                                   |

Plan and text threads hold an exact list instead, and a runtime that announces a tool
outside it is refused. Claude Code announces its subagent tool as `Task` while
every launch and call names it `Agent`, so the decoder reads the two as one tool
in all three checks: asked for, withheld and blocked by the person.

Octant's gate keeps its own rules for the tools it names: reads run unasked
inside the Project, `Edit`, `Write`, and `NotebookEdit` are file edits judged
against the Project's folders and the secret guard below Full access (a path outside those folders asks; see below), and `Bash`, `Monitor`, `TaskOutput`,
and `TaskStop` take the shell's approval rules; a `Monitor` command, like a
`Bash` one, is named in its prompt and marks the thread when it reaches a
server. Session-internal tools that read
no file, write nothing, and reach no network run unasked at every level, as
in Claude Code: the checklist (`TodoWrite`), the task tools (`TaskCreate`,
`TaskUpdate`, `TaskList`, `TaskGet`), which read and write only the
session's task list in the account's configuration directory, and
`ToolSearch`, which only loads deferred tool definitions (the bundled 2.1.211
runtime marks it read-only; maintainer decision, 2026-11-14). A name joins that list only on
such evidence. Every other built-in tool is judged at the Project root and
asks below Full access, which runs without asking, so a tool a later Claude
Code release adds works from that release and fails closed; a path it names
still meets the secret guard. The account's claude.ai service tools
(`RemoteTrigger`, `PushNotification`, `Projects`, `ClaudeDesign`) are such
tools: they use the person's own claude.ai account, a `Projects` upload's
`local_path` meets the secret guard and, wherever the gate confines file
tools (below Full access and at sandboxed Full access), is held to the
Project's folders as an Artifact publish is, and each answer marks the thread as
outside content (`hosted-tool`), as an Artifact publish does (maintainer
decision, 2026-11-14). Because a
native build may serve searches through its shell, `Grep` and `Glob` are
also listed in `allowedTools`; the `PreToolUse` hook still answers each call
first. Plan keeps its explicit list (`Read`, `Glob`, `Grep`, the checklist,
`ExitPlanMode`, the task tools, and `Bash` where its sandbox confines it). The task tools
write nothing in the workspace, and Plan already refuses an account directory
that overlaps the checkout. A text thread keeps the earlier explicit list at every
level and holds no part of the preset: its filesystem and shell stay
withheld, so it gains nothing from tools Octant has not named.

Claude Code's default replaces the checklist with the task tools, and Octant
leaves that default alone: `CLAUDE_CODE_ENABLE_TASKS` is not set (maintainer
decision, 2026-11-14). The task panel keeps reading whole lists. The driver
keeps each session's list across its turns and applies each task tool call
when its result arrives, because the runtime assigns a task's id and returns
it only in the structured result (`tool_use_result`): `TaskCreate` adds the
task it names, `TaskUpdate` applies a successful update (a `deleted` status
removes the task), `TaskGet` refreshes a task the list holds, and `TaskList`
replaces the list. After each change the mapper restates the whole list as
`task-progress` events and a closing `task-list`, the shape a `TodoWrite`
call produces, so the panel, the journal, and replay are unchanged. The panel
names a running task in Claude's `activeForm` wording only while the turn
runs (maintainer request, 2026-11-17). A failed
call, a result without its structured output, or an update to a task the
session never saw changes nothing; no id is ever guessed. The list itself
lives outside the transcript, in `<config>/tasks/<session id>/<id>.json`
(each file a task with `id`, `subject`, `description`, `status`, `blocks`,
and `blockedBy`), so a session that opens or resumes reads that folder and
its first turn opens with the whole stored list. The files are untrusted:
only that session's folder is read, symlinks are refused and task files are
opened without following one, a list holds at most 256 tasks of at most
64 KiB each and 1 MiB in all, and every task must match Claude's schema.
Anything else refuses the whole list with a logged reason, and the panel
starts empty until the next task tool call. A task Claude marks `_internal`
is left out, as `TaskList` leaves it out. Where the runtime still offers
`TodoWrite`, it maps as before, and threads journaled from it replay as
they did.

## Native plan capture

A Plan session runs in Claude Code's own `plan` permission mode, which ends a
plan by calling `ExitPlanMode`. Claude Code 2.1.358 tells the model to write
the plan to a file in the account's `plans/` folder first, and refuses a plan
in the call itself. Plan writes nothing, that file included: no tool that
writes is offered, and the launch may still write only its own session in the
account folder. The plan is therefore the call's text where a version sends
it, and otherwise what Claude wrote to the person since its last tool step.
Nothing, or a reply of one line, names no steps: that call is refused, once a
turn, with a message asking Claude to write the whole plan as its reply and
call again. A second one goes to the person with a card that says no plan was
written down.
Plan holds that tool and
nothing that changes mode: `EnterPlanMode` stays withheld, and so does
`ExitPlanMode` outside Plan (maintainer decision, 2026-11-14). When the call's
transcript block arrives, its `plan` becomes the reply's own paragraph under a
**Proposed plan** heading, with no tool row. The `PreToolUse` hook then
refuses the call with "The plan was captured and shown to the person; wait
for the person", and `canUseTool` refuses it too, since no grant was
recorded. Claude Code's own answer to an approved `ExitPlanMode` switches the
session to a mode that edits; refused, the session stays in `plan` and the
turn ends. The person accepts the plan by moving the thread out of Plan, so
Plan stays read-only throughout. Tool-capable providers with Plan access can also
propose a structured `ThreadPlan` via Octant's Plan-only `octant_propose_plan`
tool or a normalized `exit-plan` approval carrying `structuredPlan`, surfacing
the **Approve plan** card with **Keep planning**, **Request changes**, and
**Approve plan** actions (server-enforced: leaving Plan and approving the exact
`ThreadPlan` revision happen only on the person's explicit approval).

`EnterWorktree`, `ExitWorktree`, and `REPL` left the withheld list
(maintainer decision, 2026-11-14) and take the rule for a tool the gate has
no rule of its own for, which is the shell's: Guarded asks, Reviewed's
reviewer decides, Full access runs without asking. Plan withholds all three.

- `REPL` runs code in Claude's own process, outside the command sandbox and
  the secret guard. Its start carries a journaled `tool-progress` note that
  marks the call unsandboxed.
- A worktree switch moves the session's working directory. Without `path`,
  Claude Code 2.1.211 creates the worktree under `.claude/worktrees/` of the
  repository that holds the working directory. The gate accepts a call from
  that directory when it lies inside the Project's folders, or inside a
  worktree outside them that the session was let into: once a switch into a
  worktree outside the Project's folders is allowed (the person or the
  reviewer below Full access, unasked at Full access), the session holds it,
  and calls there meet the same rules as the Project's, the secret guard
  included. A worktree a configured hook creates elsewhere is not known
  before the call, so calls from it are refused. The command sandbox's
  folders are fixed at launch, so below Full access a command cannot write in
  an outside worktree.
- The thread stays bound to its checkout. Octant's file views, diffs, and
  change review stay on the original checkout: the switch's start carries a
  journaled `tool-progress` notice that says so. A worktree inside the Project
  shows its files under the worktree's folder there; an edit in a worktree
  outside it is journaled as its tool step with no file change or diff.

At Full access the file gate allows any path, outside the Project's folders
and the secret guard's list included, as Claude Code does on its own
(maintainer decision, 2026-11-14); an edit outside the checkout is journaled
as its tool step with no file change or diff. Below it, a file tool call
(`Read`, `Edit`, `Write`, `NotebookEdit`, `Glob`, `Grep`, or any tool that
names a path) whose target is outside the Project's folders asks through the
gate at Guarded and Accept edits and goes to the reviewer at Reviewed, as
Claude Code asks on its own (maintainer decision, 2026-11-14): a read there
never runs unasked and Accept edits never waives an edit there, and an
approved edit there is journaled as its tool step with no file change. Every
secret-path refusal stays below Full access, so a protected file outside the
Project is refused, not asked. Plan refuses an outside path, since Plan cannot
approve anything; a Full access thread that kept its sandbox keeps the
Project's folders; and an Artifact publish stays held to the Project. A shell
command's folder is still checked against the Project's folders, and the
command sandbox keeps its own folders, so below Full access a sandboxed shell
command cannot reach an outside folder. Redaction of logs, the journal, and
exports applies at every level.

Outside Strict, when Claude loads the person's settings, Octant passes no
command-sandbox settings and Claude follows the person's native configuration.
When those setting sources are all off, the configured sandbox and gate remain
as the fallback described above. Disabled account hooks and memory stay off.
Legacy sessions retain their previous behavior until explicitly migrated.
Strict configures Claude's native command sandbox, since macOS cannot nest
Seatbelt: Project and granted folders, recorded Network limits and
`autoAllowBashIfSandboxed: false`. Plan retains Octant's read-only wall.

Strict binds a standalone trusted native CLI outside writable roots to an
owned lifetime scope. Native startup hooks, MCP servers and Project startup
code run outside the command sandbox and are withheld under Strict. The
runtime can still read enabled skills with hooks disabled and strict MCP
configuration. Native web tools are withheld when tool networking is filtered;
Octant's brokered tools retain their own checks. In-process REPL/Workflow scripts, native worktree startup and unreviewed native
execution tools are also withheld; Strict uses an explicit supported tool list.
These are withheld features,
not claims of OS confinement for the parent CLI. The effective-policy panel
reports this boundary. Ordinary Strict-off native features remain available.

A Strict command-read folder overlapping a required protected-file rule is
refused before opening the native query, including a protected name not yet
created. The native route does not claim that a file-tool hook confines shell
commands, and leaves the rule selected for a supported backend.

Strict's native read rules re-allow public system toolchains, loader and
resolver files beneath the root read deny; the effective-policy details list
the exact paths. This grants no home/account folder and no system write.
On Linux the private lifetime root materializes top-level directory aliases
so merged-`/usr` symlinks do not break Claude's native read-deny mounts. Each
selected folder is mounted from its admitted object using the trusted pinned
launcher. This wrapper owns lifetime and folder bindings; the native command
sandbox enforces command effects, and an approved escape still leaves it.
A real bundled runtime test requires an allowed Project write to succeed and
the same outside write to fail, with both writes succeeding in its control.

Each native command escape under Strict, including Full access and Auto,
requires a new **human** answer. Its approval discloses personal-file and
host-service access outside the command sandbox and journals the one-command
exception. No reviewer or remembered answer can authorize it, for a helper as
for a thread. A real bundled
CLI test with an offline model forces two identical escape asks, denies one,
permits the other, and checks exactly one command ran; a matching control
proves bypass mode would otherwise run both. Missing required native sandbox
prerequisites fail before inference or tool execution. Credentialed model and
signed-package acceptance remain separate checks.

Below Full access Claude's command sandbox lets a command out the way Claude
Code does on its own (maintainer decision, 2026-11-14): the launch sets
`sandbox.allowUnsandboxedCommands: true` (the bundled SDK 0.3.211 and Claude
Code 2.1.211 name it so; when false the runtime ignores the flag), and a
`Bash` call with `dangerouslyDisableSandbox: true` runs outside it. Every
such command asks through the gate at Guarded and Accept edits and goes to
the reviewer at Reviewed, who sees the flag among the judged fields; a
remembered answer never covers one, so each asks again. Its start is
journaled with an "Unsandboxed" notice. Plan refuses it, since Plan's
commands never leave its sandbox: the flag is set only at Guarded, Accept
edits and Reviewed, a Plan launch carries no Claude sandbox at all (its
commands run inside Octant's own profile, where no flag reaches), and the
SDK port refuses a Plan or Full access launch whose sandbox would let a
command out, so the hook's refusal is not the only guard. Ordinary commands stay sandboxed, the
secret-path refusals still apply to the file tools, and at Full access
nothing changes: no command is sandboxed there, and a thread that kept its
sandbox at Full access keeps `allowUnsandboxedCommands: false`.

Below Full access outside Plan, a call the gate would ask about and that
passed every Octant refusal (the secret guard and folders the session does
not hold) is answered with no decision, so Claude Code's own
permission rules run first: the person's `permissions.allow`, `ask`, and
`deny` decide it, and only a call they leave to ask reaches `canUseTool`,
where Octant raises its approval or Reviewed's reviewer decides (maintainer
decision, 2026-11-14). In a Project the person trusted for Claude Code, the
allow rules committed in its `.claude/settings.json` count as the person's own
rules, as they do in Claude Code once its folder trust is accepted: trusting
the Project is the person adopting them. An untrusted Project's settings
never load, so its rules allow nothing. A question (`AskUserQuestion`), an Artifact publish,
and a wake-up keep Octant's own ask, because each needs an answer only Octant
gives, and so does a `Workflow` start, whose script runs as JavaScript in the
runtime process outside the command sandbox. So do a file tool naming a path outside the folders the session holds,
which asks as Claude Code does on its own and goes to Reviewed's reviewer, and
a switch into a worktree outside them, which the session holds only once
`canUseTool` sees the switch allowed. Plan keeps Octant's ask for everything. A call the person's rules
allow never meets `canUseTool`, so its grant is released when its result
arrives. Rationale: the bundled runtime skips its allow-rule check when a
hook forces "ask", so a call the person had allowed in their own settings
used to become an Octant approval anyway. The command sandbox keeps
`autoAllowBashIfSandboxed: false`, unlike Claude Code's default: running a
sandboxed command unasked would end Guarded's approval for each command and
Reviewed's review of it, which are built features; a person who wants a
command to run unasked writes an allow rule for it. Below Full access the
sandbox sets `allowUnsandboxedCommands: true`, so a command the sandbox
stopped (a push that needs `~/.ssh`, a `gh` call that needs its config) may
be retried outside it with `dangerouslyDisableSandbox`; the gate always
answers that retry with Octant's own ask, never the person's rules, and its
approval reads "Bash outside the sandbox". Full access with its sandbox keeps
the retry off. Each sandboxed launch carries the `user.name` and
`user.email` git resolves in the checkout (`git config --includes --get`, so
every scope and any `include` or `includeIf` file counts) as `GIT_AUTHOR_*`
and `GIT_COMMITTER_*`, since the sandbox cannot read `~/.gitconfig` ([Architecture: Git and pull requests](pull-requests.md#git-and-pull-requests)).

A call's working directory follows the session, as it does in Claude Code:
after `cd apps/web` the hook names that folder, and the gate accepts any
working directory inside the folders the session holds (the Project root,
its extra folders, everything beneath them, and a worktree the session
was let into), judging a shell command or a search with no folder of its own there.
Outside Strict, in folder and checkout threads, Claude may also work in a directory outside
them, as it does on its own (maintainer decision, 2026-11-25, replacing the
2026-11-14 refusal). At Full access the call runs, as any path does there.
Below Full access a call from such a directory asks through the
outside-path ask, whatever the tool. The directory becomes one the session
holds only when the person keeps the allow; an allow that covers one call (a
one-call answer, a helper's included, or an automatic reviewer's) leaves the
next call from it asking, so no call nobody reviewed runs there unasked. The
card names the directory (in folder threads by its own name, since no path is shown there),
says that allowing once covers this call only, and what allowing for the
session adds only where it offers that. Plan, text threads, Strict and a Full access thread that keeps its
sandbox still refuse it, and a shell call whose own `cwd` input names an
outside folder is refused at every level. Rationale: the port used to refuse
every hook whose working directory was not the Project root, so one `cd` into
a subfolder refused every later call of the turn, and a `cd` out of the
Project then refused every call for the rest of the session.

An approval the person keeps for the session goes back to Claude Code as its
own session rule (maintainer decision, 2026-11-25; built). Outside Strict, in
folder and checkout threads outside Plan, the answer carries the allow rules Claude Code
suggested for the call, each rewritten to session scope, so Claude stops
asking for that kind of call as it does on its own and no settings file of
the person's is written. A suggested mode switch, added directory or deny
rule is dropped. A one-call answer, a reviewer's answer, a helper's reviewer
answer, Plan, and the asks Octant keeps per call (a command leaving the
sandbox, an outside path, a publish, a worktree switch, a wake-up) carry no
rule. Strict answers with a bare allow, as before.

Where Octant reads a `CLAUDE.md` itself (a Project the runtime may not read
because it is not trusted), it expands the file's `@path` imports as Claude
Code does (maintainer decision, 2026-11-14): a relative import resolves from
the importing file's folder and `@~/` from the home folder, an import in a
code span or fenced block stays text, a file is loaded once so a cycle ends,
and imports stop five hops from the first file, past 32 files, or past
256 KiB, the cut said as truncated. Only a file inside the Project's folders
or the account's config folders is read, judged at the path it resolves to,
so a symbolic link out of them is refused. The instruction-file reader above
expands every file it reads this way, each import meeting the same size,
text and secret-guard checks as the file that names it before it is opened.

A turn has no tool-call cap. The gate remembers at most 256 tool-use ids and
forgets the oldest settled ones past that; ids still pending or holding a
grant are never forgotten. At most four approvals are put to the person at
once, one question set at a time, and sixteen pre-tool grants are held; a
call past any of these waits in line for a free slot instead of failing the
turn (maintainer decision, 2026-11-14), and a call still waiting when the
session ends is refused with the rest. A grant frees when its call reaches
`canUseTool`, its result arrives, or it expires. The line is bounded by the
256 remembered ids. A repeat of a forgotten id passes the whole gate again.
Rationale: the earlier caps of 64 calls a turn and 256 a session failed long
turns that Claude Code runs to the end in its own app, and failing at the
fifth approval or the seventeenth waiting call let parallel subagents end a
turn.

### Image input

Claude reports `nativeAttachments` as `supported` when its catalog has a model
that takes images, which every Claude model does (maintainer decision,
2026-11-14: it was `unsupported`). A turn's image attachments go to the
runtime beside the message text as base64 `image` content blocks in the
streamed user message; JPEG, PNG, GIF and WebP are the types the Messages API
takes, and a turn with any other image type is refused before it is sent.
Folder, checkout and text threads admit attachments by this capability as they do for
Codex and OpenCode.

### Background commands and runtime-started turns

`Bash` with `run_in_background` and `Monitor` command watches run outside
Plan (maintainer decision, 2026-11-14: Octant adds capabilities to a
provider and never takes its core features away). Claude Code reports each
as a `local_bash` task: the decoder reads its `task_started`,
`task_updated`, `task_progress`, and `task_notification` frames (a
`skip_transcript` hint included) and the mapper shows each as a
`task-progress` row, as it does a subagent's. When such a task ends, or a
watch prints a line, the runtime wakes the model and starts a turn by itself.

In folder and checkout threads the session outlives its turn (maintainer decision,
2026-11-14; folder threads, a maintainer request on 2026-11-15, under the shared
capability set). The turn completes when the model's reply is done; the
background tasks keep running and show as live tasks above the thread's
composer, with Stop. The host keeps the session (`OutlivingSessions`, one
keeper for checkout threads and one for folder threads) and starts every folder and checkout session with `outlivesTurn`, which tells the driver not to hold the
turn. When the runtime then starts a turn by itself while the thread is
idle, the driver holds that turn's events, and every one of its tool calls
waits unanswered (Full access's unasked allow included, and refused if the
session stops first), until the host opens a runtime-started turn for the
thread: an ordinary turn of the thread's binding started as the host at the
thread's own level, whose recorded prompt says why it exists and is never
sent. That turn reattaches to the kept session with `attachRuntimeTurn`
instead of sending, reads the held events from their `runtime-turn-started`
event (`trigger: "background-task"`), and is journaled and replayed like any
other turn: in checkout threads the frame keeps the runtime as its origin; in folder threads the
turn is journaled as the system's with the host's fixed prompt, carries no
sibling thread's messages, and is refused unless it takes up the session the
thread's last turn left. A folder session is kept per provider session, folder
and extra folders, and the folder request runtime answers a kept session's
approvals and Shield reviews for whichever turn holds it when the call
arrives. A turn the runtime finishes before the host attaches still waits,
its events held, and is read whole on attach; a second turn the runtime
starts before the first was attached stops the session, because one attach
reads one turn. A person's send is refused while such a turn waits to be
opened, and a turn needing a session started differently (another level,
model, or tool set) stops the kept one, and its tasks, first. The runtime's own
turn takes the session up even where its tool list is another (no person wrote
it, so it is not offered what only a person's turn is), and a call to a tool it
is not offered is refused. Between turns the runtime's
own task frames are not shown in any turn; a task's end only changes the
live tasks.

A session that ends by itself while a turn holds it stays open until that turn
has read how it ended, ten seconds at most: closed at once, it took the reason
with it. The kept session is always stopped, never orphaned: when its last task has
ended and no turn runs (after up to 5 seconds for the turn the runtime
starts for that task's end, which reaches the host first), when the person
stops the thread (Stop on the live tasks, or in checkout threads a Stop with no turn
running), when the person changes the thread so it would start a session on
other terms (its level or how asks are answered, its provider or model, its
checkout or folder, or for folder threads its Project binding, working folder or
working directory) or archives, moves, marks Done, or deletes it, or when the
thread's Project is relinked, archived, or loses an extra folder or the
thread's working folder, read from the journal (a Project change touches no
thread, so every kept session of that Project is judged again against the
Project as the append committed it; a folder thread reads the thread from the committed
change itself, since its thread projection is applied only after the journal
tells its listeners and reading it there missed a level just lowered), so a
session never goes on acting at the level it launched with or reaching a
folder its Project no longer grants,
after the background work limit with no turn in the thread (a host setting:
2 hours by default, Off for no bound), when the host cannot open the
runtime's turn (the thread was archived, or stayed busy for 20 tries), when
the turn the host opened has not taken the session up within 60 seconds,
when a turn ends without settling its session, before a requested compaction
resumes the same native session on a connection of its own (so two processes
never write one history, and the next turn resumes what the compaction left),
and at shutdown. A session is held to the Project as it stood when its turn
took its folders, read in the same step, so a folder removed while the turn
starts makes the session's terms differ and it is not kept. A session being
stopped stays in the way until its runtime and tasks are gone: the thread's
next turn waits for it rather than resume the same history on a new
connection, and a second Stop answers once it has stopped; shutdown waits for
it too. A turn the person sends on a kept session carries the lifecycle of the
background tasks the earlier turns started, as a runtime-started turn does,
so a task's progress and end still name the row its start opened; the turn's
own call and checklist state starts afresh, and approvals, questions and the
task list live on the session. A runtime-started turn sends nothing, so it acknowledges nothing as
sent: it carries no fork merged back into the thread and journals no delivery
for one (the merge goes with the person's next turn), it leaves the
held-context record as the session's last sent turn left it, so no standing
block it would have carried counts as held, and it counts no context copy of
its own. It opens only on the session the thread's last turn left, as it
stands: a thread with no turn of its own yet, or one whose next turn would
need a provider switch, a rewind or a fork handoff, refuses it before
anything is journaled. A
runtime-started turn holds at most 1,024 events before it is opened; the
event past that stops the session at once and the host's attach is
refused. Rationale: settling the person's
turn keeps a dev server from holding it open forever, and opening the
runtime's turn through the thread's ordinary admission reuses the gate, the
journal, the stop and replay unchanged rather than adding a turn kind.

A restart ends a kept session's tasks with the host, so the thread's next
turn hears which ones (maintainer decisions, 2026-12-07). The host keeps each
folder and checkout thread's live tasks in a host-local table
(`thread_background_task_store`), not the journal: at most 16 per thread,
each with its id, start time, and a label that is the runtime's description
as one line, with the host's secrets redacted and each run of control, format,
line-separator and paragraph-separator characters replaced by a space, cut to
160 characters. Every
change to a thread's live tasks rewrites its row, and a thread with none left
(a task ended, a Stop, the idle limit, a changed thread) loses it. While the
host shuts down the rows stay as they are, so a quit and a crash read the
same; at start-up every row is marked cut off. The thread's next admitted folder or checkout turn carries one `turn-instructions` block, written by the host, and
the row is then removed; a refused admission keeps it, and a runtime-started
turn leaves it for the next turn that sends context. While a cut-off note
waits, the thread's new live tasks are not recorded, so the note keeps naming
what the restart cut off. A table that cannot be read costs the turn its
note, and a row that cannot be cleared repeats the note on the thread's next
turn; neither fails the turn. The text is fixed:
"Octant restarted. These background tasks were running when it stopped and
may no longer be running: "<label>", … This is a report, not a request: start
one again only if still needed." It names at most eight labels, quoted as
data, then "and N more"; a task with no description is "an unnamed task". A
runtime process may outlive a `kill -9` of the host, which is why the note
says the tasks may no longer be running rather than that they stopped. The
note starts no turn and no task, and refuses nothing: its bounds only keep it
small. Only the host reads or writes the table, at every level and Strict
value; it is excluded from an import and goes with a purged thread. Text threads and
child runs keep no session past a turn and carry no note. Rationale: a
journal event on every task change would add history nothing replays, and a
lost row only loses the note. The note counts as delivered once the turn is
admitted, so a turn admitted but never sent loses it; that was chosen so a
turn that is admitted and then retried does not deliver the note twice.

Other callers (a child run, a single-use session) still keep the earlier
lifecycle: a session lasts one person's turn, so the driver holds that turn
open instead of letting such a turn start after the runner has stopped the
session. When the runtime's result arrives while a background task the turn
started still runs, or before the runtime says it is idle, the completion is
held. Each turn the runtime then starts is folded into the person's turn,
opened by a `runtime-turn-started` event (`trigger: "background-task"`); its
tool calls pass the same gate at the same level, and its result replaces the
held completion. Its tokens and cost are added to what the person's turn used
before it, so each usage report still covers the whole turn; its cost is
measured from the session total at the result before it. A state the runtime
reports before it initializes is kept, so it still counts as reporting. The completion goes out once no background task runs and
the runtime has gone idle (`session_state_changed`, which the port asks for
with `CLAUDE_CODE_EMIT_SESSION_STATE_EVENTS`; a runtime that never reports
its state is taken as idle after each result, and only a task's end makes it
wait again). A checkout thread journals the event as the operation's
`runtime-turn-started` frame, and the transcript's summary line says the
turn continued after background work. Text threads and child runs intentionally fold
the runtime's text, tool steps, and task rows into the person's turn without a
separate background-task origin marker (maintainer decision, 2026-12-11).

The hold is bounded. The stalled-turn limit counts its silence as it counts
any other; the person's stop ends it, and on an idle runtime the driver
reports the turn interrupted and stops the session, which ends every
background task in it. Below Full access, past the person's count of turns
the runtime may start by itself (Settings › Limits › Tool steps, **Extra turns
an agent may start by itself**, `runtimeTurnsPerTurn`, 1 to 4,096, default 256;
a fixed 16 until the maintainer decision of 2026-11-14), the person's turn
completes and the session is stopped; at Full access there is no such count.
A held turn takes messages (maintainer decision, 2026-11-14): a message the
person sends while a turn is held and idle, through the driver's `send` or
`steer`, is delivered into it, the runtime answers it in a turn folded in as
`runtime-turn-started` with `trigger: "person-message"` (never counted), and
the held completion waits for that answer. A message sent while a turn the
runtime started is already open is tracked as a mid-turn steer when the runtime
reports `session-state`: if it folds into the open turn and the runtime goes
`idle`, the steer flag clears so later background wakes remain labelled and
counted as `background-task`; if it starts a follow-on turn before `idle` (or
matches `UserPromptSubmit`), that follow-on turn opens as `person-message` and
is not counted. Without `session-state`, a message sent into an open runtime
turn marks nothing. A steered message goes in as text, the turn's context
inline as on a runtime without the prompt hook; one that carries images is
refused with a reason (send them once the turn ends) rather than sent without
them. On an active turn whose runtime reports `session-state`
(`pendingTurns > 0`, not compacting, no unattached idle runtime turn, and no
result currently awaiting its post-turn context-usage check), `steer` delivers
the message live into the running Claude Code session while preserving its
offered app-managed tools and active-turn cost accounting, holds completion on
the active result until `session-state: idle` (or until a follow-on turn
confirmed by `UserPromptSubmit` finishes, even if a stale `idle` arrives first)
so a steer that lands after the last tool boundary runs cleanly as a folded
`person-message` runtime turn rather than closing the session, and returns
`steered` (maintainer request, 2026-12-09). `steer` answers `unsupported` when
no turn is active or held, while compacting, while a result is settling its
post-turn context-usage check, or when the runtime does not report
`session-state`, and the thread's message queue keeps the message for the next
turn when `steer` is not accepted. A `Monitor` call that asks for a WebSocket (opened by the
runtime process, outside the command sandbox and its network rules) or a
watch for the whole session is refused before the gate. Plan keeps its
read-only commands in the foreground: `run_in_background` is refused there.

### Runtime scratch

A Claude thread's runtime scratch survives a reboot or a host restart
(maintainer request, 2026-12-13). Claude Code keeps its scratchpad and the
output files of background commands in a `claude-<uid>` tree beneath
`CLAUDE_CODE_TMPDIR`, which defaults to `/tmp`. macOS empties `/private/tmp`
at every boot, and many Linux systems keep `/tmp` in memory, so a resumed
thread lost files its transcript still named (observed 2026-12-13).

A local launch of a thread's turn (text, folder and checkout threads, routines and coordinator
threads) sets `CLAUDE_CODE_TMPDIR` to the thread's folder
`<data directory>/runtime-scratch/<thread id>`. A helper agent uses its parent
thread's folder, and the runtime's own subagents share their process's folder.
Every account uses the same folder, because the folder belongs to the thread
and not to `CLAUDE_CONFIG_DIR`. `TMPDIR`, the temporary root of the commands
the agent runs, is unchanged. The host makes and checks the folder as the turn
starts ([host lifecycle](host-lifecycle.md#host-owned-folders-outside-the-data-directory))
and removes it as [the data lifecycle](thread-data.md#data-lifecycle) says.

A launch the host wraps itself keeps its own temporary folder instead, which is
the only one its profile grants ([confinement](provider-confinement.md#sandbox-and-confinement-matrix)):
a Plan launch, and a launch of a thread that holds an earlier chosen sandbox
policy with Strict off. A thread marked Leave no trace gets a private folder in
the launch's temporary root, removed when the runtime exits. These keep the
runtime's default: a server Project's thread (the folder cannot live on the
server), Windows (the private-folder checks have no Windows form yet),
single-use sessions (nothing resumes them) and readiness checks. A folder that
cannot be made or fails its checks leaves the launch on the default with a
logged diagnostic. Nothing is refused, because durability protects no hard
line. The host makes the folder for every local turn, whatever its provider,
and hands it to drivers as `ProviderAcquireInput.runtimeScratch`
(`{ kind: "thread", folder }` or `{ kind: "launch" }`). Other runtimes ignore
it, so their threads' folders stay empty. A kept folder or checkout session starts
anew when the value changes.

Octant adds no sandbox grant for the folder. Observed on macOS with Claude
Code 2.1.346 (2026-12-14): with the sandbox on, background-command output is
written under the moved folder, and the commands' `TMPDIR` is what it was with
the variable unset. The path is longer than a Unix socket allows, so the
runtime says it keeps its `/tmp/claude-<uid>` fallback for the `TMPDIR` of
sandboxed commands. A sandboxed command writing into the scratchpad under the
moved folder has not been checked live.

### Subagents sent to the background or messaged

A running Claude subagent's child run row offers Background and a message
beside Stop, at every Strict setting (maintainer request, 2026-11-16; built).
Background calls the SDK's `backgroundTasks(toolUseId)` with the id of the one
`Agent` call that started it, never without one (which would background every
foreground task); the call returns at once and the parent's turn goes on while
the subagent keeps running as a background task. A message is queued on the
session by the runtime's task id and delivered once, framed as the person's,
as the `additionalContext` of that subagent's next `PreToolUse` hook, matched by
the hook's `agent_id`; a subagent that makes no further tool call before it
finishes never reads it, and the row says so when the message is sent. Both
reach only the running turn's own session, under Stop's authority
([Architecture: provider-started subagents](agent-runs.md#delegation-and-managed-child-runs)).

### Workflows

`Workflow` runs outside Plan in a session whose person's setup has subagents
on (maintainer decision, 2026-11-14). The call returns at once and the
workflow runs in the runtime as a `local_workflow` background task, so the
held turn above holds the person's turn until it ends, and the runtime's turn
for its result is folded in the same way. The decoder reads its
`task_started` (`workflow_name`; the script in `prompt` is never kept) and
the `workflow_progress` list each `task_progress` restates, reading only each
`workflow_agent` entry's index, label, state (`start`, `progress`, `done`,
`error`), and last tool. The mapper shows the workflow as a child run whose
id is its `Workflow` call's, and each agent as a child of it
(`parentChildAgentId`), through the same child-run display a subagent
`Agent` starts; only an agent whose state or last tool moved is shown again.
Each agent's own tool calls reach the gate as a subagent's do (the runtime's
permission callback names the agent), at the thread's level. Starting a
workflow asks below Full access, unlike `Agent`: its script runs as
JavaScript in the runtime process (a Node `vm` context, Claude Code 2.1.211),
so the person sees the script before it runs. A `remote` workflow, which a
cloud session would run on a clone of the Project, is refused before the
gate, and a `remote_agent` task frame is dropped while the turn continues.
Rationale: a
workflow is a batch of subagents, so the subagent switch, display, and gate
cover it unchanged, and the held turn covers its background lifetime.

### Fork and rewind

A checkout fork or rewind continues a copy of Claude's own session rather than a
text handoff where it can (maintainer principle, 2026-11-14). Each completed
turn reports the transcript id of its last assistant message (the
`SDKAssistantMessage.uuid` the Agent SDK documents for `resumeSessionAt`),
which the host journals as the turn's native anchor. The driver's
`forkSession` calls the SDK's own `forkSession(sessionId, { dir,
upToMessageId })` under the account's directory, which copies the
transcript through that message with fresh ids and leaves the source alone,
records the copy's resume identity for the new Octant session, and returns
its cursor; the turn then resumes it as any session. Claude keeps a session
under its folder and resume looks there, so a copy is made only for the
source's own folder, mode and sign-in: a fork onto its own worktree, a turn
with no anchor, or a failed copy goes back with the text handoff
([Architecture: native session anchors](provider-sessions.md#native-session-anchors)).
`rewindFiles` is not used; files go back through Octant's checkpoints.

### Plan mode as level changes

Claude Code's own plan-then-approve works in checkout threads (maintainer decision,
2026-11-14) and in folder threads (maintainer decision, 2026-11-16). The thread's
level stays the server's: the runtime never switches its own permission
mode. A folder or checkout session starts with `levelChanges`, and then outside
Plan holds `EnterPlanMode`; a Plan
session's `ExitPlanMode`, which Plan holds to hand its plan over (see
[Native plan capture](#native-plan-capture)), is then asked rather than only
refused. Each call is put to the person at every level, Full access
and Plan included, as an `approval-request` with `levelChange`
(`enter-plan`, or `exit-plan` with the plan, at most 32,768 characters);
the person's own permission rules never answer it, and Octant Shield never
reviews it. The call itself is always refused with what the person decided.
A checkout thread journals the ask as an `approval-requested` with action `level-change`,
the level it would move to, and the plan as evidence. On approval the host
changes the level through the thread's ordinary access command, for the
window that approved and journaled as the person's like any level change,
then ends the turn that asked, unless it entered Plan in place (see
**Changing the level inside the running turn** below): Plan's read-only
rule otherwise rests on the tool set and sandbox profile a session launches
with, so the new level applies from the next turn's session. A kept session
started at the old level is stopped before that turn too. The level an
approval applies is worked out when the person answers, from the thread as
it is then, so a level lowered while the ask was open is the one a plan
returns to. Entering Plan
records the level it left as the thread's `planReturnPolicy` (Full access
is recorded as approval-gated, because only the person chooses Full access),
and an approved plan returns the thread there, or to approval-gated when the
person put the thread in Plan. A declined ask leaves the level and the turn
as they were. Text threads and child runs do not answer level changes yet, so their
sessions hold neither tool.

A folder thread answers them through its pending-request card. The ask is
recorded as a folder approval whose detail carries a structured `levelChange`:
the level it would move to (Plan, or the guarded level the thread returns
to) and, on leaving Plan, the plan whole. Unlike the request's own text,
which keeps refusing paths and links, the plan keeps the paths it names,
with known secret formats redacted before it is recorded, so the person
approves exactly the plan the agent wrote. Octant Shield never screens a
level change, and a provider's own reviewer never sees one. On approval the
host moves the thread through the same rule as the checkout access command,
journaled as the person or paired device that answered, before the
provider hears the answer; a change the host cannot make leaves the request
pending. The turn that asked then ends, and the next one launches at the
new level, unless it entered Plan in place, as below. Entering Plan records the level the thread left as its
`planReturnAccess` (Full access is recorded as Ask first), whether the
agent asked or the person chose Plan from the Access menu, and an approved
plan returns the thread there, never to Full access.

**Changing the level inside the running turn** (maintainer decision,
2026-11-14; resolved 2026-11-18; built). An approved change is applied
without ending the turn only when two things hold: the provider can change
the level inside its session, and Octant can hold that session to the new
level's rules without launching it again. A driver says it can through the
driver port's optional `changeLevelInPlace`, which answers `applied`,
`refused` or `failed`; anything but `applied`, or no such call, and the turn
ends as before.

- _Entering Plan in place_ (Claude Code, in folder and checkout threads). The host first
  moves the thread's level. It then asks the driver to change in place: the
  Claude driver turns its gate to Plan for the session and calls the
  runtime's `setPermissionMode("plan")`, and only after that does the agent
  hear the answer, which tells it the thread is in Plan for the rest of the
  turn. From then on the gate judges every call at Plan rather than the
  session's launch level (a read runs unasked, a marked server asks, a path
  outside the Project is refused, the person's own rules decide nothing),
  and refuses what a Plan session would not hold:
  - every file write and edit tool;
  - every `Bash` call and every tool that manages commands, because the
    session's sandbox is the old level's and can write, so a command cannot
    be judged by it;
  - every command that would leave the sandbox;
  - every MCP server the person did not mark read-only;
  - every subagent or `Workflow` start;
  - every other tool outside Plan's list (reads, the session's task tools,
    a question, a skill's text, web reads, artifact reads and Octant's own
    tools, which the host judges at the thread's current level), so a tool
    the gate does not know fails closed.

  Each refusal carries Plan's sentence, and an approval the person answers
  afterwards for a call asked about before the change is refused too. If
  `setPermissionMode` fails, the gate stays at Plan and the turn ends as
  before, so the level never moves without its rules. A session whose
  account directory overlaps the checkout, which a Plan launch refuses
  because the task tools write there, is refused the change and its turn
  ends. The running turn's own ceiling, a checkout turn's and a folder turn's,
  reads Plan from then on, before the agent hears the answer, so a level
  the person raises again meanwhile applies only from the next turn and
  Octant's own tools judge the rest of the turn at Plan. The next turn launches with Plan's
  read-only profile and tool set as usual.

- _A journaled record._ The approval's answer records which way the change
  applied: A checkout thread's `approval-answered` and a folder thread's resolved request carry
  `levelChangeApplied`, `in-place` or `next-turn`.

- _A turn ended by a yes is no fault._ The planning turn is recorded as
  interrupted, since its session was closed, but it did what was asked. The
  transcript shows its sentence ("The plan was approved and the thread left
  Plan.") without a failure mark or the word Interrupted, on the desktop and the
  phone alike. The desktop draws it after the plan it answers. In checkout threads the call that proposed the plan is recorded as completed,
  "The plan was approved.", whatever the closing session reports for it.
- _Leaving Plan always ends the turn._ A Plan session holds Plan's tool set
  and a read-only sandbox. No runtime control adds a tool or widens a
  sandbox in place, and Octant never applies inside a session a widening it
  cannot hold to its rules.
- _An approved plan is carried out without another message_ (maintainer
  decision, 2026-11-25; built for Claude Code in folder and checkout threads, outside
  Strict). When the
  person approves leaving Plan from Claude Code's plan hand-over, the host
  itself starts the follow-on turn once the planning turn has ended, at the
  level the thread returned to, resuming the same session, with the fixed
  prompt "Octant started this turn: the person approved your plan and the
  thread has left Plan. Carry the plan out now." It goes through the
  ordinary turn admission as the host's own turn. The host starts nothing
  when a turn of the person's is starting or running, since their message
  then runs at the new level in the session that holds the plan, or when
  the account refuses unattended host turns, where the thread waits for the
  person. Declining starts nothing. Under Strict, or where the thread's
  Strict value cannot be resolved, the host starts nothing and the thread
  waits for the person's next message, as before. Providers that propose a
  structured plan through `octant_propose_plan` or `structuredPlan` on an
  `exit-plan` approval share the same **Approve plan** card and post-approval
  continuation outside Strict; Codex's native `<proposed_plan>` reply text still
  carries no upstream `ExitPlanMode` tool ([Native plan capture](#native-plan-capture)).
- _Codex_ sets its approval policy and sandbox on each `turn/start`, so it
  has no change inside a session. Its approval ends the turn as today, and
  the next turn starts at the new level.
- _Every other provider_ keeps ending the turn until its driver reports an
  in-place change it can enforce. The driver reports this capability
  honestly (an in-place `enter-plan`, or nothing), and the host ends the
  turn whenever it is absent.

Rationale: Claude Code's own CLI switches modes inside a turn in both
directions. Octant matches it in the narrowing direction. There, the gate
can refuse what the old launch profile would still allow. In the widening
direction the session has neither the tools nor the sandbox, and handing
the agent a level its session cannot honour would be a silent mismatch.

### Sessions started outside Octant

An empty checkout thread can continue a Claude Code session the person began
outside Octant, in the same folder on the same account (maintainer decision,
2026-11-14). The driver's `nativeSessions` lists the account's sessions
whose own folder is the thread's (the SDK's `listSessions` under the
account's configuration folder, as the resume lookup reads it), newest
first, 50 a page, leaving out any session an Octant thread already resumes:
adopting one would point its resume record at another thread and strand the
first. The check and the resume record it then writes are one step for each
session: two threads adopting the same session at once take turns, and the
second is refused. Each carries its title (the name the person gave it, or the runtime's
summary of its first prompt) and branch for the picker; a resume lookup
never reads the title, and adopting into the open thread journals none, while
an import makes it the new thread's title (below). Adopting writes the same
resume record a session Octant started writes (`ClaudeResumeIdentity`, with
the thread's new Octant session id, the folder, the model and the sign-in)
and answers the bound resume cursor, so the thread's next turn resumes it
through the ordinary exact-resume checks. The host journals the adoption in
an operation of its own that holds no turn: `native-session-adopted`, naming
only the runtime's session id, then the `provider-session-ready` with the
cursor. The session read things Octant never saw, so the thread is marked as
carrying outside content (`adopted-provider-session`) before anything is
journaled; a thread that cannot be marked is not adopted. Only the person
adopts: a window on the host or the host's own paired device, over a Project
it can open, never the host acting for a routine; a client this host has not
paired is refused before anything is read. A thread with a message or a
session of its own is refused, and so is one with a turn admitted or
running. While the adoption runs, a message sent to the thread is refused
with a note to send again when it finishes, and the adoption checks again
that the thread is empty just before it journals: a turn let in meanwhile
would journal its own session, and the adopted one written after it would
be the one the next turn resumes, dropping that conversation. The driver
claims the session (its resume record) before the thread journals the
adoption, so an adoption the thread then refuses (it changed meanwhile, or
could not be marked) gives the claim back through the driver's `release`,
which removes the record only while it still names this adoption's Octant
session; the session is offered and adoptable again. The adoption's two
events are journaled as one unit, so a claim given back never leaves half an
adoption behind. Just before it journals, the adoption reads the thread again
and refuses (giving the claim back) when its provider, model, Project binding,
checkout or folder changed while the provider was asked: a session journaled
for a checkout the thread no longer has could be taken up by neither a send
nor another adoption. A session still open in a terminal is not
detected; continuing it in both places writes two branches of one
conversation.

A checkout Project's outside sessions import in one action, each as a thread of
its own (maintainer decisions, 2026-12-07). Every driver's list takes an
optional `before` (the last listed session's time and id) and offers the 50
older than it, newest first with ties broken by id, so the person reaches the
whole history. The driver answers `more` with each page: true when sessions
remain past it or the driver stopped reading the runtime's own list early
(Codex's page budget, OpenCode's and an ACP agent's page caps), never
inferred from a full page, since a page skips sessions Octant holds. A page
promising more with no session on it is answered as unavailable with that
reason, so no list ends silently. OpenCode's list follows its own cursor past
100 sessions, up to 20 pages. From an empty, active thread on the Project's
own folder (the import actions are not shown on a managed worktree, an imported
linked worktree, or a working folder, and the host refuses them there), the
host lists outside sessions across the Project's own folder and every present,
unlocked, non-prunable, non-managed linked Git worktree reported by
`git worktree list --porcelain -z` for the Project's repository (excluding all
Octant-managed worktrees). Pages merge across those folders newest first with
deterministic `before` cursor pagination and deterministic `nativeSessionId`
deduplication (the Project's main folder wins over linked worktrees; among
linked worktrees, newer `lastModified` then canonical path ascending wins).
Sessions discovered in a linked worktree carry `worktreeBranch` (the branch
name or `Detached at <short-oid>`), which is omitted for sessions in the
Project's main folder. The picker offers **Import all**, which walks every page
and imports each session one request at a time in order, and **Choose
sessions…**, which lists them with every box ticked by default, **Load more**
while `more`, and **Import N as threads**, showing `worktreeBranch` on
linked-worktree rows (and hiding **Continue one** for linked-worktree-only
sessions, since in-place adoption stays bound to the open thread's folder);
progress is said in a polite live region, **Stop** ends the run after the
request in flight, and the run ends with how many were imported, skipped and
refused, with each refusal's sentence. Each import
(`POST /api/code-native-sessions/import`, naming only the thread asked from
and the session, with the session listed just before it as `before`) answers
the person only, as adoption does, and accepts no path from the client. The
host finds the session by listing the Project's main folder and its discovered
linked worktrees again: first the page after `before`, so an import reads one
page per target, then from the newest page on when it is not there; a wrong
`before` costs a longer look, never a different session. A session no longer
listed is held by a thread (or gone) and is skipped, not failed; one the list
could not be followed to (a driver that ignored the bound, or promised more
with nothing left) is refused with that reason, never counted as skipped. A page
the host cannot list ends Import all with its reason among the refusals, and
Load more says it. For a session in the Project's main folder, the host starts
a thread as New thread starts one on the Project's current checkout, at the
Project's own access level, on the asking thread's provider and model, checks
that the new thread's folder is the asking thread's, and adopts the session
into it as above. For a session discovered in a user-created linked worktree,
the host starts a thread bound to that non-managed linked worktree via a
read-only host binding (never creating a managed worktree or writing a
`ManagedWorktreeReceipt`; see
[checkouts and worktrees](code-worktrees.md#rebinding-and-managing-worktrees)),
at the Project's own access level, checks that the new thread resolves to that
linked worktree's canonical path, and adopts the session into it as above, so
the import journals adoption's events and the outside-content mark and nothing
new. The new
thread takes the session's own title, trimmed and cut to the title limit, or
`Imported session` and the first 8 characters of its id when it has none. A
check that fails after the thread is made, or an adoption refused, archives
the new thread, so no active thread is left behind; an adoption refused
because another thread took the session meanwhile answers skipped. A folder thread keeps
single adoption only.

First run offers the same import without an asking thread, as an optional,
collapsed **Bring in past sessions** step on the readiness view (see
[Start screen](start-screen.md#first-run-bring-in-past-sessions)). It brings in
provider sessions only, never another agent app's history (maintainer decision,
2026-12-13). The host lists a
checkout Project's own folder and its discovered linked worktrees through each
provider account the person scoped
(`POST /api/code-native-sessions/first-run`, naming Project ids, optional
provider instance ids and a range of 7, 30 or 90 days or none), and
imports exactly the ids the person ticked
(`POST /api/code-native-sessions/first-run/import`, naming one Project, one
provider instance and at most 20 session ids). Each id is listed again from the
Project's bound folder through that instance, so the session is read from the
provider home the instance names; an id the host did not list is refused and
starts no thread, and a session a thread holds meanwhile (one the list no
longer offers because that thread took it) is skipped, not refused. A listed
session carries its transcript's size in bytes where the provider reports one,
which is Claude Code's. The
scan's one-time folder ids are spent when the folder becomes a Project, so the
Project's bound folder is the anchor, not a client-named path. Each session
becomes a thread as above, on the instance whose home holds it, at the
Project's own access level (`current-session` for a Project first run created),
and with the checkout default model when that model's provider is the instance's
own provider (accounts of one provider share model ids); an instance with no
such model is listed as unavailable and its sessions are not offered, because
no thread exists to take a model from. Both routes answer only a window on this
computer, never a paired device, and refuse under Strict before reading any
provider file (a Strict-only refusal, so it names no hard line). Imports run
one request at a time and journal as above.

An empty folder thread can continue such a session the same way (maintainer
request, 2026-11-15), under a folder thread's own folder rules rather than a checkout:
the folder listed and adopted is the one the thread's turns run in, the
Project's approved folder for the thread with its working directory
resolved inside it, never a folder the caller names. Only an active folder
thread with no turn, not marked Done, on this computer (a server Project's
thread is refused), on its Project's current binding, in a Project the
caller holds, is adopted, and only by the person, as in checkout threads. A folder thread has no
operation journal, so the adoption is recorded on the thread
(`adoptedSession` in a `thread.updated@1`): the runtime's session id,
the new Octant session id and its resume cursor, and the provider, model,
binding, working folder and working directory it was adopted under, after
the thread is marked as carrying outside content (`adopted-provider-session`).
The thread's first turn resumes that session only while all of those still
match; a thread moved to another provider, model or folder before its first
turn is refused with a sentence saying so, rather than starting fresh and
dropping the conversation. While a folder adoption runs, a message sent to the
thread is refused with a note to send again, and the adoption checks again
that the thread is empty just before it journals. The driver claims the
session (its resume record) before the thread records the adoption, so an
adoption the thread then refuses (it changed meanwhile, or could not be
marked) gives the claim back through the driver's `release`, which removes
the record only while it still names this adoption's Octant session; the
session is offered and adoptable again. Just before it records, a folder
adoption also reads the Project again and refuses (giving the claim back)
when its binding, root or the thread's approved working folder changed while
the provider was asked; a change to the thread itself is refused by its
version. A rewind that removes every turn the thread ran also leaves it with
no turn, but its adopted session still holds them: that session is never
resumed again, and the thread's next turn starts a fresh one, as a checkout thread
rewound to its first message does. Its picker and details row
are a checkout thread's, above the folder composer.

### Imported history

A thread started from a session begun outside Octant shows that session's
earlier conversation in its own history (maintainer decision, 2026-11-20;
built): the person's messages and the agent's replies, each tool call named
rather than replayed. The driver reads it through the provider SDK's optional
`nativeSessions.history`, from what its runtime already stores, read-only,
after `adopt` claims the session and before the commit checks, which do not
yield. The host bounds it (`nativeSessionHistory.ts`): the newest 200
messages within 256 KiB of text, each message clipped to 8 KiB and marked
when clipped, at most 16 tool names a message; the earlier messages it leaves
out are counted (`omittedMessages`) and the thread says how many. The read
never refuses an adoption: a driver without the read imports none as
`unsupported`, a session with no messages as `empty`, and a read that fails,
dies, or runs past 30 seconds as `unreadable`, and the thread says which.

The host journals what it keeps once, in the same unit as the adoption
(a checkout thread's two operation events; a folder thread's `thread.updated@1`), as
`native-session.history-imported@1` under an aggregate of its own,
`native-session-history`, keyed by the thread id. Ordinary follow-up turns in
the same native session and usage reads never fold that aggregate, so the
provider that already holds those messages is never sent them again and they
cost nothing; fork, provider-switch, and rewind handoffs carry imported session
messages (both `native-session-history` and imported `thread-terminal-session`)
chronologically ahead of native turns within the shared handoff budget with
honest imported provenance. Replay reads the journaled record: the
thread's native-session read (`adopted.history`) answers it after the same
access checks as the session id, and the thread shows it above the composer
in the details row as "Imported from the provider's session", collapsed, each
message marked by speaker. Thread search indexes it as the thread's prompt,
reply, and tool text under a turn of its own with no anchor, so a hit opens
the thread and is marked Imported; it is journaled before any turn, so a
rewind never removes it, and a thread purge erases it with the thread's other
records (its payload names the thread).

| Runtime                                           | What the history read uses                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                          |
| ------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Claude Code                                       | The session transcript the resume record names, through the Agent SDK's `getSessionMessages` under the account's configuration folder; tool results and subagent messages left out                                                                                                                                                                                                                                                                                                                                                  |
| Codex                                             | `thread/read` with `includeTurns` on a catalog app-server, which reads the stored rollout without loading the thread; a server that returns no turns imports none as `unsupported`. The protocol has no tail or limit for this read, so a session whose reply exceeds the RPC reader's 1 MiB line limit imports none as `unreadable` and the adoption still records                                                                                                                                                                 |
| OpenCode                                          | `GET /api/session/{id}/message` (newest first, bounded to 5 pages of 200 and normalized across OpenCode 2's message and part shapes, leaving synthetic text and reasoning out), with a read-only fallback against OpenCode's local SQLite databases (`opencode.db` / `opencode-*.db`) and legacy `storage/message` JSON files under `XDG_DATA_HOME/opencode` (never mutating OpenCode's files, verifying folder ownership, and falling back to `unsupported` when absent or unreadable)                                             |
| Pi                                                | The person's own JSONL that adopting copied, the current branch from its last entry back to the root; tool results left out                                                                                                                                                                                                                                                                                                                                                                                                         |
| ACP agents that list sessions (`importsSessions`) | `session/load` in a readiness-check process of its own, collecting the replayed `user_message_chunk`, `agent_message_chunk`, and `tool_call` updates, then closing it; it drops every other update (thoughts, plans, tool-call progress) before counting, so a tool-heavy session keeps its recent conversation, keeps the newest 20,000 of those updates, counts the earlier messages as omitted (a message cut by that bound is left out whole), and an agent that does not advertise `loadSession` imports none as `unsupported` |

### Wake-ups the model schedules

`ScheduleWakeup` (a delay, held to one minute to one hour), `CronCreate` (a
five-field cron expression in local time, once or recurring), `CronList`,
and `CronDelete` run in folder and checkout threads outside Plan (maintainer decision,
2026-11-14), answered by Octant and never run by the runtime. A session
lasts one person's turn, so a wake-up the runtime keeps in memory would die
with it, and a `durable` one is written to the Project's
`.claude/scheduled_tasks.json` and fires in whatever later session opens
there. The host therefore hands each session a wake-up schedule for its
thread (`ProviderSessionStart.wakeups`), and the driver answers each call
from it: a wake-up passes the gate as any built-in tool does, asking below
Full access, and then the driver records it with the host and returns the
runtime's result fields (`scheduledFor`, `clampedDelaySeconds`, `wasClamped`;
or `id`, `humanSchedule`, `recurring`) in the refusal's text, because the
runtime's permission callback and `PreToolUse` hook can only allow or refuse
a call. The runtime runs none of these calls, so its scheduler never holds a
wake-up and no file is written. The mapper shows such a call as done, not
failed. Listing, deleting, and `ScheduleWakeup`'s `stop` act only on this
thread's own wake-ups and answer without asking. Rationale: importing a
`scheduled_tasks.json` the runtime wrote would leave a window in which a
later session could fire it before Octant read it, and a session-only
wake-up would still sit in the runtime's scheduler of a held turn; answering
the call leaves the runtime nothing to fire.

The host's side, a `thread-wakeup` aggregate of its own, owns everything
after that ([Architecture: wake-ups](routines.md#wake-ups-a-threads-agent-schedules)):
each wake-up is journaled, listed above the thread's composer with its next
fire time and Cancel, and starts a turn in its thread at its time. A text thread runs
in Plan for Claude, so a text thread never holds these tools, and neither
does Plan or a single-use session.

### Code Mode

Claude Code's experimental Code Mode is available as an explicit account-level
opt-in on Claude Code 2.1.330 or later. **Settings › Experimental › Claude Code
Mode** shows one [account switch](model-endpoints.md#claude-code-mode) per
Claude account. Each keeps its existing choice and confirmation rules.
Starting with Claude Code 2.1.330, headless `sdk-ts` launches activate Code Mode
when `CLAUDE_CODE_EXPERIMENTAL_CODE_MODE=1` is passed in flag settings
(`settings.env`), and since Claude Code 2.1.329 `DISABLE_TELEMETRY` no longer
blocks it. Octant leaves `CLAUDE_CODE_ENTRYPOINT` to `@anthropic-ai/claude-agent-sdk`'s
own default (`sdk-ts`) and keeps its telemetry guards unchanged.

- Only folder and checkout sessions outside Plan and Strict, on a non-gateway account
  whose person enabled **Enable Claude Code Mode**, running Claude Code 2.1.330
  or later, request Code Mode (`settings.env.CLAUDE_CODE_EXPERIMENTAL_CODE_MODE = "1"`).
  Full access threads that kept their command sandbox still allow Code Mode
  (maintainer decision, 2026-12-10): `REPL` executes generated JavaScript in
  Claude's own process outside the kept command sandbox there, while inner shell
  commands remain confined to the sandbox and file tools stay confined to the
  Project. Single-use turns and hosts whose own environment sets
  `CLAUDE_CODE_EXPERIMENTAL_CODE_MODE` to `0` or `false` leave it off. Every
  ineligible launch (account switch off, text threads, Plan, Strict, single-use,
  gateway, or CLI older than 2.1.330) explicitly sets
  `CLAUDE_CODE_EXPERIMENTAL_CODE_MODE=0` in the spawned process environment
  (and forwards that fixed `0` switch over SSH for Server Projects, never `1`)
  so host or server environment variables and `~/.claude/settings.json` cannot
  activate Code Mode behind Octant's back.
- Because Code Mode dispatches `REPL` `PreToolUse` hooks only to matchers that
  name `REPL` explicitly, every Claude SDK launch registers both a matcher-less
  `PreToolUse` hook (skipping `REPL`, guarding non-`REPL` tools including every
  inner tool call generated JavaScript makes) and a dedicated `REPL`
  `PreToolUse` matcher, both with `onFailure: "block"` on Claude Code 2.1.317 or
  later (Agent SDK 0.3.341). Outside Strict and Plan, `REPL` keeps the shell's
  rules (see [Native plan capture](#native-plan-capture)): Claude's own
  permission engine and the person's rules decide `REPL` below Full access
  (matching native Claude Code and `Workflow`, honoring `permissions.allow`,
  `permissions.deny`, and `permissions.ask: ["REPL"]`), Reviewed's reviewer
  decides `REPL` at Auto, and Full access runs it unasked while keeping a
  bounded one-shot grant when the person's settings are loaded so a native
  `permissions.ask` rule (such as `ask: ["REPL"]`) opens one Octant approval
  rather than failing closed as ungated. When an Octant approval opens for
  `REPL`, its description carries a bounded (up to 1,024 characters),
  secret-redacted preview of `tool_input.code`.
- `code-mode-opt-in` system notifications emitted by Claude Code (activation or
  refusal on an unsupported model or host/organization opt-out) are decoded
  before and after `system/init` (foreign pre-init notices are dropped against
  the validated init session ID) and logged as bounded, secret-redacted
  diagnostics without failing the turn. A notice that carries Claude Code's
  closed `code_mode_refusal` value is read as a refusal whatever its wording;
  only a notice without one is read from its text ("is on" means Code Mode
  started).
- A session launched with Code Mode on records `codeMode: true` on its Claude
  resume identity (cleared if `code-mode-opt-in` reports Code Mode did not
  activate). Entering Plan mid-turn refuses in-place switching while Code Mode
  is active so the thread relaunches into Plan on its next turn with ordinary
  read-only tools. When a later turn resumes a Code Mode session with Code Mode
  off (with Plan access, under Strict, or after disabling the account switch):
  - On Claude Code 2.1.330–2.1.338 (which refuses resuming a Code Mode session
    without Code Mode on), the driver preserves the narrower posture and refuses
    before launch with `stale-resume`, keeping the stored resume identity intact
    so returning to an eligible posture still resumes natively.
  - On Claude Code 2.1.339 or later (whose resume path usually falls back
    permanently to ordinary tools when Code Mode is off), the driver resumes
    with `CLAUDE_CODE_EXPERIMENTAL_CODE_MODE=0` so Plan and Strict stay enforced
    without stranding the thread, keeps `codeMode: true` on the stored identity
    until Claude confirms ordinary-tools initialization (`system/init`) before
    clearing it, and maps a mismatched resumed session identity to
    `stale-resume` without falsely relabeling ordinary crashes or tool setup
    errors.
  - On any release, a resume Claude Code itself refuses for Code Mode (its
    result names a closed `code_mode_refusal` value, before or after
    `system/init`) fails as `stale-resume` with the stored identity kept. This
    covers a session adopted from a terminal that ran in Code Mode, whose
    identity records no flag, and a release that refuses where 2.1.339 fell
    back to ordinary tools.
- A person-operated [provider terminal](workspace.md) (maintainer decision,
  2026-11-21) still opens Claude Code's own interface in a checkout thread with the
  thread's launch environment, and Octant adds no separate terminal mode for it.
- Remaining upstream Agent SDK gaps: `system/init` does not report whether Code
  Mode activated, and `REPL` JavaScript blocks are not emitted in the assistant
  message stream or linked by ID to inner `toolu_cc_*` calls.

## Native skills and Project-scoped commands

During its probe, Claude Code discovers account skills and commands from
`<configDir>/skills/*/SKILL.md` and `<configDir>/commands/**/*.md`
(non-executing, size-bounded under a shared directory-enumeration budget,
following user-installed account skill links with cycle detection, respecting
`user-invocable: false`, falling back to line-level frontmatter parsing when
non-strict YAML appears such as unquoted `[arg]` hints or colons in
descriptions, and failing closed on truncated unclosed frontmatter) into the
observation's `mentions` with `invocation: "/"`, so
account skills appear under **Skills** in `/` and `$` before a thread's first
turn (omitted whenever the account or thread disables Claude's skills). In a
local folder or checkout thread or draft, `listMentions` returns account skills when
`nativeSetup.skills` is on and adds the Project's `.claude/{skills,commands}`
(strictly confined inside the canonical Project root, rejecting symlinked
`.claude` parents or escaping descendants, marked `scope: "project"`) only when
both `nativeSetup.skills` and `nativeSetup.projectCode` are on. Precedence
matches Claude Code: account skills > Project skills > account commands >
Project commands; command files always derive their slash name from their
relative path. Typing `/name` at the start of a message invokes the slash
command directly, whereas inserting `/name` mid-sentence cues Claude Code to
use that skill rather than invoking it as a leading slash command. Slash
commands announced on trusted folder or checkout session startup (`system/init`,
including an explicitly empty list to clear stale entries) or
`commands_changed` are recorded scoped per `(instanceId, projectRoot)` rather
than overwriting account-wide observed commands, preventing cross-Project or
text-thread leakage and hiding cached Project commands whenever Project trust, native
setup, or Plan disables them.

## Claude in Chrome

Settings → Providers & Models → Claude Code → **Claude in Chrome** is a host-wide opt-in
for the [native browser integration](https://code.claude.com/docs/en/chrome).
The extension works with the person's signed-in browser and its own site
permissions. It is separate from Octant's Browser tool and its grants.

A local folder or checkout launch checks for the installed extension only when the
switch is on, the account uses a Claude subscription and native MCP tools are
enabled. Text threads, Strict, Plan, single-use and sandboxed launches are excluded.
The check looks for the official extension's manifest path in standard Chromium
profiles and a version directory at least 1.0.36. No browser history, cookies
or profile preferences are read. Discovery does not open the browser, install
anything, change a browser preference or establish that a connection succeeded.

Eligible launches with an installation request `--chrome` through the Agent
SDK. Other local launches pass `--no-chrome` so a CLI default cannot override
the choice. A server Project never probes the local browser or forwards this
option. Entering Plan from a browser-enabled turn requires a fresh launch
without Chrome. The running provider still decides sign-in, organization policy,
extension pairing and website access. Changes take effect at the next launch.

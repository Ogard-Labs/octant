# Provider sessions and continuation

[Architecture](../architecture.md#providers) states the system boundary.

## Interrupted and usage-limited turns

A text attempt that fails or is interrupted carries a bounded failure code,
and the client-safe process diagnostic when the provider supplied one. The
transcript states Octant's sentence for that code. The provider's own message
stays off the attempt. A refusal Octant itself authored before the provider
answered (for example an unsupported capability or an unready provider) also
journals that host sentence, so replay after a restart shows the same refusal
the live turn did; provider-originated text is never persisted there. App-managed tool and research calls use the turn's own
deadline; a call that never returns ends the attempt instead of leaving it
running, and a cancellation is not recorded as that call having failed.

A turn stopped by the provider's own usage-limit signal additionally carries a
provider-neutral `usageLimit` fact in every thread: `temporary` (a live rate
window or overload), `exhausted` (the provider says the allowance is spent), or
`billing` (the provider reports an account/credit problem), plus the
provider-declared `resetsAt` instant when one exists. Only an explicit protocol
signal — Codex's `turn.error.codexErrorInfo`, Claude's assistant `error` and
result `terminalReason`, a rejected rate-limit message — produces the fact;
message-text matching never does, and account usage telemetry alone does not
prove this turn stopped. One protocol stop is ambiguous on its own. On the
personal Google sign-in, Google Antigravity ends a turn with ACP `refusal` both
when the account's quota is spent and when it declines a request. For that
stop only, the host reads the CLI's own `agy usage --json` once, waiting at
most 5 seconds. It journals `exhausted` when a five-hour or weekly bucket of
the turn's model family (Gemini, or Claude and GPT) reads empty, with the later
`resetsAt` of the empty buckets. A refusal with quota left, a reading that
fails or times out, a model of neither family, and every Gemini API key, Agent
Platform or Separate Google account instance keep the plain failure. The fact
marks that turn only, never the account (maintainer decision, 2026-12-13). Providers without such a signal keep their ordinary
honest failure. An unknown reset stays unknown: the notice states the provider
did not say when the limit clears rather than fabricating a countdown, and a
billing stop gets no reset line at all. The fact is bound to the single
affected turn: each later attempt transition, successful recovery, provider or
account switch, and replacement error clears it. In text threads the fact rides the
parked `waiting` attempt (which records no failure); in folder and checkout threads it
rides the journaled turn failure and parks the turn as `waiting`. Drafts, queued
input, and completed tool results are untouched.

A folder thread's turn parked this way has ended: rewind, fork and compaction take
it as a finished one. The thread still waits while the reset the provider named
lies ahead or a resume is scheduled. Until then a wake-up and a worker's news for
its coordinator are held back, a message wakes nothing and is carried by the next
turn, and a Project hook's follow-up is refused: a turn they started would stop
at the limit again, and end the resume. A stop that named no reset holds none of
them, since no clock would let them go, and neither does one that a change of
account or model released. A checkout thread starts none of these turns until it
is continued, whether the limit has reset or not, because there a turn that could
not go on waits for the person. A helper's result, a side task's report and a
routine's run in the thread go ahead at once in every thread.

A routine's own run that meets the limit never holds its routine for good. In a
folder or checkout thread the run has failed, since a resume there is another
turn. In a text thread a resume sends the same turn again, so the run waits while
the reset lies ahead or a resume is scheduled, and fails once neither holds.

A refused resume is the other fact that parks a checkout turn as `waiting`: the
provider's `stale-resume` failure journals as a checkout thread's own `stale` failure
category, and the transcript's recovery — the failed status row offering a
new thread in the Project, the composer left ready to send — keys on that
stated category, never on the absence of a request or a limit, which a
different parked wait could also satisfy.

While the stop is the thread's latest turn, the composer's
[usage-limit strip](thread-view.md#usage-limit-strip) offers Resume
now (the person's ordinary send of the stopped prompt), and a stop that
disclosed `resetsAt` additionally offers an explicit per-thread
opt-in: Resume at reset. A billing stop never offers it, and a
stop that preserved no resumable provider state — the parked text attempt's or
folder turn's `resumeCursor`, or the checkout turn's journaled evidence — cannot
take it. A checkout turn that stops while running preserves the prompt it started
with, and the resume sends that prompt again, as text only: files attached to it
are not attached again. Accepting journals `usage-resume.scheduled@1` on the thread's own
aggregate with a record naming the exact turn or attempt, provider instance,
limit fact, and reset instant; the same commit emits the mode's
`thread-updated` so every connected client sees the scheduled state and its
cancel affordance. At the reset instant a host-owned scheduler re-reads the
journaled record, rechecks the thread's binding, lifecycle, provider account, and
that the bound stop still waits on the limit, then continues through the
ordinary serialized turn-admission path — the same command shape a manual
retry takes — so capacity gates, admission ordering, and the single-continuation
bound all hold unchanged. The dispatch settles by appending
`usage-resume.settled@1` plus the mode's `thread-updated` in one commit; the
outcome it records (`dispatched`, `invalidated`, or `failed` with the refusal
detail) stays on the thread until a newer thread event replaces it.
The old stop's transcript line records a dispatched recovery as resumed at
the reset, rather than implying that the resumed turn is still running after
it settles.
Cancellation, a manual retry, archival, a provider change, or any superseding
turn transition settles a stale recovery as `invalidated` rather than letting
it fire against newer state; a dispatch the admission path refuses settles as
`failed`. The dispatch runs as the host, under the same per-process host
scope a [routine](routines.md#routines-and-the-automation-center) runs under, never through a
window: it resumes with no window open, and an open window lends it neither
identity nor Project binding. The admission path still rechecks the thread's
Project access (an inactive Project refuses and settles `failed`), mode, and
posture exactly as for a person's retry, and a folder resume refuses while folder threads are turned off, since no window stands in for the visibility switch; a folder continuation is journaled as
the host's `system` actor. A turn held apart from its thread keeps what was
chosen for it when it is resumed; any other continuation follows its thread, as
the next turn would. A turn is held when its level or Auto at its start
differs from its thread's: a level chosen for one message, a routine's own
level or Auto, a goal-loop round's or a delegation's ceiling that moved it off
the thread's level, or a continuation of a held turn. Only a held turn
journals the fact (a checkout turn's start, the Auto it ran with beside its level;
a folder turn's acceptance, its level), and its continuation runs at no higher
level than that, clamped to the thread's level as it stands at the resume, and
without Auto the stopped turn lacked for its whole run. A turn that followed
its thread journals no fact, and its continuation takes the thread's level and
Auto as they stand at the resume and while it runs, so a level the person
raised after the stop applies. A held turn stopped before the fact was
journaled resumes at its thread's level, as it used to. A held turn on a
coordinator thread under Strict records the Plan it ran under, so its
continuation stays read-only even if Strict is lifted before the resume; this
only narrows, and a new message starts at the level chosen for it. Any approval the resumed turn raises is offered the
way a routine's is: a browser-origin or extension-tool prompt goes to every
local window that may drive that thread (one bound to the Project the prompt
recorded; any local window for a text thread) and to the person's paired devices, and answering settles
only that prompt. This resume timer is deliberately narrow and separate from
[routines](routines.md#routines-and-the-automation-center): an in-process host timer over journaled
opt-ins that only continues a stopped turn — no cloud wake, no background claim
beyond the host's own running process, and no billing automation. A host that was down or unreachable at the reset instant
rescans `status = scheduled` rows on return and dispatches the still-valid
ones; a record that cannot be re-validated settles `invalidated` and never
re-arms.

The person may make either recovery their standing default (maintainer
decision, 2026-11-26): the host settings **Resume at reset by default** and
**Snooze until reset by default**, both off by default. A host service watches
committed appends for a journaled usage-limit stop and, when a setting is on,
runs the mode's ordinary `schedule-*-usage-resume` or
`snooze-*-thread-at-usage-reset` command as the host, the resume record carrying
`origin: "default"` and journaled as the `system` actor; a command that lost a
version race to another write on the thread is tried once more. It arms each
stopped turn (in text threads, each attempt) at most once, whatever reset it is
journaled with later, so a default the person cancels stays cancelled, and
only a stop that names a reset still ahead. Both defaults arm on every such
stop, whoever started the turn: the person, a queued message, a routine, a
wake-up, an agent, a delivery, or the resume the scheduler itself starts
(maintainer decision, 2026-12-07). The armed stops live in a host-local table
(`usage_limit_default_store`: ids only, the newest 2,048, not journaled,
excluded from an import, removed with a purged thread), so a default the person
cancelled stays cancelled across a restart. A lost row only means a stop may be
armed once more. Old stops are not rescanned at start-up. With the resume
default on, every usage-limited stop may start one billed host turn at its
reset, and a resumed turn that stops at the limit again arms one more at its
own reset, so a thread that keeps reaching its limit is resumed at most once
per reset until the person cancels or turns the default off. The bounds are
unchanged: once per stopped turn or attempt, only for a reset still ahead,
through ordinary admission and its spend ceiling, and never for a billing stop,
an unknown reset, or an account that refuses host continuations. A text thread retry
continues the same turn, so a text thread arms per attempt: the scheduler's own retry is
a new attempt, and its stop arms again. The
resume is never armed on a provider account whose sign-in refuses the host's
continuations. Neither default arms on a stop the thread's usage-limit account
handoff owns: a move already released the stop, or the handoff would move the
thread for it now. A handoff its policy refuses (the account is off or gone, a
model pool is on, the thread is already on that account) or one that already
stopped on this stop moves nothing, so the defaults still apply. The handoff's provider change waits on the new account's validation, and
a default written meanwhile took the thread's version, so the change was
refused and the thread stayed on the limited account. Nothing else changes: the resume fires through the same
scheduler, inspection and ordinary turn admission as a person's opt-in.

A folder turn that a [workflow step](workflows.md#work-agent-steps) claimed is
continued by its run alone, because two owners of one stop would send it twice.
Neither default arms on its stop: no record is written and nothing is armed. At
start-up the scheduler settles a pending record for such a turn as `invalidated`
before it arms any timer, and its inspection at the reset answers invalid. The
person's Resume at reset on that turn is refused with a message naming the
workflow. Resume now still sends an ordinary turn, which supersedes the run's own
continuation. The thread therefore shows **Open run** in place of Resume now and
Resume at reset for a turn a run owns, and no resume at all while that
ownership is being read; a read that fails leaves the thread's own controls,
since the host still refuses the one that would be sent twice. The run reads whether a reset is valid by the defaults' own rule:
not a billing stop, a reset still ahead, not left to an account handoff, and an
account that takes host continuations.

A checkout start a [workflow step](workflows.md#code-agent-steps) claimed carries a final
acceptance check, and a checkout thread decides the start once, at the append of its
`operation-result`, with nothing awaited between the reads and the append.
The person's Stop is read first: a start their Stop reached before `running`
was journaled records the Stop's marker and an `interrupted` result, and never
`running`, even when the runtime had already taken the turn on. The claim's
own check is read next: a check that no longer holds records a refused
`unauthorized` result instead. Only then is `running` journaled. A Stop or a
Disable that lands while the runtime takes the turn on would otherwise find
`running` on record and the turn launched after it. A start that is not
`running` is never launched: the runtime releases what it took on for it, its
tools and its spend reservation included. Starts nobody claimed (a person's
send, a routine, a coordinator, a restart continuation) carry no check and
journal exactly what they did before. A claimed start whose resolved
extensions are no longer installed, trusted and enabled when its preparation
is admitted is refused `unauthorized`; its refusal is recorded through the
claim first, with nothing awaited between, so the step reads the refusal as
its own. An unclaimed start keeps the extensions it resolved, as before.

The run that owns a checkout operation reads it back by operation id alone
(`observeOperation`): the start with its session and prompt digest, a Stop's
marker, each result and later turn state with its failure, and the questions
and approvals the turn still waits on. The read never replays, recovers or
settles anything, so looking cannot launch or end the turn. A turn that ended
waiting on the person reads as that wait with its open asks, never as running.
The run stops its own turn through the host's interrupt by operation id, which
no command or route reaches. It writes no stop marker, so the turn reads as
cut off by its owner, not as the person's cancellation; a start still
preparing is journaled `interrupted` at once and never reaches `running`.

A checkout failure may name its `cause`: `spend-ceiling` on the runtime's spend
refusal of a turn, and `restart` on the `interrupted` or never-launched record
a host restart leaves for a turn it cut off. The cause tells the owner of a
claimed turn why it ended without reading the message; a failure without one
reads as before.

## Usage-limit recovery for child runs

A child AgentRun stopped by the same provider usage-limit signal parks as
`waiting` with the normalized `usageLimit` fact on the run — never `failed`,
which would report a bounded wait as a dead run and offer Retry where the
honest action is waiting out the reset. The fact rides the run's own
aggregate on `agent.run-status-changed@1`, so the run's row, the parent's
delegated-task read, and the managed `status`/`wait` tools all report the
limit and any armed recovery rather than a pending result or a perpetual
Working child. A run still parked on a journaled limit survives a host
restart as `waiting`, the same as a run waiting on its immutable pool
decision. The same explicit opt-in exists on the run: a person arms or
withdraws it through the same `usage-resume.*@1` journaled contract — the
record binds the run's id, its execution provider, and the disclosed reset —
and the provider or parent agent cannot arm it silently. Dispatch goes
through the ordinary `start` path with the parent thread's live grant
re-derived at dispatch time (a checkout parent contributes its execution policy
only while still active), so capacity gating, authority clamps, workspace
checks, and approval freshness apply unchanged; a run whose parent grant is
gone settles `failed` instead of being orphaned awake. The run leaving its
waiting state for anything but the resume's own dispatch — cancellation,
subtree withdrawal, a different disclosed reset — settles the opt-in
`invalidated`; a wait re-entered on the same declared reset leaves it armed.
The settle journals `usage-resume.settled@1` on the run's aggregate and folds
the outcome back into the run, so the opt-in's version stays the aggregate
head and a stale `expectedVersion` cannot overwrite it.

## Compacting a session on request

**Compacting a session on request.** Built so far: the host path for text and folder threads on a direct endpoint — the `compact-session` command, its receipt,
refusals and journal events, the per-thread `compaction` answer on the
inspector snapshot, the host summary, the outcome on the thread's live stream,
and the server's send block while a compaction runs; the provider seam with the
Codex, Claude Code and Octant Harness adapters; and the server's use of that
seam, so a runtime-owned text or folder conversation and a checkout thread compact
through their runtime where its adapter claims `sessionCompaction`, with the
same send block on checkout turns; and the window: the **Compact session** button in
the context popover and the inspector, its confirm, the running state, the
result line, and the composer's held send (a compaction a rule started queues
the message instead; see
[Automatic compaction](automatic-compaction.md#compacting-a-session-by-a-rule)),
read from a per-thread compaction
state every thread kind answers, checkout included; and the turn
runners journal a runtime's own compactions on the same ledger, which, with the
requested ones, now decide when a checkout window breakdown stops counting Octant's
per-turn context as held; and the compaction divider on the thread's timeline in
every thread. Requested compactions have run live on the Claude Code
and Codex runtimes (2026-11-08); automatic ones have not completed live yet. A
host summary request may fill 85% of the plan's safe input budget: the endpoint
measures the request as sent, and escaping and multi-byte text make it larger
than the planner's counts, so a summary picked to the full budget of a nearly
full small window was refused before it was sent. **Compact session** replaces
what the model sees from the next turn on with a summary of the earlier
conversation and a recent tail, when the person asks, outside a turn. It never
deletes or rewrites the journal: the thread keeps every message, tool call and
result, and the compaction is itself an event in it.

Who compacts follows who owns the conversation (`conversationOwnership` on the
driver), read from the instance's driver kind rather than from a driver that is
ready now; a checkout thread's session is always a runtime's, Octant Harness on a
direct endpoint. Where Octant owns it, the host summarizes with the thread's
own provider and model. Where a runtime owns it, only that runtime can change
what its session sends, so Octant asks the runtime to compact and refuses where
it cannot. Whether it can is the instance's last observed
`sessionCompaction` for the thread's binding: absent or `unsupported` refuses
`runtime-cannot-compact`, `unavailable` refuses `runtime-version-unsupported`,
and an instance the host has not observed yet, or a signed-out one that can
compact, refuses `provider-unavailable`, because it may compact once it is
reachable.

A runtime compaction resumes the session the thread's next turn would resume,
opened as that turn opens it: the same provider instance, session and resume
cursor, in the scratch folder (text threads), the session's working folder in the bound
root (folder threads), or the checkout resolved under the asking window's authority
(checkout threads), confined as a turn is, with no tools, and under the gated posture
(Plan stays Plan). A thread whose provider, model (unless the provider can
carry the session on to another) or folder binding has moved since its last turn
has no such session and is refused `no-session`, as is a checkout session that has
never reported usage, since nothing shows it holds an exchange. The host then
calls the connection's `compact`, records the latest usage the runtime reports
on that session until the run carrying the compaction closes (at most a second
after it answers), and stops the session. A compacted session is left terminal
by its runtime (Claude closes the command, Codex ends the run), and the next
turn resumes it, as every turn does. The receipt's `tokensBefore` is the figure
the runtime reported with the compaction, else the latest usage report's
occupancy (`contextTokens`, or a checkout turn's last input on the same session),
else the host plan's estimate. A compaction since that report changed the
window it describes: the figure that compaction reported after stands instead,
and without one the older report is labelled `conservative-heuristic`, an upper
bound. `tokensAfter` is the runtime's figure or `pending`. A checkout thread has no
context plan, so its compaction takes no capacity slot and writes no usage
ledger row, as a checkout turn takes and writes none; its spend still settles
against the ceilings and its figures are on the receipt. The host never starts
a replacement provider session seeded with its own summary behind the person's
back; that is the existing fork handoff, which stays a separate, explicit
action.

| Thread                                                             | Who compacts             | How                                                                                                                                                                                                                                                                                                                                                                                                                                    | Refuses with                                                  |
| ------------------------------------------------------------------ | ------------------------ | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------- |
| Text or folder threads on a direct endpoint (host-planned history) | Host                     | `ContextHarnessService` summarizes the planned conversation before the tail through the existing summary generator (`makeContextSummaryGenerator`, a one-shot session on the thread's provider and model), then commits it as `maintainContext` does today. The next message rebuilds a fresh harness session from the compacted plan rather than continuing the old one.                                                              | `nothing-to-compact`                                          |
| Checkout threads on Octant Harness (journaled transcript)          | Octant Harness           | The harness connection's `compact` summarizes the transcript turns before the tail with the same endpoint and journals a `compacted` transcript event; later requests are built from the summary and the tail.                                                                                                                                                                                                                         | `nothing-to-compact`, `no-session`                            |
| Codex app-server, any thread                                       | Codex                    | `thread/compact/start` with the thread id (codex-cli 0.159.3 and 0.162.1 app-server schemas); the run is observed as a turn carrying the `contextCompaction` item.                                                                                                                                                                                                                                                                     | `runtime-version-unsupported` when the method is not found    |
| Claude Code, any thread                                            | Claude Code              | The runtime's own `/compact`, sent by the port as a user-role input that carries no tools and is not counted as a turn; observed as `system`/`compact_boundary` (`compact_metadata.trigger: "manual"`, `pre_tokens`) and the `status` message's `compact_result`. A resumed session sends its `compacting` status and a `rate_limit_event` before it initializes; the port holds both and delivers them after the initialized message. | `runtime-version-unsupported` when `compact` is not announced |
| OpenCode 2.2.0 or newer, any thread                                | OpenCode                 | `POST /api/session/{sessionID}/compact` with `delivery: "queue"`, which answers at once with the queued item; the compaction is observed as `session.compaction.ended` (success) or `session.compaction.failed` (its `error.type` is `compaction.unavailable` for a session with nothing to compact yet), and the run it rode on ends with `session.execution.succeeded`.                                                              | `runtime-version-unsupported` on an older 2.x or any 1.x      |
| Pi and Oh My Pi, any thread                                        | The runtime              | The driver requests `compact` on the idle session over RPC and waits for the result. An automatic compaction is observed separately.                                                                                                                                                                                                                                                                                                   | `no-session` or `turn-running`                                |
| Mistral Vibe 3.2.0 or newer, any thread                            | Mistral Vibe             | The agent must advertise `compact` and confirm `/compact` with matching native progress and completion receipts. [Details](provider-runtimes.md#mistral-vibe-surface).                                                                                                                                                                                                                                                                 | `runtime-version-unsupported` without the command             |
| Google Antigravity 1.5.30 or newer, any thread                     | Google Antigravity       | Requires an advertised `compact` command and a confirmed reduction in the live session's context at unchanged capacity. [Details](runtime-acp.md#google-antigravity).                                                                                                                                                                                                                                                                  | `runtime-version-unsupported` without the command or baseline |
| Other ACP agents                                                   | Nobody                   | ACP has no common compaction request. The thread shows the reason in place of the button.                                                                                                                                                                                                                                                                                                                                              | `runtime-cannot-compact`                                      |
| Any other adapter                                                  | Nobody, unless it claims | An adapter compacts only by reporting the capability and implementing the seam below.                                                                                                                                                                                                                                                                                                                                                  | `runtime-cannot-compact`                                      |

The Codex and Claude rows cite the schema and message shapes they were read
from. The Codex adapter claims compaction from codex-cli 0.162.1, the release
whose schema and source (`rust-v0.162.1`) it was read against; an older install
reports `unavailable`. The claim is a floor: a later release is claimed too,
although only 0.162.1 was read, so a later one that drops the request is
refused as too old when asked, but one that changes the order below would go
unnoticed until a smoke run against it. At that tag every compaction path replaces the thread's
history before it completes the `contextCompaction` item and returns every
failure before that replacement, so a completed item is a compaction that
happened, and a run Codex itself reports as failed without one changed nothing;
an interrupted run, a lost runtime or a report Octant could not read may have
changed it. The Claude adapter claims compaction when the runtime announces
`compact` among its commands (Claude Code 2.1.296 does, read through the SDK's
initialization without a model call), and settles a compaction once both the
boundary and a successful `compact_result` are in, on a failed one, or at the
latest on the result that closes the command. The OpenCode adapter claims compaction from 2.2.0, the release whose
OpenAPI description and event stream it was read against (a local server with
no prompt sent: the route, the queued item it returns, and the events of a
compaction of a session with nothing to compact); an older release
reports `unavailable`. The route only admits the request, so
the adapter holds the request open until the run the compaction rode on ends,
and keeps that run's closing idle out of the turn mapper. A report of
`session.compaction.ended` is a compaction that happened; a
`compaction.unavailable` failure is refused as `nothing-to-compact` and
attests the history was left alone; any other named failure is a failure that
says the same; and a run that ends or a session that is stopped without a
report may have changed the history. A turn offered while the compaction is
pending is refused. The compaction summary and token figures were not read
from a real model run, so no before-and-after figure is reported, and the
success path is proven against recorded event shapes only. Pi and Oh My Pi
handle requested compaction through the idle session. A failed request can
leave a changed session. See [Pi](provider-runtimes.md#pi) and
[Oh My Pi](provider-runtimes.md#oh-my-pi).

Every runtime also refuses, before anything is journaled, with `turn-running`
(a turn is in flight; compaction never runs inside one), `compaction-running`,
`no-session` (nothing has been sent, so there is no session to compact),
`provider-unavailable` (the instance is disabled, signed out or unreachable, its
sessions may not be opened because [Octant Harness is off](native-harness.md#the-switch),
or the Project's provider policy does not allow it),
`spend-ceiling-reached`, `mode-disabled`, or `remote-client`. The Claude decoder
reads `compact_boundary` with its trigger and token figures, and the `status`
message with its `compact_result`.

The host path picks what to summarize the same way for every planned thread:
the conversation entries before a tail of the most recent exchanges that fit a
quarter of the plan's safe input budget, always keeping the latest exchange.
Pinned entries are never summarized and excluded entries stay excluded.
Material that does not fit one safe summary request — counting the request's
instruction and each excerpt's header — is summarized from the oldest end as
far as it fits, and the rest stays as it was. A requested
compaction skips the reuse economics that automatic maintenance applies
(`not-net-positive`), because the person asked, but still requires the summary
to be smaller than what it replaces. The host path records the context ledger's
aggregate version, and the conversation it summarizes, in the same step that
journals the request, and commits only if the version is unchanged when the
summary returns; a plan journaled before the summary is even requested fails the
compaction without sending anything. A pin or an exclusion edited in
between fails the compaction as `context-changed` with nothing committed, so a
summary planned from the earlier state can never undo that edit; the person can
compact again. Automatic maintenance (`maintainContext`) holds the same
guard: a pin, an exclusion, or a new plan between the ledger read and the
summary's return ends the pass with the typed result `context-changed`, commits
no summary, and leaves the turn on its deterministic reduction. With background
compaction on, a rule's summary is written before anything is journaled, and
its guard is the summarized prefix rather than the ledger version: it records
each earlier summary and message it covers, by source, with its text and
whether it may be summarized, and commits at the thread's next request only if
the conversation still begins with exactly that prefix on the same provider
and model. New entries after the prefix leave it valid; a pin, an exclusion,
an edit or a rewind inside it discards it, and so does the thread being
archived, deleted or marked Done
([Automatic compaction](automatic-compaction.md#background-compaction)).

_Authority._ Compaction is a command on the thread, not a tool call, and the
server checks it before any side effect:

- The caller is a local window, or a device the host's own person paired
  (below), that can open the thread. The context-command
  route already refuses `unauthorized` unless the subject is the context
  subject of a thread that window can open, under the rule that lets the window
  read that thread; compaction rides that check. It runs before anything is
  journaled, reserved, or sent, so a window cannot compact another Project's
  thread, send its conversation to a provider, or spend its budget by naming
  its subject. Threads of the subject's kind must be turned on.
- It needs no tool approval. It reads only the thread's own conversation, sends
  it to the provider and model the thread already uses, and writes no files and
  runs no commands. The confirm dialog is the person's consent, or their
  **Compact first** when the composer offered to compact a Claude Code thread
  whose prompt cache had expired. That request carries `occasion: "returned"`;
  the server judges the offer again and, while it holds, records the cause
  `returned` with the minutes since the estimated deadline on the request and
  the receipt. It is still a requested compaction
  ([Claude prompt cache](automatic-compaction.md#claude-prompt-cache)).
- The thread's provider must pass the rule a turn on that thread passes before
  it sends anything. For a folder thread that is the Project's provider policy, judged by
  the same function a folder turn uses (`isProviderAllowedByProjectPolicy`): an
  allow-list that leaves the provider out, or an EU or zero-retention policy it
  does not meet, refuses `provider-unavailable` before a driver is built and
  before anything is journaled, reserved, or sent, and the thread's
  `compaction` status reports the same refusal. A memory Project is a virtual
  container with no provider policy, so a text thread has none to pass.
- It refuses wherever the thread's next turn would be refused for the
  thread's own standing, because a summary nobody can send next is not worth
  paying for:
  - A folder thread is judged by the decision every folder turn passes
    (`decideFolderTurnAuthority`), given the authority a window showing the thread
    now would send: its last turn's, on the Project's current binding, with the
    thread's own folder, provider and model. A Project that is archived, gone,
    or unbound, or a thread that is no longer active, refuses
    `project-unavailable`. A binding that moved since the thread was made
    leaves the thread unable to take a turn, so it has no session to carry on
    and refuses `no-session`, as the runtime path already did.
  - A text thread that is not active (archived) refuses `project-unavailable`
    through the check every text thread send, rewind, retry and resume makes first. A
    checkout thread whose Project is no longer an active checkout Project refuses
    `project-unavailable` by the rule a checkout turn's Project access applies
    (`hasActiveProject`). Neither has a folder binding to move.
  - Saved model options the model no longer offers refuse
    `model-options-unsupported` in every thread, judged by the same
    `unsupportedModelOptionValues` a turn uses. A folder turn checks the stored
    catalog; text and checkout turns check a live provider probe, and the
    compaction checks the stored catalog for them too, because reading a
    thread's compaction state must not probe the provider.
  - A harness session that is paused (by the advisor, by the person, or for
    recovery) refuses `thread-paused` in every thread, through the same harness
    admission every turn asks before it starts.
- A thread whose checkout is a `remote-root`, a folder on a registered server,
  compacts only while this host holds it as a live server Project's thread, and
  not under Strict when its provider runs on the server. The session opened for
  it carries no tools.
- The summarizer is always the thread's own provider instance and model. The
  command carries no summarizer choice, and the domain's
  `cross-vendor-opt-in-required` refusal stays the guard on the host path.
- Plan access allows it: compaction changes what the model sees, not what it may
  touch, so a Plan thread stays read-only.
- It never clears taint. A summary of tainted content is tainted content; the
  thread's taint and its single-use approval rule carry over unchanged, and
  remembered approvals are neither added nor removed.
- A device the host's own person paired compacts as a local window does (maintainer decision, 2026-11-12). Any other device session is refused (`remote-client`).
- The request costs tokens. It is reserved through the capacity scheduler as
  a text thread's maintenance is, recorded in the usage ledger under the thread with request
  shape `context-compaction`, priced, and counted against the Project's spend
  ceilings. It reserves and settles tokens like a turn but is not counted as
  one, and the thread's latest usage leaves it out, because it is a summary
  request, not a reply the window was sized for. Before a host has run a turn
  on the provider since it started, the plan's stored service limits stand in
  for capacity facts, one request at a time.

_Command and receipt._ One new `ContextCommand` kind in
`packages/contracts/src/contextRpc.ts`:

```ts
{
  kind: "compact-session",
  subject: ContextSubjectRef,
  // Chosen by the renderer when the person confirms. Repeating it returns the
  // same compaction rather than compacting twice.
  compactionId: ContextCompactionId,
}
```

The command answers as soon as the request is journaled, with
`{ kind: "compaction-started", compactionId, executor }`, because a runtime's
compaction is a model call that can outlast an HTTP request. When it ends, the
outcome arrives on the thread's live stream as a `compaction-settled` event
carrying the compaction's record: the receipt that
`context.compaction-completed@1` journaled, or the failure that
`context.compaction-failed@1` journaled, with the executor its request named. A
failure rides the stream too, because a
window that disabled send while the compaction ran must learn that it ended
either way. A text thread's events stream reads the outcome back from the
journal and sends it only to a subscriber that asks with `compaction=1`, as
`contents=1` is asked for, because a client that decodes frames strictly would
refuse an event it does not know; a folder thread's turn stream carries it as a
frame of its own. On that same stream, an attempt's first streamed delta
journals `thread.text.attempt-updated@1` (outcome `streaming`, the first response
reference) and every later delta journals `thread.text.attempt-response-appended@1`
carrying only the reference it appended and the attempt's `updatedAt`, so
journal bytes per reply are linear in its length. Deltas inside a short burst
share one journal commit, folded ahead of any full attempt update in the same
transaction, so the store commits per burst rather than per token. A tool event journals `thread.text.attempt-tool-step@1` the same way
([Tool calls in text and folder threads](thread-view.md#tool-calls-in-chat-and-work)). The appended frame goes only
to a subscriber that asks with `appended=1`; every other subscriber still
receives each delta as a full `attempt-updated` frame read back from the
projection, which folds the references streamed so far onto the attempt. An opt-in
parameter the host does not know is ignored rather than refused, so a newer
client on an older host still streams: a bad value on a known opt-in is a 400,
but a future opt-in degrades to the frames it would have had without it. The receipt is
also on the inspector snapshot as
`latestCompaction`:

- `executor`: `{ kind: "host", providerInstanceId, modelId }`, or
  `{ kind: "runtime", driverKind, providerInstanceId, modelId? }`.
- `trigger`: `requested`, or `automatic` for a runtime's own compaction that
  Octant observed (below).
- `tokensBefore`: the window's occupancy before, with its accuracy: the latest
  usage report's `contextTokens`, a figure the runtime reported with the
  compaction (Claude's `pre_tokens`), or the host plan's estimate.
- `tokensAfter`: the occupancy the runtime or the replanned host request
  reports, or `pending` until the next usage report arrives.
- `tokensFreed`: `{ kind: "measured" | "estimated", tokens, accuracy }`, or
  `{ kind: "unknown", reason: "awaiting-next-report" | "not-reported" }`. It is
  `tokensBefore − tokensAfter`, never negative and never guessed; a
  compaction that freed nothing says so.
- `summary`: `{ visibility: "stored", summaryId, summaryTokens, throughTurnId }`
  on the host path, where the text is the existing `ContextSummaryContent`; or
  `{ visibility: "runtime-only" }` where the runtime keeps the text (Codex's
  item carries none).
- `usage`: the compaction request's own tokens and cost, as reconciled. A
  compaction that fails after the provider reported usage journals that usage
  with the failure, so the ledger and the spend ceilings count what was spent.

Refusals answer the command as the existing `ContextFailure` with a
`compaction-refused` category and one reason from the closed set above.

_Journaling._ All on the subject's `context-ledger` aggregate:

- A requested compaction journals `context.compaction-requested@1` (compaction
  id, subject, executor, the requesting principal's kind), then exactly one of
  `context.compaction-completed@1` (the receipt) or
  `context.compaction-failed@1` (compaction id, reason, whether the session may
  have changed).
- An automatic compaction has no command and no requester, so it has no
  `requested` event. The turn runner journals one
  `context.compaction-completed@1` with `trigger: "automatic"` under the
  `system` actor. Its compaction id is derived by the host from the thread, the
  turn, and the position of that compaction among the turn's compactions, so
  the same runtime notification seen again after a recovery maps to the same id
  and is journaled once. The turn is the provider send that saw it: the text
  attempt (a retry is a new one), the folder turn, or the checkout operation. A
  notification delivered twice within one turn carries the same event sequence
  and counts once. Its `tokensBefore` is the runtime's own figure, else the
  turn's latest usage report (only an upper bound once an earlier compaction in
  the turn came after it), else the session's occupancy read as a requested
  compaction reads it; a compaction with no figure at all is not journaled,
  because a receipt never guesses. Its `usage` is `unreported`: the runtime's
  summary request rode inside the turn, whose own usage reports carry it. A
  child run's compaction is not journaled, because a child's session is not the
  thread's window and no reader shows it. The request-then-terminal pairing, and
  the interrupted-request rule below, apply to requested compactions only.
- The host path also appends `context.manifest-created@1`,
  `context.summary-created@1` and `context.plan-created@1` as `#commitSummary`
  does today; the summary text stays subject content, outside the journal, where
  a thread purge erases it.
- A thread purge erases the thread's compaction events and keeps the rest of
  its ledger as host accounting. The surviving ledger events are renumbered
  contiguously in the same transaction, as journal compaction does, because the
  store verifier treats a per-aggregate version gap as corruption. Checkpoints
  that had passed the deleted events are pinned back to the journal head,
  because a checkpoint past the head is the same kind of corruption.
- Octant Harness appends `native-harness-transcript-compacted@1` to
  `native-harness-transcript`: the summary, how many of the transcript's turns
  it stands for, and how many turns ran before the first turn that reads it
  (every turn so far for a requested compaction, which the next turn reads;
  all but the running turn for one made mid-turn, which that turn reads
  itself, so the record allows a summary of every turn before its first
  reader; older records keep decoding). It summarizes
  the turns before the latest one, as many of the oldest as fit one request to
  the session's own endpoint with no tools, and nothing is journaled unless the
  summary came back. That request carries each message, tool call, tool
  result, and the earlier summary as at most 4,000 characters; a longer one
  keeps its opening and its end around a marker saying how many characters
  were left out, because a fresh text or folder session's first message carries
  the planned history with the person's request at its end. Earlier messages stay in the aggregate; resume and replay
  build requests from the summary and the turns after it, and a later
  compaction supersedes an earlier one. The model reads the summary behind a
  line saying how many of the session's first turns it stands for and that
  they are no longer shown in full, then that its task list and, in folder and checkout threads, the files on disk still reflect that work. A text session, which has
  no folder, is told only of its task list and is not asked by its summary
  request for files or changes. Because the lead keeps its task list only
  through `todo-write` calls, the summary carries the arguments of the latest
  successful `todo-write` in the summarized turns verbatim, clipped the same
  way when longer than 4,000 characters (or the list the earlier summary
  carried), instead of trusting the model to restate it. The
  same compaction runs automatically mid-turn when a request in any thread would
  otherwise lose whole exchanges (see the native harness loop). A fork copies the latest compaction
  its source had read by the turn it was forked at, including one made
  part-way through that turn, rewritten for the fork's folder and secrets like
  the messages, so the fork reads what its source read then and never a summary
  of a turn it does not contain. Only
  a checkout connection offers `compact`: the host compacts a text or folder
  thread's planned history, and the next message after that compaction
  rebuilds a fresh session from it instead of continuing the old one.
- The thread's timeline shows a compaction divider from the completed event.
  Everything above it stays visible, searchable and exported. The compaction
  state read carries every completed receipt, oldest first
  (`completedCompactions`), and the window draws one quiet labelled rule per
  receipt, in the muted text and rule colours with no accent, in every thread. It sits before the first row that ended after the compaction
  completed, so a requested compaction falls between two turns and a runtime's
  own sits ahead of the reply it happened in (a folder thread's rows carry a time only on
  the person's messages, so there it falls before the next message of theirs).
  A compaction older than the loaded history is not drawn until that history
  loads. Each pane asks the host about its own thread, so a split workspace
  shows every pane its own dividers, active or not, and no pane draws another
  thread's; a pane asks again when its rows change.
- A completed compaction marks a runtime's session `compacted`, so the window
  breakdown goes `uncounted` with that reason under the existing rule. Within
  a turn, the runner that sees `context-compacted` reports the turn's later
  usage as `compacted`. Across turns, a checkout turn that resumes a session stops
  carrying the previous turn's counted copies when the ledger records a
  compaction after that turn's last usage report in journal order (not by the
  events' clocks, which can tie): a completed one, or a failed one that may
  have changed the session. That check comes first: a runtime whose last report
  of a turn is its own breakdown (Claude Code) carries no `sentContext`, and the
  journaled compaction still makes the next turn `uncounted` / `compacted`
  rather than `history-unknown`. A runtime's automatic compaction inside a turn
  lands before that turn's closing usage report, and the runner marks that
  report `compacted` (a runtime-owned breakdown gets the field added) when the
  turn had Octant-sent copies to uncount or the runtime reported its own
  categories, so the next turn carries it. When neither the session nor the turn holds any such copy,
  the breakdown stays `counted` with no sent parts, because nothing is left to
  uncount.
- A request with no terminal event when the host starts is closed as
  `context.compaction-failed@1` with `interrupted`; for a runtime executor the
  session may have changed, and the next usage report shows what it holds.

_Provider seam._ The extension is plugin-shaped: the server reaches a runtime
only through `@octant/provider-sdk`, never by sending `/compact` text or a
Codex RPC itself.

- `ProviderCapabilities` gains `sessionCompaction`, one of `supported`,
  `unsupported` or `unavailable` for each of `chat`, `work` and `code`; absent
  means unsupported in every thread. A connection acquired for a binding whose
  sessions the runtime cannot compact has no `compact`. The direct endpoints
  claim `code` only, because Octant Harness keeps a checkout session's transcript
  and the host plans text and folder history.
- `ProviderConnection` gains an optional
  `compact({ sessionId, compactionId })`, which resolves when the runtime
  reports the compaction ended, with
  `{ kind: "compacted", tokensBefore?, tokensAfter? }`,
  `{ kind: "refused", reason }` (`runtime-version-unsupported`, `no-session`,
  `turn-running` or `nothing-to-compact`, all decided before the runtime is
  asked anything) or
  `{ kind: "failed", message, sessionMayHaveChanged }`. A failure says
  `sessionMayHaveChanged: false` only when the adapter can attest it, as Pi's
  `compaction_end` without a `result` does, a Codex run that reports its own
  failure before completing its compaction item does, and an Octant Harness
  summary that never came back does. An adapter that cannot tell says `true`:
  Claude reports a failed compaction only as `compact_result: "failed"`, with
  no word on the session's state, so a failed Claude compaction is recorded as
  one that may have changed the session. A connection without `compact` cannot
  compact. Octant Harness implements it over its transcript.
- One normalized runtime event, `context-compacted`
  (`trigger: "requested" | "automatic"`, optional token figures), is emitted by
  each adapter that observes a compaction: the Codex item when it completes,
  Claude's `compact_boundary` (`requested` only while the connection's
  `compact` waits on it; a `/compact` the person typed into the session is the
  runtime's own, `automatic`), Octant Harness
  once its marker is journaled (`automatic` when its loop compacted to fit a
  request mid-turn), `requested` for OpenCode while the connection's `compact`
  waits on its `session.compaction.ended`, and, as `automatic`, OpenCode's
  other compactions. Pi and Oh My Pi distinguish a completed `compact`
  request from the runtime's own compaction. Vibe and Antigravity each report one
  requested boundary on [profile-specific proof](runtime-acp.md#google-antigravity).
  OpenCode may announce one compaction
  under more than one of its names, so its adapter reports the first since the
  latest usage report. A
  checkout turn leaves the event out of the turn's own events. It replaces the
  per-driver `windowCompacted` flags as the source of
  `promptRetention: "compacted"`: an adapter's usage reports say only whether
  the runtime keeps each prompt, and the turn runner journals the compaction,
  so a runtime's automatic compactions get the same receipt. Provider payloads
  stop at the adapter.
- The provider-sdk conformance harness checks that a driver claiming
  `sessionCompaction` implements `compact`, emits `context-compacted` with
  `requested` before it resolves, and leaves the session resumable, and that a
  driver without `compact` does not claim the capability
  (`runSessionCompactionConformance`, per binding; the lifecycle harness also
  refuses a claim the acquired connection cannot honor). A claim of
  `unavailable` must refuse as `runtime-version-unsupported`. A connection
  refuses a turn while its compaction is pending: Codex would queue the turn
  behind the compaction and read the compaction's report as the turn's, and
  Claude would take the `/compact` result as the turn's reply. A fixture that
  can hold its runtime's compaction open has the harness check it.

The host path for text and folder threads on a direct endpoint does not use the
connection's `compact`: their history is the host's, so `ContextHarnessService`
compacts the plan, and the next turn's fresh session receives it.

_UI._ The server says per thread whether compaction is offered
(`compaction: { status: "available" } | { status: "refused", reason }` on the
context answer), and the renderer never decides it. A checkout thread has no
context plan, so its inspector read answers `not-planned`; the window instead
reads `GET /api/context/compaction?aggregateType=…&aggregateId=…`, which answers
every thread kind with the same `compaction` decision `compact-session` makes,
the thread's `latestCompaction`, and, only while compaction is offered, the
`executor` that would compact, so the confirm can name where the conversation
goes before the person agrees. It authenticates the window and answers only one
that can open the thread, as the command does; a device the host's own person paired is answered as a window is, and any other device session is passed through and refused `remote-client`. The window reads it when the thread opens,
when its mode's navigation feed moves (turns starting and ending), and every
1.5 seconds while a compaction runs, because the folder and checkout streams do not
carry the outcome to the meter; it asks the inspector again once a compaction it
watched has ended.

- The context popover's footer gets a secondary **Compact session** button
  beside its existing action. The inspector gets the same button beside
  Rebuild, and its `compact-range` remedy runs the same command, labelled
  Compact session; choosing a range is not offered.
- A permanent refusal (`runtime-cannot-compact`,
  `runtime-version-unsupported`, and `remote-client`,
  which no window on a paired device can change) hides the button, and the inspector leaves the
  `compact-range` remedy out; every other refusal (`turn-running`,
  `compaction-running`, `provider-unavailable`, `no-session`,
  `nothing-to-compact`, `spend-ceiling-reached`, `mode-disabled`,
  `project-unavailable`, `model-options-unsupported`, `thread-paused`) disables
  it with the reason as its tooltip and its accessible description.
- The confirm uses the shared alert recipe. Title: "Compact this session?" Body,
  two sentences: "From the next message the model sees a summary and the latest
  messages; the full history stays in this thread. Compacting sends the
  conversation to {model} and uses tokens." The model is named as the composer
  names it ("Atlas Large"), or the provider when no model is known: "Atlas ·
  Atlas Large" beside the composer's "Atlas Large" was two names for one model.
  It does not name the runtime that writes the summary: a six-line confirm
  naming a part the person never chose read as fine print. Actions: **Compact** and Cancel.
- While it runs, the popover reads "Compacting…", the composer's send is
  disabled with "Compacting session" as the reason, and no new turn starts.
  The server enforces the last part, not the window: a text thread send, rewind, retry,
  resume or delivered subagent result is refused `waiting`, a folder turn
  `stale`, and a checkout turn `waiting`, with "This session is being compacted.
  Send again when it finishes." A subagent result, and a usage-limit
  continuation the person opted into, wait the compaction out instead of being
  spent: each is offered again as soon as the compaction ends. A checkout turn
  refused `waiting` defers the result or continuation on that refusal, even
  when the compaction has already ended by the time the refusal arrives. A
  message queued on the thread waits too: the queue reads the thread as busy
  while it compacts, as it does while a turn runs. The two cannot
  interleave the other way either: a turn or a resumed attempt counts as
  running for compaction from the moment it is queued (a checkout turn: from the
  moment it passes the compaction check) until it is accepted or launched,
  because it reads the conversation it plans from, or the session it resumes,
  while it is prepared (a text turn journals its plan before its attempt), so a
  compaction can neither be planned over nor commit a summary the turn never
  read, and a runtime is never asked to compact a session a turn is resuming.
  The held send points to the "Compacting session" note as its description.
  If the compaction-state read fails while a compaction runs, the window keeps
  the running answer and asks again, more slowly each time; after five failed
  reads in a row (a host that went away, or a window that lost the thread) it
  stops holding send and reads "The host stopped answering, so compaction
  status is unknown. It may still be running, and sending is blocked until it
  ends."
- The result line, in the popover and the inspector (and on the
  timeline divider): "Compacted · 41.2K freed · summary by Codex", "Compacted ·
  freed amount shows after the next reply · summary by Codex", "Compacted ·
  freed amount not reported · summary by Codex", "Compacted · nothing freed ·
  summary by Codex", or "Couldn't compact: {reason}." A runtime's own
  compaction reads "Compacted automatically by Codex · 41.2K freed", "Compacted
  automatically by Codex · nothing freed", or, when the runtime reported no
  amount, "Compacted automatically by Codex": nothing revisits that receipt, so
  the line promises no later figure. A completed line names
  who wrote the summary and ends without a full stop; a failure is a sentence
  and ends with one, and one that may have changed the session adds "The
  session may have changed; the next reply shows what it holds." A refused
  request reads "Couldn't compact: {reason}." until the server offers
  compaction again. It is
  announced through the meter's live region, only for a compaction the window
  watched end, so a result already there when the thread opens is shown, not
  announced.

_Failures._

| What happens                                                                                                       | Result                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                         |
| ------------------------------------------------------------------------------------------------------------------ | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| A turn is running, or another compaction is                                                                        | Refused before anything is journaled; the same `compactionId` returns the compaction already under way.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                        |
| The runtime reports failure (Pi with no `result`, Claude `failed`)                                                 | `failed` (`runtime-failed`), carrying the adapter's `sessionMayHaveChanged`. Unchanged (Pi) reads as nothing changed and the person can retry; may-have-changed (Claude today) says so, and the next usage report settles it.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                  |
| The host summary request fails                                                                                     | `failed` (`summary-failed`); nothing changes, and the person can retry.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                        |
| The host summary is not smaller than what it replaces                                                              | `failed` (`summary-not-smaller`); nothing changes.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                             |
| A pin, an exclusion, or the thread's provider or model changes while the host summary is being written             | `failed` (`context-changed`); nothing is committed, and the person can compact again. A provider or model change is journaled on the thread, so the context ledger's version is not the only guard.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                            |
| The request times out                                                                                              | `failed` (`timed-out`). A host summary call is cancelled on the existing maintenance timeout (30 seconds) and nothing changes. A runtime compaction gets the inactivity bound a checkout turn has (the stalled-turn setting, 30 minutes by default; not built yet for compaction, which is still bounded at a fixed five minutes whatever the setting says), because it is a model call over the whole session that streams nothing until it ends. It is then interrupted and the session stopped: Codex runs the compaction as a turn of its own in an app-server other sessions share and keeps running it after a stop, so only its `interrupt` ends it before a later turn would queue behind it; Claude and Octant Harness refuse an interrupt with no turn in flight, and the stop ends theirs. It is recorded as one that may have changed the session. |
| The runtime refuses after the request was journaled (its install changed, Octant Harness finds nothing to compact) | `failed` (`runtime-failed`); the adapter decided before asking, so nothing changed.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                            |
| The session cannot be opened (the checkout or folder is gone, the window lost access to it, the resume fails)      | `failed` (`subject-unavailable`); the runtime was never asked, so nothing changed.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                             |
| The runtime lacks the request (older Codex, OpenCode, Pi, Claude)                                                  | Refused `runtime-version-unsupported`, and the capability reports `unavailable` for that install.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                              |
| The provider is disabled, signed out or over a spend ceiling                                                       | Refused `provider-unavailable` or `spend-ceiling-reached`.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                     |
| Threads of its kind are turned off while compacting                                                                | A runtime that reports success has changed its session, so the compaction is journaled `completed` and the thread stays unusable until they are turned on again. Only an interrupted or unknown outcome is `failed` (`subject-unavailable`), marked as one that may have changed the session. A host summary that has not been committed is dropped and recorded `failed`.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                     |
| The thread is deleted while compacting                                                                             | The result is discarded and the request ends `failed` (`subject-unavailable`), because an ordinary delete keeps the ledger until a purge and a request left open would read as running. Usage the provider reported is still journaled, because the request was spent; the thread's purge erases the compaction and keeps that usage.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                          |
| The host restarts mid-compaction                                                                                   | Recorded as `failed` (`interrupted`); for a runtime the line says it may have compacted, and the next usage report settles it.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                 |

## Held standing context

A provider that keeps its own conversation (`conversationOwnership: "provider"`:
Claude Code, Codex, OpenCode, Pi, Oh My Pi and ACP agents) records every user
message it is sent and sends it again with every later request. Octant's turn
prompt is therefore built to be appended, never rewritten:

- **Reuse and resume.** A retained runtime is reused only for an identical
  task, instance, executable, home, root, mode, model, policy, auth mode and
  tool catalogue; any mismatch cold-resumes. Resuming a native session file
  needs a header matching the session and root; a missing, ambiguous or
  cross-Project history refuses before any input is sent. A follow-up on
  another model resumes the native session only when the driver reports model
  switching; otherwise a fresh session starts with a disclosed handoff.

- **Framing.** `renderProviderContextSections` writes each context block as a
  `<octant-context kind="…">` section of plain text, in the order given. A
  channel that already marks its content as Octant's carries Octant's own
  instructions as plain paragraphs instead (`renderContextBesideRequest`),
  because a per-block tag there repeats the channel and its kind means nothing
  to the model; material keeps its sections, where the kind says what the text
  is and that the person did not write it. The
  framing holds nothing but the blocks' own text, so the same blocks render to
  the same bytes every turn. A block's text cannot open or close a section:
  `<octant-context` and `</octant-context` inside it are written with `&lt;`.
  This replaced a single JSON array of every block, which put escaped JSON at
  the head of every recorded user message.
- **Beside the request, not inside it.** Where the runtime offers a channel
  for context apart from the message, the message is only what the person
  typed, so the runtime's own transcript and thread titles show the request
  rather than Octant's tags. Context still enters the conversation as appended
  messages, never through a system prompt or a tool list, so it never changes
  the cached prefix of earlier turns.
  - _Codex_ 0.140.0 and later: `turn/start.additionalContext`. Octant's own
    instructions (`instructions`, `turn-instructions`) go as one
    `application` entry of plain paragraphs, which Codex records as a
    developer message; skills
    and material go as one `untrusted` entry, a user message, so third-party
    text keeps the user-level authority it had inside the request. Codex sends
    an entry only when its value changed, which can skip only a value that is
    already the latest of its kind in the thread; a compaction clears both the
    entries and that memory. A turn that restates the context always sends the
    material entry, headed by the revision of the whole context and saying it
    replaces earlier material entries, even when no material remains: a
    restatement that left it out kept the withdrawn copy as the latest value,
    so a skill deselected and then selected again matched it and was skipped. 0.130.0 accepted the field and dropped it, so an
    older install keeps the context inside the request.
  - _Claude Code_ 2.1.211 and later: the `UserPromptSubmit` hook, carrying
    Octant's instructions as plain paragraphs and the rest as sections. Claude
    Code shows the context to the model as a reminder in the same user turn,
    records it beside the message, and keeps it across resume. It saves hook context
    over 10,000 characters to a file and shows only a preview, so the context
    goes there only while it fits; otherwise Octant's own instructions go there
    if they fit and the rest stays inside the message. The hook is used only
    where it is known to run. Turning the person's own hooks off sets
    `disableAllHooks` in the session's flag settings, which on 2.1.211 skips
    settings-file hooks and still runs Octant's SDK hook (measured against a
    local stand-in endpoint); on a later release with the person's hooks off,
    the context stays inside the message. A managed policy can still skip every
    hook, so the hook confirms each message whose context it handed over. A
    turn whose context it never confirmed reports no prompt retention, so the
    held record sends that context again, and the session frames its context
    inside the message from then on.
  - _Every other runtime_, and Codex or Claude Code below those releases:
    the sections, then `Current request:` and the request, in one message
    (`renderProviderTurnPrompt`). Octant Harness instead makes `instructions`
    and `skill-instructions` its system prompt, followed by
    the person's own instructions (`person-instructions`, `harness-instructions`,
    `project-instructions`, `orchestration-instructions`), then
    `review-flows` and last the repository's own files
    (`repository-instructions`, in a section that says whose they are;
    [Octant Harness](native-harness.md#repository-instruction-files)), and
    renders the rest this way.
  - _Measured_ against local stand-in endpoints (Codex 0.120.0 through
    0.164.0; Claude Code 2.1.211 and 2.1.318): placement, persistence across
    resume and compaction, size limits, and that consecutive requests share a
    byte-identical prefix apart from the newest turn.
- **Only what is new.** Standing blocks (`instructions` and
  `skill-instructions`, which carry Octant's instructions and skills,
  `person-instructions`, `harness-instructions`, `project-instructions` and
  `orchestration-instructions`, the person's own instructions for Octant,
  keyed so an edit is a revision, `review-flows`, which Octant writes from the
  person's [review flows](review-flows.md#how-a-turn-receives-it) under one
  fixed key (`octant-review-flows`) for a coordinator and for a worker started
  with a flow, `project-memory`
  and `work-item`) that the session
  already holds are left out of the turn; per-turn blocks (messages, summaries,
  mentions, issue context, handoffs, and `turn-instructions`, Octant's
  instructions for one turn alone) are always sent. A new session, including
  one started afresh after a refused resume, gets everything once. A standing
  block that Octant re-reads every turn, such as a folder Project's status file,
  carries a `key`: a newer version under the same key is sent and appended
  after the older one, which counts as a revision rather than a withdrawal, so
  nothing else is restated. When a held standing block is no longer part of
  the turn's context at all (a deselected skill, or review flows the person
  deleted or turned off for the Project), the whole context is sent
  again behind a fixed note that it replaces all earlier Octant context, so a
  stale copy never stands alone. The review flows block names roles and never
  models, so a change to a role's models sends nothing. The rule is
  `providerTurnContextDelta` in
  `@octant/provider-sdk/thread-conformance`.
- **Orientation and order.** Every thread on every provider opens Octant's
  instructions with one fixed orientation block per binding
  (`apps/server/src/orientation/octantOrientation.ts`). It says the model runs
  inside Octant and the person reads rendered replies in its window, what the
  thread is for, that Octant's tools describe themselves and that refusals are
  reported rather than worked around, and how decision and follow-up blocks
  appear. It names no tool, folder, provider, date or person, and leaves what a
  thread may touch to the runtime's tools and Octant Harness's mode line. Codex
  and Claude Code bring prompts written for a terminal, and before this nothing
  told the model it was inside Octant. Octant Harness, whose endpoint models
  bring no prompt of their own, adds one fixed About Octant block to its
  standing instructions, between its core rules and the mode line
  (`apps/server/src/harness/nativeHarnessInstructions.ts`): what Octant is, what
  text, folder and checkout threads may touch, Projects and the board, that a completed
  turn is not proof of delivery, access levels and read-only Plan access,
  Project memory, skills, Canvas, and helper agents. It is the same text in every thread and names a tool only as "when offered", so it holds whether or
  not a memory, skill, Canvas, or helper-agent tool is in the session and never
  moves the cached prefix. The instructions then follow one order
  in every thread: orientation, the reply formats it introduces, the thread's own
  rules (a folder thread's folder rule, document delivery, the status file), tool notes,
  and finally anything for the current turn alone.
- **Rules follow the tools the session can call.** A block that describes an
  app tool (the Canvas delivery rule, the Browser and Computer notes, and the
  routing lines) names that tool, and a driver whose session cannot call it
  leaves the block out. A routing line says only where an Octant tool replaces
  a path the runtime would take on its own: `octant_apple` and `octant_android`
  instead of Simulator.app or an emulator window, `octant_terminal` instead of
  a backgrounded shell command, `octant_pull_request` and `octant_github`
  instead of `gh`, and `octant_agents` when work should run on another
  provider or model or where the person can watch it. Each is sent only when
  its tool is offered, and every line stays under 240 characters
  (`appToolHostLines.test.ts`).
  Codex needs this: a thread keeps the tools it started with for good, since
  `thread/resume` accepts other tools and ignores them, and nothing reports
  them back (0.164.0 against a local stand-in endpoint). The Codex driver
  records the thread's starting tool names and definition fingerprints in its
  resume cursor, so a resume after a restart still knows them. A cursor written
  before the name record keeps every rule; one without fingerprints requires
  explicit text-handoff continuation before offering nonempty tools. Without it, a tool first offered later in a thread was described to a
  model that could not call it.
- **Standing text stays fixed.** Anything that varies from turn to turn is a
  `turn-instructions` block or a keyed block, never a change to a standing
  instruction's text. Changing that text withdraws the held block, which
  restates the whole context, and in Octant Harness, where instructions form
  the system prompt, it invalidates the provider's cached prefix for the whole
  conversation. The status file's take-stock request once lived inside its
  standing rule and changed it whenever the status crossed a staleness or date
  threshold. Octant Harness sends the advisor's redirect and today's date (UTC,
  which Codex and Claude Code supply themselves) the same way, as one-turn
  instructions outside its system prompt.
- **When a block counts as held.** The server keeps one record per provider
  session id (`apps/server/src/providers/heldTurnContext.ts`), which the turn runners consult before sending. A block counts as held only
  after a turn that carried it reported `completed` on that same session, with a
  usage report saying the runtime keeps its prompts (`promptRetention: "kept"`):
  a failed or interrupted turn may never have reached the runtime's history, and
  an adapter that cannot say what its runtime keeps (ACP agents today) reports
  no compaction either, so its sessions are sent the standing context every
  turn. A
  failed or interrupted turn that restated the context leaves the session
  holding nothing, because the runtime may still have kept that restatement
  (Claude reports usage before a failed result), and it supersedes what was
  held. Likewise a failed or interrupted turn that sent a newer version of a
  keyed block leaves that key unheld, since the runtime may have kept the newer
  version: were the status file restored to the held text, leaving it out
  would let the newer one stand. A session opened by `start` holds nothing. A compaction, automatic
  (`context-compacted`, or a usage report with `promptRetention: "compacted"`)
  or requested, drops the record, because the runtime keeps only a share of
  earlier prompts Octant cannot see. The record is kept in the host data
  directory (`providers/held-turn-context.json`, owner-only): provider session
  ids and SHA-256 digests of standing blocks and their keys, never their text, for at most the
  256 most recently changed sessions. A resumed session's first turn after a
  restart therefore sends only what is new, as the runtime's own history
  survived the restart too. Every change that drops a holding (a fresh start, a
  failed restatement, a compaction) is written synchronously before the next turn is sent, and a write
  that fails removes the file; a missing, unreadable, or malformed file holds
  nothing, which costs one extra copy, never a missing one.
- **What the journal and meter say.** The text and folder context plans still list
  a held block as included: it is in the window, delivered by an earlier turn. A
  checkout turn's window breakdown counts only the copy this turn actually sent, so
  `octant-instructions` and `skills` grow when they change, not every turn.

Turn usage keeps the provider's cache-read and cache-write counters
(`cacheReadInputTokens`, `cacheWriteInputTokens`), so the effect is measurable
on the existing turn metrics: on a multi-turn Claude or Codex thread, each
later turn's uncached input no longer carries the standing context again.
`apps/server/src/providers/heldTurnContext.benchmark.test.ts` measures it on a
real checkout session (opt-in, it spends the signed-in account's turns): the same
four Plan turns, with a resume before the third, are run once sending the whole
standing context every turn and once sending only what the session does not
hold, and each turn's time to first text, turn time, input, uncached input,
cache hit, and standing characters sent are printed side by side. No figures
are recorded here until that run has been made on a maintainer's machine.

Agent runs and host-owned conversations (direct endpoints, the native harness,
Ollama) are unchanged apart from the framing: a host-owned conversation is
rebuilt from the journal every turn, and the native harness carries
instructions in its system prompt.

## Stop reasons

A completed runtime event may carry an optional stop reason. `max-tokens` means
the reply was cut off because the output limit was reached. `content-filter`
means the provider stopped the reply on a content filter. The field is absent
when the runtime did not say why the turn ended; absence is not a normal
finish guessed into a reason.

Chat Completions maps `finish_reason` `length` to `max-tokens` and
`content_filter` to `content-filter`. The Responses protocol maps
`incomplete_details.reason` `max_output_tokens` and `content_filter` the same
way. The Messages protocol maps `stop_reason` `max_tokens`, and `refusal`
(its safety classifier stopping the reply) to `content-filter`; an ACP prompt
result's `refusal` names the agent declining to continue, not a filter, so it
leaves the field absent; Google Antigravity's refusal, when the CLI's quota
reading confirms a spent quota, is a usage-limit failure instead ([Interrupted
and usage-limited turns](#interrupted-and-usage-limited-turns); maintainer
decision, 2026-12-13). Claude's result
`stop_reason`, Pi's assistant `stopReason` of `length`, OpenCode's step
`finish` of `length`, and an ACP prompt result that names one of those
strings, map when the protocol reports them. A local runtime's `done_reason`
of `length` maps the same way. Codex's turn status does not say the output
was cut off, so its completed event leaves the field absent.

A turn record's stop reason is `max-tokens` when the completed event carried
that reason. The per-turn detail says "Cut off at the output limit". The
transcript shows a quiet note with Continue, which drafts a follow-up into
the composer and sends nothing until the person does.

An interrupted checkout turn says who stopped it by one record. A Stop command
journals `conversation-turn-stop-requested` ahead of the `interrupted` result,
whether it reached a live turn or a start still preparing, and it is written
once even when the runtime had already taken that start on. The record's actor
is whoever stopped the turn. Only a person's record, from this computer or a
device of theirs, reads as "You stopped this turn". For a Stop that an agent's
tool, Navigator or the host gave, the turn's own reason says that Octant, an
agent or another computer stopped it. A running turn's stream carries the
record without its actor, so that sentence wins over it. The host's own
interrupt of a turn a workflow step claimed writes no marker, so the transcript
and the step both read it as cut off by its owner ([Interrupted and
usage-limited turns](#interrupted-and-usage-limited-turns)).

Mistral Vibe reports usage from 3.0.3, with later releases unverified.
An older release reports `unsupported` and its turns stay unreported.
Every other ACP agent reads ACP's standard usage from its
prompt reply ([Provider runtimes](runtime-acp.md#usage-an-acp-agent-reports)).
A driver declares usage
`unsupported` only when it never reports usage for that instance, because a
spend ceiling leaves such a provider's unreported turns out (below); one
response without usage is not that evidence, so a runtime observed per turn
(the local Ollama runtime, a compatible endpoint) keeps its earlier value
instead. Pi and Oh My Pi accumulate usage, including cache reads and
writes, from completed assistant messages. OpenCode reports input apart from
cache reads and writes, so its mapper adds them into `inputTokens` like the
Claude and Pi mappers do; that follows OpenCode's own token accounting and has
not been checked against a live OpenCode run.

Native text, folder and checkout resume acknowledgements may omit an unchanged resume
cursor. The host retains the already-admitted cursor in that case and persists a
replacement when one is returned. A changed session identity or an initial native
session without a recoverable cursor still fails closed; no transcript replay or
replacement conversation repairs the missing identity. A follow-up on another model of
the same provider instance resumes the same native session only when the driver
reports the `modelSwitch` capability; the resume carries the thread's current
model and the turn records it on the session. A provider that cannot carry the
session on to another of its models starts a fresh session with the same
disclosed provider-switch handoff instead of refusing the turn, so a model
swap never wedges a thread on a refusal the person cannot act on. Claude resumes only a session
whose identity (provider instance, Octant session, SDK session, Project root,
authentication) this host recorded; the identity is journaled
(`claude-resume-identity`), so a host restart keeps an existing thread
resumable and compactable. A removed identity or a removed provider stays
refused as `stale-resume` after a restart. A reconfigured provider keeps its
identities, as it did within one host lifetime; the resume checks (instance,
authentication, Project root, account directory history) still decide. A
thread purge erases the identity of the session the thread recorded. A folder or checkout thread started from a provider session begun outside Octant journals
that session's earlier conversation once, bounded, under its own
`native-session-history` aggregate in the adoption's unit. Ordinary follow-up
turns in the same native session and usage reads never fold it, so it is never
sent back to the provider that already holds it and is never billed; fork,
provider-switch, and rewind handoffs carry imported session messages (both
adopted `native-session-history` and imported `thread-terminal-session`,
including across same-Project fork ancestors) chronologically ahead of native
turns within the shared handoff budget and with honest imported provenance.
Replay and thread search read it, and a thread purge erases it
([Imported history](runtime-claude.md#imported-history)). Codex restates the model and its
reasoning effort on each turn, and Claude resumes the SDK session under the new
model. A change of
provider instance starts a new session with a provider-switch handoff in checkout threads
(below) and, where the new provider keeps its conversation in a session of its
own, in text and folder threads ("Text and folder handoff", below). A started thread's model picker offers its own provider's models only where its
next turn will accept them, and every other provider. A text or folder thread
whose own provider is gone is offered every provider.

**Original inputs in continuations.** Child delegation, provider/model switches,
rewind, folder and checkout forks, text branches and checkout fork merge-back preserve
original user inputs separately from the selected conversation text. Only the
modes that support each action may supply inputs. A source reference names the
original thread, Project where known, attachment identity, display name, media
type, length and digest. Repeated matching references select one original before
input bounds; conflicting metadata for the same identity refuses the selection.
A nested fork or branch retains that identity instead
of pretending the receiving thread owns the original bytes. Each destination
reopens the existing attachment store, checks current source and destination
scope, verifies exact bytes and observes the target model's attachment support.
It refuses a missing, changed, unsupported or revoked input before provider send;
no description, transcript excerpt or model summary substitutes for the original.
Only an explicit text-only choice may omit original inputs, and its receipt names
those omissions. A text-only selection retains at most eight individual input
references and counts additional omitted inputs within the bounded 384-input
source selection; unavailable original metadata is marked unknown rather than
inventing filenames or a count. Those unlisted or unknown originals cannot be
restored by upgrading the same admission: a fresh handoff must select them
explicitly. New-turn inputs and retained product feedback share the provider's
attachment bound; an oversized pending feedback batch stays pending.

The bounded manifest lives in the receiving thread's existing purgeable attachment
scope. The journal stores its identity, digest, purpose, policy and counts, without
filenames or bodies. A recovered admitted turn reopens that manifest rather than
selecting replacement originals. Source deletion or Project movement refuses later
preserving sends; destination purge removes its manifests. A successful native
fork or rewind keeps the runtime's own input state and does not duplicate those
attachments in a text handoff. Ordinary follow-ups in an existing native session
keep their existing turn-only attachment behavior. These references grant no
filesystem, Project, execution or native-writer authority.

**Provider-switch handoff (checkout threads).** A checkout turn whose last recorded session
belongs to another provider instance on the same checkout starts a new session
on the thread's current provider; it never resumes or names the previous
session to the new provider. The exception is a person's move to another
account of the same provider whose session can be carried (see **Move to
account** under [Providers](../architecture.md#providers)): the turn resumes the copied session
under its new session id and journals `account-move-native-session` instead of
the text below, and a recovered start that disclosed that and can no longer
carry it refuses. The turn carries a disclosed text handoff built by
the same selector that admits a child's parent context
(`admittedParentCodeContext`, purpose `provider-switch`): the thread's own
accepted prompts and completed replies, at most 24 blocks of 4,000 characters
including the summary block, and, when the probe reported the target model's
context window, capped to half of it (estimated at four characters per token)
so a switch to a small-context model does not overflow its window, each
attributed to its provider and model, with
the thread's taint and every omission counted (earlier messages, purged or
oversized bodies, empty bodies, unfinished replies, attachments, truncation).
Reasoning and tool bodies are never read. Original user inputs are admitted
separately under **Original inputs in continuations** below. The switching turn's
own prompt is excluded from the selection because it is sent as the prompt.
The host checks that what the selector returned is this thread's in this
Project before using it.

The handoff is journaled on the turn's operation as `context-handoff-attached`
when the new session is ready and before the prompt is sent: the previous and
new provider, model and session, the counts and taint, a content-store
reference to the exact blocks sent, and fixed `nativeSessionTransferred` and
`hiddenReasoningTransferred` values of `false`. A start recovered after a
restart reads that record back instead of selecting again, so it sends the
handoff first disclosed and journals no second one; a recovery after the new
session was recorded sends the journaled handoff again with the prompt, since
the provider may never have received it. A selection that changed since the
record refuses. The conversation page carries a summary of the record on the
turn (`handoff`), and the transcript shows what was handed over and that hidden
reasoning, tool activity and the previous session did not transfer. While the thread's selection names a provider other than the one its session
is on (the provider of its last finished reply, or of a later switching turn
whose handoff was journaled, which happens only once the new session is
ready), or names another model of the same provider whose driver cannot carry
the session on to it, the composer says the next message starts a new session with a
handoff, as the transcript's own boundary drawn above the box
([Thread view: Context handoffs](thread-view.md#context-handoffs)). A move to
another account of a provider whose session can be copied between accounts
(Claude Code) is the exception: the session may be copied into the new account
on that turn, so the boundary says the conversation continues there and goes
as text only when the copy cannot be made. Between two accounts of any other
provider the host never tries a copy, and the boundary says a new session
starts from text: the account session carrier keeps the text handoff for
every provider `providerCopiesSessionBetweenAccounts` does not name, so what
the window said beforehand and what the host does cannot drift apart when a
driver learns to carry a session.

**Fork handoff (checkout threads).** A fork's first session (no session recorded on the
fork yet) carries the source's conversation through the fork point, never
past it. When the fork's provider instance and model can take up the
source's own session there (the Octant Harness, `seedCodeForkHarnessSession`,
below; Claude Code when the fork works in the source's own folder, since its
sessions are kept per folder, see [native session anchors](#native-session-anchors);
OpenCode, Pi and Oh My Pi in the source's own folder and mode),
the fork resumes that copy and is sent no text. Otherwise, including
every fork onto a provider instance other than the one that wrote the fork
point, it reads the source through the same selector (purpose `fork`,
bounded `throughOperationId`): the source's accepted prompts and completed
replies up to and including the named turn, with the same bounds,
attribution, taint and omission counts, bounded by the fork's own model
window when the probe reported it, as for a provider switch. The named turn must be found or the
read refuses (`source-point-unavailable`); a whole-thread read refuses when
the thread moved during the read, but a read through a fork point covers only
settled turns, so the source running a later turn does not refuse it. The
host re-reads the source's record, authorizes the sending window against the
source's Project, and requires the source to be in the fork's Project before
reading, then checks that what came back is that thread's.

Either way the turn journals `context-handoff-attached` before the prompt is
sent, with the fork origin and the fork's provider and model: reason `fork`
with the counts, taint and a content reference to the exact blocks sent, and
fixed `false` native-session and hidden-reasoning values; or reason
`fork-native-session` with `nativeSessionTransferred: true` and no content.

<a id="native-session-anchors"></a>**Native session anchors.** A runtime's
`completed` event may name where the turn ends in its own session
(`nativeAnchor`): Claude Code reports the transcript id of the turn's last
assistant message, Codex its turn id, OpenCode, Mistral Vibe and Antigravity their last
assistant message's id. Pi and Oh My Pi record the id of the last entry
written to the session file. The host journals the anchor on the turn's
completed `operation-state` (an additive field, absent from older turns).
A driver that copies its own session offers `forkSession` in the provider
SDK; the host asks it, for a fork's first session or a rewound thread's next
one, with the kept turn's recorded session and anchor, and resumes the copy
it returns. The driver returns nothing when the copy cannot be exact: Claude
Code copies only for the source's own folder, mode and sign-in, because
resume looks for a session under its folder in the account's directory;
[OpenCode](provider-runtimes.md#opencode-subagents-strict-and-sessions)
uses its fork route in the same folder and mode. Pi and Oh My Pi copy the
session file through the anchor for the same folder, mode and model.
[Antigravity](runtime-acp.md#google-antigravity) uses the same folder and
mode and also binds the model and account before copying.
[Mistral Vibe](provider-runtimes.md#mistral-vibe-surface) also requires the
same instance, mode and model. It can relocate a verified child into a new
managed worktree in the same repository using the matching 3.2.0 companion.
The rewind preview checks the kept turn's model for drivers declaring
`forkRequiresSameModel`. A cross-checkout text handoff keeps the selected
messages and adds bounded context in the framing block. This can include
relative file names and change counts at that reply and an active objective
and unmet criteria last updated by the start of the selected turn. It sends
no later objective, check commands, tool output, new grants or file contents
from the checkout. Paths must be resolved again at the destination.
The copy is made before the prompt is sent, so any refusal or failure falls back
to the text handoff, and the journal, file checkpoints and transcript are
the same either way: the rewind's own record still removes the turns, and
files go back only through Octant's checkpoints (the SDK's own
`rewindFiles` is not used, since a second restore beside the checkpoint's
would disagree with the journal).
A recovered start reads that record back like a provider switch's: a text
record is sent again without reading the source, and a native record whose
copy cannot be taken up again refuses rather than sending text it did not
disclose. The handoff is given once: a later turn has its own session. A first
turn that can neither resume nor build the text handoff refuses with a named
reason (the source unreadable to this window, in another Project, removed, its
fork point gone, nothing readable left, history beyond the bounded scan, or a
handoff that could not be saved). The conversation page carries the summary
as the turn's `handoff`, and the transcript says what carried over and that
the source's later replies (and, for text, its session, hidden reasoning and
tool activity) did not. Codex from `0.143.0` forks and rewinds natively on a
short-lived process of its own that closes before the copy is resumed
([Provider runtimes: Codex](runtime-codex.md)), falling back
to the text handoff on older releases, another folder or mode, a missing
anchor, or a failed copy.

**A fork that later switches providers (checkout threads).** A forked thread's
provider-switch handoff also carries the conversation the fork inherited,
whichever way its first turn received it: the selector (`inherited`) reads the
source through the fork point first, then the fork's own turns, into one window
under the same 24-block bound. The oldest inherited messages are the first left
out, counted in `earlierMessages`; the fork's own newest turns are kept.
Inherited messages are labelled as forked-conversation excerpts and name the
source thread, the summary says the thread is a fork, and the summary metadata
attributes both reads with their own taint. The host authorizes the sending
window against the source's Project and requires the source to be in the
fork's Project before reading it, exactly as for a fork's first turn, then
checks that what came back is that source's. A source that is unreadable,
removed, moved to another Project, missing its fork point, changed during the
read, or with no readable message among those the budget kept refuses the switch with a named reason that says the source is the
cause; it is never silently dropped, because the transcript shows the inherited
turns and the new provider must not answer as if it had seen them. The
journaled `provider-switch` record gains `inherited` (the fork origin, how many
carried messages came from the source, and the source's taint); its
top-level `messages` and `omissions` cover both reads and its top-level taint
stays the thread's own. A recovered start reads the record back as for any
switch, refusing if the thread's fork origin no longer matches it. The source
read covers only the source's own turns: a fork of a fork does not also carry
what its source inherited.

**Merge-back (checkout threads).** A person can merge a fork's conversation back into
the thread it was forked from with the `merge-code-fork-context` command,
naming one of the fork's finished turns. It is an explicit action on the fork
and approval-free, because it only adds context: nothing runs, no model
summarises anything, and the fork's file changes reach the source only through
Git review (the existing worktree merge-back). The host authorizes the window
against the fork and the source, requires both in one Project, and reads the
fork's own turns through the same selector (purpose `fork-merge-back`), after
the fork's previous merge back (`afterOperationId`, which must be found) or
from the fork point, through the named turn, with the same bounds,
attribution, taint and omission counts. The fork's inherited copy of the
source is never sent back. The result is journaled on the source as
`fork-context-merged`, under an operation of its own, with a content reference
to the exact blocks and fixed `false` native-session and hidden-reasoning
values. Merges are deduplicated by fork and end turn: a merge through the
fork's last merged turn is refused (`already-merged`), and one with no new
readable turn is refused (`nothing-new`); the check and the append run without
yielding, so two merges cannot both pass. At most 64 merges may wait for the
source's next turn (`merges-pending` beyond that), so the bounded journal read
that finds waiting merges always holds them all. Outside content the fork took in
taints the source (`external-content`, label `fork-merge-back`) before the
merge is appended. Refusals are values on the command result
(`fork-context-merge`): unsupported, not a fork, source unavailable or
unauthorized, another Project, a missing or unfinished end turn, already
merged, nothing new, too many merges waiting, an unreadable fork, or a merge that could not be saved.

The source's next turn carries the oldest merges no turn has carried yet, at
most two (`MAX_CODE_FORK_MERGE_BACKS_PER_TURN`; later ones wait), after any
provider-switch or fork handoff and before the turn's own context, and
journals one `fork-context-delivered` per merge on its operation before the
prompt is sent, beside the handoff. Merges are carried in order, so the newest
delivered record says which merges are still pending. A recovered start reads
its own delivered records back instead of choosing again; a merge whose text
cannot be read refuses the turn rather than dropping it. The conversation page
carries the summaries as the turn's `forkMergeBacks`, and the transcript says
how many messages came from a fork, what was left out, and that hidden
reasoning, tool activity and file changes did not transfer.

A switch that cannot hand over refuses before the new provider is acquired,
naming why: no host selector, an unavailable or foreign thread or Project
(for a fork, its own or the inherited source's),
no recorded or readable conversation (for example every body purged), a
conversation that changed during the read, an inconsistent page, a history
beyond the bounded scan, or a journaled handoff that can no longer be read or
saved. A change of checkout still refuses.

**Text and folder handoff.** Whether a text or folder turn needs a handoff
depends only on the provider it is sent to, decided by the pure
`decideConversationSession` policy: a provider whose history the host holds
(`providerKeepsConversation` false) is sent the history again every turn, from
whatever provider wrote it, so moving to one needs nothing handed over and no
longer refuses when the previous provider kept a session or is gone. Octant
Harness on an OpenAI-compatible, Anthropic-compatible, or Azure AI Foundry
endpoint is host-owned in this sense but keeps every session durably
(`conversationOwnership: "host-resumable"`; Ollama stays `host`), so a new message
continues the previous attempt's session and sends only itself: the same
session id, which is the endpoint's prompt cache key, and the lead's own
messages, tool calls and results. It continues only the same provider instance
and model (in folder threads also the same folder binding), after a turn that completed,
was cancelled, or was cut off by a restart, with a recorded resume cursor, and
with no host compaction completed since that turn, because the session would
never read the summary. The host still plans the whole conversation for a
continued turn and only leaves its blocks out of the send: the plan is what
spend admission and capacity size the request by (the session sends its
transcript again with every request), what the context meter shows, and what
a requested compaction selects from, so a long continued conversation stays
compactable. When that plan has to leave earlier conversation out to fit, the
turn does not continue either: the host rebuilds the history in a fresh
session from that plan (a text thread also compacts what it dropped, as for any
host-planned turn), so what the model reads is what the plan journals rather
than whatever the session's own window fitting kept. Anything else (the
first turn, a failed or parked turn, a retry, a rewind, a branch, an earlier
turn regenerated or resumed after the previous turn ran, another provider or
model) rebuilds the history on the host in a fresh session, as before, and the
next message continues that one. Resuming never widens a thread: the harness refuses a
transcript opened for another endpoint, folder, or mode as `stale-resume`, and
each turn offers only the tools its thread's binding allows, so a text thread gains no
tools by continuing. A provider that keeps its conversation in a session of its own continues that
session only when it is the same provider instance with a recorded resume
cursor (and, for another model, the `modelSwitch` capability; in folder threads also the
same folder binding). Any other provider instance starts a new session with a
disclosed text handoff built by the same selector as a checkout thread's (purpose
`provider-switch`, or `branch` for a branch), and so does another model of the
same provider whose driver cannot carry the session on to it: a same-provider
model swap without `modelSwitch` starts a fresh session with that handoff
instead of refusing the turn as unrecoverable. the thread's own active
conversation, at most 24 blocks of 4,000 characters including the summary,
each message attributed to its provider and model, with the thread's taint and
every omission counted (earlier messages, purged or oversized or empty bodies,
unfinished replies, attachments, truncation). Superseded turns, reasoning, tool
activity, research, `#thread` mention and preview
context, and Project memory are never part of the text selection; original
user inputs are admitted separately under **Original inputs in continuations**
below; the host adds the ordinary
per-turn context beside it as it does for any turn. A text thread has no filesystem or
shell authority and gains none: the handoff is text the thread already
holds. The turn being sent is not in the thread yet, so it is never part of
its own handoff.

The selection runs before the turn is journaled, and the host checks that what
it returned is this thread's, in this thread's Project (a text thread outside any
Project has none). The record is journaled with the turn, before the provider
is sent anything: on the text attempt (`handoff`, with the attempt's
`attempt-updated` events) and on a folder thread's `thread.folder.turn-accepted@1`. It holds the
reason, the previous provider and model (a switch), the number of messages
carried, the omission counts, whether the thread had taken in outside content,
and fixed `nativeSessionTransferred` and `hiddenReasoningTransferred` values of
`false`. The record keeps counts, not a second copy of the text: Text and folder threads
have no recovered start that re-sends a handoff, and every block is a verbatim
excerpt of the thread's own journaled messages. A replay of the journal
rebuilds the same record. The thread's own mark is unchanged by the move, so
the handoff reports it and does not re-mark. A new message (or a delivered
subagent result) starts a handed-over session, and so does a text thread retry whose
own session may not have received its handoff; a resume and an edit continue
or rewrite a conversation that already has a session, so a switch they would
need still refuses with the native-session message. The session's resume
cursor is recorded when the session starts, before the provider is sent
anything, so an attempt or turn that carried a handoff and did not complete is
not taken up again: the next message, retry or usage-limit continuation hands
the conversation over again in a fresh session and journals a new record
(naming the provider the conversation came from), and a resume of it refuses.
The Side Chat source is likewise sent in full to a session that has just
started. The same provider with no recoverable cursor, and in folder threads a changed folder
binding or folder, still refuse, because a handoff would replace a
conversation that provider still holds.

A switch that cannot hand over refuses before the provider is started, with
the reason and a way forward: no host selector, a thread that is gone,
another thread's or Project's conversation, no recorded or readable message
(for example every body purged), a conversation that changed during the read,
or a history the read could not complete. Nothing is journaled and no
session starts.

**Text branch.** A branch (`branch-chat-thread`, also behind a text
checkpoint's restore) copies message text, each copied turn keeping its
submission id so the record of who sent it still applies, and never the
source's session, so
on a provider that keeps its conversation in a session of its own the branch
has no session to resume. It is created, and its first turn starts a new
session with the carried conversation as a `branch` handoff (framed as the
conversation it was branched from, through the reply it was branched at); a
branch that moves to another provider before that turn gets the same handoff.
Once the branch has run a turn of its own the thread continues natively, and a
later provider change is an ordinary switch. A host-held conversation branches
as before. The branch's mark is inherited from the source when the branch is
made, and the handoff reports it. The branch is not refused up front: its first
turn refuses with the reason if the carried conversation cannot be read.

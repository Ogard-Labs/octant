# Provider sessions and continuation

[Architecture](../architecture.md#providers) states the system boundary.

## Interrupted and usage-limited turns

A Chat attempt that fails or is interrupted carries a bounded failure code,
and the client-safe process diagnostic when the provider supplied one. The
transcript states Octant's sentence for that code. The provider's own message
stays off the attempt. A refusal Octant itself authored before the provider
answered (for example an unsupported capability or an unready provider) also
journals that host sentence, so replay after a restart shows the same refusal
the live turn did; provider-originated text is never persisted there. App-managed tool and research calls use the turn's own
deadline; a call that never returns ends the attempt instead of leaving it
running, and a cancellation is not recorded as that call having failed.

A turn stopped by the provider's own usage-limit signal additionally carries a
provider-neutral `usageLimit` fact in every mode: `temporary` (a live rate
window or overload), `exhausted` (the provider says the allowance is spent), or
`billing` (the provider reports an account/credit problem), plus the
provider-declared `resetsAt` instant when one exists. Only an explicit protocol
signal — Codex's `turn.error.codexErrorInfo`, Claude's assistant `error` and
result `terminalReason`, a rejected rate-limit message — produces the fact;
message-text matching never does, and account usage telemetry alone does not
prove this turn stopped. Providers without such a signal keep their ordinary
honest failure. An unknown reset stays unknown: the notice states the provider
did not say when the limit clears rather than fabricating a countdown, and a
billing stop gets no reset line at all. The fact is bound to the single
affected turn: each later attempt transition, successful recovery, provider or
account switch, and replacement error clears it. In Chat the fact rides the
parked `waiting` attempt (which records no failure); in Work it rides the
turn's `rate-limited` failure category; in Code it rides the journaled turn
failure and parks the turn as `waiting`. Drafts, queued input, and completed
tool results are untouched.

A refused resume is the other fact that parks a Code turn as `waiting`: the
provider's `stale-resume` failure journals as Code's own `stale` failure
category, and the transcript's recovery — the waiting status row offering a
new task in the Project, the composer left ready to send — keys on that
stated category, never on the absence of a request or a limit, which a
different parked wait could also satisfy.

While the stop is the thread's latest turn, the composer's
[usage-limit strip](thread-view.md#usage-limit-strip) offers Resume
now (the person's ordinary send of the stopped prompt), and a stop that
disclosed `resetsAt` additionally offers an explicit per-thread
opt-in: Resume at reset. A billing stop never offers it, and a
stop that preserved no resumable provider state — the parked Chat attempt's or
Work turn's `resumeCursor`, or the Code turn's journaled evidence — cannot
take it. Accepting journals `usage-resume.scheduled@1` on the thread's own
aggregate with a record naming the exact turn or attempt, provider instance,
limit fact, and reset instant; the same commit emits the mode's
`thread-updated` so every connected client sees the scheduled state and its
cancel affordance. At the reset instant a host-owned scheduler re-reads the
journaled record, rechecks the thread's mode, lifecycle, provider account, and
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
scope a [routine](../architecture.md#modes-chat-work-and-code) runs under, never through a
window: it resumes with no window open, and an open window lends it neither
identity nor Project binding. The admission path still rechecks the thread's
Project access (an inactive Project refuses and settles `failed`), mode, and
posture exactly as for a person's retry, and a Work resume refuses while Work
is turned off, since no window stands in for the mode switch; a Work continuation is journaled as
the host's `system` actor. Any approval the resumed turn raises is offered the
way a routine's is: a browser-origin or extension-tool prompt goes to every
local window that may drive that thread (one bound to the Project the prompt
recorded; any local window for a Chat thread) and, once built, to the person's paired devices, and answering settles
only that prompt. This resume timer is deliberately narrow and separate from
[routines](../architecture.md#modes-chat-work-and-code): an in-process host timer over journaled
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
stopped turn (in Chat, each attempt) at most once, whatever reset it is
journaled with later, so a default the person cancels stays cancelled, and
only a stop that names a reset still ahead on a turn a person sent: the Chat,
Work and Code routes record a turn when its sender is the person at a window
or a device they paired (never an outside agent's grant or a device only the
hub introduced), in the running host's memory, so a turn a routine, wake-up,
agent, delivery or queued message started, or one sent before a restart, is
never covered. A Chat retry continues the same turn, so Chat records the
attempt the person's send or retry admitted: the scheduler's own retry is not
one, and a default resume that stops again never arms another. The
resume is never armed on a provider account whose sign-in refuses the host's
continuations. Neither default arms on a stop the thread's usage-limit account
handoff owns: a move already released the stop, or the handoff would move the
thread for it now. A handoff its policy refuses (the account is off or gone, a
model pool is on, the thread is already on that account) or one that already
stopped on this stop moves nothing, so the defaults still apply. The handoff's provider change waits on the new account's validation, and
a default written meanwhile took the thread's version, so the change was
refused and the thread stayed on the limited account. Nothing else changes: the resume fires through the same
scheduler, inspection and ordinary turn admission as a person's opt-in.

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
re-derived at dispatch time (a Code parent contributes its execution policy
only while still active), so capacity gating, authority clamps, workspace
checks, and approval freshness apply unchanged; a run whose parent grant is
gone settles `failed` instead of being orphaned awake. The run leaving its
waiting state for anything but the resume's own dispatch — cancellation,
subtree withdrawal, a different disclosed reset — settles the opt-in
`invalidated`; a wait re-entered on the same declared reset leaves it armed.
The settle journals `usage-resume.settled@1` on the run's aggregate and folds
the outcome back into the run, so the opt-in's version stays the aggregate
head and a stale `expectedVersion` cannot overwrite it.

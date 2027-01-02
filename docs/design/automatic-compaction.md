# Automatic compaction

Status: Built (all four slices; live-runtime checks open)
Size: Full — crosses contracts, the context service, every runtime adapter,
Settings and the provider-switch handoff.
Owner: maintainers · Started: 2026-11-07 · Approved: 2026-11-07, maintainer (Q-1 and Q-2 answered)
Working assumptions: each rule has a host-wide default that a provider account can override (Q-3 answered 2026-12-14); per-Project and per-thread overrides wait.

This topic specification owns when Octant compacts a session without being asked
each time, and how a person sets those rules. Architecture owns what a
compaction is, who performs it, and its refusals
([Architecture: compacting a session on request](provider-sessions.md#compacting-a-session-on-request)).
DESIGN.md owns the Settings controls.

## Claude prompt cache

A Claude Code thread's prompt cache gets two settings, both on Settings →
Compaction under **When a thread goes quiet**. **Compact Claude threads after
a break** chooses what happens once
the cache has probably expired: **When you return** (the default), **Before
it costs more**, or **Never** (`claudeQuietCompaction`). The page says what a
break costs and never names the cache in a row's sentence (2026-12-28). **Claude threads
between scheduled runs** is off by default (`claudeScheduleCompaction`); until
2026-12-14 it was **Compact Claude threads** under Providers & Models → Claude
Code. Each can differ per Claude Code account
([Settings and provider accounts](#settings-and-provider-accounts)). A compaction spends a model
request. Neither setting changes the provider's own compaction settings, and
the idle rule (**Compact quiet threads**) stays a separate rule for every
runtime.

An older record keeps its meaning: with no `claudeQuietCompaction`, the
earlier **Before cache expiry** switch (`claudeCacheCompaction` on) reads as
**Before it costs more**, and anything else as **When you return**
(`resolveClaudeQuietCompaction`). Picking a choice writes
`claudeQuietCompaction`, which wins over the switch.

After a successful Claude turn reports a positive cache read or write, use the
end of the turn to estimate a deadline of one hour for a subscription and five
minutes for an API key or gateway. These are estimates. The runtime reports
neither an exact expiry time nor whether another request will hit the cache.
The host keeps each thread's last turn end and that estimate in memory while
it runs; a turn that reports no cache use forgets it.

- **When you return** offers, in the thread's composer, to compact before the
  person's next message. The host offers it (`returnOffer` on the per-thread
  compaction state, decided by `decideReturnCompactionOffer`) when all of these
  hold: the thread's estimated deadline has passed; no compaction has run or
  started since its last turn; the window holds at least the smaller of
  150,000 tokens and half the model's window, and never under 20,000
  (`IDLE_COMPACTION_MIN_TOKENS`); the thread's runtime keeps its session on the
  account that ran that turn; and the person could compact it now. The state
  carries the deadline itself, so a window that read it earlier shows the
  offer when the deadline passes, without reading again.
  - The notice reads "The cache for this thread has expired. Compacting first
    makes this message and the ones after it cheaper." with **Compact first**
    (chosen) and **Keep full history**. The person can switch until they send;
    the choice applies to that send only. Nothing compacts until they send.
  - **Compact first** sends `compact-session` with `occasion: "returned"`
    through the requested path; the choice stands in for the confirm. The
    server judges the offer again and records the cause
    `{ "kind": "returned", "cacheExpiredMinutes": 125 }` only while it still
    holds; otherwise it is an ordinary requested compaction. The message then
    goes into the thread's queue, which the host holds while a compaction runs
    and releases when it ends. If the compaction is refused, the message is
    sent at once; if it fails, the queue releases it. Either way the notice says
    why and that the message went with the full history.
  - **Keep full history** sends at once, as without the offer.
  - The divider reads "Compacted when you returned · cache expired 2 h ago ·
    41.2K freed".
  - Paired phones show no compaction state, so the offer is in the host's
    windows only.
- **Before it costs more** uses the quiet-thread sweep. It acts in the
  final two minutes before the deadline, whether or not the person comes
  back. A sleeping computer that misses the window leaves the thread alone. An
  independently configured idle rule still applies.
- **Between scheduled runs** acts as the turn settles when the next
  timed continuation in this thread falls at or beyond the deadline. Look at
  the earliest enabled same-thread scheduled run or pending timed wake-up.
  Ignore event subscriptions, disabled schedules and runs in new threads.
  A scheduled fresh session before the next continuation cancels the need
  for this compaction.
  Usage-limit and window-fill compactions take precedence.

The two background rules require at least 20,000 tokens, the same account and
a session kept by the runtime. They share the quiet spell's compaction id, go
through the same authority and spend checks as a requested compaction,
preserve a checkout thread's originating window, and record the reason in the journal and
timeline. An intervening compaction supersedes the cache attempt. The host
never restarts missed cache timers, and a rule never holds a message back
before its compaction starts. A message the person sends while one runs
waits in the queue, as
[Compacting a session by a rule](#compacting-a-session-by-a-rule) says.

## Settings and provider accounts

**Settings › Compaction** holds the defaults for every rule. Each can differ
per provider account (maintainer decision, 2026-12-14; [Settings](settings.md)
owns the page). For Codex background compaction, the account row shows the
current choice and opens **Settings › Experimental**. An account's own
choices are kept in `accountCompaction` on the host settings, by provider
instance id: the runtime share, the share for threads Octant keeps, the quiet
minutes, the usage-limit share, Background compaction, and on a Claude Code
account the two cache rules. A rule an account leaves out, an account with no
entry, and a record from before the field existed all read as "Use default";
an own `null` is that account's "Never" (or "Provider decides"). Every rule
applies per account because each already acts on one account's session: the
share and the switch handed at a session start, the cache and quiet spell of
the account that ran the last turn, and the account windows of the thread's
instance.

`resolveAccountCompactionRules` (`packages/domain`) returns the rules one
account follows, reading an older record's cache switch as
`resolveClaudeQuietCompaction` does. The host reads every rule through it, for
the account in question, at the moment it applies: the share and the switch at
each session start and resume, for the driver's own instance; the turn-end and
limit rules for the instance whose window filled; the quiet and cache rules
for the account that ran the thread's last turn; and the offer on return for
the account whose cache it is. A runtime receives what it received before,
only now from its own account's rules. Navigator may change the defaults it
already could, and not an account's own choices.

## Background compaction

Settings → Compaction → **Background compaction** (setting
`backgroundCompaction`, off by default; an older record without it reads off)
lets a runtime prepare a compaction's summary before the compaction is due, so
the thread is not held while it compacts. A summary prepared for a thread that
never compacts still spends tokens, which is why it is off. The host hands the
switch, as the session's account follows it, to every session start and resume (`withBackgroundCompaction`, beside
the compaction point; a one-request session gets none), and a runtime acts on
it only where its driver reports `backgroundCompaction`. Nothing is written to
the person's own runtime files.

- **Codex** (0.177.4 and later; `unavailable` before). **Settings › Experimental ›
  Codex background compaction** has one switch per account. It follows the
  Compaction default until changed. **Use default** clears just that account's
  background override. Existing preferences, the host default and the
  other runtimes keep their behavior. With the switch on, the thread config
  carries `features.async_compaction = true` and
  `suppress_unstable_features_warning = true` on start and every resume. Off,
  nothing is sent, and the feature keeps Codex's default, off. Codex prepares
  only where its backend offers remote compaction; elsewhere the flag changes
  nothing.
- **OpenCode** (2.3.1 and later, which prepare by default; `unavailable`
  before): off, Octant starts its own server with `compaction.background:
  false`; on, OpenCode's own setting stands. An external server is never
  changed and reports `unsupported`. A compaction that uses a background
  summary is journaled as an automatic runtime compaction, and its cost is
  counted once ([OpenCode](provider-runtimes.md#opencode)).
- **Pi** (1.6.0 only; `unsupported` on any other release and on Oh My Pi):
  on, after a settled turn whose context reached about 65% of Pi's own
  compaction point, the driver reserves the summary against the spend
  ceiling as a rule-started compaction does and has a second Pi process fork
  the session (Pi's own `--fork`) and compact the fork, once per crossing; a
  refusal prepares nothing. The fork's reported usage is journaled under the
  thread (request shape `background-summary`), where its spend ceilings and
  the usage page count it, whether or not Pi later uses the summary. At Pi's
  own compaction point Octant's bridge
  hands Pi that summary through `session_before_compact` when the part it
  summarizes is unchanged, and otherwise Pi compacts as before. Off, the
  bridge registers no hook and nothing is prepared
  ([Pi](provider-runtimes.md#pi)).
- **Claude Code** prepares its own summary in the background whatever the
  switch says (its own `precomputeCompactionEnabled`, on by default except on
  an Enterprise plan); Octant leaves it alone and reports no capability. Its
  notes say a window set "below the billing boundary" compacts without a
  background summary. The 2.1.346 binary names no figure for that boundary
  (its compaction logic is compiled), so the window Octant hands
  (`claudeAutoCompactWindow`) is not yet held above it.

**Threads Octant keeps** (text and folder threads on a direct endpoint, and checkout threads on
Octant Harness): the switch moves the window-fill compaction out of the
person's way. When a
text or folder turn ends at or above its share, the host writes the summary
without marking the thread compacting, reserving the spend ceiling as a
rule-started compaction does; a refusal prepares nothing and today's
compaction runs. The summary records the exact prefix of the conversation it
covers: each earlier summary and message by source, with its text and whether
it may be summarized. When the thread's next request is built, the host
commits it if the conversation still begins with that prefix on the same
provider and model, as the same records and receipt a rule's compaction writes,
requested and completed in one step and marked `background`; the divider reads
"Compacted in the background". New messages after the prefix keep it valid; a
pin, an exclusion, an edit or a rewind inside it, a model or provider change,
or the switch turned off discard it when the next request is built. A thread
archived, deleted or marked Done discards it at once, from the journal event
that finished it, and one finished while its summary is still being written
never holds it. A summary still being written never holds the message: the
request goes out as it would today, and the summary waits for the request
after. At most one is held per thread, in memory: a restart forgets it, and
nothing of it is journaled until it commits. Its request's usage is journaled
when it returns, whether or not it is used.

Octant Harness does the same inside its session: once a step's request passes
65% of the compaction point it summarizes the turns before the running one
beside the step, and swaps the summary in at a later step boundary of the same
turn while those turns are unchanged; no step waits, and a step that reaches
the point first runs the in-turn summary as before. The session reports no
background work, so the host stops it at turn end
([turn origins](provider-registry.md#driver-policy-catalog-and-accounts)); the turn's end therefore settles
the summary. One that is ready and still covers the same turns is committed
then, before the turn reports it completed, and the next turn reads it, unless
the person turned Background compaction off during the turn; one still being
written is ended. Every summary request is counted in the usage
report of the turn that sent it, and one that never reported its usage leaves
that turn's cost unknown rather than understated.

A discarded summary's request is the only extra spend, and at most one goes
unused per window crossing: after one is discarded or ended unused, Octant
Harness prepares none in the background until the conversation compacts again
(the in-turn summary at the point, a person's **Compact session**, or a
committed background summary). The host keeps that memory for every Octant
Harness driver, by conversation, so a session stopped between turns does not
forget it; a restart does, which costs at most one more. A text or folder thread
follows the same rule: once a summary it paid for was discarded, or failed or
outlived its thread after its request went out, the turn-end rule compacts in
the foreground instead until the thread compacts again; a compaction that
fails does not count. The memory names the completed compaction that was
latest when that summary began, so a summary a later compaction made useless
leaves that compaction's crossing free to prepare one. It is kept in memory
for at most 1,024 threads, the oldest forgotten first.

## 1. Requirements

### Sources

| ID  | Location                                                     | What it contributes                                                                                                                 |
| --- | ------------------------------------------------------------ | ----------------------------------------------------------------------------------------------------------------------------------- |
| S1  | Maintainer request, 2026-11-07                               | "Auto-compaction … for providers and harness. Must be customizable … after inactivity or when limits are getting close … handover." |
| S2  | `apps/server/src/context/sessionCompaction.ts`               | Requested compaction for every thread on every runtime that claims `sessionCompaction`; its refusals; local-window principal only   |
| S3  | `apps/server/src/harness/nativeHarnessLoop.ts`               | Octant Harness compacts only on request; near the window it trims (drops older results, then whole exchanges) instead               |
| S4  | `claudeAgentSdkPort.ts`, `codexDriver.ts`                    | Claude Code and Codex compact by themselves at their own point; Octant passes no threshold to either                                |
| S5  | `providerUsageLimitsService.ts`, `ProviderRateLimitWindow`   | Per-instance account windows with `utilization` 0..1 and `status` allowed / warning / exhausted                                     |
| S6  | `agentRun/conversationHandoff.ts`, `code/codeForkHandoff.ts` | Provider switch and fork hand over a bounded raw selection of prompts and replies; no summary                                       |
| S7  | `completedThreadArchiveSweep.ts`                             | House pattern for a host-side periodic pass: self-rescheduling timer, setting read lazily                                           |
| S8  | `docs/architecture.md`, "Compacting a session on request"    | "The host never starts a replacement provider session seeded with its own summary behind the person's back."                        |

### Requirements

| ID    | Requirement                                                                                                                                                                                               | Priority    | Acceptance criterion                                                                                                                                                                                            | Sources |
| ----- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------- |
| FR-1  | A person can turn each automatic trigger on or off and set its number in Settings.                                                                                                                        | Must        | Given Settings → Compaction, when the person picks "At 80% full", then the host's settings read back 80 and the next qualifying thread compacts at 80%.                                                         | S1      |
| FR-2  | **Window fill trigger.** When a thread's last usage report shows the window at or above the set share, Octant compacts it before the next turn.                                                           | Must        | Given the trigger at 70% and a checkout turn on Octant Harness that ends at 72%, when the turn settles, then one compaction with reason `window-fill` is journaled and the next turn is built from its summary. | S1, S3  |
| FR-3  | Where a runtime takes a compaction point (Claude Code, Codex), Octant hands it the set share, so the runtime also compacts at that point inside a long turn.                                              | Should      | Given the trigger at 70%, when a Claude Code session opens, then its reported `autoCompactThreshold` is 70% of its window (± 1%).                                                                               | S1, S4  |
| FR-4  | Octant Harness compacts inside a turn, between model steps, when the next request would pass the set share, instead of trimming history.                                                                  | Should      | Given the trigger at 70% and a harness turn whose next step would be at 75%, then the step is sent after a compaction, and no `OMITTED_HISTORY_NOTE` appears in that request.                                   | S1, S3  |
| FR-5  | **Idle trigger.** A thread with no turn for the set time is compacted once, if its window holds at least a minimum.                                                                                       | Must        | Given the trigger at 30 minutes and a thread whose last turn ended 31 minutes ago holding 60K tokens, then one compaction with reason `idle` runs; a second sweep 10 minutes later runs none.                   | S1      |
| FR-6  | **Limit trigger.** When the thread's provider reports an account window at or above the set share, the thread is compacted after its turn settles.                                                        | Must        | Given the trigger at 90% and a Claude Code turn after which the 5-hour window reads 91%, then one compaction with reason `limit-near` runs for that thread, and none for its next turn below a new crossing.    | S1, S5  |
| FR-7  | After a limit-triggered compaction, the thread holds a portable handover summary that a provider switch or fork to another provider uses as its first block.                                              | Must? (Q-2) | Given FR-6 fired on a Claude Code thread, when the person switches the thread to Codex, then the handoff's first block is that summary and its raw selection covers only turns after it.                        | S1, S6  |
| FR-8  | After a limit-triggered compaction the person is told, with a direct way to pick another model or provider.                                                                                               | Should      | Given FR-6 fired, then the thread shows "Claude Code is at 91% of its 5-hour limit. This thread is compacted and ready to move." with **Switch model**.                                                         | S1      |
| FR-9  | Every automatic compaction says why it ran, on the timeline divider and the compaction receipt.                                                                                                           | Must        | The divider reads "Compacted automatically · window 72% full" (or "· idle 31 min", "· 5-hour limit 91%").                                                                                                       | S1      |
| FR-10 | An automatic compaction passes every refusal a requested one passes, and is skipped silently when refused, leaving no trace.                                                                              | Must        | Given a turn running, a spend ceiling reached, or a disabled mode, then no compaction runs and nothing is journaled.                                                                                            | S2      |
| NFR-1 | Automatic compaction never runs on a thread more than once per trigger crossing, and at most one runs per provider instance at a time.                                                                    | Must        | A replayed journal and a restarted host do not start a second compaction for a crossing already handled.                                                                                                        | S2      |
| NFR-2 | The idle sweep costs no provider call when nothing qualifies.                                                                                                                                             | Must        | A sweep over 500 idle threads with nothing qualifying makes zero provider requests and finishes in under 50 ms.                                                                                                 | S7      |
| CON-1 | Automatic compaction replaces the confirm dialog with the person's setting; it never starts a new provider session seeded with Octant's summary on its own.                                               | Must        | —                                                                                                                                                                                                               | S8      |
| CON-2 | New runtime behavior reaches the system through `@octant/provider-sdk` capabilities, not adapter-specific branches in the context service.                                                                | Must        | —                                                                                                                                                                                                               | AGENTS  |
| ASM-1 | Read 2026-11-08: Claude Code 2.1.287 (agent SDK 0.3.211) takes an `autoCompactWindow` setting (its SDK's settings schema), and Codex 0.166.0 takes `model_auto_compact_token_limit` in a thread's config. | —           | —                                                                                                                                                                                                               | S4      |

### Traceability

| Source statement                  | Disposition                        |
| --------------------------------- | ---------------------------------- |
| "auto-compaction … for providers" | FR-2, FR-3, FR-6                   |
| "… and harness"                   | FR-2, FR-4                         |
| "Must be customizable"            | FR-1; per account → Q-3            |
| "auto-compact after inactivity"   | FR-5                               |
| "when limits are getting close"   | FR-6, FR-8                         |
| "in case you want to handover"    | FR-7, FR-8; automatic switch → Out |

## 2. Scope

- In: FR-1 … FR-10, NFR-1, NFR-2, CON-1, CON-2.
- Out: switching a thread to another provider automatically. The person picks the
  next model (S8; maintainer, 2026-11-07, with the plan's approval).
- Later: per-Project or per-thread overrides (host-wide rules first,
  maintainer, 2026-11-07; per provider account since Q-3, 2026-12-14).

## 3. Conceptual design

### Purpose

Compact a thread at the moments a person chose — the window filling, the thread
going quiet, or the provider's account limit getting close — so the next turn is
cheaper and a move to another model loses little. It never deletes history, never
switches provider by itself, and never runs where a requested compaction would be
refused.

### Context map

```
 Person ──settings──▶ [ Octant host ] ──compact request──▶ Runtime (Claude Code, Codex, Harness, …)
                         ▲      │                              │
           usage + limit │      └─ journal (receipts, reasons) │
             reports ────┴─────────────────────────────────────┘
```

Trust boundary: host → runtime. The threats are a compaction spending budget the
person did not expect (denial of service on their quota) and a compaction sending
a thread's conversation where its Project's provider policy forbids (disclosure).
Both are closed by FR-10: the same admission as a requested compaction, plus the
spend ceiling.

### Capabilities

| Capability                              | FR               |
| --------------------------------------- | ---------------- |
| Hold the person's compaction rules      | FR-1             |
| Decide that a thread should compact now | FR-2, FR-5, FR-6 |
| Push the fill point into runtimes       | FR-3, FR-4       |
| Run a compaction with no window present | FR-10, NFR-1     |
| Hand a summary to the next model        | FR-7, FR-8       |
| Explain each compaction (cross-cutting) | FR-9             |

### Components

| Component                | Responsibility                                                                                   | Requirements                   |
| ------------------------ | ------------------------------------------------------------------------------------------------ | ------------------------------ |
| Compaction rules         | The settings schema, defaults, and pure decision "compact now, and why" from facts               | FR-1, FR-2, FR-5, FR-6         |
| Compaction scheduler     | Calls the decision after each settled turn and on an idle sweep; starts at most one per instance | FR-2, FR-5, FR-6, NFR-1, NFR-2 |
| Session compaction       | The existing service, given a `host-policy` caller that carries the thread's last-turn authority | FR-10, CON-1                   |
| Runtime compaction point | A provider-sdk capability through which an adapter takes the fill point                          | FR-3, FR-4, CON-2              |
| Handover summary         | A host-written, provider-neutral summary kept on the thread and read by the switch/fork handoff  | FR-7, FR-8                     |

### Domain concepts

- **Trigger crossing**: the moment a measured value first reaches a rule's number.
  It resets only when the value falls back below (after a compaction, a new
  window period, or a reset limit).
- **Compaction reason**: `window-fill`, `idle`, `limit-near`, or `requested`.
- **Handover summary**: text Octant itself holds, unlike a runtime's own summary,
  which stays inside that runtime's session.

## 4. Logical design

### Component contracts

- **Compaction rules** (pure, `packages/domain`): `decideAutomaticCompaction(rules, facts) → { compact: false } | { compact: true, reason, crossing }`.
  Facts: last window fill and window size, last turn end, last compaction and its
  crossing, account windows for the instance, now.
- **Compaction scheduler** (server): `turnSettled(threadRef)` (sync enqueue,
  best-effort) and `sweep()` every minute. Starts compactions through Session
  compaction with a deterministic `compactionId` derived from thread, reason and
  crossing, so a repeat is the same compaction (NFR-1; idempotency already in S2).
- **Session compaction**: new caller `host-policy`. It is admitted where
  `local-window` is, minus the window check, plus: the rules are on, and for checkout threads
  the checkout is the one the thread's last turn resolved, re-checked against the
  Project's current binding. A move refuses `no-session`.
- **Runtime compaction point** (`@octant/provider-sdk`): capability
  `compactionPoint: supported | unsupported`; session open receives
  `compactionPoint?: { share: 0.5..0.95 }`.
- **Handover summary**: `write(thread)` after a `limit-near` compaction (Q-2);
  `latest(thread) → { text, throughTurn } | undefined`, read by
  `providerSwitchHandoffRecord` and `selectCodeForkHandoff`.

### Data ownership

| Datum                  | Owner                         | Readers                          |
| ---------------------- | ----------------------------- | -------------------------------- |
| Compaction rules       | Shell settings                | Scheduler, adapters, Settings UI |
| Crossings handled      | Journal (compaction events)   | Scheduler (on restart)           |
| Window fill per thread | Turn usage journal (existing) | Scheduler                        |
| Account windows        | Provider usage limits service | Scheduler, FR-8 notice           |
| Handover summary       | Context journal (new event)   | Switch and fork handoff          |

### Scenario walkthroughs

1. **Harness fill, between turns (FR-2, FR-9, NFR-1).** Turn ends at 72% →
   runner calls `turnSettled` → decision `window-fill` → Session compaction
   (`host-policy`, id from crossing) → harness `compact` → receipt with reason →
   divider. A restart replays the receipt; the same crossing is handled.
2. **Claude Code long turn (FR-3).** Session opens with share 0.7 → runtime
   compacts by itself mid-turn → existing `TurnCompactions` journals it → the
   between-turn check sees the fill below 70% and does nothing.
3. **Idle (FR-5, NFR-2).** Sweep reads last-turn times from projections (no
   provider call), finds one thread idle 31 min at 60K → compacts it. Next sweep:
   crossing already handled.
4. **Limit near, then switch (FR-6, FR-7, FR-8).** Turn settles, usage limits read
   91% → compact (`limit-near`) → handover summary written with the same provider
   → notice with Switch model → person picks Codex → handoff leads with the
   summary plus later turns.
5. **Refused (FR-10).** Spend ceiling reached → Session compaction refuses →
   scheduler journals a skip, shows nothing.

### NFR mechanisms

| NFR   | Mechanism                                                | Arithmetic                                                                       |
| ----- | -------------------------------------------------------- | -------------------------------------------------------------------------------- |
| NFR-1 | Deterministic id per crossing + per-instance single slot | Same id → existing record (S2); one slot → at most N instances running at once   |
| NFR-2 | Sweep reads projections only; decision is pure           | 500 threads × one indexed row read + a pure check ≈ well under 50 ms; 0 requests |

### Risk register

- ASM-1 is unverified. If a runtime takes no compaction point, FR-3 falls back to
  the between-turn check for it (the turn can still overrun mid-turn).
- A compaction costs one full read of the window. Idle compaction of a thread the
  person never returns to is pure cost, so idle needs a minimum fill and is off by
  default.
- `limit-near` spends a little of the quota that is running out. The summary is
  one request; that is the price of a usable handover.
- A checkout compaction without a window is the new authority path (slice 1 tests it
  first).

## 5. Decisions

### D-1: Automatic compaction reuses the requested path (Accepted, 2026-11-07)

Context: requested compaction already has admission, refusals, receipts and
dividers for every runtime (S2). Options: (a) a second compaction path for
automatic runs; (b) the same service with a `host-policy` caller. Choice: (b).
Consequences: one set of refusals; a checkout thread needs a windowless checkout resolution.

### D-2: Limit trigger writes a portable handover summary (Accepted, 2026-11-07)

Context: a runtime's own summary stays inside its session, so a switch to another
provider gets today's raw selection (S6). Options: (a) compact only; (b) compact
and also write a host summary with the same provider. Choice: (b); the maintainer
chose it on 2026-11-07 (Q-2).
Consequences: one extra summary request per crossing; switch and fork handoff
read it.

### D-3: Window fill is on at 85% for threads Octant keeps (Accepted, 2026-11-07)

Options: (a) every trigger off; (b) window fill on at 85% for Octant Harness and
host-planned threads, where today the only answer near the edge is trimming.
Choice: (b); the maintainer chose it on 2026-11-07 (Q-1). Runtimes that compact
by themselves keep their own point unless the person sets one.

### D-4: A rule acts under the window whose turn crossed it (Accepted, 2026-11-07)

Context: a checkout compaction resumes the session in the checkout a window resolves
(`resolveCheckoutRoot`, `effectiveThread`), and no windowless path exists.
Options: (a) add a host-authority checkout resolution for rules; (b) pass the
turn's own window with the turn's end, and refuse a checkout rule without one.
Choice: (b). It adds no new authority path; the window that just ran a turn on
the checkout is the one that compacts it. Consequences: the idle rule (slice 2)
needs a window that can still open the thread, or it skips checkout threads.

### D-5: The handover summary covers text and folder threads; a checkout thread waits (Superseded by D-6)

Context: the host holds the whole conversation of a text or folder thread
(`sessionCompactionConversation`), so it can ask the thread's own provider for a
summary of it before the runtime compacts. A checkout thread's conversation lives in
its runtime session and its operation journal; the host reads it only as the
bounded selection a switch hands over. Options: (a) build a full checkout
conversation reader in this slice; (b) write the summary for text and folder threads, and
let a checkout thread's switch keep today's bounded selection. Choice: (b), so the
limit rule, its notice and **Switch model** reach every thread now, and a checkout
reader is its own change. Consequences: FR-7 holds for text and folder threads only; a
checkout thread is still compacted and told it is ready to move.

### D-6: Checkout threads get the handover summary too (Accepted, 2026-11-08)

Context: the maintainer asked for every part not yet built, D-5's checkout gap
included. The host can read a checkout thread's public conversation from its
operation journal and evidence store, the same sources its export and its
switch handoff read. Options: (a) leave checkout threads on the raw selection; (b) read
the whole conversation (prompts and finished replies, rewound turns left out)
for the summary, run the summary in a private host folder rather than the
checkout, and lead a checkout provider switch with it. Choice: (b). Consequences:
FR-7 holds in every thread; a fork's first turn still hands over as before,
since its handoff carries the source's turns, which the summary never read.

## 6. Build plan

| Slice | What it delivers                                                                                                                           | Requirement IDs                       | Status |
| ----- | ------------------------------------------------------------------------------------------------------------------------------------------ | ------------------------------------- | ------ |
| 1     | Rules in settings + pure decision; `host-policy` caller; window-fill trigger between turns on every runtime; reason on receipt and divider | FR-1 (fill), FR-2, FR-9, FR-10, NFR-1 | Built  |
| 2     | Idle sweep                                                                                                                                 | FR-1 (idle), FR-5, NFR-2              | Built  |
| 3     | Limit trigger, notice, handover summary read by a provider switch                                                                          | FR-1 (limit), FR-6, FR-7, FR-8        | Built  |
| 4     | Runtime compaction point (Claude Code, Codex) and in-turn harness compaction                                                               | FR-3, FR-4                            | Built  |

## 7. Open questions

| ID  | Question                                                                     | Blocks |
| --- | ---------------------------------------------------------------------------- | ------ |
| Q-1 | Answered 2026-11-07: window fill on at 85% for threads Octant keeps (D-3).   | —      |
| Q-2 | Answered 2026-11-07: yes, the limit trigger writes a handover summary (D-2). | —      |
| Q-3 | Answered 2026-12-14: yes, every rule can differ per provider account.        | —      |

## 8. Detailed design

### Slice 1: window fill between turns

- **Settings** (`packages/contracts/src/shell.ts`): `autoCompactOctantWindowPercent`
  (`AutoCompactWindowPercent | null`, default 85) and
  `autoCompactRuntimeWindowPercent` (default `null`, "Provider decides").
  `AutoCompactWindowPercent` is an integer from 50 to 95. Settings →
  Compaction offers Off, then 50, 60, 70, 75, 80, 85, 90 and 95.
- **Cause** (`packages/contracts/src/context.ts`): `ContextCompactionCause`, for
  example `{ "kind": "window-fill", "filledPercent": 91, "thresholdPercent": 85 }`.
  It is optional on `context.compaction-requested@1`, on the running and failed
  records, and on the receipt; `requestedBy` also takes `host-policy`. Older
  events decode unchanged.
- **Decision** (`packages/domain/src/contextCompaction.ts`):
  `decideWindowFillCompaction` compacts when `tokens × 100 ≥ threshold × window`,
  never on an unnamed window, and after a rule's last attempt only once the window
  has grown `WINDOW_FILL_RETRY_POINTS` (5) points beyond where that attempt left
  it: the fill after a completed one, the fill a failed one started from. A
  compaction that frees little because the kept tail alone passes the share is
  therefore not paid for after every turn.
- **Service** (`sessionCompaction.ts`): principal `host-policy`, admitted where a
  local window is; `start(command, principal, windowId, cause)`; a checkout rule
  with no window is refused `no-session` before anything is journaled.
  `windowFill(subject)` reads the fill from stored facts exactly as a compaction
  reads its figure before (`occupancyBefore`): the runtime's latest report (a checkout thread
  adds `contextWindow` to `latestWindowOccupancy`), else the plan's latest usage,
  else the plan's estimate, and never a report older than a later compaction; `keeper` is `octant` where the
  instance's driver keeps no conversation of its own.
- **Rule** (`windowFillCompaction.ts`, now `turnEndCompaction.ts`): hears every settled turn through
  `observeTurnEnded` in the harness wiring (text, folder and checkout turns all end there),
  picks the share by keeper, and starts the compaction under an id derived from
  the thread and the turn's end, so the same end seen twice is one compaction.
  It asks again up to three times, 500 ms apart, while the ending turn still
  holds the thread (`turn-running`), and stops on any other refusal. With
  background compaction on, a window-fill crossing on a text or folder thread the
  host plans is prepared in the background instead (`SessionCompactionService.prepare`)
  and committed by the next request (`usePreparedCompaction`); a refused
  preparation falls back to the compaction above. A checkout thread on Octant
  Harness is left to the summary its own session prepares. The limit and
  prompt-cache rules stay in the foreground.
- **Text** (`sessionCompactionPresentation.ts`): "Compacted automatically ·
  window 91% full · 41.2K freed · summary by Octant Harness"; "Compacting
  automatically…"; "Couldn't compact automatically: …".
  A settled compaction the host asked for, by a rule or by hand, ends with how
  long it held the thread ("· held 12 s"), from `requestedAt` to `completedAt`
  or `failedAt`. The journal read copies `requestedAt` from the request event
  onto the receipt or failed record; no event changes. It is left out for a
  runtime's own compaction, which has no request, and for one a restart
  closed, whose span includes the time the host was off.

Failure modes: a rule that cannot read the thread leaves it alone; a rule waits
for 5 more points after its last attempt; a restart closes a running rule compaction as
`interrupted`, exactly as a requested one.

### Slice 2: idle sweep

- **Setting** (`shell.ts`): `autoCompactIdleMinutes` (`AutoCompactIdleMinutes | null`,
  5 to 1440, default `null`). Settings → Compaction → **Compact quiet
  threads** offers Never, then 15, 30, 60, 120 and 240 minutes.
- **Cause**: `ContextCompactionCause` becomes a union; the idle member is, for
  example, `{ "kind": "idle", "idleMinutes": 31, "thresholdMinutes": 30 }`.
- **Decision** (`decideIdleCompaction`): compacts when whole minutes since the
  last turn's end reach the rule and the window holds at least
  `IDLE_COMPACTION_MIN_TOKENS` (20,000). Below that the compaction's own read of
  the window costs more than the next turn saves.
- **Rule** (`idleCompaction.ts`, `IdleCompactions`): the same turn-end observer
  records each thread's last end and its window in memory. A pass every minute
  checks the time first, so a thread not yet due costs no read; a due thread is
  skipped if any compaction ran or started since its last turn. One attempt per
  quiet spell, under an id derived from the turn that began it; only
  `turn-running` keeps the spell for the next pass. While the rule is off the
  pass forgets every spell, so turning it on never compacts a backlog at once.
  The timer starts once the
  host serves and stops at shutdown, like the completed-thread sweep.
- **Service**: option `windowOpen`, read from the window authority store. A rule
  on a checkout thread whose window has closed is refused `no-session` before
  anything is journaled, since `open` could not resume its session and would
  leave a failed compaction. Slice 1's rule gets the same check.
- **Text**: "Compacted automatically · idle 31 min · …"; from two hours,
  "idle 2 h".

Failure modes: a pass that throws is dropped and the timer goes on; a refused
spell waits for the thread's next turn.

### Slice 3: limit rule and handover summary

- **Setting**: `autoCompactLimitPercent` (`AutoCompactLimitPercent | null`, 50 to
  99, default `null`). Settings → Compaction → **Compact near a usage
  limit** offers Never, then 75, 80, 85, 90 and 95% used.
- **Cause**: `{ "kind": "limit-near", "window": "five_hour", "usedPercent": 91,
  "thresholdPercent": 90 }`. `window` is the provider's own name for the account
  window, as `ProviderRateLimitWindow.window` carries it.
- **Decision** (`decideLimitCompaction`): over the instance's stored account
  windows, the fullest one at or past the rule, counting an exhausted window
  with no share as 100%. Its crossing is the window plus `resetsAt`, so a thread
  is compacted once per limit period. A window with no reset, or one already
  reset, is passed over.
- **Rule** (`turnEndCompaction.ts`, `TurnEndCompactions`, renamed from slice 1's
  window-fill rule): after a turn, the limit rule is judged first and the
  window-fill rule only when it does not act, since one compaction serves both
  and only the limit rule writes a handover. The account windows come from
  `ProviderUsageLimitsService.snapshot()`, a stored reading; no provider is asked.
  Once the period's compaction exists, later turns in that period go to the
  window-fill rule, so a limit that stays high never stands in for it.
  `windowFill` also returns the thread's provider instance.
- **Handover** (`sessionCompaction.ts` `#writeHandover`): for a `limit-near`
  compaction of a runtime-kept thread (checkout threads since D-6), the host first asks the
  thread's own provider, tool-free, for a summary of the conversation it holds
  (newest first, at most 400,000 characters), then asks the runtime to compact.
  The text is stored in the summary content store, committed with the receipt,
  which names it as `handover.summaryId` with `throughSource`, the last message
  it read. A host-summarized thread needs none: its stored summary is the
  handover. A summary that fails lets the compaction go on without one. What it
  reads is fixed when the rule asks, and the spend ceiling reserves for it (its
  input plus 3,000 tokens of answer) beside the compaction, so a ceiling with
  room for only one refuses the rule.
- **Switch** (`withHandoverSummary`): a provider switch in any thread (not a checkout fork) reads
  `ContextHarnessService.handoverSummary` (the latest compaction, if the limit
  rule made it, and only while the last message it read is still in the
  thread, so a rewind past it never brings removed turns back) and leads the handoff with it in up to three 4,000-character
  blocks after the framing block. Where that leaves no room, the oldest verbatim
  messages give way and count as earlier messages. The record says
  `handoverSummary: true`. The summary is cut to 11,500 characters when written,
  so a switch carries all of it. A later switch on (A to B to C) still leads with
  A's summary until another compaction replaces it; the newest messages follow
  it verbatim.
- **Notice**: under the divider, "Codex is at 91% of its 5-hour limit. This
  thread is compacted and ready to move." with **Switch model**, which opens the
  composer's model picker through the composer scope.

Failure modes: a reading with no account windows never acts; a ledger that
cannot be read hands a switch the raw selection, as before.

### Slice 4: the point inside a turn

- **Seam** (`@octant/provider-sdk`): `ProviderCompactionPoint { tokens,
  contextWindow }`, optional on `ProviderSessionStart` and
  `ProviderSessionResume`; capability `compactionPoint` (Claude Code, Codex,
  and the Octant Harness endpoints report it).
- **Handing it over** (`compactionPointDriver.ts`): the host wraps every driver
  it builds so each start and resume carries the point, from the share for the
  driver's keeper (`autoCompactOctantWindowPercent` for Octant Harness,
  `autoCompactRuntimeWindowPercent` for runtimes) and the model's window, read
  at that moment: the window the request-fitting rules settle on
  (`resolveModelContextWindow`: an override, a learned window, the catalogue's,
  a reviewed profile), else the window the runtime itself last reported with
  its usage for that model on that instance (kept in host memory). A
  one-request session gets none, nor a model whose window nothing names yet,
  so a runtime whose catalogue names no window gets the point from its second
  session on.
- **Claude Code** (`claudeAutoCompactWindow`): it compacts at its
  auto-compact window less a fixed 33,000-token reserve (measured live 2026-11-08), the window being the
  smaller of the model's and the `autoCompactWindow` setting (clamped to
  100,000 to 1,000,000). The query gets `autoCompactWindow = tokens + 33,000`
  as a flag setting, so the person's settings files are untouched. A point at or
  past Claude Code's own, or one the clamp refuses, leaves its own point. The
  runtime's test-only percentage variable is not used.
- **Codex**: `model_auto_compact_token_limit = tokens` in the thread's own
  config on start and on every resume (Codex re-reads config only as restated).
- **Octant Harness** (`passesCompactionPoint`): before a step is sent, a
  request whose estimate (four characters a token, as the endpoints estimate
  fit) passes the point summarizes the earlier turns first, as a request that
  would otherwise be trimmed does. Once per turn, as before. With background
  compaction on (FR-4), the summary is prepared beside the steps once a request
  passes 65% of the point and swapped in at a later step boundary, so no step
  waits for it; a step that reaches the point first summarizes as above.
- **Settings**: under **Compact threads on a provider's agent**, the runtimes' own settings,
  through the existing route that lists other tools' servers, for a local window
  or a device the host's own person paired (`kind: "compaction-defaults"`).
  Claude Code is read per enabled
  account, from the folder that account's launch uses (an added, API-key or
  gateway account's own folder; the person's sign-in from their
  `CLAUDE_CONFIG_DIR`, else `~/.claude` and `~/.claude.json`): its switch,
  `DISABLE_AUTO_COMPACT`, its window (the settings file's
  `env.CLAUDE_CODE_AUTO_COMPACT_WINDOW` over `autoCompactWindow` and the
  per-model `modelSettings.<model>.autoCompactWindow`),
  `precomputeCompactionEnabled` (background summary) and `idleCompaction`.
  Codex's limit is read from `~/.codex/config.toml`. Nothing is written.

A share set in Octant overrides the runtime's own setting in the sessions
Octant starts, whether it is earlier or later than theirs: the maintainer asked
to override it, and Settings says so. Claude Code keeps its own point where the
share lands at or past it, or below what its clamp allows.

Failure modes: a runtime that ignores the point still meets the between-turn
rule; files that cannot be read show the runtimes' defaults.

## 9. Verification

| Acceptance criterion                                                                            | Test                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                  | Result | Change      |
| ----------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------ | ----------- |
| FR-1 (fill): Settings writes both shares                                                        | `SettingsView.test.tsx` "compacts Octant threads at 85% by default and leaves runtimes…"                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                              | Pass   | This change |
| FR-1 (fill): rendered on an isolated host                                                       | Playwright on a scratch host: defaults shown, 70% survives a reload, no clipping at 1280 and 390 wide, no console errors                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                              | Pass   | This change |
| FR-2: compacts past the share, under the turn                                                   | `windowFillCompaction.test.ts` (7 tests); `contextCompaction.test.ts` window-fill tests                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                               | Pass   | This change |
| FR-2: host compaction records cause and requester                                               | `sessionCompaction.test.ts` "records a compaction a rule the person set started…"                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                     | Pass   | This change |
| FR-9: timeline names the rule and the fill                                                      | `CompactionDivider.test.tsx` "says which rule compacted the thread…"                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                  | Pass   | This change |
| FR-10: refused rule leaves nothing behind                                                       | `windowFillCompaction.test.ts` "stops after any other refusal…"; `sessionCompaction.test.ts` "refuses a rule on a checkout thread with no open window…"                                                                                                                                                                                                                                                                                                                                                                                                                                                                                               | Pass   | This change |
| NFR-1: no repeat after a compaction that freed little                                           | `windowFillCompaction.test.ts` "does not compact again after a rule's compaction that freed too little"                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                               | Pass   | This change |
| NFR-1: one compaction per turn end                                                              | `windowFillCompaction.test.ts` "gives the same turn's end announced twice the same compaction id"                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                     | Pass   | This change |
| FR-1 (idle): Settings writes the minutes, off by default                                        | `SettingsView.test.tsx` "leaves quiet threads alone by default…"                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                      | Pass   | This change |
| FR-5: one compaction per quiet spell, above the minimum                                         | `idleCompaction.test.ts` (8 tests); `contextCompaction.test.ts` "compacting a quiet thread"                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                           | Pass   | This change |
| FR-5: Checkout threads only under an open window                                                | `sessionCompaction.test.ts` "refuses a rule on a checkout thread with no open window…"                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                | Pass   | This change |
| FR-9 (idle): timeline says how long it was quiet                                                | `CompactionDivider.test.tsx` "says how long the thread was quiet…"                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                    | Pass   | This change |
| NFR-2: a pass with nothing due reads nothing                                                    | `idleCompaction.test.ts` "reads nothing and asks no provider…" (500 threads, under 50 ms, zero reads)                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                 | Pass   | This change |
| FR-1 (limit): Settings writes the share, off by default                                         | `SettingsView.test.tsx` "leaves the limit rule off by default…"                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                       | Pass   | This change |
| Q-3: an account's own choice wins, Use default follows the default                              | `contextCompaction.test.ts` "an account's own choice wins over the default, and Use default follows the default"; `shell.test.ts` "reads a settings record with no account choices…"                                                                                                                                                                                                                                                                                                                                                                                                                                                                  | Pass   | This change |
| Q-3: the host reads the thread's account                                                        | `idleCompaction.test.ts` "waits as long as the account that ran the thread's last turn chose…"                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                        | Pass   | This change |
| Q-3: every rule on one page; an account's choice saves and shows                                | `SettingsView.test.tsx` "holds every compaction rule on the Compaction page…", "saves an account's own choice…"                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                       | Pass   | This change |
| FR-1 (idle, limit): all four rows rendered on an isolated host                                  | Playwright on a scratch host: defaults shown, 30 minutes and 90% survive a reload, no clipping at 1280 and 390 wide, no console errors                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                | Pass   | This change |
| FR-6: once per limit period, ahead of window fill                                               | `turnEndCompaction.test.ts` limit tests; `contextCompaction.test.ts` "compacting when an account limit gets close"                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                    | Pass   | This change |
| FR-7: handover written first, stored with the receipt                                           | `sessionCompaction.test.ts` "writes a handover summary with the thread's own provider…", "writes no handover summary…"                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                | Pass   | This change |
| FR-7: a switch leads with the handover                                                          | `conversationHandoff.test.ts` "handing a thread to another provider after the limit rule"                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                             | Pass   | This change |
| FR-8: notice, and Switch model opens the picker                                                 | `ComposerModelPicker.test.tsx` "opens from the limit notice under a compaction…"                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                      | Pass   | This change |
| FR-7 for checkout threads                                                                       | `codeSessionConversation.test.ts`; `sessionCompaction.test.ts` "writes a handover summary for a checkout thread…"; `codeOperationRuntime.test.ts` "leads a provider switch with the limit rule's summary…"                                                                                                                                                                                                                                                                                                                                                                                                                                            | Pass   | This change |
| FR-6 to FR-8 on a real runtime                                                                  | Not run: needs a live provider near its account limit                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                 | Open   | —           |
| FR-3: a session carries the point; Claude Code gets its window, Codex its limit                 | `compactionPointDriver.test.ts` (3); `codexDriver.test.ts` "hands the person's compaction point to the thread's own config…"                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                          | Pass   | This change |
| FR-3: Settings shows each runtime's own setting, read and not written                           | `agentToolingDiscovery.test.ts` "what the person's own runtime files say about compacting"; `providerToolingAccount.test.ts`; `runtimeCompactionDefaults.test.ts`; `SettingsView.test.tsx` "shows each Claude account's own compaction settings…"                                                                                                                                                                                                                                                                                                                                                                                                     | Pass   | This change |
| Background compaction: host-planned threads                                                     | `sessionCompaction.test.ts` "uses a summary prepared after the turn…", "discards a prepared summary when a pin, rewind or model change…", "never holds a message…", "reserves a background preparation against the spend ceiling…", "drops a prepared summary when its thread is done or archived"; `threadArchiveWatch.test.ts` "names a deleted text thread and a folder thread marked Done…"; `sessionCompaction.test.ts` "prepares no second background summary after one went unused…"; `turnEndCompaction.test.ts` "compacting in the background after a turn ends" (5); `contextCompaction.test.ts` "a summary prepared in the background" (3) | Pass   | This change |
| Background compaction: Pi spend                                                                 | `piDriver.test.ts` "hands Pi a prepared summary at its own compaction point…" (settles with the reported usage); `spendCeilingService.test.ts` "counts a summary a driver prepared ahead of time against the thread's ceiling once it settles"                                                                                                                                                                                                                                                                                                                                                                                                        | Pass   | This change |
| Background compaction: Octant Harness                                                           | `nativeHarnessLoop.test.ts` "swaps a summary prepared earlier in the turn at a step boundary", "counts a background summary's cost when the turn ends before it is used", "commits a background summary that is ready when the turn ends", "prepares no second background summary after one went unused, until a compaction happens"; `contextCompaction.test.ts` "prepares once a request passes 65% of the point, never without a point, and not again after one went unused"; `CompactionDivider.test.tsx` "says a compaction ran in the background…"                                                                                              | Pass   | This change |
| FR-4: Octant Harness summarizes earlier turns once a step passes the point                      | `nativeHarnessLoop.test.ts` "summarizes earlier turns inside a turn once its request passes the person's point"                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                       | Pass   | This change |
| FR-3 live, Claude runtime (Haiku 5.5, API key, 2026-11-08)                                      | First run failed: the catalogue names models by alias, so no window and no point, and with a window override the threshold landed at 58% (the reserve is 33,000, not 13,000). Both fixed in #2285; not re-run live                                                                                                                                                                                                                                                                                                                                                                                                                                    | Open   | #2285       |
| Manual Compact session live: Claude runtime and Codex text threads (API keys, 2026-11-08)       | Both completed: Claude 18,840 → 4,895 tokens; Codex 11,955 → pending the next report                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                  | Pass   | —           |
| FR-3 live, Codex (GPT Luna, API key, 2026-11-08)                                                | Codex's own log: a 60% share gave `model_auto_compact_token_limit` 155,040 of a 258,400 window                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                        | Pass   | —           |
| FR-2 live on an Anthropic-compatible Octant Harness endpoint (window override 6,000 and 12,000) | The rule fired with cause `window-fill` (65% of a 50% share), as journaled; every summary then ended `summary-failed`, as the manual Compact session did. Reproduced 2026-11-09: a host summary picked to the full safe budget of a nearly full small window is larger, as the endpoint measures it, than the window. Fixed by giving the summary request 85% of the budget; not re-run live                                                                                                                                                                                                                                                          | Open   | This change |

## 10. Codebase deltas and change log

### Codebase deltas

- FR-10 said a refused rule journals its skip. Refusals in this service leave no
  trace by design (S2), and a skip per turn would flood the ledger, so the
  requirement now says nothing is journaled.
- The design placed the window-less checkout path in the service; D-4 replaces it
  with the turn's own window.
- Review found that the first back-off applied to failed attempts only, so a
  completed compaction that left the window above the share was repeated after
  every turn, and that host threads read a usage report older than the latest
  compaction. Both are fixed as described in Slice 1.
- A second review found that a checkout thread on Octant Harness never named its
  window (the harness reports none, and plans none for checkout threads), so the rule never
  acted on it, and that a host-planned thread with no usage report kept reading
  its last compaction's figure after later turns refilled it. `windowFill` now
  falls back to the model's window as the request-fitting rules settle it, the
  harness reports each request's input as `contextTokens`, and a plan made after
  the latest compaction counts as fresher than that compaction's figure.
- The design had the idle sweep read last-turn times from projections. It
  reads the turns that ended while the host ran instead: that is also where it
  learns each checkout turn's window (D-4), and it keeps a pass free of reads. A
  thread whose last turn ended before the host started is not compacted for
  being idle.
- FR-7 said the raw selection after a handover covers only turns after it. The
  switch keeps the newest verbatim messages instead, and drops only the oldest
  when the summary needs room: the next model benefits from the exact last
  words, and the overlap is bounded by the handoff's own block limit.
- FR-7 covered text and folder threads only (D-5) until D-6 added checkout threads. A checkout fork's
  first turn still hands over without the summary.
- Slice 1's `WindowFillCompactions` became `TurnEndCompactions`, since it now
  judges the limit rule too.
- Review found that a limit period already answered still claimed every later
  turn, so the window-fill rule never ran in that period; that "Switch model"
  opened every picker under the workspace's shared scope; and that a 20,000
  character summary lost its end in a switch. Each is fixed as Slice 3 says.
- A second review found that a rewind after the limit rule still handed the
  summary over, with the turns the rewind removed, and that the spend ceiling
  reserved for the compaction alone. Both are fixed as Slice 3 says.

- FR-4 said the harness compacts instead of trimming inside a turn. It
  summarizes the turns before the running one, as its existing in-loop
  compaction does; a single turn that alone passes the point still meets the
  trim ladder.
- FR-3's acceptance names a reported `autoCompactThreshold`; the live check is
  open.

### Change log

- 2026-11-07: First draft from the maintainer request and the current code.
- 2026-11-07: Q-1 and Q-2 answered; D-1 to D-3 accepted, D-4 added; slice 1
  built with its detailed design and verification.
- 2026-11-07: Slice 2 (idle rule) built.
- 2026-11-07: Slice 3 (limit rule, handover summary, notice) built; D-5 added.
- 2026-11-08: Checkout handover summary built; D-6 supersedes D-5.
- 2026-11-08: The one-request scratch folder (`hand-off-scratch/<thread>`), used by
  the checkout handover summary and a folder thread hand-off, was never removed, and
  no thread purge reached it. Each request now removes it when it ends.
- 2026-11-08: Slice 4 (runtime compaction point, harness in-turn compaction,
  runtimes' own settings in Settings) built.
- 2026-12-14: Background compaction on threads Octant keeps: the host prepares
  a window-fill summary after the turn and commits it at the next request while
  the summarized prefix is unchanged; Octant Harness prepares one beside its
  steps and swaps it in at a step boundary.
- 2026-12-15: Review found that a summary Pi prepared on its fork only
  released its spend reservation, so no ceiling or usage page counted it. Its
  usage is now journaled under the thread.
- 2026-12-15: Review found that a discarded text or folder summary let every
  later turn above the share pay for another. Such a thread now prepares no
  second summary until it compacts again.
- 2026-12-14: Q-3 answered: every rule can differ per provider account. All
  rules moved to Settings → Compaction (from General, and **Compact Claude
  threads** from Providers & Models → Claude Code, now **Claude threads
  between scheduled runs**); the host reads each through
  `resolveAccountCompactionRules`.
- 2026-11-08: Review of the checkout handover: a conversation read that failed
  (the event store's scan bound on a long thread) threw out the whole limit
  compaction, a thread past 4,000 turns read its oldest part, identical texts
  shared one source, and every switch read the whole thread. Now a failed read
  costs only the handover, a thread too long reads nothing, each source names
  its turn, and the conversation is read only once a limit summary is found.
- 2026-12-15: A message sent while a rule's compaction runs goes into the
  queue instead of being held at Send; no runtime takes input into its
  compaction, so none is steered there.

## Compacting a session by a rule

**Compacting a session by a rule.** A person can also have Octant compact a
thread without asking each time, by a rule set in Settings (Compaction). A rule runs exactly the compaction above, through the same
service, as the `host-policy` caller: it is admitted wherever a local window is
and refused wherever one would be, and the person's setting stands in for the
confirm. A refused rule journals nothing. A checkout thread's session runs in the
checkout its window resolved, so a rule compacts a checkout thread only under the
window whose turn crossed it, and only while that window is still open. The requested event and
the receipt carry the rule's `cause`, and the timeline line reads, for example,
"Compacted automatically · window 91% full · 41.2K freed · summary by Octant
Harness". The limit rule, before a runtime compacts a thread, asks the thread's
own provider for a summary of the conversation the host holds (for checkout threads, its
public prompts and replies, read in a private host folder, not the checkout); the
receipt names it as `handover`, and a provider switch leads its handoff with it.
A rule never starts a replacement session on another provider. Which
rules exist, their defaults, and what is built are owned by
[Automatic compaction](#automatic-compaction).

**Messages during a rule's compaction.** The person never chose to wait for
a compaction a rule started, so the composer does not hold Send while one
runs: the message goes into the thread's queue, which the host holds while
the compaction runs and sends when it ends (within the queue's one-second
pass). A compaction the person asked for (their own `/compact`, **Compact
session**, or **Compact first**) still holds Send, as before. No message is
steered into a compaction: every runtime Octant compacts declines input into
it or takes it only afterwards. Codex 0.177.4 refuses to steer a compact turn
(`activeTurnNotSteerable`, turn kind `compact`, in its app-server schema);
OpenCode 2.5.1 keeps a steered message behind the compaction in its session
inbox; Pi 1.6.0 queues a `steer` for its next run; Octant Harness, the ACP
agents (Mistral Vibe, Google Antigravity) and a host summary take none; and
Claude Code 2.1.346 shows nothing that folds input into `/compact`, so its
adapter refuses input meanwhile. Each adapter's `steer` answers `unsupported`
during its own compaction, and the queue offers nothing to steer while the
thread compacts. A compaction a runtime makes by itself inside a turn is not
this case: the turn is still running, and a message steers into it as into
any running turn.

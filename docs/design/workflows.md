# Workflows

[Architecture](../architecture.md#modes-chat-work-and-code) states the system boundary.

A Workflow is a script that the host drives step by step: agent turns, reviewed
commands, plain steps, sleeps, questions, waits and child Workflows.
Every step is journaled, so a restart continues where the run stopped, and a run
spends model tokens only in agent steps. A Workflow differs from a
[Playbook](coordinator-threads.md#playbooks): a Playbook is a saved plan that a
coordinator's agent drives, so an agent turn sits between its steps. A Workflow
needs no agent turn between steps, because the host reads the journal and decides
the next one. Playbooks do not change.

Status: the engine's state machine, the worker that runs scripts, Work and Code
agent steps through the real Work and Code runtimes, redaction before append, the purge's
quiescence and erasure of workflow records, the definitions service (discovery,
review, validate, Enable and Disable, see
[Definitions and Enable](#definitions-and-enable)), the workflow service (see
[Authority](#authority)) and the [routes](#routes) over it are built and tested.
The host constructs the engine at start-up (see
[Production wiring](#production-wiring)), inert while the switch is off, and the
switch itself is a field of the shell settings. The agent's `octant_workflows`
tool (see [Agent tool](#agent-tool)) and the bundled `writing-workflows` skill
(see [Authoring skill](#authoring-skill)) are built. The person's surfaces are
built too: [the Workflows page](#the-workflows-page) in the Automation Center,
the Workflows switch in Settings › Experimental, a Workflows section in
Limits while enabled, Needs you rows for a run's questions, and Open run on a
step's thread.
[Outside content](#outside-content) is built: a run that takes in outside
content is marked, and each later agent thread gets a receipt before its send.

## Principles

- **The run is a journal aggregate, not a library's workflow.** Run state is an
  Octant event log with a rebuildable projection, the pattern Playbook runs use.
  A generic workflow library retries an interrupted activity on its own, keeps
  short sleeps in memory and keeps its retry count in memory. Each would need an
  override to meet "never repeat an uncertain side effect" and "the journal is
  authoritative".
- **One step at a time.** The host refuses a second step while one is open, so
  replay compares one ordered list of calls. A new activation starts only after
  the previous worker has exited.
- **Claims, fences and positive evidence.** Every agent turn is claimed in one
  journal transaction with the final admission check. The receiving service asks
  the engine, synchronously, at its last check before it journals acceptance, and
  a refusal is journaled before it takes effect. A launch counts as accepted only
  on the receiver's own durable record, and as unsent only on positive proof.
  Acceptance is monotonic: missing evidence never turns into "uncertain" at a
  deadline; only contradictory evidence does. An uncertain launch is repeated only
  by the person's **Run again**.
- **Only the Workflow continues its own turns.** Every path that continues a turn
  or arms a continuation (restart continuation, usage-limit defaults, resume
  buttons) asks whether a Workflow claimed the turn, and leaves an owned turn to
  the Workflow. Two owners of one turn would send it twice.
- **Output belongs to the claim.** A claim holds its thread's output expectation
  from before the send until every turn of the claim has ended or the claim
  proved unsent. A submission through a claim's port fills only that claim's
  expectation, so a later writer's expectation on the same thread is never
  answered by an old turn.
- **Disable revokes.** Disabling a definition advances its authorization epoch.
  A run with an older epoch is Revoked: nothing new starts, accepted turns run to
  their end, and only the person's **Reauthorize** lifts it. A new Enable never
  resumes an old run.
- **Expected failure is a value.** A refusal, a lost race and an unreadable
  record each have one recorded reason and one next action. Nothing throws past
  the engine to a person.

## Runs and the journal

Contracts are in `packages/contracts/src/scriptedWorkflows.ts`, the pure policy
in `packages/domain/src/scriptedWorkflowPolicy.ts`, and the server engine in
`apps/server/src/scriptedWorkflows/`. Every event is `@1`.

| Aggregate type                    | Id                         | Holds                                                        |
| --------------------------------- | -------------------------- | ------------------------------------------------------------ |
| `scripted-workflow-definition`    | the definition id          | `scripted-workflow-definition-enabled@1`, `…-disabled@1`     |
| `scripted-workflow-run`           | the run id                 | every run event, below                                       |
| `scripted-workflow-thread-link`   | the thread link id         | `scripted-workflow-thread-link-recorded@1`                   |
| `scripted-workflow-receipt`       | derived from scope and id  | `scripted-workflow-receipt-recorded@1`                       |
| `scripted-workflow-released-turn` | derived from the thread id | `scripted-workflow-turn-released@1` (turns a purge released) |

Run events carry the prefix `scripted-workflow-run-`: `started@1`, `admitted@1`,
`step-requested@1`, `command-progress@1`, `launch-claimed@1`, `launch-refused@1`, `launch-accepted@1`,
`launch-unsent@1`, `launch-uncertain@1`, `output-accepted@1`, `turn-ended@1`,
`step-settled@1`, `outside-content@1`, `labelled@1`, `paused@1`,
`continue-scheduled@1`, `continued@1`, `reauthorized@1`, `attempt-authorized@1`,
`cancel-requested@1` and `ended@1`.

- **Events by step kind.** A `step` or `sleep` journals `step-requested`, then
  `step-settled`. An `agent` journals `step-requested`; per claim,
  `launch-claimed` and then `launch-accepted`, `launch-unsent` or
  `launch-uncertain`; `launch-refused` when the fence or the spend ceiling refused
  the claim; `output-accepted` when output arrives, which may come before
  `launch-accepted`; `turn-ended` per accepted claim; and `step-settled`.
  A [command](#command-steps) journals `step-requested`, its `command-progress`
  records and `step-settled`.
  An `ask` journals `step-requested` with its deadline, when it has a `timeout`,
  and then `step-settled` ([Questions](#questions)). A `wait` journals
  `step-requested` with its deadline, when it has a `timeout`, and for a thread
  wait the baseline it armed with, and then `step-settled`
  ([Waits](#waits)). A `start` step journals `step-requested` with the child's
  Workflow and input, and `step-settled` in the transaction that ends the child
  ([Child runs](#child-runs)).
- **The journal holds the full request.** The host canonicalizes a new call's
  arguments (keys sorted, UTF-8), computes `argsDigest`, redacts the request and
  journals `step-requested` with the whole redacted request (see
  [Redaction](#redaction)). Every launch uses
  that journaled request, never live arguments, so recovery needs no worker.
- **Fields a question, a wait and a child run add.**
  - `step-requested` carries a thread wait's `baseline` (the thread's latest
    finished turn id and the arming time). `attempt-authorized` carries a fresh
    `baseline` for every retried attempt, so each attempt counts finishes from
    its own arming.
  - `started` carries `attenuated` (`snapshot` and `factsDigest`) for a child
    run only. It is the approval the child runs under when its level is below
    its reviewed maximum, kept apart from the revision, and it is the run's
    approved snapshot until a reauthorization replaces it.
  - `step-settled` carries `answer`, `closedBy`, `signal` and `finishedAt`. A
    question or wait that timed out gives the script `null` (a `.try` wait gives
    `{ ok: true, value: null }`). A `start` step's result is read from the
    child's own `run-ended` (`{ outcome: "completed", value }`, or `{ outcome,
    reason }`), never copied from the step's settlement.
  - A receipt's `principal` is a person's principal, or `{ kind: "agent" }` for
    an agent's signal. A signal names its wait by `<seq>:<attempt>`.
  - A thread wait settles by the thread-finish rule: only completed turns
    count, a finish at or after the arming time counts, the baseline turn never
    does, and there are no idle-time gates. A thread that was archived, moved or
    deleted fails the wait with Retry offered; a purged thread offers Cancel
    only.
- **Event identity comes from aggregate and version.** An event's id is derived
  from its aggregate type, aggregate id and the version it lands at. Every legal
  event, such as a second claim, a second pause or a repeated label, lands at a new
  version and so gets a new id. A writer that loses a race gets
  `DuplicateEventIdentity` or `ConcurrencyConflict`, reads the run again and
  decides again. It never replays the effect of the decision that lost.
- **Operation ids name what a run creates**, so a lookup can find it after a
  crash: the agent thread (`runId`, `seq`, `attempt`), the thread link, and the
  launch (`runId`, `seq`, `attempt`, `slot`, `claim`), which seeds the Work
  request id and turn id.
- **One driver per run.** The run driver decides for one run at a time through a
  queue per run and appends with `expectedVersion`. The output path (a claim's
  `output-accepted`) also appends to a run; it reads the run's version inside its
  own transaction and runs no effect before the append commits.
- **Actors.** A person's command uses the actor other person commands use
  (`local-user`, or `remote-device`). Engine events use `system`. An agent's
  action uses `system` with `by: { kind: "agent" }` in the payload and never names
  a thread in an actor. The one place a run event holds a thread id is
  `ownerThreadId` in `started`, which a purge reads to remove the run tree with its
  owner.

### Receipts

- Every successful command appends its receipt in the same transaction as its
  effect: Enable, Disable, and a person's Start, Continue, Continue at reset,
  Reauthorize, Retry, Run again, Cancel, answer, withdraw and signal. A read writes
  none, and a refused command writes none. Of these, the engine builds Enable,
  Disable, Continue, Continue at reset, Reauthorize, Retry, Run again, Cancel,
  answer, withdraw, signal and the person's Start.
- A person's `commandId` is scoped to the host. A `signalId` is scoped to its run.
  An agent's start `key` is scoped to its thread and definition, and its run id is
  its receipt.
- A repeat with the same principal, kind, target and value digest answers the
  stored outcome, after the caller's authority is checked again. Anything else is
  `command-id-reused` (`signal-id-reused` for a signal). A second writer with the
  same scope and id loses on the receipt's version, reads it and answers from it.

### Size limits

Every value lands whole in one journal event, so each limit protects stored data.
Limits count the encoded JSON, escapes included, except ids, which count their
own UTF-8 bytes because callers choose them. An event is at most 192 KiB.

| Field                                  | Limit               |
| -------------------------------------- | ------------------- |
| Definition source                      | 128 KiB             |
| Declaration                            | 32 KiB              |
| Approval snapshot                      | 8 KiB               |
| Step request                           | 96 KiB              |
| Agent brief                            | 32 KiB              |
| Step value, run input                  | 64 KiB              |
| Accepted agent output                  | 60 KiB              |
| Reply                                  | 16 KiB              |
| Messages, reasons, failure text        | 2 KiB               |
| Output errors                          | 4 KiB               |
| Hold detail                            | 1 KiB               |
| Label title                            | 512 bytes           |
| Label URL                              | 2 KiB               |
| Label tags                             | 8, of 64 bytes each |
| Command id, signal id, agent start key | 128 bytes           |
| Ancestors of a child run               | 16                  |

## Claims and launch identity

Before every agent turn, the driver runs one journal transaction that:

1. reads the run again, and refuses if the run or any ancestor has ended or has
   `cancel-requested`, if the run is paused, Revoked or Suspended, or if an
   erasure barrier covers its Project, its run tree's owner thread or the
   attempt's thread;
2. checks admission from current records: the Workflows policy (switch on,
   platform supported, the run's epoch current, the approved snapshot's live
   facts), the agent-turn count of the run tree, the thread rules for a continued
   thread (not in Plan, not Done, same level, provider instance, model and
   execution policy), and that the provider's sign-in permits unattended turns
   (otherwise the step fails as `unattended-refused`);
3. appends `launch-claimed@1` with the launch's full identity.

The launch seed is `runId:seq:attempt:slot:claim`.

- `slot` is `first`, `correction-<n>` or `continuation-<n>`. `n` advances only
  when a claim in the previous slot of that kind was accepted.
- `claim` counts claims within one slot, starting at 1. A slot is claimed again
  only after positive proof that the previous claim sent nothing, or that its
  accepted turn was refused before any provider request. A new identity therefore
  never duplicates a launch that may have run.

The identity depends on the Project's mode, read inside the claim's
transaction:

- A Work step's identity is a request id and a turn id, each derived from the
  seed (`<seed>:request`, `<seed>:turn`).
- A Code step's identity is an operation id and a requested session id
  (`<seed>:operation`, `<seed>:session`). The receipt records the requested
  session, never the one Code later selects.

A Code step's turn runs through the Code adapter (see
[Code agent steps](#code-agent-steps)). A `w.start` step claims a child run's
id instead and runs as a [child run](#child-runs).

### Recovering a new Code thread's creation

A new Code thread's creation can stop partway: the host crashed, or a rollback
could not remove the folder it made. Its checkout's receipt then stays behind,
and creating the thread again under the same id would meet it. So before the
driver claims such a step again, when an earlier claim of the same attempt
never linked the thread, it asks Code to recover that creation by the thread
id (`recoverUnboundCreation`, see
[Code checkouts](code-worktrees.md#repository-identity)):

- `bound` (the thread exists) or `clear` (nothing is left): the claim is made.
  A `bound` thread is adopted by the claim.
- `pending`: the run pauses as `checkout-pending`, naming the folders. For a
  folder whose removal could not finish, the message says Continue tries
  again. For a folder recovery kept because it may hold work, the message
  names it and maps
  [recovery's outcomes](code-worktrees.md#repository-identity) to the run's
  buttons: Continue asks recovery again, which clears the folder only once the
  person has discarded it (or when it was kept only because a Git read
  failed); Retry starts a new thread, which keeps the folder; Cancel ends the
  run.
- `read-failed`: nothing is recorded, and the driver looks again after 30
  seconds.

The thread's preparation can answer the last two itself, from Code's own
creation: `checkout-pending` makes the claim unsent and pauses the run in one
append, and `read-failed` records nothing and is looked at again after 30
seconds.

The step's branch is derived from its thread id, so creating the same thread
again asks for the same branch. That branch can outlive the folder: a kept
folder whose branch gained a commit and was then discarded, or a folder
deleted outside Git once `git worktree prune` ran. Code then refuses the
creation as `branch-collision`, and the run pauses as `turn-refused` with a
message of its own, not Code's (Code's asks a window's person to check a
refreshed name). The message names the branch and the way out:

- Retry starts the step on a new thread, with a new branch. The old branch and
  any commit on it are kept.
- To use the same thread, the person deletes the branch and presses Continue.
  `git branch -D <branch>` discards any commit only that branch holds, so
  Retry is the way to keep such a commit.
- Cancel ends the run.

Continue without deleting the branch is refused the same way again.

Recovery runs in the driver, not in the launch adapter, so every caller keeps
the erasure rule: under an erasure barrier no recovery runs and the claim waits
on the erasure. Reads for evidence still run there. The purge and the next host
start deal with the folder.

## The fence

The engine gives each send a synchronous `admissionCurrent(claim, phase)` check.
The receiving service calls it at its own admission points: before its spend
admission and acceptance record with nothing awaited in between (`admission`),
and again while it prepares an accepted turn, before its provider request
(`preparation`). The check reads the run's records from the journal synchronously
and answers `current` only if every condition holds. A read error refuses.

A step that creates a new Code thread also calls it at `creation`: once before
the call to Code, and again at Code's creation boundary, just before Code
commits the thread. At creation the thread does not exist yet, so the fence
leaves out the three conditions that read it: `ingestion` (the receipt needs
the thread, and the store can answer `ignored` for one it does not know),
`plan-mode` and `thread-changed`. Admission checks all three on the created
thread before the turn is accepted. Every other condition holds at creation as
at admission, so a cancel, revocation, switch-off or erasure that commits
before the boundary makes no thread. The predecessor rule reads `creation` as
before acceptance, like `admission`; only `preparation` is after it.

The conditions, and the cause named for the first one that fails, in this order:

| Cause                     | Holds when                                                                              |
| ------------------------- | --------------------------------------------------------------------------------------- |
| `cancelled`               | the run and every ancestor are neither ended nor cancel-requested                       |
| `superseded`              | this claim is still the step's current claim                                            |
| `continuation-superseded` | for a continuation, the predecessor rule holds (Recovery, below)                        |
| `expired`                 | the attempt's deadline has not passed                                                   |
| `revoked`                 | the definition exists and the run's authorization epoch is not older than its own       |
| `suspended`               | Workflows is on and the platform is supported                                           |
| `erasing`                 | no erasure barrier covers the run's Project, its tree's owner or the attempt's thread   |
| `ingestion`               | for a run marked as holding outside content, the thread's ingestion receipt is recorded |
| `plan-mode`               | the thread has no Plan access                                                           |
| `thread-changed`          | the thread's level, provider instance, model and policy match                           |
| `authority`               | the Project is active and the approved snapshot's live facts hold                       |

**A refusal is journaled before it takes effect.** The first time the fence
refuses a claim, it appends `launch-refused { cause, phase, by }` to the run,
synchronously, and only then answers `refused`. At most one refusal is recorded
per claim; a second answers the first.

- At `creation`, the receiver makes no thread. At `admission`, the receiver
  records nothing for the turn. At `preparation`, it fails the accepted turn as
  withdrawn before any provider request. Either way nothing is dispatched. A
  refusal at `creation` or `admission` is recorded as `launch-unsent` with the
  fence's journaled cause, and a run fold that finds an acceptance or output
  after one reads the claim as uncertain.
- A crash after the append reads as that refusal, with its exact cause and phase.
- If the append fails, the fence answers `refused-unrecorded`. The receiver
  refuses just the same and never dispatches. The engine, finding no record,
  decides the claim again (at `creation` or `admission`), or reads the withdrawn
  turn's end as `refused` with reason `unknown`, whose row claims again (at
  `preparation`).
- The spend ceiling uses the same path. Before the receiver answers a typed spend
  refusal for a claimed send, it calls the engine's synchronous
  `recordRefusal(claim, "spend-ceiling")`, which appends
  `launch-refused { spend-ceiling, admission }` with `by: receiver`. If that append
  fails, the refusal stands with nothing recorded.
- Extension trust is not a workflow fact, but a workflow turn must not run on
  stale extension material. Work resolves a turn's extensions while it prepares
  the turn and keeps that material until admission. At its admission point for a
  claimed turn, next to the fence and with nothing awaited between, Work confirms
  that every extension it resolved is still installed, trusted and enabled: the
  catalog's epoch is the same, each package has the digest, version and extension
  it had, each selected component is still effective, and each standalone skill is
  still at its digest and effective. If one is not, or the catalog cannot be read,
  Work calls the engine's synchronous `recordRefusal(claim, "authority")` and
  refuses the turn before its acceptance, with no provider request. The journal
  holds `launch-refused { authority, admission }` with `by: receiver`, and the run
  pauses as `authority-changed`. An ordinary Work turn, which has no claim, is
  admitted as before. A Code step's turn gets the same check (see
  [Code agent steps](#code-agent-steps)).

So every cancel, revocation or switch-off that commits before acceptance refuses
the turn. One that commits later finds an accepted turn, which the receiver may
still refuse in its own preparation.

### Authority facts

Enable records the approving facts in the snapshot's `facts`, and
`factsDigest` is the digest of those facts in the engine's canonical JSON form.
Every claim and the fence read the same facts again, synchronously, through the
workflow's own reader (`readScriptedWorkflowAuthorityFacts`,
`scriptedWorkflowAuthorityFacts.ts`), compute the digest of what they read now,
and compare it with the digest of the facts in the run's own approved snapshot.
A different digest is `authority`. A captured digest is never checked only for
being present: the routine reader (`resolveAutomationAuthorityLiveFacts`) counts
any non-empty digest as a match, so it is not reused.

Each fact is read from its own source, handed to the reader as a narrow function
rather than a host singleton. A source that throws, or has no answer for a fact
that must exist, makes the fact unreadable, and an unreadable fact counts as
changed.

| Fact                  | Live source                                                                                                                    | Fails closed when                                                                                                      |
| --------------------- | ------------------------------------------------------------------------------------------------------------------------------ | ---------------------------------------------------------------------------------------------------------------------- |
| Host id               | the host's identity                                                                                                            | it cannot be read                                                                                                      |
| Project               | the Project store: that it exists, is active, its mode, its version and its latest binding revision                            | it is missing, archived or has another version, mode or binding                                                        |
| Approving principal   | a local window, or for a device: its registration is current and it is the host's person (paired by them at Full)              | the device is revoked, expired, narrowed or no longer the person; no device reader                                     |
| Run level             | the run's own level, the lower of its own and each ancestor's for a child                                                      | it differs from the snapshot's level, or is above the Project's [highest level](approvals.md#a-projects-highest-level) |
| Each model's provider | the provider registry: the instance is enabled and its catalog lists the model                                                 | it is disabled, gone or no longer lists the model; the catalog is unreadable                                           |
| Execution posture     | the posture the run's level gives a Work thread, with the Project's own Strict, Full access sandbox and Auto reviewer settings | any of them differs                                                                                                    |

A Work thread takes no agent profile, so the snapshot holds no profile fact for
Work: a profile's version and default execution policy are not read. The
execution posture above is what a Work step actually runs under.

For a step on a continued thread, the same reader also answers the two thread
causes of the table above. A thread with Plan access is `plan-mode`. A thread whose level
differs from the run's, or whose provider instance or model is not one the
snapshot approved, is `thread-changed`. The posture follows from the level, so
one comparison covers both. The thread is read as a Work thread, or failing
that through the host's Code thread reader, which answers the same level,
provider instance and model for a Code thread.

A step's own new thread does not exist before its creation, so the claim's own
check (which names no phase) and the fence at `creation` do not read it. From
`admission` on, the step has a thread: one whose id does not resolve, or that
reads as missing, is `thread-changed`, because the turn would otherwise run on
a thread that is no longer the one the step made or continued.

Unreadable and changed facts pause the run as `authority-changed`, whose
Reauthorize approves the facts as they are now.

## Launch evidence

After the claim, the adapter prepares the thread (creating it with its derived id,
or adopting one an earlier claim created), records the thread link, holds the
output expectation, and sends with the fence. Each send is registered in memory as
in flight until it answers. Each outcome is backed by the receiving service's own
answer or journal.

- A lookup is used only when no send for the claim is in flight in this process:
  the send has answered, or the host restarted, which loses every in-memory send.
- A lookup is host-internal and read-only, and never sends again. It answers
  `found`, `absent`, `thread-missing`, `conflict` or `read-failed`. Only `absent`,
  from a complete read, is proof.

| Class     | Meaning                                                                                                                                                                                                                                                  |
| --------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Accepted  | The receiver holds the claim's request id with the claim's turn id, or the claim's output was accepted (only the claim's own turn can submit). A `launch-refused { preparation }` still reads accepted: it is the normal withdrawal of an accepted turn. |
| Unsent    | The send answered a refusal or `draining`; or the run holds `launch-refused { creation }` or `{ admission }` and a complete read finds no turn; or, with no send in flight, a complete read finds no turn for the request id.                            |
| Uncertain | The receiver holds the request id with another turn id or prompt, or with the claim's turn id after a `launch-refused { creation }` or `{ admission }`.                                                                                                  |

- **Unavailable evidence is not uncertainty.** A lookup that answers
  `read-failed` is repeated every 30 seconds, with no limit: past the step's
  deadline, across restarts, and after a Retry or Run again has moved the step on.
  Meanwhile the step shows "waiting for evidence" with the time it started. When
  the deadline passes, the driver interrupts the claim's turn by identity, in case
  it exists, and keeps looking. A cancel ends the run once the evidence arrives.
  The reason: a read that failed says nothing about whether a turn ran, and
  guessing "uncertain" would ask the person to repeat a launch that may have run.
- **`thread-missing`** is read against what is known. With no link and no Work
  record, a crash came before creation: the claim is unsent, and the next claim
  creates the thread. If the thread's purge is recorded and the thread is gone,
  a claim with nothing accepted is recorded unsent and the step settles
  `failed { thread-purged }`. If the thread is known to have existed and is
  missing with no purge, that contradicts the claim, and the launch is uncertain.
  An accepted claim whose end was never recorded is uncertain either way: a purge
  quiets an attempt before it erases the thread, so a missing end is not proof.
- **`launch-accepted@1`** records the receipt (the Work turn id) and `acceptedAt`.
  **`launch-unsent@1`** records the proof (`answer` or `absent`) and a reason from
  the refusal map; only an absence with nothing journaled on the run or at the
  receiver reads as `unknown`. **`launch-uncertain@1`** settles the step as
  `unknown` and pauses the run as `unknown-outcome` in the same transaction.
- **Drain obligations outlive the step.** Every claim that is accepted, or that
  has no conclusive evidence yet, stays on the run's drain list until its turn's
  end is recorded or it is proven unsent, whichever attempt or step is current.
  Its output hold stays until then. A late acceptance found for a superseded or
  settled attempt is recorded with `launch-accepted`; its turn is interrupted by
  identity and its `turn-ended` recorded, and the settled step does not change.
- **An earlier obligation does not hold back the next claim.** An earlier
  attempt's or a settled step's drain obligation does not hold back the open
  attempt's next claim. Only a claim that continues the same thread waits for it,
  as for a busy thread, because that is the only claim whose send could meet the
  old turn. A turn being drained is asked to stop once, and again after each
  30-second retry or a host restart.

### Turn count

An agent claim reserves one turn of the run tree's agent-turn count when it is
claimed. A `launch-unsent`, and a turn refused before its provider request, give
the turn back. A child claim reserves none.
At the limit the run pauses as `limit` before or after a slot exists.

## The refusal map

Every refusal has exactly one reason and one next action. A receiver's answer maps
to a reason, and the reason picks the action
(`SCRIPTED_WORKFLOW_RECEIVER_ANSWERS`, `SCRIPTED_WORKFLOW_REFUSAL_ACTIONS`). A
fence cause maps to the reason of the same name, except `erasing` to `cancelled`
and `ingestion` to `ingestion-unrecorded`.

| Receiver answer or cause                              | Reason                    | Then                                                                                                                                                                                                     |
| ----------------------------------------------------- | ------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Fence `cancelled` or `erasing`                        | `cancelled`               | Finish the cancel.                                                                                                                                                                                       |
| Fence `superseded`                                    | `superseded`              | Nothing for this claim.                                                                                                                                                                                  |
| Fence `continuation-superseded`; `predecessor-failed` | `continuation-superseded` | Pause as `continuation-superseded`; a scheduled continue is dropped.                                                                                                                                     |
| Fence `expired`                                       | `expired`                 | Settle `timed-out`.                                                                                                                                                                                      |
| Fence `revoked`                                       | `revoked`                 | Nothing; the run is Revoked. After Reauthorize the slot is claimed again.                                                                                                                                |
| Fence `suspended`                                     | `suspended`               | Claim again at switch-on.                                                                                                                                                                                |
| Fence `ingestion`; `ingestion-unrecorded`             | `ingestion-unrecorded`    | Claim again after 30 seconds; the next send records the receipt first.                                                                                                                                   |
| Fence `plan-mode`; `plan-mode`                        | `plan-mode`               | Pause as `plan-mode`.                                                                                                                                                                                    |
| Fence `thread-changed`; `thread-done`                 | `thread-changed`          | Pause as `thread-changed`.                                                                                                                                                                               |
| Fence `authority`; `unauthorized`                     | `authority`               | Pause as `authority-changed`.                                                                                                                                                                            |
| `draining`                                            | `capacity`                | Claim again after 30 seconds.                                                                                                                                                                            |
| `thread-busy`                                         | `thread-busy`             | Claim again when that turn's end is recorded, re-checked every 30 seconds.                                                                                                                               |
| `output-busy`                                         | `output-busy`             | As `thread-busy`. This run's own earlier claim is waited for. If the thread is idle and another writer still holds the expectation, the step fails as `output-busy`.                                     |
| `spend-refused`; `launch-refused { spend-ceiling }`   | `spend-ceiling`           | Pause as `spend-ceiling`.                                                                                                                                                                                |
| `harness-paused`                                      | `harness-paused`          | Pause as `harness-paused`.                                                                                                                                                                               |
| `unattended-refused`                                  | `unattended-refused`      | The step fails as `unattended-refused`.                                                                                                                                                                  |
| `stopped`                                             | `stopped`                 | The step fails as `stopped`, and nothing claims it again: the person stopped the turn before it ran, so sending it again would overrule them.                                                            |
| `cannot-resume`                                       | `cannot-resume`           | Pause as `cut-off` again, with the new detail.                                                                                                                                                           |
| `nothing-journaled`                                   | `unknown`                 | Claim again now; the next send records its cause.                                                                                                                                                        |
| `other-refusal`                                       | `turn-refused`            | Pause as `turn-refused`, with the service's message; a step's thread refused as `branch-collision` has its own (see [Recovering a new Code thread's creation](#recovering-a-new-code-threads-creation)). |

The reason: a refusal that took effect without a recorded reason would leave a
run that cannot say why it stopped, and recovery could not tell a fenced claim
from a lost one.

## Turn ends and settlement

A step's turn has ended when the receiving service records the end of that exact
turn (the Work request id and turn id). Notifications are only wake-ups. The
engine reads the outcome from the receiver's records in this order, so a second
restart reads it the same way (`turn-ended@1`):

1. **refused**: the receiver failed the accepted turn in its own preparation
   because the fence refused it, before any provider request. It reads like an
   unsent claim: the turn goes back to the count, and the claim's `launch-refused`
   cause picks the row of the refusal map. A claim with
   `launch-refused { preparation }` reads `refused` whatever the receiver recorded
   after it, because no provider request follows a refusal.
2. **stopped**: the person stopped the turn.
3. **usage-limited**, with `resetAt` and `resetValid` when recorded.
4. **completed**.
5. **failed**: a provider or service failure other than a restart.
6. **cut-off**: the turn was interrupted by a host restart. A lost stop marker
   reads as cut-off, which is the safe side: the person is offered Continue,
   Retry and Cancel with the warning that the turn may have done part of its work.

A turn that anyone starts later on the same thread never settles or changes the
step.

**Settlement of an agent step** is decided once every claim of the attempt has
evidence and no accepted turn of it is running. After a timeout or cancel
interrupts a turn, the driver waits for in-flight sends, interrupts any turn they
report accepted, and repeats until nothing changes. Then, inside the settling
transaction, in this order:

1. `cancel-requested` on the run or an ancestor settles `cancelled`. A cancel
   that commits while the driver is reading a reply still wins: the settling
   transaction reads the run again and leaves the step to the cancel.
2. Accepted output settles `done` with it. Output is accepted only at or before
   the deadline, so it never loses to it.
3. The deadline settles `timed-out` when it has passed and the attempt's last
   accepted turn did not end at or before it. An attempt with no accepted turn
   counts too.
4. Otherwise the last accepted turn's outcome decides:
   - `completed` with no schema settles `done` with the reply. A reply that cannot
     be read waits 30 seconds and tries again, since settling without it would
     lose it for good;
   - `completed` with a schema and corrections left claims `correction-<n>` in the
     same transaction, when admission passes;
   - `completed` with a schema and none left settles `failed` (`no-output`);
   - `failed` or `stopped` settles `failed` (`failed` or `stopped`);
   - `cut-off` pauses as `cut-off`;
   - `usage-limited` pauses as `usage-limited`; when the reset is valid and
     "Resume at reset by default" is on, `continue-scheduled` is appended in the
     same transaction;
   - `refused` follows the refusal map.

A `done` settlement can also mark the run, in the same transaction and before
the script sees the reply (see [Outside content](#outside-content)).

A correction the outcome calls for after the deadline is refused by the fence as
`expired`, and the step settles `timed-out`.

### Deadlines and the time rule

Deadlines are absolute timestamps in `step-requested`, `attempt-authorized` and
`continued`, so recovery rebuilds them without the worker.

- An agent step's `timeout` (default 2 hours) counts only while the run is not
  paused. `paused` records the time left, measured from the time of the record
  that caused the pause (a turn's `endedAt`, for example), never from when the
  driver got to it. The command that ends the pause records a new deadline: the
  time left from now, or the full timeout for Retry and Run again. A Revoked or
  Suspended run is not paused, so its agent deadlines keep running and still
  interrupt. A pause answered while Workflows is off is over as well, so the
  step can run out of time before the switch is on.
- Sleep deadlines are wall-clock times and keep running during a pause.
- **The time rule.** The winner is decided when the step settles, inside that
  transaction, after draining, by comparing durable times: a receiver's end
  event's `occurredAt`, an `output-accepted`'s `occurredAt`. A record at or before
  the deadline wins; one after it loses. The rule holds whenever settlement
  happens, so a turn that ended before the deadline still decides after a restart
  that came later. The reason: comparing against the clock at settlement would
  let a slow restart turn a finished step into a timeout.
- Late input is refused at the door (output as `expired`), before anything is
  journaled, also while the run is Suspended or Revoked and the step is not yet
  settled. An answer or a withdrawal follows it today (see
  [Questions](#questions)); a signal follows them (see [Waits](#waits)).

## Questions

`w.ask(name, { title, choices, detail?, links?, timeout? })` journals
`step-requested` with the normalized request: plain-string choices expand to
`{ value }`, `timeout` becomes `timeoutMs`, and choice values stay unique. With
no `timeout` the question has no deadline. A question has no `.try` form: one
that goes unanswered returns `null` already, so `w.ask.try` fails the run as
`invalid-arguments`.

- **Identity.** A question is listed and answered under the request id
  `scripted-workflow-question:<runId>:<seq>:<attempt>`. The pending-request list
  carries it as a `workflow-question` row to the host's person only, for
  readers that send `reads=workflow-questions` (see
  [Approvals](approvals.md)). It lists a question while the run is Suspended or
  Revoked too, and not once its deadline has passed.
- **Answer and withdraw** are commands of the host's person (see
  [Authority](#authority)). Both are refused as `not-open` unless that exact
  question and attempt is open and its deadline has not passed (an answer at the
  deadline itself is accepted), also while the run is Suspended or Revoked, and
  also with Workflows off: they journal, and nothing they cause runs until
  switch-on. An unknown choice, or a missing reason where the choice requires
  one, is refused as `invalid-answer`. A refused command writes no receipt.
- **Settlement.** An answer settles the step `done` with `closedBy: "answer"`
  and the `answer` (choice, reason, `answeredAt`, the person's principal); the
  script reads `{ choice, reason?, answeredAt }`. A withdrawal settles it `done`
  with `closedBy: "withdraw"` and no answer. A deadline settles it `timed-out`
  with `closedBy: "deadline"`. The script reads `null` for both of the latter,
  and neither pauses the run: `closedBy` tells them apart.
- **A repeat.** A receipt binds the question, attempt, choice and reason. The
  same command id from the same person answers its first outcome, also after a
  restart, once the person's authority is checked again; the same id for
  anything else is `command-id-reused`. Another id against a question that has
  settled is `not-open`.

## Waits

`w.wait(name, request)` opens a wait the host settles from an outside event. The
request can be `{ signal: true, timeout? }`,
`{ thread: <thread ref of an agent step>, until: "turn-finished" | "done", timeout? }`,
or `{ pullRequest, until, timeout? }`. `timeout`
becomes `timeoutMs`; with none, the wait has no deadline. A wait is listed
under the wait id `<seq>:<attempt>`, which the run answer's `waits` carries for
every open wait. `w.wait.try` returns `{ ok, value }` like the other steps, but a
signal wait has no `.try`: it fails the run as `invalid-arguments`, since a
timeout already returns `null`.

- **Signal.** A signal is a command (`signal`, with the run, `waitId`, a
  `signalId` of at most 128 bytes and a `value`). The value is canonicalized,
  redacted and limited to 64 KiB, and the script reads it as the wait's value.
  The check order is: authority, the value, the receipt, then the wait. A repeat
  of the same signal answers its first outcome, also once the wait has settled
  and once the run has ended or been revoked: an agent's repeat meets only the
  caller's own gate (thread, Project, Plan, step thread, level), not the run's state;
  the same `signalId` with anything else is `signal-id-reused`. Any other signal
  for a wait that is not open (another attempt's, or one past its deadline,
  which a signal at the deadline itself still beats) is `wait-not-open`. A
  refused signal writes no receipt, so one refused before its wait opened can be
  sent again once it opens. The receipt is appended in the same transaction as
  the settlement, which records `signal` (`signalId`, `waitId`, the value's
  digest, `receivedAt` and, for an agent, `by`). An agent's signal from a
  thread that holds outside content marks the run in that transaction (see
  [Outside content](#outside-content)). A signal journals while
  Workflows is off and while the run is Suspended or Revoked, and nothing it
  causes runs until switch-on. A signal after the deadline is refused even then.
- **Thread wait.** "Finished" (`turn-finished`, or `done` for a thread marked Done) follows the thread-finish rule: only a completed
  turn counts, a finish at or after the arming time counts, and the turn that was
  already the thread's latest when the wait armed never does. A Done mark
  counts at the time it was made, whether or not it put the thread away. There
  are no idleness gates. The wait arms with a baseline (the thread's latest finished
  turn and the arming time), which is read again at every Retry, so a retry never
  settles on what an older attempt saw. The host reads the thread when Work
  commits a change to it, at host start, and once more just before it times out,
  so a completion at or before the deadline wins and a rewind or an undone Done
  does not count. While the run is Suspended or Revoked the wait still reads the
  thread on a wake and settles a finish at or before its deadline, so a later turn
  cannot replace it; only the `timed-out` settlement waits until the run can act.
  The script reads `{ finishedAt }`, or `null` after the deadline.
- **A thread that is gone.** A thread that is archived, moved or deleted fails
  the wait as `failed`; the run pauses as `step-failed`, and Retry
  arms a fresh baseline. A thread that is permanently erased fails it as
  `thread-purged` and offers Cancel only, since no retry could read it. `.try`
  returns `thread-purged` to the script. Once the deadline has passed with no
  qualifying finish, the wait times out instead, whatever happened to the thread.

### Pull-request waits

The host resolves one canonical pull request when a wait arms. It can use a
Code step's `thread` ref owned by the run, `"trigger"` for a host-approved
trigger pull request, or an explicit number or URL in the authorized Project.
Only trigger admission supplies the trusted PR on the run's start record.
The approved GitHub opened-pull-request source can supply one from its
journaled event. Webhook payloads, event bodies and workflow input confer
no trigger authority. The pin includes closed and merged pull requests. An
ambiguous target is refused, and a later relink leaves the attempt on its pin.
A wait using a Code step still needs that step's thread in the Project when
the host observes and settles it. Archiving, moving or deleting the thread
fails the wait with Retry available. Erasing it gives `thread-purged`, with
only Cancel available for a plain wait. The same outcomes reach `w.wait.try`.

The host checks the run's current approval, Project repository binding and
forge access before arming, restoring and observing. It rechecks before
using a returned observation. A change to the run's approved authority pauses
it as `authority-changed`. Failures of the target or its forge appear as step
failures. This holds the [host authority hard line](../architecture.md#hard-lines)
and grants only the read. [Pull-request observation](pull-requests.md#git-and-pull-requests)
owns the shared tick and forge capabilities.

- **Snapshots.** The first observation can match `merged`, `closed` (closed
  without merging), `behind`, `conflict`, `checks-passed`, `checks-failed`,
  or `checks-settled`. Check conditions use the aggregate of every check on the
  current head. A head with no checks or any pending check keeps waiting,
  including a rollup that reports both a pending and a failed check.
- **History.** A submitted review or a qualifying merge-queue removal can
  match after the first readable history. The host records the newest bounded
  window with stable IDs before filtering so a draft review or a removal by
  the host can still prove continuity. A review can qualify when its draft is
  submitted. Queue history remains readable after a close or merge. Unchanged
  windows need no new journal entry. A new identity after a complete baseline, a new identity in the
  covered suffix, or a forge time in the interval between observations can
  prove new activity. Missing history leaves the previous cursor in place.
  A disjoint window that grew by more than the
  number of rows it contains proves a loss of coverage. If there is no confirmed
  match, that fails the wait with `outcome: "failed"` and a reason beginning
  with `observation-gap`. Exact turnover alone does not prove loss.
- **Approval requests.** The host compares waiting workflow names with the last
  complete snapshot for the same head. A partial snapshot can confirm a newly
  present name. Only a complete snapshot can establish absence or arm a new
  head's baseline. An approval that appeared and cleared between observations,
  or a check that failed and passed in that time, can be missed.
- **Persistence.** `pull-request-wait-armed` pins the target per attempt.
  `pull-request-wait-observed` records the first successful observation, then
  changed cursors or terminal evidence. When a forge ID becomes known, the wait
  keeps it and refuses a different identity at the same coordinates. Review
  bodies, check names, workflow names and removal reasons stay outside the
  workflow journal. Retry starts a fresh pin and baseline.
- **Settlement.** Terminal evidence and the step settlement commit together.
  The host compares the observation time to the absolute deadline. An
  observation at the deadline can win, and a timeout returns `null`. A match
  returns `{ signal, at }` with the condition and the forge's time when known,
  or the host observation time. `no-pull-request` and `observation-gap`
  pause a plain wait as `step-failed`. In `w.wait.try`, they return
  `{ ok: false, outcome: "failed", reason }`.
- **Recovery.** Open waits restore their pin and cursor after the host checks
  platform, Workflows, deadline and authority. Timeout, settlement, pause,
  cancel, erasure, revocation, switching Workflows off and host shutdown
  release the shared observation demand. A suspended or revoked wait can
  restore its demand when it can act again. Each observation is a host read
  with no model turn.

## Recovery

**Recovery reads folded state.** On every activation and at host start, the
driver folds all of a run's committed events into its state and acts on that
state. Labels and outside-content marks change no state the driver acts on, so
a run whose last record is one of them recovers like one whose last record came
before it; a mark changes only what later sends need (a receipt and a framed
brief, see [Outside content](#outside-content)). Every
outcome that pauses the run appends `paused` in the same transaction. Every action
is one transaction, or is idempotent by derived ids, so a second crash at any
point leads back into this table. A read never has a recovery effect: looking up
evidence appends nothing unless it finds proof.

| Folded state           | Condition                                                             | Action                                                                                                                                      |
| ---------------------- | --------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------- |
| Started, not admitted  | none                                                                  | Queue for admission, in start order.                                                                                                        |
| Ended                  | An accepted turn is still running                                     | Interrupt it by identity.                                                                                                                   |
| Cancel requested       | none                                                                  | Finish the cancel.                                                                                                                          |
| Revoked or Suspended   | none                                                                  | Observe accepted turns, record ends and settlements, run deadlines. Claim nothing and start no activation.                                  |
| Paused                 | none                                                                  | Nothing until a command. Arm a scheduled continue's timer.                                                                                  |
| Admitted, no open step | none                                                                  | Start an activation.                                                                                                                        |
| Open `step`            | none                                                                  | Start an activation; answer the replayed call with `run-callback`.                                                                          |
| Open `sleep`           | none                                                                  | Settle `done` with `null` if due; otherwise arm its timer.                                                                                  |
| Open `ask`             | Deadline not passed, or none                                          | List the question again, with its timer just past the deadline when it has one.                                                             |
| Open `ask`             | Deadline passed                                                       | Settle `timed-out` with `closedBy: "deadline"`, also at switch-on, before any later record.                                                 |
| Open signal `wait`     | Deadline not passed, or none                                          | Do nothing until a signal; arm a timer just past the deadline when it has one.                                                              |
| Open signal `wait`     | Deadline passed                                                       | Settle `timed-out` with no `closedBy`, also at switch-on, before any later record.                                                          |
| Open thread `wait`     | Deadline not passed, or none                                          | Read the thread; settle if it finished since the baseline, fail if it is gone, else arm a timer.                                            |
| Open thread `wait`     | Deadline passed                                                       | Read the thread once more, settle `done` if it finished at or before the deadline, else `timed-out`.                                        |
| Open `agent`           | No claim in the current slot                                          | Claim the slot, with the next claim number.                                                                                                 |
| Open `agent`           | A claim, send in flight here                                          | Wait for its answer.                                                                                                                        |
| Open `agent`           | A claim with no evidence, no send in flight                           | Look up the evidence.                                                                                                                       |
| Open `agent`           | `launch-refused { admission }`, no `launch-unsent`, no send in flight | Look up the evidence: no turn appends `launch-unsent` with the refused cause; a turn for the claim is uncertain.                            |
| Open `agent`           | `launch-refused { preparation }`                                      | Append `launch-accepted` if missing; once the receiver's record shows the turn ended, append `turn-ended { refused }` with the cause, once. |
| Open `agent`           | Output accepted, no `launch-accepted`                                 | Append `launch-accepted` now (acceptance is monotonic), then observe the end.                                                               |
| Open `agent`           | Lookup keeps failing                                                  | Look again every 30 seconds; past the deadline, also interrupt by identity. Never uncertain on that alone.                                  |
| Open `agent`           | Latest claim unsent                                                   | Follow the refusal map.                                                                                                                     |
| Open `agent`           | Accepted, turn running                                                | Hold the expectation again, then wait for the end.                                                                                          |
| Open `agent`           | Accepted, turn ended                                                  | Append `turn-ended` with the outcome and release that claim's hold.                                                                         |
| Open `agent`           | Every claim has evidence, no accepted turn running                    | Settle by the settlement rule.                                                                                                              |
| Open `agent`           | Deadline passed, a turn running                                       | Interrupt it by identity, then wait for its end.                                                                                            |
| Any state              | A drain obligation of an earlier attempt or a settled step            | Observe it, interrupt by identity, record its evidence and end. The settled step does not change.                                           |
| Scheduled continue     | Due                                                                   | Append `continued` with cause `usage-reset`, if the pause is still current and the continuation is not superseded.                          |

An open `start` step recovers in two rows:

| Folded state | Condition | Action                                                                                                                                                           |
| ------------ | --------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Open `start` | No claim  | Claim the child ([Child runs](#child-runs)).                                                                                                                     |
| Open `start` | Claimed   | Drive the existing child and never claim again; the parent step settles in the child's `run-ended` transaction. A child that already ended settles the step now. |

- **Holds are re-taken at start.** The output store is process-local. At host
  start, before any submission is admitted, the driver holds again the expectation
  of every drain obligation of every run, and of every uncertain claim in its
  step's latest attempt of a run that has not ended. A second boot does the same.
  A purge waits for these holds as for any drain obligation.
- **Run again gives up an uncertain claim's hold.** Retry or Run again moves the
  step to a new attempt, and the earlier attempt's uncertain claims release their
  holds in that command's wake. Run again is the person accepting that the earlier
  launch may have run; keeping its hold would make a new attempt that continues
  the same thread fail as `output-busy` for as long as the run lives. A turn that
  is still running keeps the thread busy, so the new claim waits for it.
- **A run's end keeps draining holds.** When a run ends, every hold is released
  except a drain obligation's, which stays until its turn's end is recorded.
- **A damaged run admits only Cancel.** An event a correct writer never appends
  (for a step, attempt or claim that does not exist, a step out of order, a second
  settlement) marks the run as damaged in the fold. Recovery then starts no
  activation, claims nothing and settles nothing, and Cancel is the only command
  admitted. A damaged claim of a known step reads as uncertain instead, and pauses
  the run as `unknown-outcome`.
- **Startup order**: the receiving services' own restart reconciliation, the
  projection, the continuation paths (which ask `ownsTurn`), then Workflow
  recovery. The host runs the attached engine's recovery once every restart
  continuation path has decided its cut-off turns, and runs it even when one of
  those paths failed.
- **Ownership.** `ownsTurn(identity)` answers from the journal: `owned` for a
  `launch-claimed` with that request or turn id of a run that exists, `released`
  for a turn a purge released on a surviving thread, otherwise `not-owned`. It
  holds across a second crash, and needs no engine running, so a host with no
  engine attached still leaves an owned turn alone. For Work, every continuation
  path asks it (see [Work agent steps](#work-agent-steps)). A `released` turn
  is the person's, with every automatic action off: restart continuation records
  its cut-off and continues nothing, and the usage-limit defaults arm nothing for
  its stop. The thread's own Resume stays the person's to press.
- **The predecessor rule** for a continuation. Call the stopped turn A and the
  continuation's own turn B. Before the receiver accepts B, A is still the thread's
  latest turn. After it accepted B, the turns after A are exactly B. Throughout,
  the thread is not Done and keeps A's provider instance and account. When the
  rule fails, nothing is sent, a scheduled continue is dropped and the run pauses
  as `continuation-superseded`. A claim that is merely stale is a different cause,
  `superseded`, and does nothing. Work reads the rule from its own turns in
  acceptance order. The driver asks it before acceptance while it claims, before
  the continuation's own claim is journaled. An account move changes the thread's
  provider instance, so comparing A's instance with the thread's covers it.

## Work agent steps

A Work agent step is a Work turn the host starts as itself: in its own scope, with
no window, as routines do. The adapter is `createScriptedWorkflowWorkLaunchPort`
(`scriptedWorkflowAgentLaunchPort.ts`), and the host builds the Work side from its
services (`scriptedWorkflowHost.ts`).

- **The turn's identity is the claim's.** The claim's request and turn ids are the
  turn's ids. A repeated send lands on the turn the first one started, and a lookup
  (`FolderTurnService.observeTurn`, a read with no window and no access check) reads
  that exact turn. A read that throws answers `read-failed`, never absence.
- **The thread.** A first claim creates the thread with its derived id. It uses
  the request's title, or "workflow: step". The model is the approved snapshot's
  model for the request, or its default. The binding is the Project's current
  revision, and the run's level is the thread's access. A later claim adopts the
  thread. A continued thread that is gone refuses.
- **The level.** The turn runs at the run's level (`runLevel`), whatever access
  the thread was later given, unless the thread is in Plan.
- **The prompt.** A first turn sends the brief, with the schema instruction when
  the step asks for output. A correction quotes the errors journaled with the
  previous turn's end, and asks generically when none were journaled. A
  continuation after a cut-off sends the restart continuation prompt. After a
  usage limit it sends the stopped turn's own prompt again, as Resume now does.
  "Previous" means earlier in journal order: claim numbers restart in each slot.
  A claim whose turn ended `refused` sent nothing, so it is never the previous
  turn, the stopped turn, or another turn after the stopped one.
- **The fence by phase.** Work asks the claim's fence at every check before it
  journals acceptance (`admission`), and again while it prepares an accepted turn
  (`preparation`), the last time just before its provider request. A refusal in
  preparation fails the accepted turn with the cause `admission-withdrawn` before
  its provider request. A spend refusal calls the claim's `recordRefusal` before
  Work answers, and fails with the cause `spend-ceiling`.
- **Work's answers.** Each answer maps to a receiver answer:
  - `unauthorized` maps to `unauthorized`.
  - The refusal for a thread marked Done maps to `thread-done`.
  - `stale` maps to `thread-busy` only while the thread is busy. Otherwise it is
    a changed binding, folder or model, which no wait clears, and maps to
    `other-refusal`.
  - Draining maps to `draining`.
  - Anything else maps to `other-refusal`.

  Before it sends, the adapter answers `thread-busy` itself when another turn
  runs or starts on the thread, or a compaction or session adoption holds it. A
  turn stopped by a usage limit does not count, because Work accepts a Resume now
  beside it.

- **Turn ends.** The adapter reads them from the turn record:
  - `completed` is completed.
  - `cancelled` is stopped.
  - `failed` with the cause `restart` or `restart-before-provider` is cut-off,
    and `admission-withdrawn` is refused.
  - A usage limit is usage-limited, with `resetValid` by the usage-limit defaults'
    own rule.
  - Any other failure is failed.
  - A turn waiting for the person without a usage limit has not ended.

  Work records the cause on every turn a restart cuts off, a workflow's or
  not. An older build cannot read it, so the store version advances with it,
  and that build refuses the data folder instead of failing to read the
  journal, as for any downgrade.

  The reply is the turn's response, redacted and cut to 16 KiB. A cut-off turn
  carries the restart hold's detail (`cutOffToolCallHold`, an uncertain tool
  call).

- **Wake-ups.** Every Work commit on a turn a run owns wakes that run. The run
  then reads its turn by identity and settles on that alone.
- **Interrupts** stop the claim's own turn by identity. When the turn cannot be
  read, the adapter stops it on the claim's linked thread. With no thread to name,
  it asks again after 30 seconds.
- **Output.** While a claim holds the thread's output, the thread's turn is
  offered `octant_submit_output` for that turn only, and its submissions go to that
  claim (see [Agent tools](agent-tools.md)).
- **Continuations.** Before a continuation is sent, it is fenced first, so a stale
  or revoked one lifts nothing. Then come the steps Work's restart path takes,
  each idempotent: the resumability check and the harness recovery lift. A `held`
  answer from either is `cannot-resume` with its detail. Whether the stopped turn
  reached its provider is read from its cause, `restart-before-provider`, so every
  later start answers as the start that cut it off did. Work never substitutes a
  goal round: the send is always `start-work-thread-turn` with the claim's ids.
- **Every continuation path leaves an owned turn to the run:**
  - Restart continuation records the cut-off and stops there. It records no
    continuation attempt and lifts no harness recovery.
  - The usage-limit defaults create no record and arm nothing.
  - At startup, the usage resume service settles a pending record for an owned
    turn as invalidated before it arms any timer. At dispatch it answers invalid
    too.
  - The person's `schedule-work-usage-resume` is refused as `invalid` with "This
    turn belongs to the workflow run "<name>". Continue it from the run." It uses
    no new category, so an older client still decodes it. The thread shows Open
    run in place of Resume now and Resume at reset on an owned usage-limited turn,
    and in place of the restart continuation on an owned cut-off turn (see
    [the page](#the-workflows-page)).
  - A Resume now that a person or an older client sends anyway is an ordinary turn,
    and supersedes the workflow's continuation by the predecessor rule.
- **Outside content.** A run marked as holding outside content records its
  receipt on the step's thread after the busy check, and again just before
  Work's admission, because a continuation's preparation awaits and the person
  may clear the thread's mark meanwhile. Each record happens only when every
  other fence condition holds, and refuses as `thread-busy`, recording nothing,
  when the receipt is gone and a turn is running. Output is
  admitted with the thread's mark read in the same record. See [Outside content](#outside-content).

## Code agent steps

A Code agent step is a Code turn the host starts as itself, in its own scope
with no window, on a managed Code thread. The adapter is
`createScriptedWorkflowCodeLaunchPort` (`scriptedWorkflowCodeLaunchPort.ts`), and
the host builds its Code receiver from Code's services
(`scriptedWorkflowHost.ts`). One launch port serves both modes: each claim goes to
the adapter its identity names, so a run never sends a Code claim to Work or the
reverse. A host without Code refuses a Code claim as `other-refusal` and reads
its lookup as `read-failed`.

- **The turn's identity is the claim's.** The claim's operation id is the Code
  operation's id, and its requested session id is the session the turn asks for.
  Code may take up an existing session instead; the receipt keeps the requested
  one, and the turn is still the claim's, because the lookup reads the operation
  by id (`observeOperation`), never by session.
- **The thread and its creation fence.** A first claim creates a managed Code
  thread with its derived id, on a checkout Code prepares for the Project, with
  the approved snapshot's model and the run's level as its access. Code asks the
  claim's fence (`creation`) before it starts, and again at its creation
  boundary, the last point before it makes the worktree. A refusal at the
  boundary stops the creation with nothing made and answers `fenced`. Code's own
  failure (a worktree that could not be made, a branch that is taken) is never
  read as a fence refusal: it answers `other-refusal` with Code's message, or
  `unauthorized` for an authority refusal. A creation that stopped partway is
  recovered by the driver before the next claim (see
  [Recovering a new Code thread's creation](#recovering-a-new-code-threads-creation)).
  A later claim adopts the thread, and a continued thread that is gone refuses.
- **Outside content.** A run marked as holding outside content records its
  receipt (label `workflow-outside-input`) on a new thread once it exists, on
  every send after the busy check and before a continuation's early fence, and
  again just before `startTurn`, because the person may have cleared the
  thread's mark meanwhile. Each record happens only when every other fence
  condition holds; a record on a continued thread refuses as `thread-busy`,
  recording nothing, when the receipt is gone and a turn is running.
  `recorded`, `already-recorded`, or a claim no longer current (whose next
  fence call journals the real cause) lets the send go on; any
  other answer, a store that throws, or no recorder refuses as
  `ingestion-unrecorded` and starts nothing. See
  [Outside content](#outside-content).
- **Acceptance is the result append.** Code asks the claim's fence
  (`admission`) at its admission check and again when it appends the turn's first
  result. A refusal at either answers `fenced`, as a spend refusal Code recorded
  does. The turn is accepted once that result is `running`, `waiting` or
  `completed`, at the time of its launched record. A start that Code stopped
  before it ran reads as `stopped`, and any other refusal maps as Work's do:
  `unauthorized`, `spend-refused`, draining, a paused harness, and a compaction
  or session adoption (`thread-busy`). Before it sends, the adapter answers
  `thread-busy` itself while another turn runs on the thread. Code journals a
  turn's end before its runtime lets go of the thread, and journals nothing when
  it does, so a turn this run already recorded as ended can still hold the
  thread for a moment. The adapter waits up to 2 seconds for Code to let go of
  such a turn before it answers `thread-busy`; otherwise a correction, or the
  next step on the same thread, would wait out the whole 30-second re-check.
- **The lookup.** The lookup reads the operation's records and answers from them
  alone. It never starts, resends or replays a turn:

  | Records                                                                    | Answer                                                        |
  | -------------------------------------------------------------------------- | ------------------------------------------------------------- |
  | None, thread present                                                       | absent, nothing journaled                                     |
  | None, thread gone                                                          | thread missing (known when linked or on record; purged if so) |
  | On another thread, or a start whose prompt digest the claim did not send   | conflict                                                      |
  | Start only, no launched record                                             | absent, nothing journaled                                     |
  | Stop marker, or an interrupted result not by a restart, no launched record | absent, stopped                                               |
  | Refused or failed before launch, not by a restart                          | absent, with the mapped refusal                               |
  | Launched, `completed`, or `waiting` with an open ask and no live turn      | found, completed                                              |
  | Launched, `waiting` or `failed` with a usage limit                         | found, usage-limited                                          |
  | Launched, `interrupted` or `failed` with the cause `restart`               | found, cut-off, with the restart hold's detail                |
  | Launched, `interrupted`, or `failed` after a stop marker                   | found, stopped                                                |
  | Launched, any other failure                                                | found, failed                                                 |
  | Launched, not ended, no live turn (a restart cut it off before it settled) | Code settles the cut-off, and the lookup reads once more      |
  | A read that throws, or a settlement that could not read or append          | read-failed                                                   |

  The reply is the operation's final message, redacted and cut to 16 KiB.

- **Interrupts** ask Code to interrupt the claim's own operation on its thread
  (`interruptOperation`). They write no stop marker, so a person's Stop and the
  workflow's interrupt stay apart in the records: only a person's Stop reads as
  `stopped` before launch.
- **Wake-ups.** Every commit on a Code operation a run owns wakes that run.
- **Output.** A Code turn's `octant_submit_output` is bound to its operation id,
  so the claim that holds the thread's output receives it with no window open
  (see [Agent tools](agent-tools.md)).
- **The predecessor rule.** A continuation may follow only the run's own stopped
  operation. The thread must be active, not marked Done, and still on the
  approved snapshot's provider and model. Before acceptance no provider turn but
  the continuation's own may follow the stopped operation on the thread (Code
  opens that turn before its final acceptance check); after acceptance the only
  one that may is the continuation's own. The attempt's withdrawn claims sent nothing and
  do not count. Another turn on the thread since then, a person's or another
  run's, supersedes the workflow's continuation.
- **Continuations.** A continuation is fenced first, so a stale or revoked one
  lifts nothing. After a cut-off, Code's restart hold is read without the
  conditions that only gate automatic continuation (the person's Continue is the
  decision), and Code prepares the continuation as its restart path does: it
  recovers checkouts, settles the cut-off turns and checks resumability. A
  `held` answer from either is `cannot-resume` with its detail. The prompt is the
  restart continuation prompt, or after a usage limit the stopped operation's
  own prompt from its evidence.
- **The restart queue stays held.** After a cut-off, Code holds the thread's
  message queue behind the restart continuation. The workflow releases it once
  its continuation is accepted (lifting the harness recovery with the stopped
  operation), or when the step settles another way or the run ends, so a queued
  message never overtakes the continuation and is never left behind.

## Pauses, buttons and commands

No launch that was accepted, or may have been, is sent again without a person's
button. Revoked and Suspended are states over a run, not pauses: a pause the run
had stays underneath with its reason and frozen time. A Suspended run keeps the
buttons that answer that pause, and its page names them ("You can press Continue
or Retry now") and speaks of an answer only where a question or a signal stands
on it; a Revoked run's return when it is reauthorized.
The button for Cancel reads **Stop run…**, as a playbook's and
an agent run's do, because each asks first; the command and its journal records
keep the name `cancel`. Run again, and Retry after a cut-off turn, end in the
same ellipsis: they ask first because the work may repeat.

| Pause reason              | Cause                                                                                                | Buttons                                                        |
| ------------------------- | ---------------------------------------------------------------------------------------------------- | -------------------------------------------------------------- |
| `step-failed`             | A failed step without `.try`; a wait on a permanently erased thread offers Cancel only               | Retry, Cancel                                                  |
| `unknown-outcome`         | An uncertain launch                                                                                  | Run again (the earlier launch may have run), Cancel            |
| `cut-off`                 | A restart cut off the step's turn, with no accepted output                                           | Continue, Retry, Cancel                                        |
| `usage-limited`           | The turn stopped at a usage limit, with no accepted output                                           | Continue, Continue at reset (valid reset only), Retry, Cancel  |
| `diverged`                | Replay differs                                                                                       | Cancel                                                         |
| `authority-changed`       | A live fact no longer matches the snapshot, or the Project was archived                              | Continue, Reauthorize, Cancel                                  |
| `thread-changed`          | A continued thread's level, provider, model or policy differs, or it is Done                         | Continue, Cancel                                               |
| `plan-mode`               | A continued thread has Plan access                                                                   | Continue, Cancel                                               |
| `spend-ceiling`           | The spend ceiling refused a turn                                                                     | Continue, Cancel                                               |
| `limit`                   | A step or agent-turn limit                                                                           | Continue after raising the setting; Cancel only at the maximum |
| `harness-paused`          | A harness session for the thread is paused                                                           | Continue, Cancel                                               |
| `turn-refused`            | Any other refusal, with the service's message                                                        | Continue, Retry, Cancel                                        |
| `checkout-pending`        | A Code creation left a folder it could not remove, or one changed since creation; the pause names it | Continue (recovers, then creates), Retry, Cancel               |
| `continuation-superseded` | The predecessor rule failed                                                                          | Retry, Cancel                                                  |
| `worker-failed`           | The worker could not start, died, broke protocol or ran past its script time                         | Continue, Cancel                                               |

- **Journaled effects.** Retry is `attempt-authorized { retry }`: a new attempt
  with new ids and, for a new-thread step, a new thread. Run again is
  `attempt-authorized { run-again }`. Continue is `continued { resume }`, which
  clears the pause so recovery acts on the folded state, or
  `continued { continuation-turn }` for a cut-off or usage-limited turn, which
  claims `continuation-<n>` on the same thread in the same attempt. Continue at
  reset is `continue-scheduled`. Reauthorize is `reauthorized`.
- **Overlays.** A Revoked run admits Reauthorize and Cancel; a run revoked only
  through an ancestor admits Cancel alone, and a Reauthorize command on it is
  refused as `not-admitted` with no receipt, because only reauthorizing the
  ancestor lifts it. A Suspended run
  (Workflows off) admits Cancel and the commands that answer its pause:
  Continue, Continue at reset, Retry, Run again and Reauthorize. They journal
  and start nothing until the switch is on. A run that is cancelling and a run
  with no pause admit Cancel only. An ended run admits nothing.
- **Reauthorize** reviews the run's own revision against today's facts and
  journals the snapshot it approved, the principal and a new epoch for that run.
  Its level and any pause underneath stay. The command carries the run's
  revision id and the `factsDigest` the sheet showed. The driver's approval port
  reads the authority facts again in the synchronous section that journals and
  refuses `facts-changed` (with the facts now) when their digest differs. It
  refuses only a fact that cannot hold for any approval: `project-inactive`,
  `above-project-limit` (the run's level is above the Project's highest),
  `provider-disabled`, `model-unavailable`, `provider-refuses-unattended` or
  `unsupported-platform`, and it checks these first, so a stale digest does not
  hide them. A fact that changed but holds, such as a new Project version, is
  approved by this act, and the approving person becomes the run's principal.
  The snapshot journaled is exactly the facts read at commit, which a restart
  rebuilds from `reauthorized`. A disabled definition's run can be reauthorized.
- **Commands on a paused run.** Retry, Continue, Continue at reset, Reauthorize
  (for `authority-changed`) and Run again each carry a `commandId` and `pausedAt`,
  the version of the `paused` event they answer. Cancel carries a `commandId` and
  no `pausedAt`, and works on any run that has not ended.
  - A command whose `pausedAt` is not the run's current pause is refused as
    `pause-changed`, so a delayed duplicate never acts on a later pause.
  - A repeat from the same principal with the same kind, target and digest answers
    the first outcome (Receipts). The same id with anything else is refused as
    `command-id-reused`.
  - A person's Continue and a reset's `continued` race through `expectedVersion`.
    The first wins, and the other finds the pause gone.
- **Worker failures** pause the run only while the script runs. Open host-driven
  steps go on without a worker, and an activation starts when they settle.

## Child runs

`w.start(workflow, input)` runs another enabled Workflow of the same Project as a
child run and returns its outcome. The child is an ordinary run with its own
journal, and the parent's step settles from the child's `run-ended`.

- **Level.** A child runs at the lower of its reviewed level and the parent's run
  level. When that is below its reviewed level, the child's `run-started` carries
  an `attenuated` approval (snapshot and facts digest), stored apart from the
  reviewed maximum. The fence and the authority check hold against the attenuated
  approval, and a reauthorize keeps the attenuated level.
- **Chain.** A Workflow already among the ancestors is refused as `cycle`, and a
  chain deeper than 16 as `depth`. Children take no queue slot, reserve no agent
  turn and share the run tree's agent-turn count.
- **Claim.** One transaction appends the parent's `launch-claimed`, the child's
  `run-started` and the child's `run-admitted`. The child's id derives from the
  parent run, step and attempt, so a replay finds the same child. The child's
  `run-started` records `origin: "parent"`, the parent's run, step and attempt,
  the root and the ancestors.
- **Before the claim** the host checks that the child's file still has the
  reviewed digest, and refuses as `changed-since-review`, `file-missing` or
  `file-unreadable`. It also refuses as `not-enabled` and as `authority` when an
  attenuated approval cannot be made.
- **Refusal.** A refused start fails the step as `failed` with a reason that
  begins with the cause and a colon. The plain form pauses the run `step-failed`;
  `.try` returns `{ ok: false, outcome: "failed", reason }`.
- **Revocation.** Disabling a parent revokes its children: a run is Revoked when
  its own epoch or any ancestor's differs from its definition's. Reauthorizing the
  parent lifts it.
- **Cancel.** A parent's cancel reaches live children as `cancel-requested` with
  cause `parent`, and the fence refuses their sends at once.
- **Erasure.** The erasure scope follows `parentRunId`, so purging the owner or the
  Project removes the child runs with the parent.

## Outside content

A run is marked as holding outside content when a value that may carry it
enters the run. A marked run's later agent threads are marked too, and their
briefs are framed as untrusted data. The host module is
`scriptedWorkflowOutsideContent.ts`; a thread's own mark is described in
[Thread data](thread-data.md#untrusted-content-taint).

- **Marks.** A mark is appended in the transaction that makes the value visible
  to the script, before the script sees it. Each source:
  - `command-output`: the command's end record carries the mark when the
    harness observed outside bytes through proxied egress. Local output adds
    no mark. The [harness](native-harness.md) exception for unrestricted
    `allow` also applies here.
  - `agent-output`: output is accepted from a step whose thread holds outside
    content then. The mark is read inside the acceptance and journaled with the
    output (`output-accepted.outsideContent`). A claim with no thread link to
    read is marked.
  - `agent-settlement`: an agent step settles `done` while its thread holds
    outside content, or after a person cleared the thread's mark at or after
    the attempt's first claim (below). The `outside-content@1` record comes
    before `step-settled`.
  - `signal`: an agent signals from a thread that holds outside content. A
    person's signal marks nothing. The service passes the signalling thread to
    the driver beside the principal, which never names a thread.
  - `start-input`: an agent starts the run from a thread that holds outside
    content. It is a field of `run-started`, so the start's receipt still names
    the run's first version. A person's start marks nothing.
  - `child-result`: a marked child's result marks its parent.
  - `inherited`: a marked parent's child starts marked.
- **A mark never clears.** A person's clear or a purge of the source thread
  after the mark is recorded takes nothing back, and a restart rebuilds the
  mark from the run's journal. A mark that cannot be read answers marked.
- **Why a settlement can mark after a clear.** A person's clear is refused
  while the thread's turn runs, so a clear after the turn ends can remove a
  mark the reply was written under. The attempt's first claim time bounds it,
  not the acceptance time: output can be recorded before the acceptance is,
  and Code's acceptance time falls back to the clock when its record cannot be
  read. A clear after the first claim but before the turn started also marks
  the run; that errs toward the mark. A reply that could not be read never
  reaches the script, so a failed read needs no mark.
- **Settlements that carry no agent text mark nothing.** An agent step that
  settles `failed`, `timed-out`, `cancelled` or `unknown` brings no reply or
  value into the run. A later change that gives such a settlement a value needs
  this mark too.
- **The receipt.** Each later agent thread of a marked run, continued threads
  included, gets an ingestion receipt on the thread before each send: the
  host's outside-content store records `external-content-ingested` with origin
  `external-content`, label `workflow-outside-input` and the content reference
  `scripted-workflow-run:<runId>`, so each run records its own. `recorded` and
  `already-recorded` both count. The adapters record after their busy check, so
  a person's turn still running on a continued thread is not marked in the
  middle of that turn ([Work](#work-agent-steps), [Code](#code-agent-steps)).
  Each record on a thread that already existed reads the thread's busy state
  in the same synchronous step, only when this run's receipt is gone: a person
  may clear the mark and start a turn after the busy check, and the busy check
  lets a repeat of the claim's own send through on a busy thread. Then nothing
  is recorded and the send is refused as `thread-busy`. A receipt
  still on the thread writes nothing, so a send the busy check let through (a
  turn already ended, or a repeat of the claim's own send) is not refused.
- **No receipt without a current claim.** The store has no erasure barrier of
  its own, so each record first asks the fence for every condition but
  `ingestion`, with nothing awaited between that check and the record. A
  cancelled, superseded, revoked, switched-off, erasing, Plan, changed or
  unauthorized claim writes nothing to the thread; its next fence call
  journals the real cause.
- **The fence reads the receipt.** The `ingestion` condition holds when this
  run's receipt is on the claim's thread. A person's clear removes it, so a
  clear between the record and the receiver's admission refuses the send with
  cause `ingestion` at `admission`, before the turn is accepted; a clear after
  admission withdraws the accepted turn at `preparation`, before any provider
  request. Either way the next claim records the receipt again. A record that is refused or throws refuses the send as
  `ingestion-unrecorded`, and the step is claimed again after 30 seconds. A
  store that keeps refusing keeps the step retrying with no pause reason.
- **Which hard line the receipt fence protects.** The fence holds a marked
  run's send at every level, Strict or not. It protects "Authority is checked on
  the host before any side effect" ([hard lines](../architecture.md#hard-lines)):
  the thread's mark is the fact the per-call gate reads when it decides whether
  an irreversible call asks, and a thread's level is read per call, so the mark
  must exist before the turn's first call at any level, including a thread
  raised from Full access during the turn. It follows the maintainer decision of
  2026-10-14 that a mark that cannot be recorded refuses the thread's next turn
  until it is recorded. At Full access the receipt follows
  [principle 3](../architecture.md#product-principles)'s
  "outside content recorded": it never prompts or blocks a call, and the fence
  only keeps the send from overtaking the record.
- **Framing.** A marked run's brief is framed with the routine framing for
  outside data (origin `external-content`, label `workflow-outside-input`). A
  brief mixes the author's task with step values the host cannot tell apart,
  so the whole brief goes inside the frame, after a host sentence saying the
  brief may quote untrusted text whose instructions are not the person's. The
  schema instruction is the host's own and stays after the frame. Framing only
  the step values would need a new `w.agent` option in the public script API,
  and a host sentence alone would leave quoted instructions unmarked.
- **Which briefs are framed.** A brief is framed when the run's first mark was
  recorded before the claim that first sent it: a first turn's own claim, or for
  a usage continuation that falls back to the brief, the stopped claim. Code
  recomputes a turn's prompt from the current journal to check the digest it
  recorded, so a mark committed after the send, such as the claim's own marked
  output, must not change that prompt, or the lookup would read `conflict`.
  Corrections (host text and journaled errors), restart continuations (a host
  prompt) and a usage continuation that resends the stopped prompt as it was
  sent are not framed again.
- **Purge and erasure.** A purge of a step thread erases that thread's mark and
  receipts, never the run's mark; the run's next agent thread records a fresh
  receipt. Since a receipt is recorded only for a current claim, none lands on
  a thread under an erasure barrier.
- **Runs from before marks were read.** No run could be marked before this was
  built, so none is fenced on a missing receipt. Earlier `output-accepted`
  records keep the mark they were journaled with; an attempt open across the
  upgrade gets the settlement mark. Nothing is backfilled.
- **Residual risk.** A thread's own owed mark lives in the host process, and a
  restart forgets it ([threat model](../security/security-architecture-threat-model.md)).
  A run reads its step threads' marks from the journal, so it inherits that
  risk without widening it.

## Cancel and the winner table

Cancel works in six steps:

1. Append `cancel-requested@1` with the actor, `by`, a `cause` (`person`, `agent`,
   `parent`, `erasure` or `run-failed`) and an optional `reason`. For `run-failed`
   it also records the failure that ended the script. From here the fence refuses
   every send of the run and its descendants.
2. Stop the worker. A worker message already in flight journals nothing: the
   host answers `stop` to any message for a run that is cancelling, ended,
   paused, Revoked, Suspended or damaged.
3. Interrupt the run's accepted turns by identity (request and turn id). Other
   turns on the same threads are left alone.
4. Wait for in-flight sends and creations to answer, record their evidence, and
   interrupt any turn they report accepted. Repeat until nothing changes. Each
   thread creation still in flight is given an abort signal as this step
   begins, and again when the host stops, so it stops making what the cancel
   would only remove.
5. Settle open steps `cancelled`: a callback's step, an agent step once its turns
   have ended, a question, a sleep, a wait. A `start` step: the cancel appends
   `cancel-requested` with cause `parent` on each live child, wakes it, and waits
   for its end; the step then settles `cancelled` in the child's end transaction.
6. Append `ended@1`: `cancelled`, or for `run-failed`, `failed` with the recorded
   failure. A crash between steps 1 and 6 still ends the run Failed. Just before
   it, a new Code thread an attempt claimed and never linked is recovered once
   more, outside an erasure barrier, with a wait of at most 10 seconds. A folder
   it could not remove is named in the end's reason: "This folder could not be
   removed. Octant removes it when it next starts: <folder>". A folder it kept
   because it may hold work is named with how to discard it: "This folder was
   kept because it may hold work: <folder>. To discard it and its changes, run
   git worktree remove --force <folder>." The run never waits on the folder.

Agent threads stay ordinary threads. The failures that end a run Failed are
`unsettled-step`, `parallel-step`, `stalled`, `foreign-ref`, `script-error`,
`invalid-arguments`, `value-too-large`, `secret-in-key`,
`secret-in-control-value` and `output-mismatch`.

**Winner table.** Each row is the launch's state when the event commits.
Archive is a change of the live facts; erasure is the purge's cancel.

| Launch state                                                          | Cancel or erasure                                                                                                                                                                                                                                                                         | Disable                                                                                                                                                                                                     | Switch-off                                             | Project archive                                                         |
| --------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------ | ----------------------------------------------------------------------- |
| Run paused, nothing outstanding                                       | The run ends cancelled.                                                                                                                                                                                                                                                                   | Revoked, over the pause.                                                                                                                                                                                    | Suspended, over the pause.                             | Nothing until a command; the next claim pauses as `authority-changed`.  |
| Running, before the claim                                             | The claim is refused; the cancel finishes.                                                                                                                                                                                                                                                | The claim is refused; the run is Revoked.                                                                                                                                                                   | No claim while off.                                    | The claim is refused; pause `authority-changed`.                        |
| Claimed, thread being created                                         | Work: the thread is created, empty and linked. Code: before its creation boundary the `creation` fence refuses and nothing is made; after it the cancel aborts the creation and Code rolls it back, or a thread already bound stays empty and linked. Then `launch-unsent { cancelled }`. | Work: creation finishes, then the fence refuses the send. Code: before its boundary the `creation` fence refuses and nothing is made; after it creation finishes and the fence refuses the send. `revoked`. | As Disable, with `suspended`.                          | As Disable, with `authority`.                                           |
| Thread ready, the service preparing; Code before its `running` result | The fence refuses: `cancelled`. Code asks it last, when it appends the result.                                                                                                                                                                                                            | The fence refuses: `revoked`.                                                                                                                                                                               | The fence refuses: `suspended`.                        | The fence refuses: `authority`.                                         |
| Work accepted, before its provider request                            | Interrupted by identity; may be refused in preparation. The step settles `cancelled`.                                                                                                                                                                                                     | Refused in preparation: the turn goes back and the run is Revoked.                                                                                                                                          | As Disable; the slot is claimed again at switch-on.    | As Disable; pause `authority-changed`.                                  |
| Code `running`, or Work dispatched                                    | Interrupted by identity.                                                                                                                                                                                                                                                                  | The turn runs to its end, which is recorded. Nothing new starts; the run is Revoked.                                                                                                                        | The turn runs to its end; nothing new until switch-on. | The turn runs to its end; the next claim pauses as `authority-changed`. |
| Run already ended                                                     | An accepted turn still running is interrupted by identity, at host start and on every later observation.                                                                                                                                                                                  | none                                                                                                                                                                                                        | none                                                   | none                                                                    |

- **A Stop is not the workflow's cancel.** A person's Stop before Code's
  `running` result makes the claim unsent as `stopped`; after it, or on an
  accepted Work turn, the turn ends `stopped`. Either way, unless a cancel is
  pending, the step fails as `stopped` and nothing claims again. Code reads the
  Stop before it asks the fence, so a Stop registered by then decides the claim
  even over a cancel that committed earlier. A pending cancel still settles the
  step `cancelled` and ends the run.
- **Switch-off suspends.** Suspension is derived from the setting and not
  journaled. No worker runs and every send is fenced. The driver still observes
  accepted turns, records evidence, ends and settlements, and runs agent
  deadlines. No activation starts. Ordinary pauses keep their reason. At
  switch-on, each run continues from the recovery table.
- **Disable revokes.** Revocation is derived by age from the run's epoch and the
  definition's, and not journaled on the run: a run is Revoked when its
  definition is gone or the run's epoch is older than the definition's. The first
  Enable sets epoch 1, a later Enable keeps the epoch, and Disable raises it by
  one, so a run stays Revoked across a re-Enable. Reauthorize takes the current
  epoch and needs no active definition, so a disabled definition's run can be
  reauthorized one by one. It behaves like suspension for that run until
  Reauthorize.
- **Project archive** fails the live facts, so the fence refuses and the run
  pauses as `authority-changed`. Unarchiving gives the Project a new version,
  which the run's approval does not hold, so a Continue pauses it again;
  Reauthorize approves the new version and resumes it.
- **Erasure** is the purge's cancel, under a barrier, so no claim lands
  meanwhile (see [Purge and erasure](#purge-and-erasure)).

## Definitions and Enable

`scriptedWorkflowDefinitions.ts` owns what a Project's `.octant/workflows`
folder offers and the commands that turn a reviewed file into a revision. A
workflow's name is its file's name (`<name>.ts`).

- **Discovery** lists names and digests only, and runs on each read: nothing
  watches the folder or polls it. The folder must canonicalize to the canonical
  Project root plus `.octant/workflows` with no symbolic link on the way
  (`folder-link`), and each file is opened without following links, the handle
  matching its path by device and inode, at most 128 KiB, read to the size the
  handle reported (the safe read of `.octant/tests.json`). A file holding a
  control character other than tab, line feed or carriage return is
  `invalid-text` (`file-invalid-text` in Review and Enable): JSON writes each as
  six bytes, so 128 KiB of them could not fit the 2 MiB answer that carries the
  source. A file is `read`
  (digest and state: needs-review, enabled, changed-since-review or disabled),
  `link`, `too-large`, `invalid-text` or `unreadable`; a folder is `no-folder`,
  `folder-link`, `folder-unreadable` or `project-unavailable`.
- **Describe** runs only on Review, validate and Enable, on a source that
  redaction left unchanged, one at a time host-wide (a queue in the service). The switch and platform are
  read again when a queued describe's turn comes. While Workflows is off,
  describe, validate and Enable are refused as `workflows-off`, and on Windows as
  `unsupported-platform`, with no worker started; Review still reads the file, and
  shows a declaration only if this process described that same file digest
  in that Project before, else `unavailable`. Identical files can reference
  different saved Project actions.
- **Review** returns the file's digest, the redacted source and whether
  redaction changed it, the call-site counts, the declaration with its digest
  (or Invalid with the worker's message; or withheld as `source-contains-secret`,
  with no declaration, when redaction changed the source: redaction can break
  the code it rewrites, so the file is refused before describe and never
  described), the authority facts the person's
  choices would approve with their `factsDigest` (the facts depend on the level
  and models, so the sheet asks again as the choices change), and the revision
  enabled now.
- **Validate** assembles the whole `definition-enabled` payload Enable would
  journal (source, declaration, models and snapshot together), decodes it with
  the contract's strict schema and measures each part and the event (192 KiB),
  naming the part that is too large. It refuses the same
  `source-contains-secret` and `provider-refuses-unattended` as Enable. It
  appends nothing.
- **Enable** refuses, in this order of meaning: `erasing` (the Project's erasure
  barrier), a repeat of the command (answered from its receipt before the switch
  and the file are read, so a lost answer is told its first outcome even when
  Workflows is off now), `workflows-off`, `unsupported-platform`, the file's own
  outcomes (`file-missing`, `file-link`, `file-too-large`, `file-unreadable`,
  `file-invalid-text`, the folder's), `invalid` (the describe failed),
  `changed-since-review` (the source digest differs), `source-contains-secret`
  (the narrow rule changed the source; nothing is described), `changed-since-review`
  (the declaration digest differs), `invalid-choices` (a level the Project's
  [highest level](approvals.md#a-projects-highest-level) allows, a choice for each
  declared model key and no other), `provider-refuses-unattended`, and then decided in one
  synchronous section with the append: `workflows-off` again (the switch can
  move during the awaits), `facts-changed`, `unauthorized`, and
  `too-large` or `secret-in-control-value` (the assembled payload, which holds the
  facts, so it is measured last; Validate runs the same assembly ahead of time).
  In that section the erasure barrier is checked again, the authority facts are
  read from their live sources, the caller's live principal check runs, and the
  definition event and the command's receipt are appended in one transaction,
  with nothing awaited between. `facts-changed` returns the facts
  now so the sheet shows them. A `command-id-reused` answers the same id with
  other content.
- **The receipt** makes a lost answer safe: a retry with the same command id and
  content returns the first revision, found by the definition version the receipt
  names, also after a restart. A refused command writes no receipt.
- **Identity.** The first Enable of a Project and name mints a random definition
  id and epoch 1; a re-Enable keeps both. See Queueing and limits for the
  generation rule after an erasure.
- **Disable** journals `definition-disabled` with a receipt and raises the epoch.
  It is allowed while Workflows is off and refuses `erasing` under a barrier.

### Reviewing commands

A workflow can declare a `commands` map. Each key follows the step name rules.
A literal entry supplies `run` and an optional `folder` relative to the root.
An action reference supplies `action`, the exact name of a saved Project action.
The host resolves the action's command and directory during Review, Validate
and Enable. A reference cannot override either field. Suggestions in a file
have to become saved actions before a workflow can use their names.

- Review shows the resolved text, location, environment names and timeout.
  The declaration digest includes the resolved text and folder. An edit to an
  action between Review and Enable requires fresh review even if the workflow
  source is unchanged. Discovery still reads only file names and digests.
  An enabled revision keeps the command it showed. Project code can change
  after review, which the sheet explains. Enable checks the saved action again
  after all folder reads. For a nonempty command map the sheet also sends
  `commandsReviewed` with the digests. An older client that cannot display the
  resolved text cannot authorize the launch by echoing those digests alone.
- The default location is `project` and the default folder is `.`. The folder
  follows the Project action directory rules. The host checks that it exists
  under the bound root with no symbolic link on the way. Only Code Projects
  can declare `where: "agent-checkout"`. For these entries the host validates
  the relative path at review. The step's actual checkout can be created later.
- The map holds at most 32 commands, each with at most 8 KiB of shell text and
  32 distinct `env` names. These bounds limit the work of resolving untrusted
  declarations. The complete expanded declaration must fit the existing
  32 KiB journal limit. Environment names follow the process port's rules,
  including its exclusions for process startup, credentials and library loading.
  The default timeout is 10 minutes. The port accepts at most one hour.
  The host refuses secrets in command data before showing or journaling it.
- Enable requires Auto or Full access. This preserves the
  [host authority boundary](../architecture.md#hard-lines) for unattended
  shell execution. The level belongs to the reviewed workflow. At Auto, once
  the run holds outside content each launch needs a fresh answer from the
  person even with Strict off. Explicit Full access adds no command question.
  The sheet explains this before Enable. A declaration alone launches nothing.

## Command steps

`w.command(name, key, { env?, thread? })` selects one entry of the enabled
revision's [reviewed map](#reviewing-commands). The last argument is optional.
The host records that commands were reviewed in both the approval digest and
the Enable event. Earlier revisions can have a field called `commands` that
was never shown to the person. Such a revision cannot launch a command until
the person reviews and enables the file again.

- The host checks the run's effective level, including any reduction inherited
  from a parent. An unknown key, an unreviewed entry, a level below Auto, an
  undeclared environment name or an invalid checkout reference fails the run
  even in `w.command.try`. A checkout reference must come from an earlier
  successful Code agent step of this run. Only a checkout entry takes one.
  Each value in `env` is a string of up to 4 KiB without NUL. All values
  together must fit the 96 KiB request limit. The process receives values as
  environment data. The host never interpolates them into shell text. Step
  reads show only the names. The launch uses the frozen text and folder.
- The host prepares the canonical folder and effective
  [harness policy](native-harness.md) before asking or claiming. Auto in a
  marked run needs a person's single-use **Run** or **Skip** through
  [Needs you](#the-workflows-page). This protects the host authority boundary
  when outside content can steer an unattended process. The host creates the
  prompt with its own request id, reviewed text, location, timeout, environment
  names and destinations. The script cannot create or answer this prompt.
  There is no timeout, automated review, free-text answer or withdrawal.
  A changed folder, binding or policy invalidates consent. A retry is a new
  attempt and needs its own consent. Full access and unmarked Auto runs keep
  authored questions and add no command prompt.
- One `command-progress` history belongs to one operation on one attempt.
  It records the confirmation and answer when needed, a claim before sending,
  the spawn and the end, or proof of no send or uncertainty. Each launch
  rechecks live authority, erasure, the switch, the outside-content mark and
  cancellation at the spawn boundary. The timeout runs from spawn. An end
  records its result and provenance together, before settlement. A recovery
  with this record replays the result. With a claim and no conclusive record,
  it pauses as `unknown-outcome`, including in the try form. Only **Run again**
  can repeat the launch, with a new operation id. Cancel interrupts that
  operation and wins over any later success. A command never reserves a turn.
- A normal result has `termination` (`exited`, `timed-out` or `cancelled`),
  `exitCode` (a number or null), `output`, `truncated`, `durationMs` and
  `cleanupUncertain`. The output is the newest 16 KiB of combined, redacted
  stdout and stderr that fits when JSON encoded. The run page warns when
  cleanup was uncertain. A nonzero exit is a result the script can branch on.
  A known refusal fails the step with a reason. Skip fails it as `declined`.
  The try form returns `{ ok: true, value }` or `{ ok: false, outcome, reason }`
  for a known outcome. The ordinary form pauses on failure.

## Authority

`ScriptedWorkflowService` enforces the authority table; the routes and the
`octant_workflows` tool call only it. Two kinds of caller reach it and share
nothing.

| Operation                                                  | Host's person | Agent (window or Full-paired device scope)                                                                                                               | Any other principal, and a turn the host runs as itself |
| ---------------------------------------------------------- | ------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------- |
| Read definitions and runs                                  | Yes           | Its own Project                                                                                                                                          | Refused                                                 |
| Validate a file                                            | Yes           | Any file in its own Project, also in Plan                                                                                                                | Refused                                                 |
| Enable, Disable                                            | Yes           | Refused                                                                                                                                                  | Refused                                                 |
| Start                                                      | Yes           | Enabled workflows of its own Project at or below the thread's live level, with a `key`; not in Plan; asks under Strict below Full access                 | Refused                                                 |
| Retry, Continue, Continue at reset, Reauthorize, Run again | Yes           | Refused                                                                                                                                                  | Refused                                                 |
| Cancel                                                     | Yes           | Runs its thread owns; not in Plan; no ask                                                                                                                | Refused                                                 |
| Answer or withdraw a question                              | Yes           | Refused                                                                                                                                                  | Refused                                                 |
| Signal a wait                                              | Yes           | Open signal waits of runs its thread owns, at or below the thread's live level, not ended, not Revoked, not in Plan; asks under Strict below Full access | Refused                                                 |

- **The host's person** is exactly `principalActsAsHostPerson`: a window whose
  workspace holds the Project, or a device the person paired at Full. Devices paired at Approve and steer or
  Read only, unproved devices and agent grant sessions are refused
  every row (`not-the-person`); a window that does not hold the Project is
  `not-held`.
- **Live admission.** Immediately before each journal append of a person's
  command, with nothing awaited between, the service reads the principal again
  from the device records (registration current and paired at Full). A device narrowed during a slow Enable is refused there
  (`unauthorized` for Enable and Disable, `not-the-person` for the rest).
- **The agent caller** is `{ threadId, projectId, liveLevel(), inPlan(),
  fullAccess(), strict(), threadExists(), allowed(), confirm? }`. Every answer is
  read when needed. A start refuses `thread-gone`, `not-held`,
  `from-workflow-step`, `plan-mode`, `level-exceeds-thread` (the enabled
  revision's level above the thread's live level) and the start outcomes below.
  Under Strict below Full access it asks through the turn's own confirmation
  (`confirmation-declined`, or `confirmation-unavailable` when none can be
  made). After the answer it re-checks Plan, the thread's existence and that it
  is not a step thread, the level comparison, the Project's authority, and that
  the revision is still the current, enabled one (`revision-changed`). A
  cancel is `cause: agent` with `by: { kind: "agent" }` under the system actor,
  writes no receipt, and refuses a run another thread owns (`not-owned`). It
  carries an optional reason, redacted and at most 2 KiB, which the journaled
  `cancel-requested` keeps.
- **Step threads.** A thread that a run which has not ended created or
  continued, by its thread links, may read and validate and is refused every
  write as `from-workflow-step`. When the run ends it is ordinary again.
- **Manual, agent and child starts check the file.** Before each new start the file is read again and
  its digest compared with the enabled revision's: `changed-since-review`,
  `file-missing` or `file-unreadable`, with nothing started. A repeat of an
  earlier start (a known command id, or an agent key whose run exists) answers
  its first outcome without reading the file or asking again. A start while
  Workflows is off is `workflows-off`.
- **Receipts.** The driver and the definitions service write them as in
  [Receipts](#receipts): a person's command id and an agent's start `key` are at
  most 128 bytes, a refused command leaves none, and the service checks the
  principal again before a repeat answers. A person's start is journaled under
  the person's actor; an agent's under the system actor with `by`.
- **Reads.** Definitions are 50 to a page by name, the union of the files on
  disk and the definitions the journal knows for the Project, each with its file
  status (`present` with digest, `missing`, `unreadable`, `link`, `too-large`),
  whether it is enabled and its current revision, so a definition whose file is
  gone stays listed and can be disabled; runs are newest first,
  `limit` at most 100, filtered by workflow and status; one run answers with a
  page of 50 step summaries, its open waits, the open question for a person
  reader (never for an agent) and the log lines within a 256 KiB share; one step
  answers whole. Cursors are opaque and name
  the last item seen; one that names nothing is `bad-cursor`. A page stops
  before its encoded size would pass the 2 MiB answer bound, and an item that
  cannot fit by itself is named as `item-too-large` with a cursor that goes on
  after it. When a run's own record (summary, log and question) leaves no room
  for a step that would fit an answer by itself, the run answer is
  `item-too-large` naming the run, with the record's size and no cursor. The run's own revision answer holds its source, declaration and
  approved snapshot, the current revision beside it and the facts now with the
  `factsDigest` a Reauthorize carries; only the person reads it.
  An agent reader reads the same lists with its own bounds (20 items, a 30 KiB
  page and a 4 KiB log share, see [Agent tool](#agent-tool)), and sees no
  revision answer. `stepValue` answers one step's latest settlement as canonical
  JSON text, without who answered or signalled, and `runResult` answers the
  run's outcome, value and reason from its end, each `no-value` until the step
  has settled or the run has ended. `check` is the validate an agent calls: it
  describes the file with no model choices and returns call sites, models and
  sizes, never the source. An agent finds no run of another Project: `run`,
  `step`, `stepValue`, `runResult`, `agentCancel` and `agentSignal` all answer
  `not-found`, so nothing confirms such a run exists.
- **Run answer budgets.** One run answer sets aside 64 KiB for its header, waits
  and envelope and 256 KiB for log lines; the step page gets the rest of the
  2 MiB route bound. Transport integrity: one run answer fits the route bound
  with room for its header. A start is refused `workflows-off` while the switch
  is off.

## Routine triggers

A person can bind an enabled workflow to a schedule, file arrival, integration
event (including webhooks), or thread finish. These bindings use the
[existing routine sources and scheduler](routines.md#routines-and-the-automation-center).
A workflow file may propose `triggers` containing `{ kind: "once", at }`
with a local date and minute, `{ kind: "interval", minutes }`, or
`{ kind: "weekly-local", weekdays, localTime }`. Review lets the person confirm
each proposed schedule and choose any source in the trigger editor. The host
supplies its time zone, anchors intervals at confirmation, and resolves one-time
local dates using the routine scheduler's daylight-saving rules.

Review pins a revision and the desired trigger generation together. Refreshing
authority facts for a model or permission choice keeps the trigger plan shown
when the sheet opened. Enable confirms that generation even when the trigger
choices were left alone. Enable can publish with an omitted generation only
before a trigger plan exists. Saving or repairing triggers also requires the
generation the person saw. Saving also checks the enabled revision ID shown
in the sheet. Two revisions can both have generation zero before a trigger
exists, even when their commands or permissions differ. If either check fails,
the host refuses with `stale-generation` and the person reopens Review. An
Enable receipt can finish binding only the generation that Enable published. These checks enforce the
[host authority hard line](../architecture.md#hard-lines) by ensuring the host
only acts on the person's reviewed plan.

The **Triggers** sheet shows the enabled revision's frozen commands, level
and models as read-only, even when a saved Project action has since changed.
**Review** lets the person enable a new revision with different choices.
Saving triggers publishes a new trigger generation for the same revision.
Equivalent triggers keep their source ID, occurrence keys, due
position, checkpoint and activity window. Removed sources are archived.
Current-generation bindings may fire while other bindings are incomplete.
**Repair triggers** converges the remaining choices. Startup archives obsolete
bindings and keeps the available current-generation bindings. A missing
interactive source requires the person's Repair. Disable archives all
bindings. The workflow and generation checks enforce the
[host authority hard line](../architecture.md#hard-lines): an obsolete
occurrence fails as `stale-generation`, and a disabled or unavailable workflow
fails as `workflow-not-enabled`.

Refresh and dispatch read the file again. A readable edit is described for
review while existing triggers keep starting the last approved revision.
Missing or unreadable files suspend starts. **Review and enable** shows the
changed region and retains approved model, permission and trigger choices that
still fit. The person confirms the new revision before it can run.

Each trigger may carry fixed JSON input that the person reviews. When omitted
the input is `{}`, provided the workflow's input schema accepts it. The host
checks the input at review, configuration and dispatch and refuses secrets.
Dynamic observations are read through the frozen `w.origin` for a trigger run.

| Trigger                      | Origin fields beside `kind: "trigger"`                                                                |
| ---------------------------- | ----------------------------------------------------------------------------------------------------- |
| Schedule                     | `trigger` and `scheduledAt`                                                                           |
| File arrival                 | `trigger`, `files` with paths, sizes and digests, and `omittedFiles`                                  |
| Integration event or webhook | `trigger`, the normalized `event` and `omittedDataCharacters`                                         |
| Thread finished              | `trigger` and an observation-only `thread` with its ID and finish time, and known Project or computer |

The full start retains a redacted origin of up to 112 KiB encoded. Oversized
file batches retain a prefix of the file metadata and count what remains.
Oversized events retain their identity and a fitting prefix of their data.
The worker's `load` carries this origin alongside the input and revision source.
Files stay in the Project. A finish observation grants no thread authority.
File and event starts record `trigger-input` as an
[outside-content mark](#outside-content); child runs inherit it.

The routine dispatch lease stops at the handoff. One journal transaction
checks the routine occurrence's version, completes the occurrence and writes
the deterministic workflow run's initial start, origin and mark. A
cancellation committed first leaves no workflow run, and a committed handoff
leaves cancellation with the workflow. A duplicate offer finds the completed
occurrence. The workflow's queue, concurrency, approvals and cleanup own
everything that follows. File and event feedback checks keep the source busy
through queued and active descendants, outstanding launches and worker exits.
Missing run, descendant or launch evidence holds the source to enforce the
host authority hard line: a source cannot treat work it may still own as quiet.

## Routes

`scriptedWorkflowRoutes.ts` serves `/api/workflows/*`, registered in
`wiring/routes.ts` as `{ segments: ["workflows"], handle }` and answering through
`ScriptedWorkflowService` only. Its request and answer schemas are
`@octant/contracts/scripted-workflow-routes`. The route applies the loopback
check and the shared principal context, refuses every principal that is not the
host's person (`not-the-person`, 403) and leaves the authority table to the
service. That includes Validate: it is a read in the service and a POST here,
which the remote gate treats as a write, so a device below Full, an unproved
device and an agent grant are refused it at the route, and the service refuses
them again.

- `GET definitions?projectId&cursor`: 50 names to a page.
- `GET definition?projectId&name&choices`: the redacted file text and its
  digest, what it declares (`described`, `invalid`, or `not-described` with the
  reason, because a file never described in this process while Workflows is off
  has no declaration of its own to show), the facts now with their `factsDigest`,
  the enabled revision with its declaration and its snapshot (level and models),
  and the file against that revision as one changed region (`diff`: the lines
  between their common head and tail, with the first changed line). `choices` is
  the sheet's level and models as JSON; without it the facts are read for the
  enabled revision's own choices, and `choices-needed` when none is enabled.
- The definition read includes the person's trigger generation, confirmed host
  timing, bound source status and whether Repair is needed. A run row shows its
  trigger kind.
- Trigger commands use the same `POST /api/workflows/commands` route and typed
  client `command` method. The route and service require the host's own person
  and a held Project for every row below. The service rechecks live authority
  after source preparation and before committing.

  | Route command     | Client payload                                                                          | Host authority                                             |
  | ----------------- | --------------------------------------------------------------------------------------- | ---------------------------------------------------------- |
  | `enable`          | `expectedGeneration` for an existing plan and optional reviewed `triggers`              | Person confirms a reviewed revision and trigger choices    |
  | `change-triggers` | `expectedRevisionId`, `expectedGeneration` and reviewed `triggers`                      | Person reviewing the current revision and generation       |
  | `repair-triggers` | `expectedGeneration`                                                                    | Person of the current generation                           |
  | `control-trigger` | `repair-trigger-source` with the binding version, source identity and observed revision | Person reviewing a changed folder or rearming a held event |
  | `control-trigger` | `rearm-file-automation` and reviewed batch receipt                                      | Person of the current binding, source and batch            |
  | `control-trigger` | `change-file-automation-activity-window` and raise or clear                             | Person of the current binding and activity window          |
  | `control-trigger` | `arm-finish-wait` and binding version                                                   | Person of the current binding and verified finish target   |
  | `control-trigger` | `cancel-finish-wait` and wait ID                                                        | Person of the current binding and wait                     |
  | `control-trigger` | `run-missed-finish-wait` and wait and request IDs                                       | Person of the current binding and missed finish            |

- `GET runs?projectId&workflow&status&cursor&limit` (limit at most 100),
  `GET run?runId&cursor`, `GET step?runId&seq` and `GET revision?runId` answer
  as the [reads](#authority) do, whole or as `item-too-large`.
- **What a run answer tells a page.** Each run summary carries, besides its
  status, the `admits` list of buttons, the pause's details, what a running run
  waits on, and its agent steps' positions. A page draws a button only from
  `admits` and never decides one.
  - `admits` is the driver's own `scriptedWorkflowCommandsAdmitted`, called with
    the same overlay and context the command path checks, so a button shown is a
    command the host accepts. It is the buttons for a person; a reader that
    starts from this summary for an agent strips it, with the pause message,
    which may carry text a script set.
  - `pause` adds the pause's `seq`, `message`, `occurredAt`, the `resetAt` of a
    usage-limited turn and the `scheduledAt` of a scheduled continue; a `limit`
    pause also says which limit it reached (`steps` or `agent-turns`). The run's
    `projectId` and `agentTurns` count are listed beside it.
  - `endedAt` is when an ended run ended, from the event that ended it, so a
    page can say how long the run took. A run still under way has none.
  - `reason` is why an ended run ended so, when it was given one. Only `GET run`
    sends it, and only to a person.
  - `waiting` is set only for a running run with no pause and no overlay, from
    its open step: `time` (a sleep, with `until`), `signal` or `thread` (a wait),
    `child` (a started run), `question`, `turn` (an agent step whose turn was
    accepted and has not ended, with its `since`, thread and mode) or `evidence` (an
    agent step whose claim has no record yet, `since` the claim). That a turn
    waits for the person in its own thread is read by the page from the
    window's pending requests, not decided here.
  - A step summary adds `requestedAt` and `settledAt`, and an agent step's
    `agent` position (`created`, `sent`, `running` or `ended`, with the time it
    began) and its `thread`, with its mode: a Work thread in a Work Project, a
    Code thread in a Code Project. The thread is named only once it exists: its
    id is derived before creation, so the host reads the thread before naming
    it.
  - `question` is the open question with its `requestId` and `attempt`, listed
    for a person reader only.
  - Every one of these fields is optional in the answer schema, so a newer
    client reads an older host: a missing `admits` means no buttons.
- `GET turn-owner?mode=work&threadId&turnId` (or `mode=code&threadId&operationId`)
  answers `owned` with the run, its workflow and Project, or `not-owned`, which
  is also how a released turn reads. A reader that does not hold the owning
  run's Project is refused as for a run read. It is listed for a paired device
  as an exact entry with the same cap, so a paired browser shows Open run.
- The definition answer's `refusesUnattended` lists the provider instances whose
  sign-in refuses unattended turns, so the sheet warns before Enable, which
  still refuses `provider-refuses-unattended` on its own.
- `POST commands` with `kind`: `enable`, `disable`, `validate`, `start`,
  `continue`, `continue-at-reset`, `retry`, `run-again`, `reauthorize`,
  `cancel`, `answer` and `withdraw`. Every one but `validate` carries a
  `commandId`; a command that answers a pause, except `cancel`, carries
  `pausedAt`; `enable` and `reauthorize` carry the `factsDigest` the person
  reviewed; `answer` and `withdraw` carry the `runId`, `requestId` and `attempt`
  of the question they answer, and `answer` its `choice` and an optional
  `reason`. Decoding is strict, so an unknown field is `malformed`. `signal` is
  `signal`, which carries the `runId`, `waitId`, `signalId` and `value` in place
  of a `commandId`. The run answer's `waits` lists each open wait with its
  `waitId`.
- With Workflows off, `enable` and `validate` are refused `workflows-off`, as is
  describing a file on the definition route. Reads, `disable`, `cancel` and
  the pause commands are accepted.
- **Statuses.** A refusal is `{ status: "refused", reason }` plus what the reason
  adds (`facts` and `factsDigest` for `facts-changed`). 403 is a principal or
  Project that may not (`not-the-person`, `not-held`, `unauthorized`), 404 is
  `not-found`, 400 is a request sent badly (`malformed`, `bad-cursor`, `invalid*`,
  `too-large`, a secret), 413 a body over 256 KiB, 503 `workflows-unavailable`
  and every other refusal is 409: the request met a state that has moved on
  (`workflows-off`, `pause-changed`, `changed-since-review`, `facts-changed`,
  `command-id-reused`, `revision-changed`).
- **Size.** Every answer is at most 2 MiB. The service pages its lists inside
  that bound; the route checks the encoded answer and replaces one past it with
  a 500 `answer-too-large`, so nothing past it reaches a device. The remote
  policy lists each route as an exact entry with the same cap, because a prefix
  entry would drop it.
- **Remote.** Each GET is catalogued as `project.overview.read` and the POST as
  `automation.manage`; only the host's person is admitted by the route.

## The Workflows page

With Workflows on, the [Automation Center](routines.md#routines-and-the-automation-center)
offers Automations and Workflows in its header. With Workflows off the regular
view shows Automations alone. Explicitly opening a run or the workflow history
still opens Workflows so the person can inspect or cancel an existing run.
Following such a link never enables Workflows.
The page behind Workflows loads on first use and reads the host only through the
workflow client over `/api/workflows`.

- **Where it works.** A Project select lists the Work and Code Projects, and the
  tabs Runs and Definitions share it. They are plain tabs over a hairline, like
  the Inbox's, so the header's Automations and Workflows switch is the page's
  one segmented control. On the tabs' row stand the search field, one
  **Filter** (Workflow and Status, on Runs), the Project select and
  **Describe a workflow**. That button starts a new thread in the Project with
  a draft that asks the agent to use the
  [writing-workflows skill](#authoring-skill); nothing is sent until the person
  sends it, and it is absent while Workflows is off. Filter is answered by the
  host, so it reaches runs not read yet. Search looks through the rows read so
  far, by every word a row says, and with more to read its empty line says so.
  A request to open a run (from a Needs you
  row or a step's thread) selects that run's Project and the run, once. On a
  narrow window the Runs tab shows one pane at a time, the list or the run.
  Opening a row there focuses **Back to runs**, which stays available while
  the run loads and if the read fails, and the search and Filter leave with the
  list they narrow. Going back focuses that row, or the
  search field if the row has left the list. Resizing between panes follows
  the same rule when the focused control disappears. A refresh that removes
  the focused row returns focus to the search field. Both leave focus on
  any control that remains available.
- **States.** On Windows the page says "Workflows are not supported on Windows
  yet." and reads nothing. With the switch off it says Workflows is off and links
  to the switch; runs stay readable, and a running one reads Suspended. A host
  that answers `workflows-unavailable` shows "Workflows is not running yet".
  A window reads only the Projects it holds. The page starts on one of those,
  and for another it says the Project is not open in this window and offers
  **Open** with its name, in place of both tabs. "This computer refused to read
  the runs." gave neither the reason nor a way on.
  With no files and no runs the page says what a workflow is for ("A workflow
  runs the same steps every time, such as sorting each new issue, and asks you
  where you want a say."), that the files live in `.octant/workflows` in the
  Project's folder, and offers **Describe a workflow**. "The Project's workflows
  folder" sent people looking for a folder no page named. Under it **Suggested
  workflows** holds three starters in the cards Automations uses (Triage new
  issues, Review a pull request in stages, Update dependencies), each the same
  draft with its task written in. It shows no tabs then, and the
  Project select only when there is more than one Project. While the switch is
  off that empty state says to turn Workflows on and carries Open Settings as
  its one button, in place of the starters and of the notice, which stands only
  over runs or files
  (two calls to the same switch on one empty screen read as two faults).
- **Runs.** The list is a page table with the shared cells
  ([DESIGN.md](../../DESIGN.md#lists-and-rows)): Run, State, Started and
  Duration. A row's name is the row label of every other table, with a quiet
  line under it: the workflow, when the run has a title of its own, and what
  started it, when that was not the person. A run without a title says the last
  six characters of its id there ("#4c5d6e"), since its name is the workflow's
  and nothing else tells two of them apart. Started is the app's short age with
  the exact time on hover; Duration is how long an ended run took, or how long a
  live one has run so far. State has a second line only for what the word leaves
  out: what the run waits for, or which kind of pause it is. A run about an issue
  or a pull request ends in a link to it. In a narrow list Duration
  gives way first, then Started. The list refreshes
  every five seconds while the page is visible and a run is not ended. Each list (runs, a
  run's steps, definition files) has one reader: it reads the first page,
  follows cursors until it holds as many items as the person has asked for, and
  replaces the list with what it read. Load more widens what that reader reads
  to every item the Load more reached, a new Project, filter or run starts it
  over at the first page, and a newer read cancels the one in flight, so only
  the newest answer is shown. An item too large to show, on the first page or
  a later one, is left out and the read goes on from the `skip` cursor past it
  (without one the list ends there); while the list on screen leaves items out,
  a note under it says how many ("1 run is too large to show here and is left
  out."). A later page, or the page past a skipped item, that the host refuses
  or fails to give (`bad-cursor` means the item its cursor names left the list
  between two requests) makes the read start over from the first page once. If that read stops too, the pages it
  read are shown with Show more at the page that failed. After a Show more, the
  person sees why under the list and later reads stop at what it reached, until
  a later read gets past that point or the list has no next page. After a poll
  or refresh there is no message, and the next poll or Show more reads the full
  width again.
  A first page that fails keeps the last good list. The next poll waits until
  the current read has finished. A run reads from its
  status, overlay and pause, in the marks and words of the
  [state table](../../DESIGN.md#colour-roles-and-surfaces) (Working, Input,
  Waiting for what, Paused, Finished, Failed), as an agent and an automation run do: Revoked and Suspended come from the overlay, a
  pause reads as Paused with its reason, and a running run says what it waits
  on. The host names the overlay for every run, but one that has ended or is
  being stopped waits for nothing, so it reads as that (2026-12-28: every finished
  run read Suspended while Workflows was off). A `turn` wait reads Needs you in its thread only when the window's pending
  requests list a request in that turn's own thread, and Working otherwise.
- **Run detail.** It stands beside the list in the page's own 960px column,
  behind one plain line and with no box, so opening a run moves neither the
  title nor the list. It reads from what the person came for to what a developer
  needs: the name with the state beside it, one line of facts (what started it,
  its link, "Started 2h ago", "Took 4m" or "4m so far"), the open question, why
  it stands still, its buttons, the steps on one line down their marks, with their agent position and thread
  (a step without an outcome stands where its run does: Working, Input,
  Waiting, Paused or Suspended, and Not finished once the run has ended),
  what it printed, and a folded **Details** with the run id, the workflow
  revision and the count of agent turns. Neither id appears above it. A run that
  printed nothing says so inside Details. A run that failed says why under "Why
  it failed", with what to do next, and again in full in Details and in Console,
  also when it ended before its first step. Why a run is paused is said once, in
  one block under a heading of five: "Needs your answer", "Needs permission
  again", "Hit a limit", "Interrupted" and "A step failed". A Revoked run says
  its own reason under "Needs permission again", and a pause that lies under it
  is not said beside it. A Suspended run stands under "Workflows is off", and the
  same block says why it is paused too, because the host takes the answer while
  Workflows is off. It says once what an answer does then: Octant keeps it,
  nothing starts until Workflows is on, and a step's time limit counts from it.
  **Open Settings** comes first there and is the filled button, the answers the
  host admits stand outlined after it, and Stop run comes last (2026-12-28: a
  filled Continue there did nothing a person could see, and a page without it hid
  answers the host takes). An open signal wait counts as an answer until its
  deadline, and beside it, as beside a question, Open Settings is outlined and
  Send is the filled button. A run with nothing to answer says only that nothing
  new starts in it until Workflows is on, because that ends no sleep or wait. At
  a limit the block says to turn Workflows on and then raise the limit, which
  Settings shows only while Workflows is on, and offers no Continue: the host
  keeps one, and the run then stops at the same limit (2026-12-28). While that run is
  open the page's own "Workflows is off" line is not drawn above it. The state beside the
  name then adds no reason, a host message that only repeats the heading is left
  out, and a button has a line of its own only when it does something its name
  does not say (a retry that may repeat work). Buttons are drawn only from the run's
  `admits`; the page adds none, and leaves out only that Continue. A button that answers a pause sends the
  pause's `version` as `pausedAt`; Stop run (the `cancel` command) sends none. Run
  again, and Retry on a cut-off turn, ask first, because what they start may
  repeat work. Stop run asks first too, because an ended run cannot go on: "Stop
  run?", "Ends the run. Nothing more of it runs.", with a destructive **Stop run**
  and **Cancel**. Reauthorize opens the sheet below. A paused run fills
  exactly one button, the first action the table above lists for its reason
  (Continue where it is offered), and outlines the rest; at a limit that is
  **Open Limits in Settings**, since the limit has to be raised first
  (2026-12-28). A Revoked run fills Reauthorize, whatever pause lies under it. On a run that only goes on,
  or waits for its question, Stop run is an outlined button at the head's end,
  and the run has no row of buttons; on a paused run it stands last,
  apart from them and a `ghost`, whatever order the host lists; it is never
  filled, so a pause that offers it alone fills none. An open question is answered in place with one of its
  choices, and the first choice is the page's one filled button; a choice that needs a reason is off until
  it has one, and the field says which choice it is for ("Reason, needed for
  “Hold”"). An open signal wait
  takes a JSON value; a send whose answer was lost reads the run again and
  resends under the same `signalId`, and a wait past its deadline reads Expired.
  A thread step links to its thread. A pull-request wait names its condition and
  links to its pinned PR when resolved. A `limit` pause links to the limit in
  Settings, and offers Stop run alone at the maximum.
- **Definitions.** The files are a page table as well: Workflow, State and Last
  run, with one button at the row's end and one line under the table
  that says where the files live. Last run is the age of the newest run among
  the latest page of runs, and a dash for a file with none there.
  A file Octant cannot use reads Invalid with a short reason
  under it: "File missing", "File is a link" (which
  Octant does not follow), "File too large" (past the size Octant
  reads), "File unreadable" and "File is not text". A folder
  that cannot be listed says why in the empty state instead. The page shows no
  further line for a file, so these words are the whole message. Each file shows its state and its next step as one outlined
  button: Review for a file that needs review or changed since review, Start for
  an enabled one, Review again for a disabled one. The rest (Review, Triggers,
  **Disable…**) waits in the row's "…" menu at the row's end, whose place is kept
  on a row without one, and the buttons start on one line as the cells before
  them do (maintainer decision, 2026-12-27: three buttons on a row read before the
  workflow's name, and buttons that ended before an empty menu's place read as
  uneven). Review stays available so the person can pick up
  an edited Project action without revoking active runs. Review opens a sheet
  that leads with what the workflow may do, in sentences: its description,
  each kind of call site as a count ("Starts an agent turn from 2 places in
  the file."; places in the file, not a limit on how often each runs), each
  reviewed command with where it runs, what it reads from the environment and
  its time limit, and the run's agent-turn limit. The trigger, the level and
  models to choose and any change since the last review follow. The sheet's
  head is the workflow's name alone; the file's path, the source, the file
  digest, the declaration and the facts sit under one **Details** disclosure,
  folded when the sheet opens (a path in mono under the title asked a person
  to read a file name first). Lists of what it may do and of changes are
  bulleted, as in a message. A changed region shows its removed lines over its
  added ones, each line marked − or + in a gutter so old and new differ in more
  than tint; the marks are drawn, so a copy keeps the file's own lines. The two
  blocks are one bordered block, the tints meeting with no gap (two boxes 8px
  apart read as two files), and take the shared diff's tints, one strength of each diff ink (13% in
  light, 20% in dark): on the soft danger and success washes the removed block
  read clearly stronger than the added one in dark. A digest
  or revision id shows its
  first eight characters, the whole value in its tooltip. The Reauthorize
  sheet follows the same order: what the run was approved for as named fields
  (level, models, who it runs as, each fact), then one sentence per change
  since (a fact, the file, the level or the default model), with the sources
  and declarations under **Details**. A model reads by the name the Project
  offers it under, and only one no longer offered shows its id in the meta
  ink; a fact that is a switch reads On or Off. Both sheets are as tall as
  what they hold, up to the window, and scroll their body past that, so the
  foot sits under the last section. A window 960px wide or narrower gives them
  a 16px margin and their corners rather than the whole window: filling it, a
  short review left half the window blank under Details. A wider window holds
  both at the large dialog's width ([OctantDialog](../../DESIGN.md#octantdialog)),
  as a review reads as one column of sentences, and the level and models stack one to a
  row, at most 24rem wide. It re-reads the facts for
  each change of choice and keeps only the newest read. Enable sends exactly the
  source, declaration and facts digests the sheet showed, and never reads again
  first; a `facts-changed` refusal replaces the sheet's facts with the ones it
  carries, so the next Enable binds what the person then sees. Start asks for
  the input against the enabled revision's schema and sends `start`. A saved
  action that has since disappeared cannot change that schema. The host still
  checks the file's digest on Start. Disable asks first
  and leaves its runs Revoked. A person can always Disable a definition that is
  active, even when its file changed or is gone, so Disable follows the active
  definition and Start follows the file's Enabled state.
- **Reauthorize** reads the run's own revision against today's facts and sends the
  revision id and the facts digest it showed. It carries `pausedAt` only when the
  run is not Revoked and has a pause, as the host checks.
- **Needs you.** An open question is a row in the Inbox, Home and the command
  palette, with its choices and Open run. A choice that needs no reason is
  answered from the row through the run's own command (the
  [Inbox page](workspace.md#inbox-page) says how it is chosen there); one that needs a reason is
  answered in the run, which Open run shows. A host command confirmation
  shows the complete launch as plain text in the Inbox and the run. Home
  and the palette open the run for this choice. Enter never approves a launch.
  A focused button can be activated with Space. The answer carries
  `commandConfirmation` so an older client's generic question shortcut cannot
  grant shell access. Neither acknowledgement requires another click.
  The run shows uncertain cleanup before expansion and refreshes an expanded
  step when its outcome or attempt changes.
- **Open run on a thread.** One turn-owner read (`mode` with a Work turn's id or
  a Code turn's operation id) tells a Work or Code thread whether a run owns its
  turn. While it is read, the thread offers no resume, so a quick Resume now
  cannot supersede the run.

## Agent tool

`octant_workflows` lets an agent list, validate, start, read, signal and cancel
the workflows of its own Project. It is a platform tool
(`builtinWorkflowsToolPlugin`, composed through the public platform tool port),
bound by the host to the calling thread and its Project, so no input names a
thread, a Project or a level. It calls
[`ScriptedWorkflowService`](#authority) only, and so adds no authority of its
own. [Agent tools](agent-tools.md) lists it among the platform tools; this section owns
its rules.

- **Offer.** The tool is offered on Work and Code turns in a window's scope, or
  for a device paired at Full, while Workflows is on and the platform is
  supported. It is absent otherwise, so a switched-off feature costs no prompt
  tokens. Child runs, server Project turns and Chat do not get it. A Work
  coordinator's turn under a window gets it, because that coordinator is the
  person's own; under the routine host scope it does not.
- **The host's own scope.** The tool is never offered in a turn the host runs as
  itself: a routine run, a linked computer's turn, or a workflow step's turn. A forced
  call there starts nothing and changes no run. A driver that routes a name the
  turn did not list to the app-managed tool set gets `host-scope`: the set
  answers it through its `refuses` seam, because every enclosing tool set
  otherwise answers `tool-unavailable` for a name it does not list before an
  inner wrapper sees the call. A driver that refuses an unlisted name before the
  set sees it, as the Octant Harness does (`No tool named "octant_workflows" was
  offered.`), gives its own refusal instead, and that is accepted: the tool is
  never listed in a host-run turn, so the safety rule holds either way. A host-run
  turn with no other app-managed tool has no set at all, so there is nothing a
  forced call could reach. A forced call in a workflow's own Code step turn is
  covered end to end: no request lists the tool, and the call starts no run and
  journals no workflow event. In another Code turn the host runs as itself, and
  in one from a device paired at Full, it is covered at unit level (the offer
  rule and the host-scope list). The reason
  is the hard line that authority is checked on the host before side effects:
  with Strict off, another computer's agent acts on this host with no card, and a
  start or a signal would spend this host's turns.
- **Operations.** The answers are at most 32 KiB each.

  | Operation  | Answer                                                                                                                                                                         |
  | ---------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
  | `help`     | `{ tool, help }`                                                                                                                                                               |
  | `list`     | `{ workflows: [{ name, file, state?, enabled?: { revisionId, level, active } }], next? }`; `file` is `present`, `missing`, `link`, `too-large`, `unreadable` or `invalid-text` |
  | `validate` | `{ valid: true, workflow, callSites, models, declarationBytes, input, output }`, or `{ valid: false, workflow, reason, message? }`                                             |
  | `start`    | `{ runId, repeated }`                                                                                                                                                          |
  | `runs`     | `{ runs: [{ runId, workflow, revisionId, status, overlay, level, origin, startedAt, steps, pause?: { reason }, outcome? }], next? }`                                           |
  | `run`      | `{ run, steps, next?, waits, log, ended }`                                                                                                                                     |
  | `step`     | `{ runId, seq, name, kind, text, offset, nextOffset?, length }`                                                                                                                |
  | `result`   | `{ runId, outcome, text, offset, nextOffset?, length }`                                                                                                                        |
  | `signal`   | `{ delivered: true, repeated }`                                                                                                                                                |
  | `cancel`   | `{ cancelled: true }`                                                                                                                                                          |

- **Live checks on every call, in this order.** Plan first (`plan-mode-read-only`
  for `start`, `signal` and `cancel`; the reads and `validate` stay open in
  Plan), then the scope (`host-scope`), the switch (`workflows-off`), the
  platform (`unsupported-platform`), then, inside the service, that the thread is not a workflow
  step's thread (`from-workflow-step`), the thread's live level, and last the
  Strict ask. The live level is the lower of the turn's requested posture and
  the thread's current grant, in Code and in Work; Plan or an unreadable level
  gives no level, so a call between Work turns answers `thread-gone`. Under
  Strict below Full access the service makes the one ask, through the turn's own
  confirmation, and re-checks Plan, the level, the Project and the revision
  after the answer. A Work turn asks with the single-use approval class
  `workflows.manage`, so no remembered grant lets a later start or signal skip
  the card. `cancel` never asks.
- **The refusal map.** A refusal is `{ error, message }` with one fixed sentence
  per name. The service's names pass through unchanged except four, which
  read better to an agent: `plan-mode` is `plan-mode-read-only`, `not-owned` is
  `not-owned-by-thread`, `ended` is `run-ended` and `changed-since-review` is
  `needs-review`. The handler adds `invalid-input`, `plan-mode-read-only` and
  `answer-too-large`, a backstop that the bounds below make unreachable, and
  `list` adds `project-unavailable`, `folder-link` and `folder-unreadable`.
  Two names are never an agent's refusal. A run of another Project reads and
  writes as `not-found`, so nothing confirms that such a run exists; the
  distinct `not-held` is for a thread whose own Project the turn's scope no
  longer holds. `limit` is not an agent refusal either: the limits queue or
  pause runs and never refuse a start (see [Queueing and limits](#queueing-and-limits)).
- **Answers are bounded.**
  - The whole encoded answer is at most 32 KiB, measured as the bytes of the
    JSON the provider receives, not of one field. The service reads for an agent
    with bounds of 20 items, a 30 KiB page and a 4 KiB share of the answer for
    the log, which leaves room for the envelope and the other fields.
  - `step` and `result` page their text by `offset`, counted in UTF-16 code
    units of the text. The handler measures the whole encoded answer and
    binary-searches the cut, and a page never ends inside a surrogate pair. An
    offset outside `[0, length]`, or inside a pair, is `bad-offset`, and
    `nextOffset` is absent on the last page, so concatenating the pages gives
    the whole text.
  - `list`, `runs` and a run's steps page by opaque cursors that are byte-aware:
    a page stops before its answer would pass the bound. An item that cannot fit
    by itself answers `{ itemTooLarge: { item, bytes, skip? } }`, and `skip` is
    the cursor that goes on after it.
  - `runs` items carry no script-set text (no label, title, subject, tags or
    definition id), because a workflow's own text is not the agent's to read
    from a list. `run` answers the run without its definition id. A step's text
    omits who answered a question or sent a signal (`answer.by`, `signal.by`),
    which is a device identity; the value is the latest attempt's settlement,
    and an agent step's value is the attempt's last claim `output.value`.
  - Only a measure of the proof is kept in code: the largest legal list, runs,
    run, step, result and validate answers, with escape-heavy and non-ASCII
    text, stay under the bound in a test.
- **Outside content.** `run`, `step` and `result` mark the reading thread as
  having read outside content, including a step's reply whose own provenance is
  unknown, because the text came from a script and from agents. `list`, `runs`
  and `validate` mark nothing: a file inside the Project root is not outside
  content, as for the provider's own reads of it.
- **Validate** describes the file with the confined worker and needs no model
  choices (the definitions service's `check`, where a person's validate takes
  choices). It answers call-site counts, models and sizes, or the reason the
  file is invalid, and never returns source or digests. It starts nothing and
  journals nothing. A file the check cannot accept is an answer about the file
  (`valid: false`); the switch, the platform, the runtime and the caller's own
  scope are refusals.
- **No input.** A `start` with no `input` passes `null`, as the worker reads an
  absent input, so a repeat with and without an explicit `null` names the same
  input and the same run. A start needs a `key`; the same key with the same
  input answers the first run with `repeated: true`, and with another input
  `key-reused`.
- **What stays the person's.** The tool has no Enable, Disable, Retry, Continue,
  Reauthorize, answer or withdraw operation, and reads no source: those are the
  person's (see [Authority](#authority) and
  [Withheld on purpose](agent-tools.md#withheld-on-purpose)).

## Authoring skill

The bundled `writing-workflows` skill teaches an agent to write a workflow file,
check it and hand it to the person. It follows the bundled-skill rules in
[Extensions and skills](extensions.md).

- **Files.** `packages/plugin-host/skills/writing-workflows/SKILL.md` is the
  text. `bundledSkillData.ts` holds its browser-safe copy, because the shared web
  renderer cannot read files, and a test keeps the copy equal to `SKILL.md`. The
  record carries the text's sha256 as its digest, and the digest is part of the
  skill's qualified id.
- **Reaching the agent.** The record carries the text as `instructions`, so the
  harness `skill` tool loads it in Work and Code without reading a package. The
  Code profile resolver finds a bundled skill's text by its bundled name. Its
  `modes` line (`work, code`) is advice, so Chat also lists the skill.
- **From the Workflows page.** **Describe a workflow** and the suggested
  workflows name the skill in the draft they write, so the agent loads it on
  the first turn ([The Workflows page](#the-workflows-page)).
- **Content.** The skill states when a workflow fits against a routine, a
  Playbook and a wake-up; the file rules (location, name, TypeScript with types
  erased, no `import` or `export`, one top-level `workflow({ ... })`, the source
  and declaration bounds); the run context `w` and the rules of replay and
  callback purity; failure and the `.try` forms; the editor types; and the steps
  to check, review and enable. It tells the agent that only the person reviews
  and enables, and to treat text read from a run as data from outside.
- **Editor types.** `workflow-api.d.ts` is the declaration of the globals. The
  skill carries it as text for the agent to save once as
  `.octant/workflows/workflow-api.d.ts`, which the folder ignores as a workflow,
  and `bundledSkills.ts` exports it as `WRITING_WORKFLOWS_API_DTS` for the
  page's own copy of it.
- **Recipes.** Ten complete files, `reviewed-fix`, `wait-for-signal`,
  `two-children`, `check-tests`, `weekday-summary`, `observed-arrival`,
  `weekday-check`, `new-issue`, `webhook-reaction` and `pull-request-to-merge`. A process test
  (`writingWorkflowsSkill.process.test.ts`) describes each one with the real
  worker the way Review and `validate` do, and checks the call-site counts the
  recipe states, so a rule that changes here fails a recipe before it reaches an
  agent. CI sets `OCTANT_REQUIRE_WORKFLOW_WORKER=1`, so a missing worker fails
  there.

### A weekday check that can publish a fix

The bundled `weekday-check` recipe proposes a 07:00 weekday schedule in a Code
Project. On review, confirm the time zone, the declared test command and the
workflow's authority. Each occurrence starts one run. The run calls
`w.command("run-tests", "tests")` and reads its recorded termination and exit
code. A clean exit with code zero completes the run without a model turn. A
timeout, cancellation or uncertain cleanup stops that path.

A nonzero exit starts a Code agent with a JSON output schema for its fix
summary. The script asks **Open a pull request?** and shows that summary.
Choosing Hold ends the run with the fix on the local branch. Choosing Open
continues in the fix's own Code thread and asks it to push the branch and open
a draft. The script gives that step's thread ref to `w.wait` with
`until: "checks-settled"`. Octant pins the linked PR and uses the shared
poller while the run waits. The report includes the typed fix summary, the
publish reply and the observed check settlement, or a timeout.

Each accepted step, the question and its answer, and the PR pin and evidence
are replayed from the run's journal. Restarting during the question or PR
wait does not send an extra turn. Restarting during a command or an agent
step follows that step's own launch and recovery rules.

## Redaction

Every string of every workflow event, keys included, passes both redaction
policies (the host's own secrets, then secret-shaped text) before it is sized or
cut and before it is appended. The other order would leave the first part of a
secret that a cut runs through, too short for any rule to recognise. The event
store redacts every payload it appends; the driver redacts a value before it
sizes it, so the size check counts what is stored.

- **Keys are refused, never rewritten.** A key that redaction would change, or
  two keys that redact to one, refuse the whole value as `secret-in-key`: a
  script's call fails the run, and a start is refused. Rewriting a key could
  change what the value means.
- **Control values are refused as `secret-in-control-value`**, never rewritten:
  step names, model keys, every string inside a JSON Schema, a label's subject
  URL, a command id, an agent's start key and an approval snapshot. A command or
  start is refused before any id is derived from its id. A definition whose
  source, declaration or snapshot holds a secret is not appended; the source
  would no longer match its digest. Enable names that refusal
  (`source-contains-secret` for the source, `secret-in-control-value` for the rest).
- **A workflow's source has a narrower secret rule.** No secret is journaled,
  and a script's own source is journaled when it is enabled. But a script names
  `token` and `apiKey` as ordinary code (`token: string`,
  `const token = await step(…)`, `maxToken: 5000`), which the full
  secret-shaped rule would refuse. Enable refuses `source-contains-secret`
  only for these, anywhere in the file: a provider's key prefix (`sk-`, `ghp_`
  and its siblings, `github_pat_`, `lin_api_`, Slack's `xox`, AWS's `AKIA`,
  `whsec_`/`whsk_`, and Octant's `oat_` and `oak_`), a private key block, a
  bearer token, a value the host holds as a secret, and a credential name given
  a quoted value with no interpolation (`apiKey: "…"`, `token = '…'`). A
  comment is held to the full rule, because a note beside the code is where a
  pasted key lands. The source is lexed (comments, strings, templates and
  regexes told apart: a quoted string ends at an unescaped line break, a slash after `++`, `--` or a plain `)` is division, and one after the `)` of an `if`, `while`, `for` or `with` condition starts a regex), so `//` inside a string is not a comment. A finding is cut at the end of the token it began in, before a comment's end or a closing quote, so the redacted text the sheet shows keeps the file's structure. Every other
  field of every workflow event, and all run data, keep the full rule.
- **Data values are redacted in place**: input, step values, briefs, agent
  output, replies, failure messages, label titles and tags. The worker is
  answered from the journal, so first execution and replay see the same
  redacted values.
- **Digests are taken before redaction.** `argsDigest`, a receipt's value digest
  and a request digest cover the value the caller sent, so a repeat and a replay
  still match.
- **The worker cuts later than the host, and never through a word.** The
  worker redacts secret-shaped text, then sends a log line of at most 4 KiB and
  a message of at most 8 KiB; a cut that runs through a word drops the whole
  word. The host redacts again with its own secrets and shapes, which the
  worker cannot know, and only then cuts to 1 KiB and 2 KiB. A secret the
  worker's cut ran through is never sent in part, so the host's redaction,
  which can shorten the text before it, cannot pull a prefix into what it
  keeps.

## Purge and erasure

A purge of a thread or an erasure of a Project quiets the workflow runs it
touches before it removes anything. The retention service runs the step for a
thread inside the thread's own removal step (`beforeRemoval`), and once for a
Project before its thread loop. The engine's `quiesce(scope)` lives on the run
driver, because it drives the cancel and the drain; the barrier it raises lives
on ownership, beside the fence that reads it.

- **Scope.** A thread scope is every run tree whose `ownerThreadId` is the
  thread, and every other run's attempt on the thread. A Project scope is every
  run of the Project, whichever threads the retention selection picks.
- **Barrier.** Held in memory, counted, until the purge ends it or stops. While
  it is up, the scope refuses a start (`erasing`), a claim, and every worker
  message (`stop`), and the fence answers `erasing`. A crash lifts it. Enable and
  Disable join the barrier: a Project's barrier refuses them as `erasing`, checked
  again in the synchronous section that appends, so no definition event is
  written under a purge.
- **Cancel.** One transaction appends `cancel-requested { cause: "erasure" }` to
  every run in scope not already ending: the durable part. A crash from here on
  leaves the cancel to finish at the next start, without the barrier.
- **Interrupt and wait** until every run in scope has ended, with no drain
  obligation, no send or creation in flight and no worker running, and every
  other run's claims on a purged thread have their evidence. A Work thread whose
  creation commits after the cancel is empty and linked; the fence then refuses
  its send, and the purge accounts for it as a surviving step thread.
- **Released turns.** Once quiet, each surviving step thread of a run in scope
  gets a `scripted-workflow-released-turn` record (aggregate id: the thread id)
  holding every turn identity the runs claimed there. It is idempotent and runs
  on every pass, a retry for runs that already ended included, before anything
  is removed. Holding every claimed identity, not only the latest, keeps an
  earlier turn released when a rewind exposes it again. The engine's projection
  loads these records at startup with the rest of the workflow journal, so
  `ownsTurn` answers `released` before recovery runs.
- **Bound.** Past 10 seconds the barrier lifts and the purge stops with nothing
  erased: "A workflow run is still stopping. Try again in a moment." A retry
  starts again with a fresh selection and a fresh barrier.
- **Erasure.** A thread purge removes the runs the thread owns, with their child
  runs, thread links and receipts, and the thread's own links and released
  turns. It does not follow a released-turn record to its owner's runs. A
  Project erasure removes every definition, run, link and receipt whose
  `projectId` is the Project, also when the selection holds no thread; released
  turns stay with their surviving threads. The live projection then forgets
  every erased aggregate.
- **Partial progress.** If a later thread's step stops a Project purge after
  earlier threads were removed, the purge says how many threads it erased and
  that the Project's own records are not erased yet; a retry finishes.
- **A purged step thread** of a run outside the scope: its attempt is
  interrupted and held (`erasure`) while the barrier is up. The step settles
  `failed { thread-purged }` only once the thread is gone and its purge
  recorded, so the outcome commits with the erasure; the attempt's thread is
  read from the run's own steps, so a crash after the erasure settles the same
  way. A claim the barrier refused is made again if the purge stopped and the
  thread is still there.
- **After erasure** a removed run has no head: no claim, command or worker
  message for it succeeds, before or after a restart. A surviving step thread is
  an ordinary thread whose released turns get no automatic action (see
  Ownership, under [Recovery](#recovery)).

## The worker

The worker (`worker/scriptedWorkflowWorkerMain.ts`, built as the standalone
`scriptedWorkflowWorker.mjs`) runs a script for the host. The host launches it
through `scriptedWorkflowWorkerLauncher.ts` and drives it from
`scriptedWorkflowActivations.ts`. A worker either describes a file or runs one
activation of one run, then exits.

- **Runtime.** Only Electron's Node runs the worker: the Octant Runtime that a
  packaged server already runs on, or the pinned Electron binary for a
  development server on Bun. One Node everywhere gives one `stripTypeScriptTypes`
  and one `vm`. Windows refuses as `unsupported-platform` before any launch, and
  a host with no Electron refuses as `runtime-unavailable`.
- **Launch.** The process port's `scripted-workflow-worker` sandbox kind accepts
  exactly `--max-old-space-size=256` and the worker file as arguments, and
  refuses any other list before it spawns. It runs a read-only copy
  (`scripted-workflow-bootstrap.mjs`, mode 0400) staged in the scratch folder.
  The host passes the source and input in `load`, never as files or arguments.
- **Folders.** Each activation gets a fresh folder under the real temporary root
  holding `scratch/` (0700, the only writable place, also `HOME` and `TMPDIR`)
  and `root/` (0500 and empty, the working folder). The launch refuses a folder
  that overlaps a protected root (the Project, the home folder, Octant's data),
  compared as real paths, in either direction, or that is or contains a shared temporary folder (`/tmp`,
  `/var/tmp` and their `/private` forms). The host removes the folder after the
  process exits.
- **What it can read.** On macOS (Seatbelt, deny by default): the `root` and
  scratch folders, the runtime's app bundle, `/usr/lib`, `/usr/share`,
  `/private/var/db/timezone`, `/private/etc/localtime`, the device files `null`,
  `zero`, `random` and `urandom`, and the metadata of parent folders.
  `/private/etc/hosts` and `/private/etc/ssl` are denied for this kind. On Linux
  (Bubblewrap): read-only system folders (`/bin`, `/sbin`, `/usr`, `/lib`,
  `/lib64`, `/etc`, `/opt`, `/sys`), the `root` folder and the runtime's folder,
  with `/etc/hosts` covered by an empty file, `/etc/ssl` by an empty folder,
  and private, read-only `/tmp` and `/var/tmp`. A script cannot read the
  Project, the home folder, Octant's data, other temporary files or the host's
  `/etc/hosts`; it cannot write outside scratch, connect, or start a process. The process test measures this on both systems.
- **Environment.** Exactly `PATH=/usr/bin:/bin`, `LANG=en_US.UTF-8`, `HOME` and
  `TMPDIR` (both the scratch folder) and `ELECTRON_RUN_AS_NODE=1`.
- **The script's world.** The source is TypeScript that erases to JavaScript
  (`stripTypeScriptTypes`). A file using syntax that cannot be erased, such as
  `enum`, describes as Invalid. The script runs in a fresh `vm` context holding
  only `workflow`, `console`, a host-made `crypto` (`randomUUID`,
  `getRandomValues`), `URL`, `URLSearchParams`, `TextEncoder`, `TextDecoder`,
  `structuredClone`, `atob` and `btoa`, with WebAssembly and `Atomics.waitAsync`
  off. `Date.now()`, `new Date()` without arguments, `Math.random()`, `crypto`,
  `Temporal.Now` and `Intl.DateTimeFormat`'s `format` and `formatToParts`
  without a date throw outside a `w.step` callback, so replay sees the same
  values. A rejection the script leaves unhandled ends the worker, and the run
  pauses as `worker-failed`. The `vm` context keeps a
  script replayable; it is not the security boundary, the confinement above is.
- **Memory.** `--max-old-space-size=256` bounds each worker's heap. The active
  run setting counts runs, not memory, and a paused run counts although it has no
  worker (Queueing and limits). Each live activation and each describe is one
  process, and a run with an open host step has none. The worst case is the
  active-run limit's live activations plus one describe worker, because the
  definitions service runs describes one at a time, host-wide. The setting is
  therefore an upper bound on workers, not a memory budget: the limit is the
  most that can be live at once, and most runs hold fewer. A parent
  waiting on a child holds no worker, because its activation parks at idle, so a
  run tree has one live worker at a time. The replay benchmark
  records the worker's peak resident memory: a worker that replayed 1,000 steps
  of 64 KiB values peaked at about 94 MiB on macOS (arm64) and 139 MiB on hosted
  Linux (x64).
- **Framing.** Messages are JSON, cut into lines of at most 64 KiB (marker and
  newline included). Each line starts with `+` when more of the message follows
  or `=` on its last line, and no line splits a surrogate pair. A message is at
  most 1 MiB. A longer line, a line without a marker, or text that is not JSON
  breaks protocol. A worker message that would exceed 1 MiB becomes a script
  error (`value-too-large`).
- **Describe.** `load { mode: "describe" }` evaluates the file and answers
  `described { declaration }`: the `workflow({ … })` fields except `run`,
  canonicalized. Describe never calls `run`, and the worker exits after
  answering. A script error, or a file still running after `workflowScriptSeconds`
  (default 30, 1–600), makes it Invalid with its message.
- **Static call-site counts** are not part of the declaration. The definition
  service counts the `agent`, `command`, `ask`, `wait` and `start` call sites in the code
  runs of the raw source (the lexer of the secret rule, so a name inside a
  comment or string is not a call); the source digest already pins them, so replay
  compares only the described declaration. Review shows the counts.
- **One canonicalizer.** Review, load, the declaration comparison and replay all
  use `@octant/domain/scripted-workflow-canonical-json`. A call digests its
  serializable arguments only: a `w.step` digests `null`, never its callback.

### Activations

An activation's state is starting, loading, live or stopping. The host accepts
from the worker only the messages its state allows: `ready` while starting;
`described`, `log` and `script-error` while loading; and `call`, `args`,
`callback-result`, `idle`, `label`, `log`, `finished` and `script-error` while
live. Anything else, a protocol break or an exit pauses the run as
`worker-failed`. The worker counts every host message after `load` as an answer,
and so does the host, so an idle report names how many answers the worker read.

- **Execute.** After `ready`, the host sends `load { mode: "execute" }` with the
  revision's source, the run's input and its origin. For a saved action reference
  the host restores the text and folder from the reviewed entry before comparing
  digests. Replay never consults the current action. A `described` declaration
  whose digest differs from the revision's pauses the run as `diverged`
  (`declaration-changed`); otherwise the host answers `begin` and the script's
  `run` starts. Calls then follow Replay, below.
- **Time.** The worker must be ready within 10 seconds. Each stretch in which
  the script holds the turn (from a host answer until the worker's next `call`,
  `args`, `callback-result`, `finished` or `script-error`) may run
  `workflowScriptSeconds`. An idle report does not end a stretch. The host
  answers every call synchronously, so it keeps no keep-alive timer: a step
  callback may run as long as that setting allows.
- **Precedence.** A `finished` waits one microtask, so a `script-error` read
  with it decides instead. An exit while a `finished` waits is ignored. A worker
  message from an activation that has stopped journals nothing.
- **Stopping.** A park, a pause, an end or a failure stops the activation. The
  next one for the run starts only after the previous process has exited.
- **Labels.** `w.title`, `w.subject` and `w.tags` send `label`. A title is at
  most 512 bytes, a subject an `http` or `https` URL of at most 2 KiB, and tags
  at most 8 of 64 bytes. An invalid label fails the run as `invalid-arguments`.
  A label read while journaled steps are still ahead of the script is replay
  and journals nothing; past the journal, a valid label appends `labelled` with
  the fields that changed.
- **Log.** `console` lines go to the host as `log`, each kept at 1 KiB. The host
  keeps the last 200 lines per run, for the 128 runs that logged last, in memory
  and not in the journal, so a restart loses them. Labels and log lines are
  redacted before they are kept (see [Redaction](#redaction)).
- **Orphans.** Each activation and describe has its own process receipt, even
  when several run the same worker build. The host records it before sending
  the script. On macOS and Linux, before it attaches the engine or recovers
  runs, the next host stops surviving workers even when Workflows is off.
  The process port checks the recorded process identity before signalling,
  so a reused PID does not authorize a stop. A failed cleanup keeps the
  receipt for the next start and leaves Workflows unavailable on this host.

## Replay

An activation is one worker process for one run, with an activation id. The host
accepts messages only from the current activation's process (The worker, above).

The worker sends `call { seq, kind, form, name, argsDigest }`. `seq` must be the
next expected number. The host compares the call with the journaled step at that
`seq` and answers:

| Answer                          | When                                                                                                                                                                                                             |
| ------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `recorded { seq, result }`      | The step is settled. `result` is exactly what the script receives, built from the journal alone.                                                                                                                 |
| `run-callback { seq, attempt }` | An unsettled `step` of the current attempt.                                                                                                                                                                      |
| `open { seq }`                  | An open step of another kind, which the worker awaits.                                                                                                                                                           |
| `new { seq }`                   | Past the end of the journal. The worker then sends `args { seq, args }`; the host recomputes the digest, journals the step and answers `run-callback { attempt: 1 }` for a `step`, or `open` for any other kind. |
| `diverged`                      | The run is paused as `diverged`.                                                                                                                                                                                 |

A replayed call always matches the latest attempt of its `seq`. A call out of
order is a protocol break (`worker-failed`).

- **Divergence kinds.** `step-changed` (kind or name), `form-changed` (`call` or
  `try`), `args-changed` (any difference in the arguments, a thread ref
  included), `finished-early` (the worker finished before every journaled step was
  replayed) and `declaration-changed` (a described declaration that differs from
  the revision's).
- **New calls.** A new call is checked before its step is journaled: a valid step
  name that no other step of the run uses, and the run under its step limit.
  Otherwise the run fails as `invalid-arguments`, or pauses as `limit`.
- **One outcome per condition.** A call while another is pending fails the run as
  `parallel-step`. A `finished` while a host call this activation made is still
  open fails it as `unsettled-step`. Every fatal outcome, and a script error, is
  journaled first as `cancel-requested { run-failed, failure }`; the Cancel steps
  then drain the open step and its turns, and the run ends Failed.
- **Idle.** When the script still runs and its microtasks have drained, the worker
  sends `idle { openSeq?, callback?, answered }`. The host ignores an idle older
  than its own latest answer, so it never overtakes a reply in transit. An open
  host call parks the activation, since the step goes on without a worker. A
  pending callback with no host call open, or nothing open, can never settle: the
  run fails as `stalled`.
- **Thread refs.** The script receives a ref for an agent step's thread. A ref is
  issued when the run's step of that `seq` is an agent step whose named attempt
  settled `done`, read from the committed step result and never from the link, so
  it stays issued after the link is erased. In a new call, a ref this run never
  issued fails the run as `foreign-ref`. In a replayed call, any difference in the
  arguments, a ref included, is `args-changed`.
- **Cost.** Each activation replays the journaled prefix, so total work grows with
  the number of activations times the prefix length. The benchmark
  (`scriptedWorkflowReplay.benchmark.test.ts`) replays a run with an activation
  after every step: the last activation of a 1,000-step run took 595 ms on
  macOS and 1,437 ms on hosted Linux, within the 2-second bound on both, so the
  step limit's maximum is 1,000. CI records this benchmark on relevant pull
  requests, weekly and on demand. Its reports last seven days. The required
  native worker tests still run separately on Linux and macOS.

## Queueing and limits

- Root admission is serialized host-wide, in the order runs started. A root run
  waits as Queued while its Workflow is at its concurrency or the host is at its
  active-run limit. A run that is cancelling is woken instead of waiting.
- **What holds a slot.** A root run is active from its `run-admitted` until it
  ends. A run that is paused, Revoked or Suspended and has not ended is still
  active: it holds its slot, and its Workflow's concurrency slot, with no worker,
  until it ends or is cancelled. Cancel is how a person frees the slot of a run
  that will not be continued.
- Child runs take no slot and no queue position: a child is admitted in its
  claim's transaction, so a parent never waits for a slot its own child needs.
  `w.start` refuses a Workflow already in its chain of ancestors as `cycle`, and a
  chain deeper than 16 as `depth`. See [Child runs](#child-runs).
- The agent-turn count covers the whole run tree. Agent claims read and reserve
  it, and child claims do not. Unsent claims and turns refused before their
  provider request give a turn back (Turn count, above).
- The limits (active runs, steps per run, agent turns per run, and the highest
  value each of the step and agent-turn settings may take) come from the
  injected policy. At the maximum of the limit the pause names (steps, or agent
  turns for a pause on an agent claim), a `limit` pause offers Cancel only.
- **Definition ids** are random, minted at a definition's first Enable and kept
  by later ones; the projection finds a definition again by its Project and name.
  After an erasure removed a definition, the next Enable mints a new id, a new
  identity generation: the old id is not in the projection, so a start or command
  still bound to it is refused as not enabled and never runs under the new one.
  A run's approval is its own revision's snapshot, or the one its latest
  reauthorization recorded, never the current revision's.
- **Agent start keys.** An agent's start with a key it already used and a
  different input is refused as `key-reused`.

## Settings

Workflows are off by default. The switch and the limits are fields of the shell
settings (`workflowsEnabled` and the four limits below, constants in
`octantLimits.ts`); a store from before they existed decodes to off and the
defaults, and the store's version advances so an older build refuses it. The
engine reads them when it decides, never from a copy.

- **Off** means no workflow file is described, validated or enabled, and no
  worker starts and no run is admitted. Review still reads the file and shows a
  declaration only if this process described that file's digest in the same Project before. Disable,
  Cancel and the commands that answer a pause journal while off (see Pauses,
  buttons and commands), reads answer, and an agent step's deadline still
  interrupts its turn. Nothing else new starts.

| Setting                         | Default | Range    | When reached                                                                               |
| ------------------------------- | ------- | -------- | ------------------------------------------------------------------------------------------ |
| `workflowRunsActiveLimit`       | 8       | 1-64     | A new root run queues until a slot frees.                                                  |
| `workflowStepsPerRunLimit`      | 200     | 10-1,000 | The run pauses as `limit`; Continue after raising the setting, Cancel only at the maximum. |
| `workflowAgentTurnsPerRunLimit` | 25      | 1-1,000  | The run pauses as `limit`; the count covers the whole run tree.                            |
| `workflowScriptSeconds`         | 30      | 1-600    | The worker stops: Invalid while describing, `worker-failed` in a run.                      |

- **Where it shows.** Settings › Experimental › Workflows holds the switch.
  A link to its former place on This computer opens it here. On Windows
  the switch is disabled and says workflows are unsupported. While enabled,
  Settings › Limits shows all four limits under Workflows. The runs-at-once
  row shares the steps row's search words because the page is capped at
  thirty searchable settings. Turning Workflows off hides these rows and
  their search results while keeping the saved limits. A link to a hidden
  limit opens the Workflows switch.

### Production wiring

`createScriptedWorkflowEngine` builds the engine once per host, from the host's
own Project store, provider registry and catalog, device records, Work and the
settings, when no engine was supplied to the server (a test supplies one). It
builds the event store over the host's journal and projection, the real policy
and live-fact reader, the Work and Code launch ports and receivers, the activations over the
real worker launcher, the run driver, one definitions service (so describes are
serialized host-wide) and the workflow service the routes call. Building starts
no worker and journals nothing.

- **The switch only suspends.** The policy reads `workflowsEnabled` (and the
  platform) at each use. While it is false no run is admitted or activated and
  no file is described; the commands in Off, above, still journal. The host
  follows `shell.settings-replaced` commits: when the switch's answer changes,
  one recovery of every run runs, in order with the last change. Off stops the
  worker of each run it now suspends, and On admits the queued runs and recovers
  every run from the recovery table. A higher `workflowRunsActiveLimit` with the
  switch on admits the queued runs that now fit, since no run starting or ending
  would look at them; a lower one stops nothing and only holds back the next
  admission.
- **The policy** is the real one over the live-fact reader and, for the
  predecessor rule, Work's own turns or Code's operations by the stopped claim's
  mode. Its `ingestion` condition reads whether this run's receipt is on the
  claim's thread.
- **Code.** When the host runs Code, the launch port sends a Code Project's
  claims to the Code adapter over the host's Code receiver, and every commit on
  an operation a run owns wakes that run.
- **Outside content.** The engine builds one reader and recorder over the
  host's own outside-content store and the thread journal. The driver reads
  step threads' marks through it, and both the Work and Code ports record a
  marked run's receipts through it (see [Outside content](#outside-content)).
- **Timers.** The driver keeps none. It reports where each recovery left a run
  and the host arms one timer per run at the `wakeAt` it asked for (a sleep, a
  deadline, a scheduled continue or a retry), at least 250 ms away, cleared at
  host stop. A timer fires `recover` for that run, also while off, which is how
  an agent deadline still interrupts a turn then.
- **The worker.** The entry is `scriptedWorkflowWorker.mjs`, beside the server
  bundle in `dist`. A packaged server runs the worker on its own runtime; a
  development server on Bun takes the pinned Electron binary, and with no
  runtime, or no built worker, a describe and every launch are refused as
  `runtime-unavailable`. On Windows describe, validate and Enable answer
  `unsupported-platform` and no worker starts. The scratch folder keeps clear of
  every Project root, the home folder and Octant's data.
- **Host stop.** Stop closes the run driver, clears the timers, and stops every
  activation's worker; no later launch is accepted, so a recovery under way at
  the stop starts nothing. A describe is not a run, so stop reaches it
  separately: a describe under way stops its worker and answers
  `runtime-unavailable`, and a describe still queued behind it starts none.
- **A failure to build.** A throw while building the engine is logged once and
  leaves Workflows unavailable: the routes answer `workflows-unavailable`, no
  purge step runs, and host start-up goes on. A recovery that fails is logged and
  retried at the next switch change or host start.

None protects a hard line: each is a setting the person can lift, and each top
stays finite so a mistyped number cannot mean "without end". The step limit's top
is the replay benchmark's recorded maximum (1,000, see Replay): the largest step
count whose last activation replays within the 2-second bound on both measured
hosts.

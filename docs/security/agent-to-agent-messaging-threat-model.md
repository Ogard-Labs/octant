# Agent-to-agent messaging threat model

**Status:** Approved by the maintainer on 2026-10-12

**Date:** 2026-08-28

**Threat model id:** `agent-to-agent-messaging-v1`

**Scope:** Structured messages between AgentRuns and real threads on one Octant
host, beyond bounded `#thread` mention excerpts and beyond Chat-only
`octant_ask_thread`

**Effective rule:** [`../architecture.md`](../architecture.md) (the paragraph on
agent-to-agent messaging under Modes) states what the host enforces. It is
narrower than this model's scope, and where they differ the architecture
governs; [Residual risk](#residual-risk) lists the difference.

## Overview

Cross-thread and cross-run messaging lets one agent petition another with a
bounded, structured body. The host alone admits, clamps, journals, and
delivers. The high-value assets are each thread's mode and Project authority,
AgentRun ceilings, approval state, the append-only journal, and the guarantee
that foreign text cannot become instructions or widen policy.

A design that treats peer agents as mutually trusted peers fails the product:
prompt injection in one run must not mint shell, Full access, or credential
power in another.

## Actors and trust boundaries

### Actors

- **Host user:** the only actor who can widen authority or approve irreversible
  classes.
- **Sending agent:** controls petition text and target ids within its live
  grant. Untrusted with authority.
- **Receiving agent / thread:** processes delivered bodies as data under its
  own policy. Untrusted with the sender's secrets and workspace.
- **Child AgentRun:** equal-or-narrower than its parent. May send or
  receive only inside that clamp.
- **Remote client:** may observe journaled status the principal can Open; cannot
  mint local receipts or exceed host policy.
- **Network and providers:** may delay, reorder, or inject model text; they
  never authorize delivery.

### Trust boundaries

1. Sender petition to server admission (mode, Project, Open, live grant).
2. Server clamp to recipient mode, Project, thread, and AgentRun ceiling.
3. Delivered body to recipient context assembly (data framing + taint).
4. Journal event to projections and remote replay.
5. One host to another host: only between computers linked directly, within
   the permissions each has approved. Its threats and controls are in
   [Linked computers: threat model](../design/hub-and-spokes.md#threat-model) and
   [messaging between computers](../design/hub-and-spokes.md#messaging-between-computers).

### Assumptions

- Untrusted-content rules and thread-lifetime taint remain in force.
- Hierarchy, depth, and concurrency ceilings remain in force.
- Chat coordination stays a separate, mention-gated path. Broader
  messaging (this design) may target Chat, Work, Code, and AgentRuns under
  Open-scope intersection; it does not widen `octant_ask_thread` beyond
  Chat.
- Full compromise of the host user is outside containment; messaging must not
  amplify that compromise across Projects or hosts.

## Threats and mitigations

| ID  | Threat                                                              | Mitigation                                                                                                           |
| --- | ------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------- |
| T1  | Sender widens recipient authority via message metadata or tool args | Server intersects live sender grant with recipient ceiling; widening refuses `policy` / `unauthorized`               |
| T2  | Message body used as instructions on the recipient                  | Data framing in context assembly; `thread.external-content-ingested@1`; irreversible classes need fresh confirmation |
| T3  | Depth or fan-out loop (A→B→A… or broadcast storms)                  | Hard depth, fan-out, and in-flight caps; refuse `depth-exceeded`; no broadcast groups                                |
| T4  | Messaging skips sandbox, approvals, or Plan access read-only        | Ordinary tool-call policy on both sides; message delivery is not an approval or elevation                            |
| T5  | Journal carries secrets or raw bodies                               | Opaque body references and size class only; redaction and payload byte caps                                          |
| T6  | Unauthorized target (foreign Project, purged thread, closed run)    | Same-Project check + lifecycle gate; every unreachable id refuses `unauthorized` in one sentence, leaking no title   |
| T7  | Provider-native side channel bypasses Octant events                 | No peer pipe; only host-delivered messages count; native subagent chat is not this channel                           |
| T8  | Replay or duplicate delivery double-applies side effects            | Idempotent event application; only a message still `sent` is carried, and its body is deleted once delivered         |
| T11 | Grant revoked or recipient closed between send and deliver          | Recheck live sender grant and recipient lifecycle before `agent.message-delivered@1`; refuse rather than deliver     |
| T9  | Remote client forges a send                                         | Authenticated principal + host-side admission; remote cannot mint workspace or authority receipts                    |
| T10 | Swarm UI invents team authority above parents                       | Hierarchy remains the product; no rooms, roles, or shared wallets                                                    |

## Event shape

Aggregate type: `agent-message`. Event names:

- `agent.message-sent@1`
- `agent.message-delivered@1`
- `agent.message-refused@1`
- `agent.message-acknowledged@1`

Payload fields (illustrative): `messageId`, `correlationId`, `senderThreadId`,
optional `senderRunId`, `recipientThreadId`, optional `recipientRunId`,
`bodyReference` (opaque), `byteLength`, `refuseReason`, `occurredAt`. No
absolute paths, raw body text, credentials, or provider payloads.

## Sibling-thread reads

The read operations of `octant_threads`, the tool whose `send` carries
messaging, are its read-only companion: on person-started and coordinator
turns, a Work or Code turn may list and wait on open Work and Code threads
across Projects its window can reach on the same host (and across directly
linked computers with an explicit `readThreads` grant), and may read transcripts from
another Project on the same host when the person enabled **"Agents in other
Projects may read threads here"** (off by default) or from another linked computer
when granted `status-and-text`. Routines, message wakes, delegated work, and
outside agents stay restricted to same-Project, same-mode threads. The
effective rule is in [`../architecture.md`](../architecture.md) and
[`../design/hub-and-spokes.md`](../design/hub-and-spokes.md); this section
records how its read path meets the threats above.

- **Navigator as a reader (maintainer decision, 2026-11-30).** Navigator's
  conversation, a Chat thread in no Project, is offered `list`, `read`, and
  `wait` on a person's turn and reads transcripts in every Project its window
  reaches without the per-Project switch. What it reads could carry
  instructions planted in a thread (T2), so the controls below apply to it
  unchanged: the mark comes before the answer and clears only by a person, the
  answer is framed as data, the provider rule still decides which Projects its
  model may receive, the read is journaled on its own record, and Strict caps
  its reads and waits. It writes to no thread by itself: its `octant_navigator`
  tool only asks, and the person reads the thread and the exact message on a
  card before a confirm sends it as their own, so a planted instruction has
  no thread to relay into on Navigator's word (T4). The card says when
  Navigator has read outside content.
- **Taint before return (T2).** Every local or remote `list` or `read` answer
  reaches the provider only after the host has journaled
  `thread.external-content-ingested@1` on the reader, under the source label
  `sibling-thread`, for that call. A call the host cannot mark returns
  `unavailable` and nothing else. The answer sits inside the shared
  external-data frame. `wait` returns a closed set of states and does not mark.
- **Provider-rule isolation.** Before any status row or transcript leaves a
  same-host Project, that Project's provider rule must admit the reading
  thread's provider and model. On cross-computer calls, the asked host drops
  every Project that carries a provider rule because it cannot verify the
  remote asking thread's model.
- **One-sentence refusal and key binding (T6).** Every reference outside the
  readable set (an unknown or malformed reference, ungranted Project or member,
  status-only grant on `read`, provider-ruled Project, swapped member key, the
  caller, a child run, a Chat thread, or a completed, archived, or deleted
  thread) refuses `unauthorized` in one sentence. Per-member `readThreads`
  grants bind to the member's identity key fingerprint and drop on key swap,
  and asked hosts enforce a per-member rate limit and journal
  `hub-and-spokes.threads-read@1` without transcript text or titles. The set
  is re-decided at every call, again after `read` reads its transcript, and on
  every look of a `wait`, so a thread that closes or moves meanwhile refuses
  too.
- **Per-turn bounds (T3).** A turn may make 8 `read` and 4 `wait` calls, and
  each `wait` blocks at most 120 seconds. Refused calls count toward the
  bound, so probing references costs what reading does.
- **No effect on the target (T4).** The only appends are the reader's own mark
  and its `thread.sibling-observed@1` record on the `sibling-thread-observation`
  stream, which names reader, target, action, and bytes returned, never text
  (T5). The tool is therefore offered in Plan.

## Cross-host thread finish waits

A person on host A may arm a one-shot `thread-finished` follow-up or routine
wait watching a thread on another linked computer B (`targetMemberId`).
Cross-host finish waits reuse `PeerGrant.readThreads` and the signed, pinned
`POST /api/computers/threads/state` route without adding a peer grant or any peer
route that starts work.

- **No peer start route and strict arming authority (T1, T9).** Only a local
  window or a device paired directly at Full access on the waiting host A can
  arm a wait; unproved devices, narrower paired devices, agent grants,
  routines, and peer requests are refused. B decides only its thread's state; A
  alone decides whether to start work.
- **Lying or compromised watched member containment (T1, T2).** Even if B lies
  and reports a completed turn early, A starts only the person's own
  pre-authorized prompt at most once at the routine ceiling (`ask-first`, never
  unattended Full access), opening with a reference-only host sentence
  (`<threadId>@<projectId>@<memberId>`) that carries no remote title or reply
  text and therefore never taints or injects instructions into A's thread.
- **Fail-closed on revoked access or ambiguous state (T6, T11).** Revoking
  `readThreads`, removing the member or swapping its key, or deleting,
  archiving, or moving the watched thread produces `unauthorized`, which moves
  the wait to `unavailable` ("cannot be checked") and starts nothing. Ambiguous
  states (`working`, `waiting`, or missing/stale turn metadata) never fire; an
  offline watched member stays armed and retries on the 30-second-to-15-minute
  backoff schedule.
- **At-most-once firing across crashes and replay (T8).** Each finish wait
  captures a baseline completed turn at arming and claims occurrences under the
  deterministic key `(automation, revision, watchedThread, finishingTurnId)` in
  A's journal, so repeated polls, restarts, and mid-claim crashes never start a
  second run. Finishes noticed past A's lateness limit after A returns from
  offline hold as `missed` for the person's explicit decision.

## Acceptance sketch

| Criterion                        | Evidence                                                                               |
| -------------------------------- | -------------------------------------------------------------------------------------- |
| Authority clamp refuses widening | Domain red/green tests on sender vs recipient ceilings                                 |
| Delivery taints recipient        | Journal + taint projection after one delivered message                                 |
| Bodies framed as data            | Context assembly fixtures; instruction-shaped text not executed                        |
| Events decode and bound          | Contract tests for the four event names and oversize/path labels                       |
| Replay safe                      | Restart test rebuilds in-flight/refused projections without resurrecting purged bodies |
| Chat coordination path unchanged | Existing Chat coordination tests remain green                                          |

## Residual risk

- **Narrower than the scope above.** Only a Code turn is offered the tool, and
  a thread reaches only another active thread of its own Project, or, as a
  coordinator and its worker, one the scope a person recorded joins it to. The
  host reads that scope again at delivery. AgentRuns,
  Chat threads, and Work threads neither send nor receive, so the
  cross-mode and run-to-run parts of this model describe no shipped path.
- **The frame is shared.** A delivered body sits inside the external-data
  frame every other external source uses. This channel adds no escaping of its
  own, so its data boundary is exactly as strong as that framing function.
- **A message may wait indefinitely.** Delivery happens only when the
  recipient's next turn starts. Messaging starts one only on a recipient whose
  person turned on Wake when a message arrives (designed, not built), within
  the bounds the architecture states; that wake spends the recipient's
  provider usage but is `agent`-initiated, so approvals still wait for a
  person. The sender is told
  `sent` initially and can read its own bounded receipt metadata later. Queued
  messages have no recorded expiry policy; age alone is not an expired fact.
- **Delivery is at least once.** `agent.message-delivered@1` is appended only
  after a provider accepted the turn's prompt and context. A host that stops
  between the two offers the same message to the next turn. The taint record
  is idempotent; the body is read twice. A host stop never drops a message
  unread.
- **Recipient acknowledgement is a claim of receipt.** Only an explicit tool
  petition from the actual current recipient can journal acknowledgement of
  its delivered message, under current same-Project Code authority on both
  sides. The model cannot supply its caller identity. Delivery or terminal
  completion never auto-acknowledges, and a recipient's claim does not prove
  understanding or action. Unknown, foreign, undelivered, purged and revoked
  receipt targets refuse without disclosing another thread. The sender reads
  only its own metadata; bodies remain deleted after provider delivery.
- **Refusals reveal only the sender's own petition.** Admission refusals carry
  the endpoints the sender already named, with bounded retention. Receipt
  reads and the Agents center expose them only to that sender or a window
  that can open it. Legacy refusals with no endpoints remain unlisted.
- Model-to-model social engineering inside a single already-authorized thread
  remains a residual of ordinary tool use; within one Project, a message from
  a thread that ingested hostile content carries that content to its
  recipient, framed and tainting, and no further.

## Related

- [`security-architecture-threat-model.md`](security-architecture-threat-model.md)

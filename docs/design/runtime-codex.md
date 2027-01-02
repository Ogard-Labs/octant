# Codex runtime

This specification owns the Codex runtime adapter: native sandbox and approval
posture mapping, app-server protocol routes, Project configuration, skills and
plugin mentions, and review integration. Shared provider runtime rules live in
[Provider runtimes](provider-runtimes.md); capability reporting lives in
[Provider capabilities](provider-capabilities.md), and confinement lives in
[Provider process confinement](provider-confinement.md).

Under
[Providers run in their own sandbox](provider-confinement.md#sandbox-and-confinement-matrix)
(maintainer decision, 2026-11-15; built for Codex), a folder or checkout thread at
Guarded or Reviewed outside Strict runs Codex's native workspace-write sandbox
and escalation in place of Octant's profile. The shared rule for every
provider decides it (`providerHoldsLevelWithoutSandbox`, maintainer decision,
2026-11-21; `codexRunsNativeSandbox`): a thread that chose a sandbox policy,
or kept the sandbox at Full access, stays in Octant's profile, as Strict,
Plan and text threads do. The mapping per level is Ask first `untrusted`, Accept
edits `on-request` with Octant answering in-root file changes, Auto
`on-request` with Codex's reviewer, each with `workspace-write`; Full access
keeps `danger-full-access`. A file change is in-root only when Codex named its
files and every one is in the Project's folders. Accept edits runs `on-request` here (maintainer
decision, 2026-11-21): Codex decides when to ask, as in its own CLI, and
Codex's own sandbox refuses what leaves the Project's folders, raising its
escalation. Under Octant's profile (Strict, a chosen sandbox policy) Accept
edits stays `untrusted`, since under an external sandbox `on-request` would
run every command unasked (below).

- The app-server runs unwrapped, as Codex runs on its own; macOS refuses a
  Seatbelt profile inside another, so the native sandbox replaces Octant's.
  `thread/start` sends `sandbox: "workspace-write"` and every `turn/start`
  sends `sandboxPolicy: { type: "workspaceWrite", writableRoots, networkAccess }`
  with the Project's folders as the writable roots. `networkAccess` is true
  unless the launch took the egress proxy (Network limits on), which then
  carries the runtime's own traffic while a command reaches no network
  unless it is approved to leave the sandbox. The approval policies are those
  above: Auto `on-request` with Codex's reviewer, so a command runs unasked
  inside Codex's sandbox as in Codex's own Auto; Accept edits `on-request`
  with the person as reviewer, so Codex asks when it would on its own; Ask
  first `untrusted`.
- Codex's ask to run one command outside its sandbox arrives as an ordinary
  command approval and reaches the person, or Reviewed's reviewer, as an
  Octant approval. Denied or unanswered stays refused. An approval the
  person keeps for the session is answered `acceptForSession`, so Codex stops
  asking for a matching command as it does on its own (maintainer decision,
  2026-11-25; built). A one-call answer, a reviewer's answer and an ask that
  reaches outside the Project's folders are answered `accept` and nothing is
  remembered. Under Strict every approval is answered `accept`.
- Codex's ask for wider access (`item/permissions/requestApproval`) is the
  exception: an allow is answered with exactly what it asked for and
  `scope: "turn"`, so Codex holds it until the turn ends, whatever the
  person's setting. The card says so, on a thread and for a helper, and names
  the network and each folder it would read or change, or says that Codex did
  not say. In folder threads, where no path is shown, it gives each folder's own name. It
  says "outside the Project's folders" only when the folder Codex works in, or
  one it names, lies outside them. It offers no longer answer (2026-12-29).
- Codex's request for a file change names no file. Octant reads them, both ends
  of a move, from the change's own item, which Codex sends first, also for a
  change one of its subagents makes. A change that names no file proves nothing
  about where it writes, so it is asked about at Accept edits too and never kept
  for the session. A file is where its path leads: links are followed, so another
  path to the Project's folder is inside it and a link out of it is not, also
  when the file it leads to is not there yet. Such a link is listed as the file
  it leads to. On a server Octant goes by the path alone. The card lists the
  files, those outside the Project's folders first, and says how many more there
  are where they don't all fit, or that Codex did not name them. Octant Shield
  reads the same list. A change that asks for a whole folder, or names more
  files than the request holds (64, or 7,000 characters), is the person's to
  answer, since no reviewer can judge a file it is not shown (2026-12-29).
- An approval that reaches outside the Project's folders is put to the
  person below Full access, for that one request (wider access: until the
  turn ends, as above) and never remembered
  (maintainer decision, 2026-11-25; built). At Full access Codex starts with
  its approval policy at `never`; an approval request it sends anyway is
  accepted and the turn continues. Under Strict the first is declined unseen
  and the second fails the turn, as before.
- A file change Codex reports outside the Project's folders is journaled as
  a step with no file-change record for the outside file, and the turn
  continues (maintainer decision, 2026-11-25; built). The step's summary
  names each outside path as Codex reported it (modified, created, deleted,
  or both ends of a move), up to eight entries of at most 256 characters
  each and 1,024 in all, then "and N more outside the Project." Under Strict it still
  fails the turn.
- The lease key carries Strict, so a Strict and a non-Strict session never
  share a process, and the launch takes the account's open environment: the
  host's less Octant's variables (its own keys stay for the first account,
  and `GH_TOKEN`, AWS keys, other model providers' keys and the person's
  other credentials cross as their shell has them; maintainer decisions,
  2026-11-25 and 2026-11-26). A Strict lease
  keeps the fixed list plus the names the person let through for Codex, and
  its key carries that list, so a changed list starts a new Strict process
  ([Architecture: Security and authority](../architecture.md#security-and-authority),
  the Environment rule). A Plan or text-thread
  lease outside Strict keeps Octant's read-only profile, with only other
  providers' sign-ins refused among the protected files.
- Octant's protected paths become Codex deny rules. Codex's built-in
  workspace-write policy has no deny field (`SandboxWorkspaceWrite` in codex-rs
  `config/src/types.rs` holds writable roots, network and temp exclusions
  only), so from 0.169.0, outside Windows, the sandbox runs as a named
  permissions profile instead (`codexNativePermissionProfile`): the thread's
  `config` defines `permissions.octant-workspace` and sets
  `default_permissions` to `"octant-workspace"` (codex-cli 0.172.0 reloads a
  thread's `config` overrides on their own during workspace routing at turn
  time and fails every turn with
  `failed to load workspace requirements: invalid input parameter` when
  `[permissions]` is defined without `default_permissions`) as `:workspace`
  with the
  Project's folders `write`, other providers' sign-ins `deny` (the Provider
  sign-ins group the person has not removed, as the host resolves it at its
  composition boundary and hands the driver as a plain list, less the
  account's own Codex home, which stays `write` inside Octant's provider
  folder), and the network
  `enabled` only without Octant's egress proxy. `thread/start` and
  `thread/resume` select it with `permissions` in place of `sandbox`, and each
  turn restates it by name in place of `sandboxPolicy`, which would replace
  it. Measured on codex-cli 0.169.0 (Linux): a thread started this way reports
  the profile as active, a denied file fails with `Permission denied` inside
  Codex's own sandbox while the Project stays writable, a denied folder with
  one account home re-allowed reads that home and refuses its sibling, and a
  denied path that does not exist is accepted without being created. An
  earlier release keeps the built-in workspace-write policy without deny rules.
  The runtime's own `ssh` uses the person's own setup, so such a launch gets
  no server folder.

Under Strict, in Plan and in text threads, every Codex app-server below Full access
runs under Octant's profile, and the
[confinement matrix](provider-confinement.md#sandbox-and-confinement-matrix) owns what that
profile allows and why. The wire mapping that follows from that profile:

Every turn restates its sandbox policy and writable roots after resume; the
process lease also includes the admitted policy scope. Required unsupported
Strict confinement refuses by name. Metadata is read independently and cannot
authorize a Strict launch.

- A process carries one lease: a thread's root, mode, and posture, or a catalog
  lease for account and model reads. The driver leases it when a connection's
  first `thread/start` or `thread/resume` names the posture, and refuses a
  different posture on the same connection as `unauthorized`.
- `thread/start` keeps `sandbox: "read-only"`, and every `turn/start` sends
  `sandboxPolicy: { type: "externalSandbox", networkAccess: "restricted" }`.
  macOS refuses Codex's own Seatbelt inside Octant's, so Codex is told the
  sandbox is outside it.
- Auto (approval-gated with `autoApprove`) runs as Codex's own Auto:
  `approvalPolicy: "on-request"` with `approvalsReviewer: "auto_review"`
  (maintainer decision, 2026-11-14). Codex's own Auto pairs that with its
  workspace-write sandbox; here the sandbox is Octant's profile, named
  external. Under an external sandbox `on-request` runs a command without
  asking unless Codex flags it as dangerous, and applies an in-root patch
  without asking (codex-rs `exec_policy.rs`
  `render_decision_for_unmatched_command_for_platform` and `safety.rs`
  `assess_patch_safety`, rust-v0.169.0); whatever still prompts goes to the
  reviewer. So a command runs unasked inside Octant's wall, as it runs
  unasked inside Codex's own sandbox in Codex's own Auto. When delegation is
  withdrawn (outside content, capability), the turn runs as Ask first.
- Under Strict a command that needs to leave Octant's wall still fails there.
  Codex cannot raise that ask under an external sandbox: `exec_policy.rs` prompts for a `require_escalated`
  command only under a restricted sandbox and allows it unasked under an
  external one, its sandbox bypass removes only Codex's own sandbox, which is
  not running, and `orchestrator.rs` never retries a denied command without
  the sandbox under `on-request` (rust-v0.169.0, unchanged on the main
  branch read 2026-11-15). Such a command fails at the wall; outside Strict
  Codex's own sandbox carries the ask instead (above).
- Under Octant's profile, Ask first (approval-gated without the reviewer)
  and Accept edits (auto-accept-edits) send `approvalPolicy: "untrusted"`,
  the strictest mode Codex has, matching the strictest mode elsewhere
  (outside Strict, in Codex's own sandbox, Accept edits sends `on-request`;
  above). Under an external sandbox
  `on-request` would run every command without asking; `untrusted` asks for
  each command Codex does not know to be read-only and for every patch. On an
  auto-accept-edits thread the driver answers each file-change request itself,
  so the person is asked for commands and not for patches; one that also
  carries `autoApprove` still reads as Accept edits, keeps `untrusted`, and
  hands its prompts to the reviewer. Plan and text threads keep `never`, so a write
  fails at the profile rather than at a prompt.
- Full access keeps `danger-full-access` and an unwrapped process.
- A Plan session runs in Codex's own Plan mode: every `turn/start` carries the
  experimental `collaborationMode` with `mode: "plan"` and settings naming the
  model, `reasoning_effort`, and `developer_instructions: null` (the
  connection opts into experimental fields at `initialize`; `null` asks for
  Codex's built-in Plan instructions, and the mode restates the model and
  effort because it takes precedence over both; read at `rust-v0.169.0`,
  present since `rust-v0.155.1`). Codex then plans as it does on its own: it proposes its
  plan in a `<proposed_plan>` block, reported as a plan item, and may ask
  through its blocking question form. The mode
  only instructs the model, so Plan's read-only profile and its declined
  approvals are unchanged (maintainer decision, 2026-11-14). Codex keeps a
  mode for the thread's later turns, so a session outside Plan that resumes a
  thread whose `thread/resume` reports `collaborationMode.mode: "plan"` sends
  `mode: "default"`; any other session sends no mode and runs as before.
- A plan item becomes the reply's own paragraph under a **Proposed plan**
  heading when it completes; its deltas are not shown, so the plan reads once.
  Codex itself exposes no upstream `ExitPlanMode` tool; to put a structured
  `ThreadPlan` before the person on the **Approve plan** / **Request changes**
  card, Codex (like any tool-capable provider with Plan access) can call Octant's
  Plan-only `octant_propose_plan` tool while Plan remains read-only.
- An `agentMessage` completed with `delivery: "async"` and a question set
  offers an optional reply above the composer. Codex exposes this tool to a
  root agent on supporting models unless disabled in its own configuration
  (`tools.experimental_request_user_input.enabled`, read at `rust-v0.167.1`).
  The original message stays in the transcript. No tool response is due,
  the turn keeps running and a later reply remains possible after completion.
  The host offers only complete sets within the inline question limits,
  with optional choices and a free answer. Questions about secrets stay out
  of this ordinary message path. An answer confers no tool permissions.
  The person submits all answers together through the authenticated message
  queue. A running turn can take them as steering when eligible, in text threads as
  in folder and checkout threads (maintainer decision, 2026-12-13). Otherwise they wait for
  a turn of their own. Dismiss
  sends nothing and leaves the turn running. A stale card cannot send a
  second answer or dismiss a newer ask. The shortcut belongs to the thread,
  mode and account and lasts until answered, dismissed, interrupted, the next
  turn or a host restart. No question text enters the queue journal.
- A connector's `mcpServer/elicitation/request` can ask for app access on the
  active root turn when native tool servers are enabled outside Strict and
  Plan. Octant accepts only a Codex app tool approval with an empty form.
  It shows the app, tool and request without copying raw tool arguments.
  Only the person may decline, allow once or select a longer grant the
  provider offered. A sibling cannot resolve the request. Full access never
  supplies an answer. Arbitrary forms and URL requests stay unsupported.
- `item/tool/requestUserInput` reaches the person as one questionnaire for
  the whole set ([Provider question sets](provider-runtimes.md#provider-question-sets)); Codex
  gets one reply mapping each question id to `{ answers: [...] }`. A set with
  a question that offers no choices is asked one question at a time, each
  with its choices, in order, and replied to once every question is
  answered. Codex adds a free answer to each question itself, so a typed
  answer passes through. A set with a question Codex marks
  `isSecret`, or that asks for a password, passphrase, API key, access token,
  or private key, is never shown: Codex is answered at once with a refusal
  telling the model Octant does not collect secrets in chat. Outside Strict
  such a set is shown to the person as Codex shows it, its answer kept out of
  the journal, logs and evidence, in a thread and in an
  Octant subagent of one (maintainer decisions, 2026-11-21; built): each
  secret question carries `secret` on its `user-input-request` and on the
  surface's question record, the question card takes the answer in a masked
  field with a reveal control, and the answer travels in the surface's own
  answer command as `secretAnswer` (at most 4,096 characters), so it reaches
  the Codex process in memory and the record holds only that a secret answer
  was given:
  - Checkout threads: `answer-provider-input` carries `secretAnswer` in place of a
    `response` put as evidence; the journaled `input-requested` is marked.
  - Text threads: `answer-chat-turn-question` carries `secretAnswer` in place of
    `answer`; the attempt's `pendingQuestion` is marked and its answered
    question keeps `secret: true` with no `answer`.
  - Folder threads: the request's `user-input` detail is marked, and
    `resolve-work-request` carries the resolution `{ kind: "user-input",
    secret: true }` with `secretAnswer` beside it, so neither the delivery
    intent nor the settled request holds the value.
  - A subagent: its question is asked on the parent thread's harness session
    marked `secret`, answered with `secretAnswer` on the session's
    `questions` route, and settles answered with no `answer`; the child's
    transcript notes the question with the answer left out. A child session
    carries no `strict` of its own, so the host starts it with
    `asksSecretQuestions` exactly when its parent thread resolves outside
    Strict (the parent Strict every child policy reads); the child keeps
    every other Strict protection, and a parent whose Strict cannot be read
    keeps the refusal.

  Only the person answers one: each surface refuses a `secretAnswer` from
  anyone but a window on this host or a device they paired, refuses one for a
  question not marked secret, and refuses an ordinary answer to a question
  that is; a Needs you or Inbox row for it finds the thread rather than
  answering. The other questions of the set are asked and recorded as usual.
  A Strict session, and a session whose surface did not say it keeps the
  answer out of its record, still refuses the set unseen. A Codex subagent's set
  (Codex offers the form to the root thread only) is answered empty. The
  capability is reported `supported`.

**Codex's own review** (maintainer decisions, 2026-11-16 and 2026-11-18;
built). Codex's built-in `/review` works in Octant as it does in Codex on its
own: in every folder and checkout thread, Plan and Strict included, Octant starts
Codex's review run (`review/start` on the app-server) on the thread's
checkout and never refuses it there. Its findings show in the thread as a
review result, not as edits or a plan. Text threads, which have no Project, do not
start one, and only a release without `review/start` reports it unsupported.
The probe lists `/review` among Codex's commands, and a turn whose prompt
opens with it starts the review instead of a turn; text after the name
becomes the review's instructions (`custom`), and none reviews the
uncommitted changes, as Codex's own default.

The review runs inline on an `ephemeral` thread of its own, started with
`approvalPolicy: "never"` and the session's config overrides, at the
session's level. Codex's review agent always runs with no approvals and the
sandbox of the thread it runs on (`AskForApproval::Never` in codex-rs
`core/src/tasks/review.rs`). Outside Octant's profile (a folder or checkout thread
outside Strict below Full access, or Full access without the sandbox) the
review thread starts `read-only`, Codex's own read-only sandbox. Inside it
(Strict, Plan, Full access that keeps the sandbox) Codex's own sandbox
cannot start, because macOS refuses a Seatbelt inside another, so the
review thread starts `danger-full-access`, which inside Octant's profile
means no sandbox of Codex's own, as every turn's external sandbox tells
Codex (codex-rs matches `danger-full-access` against an external sandbox as
the same mode, `collect_resume_override_mismatches`); Octant's profile holds
the level, read-only in Plan and the Project at the guarded levels, and the
review asks nothing, as Codex's own review asks nothing. Windows Strict at
Full access is the exception: there no Octant profile wraps the process, so
the review thread starts under the session's own Codex permissions profile,
the one admitted at session start with the protected files denied, and is
refused when no such profile was admitted
([Codex's own sandbox on Windows](windows-confinement.md#codexs-own-sandbox-on-windows)). Rationale for a
thread of its own over running inline on the session's thread, as Codex's
terminal client does: `thread/start` takes the level at once, whereas the
session's thread holds whatever its last turn stated; a Strict thread before
its first turn still holds the `read-only` it was started with, which names
Codex's own sandbox and would fail inside Octant's, and a thread resumed into
another level holds the previous one until its next turn.

Its `exitedReviewMode` item becomes the reply's own paragraph under a
**Codex review** heading, and the completed turn names the session's own
thread in its resume cursor, with no native anchor. The review takes only a
target, so what the turn carries reaches the session's own thread instead:
Octant's context, a folder thread's pending agent messages, a provider-switch handoff and
the images the person attached are appended there with `thread/inject_items`
(raw Responses messages that start no turn, codex-rs
`ThreadInjectItemsParams`, rust-v0.169.0) before the review starts, Octant's
rules as a developer message, the rest as a user message, and the images as
`input_image` items of one more user message. A release without
`thread/inject_items` still reviews: the reply opens with a note that the
message's context and attachments did not go with the review, and the driver
holds them, by the session's thread, and sends them with that thread's next
turn (held in memory, so a server restart in between loses them). That
turn's own context and attachments always go; held ones fill the room the
block and attachment limits leave and the rest stays held for the turn after.
A held standing block is left out once a later turn restates Octant's context
or carries a newer version of it, so a block withdrawn meanwhile does not
return; waiting messages always go. When the
review reports its findings, the request and the findings are appended to
the session's thread as the user and assistant messages Codex records after
an inline review (`exit_review_mode` in `core/src/tasks/review.rs`) before
the turn reports completed, so a follow-up such as "fix those findings" sees
them; where they cannot be appended the turn still completes, after a note
that a follow-up turn will not see them.

**Codex's own Project configuration** (maintainer decisions, 2026-11-16 and
2026-11-18; built). Adding a Project, or an extra folder, in Octant is the
person's trust decision for every agent on its threads, so outside Plan
every Codex folder and checkout thread's `thread/start` and `thread/resume` config
records the Project folder and each extra folder as
`projects.<folder>.trust_level = "trusted"` (`codexProjectTrustConfig`),
which Codex reads before it loads Project layers (`project_trust_context`).
Codex then reads the Project's `AGENTS.md` and loads its own Project
configuration as it does on its own (the project-local configuration
codex-rs's loader reads for a project Codex trusts, less the keys codex-rs
refuses from a Project, `PROJECT_LOCAL_CONFIG_DENYLIST` in
`config/src/loader/mod.rs`, rust-v0.162.1), and Octant reports `projectCode`
supported. Measured on codex-cli 0.169.0: a `read-only` thread loaded the
Project's `model` with the override and not without it, and nothing was
written to the account's `config.toml`.

This resolves the earlier gap: without a decision, Codex's app-server trusts
a Project folder by itself, and records it in the account's Codex
`config.toml`, when a thread starts with a sandbox that can write the folder
(`workspace-write` or `danger-full-access`; measured on 0.169.0,
`thread_processor.rs` `thread_start`). With the trust stated per thread it
never needs to, and Octant never marks a folder `untrusted`, because Codex
then also skips the Project's `AGENTS.md` (`load_project_instructions`).
Plan records no trust: its thread starts `read-only`, so Codex trusts no
folder by itself, still reads `AGENTS.md` of a folder with no decision, and
loads no Project configuration, as Plan loads no Project code. Under Strict
the trust is recorded the same way, so a Strict thread whose Project root
holds `.codex/config.toml` is refused before its thread starts until the
person allows the Project's code (`codexStrictProjectConfigRefusal`, category
`incompatible`, naming **Allow Project code**); the trust cannot leave the
file out without marking the folder untrusted. A folder the person trusted
in their own Codex CLI keeps that record, so in Plan such a folder's
configuration loads, inside Plan's read-only profile.

**Codex sessions started outside Octant** (maintainer request, 2026-11-18;
built). An empty folder or checkout thread can continue one of the person's own
Codex sessions in its folder, under the same rules as a Claude Code session
([Sessions started outside Octant](runtime-claude.md#sessions-started-outside-octant)): only
the person adopts, the host journals it and marks the thread as carrying
outside content, and a claim the thread cannot record is given back.
Octant's Codex runs on the account's own Codex home, so the person's sessions
and Octant's share Codex's thread store. First run's optional
[Bring in past sessions](start-screen.md#first-run-bring-in-past-sessions) step
lists and imports Codex sessions per Codex account the same way, each on the
account whose home holds it. The driver's `nativeSessions`
(`codexNativeSessions.ts`) lists them with `thread/list` on a catalog
app-server, filtered to the thread's folder (`cwd`), newest first by
`updated_at`, at most 50, from the `cli`, `vscode`, `exec` and `appServer`
sources; a listing loads no thread. It leaves out a subagent's or ephemeral
thread, every thread an Octant thread holds, and every thread whose
`originator` is `Octant`, the client name Octant's connections send at
`initialize`, which Codex records on each thread it creates (from codex-cli
0.154.0; such a thread was started by another Octant host on the same Codex
home). Each carries its name, else the first line of its first
request, and its branch, for the picker only. Adopting reads the thread with
`thread/read`, which does not load it either (measured with codex-cli
0.170.0), refuses one whose folder is not the thread's, and resumes the
person's own thread: nothing is copied, so the history is the one their
Codex shows, and the thread's next turn resumes it with `thread/resume`
through the ordinary checks, which refuse a thread whose folder is not the
Project's. Which threads an Octant thread holds is the host's own journal,
read through the provider SDK's `ProviderSessionOwnership` port for every
Codex account (accounts may share one Codex home): every thread an Octant
thread starts, takes up or forks is journaled with its resume cursor. A held
thread is neither offered again nor adopted by a second Octant thread.
Between the driver's claim and the host's record the claim is held in the
driver, the check and the claim are one step, so two adoptions of one session
take turns, and `release` gives the claim back only while it names the
adoption's own session. Codex fixes a thread's app tools when it
starts it and a resume cannot add any, so an adopted thread runs with Codex's
own tools and none of Octant's: its cursor is marked `adopted`, a turn that
offers Octant's tools resumes it rather than asking for a text handoff, and
no rule about an Octant tool reaches its model. A session still open in the
person's own Codex keeps its writer there, and the resume reports that
another Codex process is using the thread until it closes.

**Codex fork and rewind** (maintainer request, 2026-11-18; built for fork and
rewind, maintainer decision 2026-11-19). A checkout fork or rewind continues a copy
of Codex's own thread rather than a text handoff where it can, as Claude Code's
does ([Fork and rewind](runtime-claude.md#fork-and-rewind)). Each completed turn journals its
Codex turn id as its native anchor, and the driver's `forkSession` calls
`thread/fork` with `lastTurnId` set to it, `cwd` set to the Project's folder
and `excludeTurns`. The copy keeps the source's app tools (measured with
codex-cli 0.170.0), so its cursor carries the source's tool record and
`adopted` mark. Codex leaves the copy loaded in the app-server that made it,
and another app-server's resume refuses a loaded thread, so the copy is made on
a short-lived catalog process of its own that closes as soon as the copy
exists; the fork's first turn or the rewound thread's next turn then resumes it
on its own lease, leaving the source thread untouched, and the journal holds
the copy from then on. Each copy has a process of its own, so two concurrent
copies never leave one loaded while the other is made. Codex reports
`sessionRollback` supported from `0.143.0` (the first release whose
`thread/fork` cuts at `lastTurnId`) and `unsupported` on older releases; the
rewind preview promises a native copy only when Codex is `0.143.0` or later,
the folder and mode match the kept turn's session binding, and the last kept
turn journaled its Codex turn anchor. A fork onto its own worktree, a different
folder or mode, a turn with no anchor, a Codex release older than `0.143.0`, or
a failed copy goes back cleanly with the text handoff. Files come back only
through Octant's checkpoints.

**Codex images and long lines** (built). An attached image goes to Codex as a
`data:` address inside `turn/start`, and Codex repeats the whole input back in
the user message's `item/started` and `item/completed`, then again in the
stored turns of every `thread/resume` answer (measured with codex-cli 0.172.0:
a 1.5 MB screenshot came back as 2 MB lines in all three). The transport's
line bound stays 1 MiB for what Codex sends of its own, and a line may run as
long as the largest message Octant sent that process on top of it, so an echo
of the person's own attachments is never read as a broken stream; one flat
bound ended the process, and with it every thread on it, on any image past
about 780 KB. Every `thread/resume` asks for `excludeTurns` from `0.143.0`
(measured there and on 0.172.0), because Octant reads none of the stored
turns and a thread whose history held such an image could not be resumed
again. An older release is not asked, and resumes as before.

**Installed plugin discovery.** Codex returns the entire installed plugin
catalog in one response. With codex-cli 0.179.0 a 1.56 MiB catalog closed the
connection during discovery, leaving text threads unable to offer linked helpers.
While a `plugin/installed` request is pending, Octant can buffer up to 4 MiB
for its reply. Only a successful response matching that request ID gets the
extra room. Other replies, errors and notifications retain the normal limit.

**Codex background compaction** (built). With the person's Background
compaction switch on, a thread on codex-cli 0.177.4 or later carries
`features.async_compaction = true` and `suppress_unstable_features_warning =
true` in its config on `thread/start` and every `thread/resume`, beside
`model_auto_compact_token_limit`; off, or on an older release, neither is sent
and Codex compacts as before (`backgroundCompaction` reads `unavailable`
there). Both keys were read from the 0.177.4 binary and its `features list`.
Its source (`core/src/session/async_compaction.rs`, rust-v0.177.4) prepares a
summary only where the backend offers remote compaction v2, so on any other
backend the flag changes nothing. A thread Codex still holds idle, with no
other client subscribed, is shut down and loaded again with the config a
resume restates (`thread_processor.rs`); one still subscribed keeps the flag
it was loaded with until it is next loaded. The same Codex thread carries on
either way.

**Codex skills in `/` and `$`, and plugins in `@`** (maintainer requests, 2026-11-18, 2026-11-19 and unified skills update; built).
Codex's own skills appear under **Skills** in `/` and `$` beside Octant's
skills, labelled as Codex's, while Codex's installed plugins remain in `@`
after Octant's connectors and servers, labelled as Codex's. The probe reads the
account's skills with `skills/list` (no folder: the `user`, `system` and
`admin` scopes; a Project's skills are not the account's) and its installed,
enabled plugins with `plugin/installed` (codex-cli 0.135.0 and later), into the
observation's `mentions`; a release that lists neither offers none, and a failed
read never fails the probe. In a local folder or checkout thread (or draft), opening
`/`, `$`, or `@` also queries `skills/list` for the thread's own folder (`cwd`
/ checkout / working directory, bypassing Codex's cache) **only when the
thread's launch actually loads Project skills** (`nativeSetup.skills === true`).
Project skills are marked `scope: "project"` and labelled **Project** beside the
account's skills (winning deduplication if a Project skill shares a name with an
account skill); when Project skills are off (`nativeSetup.skills !== true`), or
for a text thread or server Project with no local folder, no Project skills are
listed and no disabled or greyed rows appear. Choosing one writes Codex's own
reference into the draft: `$name` for a skill, `@name` for a plugin. At send the driver reads the
prompt's `$name` and `@name` references and resolves each against Codex's
own listing for the thread's folder, never a path the client sent: a skill
becomes a `skill` input item with the `SKILL.md` path `skills/list`
reported, a plugin a `mention` item naming `plugin://<name>@<marketplace>`,
beside the text, which keeps the reference. A Project skill Octant switched
off for the thread, a disabled skill or plugin, plugins on a thread whose
plugins are off (text threads), and a name two skills or two plugins share are never
sent as items; a listing that fails sends none, and Codex still reads a
`$name` in the text by itself. At most 16 items go with one turn.

**Codex's own retries** (maintainer decision, 2026-12-07). Not built yet:
Codex shows no retry line while it retries a model request. Its app-server
(codex-cli 0.174.0) announces a retry only as an `error` notification with
`willRetry: true` beside a `TurnError` (`message`, an error category, at most
an HTTP status). It carries no attempt number, limit or wait, the retry line
shows all three, and the message text is never read for them
([Claude Code](runtime-claude.md) reads them from its runtime's fields). The
notification is not in the list the adapter reads, so it is dropped and the
turn goes on.

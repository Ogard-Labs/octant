# Project and person memory

[Architecture](../architecture.md#modes-chat-work-and-code) states the system boundary.

## Provider-owned memory

Provider-owned memory is on by default, as in the provider's own app, and the
person turns it off per key provider account
(maintainer decision, 2026-11-14: Octant adds capabilities and never takes a
provider's core features away; it replaces the earlier off-by-default rule of
2026-11-12). A provider's global memory
follows its own rules into every Project, outside Octant's controls, which
the setting says: with the setting off Codex runs
with `features.memories` off, which also keeps its memory folder out of its
sandbox's readable roots, and Claude runs with its auto-memory guard and no
setting sources. Octant keeps
two memories of its own instead: Project memory, scoped to one Project, and
person memory below.

The setting is **Use <provider>'s own memory** in Settings › Providers & Models, beside
Run as itself (built for Claude Code and Codex). It is `ownMemory` on the
provider account: absent is on, `false` is the person's off, and a `true`
an older record carries reads as on. It is changed only by `set-provider-own-memory` from a local
window or a device the host's own person paired (maintainer decision,
2026-11-12) and journaled as
`provider.instance-own-memory-changed@1`. Run as itself, a trusted Project,
and Full access never turn it back on once the person turned it off. Before
this default, turning the setting off left no stored value, so on upgrade
memory reads as on for every Claude Code and Codex account, including an
account the person had turned off; the person turns it off again if they
want (maintainer decision, 2026-11-14). Each driver reads it when it launches a
process: a Claude Code launch goes without `CLAUDE_CODE_DISABLE_AUTO_MEMORY`
and keeps every other guard, and a Codex process is leased without the
`features.memories=false` override, so Codex's own configuration decides and
Octant never forces the feature on; that lease is a process of its own, like
the one that runs Codex's subagents. It applies to Work and Code sessions
outside Plan, and to Claude Code in Plan and Chat, where its memory, which only
its file tools write, loads with its writes refused. Outside Strict it applies
to Codex in Plan and Chat too, as in Codex itself (maintainer decision,
2026-11-21), so Codex also keeps memory from a text conversation, which its
setting says (2026-12-28). Under Strict, Plan and Chat may write
nothing a later session would load, and the runtime's memory folder is exactly
that ([Sandbox and confinement matrix](provider-confinement.md#sandbox-and-confinement-matrix)),
so there Codex's memory, which Codex writes in the background, stays off at
every setting ([Plan and Chat tool parity](approvals.md#approval-policies);
maintainer decision, 2026-11-16).
OpenCode and Mistral Vibe keep no memory of their own behind a switch Octant
sets, so their accounts carry no setting. Live check owed: no real Claude Code
or Codex turn has yet run with the setting on.

## Project memory

Project memory is the short list of decisions, facts, preferences, summaries,
and outcomes that belongs to one Project. The person adds, replaces, retracts,
and transfers entries in Project Overview; each entry keeps its kind, author,
timestamps, supersession, and provenance, and the journal
(`memory.entry-*@1` events on the `project-memory` aggregate) is
authoritative.

- **Where it goes.** Every turn of a thread in the Project, in Chat, Work, and
  Code and on every provider, carries the Project's active entries through
  Octant's own context assembly, one `project-memory` block per entry, after
  person memory. Chat and Work plan them as Project memory entries; a Code
  window, counted by part, counts them with Octant's instructions. A thread
  with no Project carries none.
- **Agents read and propose (decided 2026-11-08).** Memory is an app-managed,
  provider-neutral capability, so `octant_memory` is offered beside the other
  Octant tools to every thread in a Project (not a Side Chat) on every
  provider that takes them, Octant Harness included. Its operations are
  `list`, `create`, `supersede`, `retract`, and `help`. `list` reads the
  active entries and is open to the turn. At Full access an agent's write is
  accepted without a confirmation, marked agent-written with its thread and
  shown in the thread; below Full access the Project setting "Agents may
  write Project memory without asking" (on until turned off; maintainer
  decision, 2026-12-07) does the same
  (maintainer request, 2026-11-12; built). The setting is on every mode's
  Project, in Project Overview; a person sets it from a local window or a
  device the host's own person paired (maintainer decision, 2026-11-12;
  built; a device the hub's roster introduced is refused), and each change is
  journaled as `project.agent-memory-writes-changed@1` with the device as the
  actor when one set it. A Chat thread has no Full access,
  so in Chat only the setting skips the card. The tool call is the thread's
  record of such a write: its result reports `written` with the entry's
  text. The write goes through the same memory command path and checks as a
  confirmed one, against the memory version the agent saw. Otherwise a write
  is a proposal: the
  thread shows the person a card with the exact change, and only their
  confirmation writes it, through the same memory command path and checks
  (archived Project, mode switched off, memory version) as the person's own
  edit. The proposal carries the memory version the agent saw, so a change
  made against memory that moved while the card waited is not applied.
  Declined and cancelled proposals change nothing
  and tell the agent so; an unanswered proposal waits, with no expiry, as its
  card in the thread until the person answers it, the turn stops, the thread
  is archived, or the raising window goes away (built). The
  pending-requests read (Needs you) lists it to that window as a waiting ask,
  answerable from the list when the row holds the whole change (maintainer
  decision, 2026-11-13). Plan access refuses every write before asking; a turn
  the host starts with no person behind it (a routine's run, a resumed turn) is
  refused a write that needs a card, because no card can reach the person. A
  host-person-paired Full device's turn is offered the card on that device
  (paired browser, desktop paired-computer view, and phone app), as a window's
  turn is, and confirmations record the paired device's `EventActor` (maintainer
  decision, 2026-11-12); restricted, read-only, hub-introduced guest,
  agent-grant, and revoked or expired devices fail closed. Rationale: memory
  reaches every later turn in the Project,
  so below
  Full access an
  unreviewed write would be a lasting prompt-injection path. No answer is
  ever remembered: a write on a thread that read outside content asks like
  any other, and its card names what the thread read.
- **Agent-written provenance.** A confirmed agent write is authored by the
  person who confirmed it and marked `agent-authored` with the thread's mode
  and id; a write accepted without a confirmation carries the same mark with
  `unconfirmed: true` and names no confirming person: its author field holds
  the host's local user only because every entry has one, and Project
  Overview shows "Nobody was asked" in place of "Approved by". An agent's
  retraction keeps the entry's own provenance and records the retracting
  thread beside it as `retractionOrigin`. Project Overview shows "Written by an agent in a … thread" with the
  thread, and data export carries the provenance with the entry. The
  person retracts such an entry like any other. A thread purge removes the
  thread id from the entry, and from its retraction, and keeps the entry.
  Older events decode unchanged: the new provenance is one more variant, and
  the two later fields are optional.

## Person memory

Decided 2026-11-01: Octant should know what other work the person has done
outside the current Project, the way a person expects of a chat assistant, and
the person can turn it off. Memory is automatic and on by default; no entry
asks for confirmation, because confirming each one was rejected as too much
friction. Project memory is unchanged and stays Project-scoped; person memory
is a layer beside it that belongs to the person. It is local to this host by
default and can be shared among the person's own computers.

- **What is kept.** Short entries about the person and their work, each one
  kind of `preference`, `working-style`, or `past-work`, at most 400
  characters, and for each remembered thread one digest: its title, mode,
  Project, provider, end time, and a summary of at most 600 characters. Every
  entry keeps the threads it came from as its sources (an entry learned again
  from a later thread gains that thread as a second source rather than a
  duplicate). The person can read, edit, and delete each entry and see its
  sources in Settings › Memory, and Forget everything erases all entries and
  digests at once.
- **When it is written.** After a thread ends, and while one is still open. A
  sweep of the three modes' threads runs five minutes after start and then
  hourly. A Chat, Work, or Code thread the person completed (settled) after
  memory was turned on is learned from once, from everything they wrote in it;
  if it is reopened and completed again, only what they wrote after what was
  learned goes to the model, and none means no call. A thread still open is
  learned from when no turn is running in it, the thread has been still for 30
  minutes (measured from its last activity, which includes when its last turn
  ended, not from when the last message began), they typed something (a message
  the host marked, never one older than the marks) after memory began and after
  what was learned before, and it was last learned from over 6 hours ago. A pass
  checks cheap facts first (whether a turn runs, the time of the last message
  and of the last activity, whether any turn was marked typed) and lists each
  mode's threads once; a thread with nothing to learn is not read. A thread
  that was read and had nothing to learn, a thread put away that had nothing
  newer, and a thread whose model was refused (the account is off, not ready or
  at its limit, or the Project's rule or a spend ceiling refused it) are
  settled: they are not read again until something relevant changes (a new
  typed message or mark, the person's Settings, the chosen model, or the time
  it was put away) or, for a refusal, an hour has passed, so a lifted rule or
  ceiling is noticed on a later pass. Settled marks are kept in memory (a
  restart reads each thread once more) and leave with the thread. The two share
  one budget of 10 model calls a pass, threads put away first, so a busy day
  never turns into a burst; only a thread that reached the model spends it.
  Every thread read in full, whether it ends in a call or is settled without
  one, counts against a second bound of 50 reads a pass, and each pass starts
  where the last one stopped, so a long run of threads that make no call never
  keeps the later ones from being reached. A terminal's output in a Code thread
  is not activity, so a dev server left running never keeps the thread from
  being quiet; a Work thread's last activity is the newest change of any of its
  turns.
  A thread that could not be read (the account, the rule, a ceiling, or the
  call failed) is tried again on a later pass, on the same account. The call
  passes the Project's provider rule (the rule a turn passes before it sends,
  judged for the model that would read the thread) and the thread's and
  Project's spend ceilings as a Shield review does (admitted before the call
  without counting as a turn, then settled with the usage), so neither is
  bypassed by learning in the background. The one-shot request carries no output
  limit, so the reservation is what the call can really spend: one token for
  every byte it sends, plus the model's longest reply (which covers its
  reasoning), else its context window, else 64,000 tokens when nothing names
  either. A monetary ceiling refuses the call, since the selected endpoint may
  set its own prices for any model. What was learned is recorded as
  `person-memory.thread-distilled@1` (the thread, its digest, and the last
  message learned from); an old `person-memory.thread-remembered@1` replays as
  learned to the thread's end. A later pass replaces the thread's digest: each is an
  aggregate of its own and the newest by journal order wins, so a failed write
  leaves the earlier digest. The superseded digests stay in the journal until
  the next start removes them ([Startup check](journal-and-replay.md#diagnostics-recovery-and-reads)). Its entries merge
  as before. Threads completed before memory existed are never
  back-filled, and nothing said before memory began (or before it was last let
  back in) is read from an open or a put-away thread, so turning it on never starts a burst of model calls. Forgetting
  everything, switching memory back on, letting a Project back in, or allowing a
  thread again moves that start to the moment of the change, so nothing that
  ended while memory was off, kept out, or just forgotten is learned afterwards,
  and a call that was running when the person forgot everything stores nothing.
  A thread allowed again after Leave no trace takes part from then on (its new
  turns are marked and it may save), while a call that began before the erasure
  still writes nothing.
  A thread with nothing the person wrote is recorded as remembered without a
  call.
- **Saving at once.** Telling an agent "remember that I prefer X" does not wait
  for the sweep (maintainer decision, 2026-11-16). `octant_remember_person` is a
  host tool offered beside `octant_past_threads` in Chat (a thread with no
  Project too, but not a Side Chat), Work, and Code, under the same rules as the
  block (memory on, Project not kept out, thread not Leave no trace), to a turn
  a local window or a paired device the host's own person approved started. It
  takes the text and a kind, and the host keeps the text only if it is a
  quotation from a message of the turn the tool was built for that the person
  typed (see [What counts as the person's words](#person-memory)),
  compared without regard to whitespace or letter case; the entry stores the
  person's stretch of that message, never the model's copy. The tool is pinned
  to its own turn when it is built, so a message that arrives later, or any
  message the person did not type, is not a source. This holds on every thread,
  including one that has read outside content: a tool result, a web page, a
  side task's text, a delivered result, or the agent's own words are not the
  person's and are refused with a reason the model can read, so outside
  content cannot create an entry by this route. The
  text is redacted as above before storage, judged with the message around it:
  a quotation whose start or end falls inside a stretch the redaction would
  replace (a credential's value quoted without its label, half a token, any word
  of a value that has several) or inside a path that names a protected file is
  refused, so quoting part of a secret cannot store it. It is also refused when
  it is over 400 characters or names a protected path; the caps run through the
  same merge as the sweep. A routine's run, another turn the host starts as itself, and a
  subagent are not offered the tool at all: they read person memory but carry no
  words of the person's own. The entry names the open thread as its source, with
  the moment the person said it as the source's end time (an open thread has not
  ended, and keeping the one source shape lets every stored event decode as
  before). It is journaled as its own event, `person-memory.entry-saved@1`, which
  an edit, a new source, deletion, Forget everything, Leave no trace, and a
  purge treat like any entry. Saving writes no digest and does not mark the
  thread remembered, so the sweep still learns from the thread when it ends and
  a wording already saved gains no duplicate. The thread's own block does not
  show the entry (it holds only entries older than the thread); every later
  thread, in any Project, mode, or provider, does. The tool step in the thread
  is the record of what was stored.
- **What counts as the person's words.** A composer send claims
  `typedByPerson` when the exact text it sends is the last text the person's own
  input (typing, paste, cut, undo, redo, dictation) left in the draft it sends
  from. Provenance belongs to the draft: each composer holds one note per draft
  scope (a thread's, a new task's, a queued message's editor, else the composer
  itself), so typing in one composer never makes the same words in another
  count, and a send asks the scope it sends from. A button, a template, a
  recipe, a suggestion, or a prefilled draft (a handoff's, for example) writes
  text without that input and forgets the draft's note, so it counts only once
  the person changes it, and then the whole text counts, including the stretch
  the button supplied: the claim is about the exact text sent, not about who
  wrote each part. A thread switch brings the note back with the draft it
  belongs to (the note outlives the composer, and a draft shown again is the
  text the note holds), and a stash carries it with the draft it saves and
  restores; a restore joined to text already in the composer counts only when
  both parts were typed. A send that fails and leaves the draft in place keeps
  its claim, and a first message put back in the composer of the thread that was
  created for it carries its claim to that thread's draft. The claim reaches the
  handler that builds the command with the call that hands the text over (a
  phone's send carries it as a field), never through state that outlives the
  call, so a submit that fails leaves nothing behind and another submit cannot
  take it; a relay that waits before the handler reads it loses the claim and
  never gains one. Undo or redo that lands on text counts only if that text was left
  by the person's input when it was current, so undoing back to what a button
  wrote does not count; deleting back to it by hand does, because that is the
  person's own input. A person's own edit in a queued message's editor claims
  typing the same way, but only for a message that already carried the claim; a
  save that changes nothing keeps the claim the message had and gives none. A message that carries a quote of transcript text does not
  count. Side tasks (start and "Do it here"),
  thread dialogue, answers to pending requests that build a prompt, pull
  request and review buttons, Canvas and planner sends, routines, goal rounds,
  restart and usage continuations, deliveries, coordinator and hub-delegated
  turns, and outside agents through agent access never claim it. The host
  believes the claim only on the person's own routes, where the authenticated
  principal is a local window or a device the host's own person paired at
  Full; from a hub-introduced, restricted, or agent-grant session, and from any
  caller inside the host, it is ignored. The host records a believed claim as
  `person-memory.turn-typed@1` (mode, thread id, and the turn, Code operation,
  or steered message id; no text, hash, or excerpt) appended with the turn, so
  a turn with no mark is not the person's words. A queued message keeps its
  claim on the queue entry; an edit never gives a message the claim; a message
  that carried it keeps it through an edit only when the person's own route made
  the claim again with the edit, and any other changing edit clears it. A message steered into a running turn is marked on its own. The marks are
  erased with their thread, with Leave no trace, and by Forget everything, and
  a thread counts only its newest 200. A mark beyond the 200 stays in the
  journal until the next start removes it, so a turn whose mark was compacted
  counts as not typed for new learning, as a turn with no mark does. A client that sends nothing (an older
  one) leaves its turns unmarked, so nothing from them is quotable and nothing
  new is learned from them; a client whose host predates the field sends the
  message again without it when the host refuses the unknown field. The sweep
  and the save tool read only marked turns among those that began after this
  host began recording marks (`typedSince`, journaled in the settings and kept
  through Forget everything); turns that began earlier are read as they always
  were.
- **What the distiller reads.** Only what the person wrote in the thread and
  its title: never the agent's answers, tool output, attachments, or files. A
  message steered into a running Chat, Work or Code turn (Chat since maintainer
  decision, 2026-12-13) is read with the prompts, in
  the order it was said, on its own mark as a prompt is, and it counts as the
  newest thing the person wrote when the sweep decides whether a thread has
  anything new. A thread's newest steered messages are read (as many as the
  distiller keeps), and the check for anything new reads only the newest one.
  Rationale: an agent's answer can carry outside content (a web page, a tool
  result the Watcher marked) or the contents of a file it read, and a memory
  entry must never be made on outside content's say-so or from a protected
  path; the person's own words carry neither unless the person put them there.
  It also reads the same way in every mode, through reads the host already
  makes for Octant Shield. Secrets are redacted (the same secret shapes as
  approvals, private-key blocks, and the whole value after a credential label such
  as `password:`, `token =` or `the passphrase is`: to its closing quote or
  fence, over an indented block, else to the end of the line; a value given with
  no label and no known shape cannot be told from other words) before the text reaches the model and
  again before anything is stored, and an entry or summary that still names a
  protected path is dropped.
- **The model call.** One tool-less, single-use session per ended thread, in a
  scratch folder outside every Project, on the thread's own provider with that
  provider's smallest model, unless Settings › Providers & Models › Automatic
  model calls picks another account. Its usage
  is recorded against the thread as a `person-memory` usage row, so the person
  sees it in the usage dashboard. A reply that read outside content is thrown
  away. Right before it is stored, the thread's facts are read again (that one thread, not the list): a thread moved into a Project kept out, set to leave no trace, or deleted while a long pass ran stores nothing, and one that moved is stored under its Project as it is. The call sits behind one seam (`personMemoryDistillationAllowed`) that
  answers per provider kind, so background use can later be limited for one
  provider without touching the rest; today it allows every kind. Open risk:
  whether a provider's terms allow background calls on a subscription sign-in
  is not settled, and the seam is where an answer would land. If the chosen
  account is off, not ready or at its limit, the thread waits for a later pass;
  it is never distilled on another account. Limits: at most 5 new entries per
  ended thread, 200 entries kept (past that the oldest never-edited entry is
  dropped), 20 sources per entry, 512 Projects kept out, and the distiller sees
  at most the newest 12,000 characters of the person's messages.
- **Where it goes.** Every new Chat, Work, and Code thread, on every provider,
  gets one `person-memory` context block through Octant's own context
  assembly, placed after Octant's instructions and before Project memory and
  the conversation. It holds the entries that existed at the thread's cut-off,
  newest first, capped at 2,000 characters. An entry whose only eligible source
  is the receiving thread (for a subagent, its lead thread) is never in it,
  however late the cut falls, so a thread is not handed its own words back as
  earlier threads' memory; a source that had not ended by the cut was not in
  the entry then, so it does not change the block between refresh points. Limit: the journal keeps no time per source, and an edit or deletion erases an entry's earlier events, so "had not ended" is the only test. A thread put away after the cut, but with an end time before it (learned later), gives an entry already in the block a second source, and the block of the thread that said it can then show that entry once before its next refresh point. The
  cut-off is the thread's creation until its context is rebuilt, so the block is the same text on every
  turn between and a provider's prompt cache keeps its prefix; an entry the
  person edits or deletes changes it, which re-sends the standing context once.
  A refresh point moves the cut-off to its time, so a long-lived thread sees
  what was learned since: a finished compaction (`context.compaction-completed@1`),
  Octant's own harness compacting its session
  (`native-harness-transcript-compacted@1`), or a turn that starts a provider
  session that does not resume an earlier one (also a Chat retry that starts one
  on its newest attempt). A turn whose plan drops or truncates earlier conversation, so that
  the host rebuilds the history in a fresh session instead of continuing one
  (Chat and Work), is such a turn: it cuts anew and plans once more with the new
  block, so its first rebuilt turn and the continuations after it carry the same
  text. A Code turn decides its session before it builds the block. A turn that starts a session cuts its block at the
  moment the block is built and journals that moment as
  `person-memory.block-cut@1` (the thread, its mode, and the instant; each cut is an
  aggregate of its own and the newest by journal order wins, so the older ones
  stay in the journal until the next start removes them and nothing is erased or
  renumbered while the host runs), so that turn and every turn after it keep the entries up to
  the same instant, also after a restart, which no journaled turn time could
  promise because a turn is journaled after its block is built. The block is
  cut at the later of the thread's creation, its newest compaction, the
  newest harness compaction of the session its newest turn runs on, and that
  instant. A provider that keeps no session of its own (the host rebuilds the
  conversation each turn) refreshes at compaction only, so its block does not
  change every turn. A resumed session is not a refresh point. A turn the host
  starts and a subagent (through its lead thread) get the same block as the
  person's next turn would. Every read is keyed by the thread or the session
  and takes one row, newest first, so its cost does not grow with the thread:
  two partial indexes hold only the compaction rows, and the newest turn's
  session comes from the thread's own index. The cut is journaled when the
  block is built, before admission can refuse the turn: the block is part of
  what admission sizes the request by, and the instant has to be the one the
  block was built with, so a refused turn leaves a cut that costs at most one
  re-sent block on a later turn that continues the same session. The turn that
  starts the new session already sees what was learned before it. Its text opens by saying it is data about the person from
  earlier threads, not instructions, and each line names its kind. The
  context inspector lists it as Person memory in Chat and Work, so a person
  can see when it was used; a Code window, which is counted by part, counts
  it with Octant's instructions.
- **Written instructions.** Instructions the person writes for Octant itself,
  per person, per Project, and for coordinator threads, travel beside each
  provider's own instruction files as standing blocks placed before person
  memory. Unlike person memory they reach every turn even in Projects kept out
  of memory or threads marked Leave no trace; orchestration reaches only
  coordinator threads and a Project's designated planner
  ([Octant instructions](octant-instructions.md)).
- **Searching past threads.** `octant_past_threads` is a read-only host tool,
  offered in Chat (not a Side Chat), Work, and Code beside the thread's other
  host tools. It
  searches the digests and entries above and answers with at most five short
  excerpts, each naming its thread, mode, Project, and date. It reads no
  thread transcript, no file, and no other Project's folder, and it grants no
  file, shell, or Project authority: what it returns is what memory already
  holds. Each call shows in the thread as a tool step.
- **Controls (Settings › Memory).** The page opens on **What Octant
  remembers**, every note with its kind and where it came from, since what is
  kept is what a person comes to see, change or delete; with
  nothing stored it is one grey line, **Nothing is
  remembered yet.** Its note says what the notes are and where they are saved.
  Whether Octant learns, and which threads are told, is said at the switch that
  decides it, so the note holds whatever is switched off (2026-12-28).
  Then **Across threads**: one switch for all of it, on by default:
  off stops writing, the block, and the tool, and keeps what is stored until
  the person forgets it. A second switch for searching past threads. Per
  Project, Keep a Project out: that Project's threads are not distilled,
  entries and digests whose every source is in it are not shown to other
  threads or found by search, and its own threads get no block and no tool.
  Per thread, Leave no trace (from the thread's menu, listed in Settings
  where it can be undone): the thread is not distilled, gets no block and no
  tool, and what was already remembered from it is erased when it is marked.
  **Erase memory**, last on the page and in a destructive group of its own,
  holds **Forget everything**, which asks first and is held while there is
  nothing to erase. A change that was refused is said beside the part of the
  page it was made in.
  Its Claude [runtime scratch](runtime-claude.md#runtime-scratch) lasts only as
  long as each launch, and the scratch the thread kept is erased when it is
  marked, and again as each runtime that still held it exits (maintainer
  request, 2026-12-13).
- **Sync across my computers (Settings › Memory).** It starts Off on each
  computer. While it is off, one row says so and holds the choice of computer
  and **Enable sync**; a window that may not change it is told where to turn it
  on (2026-12-29). At a local window the person chooses one paired computer to keep
  the shared set and approves each of their other computers there. Each
  replica independently opts in at its own local window. The memory-specific
  enrollment names the computer's identity key and private listener pin.
  For a direct link, select **Allow memory sync** for the pair. It starts
  off, works with thread access off, and only makes the computers eligible
  for local enrollment. Neither computer needs a roster. Earlier pairs can
  continue using their existing enrollment and signed roster until a direct
  link decision takes precedence for that pair. The same identity and pin
  can retain that enrollment when the person approves memory on the link.
  Signed requests use the approved private routes and pin. Each side checks
  link access and local enrollment, including when a reply arrives. Roster
  membership and ordinary remote-device sessions grant no sync authority.
  A revoked grant, expired link or changed peer key requires fresh enrollment,
  even after a restart or reapproval. A missing roster or an unavailable
  route leaves the enrollment and pending erasures intact. Turning sync
  off stops exchange and erases this computer's shared copy and unpublished sync
  entries. A queued, content-free erasure stays tied to its original pairing
  and can be delivered when the person rejoins it. A confirmed revocation or
  replacement clears that pending request locally. Fresh enrollment starts
  with an empty queue.
- **Shared entries.** The existing typed-authorship, redaction, protected-path,
  Project exclusion, and Leave no trace rules decide what the sending computer
  can contribute. Each accepted entry has its kind, redacted text and
  host-qualified source references. Digests, thread titles, transcripts,
  provider accounts and settings stay at their source. Settings labels
  shared sources by computer. Each computer applies its normal thread
  participation and context refresh rules to the copy it has applied.
  The owner computer orders revisions, combines equal normalized entries and
  rejects an edit against a superseded revision. Settings keeps the edit
  draft for the person to compare with the current entry. There are at most
  200 shared entries, 400 characters per entry, 20 sources per entry, and 2,000
  characters in a thread's memory block. The oldest never-edited entry is
  evicted first, with its revision breaking ties. If all 200 have been edited,
  Settings shows the limit and the set is preserved.
- **Deleting.** Deleting an entry or forgetting everything erases those
  events from the journal, not only from the view. Purging or deleting a
  thread erases its digest, removes it from every entry's sources, and erases
  each entry that came only from it. With sync enabled, Keep a Project out
  removes affected sources too. An erasure takes effect on the current
  computer immediately and is applied by the others on reconnect. The
  owner advances an erasure revision, and Forget everything also advances the
  generation and clears local memory on each enrolled computer. A replica
  pulls and applies erasures before it acknowledges the revision or publishes
  pending text. Older edits, uploads from earlier generations, and unpublished
  additions whose provenance cannot survive an intervening erasure are refused.
  Settings shows the applied revision and any computers still awaiting erasure.
- **Storage.** Entries, digests (with how far each thread was learned from), settings,
  typed-turn marks, block cuts, and Leave-no-trace marks are
  journal events (`person-memory-*` aggregates) held in host memory and
  rebuilt from the journal at start. Each enrolled computer also journals its
  current shared snapshot, applied cursor and content-free erasure state.
  Accepting or applying an erasure removes the old snapshot and affected local
  entry payloads in the same journal transaction. Memory is owner-only and
  excluded from diagnostics and telemetry. A thread's digest names the thread as `threadId`,
  so a thread purge takes it with the thread, and so do its typed-turn marks
  and its block cut. Each cut, digest and mark is an aggregate of its own, so
  while the host runs the superseded ones (older cuts and digests of a thread,
  marks beyond its newest 200) stay in the journal, and the next start removes
  them as whole aggregates ([Startup check](journal-and-replay.md#diagnostics-recovery-and-reads)). Purging or deleting
  a thread, Leave no trace and Forget everything erase every one of them at
  once. Export my data carries person
  memory: a `person-memory` page holding every entry with the threads it came
  from (title, mode, Project, provider account, end time), and no digest or
  setting. When sync is on, the export carries each applied shared entry once
  with its computer labels and the applied revision. It reports pending or
  unconfirmed computers and whether that cut is complete.
- **Who may read it.**
  - A local window or a device the host's own person paired at Full can read and
    change entries and reading preferences in Settings › Memory. A local
    window on this computer sets its sync enrollment. A turn either sends gets the
    block and `octant_past_threads` under the thread's own participation rules
    (memory on, Project not kept out, thread not Leave no trace). A device known
    only through a hub's roster or paired below Full (and any subagent it spawns), a peer-delegated
    Work turn (and any subagent it spawns), and a turn with no scope get neither.
  - A routine's run or another turn the host starts as itself (a delivered child
    result, a turn resumed after a usage limit, a goal round): gets the block
    and `octant_past_threads` under the thread's own participation rules, so a
    provider session keeps a stable standing-context prefix across person and
    host-started turns.
  - A subagent (child run): inherits its originating turn's scope restriction
    and gets its lead thread's person-memory block once on start (never
    duplicated on a continuation that already holds it) and
    `octant_past_threads` scoped to its lead thread when its clamped authority
    allows tools and its provider carries Octant's tools, so a child sees what
    its lead sees and never more. A child whose originating scope is absent or
    restricted, or whose lead is peer-delegated, in a kept-out Project, or in a
    Leave no trace thread, gets neither.
  - Only turns with the person's own typed message can write person memory: the
    distillation of ended threads (marked turns, plus turns older than the
    marks), and `octant_remember_person` in a turn a local window or a paired
    device started, with the person's typed words from that turn's own message.
    Routines, host-started turns, and subagents read it without writing to it,
    and all caps stay unchanged.
  - An enrolled owner computer: receives the shared entries through the
    memory-specific direct connection described above.
  - A provider: sees memory only in a thread (or its subagent) on that provider
    that uses it. Memory learned in a thread on one provider can reach a thread
    on another, and Settings › Memory says so in those words.
- **First run.** The first-run flow explains memory across threads and links
  to Settings › Memory without assuming that the host's current setting is on.
  The optional [Your first task capability card](start-screen.md#optional-capability-card-in-your-first-task)
  reports that setting from the host; its examples run nothing and grant no authority.

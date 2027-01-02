# Octant instructions

This topic specification owns the instructions a person writes for Octant
itself: one text for the person, an optional one per Project, an
orchestration text for coordinator threads, and one for Octant Harness alone. It owns where they are
kept, who may change them, how they reach a turn, and how they stand beside a provider's
own instruction files. Architecture owns the context a turn is built from
([Held standing context](provider-sessions.md#held-standing-context)) and person
memory ([Person memory](memory.md#person-memory)); Coordinator threads
owns the coordinator role ([Coordinator threads](coordinator-threads.md)).

Status: built. The contracts and journal events; your instructions as a
`person-instructions` block in every thread on every provider and in
Octant Harness's system prompt; Project instructions as a
`project-instructions` block and a field beside Project memory; orchestration
as an `orchestration-instructions` block for coordinator threads and a
Project's designated planner; Octant Harness's own text as a
`harness-instructions` block; the route that changes them, the inspector
labels, Export my data, and the fields in
Settings › Threads › Instructions and on Octant Harness's page.

## Why

Octant supplements the providers it runs and never replaces them: a provider
reads its own instruction files, and any workflow that works in the provider's
own app works in Octant (maintainer decision, 2026-11-14). Those files describe
how one agent should work. They cannot say what only Octant knows: which
provider or model should take which kind of job, how a coordinator should split
work and hand it back, when to use the board, artifacts, routines, or wake-ups,
and the person's rules for work that crosses threads and providers. Person
memory is learned, not written, and is framed as data rather than instructions,
so it cannot carry a rule the person wants followed.

## The texts

| Text                 | Written where                                 | Reaches                                                                              | Limit       |
| -------------------- | --------------------------------------------- | ------------------------------------------------------------------------------------ | ----------- |
| Your instructions    | Settings › Threads › Instructions             | Every new turn in every thread, on every provider, in every Project                  | 8,000 chars |
| Octant Harness       | Settings › Models › Octant Harness            | Every new turn that runs on Octant Harness, and no other, after your instructions    | 4,000 chars |
| Project instructions | The Project's settings, beside Project memory | Every turn in that Project's threads, after your instructions                        | 4,000 chars |
| Orchestration        | Settings › Threads › Instructions             | Coordinator threads only (and a Project's designated planner), after the texts above | 4,000 chars |

Each text is plain text the person writes. Octant never generates, rewrites,
or appends to it, and an empty text sends nothing. The one exception moves the
person's own words: [the text saved for text threads](#the-text-saved-for-text-threads).

Orchestration is for the coordinator's job: when to start a worker rather than
do the work itself, which provider and model suits which kind of task, how a
worker should report back, and when to stop and ask. A coordinator still starts
workers only under its start setting and bounds
([Coordinator threads](coordinator-threads.md#the-start-setting)); the text
guides its choices and grants nothing.

### Octant Harness instructions

The other agents read instruction files the person keeps for them
(`~/.claude/CLAUDE.md`, `~/.codex/AGENTS.md`). Octant Harness has no such file,
so the person writes the same thing in Settings: how they want that agent to
work and answer. It is not a second copy of your instructions, which still reach
every thread, and a repository's own files come first on how that repository
works ([Octant Harness: Repository instruction
files](native-harness.md#repository-instruction-files)). The person's other
agents never get it.

### The text saved for text threads

Text threads once had a text of their own beside Your instructions, so the
same wish had to be written twice and reached only some threads. No thread is
sent it now, whether it was saved as the default or with one thread. At start
the host adds a default the person had changed to the end of Your
instructions, once, where they can edit or remove it.

- **Only the person's words.** Any paired device could save the old text, and
  only the person may write Your instructions. The host moves a text the
  journal says was written at this computer or on a device that acts as its
  person, and journals the change as theirs. Builds before 2026-11-13 named no
  device in that journal, so on a computer that ever let in a device its person
  did not approve, such as one from an old group, "written at this computer"
  proves nothing and the text stays. The same holds for a store that imported
  another Octant's data: the import brings the text and leaves that Octant's
  devices behind.
- **Nothing is cut.** A text that would pass the limit stays too.
- **What stays is shown.** A text that stays is unsent. Settings shows it under
  Your instructions as **Saved for text conversations**, read-only, with **Add
  to your instructions** and **Remove**, only where the person can change
  theirs. Adding also removes the old copy, or the next start would put back
  words the person had since taken out. Add waits while Your instructions hold
  changes that are not saved. Removing works while the saved default provider
  is away. The host log says it stayed, without the text.
- **Older apps.** Threads and saved defaults still carry the field, because an
  app from before this needs it. What such an app saves there is moved at the
  next start by the same rules.

## Beside the provider's own files

The texts are added to what a provider already reads, never put in its place:

- **These settings travel as context.** To add a rule to the Project's
  instruction file, review and apply a [repository lesson](#repository-lessons).
- **No system prompt is replaced.** The texts travel as standing context beside
  the person's message (below), so a provider's own system prompt and its own
  instruction files reach the model exactly as they do outside Octant.
- **Which wins.** The texts open by saying they are the person's instructions
  for working inside Octant: Octant's features, Octant's tools, and work
  across threads and providers. On how the provider itself works (coding
  style, a repository's conventions), the provider's own instruction files
  come first. The texts do not try to restate those files; a text that
  duplicates them is the person's choice, and Octant does not deduplicate it.

Rationale: one cross-provider copy of a person's coding rules was considered
and rejected. It would drift from the provider files the person already keeps,
it would compete with them, and a provider used outside Octant would not see
it. Limiting the texts to what only Octant knows keeps Octant a supplement.

## How a turn receives them

- **Blocks.** Your instructions are one `person-instructions` context block,
  Octant Harness's own one `harness-instructions` block on a turn it runs,
  Project instructions one `project-instructions` block, and orchestration one
  `orchestration-instructions` block. They are placed after Octant's own
  instructions and before person memory, Project memory, and the conversation,
  in that order.
- **Standing.** Each is a standing block under the rules of
  [Held standing context](provider-sessions.md#held-standing-context): a
  session that holds it is not sent it again, so a provider's prompt cache
  keeps its prefix. A thread takes the texts as they are when its session
  starts or resumes; a change the person makes reaches a running session once,
  at its next turn, as a keyed revision that follows the earlier copy.
- **Octant Harness.** The harness adds them to its system prompt after
  Octant's instructions, as it does for `instructions`.
- **Every turn.** Unlike person memory, the texts also reach turns Octant
  starts itself (a routine, a wake-up, a message wake, a coordinator's
  worker), because they are rules the person wrote for all work in Octant. A
  provider's own subagent sees them only if its provider passes the lead's
  context to it; Octant does not inject them into a subagent.
- **Who orchestrates.** The folder and checkout turn runners ask whether the thread reads as
  a coordinator (its own role, or its Project's designated planner) on every
  turn, so Stop coordinating takes the orchestration block away at the next
  turn, which the held standing context sends as a restatement without it.
  A thread with no folder is never a coordinator, so a text turn never gets it.
- **Plan and text threads.** Plan and text threads get them too. They change nothing about
  what Plan or text threads may do: Plan stays read-only and a text thread keeps no folder and
  no shell.
- **Inspector.** The context inspector lists each block by name (Your
  instructions, Project instructions, Orchestration) with its size in
  text and folder threads. Octant Harness's own text has its own row there, and its size
  is counted as Your instructions, in Usage too: the person wrote both, and a
  client refuses a whole answer that names a category it does not know. A checkout
  window, which is counted by part, counts them with Octant's
  instructions, as it counts person memory: the runtime's part list is a
  closed set, and a part per text would widen it for a few small blocks.
- **Key.** Each block carries a fixed key, so an edit is a revision of the copy
  a session holds rather than a withdrawal. Clearing a text does withdraw it:
  a running session is sent its whole standing context again without the text
  (the rule in Held standing context), so a cleared rule never stands alone in
  its history.
- **Review flows come after them.** A coordinator, and a worker started with a
  flow, also get one `review-flows` block, which Octant writes from the
  person's [review flows](review-flows.md#how-a-turn-receives-it). It is
  placed after `orchestration-instructions`, so after everything the person
  wrote in words, and before person memory. It follows the same rules as the
  texts above: standing under one fixed key, added to Octant Harness's system
  prompt after them, sent on the turns Octant starts, listed in the inspector
  as Review flows, and counted with Octant's instructions in a checkout window.
  No other thread gets it: a worker started without a flow, a helper, and a
  text or folder thread.

## Authority

- **No authority.** The texts grant nothing. They cannot change a thread's
  level, allow a tool, lift a guardrail, start a worker past its bounds, or
  answer an approval. An approval is still answered only by the person or the
  level's reviewer, whatever a text says.
- **Who changes them.** Only a person, from a local window on this host or a
  device the host's own person paired (maintainer decision, 2026-11-12). No
  agent, routine, or peer computer may read-modify-write them, and no tool
  writes them.
- **Journal.** Each text is its own record, and each change is journaled with
  the whole new text under that record's expected version
  (`person-instructions.changed@1`, `project-instructions.changed@1`,
  `orchestration-instructions.changed@1`, `harness-instructions.changed@1`); a stale version is
  refused. Orchestration has its own record so that saving it never makes an open edit
  of your instructions stale, and the person record's event keeps the shape
  earlier builds decode. Agents may read the texts only as the context blocks
  above. The route (`/api/octant-instructions`) answers a client that does not
  act as the host's person read-only, refuses its change, and refuses an agent
  grant's session even a read; the store itself refuses a change whose actor
  is an agent or the host itself, or that does not come from the host's own
  person.
- **Secrets.** The editor warns when a text looks like it holds a secret (the
  same checks person memory runs, shared from
  `@octant/domain/secret-shaped-text-policy`). The text is kept as written,
  since Octant never rewrites it; logs redact secret values as they do
  everywhere.

## Where they are kept

- On this host only. They are not synced to another computer and travel with
  no thread, the rule person memory follows.
- Export my data carries them: an `instructions` page with your instructions,
  orchestration and Octant Harness's own text, and bounded `project-instructions` pages with each
  Project's text that is not empty, since a host can hold more Projects than
  one page carries. After them it carries the person's review flows as one
  `review-flows` page with the whole record (the flows, the other checks, the
  bounds and Use flows in), with anything in a name, a "when" line or a note
  that looks like a secret redacted as it is everywhere in the export. A
  Project's own Review flows choice is a checkout setting and is not in the page.
  Octant Harness's text is named only while there is one: a window older than
  the field refuses such an export rather than save one without the text.
- Deleting a Project deletes its Project instructions. A Project is archived
  rather than removed, so this is the Project-scoped purge that already erases
  Project memory: it erases the `project-instructions` aggregate from the
  journal and the host stops sending the block at once. Turning off a text
  (clearing it) sends nothing from the next session on.
- A Project block's key names its Project, so a thread is never sent another
  Project's text as a revision of its own. A change for a Project that is not
  on this host is refused.

## Settings

Settings › Threads › Instructions holds your instructions and orchestration, a Project's settings
hold its Project instructions, and Octant Harness's page holds its own text,
which a paired computer's page edits for that computer. Each says what it is for
and that a provider's own instruction files still apply. A window that cannot
change them shows them read-only. An empty field the person can change shows
example rules (2026-12-29); they are never counted, saved or sent. The person
sees how long the text is against its limit, counted as the limit counts it, and
Save stays off until the text changed and fits. A text over the limit says so,
with how many characters to take out. The likely-secret warning shows while the
text matches and does not block Save: the person may mean it. A save made
against a version another window already changed is refused, says so, and the
field rereads the current text.

## Delivery

Each slice lands on its own:

1. Contracts, the journal events, and the `person-instructions` block in context
   assembly for every thread and provider, with Octant Harness.
2. Settings › Threads › Instructions: Your instructions.
3. Project instructions: the Project field and its block.
4. Orchestration: the field and its block for coordinator threads and a
   Project's designated planner.

## Not in this design

- Instructions per provider inside Octant. A provider's own files already do
  that, and Octant Harness, which has none, has its own text.
- Instructions a thread or an agent writes for later threads. That is memory.
- Organization-set instructions, which fall outside the
  [Current Release Boundary](../architecture.md#current-release-boundary).

## Verification

- Domain and contracts: the events decode, stale versions are refused, and the
  limits hold.
- The text saved for text threads: the person's is added once, also after a
  start that was cut off. Another device's, one that may be another device's
  (also after an import), and one that does not fit, stay and are shown.
- Server: each block reaches a new session in every thread on a
  provider that keeps its own conversation and on Octant Harness, in the order
  above, and Octant Harness's own text reaches no other provider; a held session is not sent a block
  again; an edit reaches a running
  session once as a keyed revision; a routine's turn gets them; a non-coordinator
  thread gets no orchestration block.
- Authority: a remote client that is not the host's paired person, an agent
  tool, and a routine are refused a change.
- Web: the fields save, show their limit, warn on a likely secret, and render
  read-only where the window cannot change them.

## Project status files

A folder Project may opt into a **status file**: `STATUS.md` at the top of its
folder, where the work stands, with dated follow-ups and deadlines. The setting
lives on the Project record as `statusFile` and is journaled as
`project.work-status-file-changed@1`; absent reads as disabled, so every
Project, including one created before the setting existed or whose folder
already holds a `STATUS.md`, starts off. The default-folder Project refuses it
on the server: it holds what nobody gave a home, so there is no single piece of
work for a status to describe. Enabling seeds `STATUS.md` if it is missing.
While enabled, the file is read into every folder turn ahead of the thread's
transcript with a standing instruction to update it when the turn changes where
the work stands and to leave it unchanged for questions and conversation; a
completed turn that changed files without touching it gets a `Recent changes`
line appended from the turn's observed-changes record; and a stale status or a
near or passed date makes the next task open by taking stock and asking for an
update, unless its request is a greeting or unrelated to the work, which is
answered first with the update offered at the end. An unconditional "update
before you finish" rule asked the model to rewrite the file after a one-word
greeting. The file reaches the model as keyed standing context, so a runtime
that keeps its own conversation receives it again only when it changed; the
take-stock request is a one-turn instruction on the task's first turn, so the
standing rule's text never changes (see
[Held standing context](provider-sessions.md#held-standing-context)). The folder Project page, the
folder board's follow-up mark, and the inbox's `follow-up-due` attention signal
read the same file on demand; nothing about its content is journaled. While
disabled, Octant reads nothing from the folder for this purpose, adds no
instruction, and writes nothing there; turning the setting off leaves an
existing file untouched. Octant writes an agent brief in a user folder only
when the person asks for an agent edit or applies a [repository lesson](#repository-lessons). Claude Code reads the
person's global and the Project's `CLAUDE.md` in folder and checkout threads: it loads them
itself where its `user` and `project` setting sources are on, and Octant reads
them as text with no authority only where those sources are off, while the
Project's settings and code still follow trust (maintainer decision,
2026-11-14; [Approval policies](approvals.md#approval-policies)).
Codex folder threads read the Project's `AGENTS.md` as checkout threads do, by
Codex's own discovery from the repository root down to the Project root
(maintainer decision, 2026-11-14, replacing the zero `project_doc_max_bytes`
budget folder threads had). This narrows the always-on behavior the status file
had at first.

## Repository lessons

A local window can choose **Teach the repo** on a folder or checkout assistant message,
or add a correction note when resolving a local Code review finding. The host
asks the configured [summary job](model-endpoints.md#model-roles) once
with the correction, at most 2,000 characters of the message or finding, and
the root brief's section headings. The call uses the Project's model and data
rules, account readiness and spend limits, with tools disabled. A refused,
unavailable or malformed answer leaves an editable rule in the thread.

What the person typed in **Teach the repo** is kept for that message while the window is
open when Escape or an outside press closes the dialog; **Cancel** and a proposal that was
made forget it.

The proposal appears in the thread and in Needs you. It targets the bound folder or checkout, including its branch when applicable. It chooses
`AGENTS.md`, falls back to an existing `CLAUDE.md` when `AGENTS.md` is absent,
or creates a new `AGENTS.md` with `# Agent instructions` and `## Lessons`. The
card says what the current runtime is known to read. The rule is instruction
text and carries no additional authority.

A local window edits the proposed line, previews the exact diff, then chooses
**Apply** or **Dismiss**. Apply is refused in Plan. The host checks the current
binding, file identity and reviewed contents again before committing the
confined edit. A changed file requires a fresh review and a duplicate rule is
refused. Edits preserve the original bytes outside the inserted line and its
section separators. This action is local, and protected files, runtime homes,
links and server Project roots are outside its write boundary.

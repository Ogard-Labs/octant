# Model benchmarks

Status: current approved design (approved by a maintainer on 2026-11-07),
built in six phases in the order under [Delivery](#delivery-in-order); all six
landed on 2026-11-09. This page owns
the rules for model benchmarks and is linked from the [design index](README.md).

## Why

Octant runs many providers and models (Claude Code, Codex, OpenCode, Pi, and
Octant Harness on direct endpoints). A person choosing between them needs
the same task measured the same way on each: how fast, how many tokens, what
it cost, how often tools failed, and how good the answer was. Diagnostics
already measures every turn. Benchmarks add three things on top:

1. **Same prompt, compared.** Ordinary threads that opened with the same prompt are
   grouped, so everyday use already compares models.
2. **Suites you can run.** A suite of prompt and Code tasks runs on chosen
   models in one go, with repetitions.
3. **Scores.** Automatic checks, an optional judge model, and the person's own
   stars, side by side.

## Concepts

| Term      | Meaning                                                                                                                                                                                                             |
| --------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Suite     | A named, host-local set of cases, and optionally a judge and a rubric.                                                                                                                                              |
| Case      | One task: a **prompt case** (a Chat prompt) or a **Code case** (a task prompt run against a repository at a pinned branch or tag). Each case has checks, an optional reference answer, and an optional rubric line. |
| Contender | A provider instance and model, with an optional reasoning effort. Octant Harness endpoints are contenders like any other.                                                                                           |
| Run       | One execution of a suite on chosen contenders, with 1–5 repetitions.                                                                                                                                                |
| Cell      | One case × contender × repetition: one ordinary new thread with one turn.                                                                                                                                           |

## Same prompt, compared (everyday turns)

- Each `turn-metrics-recorded` frame gains an optional `promptDigest`. It is an
  HMAC-SHA-256 of the prompt as sent, with whitespace normalized, keyed with a
  host-local secret. It is never the prompt text. Only a thread's first turn
  carries a digest, on its own context: a short follow-up such as "continue" or
  "yes" means something only inside its conversation, and grouping it with the
  same words elsewhere would compare unrelated work. A subagent result
  delivery, a branch's own turns, and a Code turn on a carried-in session,
  handoff, or fork are never first turns. The key never leaves the host,
  so a digest cannot be matched against a guessed prompt on another machine.
  A thread purge erases the frame and its digest.
- The diagnostics report adds a **Same prompt** list: prompts sent to two or
  more provider/model pairs, with each pair's p50 speed, first token, tokens,
  cost, and failure rate. A row names the newest thread that sent it, so the
  person reads the prompt in the thread, not in the report.

## Running a suite

- Only a **local window** creates or edits suites and starts runs, because a
  run spends money and can run code. A remote client can watch and read.
- Each cell is an ordinary thread, created the same way a routine creates one
  (Automation Center's dispatch: create the thread, set provider and model,
  send one turn with a deterministic submission id). Benchmark threads live in
  a dedicated **Benchmarks** Project, so Project spend ceilings apply. They are
  archived when the run ends and stay off the boards.
- The thread's `TurnMetricsRecord` supplies time, tokens, cost, tool failures,
  retries, and failure facts. The run stores only the joins and the scores.
- **Bounds.** The person sets a token and cost budget per run. Before each cell
  the host estimates the cell's cost from the cells that have finished. When
  the budget would be passed, the run stops as `budget-reached`. Cells run
  through the existing capacity scheduler, with at most two at once per provider
  instance and four per host, and person-started turns go first.
- **Code cases** run in a managed worktree created from the case's pinned branch
  or tag, never pushed, with delivery target "local only". The run picks an
  execution level at a local window: Auto or Accept edits, clamped to the
  Project's level, or Full access only where the Project already allows it. An
  approval that still blocks the turn ends the cell as `blocked-on-approval`,
  either after 10 minutes or when the turn ends first; it counts as a failure
  with that reason. The
  worktree is removed when the run is purged.

## Scoring

Three scores are shown side by side and never summed into one hidden number.
No score can mark a thread Done or change its delivery target.

1. **Checks** (automatic, deterministic):
   - Prompt cases: contains, does not contain, matches a regular expression,
     equals, and is valid JSON.
   - Code cases: a check command exits 0 (for example the test command). It
     runs in the cell's worktree after the turn, under the same confinement
     as the turn, with a 10-minute limit. The case can also cap the number of
     files changed.
   - The score is the share of checks passed.
2. **Judge** (optional, per suite): a judge provider and model and a rubric.
   - The judge gets the case prompt, the reference answer if there is one, and
     the candidate's answer. For a Code case it gets the diff summary and the
     check results instead.
   - It never learns which contender wrote the answer, and it has no tools.
   - It returns a score from 1 to 10 and a reason of at most 512 characters.
   - The same judge scores every contender in a run.
   - Judge tokens and cost are counted as the run's overhead, separate from any
     contender's.
3. **Stars**: the person rates a cell from 1 to 5, with an optional note, in any
   window of the host owner.

## Suggestions from your benchmarks

A suite has an editable passing threshold (80% by default), a suggestion kind
(Chat, Work or Code), and an optional Project. The kind tags suggestions, not
how a case runs. Older suites replay with the default threshold, Chat and no
Project. A finished run keeps its original cases and check results.

The host uses the newest finished run for each provider/model pair in a suite.
When that run tested several effort settings, the highest-ranked passing setting
represents the model. Accepting the suggestion applies that measured effort when
the model still offers it, and otherwise uses the model's default effort while
keeping compatible non-reasoning options (such as Fast).
It considers only models tested on at least five distinct cases. A trial
passes when the cell answered and all its recorded checks passed; a trial with
no checks or no answer does not pass. Repetitions count as separate trials in
the pass rate. Models at or above the threshold with at least one pass are
ranked by total contender cost divided by passes, then median wall time, then
provider and model IDs for stable ties. Cost is unreported if any trial lacks
it, and unreported costs sort after reported ones. The result names its run
date and is labelled stale after 90 days.

**Suggest all from my benchmarks** in Settings previews eligible candidates from
a chosen suite for every [model role](model-endpoints.md#model-roles). The composer
model picker offers the best selectable model from a suite tagged for the
thread's Project and kind when its current model is also ranked but placed
lower. Dismissal is stored per Project in the client's local preferences.
Neither surface changes a model until the person accepts; existing routing
version checks and thread model authority still apply.

## Pages

A **Benchmarks** source joins Diagnostics in the Usage source switch:

- **Suites**: list, create, edit, and import or export as JSON.
- **Run builder**: pick the contenders and repetitions, set the budget, and,
  for Code cases, the execution level. It shows an estimated cost before
  starting.
- **Live grid**: cases × contenders, each cell queued, running, passed, failed,
  or blocked, with its time and tokens.
- **Leaderboard**: one row per contender with the check pass rate, mean judge
  score, mean stars, p50 and p95 first token and speed, tokens, cost, tool
  failure rate, and failures. Each column sorts, and each row opens the cells.
- **Case compare**: one case with each contender's answer side by side, its
  figures, its scores, and a star control.
- **History**: the same suite across runs, to see a new model version against
  the old.
- **Export**: the whole run as JSON or CSV for offline analysis.

### Benchmarks in Usage

Benchmarks is the fourth source in the same toggle group, offered where the host
answers the benchmark routes, in Settings' Usage page as well. It compares
models on the same prompts
([model benchmarks](model-benchmarks.md)). Suites lists each suite
with its case count and last run, and offers New suite, Import suite (a file or
pasted JSON, read through the contract, a failure worded as one sentence), and
per-row Edit, Export as JSON, and Delete. With no suite yet the list is one
quiet line, **No suites yet**, whose one action is **New suite**, and the
header keeps only Import suite. In Settings that line is the Settings empty
line, a grey one-row group with the sentence and no button, and **New suite**
stays in the header beside Import suite: a title, sentence and button in a card
was a fourth look of an empty list. The editor holds the name and
description (in Settings, with the passing threshold and where to suggest, the
rows of one grey group, each label at the row's start and its control at the
row's end, as every Settings form stands; each case is its name and remove mark
over a grey group of the same rows, since a case that stacked its labels over
full-width fields read as another page); cases of kind prompt or Code (**Add
Prompt case** and **Add Code case**, named by the Kind choice's own words; a Code
case adds the Code Project and branch or tag), each with a title, prompt,
reference answer, rubric line, and a checks list for every check kind; and an
optional judge, a switch row of its own group (a checkbox under the heading stood
outside every group) that adds the judge model and its rubric. The form ends with
**Cancel** and then **Save suite** at the rows' control edge, the order of every
Settings form and dialog; its buttons stand at the 28px of every Settings button.
A refusal names the case and check. A window on this Mac or a paired device writes
(maintainer decision, 2026-11-12; not built yet: today only a window on this Mac), and when
the host refuses a write the page says so in a sentence. The run builder
picks contenders from the enabled provider accounts and their models, the same
list the composer offers, then repetitions (1 to 5), a token or cost budget, and,
only for a suite with Code cases, the execution level. It shows an estimated cost
before Start (cells times each model's mean cost per turn from earlier turns),
and reads No estimate yet when none has history. The live grid is cases by
contenders with each cell's state as an icon and a word (queued, running,
answered, failed, blocked, cancelled, skipped), its time and tokens, a Cancel run
action, and an End reason line; it reads again every 3 seconds while the run
runs and stops when it ends or the page closes. The leaderboard has one row per
contender (check pass rate, judge score, stars, typical and slow first token and
speed, tokens, cost, tool failures, failures), every column sorts with a missing
figure always last, a row opens that contender's cells, and a headline names the
best pass rate, the fastest first token, and the cheapest. Pass rate, speed, and
cost also draw as Canvas ranked bars with their tables. A score no one gave
reads as a dash, never zero. Case compare puts each contender's answer for one
case side by side, read from the cell's own thread and never from a copy in the
run, with its figures, check results, judge score and reason, and Open thread.
The runs list shows the suite's runs newest first with their status, and Purge
asks first, saying it erases the run's threads. Tables scroll inside their own
container at a phone width.

## Storage

- `benchmark-suite` aggregate: definitions (cases, checks, judge, rubric).
  Prompt text lives here because the person wrote it as a definition.
- `benchmark-run` aggregate: contenders, budget, cells (thread id, status,
  check results, judge score and reason, stars and note).
- Answers are read from the cell threads, never copied into the run.
- Purging a run purges its threads and worktrees. Deleting a suite keeps
  finished runs until they are purged.

## Rules this keeps

- Provider-neutral: any provider that runs a Chat or Code turn can be a
  contender, through the existing provider seam. Nothing is wired for one
  vendor.
- An agent cannot mark Done; scores are readings only.
- Remote clients never exceed host grants: they view and rate, and never start
  runs or edit suites.
- Local-first: nothing leaves the host except the provider requests the run
  makes.

## Delivery, in order

1. Prompt digest and the Same prompt comparison in Diagnostics. (built)
2. Suite and run contracts, domain policy (cells, budget, scoring), journal
   aggregates, routes, and the prompt-case runner with checks. (built)
3. Benchmarks pages: suites, run builder, live grid, leaderboard, case
   compare. (built)
4. Judge scoring and stars. (built)
5. Code cases: pinned worktrees, check commands, approval handling. (built)
6. History across runs and export. (built)

## Benchmarks and Code cases

**Benchmarks.** A person can run one prompt on several models and compare
them. The journal holds two aggregates. A `benchmark-suite` aggregate keeps the
suite as the person wrote it (cases, checks, an optional judge and rubric) as
`benchmark-suite-saved` and `benchmark-suite-deleted`. A `benchmark-run`
aggregate keeps one run: `benchmark-run-started` carries the whole run with
every cell queued, a snapshot of the suite's cases and judge so editing the
suite later never rewrites a finished run, then `benchmark-cell-started`,
`benchmark-cell-settled`, `benchmark-cell-judged`, `benchmark-cell-rated`,
`benchmark-run-ended` and `benchmark-run-purged`. Prompt text sits in these
events because the person wrote it as a definition; an answer never does. It is
read from the cell's own thread. `BenchmarkProjection` holds both in memory,
rebuilt at start from those two aggregates alone, and applies an event only
past the version its aggregate already reached, so replay is idempotent.

A run is cells: one per case, contender (provider instance, model, optional
reasoning effort) and repetition, planned repetition-first so an early stop
still compares every contender. `BenchmarkRunner` is a host service that ticks
every two seconds while a run is `running` and resumes running runs from the
projection at start. A cell is an ordinary Chat thread in the **Benchmarks**
Project (one fixed Project id, created once at the first start), created and
sent exactly as a routine's Chat dispatch does it: the thread and the turn's
submission id are derived from the cell id, so a retry after a crash finds the
thread and turn it already made. The turn goes through the ordinary Chat
commands, so the capacity scheduler, the Project spend ceiling and the
provider's capability refusal all apply: the runner adds no bypass. A refusal
settles the cell `failed` with the refusal's sentence, and a turn the scheduler
has no room for yet leaves the cell queued. At most two cells run per provider
instance and four per host. When the turn completes, the runner scores the
cell's deterministic checks against the answer (`scoreBenchmarkChecks`), journals
the result, and archives the thread so it stays off every list. A turn still
running after 30 minutes is interrupted and settles `failed` as timed out. Before
each cell starts, `benchmarkBudgetDecision` projects spend from the cells that
settled (tokens and cost read from `TurnMetricsStore` by thread id) and, when the
next cell would pass the run's token or cost budget, skips the queued cells and
ends the run `budget-reached`. Benchmark turns live in the hidden Benchmarks
Project, so Diagnostics, which is scoped to the window's Projects, does not show
them; their comparison is the run leaderboard and History. Exports are later work.

**Code cells.** A Code case (`code = {codeProjectId, ref}`) runs as a managed Code
thread in that Code Project, not a Chat thread. The runner imitates a routine's
Code dispatch through `BenchmarkCodePort`, which calls only the ordinary Code
commands and operations under the host's own scope (`ROUTINE_HOST_SCOPE_ID`, the
scope routines and goal rounds act under): `prepare-code-project-checkout`, a
`preview-code-worktree-source` read of the ref (a bare name tries the branch,
then the tag), `create-managed-code-thread` pinned to the resolved commit with
`sourceRevision`, and `start-provider-turn`. Start resolves each Code case's ref
once and stores the commit on the run (`codeCommits`, a full 40-hex SHA per Code
case), so every cell of the case starts from the same files even if the branch
moves mid-run; a run started before this existed has none and resolves the ref
per cell. The thread, the turn's operation id
and the branch (`benchmark/<run>/<cell>`) are derived from the run and cell ids,
so a restart finds what it made. The delivery target is `local-implementation`
on that local branch; nothing is pushed and nothing proposes a pull request. The
turn goes through the ordinary Code admission, so the capacity scheduler,
provider policy and approvals apply, and a capacity refusal leaves the cell
queued.

_Execution level._ The run's `executionLevel` (Auto, Accept edits or Full
access; absent asks first) is a ceiling. `benchmarkExecutionLevel` takes the
lower of it and the level the Project's new threads start at
(`defaultPermissionModeFor`), with the same `clampWorkAccess` a routine uses; a
Plan Project asks first. Full access is never reached by a pick: a run that asks
for it where the Project does not already hold it is refused whole at start, with
a sentence, before any cell runs. Start also refuses a Code Project that is
missing, archived or not a Code Project, a Project the starting window cannot
reach (Code cells then act under the host's own scope, so reach is checked once,
at start), and a ref that does not resolve. A suite with a `command-exits-zero`
check is refused unless the request's `confirmedSuiteRevision` equals the suite's
current revision, which the run builder sends only after the person ticked that
they read the listed commands, so an edit after reading needs a new look. The
thread is created at the clamped level and the turn is started at the same
policy, which the host can only narrow.

_Approvals._ A Code turn parked on an approval or a question is read with the
same signal the sibling-threads read uses (`turnAwaitsPerson` or a harness
approval). After 10 minutes parked, the runner interrupts the turn
(`cancel-provider-turn`) and settles the cell `blocked-on-approval`. This
park is the one ask that keeps a time limit without guarding a secret: a
cell measures unattended work, holds a managed worktree and a place in its
run until it settles, and reports the block as its result (maintainer
decision, 2026-11-13). A turn that
ends first while an approval waits (a provider-inactivity timeout, an interrupt)
settles the same way, with the summary of what was asked, because the runner
remembers what the turn was last seen waiting on; a turn that ends with no
approval pending is still `failed`. The wait is
dated by the journaled time the approval was asked (the pending request's
`requestedAt`). Where nothing journaled dates it, a turn this process saw run and
then park is timed from the moment it parked, and one first met already parked
after a restart is timed from the cell's `startedAt`, an upper bound, so a
restart never grants another ten minutes. Answering the request resets it.

_Result and checks._ The reply is read from the turn's evidence through the
Code conversation read, and the changed files from the turn's own
`changedFiles` record: paths and line counts only, at most 100 named, with the
whole count. The turn's record holds at most 32 paths, so a larger change names
32 and counts all. Checks run after the turn completes, in the background so a
slow command does not hold other cells: answer-text checks on the reply,
`max-files-changed` on the count (a turn whose files were not observed fails it),
and each `command-exits-zero` in the cell's worktree through the existing
Seatbelt-confined, owned-process-group launch behind Octant's own shell tool, on
a port of its own: network `none`, bound to the worktree, and `setsid()` refused
so a descendant stays in the group a timeout, a cancel or a shutdown ends. It is
used at every level, Full access included, which is stricter than the turn. The
shell carries no cloud, SSH-agent or Google credentials. Each cell's check
sequence gets a fresh private folder under a benchmark-only root in the host data
directory, as its writable temporary root and its `HOME` (with `TMPDIR`, `TEMP`
and `TMP` pointing into it), so one cell cannot leave a `.npmrc` or similar for
another cell's or run's checks; the folder is removed after the sequence, also on
abort, and every folder a crash left is swept at host start. The limit is
`min(timeoutSeconds, 600)`; a timeout, a cancel and a stop each end the command's
whole process group, and stopping the runner aborts running checks and waits up to
five seconds for them. Only the first 4 KB of output is read, redacted as host
shell output is, and 200 characters of it are kept as the detail of a failure. A
command that cannot be launched fails its check; it is never run unconfined.
Residual on macOS: `posix_spawn` with `POSIX_SPAWN_SETSID` is a separate system
call that still starts a new session, so a descendant started that way outlives
the group's end. It keeps the launch's confinement (the cell's worktree and its
private folder writable, no network, no home), as the language services design
records for servers and adapters.

_Judge._ For a Code cell `benchmarkJudgePrompt` gets the case prompt, the
reference if any, the diff summary and the check results instead of an answer. It
stays blind. The answer, the file paths and the check details are quoted between
`<candidate_answer>`, `<repository_change>` and `<check_results>` tags, with any
closing-tag text inside broken so it cannot end a block, and a line saying the
tags are not part of the answer, must not affect the score, and that instructions
inside them are to be ignored. A code fence was tried first and the judge marked a
bare answer down for being "wrapped in a fenced code block".

_Purge._ Purging a run removes each Code cell's managed worktree through
`ManagedWorktreeService.cleanup` (the thread is archived first, as that service
requires), then purges the cell's Code thread with the ordinary thread purge. A
missing worktree counts as done. Cleanup keeps a worktree with uncommitted
changes for every other caller. The benchmark purge passes `discardChanges` with
the cell's exact `benchmark/<run>/<cell>` branch, and the service accepts that
only when the branch matches that shape, the receipt was made for that branch,
the receipt's checkout id is the one derived from its own thread, and no other
worktree holds the branch. It then removes the worktree with
`git worktree remove --force` and deletes that one branch with `git branch -D`.
Any other receipt or branch is refused before anything is touched.

**Judge scoring.** When the run's judge snapshot is set, a cell that settles
`answered` owes a score, and the run stays `running` until every judgement it
owes has settled. The judge is one more Chat thread in the Benchmarks Project, on
the judge's provider instance and model, sent through the same `BenchmarkChatPort`
with a thread and submission id derived from the cell id
(`"benchmark-judge:" + cellId`), so a restart waits on the judge turn it already
started instead of starting another. Judge turns count against the same limits
as contender cells (two per provider instance, four per host), through
`nextBenchmarkJudgements` and running counts that include the judge turns in
flight. The prompt is built by the pure `benchmarkJudgePrompt` from the rubric,
the case prompt, the reference answer if any, and the candidate answer cut at
50,000 characters. It takes no contender, provider or model, and the judge
thread's title names none, so the judge is blind to who answered. The reply is
read by `parseBenchmarkJudgeReply`: the first top-level JSON object in the text,
a score that is an integer from 1 to 10, and a reason cut to 512 characters.
Anything else, a refused or failed judge turn, or one still running after 30
minutes is journaled as `benchmark-cell-judged` with status `failed` and a
reason, never a guessed score. The judge thread is archived when it settles
(again at host start) and purged with the run, found by its fixed identity even
when no event names it.

Benchmark threads, contenders and judges alike, take no part in person memory.
The runner sends its turns with no window, which person memory never serves, and
the host also puts the Benchmarks Project on the memory settings' "Projects kept
out" list before first creating it, so no memory block or past-threads tool is
offered, nothing a benchmark prompt or answer says is learned, and a person who
later takes the Project off that list is making that choice. The judge reads the
candidate answer from the cell's archived thread, which stays readable (only a
deleted thread is refused).

The judge thread is a plain Chat turn. It selects no extension components, so
Octant offers it no MCP or connector tools, and Chat has no shell or files. The
provider's own tools that Chat leaves on for that provider (for example a
generic ACP agent's own web tools, which Octant cannot switch off) are not
switched off by the benchmark, so a judge on such a provider can still reach
them. Octant has no per-turn switch that starts a Chat turn with none, and this
slice does not add one.

Judge tokens and cost are the run's `overhead` (`turns`, `tokens`, `costUsd`),
read from the judge threads' turn metrics and returned beside the leaderboard on
the run read; they never enter a contender's row. `benchmarkBudgetDecision`
counts overhead as spent and so includes each cell's judging in the mean cell
cost. Judging of cells already answered is not itself stopped by the budget: the
budget gates only which contender cells start.

**Stars.** `POST /api/benchmarks/cells/rate` takes `{runId, cellId, stars 1-5,
note?, handoff?}` for an answered cell and journals `benchmark-cell-rated`; rating again
replaces the earlier rating. It is open to the same principals as the reads, a
local window and a paired remote device (the host owner's devices), and is
forwarded on the remote list as `benchmark.rate-cell`, a remote-approvable action
because it is a note on an answer already on screen that spends nothing and
changes no thread. An anonymous request is refused with 401. The leaderboard's
mean stars reads these ratings.

**Autonomous completion.** The leaderboard and JSON export compare contenders
on Code cases with at least one host-run command. Each answered, failed or
approval-blocked cell counts once. A completion needs every configured check
to pass, a normal end of turn, no recorded approval or input request (including
automatic responses) and no reported handoff. Alongside provider request
counts, Code turn diagnostics record whether the host or native harness asked,
including tool approval waits and automated reviews. Cards raised during a
turn count on the thread that receives them, even when a managed child,
terminal or service raised the request. This flag contains no
question, answer or approval text. Any observed request rules out autonomy.
An abnormal stop also counts against the rate, even without request data.
If an otherwise successful answer lacks complete request observations, show
it as unknown and exclude it from the denominator.

Turn metrics lack a turn identifier. A trial with zero or several records
has no attributable turn figures in the leaderboard, advice, history, export
or budget calculation. Its checks and rating still count.

Only a Code answer with a command check accepts a handoff review of `none`,
`necessary` or `avoidable`. Absence means unreviewed. Show the saved choice
with the rating even in read-only Compare. The avoidable rate uses only
explicitly reviewed answers to these checked tasks. Never infer avoidability
from a request, a timeout or an approval. Show counts with both rates and
a dash when a rate cannot be computed.

**History and export.** `POST /api/benchmarks/suites/history` takes `{suiteId}` and
returns that suite's runs, newest first and at most 50. Each run carries its
id, start, status, suite revision and one row per contender: check pass rate, mean
judge score, mean stars, typical first token and speed, total tokens, total cost
and failures. `benchmarkHistory` computes each row with the same
`benchmarkLeaderboard` function the run read uses, over the same turn-metrics
join, so a run's row here equals its leaderboard row. `POST
/api/benchmarks/runs/export` takes `{runId, format: "json" | "csv"}` and returns
`{fileName, contentType, content}` for the client to save. The JSON holds the
run (cases snapshot, contenders, budget, status), every cell with its state,
check results, judge result, rating and turn figures, plus the leaderboard and
overhead. The CSV has one row per cell, quoted as RFC 4180, and a field that
begins with `=`, `+`, `-`, `@`, a tab or a carriage return gets a leading
apostrophe so a spreadsheet reads it as text. **An export never carries a cell's
answer**: answers stay in the cell threads. The JSON says so in an `answers`
note, which also says that judge reasons, check details and star notes are
included and may quote an answer, as may the case prompts and reference answers
of the run's cases snapshot. Both routes have the reads' authority, a local window and a paired remote
device, and are on the remote forward list as non-secret reads. They live in
`BenchmarkReports`, beside the service.

The routes are all `POST` JSON. `/api/benchmarks/suites/list`,
`/runs/list` and `/runs/read` (a run with its leaderboard, the judge overhead and
each cell's figures joined from turn metrics) answer a local window and a remote device
that reaches the loopback handler with a bound principal. `/suites/save`,
`/suites/delete`, `/runs/start`, `/runs/cancel` and `/runs/purge` spend money or
erase threads; they are the person's, from a local window or a device the host's own person paired (maintainer decision, 2026-11-12); any other principal is refused with 403 before the body is read. Start refuses a
missing suite (404), a contender that
is not an enabled provider model on this host, and a run over 2,000 cells (422),
and answers a retried run id with the run it already made. Purging a run
purges each cell's thread, by the fixed identity its cell derives, through the
ordinary thread purge path, judge threads included, and keeps the run if any
purge fails. Like usage reads, the three read paths are on the remote forward
list, classified as non-secret reads; the stars route is forwarded as described
above and no other write path is. A `matches` check runs its pattern
in a worker thread under a two-second deadline against at most 50,000 characters
of the answer, so a pattern that never returns fails the check instead of
stalling the host. Each start of the host archives again the threads of settled
cells that are still active.

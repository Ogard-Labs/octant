# Review flows

Status: Built. Every slice under [Delivery](#delivery) is built, and each
slice's rules are in the specifications that own them. Maintainer decisions of
2026-12-23 are marked in place, and the build took the first option of each
[decision it was left](#decisions-taken).
Size: Medium. One settings document, one context block, one input each on
`start` and `delegate`, a name on a model role, a helper's route across
providers, a coordinator's own model choices, a thread's helper choice, and two
Settings pages.
Owner: maintainer · Started: 2026-12-23

This topic specification owns review flows: the stages a person wants a kind of
change to go through, which model role does each stage, and how that reaches a
thread as guidance. It also says where model roles and flows apply, which
models a helper may run on, and the choices a coordinator and a thread keep
for themselves. The owning specifications hold each rule:
[Model endpoints](model-endpoints.md#model-roles) for model roles,
[Managed agent runs](agent-runs.md#delegation-and-managed-child-runs) for
helpers, [Coordinator threads](coordinator-threads.md) for coordinators and
workers, [Octant instructions](octant-instructions.md) for the texts a person
writes, and [Settings](settings.md) for the pages.
[What each slice updated](#what-each-slice-updated) names every specification
the build changed.

## Why

[Model roles](model-endpoints.md#model-roles) say which model does a job.
Nothing says which jobs a change gets. A person who wants a second reviewer
from another provider on anything that touches money, or a browser check on
anything visible, writes that as prose in Orchestration or in an instruction
file, and the coordinator reads it as prose. The rule cannot be seen at a
glance, and it is not tied to the roles it names.

A flow states the same rule as structure: a name, when it applies, and an
ordered list of stages that each name a role. The roles stay where they are, so
one role serves several flows and a change to its models reaches all of them.

Four decisions shape the design (maintainer, 2026-12-23):

- **Guidance first.** The host tells the thread what the person wants and
  checks nothing. A gate was considered and left for later: the host cannot
  tell a trivial change from a sensitive one, so either the agent classifies
  its own work and can pick the lightest flow, or the person classifies every
  request. A gate would also be a new restriction with Strict off.
- **Roles and flows belong to coordinators.** A thread a person starts works
  as its provider works: its helpers run on the thread's model unless the
  person or an instruction file names another. A person who asks one thread
  for a change did not ask Octant to pick other models for it. Roles and flows
  apply where the person asked for orchestration.
- **A role's model runs a helper, whatever its provider.** A check is done by
  the model the person chose for it. Today a helper with no named model can run
  only on an Octant Harness endpoint
  ([Which models a helper may run on](#which-models-a-helper-may-run-on)).
- **The person's instruction files come first.** A repository that says how its
  changes are reviewed keeps saying so. Flows apply where the files are silent.

## Beside what exists

| Feature                                       | What it is                                              | Who drives it            | Enforced by the host |
| --------------------------------------------- | ------------------------------------------------------- | ------------------------ | -------------------- |
| [Model roles](model-endpoints.md#model-roles) | Which model does which job                              | The host, at a start     | Yes                  |
| Review flows                                  | Which stages a kind of change gets, and each one's role | The agent that builds it | No                   |
| [Orchestration](octant-instructions.md)       | Free text for a coordinator                             | The coordinator's agent  | No                   |
| [Playbooks](coordinator-threads.md#playbooks) | A saved plan with typed step results, per Project       | The coordinator's agent  | Results and order    |
| [Workflows](workflows.md)                     | A script of steps                                       | The host                 | Yes                  |

A flow is neither a playbook nor a Workflow, and makes neither. It has no run
and no state: only its settings, and the name of the flow a worker was started
with.

Rationale for the name: "Flows" alone reads as Workflows, which is another
feature. Each flow is mostly the review a change gets, so the section is
**Review flows** and a single one is a flow.

## What a flow is

- **A flow** has a name, one line saying when it applies, and one or more
  steps in order. Names are unique without regard to case, because the person
  and an agent both name a flow in words.
- **A step** holds one or more stages that run side by side. A step with more
  than one stage is how two reviews run at once. How many steps and stages a
  flow may have is a bound the person sets, below.
- **A stage** is one of three kinds:
  - **Build**: the work itself. A flow has exactly one, alone in its step. It
    names one of the worker roles Quick edit, Builder or Hard problems.
  - **A check by a role**: a name, a model role, and an optional note saying
    what to check. It may name any role that does agent work: Scout, Quick
    edit, Builder, Hard problems, Reviewer, or one of the person's other
    roles. Four roles are never offered: Sees images and Advisor do other
    jobs, and Planner and Small jobs are roles Settings itself hides.
  - **A check by the lead**: a name and an optional note. The thread the
    person talks to does it itself: the coordinator, not its worker.
- **The default flow.** One flow is the default, used when no other clearly
  fits. The first flow made is the default until the person makes another one
  the default, and the examples bring their own (Normal). Deleting the default
  makes the first remaining flow the default.
- **Other checks** stand outside the flows: a name, one line saying when to use
  it, and a role. The builder uses one when its line applies, whatever the
  flow.
- **No flows, no guidance.** A host with no flow sends nothing and behaves as it
  does today. Octant ships none; Settings offers examples the person may accept
  ([Settings](#settings)).

Bounds are settings. None protects a hard line, so under the
[unattended-work rule](approvals.md#guardrail-levels-and-strict) each is a
default the person can change, with no ceiling, as the playbook bounds are
([Coordinator threads: Playbooks](coordinator-threads.md#playbooks)):

| What                                    | Default          | Why it has one                                                   |
| --------------------------------------- | ---------------- | ---------------------------------------------------------------- |
| Flows                                   | 12               | An agent chooses among them from one line each                   |
| Steps in a flow                         | 8                | The strip stays readable in Settings                             |
| Stages in a step                        | 3                | A step is one column of the strip                                |
| Other checks                            | 8                | As for flows                                                     |
| The whole block as a thread receives it | 6,000 characters | Between Orchestration's 4,000 and the 8,000 of Your instructions |
| Fixes after a failed check              | 1                | A second failure more often needs the person than another round  |

- **Where they are kept.** The six bounds and **Use flows in** are fields of
  the flows' own record and are saved with it through its one versioned
  command ([Authority](#authority)), so a document and its bounds never
  disagree. An absent field reads as its default.
- **The first five bound what is saved.** The server checks a save against the
  bounds in the document being saved. A save that grows a count or the block
  past its bound is refused and names the bound. A save that lowers a bound
  below what is stored is accepted and removes nothing: what is over the bound
  cannot grow, and the block is still sent whole. The block is measured in its
  longest framing ([What a thread is told](#what-a-thread-is-told)).
- **The sixth is a sentence.** It is how many times the block tells a builder
  to fix and rerun a check that failed, from 0, which reports the failure at
  once. The host counts nothing: it is guidance like the rest of the block.
- **The block's size** shows beside the section's title once it passes half
  its bound.

Fixed sizes and their reasons. Each protects stored data or the turn's context,
not a hard line: a flow's, stage's or check's name is at most 40 characters,
because it is shown in a stage box and a row label and a flow's name is
journaled on every worker started with it; a "when" line is at most 120
characters and a stage's note 160, because each is journaled with every save
and carried in the block of every session that reads it.

## The roles a stage names

- **A flow holds no models.** A stage names a model role by the id Settings
  stores it under. The role's models, their order, the reasoning level and the
  role's two choices stay in [Model roles](model-endpoints.md#model-roles).
- **One role, several flows.** Changing a role's models changes every stage
  that names it. Settings says so wherever a role is edited from a stage.
- **An empty role** resolves as it does today: it uses Builder's list.
- **A role that is gone.** Flows and model roles are separate records, so a
  role can be removed while a stage names it. Such a stage is then a check
  with no role: Settings marks it "Choose a role", and the block tells the
  builder to delegate it without one. Removing a role in Model roles names the
  flows that use it in its confirmation.
- **New roles.** A person makes a role from a stage's role select
  ([Settings](#settings)). Today a role outside the built-in ones can be saved
  only from the CLI, and shows under its id. A role gains an optional name of
  at most 40 characters (`label` on the slot, absent reads as the id), so
  "Live QA" does not read as `live-qa`. Stored settings decode unchanged.
- **A new role's id** comes from its name: lowercased, with every run of other
  characters turned into one hyphen and hyphens trimmed from both ends. A name
  that leaves no id starting with a letter, or whose id a role already has (a
  built-in one included), is refused under the name field. The id never
  changes afterwards: renaming a role changes only its name.

## Where roles and flows apply

- **A coordinator and its workers.** Model roles and flows apply to every
  thread that reads as a coordinator (a named coordinator, the
  [Project conversation](coordinator-threads.md#project-owned-conversation),
  and a designated planner), to the workers it starts, and to the helpers of
  both. A worker's model comes from the roles as it does today. A helper
  started with no named model is routed by the role for its job, and a check
  by the role its stage names. For model roles a Work Project's coordinator
  and the workers it starts count too; flows are for Code. A worker is known
  by the lineage the host recorded at its start, so a worker on a linked
  computer follows that computer's own settings: it reads there as a thread a
  person started.
- **A thread a person starts.** By default neither applies (maintainer
  decision, 2026-12-23). The thread runs on the model picked in its composer,
  and a helper started with no named model runs on that same provider, model
  and options. It gets no flows. The person steers a helper in their own words
  or by tagging a model, a provider or a computer in the message
  ([Thread view: Choosing a subagent model in a prompt](thread-view.md#choosing-a-subagent-model-in-a-prompt)),
  and their instruction files and the provider's own subagent definitions
  apply as they do in the provider's own app.
- **Three settings open them to those threads.** In Model roles, **Agents in
  threads you start** is **Thread's model** (the default) or **Model
  roles**, for every such thread. **Choose agent models per thread** (off by
  default) lets one thread differ ([A thread's helper choice](#a-threads-helper-choice)).
  In Review flows, **Use flows in** is **Coordinator threads** (the default) or
  **Every Code thread**; a thread the person starts then reads flows only while
  its helpers use model roles, since flows are part of the same logic. All are
  a person's choices with no authority, read at each start.
- **What does not change.** A provider's own subagents are never routed by
  roles. Octant Harness's own model calls (a summary, an image description,
  the Advisor) keep their roles in every thread, since they are not helpers.
  With no roles set up no helper is routed by a role, and each takes its
  thread's model
  ([Which models a helper may run on](#which-models-a-helper-may-run-on)).

This changes built behavior. Today a helper started with no named model is
routed by model roles once they are set up, in any thread. After this, a host
that set up roles keeps them for its
coordinators, and helpers of threads the person starts return to the thread's
model until the person chooses **Model roles**. A stored setting with no
value reads as the default, and the release that lands the change says so. The
next section changes which models such a helper may run on.

Rationale: model roles and a person's instruction files can name different
models for the same job, and a provider's own subagents never follow roles, so
in an ordinary thread two systems answered one question. Giving ordinary
threads to the provider and coordinators to Octant leaves one answer in each.

## Which models a helper may run on

A helper is a managed child run on its own provider's runtime, and one started
with a named model already runs on any enabled provider
([Managed agent runs](agent-runs.md#delegation-and-managed-child-runs)). A
helper with no named model does not. This section lifts that for helpers
(maintainer decision, 2026-12-23), and changes built behavior:

- **Today.** Such a helper is routed by Octant Harness's own resolver, which
  picks only harness endpoints: it steps past a role's model of any other
  provider (`not-harness-runnable`,
  [Model endpoints: Model roles](model-endpoints.md#model-roles)). With no roles
  set up the helper takes its thread's model only when that is a harness
  endpoint. In a thread on another provider it is refused, and the thread's
  agent must name a model.
- **Routed by a role.** The walk of the role's list judges each model as a
  named target is judged: ready, allowed by the Project's policy, carrying
  Octant's tools at the helper's level, and offering the reasoning level asked
  for. A model of any enabled provider that passes may run the helper. One that
  fails is stepped past with its reason in the journaled route decision, and
  the role's breaker, cooldowns and two choices apply as today.
- **On the thread's model.** A helper that takes its thread's model takes it
  on any provider, judged the same way. One that cannot run is refused with
  the reason, and the thread's agent may name a model.
- **What keeps today's rule.** The model calls Octant Harness makes itself:
  the Advisor, and a harness thread carrying on with Builder once its own
  model stopped. The harness runs those, and still steps past a model it cannot
  run. A summary, an image description and repository lessons keep their own
  checks, which this does not change.
- **A runtime that cannot carry Octant's tools** starts no helper and is no
  helper's target, as today.

Rationale: a role may hold any provider's model since 2026-11-15, for
coordinator workers. A person who made a subscription account's model the
Reviewer would find "Diff review by Reviewer" skipping it for a harness
endpoint further down the list, or refused where the role holds none, though
the same model runs the same helper when the agent names it. The rule keeps
the harness from running what it cannot run, and a helper is not run by the
harness.

## Who runs a flow

- **The coordinator chooses.** For each task that changes files it picks the
  flow that fits, or the one the person names, or the default, and passes the
  flow's name to `start` ([Naming a flow and a role](#naming-a-flow-and-a-role)).
  The worker's model comes from the flow's Build role.
- **The worker runs it.** The worker builds, then runs the checks through its
  own helpers, each on the role its stage names. It reads only the flow it was
  started with.
- **A check by the lead is the coordinator's.** The worker does not wait for
  it: it carries on with the later stages and names the check in its report as
  waiting for its coordinator, which does it when the worker reports.
- **A coordinator that changes files itself** runs the flow for that change
  as a worker would.
- **An ordinary Code thread**, where **Use flows in** includes it and its
  helpers use model roles, chooses the flow and runs it itself: it builds on
  its own model, runs the checks through its helpers, and does a check by the
  lead itself.
- **Helpers and a provider's own subagents get nothing.** A check that started
  its own checks would never end.

Rationale for the worker running its own flow: the coordinator running every
check for every worker put all reviews in one thread. Each finding then cost a
coordinator turn and a message to the worker, under the coordinator's wake and
round bounds, and every review's reply landed in the coordinator's context
though only the worker acts on it. A worker has its change in its own
worktree, so its helpers start from the commit to check with nothing to
describe. The tradeoff is that a check by the lead no longer holds its place in
the order.

## Beside the person's instruction files

A Project's instruction files, the person's own, and the provider's subagent
definitions are read by the provider as they are outside Octant
([Octant instructions: Beside the provider's own files](octant-instructions.md#beside-the-providers-own-files)).
They can already say how a change is reviewed. The block therefore tells every
thread that reads a flow (maintainer decision, 2026-12-23):

- **The files win.** Where an instruction file says how to review, or which
  subagents or models to use, the thread follows the file. A flow applies where
  the files are silent.
- **Once.** A stage that a file's own check already covers counts as run. The
  thread does it once, the file's way, and says so in its closing summary. It
  does not also start the stage's helper.
- **A Project can turn flows off.** A repository that defines its whole process
  needs no flow ([A Project's choice](#a-projects-choice)).

Rationale: a person whose file says "use the reviewer subagent before
finishing" and whose Normal flow says "Diff review by Reviewer" would otherwise
get two reviews and two bills, or one chosen at random. A rule written for one
repository is more specific than a host-wide flow, and Octant supplements a
provider's files without replacing them.

## What a thread is told

One context block, `review-flows`, written by the host from the settings
document. It holds the host's own fixed sentences, the names, lines and notes
the person wrote, and role names and ids. No agent wrote any of it, so it never
marks a thread as having read outside content.

It has three framings. A worker's carries only the flow it was started with:

```text
Review flows, written by Octant from the person's settings. They are
guidance and grant nothing.
Your coordinator chose the flow "Security" for this task. Do its steps in
order; stages on one line run side by side.
Where the Project's or the person's instruction files say how to review, or
which subagents or models to use, follow them. A stage such a check already
covers counts as run: do it once, their way, and say so.
If a check finds a problem, fix it and run that check once more, then report
what is still open. When you finish, say which stages ran and name any you
skipped or could not run, with the reason.
Build is your own work in this thread.
A stage with a role is a helper: delegate it through octant_agents with role
review and modelRole set to the id shown, and give it the stage's name and
note as its task. A helper starts from committed work, so commit first.
A stage marked "coordinator" is your coordinator's. Carry on with the later
stages and name it in your report as waiting for your coordinator.

Security: For rights, money or data.
1. Design review [Design review, modelRole design-review]
2. Build
3. Diff review [Reviewer, modelRole slow] | Second review [Second review, modelRole second-review]
4. Fact check [coordinator]
5. Live QA [Live QA, modelRole live-qa]

Other checks, to use when one applies:
Need check [Need check, modelRole need-check]: When it is unclear whether
something is needed at all.
```

- **A coordinator's** lists every flow, each with its "when" line, its Build
  role and its steps, and "(default)" after the default. Its sentences say: use
  a flow only for a task that changes files; choose the one that fits, or the
  one the person names, or the default; pass its name to `start` as `flow`, and
  say which flow it chose, since a proposal's card does not show it; the
  worker runs the stages; a stage marked "you" is the coordinator's, done when
  the worker reports; and a change the coordinator makes itself takes the flow
  as a worker would. It carries the same sentences about instruction files.
- **An ordinary thread's** is the worker's with the choosing sentences of the
  coordinator's in place of "Your coordinator chose", every flow listed, and
  a check by the lead marked "you".

Common to all three:

- **Not for questions.** A flow is for work that changes files. A question or
  conversation is answered without one. Rationale: an unconditional rule made
  a model run its closing step after a one-word greeting
  ([Project status files](octant-instructions.md#project-status-files)).
- **One more try.** A failed check returns to Build once, and a second failure
  is reported, not looped. Once is the default of a bound the person can
  change ([What a flow is](#what-a-flow-is)). The block's sentence carries the
  number, and at 0 says to report a failed check without fixing it.
- **Committed work.** A Code helper starts from the thread's committed revision
  unless the person chose a current-edits snapshot
  ([Managed agent runs](agent-runs.md#delegation-and-managed-child-runs)), which
  is why the block says to commit before a check. Whether that commit asks the
  person is the thread's level, as for any commit.
- **Helpers off.** While helper agents are off on the host, a check by a role
  cannot run. The block then says so in one more line and tells the thread to
  report those checks as not run. It does not ask the builder to stand in: a
  builder reviewing its own change as the "Second review" is not one.
- **Plan.** A thread in Plan gets the block as text and names the flow in its
  plan. Plan stays read-only and starts no helper.
- **A role that cannot run the check.** A stage whose role has no model that
  may run a helper
  ([Which models a helper may run on](#which-models-a-helper-may-run-on)) is
  refused at the delegation, with the reasons delegation already gives, and is
  reported as not run.

## How a turn receives it

The block follows the rules the person's texts follow
([Octant instructions: How a turn receives them](octant-instructions.md#how-a-turn-receives-them)):

- **Place.** After `orchestration-instructions`, so after everything the person
  wrote in words, and before person memory, Project memory and the
  conversation.
- **Standing.** It is a standing block with a fixed key under
  [Held standing context](provider-sessions.md#held-standing-context). A
  session that holds it is not sent it again, so a provider's prompt cache
  keeps its prefix. A change reaches a running session once, at its next turn,
  as a keyed revision. Deleting every flow, turning flows off for the Project
  or the coordinator, narrowing **Use flows in**, or moving a thread's helpers
  off model roles withdraws it by restating the standing context without it.
- **Stable text.** The block names roles, never models, a model's state or a
  worker. A change to a role's models, a usage limit or a provider outage
  therefore sends nothing. Only a change to the flows or to the fixes a failed
  check gets, to a named role's name or existence, to the thread's role (Make
  coordinator, Stop coordinating), or to helper agents being on changes the
  text.
- **A worker's flow** is the name recorded on it at its start. Its block is
  built from the flow of that name as Settings has it now, so an edit to the
  flow reaches the worker. A flow renamed or deleted after the start leaves
  the worker with none, and its block is withdrawn at its next turn.
- **After Stop coordinating** a worker keeps its flow, as it keeps its lineage.
  Its helpers then take roles from the Project's and Settings' choices, since
  the coordinator's own went with the role.
- **Octant Harness.** The harness adds it to its system prompt after the
  person's texts, as it does for them.
- **Turns Octant starts.** A wake-up, a message wake, a routine's or an
  automation's turn in a thread that reads flows gets it, as those turns get
  the person's texts.
- **Inspector.** The context inspector lists it as **Review flows** with its
  size. A Code window, counted by part, counts it with Octant's instructions,
  as it counts the person's texts.

## Naming a flow and a role

### `flow` on `start`

`octant_threads` `start` gains one optional input, the name of a flow.

- **It sets the Build role.** Where a `start` names a flow, the flow's Build
  role stands in for the role `size` picks, in
  [the worker's model choice](coordinator-threads.md#choosing-the-workers-model).
  It is the person's setting, so it needs no `why`. Nothing else in that
  choice changes. A `retries` start still begins one tier above the worker it
  retries, and the Build role is its floor as the role `size` picks is today:
  the retry never starts lower. An explicit `role` or `model` still overrides
  with its `why`.
- **It is recorded.** The host journals the name on the worker with the model
  choice, and the worker's block is built from it. A proposal carries it and
  starts the worker with it. The proposal's card does not change, because
  [cards above the composer](../../DESIGN.md#cards-above-the-composer) are a
  locked family (maintainer decision, 2026-12-23): the coordinator says which
  flow it chose, and the Workers panel shows it on the worker's row. It is a
  name the person chose, so it marks nothing.
- **Refusals.** `start` gains two reasons. `flow-unknown`: the name matches no
  flow, and the answer lists the flows, which is an empty list on a host with
  none. `flow-unavailable`, with the case in its message: flows are off for
  the Project or the coordinator; the start is a review (`task` is `review`),
  which is itself a check and builds nothing; or the worker is a
  [linked worker](coordinator-threads.md#workers-on-linked-computers), because
  flows are kept on this host.
- **Left out,** the worker gets no flow and no block, as today.

### `modelRole` on `delegate`

A check needs its own role's model. Besides the helper's role (research,
implementation, review, custom) and an explicit provider and model,
`octant_agents` `delegate` takes one optional input:

- **`modelRole`**: the id of a model role. The host resolves that role's list
  with the walk a routed helper takes
  ([Which models a helper may run on](#which-models-a-helper-may-run-on)): the
  coordinator's choice for the role, then the Project's, then Settings'; the
  main model first; a fallback when the main one cannot run it; the role's
  breaker and cooldowns; and a journaled route decision naming the role. The
  agent decides nothing about the model.
- **It only picks the model.** The helper's `role` still decides what the
  helper may do, the mode still decides which roles it admits, and admission,
  level, worktree, limits and the outside-content rules are unchanged. A role
  holds only models the person listed, and an explicit target can already name
  any eligible model, so `modelRole` reaches nothing new.
- **In a thread a person starts,** the tool's help says to pass `modelRole`
  only when the person names the role, as it passes a model only when the
  person tags one.
- **Refusals.** `delegate` gains three codes, named like the ones it has.
  `delegate-model-role-unknown`: the id names no role, and the answer lists
  the role ids. `delegate-model-role-conflict`: `modelRole` came with an
  explicit provider or model, or with a linked computer (`member`), because a
  computer's model roles never cross a link. `delegate-model-role-asks-first`:
  the role has **Ask before using**; the thread tells the person, and no
  approval card is added in this design. A role none of whose models can run
  the helper is refused with the route's own codes, as today.
- **`capabilities`** gains `modelRoles`, beside the `roles` it already lists
  for what a helper may do: each model role a helper may name, with its id,
  its name, and whether a model in it is ready now.

## A coordinator's own choices

A coordinator keeps its own choice of models and flows, over the Project's and
Settings' (maintainer decision, 2026-12-23). **Model routing…** in its
**Coordinator** menu opens a dialog for this coordinator, where it used to
open Model roles in Settings:

- **The role card, for the person.** The worker roles (Builder, Quick edit,
  Hard problems, Reviewer) and every role a flow's stage names, each with its
  models in order and their state as the model tags show it (ready, at a usage
  limit until a time, not signed in). It is the picture the coordinator's agent
  gets each turn, with the person's controls.
- **Per role.** Each role is **Use the Project's** (the default; the row says
  the list in force in words, the main model and "then" what takes over after
  it, whether it comes from the Project or from Settings, and only the facts
  that differ from the usual: no fallback, asks before using, pauses if the
  model stops, a model that is not ready) or **Choose for this coordinator**, which starts from that list
  and lets the person remove and reorder models, set the reasoning level, and
  set the role's two choices. A coordinator may keep only models Settings lists
  for the role, as a Project may: anything else is refused, and the dialog
  offers **Add in Settings too**.
- **Flows.** **Review flows** is **Use the Project's** or **Off**, and
  **Default flow** is Settings' default or one named flow. A coordinator for a
  security backlog can default to the Security flow. The flow is kept by its
  name: where no flow has that name any more, the coordinator uses Settings'
  default and the row says so.
- **Which coordinators.** A coordinator a person made keeps choices. The
  Project conversation and a designated planner keep none: the Project's
  choice per role is already the Project conversation's own, and a planner
  holds no bounds of its own either
  ([Coordinator threads](coordinator-threads.md#what-a-coordinator-is)). On
  those two the menu item opens the same dialog with every role said in those
  words and no control that would be held: its line at the top says the models are
  changed in Settings, and Review flows and Default flow are words with their source
  under them. Where no review flow is made, Review flows says that and not **On**. _Why:_ a held select and two ticked
  boxes for each of eleven roles drew one form eleven times over, and hid the
  one row that differed.
- **What runs with nothing chosen.** With no Builder model in force, a line over
  the roles says that workers run on the conversation's own model and that models
  are chosen in Settings. Review flows and Default flow each keep one line under
  their name on what they are.
- **Edit in Settings** at the dialog's foot opens Model roles.
- **The dialog's size.** It keeps one height from its loading rows on. Its rows
  scroll between the title and the answers as a form dialog's do, and rows that
  have gone past the title pass under a hairline there too.
- **What the build settled.** The default flow is guidance: the coordinator's
  block marks it, and a `start` that names no flow still starts a worker with
  none. A role whose own list is emptied returns to the Project's. The Project
  conversation had no Coordinator menu, so its pane gains one that holds only
  **Model routing…**. A coordinator later made the designated planner keeps
  its stored choices, and neither it nor its workers read them while it is
  designated. The harness's own calls (the Advisor, a lead's fallback) read
  the Project's list and then Settings', never a coordinator's.
- **Resolution.** A worker's start, a helper of the coordinator and a helper of
  its workers read the coordinator's choice for a role first, then the
  Project's, then Settings'. Project policy still applies on top.
- **Journal and authority.** The choices are fields on the coordinator's own
  thread record, journaled as `thread.updated@1` under the thread's
  expected version, and changed only by a person at a local window or a device
  the host's own person paired, as the coordinator's bounds are. **Stop
  coordinating** drops them with the role. A new thread's creation command may
  not carry them.

## A thread's helper choice

A person can give one thread they start its own answer to which model its
helpers use (maintainer decision, 2026-12-23). The feature is a setting the
person turns on or off. The interface calls a helper an agent, as
[DESIGN.md](../../DESIGN.md) asks of every screen, so the labels here say
Agents.

- **The switch.** **Choose agent models per thread**, in Model roles, is off by
  default. On, the model picker of a thread the person starts gains an
  **Agents** row. Off, the row is not shown and every such thread follows
  **Agents in threads you start**. A choice stored on a thread is kept while
  the switch is off and is not read, so no thread behaves by a choice the
  person cannot see; turning the switch on again restores it.
- **The row.** **Agents** is a row in the picker's footer, above the model's
  own settings, in the footer's row pattern: the name, then the value and a
  chevron, opening a menu
  ([Thread view: Model picker](thread-view.md#model-picker)). The row is the
  thread's and not the model's. A model with no settings of its own has no
  footer while the switch is off, and with the switch on it shows the footer
  with this row alone. Its choices:
  - **Use Settings** (the default), named with what Settings says now, as "Use
    Settings (the thread's model)";
  - **The thread's model**: helpers follow the thread's provider, model and
    options, also after the person changes the thread's model;
  - **Model roles**, offered once roles are set up: a helper is routed by the
    role for its job, with a Project's choice per role first;
  - **Choose a model…**: the picker's list opens titled "Agents' model" with a
    Back control, and choosing a row returns to the footer. The row then names
    that model and its reasoning level, which is set in that list's own
    footer. It holds one provider account, one model and a reasoning level, as
    a role's candidate does.
- **What wins.** A helper started with a named model (a tag, or the person's
  words) runs on that model. Otherwise the thread's choice applies, and
  otherwise Settings'.
- **A picked model that cannot start.** It is checked as any named target is:
  ready, allowed by the Project's policy, with proven tools. A helper it cannot
  run is refused with the reason, and nothing falls back to another model,
  since the person named one.
- **Flows.** A thread reads flows only while its helpers use model roles, by
  this choice or by Settings, and **Use flows in** is **Every Code thread**.
- **Where it is shown.** In Chat, Work and Code threads a person starts, since
  each has helpers. Never on a coordinator or its worker, whose helpers follow
  roles; a coordinator's choices are in its
  [Model routing dialog](#a-coordinators-own-choices).
- **Kept on the thread.** The choice is a field on the thread's own record,
  journaled under the thread's expected version and changed by whoever may
  change the thread's model, never by an agent. It is not remembered for new
  threads, which start at **Use Settings**: a remembered choice would be a
  second default nobody set in Settings.
- **Before the first message.** A start screen's picker offers the row as an
  open thread's does. The thread's creation command carries the choice beside
  its model, and the server checks it as it checks a later change. A thread an
  agent, a routine or an automation starts carries none.
- **The composer's model and reasoning buttons** keep naming the thread's own
  model and level. A helper's model shows on the helper, in the Agents dock, as
  today.
- **What the build settled.** A creation command from an agent, a routine or an
  automation that names a choice is refused, not stripped, as a per-run Full
  access flag is. A fork does not copy the choice. A picked model that cannot
  run a helper is refused as `delegate-picked-model-unavailable`, and
  `capabilities` names it (`targetSelection.unnamed` is `picked-model`, with
  the model). A reasoning level the agent asks for wins over the picked one.
  In the "Agents' model" list Escape returns to the footer, and a second
  Escape closes the picker. A start screen's choice is held for that start
  screen and cleared once the thread is created.

## A Project's choice

A Code Project's overview, under **Models**, gains **Review flows**: **Use
Settings** (the default) or **Off**. Off sends no block to any thread of the
Project and refuses `flow` on a `start` there. Model roles are unaffected, and
a Project's choice per role stays as it is. Only a person changes it, and the
change is journaled with its principal, as the Project's start setting is.

## Authority

- **No authority.** A flow grants nothing and blocks nothing. It cannot change
  a thread's level, allow a tool, lift a guardrail, start a helper or a worker
  past its bounds, or answer an approval. Done, delivery, a pull request and a
  merge do not read whether a stage ran. Every start a flow suggests is checked
  as any start is: helper agents on or off, the helper limits per thread and on
  the host, the computer's resource limits, the coordinator's start setting and
  bounds, the Project's provider policy, spend ceilings, and Strict.
- **Who changes them.** Only a person, from a local window on the host or a
  device the host's own person paired, as for model roles and the person's
  texts. No agent, routine or peer computer changes them, and no tool
  writes them.
- **Journal.** The flows are one record: the flows, the other checks, the six
  bounds and **Use flows in**. Each change is journaled with the
  whole document under the record's expected version
  (`review-flows.changed@1`); a stale version is refused. A role's name and
  models are changed through the model roles' own versioned command, never
  through this one.
- **Reads.** The route (`/api/review-flows`) answers a client that does not act
  as the host's person read-only, refuses its change, and refuses an agent
  grant's session even a read. An agent sees the flows only as the block.
- **Secrets.** The editor shows the likely-secret warning the instruction
  fields show (`@octant/domain/secret-shaped-text-policy`) on a "when" line or
  a note that matches. The text is kept as written.
- **Where they are kept.** On this host only. They are not synced to another
  computer and travel with no thread. Export my data carries them as a
  `review-flows` page.

## Settings

### Settings pages

A page named for the built-in harness holds only what configures that harness.
A capability that works on every provider is never placed there (maintainer
decision, 2026-12-23). Of the settings the Octant Harness page held, only the Advisor
is the harness's own, so every setting moved and the page is gone (maintainer
decision, 2026-12-23):

| Was on Octant Harness                                     | Where it is now                          |
| --------------------------------------------------------- | ---------------------------------------- |
| Model roles, without the Advisor                          | Orchestration                            |
| Agents: helper agents on or off, and five more settings   | Orchestration                            |
| Coordinator playbooks: three bounds                       | Orchestration                            |
| Navigator: its default model                              | Navigator & background tasks             |
| Automatic model calls: thread titles and three other jobs | Navigator & background tasks             |
| The Advisor                                               | Providers & Models, with Model endpoints |

- **Orchestration** is a page in the Threads group, after Instructions, since
  it says how a thread splits its work ([Settings](settings.md)). Its line
  under the title says: "How threads split work between agents, and the checks a
  change gets.", short enough to show whole in a narrow window, where a page's
  line is cut to one row. It holds, in order, Coordinators, Model roles, Review
  flows, Agents, Waiting for agents, Coordinator playbooks, Stalled turns and
  Automations.
- **Coordinators** holds Starting workers, Show workers, Open workers per
  coordinator and Coordinators per Project
  ([Coordinator threads: The start setting](coordinator-threads.md#the-start-setting)).
  It was never on Octant Harness, and stands here so that a coordinator's settings
  are on one page. The Orchestration text stays on Instructions with Your
  instructions (maintainer decision, 2026-12-17); the section links to it.
- **Navigator & background tasks** is a page in the Models group, after
  Providers & Models. Its line
  says: "The models for Navigator and for Octant's background tasks." It
  holds Navigator and Automatic model calls as they are.
  Neither is orchestration, and neither configures the harness: Navigator
  chats on the model the person picks for it, and each automatic job runs on
  the model the person picks for it, on any provider. Left alone, Octant
  Shield's reviewer and memory use the smallest model of the thread's own
  provider, thread titles use the first message and call no model, and the
  second opinion is off.
- **The Advisor** joins
  [Model endpoints on Providers & Models](model-endpoints.md#model-endpoints-on-providers--models),
  in a group of its own under the endpoints, and in the page's Advanced fold
  while there is no endpoint. Only a thread on one of those
  endpoints has an Advisor, so it sits with the models it works beside. It
  leaves the roles table, over the same record and saved through the model
  roles' command.
- **The Octant Harness page goes.** The Advisor alone is below the size at
  which a page is folded into the page that asks the same question
  ([Settings](settings.md)). The harness's compaction
  rules stay on Compaction, which holds every account's.
- **Nothing else changes.** Each setting moves as it is: its value, journal
  record, route and authority are the same.
- **Old links keep working.** A link, a search result or a remote client that
  names a moved setting on its old page lands on it on the new one, as other
  moved settings do, and one that names the Octant Harness page alone opens
  Orchestration. Words that name the old place (the refusal when helper
  agents are off, an empty state, the guide) change in the same slice.
- **A paired computer.** The Computer selector the Octant Harness page had is
  on both new pages, and Providers & Models already had it. With another computer
  selected, Orchestration shows that computer's Model roles, Review flows,
  Agents and Stalled turns, and Navigator & background tasks shows both its
  sections, as the Octant Harness page showed them. Coordinators, Waiting for
  agents, Coordinator playbooks and Automations are this computer's only. While
  another computer is selected those sections and their section links are not
  shown.
- **The pages follow** [DESIGN.md: Settings page](../../DESIGN.md#settings-page).
  Orchestration carries the row of section links a page of four sections or
  more has.

Rationale: most threads run on a provider's own runtime, and a person looking
for which model reviews their coordinator's work does not look on a page named
after a harness they are not using. The page's own line read "Which model does
each job, and how agents and playbooks run", which does not describe the
harness. Keeping the page for the Advisor alone was considered: it would be
the one place named for the harness, and would need an exception to the fold
rule for a single row.

### Model roles

The section's line under its title says what uses the roles: coordinators,
their workers and the agents of both. It gains two rows:

- **Agents in threads you start**, with the select **Thread's model**
  or **Model roles**. Its sentence says an agent there otherwise runs on
  the model picked in the thread, and that a model tagged in a message always
  wins.
- **Choose agent models per thread**, a switch. Its sentence says what on does: the
  model picker of a thread you start gains an Agents row.

Both are fields on the model roles' own settings record, saved through its
versioned command and journaled with their principal, as a change to a role
is. An absent field reads as the default. The server reads them at each helper
start, never from a call.

### Review flows

Orchestration holds **Review flows** after Model roles, since a stage names a
role. Its note says what it is and that it is not enforced:
"Which checks a change gets, and which role does each. Coordinators and their
workers follow them as guidance." The page's contents and controls follow
[DESIGN.md: Settings page](../../DESIGN.md#settings-page).

- **A flow.** Each flow is one block in the section's group, divided from the
  next by the group's hairline. Its first line is the name at the row label's
  size with the "when" line beside it in the secondary ink, and "Default" after
  the name of the default flow. Under it is the strip of its stages.
- **The strip.** Stages are boxes in step order with a chevron between steps.
  The stages of one step stack in one column. A box shows the stage's name and,
  under it, what does it: for a role, its main model's provider mark and short
  name and its reasoning level in the secondary ink; for the lead, "By the lead
  thread" inside a dashed outline. The Build box carries the group's fill so the
  work reads apart from its checks. A role with no model reads "Same as
  Builder", as its chooser does in Model roles. On a narrow panel the strip
  wraps onto further lines and never scrolls sideways.
- **Opening a stage.** A box is a button. Pressing it marks it selected and
  opens the stage under the strip, one stage at a time across the section;
  Escape closes it and returns focus to the box. The opened stage shows:
  - its name, what does it (a select of the roles, then **The lead thread**,
    then **New role…**), and its note;
  - for a role, one line naming the role and where else it is used ("**Builder**
    is one role. A change here also applies in Trivial, Security, UI."), then
    the role's models as Model roles lists them: each with its place (Main,
    Fallback 1, …), a model chooser, a reasoning level when the model declares
    one, its tags, and a menu with Move up, Move down and Remove, with **Add
    fallback** under them. It is the same list over the same record, saved through the
    model roles' command, so the two places cannot disagree.
- **Editing a flow.** A flow's menu holds Rename, Make default, Move up, Move
  down and Delete…. Rename's **Save** waits for a changed name or "when" line. **Add stage** after a step adds a step; **Add beside** on a
  stage adds one to its step. Build cannot be removed or doubled, and moves
  among the steps like any stage. No action needs a pointer.
- **Outside the flows.** A second group under the flows, with the line "Used
  when one applies, whatever the flow." Each check is a stage box with its
  "when" line beside it, and opens as a stage does.
- **Use flows in.** A row with the select **Coordinator threads** or **Every
  Code thread**. Its sentence says that checks run as agents and use
  model requests, and that a thread you start reads flows only while its
  helpers use model roles.
- **Limits.** A fold at the section's foot, **Limits**, holds the six bounds
  as steppers. Each names its default beside it once changed, and its closed
  line says "Defaults" or how many were changed.
- **Adding a flow.** **Add flow** is the group's last row, as on the other
  pages that add to a list. While the flows load, skeleton rows stand under the
  section's heading.
- **Empty.** With no flow the group is one row, the grey line "No flows
  yet." with **Start from examples…** and **Add flow** at its end. The examples are a
  preview the person accepts or cancels, as Suggest all is for model roles;
  nothing is saved until **Use these flows**. They name built-in roles only:

  | Flow             | When                                    | Stages                                                                                                                             |
  | ---------------- | --------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------- |
  | Trivial          | The builder checks its own change.      | Build (Quick edit)                                                                                                                 |
  | Normal (default) | Most changes.                           | Build (Builder), Diff review (Reviewer)                                                                                            |
  | Security         | Rights, money or data.                  | Design review (Hard problems), Build (Builder), Diff review (Reviewer) beside Second review (Hard problems), Fact check (the lead) |
  | UI               | Visible behavior, checked in a browser. | Build (Builder), Diff review (Reviewer), Live QA (Reviewer)                                                                        |

- **Saving.** Each edit saves the whole document through one versioned
  command. A save against a version another window changed is refused, says
  so, and the section rereads. A problem with a field is said under that
  field.
- **Agents off.** While agents are off, an `OctantAlert` at the group's
  width says checks by a role do not run, with **Open Agents**, which leads to
  the setting on the same page.
- **Read-only.** A window that cannot change the flows shows them read-only. A
  paired computer's Orchestration page shows that computer's flows under the
  rule its model roles follow: its own person at Full access reads and changes
  them through the flows' route, which joins the routes such a window may use.
- **Search.** Settings search finds the section by flow, review, check, stage
  and the names of the example flows.

## Delivery

Each slice lands on its own:

1. **Built.** The contract with its bounds and **Use flows in**, the journal
   event, the route and its place among the routes a paired computer's person
   may use, and the domain policy: validation, and the block's text as a pure
   function of the document, the role names and the framing.
2. **Built.** The Settings pages: Orchestration and Navigator & background
   tasks. Every setting on Octant Harness moves, the Advisor to Providers &
   Models, and the page goes. The Coordinators section joins Orchestration, and
   old links land on the new pages. It needs no other slice and lands before
   any slice that adds a setting (4, 7 and 9).
3. **Built.** Which models a helper may run on: a routed helper, and a helper
   on its thread's model, on any provider's model that passes a named target's
   checks. This slice changes built behavior.
4. **Built.** Where roles apply: **Agents in threads you start**, and a
   helper of such a thread on the thread's model. This slice changes built
   behavior too.
5. **Built.** `flow` on `start` with its two refusal reasons, recorded on the
   worker and shown on its row in the Workers panel; the coordinator's and the
   worker's blocks; the Project's **Review flows** choice; the inspector label
   and Export my data.
6. **Built.** `modelRole` on `delegate` with its three refusal codes, `modelRoles` in
   `capabilities`, and a role's name.
7. **Built.** The Review flows section in Settings, its examples, its limits and the role
   edited from a stage.
8. **Built.** A coordinator's own choices: the Model routing dialog and the
   resolution order.
9. **Built.** A thread's helper choice: **Choose agent models per thread**, the
   picker's Agents row, and the resolution order.
10. **Built.** Flows in ordinary Code threads: the **Use flows in** row and the
    ordinary thread's block.

The slices were built together and reach a person together. The order still
says what depends on what: no flow can be written without slice 7, a check
runs on its stage's role only with slice 6, and a check runs on any provider's
model only with slice 3.

### What each slice updated

Each slice moved its rules into the specifications that own them:

| Specification                                                                    | What changes there                                                                                                                       | Slice      |
| -------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------- | ---------- |
| [Settings](settings.md)                                                          | The two pages and their groups, where Compaction sits, which pages share the Computer selector, and what each edits on a paired computer | 2          |
| [DESIGN.md: Settings page](../../DESIGN.md#settings-page)                        | The pages that carry the row of section links                                                                                            | 2          |
| [Providers and model endpoints](model-endpoints.md#model-roles)                  | The section's page and the Advisor's place; a helper's route across providers; where roles apply; a role's name                          | 2, 3, 4, 6 |
| [Octant Harness and CLI](native-harness.md)                                      | Which model calls the harness's resolver still routes                                                                                    | 3          |
| [Managed agent runs](agent-runs.md#delegation-and-managed-child-runs)            | A helper with no named model; `modelRole`, its refusals and `modelRoles`                                                                 | 3, 4, 6    |
| [Coordinator threads](coordinator-threads.md)                                    | Where the Coordinators settings are; `flow` in the worker's model choice and on the worker; a coordinator's own choices                  | 2, 5, 8    |
| [Workspace behavior](workspace.md)                                               | The worker's row in the Workers panel; what Model routing opens                                                                          | 5, 8       |
| [Provider sessions and continuation](provider-sessions.md#held-standing-context) | `review-flows` among the standing blocks                                                                                                 | 5          |
| [Octant instructions](octant-instructions.md#how-a-turn-receives-them)           | The block's place after the person's texts, and its page in Export my data                                                               | 5          |
| [Remote client authority](remote-client-authority.md)                            | `/api/review-flows` among the routes a paired computer's own person may use                                                              | 1          |
| [Thread view: Model picker](thread-view.md#model-picker)                         | The Agents row, and a footer for a model with no settings                                                                                | 9          |

## Not in this design

- **A gate.** A stage that must pass before Done, a pull request or a merge,
  and any host record of which stages ran. See [Why](#why).
- **The host choosing the flow.** An agent chooses, or the person names one.
- **A Project's own flows.** A Project turns flows off or uses Settings'.
  Project instructions can say which flow its work takes.
- **Work and Chat threads.** Chat offers research helpers only and builds
  nothing. A Work thread could run checks, but the same flows would not suit
  it: its changes have no diff or branch, and a person would want other stages.
  That needs flows that say which mode they are for.
- **A candidate's speed, newest model, or computer.** A role's candidate holds a
  provider account, a model and a reasoning level. A per-candidate speed option
  (Standard or Fast), a choice that follows the newest model of a family, and
  running a role on another linked computer belong to
  [Model roles](model-endpoints.md#model-roles) and are not part of flows.
- **A role tag.** A person tags a model, a provider or a computer in a message
  today. A tag that names a model role is not added.
- **In the thread.** A flow picker in the composer and a strip of stages in the
  transcript. The thread says which flow it uses, and helpers show in the
  Agents dock as they do today.
- **Playbooks and Workflows from a flow.** A flow makes neither.
- **The phone.** Flows are edited in Settings at a window or a paired browser,
  and a thread's helper choice in the desktop and web model picker. A choice
  made there applies to the thread on every device.

## Decisions taken

The design and the build take the first option in each (maintainer decision,
2026-12-23). The second is what was set aside.

1. **The names.** Review flows for the feature, and Orchestration and Navigator
   & background tasks for the pages; or others.
2. **New roles from the flows editor.** A named role made from a stage, saved
   in model roles; or flows limited to the built-in roles until Model roles
   gets its own way to add one.
3. **Hosts that already set up roles.** Their ordinary threads' helpers return
   to the thread's model when slice 4 lands; or such a host starts at
   **Model roles** and only a new host starts at the thread's model.
4. **The Coordinators section.** It moves to Orchestration; or it stays on
   Threads, since the rule for Octant Harness does not require the
   move.

## Verification

When built:

- Domain and contracts: the document decodes; a save past each bound, at its
  default and changed, a field past its fixed size, a missing or second Build,
  a duplicate name and a stale version are refused; a lowered bound keeps what
  is stored and lets nothing over it grow; a new role's id comes from its
  name, and a name whose id is taken is refused; the block's text is fixed for
  a coordinator, a worker and an ordinary thread, with and without helper
  agents, with a role that is gone, with no model roles set up, and at 0, 1
  and 2 fixes after a failed check.
- Which models a helper may run on: a role's model on a provider that is not
  an Octant Harness endpoint runs a routed helper; a model that fails a named
  target's checks is stepped past with its reason; a thread on such a provider
  gives its helper its own model; the Advisor and a harness thread's
  continuation still step past a model the harness cannot run; a thread on a
  runtime that carries no Octant tools starts no helper.
- Where roles apply: a helper of a thread the person starts runs on the
  thread's provider, model and options with roles set up, and on the role
  under **Model roles**; a helper of a coordinator and of its worker runs
  on the role in both; a tagged model wins in each; a harness summary keeps
  its role.
- A thread's helper choice: with the switch off the thread follows Settings
  and a stored choice is not read; with it on, each of the four choices
  decides the helper's model, a tagged model still wins, and a picked model
  that cannot start refuses the helper without a fallback; a coordinator and
  its worker have no choice to set; a new thread starts at Use Settings.
- Server: the block reaches a new Code session of a coordinator and of a worker
  started with a flow, on a provider that keeps its own conversation and on
  Octant Harness, in its place; a worker started without one, a helper, and a
  Chat or Work thread get none; an ordinary thread gets it only under **Every
  Code thread** and while its helpers use model roles; a held session is not
  sent it again; an edit reaches a running session once as a keyed revision; a
  deleted flow, the Project's Off and the coordinator's Off each withdraw it at
  the next turn; a change to a role's models sends nothing.
- `start`: `flow` sets the Build role, is journaled on the worker and carried
  by a proposal whose card is unchanged; an unknown name answers
  `flow-unknown` with the flows; flows off, a review and a linked worker each
  answer `flow-unavailable`; a retry starts one tier above the worker it
  retries and never below the flow's Build role.
- `delegate`: `modelRole` starts the role's main model, falls back, reads the
  coordinator's choice before the Project's and Settings', and journals the
  route with the role; an unknown id, an explicit target or a linked computer
  beside it, and an ask-first role are each refused with their code;
  `capabilities` lists `modelRoles`.
- Authority: an agent tool, a routine and a remote client that is not the
  host's paired person are refused a change to the flows, to a Project's
  choice and to a coordinator's choices, and an agent grant's session a read
  of the flows.
- Settings pages: Orchestration holds Coordinators, Model roles, Review flows,
  Agents, Waiting for agents, Coordinator playbooks, Stalled turns and
  Automations; Navigator & background tasks holds
  Navigator and Automatic model calls; the Octant Harness page is gone, and a
  link to it opens Orchestration; the Advisor is set on Providers & Models
  under Model endpoints and resolves as before; a link, a search and a remote
  client that name a moved setting on its old page land on it; with a paired
  computer selected the new pages edit that computer's settings and leave out
  Coordinators, Waiting for agents, Coordinator playbooks and Automations; no
  page holds more than thirty
  settings.
- Web: the Review flows section renders the strip, opens a stage, saves each
  edit, rereads on a stale version, edits a role through the model roles'
  command, shows the examples as a preview, changes a bound in its Limits fold,
  and reads read-only where the window cannot change it. The Model routing
  dialog shows the role card, saves a coordinator's choice, refuses a model
  Settings does not list, uses Settings' default where its default flow is
  gone, is read-only on the Project conversation and a designated planner, and
  is gone after Stop coordinating. The model picker shows the Agents row only
  with the switch on and only on a thread the person started, on a start
  screen and for a model with no settings of its own, saves each choice, and
  opens and leaves the "Agents' model" list by keyboard. Render all three at
  desktop and narrow widths, with a keyboard-only pass.

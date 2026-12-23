# Review flows

Status: Proposed, not built. The maintainer chose guidance over a host gate
(2026-12-23); the choices under [Open decisions](#open-decisions) wait for him.
Size: Medium. One settings document, one context block, one `octant_agents`
parameter, a name on a model role, and a Settings section.
Owner: maintainer · Started: 2026-12-23

This topic specification owns review flows: the stages a person wants a kind of
change to go through, which model role does each stage, and how that reaches a
thread as guidance. It changes no rule by itself. The owning specifications keep
authority until a slice is built, and each built slice moves its rules into
them: [Model endpoints](model-endpoints.md#model-roles) for model roles,
[Managed agent runs](agent-runs.md#delegation-and-managed-child-runs) for
helpers, [Coordinator threads](coordinator-threads.md) for workers,
[Octant instructions](octant-instructions.md) for the texts a person writes,
and [Settings](settings.md) for the page.

## Why

[Model roles](model-endpoints.md#model-roles) say which model does a job.
Nothing says which jobs a change gets. A person who wants a second reviewer
from another provider on anything that touches money, or a browser check on
anything visible, writes that as prose in Orchestration, in their instructions,
or in a provider's instruction file, and the lead reads it as prose. The rule
cannot be seen at a glance, it is not tied to the roles it names, and it has to
be written again for each provider.

A flow states the same rule as structure: a name, when it applies, and an
ordered list of stages that each name a role. The roles stay where they are, so
one role serves several flows and a change to its models reaches all of them.

Guidance comes first (maintainer decision, 2026-12-23). The host tells the lead
what the person wants and checks nothing. A gate was considered and left for
later: the host cannot tell a trivial change from a sensitive one, so either
the agent classifies its own work and can pick the lightest flow, or the person
classifies every request. A gate would also be a new restriction with Strict
off. Guidance needs neither and already gives the person the visible, editable
structure.

## Beside what exists

| Feature                                       | What it is                                              | Who drives it           | Enforced by the host |
| --------------------------------------------- | ------------------------------------------------------- | ----------------------- | -------------------- |
| [Model roles](model-endpoints.md#model-roles) | Which model does which job                              | The host, at a start    | Yes                  |
| Review flows                                  | Which stages a kind of change gets, and each one's role | The lead's agent        | No                   |
| [Orchestration](octant-instructions.md)       | Free text for a coordinator                             | The coordinator's agent | No                   |
| [Playbooks](coordinator-threads.md#playbooks) | A saved plan with typed step results, per Project       | The coordinator's agent | Results and order    |
| [Workflows](workflows.md)                     | A script of steps                                       | The host                | Yes                  |

A flow is neither a playbook nor a Workflow, and makes neither. It has no run,
no state and no journal of its own beyond its settings.

Rationale for the name: "Flows" alone reads as Workflows, which is another
feature. Each flow is mostly the review a change gets, so the section is
**Review flows** and a single one is a flow.

## What a flow is

- **A flow** has a name, one line saying when it applies, and one to eight
  steps in order. Names are unique without regard to case, because the person
  and the lead both name a flow in words.
- **A step** holds one to three stages that run side by side. A step with more
  than one stage is how two reviews run at once.
- **A stage** is one of three kinds:
  - **Build**: the work itself. A flow has exactly one, alone in its step. It
    names one of the worker roles Quick edit, Builder or Hard problems.
  - **A check by a role**: a name, a model role, and an optional note saying
    what to check. It may name any role that does agent work: Scout, Quick
    edit, Builder, Hard problems, Reviewer, or one of the person's other
    roles. Sees images and Advisor are not offered, since they do other jobs.
  - **A check by the lead**: a name and an optional note. The lead thread does
    it itself.
- **The default flow.** One flow is the default, used when no other clearly
  fits. The first flow made is the default; deleting the default makes the
  first remaining flow the default.
- **Other checks** stand outside the flows: a name, one line saying when to use
  it, and a role. The lead uses one when its line applies, whatever the flow.
- **No flows, no guidance.** A host with no flow sends nothing and behaves as it
  does today. Octant ships none; Settings offers examples the person may accept
  ([Settings](#settings)).

Fixed sizes and their reasons. None protects a hard line; each bounds what is
journaled with every save and what every session then carries:

| What                                    | Limit            | Reason                                                           |
| --------------------------------------- | ---------------- | ---------------------------------------------------------------- |
| Flows                                   | 12               | The lead chooses among them from one line each                   |
| Steps in a flow                         | 8                | The strip stays readable in Settings                             |
| Stages in a step                        | 3                | A step is one column of the strip                                |
| Other checks                            | 8                | As for flows                                                     |
| A flow's, stage's or check's name       | 40 characters    | Shown in a stage box and a row label                             |
| A "when" line                           | 120 characters   | One line under the name                                          |
| A stage's note                          | 160 characters   | Carried in the block with every stage                            |
| The whole block as a thread receives it | 6,000 characters | Between Orchestration's 4,000 and the 8,000 of Your instructions |

A save past a limit is refused and names the limit. The editor shows the
block's size beside the section's title once it passes half the limit.

## The roles a stage names

- **A flow holds no models.** A stage names a model role by the id Settings
  stores it under. The role's models, their order, the reasoning level and the
  role's two choices stay in
  [Model roles](model-endpoints.md#model-roles), with a Project's own choice
  for the role first, as for every other use of the role.
- **One role, several flows.** Changing a role's models changes every stage
  that names it. Settings says so wherever a role is edited from a stage.
- **An empty role** resolves as it does today: it uses Builder's list.
- **A role that is gone.** Flows and model roles are separate records, so a
  role can be removed while a stage names it. Such a stage is then a check
  with no role: Settings marks it "Choose a role", and the block tells the lead
  to delegate it without a role, which routes as any helper does. Removing a
  role in Model roles names the flows that use it in its confirmation.
- **New roles.** A person makes a role from a stage's role select
  ([Settings](#settings)). Today a role outside the built-in ones can be saved
  only from the CLI, and shows under its id. A role gains an optional name of
  at most 40 characters (`label` on the slot, absent reads as the id), so
  "Live QA" does not read as `live-qa`. Stored settings decode unchanged.

## Who leads

The lead is the thread a person talks to. It reads the flows and runs the
stages; nothing else does.

- **A coordinator.** Build is a worker. The coordinator starts it with `start`
  and the stage's role as `role`, with the flow's name in `why`
  ([Coordinator threads: Starting workers](coordinator-threads.md#starting-workers)).
  With no model roles set up `start` takes no `role`, and the block leaves it
  out. Checks are the coordinator's own helpers.
- **An ordinary Code thread.** Build is the thread's own work, on the model the
  person picked in its composer. A flow never moves a thread to another model:
  the rule that a thread a person started never moves on its own stands, and
  the Build stage's role is not used there. Checks are the thread's helpers.
- **Workers, helpers and a provider's own subagents get nothing.** A worker's
  coordinator runs the flow, and a check that started its own checks would
  never end. A worker is still an ordinary Code thread in every other way.
- **Chat and Work threads get nothing** in this design
  ([Not in this design](#not-in-this-design)).

A setting, **Use flows in**, says which leads read them: **Every Code thread**
(the default) or **Coordinator threads only**. It is a person's choice with no
authority, read at each turn.

Rationale: model roles already serve the helpers of every thread, and most work
happens in ordinary threads, so flows that reached coordinators alone would be
unseen in most work. The person wrote the flows, which is their consent to the
checks; the select is for a person who wants the checks only where they asked
for orchestration.

## What the lead is told

One context block, `review-flows`, written by the host from the settings
document. It holds the host's own fixed sentences, the names, lines and notes
the person wrote, and role names and ids. No agent wrote any of it, so it never
marks a thread as having read outside content.

The fixed sentences say, in this order:

1. The flows are the person's settings, they are guidance, and they grant
   nothing.
2. Flows are for requests that change files. A question or conversation is
   answered without one. Rationale: an unconditional rule made a model run its
   closing step after a one-word greeting
   ([Project status files](octant-instructions.md#project-status-files)).
3. Choose the flow that fits, or the one the person names; when none clearly
   fits, use the default. Say which flow was chosen before starting.
4. Do the steps in order. Stages on one line run side by side.
5. When a check finds a problem, return to Build, then run that check once
   more. Report what a second failure leaves open rather than looping.
6. At the end say which stages ran, and name any that were skipped or could
   not run, with the reason.
7. How to run each kind of stage for this lead (below).

For an ordinary thread the block reads like this. A coordinator's differs in
the Build sentence and the Build lines.

```text
Review flows, written by Octant from the person's settings. They are
guidance and grant nothing.
Use a flow only for a request that changes files. Choose the one that fits,
or the one the person names; when none clearly fits, use the default. Say
which flow you chose before you start. Do its steps in order; stages on one
line run side by side. If a check finds a problem, fix it and run that check
once more, then report what is still open. When you finish, say which stages
ran and name any you skipped or could not run, with the reason.
Build is your own work in this thread.
A stage with a role is a helper: delegate it through octant_agents with role
review and modelRole set to the id shown, and give it the stage's name and
note as its task. A helper starts from committed work, so commit first.
A stage marked "you" is yours to do.

Trivial: The builder checks the change.
1. Build
Normal (default): Live QA for visible behavior.
1. Build
2. Diff review [Reviewer, modelRole slow]
3. Live QA [Live QA, modelRole live-qa]
Security: For rights, money or data.
1. Design review [Design review, modelRole design-review]
2. Build
3. Diff review [Reviewer, modelRole slow] | Second review [Second review, modelRole second-review]
4. Fact check [you]
5. Live QA [Live QA, modelRole live-qa]

Other checks, to use when one applies:
Need check [Need check, modelRole need-check]: When it is unclear whether
something is needed at all.
```

A coordinator's Build sentence says Build is a worker, to start it with the
role shown and the flow's name in `why`, and to name the worker's branch or
pull request in each check's task, since the change is on the worker's
worktree. Its Build lines read `Build [worker, role builder]`.

- **Committed work.** A Code helper starts from the thread's committed revision
  unless the person chose a current-edits snapshot
  ([Managed agent runs](agent-runs.md#delegation-and-managed-child-runs)), which
  is why the block tells an ordinary thread to commit before a check. Whether
  that commit asks the person is the thread's level, as for any commit.
- **Helpers off.** While helper agents are off on the host, a check by a role
  cannot run. The block then says so in one more line and tells the lead to
  report those checks as not run. It does not ask the lead to stand in for a
  check: a lead reviewing its own build as the "Second review" is not one.
- **Plan.** A thread in Plan gets the block as text and names the flow in its
  plan. Plan stays read-only and starts no helper.
- **A role the Project cannot use.** A stage whose role has no model the
  Project's policy allows is refused at the delegation, with the reasons
  delegation already gives. The lead reports the stage as not run.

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
  as a keyed revision. Deleting every flow, or narrowing **Use flows in** so
  the thread no longer reads them, withdraws it by restating the standing
  context without it.
- **Stable text.** The block names roles, never models, a model's state or a
  worker. A change to a role's models, a usage limit or a provider outage
  therefore sends nothing. Only a change to the flows, to a named role's name
  or existence, to the thread's role (Make coordinator, Stop coordinating), or
  to helper agents being on changes the text.
- **Octant Harness.** The harness adds it to its system prompt after the
  person's texts, as it does for them.
- **Turns Octant starts.** A routine, a wake-up, a message wake or an
  automation's turn in a lead thread gets it, as those turns get the person's
  texts. A coordinator's worker's first turn does not.
- **Inspector.** The context inspector lists it as **Review flows** with its
  size. A Code window, counted by part, counts it with Octant's instructions,
  as it counts the person's texts.

## Naming a role when delegating

A check needs its own role's model, and `octant_agents` `delegate` reaches
models today only by the helper's role (research, implementation, review,
custom) or by an explicit provider and model. `delegate` gains one optional
input:

- **`modelRole`**: the id of a model role. The host resolves that role's list
  with the resolver every role uses: the Project's choice for the role before
  Settings', the main model first, a fallback when the main one is not ready,
  the role's breaker and cooldowns, and a journaled route decision naming the
  role. The agent decides nothing about the model.
- **It only picks the model.** The helper's `role` still decides what the
  helper may do, the mode still decides which roles it admits, and admission,
  level, worktree, limits and the outside-content rules are unchanged. A role
  holds only models the person listed, and an explicit target can already name
  any eligible model, so `modelRole` reaches nothing new.
- **Refusals.** `modelRole` with an explicit provider or model is refused as
  malformed. An id that names no role is refused and lists the role ids. A
  role with **Ask before using** is refused as it is today when a helper would
  route into it, and the lead tells the person; no approval card is added in
  this design. `modelRole` with a linked computer (`member`) is refused,
  because a computer's model roles never cross a link.
- **`capabilities`** lists the roles a helper may name: id, name, and whether a
  model in it is ready now.
- **Any thread.** `modelRole` is part of `delegate`, not of flows. A thread
  with no flows may use it, in any mode.

`start` is unchanged. A coordinator names a worker role there as it does
today.

## Authority

- **No authority.** A flow grants nothing and blocks nothing. It cannot change
  a thread's level, allow a tool, lift a guardrail, start a helper or a worker
  past its bounds, or answer an approval. Done, delivery, a pull request and a
  merge do not read whether a stage ran. Every start a flow suggests is checked
  as any start is: helper agents on or off, the helper limits per thread and on
  the host, the coordinator's start setting and bounds, the Project's provider
  policy, spend ceilings, and Strict.
- **Who changes them.** Only a person, from a local window on the host or a
  device the host's own person paired, as for model roles and the person's
  texts. No agent, routine, peer, hub or spoke changes them, and no tool
  writes them.
- **Journal.** The flows are one record. Each change is journaled with the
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
- **Where they are kept.** On this host only. They are not synced to a hub or
  spoke and travel with no thread. Export my data carries them as a
  `review-flows` page.

## Settings

Settings › Octant Harness gains **Review flows**, after Model roles, since a
stage names a role. Its note says what it is and that it is not enforced:
"Which checks a change gets, and which role does each. The lead thread follows
them as guidance." The page's contents and controls follow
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
    one, its tags, and Move up, Move down and Remove, with **Add fallback**
    under them. It is the same list over the same record, saved through the
    model roles' command, so the two places cannot disagree.
- **Editing a flow.** A flow's menu holds Rename, Make default, Move up, Move
  down and Delete. **Add stage** after a step adds a step; **Add beside** on a
  stage adds one to its step. Build cannot be removed or doubled, and moves
  among the steps like any stage. No action needs a pointer.
- **Outside the flows.** A second group under the flows, with the line "Used
  when one applies, whatever the flow." Each check is a stage box with its
  "when" line beside it, and opens as a stage does.
- **Use flows in.** A row with the select **Every Code thread** or
  **Coordinator threads only**. Its sentence says that checks run as helper
  agents and use model requests.
- **Empty.** With no flow the group's first row is the grey line "No flows
  yet.", with **Add flow** and **Start from examples**. The examples are a
  preview the person accepts or cancels, as Suggest all is for model roles;
  nothing is saved until **Use these**. They name built-in roles only:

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
- **Helpers off.** While helper agents are off, an `OctantAlert` at the group's
  width says checks by a role do not run, with a link to the helper agents
  setting on the same page.
- **Read-only.** A window that cannot change the flows shows them read-only. A
  paired computer's Octant Harness page shows that computer's flows under the
  rule its model roles follow.
- **Search.** Settings search finds the section by flow, review, check, stage
  and the names of the example flows.

## Delivery

Each slice lands on its own:

1. The contract, the journal event, the route, and the domain policy:
   validation, limits, and the block's text as a pure function of the document,
   the role names and the kind of lead.
2. The `review-flows` block in a coordinator's turns, the inspector label and
   Export my data.
3. The block in ordinary Code threads, under **Use flows in**.
4. `modelRole` on `delegate` and in `capabilities`, and a role's name.
5. The Settings section, its examples and the role edited from a stage.

Slices 2 and 3 are useful before 4 only for stages that name Reviewer or
Builder, which a Code helper's own role already reaches; the block names
`modelRole` only once slice 4 has landed.

## Not in this design

- **A gate.** A stage that must pass before Done, a pull request or a merge,
  and any host record of which flow a turn used. See [Why](#why).
- **The host choosing the flow.** The lead chooses, or the person names one.
- **Flows per Project.** Project instructions can already say which flow a
  Project's work takes.
- **Work and Chat threads.** Chat offers research helpers only and builds
  nothing. A Work thread could run checks, but the same flows would not suit
  it: its changes have no diff or branch, and a person would want other stages.
  That needs flows that say which mode they are for.
- **A candidate's speed, newest model, or computer.** A role's candidate holds a
  provider account, a model and a reasoning level. A per-candidate speed option
  (Standard or Fast), a choice that follows the newest model of a family, and
  running a role on another linked computer belong to
  [Model roles](model-endpoints.md#model-roles) and are not part of flows.
- **In the thread.** A flow picker in the composer, a strip of stages in the
  transcript, and a stage label on a helper's card. The lead says which flow
  it uses, and helpers show in the Agents dock as they do today.
- **Playbooks and Workflows from a flow.** A flow makes neither.
- **The phone.** Flows are edited in Settings at a window or a paired browser.

## Open decisions

For the maintainer. The design above takes the first option in each.

1. **Where flows apply by default.** Every Code thread, with the select to
   narrow it to coordinators; or coordinators only, with the select to widen
   it. The first makes saved flows cost helper requests in every thread; the
   second leaves most work without them.
2. **The name.** Review flows, or another.
3. **New roles from the flows editor.** A named role made from a stage, saved
   in model roles; or flows limited to the built-in roles until Model roles
   gets its own way to add one.

## Verification

When built:

- Domain and contracts: the document decodes; each limit, a missing or second
  Build, a duplicate name and a stale version are refused; the block's text is
  fixed for a coordinator and for an ordinary thread, with and without helper
  agents, with a role that is gone, and with no model roles set up.
- Server: the block reaches a new Code session of a coordinator and of an
  ordinary thread on a provider that keeps its own conversation and on Octant
  Harness, in its place; a worker, a helper and a Chat or Work thread get none;
  a held session is not sent it again; an edit reaches a running session once
  as a keyed revision; **Coordinator threads only** withdraws it from an
  ordinary thread at its next turn; no flows sends nothing; a change to a
  role's models sends nothing.
- Authority: an agent tool, a routine and a remote client that is not the
  host's paired person are refused a change, and an agent grant's session a
  read.
- `delegate`: `modelRole` starts the role's main model, falls back, follows
  the Project's choice, and journals the route with the role; an unknown id,
  an explicit target beside it, a linked computer and an ask-first role are
  refused with their reasons.
- Web: the section renders the strip, opens a stage, saves each edit, rereads
  on a stale version, edits a role through the model roles' command, shows the
  examples as a preview, and reads read-only where the window cannot change
  it. Render it at desktop and narrow widths, with a keyboard-only pass.

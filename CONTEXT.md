# Octant domain language

Octant separates the device a person controls from the host that owns their
work, and the isolated places where that work executes. These terms follow the
codebase (`HostId`, `@octant/host-runtime`, `HostSelector`); a few older
comments and messages still say "Machine" for a host.

## Control and ownership

**Device**:
A phone, browser, laptop, or desktop app used to control one or more of the
person's hosts. Device type, renderer mode, and development tooling use the
canonical host and authoritative store by default. The documented exceptions are
Octant Nightly, which works on its own data on macOS and Linux unless set to
Octant's, and an explicitly named isolated data directory.
_Avoid_: Host, environment

**Host**:
A computer with one canonical Octant identity and authoritative store that owns
Projects, threads, credentials, and execution for every connected Device.
_Avoid_: Device, environment, Machine (in new code and copy)

**Client context**:
A Device-local presentation context such as its active panes, layout, focus,
and unsaved drafts. It never owns or partitions Projects, threads, or history.
_Avoid_: Host, Project

**This computer**:
What copy calls the host: `this Mac` when the host reports macOS, and
`that computer` or `paired computer` from a paired browser.
_Avoid_: Host, machine, or server in copy; local device

**Paired computer**:
Another host this Device is paired with. Code calls it a remote host.
_Avoid_: Remote device

**Paired device**:
A phone, browser, or desktop window that the host's own person approved. A
device without that approval in the journal is an **unproved device** and never
acts as the person.
_Avoid_: Linked computer

**Linked computer**:
Another of the person's computers that this host has approved directly, in
either direction, so that one can ask the other for work.
_Avoid_: Hub, group, paired device

**Registered server**:
A machine the person added in Settings that the host reaches over SSH. A
**Server Project** has its folder on one, and no folder on the host.
_Avoid_: Paired computer, linked computer

**Octant Connect**:
A service where each of a person's devices signs in once and is accepted once.
It then has all their computers, at home and away. A sign-in alone opens none.
Anyone can run one; **Octant Cloud** is the one Ogard Labs runs. Everything in Octant works without it.
_Avoid_: Hub

**Update channel**:
Stable, Preview, or Nightly. The ring ids in code differ from these names:
Preview follows the `candidate` ring, and Octant Nightly the `preview` ring.
_Avoid_: Preview for a Nightly build

## Places work lives

**Default folder**:
The one host-wide folder (`~/Octant` unless changed) that holds the default
Projects and mirrored artifact files.
_Avoid_: Octant folder, home, scratch, projectless folder

**Default Project**:
A reusable Project the host makes under the default folder when asked for one.
An ordinary Project in every other respect.
_Avoid_: Rootless thread, unfiled thread, projectless thread, quick task

**Scratch folder**:
The private folder the host makes for one thread started with **No Project**.
**Turn into Project** keeps the folder and the thread.
_Avoid_: Default folder, default Project

**Plain folder**:
A checkout that is the bound folder itself, with no Git repository behind
it and therefore no revision. Allowed only when the Git requirement is off.
_Avoid_: Unborn checkout, detached folder, non-repo worktree

**Project status**:
The `STATUS.md` at the top of a folder Project's folder that opted into a status
file: where the work stands, with dated follow-ups and deadlines. The agent
keeps it; Octant reads it into every turn and backfills only what changed. Off
by default and never offered for the default folder.
_Avoid_: Memory, summary, changelog, Project brief

**Resume brief**:
The instruction a folder thread opens with when the Project status is stale or a
date is near: take stock, ask what happened, update the status, then proceed.
_Avoid_: Reminder, digest, catch-up

## Threads and agents

**Thread binding**:
What a thread was given to work in: nothing, a folder, or a checkout. The host
decides from it what the thread can do. A **text thread** has nothing, a **folder
thread** a folder and a **checkout thread** a checkout. All three are the same
kind of thread. The person never chooses between them. Chat, Work, and Code are
their old names and survive only in stored, wire, and published names.
_Avoid_: Mode, thread type, Chat thread, Work thread, Code thread

**Thread states**:
Needs you, Working, Finished, Waiting, and Paused: the one set every list shows.
Finished says that the latest turn ran to its end, and nothing about the work.
_Avoid_: Done

**Settled**:
A thread put aside by a person, an explicit agent action, or a rule. A new
message brings it back. A snoozed thread is hidden until its wake time, and an
archived one takes no new work until restored. Code says completed.
_Avoid_: Done, finished

**Access**:
What an agent may do without asking: Plan, Ask first, Accept edits, Auto, or
Full access. The specifications also say guardrail level.
_Avoid_: Mode, Strict

**Strict**:
A setting, off by default, that adds protections of Octant's own to the
provider's, at any access.
_Avoid_: Access, guardrail level

**Outside content**:
What a thread has read from outside, such as a web page or a tool result. The
host marks the thread until a person clears it, and below Full access some later
actions then ask. Code says taint.
_Avoid_: Taint in copy

**Environment**:
The thread's own view of where it works and what it has in hand: computer,
folder, Git, pull requests, issues, running servers and agents, and usage.
_Avoid_: Host

**Agents**:
The agents a thread starts to help it. Code calls each a child AgentRun.
_Avoid_: Subagents, helpers, child agents, or child runs in copy

**Coordinator**:
A thread whose agent splits work into **worker** threads, starts them, and
brings their questions back to the person. The **Project conversation** is a
Project's one dedicated coordinator.
_Avoid_: Planner

**Automation**:
A saved prompt the host starts on a schedule or an event. Code and the
specifications call it a routine.
_Avoid_: Routine in copy

**Playbook**:
A saved plan that a coordinator's agent carries out.
_Avoid_: Workflow

**Workflow**:
A script that the host itself carries out, with no agent turn between the steps.
_Avoid_: Playbook

**Artifact**:
A document, sheet, deck, board, or design that belongs to a thread or its
Project. Code and the specifications call it a Canvas.
_Avoid_: Canvas in copy

**Disposable desktop**:
A temporary Linux desktop leased by one thread for graphical testing. The agent
drives it, and the person can watch or take over.
_Avoid_: Computer

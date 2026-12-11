# Decisions and requirements

This is the one list of every current Octant product and architecture decision.
Each entry states the current rule once, the requirements a contributor must
keep, whether it is built, and the specification section that owns its detail.
The detailed specifications ([architecture](../architecture.md),
[DESIGN.md](../../DESIGN.md), and the topic specifications indexed in
[Current design](README.md)) stay the place for the full rule, its rationale,
and its verification; where an owner states more detail than an entry here, the
owner's detail applies.

How to read an entry:

- The first sentence is the rule, in present tense. The bullets are its
  requirements. A bullet decided on its own carries one dated clause
  ("maintainer decision, 2026-11-22"); earlier wording is in git history, not
  here.
- **Not built yet** lists what is not built, each with its reason. A Partly
  built entry always has it.
- **Status** is one of Built (in the product today), Partly built (the items
  under Not built yet are not built), or Designed, not built (decided, with no
  code reaching it yet). A built feature whose live or maintainer check is
  still owed is Built, with a bullet naming the check.
- **Since** is the date of the decision that set the current rule, when the
  owner states one.
- A rule lives in one entry, under the heading a reader would look under;
  other entries link to it.

A change to a decision updates its owning specification and its entry here in
the same pull request ([Changing the design](README.md#changing-the-design)).
The former decision archive is history in `docs/legacy/` and has no authority.

## Summary

The table counts decisions. A decision can cover several features, and one missing feature can affect more than one decision.

| Area                                                                                  | Decisions | Built   | Partly built | Designed, not built |
| ------------------------------------------------------------------------------------- | --------- | ------- | ------------ | ------------------- |
| [Principles and hard lines](#principles-and-hard-lines)                               | 7         | 5       | 2            | 0                   |
| [Guardrails and review](#guardrails-and-review)                                       | 9         | 5       | 4            | 0                   |
| [Key providers](#key-providers)                                                       | 21        | 11      | 10           | 0                   |
| [Release scope](#release-scope)                                                       | 8         | 4       | 3            | 1                   |
| [Process topology and local trust](#process-topology-and-local-trust)                 | 8         | 7       | 1            | 0                   |
| [App-managed tools](#app-managed-tools)                                               | 7         | 6       | 1            | 0                   |
| [Canvas authority](#canvas-authority)                                                 | 2         | 1       | 1            | 0                   |
| [Device transport](#device-transport)                                                 | 3         | 2       | 1            | 0                   |
| [Modes, Projects and authority](#modes-projects-and-authority)                        | 19        | 13      | 6            | 0                   |
| [Agents and delegation](#agents-and-delegation)                                       | 7         | 6       | 1            | 0                   |
| [Boards, pull requests and delivery](#boards-pull-requests-and-delivery)              | 8         | 6       | 2            | 0                   |
| [Routines and timed turns](#routines-and-timed-turns)                                 | 7         | 5       | 2            | 0                   |
| [Transcript records](#transcript-records)                                             | 1         | 0       | 1            | 0                   |
| [Persistence](#persistence)                                                           | 12        | 7       | 5            | 0                   |
| [Providers](#providers)                                                               | 12        | 8       | 4            | 0                   |
| [Context and usage](#context-and-usage)                                               | 11        | 11      | 0            | 0                   |
| [Native harness](#native-harness)                                                     | 7         | 6       | 1            | 0                   |
| [Extensions](#extensions)                                                             | 10        | 7       | 3            | 0                   |
| [Authority and approvals](#authority-and-approvals)                                   | 8         | 8       | 0            | 0                   |
| [Sandbox and confinement](#sandbox-and-confinement)                                   | 18        | 12      | 5            | 1                   |
| [Terminals, browsers and side surfaces](#terminals-browsers-and-side-surfaces)        | 12        | 9       | 3            | 0                   |
| [Remote access and pairing](#remote-access-and-pairing)                               | 14        | 8       | 6            | 0                   |
| [Credentials and sign-in](#credentials-and-sign-in)                                   | 8         | 3       | 5            | 0                   |
| [Updates and development](#updates-and-development)                                   | 6         | 6       | 0            | 0                   |
| [Design system](#design-system)                                                       | 12        | 11      | 1            | 0                   |
| [Workspace](#workspace)                                                               | 25        | 21      | 4            | 0                   |
| [Start screen](#start-screen)                                                         | 5         | 4       | 1            | 0                   |
| [Canvas](#canvas)                                                                     | 12        | 7       | 5            | 0                   |
| [Artifact sync](#artifact-sync)                                                       | 5         | 5       | 0            | 0                   |
| [Browser](#browser)                                                                   | 12        | 8       | 4            | 0                   |
| [Provider runtimes](#provider-runtimes)                                               | 7         | 5       | 2            | 0                   |
| [Model endpoints and organization sign-in](#model-endpoints-and-organization-sign-in) | 6         | 4       | 2            | 0                   |
| [Outside provider drivers](#outside-provider-drivers)                                 | 4         | 3       | 1            | 0                   |
| [Device workbench and mobile](#device-workbench-and-mobile)                           | 9         | 7       | 2            | 0                   |
| [Hubs and Nightly](#hubs-and-nightly)                                                 | 9         | 2       | 7            | 0                   |
| [Code tooling](#code-tooling)                                                         | 2         | 1       | 1            | 0                   |
| [Disposable desktops](#disposable-desktops)                                           | 4         | 1       | 3            | 0                   |
| [Bots](#bots)                                                                         | 1         | 0       | 1            | 0                   |
| [To-dos](#to-dos)                                                                     | 1         | 1       | 0            | 0                   |
| **All areas**                                                                         | **339**   | **236** | **101**      | **2**               |

## Principles and hard lines

### Six product principles

Every product rule is measured against six principles. A rule that protects none of them is a default a person can change, not a law.

- The person's ecosystem is the person's call: their explicit choice beats Octant's caution.
- Privacy and no telemetry are not adjustable: nothing leaves the machine unless the person sent it or configured where it goes.
- Guardrails are on by default; a person lowers them to Full access per Project, thread or globally, visibly and journaled.
- Key providers run as themselves: any workflow that works in the provider's own app works in Octant, with Octant's journal, views and guardrails on top. A workflow Octant cannot yet carry is a recorded gap, not a rule (maintainer decision, 2026-11-14).
- Honesty never softens: Octant says what a provider or tool can and cannot do, and records what happened.
- Octant is never stricter than a key provider's own app. It holds back only for the hard lines, no Full access on first run, the protected provider-account credentials, and Chat.

Not built yet:

- What [Guardrail levels](#guardrail-levels), [The Full access rule](#the-full-access-rule), [Octant Shield](#octant-shield) and [Key providers run as themselves](#key-providers-run-as-themselves) mark not built: each gives its reason.

Status: Partly built. Since: 2026-10-31. Detail: [Architecture: Overview and principles](../architecture.md#overview-and-principles).

### Hard lines no level turns off

A short list of rules holds at every level, Full access included. No setting or reviewer turns them off.

- No telemetry, no usage data and no Octant cloud.
- Octant stores no forge token and never journals a secret value; credentials reach a provider only through the credential broker.
- Updates are signed and verified; anything unverifiable is refused.
- Authority is checked on the host before any side effect. A phone or web client never exceeds what the person allowed on the host.
- Providers report capabilities honestly and fail closed.
- The journal records every lowered guardrail, merge and force-push, with who allowed it.
- An agent never force-pushes on its own initiative, never marks a thread Done, and never exceeds a spend ceiling the person set.
- Plan is read-only: it looks and proposes, and writes only its thread's own Canvas (`create`, `revise`); publishing, sharing, the mirror and replica sync stay refused.

Status: Built. Since: 2026-10-31. Detail: [Architecture: Overview and principles](../architecture.md#overview-and-principles).

### The Full access rule

At Full access, in Work and Code, nothing prompts, nothing expires into a refusal, and nothing is refused because the thread read outside content, except the closed list below (maintainer request, 2026-11-12). Adding an ask means adding it to the owner's list in the same change, with its reason.

- The exceptions: every [hard line](#hard-lines-no-level-turns-off); plain force-push and default-branch push through Octant's own pull-request tool or the Harness, and a merge there while the Project's Agents may merge switch is off ([Pull-request merge](#pull-request-merge)); Computer use's first action per application under Strict only (maintainer decision, 2026-11-19); a site approval on a signed-in Browser profile; paying, buying or sending a message as the person; the mandatory spend cap on billed or off-machine desktops; and the one-time warning when a machine or Project first picks Full access.
- A provider's own commands are not on the list outside Strict ([Octant adds no restrictions of its own unless Strict is on](#octant-adds-no-restrictions-of-its-own-unless-strict-is-on)).
- A device the host's own person paired sets and starts Full access as a local window does, journaled as the actor (maintainer decision, 2026-11-12).
- Full access is refused to a device known only through the hub's roster (maintainer decision, 2026-11-13), to one whose approval the journal does not prove, and to one paired below Full device access (maintainer decision, 2026-11-22).
- At every level a wait is the safe state: an unanswered approval or question waits in Needs you and never times out into a refusal (maintainer decision, 2026-11-13). Expiry stays only where a live secret or the host's own authority is at stake.
- A time, count or size limit is a setting unless it protects a hard line or stored data; a fixed constant states its reason.
- A playbook's ask step is its author's own question to the person, not a host ask, and is not on the list (maintainer decision, 2026-12-07; [Coordinator threads: Playbooks](coordinator-threads.md#playbooks)).

Not built yet:

- Rules elsewhere that still ask, expire or refuse at Full access, and limits still fixed as constants: each entry marks its own.

Status: Partly built. Since: 2026-11-12. Detail: [Architecture: Security and authority, Guardrail levels](approvals.md#guardrail-levels-and-strict).

### Local-first with a closed list of outside calls

Everything a person cares about stays on the host. Octant makes only a short, switchable list of host-initiated calls.

- No Octant account, relay or telemetry is required; there is no Octant relay (maintainer decision, 2026-11-14). The person's own hub may act as their relay through its [public entrance](#hub-public-entrance), which takes inbound requests through a front the person controls and adds no outbound call (maintainer decision, 2026-11-26; partly built: server side plus desktop and phone apps, run only on loopback; WebSocket routes inside a relay and relay through a standby are not built yet).
- The outside calls (signed update checks, managed device-tool update checks, marketplace fetches the person starts (among them the Claude Code or Codex installer script on the person's Install click), public Canvas link calls, opt-in host-proxied OpenStreetMap map tiles toggled on by the person on a Canvas `map` block, a hub's push delivery, and the background Git fetch of a Code Project's own remotes) each have an off switch (map tiles default off; the background fetch is on by default and reaches only the remotes the repository already names, with the person's own Git credentials, [Background fetch and pull](code-worktrees.md#background-fetch-and-pull)). Optional [thread titles](model-endpoints.md#thread-titles) go only to the endpoint the person selects.
- Traffic among a person's own devices is not a third-party call, and is always authenticated and encrypted.
- A new outside call, credential exposure or cloud dependency needs an explicit request and a documented boundary in the owner.

Status: Built. Detail: [Architecture: Overview and principles](host-protocol.md#local-first-traffic-inventory).

### Desktop-owned broker cleanup

A desktop-owned launch keeps hold of the native resources it acquired through failure and shutdown, and releases them once.

- Every acquired cleanup stage is attempted even after an earlier one failed, without widening the quit deadline or taking ownership of borrowed hosts.
- A start-up failure is shown in a window that does not block quitting, never a parentless native alert.
- Signals, Quit, closing the window and its Quit button each end the app once.

Status: Built. Detail: [Architecture: Process topology](host-lifecycle.md#desktop-owned-process-lifetime).

### Server authority, an authoritative journal, and strict host reads

The server decides every authority question, the event journal is the record, and the host reads its own inputs strictly.

- Every authority check runs in the server before a side effect; renderers only show what the server allows.
- Commands append versioned events; read models are idempotent projections rebuildable from the journal.
- Contracts are schema-only, domain code is pure, dependencies point inward, and provider payloads stop at the adapter.
- A provider's own program typed into a terminal tab is offered only as a person-operated terminal whose activity the thread does not claim (maintainer decision, 2026-11-21).
- The host refuses unknown fields from clients, the journal, projections, extensions and manifests.
- What a provider runtime sends is read tolerantly (maintainer decision, 2026-11-25), but authority checks on its output stay fatal ([Reading what a runtime sends](provider-runtimes.md#reading-what-a-runtime-sends)).

Status: Built. Detail: [Architecture: Overview and principles](../architecture.md#overview-and-principles).

### Plugin-shaped growth

New providers, tools and capabilities reach the system only through the published seams, and take no shortcut a third-party plugin could not take.

- Shipping in-tree is allowed; wiring into server internals or widening a seam for one vendor is not. A capability a seam cannot express extends the seam in its own change.
- Core capabilities are app-managed and provider-neutral, added beside a key provider's own tools, never instead of them.

Status: Built. Detail: [Architecture: Overview and principles](../architecture.md#overview-and-principles) and [Plugin boundaries](plugin-boundaries.md#plugin-boundaries-and-remaining-extraction).

## Guardrails and review

### Guardrail levels

One setting says how much a thread's tool calls are guarded: Ask first, Accept edits, Auto or Full access. Plan is a read-only overlay on any level, and Strict is a separate switch.

- Ask first: the person approves anything with effects; outside Strict the provider's own sandbox and permission modes enforce it (maintainer decision, 2026-11-21), and under Strict Octant's OS confinement runs too.
- Accept edits: as Ask first, but file edits inside the folder go through.
- Auto: a reviewer answers prompts and escalates what it will not allow ([Auto: the provider's reviewer or Octant Shield](#auto-the-providers-reviewer-or-octant-shield)).
- Full access: no sandbox and no prompts; outside content is only marked, protected files are guarded softly, and every hard line holds. It may keep a sandbox (`fullAccessSandbox`) for containment without prompts; a runtime Octant cannot confine that way refuses rather than run open.
- Subagents never exceed their parent's level. A routine asks first unless the person chose otherwise ([Routine authority level](#routine-authority-level)).
- A level is set globally, per Project or per thread; the narrowest wins, and every lowering is journaled with who, when, scope and old level.
- In Work, Plan is the thread's own level and may be a default (maintainer decision, 2026-11-21).
- Strict, inherited thread, Project, Settings, restores Octant's own asks and sandbox ([Providers run in their own sandbox](#providers-run-in-their-own-sandbox)).
- The composer's mode menu lists the levels under an Approvals caption, each with what it does on one line, and Strict as a switch whose line says where the thread's value comes from, or that the other value takes over from the next message. The levels offered, their order and which are enabled, and Strict's on, off and inherit values are unchanged ([Thread view: Mode menu](thread-view.md#mode-menu)).
- A live Codex turn under `fullAccessSandbox` is a maintainer check still owed.

Not built yet:

- Strict turns on Windows below Full access or with a provider other than Codex. The only supported Strict turns are [Codex Work and Code at Full access](#windows-strict-phase-1).

Status: Partly built. Since: 2026-10-31. Detail: [Architecture: Security and authority, Guardrail levels](approvals.md#guardrail-levels-and-strict).

### Secrets are guarded, softly at Full access

Below Full access, secret files stay out of every agent's reach by an operating-system rule. At Full access the guard is soft: a shell command can read a protected file, and secret values are still never journaled.

- One deny list covers private keys, cloud and tool credentials, keychains, browser login stores, Octant's secrets and other runtimes' sign-ins, never a whole Application Support or `~/.config` folder (maintainer decision, 2026-11-13). The person adds paths in Settings; removing a built-in group needs a confirm and is journaled.
- At Full access Claude Code's own file tools read protected paths (maintainer decision, 2026-11-14); Octant's own file tools and OpenCode's refuse only the Provider sign-ins group (maintainer decision, 2026-11-15), and Octant's own also the [thread secrets](#thread-secrets) folder (maintainer decision, 2026-11-24). The Watcher flags and never blocks.
- A refused read names the rule and the channel to use; a check that cannot finish refuses.
- Agents use credentials without reading them: the SSH agent, the Git credential helper and the credential broker.
- Windows paths are normalised and share, device and drive-relative roots refused (maintainer decision, 2026-11-14).
- Known key formats and broker-issued values are redacted from output, transcripts, the journal, exports and logs at every level.
- Linux access-time mediation is an opt-in preview for compatible custom-kernel hosts (maintainer approval, 2026-11-16); anything missing refuses before launch. Strict keeps the full guard at Full access.

Not built yet:

- Windows enforcement beyond the supported Codex paths. Strict Codex catalog reads use the AppContainer, and Codex's elevated sandbox denies the protected paths to commands in a supported Strict thread. Other provider turns outside Strict have no Octant OS-level guard.
- Provider and signed-package live checks of Linux mediation: they remain explicit maintainer acceptance.

Status: Partly built. Since: 2026-10-31. Detail: [Architecture: Secret guard](secret-guard.md#secret-guard).

### Optional first-task capability discovery

Your first task includes an optional Explore capabilities card for Browser, Computer use, helper agents and person memory.

- Host facts and existing Settings own its state; dismissal changes no setting and adds no onboarding step.
- Computer use reports working only after a successful local test.
- Paired clients gain no local settings authority.

Status: Built. Detail: [Start screen: Optional capability card](start-screen.md#optional-capability-card-in-your-first-task).

### First run asks which mode new threads start in

The first run asks once which mode new threads start in, with Auto pre-selected and marked Recommended. It never pre-selects Full access.

- Where no reviewer can run, a thread falls back to Ask first and the picker says why.
- The answer is the default for new Work and Code threads; Settings, a Project override and the composer change it.
- The host decides a new thread's level; nothing the renderer sends raises it (maintainer decision, 2026-11-21).
- A routine or benchmark run in a Project whose start mode is Plan still asks first.

Status: Built. Since: 2026-10-31. Detail: [Architecture: Security and authority, Guardrail levels](approvals.md#guardrail-levels-and-strict).

### Work and Code share one capability set and differ in focus

Work and Code run under the same levels with the same capabilities. They differ in what they show and which tools a thread starts with.

- Shell, Git, files, SSH, provider-native tools, subagents, routines and Full access are governed alike.
- Work hides developer surfaces until the person turns on Developer tools for that Project, except a local Work Project's terminal, which a Work window shows either way (maintainer decision, 2026-12-07), and a server Work Project's terminal, which needs it only under Strict (maintainer decision, 2026-12-08). Only a person sets it, from a window on this host or a device the host's own person paired (maintainer decision, 2026-11-12); no agent, routine or import does.
- A thread keeps the kind it was created with.
- An ACP agent whose shell runs in-process without a protocol request is refused below Full access.
- A turn whose bound root is itself a symbolic link is refused, never followed; a link above the root still resolves ([Thread lifecycle](thread-lifecycle.md#mode-and-capability-invariants)).

Status: Built. Since: 2026-10-31. Detail: [Architecture: Modes](thread-lifecycle.md#modes-chat-work-and-code) and [Overview and principles](../architecture.md#overview-and-principles).

### Auto: the provider's reviewer or Octant Shield

At Auto a reviewer stands in for the person's click: the provider's own reviewer where it has one, otherwise Octant Shield.

- The provider's own is the default where it exists (Claude Code, Codex, Mistral Vibe's auto-approve mode).
- A verdict the provider reports is journaled with the provider as approver; the host never infers a verdict from a call that ran.
- Under Strict, outside content withdraws the provider's own reviewer for irreversible, publish and new-egress classes. Outside Strict the reviewer stays and the thread is only marked ([Octant adds no restrictions of its own unless Strict is on](#octant-adds-no-restrictions-of-its-own-unless-strict-is-on)).

Status: Built. Since: 2026-10-31. Detail: [Architecture: Security and authority, Reviewed](approvals.md#guardrail-levels-and-strict).

### Octant Shield

Octant Shield is Octant's own automatic approval reviewer for every runtime that routes approvals through Octant. A Watcher reads outside content and a Judge answers approvals, and they never share input.

- The Judge never sees tool results or fetched content. A malformed answer, a timeout or an unreachable model means ask the person.
- Malicious-call classes go to the person or are refused, never allowed.
- Shield grants per call only, never a standing rule, and never widens the OS sandbox. On a marked thread it cannot allow irreversible, publish or new-egress classes.
- Its denial pause limits are settings (maintainer decision, 2026-11-21).
- The Watcher can only raise; its labels mark the thread and reach the Judge as kinds.
- Shield sends no telemetry, counts against spend ceilings and journals every decision.
- Automatic model calls are set from a local window or a device the host's own person paired (maintainer decision, 2026-11-12); selection is manual and never fails over.
- A release with Shield requires measuring its false-allow rate on the fixture set.
- Claude Code names every call's command or checkout-relative file path as Codex does, one redacted, bounded line journaled on the call's row: the approval well shows it, and Shield's remote-command and forge records read it (maintainer decision, 2026-11-28).

Not built yet:

- The false-allow rate of a real model: not yet measured.
- Automatic model calls on the phone: the paired browser offers them; the phone has no screen for it.

Status: Partly built. Since: 2026-10-31. Detail: [Architecture: Octant Shield](shield.md#octant-shield-1).

### Safe networks

The person names trusted places (hosts, domains, address ranges, private-network tags) whose egress passes by rule.

- Only a person changes the places and the Network limits switch, at a local window or a device the host's own person paired (maintainer decision, 2026-11-12); each change is journaled.
- Network limits are off by default, because Octant never takes a provider's core features away (maintainer decision, 2026-11-14). They apply only to sandboxed runtimes.
- With limits on, a sandboxed runtime reaches only its provider's endpoints, its Project's egress rules and these places; elsewhere goes to the Judge at Auto or the person, journaled per host.
- No place reaches a link-local address, and taint suspends places for a marked thread.
- Live Codex and Claude turns with limits on, and measuring an ordinary Code turn's hosts, are maintainer checks still owed.

Status: Built. Since: 2026-10-31. Detail: [Architecture: Provider runtime network](network-egress.md#provider-runtime-network) and [Octant Shield](shield.md#octant-shield-1).

### Server SSH profiles

The person registers their own servers with an action profile (Read-only, Operate or Admin), and SSH to a registered server is judged by that profile in Work and Code alike.

- A local window or a device the host's own person paired edits the registry, journaled.
- Keys stay out of the agent: the session gets the SSH agent (resolving `SSH_AUTH_SOCK`, SSH config `IdentityAgent`, and the platform 1Password SSH agent socket) or the broker, which signs only that server's login (maintainer decision, 2026-12-04). At Full access on macOS and Linux, registered servers also route through Octant's host-key-bound wrappers while `Host * !<aliases>` + `Include ~/.ssh/config` and a preserved `SSH_AUTH_SOCK` keep unregistered hosts and `git` over SSH working as a soft default (maintainer decision, 2026-12-09).
- Settings › Permissions › Servers lists discovered `~/.ssh/config` host aliases and detected SSH auth channels so the person can whitelist servers first, with a journaled toggle (default off) for also sharing unregistered `~/.ssh/config` aliases outside Strict (maintainer decision, 2026-12-04).
- Destructive or lock-out actions go to the person at every level below Full access; at Ask first the first connection to each host in a thread asks.
- Every remote command is journaled with its host; remote output passes through the Watcher; a runbook grants nothing.

Not built yet:

- A command record with exit status for OpenCode, ACP agents and Pi: they do not name their commands, so Shield's decision is their record.

Status: Partly built. Since: 2026-10-31. Detail: [Architecture: Octant Shield](shield.md#octant-shield-1) and [Modes](thread-lifecycle.md#modes-chat-work-and-code).

## Key providers

### Key providers run as themselves

A key provider (Claude Code, Codex, OpenCode, Mistral Vibe and every ACP agent) runs inside Octant as it runs on its own: its native subagents, web tools, skills and home configuration, and the Project's hooks, MCP servers and plugins, plus Octant's journal and views. Octant adds capabilities and takes no core feature away.

- The person's own setup is on by default at every level, and each call still meets the thread's level. Plan stays read-only and runs no home hooks; Chat has no folder and no shell.
- The person turns the setup off per account (Run as itself) or per thread (Account default, On, Off). Off beats Full access, and a thread's On never grants a Project's code. Only the host's own person changes these switches, journaled.
- An account turned off keeps the runtime's own web search and fetch off in every mode and at every level; nothing else turns them back on (maintainer decision, 2026-11-15).
- Turning the setup on never turns on the provider's own memory, telemetry or self-update ([A provider's own memory](#a-providers-own-memory), [Provider telemetry and self-update are the person's switches](#provider-telemetry-and-self-update-are-the-persons-switches)).
- A Project's own code loads in every Project the person added, outside Plan; under Strict only where the person allowed it, with one quiet notice per Project ([Adding a Project trusts it for every agent](#adding-a-project-trusts-it-for-every-agent); maintainer decision, 2026-11-18).
- Accounts turned off before 2026-11-14 read as on after upgrade, and downgrade is not supported.
- Each provider's own rules: [Claude Code decides with its own permission modes](#claude-code-decides-with-its-own-permission-modes), [Claude Code's full tool preset](#claude-codes-full-tool-preset), [Codex runs as itself](#codex-runs-as-itself), [OpenCode runs as itself](#opencode-runs-as-itself), [Mistral Vibe runs as itself](#mistral-vibe-runs-as-itself), [ACP agents run as themselves](#acp-agents-run-as-themselves).

Status: Built. Since: 2026-11-14. Detail: [Architecture: Providers](provider-registry.md#driver-policy-catalog-and-accounts) and [Provider runtimes: Key providers](provider-runtimes.md#key-providers).

### A provider's own memory

Each Claude Code and Codex account has its own memory setting, on by default in Work and Code outside Plan; OpenCode and Mistral Vibe carry none.

- Only the host's own person sets it, journaled (maintainer decision, 2026-11-12). Run as itself, a trusted Project and Full access never turn it back on.
- In Plan and Chat, Claude Code's memory loads read-only; Codex's follows the setting outside Strict (maintainer decision, 2026-11-21) and stays off under Strict, because Codex writes memories in the background.
- Accounts that turned memory off before 2026-11-14 read as on after upgrade.

Status: Built. Since: 2026-11-14. Detail: [Provider runtimes: Key providers](provider-runtimes.md#key-providers).

### Claude Code decides with its own permission modes

Outside Strict, in Work and Code outside Plan, Octant maps its levels onto Claude Code's native permission modes, and Claude Code's own engine and the person's Claude rules decide each tool call (maintainer decision, 2026-11-15).

- A session that reads no Claude settings keeps Octant's gate and sandbox.
- Octant keeps its own ask only for the calls its server must answer (questions, publishing, wake-ups, `Workflow`, leaving Claude's sandbox, paths and worktrees outside the session's folders).
- A call past every Octant refusal follows the person's own allow rules, a trusted Project's included; only a real ask becomes an Octant approval, decided and journaled on the server (maintainer decision, 2026-11-14).
- A session-kept approval goes back as Claude Code's own session rule, never written to the person's settings (maintainer decision, 2026-11-25). It is kept only when the person answers Allow for this session, on an ask the driver marks as one it can keep (maintainer decision, 2026-12-07).
- Strict, Plan and Chat keep Octant's gate.

Status: Built. Since: 2026-11-15. Detail: [Architecture: Security and authority](approvals.md#approval-policies) and [Provider runtimes: Full built-in tool set](provider-runtimes.md#full-built-in-tool-set).

### Claude Code's full tool preset

Outside Strict, Plan and Chat, Octant offers Claude Code's full built-in tool preset with no Octant deny list (maintainer decision, 2026-11-15).

- Under Strict, Work and Code hold the set less a withheld list whose every entry would break a server rule; an unknown tool asks below Full access, so a new tool fails closed.
- A turn has no tool-call cap; asks past their caps wait in line (maintainer decision, 2026-11-14).
- A path, working directory or worktree outside the Project's folders asks below Full access and is refused in Plan, Chat and Strict; secret-path refusals stay (maintainer decision, 2026-11-25).
- Leaving Claude's sandbox asks below Full access, is never covered by a remembered answer, is journaled as unsandboxed, and is refused in Plan. `git push` and `gh` writes ask below Full access.
- Plan keeps its read-only list, and Chat its list with no filesystem or shell. Background work: [Background tasks and turns a runtime starts](#background-tasks-and-turns-a-runtime-starts); plan tools: [Providers plan in Plan](#providers-plan-in-plan).

Status: Built. Since: 2026-11-15. Detail: [Provider runtimes: Full built-in tool set](provider-runtimes.md#full-built-in-tool-set).

### Background tasks and turns a runtime starts

Background commands and command watches run outside Plan, and a Work or Code turn completes when the reply is done while its background tasks keep running as live tasks (maintainer decision, 2026-11-14).

- A turn the runtime starts on the idle thread runs at the thread's level, journaled with the runtime as its origin, and answers no tool call until the host attached it.
- The kept session is held to the thread's level, provider, model, binding and folder, and stops when its tasks end, when the person stops or changes the thread, or at the host's limits (maintainer request, 2026-11-15). Live tasks share one idle waiting row above the composer with Code pull-request waits, wake-ups, and working subagents; a per-task Stop appears in Details only where the driver reports it can stop that task alone (maintainer decision, 2026-11-26).
- In child runs and single-use sessions such a turn is held inside the person's turn, through the same gate.
- `Workflow` starts ask below Full access, and a remote run is refused. Scheduled wake-ups are answered from the thread's Octant-owned wake-ups, never run by the runtime ([Wake-ups the agent schedules](#wake-ups-the-agent-schedules)).
- After a restart, the next admitted Work or Code turn names the tasks the restart cut off, once, as a fixed host note that says they may no longer be running; labels are one line, redacted, at most 160 characters. The list lives in a host-local table, not the journal (maintainer decisions, 2026-12-07).

Not built yet:

- A separate origin marker in Chat and child runs: they fold the runtime's turn in without one.

Status: Partly built. Since: 2026-11-14. Detail: [Provider runtimes: Background commands and runtime-started turns](provider-runtimes.md#background-commands-and-runtime-started-turns).

### Starting a thread from a provider's own session

An empty Work or Code thread can start from one of the person's own sessions of the same account and folder begun outside Octant, for Claude Code, Codex, OpenCode, Pi and ACP agents that list their sessions (maintainer decision, 2026-11-14).

- Only the person adopts one. A session an Octant thread holds is never offered, and two threads never drive one session.
- The adoption is journaled, the thread is marked as carrying outside content from its start, and the first turn resumes only on the provider, model, binding and folder it was adopted under (maintainer request, 2026-11-15).
- A Code fork or rewind on OpenCode and Pi continues their own copy of the session, never changing the source.
- A Code Project's outside sessions import in one action, each as its own thread: Import all walks every page until the driver says no more remain, and a session it could not reach is refused, never skipped, Choose sessions ticks every box, a session a thread holds is skipped, and each new thread takes the session's own title at the Project's own level, archived again if the import fails. Work keeps single adoption (maintainer decisions, 2026-12-07).
- Imported earlier conversation is bounded, journaled once, marked as imported, and never sent back to the provider or billed (maintainer decision, 2026-11-20).

Not built yet:

- History import for OpenCode: its message shape is not one Octant reads.
- Carrying imported messages in a provider-switch handoff or a fork: not built.

Status: Partly built. Since: 2026-11-14. Detail: [Provider runtimes: Sessions started outside Octant](provider-runtimes.md#sessions-started-outside-octant), [Imported history](provider-runtimes.md#imported-history) and [OpenCode subagents, Strict and sessions](provider-runtimes.md#opencode-subagents-strict-and-sessions).

### Providers plan in Plan

A key provider plans in Plan as it does on its own, and its plan becomes the reply under a **Proposed plan** heading (maintainer decision, 2026-11-14).

- The runtime never switches its own mode: Claude Code's plan-mode calls become level-change approvals the person answers at every level, journaled. An approved plan returns the thread to the level it left, never Full access.
- Entering Plan inside a running turn applies in place, and the gate then refuses every write and shell call (maintainer decision, 2026-11-18). Leaving Plan always ends the turn.
- Outside Strict, an approved Claude Code plan is carried out by a turn the host starts; declining starts nothing (maintainer decision, 2026-11-25).

Not built yet:

- A continuation for Codex: its proposed plan is reply text with no card to approve.
- A provider-proposed thread plan: no provider has a path to the person's thread plan ([Provider runtimes: Native plan capture](provider-runtimes.md#native-plan-capture)).

Status: Partly built. Since: 2026-11-14. Detail: [Provider runtimes: Plan mode as level changes](provider-runtimes.md#plan-mode-as-level-changes) and [Native plan capture](provider-runtimes.md#native-plan-capture).

### Provider question sets

An agent's several questions reach the person as one questionnaire answered once, whichever provider asked (Claude, Codex, OpenCode, an ACP session form, Octant's harness) and in Chat, Work and Code (maintainer decision, 2026-11-28; it replaces the per-question cards the 2026-11-14 entry for Codex and OpenCode described).

- Each question keeps its header, its choices with descriptions, a recommendation (a provider's "(Recommended)" label mark), single or multiple choice, and a written answer where the provider takes one. The provider gets one reply in its own answer shape and its own labels.
- No question path cuts choices: every one shares a ceiling of twenty, a provider offering more is refused, and a Work, Chat or Code prompt says how many choices it could not show.
- A set a questionnaire cannot hold (more than four questions, a Codex question with no choices, or a secret question outside Strict) keeps one request per question.
- Under Strict, a question asking for a secret is refused with a message to the model and never shown.
- Outside Strict, a Codex secret question is shown, answered in a masked field, and the answer goes to the Codex process in memory only; the journal records only that one was given (maintainer decisions, 2026-11-21).
- Only the person answers, never an agent acting for them. A subagent takes its parent's Strict value, and its set is asked on the parent's thread as the same one questionnaire.
- Rows in Needs you, Inbox and Home say how many questions wait and open the thread; a sidebar or phone row waiting on a question says Input.
- The card is compact: each option is one quiet row, and a written answer waits behind an Other… row. A set of several is answered one at a time with Back and Next or all at once, switched in the card and remembered per device; until the person chooses, more than two questions, a phone-width screen or a stacked card past 45% of the window's height shows one at a time (maintainer request, 2026-11-29).
- One real-provider smoke per provider (Claude, Codex, OpenCode, an ACP agent with form questions) and a phone simulator check are maintainer live checks still owed.

Status: Built. Since: 2026-11-28. Detail: [Provider runtimes: Provider question sets](provider-runtimes.md#provider-question-sets) and [Workspace: Inline questionnaires](workspace.md#inline-questionnaires).

### Codex runs as itself

Codex keeps its Project skills and, in Chat, the person's tool servers and plugins, and reads the Project's `AGENTS.md` in Work as in Code (maintainer decision, 2026-11-14).

- Its own subagents run at every level as child runs, answered through the parent's approval path. With Run as itself off they stay off unless the thread's On, the Project's trust or Full access turns them on; a thread's Off keeps them off.
- A session-kept approval is Codex's own session grant, outside Strict only.
- See also [Codex's own review runs in Octant](#codexs-own-review-runs-in-octant) and [Codex loads its own Project configuration](#codex-loads-its-own-project-configuration).

Status: Built. Since: 2026-11-14. Detail: [Provider runtimes: Codex](provider-runtimes.md#codex).

### OpenCode runs as itself

Octant runs OpenCode 2 from 2.0.22 as it runs on its own: its skills, the person's MCP servers and permission rules, and a Project's own configuration (maintainer decisions, 2026-11-14 and 2026-11-25).

- An older release is refused by name; a feature that needs a later release is off there and never refuses the session.
- The person's deny rules hold at every level, Full access included; their allow never opens an outside folder the level asks about or refuses (maintainer decision, 2026-11-25).
- From 2.4.1, outside Strict, Work and Code with Run as itself on read the person's own configuration, and Octant adds only the level's rules; a session that cannot be held to the level is aborted. Strict, Plan, Chat and a sandbox keep Octant's private configuration.
- Reads inside the Project run unasked at every level; protected files stay refused. Outside folders ask below Full access and are refused in Plan.
- Outside Strict, Plan and Full access, Octant's tools are offered labelled as mixed (maintainer decision, 2026-11-25). Subagents: [OpenCode's task subagents run outside Plan](#opencodes-task-subagents-run-outside-plan).

Not built yet:

- A notice when a launch withholds Octant's tools: the provider contract has no runtime event for it.
- A level change in place on the person's own configuration, and warm server reuse between turns: OpenCode starts a new server for every turn.

Status: Partly built. Since: 2026-11-14. Detail: [Provider runtimes: OpenCode](provider-runtimes.md#opencode), [OpenCode 2 on the person's own configuration](provider-runtimes.md#opencode-2-on-the-persons-own-configuration) and [Octant's tools outside Strict](provider-runtimes.md#octants-tools-outside-strict).

### OpenCode's task subagents run outside Plan

OpenCode's `task` subagents start without asking outside Plan, at every level.

- This covers `subagent` and its older name `task`, in Work, Code and Chat.
- Plan denies both.
- A person's own OpenCode rule that denies `task` wins.
- Each child session's requests reach the person through the parent's approval path at the thread's level. Octant's server answers and journals them.

Status: Built. Since: 2026-11-15. Detail: [Provider runtimes: OpenCode subagents, Strict and sessions](provider-runtimes.md#opencode-subagents-strict-and-sessions) and [Architecture: Security and authority](approvals.md#approval-policies).

### Mistral Vibe runs as itself

Mistral Vibe loads its own skills and Project context, the account's MCP servers, connectors and hooks, and a trusted Project's `.vibe` setup under its own folder trust (maintainer decision, 2026-11-14).

- Its subagents run in Work and Code outside Plan as child runs. Their requests name no tool, and a subagent may approve its own tools, as in Vibe; the maintainer accepted both, and each child run says so.
- It stays on the ACP bridge. Questions and usage are claimed only for the verified 3.0.3 release; the signed-in 3.0.3 question check is a maintainer live check still owed.

Not built yet:

- Supplementary file-review reads: the capability stays off pending signed-in 3.0.3 read and cold-resume evidence.
- Requested native compaction: its allowlist stays empty pending signed-in compaction and cold-resume proof.
- Native review: no path to it is built.

Status: Partly built. Since: 2026-11-14. Detail: [Provider runtimes: Mistral Vibe surface](provider-runtimes.md#mistral-vibe-surface).

### ACP agents run as themselves

Every ACP agent is a key provider: its account and thread switches work as the others' do, and outside Strict nothing of its own setup is held back (maintainer decisions, 2026-11-14 and 2026-11-21).

- Under Strict, or with the setup turned off, the Project's entries load only on the Project's allowed code and the home entries only with the person's setup. Plan stays read-only.
- Each agent's own subagents run in Work and Code outside Plan. A request naming a call Octant never saw asks under the thread's level and marks the thread as having read outside content.
- Outside Strict an agent runs on the person's real home where its setup is carried, no Octant sandbox applies, and its session store is the same on both homes (maintainer decision, 2026-11-25).

Not built yet:

- The person's real home for Devin, Goose, fx and added ACP agents: nothing confirmed pins their session stores ([Provider runtimes: The home an ACP agent runs on](provider-runtimes.md#the-home-an-acp-agent-runs-on)).

Status: Partly built. Since: 2026-11-14. Detail: [Provider runtimes: ACP agents run as themselves](provider-runtimes.md#acp-agents-run-as-themselves).

### Provider slash commands and the `@` menu

A provider's own slash commands are listed in every composer's `/` menu beside Octant's, labelled as the provider's, and run in every mode, Chat and Plan included; the level's tool rules decide what a command may do (maintainer decisions, 2026-11-14 and 2026-11-16).

- Kimi Code runs only a command its session or readiness check listed; no reviewed inventory refuses a release (maintainer decision, 2026-11-21).
- Codex's own skills and plugins are listed in the `@` menu, never one Octant switched off for the thread (maintainer requests, 2026-11-18 and 2026-11-19).

Status: Built. Since: 2026-11-14. Detail: [Provider runtimes](provider-runtimes.md) and [Architecture: the composer's `@` and `/`](provider-runtimes.md#managed-runtime-tool-transport).

### Octant adds no restrictions of its own unless Strict is on

A person who moves from a provider's own CLI to Octant keeps every workflow that worked there. Octant's extra protections are the opt-in Strict setting, and Full access adds nothing (maintainer decision, 2026-11-16).

- Strict is set per thread, as a Project's default, and as the Code and Work defaults; the host resolves it at each launch and call.
- Outside Strict a provider gets the person's environment less `OCTANT_*` and the variables that would sign it in as another account (maintainer decision, 2026-11-26). Under Strict it gets a fixed list plus the names the person lets through.
- Outside Strict, outside content marks the thread but withdraws nothing and adds no asks; a provider's own tools may use the files Octant protects, except Claude Code's file tools below Full access. Strict restores each guard.
- A provider's own git, `gh`, approvals, plans and working directories stay native; Octant's pull-request tools and Shield keep their merge rule and forge hard lines (maintainer decisions, 2026-11-25).
- Octant's own agents work unattended at their thread's level; turn budgets and stall and loop stops apply only under Strict, which otherwise only notice (maintainer decisions, 2026-11-25).
- `octant agent --full-access` and a home-folder extra folder are refused from anything but the host's own window, and under Strict.
- Opt-in Blocked tools apply with or without Strict, changed only by the host's own person. Each Strict launch journals what Strict kept.
- Octant's own agent tools show no card outside Strict at any level but Plan, as at Full access: pull-request and tracker writes, Project, environment and theme changes, routine proposals, memory, the Browser, Computer, desktop transfers and an agent's extension of a desktop on this computer, images, clips, narration, transcripts, and booting, recording or rotating a device. Commands, builds and device input follow the level; the Full access rule's closed list still asks; a request with reference images keeps its card. A helper and an automation run read the Strict of the thread they work for. The comment, issue and memory switches read on when never set, so under Strict too an unset Project writes those without asking; under Strict an unlinked or new issue still asks below Full access (maintainer decisions, 2026-12-07 and 2026-12-08; [Approvals](approvals.md#guardrail-levels-and-strict)).
- Kept at every Strict value: read-only Plan, Chat with no folder or shell, outside folders asking below Full access, refused secret questions, Run as itself off keeping web tools off, and signing in only as the account chosen in Octant.

Not built yet:

- The Let-through list for an OpenCode, ACP or Pi launch that keeps or chose a sandbox outside Strict, a version read, a provider's tooling commands and a runtime placed on a server: each builds its environment on a path the list is not wired into.

Status: Partly built. Since: 2026-11-16. Detail: [Architecture: Security and authority](approvals.md#approval-policies).

### Claude artifacts and Claude Design work as in Claude Code

With an account's Claude artifacts switch on, Claude's `Artifact` tool works as in Claude Code, so Claude Design's `/design` and `/slides` work in Octant (maintainer decision, 2026-11-16).

- Outside Strict the account switch alone decides the offer. Strict keeps the thread's choice and the publish-only, Project-file rule.
- Work and Code get every action; a publish of a local file follows the thread's file rules. Chat and Plan get read-only actions.
- A thread's calls reach only the claude.ai account it runs on, and each publish journals its account. An API-key account never offers the tool.

Status: Built. Since: 2026-11-16. Detail: [Provider runtimes: Claude Code](provider-runtimes.md#claude-code) and [Architecture: Security and authority](approvals.md#approval-policies).

### Codex's own review runs in Octant

Codex's built-in `/review` runs in every Work and Code mode, Plan and Strict included, on the thread's checkout, and Octant never refuses it there (maintainer decisions, 2026-11-16 and 2026-11-18).

- It runs with no approvals in a read-only sandbox: Codex's own outside Octant's sandbox, Octant's inside it.
- Its findings show as a review result, not as edits, and reach the session's own thread. Chat does not start one.

Status: Built. Since: 2026-11-16. Detail: [Provider runtimes: Codex](provider-runtimes.md#codex).

### Codex loads its own Project configuration

Codex loads its own Project configuration in every Project the person added, outside Plan; under Strict only once the person allowed the Project's code (maintainer decisions, 2026-11-16 and 2026-11-18).

- Trust is stated per thread, never written to Codex's `config.toml`, and no folder is marked untrusted.
- Plan records no trust and still reads `AGENTS.md`. Codex's own denylist of Project keys stays.

Status: Built. Since: 2026-11-16. Detail: [Provider runtimes: Codex](provider-runtimes.md#codex) and [Architecture: Providers](provider-registry.md#driver-policy-catalog-and-accounts).

### Adding a Project trusts it for every agent

Adding a Project, or an extra folder to a thread or Project, is the person's trust decision for every agent on that Project's threads (maintainer decision, 2026-11-18).

- Outside Strict every Work or Code Project is trusted; under Strict only for the providers it lists, and Strict holds the Project's code until the person allows it once per Project.
- Each provider is told the folder is trusted per launch, never by a write to the person's configuration. No folder is marked untrusted, and instruction files are read in every mode.
- Folders outside any Project still ask below Full access.

Not built yet:

- Grok Build, Mistral Vibe, GitHub Copilot, Devin and Kimi Code keep their own folder-trust lists: Octant does not set them at launch.

Status: Partly built. Since: 2026-11-18. Detail: [Architecture: Security and authority](approvals.md#approval-policies), [Architecture: Providers](provider-registry.md#driver-policy-catalog-and-accounts) and [Provider runtimes: Codex](provider-runtimes.md#codex).

### Any ACP agent can be added

A person may add an agent from the public ACP registry or their own local command, through the plugin model (maintainer decision, 2026-11-16).

- Installation, trust and enablement stay separate steps, each journaled and only the host's own person's; discovery grants nothing.
- An enabled agent the person has not trusted starts in Octant's sandbox with none of their setup and none of Octant's tools.
- A managed install runs nothing it fetched until **Trust**, which runs deferred install scripts, sandboxed under Strict (maintainer decision, 2026-11-19). On macOS, confined npm starts lifecycle scripts with the absolute system shell.
- A probe-next agent may ship as an unverified profile that claims only what its sessions show (maintainer decision, 2026-11-21). Google Antigravity: [Google Antigravity runs on the person's own sign-in](#google-antigravity-runs-on-the-persons-own-sign-in).

Not built yet:

- The other probe-next agents' profiles: none has a signed-in probe on record.
- Cursor's recheck: its compatibility probe has not run.

Status: Partly built. Since: 2026-11-16. Detail: [Provider runtimes: Any ACP agent](provider-runtimes.md#any-acp-agent), [Registry coverage](provider-runtimes.md#registry-coverage) and [Architecture: Extensions and skills](extensions.md#extensions-and-skills-1).

### Google Antigravity runs on the person's own sign-in

Google Antigravity runs the official `agy` CLI unmodified as `agy acp`, under the rules Google sets for ACP clients (maintainer decision, 2026-11-20).

- Outside Strict, Work and Code start it unsandboxed at every level; Chat, Plan, Strict and an explicit sandbox stay sandboxed.
- Octant never spoofs identity, reads the CLI's credentials, or rotates accounts. On the personal sign-in, account windows are read directly from `agy`'s official `agy usage --json` command (`agy` 1.5.22+, zero tokens), falling back to any existing passive `statusLine` snapshot on older `agy` builds while keeping Disconnect reachable if a legacy status-line hook is still installed.
- On the personal Google sign-in all workflow restrictions are lifted following Google's 2026-12-01 Terms and FAQ update explicitly permitting the unmodified `agy` harness through supported interfaces (ACP UIs, subagent/tool calls from other harnesses, headless `agy -p`, and supported hooks/extensions) with enforcement scoped to Antigravity access only (maintainer decision, 2026-12-01; supersedes the 2026-11-25 and 2026-11-29 personal-sign-in blocks). Every `AcpPersonalSignInRefusals` hook stays wired on `ACP_AGENT_PROFILES.antigravity.personalSignIn` (set to `{}`) so legacy saved configs decode unchanged and any single boundary remains a one-line edit if vendor terms change again.
- Gemini API key and Agent Platform remain available sign-in choices in Settings (maintainer decision, 2026-11-22).
- Its signed-in live probe is a maintainer check still owed.

Not built yet:

- An Agent Platform instance as a helper target outside Strict: helpers now take their parent's Strict value, and admitting it there is not built.

Status: Partly built. Since: 2026-11-20. Detail: [Provider runtimes: Google Antigravity](provider-runtimes.md#google-antigravity) and [Any ACP agent](provider-runtimes.md#any-acp-agent).

## Release scope

### Technical preview boundary

The first release is the technical preview for Apple-silicon Macs, with the provider-neutral plugin and skill marketplace. Signing, notarization and self-update ship as one deliverable, because an updater on an unsigned app is an unauthenticated code-delivery channel.

- It ships when a maintainer approves the first stable tag; daily builds stay previews and Linux is not part of it.
- The newest Preview may be the latest release only until the first stable one exists (maintainer decision, 2026-11-22).
- `octant server install|upgrade` refuses an unverified headless build unless the person passes `--self-built` (maintainer decision, 2026-11-19).
- The minimum is macOS 15.0, which the bundled Simulator tools need (maintainer decision, 2026-11-22).
- In scope: connectors, Code's Git and pull-request work, a person's merge from any client, host-local routines, the levels, key providers' native features, Shield, [provider terminals](#provider-terminals) (maintainer decision, 2026-11-21), and public Canvas links through the self-hostable `apps/share`, with no Ogard Labs instance (maintainer decision, 2026-11-07).
- A narrow public entrance on the person's own hub is in scope: visitor links, webhook triggers, and an end-to-end encrypted channel for the person's own paired devices, through the hub's Tailscale Funnel switch or a front the person runs, with failover and no Octant-run service (maintainer decision, 2026-11-26; partly built, run only on loopback; [Hub public entrance](#hub-public-entrance)).
- An agent merges as [Pull-request merge](#pull-request-merge) allows: with no card unless the person turned the Project's Agents may merge switch off (maintainer decision, 2026-12-07).
- Out of scope: cloud scheduling, an Octant-operated hosted service, physical phones and tablets, and store upload, submission and release (maintainer decision, 2026-10-29).
- An unauthenticated download of the latest link, and the first release run that signs a headless build, are maintainer checks still owed.

Status: Built. Detail: [Architecture: Current Release Boundary](../architecture.md#current-release-boundary).

### Native Windows QA packaging

A matching Windows x64 host may build a portable desktop QA archive and check its native dependencies inside packaged Electron.

- The archive acquires no native profile and by itself enables no host admission, credentials, Work or Code, installer or update channel; those follow the [Windows sequence](#one-desktop-app-linux-next-windows-later).

Status: Built. Detail: [Architecture: Current Release Boundary](windows-platform.md#desktop-platform-sequence-and-windows-qa).

### External user guide and maintainer-owned publication

The guide lives in `Ogard-Labs/octant-site/docs`, outside the application monorepo, and builds on its own for `https://octant.sh/docs/`.

- Application changes update it through companion PRs linked in both descriptions.
- The maintainer releases the site artifact; no workflow deploys it.
- CI refuses tracked files under the former `apps/docs` path, so there is no second guide source.

Status: Built. Since: 2026-11-07. Detail: [Documentation build and VPS handoff](../docs-deployment.md).

### First-preview tracks are design-first

Everything on the work board is in scope for the first proper preview release (maintainer decision, 2026-11-06). There is no separate post-preview track.

- Each track is built only once its specification documents its boundaries. Remote SSH development environments are in scope ([Server Projects](server-projects.md)).
- Creating an account, spending money, submitting to a store, deploying a hosted service or weakening an invariant each needs a separate maintainer action.

Not built yet:

- The tracks whose entries mark them not built: each is built only once its specification documents its boundaries.

Status: Partly built. Since: 2026-10-26. Detail: [Architecture: Current Release Boundary](../architecture.md#current-release-boundary).

### One desktop app, Linux next, Windows later

Desktop is one product on macOS, Linux and Windows. Platform differences are fail-closed posture, never a second app.

- The sequence is the Linux shell, then the Linux AppImage with its signed feed, then Windows. Windows packaging and CI may proceed now (maintainer decision, 2026-11-06), but no Windows feed is trusted before the Linux signed feed has run on a real image.
- The simulator and the Apple workbench stay macOS-only. Window Glass is the platform's own material where one exists: Liquid Glass or vibrancy on macOS, Mica on Windows 11 22H2 and later, and an opaque framed window on Linux ([Visual character](#visual-character-voice-and-colour)).
- Windows follows the steps in [the Windows sequence](windows-platform.md#windows-sequence) (maintainer decision, 2026-11-14): a confinement launcher for Strict Codex catalog reads, Work and Code ([Windows below Full access](#windows-below-full-access); maintainer request, 2026-11-15), the CLI, and a per-user signed installer that fails closed (maintainer request, 2026-11-15).
- The release workflow signs through Azure using the release environment’s GitHub OIDC identity without a subscription ID. Windows must report `Henrik Øgård` as the verified publisher of the installer (maintainer decision, 2026-11-29).
- Each native building block admits no Windows startup, migration or thread by itself.

Not built yet:

- The packaged app reading the Windows feed and running the installer hand-off: waiting on the Linux signed feed on a real image.
- Ordinary Windows startup admission: it needs native packaged startup, attachment and stop evidence.
- Windows Strict outside [the supported Codex Work and Code path at Full access](#windows-strict-phase-1).
- The first signed release with Azure federation, and the CLI on a machine without an administrator token: maintainer checks still owed.

Status: Partly built. Since: 2026-10-16. Detail: [Architecture: Current Release Boundary](../architecture.md#current-release-boundary).

### Person-controlled update install

An update installs only after its feed signature and artifact hash verify, and only on a relaunch the person starts.

- The release must be strictly newer and name this app, platform, architecture and ring; anything unverifiable is refused, never downgraded.
- Install waits while agents are active.
- Automatic checks are off until the person opts in; first run asks once (maintainer request, 2026-11-12). A check carries only version, platform and architecture.

Not built yet:

- Windows updates: the Authenticode-checked installer hand-off is not wired in, so Windows refuses updates.

Status: Partly built. Detail: [Architecture: Current Release Boundary](release-engineering.md#updates).

### Scope hold until the Full access rule is built

Bots, the Nightly shared-host client, public Canvas links, and Browser upload and download manifests take no new scope until [The Full access rule](#the-full-access-rule) is built (maintainer request, 2026-11-12).

- The hold adds no rule to those features and removes none.
- Navigator's own panel and its face on the rail, the first step of Bots, are not held (maintainer request, 2026-12-01).
- Windows work is not held (maintainer decision, 2026-11-14).

Status: Designed, not built. Since: 2026-11-12. Detail: [Architecture: Current Release Boundary](../architecture.md#current-release-boundary).

### Windows below Full access

On Windows outside Strict, every level below Full access runs with the provider's own approvals, and with its own sandbox where it has one. Octant claims no sandbox there. Strict works on Windows only at Full access with Codex ([Windows Strict, phase 1](#windows-strict-phase-1)); everywhere else it is refused.

- The mode picker and the thread say the provider's own approvals decide; the server answers and journals every ask.
- Strict below Full access and a kept sandbox are refused by name, by the server and by each launch.
- Every runtime starts unconfined, is stopped with its whole process tree and keeps its ownership receipt; a Strict session never reuses a process started outside Strict.
- An npm `.cmd` shim starts the program it names, never through a shell.
- Plan stays read-only through the provider's own plan mode. Chat runs on any provider that can natively be given no folder and no shell.
- Octant's terminals, the harness shell, Project actions, tests, language servers and debug sessions run unconfined outside Strict with the level's asks, and are refused under Strict or a kept sandbox.
- Below Full access, an ACP launch whose person turned the agent's own setup off is refused wherever its profile holds setup back (maintainer decision, 2026-11-22).
- A live turn on a person's Windows machine is a maintainer check still owed.

Status: Built. Since: 2026-11-16. Detail: [Architecture: Current Release Boundary, Windows below Full access](windows-confinement.md#windows-below-full-access).

## Process topology and local trust

### Desktop, server and renderer roles

The desktop main process owns native windows, menus, the system keychain and all native pickers. The server is the single authority: it resolves a client principal for every request and journals every mutation. The renderer holds no authority of its own.

- A picker hands the server the path under the bridge secret; the renderer gets only a single-use receipt.
- A paired browser mounts the remote shell; the window-bound sidebar, dock and Settings are not served remotely.
- Process-local approvals and grants expire on the process authority clock, so a clock change cannot extend one and a restart discards them; no persisted clock value may block startup.
- Shared product state is host-owned; window layout and unsaved drafts stay client-context state.
- The renderer's first load stays within an exact byte budget that CI enforces. The budget is a fixed ceiling: bytes a change frees stay as shared headroom, and only a maintainer raises or lowers it (maintainer decision, 2026-12-09).
- A window with no saved size, or one whose size is reset, opens centred over 80% of the display's work area in width and 85% in height, never under 1440 by 900 where the display holds it; a saved size and place are restored (maintainer request, 2026-12-03: the first window covered a sixth of a 3840 by 2160 display).
- Crash recovery is bounded and an explicit quit wins.

Status: Built. Detail: [Architecture: Process topology](host-lifecycle.md#process-diagram-and-desktop-ownership).

### Local client context and loopback trust

The local trust class is "holds a secret only the host's OS user can read", not "is on loopback". Loopback plus an admitted origin proves nothing about the caller.

- A browser gets a session only through a short-lived one-time launch token bound to its renderer origin.
- Every CLI command and desktop window presents the bridge secret, sent only to the host named by the owner-only host receipt.
- The listener admits only its own origins; any other loopback page is refused.

Status: Built. Detail: [Architecture: Process topology](workspace.md#local-client-context).

### Mobile app and remote clients

The phone app is a remote-control client under the host's authority. Threads are host-owned; the phone stores only device keys, a host registry and session material.

- The phone creates threads and sends turns under each thread's authority. A Code thread's approvals, folder binding and file edits stay host-only on the phone, which has no editor; a paired browser edits files as [Remote reach into thread surfaces](#remote-reach-into-thread-surfaces) says. Work is as [Paired devices act as the person](#paired-devices-act-as-the-person) says.
- Side panes are read-only on the phone; per-run subagent detail stays with a local window (maintainer request, 2026-11-14).
- EAS Submit distributes processed iOS uploads to Octant Internal automatically. Internal beta distribution grants no authority; public store distribution needs a separate maintainer action.

Status: Built. Detail: [Architecture: Process topology](mobile-maturity.md#phone-app-and-offline-demo) and [Mobile maturity](mobile-maturity.md#phase-e-public-store-distribution).

### Desktop menu bar and context menus

The menu bar is the closed-window fleet roster, read from the host rather than from open windows. Context menus carry presentation and opaque action IDs only.

- The menu bar raises no notifications, and thread titles never enter the public health response or diagnostics.
- The renderer draws every context menu except the code editor's text-editing one (maintainer decision, 2026-11-15).
- A contribution cannot supply roles, callbacks, paths, URLs or native commands.
- The native View menu shows or hides the sidebar, the terminal and Environment through the window's own commands, showing the sidebar's and the terminal's chords without registering them (maintainer requests, 2026-11-29 and 2026-12-07).
- On Windows and Linux, File › Close registers no Control+W, which the shell reads.

Status: Built. Detail: [Architecture: Desktop menu bar](workspace.md#desktop-menu-bar) and [Architecture: Desktop context menus](workspace.md#desktop-context-menus).

### Language services and the debugger

Code editor language services and the debugger run as confined children the server launches per checkout. Agents read the same servers through two read-only tools.

- Agent reads never start or retarget a server. Edits apply through per-file save authority.
- A static server added from a folder installs untrusted and off until reviewed.
- A repository-tooling server starts only after a local-window approval, never in Plan, for a paired device or by an agent; the agent reads through one already running and marks what it reads as outside content (maintainer request, 2026-11-12).

Not built yet:

- The external editor from a paired device: `code.open-external-editor` is still local-host only.

Status: Partly built. Since: 2026-10-26. Detail: [Architecture: Process topology](language-services.md#code-language-services) and [Language services](language-services.md#debugger-session-rules).

### Host memory pressure

The host watches its own size and the system's memory pressure, and eases itself without stopping a running turn.

- A reading the platform cannot give is unknown, never normal.
- Memory limits and Computer resources are changed from a local window or a device the host's own person paired (maintainer decision, 2026-11-12), journaled.
- The report carries counts and levels only, and nothing leaves the machine.

Status: Built. Detail: [Architecture: Process topology](host-lifecycle.md#process-diagram-and-desktop-ownership) and [local work resource limits](host-lifecycle.md#local-work-resource-limits).

### Keep the computer awake while agents work

While agent work runs, the desktop holds a `prevent-app-suspension` assertion so idle system sleep does not cut it off. It never prevents display sleep, and the renderer holds none.

- The desktop reads only counts and the next routine due time, never titles or paths.
- Only a local window or a device the host's own person paired changes the setting.
- A host the desktop app does not own holds its own inhibitor: `caffeinate` on macOS, a `systemd-inhibit` sleep lock on Linux, and `SetThreadExecutionState` through Windows' PowerShell on Windows and inside WSL. The setting defaults to Always, the hold is released 60 s after work ends, and a failed hold is tried again while work continues.
- Live checks still owed by maintainers: macOS `pmset -g assertions` (desktop and `octant server run`), Linux `systemd-inhibit --list`, and Windows and WSL `powercfg /requests`.

Status: Built. Since: 2026-11-19. Detail: [Architecture: Keeping the computer awake while agents work](host-lifecycle.md#keeping-the-computer-awake-while-agents-work) and [Settings](settings.md#groups-and-pages).

### Other agents start work through the local CLI

Another agent on the host's machine starts and follows Octant threads through `octant agent mcp` or the `octant agent` command line. Both are local clients under the bridge secret, so the host keeps every authority decision.

- The caller is not the person: the server never answers a request listed for the person, never starts a thread at Full access, and adds a Project only when the call says the person asked. The person's own `--full-access` flag does start at Full access.
- Each tool call opens its own window authority and revokes it at the end.
- Remote callers have no path here.

Status: Built. Since: 2026-11-11. Detail: [Architecture: Native harness, scripted callers and other agents](native-harness.md#native-harness).

## App-managed tools

### Tool families and transport

App-owned tools are capability families with one tool per object. Every runtime gets the same definitions through the transport its adapter verified, and no transport edits a person's provider configuration.

- A family whose grant or capability is off is omitted, not advertised and refused; help never reaches the executor.
- Where a runtime keeps its own tool list, omission is per session, so the cached prefix changes only when a tool arrives.
- Late, duplicate or cancelled answers are refused.
- Every runtime gets one line per offered first-party tool saying when to use it (maintainer request, 2026-11-17); a first-party tool without one fails the build ([Agent tools](agent-tools.md#how-tools-reach-a-model)).
- The size of the instructions and tool definitions Octant gives each runtime, first prompt and later turns, is measured in-process and held to a checked-in budget with no headroom; CI fails on any difference (maintainer request, 2026-11-25).

Status: Built. Detail: [Architecture: Process topology](provider-runtimes.md#managed-runtime-tool-transport).

### Browser and Computer as tools

Browser and Computer are tools, not mentions. The host offers them on every eligible turn, and authority comes from the person's approval at the moment of action.

- Browser is offered in Work, Code, and Private-only Chat (never stored profiles in Chat). In Plan it admits only reads of the page already open (`status`, `snapshot`, `read-page`, `screenshot`, `diagnostics`, `audit`, `tab-list`, `wait`, `flow-list`, `help`) and `stop`.
- Computer is never offered in Plan. Outside Strict no level needs a first-action approval (maintainer decisions, 2026-11-19 and 2026-12-07); under Strict the first action in each application asks once.
- Under Strict below Full access, outside content makes every Computer action ask again; outside Strict the mark adds no ask.
- Only the person approves and stops control of this Mac, at a local window or a device the host's own person paired; a hub-introduced or restricted device is refused.
- The Browser asks only for a site on a signed-in profile (maintainer request, 2026-11-12); a Private page needs none (maintainer decision, 2026-11-17).

Status: Built. Detail: [Architecture: Process topology](host-lifecycle.md#process-diagram-and-desktop-ownership).

### GitHub reads for Code agents

A Code thread's agent reads its Project's delivery repository through one family, `octant_github`, which writes only to the thread's linked issues.

- The host fixes the repository to the thread's delivery target; no input names a repository or host.
- Every call re-checks the thread's authority; reads change nothing on GitHub.
- A Code thread's `octant_github` may read, create, comment on, close, link, and unlink issues of the delivery repository. Plan refuses writes; Full access and outside Strict do not ask (maintainer decision, 2026-12-07); under Strict below Full access writes ask unless the Project switch (on when never set) allows them without outside content, failing closed without repository write permission.
- Every cut is stated, and a size outside bounds is refused, not clamped.
- A read is journaled as outside content before the model sees it, and withheld when it cannot be.
- On a Project bound to a GitHub Enterprise host, the family reads and writes that host through its active `gh` profile; github.com's sign-in gates only github.com, and a host with no sign-in answers `unauthorized` with `gh auth login --hostname HOST` (maintainer decision, 2026-12-07; approved 2026-12-08). Detail: [Pull requests: Forge host](pull-requests.md#git-and-pull-requests).

Status: Built. Detail: [Architecture: Reading GitHub](pull-requests.md#git-and-pull-requests) and [Workspace: Boards and integrations](workspace.md#boards-and-integrations).

### Linear Project mapping and reads for Code agents

A host may connect more than one Linear account, and a Work or Code Project may bind a Linear account, team, and optionally a Linear project on the host. The binding scopes the issue browser, the `Create from…` picker, Start issue, linked-issue writes, and the Code agent's `octant_linear`, read-only except on the thread's linked issues (maintainer decision, 2026-11-24; multi-account support, 2026-11-28).

- Each connected Linear account keeps its own vault secret id, isolated plugin runtime, origin-pinned `authorizedFetch` (`https://api.linear.app` only), and per-account routine `connectionRevision` indexed in `integrations/linear-accounts.json` (`0600`); failed identity or index writes delete newly stored secrets and a damaged index fails closed (maintainer decision, 2026-11-28).
- Existing single-account hosts migrate lazily with `legacyRef` without moving tokens or making startup calls; omitting `accountRef` resolves only to `legacyRef` and never falls back to another account.
- Only a local window sets or clears a Project binding, journaled on `project.linear-target-changed@1` with optional `accountRef`.
- `octant_linear` uses the Project's bound account (never a model-supplied account), reads, creates, updates, comments on, links, and unlinks issues inside the bound scope, and journals outside content before returning data.
- A Code thread is linked to the issue it was created from and to the issues the person links; links change only from a local window or a host-person-paired device (maintainer decision, 2026-11-26).
- Under the Project's Keep linked issues up to date switch, off by default, the host moves linked issues forward to In Progress, In Review and Done, never backwards, and host-started turns move nothing. Every write attempt is journaled, and a token without write access fails closed.
- A live check against a Linear workspace with write access, a real GitHub issue, and two real Linear workspaces (revoking one while the other keeps reading) is a maintainer check still owed.

Status: Built. Since: 2026-11-24. Detail: [Host reads and commands: Linear issues](host-reads-and-commands.md#linear-issues) and [Workspace: Boards and integrations](workspace.md#boards-and-integrations).

### Zen assistant tool

Zen's assistant arranges its window's Zen space through one family, `octant_zen`, offered only to the Chat thread bound as that space's assistant.

- It reads layout, never element content, and every change names the version it applies to.
- It creates only Notes, Checklist and Timer widgets. Nothing creates a recipe widget; a recipe card saved before stays readable and removable (maintainer decision, 2026-11-30).
- Switching the Zen plugin off withholds the tool without deleting Zen data.

Status: Built. Detail: [Architecture: Zen assistant tool](workspace.md#zen-assistant-tool).

### One web search

Octant has one web search definition, `web-search`, offered to every Chat provider while research is on and by the native harness where its grant allows.

- A successful result marks the thread as having read outside content.
- Automatic routing prefers the provider's own search and falls back to SearXNG, so a fresh install can search (maintainer request, 2026-11-14).

Status: Built. Detail: [Architecture: Web search](web-search-backends.md#web-search).

### Web search backends and data policy

Octant's own `web-search` searches an ordered list of backends the person sets up, filtered by one host data policy (Any, ZDR only, EU only, EU and ZDR) (maintainer request, 2026-11-14).

- The policy governs only Octant's own backends; a provider's own search behaves as on its own (maintainer decision, 2026-11-15).
- The tool never names a backend; the answering backend is journaled.
- A backend is eligible only when the person states its ZDR or EU processing; with none eligible the tool is not offered.
- Only a local window or a device the host's own person paired changes the policy.
- Each key provider launches with its own search off wherever `webTools` is off.

Not built yet:

- Switching off a generic ACP agent's own search: the protocol gives Octant no switch for it.

Status: Partly built. Since: 2026-11-14. Detail: [Web search backends and data policy](web-search-backends.md).

## Canvas authority

### Canvas ownership and tiers

A Canvas belongs to its thread's Project, or, for a Chat thread in no Project, to the thread alone. Finished work comes in three tiers (typed blocks, static frames, running frames), each new block kind gated by a schema version.

- A thread-owned Canvas holds no file, shell, Git or network authority and is never mirrored or published to a replica; it can be shared through the export destinations (maintainer request, 2026-11-12).
- Plan keeps `create` and `revise`; the agent tool has no publish or share.
- An older runtime refuses a newer schema version rather than misread it.
- A person's change is a new head version with a host-stamped actor; a renderer never authors as an agent.
- `preview` renders with the network off and with no server address or credential.

Not built yet:

- A paired device's plain create of a Canvas: the create route resolves only a window's active Project, and the paired browser has no create panel yet.

Status: Partly built. Detail: [Architecture: Canvas documents, designs, and prototypes](canvas.md#canvas-documents-designs-and-prototypes).

### Canvas frame safety, import and sharing

Frames run nothing unless a design declares script. A running design never reaches the network unless the person turned on that Canvas's Allow network switch.

- No frame has both script and same-origin permission. A running design that cannot be verified network-free does not run.
- Allow network is per Canvas, off by default and journaled; only the person sets it, at a local window or a device the host's own person paired (maintainer decision, 2026-11-12).
- While on, the page reaches the network only through the host's filtering proxy (maintainer decision, 2026-11-13), which refuses private addresses and the host's listeners and sends no credential.
- A remote browser cannot network-contain a running frame; the Run control says so.
- A connector app's page policy names only the domains its server declared, and none in Strict, where it also waits for Run (a browser frame is not network-contained, and the Strict note says so); it runs on open otherwise and needs no Allow network switch (maintainer decisions, 2026-12-07). It is never imported as a design.
- Inline HTML visuals authored via `octant_html` (`blockId: "inline-visual"`, `size: "document"`, `theme: "workspace"`) run immediately in their thread under the same opaque-origin and desktop prototype host containment, validated `frameTheme` token injection, and visible host-owned Running/Stop chrome strictly outside the frame; third-party HTML imports and regular Canvas prototypes keep the manual Run gate.
- Import HTML fetches nothing it references; a device the host's own person paired imports into the Project it names (maintainer decision, 2026-11-12).
- A share carries a design only with the sharer's acknowledgement. A public link is off by default and published only from the person's approval card, never by an agent (maintainer decision, 2026-11-12).

Status: Built. Detail: [Architecture: Canvas documents, designs, and prototypes](canvas.md#canvas-documents-designs-and-prototypes) and [Canvas public links](canvas-public-links.md).

## Device transport

### Apple and Android scope

Apple development is simulator-only. Physical devices and store upload, submission and release are out of scope, and `octant_apple` offers no device or distribution operation.

- The host runs no device-control tool, signs nothing for a device and serves no device or distribution route; an agent that needs one uses its own provider tools under the ordinary sandbox and approvals.
- Journals with earlier device or distribution events replay unchanged.
- Octant never rewrites a project to make Apple discovery pass.
- After a restart, ambiguous device work is waiting or inconclusive, never verified.

Status: Built. Since: 2026-10-29. Detail: [Architecture: Device transport and evidence](device-workbench.md#device-transport-and-evidence) and [Device workbench](device-workbench.md).

### Device destinations and ownership

A simulator, emulator, local-Mac or computer-use destination has a stable host-local identity and an exclusive owner or lease. The screen is streamed through the host, authorized like a screenshot, and never stored.

- No other thread may reset, erase, shut down or take over a destination another workflow owns, and erase is never an implicit recovery step.
- Octant stops only a process it owns, never by broad name.
- Device activity, evidence and cancellation are scoped to the requesting task, checkout and authority; an action id alone grants no access.

Status: Built. Detail: [Architecture: Device transport and evidence](device-workbench.md#device-transport-and-evidence).

### Device input and agent device tools

Input rides the workbench control channel with actor attribution. Agent device tools follow the thread's level per operation, not one Full access gate on the whole tool.

- Reads run at every level, Plan included. Every other operation is an effect: Plan refuses it, Full access sends it, other levels ask.
- Allow input is a short host-memory grant for one thread and destination, and never covers boot, shutdown, Open URL or Rotate, which are confirmed on their own. The grant is the person's: allowed from one of their windows or devices, it holds on the others, and a device held to less than the person holds its own (maintainer decision, 2026-11-30).
- An input of unknown delivery is reported interrupted, and an off-screen point is refused, never clamped.
- Only an explicit screenshot sends a screen image to the model.
- `octant_terminal` follows the level: Plan refuses it, Full access runs it, below that each command asks, showing the whole command; one too long to show whole is refused. Work gets it too, as one shell per thread in its folder at the thread's level, never offered to a routine's run; on macOS and Linux it is confined at that level below Full access even outside Strict, and on Windows, which has no Octant sandbox, it runs unconfined outside Strict with every command and input asking below Full access and no answer remembered (maintainer decision, 2026-11-26).
- The shell outlives the turn that started it, under Strict too, and ends when the agent stops it, or as soon as the thread is archived, its folder changes or its ceiling narrows (Plan, a narrower level, Strict, or a scope or policy no longer current).
- `run` waits up to 30 seconds; a command still running then is left running and `run` returns its output so far with `commandCompleted: false`, in every terminal the tool drives; while it runs a new `run` is refused as busy, until it ends, is stopped, or, after the agent sent it Ctrl-C through `write`, its shell is back in the foreground with no completion; the next `read` after it ends reports its exit code, and after such an interrupt says it ended with the code unknown (maintainer decisions, 2026-11-17 and 2026-11-26). See [terminal tool](workspace.md#project-and-provider-terminals).
- Code intelligence and GitHub reads stay Code-only, because both are bound to a Code checkout and its delivery repository, and no Work Project repository link will be built (maintainer decision, 2026-11-26).
- PowerShell reports a clean return as success and preserves the final native exit code when an earlier cmdlet wrote an error. The shell keeps `$LASTEXITCODE` for later input.
- Checks on a real emulator and a real Mac are maintainer checks still owed.

Not built yet:

- iOS describe-ui and tap by element: they need the native device helper.

Status: Partly built. Detail: [Architecture: Device transport and evidence](device-workbench.md#device-transport-and-evidence).

## Modes, Projects and authority

### Modes

Modes are server-enforced domain policy, not renderer flags. The shell shows Work and Code; Work presents the Chat and Work domains together, and nothing converts a thread between Chat and Work.

- Chat and Work can be switched off; Code is always on. Turning a mode off deletes no data.
- Orchestrator, the mode switch's third choice, is not a mode: it is Code with the sidebar's thread list narrowed to coordinators and their workers, and New thread's own button, named New coordinator, starting one. Each window keeps its own; the server's mode, a thread's kind and its authority do not change (maintainer request, 2026-12-10). Detail: [Workspace: Sidebar](workspace.md#sidebar).
- Chat binds a memory-scoped Project or none, Work one root, Code one directory and a checkout in it. Reaching outside the root asks below Full access, runs at Full access, and is refused in Plan (maintainer decision, 2026-11-14). Octant's sandbox holds commands to the root in Chat, Plan and Strict; otherwise the provider's own sandbox holds the level ([Providers run in their own sandbox](#providers-run-in-their-own-sandbox)).
- Project memory belongs to one Project; moving it across Projects or modes is explicit and keeps provenance. [Person memory](#person-memory-across-projects) crosses Projects.
- Plan refuses Project memory writes. Below Full access, unless the Project's "Agents may write Project memory without asking" switch is on (it is when never set; maintainer decision, 2026-12-07), a write waits for the person's confirmation in the thread; only a local window or a person-paired device sets that switch (maintainer decision, 2026-11-12).
- Only a person moves a thread to another Project of its mode whose folder is or contains its own; it keeps kind, history and level, gains no reach, is journaled, and is refused while a turn runs or the thread waits on the person.

- The phone lists Chat, Work and Code threads together in one Threads place, narrowed by mode, computer and Project, with the sidebar's Status, Projects and Activity arrangements; its bar is the system's, icons only (maintainer request, 2026-11-25). Detail: [Mobile maturity](mobile-maturity.md#exists-today).

Not built yet:

- The Project memory confirmation card on a paired device's turn: the device has no card for it, so the write is refused like a host-started turn's (`isPairedDeviceScope` in `projectMemoryAccess.ts`).

Status: Partly built. Detail: [Architecture: Modes: Chat, Work, and Code](thread-lifecycle.md#modes-chat-work-and-code) and [Project memory](memory.md#project-memory); [Workspace: Sidebar](workspace.md#sidebar).

### Projects pinned to the icon rail

A person can pin a Project to the icon rail as a tile that opens it, at most six.

- Pinned Projects stand on the rail in both sidebar states, after More; the automatic list fills what they leave only while the sidebar is hidden.
- Pins are a saved shell preference by Project id; a pin for a missing Project is dropped only once the Project list is complete.
- Pinning grants nothing.

Status: Built. Since: 2026-11-11. Detail: [Workspace: Navigation and Projects](workspace.md#navigation-and-projects).

### Project icons

A Project shows the icon a person chose, else the favicon or app icon in its own folder, else its letter tile or folder glyph.

- The host reads a short fixed list of paths with no walk, pattern or network; the renderer never reads disk. A found file counts only with no symbolic link below the Project folder, at most 256 KB, matching its extension.
- Only a window on this host that can reach the Project sets or removes a chosen icon; a paired device only reads. The host keeps its own copy and never reads the picked path again.
- The icon is served on the authenticated Project API with `nosniff` and a script-forbidding CSP.
- An asker may name the picture types it draws (`Accept`), and gets the first icon of one of them. A phone draws no SVG, so it is served the PNG or ICO beside one; a chosen icon it cannot draw is answered as none.

Status: Built. Since: 2026-11-11. Detail: [Workspace: Navigation and Projects](workspace.md#navigation-and-projects).

### Code starting posture and Plan

Code starts at the level picked at first run (Auto where the provider has a reviewer, else Ask first), changed in Settings › Code › Access or per Project. Plan is always read-only.

- Creating a Code Project may initialize Git; if that fails, creation is refused and nothing is journaled.

Status: Built. Detail: [Architecture: Modes: Chat, Work, and Code](thread-lifecycle.md#modes-chat-work-and-code).

### Chat has no filesystem or shell authority

Chat has no file or shell authority by rule. A Chat session runs on its per-thread scratch directory, and every provider approval request is declined.

- Runtimes launch with exec and fork denied, or with no execution environment; a write-only sandbox is not enough, because reads never escalate.
- Octant-managed tools (research, Canvas) run on the host and are unaffected.
- Chat loads the person's tool servers, skills and subagents when the provider [runs as itself](#key-providers-run-as-themselves), with no folder and no shell (maintainer decision, 2026-11-14). Its provider memory follows [Plan and Chat tool parity](#plan-and-chat-tool-parity).

Status: Built. Detail: [Architecture: Modes: Chat, Work, and Code](thread-lifecycle.md#modes-chat-work-and-code).

### Person memory across Projects

Octant keeps a memory of the person beside Project memory, learned from threads and given to every new thread on every provider. It is on by default with no per-entry prompt; the person can turn it off.

- It reads only the title and the person's own messages, never answers, tool output or files; secrets are redacted before the call and before storage.
- Distillation calls are tool-less, on the thread's account unless Settings picks another, under the Project's provider rule and spend ceilings, and never fall over to another account (maintainer decision, 2026-11-25).
- `octant_remember_person` keeps only a quotation of a message the person typed in that turn, proven by the host's own mark; outside content can never create an entry (maintainer decisions, 2026-11-16 and 2026-11-25).
- Readers follow the thread's participation rules. A hub-roster device, a device paired below Full, and a peer-delegated turn never read it.
- Sync is off per computer by default. Local enrollment approves the other owner computer's identity key and listener pin for direct exchange of eligible entries only. One chosen computer orders changes and every enrolled computer journals its applied state (maintainer decision, 2026-12-02).
- Settings › Memory lists, edits and deletes entries. An erasure is applied before an enrolled computer uploads pending text after reconnecting. The applied revision and pending erasure status are visible in Settings and completeness is recorded in the host export.
- A queued erasure stays with its original pairing. Confirmed revocation or replacement clears the queue before fresh enrollment.
- Open risk: whether background calls on subscription sign-ins fit each provider's terms is unsettled; `personMemoryDistillationAllowed` is the seam where a per-provider answer lands, and it allows every provider today.

Status: Built. Since: 2026-11-01. Detail: [Architecture: Person memory](memory.md#person-memory).

### Default Projects

A Work or Code thread started without a chosen Project lands in the mode's default Project, provisioned under the default folder (`~/Octant` unless changed, always inside home) on first use.

- Host-native canonical and inside-home checks stay required whatever the wire spelling.
- Code offers its default Project when "Code needs a Git repository" is off (the default; maintainer decision, 2026-12-07).

Status: Built. Detail: [Architecture: Modes: Chat, Work, and Code](workspace.md#default-projects-and-folders).

### A thread with no Project runs in its own scratch folder

A thread started with No project runs as a Work thread in a new folder the host makes for it, `~/.octant/scratch/<date>-<slug>-<id>`, bound as a Work Project marked `origin: "scratch"` (maintainer decision, 2026-12-09).

- Its authority is exactly a Work thread's at its level, rooted at the folder; Chat is not widened and no thread's kind converts.
- The root refuses symbolic links, other owners and shared write, and only a local window makes or promotes one; both protect the hard line that authority is checked on the host before any side effect. A root inside a Git repository is refused only under Strict.
- A host with another data directory uses `<data directory>/scratch-folders`, never Chat's `scratch`.
- Turn into project drops the mark in place and may run `git init` first; the Project stays Work.
- Deleting the thread keeps the folder; the worktree inactivity and settled choices may remove it, never one holding `.git` anywhere, one an enabled routine targets through the Project or a thread, one with any work the host tracks, one relinked or shared with another Project (archived or not), or a volume mounted there or inside it; a removal that stops partway is not undone and is finished by a later pass. Relinking drops the scratch mark.

Not built yet:

- The window's No project, the No Project grouping and Turn into project in the thread menu: the next stages of the one-kind window; the window still uses the default Work Project.
- Windows: designed only, as for every Work thread there.
- A device the person paired: decided with the phone's New thread.

Status: Partly built. Detail: [Workspace: Scratch folders](workspace.md#scratch-folders).

### SSH and remote machines

An agent reaches a remote machine with `ssh` through the thread's shell, in Work and Code. Octant stores none of the person's own SSH keys (it may keep a key it made for a server in the credential broker), writes no SSH config and adds no SSH transport.

- At Ask first, a thread's first connection to each host asks, naming the host, even where a remembered approval would cover the command.
- Shell egress follows [Network limits](network-egress.md#provider-runtime-network), which ship off.
- A Project may bind a folder on a registered server, in its own catalog. The connection refuses an unknown host key, forwards nothing, and fails closed with no local fallback.
- On a server no remembered approval covers a command, Octant claims no sandbox, and Octant's file tools refuse the secret guard's list at every level. Shield treats a server thread as having read outside content.
- In a Code Project on a server, Claude Code and Codex run over SSH using the server login's sign-in and the provider's own execution policy. Strict refuses server placement. OpenCode, Pi and ACP agents cannot run there (maintainer decisions, 2026-11-19 and 2026-11-20). See [Providers running on the server](server-projects.md#providers-running-on-the-server).
- The server dev-server panel is read only by a window on this computer (maintainer decision, 2026-11-20).

Not built yet:

- The remote CLI choice in Work Projects, which use the Octant Harness, and Claude Code on a host that cannot probe the account's model list.
- Stopping a child a recorded server program leaves behind: the sweep stops only the recorded program.

Status: Partly built. Since: 2026-10-31. Detail: [Server Projects](server-projects.md); [Architecture: Modes: Chat, Work, and Code](thread-lifecycle.md#work-code-and-chat-authority).

### Repositories, checkouts and file services

A repository is identified by a digest of its Git common directory, not a path. File, terminal, test and Git operations are server-owned services; panes are clients.

- Managed worktrees (single-repo, multi-repo sets, and delegated child worktrees) need their own confirmed grant and an ownership receipt, and are never silently reset or reused. They live in the sibling worktree folder by default or under a host-configured custom worktree location (global or per Project, with explicit `null` Project overrides resetting to the default sibling folder, auto-creating missing directories only when the parent/mount exists and refusing unmounted drives; existing worktrees stay where they were created and keep resolving through their receipt's recorded root), and remote-start resolution honors the base branch's tracked upstream branch even when its remote name differs (maintainer decision, 2026-11-29). Reading a worktree's changes runs nothing the repository configured.
- Rebinding a Code Project leaves old threads unavailable until a person rebinds them; a session Full access grant does not survive. When a thread leaves a checkout (a rebind, a move to its own worktree, an imported thread continuing onto one, or a move to another Project on the same folder), the shells it started there end and a start under way there is refused, since no command can reach them under that checkout any more (maintainer request, 2026-12-06).
- A new Code thread's checkout choice creates nothing until the thread is created; starting in an existing worktree is not offered (maintainer decisions, 2026-11-14 and 2026-11-17). New branch names are derived locally by default; a model words one only on Suggest name or when the person explicitly opts into semantic model naming (global or per Project, preferring the configured lightweight title model when ready and allowed by Project policy, across local and remote Code starts), always on secret-stripped prompt words under the Project's provider rules and spend ceilings with local fallback (maintainer decisions, 2026-11-25 and 2026-11-29).
- Only a person switches an idle Code thread's branch, under the overwrite rules; nothing commits or stashes by itself, and no agent path exists (maintainer request, 2026-11-19).
- The host fetches each active local Code Project's delivery remotes in the background (every 30 seconds unless changed, 0 for off; two at once, five minutes each, backing off on failure; confined Git under Strict), and Environment shows commits behind with **Pull**: a fast-forward only `pull-git` the person sends, refused in Plan, with no card outside Strict and the bound approval under Strict below Full access. Pull re-checks the branch, head and state token after its fetch. Auto-pull of a Project's own clean default branch is opt-in, takes the person's Pull queue, and waits while a turn runs in the folder; the background fetch runs no repository hook or maintenance (maintainer decision, 2026-12-07). Detail: [Background fetch and pull](code-worktrees.md#background-fetch-and-pull).
- Archiving removes a managed worktree only when clean, delivered (including squash/rebase-merged linked pull requests verified by PR `headSha` commit ancestry rather than timestamps), matching the configured `ignoredFiles` policy, and idle; the branch always stays. Restorable cleanup is opt-in (inactivity, settled, merged, unchanged, ignored-files policy, and manual "Run cleanup now", configurable globally or per Project with explicit `null` disablement under Settings › Worktrees) and never deletes uncommitted edits, untracked files, branches, or checkpoints (maintainer decisions, 2026-11-25 and 2026-11-29).
- Removing other tools' worktrees is done by a local window or a person-paired device, never a hub-introduced device (maintainer decision, 2026-11-12).

Not built yet:

- Restore worktree from another computer's desktop app. The button is present, but the desktop connection refuses the restore request for the cleaned-up checkout.

Status: Partly built. Detail: [Architecture: Modes: Chat, Work, and Code](code-worktrees.md#repository-identity); [Start screen](start-screen.md); [Workspace](workspace.md).

### Forks, checkpoints and restore

A fork is a managed-worktree creation the host resolves from a finished turn; a checkpoint is a marked point that copies no thread state, and restoring one forks. Threads rewind and fork rather than edit a sent message (maintainer decision, 2026-11-01).

- A fork starts approval-gated with no inherited profile, running turn or session grant, and is refused when its text handoff cannot be built.
- Chat has no edit control; its rewind covers the conversation only and grants nothing.
- Files return only from Octant's checkpoints, as an undoable restore. A rewind is refused while the thread's turn runs, and its files part while another thread writes on the checkout root.
- The phone rewinds files only at Full access; otherwise it rewinds the conversation only.
- Fork and rewind use the provider's own session copy where its runtime offers one, else a disclosed text handoff (maintainer principle, 2026-11-14).
- An in-place Git restore or discard is refused while another thread writes on the checkout root.
- A restore, Undo restore or rewind writes files back only from a point the same thread recorded, and only into the checkout that point was recorded on; a point that recorded none is trusted only while every recorded turn names that checkout (maintainer decision, 2026-11-26).
- A thread on its Project's shared checkout may move onto a managed worktree of its own, keeping its id and history and copying its uncommitted changes, which the source keeps (maintainer decision, 2026-11-26). The move revokes grants as a rebind does, refuses work a copy would leave behind (naming whether it is a dirty submodule to commit there first, or a separate repository under an untracked folder to move out, ignore, or add as a submodule), and an agent's request schedules it with no card outside Strict and at Full access, asking the person only under Strict below Full access (maintainer decision, 2026-12-07, applied to this tool on 2026-12-09; before, it asked at every level by a decision of 2026-11-26); the next turn continues by a disclosed text handoff, and a one-click Discard of the copy in the source is not offered.

Status: Built. Detail: [Architecture: Modes: Chat, Work, and Code](thread-lifecycle.md#rewind-and-fork-instead-of-edit).

### Outside content marks follow the content

A thread that reads outside content is marked, and the mark follows the content into any thread, Canvas or message that carries it.

- The mark and the thread commit in one journal unit; a mark that cannot be recorded refuses the creation or withholds the text.
- A source the person cleared passes nothing on. A Work-to-Code promotion starts unmarked, since no agent text crosses.
- A marked thread says so in its Environment panel and, below Full access, beside the mode control (maintainer choice, 2026-11-14; [Thread view](thread-view.md#outside-content-on-tool-rows)).

Status: Built. Detail: [Architecture: Modes: Chat, Work, and Code](thread-data.md#taint-inheritance).

### Work promotion and the status file

Work never silently becomes Code: a promotion proposal is an offer, and only the person's approval creates the linked Code thread.

- A promotion moves focus and tooling, not authority; the new thread takes its own Project's level.
- A thread never moves from Code to Work; a person forks or starts a new one (maintainer decision, 2026-11-01).
- A Work Project may opt into a `STATUS.md`, off by default and refused for the default-folder Project.
- A person may ask an agent to edit Project instructions or apply a [reviewed repository lesson](octant-instructions.md#repository-lessons). Instruction files follow [Provider instruction files](#provider-instruction-files).

Status: Built. Detail: [Architecture: Modes: Chat, Work, and Code](thread-lifecycle.md#work-to-code-promotion).

### Records of what a turn changed

A turn records an observation of what changed while it ran.

- Recording reads no file contents and never fails or delays a turn.
- The person may leave notes on a Code turn's changed lines and send them as one follow-up (maintainer decision, 2026-11-14; [Workspace](workspace.md#tool-lifecycles)).
- A Code line's attribution is derived from its thread's final review captures. The editor and review identify when it changed and keep the distinction between earlier history, between-turn writes, and later edits ([Workspace](workspace.md#file-editing)).

Status: Built. Detail: [Architecture: Modes: Chat, Work, and Code](code-worktrees.md#turn-changes-and-checkout-records).

### Thread plans

A thread's plan is its own journaled aggregate of ordered steps, at most one live per thread, proposed and approved whole.

- Approval names the exact revision read. Changing the level, leaving Plan included, never approves a plan.
- Steps become work only after approval.

Status: Built. Detail: [Architecture: Modes: Chat, Work, and Code](thread-lifecycle.md#thread-plans).

### Project scaffolds

A project scaffold is a curated catalog entry with a pinned generator, run as an ordinary approval-gated Code operation.

- The host composes the command line; an entry adds no flag, path or shell fragment. Plan refuses a scaffold.

Status: Built. Detail: [Architecture: Modes: Chat, Work, and Code](workspace.md#project-scaffolds-and-colour).

### Projects with several folders

A Work or Code Project has one main folder plus extra folders the person adds, each with the same access at the task's level. Code checkouts and Git in a single-repository Project keep the main folder; extra folders holding Git repositories join multi-repository Code threads ([Multi-repository Code Projects](#multi-repository-code-projects)).

- Only a person adds or removes an extra folder, through a folder-picker receipt, journaled; at most 16.
- An extra folder may be home only after the person confirms its warning; never a folder above home, a system or credential folder, or one nested in or around another root ([Octant adds no restrictions of its own unless Strict is on](#octant-adds-no-restrictions-of-its-own-unless-strict-is-on)).
- Every sandbox, approval scope and tool grants an extra folder what it grants the main one; Plan reads without writing.
- The host honours an absolute path only inside a current extra folder; dropped folders are references that grant nothing.
- A task's folder identity cannot change in place; revocation cancels running work and refuses new effects without redirecting output.

Status: Built. Since: 2026-10-31. Detail: [Architecture: Projects with several folders](workspace.md#projects-with-several-folders).

### Multi-repository Code Projects

A Code Project can span several Git repositories across a plain parent folder or granted extra folders without widening folder grants or changing single-repository Projects (maintainer decision, 2026-11-28).

- Discovery inherits the Project's main and extra folder grants and grants nothing itself: it walks up to two levels without following symbolic links, skips hidden folders, dependency directories, and nested linked worktrees, caps at 16 repositories, lists committed submodules under their parent repository (recognizing both `.git/modules` and linked-worktree `.git/worktrees/<id>/modules`), and offers outside `.code-workspace` folders only through the existing extra-folder picker receipt.
- A plain folder containing at least one discovered Git repository binds as a Code Project even when requiring a Git repository; an empty plain folder is still refused under that rule.
- Current-checkout and managed worktree-set multi-repository threads carry optional `linkedCheckouts` (up to 15) and reach each repository for Diff, Git, and pull-request operations one repository at a time through a repository picker, with turn changed files grouped by repository. Single-repository Projects omit `linkedCheckouts`, omit repository metadata on changed files, keep the unchanged single-repo worktree layout and receipt store, and show no picker.
- Starting a managed worktree thread across several repositories checks branch collisions across every chosen repository first, issues one managed-root grant per repository, places each member's linked worktree under one shared thread folder (never binding the shared folder itself as a write root), stores set and member receipts in a dedicated `managed-worktree-set-receipts` directory, rolls back created members in reverse order on failure, and resolves per-thread roots only while every member is `ready`. Confined turns bind the primary worktree as root and the other members' linked worktrees in place of their original repository folders (plus unlinked extra folders) so original checkouts stay unwritable; child runs, workers, automations, and Canvas images stay primary-only.
- Once every member is `ready`, non-recursive `git submodule update --init` runs with hooks and `file` transport disabled; an init failure leaves the thread usable with a **Try again** action, and the Git pane lists submodules with state and commit pointer diff.
- Archiving and Settings › Code › Worktrees removal are all-or-nothing across the set (locking receipts in receipt order). Non-erase removals never force-remove a worktree with an initialized submodule and name the submodule in the refusal; confirmed erase deletes everything (submodule commits included) after warning explicitly. Restorable/automatic cleanup, file rewind (conversation-only rewind works), fork, and moving a thread to another computer explicitly refuse worktree sets in v1.
- Revoking an extra folder revokes root resolution for linked repositories inside it.

Not built yet:

- Restorable/automatic cleanup of worktree sets, file rewind across a worktree set, forking or moving a worktree-set thread to another computer, and committing or pushing inside submodules: explicitly deferred past v1.

Status: Partly built. Since: 2026-11-28. Detail: [Architecture: Projects with several folders](workspace.md#projects-with-several-folders).

### Plan and Chat tool parity

Plan writes nothing and Chat has no folder; inside them a provider keeps what it offers on its own: the person's read-only MCP servers, its memory read-only, processes on Linux, and attachments of any kind (maintainer decision, 2026-11-16).

- Only a person marks a provider's own MCP server "Read-only — allowed in Plan", from a window on this computer or a device they paired, journaled. A server's `readOnlyHint` is never trusted. Servers Octant connects to carry no mark; in Plan each call goes to the person ([MCP tool approvals](#mcp-tool-approvals)).
- Outside Strict a provider's memory loads in Plan and Chat on the account's setting; under Strict only a memory the session's tools write loads, read-only, so Codex's stays off (maintainer decision, 2026-11-21; `providerOwnMemoryLaunches`).
- Octant's gate refuses writes to Claude Code's memory files in Plan and Chat.
- A Linux Chat or Plan launch that starts processes keeps every confinement rule but the process filter; an unbuildable capsule is refused.
- Attachments go to an Octant-owned per-thread folder, never the Project, read-only at every level. Chat refuses a file it cannot carry before the turn (maintainer request, 2026-11-18).

Not built yet:

- The `readOnlyHint` pre-suggestion: Octant reads no provider server's annotations and its own servers carry no mark, so it has nowhere to appear.

Status: Partly built. Since: 2026-11-16. Detail: [Architecture: Security and authority](approvals.md#approval-policies); [Provider runtimes: Key providers](provider-runtimes.md#key-providers); [Server Projects](server-projects.md).

## Agents and delegation

### Child agent runs

A child run starts only when the thread's agent delegates through `octant_agents`, the one child-run tool, and every child uses the same host admission, routing, workspace and lifecycle services.

- Subagent creation is one setting; the parent-child hierarchy is the only subagent surface. Delegation is refused while subagents are off or the session is paused, and Plan refuses it.
- While the parent's session is paused, no child starts by itself, whether it waits on siblings, for room or for a request slot; resuming the session releases them, and a person's Resume of a held child is refused until then.
- Outside Strict reading outside content adds no ask ([Octant adds no restrictions of its own unless Strict is on](#octant-adds-no-restrictions-of-its-own-unless-strict-is-on)). Under Strict below Full access a marked thread asks once per thread; at Auto the person answers, not the reviewer, and a routine run refuses (maintainer decisions, 2026-11-13 and 2026-11-15).
- Under Strict a reply `wait` hands back marks the parent only when the child was marked; outside Strict, and for a delivered reply, it always marks (maintainer request, 2026-11-22).
- The host prepares the workspace; no client supplies a path, and wider-than-parent grants are refused.
- A helper takes its parent's Strict value, and its grant and answers follow [Subagent authority](#subagent-authority) (maintainer decision, 2026-11-25).
- A Full access thread's children have no time limit by default; under Strict the limit stays unless lifted (maintainer decision, 2026-11-25).
- Cancelling never reports completed until each process is confirmed stopped.
- Leads may steer a running child mid-turn with `octant_agents steer` (framed as `[From parent lead]` and labelled **From parent** in the child tab; Claude Code steers active turns live while preserving offered app tools), and attended children outside Plan may use `octant_request_secret` / `run-with-secret` (secrets isolated to the child's run id, cards on the parent thread, revoked on settlement) and `octant_send_to_user` for mid-turn notices (maintainer request, 2026-12-09).

Status: Built. Detail: [Architecture: Modes: Chat, Work, and Code](agent-runs.md#delegation-and-managed-child-runs).

### Choosing a subagent's route in a prompt

A person can name a subagent's exact route in the prompt with the `@model` chip of the `@` menu (maintainer decision, 2026-11-23).

- The tag only qualifies the subagent; the parent keeps its own model.
- An explicit route never falls back; the parent agent reports an unavailable route instead of picking another.
- A live check is owed: a maintainer runs one tagged subagent on a real provider and confirms the child's row names its provider, model and reasoning.

Status: Built. Since: 2026-11-23. Detail: [Thread view: Choosing a subagent model in a prompt](thread-view.md#choosing-a-subagent-model-in-a-prompt).

### Child approvals and results

A child approval permits only that request, and a child result implies no delivery, review, merge or deployment.

- A child approval never creates or consumes a remembered lead-session grant and cannot approve an opaque provider action in Plan. A paired device answers only managed requests of its own execution scope.
- Child results, routine runs and usage-limit resumes run as the host, never through a window.
- A helper on another hub member reports back like a local one: `octant_agents` `status` and `wait` read it for the thread that sent it, and its recorded result, or a fixed notice when it failed, starts one host delivery turn in that thread, carrying a `delegation-result` mark that only the host may claim. A result `wait` already handed back starts none (maintainer decision, 2026-12-07).
- A helper's waiting question or approval shows as the same card in the parent thread and in the helper's own thread; an answer in either place settles both, and the parent thread is where the person is asked first. The parent's agent is told at once by `status` and every `wait`, never blocked on it; each answer sets aside room for every waiting helper's request id, here or on another member, before words, other replies or an earlier output, and shows no approval text or secret prompt (maintainer decision, 2026-12-07). Owner: [Agent runs](agent-runs.md).
- A helper's question reaches its parent's agent: steered once into the running turn the host found, or one host wake turn when the parent is idle, and once more when the turn that saw it ends with it unanswered; never for an approval, never twice in any mode, labelled as the host's relay. A wake keeps a snooze and waits, with no timer, while the parent is marked Done or archived. The parent is marked once per question until its mark is cleared, only when its words are shown. The agent may answer its own helper's question that is not a secret with `octant_agents` `answer`, with no ask outside Strict, under a follow-up's gates (refused, not asked, where those would refuse or ask); a question set takes only its JSON answer; it never answers an approval or a secret question (maintainer decision, 2026-12-08; [Agent runs](agent-runs.md#delegation-and-managed-child-runs)).
- A parent's agent may cancel its own helper on another hub member, send it a follow-up, and answer its question that is not a secret, through `octant_agents` as for a local helper. A follow-up to a finished remote helper starts one turn there and reports back as a new result, never on a thread its person closed. An answer meets a follow-up's gates on both members (refused where a follow-up would ask), only in the delegated turn while it is the thread's newest, and is recorded as the sending agent (`peer-agent`). A follow-up meets every gate a new delegation meets, judged then, and never runs above the parent's level; a resent start or follow-up reuses its id, and a repeated cancel changes nothing. An answer takes 16,384 characters, a question set only its JSON shape. It never answers a remote approval or secret question; another thread's request is not found (maintainer decision, 2026-12-07; [Hub and spokes](hub-and-spokes.md#spoke-to-spoke-discovery-and-delegation)).
- A steered result marks the parent first; a Code turn under the provider's own reviewer is never steered (maintainer request, 2026-11-15).
- Merging a run into the checkout is explicit, approval-gated and journaled, and refused when anything reviewed changed.

Status: Built. Detail: [Architecture: Modes: Chat, Work, and Code](agent-runs.md#delegation-and-managed-child-runs).

### Messaging and sibling threads

Agent-to-agent messaging is a host-delivered channel, and seeing sibling threads its read-only companion, both in `octant_threads` (maintainer decision, 2026-11-05; cross-Project and cross-hub read extension approved 2026-11-29). Work and Code turns see their own Project's other open threads, search them and page through their transcripts (back to the first turn, tool calls included), and may message them; every running turn also reads open Work and Code threads across reachable same-host Projects (transcripts and every thread action where **"Agents in other Projects may read and work with threads here"** is on, as it is when never set except on a Project with a provider rule), and person-started and coordinator turns read across connected hub members under each member's key-bound `readThreads` grant (off by default, dropping Projects with provider rules).

- Agent messages stay within one Project and mode; every read and every other thread action reaches another Project's threads on this host unless its person turned that off (maintainer decision, 2026-12-07; approved 2026-12-08). A refusal reveals nothing about another thread, and sending grants nothing.
- Navigator's conversation reads too, and is the only Chat thread that does: on a person's turn it lists, reads and waits on every open Work and Code thread its window reaches on this host whose Project's provider rule admits its model, without the per-Project switch, and messages, starts and stops none (maintainer decision, 2026-11-30: following and steering every agent is what Navigator is for).
- Same-host cross-Project reads require the target Project's provider rule to admit the caller's model; cross-hub reads drop any Project with a provider rule, taint the reader before return, journal `thread.sibling-observed@2` (reader) and `hub-and-spokes.threads-read@1` (asked host, without text), and reuse the shared active-work row builder (never PR or issue titles).
- A sibling transcript shared with a different provider account on the same host requires saved Allow for its managed connector bindings. The reader keeps those bindings for future provider switches. Hub transcript reads require the source host to verify that the thread has no managed connector history.
- Reads mark the caller; delivery marks the recipient and frames the message as data. Bodies never enter the journal.
- Under Strict a turn's reads, waits and asks are capped by settings; outside Strict none is capped (maintainer decision, 2026-11-19).
- A message wakes an idle recipient only when a person at a local window turned its wake switch on, or as [Coordinator threads](#coordinator-threads) say, through ordinary admission within bounded rounds (maintainer requests, 2026-11-07 and 2026-11-13).
- Plan leaves messaging out. A non-empty profile allowlist must name `octant_threads.send` to send, so merging tools widens no allowlist.
- Every running Work or Code turn outside Plan, routine runs, message wakes and launched threads included, gets the thread actions on its own Project's threads of its mode, and on another Project's Work and Code threads where that Project's switch is on, but none for a paired device below Full access, whose grant is its ceiling (hard line: a remote client never exceeds what the person allowed); Work gets each action it has a command for, the rest refuse (maintainer decisions, 2026-12-07; approved 2026-12-08). Plan refuses, Strict asks, otherwise only a `launch` above the caller's level asks (hard line: the journal records every lowered guardrail). One `launch` takes 1 to 20 threads; into another Code Project it takes a worktree and an output schema, a routine's run may make it (maintainer decisions, 2026-12-08); a half-named model pairs with a ready provider; a pair that cannot run is refused first ([Thread messaging](thread-messaging.md#agent-to-agent-messaging-and-sibling-reads)).
- A helper of a Work or Code turn outside Plan gets `octant_threads` at its own level, acting as its parent thread and reading with its parent turn's scope, hub members only when that turn reads them, under provider rules checked against its own model; Strict is the parent's, and a helper nobody attends is refused where a card would be needed (maintainer decision, 2026-12-08) ([Thread messaging](thread-messaging.md#agent-to-agent-messaging-and-sibling-reads)).
- An agent's thread on one member reads, starts, messages, steers and stops Work and Code threads on another member under its key-bound `readThreads` and `threadActions` grant, sent as a signed member request with no hub, relay or queue; the full-member grant holds both in every Project at Ask first, and the hub's **Agents from other computers** switch is on by default (maintainer decisions, 2026-12-07; amended 2026-12-08). A thread runs at most at the lower of the caller's level and the grant's, any level, the hub's on a spoke included; a higher launch or target is refused (hard line: a remote client never exceeds what the person allowed), and lowering the grant lowers every thread that member started. Below Full access an agent changes only threads its computer's agents started there, journaled on both computers; a member that does not answer fails at once ([Hub and spokes](hub-and-spokes.md#messaging-between-members)).
- Work-to-Work messaging and wakes still need a real-provider check. Cross-computer thread actions have loopback coverage and still need a run between two real computers.

Status: Built. Since: 2026-10-12. Detail: [Architecture: Modes: Chat, Work, and Code](thread-messaging.md#agent-to-agent-messaging-and-sibling-reads).

### Mentions and Side Chat

A `#thread` mention is a bounded, read-only view of a thread the sender can already open. Side Chat is a Chat-mode sidecar about exactly one source thread.

- A message stores thread ids for mention chips (maintainer decision, 2026-11-25). The host retains the connector binding digests of snapshots it shares, so the initial share and later handoffs honor the connector's destination choice.
- A side task's receipt and its report row open the started thread's card from the task's title while the window lists that thread, asking the host for nothing; a report row finds its thread only by the id the report carries, never by title ([Thread view](thread-view.md#mentioning-a-thread-in-a-prompt)).
- The `#` list also offers pull requests and GitHub issues of the composer's Project repository (an exact number first, then other recent numbers starting with the typed digits) and Linear issues of its mapped team (every connected team without a mapping), only through connections the host already holds, never prompting for one (maintainer request, 2026-11-27).
- Mentioning one adds a plain link to the prompt and records its kind, source, id and URL with the turn for the chip; it reads nothing for the agent and grants nothing (maintainer decision, 2026-11-27; [Thread view](thread-view.md#mentioning-a-pull-request-or-issue-in-a-prompt)).
- `@file` completes only paths inside the bound root. An `@` or `/` chip never installs, trusts, enables or elevates anything, and the host re-resolves it at send.
- A Side Chat inherits no Work or Code authority and has no agent path to its source; a person may return a finished reply to the source's unsent draft, which never sends.
- Missing or corrupt provenance refuses admission.
- `octant_ask_thread` is offered only to a Chat turn that mentions a Chat thread, one hop, failing closed.

Status: Built. Detail: [Architecture: Modes: Chat, Work, and Code](thread-messaging.md#thread-mentions).

### Coordinator threads

A person may make a Code thread a coordinator: a long-lived thread that starts worker threads, talks to them, and brings their requests to the person (maintainer request, 2026-11-10).

- Each active Code Project has one host-bound conversation for assignments and evidence-linked worker reports. The report shows a bounded newest page, offers earlier pages, and preserves the opened page depth when worker results are rewound. The sidebar Project row carries status counts for its hidden conversation workers. A completed worker turn uses its finished receipt when available. Named coordinators retain their own workers and stop independently. The Project shortcut opens Conversation, and ordinary navigation remembers the person’s last choice (maintainer decision, 2026-11-26).
- Only a person makes or stops a coordinator, at a local window or a person-paired device, within Settings › Limits (maintainer decision, 2026-11-12).
- Outside Strict a coordinator's own actions follow its thread's level; under Strict they keep Plan's gate (maintainer decision, 2026-11-25). It is never Done.
- `start` is offered only to a current coordinator outside Plan; workers are never coordinators. Starting may be set to Propose for approval by a person.
- A worker's level is at most the coordinator's unless the person fixed it at creation; a marked coordinator's worker starts marked and takes Full access only outside Strict (maintainer decisions, 2026-11-12, 2026-11-13 and 2026-11-25).
- Bounds are journaled and set only by a person; hub-introduced or restricted devices are refused.
- A worker's approvals are answered only by the person through the worker's own path. Interactive coordinator and worker host turns (never routines) may open `octant_request_secret` cards (answered from any local window for that Project, Needs you, Worker requests, or a paired Full device) and use signed-in `octant_browser` (`sign-in`, `type-secret`, stored profiles). The coordinator reads workers' child runs as facts only, and its agent gets none of them (maintainer requests, 2026-11-11 and 2026-12-09).
- Fallback moves a stopped worker to its role's next model at most once, with disclosure, and never moves person-started threads or a person's model choice (maintainer decision, 2026-11-15).
- Coordinators have not run on a real provider or the desktop app; those live checks are on the maintainer live-smoke list.

Not built yet:

- Reviewing a proposed worker in another computer's desktop thread. The paired browser and phone have the controls, but the desktop connection refuses both the proposal read and the approval or decline.
- Work coordinators: a Work thread can message a sibling and be woken by one (maintainer decision, 2026-11-13), but the coordinator role, `start` and state notices are Code's.

Status: Partly built. Since: 2026-11-10. Detail: [Coordinator threads](coordinator-threads.md); [Workspace: Coordinators](workspace.md#coordinators).

### Coordinator playbooks

A person may ask a coordinator to save a multi-step plan as a playbook, journaled per Project, that the coordinator later runs with helpers and typed results (maintainer decisions, 2026-12-07).

- The coordinator's agent runs it through `octant_playbooks`, starting each helper with `octant_agents`; there is no host-run engine, and a run starts no thread and takes no level.
- Saving, deleting, starting and driving a run are refused in Plan, ask under Strict, and show no card otherwise. Only a current coordinator gets the tool; a profile with an allowlist must name it.
- A step's result must match its schema; a keyword the host cannot check, or cannot apply as written, is refused at save. A helper's accepted output is journaled as its step's result at once, one delegation's output fills one step, and a failed step may be completed or, within its retries, begun again.
- An ask step asks at every level; the person answers or withdraws it, or an agent at Full access where its author allowed it. A timeout or withdrawal records it unanswered.
- A coordinator may have several live runs. After a restart, and when a step changes, the host wakes an idle coordinator under its hourly wake bound and switch, not the rounds (a run is finite; the rounds stop agents waking each other), keeping a held-back change queued; each turn carries the runs' states as host facts only.
- Steps per playbook, playbooks per Project and bytes per result are settings with defaults and no ceiling, kept in a host-wide settings document of their own (not the agent run settings the window reads at start) that the server reads on every save and result.
- The person stops runs, answers or withdraws ask steps and deletes playbooks from a Playbooks dialog opened beside Workers in the coordinator's pane header; only a session acting as the person may: a local window, or a device the host's person paired (reported to the maintainer for veto, 2026-12-09), each command journaled as its sender.
- A work step may have a timeout and a retry count; a step past its timeout fails timed out, and the person may grant a step one more attempt. A Code automation in its coordinator thread may name a playbook, whose run it starts before its turn.

Status: Built. Since: 2026-12-07. Detail: [Coordinator threads: Playbooks](coordinator-threads.md#playbooks).

## Boards, pull requests and delivery

### Thread boards and Done

Threads form one real hierarchy. Work and Code have server-derived boards; Chat has none. An agent never marks any thread Done.

- A Code thread is Done when its confirmed delivery target is met, or when a person marks it Done anyway (a journaled override Reopen clears). A Work thread is Done when a person marks it, which locks it on the host until Reopen. (maintainer request, 2026-11-12)
- A Work or Code lead outside Plan, never in Chat or a child run, may report itself finished with checks; the host runs them once at the thread's level and records a receipt only when they pass. Only a check that exited 0 passes; one whose exit status the host could not read fails, with Strict off too (hard line: report honestly and fail closed), and truncated output never changes a result. Octant starts no turn and, outside Strict, sets no retry limit. (maintainer decision, 2026-11-19)
- A receipt marks the board card "Finished" without moving it; only a person's Done closes the thread.
- The boards are the bundled Board plugin; turning it off hides the views, while the status policy and projections stay.

Status: Built. Detail: [Architecture: Modes: Chat, Work, and Code](thread-lifecycle.md#thread-hierarchy-finish-receipts-and-done); [Workspace](workspace.md#boards-and-integrations).

### Pull requests from a Code thread

A Code thread may push its own branch and open, update and stack pull requests from it, through one journaled Octant pull-request tool.

- Only the Project's bound repository is touched, never another thread's branch. Plan and revoked forge access refuse every action. Octant stores no forge token.
- Force-with-lease on the thread's own branch is the default; a plain force-push needs a one-act approval that Full access does not replace. (maintainer request, 2026-11-12)
- A push to the default branch needs a one-act approval unless the Project's "Agents may push to the default branch" switch (off by default) is on; a force onto it always does. That switch and "Agents may comment on pull requests" are set only from a local window or a host-person-paired device and reread at every act. (maintainer decision, 2026-11-12)
- A watch needs no approval. Comments do not ask at Full access; below it the comment switch, on when never set (maintainer decision, 2026-12-07), stands in for the per-post ask, except under Strict on a thread that read outside content.
- An agent's `create` pushes the thread's own branch first, fast-forward only and never to the base branch, then opens the pull request and adds its labels: no card outside Plan and Strict, and under Strict below Full access one card names every act. A person's Create commits what is staged and pushes first, asking as their Git pane does. With `head`, `create` pushes and opens from another local branch instead, only one the host finds checked out in a worktree of the same repository and never the base, never forced; a head that is the default branch follows the default-branch rule. (maintainer decision, 2026-12-07)
- An agent's review, approving included, shows no card outside Strict; under Strict it asks below Full access, and an approval there must name its pull request number. An approval needs the current head commit, and a moved head is refused. A person's review is recorded on the head they read. (maintainer decision, 2026-12-07)
- At Full access a Harness command that plain-force-pushes or touches another branch is refused before it runs. One that merges runs and is journaled while the Project's Agents may merge switch is on, as it is by default, and is refused where the person turned it off (maintainer decision, 2026-12-07). At Ask first and Auto, recognizable pushes and pull-request writes in the Harness shell are refused; a provider runtime's own push or `gh` write is an ordinary ask, which Octant Shield decides at Auto. (maintainer decision, 2026-11-14)
- What Octant only observes after the act is recorded, never presented as enforcement.
- A pull request the thread opens names each linked issue as fixed unless its body already does, and the review's Merge when ready switch, its routes and the follow-up offer are the person's (maintainer decision, 2026-11-26); an agent turns the forge's auto-merge on only with `merge` and `auto`, under the merge rule (maintainer decision, 2026-12-07).
- The thread's agent reads its own pull request's failed CI logs without asking and reruns failed checks on the current head: a rerun asks under Strict below Full access, Plan refuses, and three reruns per workflow run on one head is the cap (maintainer decision, 2026-11-26). Neither reaches another thread's pull request.
- The tool works on the Project's GitHub host: github.com, a `*.ghe.com` host, a host with a `github` DNS label, or one the person's `gh` is signed in to, a port included. Every call names that host, and a thread is linked to the Enterprise pull request its agent's own `gh` command made (maintainer decision, 2026-12-07). Detail: [Pull requests: Forge host](pull-requests.md#git-and-pull-requests).

Not built yet:

- Complete forge enforcement for arbitrary scripts and hidden targets: a shell command's real target cannot always be read.

Status: Partly built. Since: 2026-10-31. Detail: [Architecture: Modes: Chat, Work, and Code](pull-requests.md#git-and-pull-requests).

### Pull-request merge

A person merges an open pull request from its review. A Code thread's agent merges, or turns on auto-merge, with no card while the Project's Agents may merge switch is on, as it is by default; with it off, only with the person's approval for that one merge, at every level, or under a routine's merge choice (maintainer decision, 2026-12-07).

- The server refuses a merge whose reviewed head is stale. Octant uses the host's forge CLI login and strips ambient tokens; every attempt is journaled.
- A paired phone or web client merges a pull request or a stack only with `confirmed: true` for the reviewed head and passing required checks; the authenticated device is the person. (maintainer decision, 2026-11-12)
- A stack merges bottom first and stops before anything merges when a layer is not mergeable; one that is not a single chain is refused whole. (maintainer decision, 2026-11-25)
- An agent skips the per-act ask only under the Project's Agents may merge switch or a routine's merge choice (reaching only threads its enabled run created), each set from a local window or a host-person-paired device and reread at the merge. The switch is on unless the person turned it off. (maintainer decisions, 2026-11-12 and 2026-12-07)
- No plugin, hub or peer host merges.
- The person rebases a whole stack in one action, Rebase stack beside Merge stack: the host checks every layer first as for a stack merge, rebases in a scratch worktree of its own, and pushes every layer with a lease on the head read, one atomic push per repository; a conflict pushes nothing and thread checkouts are never reset. The default branch is the trunk, never a layer, and only the top layer may live in a fork. The planned push is journaled before it starts, and a push that fails or stops is read back from the remote so only what moved is reported. Only a local window or a device paired as the person sends it; not built for agents, who rebase through the shell; each attempt is journaled with its actor. (maintainer decision, 2026-12-08) [Rebase a stack](pull-requests.md#git-and-pull-requests).
- **Owner unlock before a phone or browser merges** is a host switch, off by default; when on, a hub-introduced client's merge, a stack merge and turning Merge when ready on need a fresh owner-device unlock.

Status: Built. Since: 2026-10-31. Detail: [Architecture: Modes: Chat, Work, and Code](thread-lifecycle.md#modes-chat-work-and-code).

### Merge when ready and Auto-fix

A Code thread's pull request review carries two switches the person turns on: Merge when ready turns on the forge's auto-merge, and Auto-fix wakes one linked Code thread to fix failed required checks, unresolved review threads and base conflicts. A thread's agent may also watch its own pull request to be woken instead of polling. (maintainer decision, 2026-11-05)

- Only a local window or a host-person-paired device turns these on; a paired client turns Merge when ready on only with `confirmed: true` for the reviewed head. The review switch, its routes and the thread's follow-up offer are the person's: no provider, agent tool, plugin or routine reaches them. (maintainer decision, 2026-11-12)
- An agent turns the forge's auto-merge on only with its `merge` tool and `auto`, under the merge rule: it asks for that one act unless the Project's Agents may merge switch or a routine's merge choice allows it. (maintainer decision, 2026-12-07)
- Merge when ready is the forge's own auto-merge on the head the person saw, never an Octant loop.
- Auto-fix wakes the thread through the routine follow-up path at the thread's own level, after marking it as having read outside content; a refused mark sends nothing. It never force-pushes or rewrites pushed history.
- A watch binds only the thread's own open linked pull request, needs no approval, fixes nothing, and is refused in Plan and host-started turns. (maintainer request, 2026-11-12)
- A watch also wakes once per head when GitHub reports the branch `BEHIND` and when a workflow run awaits a person's approval, and once per merge queue removal after it began (not the host's own, nor the one a merge logs). A merge or close gives one final wake naming what happened, then the watch stops; it is skipped with no wake left, past its lifetime, or when the thread's own tool call merged or closed the pull request, which ends the watch as the agent's change. All within the watch's wake budget and lifetime. (maintainer decision, 2026-12-07)
- An idle Code thread names the pull requests it waits on (its agent's watch, and babysitting or Auto-fix it repairs) beside its live tasks in one row above the composer, with Details and Stop (maintainer request, 2026-11-25). The host lists them without vouching for a paused watch, reads one as paused with its reason while GitHub access is revoked or a pass cannot reach its pull request, and stops one for the person only, journaled as that person or paired device; built for a window (a paired browser and the phone do not draw the row yet). The sidebar reads such a thread as Waiting with how long it has waited, ranked below Ready for review so a turn the watch started is read first, never for a settled or archived thread, and the Status arrangement lists it under its own Waiting heading after Ready for review.
- Attempts and wakes are bounded by [Octant's own limits](#octants-own-limits-become-settings); every switch change, watch change and wake is journaled.

Status: Built. Since: 2026-10-31. Detail: [Architecture: Modes, Merge when ready and Auto-fix](pull-requests.md#git-and-pull-requests).

### Second-model pull request reviewer

A bundled, switchable first-party plugin reviews pushed heads of linked Code threads' pull requests, only through the `pull-request-reviewer` seam and the host's review port.

- Off by default; enabled per Code Project with a per-thread override, and off until a model is picked. Its settings change only from a local window or a host-person-paired device. Per-PR settings and review runs are keyed by the linked pull request's GitHub node ID (with safe legacy coordinate replay fallback), so repository renames preserve them and reused repository names never share them (maintainer decision, 2026-11-28).
- It runs at most once per pushed head at Plan's read-only gate, whatever the thread's level; a head that moves mid-run publishes nothing.
- Posting a comment and handing blocking findings to the worker are opt-ins, off by default. It never approves or requests changes. Under Strict hand-backs stop at Auto-fix's attempt limit; outside Strict there is no cap.
- It counts toward the parent's spend ceiling, and when unavailable it names the reason and never falls back to another model.
- A live maintainer smoke against a real repository with two signed-in providers is owed.

Status: Built. Since: 2026-11-20. Detail: [Architecture: Modes, Merge when ready and Auto-fix](pull-requests.md#git-and-pull-requests).

### Review guides and Viewed files

A pull request's reading pane has a Guide tab, an ordered list of stops through the change written for one pushed head by a read-only model run, and the Changes tab marks files Viewed with GitHub's own state (maintainer decision, 2026-11-26).

- A guide belongs to one head and is keyed by the linked pull request's GitHub node ID (with safe legacy coordinate replay fallback), so repository renames keep prior guides and reused repository names never share them (maintainer decision, 2026-11-28); after a push it reads as written for an older push and offers Rewrite. Anchors outside the diff at that head are dropped.
- A run goes through the `pull-request-guide-writer` plugin seam (`@octant/plugin-api/pull-request-guide-writer` and `@octant/plugin-host/pull-request-guide-writers`): the bundled writer is registered as a switchable first-party plugin resolved through effective activation (installation, trust, and enablement stay separate preconditions and discovery grants nothing), and disabling the writer plugin refuses runs (`not-effective`) and bills nothing. One read-only turn at Plan's gate on the guide model the person picked, with no default, under the spend ceiling, one per link at a time. A closed or merged pull request offers no run.
- A person starts a run from a local window; a paired phone only reads guides. The agent's `guide` reads without asking; `guide-write` asks under Strict below Full access, shows no card outside Strict (maintainer decision, 2026-12-07), and is refused in Plan. Guide text is outside content.
- Viewed is read and written in GitHub under the person's own `gh` login, from a local window only, and refused once a push moved the reviewed head. Octant keeps no copy and journals nothing for it.
- A live billed guide run against a real repository is a live check still owed.

Status: Built. Since: 2026-11-26. Detail: [Architecture: Modes: Chat, Work, and Code](pull-requests.md#git-and-pull-requests) and [Workspace: Tool lifecycles](workspace.md#tool-lifecycles).

### Delivery to targets the person owns

Octant runs no deployment infrastructure and offers no ship target of its own. Every target is an account, cluster, registry or store the person owns.

- A ship integration never receives a secret, only a purpose-scoped handle at use. A standing grant never replaces the per-act approval.
- A target may be a machine Octant creates in the person's own cloud account, shown as a Server Project the person suspends and resumes; an Octant-operated hosted service stays out of scope. (maintainer decision, 2026-11-14)
- A cloud machine target is a plugin contribution, offered once installed, trusted and enabled. Every machine act is the person's, at a local window, journaled; destroy needs one host-issued confirmation.

Not built yet:

- Delivery itself: no target source, build observer or per-act approval bound to target, revision and build is wired, so delivery stays out of the interface until all three are.
- A cloud machine target plugin, a per-machine key and wake-on-open: not written yet ([Server Projects](server-projects.md#machines-in-the-persons-cloud-account)).

Status: Partly built. Since: 2026-11-14 (cloud machines). Detail: [Architecture: Modes: Chat, Work, and Code](thread-lifecycle.md#delivery-and-cloud-account-scope).

### Project planner thread

A Code Project may name one of its threads its planner, whose agent proposes new Code threads for a person to accept in the Project overview. [Coordinator threads](#coordinator-threads) are meant to take over this role; a coordinator's proposals use the same path.

- Only a person confirms or declines. A proposal executes nothing; the planner has no creation authority, and its tools are offered only to the named thread.
- A stale, refused or uncertain decision never starts or retries by itself, and one creation identity is journaled before creation so nothing is created twice.
- There is no phone or CLI mutation.

Status: Built. Detail: [Architecture: Modes: Chat, Work, and Code](coordinator-threads.md#coordinator-and-planner-threads).

## Routines and timed turns

### Routines

A routine is a host-owned, Project-bound definition that starts an ordinary thread or turn on a trigger. It can do nothing the thread it creates could not do.

- The dispatcher revalidates host, Project, binding, profile, provider, model and authority at every occurrence; a stale definition never adopts replacement authority.
- A routine runs as the host on an in-process timer; nothing runs in a cloud. An automation-origin turn cannot create, edit, run, pause or archive a routine.
- An agent only proposes a new routine; a person confirms it. When the person's own message asked for the routine, the host creates it at once outside Plan, active outside Strict and paused under it; on a thread that read outside content the agent's word is not believed. (maintainer decision, 2026-11-25)
- An agent's own suggestion waits for the card below Full access; at Full access it is created at once, active unless the person turned that off. Follow-ups and Plan turns always wait. (maintainer decision, 2026-11-12) A repeating routine in the agent's own thread is the exception ([Routines in a thread](#routines-in-a-thread)).
- An agent may read its Project's routines, pause or archive its thread's own, and resume, edit, delete (archive) or run now any routine of its Project and mode, with no card outside Strict, so an edit can pause and a delete archive any of them. Under Strict pause and archive wait for the person's card at every level and the others ask below Full access. Plan and host-started turns are refused. An agent sets and edits a webhook routine's conditions, folding, maximum age and replay key; an edit of those keeps the checkpoint with no re-arm, and a changed endpoint still needs one. (maintainer decision, 2026-12-07)
- A Work or Code routine may target a Project on a registered server at the same levels and approvals; only the host's own person sets that up. (maintainer decision, 2026-11-14)
- A Chat routine keeps Chat's authority and finishes when its turn settles.
- File and integration-event triggers deliver their input as framed external data, never as grants; held changes need the person's Review or Re-arm, and nothing re-arms by itself. A person sets an event trigger at a local window or a host-person-paired device (maintainer decision, 2026-11-13); an agent creates and edits only a source its provider marks agent-settable (today the GitHub opened-item source), named by source and filters and checked by the provider's own bind, with no GitHub wiring in the host (maintainer decision, 2026-12-09), and with no card except in Plan, which refuses, and under Strict, which asks (maintainer decision, 2026-12-07). An event's data and a run's prompt hold up to 120,000 characters, and a pending event's data is journaled once; a webhook task's placeholders fill with framed values of the delivery, and only they reach the run when the task names one (maintainer decision, 2026-12-07; [Routines](routines.md#routines-and-the-automation-center)).
- A `webhook` trigger is built as a Webhook source on the integration-event trigger, through the person's own hub (maintainer decision, 2026-11-26; [Hub public entrance](#hub-public-entrance)): the spoke mints and keeps the endpoint secret, the hub and the spoke check each delivery on its raw bytes, the spoke dedupes by delivery id for seven days and by the routine's replay key, an address takes GET, POST, PUT and PATCH (maintainer decision, 2026-12-08), the payload is framed outside content, and a routine on that source runs at the level it was given, as any routine does ([Routine authority level](#routine-authority-level)). A routine's endpoint is withheld from an agent below the routine's level and from a device below Full for a Full access routine; the secret never leaves the host's window (maintainer decision, 2026-12-08). The routine's detail opens the endpoint's latest 50 deliveries (maintainer decision, 2026-12-07; [Routines](routines.md#routines-and-the-automation-center)).
- GitHub newly opened issues or pull requests are an integration-event source: a repository the connected account can read, narrowed by labels the item must all carry, text in the title and an optional list of who opened it, all ignoring case. Each item first seen matching starts one run, open or closed; its number, title, author, labels and body reach the run as framed untrusted data cut to the event data bound. A switch, off by default, holds the routine's own pull requests from `automation/` branches for review. No level cap applies. It reads github.com only. (maintainer decisions, 2026-12-07 and 2026-12-08; [Routines: Integration events](routines.md#routines-and-the-automation-center))
- An event trigger's allowance of automatic starts and its limit on waiting events are optional, at least 1 with no maximum. A source that reads back to its previous look's window (the GitHub opened-item source) starts with neither, keeps only the seen ids still in its window and holds waiting events in the waiting list alone; any other source keeps 32 waiting events, and the editor gives it 8 starts per arm. New events during a run are still held for review on every source. (maintainer decisions, 2026-12-07 and 2026-12-08; [Routines](routines.md#routines-and-the-automation-center))
- Native watcher, filesystem and live provider acceptance evidence is owed; controlled fixtures prove the rest.

Status: Built. Detail: [Architecture: Modes: Chat, Work, and Code](routines.md#routines-and-the-automation-center).

### Routine authority level

A Work or Code routine runs at the level it was given, Full access included, in a thread or in new threads; with none it asks first. The person may opt it into its Project's level or pick a level on it, and a pick is the run's level, not a ceiling (maintainer decision, 2026-12-07, replacing the ceiling of 2026-11-12).

- A Full access execution profile is eligible, no trigger caps the level, and a follow-up into a Full access thread is not refused. Under Strict a Full access run is not refused; its turn asks as Strict asks. No hard line names the former caps.
- A Code turn in an existing thread starts at the pick and keeps it while it runs, Auto or Ask first whatever the thread's own Auto, through host-only start options no wire command carries; a Work turn runs at the pick.
- Only the host's own person sets the opt-in, pick and merge choice, at a local window or a device they paired. An agent never names a level, but a Work or Code routine an agent creates stores the level of the turn that created it, read by the host. A Chat routine has no level. (maintainer decisions, 2026-11-12, 2026-12-07 and 2026-12-08)
- A Code routine may merge the pull requests it opens when the person allowed it ([Pull-request merge](#pull-request-merge)).
- An agent changes what a routine's run does or where it runs, resumes it, or runs it now with no card only when the level its runs execute at (its stored level, else its thread's or Project's; for a move or a change to its stored level, the higher of before and after) is within its own; above it the change asks on the card outside Strict too, naming both levels, and is refused where nobody answers. Renaming, pausing and deleting are unchanged. It protects the hard line that the journal records every lowered guardrail with who allowed it. A routine an Auto turn sets up stores Auto. (maintainer decision, 2026-12-08)
- A device that is not the host's person may lower a thread but never raise one to Full access, and a routine's runs are held to the same line, judged by the level a run executes at as above: it neither creates nor moves a routine whose runs would execute at Full access, nor changes, resumes, runs, reschedules or confirms a held run of one that does or whose level cannot be read, nor allows an agent's change to one. Every route checks the Project before it reads a routine or thread for this. It protects the hard line that a remote client never exceeds what the person allowed on the host. (maintainer decision, 2026-12-08)

Status: Built. Detail: [Architecture: Modes: Chat, Work, and Code](routines.md#routines-and-the-automation-center).

### Follow-ups in the same thread

A follow-up is a one-shot routine that sends one scheduled turn into the thread it came from.

- The host re-checks the thread at fire time and refuses with a typed reason rather than adapt; it never runs twice or after archive or cancel, and survives a restart. (maintainer request, 2026-11-12)
- One missed or held runs once within the lateness limit (a setting), else fails without sending. (maintainer decision, 2026-11-21)
- Its turn runs as the host at its stored level, or with none at its thread's current level.
- A Chat thread may have one, created only on the person's confirmation, with Chat's authority. (maintainer decision, 2026-11-21)

Status: Built. Detail: [Routines: Follow-ups in the same thread](routines.md#routines-and-the-automation-center).

### Routines in a thread

A routine on any trigger may send each run as a new turn in one continuing thread, in Code, Work and Chat, and a person or an agent may move a routine into a thread or back out to new threads (maintainer decisions, 2026-12-07).

- A person's routine in a thread with no stored level runs at its thread's current level, Full access included; an agent's stores its creating turn's level. The editor offers Follow the thread or a level there, not the Project's mode.
- Each run follows the thread's current provider and model, which the person changed themselves. A missing, archived or Done thread, a Code thread that cannot reach its folder after the host looks at it again (also refused at save), or a change to the routine's own authority, pauses the routine; a run held past the lateness limit by a busy thread, or claimed before the routine moved to another Project, mode or recorded thread, fails alone. Every check before the launch judges the thread's current provider. A thread another routine run has recorded but not started counts as busy, and a run that recorded its thread and waited checks it again before sending.
- An agent's interval and weekly routines run in its own thread unless it asks for new threads, and are created with no card, except that Plan refuses and Strict asks; a setting, off by default, adds the card.
- Each run may start a fresh provider session instead of continuing the thread's (maintainer decision, 2026-12-08).
- In a thread in Plan a run is a Plan turn, as a message the person queued there would be; the routine's level never overrides Plan (maintainer decision, 2026-12-08).
- An agent's in-thread routine from a turn whose level cannot be read waits on the card, so none is created active with no level. An update that moves an in-thread routine to another Project or mode must name a thread the host checked there.

Not built yet: file and event routines in Chat, since Chat has none.

Status: Partly built. Since: 2026-12-08. Detail: [Routines: Routines in a thread](routines.md#routines-and-the-automation-center).

### Follow-ups when another thread finishes

A person may arm a one-shot `thread-finished` follow-up or routine wait that resumes a thread, starts a new Work or Code thread, or runs an existing Work or Code routine once more when another thread on this host or another connected hub member finishes (maintainer decision, 2026-11-28).

- Closed finish conditions are `turn-finished` (default: a post-arming turn completed and the thread is idle with no open approval/question, pending decision, or queued message) and `done` (settled or completed unambiguously or by a person); failed, stopped, and interrupted turns never count.
- Only a person at a local window or a device they paired at Full access on the follow-up's host can arm a wait. An agent's proposal waits on that person's card under Strict at every level; outside Strict it is armed with no card as the turn's own principal where that principal may arm (a turn in a local window), and keeps the card otherwise (maintainer decisions, 2026-12-07 and 2026-12-08). Such a wait is no broader than its turn: a follow-up stores the turn's level, and running an existing automation arms with no card only when it is in the thread's own Project and its runs take the turn's level or less.
- Self-waits and waits on a thread's own child runs or coordinator workers are refused; armed waits are bounded to 8 per thread and 32 per host, expire after 7 days by default, and hold finishes noticed past the lateness limit as missed for Run now or Cancel.
- Cross-host waits reuse `PeerGrant.readThreads` and `POST /api/hub/peer/threads/state` with no new peer grant and no peer start route: the watched host decides state, the waiting host captures the baseline turn at arming (refusing older hosts with `"That computer does not answer this yet."`), polls on a 30-second schedule backing off to 15 minutes, stays armed while the watched computer is offline, transitions to `unavailable` ("cannot be checked") without starting work if the grant, member, or thread is gone, and limits a lying watched host to starting the person's own pre-authorized prompt once at the routine ceiling.
- Every triggered run runs at the level it was given, as any routine does, revalidates thread, Project, and arming-device authority, fires at most once under a deterministic occurrence key across replay and crash recovery, and opens with a host sentence naming the watched thread only by reference (`<threadId>` locally or `<threadId>@<projectId>@<memberId>` across hosts, with no title or reply text and no taint).
- Older clients that do not pass `?reads=thread-finished` do not receive `thread-finished` rows or proposals, and the store migration version advances so older builds refuse downgrade.

Status: Built. Since: 2026-11-28. Detail: [Architecture: Modes: Chat, Work, and Code](native-harness.md#native-harness).

### Usage limits and stalled turns

A turn stopped by an explicit provider usage-limit signal carries a provider-neutral fact. Resuming at the reset is the person's per-thread opt-in, or their standing default (maintainer decision, 2026-11-26).

- Only a protocol signal makes the fact, never text matching; an unknown reset stays unknown, and a billing stop gets no resume or snooze.
- While the stop is the thread's latest turn, one strip above the composer names the provider, the limit and the reset, and offers Resume now, Resume at reset and Snooze until reset; no plan meters stand beside the composer (maintainer decision, 2026-11-26).
- The host settings Resume at reset by default and Snooze until reset by default are off by default. Each arms once per stopped turn, only for a reset still ahead, whoever started the turn: a routine's, an agent's or a queued message's turn is covered like one the person sent, and a default resume that stops at the limit again arms once more at its own reset (maintainer decision, 2026-12-07). The resume still passes ordinary admission, and a cancelled default stays cancelled.
- The armed stops live in a host-local table, so a cancelled default stays cancelled across a restart (maintainer decision, 2026-12-07).
- A resumed turn that was held apart from its thread (a level chosen for one message, a routine's own level or Auto, a goal-loop or delegation ceiling) keeps that ceiling, clamped to the thread's level at the resume, and stays without Auto it lacked; any other continuation follows its thread, as the next turn would. Only a held turn journals the fact. Detail: [Provider sessions](provider-sessions.md#interrupted-and-usage-limited-turns).
- A stalled or looping turn gets a quiet notice outside Strict and is cut off under Strict, per [Octant adds no restrictions of its own unless Strict is on](#octant-adds-no-restrictions-of-its-own-unless-strict-is-on). Its settings change only at a local window or a host-person-paired device. (maintainer decision, 2026-11-13)
- Force stop kills only that attempt's process and leaves the thread resumable; a Stop naming a superseded turn is refused, and an unconfirmed Stop never invents an outcome.

Not built yet:

- Force stop on per-session-process providers other than Claude Code: Codex and OpenCode declare `forceStop: "unsupported"`.

Status: Partly built. Detail: [Architecture: Modes: Chat, Work, and Code](provider-sessions.md#interrupted-and-usage-limited-turns).

### Wake-ups the agent schedules

A wake-up a thread's agent asks for (Claude Code's `ScheduleWakeup` and `CronCreate`) is Octant's from the moment it is asked for; the runtime's scheduler never holds it, so nothing fires in a session Octant does not see. (maintainer decision, 2026-11-14)

- A wake-up call meets the gate (asking below Full access) and reaches only the thread's own wake-ups.
- At its time the host starts a turn as the host through ordinary admission at the thread's level; a busy thread holds it.
- A missed one runs once on return, unless the person turned that off. (maintainer decision, 2026-11-25)
- Cancel and Run now are the person's, from a local window or a host-person-paired device, inside the thread's unified waiting row and Details rather than a separate wake-up row (maintainer decision, 2026-11-26). Bounds follow [Octant's own limits](#octants-own-limits-become-settings).
- Work and Code outside Plan only; Chat is never offered the tools.

- A Work or Code thread may arm a one-shot follow-up on a named PR in its connected Project, optionally for a target branch (maintainer request, 2026-12-05). An effective [Integration](plugin-boundaries.md#plugin-boundaries-and-remaining-extraction) observes the PR. The host resumes that thread once with the merge commit and original instruction. Waiting shows the condition, Details and Stop. Restart and busy threads preserve the wait. The admitted turn keeps its authority checks during startup after the watch has fired. Revocation, changed binding, closure without merge and wrong-base merges cannot start the follow-up.

Status: Built. Since: 2026-11-14. Detail: [Architecture: Modes: Chat, Work, and Code](routines.md#wake-ups-a-threads-agent-schedules) and [Provider runtimes: Wake-ups the model schedules](provider-runtimes.md#wake-ups-the-model-schedules).

## Transcript records

### Agent task display and tool-call records

The agent's plan panel and tool-call groups are projections of journaled state, never renderer-owned plans.

- Chat and Work record each tool call as a redacted step, never the whole list, up to the tool-step limit, which is a setting (maintainer decision, 2026-11-13).
- The event budget follows the tool-step limit and stops a Work or Code turn only under Strict (maintainer decisions, 2026-11-14 and 2026-11-25).
- Tool-call records are redacted before storage, never journaled, and fail closed: output is kept only when the whole input was judged and named no protected file (maintainer request, 2026-11-12).
- A local window or person-paired device reads records; hub-introduced devices keep remote-device limits (maintainer decision, 2026-11-12).

Not built yet:

- Records for Codex, ACP, OpenCode and Pi's own tools: those runtimes report no input or output.
- The paired-device screen for reading records: a follow-up; the server policy is in place.

Status: Partly built. Detail: [Architecture: Tool calls in Chat and Work](thread-view.md#tool-calls-in-chat-and-work) and [Architecture: Agent task display](thread-view.md#agent-task-display).

## Persistence

### Event journal and projections

The event journal is the authoritative record; projections are rebuildable and idempotent. One local database file under the data directory is created owner-only.

- A stale command writes nothing, and a projection never leads the journal.
- Every commit survives a process crash; an OS crash may lose the newest commits, never tear one. (maintainer decision, 2026-11-14)
- A turn's streamed output is bounded; past it the turn keeps what was journaled and ends with a truncation marker. (maintainer decision, 2026-11-14)
- A write failing on a full disk commits nothing and says the disk is full.
- A data folder the person owns that is only too open stops start-up with its path, what to change, and Make it private, which re-checks the folder and sets 0700; the start-up check is never loosened (maintainer request, 2026-11-29).

Status: Built. Detail: [Architecture: Persistence](journal-and-replay.md#persistence).

### Quarantine and migrations

Unreadable events and unsafe migrations fail closed. Octant never skips an undecodable event and reports current.

- A failing authoritative projection rolls back the append; only a view nothing decides from may fail alone.
- Only a successful rebuild retires quarantine. Ambiguous recovery state resolves to waiting or recovery-required, never healthy.
- Migrations are ordered, forward-only, checksum-verified and applied after a store backup, before ready.

Status: Built. Detail: [Architecture: Persistence](journal-and-replay.md#code-cache-journal-writes-and-projections).

### Recovery after a restart

A restart recovers what the journal can prove and never guesses that an ambiguous outcome succeeded.

- Work that may have reached a remote stays ambiguous and keeps the thread Waiting; unconfirmed steps settle only from the remote's own answer, never by guess.
- An unconfirmed update or merge stays so until the person at a local window marks it resolved; no agent or paired device can. (maintainer request, 2026-11-13)
- Outstanding approvals are recovered; a parked provider question settles interrupted.
- Removing a host on the phone sends nothing to the host, so it does not revoke the device.

Status: Built. Detail: [Architecture: Persistence](journal-and-replay.md#diagnostics-recovery-and-reads).

### Recovering after a crash without the terminal

After a crash or reboot the host repairs what it safely can and says what is wrong. Nothing needs the `db:*` commands.

- Projection-only damage over a sound journal rebuilds at startup, at most once per start. Journal damage refuses the start and leaves the journal unchanged.
- The desktop recovery screen offers only what the refusal allows; restoring a backup needs a separate confirmation.
- The installed desktop can start the host at sign-in with just its menu bar or tray icon and keep it serving paired devices after the last window closes. Desktop background startup and the separate macOS open-window login item are off by default and change only from Octant's local windows. Headless hosts use the CLI service controls.
- A process a restart ended offers a one-click restart, an ordinary start checked against current authority, with no grant the old process held. Extensions get no restart button. (maintainer decision, 2026-11-25)
- Crash records are local and redacted, and leave only in a support bundle the person saves; native crash dumps are never collected.
- A real Mac install and uninstall is a maintainer check still owed.

Status: Built. Since: 2026-11-12. Detail: [Architecture: Process topology](host-lifecycle.md#process-diagram-and-desktop-ownership) and [Persistence](journal-and-replay.md#persistence).

### Continuing a turn a restart cut off

After a crash, force quit or reboot, the host continues each turn the restart cut off, once, as the host. It is on by default with a setting and a per-thread opt-out, and a thread whose external action may have been in flight waits for its person. (maintainer decision, 2026-11-12)

- The switches change only at a window on this computer or a device its person paired; hub-introduced devices and agent grants are refused. (maintainer decision, 2026-11-12)
- The thread waits instead when the outcome of a remote step or a may-change tool call is unknown, the provider cannot resume, or two continuations were cut off. The host never reruns a tool call. (maintainer decision, 2026-11-12)
- A tool only waiting for approval does not hold the thread. (maintainer request, 2026-11-22)
- After a deliberate quit nothing continues. Each continuation rechecks authority, posture and spend through ordinary admission. (maintainer decision, 2026-11-12)
- A packaged-app `kill -9`, quit, system restart and Windows session end are maintainer live checks still owed.

Not built yet:

- A runtime's own tool whose start the host had not read: unprovable either way, so the turn continues.
- A terminal-started Browser session and a saved Browser flow's run: they sit outside any turn and write no record.
- Asking again a Chat answer waiting on a question or approval at the restart: it is still settled interrupted when answered.

Status: Partly built. Since: 2026-11-12. Detail: [Architecture: Persistence](journal-and-replay.md#diagnostics-recovery-and-reads).

### Snapshot-first thread reads

A thread paints from an authoritative snapshot before auxiliary observations begin, and reads stay off the full journal.

- Threads open on their newest turns; the journal stays complete, and totals read the whole thread.
- A running turn's latest step is memory-only and redacted, never journaled.

Status: Built. Detail: [Architecture: Persistence](journal-and-replay.md#diagnostics-recovery-and-reads).

### Outside-content taint

Browser observations, tool results and imported content append a journaled mark with bounded source labels, never raw bodies. The mark lasts the thread's lifetime.

- Irreversible or authority-bearing actions on a marked thread need fresh confirmation, even after replay.
- At Full access in Work and Code the mark is recorded only; a person turns it down per thread, or for a Project's new threads, by setting that level.
- A provider runtime's own web tools mark the thread; a mark that cannot be recorded stops the turn.
- Below Full access the composer shows the mark as a neutral **Outside content** status chip with its own arrow-into-a-box glyph, named "Outside content, review", never in warning colours. Review draws each source with its own glyph (the globe only for the web) and its way out reads **Keep asking** while the mark has effect ([thread view](thread-view.md#outside-content-on-tool-rows)).

Not built yet:

- Showing the mark on a paired device: only a local window draws it today.

Status: Partly built. Detail: [Architecture: Persistence](thread-data.md#untrusted-content-taint).

### Clearing a taint mark

Only a person, at a local window or a device the host's own person paired, clears a thread's mark, recording that they reviewed what it read. (maintainer decision, 2026-11-12)

- The server refuses every other caller, the host's own scope included. No tool, command, model output, agent message or host-run turn can clear.
- A clear removes the mark only; nothing leaves the model's context, and the next ingestion marks again.
- It is refused while a turn runs or is queued, and at a stale version.

Not built yet:

- Clearing from a paired device's screen: the server admits a host-person-paired device, but no paired client shows the mark or offers the clear.

Status: Partly built. Detail: [Architecture: Persistence](thread-data.md#untrusted-content-taint).

### Data lifecycle, exports and diagnostics

Reset, remove, delete-host, retention and purge are explicit, reported per scope, and never implicit. A retention window never deletes by itself.

- Only a confirmed purge erases a thread's content; a tombstone stops a rebuild from restoring it.
- Purge never deletes through a mirror folder that now opens through a link; once its removals have run, its report names each file still on disk behind such a link, including one whose removal a link refused (`keptFiles`, at most 50, with `keptFileCount` counting all of them), with paths sent to a local window only. A folder that no longer exists is not reported.
- A host-person-paired device sets retention and purges as a local window does; a hub, peer host or agent grant cannot. (maintainer decision, 2026-11-12)
- Startup journal compaction and the completed-thread archive sweep are the only self-applying exceptions.
- Exports carry no secrets, filesystem paths or raw provider payloads, and name what they omit.

Status: Built. Detail: [Architecture: Persistence](thread-data.md#data-lifecycle).

### Artifact mirror and replicas

The mirror writes plain files for people and tools and never pushes to Git. Replicas are append-only, signed, write-once logs in a store the user owns.

- Optional auto-commit is off by default, commits only the files it wrote, and refuses when other work is staged.
- The mirror route answers a local window or a host-person-paired device and refuses others. (maintainer decision, 2026-11-12)
- Each host writes only its own entries; an import never adopts another journal or overwrites a version. Credentials and absolute paths never leave.
- With sync off, no store, or Plan, no store call is made.

Not built yet:

- The mirror on the phone: the server admits a paired device and paired browsers offer it in Settings, while the phone app does not yet.

Status: Partly built. Detail: [Architecture: Persistence](canvas.md#artifact-mirror) and [Artifact replica sync](artifact-replica-sync.md).

### Composer drafts and the message queue

Unsent drafts stay on the client that typed them. Messages sent while a turn runs go into a host-owned ordered queue shared by Chat, Work and Code; in Work and Code it steers them into the running turn where the runtime steers.

- Drafts are not journaled or sent until the person sends; deleting or purging the thread removes them.
- Every dispatch rechecks authority through ordinary admission. Changed authority, uncertain delivery, a cancel and a Work Done mark hold the queue until a person resumes it. (maintainer request, 2026-11-12)
- A Code turn parked because its saved provider session could not be resumed has ended: the queue holds on it as a failed turn and is never left waiting behind it.
- A paired device queues on a thread it may send to and edits its own; one the host's own person paired at Full manages the whole queue. (maintainer decision, 2026-11-13)
- A steered message is a user message of its turn everywhere it is carried. (maintainer decision, 2026-11-21)
- The phone's Work and Code composer queues a follow-up while a turn runs and lists, edits, removes and sends now its waiting messages (maintainer request, 2026-11-26).
- A Work or Code message sent now, steered or sent as the next turn, closes the thread's waiting secret card when its sender may answer an approval card there, as does a decline reason the agent's runtime took, sent now or typed on the card; a message kept for the next turn or sent into a paused or held queue closes none (maintainer decision, 2026-12-07).
- A quote from a reply, a terminal or a file is one chip held as the prompt's own text, framed as reference, not instructions; only a quote Octant wrote in the window is a chip, and pasted quote-shaped text stays plain (maintainer decision, 2026-11-26).
- A selection from a delivered subagent result uses the parent composer's quote chip. Its source opens the original delivery and expands the selected result, with generic attribution for older deliveries without worker details. Delivery references stay in the window, separate from the prompt text, and survive draft inserts and moving the quote within its parent composer.
- A message carries at most twenty attachments in Chat, Work and Code and 50 MiB of them together; a file past either is refused where it is attached, with a hint to send the rest in a follow-up message. A PNG, JPEG or WebP is scaled in the window to a 2000 px longest edge before it is uploaded (maintainer decision, 2026-11-30).
- Chat, Work and Code composers and sent messages draw files in one attachment strip whose chips open them through reads that already exist: pictures and video in the image viewer, text and code in the shared preview, a PDF's pages drawn by PDF.js from the authorized bytes, and any other kind in a dialog that offers Download. A sent Work file other than a picture is read as data through the picture read's authority (2026-12-09). No route opens an attachment in the system's default app ([thread view](thread-view.md#composer-behavior)).
- A large paste attaches as a text file where the composer takes files, and ⌘⇧V pastes it inline (maintainer decision, 2026-11-26). The Chat start screen keeps it as text, since a first Chat message needs words for its title.
- ArrowUp in an empty thread composer recalls the person's own sent prompts in that thread, newest first.
- A per-client While a turn runs setting, Steer by default, decides whether a Work or Code message sent during a turn steers it or waits; the other send (⌘↩, or ⌘⇧↩ whenever ⌘↩ sends) does the opposite for one message. A waiting message's Send now moves it to the front of what can still move and lets it steer under the ordinary checks; a device another person paired moves only its own (maintainer decision, 2026-11-26).
- On the Code start composer, ⌘↩ starts the thread in the background and keeps a fresh draft, and one prompt may start on up to four models, each an ordinary create in its own worktree (maintainer decision, 2026-11-26).
- Whenever ⌘↩ is the send key, the other send moves to ⌘⇧↩; in a Work or Code thread ⌘⇧↩ first sends the first queued message Send now could send, and Alt+Up with the caret at the start of the prompt edits the last queued message (maintainer decision, 2026-12-07).

Not built yet:

- Removing a stashed draft and its attachments after its source thread is purged on another computer. The desktop connection refuses the retention read, so the local stash keeps them.
- Start and stay on the Chat and Work start composers: built for Code first.

Status: Partly built. Detail: [Architecture: Persistence](thread-data.md#drafts-and-accepted-messages).

### Local diagnostics export

A person can export a local diagnostics bundle to share by their own choice. Octant sends nothing by itself and keeps no telemetry.

- The bundle is written locally and leaves the machine only when the person sends it.

Status: Built. Since: 2026-10-31. Detail: [Architecture: Persistence](journal-and-replay.md#diagnostics-recovery-and-reads).

## Providers

### Provider layer and honest capability

Every provider reaches Octant through the provider SDK, and every driver reports what it can do per mode and model. The server disables what is unsupported instead of emulating it.

- A driver passes the shared conformance harness before it is selectable. Provider wire payloads stop at the adapter.
- Every capability starts unavailable until proven. An adapter may narrow Octant's session authority, never widen it; provider permission callbacks are signals, not a sandbox.
- A runtime that does not carry Octant's tools is offered neither Browser nor Computer.
- Bounded provider subprocesses run under a deny-default OS sandbox; a missing backend fails closed as incompatible.

Status: Built. Detail: [Architecture: Providers](provider-capabilities.md#honest-capabilities-and-first-class-providers).

### Provider-hosted Code jobs

A local Code thread can associate a separate, immutable, text-only remote job with an endpoint opted in on its own. Local checkout, tools and thread authority stay unchanged.

- Each submission needs consent to its exact input and to its cost and execution.
- An unknown submission is never retried automatically, and cancellation is only requested. Required spend ceilings refuse.

Not built yet:

- Other wire protocols than the OpenAI Agents codec, and automatic file or patch transfer: not implemented.
- Proof of account eligibility, provider sandbox enforcement and billing: needs a live check; local synthetic and rendered checks do not prove them.

Status: Partly built. Since: 2026-11-04. Detail: [Architecture: Provider cloud jobs](provider-runtimes.md#provider-cloud-jobs) and [Provider runtimes: Provider cloud sessions](provider-runtimes.md#provider-cloud-sessions).

### Provider instances and accounts

Providers are multi-instance. A thread stays on its instance until the person moves it, now or through their per-thread usage-limit opt-in. A thread a person started never moves on its own: no silent, unchosen or open-ended failover, rotation or load-balancing between accounts (maintainer decision, 2026-11-14).

- The host moves only a coordinator's worker, down the role's list the person ordered, at most once, as a disclosed provider change ([Coordinator threads](#coordinator-threads); maintainer decision, 2026-11-15).
- Two instances of one driver never share a state directory. Deleting a removed account's directory is the person's step.
- A Claude Code or Codex account signs in with its provider's unmodified CLI command; Octant never reads, stores or injects the login (maintainer request, 2026-11-17).
- Plan usage comes only from the provider's own process; Octant never calls a first-class provider's usage endpoint or reads its credential files ([Account usage reads](#account-usage-reads)).
- **Move to account** is the only path for a same-provider account change, and only the person takes it, never while a turn runs or the model pool is on (maintainer decision, 2026-11-17). **On usage limit, hand off to** is a per-thread opt-in only the person sets.
- The model picker, the add-account wizard and the rail's usage ring are owned by [Thread view](thread-view.md#model-picker), [Additional CLI accounts](model-endpoints.md#additional-cli-accounts) and [Workspace](workspace.md) (maintainer requests, 2026-11-14 to 2026-11-25). The picker's provider rail names each account and its state in words, never by a dot alone, dims a provider that cannot run a turn now and never hides one; its frame is one fixed size (380px by 392px) with the rail and the list scrolling inside it (maintainer request, 2026-12-09), and each model setting is one row and menu (maintainer request, 2026-12-07).

Not built yet:

- Fallback in a Chat model pool saved from the composer. The pool permits a replacement only if its cost does not increase. The host supplies no comparable cost ranks, so the turn waits when its requested model is unavailable.

Status: Partly built. Since: 2026-11-14. Detail: [Architecture: Providers](provider-registry.md#driver-policy-catalog-and-accounts).

### Provider credentials and sign-in

API keys live in the host credential store and are reached only through the loopback credential broker by opaque reference. Octant never reads, stores or injects a CLI provider's own credentials.

- Secrets never reach the renderer, journal, logs or diagnostics. A host with no usable secret store stores nothing, with no fallback.
- Sign-in is delegated (tokens stay with the runtime) or host-driven (tokens stay in the broker). An API-key path stays beside every sign-in.
- Changing an endpoint's base URL, or switching between a key and a sign-in, deletes the stored credential first.
- The broker signs only inside the scope stored at sign-in; the server never holds a signing key. Linked secret stores are resolved at use, and Octant keeps only the store name and item address.

Status: Built. Since: 2026-10-26. Detail: [Architecture: Providers](provider-registry.md#driver-policy-catalog-and-accounts) and [Enterprise provider identity](enterprise-provider-identity.md).

### Provider catalog, discovery and outside drivers

The provider catalog lists only bundled driver manifests under a closed schema. Discovery registers runtimes without installing or changing anything. Outside drivers enter only through their own quarantined lifecycle.

- A catalog entry claims no install, trust, enablement, credential or capability; opening it starts nothing.
- Discovery never installs, updates or toggles an existing instance; an update, or the install of a missing Claude Code or Codex from its setup step, runs only on the person's click ([Runtime updates](#runtime-updates)).
- Outside drivers are installed held from a local folder and trusted at a digest, with the publisher key pinned at first trust ([Linux parity for provider tools](#linux-parity-for-provider-tools)).
- A bundled driver can be withheld (maintainer decision, 2026-10-29); none is (maintainer decision, 2026-10-31). Legacy "Codex CLI" and "OpenCode CLI" names are renamed once (maintainer decision, 2026-11-14).

Status: Built. Since: 2026-10-26. Detail: [Architecture: Providers](provider-registry.md#driver-policy-catalog-and-accounts) and [Outside provider drivers](outside-provider-drivers.md).

### Project provider policy and data tags

A Project allows all providers, a list of instances, or an EU or zero-retention tag policy. The host checks it before every Work and Code turn and handoff, child runs included.

- Data tags are labels the person maintains, not verified residency or retention.
- Renderer filtering is advisory and cannot grant what the host refused.

Status: Built. Detail: [Architecture: Providers](provider-registry.md#driver-policy-catalog-and-accounts).

### Image generation and voice

Image generation is a journaled job with exactly one profile. Voice is an app-managed capability riding one enabled compatible-endpoint instance. Neither grants Chat filesystem authority.

- Offers for paid outside calls share one host-held card, answerable only at the local window or person-paired device whose turn asked. Needs you and the Inbox find the thread without granting answer authority.
- An agent generates an image only through that card, never in Plan or a Side Chat (maintainer decision, 2026-11-07). A kept choice is journaled per Project. Outside Strict no card shows at any level (maintainer decision, 2026-12-07), and the profile is the kept choice, the Settings default, a ready one the agent names, then the first ready, with no refusal for several (maintainer decision, 2026-12-08). At Full access the card is skipped where the Project holds a choice or a profile is ready (maintainer request, 2026-11-12; [Octant adds no restrictions of its own unless Strict is on](#octant-adds-no-restrictions-of-its-own-unless-strict-is-on)). A kept choice the host can no longer run is asked again (maintainer decision, 2026-11-12).
- Reference images reach the provider only after the person confirms the named sources, even at Full access or with a kept choice.
- A safety refusal is never retried elsewhere. The journal holds attachment references and a prompt hash, never image bytes or prompt text. A credential goes only over HTTPS to hosts the driver declares.
- Saving an image never overwrites, and a Code thread in Plan saves none (maintainer decisions, 2026-11-22 and 2026-11-23).
- Dictation and read-aloud persist nothing. Speech synthesis stays host-only; a paired device can confirm a narration offer, so the host writes the file (maintainer requests, 2026-11-24 and 2026-11-25). An agent's transcript enters as outside content.

Not built yet:

- "Ask again" from a paired device: today only a window on the host takes a kept image choice back.

Status: Partly built. Since: 2026-11-07. Detail: [Architecture: Providers](provider-registry.md#driver-policy-catalog-and-accounts) and [Settings](settings.md).

### Video generation

Short clips run as a journaled job through provider-neutral video driver plugins on the person's own keys, following the image rule for asking, with the price on the card (maintainer decision, 2026-11-22).

- Drivers plug into the provider SDK's `videoGeneration` seam through the plugin-host activation ladder; the host builds card, price, limits, spend and storage from what each model declares. Other providers than the first-party three are left to plugins (maintainer decision, 2026-11-22).
- A runtime's own native media output shows with no Octant gate.
- Thread and Project spend ceilings apply, and a model is offered only at combinations it has a rate for.
- A clip Gemini reported usage for but that never arrives settles at that usage, else the estimate; a reported count that is not a finite amount of at least zero settles at the estimate (maintainer decision, 2026-11-26).
- Clip bytes are served on a ticket that rechecks thread authority and the device's session on every request.
- Real-provider runs, physical phone playback and packaged download are maintainer live checks still owed.

Status: Built. Since: 2026-11-22. Detail: [Video generation](video-generation.md).

### Provider reach Octant no longer narrows

Octant does not narrow provider reach the provider itself allows (maintainer decision, 2026-11-16).

- **Ollama:** a local-network or hosted address is allowed, plain HTTP only to a private-network address, with a warning.
- **Bedrock signing:** "Use my AWS profile" and long-lived access keys (behind a warning) are offered at a local window or a device the host's own person paired, never a hub-introduced or restricted device (maintainer requests, 2026-11-18 and 2026-11-19). Assumed credentials stay in broker memory only.
- Outside Strict, runtimes on Bedrock read the person's AWS profile and environment directly; Octant does not resolve, copy or replace them.
- **Releases:** [Provider releases are ranges, not pins](#provider-releases-are-ranges-not-pins).

Status: Built. Since: 2026-11-16. Detail: [Architecture: Security and authority](approvals.md#approval-policies) and [Model endpoints: Amazon Bedrock](model-endpoints.md#organization-sign-in-amazon-bedrock).

### Provider releases are ranges, not pins

A provider's compatibility is a range that refuses only known-broken releases. No live probe has to precede an agent shipping (maintainer decision, 2026-11-21).

- A feature reviewed on named releases is kept on them and every later release, marked unverified on a later unreviewed one.
- Only a profile's listed broken releases are refused, with a sentence naming the release. A floor stays only where it is the earliest probed release or a protocol requirement.
- OpenCode's isolation attestation keeps its exact releases, since it proves launch confinement.

Status: Built. Since: 2026-11-21. Detail: [Provider runtimes: Probe before a profile ships](provider-runtimes.md#probe-before-a-profile-ships).

### Linux parity for provider tools

Octant's tools reach OpenCode and ACP agents on Linux as on macOS, and outside provider drivers run on Linux (maintainer decision, 2026-11-16).

- OpenCode and ACP agents get Octant's tools on Windows too, under [Windows below Full access](#windows-below-full-access): a launch there has no Octant sandbox and reaches the loopback bridge directly. A live check on a real Windows machine is owed.
- An outside driver on Linux takes the same install, trust and enablement steps and runs unconfined, labelled so, until Linux extension-process confinement exists. Windows stays `host-prohibited`.
- Strict keeps an outside driver `host-prohibited` on Linux, read at each listing, admission and use ([Windows below Full access](#windows-below-full-access)).

Status: Built. Since: 2026-11-16. Detail: [Provider runtimes: What an ACP agent cannot do](provider-runtimes.md#what-an-acp-agent-cannot-do) and [Outside provider drivers: Maintainer decisions](outside-provider-drivers.md#maintainer-decisions).

### Pi runs as itself

Pi, which is not a key provider, runs as it does on its own by default (maintainer decision, 2026-11-14).

- Work and Code load the person's own Pi skills, prompt templates and context files at every level, and their extensions outside Plan. Plan keeps read tools only, and Chat keeps no tools.
- Outside Strict, in Work and Code outside Plan with no Octant sandbox, Pi runs on the person's real home with its own discovery on (maintainer decision, 2026-11-25). Strict, Chat, Plan and a sandbox keep the managed home.
- Octant's approval bridge asks, by the thread's level, for every extension tool but the known reads and Octant's own.

Not built yet:

- An account or thread switch for Pi: it needs Pi in the key provider contract.

Status: Partly built. Since: 2026-11-14. Detail: [Provider runtimes: Pi](provider-runtimes.md#pi).

## Context and usage

### Context planning and model windows

Every request passes through one Octant-owned context planner before it reaches a model, and a model's window is found without asking the person.

- An adapter never appends unaccounted context, and a turn that does not fit the safe budget is not sent.
- Safety, authority, approvals, the current request and pinned content are never removed silently; if they cannot fit, the turn is blocked with remedies.
- An absent limit is unavailable, never unlimited, and a fallback estimate is never shown as the real window.
- Context commands and inspection need a local window that can open the thread or Project, or a host-person-paired device under the same rule. (maintainer decision, 2026-11-12)

Status: Built. Detail: [Architecture: Context and usage accounting](provider-usage.md#context-and-usage-accounting).

### Provider capacity

One in-memory scheduler admits every Chat turn, managed child, automation and compaction against each provider instance's limits. Only a capacity answer backs a provider off.

- A refused request, rejected credential, unreachable endpoint or spent usage limit is not a capacity answer; the turn fails with its own cause.
- A waiting child holds no slot or session, and one whose parent drifted in authority ends Interrupted. (maintainer request, 2026-11-12)
- A Work or Code routine run that finds its provider full withdraws its request, holds no slot while it waits, and asks again with a new reservation on each scheduler pass, after a restart, and as soon as a slot frees on its provider; turns a person sent go first. A launch that sent nothing spends no request allowance.
- The scheduler forgets a record when the next request arrives once nothing counts it (not queued, holding no slot, not counted toward an allowance in a bucket the provider reports); ended work that reached the provider stays counted until its window resets or newer facts stop counting it. A request withdrawn while waiting leaves no record behind. Records live in memory only.
- Facts past their reset time are no longer evidence: such a bucket holds nothing until newer facts arrive, and a fact with no reset time holds nothing once the next scheduled reading was due: one five-minute interval plus the read's 15-second timeout after the scheduler received it. An exhausted quota refuses only while one of its exhausted windows still holds by those rules. Facts are refreshed by each Chat turn and by the host's scheduled five-minute usage reading, so no run waits on facts only a Chat turn would refresh; an older or same-time reading is ignored, any other refusal keeps its cause, and a reading that lifts a hold starts queued work.

Status: Built. Detail: [Architecture: Context and usage accounting](provider-usage.md#context-and-usage-accounting).

### Turn metrics and spend ceilings

Every runner feeds provider events to one pure policy that times turns and journals full usage. Optional Project and thread spend ceilings gate admission.

- Octant never shows a zero or rate it did not measure.
- Ceilings are refused at admission, and child spend counts against the parent's ceilings.
- Unpriced usage refuses a money ceiling as unknown spend, and billed image generation reserves its cost first. (maintainer decision, 2026-11-21)
- Cost is fixed when usage is journaled, so history is never re-priced.

Status: Built. Detail: [Architecture: Stop reasons](provider-usage.md#spend-ceilings-and-accounting) and [Architecture: Context and usage accounting](provider-usage.md#spend-ceilings-and-accounting).

### Local usage history

Local provider history is a read capability of the provider SDK; quota windows are a separate provider-reported snapshot.

- History never reaches model tools or remote clients, and malformed input makes coverage partial, never a false zero.
- Spending reads Claude Code, Codex, Pi and OpenCode. Pi's reader covers the person's sessions and Octant's Pi homes; OpenCode's opens its databases in SQLite's read-only mode with a short busy wait, reads only message tables in chunks that never stall the host, and refuses linked or oversized message files. Each uses the cost the runtime recorded, and an entry a fork, rewind or adoption copied counts once (maintainer decisions, 2026-12-07).

Status: Built. Detail: [Architecture: Context and usage accounting](provider-usage.md#context-and-usage-accounting).

### Compact session

Compact session replaces what the model sees with a summary and a recent tail, when the person asks or a rule they set asks, always outside a turn. It never deletes or rewrites the journal.

- The conversation's owner compacts; Octant refuses where the runtime cannot.
- The command needs a local window that can open the thread or a host-person-paired device, and needs no tool approval. Plan stays allowed and read-only. (maintainer decision, 2026-11-12)
- A compaction never clears taint, counts against the Project's ceilings, and never starts a replacement session behind the person's back.
- A compaction against a real runtime is a live check still owed.

Status: Built. Detail: [Architecture: Context and usage accounting](provider-sessions.md#compacting-a-session-on-request).

### Automatic compaction rules

Octant compacts a thread by itself only under a rule the person set in Settings. Each runs the same compaction as Compact session.

- A rule meets every refusal a window meets; a refused rule leaves nothing behind.
- A rule never switches provider; the person picks the next model.
- Shares reach a runtime as a per-session setting, never in the person's files.
- Each rule on a live runtime is a check still owed.

Status: Built. Since: 2026-11-07. Detail: [Automatic compaction](automatic-compaction.md).

### Held standing context and resume

A provider that keeps its own conversation is sent standing context once, and resume is bound to a durable identity.

- Standing text never varies by turn, and context never moves into a system prompt or tool list, so cached prefixes hold.
- A rule about an app tool reaches only a session that can call it.
- Resume refuses as stale when its binding names another instance, session, Project root, mode or native id; one process at most owns a native session.

Status: Built. Detail: [Architecture: Held standing context](provider-sessions.md#held-standing-context) and [Architecture: Stop reasons](provider-sessions.md#stop-reasons).

### Handoffs between providers, forks and branches

When a conversation moves to a new session, the new provider gets a bounded, disclosed text handoff and never resumes the old session. The exception is a move to another account of the same provider that can carry the session ([Provider instances and accounts](#provider-instances-and-accounts)).

- The handoff is journaled before the prompt. Hidden reasoning, tool activity and the old native session never transfer.
- A missing, changed or revoked original input refuses the send; Chat gains no filesystem or shell authority.
- A switch that cannot hand over refuses before the provider starts, naming why.
- Before a message that will start a new session, the composer draws the transcript's handoff boundary with the route and one sentence on what goes along and what stays behind; it is not a notice card (maintainer request, 2026-12-07). Ahead of a move to another account of a provider whose session can be copied between accounts (Claude Code), the sentence says the session is copied when it can be and the conversation goes as text otherwise; for any other provider, and for a thread that holds no session the host could copy, it says a new session starts from text. A live region of the composer's own says the boundary, none stands under a message already crossing it, and it returns when the turn that was to hand over stopped; [Thread view](thread-view.md#context-handoffs) says when a pooled Chat thread draws one.
- Merging a fork back is explicit and context-only; file changes reach the source only through Git review, and the fork's outside content taints the source.

Status: Built. Detail: [Architecture: Stop reasons](provider-sessions.md#stop-reasons) and [Thread view: Context handoffs](thread-view.md#context-handoffs).

### Stop reasons

A completed event carries a stop reason only when the runtime says why the turn ended.

- Absence is never guessed into a reason.
- A turn cut off at the output limit offers Continue, which sends nothing until the person does.

Status: Built. Detail: [Architecture: Stop reasons](provider-sessions.md#stop-reasons).

### Octant instructions

A person writes instructions for Octant itself, beside each provider's own instruction files: one for the person, an optional one per Project, and an orchestration text for coordinator threads. (maintainer request, 2026-11-14)

- On how a provider works, its own files come first.
- Octant never writes them into a file a provider reads or replaces a provider's system prompt.
- They grant no authority, stay on this host, and change only from a local window or a host-person-paired device.

Status: Built. Since: 2026-11-14. Detail: [Octant instructions](octant-instructions.md).

### Provider instruction files

Claude Code reads the person's and the Project's `CLAUDE.md` files in Work and Code, Strict included, either by itself or through Octant. (maintainer decision, 2026-11-14)

- Where a setting source is off, Octant reads them as text with no authority and appends them to Claude Code's own system prompt; where it is on, Claude Code loads them and Octant adds nothing.
- The files are bounded and never read through a symlink or import outside their folder. Secret-guarded files are skipped below Full access, and the account's own sign-in files at every level.
- Under Strict the Project's settings, hooks and `.mcp.json` wait until the person allows the Project's code ([Adding a Project trusts it for every agent](#adding-a-project-trusts-it-for-every-agent)).
- A Work or Code correction can propose one [repository lesson](octant-instructions.md#repository-lessons) through the summary job. A local window reviews the exact diff before applying it to the bound root; Plan, stale files and duplicates refuse. The card describes which instruction file the runtime uses where known.

Status: Built. Since: 2026-11-14. Detail: [Architecture: Security and authority](approvals.md#approval-policies).

## Native harness

### Harness loop and endpoint port

Direct-endpoint providers run under the native harness, which owns the agent loop and the conversation. Drivers supply only a transport, through the provider SDK endpoint port.

- A model is offered Octant's tools only after tool verification passed; verification is a probe, not a grant, and never blocks the turn (maintainer request, 2026-11-12).
- The conversation is journaled step by step. Resume closes interrupted calls as safe or unsafe to replay; nothing is silently re-run.
- The harness never parses prose as a tool call; anything unknown or unoffered fails closed.
- Context reduction never changes the journal, and the goal and its criteria are restored after it.

Status: Built. Detail: [Architecture: Native harness](native-harness.md#native-harness).

### Harness tool authority and taint

Every harness tool call is authorized under the thread's current authority before any port runs, and outside content taints the thread.

- A call is judged by the narrower of the thread's stored posture and the turn's.
- A direct-endpoint request goes only to the configured base URL, with no redirect. Web fetches refuse private destinations and carry no credential.
- On a tainted thread, effectful tools need single-use confirmation and remembered approvals stop covering them; at Full access in Code the taint is recorded and nothing asked.
- Under Strict, a tainted thread's search query that looks like it carries data is refused, except at Full access in Work and Code; outside Strict it goes and the mark stays (maintainer decision, 2026-11-21).
- The lead's `skill` tool never installs, trusts, enables or activates a skill.

Status: Built. Detail: [Architecture: Native harness](native-harness.md#native-harness), [On-demand skills](extensions.md#extensions-and-skills-1) and [Search queries on a tainted thread](search-query-taint.md).

### Harness retries, routing and fallback

Direct-endpoint requests follow one retry policy, and models are chosen by routing slot.

- A request retries only while nothing has streamed; a failure after output streamed never moves the turn.
- The retry line also shows a provider runtime's own retries, read from its protocol fields, never its text: built for Claude Code's `api_retry`, clamped, with no retry of Octant's own added.
- A role may hold any enabled provider's model; one the harness cannot run is skipped (maintainer decision, 2026-11-15).
- Suggestions never change a role without a person's acceptance, and only a person changes a role or its per-Project override, journaled (maintainer decisions, 2026-11-15 and 2026-11-19).
- The advisor may cancel, redirect or pause, never run tools, edit files or grant approvals.
- The native harness resolver honors **Ask before using** (skipping models whose role requires asking) and **Continue on the fallback if the model stops** (stopping on the primary model when off).

Not built yet:

- Codex's own retries (maintainer decision, 2026-12-07): its app-server (0.174.0) announces one only as an `error` notification with `willRetry`, with no attempt, limit or wait, so Codex shows no retry line.

Status: Partly built. Since: 2026-11-15. Detail: [Architecture: Native harness](native-harness.md#native-harness) and [Model endpoints: Model roles](model-endpoints.md#model-roles).

### Sees images

The Sees images role describes an image in words for a thread whose model cannot read images, and the host decides where an image may go (maintainer decision, 2026-11-15).

- The job skips a model outside the Project's provider policy or data rules, and an empty role is off, never falling back to the Builder.
- Each describe is admitted under thread and Project spend ceilings before the image is sent; an answer that read outside content is dropped.
- A person's own image adds no outside-content mark; a marked thread stays marked.
- A run against a real provider is a maintainer live check still owed.

Status: Built. Since: 2026-11-15. Detail: [Architecture: Sees images](provider-runtimes.md#sees-images) and [Model endpoints: Model roles](model-endpoints.md#model-roles).

### Harness sessions, goals and steering

One journaled session per thread is the only state, read and changed by every surface through one route. A person redirects running work only through ordered steering notes and version-checked goal revisions.

- After a restart, a session with an open turn or pending approval admits nothing until a person resumes it, unless the host [continues a turn a restart cut off](#continuing-a-turn-a-restart-cut-off) (maintainer request, 2026-11-12).
- The lead's approvals and questions wait, without expiry, for an answer, the turn's stop, or the thread's archive or deletion. Only under Strict, at most 32 approvals and 32 questions wait at once across the host, and a Strict thread's ask past that is refused at once; outside Strict nothing caps them (maintainer decision, 2026-11-26; [Octant's own limits become settings](#octants-own-limits-become-settings)).
- The host validates an answer against the journaled ask and accepts it once (maintainer decision, 2026-11-24).
- A goal completes only on a criterion check's evidence or a person. A loop over budget waits for a person, and an effect needing an approval no person can give suspends it, never auto-approved.
- The terminal flow (maintainer decisions, 2026-11-22) has fake-provider coverage. A real signed-in provider flow, and the live evidence real-provider parity needs, are maintainer live checks still owed.

Status: Built. Detail: [Architecture: Native harness](native-harness.md#native-harness) and [Workspace: Inline questionnaires](workspace.md#inline-questionnaires).

### Follow-up suggestions and side tasks

Follow-up suggestions and side tasks are journaled offers that grant nothing, from every provider.

- Starting a suggested follow-up in a new thread or worktree creates it through the mode's ordinary creation command and sends its prompt on the suggesting model on the person's click (falling back to the composer only when sending fails or the model could not carry over); every card also offers **Do it here** (sending or queueing in the current thread) and **Skip** (persisted per suggestion).
- A side task starts only on the person's click; a Code thread still starts approval-gated. A planner's board offer is a proposal only a person confirms.
- An uncertain "Do it here" delivery stays visibly unconfirmed across restart, never retried.
- A side-task child's reports reach the parent only as queued turns recorded as outside content, never duplicated or dropped.

Status: Built. Detail: [Architecture: Native harness](native-harness.md#native-harness) and [Settings](settings.md).

### Harness tool egress rules

A harness command on an approval-gated or auto-accept-edits Code thread reaches exactly the destinations a person allowed for that thread, through a per-launch host proxy.

- `proxied` never falls back to open network, and the proxy refuses private destinations under every rule.
- Rules arise only from answering a network-access approval, never from a model, tool result or repository configuration. Project rules need a person at a local window. Rules never leave the host.
- Taint suspends standing rules. Learn mode turns refusals into proposals that grant nothing.

Status: Built. Since: 2026-10-13. Detail: [Architecture: Harness tool egress rules](network-egress.md#harness-tool-egress-rules).

## Extensions

### Activation ladder and executable components

A component is active only when its package is installed, its source trusted, the master and component switches on, compatibility passes and policy allows. Any other state contributes nothing.

- Install, trust and enable are three journaled steps: `enable` without `trust` is refused, a refused trust turns nothing on, and a switch never lifts a hold for review or admission.
- For a new install, one confirmation may cover install, trust and turning on a plugin or connector and its components, and a skill or server the person adds directly; Add only keeps the steps apart (maintainer decisions, 2026-11-12 and 2026-11-13).
- Every signable package kind is verified, its key pinned at first trust; a version the pin did not sign is held (maintainer decision, 2026-11-13). An update signed by the same key, or an unsigned update from the source the person trusted, keeps trust and remembered approvals; a new or missing key, a wider update and a first signed update of an unsigned package ask again (maintainer decisions, 2026-11-12 and 2026-11-13). Accepted risk: whoever controls a trusted unsigned source can publish under approvals already given; the Updated notice, one-press roll back and the asks no grant spares bound it.
- A selection carries its catalog epoch and is re-resolved on send, replay, resume and handoff; a difference blocks as stale.
- Executable components stay quarantined until reviewed, then run in supervised sandboxed processes.
- A structured mention or a workspace preset cannot install, trust, enable or elevate anything. Marketplace network access happens only on user action.
- `octant plugin create` and `octant plugin check` never install, trust, enable or reach the network.

Not built yet:

- Plugin MCP servers and Canvas export workers on Linux: the extension supervisor has only a macOS Seatbelt launch class and no Bubblewrap one, so they are refused there ("Extension process sandbox is unavailable on this host"). An outside provider driver runs on Linux unconfined and labelled (maintainer decision, 2026-11-16). Language servers and debug adapters use the shared confinement port, which confines them on Linux.
- Every extension process on Windows: no Windows extension confinement exists.

Status: Partly built. Detail: [Architecture: Extensions and skills](extensions.md#extensions-and-skills-1).

### Skill discovery and Project code denial

Octant's own skill index discovers skills only from the closed Project allow-list, the user-global folder, and provider and added folders the person turns on, never from the home folder's tool-configuration folder on its own. A key provider loads its own skills natively ([Key providers run as themselves](#key-providers-run-as-themselves)).

- A discovered skill is never trusted or active because of where it was found. Of two same-named skills that are on in a thread, the Project's copy wins with a notice unless the person turned the shared one on later by hand (maintainer request, 2026-11-12); any other pair is off until the person chooses.
- Outside Strict, adding a Project trusts it for every runtime ([Adding a Project trusts it for every agent](#adding-a-project-trusts-it-for-every-agent)).
- Under Strict, a runtime that loads Project skills, MCP servers, hooks or plugins by itself loads them only in a Project the person allowed for it; elsewhere it runs with a proven switch or is denied the file. Instruction files stay readable.
- Under Strict, Gemini CLI and Qwen Code are refused at start in a Project holding their settings entries that the person has not allowed, because their loaders fail on a denied file; outside Strict they start everywhere with the entries readable unless their setup is off (maintainer decision, 2026-11-21).
- A folder picker or a watched root records only the skill-folder setting and grants no trust or enablement.

Status: Built. Detail: [Architecture: Extensions and skills](extensions.md#extensions-and-skills-1).

### MCP tool approvals

Below Full access every MCP tool call waits for an approval in the turn's window unless a remembered approval covers it. At Full access a trusted, enabled server's tool runs without asking, on a thread that has taken in outside content too, and records no grant; a Plan turn still asks (maintainer request, 2026-11-12).

- An approval has no expiry and no host-wide count limits waiting ones (maintainer decisions, 2026-11-13 and 2026-11-21). It ends only with an answer, its turn stopping, its thread's archive or its window's revocation.
- A device the host's own person paired answers any prompt on a thread it may drive; any other device session answers only prompts its own turns raised. A windowless host turn waits in Needs you (maintainer request, 2026-11-12).
- Below Full access the first approval of any tool of a server is kept for all its tools in the Project, bound to version and digest; a changed tool listing asks again (maintainer decision, 2026-11-12). A grant grows only through a person's answer; a Plan turn asks for every call, and a host-owned or hub-introduced device's turn's answer covers one call.
- Under Strict, below Full access, after a thread takes in outside content, a network server asks once per thread and server (maintainer decisions, 2026-11-12 and 2026-11-13). Outside Strict the mark adds no ask ([Octant adds no restrictions of its own unless Strict is on](#octant-adds-no-restrictions-of-its-own-unless-strict-is-on)).
- A call must satisfy the tool's listed schema before approval, a remembered grant, credential resolution or dispatch; a server's application error is recorded as outside content before the provider reads it.
- Uninstall, withdrawn trust and rollback revoke grants; installing again restores nothing.

Status: Built. Detail: [Architecture: Extensions and skills](connectors.md#marketplace-and-mcp-session-policy).

### Connectors and user-added servers

A person connects an MCP server from Settings, in a local window or on a device the host's own person paired (maintainer decision, 2026-11-12). It becomes an ordinary package, installed, trusted and enabled as one act (Add only keeps trust and the switch to the person), under the same ladder and approvals.

- A secret value goes to the credential broker, never into the package. Listing servers found on the computer is read-only.
- The Connectors catalog is bundled and fetches nothing to render; the host accepts a connector id only at that entry's own address. The Library is one searchable list that never reaches the network.
- A server the person typed in by hand reads as Needs sign-in only when its refusal is the protocol's sign-in challenge; any other refusal reads as Not connecting.
- A thread whose next turn would get a server that needs sign-in offers the same sign-in control, and signing in reselects only that server's refused `@` names.
- Reading connection states never connects, signs in or lists tools. Reconnect clears sessions so the next authorized task connects fresh, and is the person's act from a local window or a person-paired device; a failed call is never replayed.
- A Project pin offers a plugin on every turn. Tool access follows [MCP tool approvals](#mcp-tool-approvals) and the owner's saved catalog connection choice.
- Agent access is chosen once in the shared connection detail. Allow covers supported interactive calls within the exact installed route and consent grant. Ask applies at Full access. Off withdraws the managed connector, sessions and pending approvals. Reconnect with the same authority retains Allow. A changed binding requires a fresh choice. Plan, Strict, Project and service rules still apply, and routines need their own authority.
- The connection detail offers Allow, Ask, and Off per destination provider account. Allow covers future transfers on the same binding. Ask lets the host's person approve one transfer of the current connector history during a message they send. Off blocks sharing. The check includes history through the selected turn of each branch, fork, or Code merge-back. If Octant cannot prove an earlier connector binding, the person starts a fresh conversation. Clearing an outside-content warning preserves the journaled binding.
- Hosted-server sign-in uses the protocol's authorization flow with PKCE, and the grant lives in the broker; a person-paired device starts and finishes one as a local window does ([Connector sign-in finished from a paired device](#connector-sign-in-finished-from-a-paired-device)). Paired devices cannot prepare or save client setup. Vendor consent, permissions and admin restrictions stay authoritative, and no scope, shared secret or hosted service is invented.
- A person may add or remove a server, marketplace or plugin on one Claude Code or Codex account only by Octant running that program's own command, shown exactly first and run once from the window that asked (time limit in Settings › Limits; maintainer decision, 2026-11-21). It is refused on a paired device, unreachable to an agent, runs with no shell, and a secret is never an argument.

Not built yet:

- Gmail, Drive and Calendar offer independent read-only or read and write consent. The broker enforces the selected scope on initial consent and refresh. Google's own decisions stay in force under standing Allow. Signed-in acceptance and any applicable restricted-data review remain open.
- Live vendor acceptance of the shared sign-in foundation, public-none compatibility, and GitHub MCP tool support: not yet run.
- Automatic routine occurrences, durable catch-up, gap and loop composition, and live acceptance in the GitHub Actions reader: not built in that reader.

Status: Partly built. Since: 2026-10-20 (Connectors); 2026-11-01 (Claude and Codex tools). Detail: [Architecture: Connectors and the Connectors catalog](connectors.md#connectors-and-user-added-mcp-servers); [DESIGN.md: Settings page](../../DESIGN.md#settings-page).

### Connector apps

A connector's tool that names an interactive app (a `ui://` page of the MCP Apps extension) keeps that app with its call, so it can be drawn under the tool row in Chat, Work and Code.

- The page is read only from an address a listed tool named, of type `text/html;profile=mcp-app`, at most 5 MiB, inside the call's timeout; it is its own page kind and never passes the HTML import (maintainer decision, 2026-12-07).
- The journal carries only the page digest on the step; the page, input and result live in the host's store under the tool-call records setting. An input over 512 KiB or a result over 2 MiB is left out alone and the app kept; a thread's apps hold at most 64 MiB together, and past that its oldest calls lose their apps.
- Reading the page marks the thread as outside content; a refused ingestion keeps no app.
- A Chat branch and a Code fork carry the apps of the calls they carry (maintainer decision, 2026-12-07); delete and purge remove them; host import copies them.
- The app is drawn under its tool row in a browser window or paired browser that may read the thread, from a single-use ticket, with `allow-scripts allow-forms`, only its declared domains (none in Strict) and permissions; it runs on open and waits for Run in Strict (maintainer decisions, 2026-12-07). The client declares the MCP Apps capability.
- In the desktop app the page runs in the prototype host: with no declared host (or in Strict) in the no-route host, otherwise in a host process started for its declared hosts once each is judged to resolve only to public addresses, whose resolver pins each to one judged address and answers nothing else and whose proxy is direct for them alone; the host grants only the declared permissions. An app naming more than 32 distinct hosts runs on no platform.
- The phone draws a Work or Code call's app in a WebView as the page's own document, asked for only by a remote device's session, under the same policy and gate, once the turn's calls are open: the page's own frame loads only the ticketed page (a subframe also `blob:` and declared frame origins), the remote gateway keeps the app's checked policy, and there are no shared cookies, no host messaging, and only declared camera, microphone and location.
- An app's `tools/call` goes over the bridge (`app-call` ≤512 KiB, `app-result` ≤2 MiB, 16 waiting per page) to `POST /api/extensions/app-tool-calls`, for a local window or the host person's device paired at Full that may read the thread; it carries no catalogued remote action. A read-only tool runs; otherwise it asks in Plan, under connector Ask, in Strict and below Full access, per call, never kept, on a card that says the app asked. A tool offered to apps alone is hidden from the model. Each call is a ledger record under a fresh turn, its result an `mcp-app-call` ingestion the Watcher reads.
- The app's other requests go over the same bridge to `POST /api/extensions/app-requests` under the same caller check, and no answer is remembered. A read of its own server's resource never asks, is ≤2 MiB and an `mcp-app-resource` ingestion, and goes to the page only. A message (≤16 KiB) and a save (≤8 files, each ≤25 MiB from the server or within the call) ask every time on a card that says the app asked; nothing saved is journaled. A note for the model (≤16 KiB) never asks, is refused once its package is not enabled for the thread, is kept per call outside the journal, an `mcp-app-note` ingestion under its connection, and reaches every later turn framed as outside content, newest first within 64 KiB and none from a connection turned Off, disabled or uninstalled; branch, fork and import carry it.
- A link (`http:`/`https:`) opens only within 5 seconds of a click in the app, one per click or touch; full screen only right after a click with no card waiting, and any card, Escape or leaving returns it inline. The phone shows apps inline only. A save holds at most 25 MiB across its files, and over a paired device is bounded by the gateway's 8 MiB answer, refused before the ask when the sizes are known.

Status: Built. Since: 2026-12-07. Detail: [Connector apps](connectors.md#connector-apps); [Thread data: connector apps](thread-data.md#connector-apps).

### Computer use and device tools

Core capabilities (browser and computer use, tests, Apple validation, approvals, memory, subagents) are app-managed and provider-neutral; none depends on an optional extension.

- Outside Strict, Computer use needs no first-action approval at any level (maintainer decisions, 2026-11-19 and 2026-12-07). Under Strict it asks at the first action in each application, once per thread, with **Remember for this Project** (maintainer request, 2026-11-12).
- A file sent into the thread's desktop on this machine does not ask at Full access or outside Strict (maintainer decision, 2026-12-07); under Strict below it asks once per thread, and a Project remember never covers a cloud desktop (maintainer decision, 2026-11-13).
- Under Strict an answer from before the thread read outside content does not cover it afterwards; outside Strict it keeps covering (maintainer decision, 2026-11-22).
- Computer use treats application content as untrusted, fails closed if evidence recording fails, is refused in Plan, and never controls Octant itself.
- On this Mac, Computer use's `type-secret` redeems a one-use [thread-secret](#thread-secrets) handle through `ComputerUseHostPort.typeSecret` in host memory (loopback broker and private driver Unix socket only) into a fresh verified `AXTextField` with `subrole === "AXSecureTextField"`, refusing any other element with `not-a-password-field` and returning only `typed`, `refused`, or `cancelled` without the value or a screenshot; under Strict each typing asks once naming the app, window title, and secret label, while outside Strict every level but Plan skips approval (maintainer decisions, 2026-11-24, 2026-11-28 and 2026-12-07; disposable desktops deferred and fail closed; `reservedApps` stay blocked).
- A device that acts as the host's person lists and stops every Computer use session; any other hub-introduced device is refused (maintainer decision, 2026-11-16; [Paired devices act as the person](#paired-devices-act-as-the-person)).
- The driver is a bundled, pinned, publisher-verified copy that updates itself daily unless the person turned that off (maintainer decision, 2026-11-26).
- Managed device tools run pinned, verified releases in a device-scoped native sandbox that never grants a Project or provider account; a missing sandbox keeps the native fallback rather than running the tool unconfined ([Managed device tools](device-workbench.md#managed-device-tools)).

Status: Built. Detail: [Architecture: Extensions and skills, Computer use plugin](computer-use.md#computer-use-plugin); [Paired Mac display](disposable-desktops.md#paired-mac-display).

### Canvas export

A Canvas export reaches a destination only after the person approves a card showing the exact payload and destination.

- A call without confirmation never overwrites a file. A rendered document that fails the secret-and-path filter is refused.
- Saving or copying the HTML file, and in-app sharing, are not destinations and send nothing off the host.
- An approved export journals its intent before calling the destination and is never resent; an intent with no outcome reads as unconfirmed until a later export or the person's Dismiss from a local window retires it.
- Destination workers inherit no host configuration or keys, and changed activation or package identity invalidates approval. Linux and Windows run no destination worker until their native confinement is verified.

Status: Built. Detail: [Architecture: Extensions and skills](canvas.md#canvas-export-destinations).

### Composer window capture

In the macOS desktop app the person can attach a picture of one open window from the composer. It is the person's action, never an agent tool.

- Listing reads window titles only; the screen-recording permission is asked only after the composer explains it. A capture reads exactly the listed window and is never retargeted.
- The picture takes the ordinary image attachment path; the shell keeps no copy and sends no telemetry. Web, phone and other desktop platforms do not offer it.

Status: Built. Detail: [Architecture: Extensions and skills](workspace.md#composer-window-capture).

### Plugin boundaries

New providers and tools reach the system through the published SDK, API and host seams, taking no shortcut a third-party plugin could not take.

- Plugin ports carry no raw filesystem, shell or credential handles; plugin state holds only opaque references.
- Pull request reviewers use a Code-only seam; stored external reviewer packages stay host-prohibited until a confined worker class exists, and forge publication and hand-back are default-off opt-ins.
- Code tools and host media tools reach plugins through public ports; confinement, credentials, admission and outside-content tainting stay host-owned.
- GitHub, thread boards and Zen are bundled first-party plugins, each on by default and switchable; Git, pull requests and the listed core features are not extraction candidates (maintainer decision, 2026-11-07).
- Disabling a plugin keeps its data and drains its executables; deleting credentials needs its own confirmation.

Not built yet:

- Loading installed third-party media tool packages: deferred until media-tool manifest contributions are enabled.

Status: Partly built. Since: 2026-11-07. Detail: [Architecture: Plugin boundaries and remaining extraction](plugin-boundaries.md#plugin-boundaries-and-remaining-extraction).

### Themes as plugin contributions

A plugin may contribute a theme, or a character ground, as data only, validated by `@octant/theme` before it is listed (maintainer decisions, 2026-11-14 and 2026-11-18).

- A contribution has no renderer code, stylesheet, script or asset loader; one that fails validation is refused whole.
- It is listed only while its plugin is installed, trusted and enabled; a stored choice of it draws the default while the plugin is off.
- A theme written before the strong and faint ink steps takes its own primary and muted inks for them, so it is not refused for missing them (2026-12-04).

Status: Built. Since: 2026-11-14. Detail: [Architecture: Plugin boundaries](plugin-boundaries.md#plugin-boundaries-and-remaining-extraction).

## Authority and approvals

### Local authority

Nothing reachable on loopback grants window authority by itself. Local clients present a secret only the host's OS user can read.

- Another OS user, an ssh port forward, or a proxy rewriting `Host` reaches the listener but gets no capability.
- A device the host's own person paired holds what a local window holds ([Paired devices act as the person](#paired-devices-act-as-the-person)).
- On a host that knows a device only through the hub's roster, only an owner device on that host's own owner list holds window authority, with no unlock unless the person requires one of it ([Hub and spokes: owner devices](hub-and-spokes.md#owner-devices)). Its real-device check is a maintainer live check still owed.

Status: Built. Detail: [Architecture: Security and authority](approvals.md#security-and-authority).

### Server-side tool-call policy

A model's tool call is a petition, not a grant. The server resolves every call before anything runs, and tool results are data, never instructions.

- A Code turn acts on the checkout it started on.
- Octant's own tools re-check the live execution policy on every call, so a thread put in Plan mid-turn refuses writes next call.
- A provider's built-in tools keep their launch posture; a lowered grant reaches them next turn or when the person stops the turn.

Status: Built. Detail: [Architecture: Security and authority](approvals.md#security-and-authority).

### Approval categories and postures

Approvals are independent categories, and grants are scoped and journaled. Plan is read-only at every level.

- The host sets a Work or Code thread's access, never the renderer. Access outside the Project folders asks below Full access and is refused in Plan (maintainer decision, 2026-11-14).
- Full access is chosen as [The Full access rule](#the-full-access-rule) says. A device known only through the hub's roster may lower a thread but never raise one to Full access (maintainer decision, 2026-11-13), unless the host honors it as an owner device acting as its person (maintainer decision, 2026-11-30; [Hub failover and owner devices](#hub-failover-and-owner-devices)). There is no session-only Full access (maintainer request, 2026-11-12).
- An allow given after the thread's posture changed is refused undelivered and asks again; a denial is always delivered.
- Every refusal names its reason, and a recovery the person can perform. Recovery never widens automatic admission.

Status: Built. Detail: [Architecture: Security and authority](approvals.md#approval-policies).

### Provider auto-review

A thread's `autoApprove` flag says who answers a prompt, not what is permitted.

- Delegation to the provider's reviewer needs the provider to report support; taint and capability clamp it off, and unknown taint counts as ingested.
- Categories, sandbox, egress and credential reach stay Octant's whatever the reviewer answers. Octant never writes a provider-side grant.

Status: Built. Since: 2026-10-31. Detail: [Architecture: Security and authority](approvals.md#approval-policies).

### Goal-loop round authority

A Work goal-loop round runs as the host, under the per-process host scope a routine runs under, never through a window.

- Its turn is journaled as the host's `system` actor and rechecks the thread, its Project, the Work switch and the round's authority.
- A round with no checkpoint runs only at approval-gated authority.

Status: Built. Detail: [Architecture: Security and authority](approvals.md#approval-policies).

### Pending requests, fleet activity and turn decisions

Reads that gather what needs the person add no authority. Each mode lists only what its answer command would admit for that window.

- Both reads answer a local window or a device the host's own person paired, and refuse every other session (maintainer decision, 2026-11-12). They list every waiting ask (maintainer decisions, 2026-11-13).
- A row is answerable in place only if it holds everything its card shows; otherwise it opens its thread.
- A turn decision's option performs no host action; the answer is the next turn.

Status: Built. Detail: [Architecture: Security and authority](approvals.md#approval-policies).

### Desktop authority confirmations

A desktop authority confirmation is decided only in an isolated approval view owned by the main process.

- Only that live view decides its challenge. Cancel is the default, and expiry, teardown, a covering overlay or a late decision fails closed.

Status: Built. Detail: [Thread view](thread-view.md) and [Architecture: Security and authority](approvals.md#security-and-authority).

### Octant's own limits become settings

Octant's fixed limits that protect no hard line are settings with their former values as defaults, apply only under Strict, or are gone (maintainer decision, 2026-11-16). This entry owns which limits apply only under Strict.

- Settings at every level, journaled, changed at a local window or a person-paired device: wake-ups and catch-up (maintainer decision, 2026-11-25), message wakes, coordinators per Project, pull-request watches and Auto-fix, a child run's `wait`, Octant Shield's brakes, follow-up lateness and a shown command's run window (maintainer decision, 2026-11-21), starting agent-created routines active at Full access (maintainer decision, 2026-11-25), and the element picker's property reads and depth (maintainer decision, 2026-12-07).
- Only under Strict, with no limit outside it (maintainer decision, 2026-11-19): a turn's thread messages, sibling-thread reads and waits, a Browser wait, a Work or Code turn's event budget ([Agent task display and tool-call records](#agent-task-display-and-tool-call-records); maintainer decision, 2026-11-25), a coordinator's own actions keeping Plan's gate (maintainer decision, 2026-11-25), and the native harness's 32 waiting approvals and 32 waiting questions ([Harness sessions, goals and steering](#harness-sessions-goals-and-steering); maintainer decision, 2026-11-26).
- A helper's working-time limit is off by default under a Full access parent ([Child agent runs](#child-agent-runs); maintainer decision, 2026-11-25). A file routine's activity window is raised or cleared by the person.
- Removed (maintainer decision, 2026-11-21): the host-wide cap of 32 waiting MCP tool approvals and the 24-hour deadline on a queued thread message.

Status: Built. Since: 2026-11-16. Detail: [Architecture: Security and authority, Octant's own limits become settings](approvals.md#approval-policies).

## Sandbox and confinement

### Process confinement

Every launch Octant confines goes through one shared confinement port. A launch that needs confinement and finds no backend fails closed; it never falls back to running unconfined.

- Outside Strict, providers run in their own sandbox ([Providers run in their own sandbox](#providers-run-in-their-own-sandbox)), the Project terminal runs unconfined ([Project terminals](#project-terminals)), and Windows follows [Windows below Full access](#windows-below-full-access).
- macOS uses deny-default Seatbelt profiles; Linux uses Bubblewrap with all capabilities dropped, and Plan and Chat on Linux fail closed where the no-process-creation filter cannot load.
- On Linux, a turn's revoke of a still-running confined launch kills the first process of its PID namespace as well as Bubblewrap, waits until the namespace has ended, and fails the turn's cleanup if it has not within 30 s; a launch that already exited is not waited for ([Sandbox](provider-confinement.md#sandbox-and-confinement-matrix)).
- Path checks alone are never the boundary: confined reads verify the opened handle's identity.
- Escape probes fail closed as a release gate, on macOS, Linux and the packaged Work confinement gate.
- Strict is set apart from the level, inherited thread → Project → Settings. Under Strict, Claude's every native sandbox escape asks the person, Full access included, and bypasses reviewers and remembered answers.
- An fx launch below Full access on macOS may read only the system keychain file, never another keychain path (maintainer decision, 2026-10-31).
- Windows Strict is limited to [Windows Strict, phase 1](#windows-strict-phase-1).

Status: Built. Detail: [Architecture: Security and authority, Sandbox](provider-confinement.md#sandbox-and-confinement-matrix).

### Version reads and discovery

A version read launches confined, with no root, no home, no network and one throwaway scratch directory.

- Its environment drops provider credentials and config-home variables, and its process group is killed when the read settles.
- Credential-reading status probes use the shared builder with their real account files and no network; missing confinement refuses the probe, and an incomplete check reports unknown, never sign-out.

Status: Built. Detail: [Architecture: Security and authority, Sandbox](provider-confinement.md#sandbox-and-confinement-matrix).

### Provider runtime confinement matrix

Octant wraps a provider runtime launch only where the process carries exactly one thread's authority and Octant's sandbox applies. The matrix names the exceptions instead of promising a boundary Octant does not draw.

- Outside Strict, a Work or Code launch below Full access outside Plan (no kept sandbox, no chosen policy, not a readiness check) runs with no Octant sandbox ([Providers run in their own sandbox](#providers-run-in-their-own-sandbox)).
- Otherwise runtimes are wrapped: in Chat, in Plan, under Strict, for a kept sandbox or chosen policy, and for readiness checks. Claude Code outside Plan runs in its own sandbox.
- At Full access Octant wraps no provider runtime unless the thread keeps its sandbox. Plan's read-only enforcement is the same at every level.
- A new module may not launch a provider process without the shared builder unless the matrix names it.
- Runtimes get no reusable cloud credential the person did not configure for that account.

Status: Built. Detail: [Architecture: Security and authority, Sandbox](provider-confinement.md#sandbox-and-confinement-matrix).

### Providers run in their own sandbox

Below Full access, outside Strict, a provider runs as on its own: in its own sandbox where it has one, with its own approvals holding the level. Octant's sandbox applies under Strict, in Chat and Plan, where a thread keeps it or chooses a sandbox policy, and for readiness checks (maintainer decisions, 2026-11-15 and 2026-11-21).

- One rule decides it for every driver (`providerHoldsLevelWithoutSandbox`); Octant's approval gate answers what the provider asks.
- Where Octant configures a native sandbox, writable roots are the Project's folders and Octant's protected paths become deny rules where supported. Accepted trade-off: it may allow reads outside the Project, as the provider does on its own.
- A request to run one command outside the provider's sandbox reaches the person (the reviewer at Auto) for that one command; nothing is remembered.
- Strict resolves thread → Project → Settings → off at each launch. A hub-introduced device or an agent grant may turn it on, never off. Under Strict the provider runs inside Octant's profile with no native escalation, and other sign-ins, `~/.ssh` and cloud keys stay unreadable.
- Under Strict, Claude Code's own sandbox is configured instead, since macOS refuses nested Seatbelt, and its every escape asks (maintainer decision, 2026-11-16). Accept edits on Codex is `on-request`, as in its CLI (maintainer decision, 2026-11-21).
- ACP agents keep Octant's sandbox outside Strict when their shell never asks, when an added agent is untrusted, and when setup is off and the profile holds setup back ([Key providers run as themselves](#key-providers-run-as-themselves)).
- Unchanged: server-side approval authority and journaling, read-only Plan, no shell in Chat, signing a provider in as its chosen account, and marking outside content.

Not built yet:

- Octant configuring the native sandbox of Gemini CLI, Qwen Code, GitHub Copilot, Cursor and Grok Build: their checked releases cannot hide other providers' sign-ins; Copilot and Cursor wait for checks of their ACP releases, Grok Build for a check of why it launches with `GROK_SANDBOX=off`.

Status: Partly built. Since: 2026-11-15. Detail: [Architecture: Security and authority, Providers run in their own sandbox](provider-confinement.md#sandbox-and-confinement-matrix); [Provider runtimes](provider-runtimes.md#opencode-and-pi-without-octants-sandbox).

### Work shell at the shared access level

A Work thread launches exactly as a Code thread at the same level would, shell included. A driver that cannot reports it and keeps the shell withheld.

- It never runs commands under a weaker guard than the level names: asks at Ask first, a reviewer at Auto, none at Full access.
- An ACP agent whose shell cannot be asked per command reports unsupported at Ask first and Auto.

Status: Built. Detail: [Architecture: Modes, Work shell and Git](thread-lifecycle.md#work-code-and-chat-authority) and [Security and authority, Sandbox](provider-confinement.md#sandbox-and-confinement-matrix).

### Provider capability matrix

Claude Code, Codex, OpenCode and Mistral Vibe are first-class key providers, each promised full native capability. The other ACP agents are key providers for their own setup only (maintainer decision, 2026-11-14). Every other provider has a documented degraded form or reports the capability unsupported and fails closed.

- Nothing makes providers match; the conformance harness checks that each reports its own capabilities honestly.
- A capability only some providers have reaches the others through the published seams; no seam is widened for one vendor.

Not built yet:

- Mistral Vibe's compaction, review and question messages over ACP: allowed, but each needs its own signed-in runtime evidence first.

Status: Partly built. Detail: [Architecture: Security and authority, Provider capability matrix ("degraded on")](provider-capabilities.md#provider-capability-matrix).

### App-server runtime confinement

Under Strict, and in Plan and Chat, a key provider's app-server runtime runs inside Octant's sandbox at every level below Full access. Outside Strict a Codex Work or Code thread runs Codex's own sandbox ([Providers run in their own sandbox](#providers-run-in-their-own-sandbox)).

- Inside Octant's sandbox each turn tells the runtime its sandbox is external, so approving a command never lifts a sandbox; Auto runs as Codex's own Auto with its reviewer (maintainer decision, 2026-11-14). Under Strict a command that must leave the wall fails.
- A command cannot read the home folder outside the root and the account home, or write the account home's configuration.
- Under Strict the launch carries no cloud profile, shared-config location or IAM key. At Full access its commands reach the whole disk.

Status: Built. Detail: [Architecture: Security and authority, Sandbox](provider-confinement.md#sandbox-and-confinement-matrix); [Provider runtimes: Codex](provider-runtimes.md#codex).

### Provider telemetry and self-update are the person's switches

Whether a provider sends its own telemetry and whether it updates itself are two person-level switches in Settings › Providers & Models, not hard lines (maintainer decision, 2026-11-21).

- Both are off by default, an older store included. Off means Octant sets the provider's guard wherever it has a documented switch a launch can set, not that telemetry is off for every provider (maintainer decision, 2026-11-25). Every provider's model requests carry the conversation.
- Strict keeps every telemetry and self-update guard, and so does a thread that keeps its sandbox or chose a sandbox policy. The version read always keeps them, and a host's own opt-out holds either way.
- Each switch applies from the next launch, provider terminals included; Octant's own **Update CLI** flow is unaffected.

Not built yet:

- A telemetry off-switch for Gemini CLI: it has settings only, no per-launch switch exists, and Octant does not write the person's provider configuration.
- Overrides for the interactive `codex` in a provider terminal: not wired.

Status: Partly built. Since: 2026-11-21. Detail: [Architecture: Security and authority](approvals.md#approval-policies), [Settings: Provider channels](settings.md#provider-channels) and [Provider runtimes: Provider channel switches](provider-runtimes.md#provider-channel-switches).

### Provider runtime telemetry guards

Each non-essential channel of a key provider's runtime is kept off by its own switch on every launch, version read included, not by one blanket switch.

- Strict guards every channel; outside Strict, telemetry and self-update follow [the person's two provider switches](#provider-telemetry-and-self-update-are-the-persons-switches).
- Auto-memory is a per-account setting, on by default (maintainer decision, 2026-11-14); Plan, Chat and the version read keep the provider's memory off. Built-in agents follow the person's own subagents.
- A host's own exported opt-out holds on every launch.
- Octant never reads, stores or injects the runtime's subscription tokens.

Status: Built. Since: 2026-10-20. Detail: [Architecture: Security and authority, Sandbox](provider-confinement.md#sandbox-and-confinement-matrix).

### Hosted artifact publishing

Publishing a Work or Code file to the provider's hosted service is a person-authorized external publish and an opt-in telemetry exception, off by default.

- The account enables the choice; each thread then chooses hosted artifacts over Canvas, and Canvas stays the default (maintainer decision, 2026-11-12). Only such a thread's session outside Plan lifts the tool and usage telemetry guards.
- Every publish asks below Full access, and no answer is reused. The file must be inside the bound Project and outside the login keychain folder.
- Plan never offers the tool, Chat never publishes, and agent-run child sessions are never offered it. Server policy admits a person-paired device and refuses hub-introduced ones.

Not built yet:

- Hosted artifact controls on the phone: the server and paired browsers support both the account switch and the thread choice for the host's own person, while the phone app does not yet.

Status: Partly built. Since: 2026-10-27. Detail: [Architecture: Security and authority, Hosted artifact publishing](provider-confinement.md#sandbox-and-confinement-matrix).

### Plan launch writes and sign-in

A confined Plan launch of one key provider's runtime writes only what its own session needs, so it cannot plant what a later unsandboxed session would load.

- Settings, hooks, MCP config, skills, plugins, agents, commands and memory stay read-only; a file-kept subscription login may be refreshed (2026-10-14).
- Subscription sign-in uses the unmodified CLI and a minimal grant that the profile refuses to every other process.
- A Code Plan turn may run a closed list of read-only commands; a Linux host that cannot nest their capsule offers Plan no Bash tool ([Plan and Chat tool parity](#plan-and-chat-tool-parity)).
- A live check is owed: no real turn has yet run under the narrower session grant.

Status: Built. Detail: [Architecture: Security and authority, Sandbox](provider-confinement.md#sandbox-and-confinement-matrix).

### Subscription sign-in inside the provider's terms

Octant would not mint, store or inject a provider setup or OAuth token; subscription sign-in would stay wholly in the provider's own flow, launched from a provider-owned config directory.

- The rule is proposed, not accepted: it needs the provider's commercial terms or an explicit exception. Until then the architecture describes the build as it ships.

Status: Designed, not built. Detail: [Architecture: Security and authority, Proposed, not accepted](provider-registry.md#proposed-claude-sign-in).

### Confined Git

Confined Git reads no configuration from the person's home and sees only the repository metadata it needs.

- In a linked worktree it reads only the metadata its own worktree names, after the reciprocal record verifies; write on it is requested only by a non-Plan mutation launch.

Status: Built. Detail: [Architecture: Security and authority, Sandbox](provider-confinement.md#sandbox-and-confinement-matrix).

### Host reads of a bound root

Every read, listing and search the host makes in a Code checkout or Work folder, and every Work write, runs one confinement sequence that survives an ancestor being swapped for a link.

- The open lands on the canonical path with the handle's identity verified; platforms that cannot verify it refuse.
- Mirror, export, Canvas and harness writes are held inside their root the same way; a root that no longer resolves to its stored real path is refused before anything is written.

Status: Built. Detail: [Architecture: Security and authority, Host reads of a bound root](code-worktrees.md#host-reads-of-a-bound-root).

### ACP client capabilities

Octant executes ACP client file and terminal effects inside the Code confinement, with bounded reads, writes, lifetimes and output.

- Posture is re-checked for every write and terminal creation; the effects are refused in Plan and journaled as app-managed tool events, with no path outside the bound checkout.

Status: Built. Detail: [Architecture: Security and authority, ACP client capabilities](provider-capabilities.md#acp-client-capabilities).

### ACP agents keep their credential-file block at Full access

At Full access an ACP agent launches outside Octant's sandbox with no OS-level denials of host credential files or extension folders, as the provider's own app does. Octant's own file tools refuse only provider sign-ins there, and secrets are redacted from what Octant records.

- Credentials reach providers only through the credential broker. Where Octant's sandbox wraps an ACP agent ([Provider runtime confinement matrix](#provider-runtime-confinement-matrix)), it also denies credential files and unapproved extension folders.

Status: Built. Since: 2026-10-31. Detail: [Architecture: Security and authority, Approvals](approvals.md#approval-policies).

### Windows confinement for confined launches

A confined Windows launch runs in a fresh AppContainer with ACL grants and a kill-on-close job, applied by a fixed native launcher (maintainer decision, 2026-11-15). It confines only Codex catalog reads under Strict; every other confined Windows launch is refused until it has run a real provider on a person's Windows machine.

- The container is deny-by-default, and the secret guard holds as an OS rule: a grant at, inside or above a protected location, or one the guard cannot spell, is refused.
- A policy the container cannot express is refused as incompatible, not dropped. Full access is the job object alone.
- A Windows Strict Codex thread does not run in it: Codex's own elevated sandbox confines that thread's commands (2026-11-22). Strict off runs unconfined, with the tree stop in place of a container.

Not built yet:

- Every other Windows Strict launch: refused by name until its runtime is verified.
- Standard-user Windows 11 desktop verification (Gate 5), ACL propagation cost on a large checkout, terminals and other providers: not yet verified.

Status: Partly built. Since: 2026-11-15. Detail: [Architecture: Current Release Boundary](windows-confinement.md#windows-confinement-design).

### Windows Strict, phase 1

Native Windows accepts the one shared Strict control for Work and Code at Full access on a verified Codex runtime (maintainer decision, 2026-11-21). Codex's own elevated Windows sandbox confines the commands Codex runs, with the thread's folders as its only writable roots and every protected store denied; the Codex process itself runs outside any Octant wall (maintainer decision, 2026-11-22).

- Phase 1 adds no Windows-only label, switch or preference; the legacy Full-access-only sandbox preference is never read as or migrated into Strict.
- Every other Windows Strict case refuses by name until its runtime is verified: Chat, Plan, every level below Full access, every other provider, proxy-only or blocked-network policies, and Octant's own file, terminal and command operations.
- Rationale: an Octant wall around the Codex process forced shared `CODEX_HOME` writes, so a confined command could change other threads' history.
- The elevated backend's one-time setup asks an administrator, as Codex's own setup, never requested by Octant; without it Windows Strict refuses Codex by name. Nothing retries unconfined.
- Limit: a Strict thread cannot stage or commit, because a writable `.git` would let a confined command plant hooks.
- A live check is owed: Gate 5, a real Codex turn under Windows Strict on a standard Windows 11 account after Codex's elevated setup, and the refusal when that setup is missing.

Status: Built. Since: 2026-11-21. Detail: [Architecture: Windows Strict, phase 1](windows-confinement.md#windows-strict-phase-1).

## Terminals, browsers and side surfaces

### Project terminals

A Project terminal is the person's shell, not an agent's. No provider, tool call, agent run or thread can address it, read its output or type into it.

- Only a person, at a local window whose workspace holds the Project or at a paired device that reaches it, may start, attach to, type into, resize or stop it (maintainer decision, 2026-11-12).
- A plain shell opened in a local Project from one of the person's windows or devices can be picked up from another (maintainer decisions, 2026-11-30). The Project's running shells appear in its terminal tool on each window and device that can open the Project, each labelled with where it was opened: this window, another window, or the device's name. Only a local window, or a device that acts as the person ([Paired devices act as the person](#paired-devices-act-as-the-person)), is told of them or may pick one up. A saved action's run, a provider program's terminal and a login on a server stay with whoever opened them.
- A shell ends when the person stops it, when the device that opened it is revoked, when its Project is archived, relinked or removed, or when the host stops. A device going quiet does not end it, so a command started from the phone keeps running after the phone locks (maintainer decision, 2026-11-30).
- Closing the phone's terminal sheet or the paired browser's terminal panel stops no shell, one it opened included; Stop terminal does, and the shell stays in the list to pick up (maintainer decision, 2026-12-01). A window's Quick tools panel still stops a shell it started when the panel closes.
- A shell shown on several windows or devices is the size of the one that typed last; one that only watches does not resize it (maintainer decision, 2026-11-30). A terminal's own answers to a program are not typing, and the shell gets only the answer of whoever typed last.
- A saved action's run, a provider program's terminal and a login on a server that a device opened still end after a minute with no command from that device, because no other window or device can reach them.
- Outside Strict it runs unconfined; under Strict it runs through a thread terminal's confinement ([Octant adds no restrictions of its own unless Strict is on](#octant-adds-no-restrictions-of-its-own-unless-strict-is-on)). It carries no credential references, and a Plan checkout stays read-only.
- Its lifecycle is journaled, its output never is. A Work window shows a local Work Project's terminal, in the dock's Terminal tool and Zen's This Project, whatever its Developer tools switch says (maintainer decision, 2026-12-07); a server Work Project's shell needs the switch only under Strict, Work's default in Settings (maintainer decision, 2026-12-08). Chat has none.

Not built yet:

- Saved actions and a server Project's shell from a paired device: the host answers them, and no phone or paired-browser screen offers them yet.
- Worktree setup from a paired device: it stays at a window.

Status: Partly built. Detail: [Architecture: Security and authority, Project terminals](workspace.md#project-and-provider-terminals); [Server Projects](server-projects.md#threads).

### Provider terminals

A person can run a thread's provider's own command-line program, in its own interface, in a terminal tab of that thread (maintainer decision, 2026-11-21). Its keystrokes reach the provider directly, past Octant's approvals, so the thread claims nothing that happens in it.

- The host resolves the program, account folder and environment by the provider's own launch rules; telemetry and self-update guards follow [the person's two provider switches](#provider-telemetry-and-self-update-are-the-persons-switches).
- It runs as the thread's turns do (maintainer decision, 2026-11-21): outside Strict and Plan with no wall, on the provider's own approvals; under Strict or a kept sandbox, under a Code terminal's confinement at the thread's level. Windows refuses one that would start confined.
- Plan, a server Project and a provider with no such program are refused. Only the person opens or types into one; the host refuses every agent and other remote principal.
- Its output stays out of the thread's transcript and usage, and it carries no secret.

Not built yet:

- The other ACP agents, an added ACP agent and the other providers with a program: the repository does not yet record their CLI's interactive mode.

Status: Partly built. Since: 2026-11-21. Detail: [Workspace: provider terminal](workspace.md); [Architecture: Security and authority](workspace.md#project-and-provider-terminals).

### Terminal output paths

A Code thread terminal's output reaches a window by two paths, so latency and durability do not share one setting.

- The record path is journaled and stays authoritative for reload and export. The live path is never journaled, redacts as the record does, and ends when the window's capability is revoked.
- A minimised Terminal card only reads; it never attaches, starts, writes or resizes.
- A window that reattaches (reload, another window, a shell picked up again) is replayed up to its scrollback setting in lines, not a 64 KiB tail; an older window still gets the tail, and the host's 8 MiB transcript bound is unchanged (maintainer decision, 2026-12-07). A Project terminal's attach and read do the same.

Status: Built. Detail: [Architecture: Security and authority, Terminal output paths](workspace.md#terminal-output-and-shell-configuration).

### A terminal a person can live in

The terminal in Code and Work does what a person's own terminal app does, and adds no ask, refusal or cap that one does not have unless it protects a named hard line (maintainer decisions, 2026-12-07).

- Each terminal keeps 10,000 lines of output by default, a setting this client keeps from 1,000 to 100,000.
- Find (`Mod+F`, `Mod+Shift+F` on Windows and Linux) searches the output and scrollback; it is Octant's own.
- An action may have its own default on Windows and Linux, where Control with a letter is a shell key. In a focused terminal a terminal command takes its chord over a global action, which runs everywhere else.
- A terminal's tab names the program running in place of its shell (on Windows, the shell's newest child), and Stop, Close and Restart ask first while one runs, naming it; a per-client setting, on by default, turns the question off. The name goes only where the terminal's output goes and is never journaled.
- A program that asks gets modified keys such as Shift+Enter as `CSI … u` (the protocol's first level, through the engine's parser hooks), and a plain shell the legacy bytes. Queries in output written again on attach or reload go unanswered, and of a window's views of one shell only the last focused answers. Emoji take their two cells, ligatures draw under the GPU renderer from a fixed set without asking for local font access, and `Symbols Nerd Font Mono` ships with its licences.
- A URL or file path in the output opens on a plain click (Shift+click selects; `Mod`+click while a program reads the mouse): a URL as a reply's link does, a path at its line in a Code thread's Files tab, else in the person's editor where the window can launch one, else in Work's file preview of the Project's folder. Outside Strict a path opens wherever it lies on the host, for the host's own person; under Strict the host keeps it inside the terminal's bound folders, links followed, counting the folder the host itself started the shell in (a Work task's worktree included). A file link opens in an editor, never a terminal app, since one would run an executable. An OSC 8 link opens only an http, https or `file:` target on this host, with no confirmation (maintainer decisions, 2026-12-07 and 2026-12-08).
- A Code Terminal tab splits right or down, each split its own shell, with no limit. Split, New terminal and Close take the Apple chords of the terminal Octant follows and hold Shift on Windows and Linux; `Mod+J` shows or hides the terminal everywhere, and hides rather than stops a shell; a focused terminal claims it, so on Windows and Linux a program that binds Control+J (nano, fzf, vim, less) loses it unless the person rebinds the toggle. Keeping the chord in a focused terminal follows the maintainer's standing parity instruction: the terminal Octant follows keeps it there too. A held chord acts once.
- A Work window's Terminal tool opens the local Work Project's terminal with Developer tools off. It reattaches its shell across a reload, starts none for a tab restored with the layout until the person asks, asks before a close stops a busy shell, and ends the shell when its thread is archived, marked Done or deleted. A server Work Project's shell starts with Developer tools off outside Strict; under Strict the host still refuses it until the switch is on, and turning Strict on retires it.

Status: Built. Since: 2026-12-07. Detail: [Workspace: Terminal actions](workspace.md#terminal-actions), [Keybinding conflicts](workspace.md#keybinding-conflicts) and [Terminal output](workspace.md#terminal-output-and-shell-configuration).

### Project browsing contexts and profiles

A Project browser is the person's browser, never an agent's. A page is Private unless the person puts it in a profile.

- A Project context is isolated and ephemeral; no thread surface can attach and no thread approval carries into it.
- Only the person, at a local window or a paired device, may open, read or close it (maintainer decision, 2026-11-12).
- An agent acts on an origin in a profile page only after a site approval naming the profile. Browser extensions install only at a local window, start disabled and never load into a Private page.
- Octant never opens another browser's profile in place.

Not built yet:

- A profile page from a paired device: profile pages open only at a window.

Status: Partly built. Detail: [Architecture: Security and authority, Project browsing contexts](browser-profiles.md#project-browsing-contexts-pages-and-profiles); [Browser profiles](browser-profiles.md).

### Side Chat reads

A Side Chat may read its source thread's transcript, state and files but never inherits the source's Work or Code execution authority.

- It gains only list, search and read file tools, re-checked per call; results are recorded as external content, and it has no write, shell, Git, network or `#thread` tool.
- A source snapshot carries its connector destination permissions into Side Chat and later provider handoffs. An unchanged snapshot already held by the session can stay there.

Status: Built. Detail: [Architecture: Security and authority, Side Chat reads](thread-messaging.md#side-chat-reads).

### Subagent authority

Child runs receive equal-or-narrower authority than the parent, clamped server-side.

- `octant_agents` `delegate` may start one helper at any guardrail level up to its parent's: Plan, Ask first, Accept edits, Auto or Full access. A higher one is refused before anything starts, a Plan helper gets no shell, Git or network, and under an Auto parent the helper keeps the parent's reviewer: Auto there is the parent's own grant and follows it down, and Accept edits starts wherever the parent is at Auto, neither recording a reviewer. Only Auto under Full access records one, the person's Auto reviewer, Shield on a helper's session, ranking it at Auto at every later check; it, and a Retry, Resume or follow-up of it, is refused with `reviewer-unavailable` where that reviewer cannot review the helper on its own runtime. A sandboxed Full access parent gives its helpers Accept edits at most, Strict holds a Work parent's helpers at Ask first, and a remote helper takes no level (maintainer decisions, 2026-12-07 and 2026-12-08). Owner: [Agent runs](agent-runs.md#child-run-authority).
- Code children require a verified isolated worktree receipt. A transport that cannot carry app-managed tools fails the start rather than dropping the tool.
- A child inherits its parent's Octant tools by default, each rebuilt for its own run, workspace and level and checked on every call against the parent's live grant. It never gets a tool its parent was not offered or its parent's window or identity, keeps every approval the lead would need, gets none that asks where nobody can answer, and stops what it started when its run ends or loses its grant. Tools that act for the thread itself are not inherited (maintainer decision, 2026-11-17). Detail: [Agent tools: Child runs](agent-tools.md#child-runs).
- Under Strict a source turn sends at most three thread messages, a count Settings › Limits changes; outside Strict there is no limit ([Octant's own limits become settings](#octants-own-limits-become-settings)).
- Key providers' native subagents are journaled and use the parent's approval path; a provider whose children would bypass it gets them only at Full access (maintainer decision, 2026-11-14).
- Outside Strict a helper runs at the lower of the running turn's and the thread's level, and the person's answer is kept as the parent's setting says; a reviewer's allow holds for one call (maintainer decision, 2026-11-25). Under Strict a helper keeps every Strict protection.

Status: Built. Detail: [Architecture: Security and authority, Subagents](agent-runs.md#child-run-authority).

### Canvas design images

A design frame never loads anything itself. The server resolves the images a design declares on every read.

- Resolution runs through the authorized Canvas read; Chat reaches only images generated in its own Project or thread.
- Only sniffed raster images within budgets are returned and inlined; the journal holds references only.

Status: Built. Detail: [Architecture: Security and authority, Canvas design images](canvas.md#canvas-design-image-authority); [Canvas: Image block](canvas.md#image-block).

### Product feedback notes

A local person can point at an exposed Code or Work Browser element, inspect a bounded static crop and DOM and style context, and save a comment on that immutable capture.

- The host resolves the element under the original authority; the renderer cannot supply element data or create a Browser grant.
- Only an explicit person message consumes the selected notes, once; saving notes never sends, queues, steers or approves work.
- Captured page material is outside content and taints the task.
- A live check is owed: native Electron runtime acceptance of capture, preview and note delivery.

Status: Built. Detail: [Browser: Pointed-at product feedback](browser-agent-tool.md#pointed-at-product-feedback).

### Project actions

Work and Code Projects save named one-line commands that only the person saves and launches.

- Suggestions are read-only until confirmed. Binding, checkout, policy and command are rechecked before launch, and Plan refuses.
- Each action gets a fresh tracked process; its journaled identity precedes launch, and unknown replies or a restart never repeat side effects.
- A server Project's review says there is no OS confinement. Work's Developer tools choice is off by default and changes no task or credential authority.

Status: Built. Detail: [Architecture: Security and authority, Project actions](code-worktrees.md#project-actions-hooks-and-worktree-setup); [Server Projects](server-projects.md#threads).

### Project hooks

- A local Work or Code Project window edits its hooks. Paired devices can see
  recorded results with the thread's read authority.
- Network-off checks use a confined shell in the thread's workspace. A turn
  with recorded changes can run checks or send an after-turn prompt. Fix
  follow-ups use host-started turn admission and stop after two rounds.
- Code checks can block Octant's own commit operation. Plan and server
  Projects run no hooks.

Status: Built. Detail: [Architecture: Security and authority](approvals.md#approval-policies)
and [Workspace: Project hooks](workspace.md#project-hooks).

### Worktree setup

A Code Project can prepare each new managed worktree with one reviewed saved action.

- The first task waits for setup or the person's explicit Skip; failure needs an explicit Retry or Skip, and Plan refuses it.
- Setup runs with admitted task access and the confined process lifecycle, with no parent environment or secret copying; a restart never replays it.

Status: Built. Detail: [Architecture: Security and authority, Worktree setup](code-worktrees.md#project-actions-hooks-and-worktree-setup); [Thread view](thread-view.md#draft-continuity-and-composer-notices).

## Remote access and pairing

### Remote clients

Pairing issues a revocable device key; the private listener serves HTTPS on every private LAN and Tailscale address the host has, one of them the person's primary, with a host-owned identity. What each device may do is set in [Paired devices act as the person](#paired-devices-act-as-the-person).

- A remote principal never exceeds host, mode, provider, Project or thread authority. Remote requests are classified fail-closed; none mints a local receipt, and an unknown action is refused.
- Every remote change is journaled under the device's own id, a restricted device's included (maintainer decision, 2026-11-13). What the host starts or settles by itself is the system's.
- A device-code or cloud sign-in begins only at the host's terminal and is the local person's.
- What an approval can be answered with (`answers`) is sent only to a reader that asks for it with `reads=approval-answers`, never to an agent's grant, because an older client refuses an ask with a field it does not know (2026-12-07; [Host protocol](host-protocol.md#request-and-response-decoding)).
- **Pause remote access** refuses every device and outside agent until resumed, keeping records, keys and grants; a local window or `octant auth resume` turns it on or off, a Full device only on (maintainer decision, 2026-11-22). **Sign out all other devices** keeps only the asking device (maintainer decision, 2026-11-22).
- A party the host already trusts approves every new device (maintainer decision, 2026-11-12).
- The listener binds every private address the host has, rereading them every 30 seconds, on one person-selected port and primary address after the person confirms it (maintainer decision, 2026-12-07); every state-changing request carries a device-key proof, a session answers only on the origin it was made on, and nothing authority-bearing queues offline.
- The hub's public entrance is a separate listener with its own closed route table and never relaxes the listener's rule; Pause remote access closes it too (maintainer decision, 2026-11-26; built; [Hub public entrance](#hub-public-entrance)).
- An agent's debug session (`octant_debug`) runs unasked at Full access, with one approval per session below it, and is refused in Plan (maintainer decisions, 2026-11-12 and 2026-11-13); a Full device drives one as a window does, other devices are refused.

Not built yet:

- Administering the listener from a device: the private listener forwards none of its routes.

Status: Partly built. Detail: [Architecture: Security and authority, Remote clients](remote-client-authority.md#remote-client-authority-and-pairing).

### Remote reach into thread surfaces

Each thread surface names one action that reads it and a separate action that acts on it; a companion derives its reach from the host's catalog.

- A Full device raises a thread to Full access or starts one there, and answers every approval of a thread it can open, with no owner-device requirement; the first answer settles it (maintainer decision, 2026-11-12). Approve and steer answers only its own turn's prompt; Read only answers none.
- An owner device known only through the hub's roster is not the person: no per-action unlock (maintainer decision, 2026-11-13), its answers ride the five-minute unlock session, and a thread's level rises only through owner posture recovery. See [Hub failover and owner devices](#hub-failover-and-owner-devices).
- A device that is not the person may click, hover, scroll, press keys in and list the tabs of the host's agent browser, and nothing more. Navigation guards and site approvals apply to every device.
- A paired browser opens a Code thread's Files beside the thread: the folder's tree, its files, and the files its replies cite. A device the host's own person paired at Full edits and saves checkout files, journaled as that device; every other session reads, and its save is refused before the route (maintainer request, 2026-11-30).
- The phone opens a Code thread's Simulator (live screen, tap, swipe, typed text, Home; input under the thread's access) and opens the files a Code reply cites through its native preview (maintainer request, 2026-11-30).
- A paired browser opens a Code thread's Review beside the thread, at the turn a changed-files card names. For a device its person paired at Full or at Approve and steer it also opens the thread's Simulator (live view and input under the thread's access, `simulator.operate`), and for a device paired at Full its Browser (the page live, taken over and handed back), in Code and Work threads. The listener's total-bytes cap no longer cuts the host's streamed answers (maintainer request, 2026-11-30).
- A device its person paired at Full or at Approve and steer confirms on its own screen the actions it asks for where a window confirms natively: staging, unstaging and reversing hunks in Review, and Simulator actions such as Allow input. The host runs the same challenge and mints a one-use approval bound to that device and that exact effect (`code.approve-own-action`); in a Full-access thread nothing asks. Read only, a device only the hub introduced and an agent grant confirm nothing, and raising a thread to Full access keeps its own path (maintainer request, 2026-11-30).

Not built yet:

- Terminal, Canvas and file preview as views that replace the conversation on the phone. The phone already offers a Project terminal sheet and native file preview. Its conversation switcher offers Browser and, in Code, Simulator.

Status: Partly built. Detail: [Architecture: Security and authority, Remote clients](remote-client-authority.md#remote-client-authority-and-pairing).

### Host identity on every connection

Every client verifies a signed host hello, answering its own fresh nonce, before it pairs or signs in, and refuses a host whose identity changed.

- The proven fingerprint recorded at pairing must match on every later hello. A host built before these checks is refused as incompatible; no refusal deletes the device key.
- First contact is trust on first use over TLS; only certificate pinning closes a relay that passes the live hello through.
- A failed connection names the step that stopped it (address, reach, relay, certificate, identity or session) with fixed next steps and a copyable, redacted connection report on desktop, the paired browser and the phone.

Status: Built. Detail: [Architecture: Security and authority, Host identity on every connection](remote-client-authority.md#remote-client-authority-and-pairing).

### Listener certificate and client pinning

The listener serves a pasted certificate or a self-made one, which a client pins by its public-key hash and accepts no other way.

- The self-made certificate has its own owner-only key, never the host identity key, and never in a response, log or journal.
- Settings › Remote access defaults to the self-made certificate (or to a pasted one when moving a listener that serves one) and offers the other as a choice, so a build without the full `octant` command can turn on a listener the phone app pairs with (maintainer decision, 2026-11-27).
- A client sends nothing unless every resolved address and the connected peer are private.
- Rotation is signed with the old key and staged by trusted hellos; a missed window needs re-pairing, never an unknown-pin fallback.
- Every served address shares the key and pin: each self-made certificate names its own address alone, so no address reveals the others before sign-in, and a pasted one serves only those it names. A client tries the next direct route after a pin mismatch, never the relay (maintainer decision, 2026-12-07).

Not built yet:

- Roster trust migration: activation refuses an enabled hub or joined spoke instead.

Status: Partly built. Detail: [Architecture: Security and authority, Listener certificate](remote-client-authority.md#remote-client-authority-and-pairing).

### App pairing code and one-step pairing

A self-made listener pairs apps through a single-use, five-minute pairing code that carries the listener origin and pin; a browser pairs only with a pasted certificate.

- A reader refuses a newer, damaged or non-private code before sending anything. Approval at the host needs a typed yes after comparing label, fingerprint and comparison code.
- A Full device manages devices and pairing requests over `/api/remote/`, journaled as it, and never approves its own key; a device it approves is the person's. Hub-introduced devices and agent grants do none of this (maintainer decision, 2026-11-12).

Not built yet:

- Key rotation for one-step pairing: planned.

Status: Partly built. Detail: [Architecture: Security and authority, Adding a computer in one step](approvals.md#approval-policies).

### How long a paired device stays paired

The person chooses how long a pairing lasts: 7 days, 30 days (the default), 90 days, 1 year or Never expires (maintainer decision, 2026-11-13).

- A window or a Full device changes it, journaled; other devices are refused.
- The deadline is pairing time plus length, and use never moves it. An expired device must pair again; an expired or revoked pairing never revives. Revoke is the only end under Never expires.

Status: Built. Since: 2026-11-13. Detail: [Architecture: Security and authority, How long a pairing lasts](remote-client-authority.md#remote-client-authority-and-pairing).

### Pairing abuse limits

Pairing is rate-limited per source and per host, and cleans up after itself.

- A rate-limited paired browser waits and keeps its device key; it is never shown a failed pairing.
- An approved device that never signs in is revoked as `pairing-abandoned`; one that has signed in is never removed this way.

Status: Built. Detail: [Architecture: Security and authority, Pairing budgets](remote-client-authority.md#remote-client-authority-and-pairing).

### Hosts never trust each other

Multi-host views merge read models in the client without transferring authority, and federation shares no credentials beyond the [Shared sign-ins](hub-and-spokes.md#shared-sign-ins) API-key copy; subscription sign-ins refuse copying.

- Conflicting facts stay with their owning host. A create or mutation names one destination and is refused when it is not routable; nothing queues offline.
- An unreachable host's items stay listed as stale and read-only.
- A hub acting on a spoke is a remote principal held to that host's grant, and never approves, reads credentials or loosens confinement there.

Status: Built. Detail: [Architecture: Security and authority, Hosts never trust each other](remote-client-authority.md#host-trust-and-platform-identity).

### Dev server proxy grants

A paired device may ask for a grant to open one dev server from its own computer, under a proxy session separate from its product session.

- The proxy session never reaches product routes and ends at host restart. The host rechecks grant, device, thread and owning process before every relayed request and closes the grant on any lost check.
- A Full device may forward one host loopback port to its own computer as raw TCP for an hour, journaled (maintainer decision, 2026-11-20). A hub-introduced device under the Act item forwards only a running server's port of a thread in the Projects Act names (maintainer decision, 2026-11-21). An agent grant forwards none.
- A server Project's SSH port forward is a window's alone (transport decision, 2026-11-20).
- A Full device stops any server as a window does; a hub-introduced device stops only Octant's own (maintainer decision, 2026-11-12).

Not built yet:

- Forward port in a paired computer's thread view, which offers Open only: no UI yet.
- The paired screen for confirming and stopping a leftover server: the server admits it.

Status: Partly built. Detail: [Architecture: Security and authority, Proxy sessions and server grants](remote-server-access.md#local-servers-proxy-sessions-and-port-forwards) and [Server Projects: Person-operated port forwards](server-projects.md#person-operated-port-forwards).

### Agents on other machines reach Octant through an agent grant

An agent on another machine on the person's own network works as its own principal, held to an agent grant the person creates. It is never a paired device and never the person.

- A grant names Projects, modes, a highest level, tools, models, spend limits and expiry, inside a restricted device's clamps. It may reach Full access behind the one-time warning (maintainer decision, 2026-11-12); `start_work` gives Full access to the thread alone (maintainer decision, 2026-11-13). Its prompts stay outside content.
- A window, the loopback CLI or a Full device creates or widens a grant (maintainer decision, 2026-11-12). Other devices may view and revoke it, a Read only one included, but a Read only device cannot stop the running turns with it (maintainer decision, 2026-11-26).
- It never adds Projects or answers approvals; its threads and turns are marked as its own.
- Revocation voids its credentials and ends its sessions and requests at once.
- Reach stays on the person's network (maintainer decision, 2026-11-11): no public bots, nothing Octant operates.
- Hosted and vendor-client receipt of milestones is a live check still owed.
- The milestone feed also reports a stopped turn, a settled question or approval in every mode (a Code question, or an approval its turn left open, through a new `input-settled` operation event naming how it ended) and a pull request wake that started the thread, with a summary built from closed values only; one subscription may name several types and threads or none, with the read right checked per event (maintainer decisions, 2026-12-07, approved 2026-12-08). Detail: [Milestone subscriptions](agent-access.md#milestone-subscriptions).

Status: Built. Since: 2026-11-11. Detail: [Agent access from other machines](agent-access.md) and [Milestone subscriptions](agent-access.md#milestone-subscriptions).

### Local MCP clients use an agent grant

An MCP client on the host's own computer may use Octant as an MCP server under an agent grant, enrolled and scoped as a bridge grant is (maintainer decision, 2026-11-14).

- Loopback grants nothing extra: the same credential, grant and remote checks apply.
- The bridge never reads or sends the host's bridge secret.

Status: Built. Since: 2026-11-14. Detail: [Agent access: Ways to connect](agent-access.md#ways-to-connect).

### Paired devices act as the person

A device the host's own person paired at Full is that person: the server admits it wherever it admits a local window and journals its acts with the device as the actor (maintainer decisions, 2026-11-12, 2026-11-16 and 2026-11-22). Every other device session is held to the remote action catalogue. Other entries link here instead of restating this.

- The host decides from its own record, never the client. A device is the person when the host's person approved its pairing (at a window or from a Full device) and its level is Full or unrecorded, or when it is an owner device the host honors ([Hub failover and owner devices](#hub-failover-and-owner-devices); maintainer decision, 2026-11-30). A narrower level, any other hub-roster device, an agent grant and an unproved pairing are not. A client reads anything but the host's plain yes as restricted. One rule answers this for every part of the server, asked at each request.
- Each directly paired device has a level: **Full** (default), **Approve and steer** or **Read only** (maintainer decision, 2026-11-22). The host enforces it per request before any side effect, so a device never raises itself; a window or a Full device sets it, journaled.
- Stays with a local window, for every device (maintainer decision, 2026-11-19): a window's own shell, the desktop bridge and local receipts, secret stores, native pickers, Keychain cookie import, Finder and external-editor handoff, read-aloud on the host's speakers, desktop Browser pane mouse input, saving to a chosen path, and a server Project's SSH port forward. A site login permission left this list for the page a device holds (maintainer decision, 2026-12-01; [A paired device holds a Browser page](#a-paired-device-holds-a-browser-page)); linking or unlocking the store stays here.
- A decline reason from a device that may answer the ask, Approve and steer and a hub-introduced device within its Act item included, reaches the agent with the denial, because it travels with the answer and not through the queue, which never steers a device's message (maintainer decision, 2026-12-07; [Thread data: Drafts and accepted messages](thread-data.md#drafts-and-accepted-messages)).
- A restricted device, an agent grant and a caller with no session are refused every person-only route before anything is journaled or connected. Among these: Reply detail changes, a Linux server's Vitals, a thread from a session text handoff (maintainer decisions, 2026-11-12 and 2026-11-13), unlinking a pull request (maintainer decision, 2026-11-25), and answering the memory and routine decision routes.
- The full list of admitted surfaces and their paired screens lives in the owner. Each owning entry keeps its own UI follow-up.

Not built yet:

- Paired screens for the other surfaces the server admits: UI follow-ups.
- The listener's controls, the whole host's export, removing a provider with its key in one step, and a server's port list for previews: the 2026-11-12 decision reaches them, but the server still refuses every device.

Status: Partly built. Since: 2026-11-16. Detail: [Architecture: Security and authority, Paired devices act as the person](remote-client-authority.md#remote-client-authority-and-pairing).

### Paired devices in cloud jobs and server Projects

A Full device submits and manages provider cloud jobs and binds, changes and operates server Projects as a window does (maintainer request, 2026-11-18).

- Every other caller is refused before anything is journaled or connected. An agent grant never spends a cloud account.
- A device's act is journaled with a versioned device principal; a window's act keeps the older event version, so an older build still reads a journal no device changed.
- A device's cloud submission gets the same review, rechecks and spend ceilings; a key needing an unlock at the host is refused.

Status: Built. Since: 2026-11-18. Detail: [Architecture: Paired devices and cloud jobs](provider-runtimes.md#provider-cloud-jobs) and [Server Projects: Paired devices](server-projects.md#paired-devices).

### Access activity and change notices

The person sees who changed access to this computer, and is told in the app when a paired device or an agent raised it (maintainer decision, 2026-11-22).

- A window and a Full device read the activity list; others are refused.
- A notice appears when a device or agent grant raised a thread's level, or added or replaced a provider key, never for a window's own change. It carries no key.
- Undo and Revoke act as whoever pressed them, through the existing paths and their bars.
- In the app only: no push and no email.

Status: Built. Since: 2026-11-22. Detail: [Architecture: Security and authority, Remote clients](remote-client-authority.md#remote-client-authority-and-pairing) and [Settings: Remote access](settings.md).

## Credentials and sign-in

### Provider keys on a host without the desktop app

A provider API key is entered through the desktop renderer, the host-local `octant provider key` command, or a device the host's own person paired, a paired browser included (maintainer decision, 2026-11-12). It goes straight to the credential broker and is never journaled, logged or returned.

- The command never takes the key from an argument, flag or environment variable, and the server requires the bridge secret and a window capability.
- A locked or absent store fails with no fallback.
- The device routes refuse a hub-introduced device, an unproved pairing and an agent grant; the journal names the device. Removing a provider with its key is not offered to a device (maintainer decision, 2026-11-12).
- A browser without credential authority never supplies a key; it can create a profile without one.

Status: Built. Detail: [Architecture: Security and authority](credentials.md#provider-keys-and-the-credential-broker) and [Model endpoints: Claude API-key profiles on a headless host](model-endpoints.md#claude-api-key-profiles-on-a-headless-host).

### Host-driven provider sign-in and cloud signing

The host, not a provider child and not the renderer, owns provider sign-in flows, and tokens stay in the credential broker.

- A local principal or a device the host's own person paired acknowledges terms and starts a PKCE sign-in, journaled as the device; no other remote principal does (maintainer decision, 2026-11-12). A sign-in completed after a restart is attributed to the device that began it (maintainer decision, 2026-11-13).
- The journal never holds a token, code or verifier. Portal sessions, refresh tokens and role secret keys never leave the broker.

Not built yet:

- A paired device starting a device-code or single sign-on portal sign-in (maintainer decision, 2026-11-12): the host-local routes are not forwarded to paired devices yet ([Organization sign-in flows](#organization-sign-in-flows)).

Status: Partly built. Detail: [Architecture: Security and authority](provider-registry.md#provider-sign-in-and-account-usage).

### Connector sign-in finished from a paired device

A device the host's own person paired finishes a connector sign-in whose callback is this host's loopback, with no token, verifier or device code leaving the broker (maintainer request, 2026-11-18).

- The device sees only the issuer's verification address and user code, or relays its callback once for an attempt the same device and session began. This is the connector's own flow, not a provider endpoint's device code.
- Hub-introduced devices, agent grants and callers without a session are refused.
- A real paired phone against a hosted issuer is a maintainer live check still owed.

Status: Built. Since: 2026-11-18. Detail: [Architecture: Extensions and skills](extensions.md#extensions-and-skills-1).

### One-use credential cards

A person can enter a token, or pick a linked 1Password field reference, in a card above the composer for one fixed integration operation, without sending it to the model or saving a sign-in.

- The card is a Sign-in card in the stack of cards that ask above the Code thread's composer; once the host settles the request, one quiet line with its outcome stays at the end of the conversation (maintainer decision, 2026-12-03).

- The host supplies purpose, destination and action; an agent picks no URL or command, and gets back no response content or raw error.
- A request is consumed once; a token already sent cannot be recalled.
- The person approves every named command binding run. Plan refuses; Full access is unrestricted. Approval ids are one-use and never restored.

Not built yet:

- Answering a card or approving a saved-command run from a paired device (maintainer decision, 2026-11-12): today only the owning local window can.

Status: Partly built. Since: 2026-11-03. Detail: [Architecture: Security and authority](credentials.md#provider-keys-and-the-credential-broker) and [Thread view: Credential requests](thread-view.md#credential-requests).

### Thread secrets

An agent in a Code or Work thread can ask the person for a secret in a private card, kept as long as the person chooses (maintainer decisions, 2026-11-24).

- The standalone `octant_request_secret` tool (always listed, never deferred) opens the card directly for logins, tokens, PINs, pairing codes, or `sudo` passwords instead of asking in chat or handing live testing off, defaulting `delivery` to `environment` (`run-with-secret`, no disk file; explicit `file` remains for commands that require a path) and `kind` to `token` (maintainer decisions, 2026-12-04 and 2026-12-09).
- The card is a Sign-in card in the stack of cards that ask above the thread's composer; once answered, one line with its title and Saved securely or Declined stays at the end of the conversation until its turn ends (maintainer decision, 2026-12-03).
- A message sent now on the thread, by anyone who may answer an approval card there, closes a waiting card instead of an answer: the agent is told a message was sent, the card shows Closed, and the message is never read for a value (maintainer decision, 2026-12-07).
- A value is entered only in the card: an agent cannot pass one, and one pasted in chat is ignored. Chat is refused.
- Strict offers neither 24 hours nor Remember; `account-password` offers only this command, this turn (default), and 1 hour and stays off disk when `run-with-secret` is available; `handle` requests default to this turn (maintainer decision, 2026-12-09).
- Every `handle` binds to its consumer (`browser-type-secret`, `computer-type-secret`, or `webhook-signing-secret`), never reaching a command. Browser handles bind to the exact origin shown in host-owned card text (including iframe targets), and masked (`secret: true`) Browser fills admit only password or credential-autocomplete `<input>` fields on desktop and headless pages (maintainer decision, 2026-12-09).
- Below Full access and under Strict, new outside content ingested after a secret was granted blocks silent reuse (all secrets), `run-with-secret` loans, and non-origin-bound handle consumers (Computer use, webhooks) until confirmed on a new card; active secrets split across streamed `text-delta`/`reasoning-delta` chunks or hex-encoded are redacted at the driver boundary with unique ordered sequences (maintainer decision, 2026-12-09).
- Every confined launch is denied the secrets folder by a rule the person cannot remove. Nothing is usable before its journal record, which holds no value.
- A device that acts as the person (the phone app, a paired browser, or the desktop app viewing another computer) answers a card with a typed, pasted or remembered typed value. A linked store stays at the computer, so a 1Password value is copied in the device's own 1Password and pasted, and the agent is told to ask this way rather than run a password manager's command line, as guidance only (maintainer decision, 2026-12-01).
- Outside Strict, native Browser 1Password fill collapses item selection, top-frame form review, and grant+fill into one reviewed **Fill login** action (falling back to **Allow without filling** when no password form is visible yet); Strict keeps separate review, allow, form review, fill, and submit steps (maintainer decision, 2026-12-09).
- 1Password browse exposes OTP fields with `?attribute=otp` (fetching live codes rather than the `otpauth://` seed, refusing arbitrary query parameters) and every `?attribute=otp` answer (including remembered) forces fresh-each-use with no file on disk; interactive coordinator/worker turns and attended Code/Work children outside Plan may request thread secrets with child secrets strictly isolated to the child run id (maintainer request, 2026-12-09).

Not built yet:

- Listing and answering the card in the desktop app when viewing another computer's Code thread. The paired browser and phone have this path, but the desktop connection refuses the card request.

Status: Partly built. Since: 2026-11-24. Detail: [Architecture: Thread secrets](credentials.md#thread-secrets), [Thread view: Secret cards](thread-view.md#secret-cards) and [Settings: Secret stores](settings.md#secret-stores).

### Account usage reads

Plan limits that a provider reports only from an account endpoint are read with a credential already on the host for that instance (maintainer decision, 2026-11-25).

- The host reads the credential only for an enabled instance, sends it nowhere else, and never writes, copies or stores it.
- A missing allowance reads as unavailable, never 0% used.
- A hub reads a spoke's plan-limit readings only under the spoke's Usage hub grant item, off by default and checked on every read; a standby standing in may not read them (maintainer decision, 2026-11-26).
- Limits pools one service's accounts by window across this computer and directly paired computers, with a segment per account (maintainer decisions, 2026-11-26 and 2026-12-01). See [Settings: Usage](settings.md#usage) for filtering and stale readings.

Not built yet:

- Fresh readings from directly paired computers in the desktop Limits view. Its connection refuses the plan-limit read, so those accounts cannot contribute a fresh segment.
- The hub's merged view of its spokes' readings, and the history totals the Usage item covers: the spoke's read is built, the hub side is not.

Status: Partly built. Detail: [Architecture: Security and authority](provider-registry.md#provider-sign-in-and-account-usage) and [Settings: Models, providers, and skills](settings.md#models-providers-and-skills).

### Claude gateway accounts

A Claude account may sign in through a gateway: an address in the account's configuration and a token in the host credential store, kept as an API key is (maintainer decision, 2026-11-18).

- The token uses the API key's broker and routes ([Provider keys on a host without the desktop app](#provider-keys-on-a-host-without-the-desktop-app)).
- Changing the address deletes the stored token. No account gets another's address or token, and credentials never appear in process arguments.

Status: Built. Since: 2026-11-18. Detail: [Model endpoints: Claude gateway accounts](model-endpoints.md#claude-gateway-accounts).

### Artifact replica membership

Each artifact replica entry is signed by a per-host device signing key, and membership derives from signed approvals chained to a founder the host pinned.

- The signing key lives where provider credentials cannot reach. An entry that does not verify is journaled as unreadable.
- Store setup, joining, revoking and leaving are the person's, at a local window or a person-paired device (maintainer decision, 2026-11-12).
- A replica import appends versions only and delegates no host authority.

Not built yet:

- The phone has no controls for store setup, joining, revoking or leaving. A browser paired as the host's person has them in Settings › Sync.

Status: Partly built. Detail: [Architecture: Security and authority](artifact-replica-sync.md#replica-membership-and-endpoints) and [Artifact replica sync](artifact-replica-sync.md).

## Updates and development

### Signed update feeds

The desktop updater verifies a feed's Ed25519 signature against the compiled-in keys of the ring the signed release names, before it believes any other field.

- Stable trusts only the stable key; preview and candidate trust the preview and stable keys, so preview builds cannot sign a stable feed.
- The release wizard mints a ring's key only when the app ships none, since replacing a deployed key strands its installs.
- Whoever writes feed files can withhold updates, never install something unsigned. A Linux AppImage update fails closed with the reason in Settings.
- A host installing a server over SSH believes a headless build listing only after its signature verifies, and adds no host or key (maintainer decision, 2026-11-19).
- The first release run that publishes a headless build listing is still owed.

Status: Built. Detail: [Architecture: Security and authority, Update feed signing keys are per ring](release-engineering.md#feed-signing-publication-and-fleet-updates).

### Fleet updates across connected computers

From one confirmation in Settings › Updates, the person can update outdated provider CLIs and Octant across connected computers — desktop apps and headless servers alike — with this local app restarting last (maintainer decision, 2026-11-28).

- Only a local window or a device the host's own person paired at Full (or the hub that installed a server over SSH) can start updates (`host.service.update`); lower access levels, hub-introduced devices, agent grants, routines, peers and hubs acting on unowned hosts are refused.
- A connected headless server is never skipped merely because it has no desktop app. Valid skip reasons are concrete connectivity, permission, ring (a ring that publishes no headless build), or older-host manual-update-required facts.
- Order is strictly: outdated provider CLIs first via existing `update-provider-cli` (no second updater; the desktop paired-computer channel allows `POST /api/providers/commands` with a 150-second timeout, and a channel timeout re-reads the observed version rather than posting again), then remote Octant updates (over-SSH servers via `/api/shield/servers/member-install`, standalone headless hosts and remote desktop apps via intent-only `POST /api/host-control/update`) with one shared drain choice (**Wait up to N minutes for running work** or **Stop now**), then this local app last (**Later** defers only this local app). One host's failure never stops another.
- Standalone headless hosts download and verify their own signed release via `HeadlessBuilds` (never unsigned, never downgrade, never `--self-built`), drain via `HostDrain`, run `octant server upgrade` outside their own service (`systemd-run --user` / one-shot LaunchAgent) with offline verified SQLite backup restore on migrated rollback, and write an atomic state-directory result file journaled at next startup as `host-update.step@1` beside `host-update.requested@1`. The host data map discloses this on-demand check.
- Remote desktop hosts hand `/api/host-control/update` requests to desktop main over loopback `/api/desktop/host-update` (bridge-secret authenticated), reusing the signed `appUpdateService` and preserving `resolveUpdateInstallReadiness` so running work holds restart until safe.
- Live maintainer verification on a real Linux user service, a Mac launch agent, and a second desktop waits on a candidate or stable release publishing signed headless builds.

Status: Built. Since: 2026-11-28. Detail: [Architecture: Security and authority, Fleet updates across connected computers](release-engineering.md#feed-signing-publication-and-fleet-updates).

### A guided tour on the first start

A five-step tour points at the real controls once, on the first start of a fresh installation after first-run setup, and can be retaken from the account menu.

- It never covers a dialog, a menu or Settings, and records only that it was seen, in renderer-local storage.

Status: Built. Detail: [Workspace: Guided tour](workspace.md#guided-tour).

### What's New after an update

Release notes show once after an update the person chose finishes applying, and only on the desktop.

- A release may bundle one to five announcements, shown as one dialog in place of the card; an invalid file shows nothing.
- Dismissing, closing or opening the notes acknowledges the whole set once. Nothing is counted or contacts a network, and browsers and remote clients show neither.

Status: Built. Detail: [Workspace: What's new card and announcement](workspace.md#whats-new-card-and-announcement) and [Architecture: Current Release Boundary](release-engineering.md#updates).

### Package dependency direction

Dependencies point inward: no package imports an app, and `contracts` imports nothing first-party.

- Contracts hold schemas only, and domain holds pure policy.
- The web renderer, mobile client and server depend on packages, never on each other's internals.

Status: Built. Detail: [Architecture: Package map](../architecture.md#package-map).

### Development loop and Linux hosts

Development and QA run against the canonical host and never create an implicit profile.

- Destructive tests use an explicit `OCTANT_DATA_DIR`.
- Development and CI test jobs default to Node 24. A separate CI job runs the web and server unit suites on pinned Node 26.
- A Linux host needs the namespace sandbox tool and Git 2.36 or newer, or Work and Code fail closed. The AppImage never adds `--no-sandbox`.

Status: Built. Detail: [Architecture: Development loop](host-lifecycle.md#development-loop).

## Design system

### Visual character, voice and colour

Octant looks like a calm, colourful workbench. Colour is the default and grey is a choice called Mono. Every surface uses the same words, face and hierarchy.

- Colour applies to everyone, and a state also has a shape or a word. An accent swatch is the person's choice and never recolours status. Plain empty, loading and informational messages stay neutral.
- One table gives every state its tone, glyph and word on the desktop and the phone (`statusPresentation.ts` in the theme package; the phone maps each tone to its own colours and each glyph to its icon set, the system's symbols on iOS). The tones are held, in progress, positive, negative and neutral. Amber is the held tone alone: an ask, an approval, a question or a reached limit, drawn as ink with a tint of at most 10% and no amber border. In progress is one fixed blue. Running, queued, modified, favourite, stale and close to a limit are never amber, and no card, notice or chip carries amber. A pull request's glyph takes the host's state colours for its state alone (maintainer decisions, 2026-12-07 and 2026-12-08).
- A hyperlink in reading text (a reply in any mode, a pull request's or issue's description and comments, a document) is `--oct-link`, the host's blue, underlined only when pointed at or focused (under Mono the ink, faintly underlined at rest), and never the accent, which marks a choice; a cited file reads as a link. A button drawn as a link is an action in the foreground ink. A pull request, an issue or a thread named in reading text is one reference recipe: unboxed, a glyph at the text's size and the label in the ink at weight 500 on the baseline, a state's glyph in its colour and never colour alone; in the prompt the same item stays a boxed chip, one unit for the caret (2026-12-08; [DESIGN.md: Transcript rows](../../DESIGN.md#transcript-rows)).
- Hierarchy comes from size, then weight, then colour: sentence case, nothing uppercase, only the large title bold. The default interface size is 14px, and a size a person chose stays. Interface text is smooth by default on a Mac at the plain weights (400, 500, 600), on whole-pixel sizes with normal tracking, and a reply reads at 14px unless a person chose another size (maintainer decision, 2026-12-02).
- Ink is five quiet steps, strong, text, secondary, meta and faint (about 86, 70, 56, 46 and 32% white over the sheet in dark, black over it in light), each a theme role every preset carries. Strong is the one place for weight 500: page, dialog and thread titles, reply headings, the open tab, the selected row's title, a block's figure and the solid button's fill. Reading text, row labels and menu options are 400 in the text step; a thread row's title is 400, and one with nothing to report reads a step down. The selected row is the ink at 7% and a pointer 3.5%, with no bar. The phone, exports and the terminal UI take the same steps, their small text held at 4.5:1 on their own cards and fills (maintainer decision, 2026-12-04); a stored override of the reading ink colours titles too. The measured screen had 96% white on two thirds of its characters (maintainer decision, 2026-12-04, restored 2026-12-10; [DESIGN.md: Colour roles](../../DESIGN.md#colour-roles-and-surfaces)).
- The rail lists places (the Inbox and the Board) and holds no mode switch, which stands in the list's head (maintainer decisions, 2026-12-09 and 2026-12-10). By default its foot draws one usage ring, round the account face, for the account and window that stop work first; the face's menu leads with Settings and lists every account's plan usage (maintainer decision, 2026-12-07; a ring per account from 2026-11-25). It is one rail in both sidebar states: Navigator alone, the places, Projects and More, then the pinned Projects; a hidden sidebar only adds the first Projects after them (maintainer decision, 2026-12-02). Its foot is Navigator and the face, with no gear or Help of its own, and a count on it is neutral, as in the list (maintainer decision, 2026-12-07). The Inbox's count is what the Inbox marks new: threads that need the person plus unseen GitHub and Linear rows, read once when the window starts; the dock badge counts the threads alone (maintainer request, 2026-11-29).
- Home, the Inbox, the account face and the mode switch (while two modes are on) are never hidden; every other place on the rail and in the list is the person's choice in Settings › Sidebar. The Inbox's count is the one sign on the rail that an agent waits on the person, in every mode, so a stored choice to hide it is ignored and dropped on the next save (maintainer decision, 2026-12-09).
- Plan usage at the rail's foot is the person's choice in Settings › Sidebar › Plan usage: the ring round the face (the default), a Usage button above the face whose card lists every account with a reading and which opens Settings › Usage, or neither; the account menu lists every account's plan usage in all three. The ring's arc takes the provider's hue, with the neutral inks for a provider that has none and under Mono. A provider whose logo is an ink mark keeps a hue for its usage marks, so its usage does not draw in the same grey as every other such provider (maintainer request, 2026-12-09).
- Icons are Fluent System Icons from one module, which alone imports the family: each size is its own drawing, never scaled, at 12, 16, 20 or 24, Regular and, for a selected or active state, Filled; a size not registered is a type error, held by a contract test (maintainer decision, 2026-12-07, replacing Lucide). Every control draws 16 and a mark that is not pressed 20; the icon rail's controls alone draw the 24px drawings, on a 1.5px line, in 36px faces with a 14px count badge, the current place Filled (maintainer decision, 2026-12-09: the rail's size was taken down that morning and restored that afternoon after the maintainer compared them at real size). Where the family lacks a size, its nearest drawing is fitted to the box, and nothing is drawn by hand (maintainer decision, 2026-12-08; [Icons](../../DESIGN.md#icons)). Radius is four tokens, and only what is round takes the pill token, held by a contract test (maintainer request, 2026-11-14).
- Each control has one recipe (2026-12-08; [DESIGN.md: OctantButton](../../DESIGN.md#octantbutton-and-octanticonbutton)). The primary button is solid ink, so the accent fills no button; a dialog's dismiss is outlined; an action is never bare text but a link or ghost button with a 24px target. A state is one status chip, 20px with the small corner and the soft fill, its word in the success or danger ink or else neutral, never amber; the round badge is for a count or a tag. An in-page card (a Home tile, a notice, a pull-request page card) is one recipe, the float's glass step with a hairline at the large corner and no shadow or blur; a float keeps its own edge and shadow, and a tooltip that wraps takes the large corner. A pull request's state at its head is its glyph and word in its ink, never a filled pill. Environment, the sidebar and Settings take section heads (12/500), row labels (14/400) and meta lines (13/400) from three named type roles.
- A transcript row that shows only on hover (a message's time and Copy, an older reply's actions) stands in the 20px between rows instead of adding to it, so a message sits near its reply (maintainer request, 2026-11-30).
- The interface is soft and flat: only what floats casts a shadow, and pointing, focusing and pressing answer in the same frame. In the desktop app no text sits on a fill that only a blur makes readable, so a float there is 96% with no blur in every window state, macOS full screen included; an SVG backdrop frost for strong glass was not drawn in the packaged app on macOS 27, where about a third of the text behind a 66% float came through (2026-11-29). Over the application ground, running text keeps its own surface ([Application ground](application-ground.md)).
- Window transparency uses the platform's own material behind a simple Transparency scope (`Off`, `Sidebar`, `Window`) and Opacity slider (`45%`–`90%`), never a CSS blur ([DESIGN.md: Translucency](../../DESIGN.md#translucency), maintainer request 2026-12-07). `Sidebar` lets the desktop show only behind the icon rail and sidebar while keeping the workspace sheet solid; `Window` extends translucency to the whole window. On macOS 26+ it uses Liquid Glass (`NSGlassEffectView`) through Octant's signed AppKit module (falling back to sidebar vibrancy on older macOS); Windows 11 22H2+ draws Mica; older Windows and Linux stay opaque. Reduce transparency, increased contrast and thermal pressure keep the window opaque.
- The window is one ground with one sheet on it, and no bar or rule runs across its top (maintainer decision, 2026-12-02). The rail and the list stand on the ground with nothing round them and one hairline after the rail, from its first face's top to its last face's foot (2026-12-03; full height until 2026-12-09, from y 34 until 2026-12-10); while the sidebar shows, the stage (thread, dock) is one rounded sheet inside the window's edges, and its columns' headers are its top row, on the line where a packaged Mac window draws its buttons (measured; maintainer decision, 2026-12-03). Under Glass the ground is the coat and nearly all of the window's one veil, so the list stays nearly as legible as in one panel with the stage, and the sheet lays the veil's last small step (2026-12-03); reduced transparency and increased contrast keep the opaque tones, increased contrast its strong line ([DESIGN.md: Window frame](../../DESIGN.md#window-frame), [Translucency](../../DESIGN.md#translucency)).
- The shell has two header heights: 32px for every header on the sheet (a pane's title row, a tile bar, a tool's own row, the bottom panel's toolbar) and 44px for one off it, and the window row is 34px, the sheet's 2px inset and one header. A pane bar has no fill, header rules share one y, each column's leading divider runs from the sheet's top to its bottom, and a tile bar that would hold only a More menu whose entries are also on the tool's own context menu is not drawn. A header's end controls never cross its pane's edge: the title gives way to a floor of about six characters, a mark or chip the handle would cut is not drawn, then the Project actions' menu drops its word and stays as a 28px icon button. Every header control is a 28px ghost icon button with a 16px glyph (2026-12-08, the glyph one size down on 2026-12-09; [Workspace: Shell grid and thread header](workspace.md#shell-grid-and-thread-header), [DESIGN.md: Heights](../../DESIGN.md#heights)).
- The bottom panel's and the side panel's toggles draw 16px outlines, the bottom panel and the right panel, in both states; the pressed face and the control's name say whether the panel is shown. The bottom outline is the family's 20px drawing fitted to 16, replacing the two rows drawn from 2026-12-09. A Canvas's Open to the side draws the same right panel at 16, so no control draws 20 (maintainer decisions, 2026-12-09 and 2026-12-10). The Environment button and tab draw a toolbox; the tower stays the computer ([DESIGN.md: Icons](../../DESIGN.md#icons)).
- Hide or Show sidebar, Back and Forward are one cluster the window places, at one spot in both sidebar states and under every Icon rail choice (maintainer decision, 2026-12-07). The mode switch heads the list's head, above the search, as its title, and the rail holds none; while the sidebar is hidden the switch, Search and New thread follow Forward (maintainer decision, 2026-12-10; in the window's row in both states from 2026-12-07). In a window 840px or narrower with the side panel open, Back and Forward give way (2026-12-09). Focus on a control that leaves as the sidebar opens or shuts goes to the sidebar control. A hidden sidebar leaves no sheet: the row, the rail and the page are one surface parted by the rail's divider, and resting on Home shows the list beside it (maintainer, 2026-12-10; a notch stood there from 2026-12-02). Detail: [Workspace: Icon rail and window controls](workspace.md#icon-rail-and-window-controls).
- A floating surface (menu, popover, select, dialog, the Settings sheet, palette, toast) wears the in-page card's one hairline outline, stronger under increased contrast, and its shadow is only the drop: no white ring and no lit top line, with Glass on or off (maintainer request, 2026-12-09: menus and popovers "still had glass" beside the cards). The activity picture-in-picture and a composer notice wear the same outline over their own drop, Zen's panes and bars wear it at the ink's 20%, and no surface draws a lit inner line, under Glass or not ([DESIGN.md: Translucency](../../DESIGN.md#translucency)).
- An alert has one place by what it is about (maintainer request, 2026-12-10). What belongs to the app or the window (an update, a failed Open in, a link's prompt, a host or access notice) is a toast in the one notice stack at the window's top centre, under the window row, centred on the window and never on a pane; a surface that needs an answer is a dialog centred in the window; a lost connection to this computer's host is one notice in that stack with Retry, the panes dimmed; a passing hint is one small message in the window's centre; what is about one thread goes with that thread, above its composer, in one tone set. Menus, popovers, tooltips, the Environment card and inline field errors stay where they are anchored. No second toast stack exists ([DESIGN.md: Toasts and notices](../../DESIGN.md#toasts-and-notices)).
- Everything that opens over the window arrives and leaves one way; reduced motion removes the transition. A leaving dialog takes no press or key, and focus returns to its opener.
- Three large surfaces move on a short, damped spring written in CSS `linear()`, with no motion library: a dialog and Settings' sheet settling into place, and the sidebar sliding open or shut. Nothing else takes it, small controls stay in the 100 to 200ms band, and the system's Reduce motion and Octant's own setting each turn it off (maintainer decision, 2026-11-28, to continue with motion).
- A placeholder holds its box until its content paints, and a later read keeps what is drawn until the fresh answer lands. There is one scrollbar and one picker-row recipe, declared once.
- A sentence says what the person waits for, what happened or what to do next, never the mechanism, held by a contract test (maintainer request, 2026-11-25). Copy says "this Mac" only when the host reports macOS.
- The phone app is drawn with the platform's own parts (maintainer decision, 2026-11-24): the system tab bar, icons only (named in the bar on an iPad, floating glass on iOS 26+, shrinking as a list or a thread scrolls, and Material 3 navigation bar with explicit light/dark glyph tints on Android); on iOS 26+ navigation bars without a fill of their own so the system's scroll edge effect shows (the hard edge under a place's name), a screen's actions past the first in one system menu, and a 44-point Liquid Glass close button on sheets; a native stack per place with predictive back on Android; the system sheet, menu, alert/dialog, segmented control and filter chips on both iOS and Android (`Theme.Material3.DayNight.NoActionBar`, edge-to-edge drawing, `@expo/ui/community/menu` and `@expo/ui/jetpack-compose`); and every text style following the system text size. A picture ground and glass panels are Appearance choices behind content only.
- Android is Material. Its corners are one scale of its own, larger than the desktop's as a touch control is (a mark 4, a control or row 10, a container 16, a person's message or what floats 22, a sheet 30; maintainer request, 2026-11-30), and it keeps the hues of the phone's thread counters and the transcript recipe.
- Code in a reply and in the Review diff is drawn in syntax colours with Shiki's grammars on its JavaScript regex engine (approved dependency, 2026-11-26), the Project terminal draws the shell's screen with Octant's own emulator and native text, composers support hardware Return-to-send / Shift-Return newline, explicit clipboard image paste, and `@` file mentions through existing forwarded routes, and thread/files previews open through native iOS Quick Look (`QLPreviewController`), Android's system viewer (`FileProvider` + `ACTION_VIEW`), and a full-screen native image viewer ([mobile maturity](mobile-maturity.md)). Built on iOS and Android; physical-device passes stay on the maintainer's live device checks.
- The phone app’s text is in the system font on iOS and DM Sans on Android, bundled at the scale's four weights (maintainer decision, 2026-11-30); controls Android draws itself keep the system's font.
- On a window at least 640 points wide (an iPad, a foldable opened), Threads and Inbox show the list beside the open thread in drawn columns on every platform (maintainer decision, 2026-11-29, replacing the native split view on iOS 26+, which crashed the app; [mobile maturity](mobile-maturity.md) says why) — with thread views and panes opening in an inspector column at 980 points or wider, hardware keyboard shortcuts exposed in the iPadOS system shortcut list, and the app turning with the device on iPhone; resizing, folding, or opening keeps the open thread, search hit, draft, staged files, and active pane, each list's search, filters, folded groups, and scroll, and a pull request opened from the thread on top (maintainer request, 2026-11-26).
- On the wide layout the sidebar holds only the wordmark, the list with its filter pills, and a search field floating at its foot; the stage's bar holds the sidebar button and the title; and a trailing column with no rail or border holds New and More (the open page's actions, list modes and arrangement, Go to anything, To-dos) at the top with the open thread's everyday action under them, and Threads, Pull requests, Inbox and Settings in one vertical glass capsule at the foot, a computer that needs attention marked by a dot on Settings. With no thread open the stage is Home's overview.
- New thread is a page of its own, pushed over the place on a phone and on the stage of the workbench, with the composer an open thread has, and never a sheet (maintainer request, 2026-11-30). The sidebar slides, and slides over the stage where the stage would keep less than a phone's 360 points, starting closed there and coming back when a place is chosen (maintainer request, 2026-11-30); a thread's bar floats over its fading transcript; sidebar rows lead with the state's glyph and mark unread threads; Command-K opens Go to anything; a thread can open beside another where the stage has 760 points; and the iPad pointer highlights the controls and rows (maintainer request, 2026-11-29). Detail: [Mobile maturity](mobile-maturity.md#exists-today).

Not built yet:

- Forced colours in the code editor and the terminal: under forced colours a pane's scrollbar falls back to the system's, but the editor's and terminal's thumbs keep the theme's roles, because neither library offers a forced-colours option and no override rule exists in `styles/code.css`.

Status: Partly built. Detail: [DESIGN.md: Product character](../../DESIGN.md#product-character), [Voice](../../DESIGN.md#voice), [Type](../../DESIGN.md#type), [Icons](../../DESIGN.md#icons), [Depth and material](../../DESIGN.md#depth-and-material), [Translucency](../../DESIGN.md#translucency), [Window frame](../../DESIGN.md#window-frame), [Motion](../../DESIGN.md#motion), [Components](../../DESIGN.md#components), [Workspace: Code editor and terminal scrollbars](workspace.md#code-editor-and-terminal-scrollbars), [Application ground](application-ground.md) and the [mobile design system](../../apps/mobile/design-system/README.md).

### The composer

A composer is one two-row box, on a start screen and under a thread alike: the prompt on top and a bar of controls along the bottom, so a second line never changes its layout.

- How the next message runs is in the box's bottom bar. Under a thread it starts with attach, the model pill and the labelled approval pill, and ends with the Outside content chip (while the thread holds outside content below Full access), the context gauge, voice, Stop and Send. On a start screen it starts with attach and where the thread runs (Project, branch, Environment, then "Create from…") and ends with the model, the approval mode, voice, Save draft and Send; plan usage is a strip of pills with a micro bar centred under the composer.
- The composer's `/`, `@` and `#` typeaheads float as menus 4px from the box (above it, or below it when the box stands in the upper half of the window) and never grow the box; the `/` menu names each group once as a label (maintainer request, 2026-11-29).
- Everything the thread waits on the person to answer is a card in one stack above the composer, and no card or dialog is drawn inside the composer; the Agents tray, the steering notes and the restart notice stay in it (maintainer decision, 2026-12-03).
- A notice above the box is only for something the person must read or act on that stays until resolved, most severe first. What passes by itself is one quiet line that takes no layout room, so the transcript never jumps.
- One always-mounted polite status region describes the prompt; refusal and offer cards are alerts.
- The thread's place, info and turn figures live in Environment and [Thread info](#thread-info), not in the composer.
- Anything about steering, sending or the queue stands on the page above the box and above any notice card, never inside the box: each waiting message is a dashed bubble where it will be sent, with Send now, Edit and Remove under it, and the thread's waiting line and saved-session row stand above them (maintainer request, 2026-11-30).
- The box is a calm rounded rectangle at the large radius (16px) at every height, not a pill (maintainer decision, 2026-11-28).
- The box rests flat, with the standard hairline and no shadow, and a card that asks above it is drawn the same way (maintainer decisions, 2026-12-04 and 2026-12-08).
- A per-client Send with setting, in Settings › Keybindings, chooses Enter (the default), ⌘↩ for multi-line prompts, or ⌘↩ always as the key that sends, in every composer; an Enter that commits an input method's text never sends (maintainer decision, 2026-12-07).
- Markdown as you type, a per-client switch on by default in Settings › Keybindings › Composer: a line break continues a list, the prompt draws bold, italic, strike-through, inline code, headings, quotes, rules, lists, task boxes and highlighted fences with their markers hidden until the caret touches a run, ⌘B, ⌘I, ⌘⇧S and ⌘E format the selection, and ⌘⇧C or a click checks a task, whose box is a checkbox to assistive technology; the value stays plain Markdown, markers included (maintainer decisions, 2026-12-07; [Thread view](thread-view.md#composer-behavior)).

Status: Built. Detail: [DESIGN.md: Composer row](../../DESIGN.md#composer-row) and [Thread view: Draft continuity and composer notices](thread-view.md#draft-continuity-and-composer-notices).

### One theme authority and shared controls

There is one runtime theme authority and one owned control layer. Feature code places and sizes shared controls but never repaints them.

- Feature stylesheets add no raw colour, radius, shadow or control recipe, and feature code composes controls only through the Octant adapters; repository checks hold both, ratcheting existing violations.
- Removing an existing repaint is its own batch per pull request, with before and after screenshots, and the maintainer approves the visual change.
- There is one interaction primitive backend, and the `--octant-*` roles stay the theme source.
- Menus share one row recipe and a 360px maximum (maintainer request, 2026-11-16); the composer's mode menu may be as wide as its composer, and draws its modes as one-line choice rows and Strict as a switch row. Desktop context and dropdown menus are native.
- The spinner, keyboard hint and status dot are one adapter each, and list pages with several facts per row draw one shared table, each held by a contract test (maintainer requests, 2026-11-25).
- Radio groups, listboxes, and comboboxes share one keyboard and roving-tabindex model through `OctantRadioGroup`, `OctantListbox`, and `OctantCombobox`, held by `ui:check`.
- A visual check in CI fails a pull request that changes a key screen; the `design change` label passes it, and a person commits the new pictures; CI never pushes (maintainer request, 2026-11-18).

Status: Built. Detail: [DESIGN.md: Source of truth and CSS layers](../../DESIGN.md#source-of-truth-and-css-layers), [Enforcement](../../DESIGN.md#enforcement), [Spacing](../../DESIGN.md#spacing), [Menus](../../DESIGN.md#menus), [Components](../../DESIGN.md#components), [Lists and rows](../../DESIGN.md#lists-and-rows) and [Component gallery](../../DESIGN.md#component-gallery).

### Portable design tokens

The design system can be reused outside the app from one generated token set, never from values copied by hand.

- The token files are generated from the renderer's stylesheets, keep the app's names, and are never edited by hand; a repository check fails when they are stale.
- `recipes.css` is built from the tokens only.

Status: Built. Since: 2026-11-12. Detail: [Design tokens and the app feel](design-tokens.md).

### Page shell and Settings organisation

Every list, board, reader and preference page is one `Surface`. Settings groups its pages by what they change.

- A setting lives on the page of the thing it changes. A moved setting or folded page keeps answering links to the old page.
- A page holds the settings of one question, at most thirty, and a page of one to three folds into the page that asks the same question (maintainer decisions, 2026-11-25 and 2026-11-26).
- The hub's public entrance has its own page, split from Remote access, so Settings search finds each of its controls by name (maintainer decision, 2026-11-27).
- In a wide window Settings is a sheet over the app, which stays mounted and blurred behind it, on every page and in every window (maintainer decision, 2026-11-26). In a narrow window it covers the window. The sheet takes the window less its margin, up to 1280 by 1000px, and an editor is part of its page, never a second panel over the sheet (maintainer request, 2026-11-30). Its close control stands in its top right corner, as far from the right edge as from the top (maintainer request, 2026-11-30).
- A destination page has one pinned header row and sibling pages end on one right edge (maintainer request, 2026-11-15); toolbars, Agents and Automations follow the page shell (maintainer requests, 2026-11-16 and 2026-11-17).
- A Settings row says what it does in one sentence, with the rest behind its More; a cost, data leaving this computer or an effect that cannot be undone stays in the sentence, and a value control names its default once the value differs (maintainer decisions, 2026-11-25).
- A page shows its own outline while it loads, and background refresh keeps loaded controls and drafts in place.

Status: Built. Detail: [DESIGN.md: Page shell](../../DESIGN.md#page-shell), [Settings layout](../../DESIGN.md#settings-layout), [Empty, loading, and whole-window states](../../DESIGN.md#empty-loading-and-whole-window-states), [Settings: Settings sheet](settings.md#settings-sheet), [Groups and pages](settings.md#groups-and-pages) and [Settings stability](settings.md#settings-stability).

### User profile

The user profile (optional name, email, accent and avatar) authenticates and authorizes nothing.

- The avatar lookup by email hash is the one part that leaves the computer, and runs only on a button press.

Status: Built. Detail: [Settings: Optional Settings details](settings.md#optional-settings-details).

### Approvals and confirmations

Approval and confirmation dialogs default to the safe answer, and the host decides whether an action may proceed, never the card.

- In a dialog the safe action receives initial focus. Escape, Cancel and backdrop dismissal never change data. Destructive actions opt into the danger treatment.
- An extension tool request names the plugin, its server and the tool, and offers only the choices the host says an approval covers (maintainer decision, 2026-11-12).
- Native Code approvals are isolated host documents. Shared renderer components never grant Code authority, and Enter never implicitly grants access.
- A provider approval card reads as a plain question: the ask, one line saying why the thread asks, derived from its mode, and the call it gates in a well when that call's start named what it runs, kept apart from the row's progress text (maintainer decision, 2026-11-28).
- Cards that ask (an approval, a question, a sign-in or token card, a proposal) are one family drawn as the composer's own card: its fill (kept dense where the composer turns see-through), 16px corner and standard hairline, no shadow, flush with the composer's sides and 24px above it. Each has the kind and its glyph in the meta ink with a right-aligned stack place ("1 of 3"), a stacked question and rationale, a recessed terminal well for commands, bordered choice options, and `where` at the foot's start with the answers at its end. No card carries a status or accent colour, a rail, a tinted ring, a filled badge or a banded footer. The look is locked: it changes only when the maintainer asks for that change (maintainer decisions, 2026-12-08). A composer notice is not an ask and keeps its own look beside the stack.
- Answers are one set of buttons wherever an ask is answered, rows that answer in place included: the way out in outline, the answer that proceeds in solid ink, a further choice as a subtle filled secondary button between them, 28px tall, the first two at least 72px wide, never in the accent (maintainer decisions, 2026-12-03 and 2026-12-06). The order is a dialog's: Deny, Remember for this Project, Allow once. A card never takes focus when it appears.
- Choices made while building, not yet reviewed by the maintainer: Remember for this Project stands between Deny and Allow once, where the drawing put it first, so the answer that proceeds stays last; a card's root is a group, and a question card keeps its section or form; Google Workspace's own answers stand declining first, its standing answers quiet and allowing once last; Canvas export draws the family's parts on its own dialog without the floating material; a paged question reads "Question 2 of 3"; an option's description takes its row's ink when lit; a worker's request is answered in the card above the coordinator's composer or in its transcript's rows.
- A provider runtime's tool-call ask offers Decline with a reason: one field, Deny the only submit, Enter a new line. Anyone who may answer the ask may give one. Claude Code takes it with the denial and the host journals it as the answerer's message on the asking turn; every other runtime takes none, so the answering client sends it as its next message (maintainer decisions, 2026-12-07; [Approvals: The cards that ask](approvals.md#pending-requests-and-turn-decisions)).
- A provider runtime's ask its runtime can keep offers Allow for this session (secondary) between Deny and Allow once, or alone as the answer that proceeds where the agent offers no one-call answer, only where answers are kept for the session. Only that answer is kept; a plain allow holds for one call, in Work as in Code. Anyone who may answer the ask may keep it, the phone included (maintainer decisions, 2026-12-07; [Provider runtimes: The thread's own persistence](provider-runtimes.md#the-threads-own-persistence)).
- A Work or Code message sent now, on the computer or the phone, declines every approval card its thread shows through each card's own Deny; the first ask whose runtime takes a reason gets the message as its reason and the message is not sent again, otherwise it follows the declines once. A refused denial or a new approval keeps the message; a message kept for the next turn or sent into a paused or held queue, a routine and a host service decline nothing (maintainer decisions, 2026-12-07; [Thread view](thread-view.md#message-queue-and-stop)).
- Proposed, not built: no key answers a card, so a question card would lose its number keys. The maintainer has not confirmed it, so the question card keeps them (1 to 9 choose an option and never send), and Enter never grants access.

Status: Built. Detail: [DESIGN.md: Dialogs and sheets](../../DESIGN.md#dialogs-and-sheets), [OctantConfirmDialog](../../DESIGN.md#octantconfirmdialog), [OctantApprovalCard](../../DESIGN.md#octantapprovalcard), [Cards above the composer](../../DESIGN.md#cards-above-the-composer), [Approvals: Pending requests and turn decisions](approvals.md#pending-requests-and-turn-decisions), [Settings: Permissions](settings.md#permissions) and [Thread view: Native Code approvals](thread-view.md#native-code-approvals).

### Accessibility baseline

Accessibility is a baseline for every changed surface, not a late pass.

- Text contrast targets 4.5:1 (3:1 for large text and non-text marks), and state always has text, shape or a label besides colour.
- The floor holds on a lit row too: meta on a pointed-at, highlighted or open row or field reads a step up (the text ink on a float, the secondary ink on a sidebar row, where meta read 3.71:1 on the selected row in light), and on a float accent marks a choice (a check, a dot) but is never its text; a chosen segment's words are the primary ink on its wash (maintainer decision, 2026-11-28; sidebar rows 2026-12-04).
- Keyboard focus draws one neutral edge on `:focus-visible` only; feature CSS never suppresses or recolours it.
- No surface is a keyboard trap; the terminal has a documented chord to move focus out, and remappable chords cycle a thread's visible terminals (maintainer request, 2026-11-25).
- Accessibility and appearance settings persist through the server-authoritative journal; renderer state is presentation only.
- A refused server command is never a silent no-op, and loading, denied, empty and error states keep stable geometry.

Status: Built. Detail: [DESIGN.md: Accessibility](../../DESIGN.md#accessibility), [Menus](../../DESIGN.md#menus), [Tabs and segmented choices](../../DESIGN.md#tabs-and-segmented-choices), [Workspace: Keybinding conflicts](workspace.md#keybinding-conflicts) and [Cycling between terminals](workspace.md#cycling-between-terminals).

### Guarded quit

Quitting the desktop app is guarded so that open provider sessions are never dropped silently.

- Quit and Fully quit share one shutdown that confirms while provider sessions remain open or the host's state is unknown, and an explicit Quit checks every window for unsaved Code Files edits first.
- The quit shortcut needs a second press where a window can show the hint, a small message at the window's centre (maintainer request, 2026-12-10); the guard is a setting, on by default (maintainer request, 2026-11-12).
- The confirmation is an in-app dialog centred in the focused window, with the native dialog only as the fallback when no window can answer within 2 seconds (maintainer request, 2026-12-10).
- Once confirmed, quitting never waits on a person; a fixed deadline ends the app.

Status: Built. Detail: [Workspace: Quitting](workspace.md#quitting).

### Window defaults, ground and drafts

A new window, its background and its drafts behave predictably.

- Without a saved choice, a wide window opens the right dock where the active pane has a dock subject; an explicit show or hide is restored per window.
- A ground is drawn as chosen and stays readable: the ASCII field stays the default, and no set or density inks heavier than it. A photo comes from the host's library, and the host refuses to delete one while it shows.
- A still ground holds one frame: a Pixel ground or ASCII field set to still always shows its first frame, so it looks the same on every load and the Visual check's ground scenes can hold it to a fine tolerance.
- Shown behind everything, the ground glows softly edge-to-edge behind a thread beneath one uniform 82% veil (no center-column reading plate gradient or seam) and shines through translucent composer fields (72% desktop / 68% browser & Glass), with 90% keep behind the sidebar; Home's list sits on cards and destination pages step the ground down under Glass. Reduced transparency and increased contrast keep every text surface opaque (maintainer decisions, 2026-11-28 and 2026-12-07).
- Plugins offer character grounds as data only, while installed, trusted and enabled; a pick copies the values.
- A new-task composer keeps its identity while its Project changes; a refused binding keeps the prior authorized Project and the draft. A failed first turn returns its text to the composer with the reason.
- Closing a file tab, the Files tool, its thread or the window checks for unsaved Code Files edits, even when Files is hidden; Save must succeed to continue.

Status: Built. Detail: [Workspace: Right dock and bottom panel](workspace.md#right-dock-and-bottom-panel), [File editing](workspace.md#file-editing), [Application ground](application-ground.md), [Custom grounds](custom-grounds.md), [DESIGN.md: Home with the drawn ground](../../DESIGN.md#home-with-the-drawn-ground), [Thread view: Transcript](thread-view.md#transcript) and [Thread view: Draft continuity and composer notices](thread-view.md#draft-continuity-and-composer-notices).

### Usage reading and provider marks

The Usage page reports what was measured and shows each provider with a bundled mark.

- Spending (the providers' local history) and Requests (what Octant counted) are separate sources; their totals are never added. The sources are named Spending, Requests, Turn health and Benchmarks (maintainer request, 2026-11-29).
- Unknown prices and missing quota measurements are unavailable, never zero, and a late read never renders.
- Usage stays in Settings and reads like a dashboard (maintainer decision, 2026-11-26; built): each limit leads with the share left of its reading closest to running out, each bar carries an even-pace marker and a forecast, the daily chart is a filled area per provider with a keyboard readout, provider rows add their share and the other measure, tokens split into one bar, models are ranked with a share bar, and explanations wait behind an info mark.
- A limit forecast comes only from the provider's own reading (used share, window length by name, reset time, time read). Whatever that leaves out stays unknown; no plan size, vendor usage endpoint or credential is read, and pooled accounts are never averaged.
- Provider logos are bundled and licensed, never fetched at runtime.

Status: Built. Detail: [Settings: Usage](settings.md#usage) and [DESIGN.md: Icons](../../DESIGN.md#icons).

### Reply detail

Reply detail chooses how much of a turn's thinking and tool calls the transcript shows: Answers only, Failures only, Low, Medium or High. Settings › Text sets the default, Low unless changed; a thread may set its own level, which stays with it.

- It is presentation only: it never changes what a model is asked or a client fetches, and shows nothing the transcript does not hold.
- A thread's own level wins over the default and is drawn alike in every window, on the phone and in a paired browser.
- The levels live in the host's shell settings, out of thread journals and export. A window, or a device paired by the host's own person, writes them ([Paired devices act as the person](#paired-devices-act-as-the-person); maintainer decision, 2026-11-13); other clients read them only. Purging a thread removes its level.
- Answers only and Failures only sit below Low and hide rather than fold (maintainer decision, 2026-11-26). Approvals, questions, credential requests, Shield and reviewer decisions, errors, failed or unfinished calls, and failed or waiting subagents and tasks always show, and every hidden step shows while Find is open. A level a reader does not know reads as Low.
- A running turn ends with one working line under its reply, and only a change of step is announced (maintainer decision, 2026-11-24).
- A turn's durations are journaled host facts, never renderer guesses, and a call whose bounds cannot be trusted shows no time.
- A turn's steps are parted by their height alone, with no line between rows, so a settled turn reads as a few quiet lines rather than a table (maintainer decision, 2026-11-28).

Status: Built. Detail: [Thread view: Reply detail](thread-view.md#reply-detail), [Turn activity rows](thread-view.md#turn-activity-rows) and [Workspace: Reply detail in the thread in front](workspace.md#reply-detail-in-the-thread-in-front).

## Workspace

### Responsive in-thread Find

Find keeps viewport virtualization: it indexes rendered text in cancellable batches, retains no off-window DOM, and mounts only the current match.

Status: Built. Since: 2026-11-10. Detail: [Find in a thread](workspace.md#find-in-a-thread-and-a-new-thread-from-a-selection).

### Inline thread search

The sidebar's field searches threads in place, in the list's mode and Project view, instead of filtering titles (maintainer request, 2026-12-04).

- Titles among the listed threads match at once; the host's search across modes adds message, tool and Canvas matches after a pause, narrowed to the view's Projects before its cap. One row per thread, at most two matched lines.
- A result opens its thread at the matched turn with Find on the matched words. Mod+Shift+K focuses the field, or opens the full search while the sidebar is hidden.

Status: Built. Since: 2026-12-04. Detail: [Workspace: Thread search in the sidebar](workspace.md#navigation-and-projects).

### Message search in every mode

Each mode has one host read that matches message text in its threads, on the desktop and the phone (maintainer request, 2026-11-14).

- Each read covers exactly the threads its sidebar and Archived group list, applying that authority on the host before the hit cap, and never searches a deleted thread or a rewound turn.
- The reads are GETs a paired device reaches under the overview read grant.
- A hit opens its thread at the matched turn.

Status: Built. Since: 2026-11-14. Detail: [Workspace: Navigation and Projects](workspace.md#navigation-and-projects) and [Host reads and commands](host-reads-and-commands.md).

### Search across modes

Thread Search looks in Chat, Work and Code at once through one host read, matching titles, prompts, replies and what tools did (maintainer request, 2026-11-14).

- Only the threads each mode lists for the caller are searched, before the hit cap, so neither a hit nor `truncated` reveals a thread the caller could not open. A paired device reaches it under the overview read grant.
- A repeatable `project` key, up to 32 Projects, narrows those listed threads before the cap; a Project the caller lists no thread in answers as one that does not exist.
- The index is rebuilt from the journal. The phone falls back to [Message search in every mode](#message-search-in-every-mode) on a host without this read.

Status: Built. Since: 2026-11-14. Detail: [Host reads and commands: Search across modes](host-reads-and-commands.md#search-across-modes).

### Mode-first navigation and Projects

The window is mode-first: a persistent sidebar, a central workspace and an optional right dock. Mode changes alter content, authority and density, never the navigation grammar.

- Each active thread appears once in the Project tree. No Project creates no Project and grants no filesystem authority.
- Sidebar reads are projection-only, and the sidebar timer never walks the checkout tree.
- A Project's page and a Code Project's conversation stand under the ordinary pane header, named by the Project where a thread's header names it, with the Conversation and Overview switch in the title's place, so the row keeps one shape from a thread to its Project and back. The Project conversation is not a row in the page's Threads (maintainer request, 2026-12-07).
- A Project's page keeps one card, Repository (Folders on a Work Project). Its main column is labels over hairlines with rows on the column's edge. A thread is one line of title, tags, status and age, with its branch and change count behind Details. A Code Project's planner, Starting workers and Show workers wait behind one Planner and workers row in Access and limits, which stands open while a proposal waits (maintainer request, 2026-12-08).

Status: Built. Detail: [Workspace: Navigation and Projects](workspace.md#navigation-and-projects).

### Developer tools switch on Work Projects

A Work Project's Developer tools switch is presentation, off by default and set only by a person. A Work thread has the same shell, Git and tools as a Code thread at the same level either way.

Status: Built. Detail: [Workspace: Navigation and Projects](workspace.md#navigation-and-projects).

### Sidebar status and next waiting thread

The sidebar speaks about what a thread is doing now with one fixed vocabulary, and a shortcut jumps to the next thread that needs the person.

- The vocabulary is owned by the domain package. Nothing to report is no status, and a failure is never inferred from silence.
- A thread whose latest turn a provider usage limit holds says Limited in the warning tone, with the time until a named reset, ranked below Needs you and above Snooze ended (maintainer decision, 2026-11-26). The host reports the stop by the same rule as the strip above the composer; the word goes when the turn resumes, the reset passes, or the thread is snoozed or settled. A saved view can filter for it.
- An idle Work or Code thread that still waits on live tasks, a Code pull request, a pending or missed wake-up, or a working subagent says Waiting with how long it has waited ("Waiting 6m"; maintainer request, 2026-11-25, extended 2026-11-26); it ranks last so it never hides new activity.
- The jump adds no host read.
- A row's age slot and provider mark never move on hover, focus or an open menu (maintainer request, 2026-11-15); the uncommitted-changes count lives in Environment (maintainer request, 2026-11-16).
- The default row is three lines (maintainer decision, 2026-12-07): quiet, the Project's mark and name, then the state word with its mark and the age at the end (the age alone with no state); the title; quiet, the remote computer only, the terminal, agent and issue counts, the pull request, the worktree or branch chip, and the provider mark at the end. The state is said once per row (words: Working, Permission, Input, Limited, Ready, Waiting, Snooze ended; maintainer decision, 2026-12-04), with the longer words in the tooltip and the accessible name. A person who never customised gets it; a saved layout, the earlier default included, is kept; Compact and Detailed stay distinct, and the live step is a field the person adds.
- People can customize which items appear on the **Top**, **Middle**, and **Bottom** lines, add or drag spacers, apply presets (**Compact**, **Default**, **Detailed**), copy layouts between views, pick display styles (one- or two-line titles; compact or labelled Time and status; icon-and-name, icon-only, or name-only Environment and Branch; icon-and-number, icon-only, or with-checks Pull request), and choose **Fit each thread** or **Same height** per view (**Activity & Status** and **Projects**) with a live preview of curated samples or real threads; hiding Time and status still keeps active status marks pinned at the end of the top line, and.
- Legacy `sidebarRowProperties` choices migrate automatically (maintainer decision, 2026-11-29). See [Sidebar](workspace.md#sidebar).
- A row whose thread waits on the person says so in one word at the end of its first line and never grows; a Needs-you row of a thread the window does not show carries what is asked and its answers on its hover card, and in its menus for the keyboard (maintainer request, 2026-12-03). The card offers Open thread, Deny and Allow once when the host lists exactly one approval for it that the host says approves one tool call, and Open thread alone otherwise; the answers go through the same command the thread's approval card sends, and the host re-checks them (maintainer decision, 2026-11-28). A thread whose pane sits behind a page that covers the workspace, such as Board, is not shown.
- Code and Work list each approval with what it approves, one tool call or a move into or out of Plan; no list (sidebar, Needs you card, Board, Inbox, Review, palette, the `octant agent` terminal) answers anything but a tool call, and an approval from a host that does not say is answered only in its thread. The terminal shows a Work level change's plan and level from the Work request itself; a Code one, whose plan the list does not carry, it sends to the app.
- A Needs-you row offers its answers whether or not the row shows its Status mark, and lists from the window's one pending-request read rather than a read of its own.
- A Working row whose layout carries the live step says what its turn is doing in plain words made from it ("Running bun bench.ts", "Editing composerThreadDraft.ts"), and a server Project's working row names its server; a local Project names none (maintainer decision, 2026-11-28). A row names its computer only when it is not this one (maintainer decision, 2026-12-07).
- Status is one flat list by default: the rows that wait on the person first, then the pinned rows, then the rest by activity, with Working, then Snoozed, then Settled at the foot, whose rows are plain list rows; Settings › Sidebar › Headings in the thread list brings back its headings. The list's head is the mode switch as its title, then the search field and New thread, then the Project scope and the view control, each a 32px navigation row (maintainer decisions, 2026-12-10; one row from 2026-12-07). No strip stands under the list, and a selected thread, destination, Project or foot row, rail face and Navigator take one look, under Increased contrast too (maintainer decision, 2026-12-07). The tiles that counted threads over the list are gone; their stored switch is kept so stored events decode, and is not read.
- A failed turn and a usage-limit stop raise their own notification ("Turn failed", "Usage limit reached") in place of "Turn finished", from a failure the host reports on the navigation row; neither enters the Inbox, the badge or the jump. Each stop is announced once per client, and what was already waiting when a window loads plays no sound and shows no notice (maintainer decisions, 2026-12-07 and 2026-12-08).
- One per-device mode, Banner, Sound, Banner and sound or Off, governs every notification in the desktop app and in a browser (Banner by default in the desktop app, Off in a browser). Its sounds are Octant's own two, finished and needs you, played whether or not the window is in front, with silent banners (maintainer decisions, 2026-12-07).
- An opt-in, per-device switch shows an event announced while the window is in front as an in-app notice with Open thread (maintainer decision, 2026-12-07).

Status: Built. Detail: [Workspace: Sidebar thread status](workspace.md#sidebar-thread-status), [Jump to the next waiting thread](workspace.md#jump-to-the-next-waiting-thread) and [Desktop notifications](workspace.md#desktop-notifications).

### Resuming after a host restart

A turn cut off by a host restart continues by itself unless its thread is held ([Continuing a turn a restart cut off](#continuing-a-turn-a-restart-cut-off)). A held thread shows a notice with an explicit Resume (maintainer request, 2026-11-12).

- Resume re-checks window, provider and Project authority, then queues one host-written continuation; a second window, repeated click or lost response cannot queue a second.
- Resume is not an exact replay: Octant promises neither undo nor deduplication of a tool that took effect before the crash.

Status: Built. Since: 2026-10-28. Detail: [Workspace: Continuing after a restart](workspace.md#continuing-after-a-restart).

### Settling and snoozing threads

A thread can be settled (completed) or snoozed; both are overlays, not lifecycle values. **Settled** is the only name people see, and Un-settle reopens (maintainer request, 2026-11-24).

- Settling is refused, in every mode and by every path, while a turn runs, the thread waits on the person, or its side tasks or child runs still work or owe a report (maintainer decision, 2026-11-25).
- Under **Settle threads when they're done** (on by default; maintainer request, 2026-11-24), a person's Mark done settles, and the host settles only after a passing finished report or a merged delivering pull request, read from cached evidence; Un-settle sticks.
- The host does not settle a thread by itself while it holds a follow-up suggestion the person has neither started as a thread of its own nor dismissed (one used in the thread with Use prompt stays open until the next reply); dismissing the set or starting the last one as a thread of its own has it look again, using one in the thread itself (Use prompt) does not, and a person's Mark done settles at once (maintainer request, 2026-11-29).
- Nothing else settles a thread but an agent's `octant_threads` `organize` `settle`, which runs a person's Settle command under the same refusals ([Thread messaging](thread-messaging.md#agent-to-agent-messaging-and-sibling-reads)); the host never settles a coordinator or a thread with a decision left for the person by itself, and never marks a thread Done.
- A host sweep archives only settled threads, after a configurable delay.
- A thread waiting on the person cannot be snoozed; a snooze wakes early when the agent needs the person (maintainer decision, 2026-11-25).
- The palette's settle and snooze commands add no authority (maintainer request, 2026-11-25). An open worker keeps its thread commands when its sidebar row is hidden. A deferred pending question never changes the thread, draft, answer or execution authority.
- Dragging a row onto or out of Pinned, Settled or Snoozed runs the row menu's own command, so the host decides; Snoozed is never a drop target (maintainer decision, 2026-11-26).
- Every sidebar state change the host accepts offers Undo for a moment, sent as a new person command, never a rewrite; Archive has none (maintainer decision, 2026-11-26).
- Files dropped on a thread row open the thread and go to its composer's own attach path (maintainer decision, 2026-11-26).

Status: Built. Detail: [Workspace: Thread visibility and completion](workspace.md#thread-visibility-and-completion).

### Panes, tabs and previews

The central workspace is one recursive split tree with one surface per leaf, and every layout operation is server-authoritative.

- One visible tree belongs to one host and one mode. Each pane keeps its own Project's authority, resolved by the host (maintainer decision, 2026-11-14); a turn reaches only its Project, and a cross-mode, cross-host or other-Project placement is refused or offered in a new window. Detail: [Threads from several Projects in one window](mixed-project-panes.md).
- A pane keeps one conversation; tabs are only for files, previews and canvases over it, and add no persisted layout or authority (maintainer request, 2026-11-16).
- Restoring kept references opens nothing and has no side effect; every later activation is host-authorized. A thread kept in memory is never treated as current before the journal is read again.
- A new task takes the whole window (maintainer request, 2026-11-16).
- File and artifact previews are host-authorized and read-only; the renderer never receives a host path, and active content is off.

Status: Built. Detail: [Workspace: Panes and content navigation](workspace.md#panes-and-content-navigation).

### Thread info

What is true about a thread but is not part of its conversation has one home: a panel opened from the row under the follow-up composer.

- The row under the composer keeps only what changes per message; nothing else about the thread is drawn outside the transcript and composer.
- Rows stay mounted while the panel is closed, and a row waiting for the person marks the button.

Status: Built. Detail: [Workspace: Thread info](workspace.md#thread-info).

### Right dock and thread tools

The dock is contextual: it follows the active pane's thread and Project, and never shows another pane's content.

- Each thread keeps its own open tools; a tool with no valid subject shows an unavailable state.
- A start screen has no side panel, no bottom panel and no controls for them, and a request made there is dropped (maintainer request, 2026-11-18). A draft's Environment is the one exception: its button, at the end of the draft's header, and its card say where the thread will start and are drawn by the draft, not the side panel (maintainer decision, 2026-12-05).
- Environment floats over the focused thread's top-right corner, 308px wide, never a tab beside tools; its button ends the thread's header. Five plain groups read in work order (Where, Changes with file and ahead counts from one status read, thread-only Pull requests with All pull requests and review settings in its `…` menu, Running with Local servers, Computer use and Agents, and Context) with quiet dividers and no inner cards or folds (maintainer decision, 2026-12-06). No title row: Pin and Close end the Where caption row; 28px rows end on one content edge; a menu row ends in a 12px chevron, a tool row has none; Open in is a row whose label opens the last-chosen application and whose chevron lists the rest (2026-12-10); floating, the thread's column gives way by the pane's width, never under 360px: a pane under about 710px gives none and the card lies over it, and a pinned card docks only from 709px (2026-12-08; floor 2026-12-09; [Environment tool](workspace.md#environment-tool)).
- Environment's button never shows a side panel the person hid: pressed while the panel is hidden, it opens the card alone, though the panel holds tools, and closing the card leaves the panel hidden. The panel comes back on its own toggle, a tool's button or something that opens a tool (maintainer report, 2026-12-09; [Tool lifecycles](workspace.md#tool-lifecycles)).
- Tools beside a thread are tabs in one side panel: the Browser is one tab whose pages are a row under its address bar, shown with two or more pages, and closing it closes every page with no question (maintainer decision, 2026-12-10); each Terminal session and opened pull request (`#N`, leaving Review for local diff review; maintainer decision, 2026-12-06) gets its own tab, with `+` and the empty panel's launcher listing every tool (letters for six; B adds a Browser page). A tab moves to the bottom panel and back, and the panel splits in two side by side, never with two pages of the Browser together (maintainer decision, 2026-12-05). Environment stays at the header's end; the bottom-panel (left) and side-panel (`Mod+Shift+B`, right) toggles sit there when hidden and move to the open side panel bar's trailing edge (maintainer decision, 2026-12-06); Project actions stand in the header. A pull request opened as a tab works with or without a thread in view.
- The side panel's bar ends with Maximize panel, before the panel toggles, while a tool is open: it covers the thread column, the bottom panel and Environment's card, keeps the sidebar, and is never stored. Restore, Show bottom panel, Hide side panel, another thread or a reader, the last tool closing, and a narrow window each end it; the narrow sheet has no button, and there is no shortcut (maintainer decision, 2026-12-10; [Workspace: Right dock and bottom panel](workspace.md#right-dock-and-bottom-panel)).
- Each Browser page keeps the page it opened or was given, and only the thread's shared page, the one the agent's Browser tool uses, is shown in at most one page. A page names itself to the dock as soon as the host opens it, and the dock waits for pages still opening, so the host's announcement of that page opens no second page (maintainer decision, 2026-12-04). Detail: [Workspace: Right dock and bottom panel](workspace.md#right-dock-and-bottom-panel).
- A native Browser page leaves the window only while a menu, popover or dialog actually overlaps it, a drag holds the pointer or a backdrop covers the window, and while it is away the pane shows the page's last picture, a display-only capture from the window's own host (maintainer decision, 2026-12-05).
- The side panel's tabs are the pane tabs' recipe, 28px at a shared 196px shrinking to 112px, with a faint wash at rest and a brighter one with a hairline edge in front, instead of the 24px small-text tabs they were (maintainer decision, 2026-12-10; [Workspace: Side panel tabs](workspace.md#side-panel-tabs)).
- The Files tree draws each file by kind: TypeScript, JavaScript, data, style, document, image, shell, package, Git and plain source each take their own glyph, and under Colour alone their own palette hue, so a kind is never told by colour only; Mono and Increased contrast keep the muted ink, and the tool stays named Files (maintainer decision, 2026-12-10).
- The Tasks tool shows the newest task list from the thread's own view (maintainer decision, 2026-11-24).
- A saved layout never starts a new shell, and Git History stays read-only at every level, Plan included.
- Code Review stages, unstages and reverses only exact selected hunks; reversal confirms under the root writer guard, and a stale view never becomes a whole-file change. Review findings become an unsent draft, and only the person resolves a finding.
- Hand off is authorized exactly as export is. The Files tool opens files by host-minted reference, never a path.
- A file a Code thread's reply cites (a Markdown link to a path, or a path in inline code) opens in that thread's Files. The host places the path: inside the checkout it opens in the editor at the cited line; elsewhere on the host it opens read-only for a local window or a device the host's person paired at Full, any other caller is refused, the person's protected-files list refuses it for everyone (maintainer request, 2026-11-30), and under Strict a file outside the thread's checkout and extra folders is refused (maintainer decision, 2026-12-08).
- Vitals reads only what the host reports, never zero; a server Project's server is read for a local window or a device [Paired devices act as the person](#paired-devices-act-as-the-person) admits (maintainer decision, 2026-11-12).
- Artifacts lists the thread's Project's artifacts, scoped by the host (maintainer request, 2026-11-13).

Not built yet:

- Vitals of a server Project in a paired device's interface: the server answers the paired device; the paired client's view is a follow-up.
- Opening a file a Work or Chat reply cites: a cited path there stays its text.
- A rendered preview (HTML, Markdown, an image) of a cited file: Files shows its text, and a binary or oversized file as a notice.

Status: Partly built. Detail: [Workspace: Right dock and bottom panel](workspace.md#right-dock-and-bottom-panel), [Tool lifecycles](workspace.md#tool-lifecycles), [Side panel tabs](workspace.md#side-panel-tabs) and [Environment tool](workspace.md#environment-tool).

### Canvas in the thread

An agent-authored Canvas is drawn read-only inline or offered in the dock, and it belongs to the thread's own resolved scope.

- An inline Canvas gets no layout, plan, comment or action runtime, so nothing drawn there writes a version.
- A prototype starts only when the person presses Run, and Octant never moves focus into it.
- A thread whose binding the host cannot resolve is refused rather than given an assumed scope.
- A turn's Canvases sit inside its last reply (maintainer request, 2026-11-23).

Status: Built. Detail: [Workspace: Tool lifecycles](workspace.md#tool-lifecycles) and [Canvas: Presentation and schema versions](canvas.md#presentation-and-schema-versions).

### Device panes and disposable desktops

Device panes offer only actions the host supports, and input is a separate explicit approval.

- Allow input is a per-destination native approval; clicking the screen or a key button cannot grant it.
- Closing a pane does not shut down its device. A disposable desktop tab never reconnects by itself after a reload.

Status: Built. Detail: [Workspace: Tool lifecycles](workspace.md#tool-lifecycles).

### Routines and subagents

Agents may propose routines and delegate work, but only the thread's agent starts a subagent. A routine exists only through a person's confirmation, on the person's own request (active outside Strict on an unmarked thread, paused under Strict), or on the agent's own suggestion at Full access (maintainer decision, 2026-11-12) or outside Strict, paused below Full access (maintainer decision, 2026-12-07), active at Full access unless the person's Settings keep it paused (maintainer decision, 2026-11-25; [Routines](#routines), [Octant's own limits become settings](#octants-own-limits-become-settings)).

- In Chat, in Plan and under Strict, a proposed follow-up, and below Full access a proposed routine, waits as a Proposal card above the composer; dismissing declines. Outside Strict a Work or Code proposal is created at once and no broader than its turn: a follow-up or finish wait stores the turn's level, and running an existing automation still waits on the card unless it is in the thread's Project and its runs take the turn's level or less. A turn a paired device has answered or steered keeps the card. A routine's runs get at most the creating thread's access.
- An agent's request to pause or archive its routine waits as the same kind of card; dismissing keeps the routine.
- The Agents dock shows and controls subagents without starting them. A provider-started subagent reads "Started by <provider>" and has no managed controls (maintainer request, 2026-11-15); it offers Stop only while the running turn can stop that one alone.
- A subagent's model, summary and usage show only where the runtime reports them, never zero; the summary reaches the person, never the parent's context. A dependency is named only where the window may read that run.
- Subagents show in the transcript and Environment's Running group (active rows first with Stop in each active row's `…` menu, finished rows folded under Previous agents) as one summary per pane, with no separate tray above the composer (maintainer decision, 2026-12-06).
- A subagent Octant started opens as a thread of its own, in a pane beside its parent and never over it, since the host lets a window read a run only while a pane shows the parent: its brief, replies, tool steps (kept as bounded conversation entries) and the person's notes, live, with the normal composer steering a running one and continuing a finished or parked one through Resume with the message; a run held before it starts takes no message, a provider-run one is read only, and Thread info lists the thread's subagents (maintainer decision, 2026-11-26).

Not built yet:

- Stop for a provider-started subagent on Codex and ACP agents: those drivers have no `stopChildAgent` and report it unsupported; Claude and OpenCode have it.

Status: Partly built. Detail: [Workspace: Routines](workspace.md#routines), [Subagents](workspace.md#subagents) and [Environment tool](workspace.md#environment-tool).

### Boards and pull requests

Work and Code have server-authoritative boards. Chat has none, and an agent cannot mark any thread Done.

- Cards cannot be dragged between columns. A person marks a Work thread Done and Reopen undoes it; a Code thread reaches Done by its delivery target or a person's override (maintainer request, 2026-11-12).
- The pull request list is a cached host-local snapshot; board queries never call the forge, which is reached only by explicit refresh, the Pull requests page's first fetch or a per-Project opt-in cadence (off by default).
- The Pull requests page's first visit with no cached check fetches once per window session, as Refresh does and under the same conditions; later visits read the cache (maintainer decision, 2026-11-29).
- The Pull requests and Issues pages share one list and reading pane (maintainer request, 2026-11-12; maintainer decision, 2026-11-21). The Auto-refresh and Agents may merge switches keep their server enforcement. Issues ask for no further GitHub access.
- A thread lists every pull request it worked on (maintainer decisions, 2026-11-23). A pull request or issue a thread's tool calls wrote links the thread, by exact identity only; linking starts nothing (approved 2026-11-24). A tool call's read of one pull request it names links the thread too, a bare number in the thread's own repository; a list or a search links nothing, and neither does reading an issue (maintainer request, 2026-11-30). A thread that only read a pull request is listed with it but is not its worker: the second-model reviewer and the failing-checks follow-up pass it over until it writes to the pull request.
- An open pull request's next step is one action, and Merge confirms the method (maintainer decision, 2026-11-24).
- A pull request's own page opens with its header (state, repository and number as a link to GitHub, the actions, the title, the author and age, and the branch line with the diff size), then the tab bar with the checks said in words at its right, then the facts as short icon rows beside the description, which can be folded (maintainer request, 2026-12-10). Detail: [Workspace: Pull requests and issues](workspace.md#pull-requests-and-issues).
- A sidebar row's third line reads as counted marks, the first pull request, its stack's size, and one issue chip with the thread's issue and how many other issues it wrote to ("OCT-7 +2"; one chip since 2026-12-07), all from the navigation entry with no forge or tracker call (maintainer decision, 2026-11-26).
- A row's details card names at most five issues with the rest counted, as facts: those the thread is linked to first, marked Linked, then the others it wrote to, one line for an issue that is both, from the navigation entry with no forge or tracker call (maintainer decision, 2026-11-26).
- A person's journaled unlink wins over all linking evidence (maintainer decision, 2026-11-24). A routine and an agent grant may not unlink; a device may as [Paired devices act as the person](#paired-devices-act-as-the-person) allows (maintainer decision, 2026-11-25).
- Stacks are derived from the cached snapshot and never ask the forge (maintainer decision, 2026-11-25). The phone's pull request detail shows the layers and offers Merge stack on the bottom layer.
- A Project's pull requests live on its repository's GitHub host; a signed-out host quiets its own Projects alone, and a recognised host with no usable `gh` profile is connected and signed out, its view naming `gh auth login --hostname HOST`. Links open on that host, and none points at github.com before the host is known. A fork's remotes on one GitHub host keep the Project on that host. A Project whose remote names a host that does not connect asks no forge at all and is named in no sign-in line (maintainer decision, 2026-12-07). Detail: [Pull requests: Forge host](pull-requests.md#git-and-pull-requests).
- Line notes are window-local and sent to a linked Code thread as one ordinary follow-up; nothing is posted to GitHub (maintainer decision, 2026-11-21). Notes on a pull request whose author is not the signed-in `gh` login, or is unreadable, mark the thread as having read outside content.
- Every pull request row, chip, hover card, tile, inline mention and page header shares one `OctantContextMenu` right-click (and `…`) menu: Open in side panel (`#N` tab), Open as a tab (standalone `code-pr` tab), Open in Browser (disabled only in Chat), Open in system browser, Copy link, and Unlink from thread when linked in view (maintainer decision, 2026-12-06).
- Thread text recognises connected Project pull request URLs and held `owner/repo#N` or bare `#N` tokens as quiet chips with local-data hover cards and the shared menu, making zero network calls and never linking a pull request to the thread's journal (maintainer decision, 2026-12-06).
- Opening a pull request paints held facts on the first frame, keeps held content visible while refreshing with still placeholders and target-scoped remote caching, and styles GFM Markdown prose with raw HTML disabled and no Checks tab (maintainer decision, 2026-12-06).

Not built yet:

- Pull request and issue references from the OpenCode, ACP and Pi adapters: only the Claude and Codex adapters report them.
- The host in the details card: deferred.
- Stacks on board cards and in the Project's list in Environment: deferred.

Status: Partly built. Detail: [Workspace: Boards and integrations](workspace.md#boards-and-integrations), [Pull requests and issues](workspace.md#pull-requests-and-issues) and [Sidebar](workspace.md#sidebar).

### Active work across computers

The Agents page opens on everything not Done on every computer the window already reaches, in the Board's words (maintainer request, 2026-11-25). Bots are not part of it (maintainer decision, 2026-11-25).

- A host answers only for itself, with threads the asking window or device already lists there, under [Paired devices act as the person](#paired-devices-act-as-the-person). No host or hub makes a row for another.
- A computer that does not answer is named unreachable, with no rows. The list follows the sidebar's Environments filter (maintainer decision, 2026-11-26).
- Reads run over sessions already held, with no timer and no journal event.

Status: Built. Detail: [Workspace: Active work](workspace.md#active-work) and [Architecture: Security and authority](approvals.md#pending-requests-and-turn-decisions).

### Threads from issues and repositories

A thread or Project can start from a forge issue, a tracker issue or a cloned repository. A Code thread is linked to its issue, and writes back only through [linked issues](#linear-project-mapping-and-reads-for-code-agents).

- Creating from an issue attaches its identity and writes nothing to the tracker; the server reauthorizes, frames redacted text as external content and journals the ingestion.
- A local window, or a device [Paired devices act as the person](#paired-devices-act-as-the-person) admits, may start a Work or Code thread with a labeled text handoff from a provider session in its Project (maintainer decision, 2026-11-12). The server resolves scopes and refuses foreign folders and symlink escapes; clients supply no paths.
- This import never adopts natively and never clones the unverified native writer ([Key providers run as themselves](#key-providers-run-as-themselves)).
- Cloning discovers all signed-in `gh` profiles (`github.com` and connected Enterprise hosts, with live viewer-login verification for non-active profiles so keyring fallback never substitutes another account), supports selecting and cloning up to 50 repositories in one confirmed batch with shared or per-repository host-issued destination folders and custom subfolder names, adds cloned repositories as Code Projects by default with an explicit disk-only option (`issueBinding: false`), verifies staged node identity and host-pinned origin without overwriting, and works from local windows and host-person-paired Full devices including the phone app while refusing hub-introduced devices, restricted pairings and agent grants (maintainer decision, 2026-11-28).
- An issue a person or agent links to a Code thread on an Enterprise Project lives on that Project's host: the link records the host when it is not github.com, two links are one issue only when host, owner, name and number match, and write-back uses that host. A typed reference is on the Project's host; a pasted issue address on its own connected host. A thread started from an issue reads and links it on the Project's host only when it is the Project's own repository, otherwise on github.com, where the picker lists it (approved 2026-12-08). Detail: [Pull requests: Forge host](pull-requests.md#git-and-pull-requests).

Not built yet:

- Starting a session handoff in a paired device's interface: the server policy is built; the paired client's control is a follow-up.

Status: Partly built. Detail: [Workspace: Boards and integrations](workspace.md#boards-and-integrations).

### Thread usage figures

Every thread shows what it used, worded by one shared module, at the top of its [Thread info](#thread-info) panel, never under the composer.

- An unreported figure is absent. A cost says "est." unless the provider reported it.

Status: Built. Detail: [Workspace: Context and usage](workspace.md#context-and-usage).

### Local-server stop authority

Octant stops a local server only when it can prove the server belongs to a live terminal it tracks.

- An exited shell, a reused PID or missing evidence leaves a leftover that needs confirmation. Editor provenance labels never grant stop authority.

Status: Built. Detail: [Workspace: Local-server ownership](workspace.md#local-server-ownership).

### Thread recaps and notes

A thread has a person-visible recap of what it asked, did and left open, and the person may keep notes on it (maintainer decision, 2026-11-14).

- The host reads the recap from the transcript under the thread's open authority; no model writes it, so it goes to no provider.
- Notes are the person's journaled text; the host refuses a note from an agent or itself, and a note reaches the agent only when the person inserts it.
- Neither changes the thread's authority, level or Done.

Status: Built. Since: 2026-11-14. Detail: [Thread view: Thread recap and notes](thread-view.md#thread-recap-and-notes).

### Reserved keybindings

A remapped shortcut never runs alongside, or instead of, undo, redo, the clipboard or Select All.

- Settings › Keybindings refuses a global action on those chords; a saved override on one is reported and the default applies.
- Zen's default chord is Mod+Alt+E, and reply detail's cycle is Mod+Alt+R (maintainer decision, 2026-12-07; Zen was Mod+Shift+E from 2026-11-24). On Apple hardware Command+Option with a letter is read from the physical key.
- Navigator's default chord is Mod+Alt+A, and it answers in a text field (maintainer decisions, 2026-11-30 and 2026-12-07).
- The composer's pickers open from the window on Mod+Shift+M (model), Mod+Shift+E (effort), Mod+Shift+A (access), Mod+Shift+X (worktree) and Mod+Shift+G (branch), on the composer in front, except from the code editor, a terminal or a Browser page; the person still picks. Dictate moves to Mod+Shift+D (maintainer decision, 2026-12-07).
- Settings › Keybindings also lists, under Composer, the other send, send the first queued message now, edit the last queued message, the two effort steps (unbound by default) and the open model picker's provider steps. Composer chords may hold Enter with Mod or Alt; plain Enter is never remappable. When-clauses and a keybindings file on the host are not built (maintainer decision, 2026-12-07).
- Thread search's default chord is Mod+Shift+K, listed last; the command palette keeps Mod+K (maintainer decision, 2026-12-04). It answers in a text field but not in the code editor, which deletes a line with it.

Status: Built. Since: 2026-11-24. Detail: [Workspace: Reserved keybindings](workspace.md#reserved-keybindings).

### Navigator panel

Navigator is one host-owned conversation, shown with the Chat thread workspace as a primary thread in the main workspace by default and addable as a thread dock tab bound to that thread's context (maintainer decisions, 2026-11-30, 2026-12-01, and 2026-12-07).

- By default Navigator opens in the main workspace stage at every window width, using the full centered thread column while keeping the sidebar and icon rail in place; closed, it only hides so its conversation keeps following a reply and reopens where it left off. Navigator can also be added as a tab in any thread's side dock (from the `+` launcher's **Bots** group, establishing the seam future bots share), automatically binding that thread's context chip (maintainer decision, 2026-12-07).
- The account menu offers Navigator in every window that has one, before a model is chosen too; Navigator then centers a setup card with the model chooser in place, and never picks a model itself.
- Opening Navigator creates the conversation if the host has none and puts it on the configured model; the composer offers no other model.
- A turn is an ordinary Chat turn on that thread. Navigator has no command that changes app state.
- Navigator's model sees the person's open Work and Code threads through the read operations of `octant_threads`, as [Messaging and sibling threads](#messaging-and-sibling-threads) says.
- Navigator steers and changes settings only by asking: `octant_navigator` raises a card for a message into a thread, a stop, or a change to an app setting, and only the person's confirm acts, as their window, through the thread's own send or Stop or the shell's settings command (maintainer decision, 2026-12-01).
- The settings Navigator may read and ask to change are a closed list for appearance and thread behaviour; access levels, limits on agents, grants, provider launch settings, updates, modes, the profile and its own model stay with the person in Settings.
- Navigator shows a thread or a Settings page in the window that sent its turn, with no card, because showing changes nothing (maintainer request, 2026-12-01), stepping out of Navigator's workspace view to show it.
- Navigator starts threads only by asking: the card names each thread's Project, title and first message, up to four, and a confirm starts them in order on the mode's default model at the level a new thread in that Project gets; one that cannot start is reported while the rest start, and nothing is retried. Navigator names no model and no level (maintainer request, 2026-12-01).
- The window that confirmed a start or a message follows those threads in a Following list, the newest eight, held in memory; **Report back** sends a request for a report as the person's own turn. Navigator takes no turn of its own (maintainer decision, 2026-12-01).
- When opened as a thread dock tab, Navigator's composer offers that thread as a chip, sent as a `#thread` mention unless removed, within the per-turn mention limit; a Settings page or a Project is not offered (maintainer decisions, 2026-12-01 and 2026-12-07).
- On Zen's desk a waiting thread on this computer in Navigator's list can be pinned to the desk through the desk's own pin.
- Following up with a turn of Navigator's own and acting without a card under an access level are the [Bots](#bots) decision and are not built.
- Navigator is one surface with the caret in its composer; its head holds its round face, its name, read replies aloud, Change model and Close, and the thread menu is not offered.
- The head names the model and says when a reply is on its way. Above the conversation Navigator shows what is waiting and in progress on every computer the window reaches, from the facts the Agents page reads, drawn by the window.
- Navigator's composer takes `#thread` mentions under the composer's ordinary reach.
- Navigator, the lead bot, sits anchored in the lower icon rail directly above the account face and its usage ring (leaving Home first at the top); its icon opens and closes Navigator's workspace view, and its status badge says, in the [Bots](#bots) status words and in its accessible name, the count of asks waiting on the person, a reply on its way, a reply that failed, or a reply that ended while it was closed (maintainer decisions, 2026-12-01 and 2026-12-07). It shows only what this window saw.
- In Zen the Navigator panel docks at the desk's left edge and a wall stands beside it.
- The command palette's Open Navigator opens it and the Navigator chord opens and closes it; inside Zen both open Zen's Navigator panel on the same conversation. The palette opens on Zen's desk too, and a command that acts on the workspace leaves Zen first (maintainer request, 2026-12-01).
- Navigator's move to a Work conversation as the lead bot is the [Bots](#bots) decision and is not built.

Status: Built. Since: 2026-11-30. Detail: [Workspace: Context and usage](workspace.md#context-and-usage).

### The Zen desk

Zen is the desk for following several threads at once, from any mode, beside their terminals, a browser, a canvas and notes (maintainer decision, 2026-11-30).

- The account menu, the command palette and Settings › Keybindings name it the Zen desk.
- Its ground, pictures and timer are how the desk looks, not what it is for.
- Every pane on the desk is clear glass: the ground reads through it blurred and brightened, with one outline at the ink's 20%, stronger than the card's hairline, which was lost over a picture (no lit rim; maintainer decisions, 2026-12-09), a sheen and the desk's largest corner radius. The desktop app's window draws no backdrop filter, so there a pane paints the ground behind itself, the application's picture or photo included, and keeps the dense fill over a drawn ground, an ASCII print or a picture it cannot read ([Design system: Translucency](../../DESIGN.md#translucency)).
- What the assistant may do to a space is the [Zen assistant tool](#zen-assistant-tool) decision.

Status: Built. Since: 2026-11-30. Detail: [Workspace: Zen](workspace.md#zen).

### Turn rail

A long thread in Chat, Work and Code has a rail of marks beside its transcript, one per loaded turn, that previews a turn and jumps to it (maintainer request, 2026-12-09).

- A person's message opens a turn; each mark previews the prompt and the start of the reply and, when chosen, puts the turn's top in view and stops following new output.
- The rail shows only with two or more turns loaded, a transcript taller than its frame and a gutter of at least 44px, so it never lies over the text.
- It is one tab stop: the arrow keys, Home and End move along it, Enter jumps, and each mark is named by its place ("Turn 3 of 12").

Status: Built. Since: 2026-12-09. Detail: [Thread view: Turn rail](thread-view.md#turn-rail).

## Start screen

### New thread

New thread holds only what starts a thread: the question, the composer, the mode's suggestions and a foot line of counts with the way to Home (maintainer decision, 2026-12-03).

- No list, card, tile or activity panel stands on it; what waits and what is working are on Home.
- Chat, Work and Code share one column that starts a fixed distance below the sheet's top, so New thread, choosing a Project, switching mode or anything under the composer moves nothing (maintainer request, 2026-11-16).
- Suggestions are one row of plain chips that keep their room once the person types (maintainer request, 2026-12-03). The foot line keeps one height and centres the full run with strong-ink counts beneath the composer (maintainer decision, 2026-12-06).
- While the composer loads, New thread draws its own outline from start-up styles.
- A start screen has no dock ([Right dock and thread tools](#right-dock-and-thread-tools)).
- New thread opens a searchable list of the mode's Projects: current Project first, then No project (Alt+Mod+N), then remaining Projects (Mod+1 to Mod+9), and Add project… at the bottom; Enter picks and Escape opens the ready draft screen directly (maintainer decision, 2026-12-07). Picking opens a ready draft whose question names the Project as its own picker, with Environment as its one tool. New thread returns to a draft that holds words instead of listing.
- A draft with words is kept until it is sent or discarded, listed in the sidebar's Drafts, and survives a restart. Save draft, beside Send or Mod+S in the draft's composer, keeps it and opens a new one; Discard is in a Draft row's menu and the draft's own, and asks unless the draft is empty. Drafts stay on the client: no thread, worktree or journal event exists before Send (maintainer decision, 2026-12-05).
- A link (`octant://code|work|chat/new`, `/thread/<id>` or `code/pull?repo=…&number=…`, with `prompt` and optional Project, repository, branch, provider and model) opens a draft or fills a composer for the person to review and never sends; replacing words asks first, hidden characters are removed and counted, the provider and model hold for that draft only, and every composer and sent message offers Copy prompt link (maintainer decisions, 2026-12-07). Detail: [Workspace: New thread and Home](workspace.md#new-thread-and-home).

Status: Built. Detail: [Workspace: New thread and Home](workspace.md#new-thread-and-home) and [Start screen: New thread](start-screen.md#new-thread).

### Needs you across surfaces

Waiting requests appear on several surfaces from one host list, at a local window or on a device the host's own person paired (maintainer decision, 2026-11-12). Home's Needs you, the Inbox and the phone list every waiting ask (maintainer decision, 2026-11-13; maintainer request, 2026-11-22).

- Every surface answers through the mode's own command; the desktop menu bar only opens threads.
- The phone answers memory and routine asks only from a device [Paired devices act as the person](#paired-devices-act-as-the-person) covers (maintainer request, 2026-11-22); any other session sees no buttons.
- A waiting service offer opens in the local window whose turn raised it, never in a substitute window.

Status: Built. Detail: [Start screen: Needs you across surfaces](start-screen.md#needs-you-across-surfaces) and [Workspace: Inbox page](workspace.md#inbox-page).

### Home board

Home is a page of its own, a board of widgets the person arranges, the same in Chat, Work and Code; it only reads (maintainer decisions, 2026-12-03 and 2026-12-04).

- A tile's box follows from its size (Small, Wide, Large) and the board's width alone, so it is the same while loading, empty and full; nothing is added or removed while the page is open but by the person.
- No frosted or glass cards: tiles are the in-page card, unblurred, on the veil. Every state is drawn in place, and failed is never drawn as empty.
- A widget names one read from a closed list Octant owns; Home adds no authority, write path or polling cadence, and adds only one bounded, local-only host Git read (`GET /api/code/branches-to-push`, zero network calls, local window only) for **Branches with work to push** (maintainer decision, 2026-12-06). Answers, Stop, Continue, Clone, Push and Start a fix use existing commands and surfaces; a row that starts work only opens New thread.
- A window that puts back no thread opens Home when the host has threads, New thread when it has none (maintainer decision, 2026-12-04).
- Customize arranges in place; the gallery offers Octant's eighteen widgets (including **Your repositories**, **Branches with work to push**, **Routines due today** and **Pinned threads**, leaving the default board unchanged; maintainer decisions, 2026-12-05 and 2026-12-06) and enabled plugins' data-only `home-widget` components. The board is `homeCards.board`.
- This week counts from journaled facts or the GitHub account's bounded history and names its source.
- An Enterprise Project's repository is read for This week on its own host, as the account `gh` is signed in as there, with no github.com sign-in needed, and its rows carry the host in their ids and link to it, after a restart too. A host with no sign-in leaves its repositories out of a partial view that names it with `gh auth login --hostname HOST`, rows or none; a Project on a host that is not GitHub's changes nothing, and an exported token does not stop the read (approved 2026-12-08). Detail: [Pull requests: Forge host](pull-requests.md#git-and-pull-requests).

Not built yet:

- A person's own widgets, made with **Make a widget** or pinned from a Canvas block, and the gallery's Yours section: a follow-up to the board (maintainer decision, 2026-12-04).
- Stating a plugin widget's read when the person trusts the plugin.

Status: Partly built. Detail: [Start screen: Home](start-screen.md#home), [Workspace: New thread and Home](workspace.md#new-thread-and-home) and [Plugin boundaries](plugin-boundaries.md).

### First-run setup

First run is one calm dialog: it asks for providers, a Project folder, a model and a mode, leads with the providers that work, and never states a fact its rows contradict (maintainer decision, 2026-11-26).

- The Providers step opens with one sentence, with what first run enables behind **More**; its summary names the providers that work.
- Providers that can answer lead, then installed ones that are off, then the rest; past five rows they fold behind **Show N more**. Rows hold their places once the person has used a switch.
- A row is the provider's mark and name, one state line and its switch, whose accessible name states both. Not installed is said only when the scan searched for the provider and did not find it.
- A Not installed Claude Code or Codex row offers **Install** with what runs and from where, and **Stop** while it runs; once installed, first run looks again, so the scan points the provider at the new runtime, then switches the row on ([Runtime updates](#runtime-updates)).
- The dialog scrolls as a whole when a step outgrows it; nothing inside the card has its own scroller.
- A rail check means the person moved forward from the step and its answer is held; any other step shows its number.

Status: Built. Since: 2026-11-26. Detail: [Start screen: First run](start-screen.md#first-run).

### First-run provider folder scan

On first run, the Project step lists folders the person already used with Claude Code, Codex, OpenCode and Pi, through a bounded host-side read-only scan, and imports the ticked ones as Code Projects in one click through the existing Project create path and folder receipts.

- The scan writes to no provider's files, sends nothing off the machine, and sends the renderer only opaque window-bound IDs and credential-free labels.
- Discovery grants no authority. Strict hides the scan and refuses import, on the server and in the UI.

Status: Built. Since: 2026-11-21. Detail: [Start screen: First-run provider folder scan](start-screen.md#first-run-provider-folder-scan).

## Canvas

### Canvas delivery and the closed block catalogue

An agent delivers anything the person will keep, share or return to as a Canvas, built from a closed, version-gated block catalogue.

- The delivery test is the answer, not the verb; when in doubt the agent makes the Canvas rather than asking.
- Findings with numbers, a trend or a comparison lead with an inline Canvas summary, which stays typed blocks and static designs, never agent-written HTML with script or network (maintainer request, 2026-11-23). A visual review leads the same summary with its screenshots (maintainer request, 2026-12-03).
- At schema version 33, a chart adds a unit, a horizontal orientation, a log scale, up to four reference lines whose flagged bars take the line's tone, value labels, and grouped-bar callouts; a metric adds a target; and an image block draws a kept copy of a screenshot or a Browser capture with a title and a badge, so an inline summary draws a benchmark against its budget and a review's screenshots in typed blocks (maintainer request, 2026-12-03). A share keeps version 20, drops the chart and metric fields, and carries an image block's picture with its badge and title in the caption.
- An agent names a screenshot by a file in its thread's folder; the host keeps a copy with the Project, named by SHA-256 outside the journal, so the picture outlives the file and the worktree, and sweeps copies no Canvas names at start and after a purge. An inline Canvas shows whole up to 2,000 px, raised from 1,200 px so a summary's screenshots are not faded (maintainer decisions, 2026-12-03).
- A document that declares an older schema version but carries a newer block is refused as a future version.
- Diagrams are bounded and re-checked by domain policy before they persist or render; boards embed no third-party canvas engine and run no markup or script.
- A bounded Mermaid subset becomes typed blocks with no new dependency and no Mermaid renderer; styling is dropped, and a diagram outside the subset is refused with a typed reason and keeps its source as a code block (maintainer decisions, 2026-11-12 and 2026-11-13).
- At schema version 31, the catalogue adds `video` and `spreadsheet` blocks (deterministic zero-eval formulas, linked charts, bounded CSV/TSV/XLSX IO with outside-content marking), safe Markdown in `rich-text`/`callout` with inline editing, heading outline, DOCX/PDF export, targeted `blockEdits`/`spreadsheetEdits`/`mockupEdits` (three-way merge), stateful `FlowPlayer` scenarios, and persistent named `CanvasDirection` branching with selective adoption (maintainer request, 2026-11-28).
- At schema version 32 (share schema version 20), static `design` blocks add per-frame `customSize`, `fonts` declarations (Work/Code Project `.woff2` files and host-cached Google Fonts, stripped from shares), atomic `designEdits.frameEdits` layer patching, bounded preview geometry measurements, lazy-loaded Design Studio artboard editing, live Agent editing presence, and one-click conflict-previewed Restore before this turn on thread cards (maintainer request, 2026-11-29).
- At schema version 34 (share schema version 21), the catalogue adds the typed `map` block (bounded markers, polylines/routes, zoom/pan, deterministic offline Web Mercator vector projection, stop list, disclosed Data table, and opt-in host-proxied OpenStreetMap tiles via `/api/canvas/map-tile` for host-person sessions only), adds the `route-itinerary` recipe, and admits `map`, read-only `plan` summaries (editing and Start stay in the sidebar), and compact `choice` blocks inline in threads (maintainer request, 2026-12-05).

Status: Built. Detail: [Canvas: Agent tool and recipes](canvas.md#agent-tool-and-recipes), [Presentation and schema versions](canvas.md#presentation-and-schema-versions), [Diagram boards and comments](canvas.md#diagram-boards-and-comments) and [Unified Artifacts, rich documents, spreadsheets, and interactive design](canvas.md#unified-artifacts-rich-documents-spreadsheets-and-interactive-design).

### Canvas preview

The agent's `preview` returns typed layout warnings and a picture drawn in a no-network headless browser.

- A model that accepts no images, or a host with no browser, still gets the warnings and a sentence saying why no picture was taken.
- A Canvas read or previewed by another thread carries its outside-content mark to the reader.
- The tool step keeps a reference to the version it drew, never the picture, and the opened row draws it under the window's own Canvas authority (maintainer request, 2026-11-23), always comparing Project image files against the version's recorded digests even on the newest version (maintainer decision, 2026-11-28).

Status: Built. Detail: [Canvas: Preview and placement in the thread](canvas.md#preview-and-placement-in-the-thread).

### Designs and prototypes

A design is the author's own markup in sandboxed frames. A design that runs script is a prototype with no route out unless the person allows the network for that Canvas.

- No frame has both `allow-scripts` and `allow-same-origin`, and a static frame never gets `allow-scripts`. Design markup loads nothing remote and links only to fragments.
- A prototype runs only on Run. Allow network is off by default and only the person sets it, at a window or on a device the host's own person paired; agents, routines, hub-introduced and restricted devices are refused (maintainer decision, 2026-11-12).
- With it on, a page on the host's machine reaches public addresses only through the host's filtering proxy, under a short-lived renewed token (maintainer decision, 2026-11-13). In a browser on another machine the prototype is not network-contained, and says so.
- Sharing design markup needs the person's acknowledgement that it leaves as written.
- Locally authored versions declaring Project image files record their SHA-256 digests (never image bytes) in a separate per-Canvas aggregate (`canvas-version-images`, purged with the Canvas); the newest version keeps drawing live files while superseded versions (and preview miniatures even on the newest version) withhold changed files as `changed`, and unrecorded versions (pre-existing, carried-in, or replica-adopted) draw live files labelled `"Project images are shown as they are now"` (maintainer decision, 2026-11-28).
- Static `design` frames open in a lazy-loaded Design Studio artboard (`sandbox="allow-same-origin"` alone, never `allow-scripts`) — rendered directly inline inside the Artifacts pane when a single static visual `design` block is open, and launchable as a blank `"design-studio"` Artifact beside a thread from the Artifacts library, Command Palette, or thread Artifacts dock — with Layers, Inspector, bundled offline variable fonts (`Fraunces`, `Plus Jakarta Sans`), Project `.woff2` confinement, and host-side Google Fonts download and local caching (`fonts.googleapis.com` / `fonts.gstatic.com` allowlist, redirects refused, `wOF2` verified; zero network from inside any frame) (maintainer request, 2026-11-29). Owed live check: rendered QA of Design Studio editing, Google Fonts download/cache, and live agent co-editing in the desktop app.

Not built yet:

- The Allow network switch on the phone: the phone has no screen for it yet.

Status: Partly built. Detail: [Canvas: Design block](canvas.md#design-block) and [Canvas: Allow network](canvas.md#allow-network).

### Boards and comments

Diagram and flow boards are editable by a local person, and comments are journaled facts the host stamps itself.

- A drag or nudge is journaled as a new immutable version with the host's own actor; a stale drag is refused.
- A window on this host or a device the host's own person paired edits boards and comments; a hub-introduced device is refused (maintainer decision, 2026-11-12; [Paired devices act as the person](#paired-devices-act-as-the-person)).
- Send to agent queues a turn under the thread's own authority. The tool rail and drawn marks (areas, pen lines, notes) only choose a comment's anchor: they journal nothing and add no command, route or authority.

Not built yet:

- Board editing on the phone: the paired browser offers it; the phone screen is a UI follow-up.

Status: Partly built. Detail: [Canvas: Diagram boards and comments](canvas.md#diagram-boards-and-comments).

### Choices answered in a Canvas

A `choice` block asks the person a question inside a Canvas, and their answer goes to the Canvas's own thread as their own ordinary message.

- The block has no question limit; only the inline `ask-user` questionnaire keeps its four-question ceiling, and agents are told to use a choice block whenever they need more than four answers.
- Only an explicit Send enqueues the answer on the owning thread's message queue, under its existing authority. It is never a host-initiated turn or an approval.
- Compact choices (at most 4 questions, no sections, at most 8 options per question) may also render and answer inline in their owning thread — single-question choices without option descriptions as a compact quick-reply pill bar beside explicit Send — verified against the Canvas's provenance, while longer or sectioned decision forms stay in the sidebar (maintainer request, 2026-12-05).
- Where no thread can take the answer (a paired client, a share, an export, an older version and the like) the block reads only, with a reason. HTML design frames gain no submission ability.

Status: Built. Since: 2026-11-11. Detail: [Canvas: Choice block](canvas.md#choice-block).

### Decision forms in a Canvas

A `choice` block is also how an agent asks for many decisions at once: sections, notes, answers saved as they are made, an accept-recommendations action, and a `read` that returns the answers.

- It follows [Choices answered in a Canvas](#choices-answered-in-a-canvas) for when agents use it.
- Answers are journaled facts the host stamps as the local person, not document versions. No agent operation writes an answer, and a paired client reads and cannot write.
- Send answers wakes the agent through the thread's message queue and is never an approval. Accepting recommendations never replaces an answer.
- Shares, public links and exports never carry answers or notes; artifact sync carries them across the person's own computers.
- Owed checks: rendered QA of a 24-question form, and a real-provider smoke of an agent building and reading one.

Status: Built. Since: 2026-11-12. Detail: [Canvas: Decision forms](canvas.md#decision-forms).

### Canvas shares and exports

A share names its Project and is judged against it.

- A Chat thread's Canvas outside every Project is shared only through the export destinations, which a window in Chat is offered as for any Canvas (maintainer request, 2026-11-12).
- A share that declares an older version but carries a newer block is refused. Action blocks and source ids never leave, and exports carry no tags.

Status: Built. Detail: [Canvas: Shares](canvas.md#shares).

### Artifact library and tags

The Artifacts library is host-wide across Projects: the deliberate exception to per-window Project read scoping.

- The server decides the library's scope; a paired device is clamped to the Projects its catalog allows.
- Tags are the person's own host-local labels. They never enter a Canvas version, a share, an export or sync.
- A device the host's own person paired changes tags, reads a Claude page snapshot and copies one into a Canvas as a window does (maintainer decision, 2026-11-12; [Paired devices act as the person](#paired-devices-act-as-the-person)).
- The library lists the pages threads published through Claude's `Artifact` tool, built from the journal alone, so only pages published from Octant appear (maintainer decision, 2026-11-16), and unifies Canvases, generated images, and generated videos under one **Artifacts** dock and library with host-local tags and authority-checked playback (maintainer request, 2026-11-28).
- Snapshot reads and Copy into Canvas run under the publishing thread's own read check, in its Project and mode, through [HTML import](#html-import).

Not built yet:

- Tag changes, snapshot reads and Copy into Canvas on the phone: the paired browser offers them; the phone screen is a UI follow-up.

Status: Partly built. Detail: [Canvas: Artifact library and tags](canvas.md#artifact-library-and-tags).

### HTML import

A person can bring one HTML page into a new Canvas. The import adds no authority and no network egress.

- It runs under the create path's authority, from a local window or a device the host's own person paired (maintainer decision, 2026-11-12). The host checks a paired request's named mode and Project before journaling the create as the device.
- Scripts, remote assets, external links and form destinations are taken out and reported. The Canvas is marked outside content for every later reader, and its title is what the person typed.

Not built yet:

- A paired device's plain Canvas create: not built, so **Import HTML…** stands alone in the paired Canvas tools.

Status: Partly built. Detail: [Canvas: HTML import](canvas.md#html-import).

### Canvas visual system

Charts, tables, mockups, designs and flow boards share one visual system.

- Hue lives on the mark, never on the chrome, and every mark pairs hue with a second channel. A block that cannot be drawn falls back to a plain reading and a table.
- A bar past a flagging reference line takes the line's status tone, and its reading, the legend, and the data table name the line in words (maintainer request, 2026-12-03).
- A mockup is inert. Octant never restyles a design's inside.

Status: Built. Detail: [Canvas visuals: Data visualisation](canvas-visuals.md#data-visualisation), [Mockups and designs](canvas-visuals.md#mockups-and-designs) and [Flow boards](canvas-visuals.md#flow-boards).

### Project design systems

A Work or Code Project's design system is a `DESIGN.md` in its folder. Every Work and Code turn follows the governing one, Canvas designs and typed blocks draw with its tokens, and a person can swap the design system a Project or a single Canvas follows (maintainer requests, 2026-11-10 and 2026-11-11).

- The file is the source of its content, never copied onto the Project record or journaled. Which file is the Project's own is the person's journaled choice.
- A window on this host or a device the host's own person paired may list, read, create, save or switch a design system; every other device session is refused (maintainer decision, 2026-11-12). A save replaces only the revision it opened, and no read or write follows a link.

Status: Built. Since: 2026-11-10. Detail: [Project design systems](design-systems.md).

### Public links

A public Canvas link is off by default and exists only through the person's explicit act.

- While the Settings switch is off no request reaches the service; turning it off keeps existing links revocable.
- A link is published only through the export approval card, which no agent tool reaches. A device the host's own person paired prepares, approves, updates and revokes as a window does; hub-introduced and restricted devices are refused (maintainer decision, 2026-11-12).
- A paired device reads a Canvas under thread read authority, never by switching the host's Project, and a refusal does not reveal whether the Canvas exists.
- The payload is a frozen copy with no host, Project, thread or source ids and no file contents, carrying only the images the document displays, each shown on the card (maintainer decision, 2026-11-22).
- The per-share owner secret lives in the credential broker, never in the journal. The service has no accounts and logs no IP address.
- The reference service is `apps/share`, self-hosted by each user; no service address is set by default and Ogard Labs operates no instance. Share schema version 19 and the service must be deployed before a release publishes it.

Not built yet:

- Publishing, updating and revoking a link from the phone: the phone has no screen for it (the paired browser offers them).

Status: Partly built. Since: 2026-10-20. Detail: [Canvas public links](canvas-public-links.md#off-until-the-person-turns-it-on) and [Publishing is the person's act](canvas-public-links.md#publishing-is-the-persons-act).

## Artifact sync

### Signed append-only replica entries

Artifact sync writes one signed, write-once entry per committed version or deletion, and reconciliation never overwrites.

- A bad signature, an unknown or revoked writer, or a content-hash mismatch is refused.
- Concurrent revisions keep both heads; a deletion is a tombstone that stays in the history.

Status: Built. Detail: [Artifact replica sync: Entries](artifact-replica-sync.md#entries) and [Store](artifact-replica-sync.md#store).

### Replica membership

Membership is a pure function of the pinned founder and the valid signed membership records.

- Only a strict ancestor can revoke a computer; a revoked computer's entries count up to its cut.
- A Full device may manage membership as a local window does ([Paired devices act as the person](#paired-devices-act-as-the-person)).

Status: Built. Detail: [Artifact replica sync: Membership, as wired today](artifact-replica-sync.md#membership-as-wired-today).

### Leaving a replica

A computer may leave a replica, the founder included.

- When the founder leaves, the computers it approved directly can never be revoked, and no computer can take over as founder.
- Leaving needs a reachable store, unless the person confirms leaving without it.

Status: Built. Since: 2026-10-14. Detail: [Artifact replica sync: Membership, as wired today](artifact-replica-sync.md#membership-as-wired-today).

### Artifact publish and pull

Every committed Canvas version is queued for publish through the share filter, and nothing is called while sync is off.

- An imported entry is never republished, and nothing backfills on its own: historical versions need a reviewed destination, explicit selection and consent.
- A synchronized deletion is a separate, confirmed tombstone; a local erase never publishes one.
- Comments and decision-form answers on carried Canvases use the same signed, share-filtered queue.

Status: Built. Detail: [Artifact replica sync: Artifact sync: publish and pull](artifact-replica-sync.md#artifact-sync-publish-and-pull).

### Store selection

Choosing the sync store is the person's act, at a local window or a Full device ([Paired devices act as the person](#paired-devices-act-as-the-person)); it is journaled and starts with sync off (maintainer decision, 2026-11-12).

- Choosing or changing the store turns sync off. A member of a replica cannot change the store's kind or location.
- Bucket keys live in the credential store and are never journaled.

Status: Built. Detail: [Artifact replica sync: Store selection](artifact-replica-sync.md#store-selection).

## Browser

### Browser captures

Only an explicit screenshot or recording is kept, and it stays with the thread.

- A capture is kept at a window or a Full device; other devices, the thread-less Project browser and a terminal CLI keep nothing. Whoever opens the thread as the person reads its captures and steps.
- The agent records one call with `record: true`; the person records from More (Record, from the pointer or the keyboard, or Shift on Screenshot) and stops from a toolbar Stop recording button; a recording the Browser stops on its own stops counting, says why, and is saved from the same button. A page has one recording, and the person's wins: their Record stops the agent's unkept, and an agent's recording while they record keeps nothing, each said to the agent in words (maintainer decision, 2026-12-08).
- A recording is a WebM video the Browser's own encoder makes (VP9, else VP8), at the page's own size and 30 or 60 frames a second (a Settings › Limits choice), up to the person's size limit (a Settings › Limits choice of 50, 100 or 200 MiB, 50 by default; a setting the person can lift, since it guards no hard line) with no length bound; a thread keeps as many as its capture setting allows. Plan admits a recording of reads; a recorded replay stays refused. Under Strict only, a recording skips credential, unchecked and off-origin pages. A Canvas design draws no video and says so. A resize that changes the page's size (or may, where the Browser cannot tell), another tab in front, or the size bound ends a recording, and it is kept under the page it showed then; a resize that changes no size leaves it running (maintainer decisions, 2026-12-07).
- A hand-off of the page to the person (sign-in or take-over) ends the agent's recording before the page is theirs, with Strict off too: the headless Browser keeps what came before with that ending; the desktop Browser, which cannot stop first, drops it and says so. A recording the agent left running ends with its turn and is kept; a failed encoder ends the video and says so (maintainer decision, 2026-12-09; [Recordings](browser-captures.md#recordings)).
- A kept recording's tile shows its poster: a small JPEG of its first kept frame (under Strict already frame-checked), stored beside the video and never journaled. A recording dropped at a hand-off or a Strict switch keeps none; one without a poster keeps the play mark alone (maintainer decision, 2026-12-09; [Strip](browser-captures.md#strip)).
- Bytes live under the data directory, never a Project; the journal holds metadata and a hash. The person sets how many a thread keeps (maintainer request, 2026-11-12). Captures leave the host only in the owner's thread or data export.
- Steps never keep typed text, field values or secret query values.
- "Pick element" keeps nothing, never reads form values or scripts, and marks the thread as holding outside content (maintainer decision, 2026-11-14). It names the React, Vue 3 or Svelte component and source a development build reports, by listing properties with no host code run in the page's world, within two Settings › Limits values; enters http or https child frames, in another process through the frame's own session; reads any http or https top page while a note keeps the origin check; and a sign-in field refuses it only under Strict (maintainer decision, 2026-12-07). Where a React 19 creation stack has no recorded frames, as on the desktop, a file and line are read from its stack text (maintainer decision, 2026-12-08). [Picking an element](browser-captures.md#picking-an-element).
- Proof reaches a pull request only when the person chooses "Include Browser proof". Screenshots are saved to a folder picked at a local window, never uploaded.

Not built yet:

- Attaching Browser proof from a paired device: the host reads the proof for a Full device, but the paired shell has no pull-request form.

Status: Partly built. Detail: [Browser captures](browser-captures.md): [What is kept](browser-captures.md#what-is-kept), [Retention](browser-captures.md#retention), [Proof](browser-captures.md#proof), [Recordings](browser-captures.md#recordings) and [Picking an element](browser-captures.md#picking-an-element).

### Browser for agents

The agent's Browser tool reads a page as an outline with element refs and acts by ref. The server admits every operation, and every provider gets the same tool.

- Refs live on the server; a stale ref is refused before the action runs. A credential field reads protected with no value.
- A Private page needs no site approval at any level and goes to any site, local ones included (maintainer decision, 2026-11-17). A profile page's site approval waits for the person on no clock (maintainer request, 2026-11-12).
- A Full device acts on every Browser surface as a window does (maintainer decision, 2026-11-12; [A paired device holds a Browser page](#a-paired-device-holds-a-browser-page)).
- Waits have no limit outside Strict; under Strict they take the Settings › Limits value (maintainer decision, 2026-11-19; [Octant's own limits become settings](#octants-own-limits-become-settings)). No dialog waits for a model turn (maintainer request, 2026-11-12).
- `sign-in` hands the page to the person with no expiry and widens no origin approval. Routine, subagent, terminal-grant and restricted device turns are refused it.
- A window or Full device manages flows; a routine may run but not save one. Flows are never exported or synced.
- The person's input reaches the page while the agent acts and is never dropped. **Take over** gives the person the page until **Hand back** or the agent's next call (maintainer decision, 2026-11-17).
- No password saving. A passkey a site makes lives in macOS (Octant's Keychain group or the system's passkeys), never in Octant's storage ([Passkeys in the Browser](#passkeys-in-the-browser)).
- The bounded script operation runs in Work and Code at Full access (maintainer request, 2026-11-12); below it a local Code or Work task asks for one exact-source permission, never remembered. Plan and credential fields refuse.
- An address the person types, at a window or a Full device, is their own browsing: its redirects are followed, a site a redirect reaches outside the approved origins shows only to the person, and the agent gains nothing there. A restricted or hub-introduced device's navigation keeps the approved-origin rule (maintainer decision, 2026-11-26). The headless Browser holds the typed sites (maintainer decision, 2026-11-17).
- A site the person types that the page does not admit joins that page's own sites, checked on the server, so the address loads in the same page; the agent may then act there, with a Project or Personal page's sign-in and no site approval. A redirect's final site is never added. A headless page that accepts a local server's own certificate gains no site; there the address replaces the page in the same tab, without the certificate exception (maintainer decision, 2026-12-04).
- Both Browsers refuse a page-started navigation onto this computer or its network before checking the allowlist or grants.
- A navigate replaces a page still loading: desktop stops that page, waits up to two seconds for it to stop, and refuses its own moves meanwhile, granting no site.
- Audits read the open page without changing it, and their results stay on this computer.
- A Project's threads each reach only their own page context, checked on the server.

Status: Built. Since: 2026-11-01. Detail: [Browser for agents](browser-agent-tool.md), from [Page snapshot](browser-agent-tool.md#page-snapshot) to [Bounded page scripts](browser-agent-tool.md#bounded-page-scripts), and [Workspace: Browser toolbar](workspace.md#browser-toolbar).

### Agent downloads

At Full access an agent's download is saved into `downloads/` of the thread's workspace as the action that started it answers. Below Full access it is held outside the workspace and saved only on the person's answer, unless the person turned on "Let agents download files".

- "Let agents download files" is off by default and set by the person (maintainer request, 2026-11-12). At Full access no download is held for a second call; the size cap, link checks and journal record stay, since none of them is a review (maintainer decision, 2026-11-13).
- Below Full access `download-save` asks; "Always allow" is remembered per site, workspace folder and profile, in Work and Code alike (maintainer decisions, 2026-11-12 and 2026-11-13). An unanswered ask never expires into a refusal.
- A page origin grants no download provenance; an unproved source reads as unverified.
- Programs, installers and scripts are refused only below Full access. A symbolic link is refused. A terminal grant and Plan cannot save. A Full device saves as a window does; a hub-introduced device is refused (maintainer decision, 2026-11-12).
- A download the person starts in the Browser pane saves to the Downloads folder at every level.
- A download a link becomes, in the same tab or a new one, is held and reported by that click's own answer, even when the browser reports it after the page went quiet; the headless runtime waits at most two seconds for the link's navigation to become a page or a download.
- A save creates only an exclusive name in a verified directory, so a swap cannot redirect it. A routine's recurring download needs the person's separate manifest; restart restores no grant.

Not built yet:

- Downloads in the paired browser and phone: the server admits a Full device, the paired screens are a UI follow-up.
- A person's Browser pane download in a packaged window: not yet run.

Status: Partly built. Since: 2026-11-12. Detail: [Browser for agents: Download](browser-agent-tool.md#download) and [Recurring download manifests](browser-agent-tool.md#recurring-download-manifests).

### Agent uploads

An agent uploads only plain files from the thread's workspace by relative path. At Full access, and outside Strict at every level but Plan, an upload does not ask; under Strict below Full access it asks (maintainer decision, 2026-12-07).

- File size and count are Settings defaults, not constants (maintainer decision, 2026-11-13).
- "Always allow" is remembered per site, workspace folder and Browser profile, in Work and Code alike; one given on a Private page covers Private pages alone (maintainer decisions, 2026-11-12 and 2026-11-13). An unanswered ask never expires into a refusal ([the Full access rule](#the-full-access-rule)).
- A Full device's "Always allow" is remembered as a window's; a restricted or hub-introduced device's answer covers one transfer only.
- A routine's recurring upload needs the person's separate manifest; children, terminals and ordinary turns inherit none, and restart restores none.

Status: Built. Since: 2026-11-12. Detail: [Browser for agents: Recurring upload manifests](browser-agent-tool.md#recurring-upload-manifests).

### Browser profiles and extensions

Browser pages may keep sign-in in a Project or Personal profile. Private is the initial default, and extensions are enabled only per profile.

- A task's default profile is a default, not a grant. Refused or expired stored access never falls back to Private.
- On a profile page the agent needs a site approval per origin and profile, for reading too, at every level, Full access included (maintainer request, 2026-11-12). Credential fields stay protected.
- A persistent grant survives restarts only when a clean close journaled it and nothing it binds changed (maintainer request, 2026-11-12).
- A child, routine or terminal gets stored-profile access only through the person's bounded, expiring session permission; reviewed at a window or a Full device, refused to other devices.
- Only the person installs and enables extensions, at a window or a Full device (installing from a folder needs the native picker, so it stays at a window); any other device may list them. Install never enables; no agent, plugin or skill installs or enables.
- Background native ownership is a default-off host preference and lends no other authority. Idle execution pages hibernate (maintainer request, 2026-11-14); packaged acceptance in the native test Space is a check still owed.
- A selected-item permission lets the host fill one reviewed item; each fill needs a fresh review and approval, and values never reach the agent.

Status: Built. Since: 2026-10-31. Detail: [Browser profiles and extensions: Profiles](browser-profiles.md#profiles), [Delegated sessions](browser-profiles.md#delegated-sessions) and [The agent on a signed-in page](browser-profiles.md#the-agent-on-a-signed-in-page).

### Terminal Browser grant

A person can lend a Code thread's Browser to a CLI in that thread's terminal, with no new authority.

- Off by default, switched on per terminal by the person, at a window or a Full device. Another device, a routine or an agent cannot ask.
- Calls run as the thread under the existing Browser policy and approvals; the grant lives in memory and its token is never journaled.

Not built yet:

- A switch in the paired client: the host admits a Full device's request, but the paired client shows no switch (UI follow-up).

Status: Partly built. Detail: [Terminal Browser grant: Current behavior](terminal-browser-grant.md#current-behavior) and [Lifecycle](terminal-browser-grant.md#lifecycle).

### Search queries on a tainted thread

Under Strict, on a tainted thread the harness refuses a web search query that looks like it carries data, before any request leaves. Outside Strict Octant adds no such filter: the query goes to the person's configured endpoint and the thread keeps its mark (maintainer decision, 2026-11-21).

- Under Strict, choosing Full access for a thread or a Project's new threads lifts it. A caller that cannot say whether Strict is on keeps the refusal.
- Rationale: it refused ordinary searches, and the query reaches only the person's own endpoint ([Octant adds no restrictions of its own unless Strict is on](#octant-adds-no-restrictions-of-its-own-unless-strict-is-on)).

Status: Built. Since: 2026-11-21. Detail: [Search queries on a tainted thread](search-query-taint.md#refused-patterns).

### Browser profiles with cookie import

The person may import cookies from another browser (Safari, Chromium-family, or Firefox-family on macOS) into a Project, Personal, or named account profile, from Settings or a stored profile's Browser toolbar menu.

- Octant never opens another browser's profile in place; only the person's explicit pick brings its cookies in. Safari uses optional macOS Full Disk Access inside the desktop app with guided System Settings setup; other browsers need no Full Disk Access.
- Import stays at a local window, since macOS Keychain and Full Disk Access apply on the Mac (maintainer decision, 2026-11-19). Cookies are never logged, journaled, returned to a window or sent off the Mac.
- The person selects a named account profile at a window or a Full device; other devices and unattended callers are refused. Stores are never exported or synced.

Status: Built. Since: 2026-10-31. Detail: [Browser profiles and extensions: Cookie import](browser-profiles.md#cookie-import).

### A paired device holds a Browser page

A Full device takes over, drives and hands back a page of the desktop's native Browser or the headless Browser, answers `sign-in`, uses profile pages, and runs flows, as a window does (maintainer request, 2026-11-18; headless pages 2026-12-07). Who counts is set in [Paired devices act as the person](#paired-devices-act-as-the-person).

- Take over opens a lease bound to the page and the device's session; local input at the Mac reclaims the page at once. On a headless page a window's relayed action takes the page back and runs, another Full person-paired device's action takes it over and runs, and any other device's action is refused while the hold lasts (2026-12-09).
- A take-over asked while the agent acts reserves the page and starts when the running action ends (2026-12-07). A lease has no idle end, no input rate cap and no host lease cap; frames reach 7680 by 4320 at 30 a second.
- A window's Browser pane and a person-paired device watch a headless page live without holding it; the agent keeps acting, and watchers share one picture with a lease (2026-12-07).
- The device sends only input events, never a URL, script, clipboard read, path or credential operation. The host's clipboard never reaches it.
- Frames and input are person-only: never in observations, captures, the journal or logs, and the agent is paused for the lease. Holds are journaled.
- A hub-roster device, an agent grant and a caller with no session are refused `remote-control-not-person`.
- On the native page it holds, the device grants a site login permission and runs its fill steps (maintainer decision, 2026-12-01); a headless page has no brokered fill. It picks from the saved logins for the page's exact site, listed by name and id alone; its review and fill plan are bound to its session; it sees only the page's own site among the item's websites; the host types the value; the journal names the device. A device below Full, another hub member, an agent grant and a device not holding the page are refused.
- A live real-device smoke in the packaged app is still owed.

Status: Built. Since: 2026-11-18. Detail: [Browser for agents: A paired device holds the page](browser-agent-tool.md#a-paired-device-holds-the-page) and [Browser profiles: What a paired device sees of a signed-in page](browser-profiles.md#what-a-paired-device-sees-of-a-signed-in-page).

### Page-declared tools

The Browser agent tool reads the tools a page declares for agents and calls them on that page (maintainer decision, 2026-11-14).

- A declaration is outside content: listing one marks the thread, and it adds no tool by itself. A form with a credential field is never listed or called.
- Below Full access each call asks, never remembered. At Full access it runs unasked unless [The Full access rule](#the-full-access-rule)'s pay, buy or send-as-the-person entry covers it.
- Running the desktop path in the app is a check still owed.

Status: Built. Since: 2026-11-14. Detail: [Browser for agents: Page-declared tools](browser-agent-tool.md#page-declared-tools).

### Find on page and page zoom

At a desktop window the person finds text on their Browser page and zooms it in, out and back to 100%, from More Browser actions and the keyboard (maintainer request, 2026-12-07).

- The desktop host acts only for the window and thread that own the page and refuses an agent's context. Nothing goes through the server or the journal.
- Find text and counts are the person's: never an observation, a tool result or a log. Neither find nor zoom changes who holds the page.
- A page keeps its zoom until its tab closes; nothing is stored, and other pages of the site keep theirs (maintainer decision, 2026-12-07).
- With the page focused Octant takes ⌘/Ctrl+F, ⌘/Ctrl+=, +, - and 0 from it, so a page's own Find never fires; elsewhere the View menu zooms the window (maintainer decisions, 2026-12-07).
- The agent sees and acts on the zoomed page; a zoom waits for an agent action in flight.
- Not offered on a headless page, the embedded presentation, a page a paired device holds, or the paired browser and phone (maintainer decision, 2026-12-07).
- A maintainer live check is still owed: in the packaged app on macOS and Windows, find and zoom from More and from the chords inside a page, the View menu's zoom with the page not focused, Pick element at 150%, and a phone's tap on a zoomed page.

Status: Built. Since: 2026-12-07. Detail: [Workspace: Browser toolbar](workspace.md#browser-toolbar).

### Passkeys in the Browser

On macOS a site signs in with a passkey on any Browser page, whoever drives the page; a prompt macOS owns is the person's consent: Touch ID or the login password for Octant's group, and the system passkey sheet (Touch ID, the login password, a security key or a phone) for the system's passkeys (maintainer decisions, 2026-12-07).

- No card, ask or closed-list entry at any guardrail level, and no check on who drives the page. No passkey, account or site is journaled, logged or shown to an agent.
- Octant's Keychain group serves every Browser page with Touch ID once a signed Stable build's provisioning profile authorizes it; only Browser sessions get the account choice, so Octant's own window cancels a discoverable sign-in.
- Where the profile grants Apple's browser passkey entitlement, a Stable window's top page uses the system passkey sheet through a top-frame bridge the main process admits; other frames and Nightly-shown pages keep Octant's group. The admission rules mirror the browser's and the WebAuthn standard's own and add no Octant limit.
- macOS only; Windows leaves passkeys to the system. Clearing a profile may leave its passkeys in the Keychain.
- Not built: turning it on in a release, which waits for the maintainer's provisioning profile, Apple's entitlement and live checks; removing a profile's passkeys.

Status: Partly built. Since: 2026-12-09. Detail: [Browser profiles: Passkeys](browser-profiles.md#passkeys) and [Release engineering: Stable artifacts and signed feeds](release-engineering.md#stable-artifacts-and-signed-feeds).

## Provider runtimes

### Key provider sandbox and approvals

Under Strict, a key provider's app-server runs inside Octant's own sandbox profile and is told the sandbox is external; so does a launch given no Strict value. Strict off uses the provider's own confinement and approvals, and Full access outside Strict runs the provider unwrapped.

- A process carries one lease, and a different authority on the same connection is refused.
- Under Octant's sandbox, Ask first and Accept edits ask for each command not known to be read-only. Plan and Chat never prompt; a write fails at the sandbox.
- Windows: [Windows below Full access](#windows-below-full-access).

Status: Built. Detail: [Provider runtimes: Codex](provider-runtimes.md#codex).

### Provider-published artifacts

A key provider's artifact publishing is off for every account until the person enables it on the host, and Canvas stays the default.

- The switch is per account and the host's own person's (maintainer decision, 2026-11-12), refused for API-key and gateway accounts and where the host exports its own telemetry opt-out.
- Enabling says it also turns on the provider's usage telemetry; the launch lifts only that one guard, and the person's own opt-out always wins.
- Each publish asks below Full access. Plan never publishes, and published pages are outside content.

Not built yet:

- The phone has no account switch for hosted artifacts. A browser paired as the host's person can change the switch. See [Hosted artifact publishing](#hosted-artifact-publishing).

Status: Partly built. Since: 2026-10-28. Detail: [Provider runtimes: Claude Code](provider-runtimes.md#claude-code) and [Model endpoints: provider artifacts](model-endpoints.md#claude-artifacts).

### Claude Code's Code Mode is an account-level opt-in

Claude Code's experimental Code Mode is available as an account-level opt-in in Octant on Claude Code 2.1.330 or later, without spoofing `CLAUDE_CODE_ENTRYPOINT` or lifting Octant's telemetry guards (maintainer request, 2026-12-09).

- An account's `codeMode` switch (`set-claude-code-mode`, off by default, changeable by the host's own person at a local window or Full-paired device, refused for gateway accounts) passes `CLAUDE_CODE_EXPERIMENTAL_CODE_MODE=1` in flag `settings.env` on eligible Work/Code launches outside Plan and Strict (including Full access with a kept sandbox, where `REPL` runs outside the kept command sandbox; maintainer decision, 2026-12-10) and suppresses ineligible local/SSH launches with `=0`. Every launch registers a dedicated `REPL` `PreToolUse` matcher (`onFailure: "block"` on 2.1.317+); outside Strict, `REPL` follows Claude's own rules with redacted code previews on asks and Full-access native `ask`-rule grants, in-place Plan waits for next turn, and `2.1.339+` resumes with ordinary tools (`< 2.1.339` refuses `stale-resume`); a resume Claude Code itself refuses (`code_mode_refusal`) fails as `stale-resume`.
- Octant adds no separate terminal mode for it; a provider terminal opens Claude Code's own interface with the thread's launch environment (maintainer decision, 2026-11-21).

Not built yet:

- Surfacing `REPL` JavaScript blocks, Code Mode activation status, and inner `toolu_cc_*` parent correlation in the thread view: the Agent SDK does not yet expose them on its message stream or init payload.

Status: Partly built. Since: 2026-11-14. Detail: [Provider runtimes: Code Mode](provider-runtimes.md#code-mode) and [Model endpoints: Claude Code Mode](model-endpoints.md#claude-code-mode).

### Lightweight-runtime app tools

App-managed tools reach a lightweight-runtime session from 0.85.1 when its probe attests the tool bridge; a later attesting release needs no Octant release.

- An older or non-attesting release refuses a session that offers tools, naming 0.85.1.
- A resume that names another model is refused.

Status: Built. Detail: [Provider runtimes: Pi](provider-runtimes.md#pi).

### ACP agents share one stack

Every ACP agent runs on one shared driver stack. A new agent is a profile, a logo and conformance evidence, never its own transport, supervisor, protocol client or event mapper.

- A capability an agent lacks is reported unsupported, never imitated or estimated. One ACP process serves one Octant session, and malformed or contradictory protocol input is an error.
- Every agent records usage (maintainer decision, 2026-11-20); each built-in profile's usage reply shape is a live-probe check still owed.
- Octant's tools reach a session only through the session tool bridge, when the agent advertises HTTP tools; otherwise a session offered tools is refused.
- A session-kept approval uses the agent's own `allow_always`, never for a one-call answer or under `project-default` persistence (maintainer decision, 2026-11-21).
- A turn's silence budget is a hard cut-off in every mode (maintainer decision, 2026-11-22).

Status: Built. Detail: [Provider runtimes: ACP agents](provider-runtimes.md#acp-agents) and [Probe before a profile ships](provider-runtimes.md#probe-before-a-profile-ships).

### Local-server provider adapter

A local-server provider adapter gives each acquired connection its own process and one live session. Under Strict below Full access, app tools reach it only when a process receipt proves outside tool sources cannot enter.

- Outside Strict, and at Full access, a runtime that cannot prove exclusivity is offered Octant's tools labelled as mixed (maintainer request, 2026-11-12).
- Child sessions, a routine's Browser target and saved flows follow the level the turn runs at (maintainer decision, 2026-11-13).
- Calls bind to the connection's session and offered catalogue, and pending tool requests retire when the process or stream ends.

Status: Built. Detail: [Provider runtimes: Local-server provider adapter](provider-runtimes.md#local-server-provider-adapter).

### Runtime updates

Octant tells the person when a newer runtime release exists, and runs the runtime's own updater only when they click **Update CLI**. Discovery never installs or updates anything.

- The lookup is anonymous, follows the Marketplace fetches switch, and is never made at discovery.
- The updater runs only on the owning host when no session uses it; the renderer never receives an updater command, and a failure reaches a client only as a bounded diagnostic.
- A missing Claude Code or Codex is installed only on the host person's **Install** click (maintainer request, recorded on the issue 2026-12-09): the host fetches its maker's installer script over HTTPS, at most 1 MiB, and runs that file with no shell command string, unconfined as the person for at most 15 minutes, with **Stop**. A client names only the runtime. Octant says before the click that it cannot check the script; each script checks its release's SHA-256. Done only when a scan finds the runtime; nothing is journaled. It answers within two minutes, "installing" while it runs; a waiting ask joins it or reads the outcome kept five minutes, a plain ask never does. Host close stops it; an unconfirmed stop blocks a new install until restart. The maintainer kept the 15-minute run, 60-second download and 1 MiB script limits and that lock (ruling, 2026-12-09).

Status: Built. Detail: [Provider runtimes: Runtime updates](provider-runtimes.md#runtime-updates) and [Installing a missing runtime](provider-runtimes.md#installing-a-missing-runtime).

## Model endpoints and organization sign-in

### Provider catalog

Settings lists bundled provider drivers, runtimes and model endpoints in separate sections. Opening a catalog page runs nothing ([Provider catalog, discovery and outside drivers](#provider-catalog-discovery-and-outside-drivers)).

- A trusted outside driver's provider is added off. A scan never turns a runtime on.

Status: Built. Detail: [Model endpoints: provider catalog](model-endpoints.md#provider-catalog).

### Sign-in lifecycle in Settings

Opening Settings never starts a sign-in or acknowledges terms. Sign-in begins from an endpoint's detail page.

- Sign-out that fails to revoke keeps the grant and offers an explicit local-only removal.
- An organization endpoint offers no key, and changing its binding signs it out.

Status: Built. Detail: [Model endpoints: subscription sign-in lifecycle](model-endpoints.md#subscription-sign-in-lifecycle).

### Endpoint addresses, keys and model limits

A model endpoint's key belongs to the address it was entered for, and a model's limits come from the best source that names them.

- A saved address change deletes the stored key.
- User-supplied model metadata can make a model selectable but never authorizes a side effect.

Status: Built. Detail: [Model endpoints: endpoint address and stored key](model-endpoints.md#endpoint-address-and-stored-key).

### Organization identity stays in the broker

An endpoint can sign in with an organization directory account or a cloud identity. Reusable identity material lives only in the credential broker, and the server sees at most one short-lived, audience-bound credential per request.

- A missing, expired or mis-bound identity reads honestly and never falls back to another sign-in.
- A remote principal other than a person-paired device never starts a sign-in, refreshes, signs out or changes broker material; it may run turns on a signed-in instance.
- A sign-in binds to its tenant or issuer, client and endpoint origin.
- Live checks against a real tenant, gateway and cloud account are maintainer live checks still owed.

Status: Built. Since: 2026-10-26. Detail: [Enterprise provider identity](enterprise-provider-identity.md#authentication-vocabulary).

### Organization sign-in flows

Each organization sign-in uses the narrowest flow that works. The organization registers its own public client; Octant needs no account of its own, and another product's client id is refused.

- A provider device code begins and shows only on the host, in its terminal or a local desktop window (maintainer request, 2026-11-12). No unauthenticated page, remote browser, hub, peer or agent grant begins one or sees a code, since a code on a page someone else can reach is how device-code phishing works.

Not built yet:

- A paired device beginning a device-code sign-in over its authenticated session (maintainer decision, 2026-11-12): the host-local routes are not forwarded to paired devices yet.

Status: Partly built. Since: 2026-10-26. Detail: [Enterprise provider identity: maintainer decisions](enterprise-provider-identity.md#maintainer-decisions).

### Identity paths not offered

Two identity paths are deliberately not offered.

Not built yet:

- A cloud sign-in whose bearer is valid across the whole account (Google Vertex): deferred until an organization needs it; the only acceptable shape is a broker-side relay forwarding to the bound host.
- Organization identity for runtimes that spawn a child: they keep their own delegated login and report organization identity kinds incompatible; a host relay needs its own design.

Status: Partly built. Since: 2026-10-26. Detail: [Enterprise provider identity: maintainer decisions](enterprise-provider-identity.md#maintainer-decisions).

## Outside provider drivers

### Admission of an outside driver

An outside driver is a harness-endpoint transport or a media generator, installed from outside Octant; outside agent CLIs and managed processes are not admitted.

- One "Install and trust" flow runs inspect, install, trust and enable in order, and each step stays available on its own (maintainer request, 2026-11-12).
- Only the host's own person runs these steps, journaled (maintainer decision, 2026-11-12).
- A driver is a single ES module with no executables, native addons or install scripts.
- The live loopback smoke on macOS is a maintainer check still owed.

Not built yet:

- The one flow for a package that holds no provider driver: the host refuses it today.

Status: Partly built. Since: 2026-10-26. Detail: [Outside provider drivers: admission lifecycle](outside-provider-drivers.md#admission-lifecycle) and [first use case](outside-provider-drivers.md#first-use-case-an-outside-harness-endpoint).

### Outside driver confinement and credentials

Each outside driver instance runs in its own confined process with no network, no filesystem beyond its package and no credential; the host makes the network call.

- On macOS the driver keeps the host time zone with the narrow system file grants in the driver process specification, including metadata for the `/var` link.
- The host leases a key for that instance only and reaches only the base-URL origin the person entered.

Status: Built. Since: 2026-10-26. Detail: [Outside provider drivers: driver process](outside-provider-drivers.md#driver-process-and-confinement) and [credentials and egress](outside-provider-drivers.md#credentials-and-egress).

### Outside driver provenance and updates

Updates are never automatic, and trust binds a content digest. Marketplace packages must be signed; local folders are unsigned developer input.

- A new digest arrives held and untrusted. An update the pinned publisher key signed keeps its trust; anything else, or an update that widens what the package may do, asks again (maintainer decision, 2026-11-12).
- Nothing from a package runs when it is fetched.

Status: Built. Since: 2026-10-26. Detail: [Outside provider drivers: provenance and updates](outside-provider-drivers.md#provenance-and-updates), [signature rules](outside-provider-drivers.md#signature-rules) and [npm source](outside-provider-drivers.md#npm-source).

### Outside media generation drivers

An outside package can provide an image or video generation driver, admitted like any other plugin, and Octant's media tools use it as a bundled driver, under the same prices, spend limits and storage (maintainer approval, 2026-11-22).

- Prices come only from the manifest at the trusted digest; an unpriced model is refused under a spend limit, and nothing settles above its reservation.
- Cost is decided from what the host saw, never from what the driver says.

Status: Built. Since: 2026-11-22. Detail: [Outside provider drivers: outside media generation drivers](outside-provider-drivers.md#outside-media-generation-drivers).

## Device workbench and mobile

### Simulator pane and captures

The iOS Simulator pane shows the Simulator's screen streamed through the host as a live view, authorized like a screenshot and never stored. Without a live view it shows the latest host-held screenshot evidence.

- A raw capture lands in a host-private directory the confinement profile denies to every launch but the capturing one.
- Live frames are never journaled or put in model context.
- Owed checks: a packaged-app device check and an Android emulator device check.

Status: Built. Detail: [Device workbench: device pane](device-workbench.md#device-pane) and [screen captures](device-workbench.md#screen-captures).

### Device input

Simulator input (tap, swipe, key, typed text) goes only through the native device helper. Octant never scripts the Simulator app, and without the helper input is unavailable.

- Typed text is refused whole unless Octant can type it exactly, so it never types the wrong text.
- Each action's evidence records who asked (Agent, You, Remote device, Octant). Typed and secure-field text never enters durable evidence verbatim.
- A swipe carries the same authority, approval and Plan refusal as a tap. Pinch, multi-touch, long press and follow-the-finger drag are accepted non-goals.

Status: Built. Detail: [Device workbench: input channel](device-workbench.md#input-channel), [typed text](device-workbench.md#native-device-helper-and-typed-text), [swipes](device-workbench.md#swipes) and [accepted limits](device-workbench.md#accepted-input-limits).

### Device effects

Open URL, Rotate and Record screen are effects, not input. A person or an agent may request them, and Allow input never covers them (maintainer request, 2026-11-12).

- Repair input is input: a live Allow input grant covers it whoever asks, also as the agent's `repair-input` (maintainer decisions, 2026-11-12 and 2026-11-13).
- Plan refuses effects. At Full access an agent's request is sent unasked; below it the thread confirms each. The host asking on its own is refused.
- Open URL accepts only a credential-free http or https address, and its evidence keeps only the origin.
- Owed checks: the effects on a real Simulator and a real emulator.

Status: Built. Detail: [Device workbench: Open URL](device-workbench.md#open-url).

### Managed device tools and the Android emulator

The device panes use vendored, pinned, integrity-verified streaming tools. The desktop runs them with an allowlisted environment in a device-scoped sandbox, Seatbelt on macOS or Bubblewrap on Linux. If it cannot prepare the sandbox, the pane keeps its native fallback. The Android emulator is a separate dock destination and tool.

- Updates are off by default and activate only while idle, after a smoke launch; a failed release keeps the previous one.
- The tools receive no provider keys, tokens or broker credentials. Octant installs only a checkout-relative APK and never stops the shared debug-bridge server.
- Emulators cold boot by default; snapshot boot is a setting (maintainer request, 2026-11-12). Shutdown is approval-gated.

Status: Built. Detail: [Device workbench: managed device tools](device-workbench.md#managed-device-tools), [Android](device-workbench.md#android) and [boot](device-workbench.md#boot-from-the-android-pane).

### The phone is a remote client

The host is authoritative for mode, Project, thread, provider, approval and Done. The phone runs no agent loop and holds no checkout or provider credential, and the host checks and journals every mutation.

- A notification is awareness, never authority.
- A new phone capability is a new input or output on an existing route class, admitted by the fail-closed remote route classifier.
- On a host whose own person paired it, the phone sets modes and levels (Full access included) with no owner unlock, and offers Always allow in this Project (maintainer decision, 2026-11-12). A restricted session sees neither.
- Sensors are touched only on an explicit, visible act. The app receives no over-the-air code updates.
- Words are the one thing that may wait on the phone (maintainer decision, 2026-11-25): a plain follow-up to an existing thread, written while its computer cannot be reached, sealed on the phone and sent once through the thread's own queue by an unlocked, foreground session. No approval, answer, stop, merge, setting, row action, file or new thread waits. The thread list outlives a restart, sealed and bound to the pairing ([Mobile maturity](mobile-maturity.md)).
- A running turn can be stopped from the phone, naming the turn the person saw; a message written meanwhile goes to the thread's queue on the computer, where a waiting one can be edited, sent now or removed (maintainer request, 2026-11-25).
- A device the host's own person paired at Full reads each subagent of a thread whose Project is active on the computer and can stop one. A restricted device cannot. Steering a subagent stays on the computer. The thread shows them as a counted pill over the composer that opens Agents (maintainer request, 2026-11-26).
- The phone's Pull requests place lists every paired computer's tracked pull requests grouped by status or repository with search, filters (state, needs my review, computer, Project), sort, phone-only saved filter views, and stale-host retention.
- Opening a pull request (from the Pull requests tab or from a Code thread's linked pull request) shows its overview, interactive description task list and title/description editor (guarded by an optimistic host body-hash/updated-at conflict check), reactions on the body and conversation, a read-only Guided review tab (no billed Write/Rewrite or Viewed routes on paired devices), checks, native file diffs with local draft inline line comments submitted in one batch with a review, commits, conversation, a "Load new commits" banner when the head advances that preserves unsent drafts.
- The phone offers host-mediated actions (comment, reply, batched review with optional line comments, approve, request changes, request reviewers, edit, react, close, reopen, labels when carried), Babysit, "Work on this pull request" (creating a dedicated PR-branch/fork-safe managed worktree Code thread without mutating the primary checkout and linking the PR, under host-person standing), and Merge, Merge when ready, and Merge stack under the host's freshness, reviewed-head, and owner-unlock checks (maintainer request, 2026-11-26, extended 2026-11-29). See [Git and pull requests](pull-requests.md#git-and-pull-requests).

Not built yet:

- Phone screens for the rest of what the host accepts from such a device (packages, providers and keys, paired devices, host controls): not designed for the phone yet.

Status: Partly built. Since: 2026-10-26. Detail: [Mobile maturity: the phone stays a remote client](mobile-maturity.md#the-phone-stays-a-remote-client).

### Phone push notifications

Push is off on the host and for every device until the person turns it on. Any host sends checked v2 status notifications and per-computer live status directly to Apple (APNs) and Google (FCM) with the person's own push credentials — no Octant-hosted push gateway or HPKE sealing layer exists (maintainer decision, 2026-11-28).

- Notifications, Live Activities (iOS), ongoing notifications / Android 16+ Live Updates (Android), and the iOS Agent Activity widget carry closed status words, counts, IDs, timestamps, and — only when the phone opts in to "Show thread names" (off by default) — thread, project, or automation names. Every free-text field passes a host-side secret check (secret patterns plus exact values of secrets Octant holds, never reading linked 1Password items), dropping matching fields whole to fallback and failing closed to a generic placeholder when the check cannot run.
- Spokes that grant Push to a hub hand checked v2 messages to the hub, which re-checks every free-text field and sends directly with its own credentials; standbys send only with their own credentials.
- A keyless iOS notification service extension (using a non-secret status App Group), the iOS `OctantStatusWidgetExtension` target (storing widget snapshots in App Group `Library/Caches/` with `isExcludedFromBackup = true` on every write and showing `"Out of date"` on unfinished rows after 10 minutes), and the Android FCM receiver validate v2 payloads, build deep links, and clear or hide late alerts, Live Activities, and widget rows on revoke, sign-out, or computer removal.
- The phone's Inbox reads each paired computer's own device-scoped recent delivery receipts (`GET /api/remote/auth/push-deliveries`, newest first, 7 days, max 100, excluding `destination-gone`, cleared on thread purge), resolving titles strictly from the phone's own session (`"No longer available"` for removed threads). Home Screen quick actions (**New chat** and **Inbox**) open behind the normal vault gate with zero mutating actions.
- Owed checks: physical-device passes and live APNs/FCM delivery.

Status: Built. Since: 2026-10-26 (revised 2026-11-28). Detail: [Mobile maturity: Phase C](mobile-maturity.md#phase-c-host-originated-push) and [what leaves the host](mobile-maturity.md#what-leaves-the-host).

### Phone capture and voice

The phone can attach a camera photo, library image or file, and dictate a prompt, with all processing on the host.

- The host strips location and identifying metadata from every uploaded image before it is stored or sent to a provider.
- A picture sent with a message shows as a picture in the phone's transcript and opens larger on a tap (maintainer request, 2026-11-30). The computer makes the smaller picture from the attachment's pixels, without its metadata, behind the attachment's own read in each mode; the phone never fetches the original and writes no picture to disk.
- Voice is transcribed on the host's Voice endpoint, never the phone's recognizer, with no audio kept. The phone requests no location access.
- Owed checks: physical-device passes.

Status: Built. Since: 2026-10-26 (revised 2026-11-30). Detail: [Mobile maturity: capture](mobile-maturity.md#capture) and [voice](mobile-maturity.md#voice).

### Sharing into Octant from other apps

From the system share sheet on iOS and Android, a person can send text, links, images, or files into Octant, then pick a paired computer and New chat, a thread, or a bot inside the unlocked app (maintainer decisions, 2026-11-24, 2026-11-25, and 2026-11-28).

- The iOS share extension (`OctantShare`) carries only a dedicated App Group (`group.app.octant.mobile.share`) — no Keychain group, device key, session, host list, or network code — and saves with `"Saved. Open Octant to send."`. Android receives `SEND` and `SEND_MULTIPLE` with no extra permission and opens bare `octant://share` with no parameters.
- Staged items are strictly validated (UUID folder, `ShareManifestV1`, regular files with no symlinks, matching sizes, byte-level MIME recheck, 10 MiB per item, 40 MiB total, 16 items, 5 shares) and deleted after sending, on Discard, after one day, and when the last paired computer is removed.
- "Send to…" opens behind the app's vault gate over the live session, disables stale, unreachable, and restricted computers with the reason, never auto-sends or auto-outboxes, never marks shared text typed, and creates a New chat thread only on Send through the existing attachment and Chat routes.
- Owed checks: physical-device passes sharing from Photos, Safari, and Files on iPhone and from Gallery and Chrome on Android.

Status: Built. Since: 2026-11-28. Detail: [Mobile maturity: share into Octant from other apps](mobile-maturity.md#share-into-octant-from-other-apps).

### Android builds and public stores

Android gets internal builds of the same remote client by link. Public store preparation is in preview scope; listing and submission are separate maintainer actions.

- Public store distribution requires a clearly labelled offline demo and no Octant account; sample changes stay in memory and device effects stay unavailable.
- The demo reads as a real, current workspace: it follows the device's clock, lists a thread waiting on the person, reports sample plan usage, keeps pull request numbers and states consistent across places, and names no real third-party product or person. Its Add computer page offers Leave demo and connect.
- Native and store acceptance is separate from the source implementation.

Not built yet:

- Delivery of the signed internal Android APK and its device pass still require the maintainer. The internal build workflow and EAS profile exist.
- Store listing and submission: separate maintainer actions.

Status: Partly built. Since: 2026-10-26. Detail: [Mobile maturity: Android](mobile-maturity.md#phase-b-android-internal-builds-of-the-same-client) and [public stores](mobile-maturity.md#phase-e-public-store-distribution).

## Hubs and Nightly

### Hub and spokes

A person's own devices form a hub-and-spoke topology: a hub is an ordinary Octant host with a role, spokes are the person's other computers, and phones and browsers join as guests. Each host stays its own authority.

- A spoke's hub grant is a closed list chosen and changed only on that spoke. The hub cannot read credentials, loosen sandbox or approval policy, or decide a risky action, and never acts on an owner's behalf.
- Authority checks and the journal stay per host. Members are the person's own devices over a private network only; joining, pairing and member-to-member requests have no public internet path. The hub's [public entrance](#hub-public-entrance) is the one narrow exception, for its closed routes only (partly built).
- A spoke accepts new members as full members by default and every spoke and owner device alerts on each; a setting holds them until an owner confirms.
- Browser guests reach each spoke directly, so the hub never sees spoke traffic.
- Work and Code turns on Windows follow [Windows below Full access](#windows-below-full-access).
- An agent asks the person to link a computer with `octant_environment` `link`: a card in the thread, answered by anyone who may answer its approvals; the person links it in Settings and picks the level, and the card answers only with a computer listed since the agent asked. An agent forgets a computer with `forget`, with no card: Remove on the hub, Leave for the hub, and on a spoke ending what it gives a hub-introduced computer. Plan refuses both, Strict asks before `forget`, and a thread working for another computer is refused both (hard line: authority is checked on the host). A computer paired directly with a window is held by that window, so an agent cannot forget it (maintainer decisions, 2026-12-07 and 2026-12-08; [Hub and spokes](hub-and-spokes.md#an-agent-asks-to-link-a-computer)).
- Owed checks: real phones, passkeys, networks and providers.

Status: Built. Since: 2026-10-28. Detail: [Hub and spokes: roles](hub-and-spokes.md#roles), [hub grant](hub-and-spokes.md#what-the-hub-may-do-on-a-spoke) and [decisions](hub-and-spokes.md#decisions).

### Windows host storage and the foreground host

On Windows the server and member keep their identity, listener, roster and authority stores in the native-held private profile, and refuse an unsafe or malformed record rather than replace it or fall back to an ordinary file.

- Keys are created exclusively and never silently rotated; only the active claimed owner commits a replacement.
- The foreground host composes these stores before server imports and starts the ordinary server on loopback.

Not built yet:

- Proof through the actual entrypoint, for both profiles, of loopback Chat readiness, authority negatives, verified backup and joined shutdown: owed before foreground admission.
- Executable extensions and unadmitted linked-store state: unavailable until they have native private admission.
- Desktop and Nightly bootstrap, disk-encryption setup and service integration: separate gates.

Status: Partly built. Since: 2026-10-28. Detail: [Hub and spokes: boot-key storage](hub-and-spokes.md#the-hub-is-a-server-first).

### Adding a computer over SSH

A registered SSH server becomes an Octant member from Settings without visiting it: the signed headless build is installed over SSH as a user service after one confirmation, and is updated or removed the same way (maintainer decisions, 2026-11-19).

- A window or a device the host's own person paired confirms one sheet naming everything that will happen; agents, routines and hub-introduced devices are refused.
- Octant never runs sudo and copies no credential. A key Octant keeps is offered alone, never the person's agent; with no key held, nothing runs.
- The join code never appears as an argument or in the journal, and the hub approves the ticket only when the comparison code read over SSH matches.
- Only a signed build is installed or updated to; a failed drain, stop or hello check rolls back and the sheet says why. Update drains as the person chose (maintainer decision, 2026-11-19).
- A real machine is a maintainer check.

Not built yet:

- A join from a member's window, pairing with no hub, and starting a Mac at boot without a login: not designed yet.
- Offering Wait only where the installed CLI can drain: an older one fails the Drain step and is rolled back.
- Rolling back a confirmed swap that migrated the store: the person restores the backup.

Status: Partly built. Since: 2026-11-19. Detail: [Hub and spokes: adding a computer over SSH](hub-and-spokes.md#adding-a-computer-over-ssh).

### Hub failover and owner devices

One hub is active at a time, with a named standby that stands in only while the hub is down. A device the host's own person paired acts on that host with a window's powers and no unlock (maintainer decision, 2026-11-12), and so does an owner device on that host's own owner list (maintainer decision, 2026-11-30).

- A standby promotes to hub for good only by a local action the person confirms; removal wins when the hub returns.
- All of a person's devices are their own, so an owner device a host honors acts there as the person, with no unlock: on the host's own list with the key the host registered for it, still in the roster, and on a spoke only while Owners is ticked. The hub and a standby never do, and the roster's owner mark adds nobody. It holds no access level: it is the person, or it keeps the hub grant.
- That standing is the host's answer at each request. Removing the owner, unticking Owners or requiring an unlock of it ends it, and ends what the device had open as the person.
- An owner computer's desktop window acts as the person on each host that lists that computer, by the same rule judged for the computer (maintainer decision, 2026-12-01). At each admission it presents a five-minute note its own computer signs with its identity key; each host checks it against its own owner list, never the roster or the hub's word, and journals `owner-window-accepted`. The hub's and a standby's own windows stay guests. Its two-computer check is a maintainer live check still owed.
- **Require an unlock** is a per-device choice on the host's owner list, off by default. On, the device keeps the unlock rules below. A window on the host sets it, or an owner on its list with a fresh unlock that an open session never replaces, so a device cannot lift its own.
- The owner unlock still gates owner changes, the unlock requirement and a thread move's ticket, for every device.
- An owner device the person requires an unlock of acts only after a fresh unlock. Full access, merge, credential copy, owner changes and a move ticket each need their own; approval reads and answers ride the administration session unless a window sets per-answer unlock (maintainer request, 2026-11-12).
- Trade-off: one compromised owner device reaches every host that honors it, as a device paired with each of those hosts would. The person marks as owners only the devices they drive from; revoking, pausing remote access and Require an unlock are the remedies.
- Owner recovery of a runtime approval is one-use, bound to exact digests, and refuses a changed target or replay before effect. It never covers Plan or Full access callbacks, credentials, Browser, publishing or remembered grants.

Status: Built. Since: 2026-10-28. Detail: [Hub and spokes: failover](hub-and-spokes.md#failover), [owner devices](hub-and-spokes.md#owner-devices) and [owner runtime approval recovery](hub-and-spokes.md#owner-runtime-approval-recovery).

### Hub public entrance

A person's hub may open one narrow public entrance, through a front the person controls, so visitors, outside services and the person's own devices reach their work without any service Octant runs (maintainer decision, 2026-11-26).

- The front is the hub's built-in Tailscale Funnel switch (TLS ends on the hub; Funnel listens publicly only on 443, 8443 or 10000) or a tunnel or proxy the person runs themselves; a router port forward and a live relay in `apps/share` are rejected (decision H29). Octant runs no Tailscale or tunnel command the person did not turn on.
- The entrance is a separate listener, bound to loopback or to the hub's Tailscale address for one named front, with a closed route table: the visitor page, stream and comments, webhook receipt, the device relay, and health. Every other path answers 404, it shares no port, session, cookie or principal with the private listener, and a request on it is never loopback administration. HEAD and GET never start a run.
- It is off at three levels: the hub's own switch, each spoke's Public (or Relay) hub-grant item, and each link, endpoint or device. Pause remote access closes it.
- Every member's entrance forwards to the acting hub, and only the acting hub serves (decision H30). A standby serves only while it stands in, is not handing back, and its own person turned on Serve while standing in; hand-back carries the undelivered queue, which the hub verifies again with its own copy of each secret, and the spoke's dedupe keeps each delivery to one run. A member taken out of the order forgets its copies, and with Funnel alone a visitor link waits for the hub's own address. Octant runs no Tailscale command when a stand-in starts or ends. Built and run between three hosts on loopback; failover on a real network is a maintainer check. The standby's choice is in its own window and CLI.
- The outside person is a visitor, with a visitor link (decision H31). The spoke that owns the thread signs each link with its host identity key and checks revocation on every fetch (decision H32). A visitor reads a redacted live projection from one browser and, where the link allows, comments as a Request the person sends or dismisses; a visitor never acts on the thread or answers an approval.
- The spoke mints and keeps each webhook secret (or keeps the one Stripe or a signed-body sender mints, which the person pastes or an agent gives by a secret-card handle requested for that purpose, never by value, with the asking thread journaled, and under Strict a replaced secret asks on the routine card; maintainer decision, 2026-12-08), sealed to the hub and standbys; the acting hub drops forged requests before queueing and the spoke verifies the original bytes again (decision H33). A webhook run runs at the level its routine was given, as any routine does (decision H34, amended 2026-12-07; [Routine authority level](#routine-authority-level)). Built for the hub and a standing-in standby, through a Webhook source on the integration-event trigger and a sealing key each signs with its identity key, with endpoints made, rotated and removed from the CLI or Settings › Public entrance.
- Limits: a webhook endpoint takes 60 requests a minute and a 1 MiB body and holds at most 500 deliveries or 32 MiB, counted as stored, for 24 hours, and the spoke holds at most 20 unread deliveries per endpoint (a folded burst takes one) and frees a slot only when the scheduler acknowledges a delivery that every enabled routine on that endpoint without a permanent authority mismatch has finished with (recoverable pauses such as a temporarily disabled provider keep the barrier; reconciled idempotently from durable checkpoints); a visitor link expires after 24 hours by default and 7 days at most, is bound to the first browser that opens it with its secret, which the spoke checks before it binds, and each browser key on it takes 120 requests and 10 comments a minute and at most 4 of the entrance's 64 streams (decision H35).
- The person's own paired phone or computer reaches its hosts through the entrance on a channel pinned to the host key and certificate from pairing, so the hub and the front see only ciphertext; pairing stays on the private network or QR, and the relay is off by default (decision H36).
- Phone push goes directly from any host (or a hub for spokes that grant Push) to Apple and Google with the person's own credentials ([Phone push notifications](#phone-push-notifications)).
- The paired-device relay is built on the server. The hub admits only a key the host listed and signed for its challenge, the host serves the tunnel as its own listener, lets a relayed request reach only the routes a paired device uses with its session and refuses the rest, including any target that resolves elsewhere (`relayed-admin-refused`), at most 32 tunnels on the hub and on each host, open relays end when the switch, the hub role, a pause, or that device's permission goes, and a revoked device leaves the hub's list at once; the host's person allows each device from the CLI or Settings › Public entrance, where the hub's window also holds the switch.
- The apps have a per-host relay choice, off by default. The desktop and phone relay only when it is on, the device holds the relay address, and the direct connection failed before sending anything; the device learns the address only at home, from the authenticated `GET /api/remote/relay-address` that each host answers from what the hub named over the signed hub link and that the relay refuses; the desktop window signs only the exact relay admission text, and the phone's own pinned TLS runs inside the relay.
- Not built yet: WebSocket routes inside a relay, and a relay through a standby. See [paired-device relay](hub-and-spokes.md#public-entrance).
- Visitor text and webhook payloads are outside content and never instructions or grants.
- Built: visitor links for Code, Chat and Work threads from `octant hub visitor`: the spoke signs each grant and decides every fetch, the hub keeps only grants the roster's key signed and checks the browser's proof, the link binds to the first browser, and the viewer page renders the redacted messages as text. The window offers Share with visitor on the Computer card of a thread's Environment tool, with the thread's Requests and Send and Dismiss in that dialog and in Settings. The window and the command give the whole link once the hub a spoke joined has named its public origin over the signed hub link, and the path until then. Not built yet: a Request card inside the transcript, step titles in the projection, and Send posting into the thread (it taints the thread and hands the person the framed comment).
- Built: the separate loopback listener and its closed route table, the switch and the Funnel front in Settings and `octant hub public`, Pause and the end of the hub role closing it, a member forwarding to the hub, and a front on another machine: the entrance binds the hub's Tailscale address with its Tailscale certificate and serves only the Tailscale front addresses listed with `octant hub public fronts`. A real Funnel URL reached from mobile data is a maintainer check.

Status: Partly built. Since: 2026-11-26. Detail: [Hub and spokes: public entrance](hub-and-spokes.md#public-entrance), [failover](hub-and-spokes.md#the-public-entrance-during-failover) and [decisions](hub-and-spokes.md#decisions).

### Shared sign-ins, delegation and provisioning

Credentials and work move between spokes only by explicit, narrowed, journaled acts. The receiving spoke keeps the final say.

- Subscription sign-ins are never copied; the hub can ask a spoke to sign in itself. An owner with a fresh unlock may copy an API key, journaled on both hosts without the value.
- Delegated work is clamped to the smaller of the peer grant and the receiving spoke's own Project authority.
- After a thread has read outside content, handing work to another computer follows the same-computer helper rule: Full access does not refuse it, below Full access it needs the person's one `delegation` standing answer, and Plan refuses it (maintainer decision, 2026-11-13).
- A member takes delegated Code work into every active Code Project (maintainer decisions, 2026-11-19 and 2026-12-08). A Project its person marked keeps the delivery target they confirmed; any other delivers the delegated branch, made from its default remote and base branch. The receiving thread is outside content from its first turn and moves only under a Full access grant.
- A helper on another member runs at the level the agent names, else the parent's, at most the parent's own and the sender's grant there; a named level above either is refused, never run lower, the grant's read from what the member says its agents may do there, and every refusal from the member reaches the agent in one sentence; Strict on the receiving Project keeps it at asking first. The agent may name a provider, model and reasoning level, sent as the provider's kind and run on the first enabled provider of that kind in the member's own order whose catalog holds the model and whose Project policy allows it, a grant that names its provider profiles keeping it on the Project's default provider (maintainer decision, 2026-12-09), and a Code helper may name no Project, which goes to the member's one Code Project bound to the same repository (maintainer decision, 2026-12-07; [Hub and spokes: delegation](hub-and-spokes.md#spoke-to-spoke-discovery-and-delegation)).
- Provisioning offers land as proposals, auto-apply is off by default, and a routine always asks. The wake service and push sender are each off until turned on.
- Code delegation has three-host coverage using a simulated child. A full run through the receiving Code runtime and a real-provider run remain verification steps.
- Agents on one member act on another member's threads only under its `threadActions` grant, at most at the grant's level and, below Full access, only on threads they started there; they are not delegation and hand over no task (maintainer decisions, 2026-12-07 and 2026-12-08; [Hub and spokes: messaging between members](hub-and-spokes.md#messaging-between-members)).

Not built yet:

- The hub has no view of copied sign-ins and no **Remove everywhere** action. Each host keeps its own copy until it is removed there.

Status: Partly built. Since: 2026-10-28. Detail: [Hub and spokes: shared sign-ins](hub-and-spokes.md#shared-sign-ins), [delegation](hub-and-spokes.md#spoke-to-spoke-discovery-and-delegation) and [wake service](hub-and-spokes.md#wake-service).

### Moving a thread between members

Before shutting down or restarting a computer, a person can move a Chat, Work or Code thread to another of their computers and carry on there. A Code thread that cannot move hands over through its branch (maintainer request, 2026-11-07).

- Only planned moves, and a person starts each one. An agent may ask to move its own thread with `octant_threads` `move`, suggesting a computer, a Project and up to 120,000 characters of what is left to do; nothing moves until someone who may answer the thread's approvals accepts its card, a phone included, and the thread there starts one turn with that text. A message written meanwhile cancels it; an archived, still limited or already moving thread, one with no running turn of its own agent, and a helper are refused (maintainer decision, 2026-12-08).
- The destination accepts a move with its Move in peer-grant item. With an owner device's own fresh unlock the thread arrives as the person's own; without one, below a Full access grant it arrives limited to the grant's level and fenced to the sending member's agents until a person there makes it theirs, and a Chat thread or a Full access grant arrives unlimited (maintainer decision, 2026-12-08); every arrival without that unlock is marked as outside content, and a limited one lands only in a Project the sender's Start and steer threads names. An agent's move opens no higher than the thread's level on the source. A browser passkey cannot confirm an unlock.
- The source freezes the thread before sending and erases its copy only after the destination commits, deleting only what it proved travelled, so one copy takes turns at a time.
- History, attachments, owned Canvases and a Code thread's branch and work travel. Credentials, the provider's session, Full access, grants, processes and ignored files never do.
- A Work thread brings its folder's files only when it is that folder's sole user (maintainer request, 2026-11-09). The destination never writes into an occupied path or widens file permissions.
- A move starts in the thread's Environment tool or Prepare to shut down, which never preselects Hand over or Stop and move (maintainer request, 2026-11-08). Stop and move is the person's choice in a window, checked per thread on the server.
- A move that cannot finish names one journaled reason, leaves the thread on the source, and Prepare to shut down never says Safe to shut down (maintainer request, 2026-11-08).

Not built yet:

- A view of another member's thread inside this window: not built; Open there uses the destination's web app.

Status: Partly built. Since: 2026-11-07. Detail: [Hub and spokes: moving a thread to another member](hub-and-spokes.md#moving-a-thread-to-another-member) and [Hub and spokes: moving a thread, screens](hub-and-spokes.md#moving-a-thread-screens).

### Coding sessions on any connected computer

A person starts and manages a coding session on whichever of their computers they choose, from any window, phone or browser connected through Octant. The hub coordinates, and each computer runs and authorizes its own work (maintainer request, 2026-11-19).

- The hub is the front door and directory and carries no session traffic; two computers can pair directly with no hub.
- A create the window cannot route is refused with a sentence and never runs on this computer.
- A device the member's own person paired acts as that person there. A device only the hub introduced acts within that member's Act hub-grant item, checked at every request; unticking Act refuses its next act and ends its sessions (maintainer decisions, 2026-11-20 and 2026-11-21).
- The hub admits a member's window guest only to the Projects its own Act list names, set only from a window on the hub (maintainer decision, 2026-11-21).
- Every connected device is told when a new device joins or pairs, and Remove stays with a window on the host and an owner device (maintainer decision, 2026-11-19).
- A window acting as its own person can bootstrap a local Code Project onto another computer over the direct paired session, never the hub, copying only ignored files the person ticked (maintainer decision, 2026-11-24). A two-machine smoke is an owed maintainer check.
- Settings › Remote access shows a connections map and keyboard-accessible list separating transport path (LAN or Tailscale) from trust reason (`Paired by you` or `Introduced by the hub`), showing unconfirmed members clearly, drawing hub peer edges unmeasured as `Both in the hub`, and starting existing local pairing or hub join-code flows from drag or multi-select only when one end is this computer (maintainer decision, 2026-11-28).
- A hub-introduced window opens threads on reachable hub members directly (never relayed); when the thread's Project is outside `Act`, it renders a read-only Watching bar with Connect to reply (ordinary pairing verified against that computer's origin and pin) and hides composer, approval, and Stop controls while the host refuses mutations. Residual risk accepted: with `Act` unticked, a hub-introduced device can still read Code transcripts on that member (maintainer decision, 2026-11-28). Two computers and a hub on a real Tailscale network plus one Connect is an owed maintainer check.

Not built yet:

- The rest of hub coordination, beyond guests and windows reaching spokes directly: designed, not built.
- Image attachments in a session on another computer: not built.
- The hub telling its own window about a spoke or standby it added: not built. A real phone is a maintainer check.
- The load level beside the roster in a window: not built.

Status: Partly built. Since: 2026-11-19. Detail: [Hub and spokes: the hub coordinates](hub-and-spokes.md#the-hub-coordinates-each-member-runs-its-own-work) and [decisions](hub-and-spokes.md#decisions).

### Octant Nightly

Octant Nightly is a second desktop app that installs beside Octant, follows the preview ring, and works on the same data, whose folder Octant's host alone owns. Octant is one binary with the channel switch Stable | Preview | Nightly, and never follows preview itself (maintainer decision, 2026-11-05).

- On macOS and Linux Nightly runs its own host on its own data by default, so it works without Octant installed; set to Octant's data it is a client of Octant's running host. It never runs a host on Octant's data, and Windows Nightly is always a client (maintainer decision, 2026-11-27).
- Nightly can import Octant's history, settings and keys into its own data, and a later import merges Octant's newer work while keeping Nightly's own. Octant's data is only read (maintainer decision, 2026-11-27).
- Each app validates its own signed identity and its peer's on every exchange, refuses a feed signed for the other, and never installs the other through its update (maintainer decision, 2026-11-06).
- A Nightly client reaches native operations only through a closed, lease-bound allowlist. Remote access, hubs, pairing, owner unlock and host identity stay Octant-only (maintainer decision, 2026-11-06).
- Every embedded Browser gap, accessibility included, blocks the first Nightly publication, and Nightly's popups add no authority (maintainer decision, 2026-11-06).
- Windows and Linux Nightly keep the same-user trust floor through kernel-held peer checks; same-user unconfined code is inside the floor. Linux stays in scope (maintainer decision, 2026-11-06).
- Nightly publishes only after its usable-client preflight, and a maintainer approves the first scheduled publication.

Not built yet:

- A signed Nightly installation: waiting on the maintainer checks below.
- Maintainer checks owed: a signed pair and signed install (the Preview install row included), a signed test-data host and `octant-nightly` run, real-account sign-ins, a packaged Electron run with physical IME and VoiceOver, an Octant candidate carrying the host feature list, roll-forward on a published release, the preflight on a scheduled release, a packaged Linux pair on a real desktop, packaged Windows lifecycle acceptance, and approval of the first scheduled publication.
- A packaged run of importing from Octant (the window preference copy runs only there), and showing in the thread that uncommitted changes stayed in Octant's folder.
- Windows Nightly test data, installation, and Work and Code: separate gates.

Status: Partly built. Since: 2026-11-05. Detail: [Octant Nightly](nightly-app.md): [one host serves both](nightly-app.md#one-host-serves-both), [Nightly's own data](nightly-app.md#nightlys-own-data), [importing from Octant](nightly-app.md#importing-from-octant), [maintainer decisions](nightly-app.md#maintainer-decisions-2026-11-06), [native-main admission](nightly-app.md#native-main-admission), [Windows client trust](nightly-app.md#windows-client-trust), [Linux client trust](nightly-app.md#linux-client-trust) and [the usable-client preflight](nightly-app.md#the-usable-client-preflight).

## Code tooling

### Language servers

A Code thread's editor gets diagnostics and go-to-definition from separately launched language servers that run under Code Project and thread authority. They are an executable component kind on the activation ladder.

- Language servers are Code only, quarantined until reviewed, and installing one never trusts or enables it. The repository never chooses what runs.
- A `static` server reads the checkout read-only with no network and no exec, needs no approval, and serves Plan.
- A `repo-tooling` server runs confined like a terminal with per-checkout approval, is refused in Plan, and starts unasked at Full access ([the Full access rule](#the-full-access-rule)). Its answers stay marked as outside content.
- Replies carry bounded text and ranges, never server commands or edits to other files. Octant hosts no other editor's extension API.
- Octant Harness edit results attach bounded language-server errors and never block for approval (maintainer decision, 2026-11-19).
- On Windows a server runs as [Windows below Full access](#windows-below-full-access) says.

Status: Built. Since: 2026-10-26. Detail: [Language services: launch classes](language-services.md#launch-classes), [authority](language-services.md#authority) and [maintainer decisions](language-services.md#maintainer-decisions).

### Debugger

A person, at a local window or on a device they paired, picks a debug configuration and starts a confined debug session. An agent starts, controls, reads and stops one through the plugin-shaped `octant_debug` tool: unasked at Full access, approval-gated below it, and refused in Plan (maintainer decision, 2026-11-12).

- The agent starts only a configuration the Project holds. Below Full access one answer per session covers starting, controlling and evaluating in it, also after outside content; the card names environment variables, never their values (maintainer decision, 2026-11-13).
- Below Full access a person's start needs a confirmed configuration. Repository configurations are proposals until confirmed.
- Attach is Full access only, refused below it and in Plan, and never reaches Octant's own processes, another user's, or a program outside the thread's checkout (maintainer decision, 2026-11-13).
- What a session shows reaches the agent bounded, redacted and marked as outside content. The program is confined by the thread's posture as a terminal is.
- On Windows a session runs as [Windows below Full access](#windows-below-full-access) says.

Not built yet:

- Attach: the tool offers no attach yet.
- The macOS confined-program smoke: needs a Mac.

Status: Partly built. Since: 2026-10-27. Detail: [Language services: debugger authority](language-services.md#debugger-authority), [agent debug tool rules](language-services.md#agent-debug-tool-rules) and [approval and starting](language-services.md#approval-and-starting).

## Disposable desktops

### Leases and authority

A Project owns at most one desktop recipe, which only a person edits, and a thread leases a throwaway desktop from it. The server checks every lease command against the thread's current authority before any provider call.

- A lease belongs to one Work or Code thread. Lease counts are Settings defaults a person changes at a local window or a person-paired device; a hub-introduced device is refused (maintainer decision and request, 2026-11-12).
- Failures are named refusal values, never throws or hangs.
- Teardown runs on a host-owned path that stays authorized after archive, recipe removal or plugin disable, and can only release, verify and list.
- Any client that may open the thread may view and operate its desktop; the person's own input needs no approval and is journaled.

Not built yet:

- Work-mode leasing: only Code turns carry a desktop destination today.
- The recipe editor on the phone: the Project route and paired browser support setting and removing recipes for a Full host-person paired device; the phone has no Project settings screen.

Status: Partly built. Since: 2026-10-26. Detail: [Disposable desktops: model](disposable-desktops.md#model) and [authority](disposable-desktops.md#authority).

### Desktop isolation and transfer

A desktop holds no host credential and no checkout. Host files enter only through an explicit, journaled transfer of one checkout-relative file, and the separately approved preview carries only the named application's HTTP and WebSocket traffic.

- A host-local desktop runs in a dedicated Linux sandbox with its own network namespace and no host loopback (maintainer request, 2026-11-12). A cloud desktop's key never enters the desktop.
- Nothing is copied back except screenshots and recordings, as host-held evidence.
- Plan refuses transfers. A transfer to a cloud desktop asks unless "Confirm each billed desktop" is off (maintainer request, 2026-11-12).
- A transfer to a desktop on this machine is unasked at Full access and outside Strict (maintainer decision, 2026-12-07), and under Strict asks once per thread below Full access (maintainer decision, 2026-11-13). Under Strict that answer, and Remember for this Project, are withdrawn once the thread reads outside content (maintainer decision, 2026-11-22). Remember never covers a cloud desktop.
- A dev-server preview is one person-granted port into a ready host-local lease, expiring with it and never restored after restart.

Not built yet:

- Network for a host-local desktop through the filtered egress proxy: not built, so today a host-local desktop never has network and a recipe that asks for it is refused. Only a cloud recipe without a placement may allow network.
- Artifact transfer on macOS: reads refuse `path-unverifiable` until a macOS handle-path check is built, while screen and input ship first (maintainer decision, 2026-11-28).

Status: Partly built. Since: 2026-10-26. Detail: [Disposable desktops: isolation](disposable-desktops.md#isolation), [artifact transfer](disposable-desktops.md#artifact-transfer) and [lease-bound dev-server preview](disposable-desktops.md#lease-bound-dev-server-preview).

### Desktop lifecycle and teardown

Every lease has a hard expiry, and ending a lease always destroys the desktop and verifies it is gone.

- Expiry and idle release are recipe defaults a person changes, up to a recipe maximum (maintainer request, 2026-11-12). An agent may extend only a host-local lease; a billed lease keeps a hard expiry.
- The host journals a lease before calling the provider and tags the resource; on restart it destroys every unreleased lease and orphan before admitting a new one.
- Release counts only when the provider confirms the resource is absent; otherwise the lease stays release-failed and blocks that provider.

Status: Built. Since: 2026-10-26. Detail: [Disposable desktops: lifecycle and teardown](disposable-desktops.md#lifecycle-and-teardown).

### Desktop providers and billed placements

Desktop providers are plugin contributions through the `desktop-provider` seam: the host owns leases, authority and teardown, and the driver only translates. Cloud desktops run only on the person's own account, and Octant operates no cloud.

- A person confirms each billed or off-machine lease unless they turned off "Confirm each billed desktop", which is on by default and set only by a person at a local window or a person-paired device (maintainer decisions, 2026-11-12 and 2026-11-13).
- Billed desktops are off until a person sets a mandatory monthly spend cap; each lease is estimated and refused over it. Agents cannot change the cap, and a hub-introduced device is refused (maintainer request and decision, 2026-11-12).
- A billed provider must set a provider-side expiry, or the host destroys the desktop. Octant never installs, starts or stores a credential for a daemon.
- Cua Spaces is offered on Linux and macOS hosts behind the local daemon socket; when no daemon is found, Settings shows a plain "Get Cua Spaces" link only and never bundles, installs, starts, updates, or signs it in (maintainer decisions, 2026-11-28).

Not built yet:

- The spend cap in the paired browser and phone: the server admits it, the paired screens are a UI follow-up.
- Live smokes of each driver: owed.

Status: Partly built. Since: 2026-10-28. Detail: [Disposable desktops: provider seam](disposable-desktops.md#provider-seam), [authority](disposable-desktops.md#authority) and [billed placements](disposable-desktops.md#expiry-and-teardown-when-the-daemons-host-may-die).

## Bots

### Bots, with Navigator as the lead bot

A bot is a lasting, app-wide assistant on one host with its own name, role, instructions, model, access level, Work home, never-ending conversation, memory, routines and optional sandboxed desktop. Navigator is the lead bot on every host.

- A bot is not a fourth mode: its conversation is a Work thread in its own home Project, with a Work thread's tools and authority.
- A new bot starts at Auto where its provider has its own reviewer and at Ask first otherwise, never at Full access by default (maintainer request, 2026-11-12).
- Paying, buying, or sending a message as the person always asks, at every level and in routines.
- A bot desktop reaches the web only through a host proxy that refuses private and host addresses, and holds no host credential or checkout.
- A bot signs in only with logins the person gave it, on those logins' sites; the model never reads them.
- Paired browsers and phones may create bots and answer their cards, except billed desktop starts and login grants.
- The first step is built on Navigator: its main-workspace thread view, its lower-rail anchor above usage and account with bot status badges (waiting asks, replying, reply failed, new reply), and its thread-dock tab under **Bots** bound to the active thread's context ([Navigator panel](#navigator-panel); maintainer decisions, 2026-12-01 and 2026-12-07).

Not built yet:

- The bot registry, home Projects, Navigator's Work conversation, every bot other than Navigator, and everything after them in the build plan of [Bots](bots.md).

Status: Partly built. Since: 2026-11-08. Detail: [Bots](bots.md).

## To-dos

### The person's to-do list

A person keeps their own to-dos in one list that every device and computer they connected shows, tags each to Projects and their own tags, filters them, and starts a thread from one when ready.

- The list lives on one list host (the hub, this host, or a paired computer the person names). Only that host journals to-dos.
- A local window and the person's paired devices may change the list. Agents, routines, delegated runs and peer hosts are refused; only the person ticks a to-do off.
- Stale edits are refused as changed elsewhere, never merged. An unreachable list host shows a stale, read-only list, and nothing is queued as offline work.
- A to-do's links carry no authority: Start opens an ordinary new-thread draft whose own creation checks decide, and nothing starts until the person sends.
- The destination and every name in code and copy are To-dos, never Tasks.
- Owed checks: physical hub verification, and physical two-computer verification.

Status: Built. Since: 2026-11-14. Detail: [To-dos](todos.md).

# Computer use

[Architecture](../architecture.md#process-topology) states the system boundary.

## Browser and Computer tool admission

**Browser and Computer are tools, not mentions.** The host offers them on
every eligible turn, and the agent uses them when the person's request needs
them. No composer selection exists, and neither the tool definition nor the
message text grants anything: authority comes from the person's approval at
the moment of action. A Browser or Computer selection left in an older draft or
queued message still decodes, is kept with the turn as journaled, and is
ignored; the composers drop it from a restored draft with a note.

- **Browser** is offered in Work and Code when the provider carries app-managed
  tools, never in Chat. The first effect on each origin asks inline; at Full
  access only a signed-in profile page asks
  ([the Full access rule](../architecture.md#security-and-authority)). In Plan
  the definition is present, the reads of the page already open still run
  under every other gate, and every effect is refused.
- **Computer** is offered in Chat, Work, and Code only when all of these hold:
  the bundled plugin is enabled, there is a screen bridge or a leased desktop,
  the provider carries app-managed tools, the tool is not constrained out, and
  the turn is not in Plan or a Side Chat's. Otherwise no definition is offered
  at all.
- **Providers.** Claude Code and Codex carry both tools; other providers carry
  them only through a verified app-tool transport, per the table above. A
  runtime without app tools gets neither, and Settings says so on its card.
- **Agent context** is the definitions plus one host line per offered tool, 40
  tokens or fewer, saying what the tool is for, that it asks first, and that
  what it reads is data. Detail stays behind the tool's `help` or `describe`.
- **Destination.** A send names a disposable desktop by its destination alone;
  without one, Computer acts on this Mac, or on a screenless host's one running
  desktop of the thread.

Dropping the chip widens what an agent may _ask_ for, since any eligible turn
can request control, including one that has read hostile content. The
selection used to be the person's intent for each send; these rules put that
intent at the moment of action instead:

- At Full access outside Strict, Computer use requires no first-action
  approval (maintainer decision, 2026-11-19). Below Full access (and under
  Strict at Full access), the first Computer action on each application in a
  thread asks once: no app grant exists until the person approves one. A
  thread grant lasts the thread and covers that application, owner, and
  authority only. It has no clock: it ends when the task is stopped, when the
  thread is archived or otherwise stops being active, when its provider,
  model, or authority changes, when Computer is disabled, and at a host
  restart, because thread grants are held in memory. On a Project-scoped
  thread targeting this host's applications, the first-action approval also
  offers **Remember for this Project** (never offered on a one-time ask under
  Strict after outside content), which journals the `(projectId, appId)` grant
  with actor and timestamp in shell settings so later threads in that Project
  proceed without first-action approval across restarts while other Projects
  still ask; Settings › Computer use lists each remembered application and
  forgets it on request (maintainer request, 2026-11-12; built).
- Below Full access under Strict, once outside content has entered the thread
  (a Browser page, a tool result, imported content), no standing grant
  (thread or remembered Project) carries a Computer action: every action asks
  again, for that one action, with no Project remember option, and the ask
  names what marked the thread. Outside Strict, and at Full access, outside
  content marks the thread without making later actions ask again. The level
  and Strict state are read from the thread as they stand when the action is
  asked, so lowering a thread or turning Strict on brings the ask back on its
  next action, and a Code turn sent below its thread's level asks.
- The approval card shows the agent's stated reason, quoted as its words, and
  the outside sources with their last read.
- The person approves (including **Remember for this Project**) and stops
  control of this Mac at a local window or a device the host's own person
  paired (`actsAsHostPerson`), recorded with that actor and timestamp; a
  hub-introduced or restricted device, agent, routine, hub, or peer host is
  refused (maintainer decisions, 2026-11-12 and 2026-11-19; built). A desktop
  lease's approvals are asked in the thread.
- Stop, cancellation, a changed authority, or turning the plugin off revokes
  control.

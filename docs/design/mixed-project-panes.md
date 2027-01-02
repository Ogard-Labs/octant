# Threads from several Projects in one window

This topic specification owns mixed-Project split layouts: how one window holds
threads from several Projects of the same kind and host while each pane keeps
its own Project's authority. [Workspace](workspace.md#panes-and-content-navigation)
owns split panes and navigation; [Architecture](../architecture.md#security-and-authority)
owns server-enforced Project and binding boundaries.

A person may drag a thread from one Project into a window showing a thread from
another (or choose **Show side by side**), for every kind of thread, including
server (SSH) Projects beside local ones. Each pane keeps its own Project's
authority; mixing modes or hosts stays refused.

## 1. Requirements

### Sources

| ID  | Location                                                                                                                                     | What it contributes                                                                                                              |
| --- | -------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------- |
| S1  | Maintainer request, 2026-11-14                                                                                                               | Threads from several Projects side by side in one window's panes; plan before building; authority stays server-enforced          |
| S2  | [Workspace: Panes and content navigation](workspace.md#panes-and-content-navigation)                                                         | "One visible tree belongs to one authority context (host, mode, Project, and bound root)"; drop and Show side by side rules      |
| S3  | [Workspace: Panes and content navigation](workspace.md#panes-and-content-navigation)                                                         | Layout persists per window, mode, and Project context under the workspace pane lifecycle                                         |
| S4  | [Architecture: Security and authority](../architecture.md#security-and-authority)                                                            | A turn keeps its checkout; app-managed tools follow the window's standing authority when each call runs                          |
| S5  | [Architecture: thread bindings](../architecture.md#one-thread-and-its-bindings) and [principles](../architecture.md#overview-and-principles) | Modes and Project binding are server-enforced; a thread keeps its kind; a text thread has no filesystem or shell authority       |
| S6  | [Architecture: Extensions and skills](../architecture.md#extensions-and-skills)                                                              | Installation, trust and enablement stay separate; discovery grants nothing                                                       |
| S7  | Code, read on 2026-11-14 at `188c6977f` (section 3, "Today")                                                                                 | Where the one-Project rule lives and every server check that reads it                                                            |
| S8  | AGENTS.md, [Building Within The Product Rules](../../AGENTS.md#building-within-the-product-rules)                                            | Never move an authority decision into the renderer; never widen a thread's authority                                             |
| S9  | Maintainer answers, 2026-11-14                                                                                                               | Q-1 every kind of thread at once; Q-2 no; Q-3 yes, and clicking back on a mixed view's thread restores it; Q-4 no limit; Q-5 yes |
| S10 | [Server Projects](server-projects.md)                                                                                                        | A server Project binds no folder of this host; its terminal is checked against window, binding and registry                      |

### Requirements

| ID    | Requirement                                                                                                                                                                                                | Priority | Acceptance criterion                                                                                                                                                                                                                                   | Sources |
| ----- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ------- |
| FR-1  | A person can place a thread from another Project of the same kind and host into a pane of this window by dragging it to a pane edge or centre, or by Show side by side, in every thread                    | Must     | Given a checkout window showing a Project A thread, when the person drops a Project B checkout thread on a pane edge, then the window shows both threads in two panes and no refusal is announced; the same for folder threads and for memory Projects | S1, S9  |
| FR-2  | Each pane acts only with its own Project's authority                                                                                                                                                       | Must     | Given panes for A and B, a turn in the A pane that asks for B's terminal, board, sibling transcript, text context or a device approval is refused `unauthorized`; the same call from A for A succeeds                                                  | S1, S4  |
| FR-3  | The server alone decides which Projects a window may reach; the renderer's claim of a pane's Project is never trusted                                                                                      | Must     | A layout operation whose surface claims Project B while naming a thread of Project C records C (or refuses), never B                                                                                                                                   | S5, S8  |
| FR-4  | Mode and host mixing stay refused                                                                                                                                                                          | Must     | Dropping a folder thread into a checkout layout, or a thread on another host into this layout, is refused with today's messages and new-window offer                                                                                                   | S2, S5  |
| FR-5  | Every pane names its Project at every pane width                                                                                                                                                           | Must     | In a window with panes from two Projects, each pane's title row shows which Project the pane belongs to, also in a narrow pane; assistive technology reads "Project B, thread title"                                                                   | S1      |
| FR-6  | The dock, bottom panel and their tools follow the active pane's Project                                                                                                                                    | Must     | Activating the B pane shows B's Files, terminal and Browser in the dock; nothing from A stays on screen in a B tool                                                                                                                                    | S1, S2  |
| FR-7  | Approvals and questions name the Project they belong to                                                                                                                                                    | Must     | An approval raised by the B pane's turn shows B's name on its card and in Needs you, while the A pane is active                                                                                                                                        | S4      |
| FR-8  | Removing the last pane of a Project ends the window's reach to it                                                                                                                                          | Must     | After the B pane closes, attaching to B's Project terminal from this window is refused, and a still-running B turn's window-held calls refuse as after a rebind today                                                                                  | S4      |
| FR-9  | A mixed layout survives reload and restart, and reconciles against Projects that were archived or relinked meanwhile                                                                                       | Must     | After B is archived, the restored window shows B's pane as the mode welcome and no longer reaches B                                                                                                                                                    | S3      |
| FR-10 | Windows that show one Project behave exactly as today                                                                                                                                                      | Must     | The existing shell policy, workspace, checkout access and Browser authority suites pass unchanged                                                                                                                                                      | S2, S3  |
| FR-11 | Project-scoped skills and provider plugins resolve on the pane's or turn's own Project (Octant plugin enablement itself is host-wide)                                                                      | Must     | A Project-root skill from A is offered only for the A pane and not for the B pane; a Project's own provider plugins load per turn from the turn's own Project                                                                                          | S6      |
| FR-12 | Mixing adds no context-attach reach: a composer may attach, by drop or by `#` mention, exactly the threads it could in a one-Project window                                                                | Must     | With an A pane and a B pane open, the A composer's `#` list and drop accept exactly what a window showing only A accepts; a B checkout thread it could not reach before is refused and nothing of it is read                                           | S2, S9  |
| FR-13 | A sidebar click on another Project's thread moves the window as today                                                                                                                                      | Must     | Clicking a B thread in a window showing only A switches the window to B and stows A's layout, as today                                                                                                                                                 | S9      |
| FR-14 | Clicking a thread that is part of a stowed mixed layout brings that whole mixed layout back                                                                                                                | Must     | A window shows A and B side by side; the person clicks a C thread (the window moves to C), then clicks the B thread: the A and B layout returns with B's pane active                                                                                   | S9      |
| FR-15 | Server (SSH) Projects mix with local Projects and with each other                                                                                                                                          | Must     | A server folder Project thread dropped beside a local folder thread shows in its own pane; its Files panel reads only server metadata; its terminal opens only while the window admits it                                                              | S9, S10 |
| NFR-1 | No count limit on Projects per window; the existing layout bounds hold                                                                                                                                     | Must     | A window takes a Project in every pane up to the existing 64-pane limit; no refusal names a Project count                                                                                                                                              | S9      |
| NFR-2 | The admission check adds no measurable cost to a request                                                                                                                                                   | Should   | `windowAdmitsProject` over a 64-pane layout runs in under 50 µs in the domain test                                                                                                                                                                     | S7      |
| CON-1 | Authority checks run on the server before effects; the renderer's refusal is a courtesy                                                                                                                    | Must     | Every new check has a server-side test                                                                                                                                                                                                                 | S8      |
| CON-2 | Installation, trust and enablement stay separate steps; mixing Projects never enables a plugin, skill or MCP server                                                                                        | Must     | FR-11 test                                                                                                                                                                                                                                             | S6      |
| CON-3 | Server Projects keep their own window, binding and registry checks, judged against the pane's Project                                                                                                      | Must     | FR-15 test, plus: removing the server from the registry ends its terminal in the mixed window as today                                                                                                                                                 | S10     |
| ASM-1 | A paired device and a local window already hold equal reach by maintainer decision (2026-11-12), and a device scope already reaches every active checkout Project; so a multi-Project principal is not new | —        | —                                                                                                                                                                                                                                                      | S4      |

### Traceability

| Source statement                                                                      | Disposition                              |
| ------------------------------------------------------------------------------------- | ---------------------------------------- |
| "threads from several Projects in one window's panes" (S1)                            | FR-1                                     |
| "per-pane capability, per-thread checks on the server" (S1)                           | FR-2, FR-3, D-1, D-2                     |
| "terminal/browser/approvals/file access" (S1)                                         | FR-2, FR-6, FR-7, section 4              |
| The dock and each pane's header showing which Project a pane belongs to (S1)          | FR-5, FR-6                               |
| "what breaks or must be refused (mode and host mixing, text/folder/checkout threads)" | FR-4, section 4 refusals                 |
| "keep installation, trust and enablement rules intact" (S1, S6)                       | FR-11, CON-2                             |
| "authority server-enforced, never in React only" (S1, S8)                             | FR-3, CON-1                              |
| "One visible tree belongs to one authority context" (S2, S3)                          | Replaced by D-1 on approval              |
| Q-1 every kind of thread at once (S9)                                                 | FR-1 for every kind of thread; one build |
| Q-2 "no" (S9)                                                                         | FR-12                                    |
| Q-3 "yes, but clicking back on the thread with the mixed view restores it" (S9)       | FR-13, FR-14, D-3                        |
| Q-4 "don't limit, let the resolution/user decide" (S9)                                | NFR-1                                    |
| Q-5 "yes" (S9)                                                                        | FR-15, CON-3                             |

## 2. Scope

- In: FR-1 to FR-15, NFR-1, NFR-2, CON-1 to CON-3, for all Projects, local and server.
- Out: mixing modes in one visible tree; mixing hosts; attaching another
  Project's thread as context (a maintainer, 2026-11-14); converting a thread's
  kind or moving it between Projects (unchanged `move-*-thread` commands); any
  change to paired devices, remote web clients, or desktop window registration
  (a maintainer, 2026-11-14, by choosing per-pane authority within one window).
- Later: nothing deferred.

## 3. Conceptual design

### Purpose

Let a person keep threads from several Projects of one mode on screen in one
window, each pane working exactly as it would alone in its own window. The window
does not gain a merged authority: it holds a set of Project admissions derived
from what is on screen, and each thread, terminal, Browser page and approval
still acts only for its own Project. It does not mix modes or hosts, and it does
not let one Project's turn reach another Project's services or content.

### Prior baseline

Before this design shipped, `WindowWorkspace`
([contracts shell.ts](../../packages/contracts/src/shell.ts)) held a single
`WorkspaceContextKey` per binding in `contextByMode`, and every server check
compared `contextByMode[mode].projectId` directly against the thread's Project.
Because a window bound one Project per binding, "the window's Project" and "the
turn's thread's Project" were accidentally identical, which silently confined a
turn's window-held calls (terminals, board, approvals, `#thread` reads, text
context). Multi-Project windows break that coincidence; closing it explicitly
via per-turn narrowing (D-2) and derived window admissions (D-1) is the core of
this design. Desktop window registration (`projectRootPicker.ts`) holds only
window capability and renderer identity, never Projects.

### Context map

```
 Person ──drag/drop, typing, approvals──▶ Renderer (apps/web)          [no authority]
                                             │ window capability + layout op
                                             ▼
 ╔═════════════════ trust boundary: bridge secret / window capability ════════════╗
 ║ Host server                                                                    ║
 ║   Workspace policy ──▶ Window admissions {A, B, …} per binding (derived, D-1)     ║
 ║        │                                                                       ║
 ║   Request checks: window admits P?          Turn checks: P == turn's Project? ║
 ║        │                                          (D-2)                        ║
 ║   Project services: terminals, board, Git, Browser, Canvas, previews, approvals║
 ╚════════════════════════════════════════════════════════════════════════════════╝
       │ turn of Project A            │ turn of Project B        │ server Project S
       ▼                              ▼                          ▼
  Runtime confined to A's checkout   …to B's checkout       SSH to S's server folder
```

Threats at the window boundary: **elevation** (a turn in A reaching B's
services through the shared window), **spoofing** (a renderer naming B for a
pane that holds C, or adding B without a person's gesture), **disclosure** (B's
transcript, terminal output, Project memory or Browser page shown in A's dock or
pulled into A's turn), and **tampering by confusion** (a person approving or
typing for the wrong Project because the panes look alike).

### Capabilities

| Capability                                                        | FRs                                    |
| ----------------------------------------------------------------- | -------------------------------------- |
| Admit another Project's surface into a pane of this window        | FR-1, FR-3, FR-4, FR-15, NFR-1         |
| Judge every request and every turn call against the right Project | FR-2, FR-8, FR-11, FR-12, CON-1, CON-3 |
| Show which Project each pane, tool and request belongs to         | FR-5, FR-6, FR-7                       |
| Persist, stow, restore and reconcile a mixed layout               | FR-9, FR-10, FR-13, FR-14              |

### Components

| Component                                 | Responsibility                                                                                                             | Requirements                                 |
| ----------------------------------------- | -------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------- |
| Workspace contract (`packages/contracts`) | Each pane carries its own context key; the window's per-binding context stays the lead Project                             | FR-1, FR-9, FR-15                            |
| Workspace policy (`packages/domain`)      | Resolves a pane's context from its surface, admits or refuses, derives the admission set, stows and restores mixed layouts | FR-1, FR-3, FR-4, FR-13, FR-14, NFR-1, NFR-2 |
| Window admission check (`apps/server`)    | One helper, `windowAdmitsProject`, replacing every equality site, server Project checks included                           | FR-2, FR-8, FR-10, FR-15, CON-3              |
| Turn standing authority (`apps/server`)   | A turn's window-held calls and context reads are judged on the window's admission and on the turn's own Project            | FR-2, FR-8                                   |
| Pane presentation (`apps/web`)            | Project mark in every pane title, dock and bottom panel per active pane, approvals labelled, drag no longer refused        | FR-5, FR-6, FR-7, FR-11                      |

### Domain concepts

- **Lead Project:** the window's `contextByMode[mode]` Project. It is the key a
  layout is stowed under and the default for a new thread's composer. Nothing
  about authority is special to it.
- **Pane context:** the host, mode, Project and bound root of one pane, resolved
  by the server from the pane's surface. A server Project's pane has no bound
  root of this host.
- **Admission set:** for one mode, the lead Project plus every pane context's
  Project in that binding's visible layout. It is derived, never stored on its own.
  A stowed layout admits nothing. While the window's Zen desk is in front, the
  Projects of the threads on it count as well, each in its thread's own binding
  ([Zen](workspace-presentation.md#zen)). `windowAdmitsProject` judges a
  `WindowReach`: the workspace, and those desk threads read when a check needs
  them. The desk half is never part of the workspace the host stores.
- **Mixed layout:** a layout whose panes hold more than one Project.
- **Turn's own Project:** the Project of the thread the turn runs in, captured
  when the turn starts (as the checkout already is).

## 4. Logical design

### Component contracts

- **Workspace policy** provides `resolvePaneContext(surface, resolves)` (sync,
  pure), `recordPaneContext(workspace, operation, resolves)`,
  `admissionSet(workspace, mode)`, and `windowAdmitsProject(workspace, mode, projectId)`.
  `resolveWorkspaceContext` admits thread surfaces of another Project of the
  same kind and host while still refusing another kind, another host, and a
  preview or Canvas of another Project (their bound root is not known to the
  pure policy; Files follow the lead). `recordPaneContext` re-resolves the
  placed surface server-side (never trusting operation fields for the Project,
  FR-3), stores its `context` on the pane, and omits `context` for context-free
  surfaces (welcome, Settings, Side Chat), project-less surfaces, or panes in
  the lead's Project. On `switch-project-surface`, the policy stows the outgoing
  layout under its lead and looks most-recently-stowed first for a stowed layout
  holding the opened thread before falling back to the one keyed by the
  destination context (D-3); a restored layout is rebased onto the new lead
  (panes in the old lead receive explicit context; panes in the new lead lose
  theirs). Reconciliation on restart and stowed restore clears any pane whose
  context names an inactive Project or no longer resolves to its recorded
  context into the mode welcome with no context (`paneOwnContext`), and judges
  preview/Canvas panes against their own Project.
- **Window admission check** provides `windowCanAccessCheckoutProject` and
  `windowCanAccessFolderProject` with unchanged signatures, answering membership
  in the admission set (`windowAdmitsProject`) rather than equality with the
  lead Project. Server sites that judge a Project for its own sake (checkout and folder threads,
  child pending requests, agent run creation, Browser authority, folder tooling
  and server folder Project actions, text context and image scope, usage scope,
  and workspace wiring) use `windowAdmitsProject`; lead-only sites (new-thread
  default Project, Canvas/preview routes where only the lead's are placed,
  surface catalog, and mention fallback) stay on the lead, guarded by the
  `window-lead-read` check in `bun run style:check` (R9). For a one-Project
  window the answer is identical (FR-10).
- **Turn standing authority** uses `CodeProjectAccess.standingAuthority(turnProjectId, read)`:
  inside it, `canAccessProject(scope, P)` is true only when the window is live,
  admits `P`, and `P` is the turn's own Project. Folder turns fix their Project at
  turn start without reading the window, Browser derives the Project from the
  thread and checks window admission, and text context reads narrow the same
  way. A turn whose thread moves Project keeps its captured `projectId` until it
  ends. It guarantees a turn never reaches another pane's Project, whatever the
  window admits (D-2).
- **Composer context attach** (drop and `#` mention) adds no cross-Project reach
  from mixing (FR-12). In checkout threads (`codeMentionWithinReach`) and text threads
  (`folderlessMentionWithinReach`), reach is judged against the composing thread's own
  Project (or the mode's lead Project for a composer without one; Side Chat uses
  its source thread's reach). Both composers pass `readerThreadId` on search,
  drop, and `resolve-mentions` preflight so the `#` picker lists only what the
  composer may attach. Folder threads' `#thread` reads and mentions keep their existing
  design where every window may Open any active folder Project's thread
  (`windowCanOpenProject`), while a folder turn's tools still reach only its own
  Project.
- **Pane presentation** (`SplitWorkspace` with `projectNamesById`) reads pane
  contexts from the bootstrap and change feed; it may refuse cross-mode/host
  drops early for speed but never admits on its own. When a layout holds another
  Project (`layoutHoldsAnotherProject`), every pane names its own Project
  (never borrowing the lead's) with accessible name `"Workspace pane: <Project>, <title>"`;
  where room is short the Project gives way to its mark before the title is cut, and
  a cut title is whole in its tooltip. One-Project windows render unchanged. The
  dock, bottom panel, and
  Project-scoped skills follow the active pane (`activePaneContext`), while
  Octant plugin enablement stays host-wide and a Project's own provider plugins
  load per turn from the turn's own Project. Needs you rows name their Project
  and approval cards render inside their thread's own pane.

### Domain model

```
WindowWorkspace
  contextByMode[mode]: WorkspaceContextKey       -- lead Project (unchanged)
  layouts[mode]: split tree
     pane { paneId, surface, context?: WorkspaceContextKey }   -- new, optional
  stowedLayouts[]: { context (lead), layout, activePaneId }    -- unchanged shape;
                                                                  layout may be mixed
```

Invariants: a pane's `context.mode` equals its layout's mode and `context.host`
equals the lead's host; a pane whose surface carries a Project has a context
whose Project equals what the resolver returns for that surface; context-free
surfaces (welcome, Settings, Side Chat) have no context; a root-backed surface
with no Project of its own (Files) takes the context of the pane it opens in; a
server Project's context has `boundRoot: null`, so local root-backed surfaces
fail closed in its pane as they do in its own window today. An absent `context`
means the lead's, so every workspace persisted today decodes unchanged. The
admission set has no count limit beyond the layout's existing 64 panes.

### Data ownership

| Datum                              | Owner                                            | Readers                                   |
| ---------------------------------- | ------------------------------------------------ | ----------------------------------------- |
| Pane context                       | Workspace policy, journaled by the shell service | Every server check, the renderer          |
| Admission set                      | Derived by the workspace policy on read          | Window admission check                    |
| Stowed mixed layouts               | Workspace policy, journaled by the shell service | Workspace policy on open                  |
| Turn's own Project                 | The turn (captured at start with its checkout)   | Turn standing authority                   |
| Project terminal, board, approvals | Their existing services, keyed by Project        | Unchanged; asked through the checks above |

### Integration

The renderer sends the same `split-pane`, `replace-pane-surface` and
`pin-in-pane` operations; the server resolves and journals the pane context and
returns the workspace. A sidebar click keeps sending today's open intent; the
server decides whether it restores a stowed mixed layout. Approval routing
("every local window that may drive that thread") and Needs you read
`windowAdmitsProject`, so a mixed window receives every shown Project's
requests. The change feed already publishes workspace versions; the renderer
redraws pane marks from them.

### Scenario walkthroughs

**W1, drop B into A's window (FR-1, FR-3, FR-4, FR-5).**

1. Person drags a B checkout thread row onto the right edge of the A pane.
2. Renderer sends `split-pane` with the B thread surface (no longer refused or
   rerouted for another Project of the same kind and host).
3. Shell service calls `resolveWorkspaceContext`: the resolver reads the B thread
   from the journal, gets context (local, code, B, B's root), checks mode and
   host, and writes it on the new pane.
4. Shell service journals the workspace; the lead stays A.
5. Renderer shows two panes, each with its Project mark.

**W2, a turn in A reaches for B (FR-2, the riskiest path).**

1. A's turn calls the app-managed `#thread` read naming a B thread.
2. The checkout runtime runs the call in `standingAuthority(A, …)`.
3. `canAccessProject(window, B)`: the window is live and admits B, but B is not
   the turn's Project, so it refuses `unauthorized`. The read returns the
   ordinary refusal; nothing of B is read.
4. The same holds for B's Project terminal, board, device approvals and, in
   text threads, B's Project memory and context.

**W3, B pane closes while B's turn runs (FR-8).**

1. Person closes the B pane; the admission set becomes {A}.
2. B's turn keeps its captured checkout (unchanged rule) and its file and
   process tools keep working until it ends.
3. B's next window-held call (terminal, board) refuses, exactly as a rebind or
   closed window does today. Its next turn needs a window that admits B.

**W4, click away and back (FR-13, FR-14).**

1. The window shows A and B side by side. The person clicks a C thread.
2. The policy stows the A and B layout under its lead (A) and shows C. The
   admission set is now {C}: the stowed layout admits nothing, so A's and B's
   window-held terminals retire as on any switch today.
3. The person clicks the B thread. The policy finds a stowed layout holding B's
   thread and restores it, with B's pane active; C's layout is stowed in turn.
4. Restore reconciles each pane (W5) before the admission set is read.

**W5, restore after B was archived (FR-9).**

1. Host restarts, or a stowed layout is restored.
2. Reconciliation visits each pane: B is not an active Project, so the pane
   becomes the mode welcome and loses its context; B's terminals already ended
   `authority-revoked` when B was archived.

**W6, an approval from B while A is active (FR-7, FR-6).**

1. B's turn raises a site approval; routing finds this window admits B.
2. Needs you and the B pane's composer card name B; the dock still shows A's
   tools because A is active. Answering is keyed by B's thread, as today.

**W7, a server Project beside a local one (FR-15, CON-3).**

1. Person drops a server folder Project S thread beside a local folder thread.
2. The resolver gives the pane context (local host, work, S, no bound root).
3. In S's pane, Files reads only server metadata and Browser stays unavailable.
   S's terminal opens only while the window admits S, Developer tools are on and
   the registry login still matches; closing S's pane retires its SSH session,
   as switching the window away from S does today.

### What must still be refused

| Placement                                                        | Today   | With this design | Why                                                                           |
| ---------------------------------------------------------------- | ------- | ---------------- | ----------------------------------------------------------------------------- |
| Another Project, same kind and host (memory, folder or checkout) | Refused | Admitted         | The request                                                                   |
| A server Project beside a local one, same kind                   | Refused | Admitted         | Q-5                                                                           |
| A Project of another kind, or a thread with another binding      | Refused | Refused          | Each binding has its own layout, tools and authority; a thread keeps its kind |
| Another host                                                     | Refused | Refused          | One layout talks to one host's transport and journal                          |
| A thread of another Project dropped on a composer as context     | Refused | Refused          | Q-2: it would carry B's content into A's turn                                 |

### Security risks and how each is closed

| Risk                                                                                                                        | Closed by                                                                                                                                                             |
| --------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| R1 A turn in A reaches B's terminal, board, sibling transcript, Project memory or device approval through the shared window | D-2: turn checks require the turn's own Project. Slice 1 ships this before any window can mix                                                                         |
| R2 A renderer names B for a pane whose surface belongs to C, or adds a Project without a gesture                            | FR-3: the server resolves every pane's context from the journal; operation fields naming a Project are hints only. Layout operations still need the window capability |
| R3 B's content shows in A's dock or bottom panel                                                                            | FR-6: tools already resolve against the active pane and never show another pane's content; the tests add a mixed-window case                                          |
| R4 The person approves or types for the wrong Project                                                                       | FR-5 and FR-7: Project in every pane title at every width, Project name on approval cards and Needs you rows, terminal tabs named by Project                          |
| R5 Reach lingers after B's pane is gone, or survives in a stowed layout                                                     | FR-8 and D-1: the admission set is derived from the visible layout on every check; stowed layouts admit nothing; nothing is cached                                    |
| R6 A plugin enabled for A acts in B                                                                                         | FR-11, CON-2: dock contributions and tool selection resolve on the pane's Project; mixing never enables anything                                                      |
| R7 Admission grows large                                                                                                    | NFR-1: no count limit by maintainer decision; the existing 64-pane and 512 KiB layout limits bound it, and D-2 keeps a large set from widening any turn               |
| R8 A restored layout revives reach to an archived or relinked Project                                                       | FR-9: per-pane reconciliation on restart and on every stowed restore                                                                                                  |
| R9 A missed equality site keeps the old rule and refuses, or a new site trusts the lead only                                | One helper (`windowAdmitsProject`) and a check in slice 2 that refuses `contextByMode[...].projectId` comparisons outside the domain helper                           |
| R10 Another Project's content enters a turn through the composer                                                            | FR-12: context attach is judged on the lead context, never the admission set                                                                                          |
| R11 A server Project's SSH session outlives its pane                                                                        | CON-3: its terminal checks read `windowAdmitsProject`, so closing the pane retires the session as a window switch does today                                          |

### NFR mechanisms

| NFR   | Mechanism                              | Arithmetic                                                                                             | Numeric |
| ----- | -------------------------------------- | ------------------------------------------------------------------------------------------------------ | ------- |
| NFR-1 | No count check; existing layout limits | At most 64 panes, so at most 64 Projects per binding; each pane context adds under 200 bytes: ≤ 13 KiB | Yes     |
| NFR-2 | Linear walk over the layout, no I/O    | At most 64 leaves, one string compare each: well under 50 µs                                           | Yes     |

### Risk register

- **A missed site.** About twenty places compare the window's one Project today;
  missing one either refuses a legitimate mixed pane (safe, annoying) or, if a
  site is widened without D-2's narrowing, opens R1. Mitigation: slice 1 lands
  D-2 alone; slice 2 replaces every site through one helper with a check.
- **ASM-1** leans on device scopes already reaching every active checkout Project. If
  a maintainer reads the window binding as a deliberate extra guard beyond that,
  D-1 needs revisiting.
- **Building every binding and server Projects at once** makes slice 2 large.
  Mitigation: slice 2's tests run per binding, and slice 1 already closes R1 in every thread before slice 2 lands.
- **Presentation confusion** is the residual risk no server check removes, and
  it grows with no count limit; FR-5 and FR-7 get rendered QA, not only unit
  tests.

## 5. Decisions

### D-1: A window admits a derived set of Projects; panes carry their own context (Accepted, 2026-11-14)

Context: the window must reach several Projects without a new stored grant that
could drift from what is on screen. Options: (a) store an explicit Project list
on the window; (b) derive the set from the visible panes, keeping the lead
context; (c) give each pane its own window-like capability. Choice: (b). What is
on screen is what is admitted, closing a pane or switching away ends reach, and
every persisted workspace decodes unchanged. (c) would need desktop and
transport changes for no added safety, because the server already resolves
every pane.
Consequences: every equality check becomes a membership check; the Workspace and
Decisions rule states that one visible tree belongs to one host and one mode
while each pane keeps its own Project's authority.

### D-2: A turn's window-held calls are judged on the turn's own Project (Accepted, 2026-11-14)

Context: in a one-Project window, the window's Project and the turn's Project
are always identical, so window standing authority confined a turn by accident.
Options: (a) judge on the window's admission set; (b) judge on the admission set
and the turn's own Project. Choice: (b). It changes nothing for a one-Project
window and is the one thing that keeps a mixed window from becoming a bridge
between Projects.
Consequences: `standingAuthority` takes the turn's Project; the folder and text
turn paths, text context reads and the Browser resolver narrow the same way.

### D-3: A click still moves the window; a click on a stowed mixed layout's thread brings it back (Accepted, 2026-11-14)

Context: a single click on another Project's thread switches the window's
Project, stowing the layout under its lead, and clicking a thread that was in a
mixed view restores that mixed view (S9). Options: (a) key stowed layouts by
every Project they hold; (b) keep the lead key and, on open, look first for a
stowed layout that holds the opened thread. Choice: (b). The stowed shape stays
the same, a thread is in at most one place, and the lookup is a walk over at
most twelve stowed layouts.
Consequences: mixing happens only by drag or Show side by side; a mixed layout
comes back from any of its threads; a thread that was moved into another layout
since is found where it is now.

## Verification

| Criterion                   | Test                                                                                                                                                                                                                  |
| --------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| FR-2, FR-8 (checkout turns) | `codeProjectAccess.test.ts` "reaches only the turn's own Project, even when the window reaches another"                                                                                                               |
| FR-10                       | Existing standing, routine, queued-device, provider cloud, git hunk and checkout runtime suites                                                                                                                       |
| FR-1, FR-3                  | `shellPolicy.test.ts` ("opens another Project's surface in its own pane…", "records the Project the host resolves…"); `shellService.test.ts`; web split-drop test                                                     |
| FR-4                        | Cross-host and cross-mode refusal tests in `shellPolicy.test.ts`                                                                                                                                                      |
| FR-8                        | `shellPolicy.test.ts` ("admits an edge-dropped Project while its pane is open and no longer once it closes"); `windowCodeProjectAccess.test.ts`                                                                       |
| FR-9                        | `shellService.test.ts` ("…clears that pane once the Project is archived"); `shellProjection.test.ts` ("restores a pane's own Project context…")                                                                       |
| FR-11, CON-2                | `shellPolicy.test.ts` ("names the active pane's own Project as the mode's active one…"); `App.test.tsx` ("asks for skills and plugins of the active pane's own Project, not the lead's"); `useCommandSkills.test.tsx` |
| FR-12                       | `threadMentionService.test.ts` (checkout and text mention reach in a window showing several Projects); `FolderlessWorkspace.test.tsx` (`readerThreadId` scoping)                                                      |
| FR-14                       | `shellPolicy.test.ts` ("brings a mixed layout back, with the clicked thread's pane active…")                                                                                                                          |
| NFR-1, NFR-2                | `shellPolicy.test.ts` ("answers admission over a layout of a different Project in every pane in under 50 microseconds")                                                                                               |
| R9                          | `check-code-style.test.ts` ("counts a read of a window's lead Project in server code and nowhere else"); `bun run style:check`                                                                                        |
| FR-5                        | `SplitWorkspace.test.tsx` ("names each pane's own Project, never the lead's for the other pane")                                                                                                                      |
| FR-6                        | `App.test.tsx` ("serves the Project of whichever split pane is active in a window showing two Projects")                                                                                                              |
| FR-7                        | `App.test.tsx` ("shows an approval a thread of the other Project raised inside that thread's pane while the lead pane is active"); `requests.test.tsx`                                                                |
| FR-2 (Browser)              | `browserAuthorityResolver.test.ts` ("gives each pane's thread its own Project's Browser scope in a window showing several Projects")                                                                                  |
| FR-2 (folder threads)       | Covered by construction (`folderTurnService.ts` checks the thread's own Project against active folder Projects without reading the window)                                                                            |
| FR-13                       | `shellPolicy.test.ts` (Project switch stows outgoing layout and restores on switch back); `useShellController.test.tsx`                                                                                               |
| FR-15, CON-3                | `projectTerminalService.test.ts` ("opens beside a local Project's pane and ends its reach once its own pane closes"); `windowCodeProjectAccess.test.ts`                                                               |

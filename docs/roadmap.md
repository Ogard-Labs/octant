# Octant roadmap

One concise view of Octant's current direction, planned tracks, and intentional
non-goals. This document records direction, not product rules or build status:
see [Architecture](architecture.md) for what is built today and why, the
[design index](design/README.md) for topic owners, and Linear for planned,
unstarted, and in-progress backlog.

## Current direction

Octant's first stable release target is Apple Silicon macOS, with Linux and
Windows desktop shipping the same product under each platform's native
confinement and update boundaries
([Current Release Boundary](architecture.md#current-release-boundary)).

Core built foundation:

- **[One kind of thread](architecture.md#one-thread-and-its-bindings)** — what a
  thread can do follows from what it is given: nothing, a folder (with No-project
  scratch folders) or a checkout (with multi-repo worktree sets). Read-only Plan
  access, coordinators, Ship `git-branch` delivery, Git/PR workflows, and
  host-local routines.
- **Durable local-first host** — authoritative SQLite journal, rebuildable
  projections, automatic startup projection recovery, retention/purge with
  tombstones, Secret guard, Octant Shield, and user-owned artifact replica sync.
- **Tier-1 and generic/ACP providers** — deep native integration for Claude Code
  and Codex, paired with honest generic and ACP
  support for OpenCode, Pi, Mistral Vibe, and other ACP agents.
- **[Octant Harness](design/native-harness.md#octant-harness-as-a-provider)**
  (experimental) — Octant's own agent for models reached with a key, a sign-in
  or an address, off until a person turns it on.
- **App-managed tools and workspace** — Agent Browser (profiles, extensions,
  flows, captures, uploads/downloads, sign-in handoff), Computer use,
  disposable Linux desktops, Server Projects over SSH (including Boat.dev cloud
  machines with wake-on-open), confined LSP language services and DAP debugger
  (`launch` and `attach`), iOS Simulator (`describe-ui` and tap-by-element) and
  Android emulator panes, Canvas and its public links, Home custom
  widgets, rendered file previews and clickable citations, and Navigator as the
  lead bot.
- **[Direct computer links](design/hub-and-spokes.md#direct-computer-links)**
  — pair each computer independently over private HTTPS. Choose where new
  checkout drafts run and approve worker access, shared services and
  [pull request access](design/pull-requests.md#sharing-a-pull-request-between-personal-computers)
  separately. Paired browsers support host administration. The iOS and
  Android apps are companion clients.
- **[Move a thread](design/hub-and-spokes.md#moving-a-personal-conversation)**
  — take an idle thread to another of your own approved
  computers. The source stays read-only after release. Prepare several
  moves before shutting down or send a separate Git handover.

## Cleanup after the interface refresh

Recheck the refreshed shell before extracting components. Preserve the
composer's behavior, focus and documented keyboard shortcuts.

1. Exercise opening and closing every page over a draft, a thread and a split
   pane, including Archive and the libraries. Confirm that the drawer closes,
   covered panes leave keyboard navigation and the correct dock returns.
   Check the shared page selection against Home's launch and focus behavior.
2. Exercise the thread pane actions and draft session in threads with and
   without a folder, and across delayed saves, reopened drafts and restored
   windows. Recheck the [shared attention counts and paired reads](design/decision-inbox.md#finding-a-decision)
   against the refreshed panes. Keep the Inbox and run monitors live. Confirm
   that a covered pane releases optional work as well as a hidden window does.
3. Verify [turn ownership](design/thread-lifecycle.md#starting-and-stopping-turns)
   across queue dispatch, Stop and retried checkout commands during live
   sessions. Retire compatibility fields only after old journals and
   paired clients have a verified upgrade path.
4. Evaluate the same tasks on a clean install and a large existing store.
   Compare startup reads, interaction delays and UI evidence with the
   refreshed baseline. Revisit styling only after this review.

## Planned tracks (in Linear)

Active planned and remaining tracks live in Linear:

- **Bots** stay blocked until the maintainer accepts the first usable dogfood
  version. Then expand beyond Navigator (built today as the lead bot) to the full
  bot registry, per-bot home Projects, unattended bot jobs, and channel bots
  ([Bots](design/bots.md)).
- **One kind of thread** — verify the shared list, Project picker and older
  drafts across upgrades and paired devices. Exercise document and
  [Canvas](design/canvas.md) revisions without a repository. Verify the desktop's
  [per-checkout agent grants and reviewed staging](design/code-worktrees.md#repository-identity)
  with local providers. Check **Tools off** isolation across reconnects.
  Use [Bots](design/bots.md) for ongoing responsibilities.
- **Maintainer live smokes and release gates** — run hardware-, account-,
  device-, and signing-gated acceptance checks (macOS sleep/wake reconnect,
  iOS TestFlight and Android internal APK passes, direct APNs/FCM push,
  Windows 11 standard-user Strict Codex and signed installer checks, live
  enterprise/cloud smokes, scheduled Nightly publication, and public store
  submission).

## Not planned

Intentionally out of scope; changing any item requires an approved design
change:

- **A cloud account Octant needs, telemetry, or an Octant-operated hosted
  service other than the one public [Octant Connect](design/octant-connect.md)** —
  Octant stays local-first and privacy-preserving by default. Everything works
  without a Connect. Remote reach also uses LAN, Tailscale, SSH, or a Connect the
  person runs.
- **Delegation or thread moves through group membership, visitor-link
  comment posting into threads, roster trust migration, boot-without-login Mac
  daemons, and enterprise org-SSO relays for child CLIs** — retired in favor of
  a simpler one-person linked-machine model.
- **Mobile host administration screens and remote endpoints for host-local
  controls** — host administration (packages, providers/keys, replica rings,
  Shield routing, listener controls) lives on desktop and paired browser;
  external editor, Browser profile pages, worktree setup, listener
  administration, and whole-host export stay host-local.
- **AppContainer-boxing arbitrary Windows shells and non-Codex CLIs below Full
  access** — Windows ships Full access + Job Object tree reaping + packaged
  installer updates + AppContainer confinement for Octant's confined MCP
  servers and Codex Strict phase 1.
- **Bespoke per-CLI parity for generic and ACP agents** — OpenCode, Pi, Mistral
  Vibe, and other ACP agents run on their honest generic capabilities; upstream
  SDK/protocol ceilings are documented as upstream limits rather than emulated.
- **Force-pushes an agent starts on its own initiative, general task Kanban,
  unstructured fan-out race surfaces, auto-installing provider runtimes, core
  capabilities depending on optional extensions, Apple physical devices and App
  Store Connect release, file/event routines without a folder, `readOnlyHint`
  pre-suggestion, multi-repo submodule commits/rewinds, deferred board
  stack/host badges, a separate background-task origin marker for text threads, non-driver
  package admission through the provider-driver flow, and Octant-managed
  Claude subscription sign-in.**

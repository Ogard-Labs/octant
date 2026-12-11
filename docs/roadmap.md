# Octant roadmap

One consolidated view of where Octant is going. Items are grouped by horizon,
not by date; an item moves forward only when the smallest useful slice is
defined and its prerequisites are stable. This document records direction and
non-goals, not rules or live build status: see
[Decisions and requirements](design/decisions.md) for the live built and partial
inventory, the [Current Release Boundary](architecture.md#current-release-boundary)
for authorized release scope, and Linear for delivery tracking.

## Now — technical preview

The first release is the Apple Silicon macOS technical preview. Core tracks
built and being hardened for it:

- **Chat, Work, and Code as server-enforced modes** — virtual Chat Projects,
  confined Work Projects, checkout-bound Code Projects, read-only Plan mode,
  and explicit Work-to-Code promotion.
- **Durable event platform** — SQLite journal, rebuildable projections,
  forward-only migrations with backup, crash and restart recovery, and `db:*`
  tooling.
- **Provider registry and native harness** — direct HTTP, SDK/RPC, and ACP
  drivers behind one conformance harness; multi-instance accounts, provider-first
  model picker, Keychain-backed credentials, and the Octant Harness for direct
  and local endpoints.
- **Code and Work workspaces** — Monaco editor, file explorer, terminals, Git
  and managed worktrees, PR observation/creation/merge, thread boards, document
  production, Canvas documents and public links, and external-editor handoff.
- **Guardrails and security** — Ask first, Accept edits, Auto, and Full access
  with optional Strict confinement; [Octant Shield](design/shield.md#octant-shield-1),
  [Secret guard](design/secret-guard.md#secret-guard), optional runtime network
  limits, linked secret stores, and extra Project folders.
- **App-managed, provider-neutral tools** — [Agent Browser](design/browser-agent-tool.md)
  (snapshots, captures, profiles, flows, sign-in handoff), Computer use,
  disposable Linux desktops, confined test runner, Apple Development Workbench
  and Android emulator panes, and video generation.
- **Extensions, skills, and connectors** — hostile package inspection,
  install/trust/enable separation, skill discovery, bundled and third-party
  plugin seams, and MCP connectors.
- **Delegation, orchestration, and messaging** — unified managed subagents,
  [Coordinator threads](design/coordinator-threads.md) for long-lived Code work,
  host-delivered [thread messaging](design/thread-messaging.md) across threads,
  Projects, child runs, and connected hub members, and host-local
  [Routines](design/routines.md) (timed, file-arrival, event, and in-thread).
- **Remote access, Server Projects, and hub federation** — revocable device
  pairing, HTTPS private listener on LAN or Tailscale, paired browser and phone
  clients, SSH-backed [Server Projects](design/server-projects.md), and
  [Hub and spokes](design/hub-and-spokes.md) enrollment, peer grants, and
  delegation.
- **Operations and continuity** — personal and Project memory, thread fork and
  rewind, usage dashboard, optional spend ceilings, retention and confirmed
  purge, diagnostics export, onboarding, and signed update feeds.

Hardening in progress for the preview:

- Run end-to-end acceptance scenarios on real macOS hardware for credential-,
  provider-, and platform-gated paths CI cannot substitute for.
- Verify remote reconnect replay across a genuine sleep/wake cycle on real
  hardware.
- Complete internal TestFlight and Android internal build acceptance gates
  ([Mobile maturity](design/mobile-maturity.md)).
- Dogfood-driven fixes as they surface. Four shipped features take bug fixes
  only until the preview ships: artifact replica sync, the artifact mirror,
  model role slots, and local provider usage history.

## Next

Remaining work across tracks that are partly built on `main` (see
[Decisions and requirements](design/decisions.md) for item-by-item gaps):

- **Remaining plugin extraction and third-party drivers** — extract remaining
  separable host features (such as thread boards and GitHub) behind typed seams
  per [Plugin boundaries](design/plugin-boundaries.md#plugin-boundaries-and-remaining-extraction),
  and complete live smokes for [Outside provider drivers](design/outside-provider-drivers.md)
  and Linear delivery-target sync.
- **Windows desktop completion** — Work and Code run on Windows at Full access,
  below Full access with the provider's own approvals, and in Strict phase 1 for
  supported Codex threads ([Windows platform](design/windows-platform.md),
  [Windows confinement](design/windows-confinement.md)); remaining work is
  ordinary packaged startup admission, broader Strict confinement, and signed
  Windows update hand-off once the Linux signed feed has run on a real image.
- **Headless hosts, hub coordination, and multi-host UX** — finish remaining
  hub-coordinated session flows, standby/public-entrance coverage, Linux Station
  provisioning, and multi-computer desktop client gaps
  ([Hub and spokes](design/hub-and-spokes.md)).
- **Mobile maturity** — complete Android internal builds, host-originated push,
  capture and voice polish, and public store submission
  ([Mobile maturity](design/mobile-maturity.md)).
- **Language services, enterprise identity, disposable desktops, and Nightly**
  — finish remaining companion tooling, live tenant/gateway smokes for
  [Enterprise provider identity](design/enterprise-provider-identity.md),
  wider [Disposable desktops](design/disposable-desktops.md) placements,
  scheduled [Octant Nightly](design/nightly-app.md) publication, and final legal
  review of MIT/self-hosted terms and privacy documentation.
- **Live guest sharing** — waits on the foundation in its own design note; not
  among the tracks required for the first preview.

## Not planned

Intentionally out of scope; changing this requires an approved design change.

- **General task Kanban** — boards are runtime-derived Work and Code thread
  boards only; Chat has no board and work-list items never become cards.
- **Unstructured swarm, race, or model-comparison launch surfaces** — multi-agent
  work uses server-authorized managed subagents ([Managed agent runs](design/agent-runs.md))
  and explicit [Coordinator threads](design/coordinator-threads.md) rather than
  ad-hoc fan-out races.
- **Force-pushes an agent starts on its own initiative** — and any merge a hub
  or peer host starts. A Code thread's own pull-request work, its merges unless
  the person turned the Project's Agents may merge switch off, a plain
  force-push the person asked for or allowed, and a person's merge from any of
  their clients are allowed under
  [Git and pull requests](design/pull-requests.md#git-and-pull-requests).
- **Octant-operated cloud accounts, hosted relays, or telemetry** — the product
  stays local-first and privacy-preserving by default; remote reach uses LAN,
  Tailscale, SSH, and self-hosted [Hub and spokes](design/hub-and-spokes.md).
- **Auto-installing or auto-updating provider runtimes** — Octant detects
  binaries, versions, and readiness but never installs or silently updates them
  on its own; installing a missing Claude Code or Codex and provider-owned
  updates run only on the person's click.
- **Core capabilities that depend on an optional extension** — browser/computer
  use, tests, Apple validation, approvals, memory, and subagents stay
  app-managed and provider-neutral. First-class providers keep their native
  capabilities while every other provider gets a documented degraded form or
  reports the capability unsupported
  ([architecture](architecture.md#overview-and-principles)).

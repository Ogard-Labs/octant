# GitHub Repository Onboarding Threat Model

**Status:** Approved by a maintainer (2026-08-28)

**Date:** 2026-08-07 (issue-browser delta approved 2026-08-28)

**Scope:** Host-scoped GitHub authentication, normalized catalogue reads (including issue list,
search, and detail), managed clone, checkout Project binding, and create-from-issue thread context

**Design:** Implemented onboarding lives behind `/api/github/*` and is summarized in
[`../architecture.md`](../architecture.md). The approved issue-browser and create-from-issue shape
and the approved user-chosen destination and pasted-reference delta are recorded in this document.

## Overview

Octant is a local-first, server-authoritative workspace. This feature lets one macOS or Linux
host use its installed, authenticated GitHub CLI to discover accessible repositories, read bounded
metadata, and clone one user-confirmed repository into a managed inventory before binding it as an
ordinary checkout Project.

The same host-scoped connection also feeds the issue browser and the approved,
not-yet-implemented create-from-issue flow.
Issue list, search, and detail reads reuse the existing catalogue route and the `issues-read`
capability. Creating a thread from an issue injects bounded, redacted GitHub issue text as
untrusted external content. Those surfaces do not clone, bind, or write back to GitHub.

The high-value assets are the host's GitHub authorization, private repository contents, managed
repository inventory, checkout Project authority, local paths, normalized GitHub metadata, the
integrity of clone/recovery receipts, and the integrity of thread context assembled from GitHub
issue text. A compromise that exposes a token, clones an unapproved repository, writes outside the
inventory, binds the wrong repository, grants an agent broader GitHub visibility, or lets
attacker-authored issue text become instructions violates the product's core security model.

## Threat Model, Trust Boundaries, and Assumptions

### Actors and controlled inputs

- **Host user:** controls the `gh` installation, active GitHub account, credential store, inventory
  setting, repository choice, and explicit approvals.
- **Authenticated client:** may be the local desktop renderer or a paired browser. It controls
  request timing, searches, cursors, and requested actions but never becomes the authority owner.
- **Provider/agent:** controls prompts and app-managed tool inputs within current host, mode,
  Project, thread, and approval policy. It is not trusted with credentials or arbitrary repository
  discovery.
- **GitHub and network:** return attacker-influenced names, descriptions, branches, API errors,
  pagination, clone content, redirects, and transport failures.
- **GitHub issue authors:** anyone who can file or comment on an accessible repository the
  principal can read. Their text is untrusted by definition and may enter Octant when the user
  creates a thread from that issue.
- **Repository content:** is untrusted after clone. Git configuration, attributes, hooks, submodules,
  filenames, symlinks, and working-tree content may be malicious.
- **Local attacker:** may race filesystem paths or replace directories when they already possess
  access as the same host user. Octant still prevents accidental authority expansion and detects
  identity changes, but cannot defend secrets from a fully compromised user account or kernel.

### Trust boundaries

1. Renderer or remote client to authenticated Octant server routes.
2. Provider/agent tool calls to server-side capability and repository policy.
3. Server to the installed `gh` process and operating-system credential store.
4. Server and `gh`/Git to GitHub over the network.
5. Clone process to the managed inventory filesystem.
6. Verified checkout to checkout Project binding and later checkout tools.
7. One host to another host in a multi-host client; credentials and mutable state never cross.
8. GitHub issue and comment text to context assembly and the issue-browser renderer.

### Assumptions and invariants

- The host operating system, `gh` binary selected through an allowlisted executable resolution, and
  credential-store implementation are trusted components. Unknown versions or storage modes fail
  closed.
- TLS and GitHub's service identity are relied upon; Octant does not add a proxy or certificate
  bypass.
- Octant never reads a token value or accepts a token field. It strips ambient token variables
  and rejects external-token precedence.
- Every effect is reauthorized on the owning host. Renderer state and stale catalogue data cannot
  authorize clone or Project binding.
- One checkout Project binds one verified local repository identity and one optional GitHub repository
  identity. Names and paths alone are never identity.
- Full compromise of the host user or GitHub account is outside the containment guarantee, but the
  product must not amplify that compromise across hosts or expose credentials to providers/clients.

## Attack Surface, Mitigations, and Attacker Stories

### Credential disclosure or substitution

**Stories:** A malicious client asks for raw `gh` output; an error contains an Authorization header;
an ambient `GH_TOKEN` silently selects a different account; Linux `gh` falls back to plaintext; a
provider triggers authentication or scope refresh; a child process inherits Octant broker or
provider secrets.

**Controls:** strict command/field allowlists; no token-producing commands; secure-store proof;
external-token and plaintext-storage rejection; exact account/host binding; sanitized child
environments; bounded structured decoders; central redaction; no raw stdout, stderr, paths, or
environment in contracts/events; user-only setup and scope refresh.

### Confused-deputy GitHub access

**Stories:** A text agent enumerates private repositories; a checkout agent changes owner/repository in
a tool call; a paired browser queries another Project's repository; a stale scope or catalogue page
is treated as authorization; an organization repository is exposed despite missing SSO approval.

**Controls:** authenticated principal plus host/mode/Project/thread checks on every route and tool;
Project-fixed repository identity for agent reads; no raw API proxy; per-operation capability
probes; opaque cursors; bounded outputs; stale read-only state; server-side rejection of repository
or host mismatch.

### Filesystem escape and destination races

**Stories:** owner/name contains traversal; a symlink swaps the inventory or destination; a
case-insensitive collision targets another directory; a partial clone is adopted as valid; a
malicious pre-existing directory is overwritten; a restart loses ownership and deletes user data.

**Controls:** server-derived path segments; canonical component walks; exclusive
repository/destination reservation; same-filesystem staging; no overwrite or automatic
cleanup of unknown content; ownership receipts before mutation; identity revalidation before and
after atomic rename; explicit recovery states; quarantine instead of destructive repair. When the
person chooses where a clone lands, the parent folder arrives as a one-time host-issued binding
receipt (native picker or the home-confined host folder browser), the folder name is one strict
segment the server validates again, the parent is re-canonicalized and must still exist, staging
and quarantine live inside that parent so promotion is same-filesystem, and every destination
observation and promotion rule applies unchanged; the client never sends a path.

### Clone transport and repository identity confusion

**Stories:** a crafted URL embeds credentials; a redirect or renamed repository yields the wrong
origin; a fork with the same name is bound; Git configuration changes credential helpers; a bare or
submodule checkout is accepted; default branch changes during clone.

**Controls:** `owner/name` selected from a fresh normalized GitHub node identity; fixed GitHub host;
non-HTTPS `gh` protocol rejected before clone; shell disabled; no clone URL supplied by the client —
a person may paste a repository link, but only its `owner/name` is extracted, and the server resolves
it through a fresh live observation before any effect; `--no-checkout` plus an Octant-owned empty
template directory and suppressed ambient Git config;
origin URL normalization rejects userinfo, query, and unexpected hosts; post-clone fresh
node-identity observation; canonical Git common/object identity; bare and submodule-root refusal;
explicit empty-repository/default-branch outcomes. Repository content is not materialized until
identity verification passes, then only through a hardened checkout of the verified object with
hooks, optional filesystem monitors, and submodule initialization disabled.

### Process, cancellation, and recovery abuse

**Stories:** clone hangs or floods output; cancellation leaves a credentialed process; duplicate
requests clone twice; restart reports success without verification; a process continues after its
client disconnects; malicious progress text injects secrets or terminal escapes.

**Controls:** server-owned process group; fixed timeout and output bounds; terminal-control stripping
and redaction; durable lifecycle/ownership receipt; idempotent request IDs; destination locks;
explicit cancellation and forced tree cleanup; restart reconciliation that never restarts work;
success only after post-promotion identity verification.

### Untrusted repository content after clone

**Stories:** hooks, submodules, attributes, symlinks, filenames, or project scripts execute during
verification or immediately gain checkout authority; a cloned repository attempts to escape later checkout
file/terminal boundaries.

**Controls:** clone verification runs no repository code or hooks; submodule initialization is not
automatic; Project binding grants only the ordinary approval-gated checkout posture; existing file,
terminal, Git, test, provider, extension, and tool policies remain in force; Plan stays read-only;
executable actions require their normal approvals.

### Prompt injection via issue bodies and comments

**Stories:** Anyone can author an issue or comment on an accessible repository, so create-from-issue
ingests attacker-authored text by design. A body or comment that looks like a system instruction,
approval grant, or tool invocation tries to become commands; a token-shaped string tries to persist
in context; a huge body tries to exhaust the first-turn budget.

**Controls:** the renderer attaches only `{ owner, name, number }` to the draft and never assembles
issue text. At creation the server reauthorizes `issues-read` against a fresh snapshot, reads the
issue through the catalogue, redacts SECRETISH material, strips NUL and terminal-control sequences,
and injects the bounded block only through
`apps/server/src/context/externalContentFraming.ts` data-delimited framing. That framing asserts
external content never reaches instruction sections. The server appends
`thread.external-content-ingested@1` (origin `external-content`, opaque source label) so the
thread-lifetime taint projection and irreversible-approval reconfirmation apply from turn one.
Field and whole-block sizes are capped and truncation is disclosed. Content can become action only
through a model-proposed tool call that then passes full policy, per the untrusted-content policy
in [`security-architecture-threat-model.md`](security-architecture-threat-model.md).

### Issue-browser rendering

**Stories:** Markdown or HTML in an issue body smuggles a non-github.com URL, spoofs Octant chrome,
or navigates the app from attacker-authored link text; an issue URL carries userinfo or a surprise
host.

**Controls:** the issue browser renders title, body, and comments as plain text — no markdown-to-HTML.
URLs are github.com-pinned, credential-free, and shown as inert full strings. Issue content never
drives in-app navigation. Those rules close link-smuggling and UI-spoofing paths the onboarding
model never considered.

### Revocation, rate limit, and partial failure

**Stories:** local logout is presented as OAuth revocation; a revoked credential leaves cached
private data actionable; rate-limit errors trigger uncontrolled retry; one host's failure blocks all
hosts or leaks its state to another.

**Controls:** distinguish local logout from GitHub-side revocation; re-probe before authority-bearing
actions; stale caches are read-only and host-local; bounded retry/backoff with explicit reset facts;
independent host capability states and credentials; no host-to-host synchronization.

## Approved issue-browser and create-from-issue design

This shape is approved and not yet implemented. It extends the existing GitHub catalogue; it does
not replace checkout pull-request surfaces, clone, or Project binding. Credential disclosure,
confused-deputy, and rate-limit controls above apply unchanged to issue search and detail reads.

### Catalogue contracts and capability gate

`packages/contracts/src/githubCatalogue.ts` remains the only client-visible GitHub read surface.
The existing `kind: "issues"` request gains optional `search: safeText(160)` matching title text,
`#number`, or `author:` terms. The server composes the upstream query; the client never sends raw
query syntax. A new `kind: "issue"` request `{ owner, name, number }` returns `GithubIssueDetail`:
`number`, `title`, `state`, `author`, `createdAt`, `updatedAt`, github.com-pinned `url`, labels
(≤20, ≤50 chars each), bounded `body` with `bodyTruncated`, and ≤10 most recent comments (author,
`createdAt`, bounded body, truncated flag). All text fields pass the existing `safeText`/SECRETISH
filters. Failure remains `GithubCatalogueUnavailable` with capability `issues-read` — no new error
shape.

Server reads stay on `apps/server/src/github/ghRepositoryCataloguePort.ts` and
`apps/server/src/github/githubCatalogueService.ts`. Both list and detail are gated by the existing
`decideGithubCatalogueRead` policy (`packages/domain/src/githubCapabilityPolicy.ts`) with
capability `issues-read`, and they reuse the existing TTL/stale labels, bounded decoders,
`MAX_OUTPUT_BYTES`, sanitized environment, and central redaction. There is no new route:
`/api/github/catalogue/reads` already transports the union; the renderer uses `readCatalogue` on
`packages/client-runtime/src/githubClient.ts`.

### Plugin-shaped sidebar destination

The first-party GitHub plugin contributes a second `sidebar.destination`
(`destinationId: "github-issues"`, label "Issues", entry point
`builtin:github/issues-destination`). Availability is contribution present AND wired action AND
`issues-read` `available` in the authentication snapshot. Disabling the plugin removes the row;
missing capability hides it. The destination joins the existing sidebar-destination allowlist; it
is not a host-compiled checkout-only branch. Full GitHub plugin extraction remains later sequenced
work and is not a prerequisite.

The browser is host-scoped, not Project-bound. Repository selection reuses the recents/search
patterns of the existing repository picker. The list supports state filter, search, and cursor
pagination. Unavailable responses render reason, remediation, and `retryAfterSeconds`; stale pages
carry the existing stale label. This surface is distinct from
`packages/contracts/src/codeProjectPullRequests.ts` and the Project-bound pull-request workspace.

### Create-from-issue framing

The composer `Create from…` control gains an Issues tab, hidden when `issues-read` is unavailable
or the plugin is disabled. Selecting an issue attaches only `{ owner, name, number }` to the draft.

A new `packages/contracts/src/githubIssueContext.ts` carries that reference as optional
`issueContext` on the mode creation requests the draft workspace already submits. At creation the
server reauthorizes `issues-read`, performs the issue detail read, and returns
`{ status: "ready", framed } | { status: "refused", reason }`. Refusal fails creation visibly.
The block enters the first turn only through `externalContentFraming.ts` and the server appends
`thread.external-content-ingested@1` via `apps/server/src/context/externalContentIngestionStore.ts`.
The thread is an ordinary text, folder or checkout thread with normal authority. Nothing links back to GitHub;
no write-back path exists in the contracts.

Injected fields, exactly: repository `owner`/`name`, issue `number`, `state`, `title` (≤256 chars),
`author` login (≤128), `createdAt`/`updatedAt`, github.com-pinned `url`, labels (≤20 × ≤50 chars),
body (≤8 KiB UTF-8, explicit truncated marker), ≤10 most recent comments (author ≤128, body ≤2 KiB
each, per-comment truncated). The whole framed block is hard-capped at 32 KiB
(`MAX_NEW_THREAD_DRAFT_INTENT_BYTES`); truncation is disclosed, never silent.

## User-chosen destination and pasted repository reference design

This shape is approved by a maintainer (2026-09-14) and implemented; it extends the managed clone and the
repository catalogue without changing any approval, verification, or revocation control above.

### Where onboarding starts

Two entry points exist and both end in the same managed-clone pipeline. The composer's Project menu
keeps "Add Project from GitHub repository" with the host's managed repository inventory as the
destination. The Add Project dialog gains a Folder | GitHub source switch for checkout Projects;
its GitHub side asks for a parent folder through the same host-issued binding receipt a bound
Project uses — the native picker where one exists, the home-confined host folder browser on a
paired browser or a headless host — plus one folder-name segment, so the same flow works when no
native sheet can open.

### Pasted references resolve on the server

The catalogue read union gains `kind: "repository"` (`owner`, `name`) served by
`/api/github/catalogue/reads` and gated on the existing `repository-catalogue` capability like the
repository page. The renderer extracts only `owner/name` from a pasted github.com URL or typed
`owner/name`; the URL itself never leaves the client, and no clone URL is ever an input. The server
answers with the same normalized `GithubRepositoryRow` the catalogue serves, from a fresh
`gh api repos/<owner>/<name>` observation that is never cached as authorization. A repository that
is not visible to the signed-in account fails closed with the ordinary unavailable reasons.

### Chosen destination

`request-clone` carries an optional `destination` of `{ parentReceiptId, folderName }`. The server
consumes the one-time binding receipt (window- and code-bound), re-canonicalizes the parent and
requires it to still exist, derives `parent/folderName` with the same segment rules, observes the
destination shape, and journals the operation before anything runs. Absent `destination` keeps the
inventory-derived destination. Staging (`.octant-incoming`), quarantine (`.octant-quarantine`), and
promotion operate beneath the chosen parent, so the rename stays same-filesystem, and the
operation's recovery, cancellation, and confinement behave exactly as they do inside the
inventory. Confirmation still binds to the exact previewed destination digest, and an existing
matching checkout is still attachable only through the explicit attach command. An expired or
spent receipt is an honest refusal that returns the person to the folder chooser; nothing is
re-created behind them.

## Multi-profile discovery, bulk cloning, disk-only cloning, and paired phone access

This extension is approved by a maintainer (2026-11-28) and implemented without relaxing any token,
origin-pinning, node-identity, or overwrite control above.

### Multi-profile `gh` discovery and keyring isolation

`GET /api/github/profiles` reads `gh auth status --json hosts` across all signed-in accounts on
`github.com` and connected GitHub Enterprise hosts; external `GH_TOKEN`/`GITHUB_TOKEN` environment
overrides remain refused. Active profiles run with `--hostname <host>` directly. Non-active profiles
run inside an ephemeral `0700` `GH_CONFIG_DIR` holding a `0600` `hosts.yml` (always removed in a
`finally` block) with `GH_HOST` set for Enterprise hosts. Because `gh` can silently fall back to a
legacy keyless `(gh:<host>, "")` keyring entry when a per-login slot is absent, every non-active
profile read, live observation, and clone verifies `gh api --hostname <host> user` matches the
requested login before proceeding and fails closed as `unauthorized` on any mismatch. Origin URL
normalization pins the staged repository's `origin` remote to the profile's canonical HTTPS host
rather than hard-coding `github.com`, and active conflict lookup scopes by `(host, nodeId)` and
destination digest.

### Bulk clone batching and disk-only completion

`request-clone-batch` accepts between 1 and 50 items (`MAX_GITHUB_CLONE_BATCH_ITEMS`, within a
64 KiB JSON body limit on `/api/github/clone/commands`). The server consumes and re-canonicalizes
each distinct `parentReceiptId` once per batch — sharing that resolved parent only within that
single batch request, never across later requests — memoizes each referenced profile's live
readiness check for the batch, observes live repository facts with bounded concurrency (4), and
rejects intra-batch duplicate `(host, owner/name)` entries and case-insensitive canonical
destination collisions per item before journaling any operation. Each ready item still journals its
own operation and requires an explicit confirmation carrying its previewed `destinationDigest` and
`nodeId`. When the person opts out of checkout Project creation, `confirm-clone` and `attach-existing`
accept `issueBinding: false`, keeping every staging, verification, and no-overwrite check intact
and transitioning directly to `completed` with `bindingIssued: false` without minting a binding
receipt.

### Host-run batches

`confirm-clone-batch` confirms up to 50 operations at once. Each item repeats the `requestId`,
`nodeId`, `destinationDigest` and `mode` the person was shown, and the host refuses any item whose
operation is missing, already running, or no longer matches that plan, so one stale item cannot
confirm a different repository or destination. Accepted items move to `queued` and the host runs at
most three clones at a time through the same staging, verification and no-overwrite pipeline. When
checkout Projects are requested, the host issues each clone's binding receipt to the requesting
window's scope and consumes it at once in its own `create-code-project`; the receipt never leaves
the host, and the resulting `projectId` is journaled on the operation. Cancelling a queued
operation removes it before any process starts. A queued operation found after a restart fails with
`restart-interrupted` instead of starting without a person present.

### Person-paired remote and phone access

`/api/github/profiles`, `/api/github/catalogue/reads`, `/api/github/catalogue/recents`,
`/api/github/clone/commands`, and `/api/github/clone/operations` are forwarded through
`remoteRoutePolicy.ts` with no catalogued action in `classifyProductAction()` and enforce
`principalActsAsHostPerson && !isAgentGrantSession` at the route handlers. Host-person-paired Full
devices (including the paired mobile app, which obtains parent-folder receipts via the existing
home-confined `/api/folders/browse` and `/api/folders/select` routes) can discover profiles, browse
repositories, and clone onto the paired host; unproved devices, restricted pairings, and
agent grants fail closed with 403. A desktop window reaches a computer it paired directly through
Electron main's bounded paired-computer channel, whose allowlist names the same five routes and no
GitHub sign-in route: signing in to GitHub on that computer happens on that computer, and the window
only ever uses accounts it already holds.

## Severity Calibration

### Critical

- Returning or persisting a usable GitHub token in renderer, provider, event, log, or cross-host
  state.
- A remote client or provider cloning/binding without owning-host authorization in a way that grants
  checkout execution over attacker-selected content.
- Filesystem escape that overwrites executable or credential material outside the managed inventory
  and is reachable by a paired client or repository-controlled input.

### High

- Cross-Project or cross-host private repository enumeration through an authorization bypass.
- Binding a different GitHub repository than the user confirmed because node identity is ignored.
- Clone cancellation/recovery leaving a credentialed process or adopting an attacker-controlled
  destination as verified.
- Persisting a plaintext GitHub token as a product-supported Linux setup path.

### Medium

- Unbounded repository metadata or clone output causing host resource exhaustion.
- Rate-limit handling that repeatedly hammers GitHub or hides stale authorization facts.
- Leaking private repository names or host paths in non-secret diagnostics to an unauthorized
  client.
- A destination collision that blocks onboarding but cannot overwrite or grant authority.
- Prompt injection through ingested issue text that causes a model to propose an irreversible
  action. Framing, taint, and the untrusted-content policy still require a fresh confirmation
  before that proposal can execute.

### Low

- Misleading but non-authorizing scope, expiry, or refresh copy.
- Search/recents ordering or pagination defects that expose only repositories the principal may
  already list.
- Cosmetic progress, responsive, or accessibility defects that do not alter authority or conceal a
  required confirmation.
- Markdown or HTML in issue text that cannot navigate, execute, or spoof chrome because the
  browser renders plain text and does not follow issue links.

Security severity is lower when exploitation requires an already fully compromised host user and
cannot expand access, persist beyond that account, cross hosts, or expose a new credential. It is
higher when an authenticated remote client, malicious provider output, GitHub-controlled metadata,
or repository content crosses a server authority or filesystem boundary without additional local
compromise.

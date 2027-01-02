# Network egress

[Architecture](../architecture.md#providers) states the system boundary.

## Harness tool egress rules

**Status: design approved by the maintainer on 2026-10-13. All four
delivery phases are in: the rule model and decision (`decideToolEgress` and
`decideToolEgressGrant` in `packages/domain/src/toolEgressPolicy.ts`), the
event and wire schemas (`packages/contracts/src/toolEgress.ts`), the host proxy
(`apps/server/src/harness/nativeHarnessEgressProxy.ts`, which reads request
heads and ClientHellos in `nativeHarnessEgressWire.ts`), the grants,
learn-mode proposals, rules lists, journal records, and recovery
(`nativeHarnessEgressRules.ts`, served by `nativeHarnessEgressRoutes.ts`, shown
in a checkout thread's Agents tab as Network access), and the confinement wiring:
the `proxied` level in the Seatbelt builder (`process/seatbeltProfile.ts`) and
the bubblewrap capsule with its forwarder (`process/linuxConfinement.ts`,
`process/proxiedNetworkEgress.ts`), chosen per command by the harness
composition (`nativeHarnessComposition.ts`) and launched by
`nativeHarnessShell.ts`, and the tainted thread's command confirmation that
grants `call` rules (`nativeHarnessApprovals.ts`).** What is not yet verified or wired is listed under
**Phase 4 settled** below. The design's approval replaces the "no local egress
proxy in this release" decision in the
[threat model](../security/security-architecture-threat-model.md#approved-decisions-maintainers-2026-08-12)
for native-harness tool processes only.

**Outcome.** A command the harness runs for a thread reaches exactly the
destination hosts and ports a person allowed for that thread, until the
allowance expires, and nothing else. A refused connection can become a
proposal the person sees, never a rule by itself.

**Where it applies.** The harness `bash` tool and the repository test runs a
harness thread starts, on a thread whose tool egress resolves
`provider-endpoints-only` (folder and checkout threads at approval-gated and
auto-accept-edits). Under
this design that policy materializes as a new third OS level, `proxied`,
instead of `allow`, so the name finally means what it says for tools: the
command reaches only what a rule names. `none` (Plan, text threads, a child
without network authority) is unchanged and runs no proxy. Full access and an
explicit network approval (`unrestricted`) keep OS `allow`. `web-fetch` and
`web-search` run in the server process, not in a confined command, and keep
their own rules above; they neither use nor consult egress rules. Provider
runtimes that run their own tools inside their own process (Claude Agent SDK,
Codex, OpenCode, ACP, Pi) share one process between inference and tools, so
thread rules and learn mode do not fit them; they run on a proxy of their own
under the [provider runtime network](#provider-runtime-network), decided by
their provider's endpoints, their Project's rules, and the person's safe
networks. An approved
`repo-tooling` language server also runs on `proxied`, whatever the starting
thread's posture, with the same proxy and launch records on an aggregate of
its own: it serves a checkout, so only its Project's rules apply, suspended
while any thread that can write its folder is tainted, whichever Project that
thread is in; its bytes taint no thread, and it raises no proposals
([Repository tooling](language-services.md#repository-tooling)).

**Enforcement point.** A forward proxy owned by the server process, one
listener per confined launch:

- **Listener.** Before a `proxied` launch the host binds a fresh listener on
  `127.0.0.1` at an OS-chosen port (macOS) or a fresh Unix socket in a `0700`
  per-launch directory under the host's data directory (Linux), and mints a
  256-bit launch token. The listener carries the launch's identity — thread,
  Project, tool call, and parent thread for a child — so every decision and
  audit record names the call that made the connection. It closes when the
  launch's process group ends. A per-launch listener rather than one shared
  port means a confined process cannot borrow another launch's identity, and a
  call-scoped rule needs no extra bookkeeping.
- **Protocol.** HTTP `CONNECT host:port` tunnels, and absolute-form plain
  `http://` requests, which the proxy forwards in origin form with
  `Proxy-Authorization` and hop-by-hop headers removed. A proxied plain
  connection carries exactly one request: the proxy forwards its head and the
  content its `Content-Length` or `chunked` framing declares, drops anything
  after it, and shuts a connection whose content does not frame. A second
  plain request on the same proxied connection would otherwise reach the
  origin undecided, under whatever `Host` it named, which a shared front end
  routes on. The rule covers absolute-form requests only: bytes inside a
  `CONNECT` tunnel are opaque, so plain HTTP a client sends through a tunnel
  (Node, for one, tunnels `http://` through `CONNECT`) can carry further
  requests with any `Host` to the tunnel's destination. That is a residual
  risk alongside fronting inside TLS and Encrypted Client Hello below. The one
  header the proxy writes is `Connection: close` in place of the client's
  own, so the client opens a new connection for its next request. Every request must carry
  `Proxy-Authorization: Basic` with user `octant` and the launch token; a
  missing or wrong token gets `407` and is recorded under one fixed entry
  (host `invalid`, port 0), never the host it named, because anyone on the
  machine can send such a request. A client that asks
  without credentials first and answers the `407` (Git's default) leaves one
  `token` refusal per connection it opens that way. A head the proxy cannot
  read one way only (a repeated `Host`, `Content-Length`, `Transfer-Encoding`,
  or `Proxy-Authorization`; both framing headers; a `Transfer-Encoding` other
  than `chunked`, or any `Transfer-Encoding` on HTTP/1.0; a folded line; a line break that is not CRLF; a
  `Connection` option naming `Host` or a framing header; a `Host` that names
  another host than the target; an origin-form or `https://` target) gets
  `400` before any decision and is not a decision record, because it names no
  destination the proxy accepted as one. A head must arrive within 10 seconds
  and 32 KiB. The proxy does not terminate TLS, inspect bodies, add
  credentials, or follow redirects; a redirect is the client's next request,
  checked like any other. When the first bytes of a `CONNECT` tunnel are a TLS
  ClientHello with a server name, that name must equal the `CONNECT` host or
  the tunnel closes (`sni-mismatch`). That stops a client naming an allowed
  host to the proxy and a different one to a shared front end; fronting by a
  Host header inside TLS, plain requests inside a tunnel (above), and
  Encrypted Client Hello remain a residual risk stated in the approval copy
  for wildcard and CDN-hosted rules.
- **Decision order per request.** Token, then destination syntax (an IP
  literal, a port outside 1–65535, or a name that is not a valid DNS name
  refuses), then the rule match, then resolution, then the private-destination
  check on every resolved address, then connect. A refusal at any step answers
  `403` with a one-line reason the command's output shows, such as
  `octant-egress-refused: no-rule registry.npmjs.org:443`.
- **DNS and rebinding.** The confined process does no resolution: proxy-aware
  clients send the name in `CONNECT`, and the OS rules below leave it no
  resolver to ask, which also closes DNS as an exfiltration channel. The proxy
  resolves the name itself with the same all-addresses lookup `web-fetch` uses,
  refuses when any answer is private, and connects to the address it checked,
  so a name cannot pass the check and then resolve somewhere else. Each
  `CONNECT` resolves afresh; the proxy keeps no cache of its own.
- **Private and loopback refusals.** The proxy refuses any destination that
  resolves to an address `isPrivateAddress` (in `nativeHarnessWebFetch.ts`)
  classifies as private, under every rule, including a wildcard rule whose
  subdomain resolves privately. This is what keeps the proxy from being a path
  to the Octant server's own API, the remote listener, a local inference
  endpoint, a LAN service, or cloud metadata. A rule cannot name an IP literal,
  `localhost`, or a single-label name. There is no private-destination
  exception in this design.
- **Forcing traffic through it on macOS.** The Seatbelt profile for `proxied`
  replaces `(allow network*)` with one rule,
  `(allow network-outbound (remote ip "localhost:<port>"))`, keeping the trust
  daemon lookups and public trust material `allow` already opens (TLS still
  runs in the client). It opens no `mDNSResponder` socket or DNS service
  lookup, no other loopback port, no inbound rule, and no UDP. Seatbelt's
  remote-address filter accepts only `*` or `localhost` as the host, which is
  why the allowlist cannot live in the profile itself.
- **Forcing traffic through it on Linux.** The bubblewrap capsule keeps
  `--unshare-all` without `--share-net`, so it has a private network
  namespace whose only interface is loopback, binds the per-launch socket
  directory read-only, and does not bind `/run/systemd/resolve`. An
  Octant-owned forwarder starts first inside the capsule, listens on
  `127.0.0.1` at a fixed port in that private namespace, relays each accepted
  connection byte-for-byte to the Unix socket, then runs the command and exits
  with it. The forwarder holds no policy; the token and every decision stay
  with the host proxy.
- **Environment.** The launch environment adds `HTTPS_PROXY`, `HTTP_PROXY`,
  and `ALL_PROXY` (and their lowercase forms) set to
  `http://octant:<token>@127.0.0.1:<port>`, empty `NO_PROXY`/`no_proxy`, and
  `NODE_USE_ENV_PROXY=1`. The environment is advisory: a client that ignores
  it reaches nothing, because the OS rules deny direct egress. SSH remotes,
  raw TCP, UDP, and HTTP/3 fail under `proxied`; HTTPS Git remotes, npm, pip,
  cargo, Go, and curl honour the variables. The token is visible to the
  command itself and may appear in its output; it is worthless once the launch
  ends and is never journaled or logged by the host.

**Rule model.**

- **Shape.** A rule names one destination host — an exact name or
  `*.suffix`, which matches subdomains but not the suffix itself and needs at
  least two labels after the wildcard — and one port (default 443). Names are
  compared in lowercase IDNA ASCII form without a trailing dot. A rule has an
  id, a scope, an absolute `expiresAt`, the principal who granted it, and the
  approval it came from. At most 64 live rules per thread and per Project.
- **Scope.** `call` (one launch; ends with it), `thread`, or `project` (every
  `proxied` launch of every thread in that Project). A child with network
  authority uses its parent's live rules and holds none of its own, so it is
  never wider than its parent, and a parent's revocation or expiry reaches it
  at once; a child without network authority stays `none`. Taint reaches it
  the same way: a child's launch is checked against its parent's taint as well
  as its own, and when either thread is tainted the standing rules are
  suspended for that launch, so the single-use confirmation described under
  Taint below is asked on the parent's thread, where the child's proposals
  already surface. Rules are local to
  the host that granted them: they are never exported, synced, or replicated,
  and a paired device sees them only as the host reports them.
- **Expiry.** Every rule expires; there is no permanent rule. Thread rules
  offer `call`, 1 hour, 8 hours (the default), and 7 days; Project rules
  offer 7 days (the default) and 30 days. The proxy compares `now` against
  `expiresAt` on every new request and on every chunk relayed through an open
  tunnel, so a rule is dead at `expiresAt` whatever a timer or a sleeping
  machine did, and its tunnels close then. Revocation, and a thread taking in
  outside content, close them at once: the host decides every open tunnel
  again, for every proxy these rules serve, a `repo-tooling` language
  server's included, so an idle tunnel does not wait for its next chunk.
  Expiry is derived from the stored timestamp rather than journaled as its own
  event, so replay reaches the same answer with no clock-dependent record.
  The host keeps an expired rule in memory for 24 hours after it first sees
  the rule expired, during which a request it would have matched is refused
  `expired`; after that a sweep (at most one a minute, run when rules are
  read) drops it, and the same request is refused `no-rule`. Learn mode
  proposes both alike, and neither changes when the rule stopped allowing
  anything. The 24 hours and the minute run on the host's suspend-aware
  uptime, not the wall clock: a clock set forward cannot drop a rule that is
  live again once the clock is corrected, and a clock set back does not stop
  the sweeps.
- **Who grants.** Rules arise only from answering a `network-access` approval
  — a learn-mode proposal or a person adding a rule in the thread's rules
  list — never from a model tool call, a tool result, a reviewer, or
  configuration a repository ships. Thread and call rules may be granted by
  anyone who may already answer that thread's approvals, a paired device
  included under its existing clamps. Project rules need the host's own person:
  at a local window whose workspace holds the Project, or on a device that
  person paired, which is journaled as the device that granted (maintainer
  decision, 2026-11-12).
  [Octant Shield](shield.md#octant-shield-1) may answer a per-call `network-access` prompt on a
  thread that is not tainted. Its answer produces `call` rules for that one
  launch and nothing wider, journaled as `thread.egress-rule-granted@1` with
  the reviewer as the granting principal; it cannot grant a thread or Project
  rule. A tainted thread's single-use confirmation needs a person, so the
  reviewer cannot answer it.
- **Taint.** Taint suspends standing rules, matching the rule that a
  remembered "always" approval stops covering its class once a thread is
  tainted. On a tainted thread every `bash` call already needs a single-use
  confirmation; that prompt lists the hosts the thread's thread and Project
  rules name, preselected, and the person confirms the set this call may
  reach. What is confirmed becomes `call` rules for that launch only. Thread
  and Project rules are neither applied nor grantable from a tainted thread,
  so an injected command cannot inherit a host allowed before the injection,
  and an allowed host that accepts anonymous or attacker-supplied writes
  cannot carry data out without a person seeing that host for that command.
- **Output taints.** Bytes a command receives from an outside host are
  untrusted content, so every `proxied` launch that received any, a `bash`
  call or a repository test run alike, taints the thread, consistent with the
  rule that a harness result bringing in
  outside content taints. The proxy counts bytes received per launch, from
  every allowed destination, including entries beyond the summary's 64-entry
  cap, and the launch summary carries that total. The server appends the
  thread's taint event from the total, before the tool result returns to the
  model and in the same step as the summary; when the taint cannot be
  recorded the call reports `unavailable`, so the model never reads output
  the journal has not marked. The two events are on different aggregates and
  a server can exit between them, so the summary is the durable fact: at
  startup, any summarized launch whose total is above zero and whose thread
  carries no taint event taints that thread before a turn is admitted. A
  refused request, and a launch that received
  nothing, do not taint. The taint is the thread-lifetime one, which only a
  person clears, so a package install or a clone taints the thread and later
  `bash` calls need the single-use confirmation above; that is the accepted cost of
  letting a command read from the network.

**Learn mode.** A per-thread setting, on by default for `proxied` threads.
With it on, a request the proxy refuses for `no-rule` or `expired` records a
proposal — host, port, the launch that asked, and a count — and still
refuses: the connection fails, the command sees the refusal, and nothing waits
on the person. When the call ends, the thread's open proposals surface as one
`network-access` request listing each host with a scope and expiry choice;
granting creates the rules and the model may retry. Proposals are a separate
record the proxy's decision function never reads, so no number of attempts,
and no proposal left unanswered, grants anything. Refusals for a private
destination, an IP literal, a token, or an SNI mismatch are not proposable.
Proposals are bounded at 16 distinct hosts per launch and 64 open per thread;
beyond that refusals are counted, not proposed. A proposal from a tainted
thread is marked and can only be granted as a `call` rule on the next
confirmed call. A child's proposals surface on its parent's thread with the
child named, and granting them grants the parent. With learn mode off, the
refusal reaches the command's output and nothing is proposed. The setting is
`thread.egress-learn-mode-set@1` on the thread's `thread-egress` aggregate, and
a person who may answer the thread's approvals switches it. A launch's
proposals are raised in one append when it ends; a host and port already open
on the thread is not proposed again, and a rule granted for a proposal's host
and port, or a decline, closes it. A proposal that cannot be recorded is a
suggestion lost, never a grant.

**Audit journal.** On the thread's own `thread-egress` aggregate unless noted,
not on the thread aggregate; payloads carry host,
port, scope, `expiresAt`, rule and launch identity, the server-resolved
principal, and the thread's taint at the time, never a token, URL path, header,
or body:

- `thread.egress-rule-granted@1`, `thread.egress-rule-revoked@1`, and on the
  Project's `project-egress` aggregate `project.egress-rule-granted@1` and
  `project.egress-rule-revoked@1`. A grant is journal-first: a rule whose event
  cannot be appended is not in force.
- `thread.egress-proposal-raised@1` and `thread.egress-proposal-declined@1`.
- `thread.egress-launch-started@1` before a `proxied` launch's listener
  accepts a connection: launch identity and time. When it cannot be appended
  the launch refuses before the command runs.
- `thread.egress-decisions-recorded@1` while the launch runs: each distinct
  host and port first decided, or whose counts changed, with its decision,
  reason, request count, and bytes each way. The proxy flushes a batch once 16
  entries are first decided, and every changed entry every 5 seconds, so a
  crash loses at most that tail of decisions and counts, never more. A launch
  names at most 24 allowed and 28 refused destinations; past those a decision
  still counts, under one overflow entry (host `overflow.invalid`, port 0) for
  allowed and one per refusal reason, so its records hold at most 64 entries,
  its summary is never truncated, and it writes at most four batches beyond
  one per 5 seconds however many requests it makes. When a batch cannot be
  appended, or its append has not answered within 10 seconds, the proxy
  refuses new requests for that launch (`audit-unavailable`) and keeps
  existing tunnels until they end. A launch start or summary append that has
  not answered within 10 seconds counts as not appended.
- `thread.egress-launch-summarized@1` when the launch ends: the final totals,
  including the bytes received that taint the thread, a count of request heads
  refused as unreadable or too large (they name no destination, so they appear
  nowhere else), and each distinct host and port, at most 64 entries with a `truncated` flag. It is appended before
  the tool result returns to the model; when it cannot be, the call reports
  `unavailable`, so the model never acts on egress the journal does not hold.
- `thread.egress-launch-incomplete@1`, appended at startup for every launch
  that has a start event and no summary, because the server exited first.
  Its record holds what the batches captured and says the tail is unknown.
  Because the bytes received are then unknown too, recovery taints the thread.
  The recorded batches cannot show that a launch ended, so recovery taints for
  every incomplete launch rather than guessing from them. Recovery also taints
  the thread for a launch that was summarized with bytes received but whose
  taint event is missing. A launch's taint is recorded under its own content
  reference (`tool-egress-launch:<launch id>`), and recovery reads the journal
  for that event, not the taint projection, so a mark a person cleared
  afterwards stays cleared. Until a launch's mark is written, the host treats
  its thread as tainted for every egress decision and grant.
- `thread.egress-learn-mode-set@1`: learn mode on or off, and the person who
  switched it.

**Rules phase 3 settled.** The design left these open; each keeps authority
where it was or narrows it:

- _Where a `call` rule comes from._ A `call` rule names a launch id, so it can
  be granted only for a launch that has one: the reviewer's per-call answer
  and the tainted thread's single-use confirmation, both of which phase 4
  wires to the `bash` prompt. The proposal card and the rules list offer the
  thread lifetimes (1 hour, 8 hours, 7 days) and the Project lifetimes. A
  `call` rule leaves the lists and stops counting toward the 64-rule limit when
  its launch is summarized or marked incomplete; its expiry, at most 8 hours
  after it is granted, bounds a launch that never ends.
- _Which proposals count as tainted._ A proposal is marked tainted when the
  thread it surfaces on or the launch's own thread is tainted, so a child that
  took in outside bytes on a clean parent proposes as tainted; the launch's
  taint is recorded before its proposals are raised. A launch whose summary
  cannot be recorded has an unknown byte count, so it taints its thread as
  recovery would, and its proposals are tainted too. When a tainted launch asks
  for a host that already has an open clean proposal, a tainted proposal
  replaces it. The host remembers every host and port a tainted launch asked
  for, per thread and per Project, after the proposal is declined or answered
  with a `call` rule, and refuses a thread rule (exact or a wildcard covering
  it) on that thread and a Project rule anywhere in that Project, whatever the
  answering surface sends.
- _One answer, two aggregates._ An answer that grants thread and Project rules
  appends to `thread-egress` and `project-egress` in one journal transaction,
  so it lands all or nothing; when it cannot, the answer reports
  `unavailable` and nothing it asked for is in force.
- _Unreadable revocations._ A revocation that no longer decodes still revokes:
  replay drops its rule when the rule id can be read, and otherwise stops
  applying every rule on that aggregate and refuses new grants there.
- _Who reaches the surface._ The rules lists and answers are served at
  `/api/native-harness/egress/threads/<thread id>` with the same thread check
  as the harness session's approvals. Like those approvals the route is not in
  the paired-device catalogue today, so a paired device reaches it only once it
  may answer the thread's approvals; the server takes the principal from the
  authenticated request and refuses a Project rule from any device the host's
  own person did not pair either way.
- _Purge._ A thread purge erases the thread's `thread-egress` aggregate. Project
  rules are the Project's: a thread purge leaves `project-egress` in place,
  including the id of the thread a rule was granted from, and a Project erase
  removes it and drops the host's live copy of those rules at once. A child's
  proposals live on its parent's aggregate, so purging the child leaves its
  opaque thread id, tool call id, and the hosts it asked for in the parent's
  proposal records until the parent is purged.
- _What phase 4 inherits._ A launch's taint lands when `finish()` runs, not
  when its first bytes arrive, so another launch of the same thread running at
  the same time is not suspended mid-run by it. A rule granted while a launch
  runs reaches that launch at its next request, even if that launch has
  already fetched outside content its thread is not yet marked for.
- _What a restart reads._ Startup rebuilds the store in journal order from
  the rule, proposal, learn-mode, launch start, summary, and incomplete
  records, and from the launch marks (`tool-egress-launch:` references) among
  the threads' outside-content records. It reads decision batches only for
  launches still open, the ones recovery summarizes, and takes each
  `thread-egress` aggregate's version from the journal. The rows it leaves
  out cannot change a rule, a taint, a clamp, or what recovery writes, so the
  journal skips them in SQL and never decodes them. A test compares this with
  a replay of every row on seeded journals, unreadable revocations included.
  Measured on a journal of 2,000 settled launches (37,162 rows, about 24,000 of
  them decision batches), startup went from 2.7 s to 0.25 s.
- _Where the lists show._ A checkout thread's Agents tab shows one **Network
  access** fact once its commands run through these rules, or once the thread
  holds a rule or a proposal: a label beside the coordination card's Model,
  Turns and Session stats, in their form, since a row of its own read as a
  second kind of entry among them. Its value says in one line how many hosts wait for
  an answer or are allowed, and opens a dialog that holds the rules, the
  proposals and the learn-mode switch, labelled **Ask about blocked hosts**.
  The rules belong to the thread, so they live behind the row rather than in
  the panel's run list. When its commands do not run through them under its
  current access (Full access, Plan), the row and the card say so, so nobody
  mistakes a rule for a restriction that runs.

**Phase 4 settled.** Each keeps authority where it was or narrows it:

- _The switch._ The harness composition chooses a command's network when the
  command runs, from the posture the thread holds then: approval-gated and
  auto-accept-edits run on `proxied`, Full access on `allow`, and Plan or a
  posture that cannot be read on `none`. A child with network authority is
  clamped to its parent's posture at that moment and runs under its parent's
  rules; a child without it stays `none`. The server composes the proxied
  shell on macOS and Linux; a host composed without it (the switch off) keeps
  every networked command on `allow`, as before the rules existed, and the
  rules card says commands do not go through them. `proxied` never falls back
  to `allow`: a launch whose listener cannot bind or whose start cannot be
  journaled never runs its command, and a command whose summary or taint
  cannot be recorded returns `unavailable` without its output.
- _Which commands._ `bash` and `goal-check`, the two harness tools that run a
  command, and each command `diagnostics` runs, which is authorized as a `bash`
  call. Each run is one launch named by its authorized call. The checkout
  terminal, Git, and provider runtimes are unchanged.
- _Proxy variables._ The launch adds the proxy variables after the
  environment check, which refuses lowercase names from any caller, so only
  these values fill them. An offline port refuses a proxied launch outright,
  so the `none` shell can never gain a route out.
- _The Linux forwarder._ The host's own JavaScript runtime runs it (as Node
  under Electron) from the launch's `0700` socket directory, bound read-only
  together with the runtime's directory, so no command can rewrite it. It
  listens on `127.0.0.1:3128` in the private namespace and exits 125 without
  running the command when it cannot listen. A process-denied (Plan) proxied
  launch keeps the
  forwarder outside the process-deny filter: the forwarder starts a nested
  Bubblewrap that keeps every mount of the capsule, takes a pid namespace and
  `/proc` of its own (so the command cannot see or trace the forwarder), and
  loads the filter onto the command alone. The outer capsule then leaves
  `/proc/sys` uncovered, because the kernel refuses a new `/proc` under a
  covered one; the nested capsule covers its own, and on a root host it
  cannot map its uid and the command never starts.
- _Linux native probes._ They ran on 2026-10-16 on arm64 Ubuntu 24.04 with
  bubblewrap 0.9.0 and passed. All 11 `commands on proxied network` cases ran,
  none skipped. The capsule is load-bearing: with a broken `bwrap`, 9 of the 11
  fail, and with an injected `--share-net`, the direct-connect case fails. The
  product capsule hosted by the Electron runtime had only loopback, relayed to
  the host proxy, and refused direct connects, host loopback ports and name
  lookups.
- _x64 Linux probes._ They ran on 2026-10-25 on x64 Ubuntu 24.04 with
  bubblewrap 0.9.0 and Node 22.22, all 11 cases, none skipped. The first run
  failed one case: a Node 22 forwarder answers the `NODE_USE_ENV_PROXY=1` it
  inherits for the command with an experimental-feature warning on stderr,
  which is the command's stderr, so every proxied command's output carried it.
  The forwarder now runs with `--no-warnings`; its own refusals are written
  directly and still reach the output, and the command's environment is
  unchanged.
- _Accepted limit._ The packaged AppImage's in-capsule forwarder (Electron as
  Node) is unverified until there is a CI job with bubblewrap and a signed
  feed.
- _The tainted thread's command confirmation._ When a lead's `bash` or
  `goal-check` on a tainted folder or checkout thread will run on `proxied`, its single-use
  approval lists the hosts the thread's live thread and Project rules name,
  preselected, then the thread's open proposals, unticked, at most 192 entries
  and none of them a `call` rule; an aggregate whose revocations cannot be read
  offers neither its rules nor, for the thread's, its proposals, as nothing can
  be granted there. The person answers with the listed hosts
  they keep; the host canonicalizes each like a rule host and refuses the
  whole answer (`host-not-offered`) when one was not listed, or when hosts
  come with "always" or a denial. Approving with no hosts, as a surface that
  shows none does, lets the command reach none. The answering principal comes
  from the authenticated request. The confirmed hosts are held under the
  call's own id until its command starts; the launch's start is journaled
  first, then they are granted as `call` rules naming that launch and the
  approval, before the command runs. A grant that cannot be appended, or would
  pass the 64-rule limit, ends the launch and the command reports
  `unavailable`. The rules retire when the launch is summarized, so the next
  command lists the same hosts afresh and reaches nothing it was not given. A
  confirmation whose command never runs on `proxied` (the posture changed
  meanwhile, or a check stopped first) is dropped and grants nothing.
- _A child's command confirmation._ A networked checkout child's `bash` or
  `goal-check` that will run on `proxied`, clamped to its parent's posture,
  while the parent or the child is tainted asks on the parent's thread the
  same way: single-use, naming the child, and listing the parent's hosts
  (the parent's thread and Project rules and the parent's open proposals). The
  child adds nothing to that list and holds no rules of its own. What the
  person ticks is granted as `call` rules on the parent's aggregate naming the
  child's launch, so the parent's next command and the child's next command
  reach none of it. A child whose authority lapses while the person answers
  gets `cancelled`, and its confirmation grants nothing.
- _The terminal._ `octant agent` shows the list with the host's preselection
  ticked. Line mode takes `y` (the ticked hosts), `y 1,3` (exactly those), or
  `y none`, and a number the list lacks refuses the call; the full-screen panel
  toggles a host by its number and sends the ticked ones on `y`. The panel
  cannot scroll, so it shows eight hosts a page (`>` and `<` turn it) with the
  ticked count and the numbers of ticked hosts on other pages, and its answer
  line stays on screen. Both send
  hosts only with an approval of a command that listed them.
- _What is not wired._ A child admitted with Full access whose parent has
  since narrowed to a posture that clamps it to `proxied` runs its commands
  unasked, so on a tainted parent they reach no host. A tainted proposal shows on the card and cannot
  be granted there; the command confirmation is where it is granted.
  Each fails closed.
- _The reviewer path._ With Network limits on, a command's `no-rule` or
  `expired` refusal on an untainted thread goes to
  [Octant Shield](shield.md#octant-shield-1) while the command runs, before the
  refusal is answered (`ToolEgressRules` `reviewNetwork`), when Shield is the
  thread's reviewer at Auto. Shield judges a `network-access` call naming the
  host and port; an allow becomes one `call` rule for that launch, journaled
  as `thread.egress-rule-granted@1` with the reviewer as principal, and the
  proxy decides again; the decision shows on the thread's transcript. The
  proxy waits at most 20 seconds. Anything else stays refused and goes on to
  learn mode as before.

**Failure modes.** Each fails closed:

| Failure                                                        | Result                                                                     |
| -------------------------------------------------------------- | -------------------------------------------------------------------------- |
| Listener cannot bind, or the forwarder cannot start            | The launch refuses before the command runs; it never falls back to `allow` |
| Rule projection unreadable                                     | Empty rule set; every request refuses                                      |
| Resolution fails or times out                                  | That request refuses (`resolve-failed`)                                    |
| Rule expires or is revoked during a tunnel                     | The tunnel closes                                                          |
| Server exits or restarts                                       | Confined process groups die with it; listeners do not outlive the host     |
| Client ignores the proxy variables                             | Its direct connection is denied by the OS rules                            |
| Concurrency limit reached (128 tunnels, 16 pending per launch) | Further requests refuse (`limit`)                                          |
| Grant or launch summary cannot be journaled                    | The rule is not in force; the call reports `unavailable`                   |
| Launch start cannot be journaled                               | The launch refuses before the command runs                                 |
| Decision batch cannot be journaled                             | New requests refuse (`audit-unavailable`); open tunnels run to their end   |
| Server exits mid-launch                                        | Recovery marks the launch incomplete and taints the thread                 |
| Server exits after the summary and before the taint event      | Recovery taints the thread from the summary's bytes received               |

**Inference stays separate.** Harness inference leaves from the server
process to the configured base URL with the credential, as today; it never
passes through the proxy, and the proxy has no access to the credential
broker. The inference host is not implicitly allowed for tools: a rule naming
it lets a command make anonymous requests there and nothing more, and a local
inference endpoint is private, so the proxy refuses it under any rule.

**Linux parity.** Linux enforces the same rules through the private network
namespace and the forwarder described above, with the same proxy, decisions,
and journal. The difference is mechanical: a Unix socket replaces the loopback
port at the host side. A Linux host that cannot start the capsule or the
forwarder refuses the launch, as a missing `bwrap` already does.

**Performance.** Per launch: one listener bind and one token, well under a
millisecond beside the existing confinement start. Per request: one
resolution (served by the system resolver's cache), a linear match over at
most 128 rules, and a first-chunk peek for the server name. The data path is
a socket pipe with no inspection, so throughput is bound by loopback. The
phase 2 benchmark sets the budget: a clone and a package install against a
local fixture origin within 10% of the direct path. It runs on demand as
`bun run egress-proxy:benchmark` in `apps/server`, not in the default suite,
because a wall-clock budget is not a stable CI check.

**Delivery phases.** Each phase lands as its own PR with the hostile cases
for what it adds in `nativeHarnessEgress.hostile.test.ts`, extending the
proofs that suite already holds:

1. **Rule model and decision (domain, contracts).** A pure
   `decideToolEgress` in `packages/domain` and the event schemas. Accepted
   when truth-table tests show: a rule allows only its own thread or
   Project; a wildcard matches subdomains and not the apex; an IP literal and
   a single-label name refuse; `now >= expiresAt` refuses; taint suspends
   thread and Project rules and leaves `call` rules; a child sees exactly its
   parent's live rules; the decision takes no proposal input.
2. **Host proxy.** The listener, token, `CONNECT` and plain-HTTP paths,
   resolution with pinning, private refusal, server-name check, limits, and
   batched decision records, launch summary, and bytes-received count, tested against fixture origins through an injected
   resolver. Accepted when integration tests show: an allowed host connects;
   an unruled host, a rule for another thread, an expired rule, a missing or
   forged token, a private answer, a name that is public then private, an IP
   literal, the Octant server's port, and a mismatched server name all refuse
   with their reason and a summary entry; a tunnel closes when its rule
   expires or is revoked; and the benchmark budget holds.
3. **Grants, expiry, learn mode.** The `network-access` grant flow,
   learn-mode proposals, the thread and Project rules lists with revoke, and
   the journal events, run against phase 2 launches with fixture origins so
   commands are not yet on the proxy. Accepted when server integration tests
   show: learn mode refuses and proposes but never connects, however often it
   is asked; an unanswered or declined proposal grants nothing; a device the
   host's own person did not pair cannot grant a Project rule; a tainted thread can grant only `call`
   rules and its standing rules stop applying; a grant that cannot be
   journaled is not in force; output received through the proxy taints the
   thread before the result returns, for a test run as for `bash`; a child of
   a tainted parent cannot use the parent's standing rules; a reviewer's
   answer yields only `call` rules and cannot answer a tainted thread; a crash
   mid-launch loses at most one decision batch and recovery marks the launch
   incomplete; a crash between the summary and the taint event still leaves
   the thread tainted after restart; and rendered QA
   covers the proposal card and the rules lists.
4. **Confinement wiring and the switch.** The `proxied` OS level in the
   Seatbelt builder and the bubblewrap capsule with its forwarder, and the
   harness ports that launch with it. This phase is what changes checkout harness
   commands on approval-gated and auto-accept-edits threads from open network
   to ruled network, and it lands only
   after phases 2 and 3 are in, so no release has those commands on `proxied`
   without a way to grant a host; until it lands they stay on `allow`, and
   the user guide changes with it. Accepted when native probes under real
   Seatbelt on macOS and real `bwrap` on Linux, run for an approval-gated
   thread and for an auto-accept-edits thread, show: a direct connection to a
   public fixture fails; a name lookup fails; another loopback listener is
   unreachable; the proxy is reachable and an allowed host works; a client
   that ignores the proxy variables fails; and a launch whose listener cannot
   bind never runs. It also shows end to end that a refused install proposes a
   host, the person grants it, and the retry succeeds.
5. **Escape-suite gate.** An `egress-rule-bypass` fixture row in the threat
   model's escape suite drives phases 1–4 end to end, and the layer-3 native
   probes join the pre-release check.

## Provider runtime network

**Status: built on macOS and Linux, behind the Network limits switch, off by default (maintainer request, 2026-10-31; Linux, Claude's own process, and the composed reviewer 2026-11-01; off by default, maintainer decision 2026-11-14).** The decision is
`decideProviderRuntimeEgress` in `packages/domain/src/safeNetworkPolicy.ts`,
the places and records are in `packages/contracts/src/safeNetworks.ts`, and
the host side is `apps/server/src/network/` (`providerRuntimeNetwork.ts`,
`safeNetworkStore.ts`, `safeNetworkRoutes.ts`), composed in
`wiring/runtimeNetwork.ts`. On Linux OpenCode keeps open network (below).

**Network limits ship off; a person turns them on, for sandboxed runtimes
only.** The proxy is behind a host setting, Settings › Permissions › Network
limits, which reads off until a person turns it on (maintainer decision,
2026-11-14: Octant adds capabilities and never takes a provider's core
features away, so no host rule applies out of the box). With the switch off a
runtime's commands reach every host: Codex's turns name its external sandbox
`networkAccess: "enabled"`, and Claude's command sandbox gets
`allowedDomains: ["*"]` so its own proxy neither restricts nor asks about a
host. Outside-content marks and secret redaction apply either way. Limits,
once on, apply only where the runtime runs inside Octant's sandbox: the
guarded levels, and Full access when the thread keeps the sandbox. Full
access without the sandbox stays open network whatever the switch says. A
host that recorded a choice keeps it: the default applies only while no
`safe-networks.limits-set@1` exists, so a host that turned limits on stays
on, one that turned them off stays off, and one that never touched the
switch has open network from its next runtime launch. With limits on, the
risk is a workflow that reaches a host nobody approved (a private registry,
an internal API); the proxy's refusal names the host and says to trust it
under Recently refused in Settings › Permissions › Network limits, and turning
the switch off restores open network. The switch also governs what Octant
Harness commands may add to their own rules, which they follow either way:
with it on, a command on an untainted thread also reaches the person's safe
places and, at Auto, Octant Shield may allow an unlisted host for one call
([harness tool egress rules](#harness-tool-egress-rules)). For commands, on
is the wider setting. The switch is journaled whole as
`safe-networks.limits-set@1` (on its own fixed aggregate id under
`safe-networks`), changes from a local window or a device the host's own
person paired, which the event's actor names (maintainer decision,
2026-11-12; built; an unproved device is refused), and
replays at startup.
`ProviderRuntimeNetwork.start` reads it at each launch: off, it answers
`open` for every runtime (open network as before, and Claude's sandbox without
the proxy port); on, it does what follows. A Full access launch answers
`open` either way; a Full access thread that keeps the sandbox asks with the
Accept edits posture its wall has (`auto-accept-edits`), so it is held and
journaled as that level is. A change therefore applies to the
next launch and never moves a running runtime. Safe networks stay editable
either way, and `SafeNetworksView.limitsOn` lets the page say which it is.
Everything below describes limits on.

**Outcome.** Below Full access a provider runtime reaches its provider's own
endpoints, the loopback ports its own launch serves Octant's tools on, the
hosts its Project's egress rules allow, and the places the person trusts in
Settings › Permissions, and nothing else. `provider-endpoints-only` finally means
that for the runtime process too. Full access stays open network, except a
thread that keeps the sandbox, which is held as the guarded levels are
(Codex, whose app-server takes the proxy inside Octant's profile, Claude
Code's own process and command sandbox, and Pi, OpenCode and ACP agents
inside the Accept edits wall;
the runtimes that cannot keep the sandbox refuse such a thread). A refused request gets a 403 whose
first body line stays the machine-readable `octant-egress-refused: <reason>
<host>:<port>`; for a refusal a person can lift (`no-rule`, `expired`,
`ip-literal`, `private-destination`) a second line says to choose Trust
beside it under Recently refused in Settings › Permissions › Network limits. No
host is allowed by default beyond the provider's own endpoints: a package
registry or the Project's Git remote over HTTPS needs a Project egress rule
or a safe network. Which hosts an ordinary checkout turn reaches has not been
measured on a live turn yet; that measurement is a maintainer check.

**Where it applies.** Every wrapped runtime below Full access, Plan and text threads
included: OpenCode, ACP agents, Pi, and the Codex app-server, each launch
(and each probe) on a listener of its own. Claude's own process gets a
listener of its own too (runtime `claude`), started with the session before
the SDK's spawn hook runs, so the hook only reads it: every launch, its
catalog and plan-usage probes included, carries the listener's proxy
variables, and its inference and in-process web fetch go there. In Plan,
where Octant wraps the process, its OS rules reach that listener and nothing
else. Outside Plan the process is not wrapped (macOS refuses a sandbox inside
the one Claude's commands run in), so the variables are what route it: a
client in it that ignored them would keep open network there. At Ask first,
Accept edits and Auto its command sandbox carries the commands' network as
well: the Agent SDK's `sandbox.network.httpProxyPort` points the sandbox's
commands at a second listener in place of the sandbox's own proxy. Octant
sends that one network setting and refuses a sandbox with any other
(`hasValidSandbox`). The SDK has no setting that carries proxy credentials,
so that listener takes no launch token (`authentication: "none"`); only
processes that can reach the port use it, and a confined launch's OS rules
reach only its own port. Still open: SOCKS traffic from the Claude sandbox,
which its own filter keeps. Each runtime's module reaches this through
`acquireProviderRuntimeNetwork`, and `providerProcessConfinement.test.ts`
refuses a wrapped module that does not.

**Enforcement point.** The host proxy harness commands use
(`nativeHarnessEgressProxy.ts`), with a provider-runtime decider in place of
thread rules: a fresh loopback listener and 256-bit token per launch, the same
`CONNECT` and plain-HTTP paths, head limits, server-name check, resolution
pinned to the checked addresses, limits, and recheck of every open tunnel. The
Seatbelt profile is the `proxied` one: one outbound rule to the listener,
plus the launch's own tool-bridge ports and, for OpenCode, its own server
port. The launch environment carries the proxy variables; OpenCode also gets
`NO_PROXY` for loopback, because it is a loopback server whose OS rules open
only its own ports.

**Decision, per request** (`decideProviderRuntimeEgress`):

1. A port outside 1–65535 refuses.
2. An address, and `localhost`, pass only at the launch's own loopback ports
   or inside a trusted range or private-network tag; otherwise `ip-literal`.
3. A name that is not a DNS name refuses.
4. The provider's own endpoints pass at port 443: domains per runtime in
   `network/providerRuntimeEndpoints.ts`, plus the host of any `https` base
   URL the launch's environment configures (`*_BASE_URL`, `*_ENDPOINT`).
   Runtimes that serve several model providers list the ones they offer out
   of the box. [Separate ACP accounts](runtime-acp.md#separate-acp-account-sign-in)
   add their own sign-in and refresh endpoints only for that profile.
   These include `server.codeium.com` for Devin, `uts.kiloapps.io` for Kilo
   and `auth.kimi.ai` and `api.kimi.ai` for Kimi Code.
5. A trusted `host` or `domain` place passes, at its port when it names one.
6. A live Project egress rule passes; an expired one refuses `expired`.
7. A host a reviewer allowed for this launch passes.
8. Anything else refuses `no-rule`, with the host and port named in the
   answer (`octant-egress-refused: no-rule registry.npmjs.org:443`).

A name nothing lists is refused before any lookup, so a lookup cannot carry
data out. After resolution a private answer connects only for a name the
person trusted as a place, inside a trusted range or tag, or on loopback at
the launch's own ports; every other private, loopback, and link-local answer
refuses `private-destination`, a provider endpoint included. Link-local
addresses, where cloud metadata answers, never pass: no tag holds them and no
range may cover them. A runtime's bytes taint no thread here: inference and
tools share the process, and its tool results are marked where the runtime
reports them, as before. A launch that names its thread loses the places
while that thread is marked ([Octant Shield](shield.md#octant-shield-1), safe
networks). Thread rules and learn mode do not apply to a
runtime, because a runtime serves a folder, not one thread; its Project comes
from the folder (a managed worktree's own thread's Project, else the
innermost active folder or checkout Project whose bound folder holds it), and a
folder no Project holds gets the account default and no Project rules.

**Unlisted hosts at Auto and Ask first.** At Auto, where the launch knows it
runs at Auto (Claude's own process and its sandbox today), an unlisted host
goes to the reviewer hook (`RuntimeNetworkReviewer`) before its refusal is
answered; the proxy decides again once the reviewer answers or 20 seconds
pass. The reviewer composed there is [Octant Shield](shield.md#octant-shield-1)
(`shield/shieldNetworkReview.ts`): the launch names its thread directly (a
folder request's session) or by its provider session, which a running checkout
turn holds, and Shield judges a `network-access` call naming only the host,
the port, and the runtime. Shield answers only on a thread whose reviewer it
is, never on a tainted thread, and its decision shows on the thread's
transcript. An `allow` is journaled first (`runtime-network.reviewer-allowed@1`)
and holds for that launch alone; it is never a place or a rule. Every other
answer, a launch whose thread no running turn holds (a probe, a child run),
and Ask first leave the refusal standing for the person: the host appears
under Recently refused in Settings › Permissions › Network limits, where one click
trusts it for the Project or every Project, and the runtime's next attempt
passes. The connection is refused at once rather than held. _Rationale:_ the
person chose who reviews at Auto; where they kept the provider's own
reviewer, that reviewer never sees the proxy's question, so Shield does not
answer it in their place and spend on a call nobody chose. OpenCode, ACP
agents, Pi, and Codex do not tell their launch the thread's level, so their
unlisted hosts go to the person at every level.

**Audit journal.** On the launch's own `runtime-network` aggregate:
`runtime-network.launch-started@1` (the launch's id, runtime, ACP profile,
Project, and posture), `runtime-network.decisions-recorded@1` and
`runtime-network.launch-summarized@1` with the per-host entries harness
launches record, and `runtime-network.reviewer-allowed@1`. The launch start is
journaled before the runtime starts; a launch whose listener cannot bind or
whose start cannot be journaled never starts the runtime, which reports that
its network guard could not start. Recently refused is rebuilt at startup
from the launch starts and summaries.

**Linux.** A runtime's Bubblewrap capsule keeps its private network
namespace, and its listener is a Unix socket in a fresh private folder under
the data folder's `runtime-network`, which the capsule's forwarder relays its
fixed loopback port to, as harness commands do. The namespace also hides the
host's loopback, so the forwarder listens on each port the launch serves
Octant's tools on (`loopbackRelayPorts`) and carries every connection there
to the same host port through the proxy as a `CONNECT 127.0.0.1:<port>` with
the launch's token, so the proxy decides and records it as any other request.
A process Octant does not run in a capsule of its own (Claude's sandbox, and
Claude's own process outside Plan) gets a loopback listener, as on macOS.
OpenCode keeps open network on Linux: it is a server the host connects into,
and the namespace would cut that connection. _Rationale:_ relaying the host's
connections in needs a host-side listener for each launch beside the
forwarder's inbound socket; until it exists, OpenCode keeps the network it
had rather than failing every launch.

**Not proven live.** No real runtime turn has run on its proxy: a runtime's
own HTTP client honouring the proxy variables with credentials, Codex's
streaming transport among them, Claude's own process and its sandbox using
their listeners, and a Shield model answering a network review, are
unverified against real providers. A client that ignores the variables fails
closed where Octant wraps it. The real checks are in
`providerRuntimeNetwork.hostile.test.ts`: a Codex-shaped launch under
Seatbelt, where `curl` reaches a trusted loopback server through the proxy,
is refused an untrusted one with 403, and fails going around the proxy; and
the same under real Bubblewrap on Linux, where `curl` also reaches the
launch's tool bridge through the loopback relay.

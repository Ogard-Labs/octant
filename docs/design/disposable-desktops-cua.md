# Cua Spaces desktop provider

This specification owns the bundled Cua Spaces desktop provider driver and the
generic local-daemon seam port (`DesktopDaemonPort`) that reaches a person's
local `cua daemon` over its Unix socket. Shared lease authority, isolation,
artifact transfer, and teardown rules live in
[Disposable desktops](disposable-desktops.md).

Accepted by the maintainer on 2026-10-27 (C1–C4, C6, C7), with C5's monthly
spend cap for billed cloud placements accepted on 2026-10-28 and macOS Cua
loading + plain "Get Cua Spaces" Settings link approved on 2026-11-28. The
local-daemon port, recipe placements, spend cap, and Cua driver (this computer,
another of the person's computers, and AWS/Google Cloud/Modal placements) are
built against recorded transports; live smokes against a real Cua daemon remain
maintainer gates.

## What Cua offers now

Read on 2026-10-27 from Cua's public repository at commit `8fbdf83`
([trycua/cua](https://github.com/trycua/cua/tree/8fbdf83c1e05bf0a8b84a6199fe697cc58f0e24f)).
Cua's documentation site (`cua.ai/docs`) did not resolve from the
environment this was written in, so every fact below comes from the
repository's own documentation sources, its `.proto` files, and its daemon
source, and is cited with the file it came from.

- **Cua Cloud ended on 18 October 2026.** `on="cloud"` and Cua's hosted
  pools fail with a message that says so; the replacements are a local
  sandbox, the person's own AWS, Google Cloud, or Modal account, or a
  machine the person runs
  ([migration page](https://github.com/trycua/cua/blob/8fbdf83c1e05bf0a8b84a6199fe697cc58f0e24f/docs/content/docs/cua-sdk/guides/cua-cloud-ended.mdx)).
  `cua-computer-server` is no longer maintained; the in-guest agent is
  `cua-spacesd`.
- **The daemon.** `cua daemon start` listens on a Unix socket (default
  `~/.cua/cua.sock`) and on a loopback TCP port with a bearer token
  ([CLI reference](https://github.com/trycua/cua/blob/8fbdf83c1e05bf0a8b84a6199fe697cc58f0e24f/docs/content/docs/cua-cli/reference/cli/account-and-setup.mdx)).
  The daemon sets the socket to mode `0600` and asks no token on it; it
  serves native gRPC (h2c) and gRPC-Web over HTTP/1.1 on the same listener,
  and trusts the caller headers `x-cua-host-caller` and `x-cua-share-caller`
  only on the socket
  ([`server.rs`](https://github.com/trycua/cua/blob/8fbdf83c1e05bf0a8b84a6199fe697cc58f0e24f/libs/cua/crates/cua-daemon/src/server.rs)).
  The socket also serves everything else the daemon does: sharing links,
  linking clouds and setting budgets (through `CallSpaceTool`), batch runs,
  and `DaemonService.Shutdown`.
- **`cua.daemon.v1.SpaceService`** (33 RPCs, protocol docs version 0.9.0;
  [reference](https://github.com/trycua/cua/blob/8fbdf83c1e05bf0a8b84a6199fe697cc58f0e24f/docs/content/docs/cua-sdk/reference/protocol/daemon-spaces.mdx),
  [`spaces.proto`](https://github.com/trycua/cua/blob/8fbdf83c1e05bf0a8b84a6199fe697cc58f0e24f/libs/cua/proto/cua/daemon/v1/spaces.proto)).
  The ones a driver would use: `CreateSpace` (image, `location`, `kind`,
  `runtime`, `labels` up to 64 pairs, `network` `none` for QEMU VMs only,
  `create_id`, `wait`), `CancelCreateSpace` (by `create_id`; idempotent, also
  for a create a daemon restart cut off, and removes what the create made),
  `SetSpaceLifetime` (`duration`, `on_expire` `delete`), `DeleteSpace`,
  `ListSpaces` (each Space with `labels`, `expires_at_unix`, `cloud`,
  `cloud_delete`, `power_state`; without `known_now` the call waits for
  the relay and fails when it cannot be read), `ResolveSpace`,
  `ConnectSpace`, and `GetSpaceRoute`. Errors carry a closed
  `DaemonErrorReason`.
- **The lifetime is the daemon's, not the cloud's.** A Space's lifetime is a
  record on the machine where it is registered, and that machine's daemon
  ends it when it passes
  ([`lifetimes.rs`](https://github.com/trycua/cua/blob/8fbdf83c1e05bf0a8b84a6199fe697cc58f0e24f/libs/cua/crates/cua-spaces/src/lifetimes.rs)).
  Setting it does not change anything in the cloud account.
- **The person's own clouds.** A cloud machine carries Cua's tags, among
  them `cua-expires`, set from the cloud link's time limit
  (`cua cloud connect --ttl-hours`, default 8 hours, `0` for none). AWS and
  Google Cloud machines shut themselves down and are deleted at that limit;
  Modal ends a sandbox at its timeout; a Hetzner server only powers off and
  is billed until a sweep deletes it; Azure cannot end a machine at all. A
  running daemon sweeps expired machines every 15 minutes. AWS, Google
  Cloud, and Azure can be linked with no stored key (Cua's OIDC issuer);
  Hetzner and Modal tokens are sealed to the person's devices. Every cloud
  Space joins `relay.cua.ai` as a machine of the person's Cua account
  ([your cloud](https://github.com/trycua/cua/blob/8fbdf83c1e05bf0a8b84a6199fe697cc58f0e24f/docs/content/docs/cua-sdk/guides/your-cloud.mdx),
  [cleanup](https://github.com/trycua/cua/blob/8fbdf83c1e05bf0a8b84a6199fe697cc58f0e24f/docs/content/docs/cua-sdk/guides/your-cloud-cleanup.mdx)).
  A cloud Space can be deleted only through the device that created it
  (`cloud_delete`), and with a cloud linked, Cua's elastic pool may place
  Spaces on shared cloud hosts that stay until the end of their paid time
  ([Spaces tools](https://github.com/trycua/cua/blob/8fbdf83c1e05bf0a8b84a6199fe697cc58f0e24f/docs/content/docs/spaces/reference/spaces.mdx)).
- **Screen, input, and files.** `ConnectSpace` returns an env passthrough
  (`/v1/spaces/<key>/env`) that speaks `cua.env.v1` with the Space's own
  token attached by the daemon, so a client never holds that token. The
  daemon serves that route on the socket as well as on loopback.
  `cua.env.v1.ComputerService` has `Screenshot` (PNG or JPEG, with a
  `max_dimension`), `Pointer`, and `Keyboard`; `FilesystemService` has a
  unary upload (`BeginUpload`, `UploadChunk`, `CommitUpload`) because
  gRPC-Web cannot carry its client stream; `ProcessService.StartProcess`
  starts a program
  ([protocol index](https://github.com/trycua/cua/blob/8fbdf83c1e05bf0a8b84a6199fe697cc58f0e24f/docs/content/docs/cua-sdk/reference/protocol/index.mdx)).
  No VNC is involved.

Not verified, and left to the live smoke: that a gRPC-Web call through the
env passthrough on the socket reaches `cua-spacesd`; whether `location`
`aws` places a Space on its own machine or on an elastic-pool host; whether
`ListSpaces` without `known_now` answers when the person is not signed in to
Cua; the daemon's largest message; and whether a local QEMU Space's user
networking can reach the host's loopback.

## The local-daemon port

**Decision C1: a generic local-daemon
port.** `@octant/plugin-api/desktop-provider` gains `DesktopDaemonPort`,
"a provider's local control daemon over a Unix socket", beside
`DesktopHttpsPort`. A driver declares in its code one socket path, relative
to the person's home directory (`.cua/cua.sock`), and a closed list of the
method paths it calls (`/cua.daemon.v1.SpaceService/CreateSpace`, and
`/v1/spaces/*/env/cua.env.v1.ComputerService/Screenshot` with one `*`
segment for a value the daemon minted). The host:

- finds the socket only at the declared path under the home of the user
  Octant runs as, and refuses an absolute path, `..`, or an environment
  override;
- `lstat`s every component and refuses a symlink anywhere on the path, a
  socket not owned by Octant's user, a socket with any group or other
  permission bit, and a parent directory another user can write;
- connects only to that socket, never to the daemon's loopback TCP
  listener, and reads no token file;
- sends only declared method paths, as `POST`, with headers the host
  writes itself (the gRPC-Web content type and a deadline) and none from
  the driver, so a driver cannot send a credential or the headers the Cua
  daemon trusts on its socket as a relay-verified caller
  (`x-cua-host-caller`, `x-cua-share-caller`);
- bounds each call at 45 seconds, 4 MiB out, and the response size the
  driver names, capped at one uncompressed frame of the largest screen, as
  the HTTPS port does; and answers every call as a value (`answered` with the
  gRPC status and message bytes; `refused` with `method-not-declared`,
  `socket-unsafe`, `request-too-large`, or `request-invalid`; `failed` with
  `daemon-unreachable`, `timed-out`, or `response-too-large`;
  `cancelled`).

The port is as narrow as the HTTPS port: a driver names where its calls go
in code, the host decides whether they may, and the driver holds no socket
or network object of its own. An outside driver reaches it through the
same strict wire protocol and brokered requests as the HTTPS port. Rejected:
letting the driver open the socket itself (a driver with a raw socket can
call `Shutdown`, create share links, or link a cloud); an allow-list of Cua
service names in the host (a vendor's semantics in a generic port); and
Cua's MCP endpoint (`/mcp`, `CallSpaceTool`), one method that reaches every
Cua tool, so no method list could narrow it.

_Why a home-relative path and owner checks are enough:_ the socket is
`0600` and owned by the person, so any process that can connect already
runs as them. The checks stop Octant from following a symlink to another
user's daemon or a planted socket in a directory someone else controls.
Node has no peer-credential query, so the file's owner and its directory's
writability are what the host can check. A confined tool launch gets no home
directory, so an agent's commands cannot reach the socket.

**Decision C2: gRPC-Web over HTTP/1.1,
no new dependency.** The host frames gRPC-Web itself (a five-byte prefix per
message and a trailer frame) over `node:http` with `socketPath`; the port's own
tests over a real socket are what show Bun's support holds. The seam adds a small protobuf wire reader and writer (varints,
length-delimited fields, fixed widths; no descriptors, no reflection) so a
driver, which imports only `@octant/contracts` and the seam, can encode the
few messages it uses. The Cua driver writes its field numbers by hand from
the published `.proto` files, as the E2B driver was written from E2B's
OpenAPI documents; Octant vendors no `.proto` file and generates no code
from one. Rejected: `@grpc/grpc-js` with `protobufjs` (two dependencies with
their own network stack, larger than what a handful of unary calls need, and a
driver would need them in its imports); `node:http2` h2c over the socket
(no dependency, but Bun's HTTP/2 client is the less-proven path; kept as the
fallback if the live smoke shows the passthrough does not answer gRPC-Web);
and Cua's own SDK (`@trycua/cua`, a native module that embeds Cua's whole
runtime in Octant's process). A create runs with `wait` off and is polled.
The one server stream a driver needs is `ProcessService.StartProcess`, the
only way Cua starts a program in a Space; the port reads such a stream whole
to its status, inside the same bounds, so only a stream the daemon ends on
its own is answered (see [Daemon port and protocol rules](#daemon-port-and-protocol-rules)).

## Placement, account, and credentials

**Decision C3: placement is per
recipe.** One Cua driver serves several placements with different
consequences: a Space on this machine leaves nothing off it, a Space on the
person's other machine leaves it through Cua's relay, and a Space in their
cloud bills. `locality` and `billed` stay on every driver, and a driver may
also declare a closed list of placements in code, each with its own `id`,
`displayName`, `locality`, and `billed`. A recipe for such a provider names
one placement. The host derives locality and billing from the placement,
journals the placement id in `desktop.lease-requested@1`, applies the
host-local cap, Full access, transfer asking, and billed confirmation from
it, and treats a recipe whose placement changed as removed. The E2B and
host-local drivers declare no placements and are unchanged. Rejected: one
provider id per placement (`cua-local`, `cua-cloud`), which would put one
vendor's account and daemon behind several providers that tear down through
the same socket.

**Decision C4: Octant stores no Cua
credential.** The daemon holds the person's Cua sign-in and their cloud
links; Octant reads none of them, never calls Cua's cloud-linking, budget,
or sharing tools, and never declares those methods. In place of the
credential reference, a daemon-backed recipe names its placement, and a
lease's `requested` event records the provider, the placement, and the
daemon it used (the declared socket path and the user it belongs to), never
a token. Teardown after revocation goes through that same daemon. The
credential broker rule holds unchanged: Octant attaches no secret, so
nothing enters the broker's `/v1/desktop-provider-credentials/*` namespace,
and the rule "a cloud recipe must name a credential" becomes "a cloud recipe
must name a credential or a daemon placement". The billed confirmation
names the provider and the placement ("Cua Spaces · your AWS account"), so
the person confirms where it bills; Octant shows Cua's own place name
(`cloud_place`) once the Space exists, never a cost it cannot verify.
Rejected: reading the daemon's loopback token from `~/.cua/daemon.json`
(a credential Octant would hold for no gain over the socket), and asking
the person for their cloud keys (Cua holds them and would still create the
machine).

## Expiry and teardown when the daemon's host may die

The daemon runs on the same machine as Octant, so the machine that dies is
both. What ends a Space then depends on where it is:

| Placement                  | If this machine stops                                                                                                                          |
| -------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------- |
| This machine               | The Space stops with it. On the next start the daemon reaps a passed lifetime, and Octant's restart reconciliation deletes any labelled Space. |
| The person's other machine | The lifetime record is on this machine, so the Space keeps running on the other one until the person deletes it there. Nothing bills.          |
| AWS, Google Cloud          | Runs until the cloud link's time limit (8 hours by default, none if the person set `0`), then deletes itself. Billed until then.               |
| Modal                      | Runs until Modal's timeout (at most 24 hours). Billed until then.                                                                              |
| Hetzner                    | Powers off at the link's time limit but is billed until a later sweep or delete.                                                               |
| Azure                      | Runs and bills until a daemon of the person's sweeps it.                                                                                       |

**Decision C5, accepted by the maintainer on 2026-10-28: offer Cua's
billed cloud placements in the person's own AWS, Google Cloud, and Modal
accounts behind a monthly spend cap.** Cua still exposes no cloud-side
deadline Octant can set and read. The daemon's lifetime, and
`expires_at_unix` as `ListSpaces` reports it, is the daemon's own record: it
dies with the host and moves nothing in the cloud. The `cua-expires` tag
follows the cloud link's time limit, which Octant cannot read through any
declared method, cannot move on extension, and the person can set to none.
The maintainer chose what this section first listed as alternative (b): the
cloud's own stop in the table above is an unverified backstop the person is
told of before each lease, and a monthly cap bounds what billed desktops may
spend. Hetzner and Azure, which have no such stop, stay refused.

The spend-cap rules:

- **Off until a cap is set.** No billed lease starts until a person sets a
  monthly cap in Settings › Computer use. Clearing the cap turns billed
  desktops off again. A cap of zero is a cap, and refuses every billed lease.
- **Each lease is estimated before it starts.** A billed recipe carries the
  person's own cost per hour (`hourlyCostUsdCents`), because Octant knows no
  provider's price and C4 rules out showing a cost it cannot verify. The
  estimate is that hourly cost times the longer of the recipe's maximum lease
  and the placement's declared stop if the host dies
  (`billedIfHostStopsMinutes`: 8 hours for AWS and Google Cloud, the cloud
  link's default; a day for Modal), rounded up to a cent. A recipe without the
  figure starts nothing (`spend-unestimated`); the recipe editor asks for it
  on any billed recipe, and the policy refuses a new or moved billed recipe
  without it and a non-billed recipe with one.
- **Refused when it would pass the cap.** The host checks the month's spend
  plus the estimate against the cap twice, before asking anyone and again
  right before the lease is journaled with nothing awaited between, so two
  acquires cannot both fit in the cap's last room. A lease that would pass it
  is refused `spend-cap-reached` (`spend-cap-unset` with no cap) before any
  provider call. The pane's Start shows the same refusal before it is
  pressed, and the agent's tool answers it as its reason.
- **Spend is tracked per month on the host.** Each billed lease journals its
  hourly cost and estimate in `desktop.lease-requested@1` (`spend`), so the
  month's spend is rebuilt from the journal after a restart. The month is the
  UTC calendar month the lease was requested in, the month the clouds bill
  by. A lease that may still hold a desktop counts its whole estimate, and so
  does a refused or failed one whose leftover desktop the host has not yet
  verified gone, from before the first destroy until a destroy is verified,
  so another billed provider cannot take room it may still be spending. That
  state is journaled, so a restart keeps it: a failed acquire's transition
  to `refused` or `failed` carries `leftoverUnverified` (the lease record
  already holds its provider, placement and estimate), and the lease counts
  from then on. `desktop.leftover-cleared@1` is written only once a destroy
  is verified, and the projection rebuilds the flag from both, the same on
  every replay. Starting the host retries the destroy of each marked lease
  through the sweep's orphan path, by lease id; a lease whose provider is not
  loaded on this host stays marked and counted, and shows the flag, until
  its provider returns or a person removes the desktop. No time limit ends
  the counting on its own. A
  lease released, or refused or failed with nothing left, counts its time
  from request to end at the hourly cost, rounded up and never above its
  estimate.
- **Reaching the cap ends nothing running.** It refuses new billed leases and
  tells the person: the pane says the cap stopped the start and Settings
  shows the month's spend against it. Lowering the cap below what runs ends
  no lease.
- **Agents cannot raise the cap.** Only a person reads or changes it, at a local
  window or on a device the host's own person paired (journaled as that device;
  hub-introduced and restricted devices stay refused with
  `spend-cap-local-only`; paired UI follow-up remains). No agent tool reaches it, and the lease service
  refuses an agent, the system actor, and a hub-introduced device before journaling anything.
- **Journaled without secrets.** A change is `desktop.spend-cap-changed@1`
  (the previous and new cap, as the person), and a refusal the cap made is
  `desktop.billed-lease-refused@1` (owner, provider, placement, reason, month,
  estimate, spend, and cap, as the actor who asked), both on the host's one
  `desktop-spend` aggregate. Neither carries a key or credential reference.
- **The person confirms where and how much.** A person still confirms every
  billed lease (decision 2). The confirmation names the provider and
  placement, the placement's worst case if this computer stops ("your
  account can keep billing for up to 8 hours by its own default, longer if
  you changed that limit"), the estimate, and the month's spend against the
  cap. The pane's acquire carries the estimate the person saw
  (`confirmedEstimateUsdCents`); a lease whose estimate is now different,
  because another window changed the recipe's cost or limits, is declined
  before anything is journaled.

Rejected: counting the daemon's lifetime as provider-side expiry, which is
exactly the guarantee a dead host loses; waiting until Cua's
`SetSpaceLifetime` moves the cloud's own deadline and a listing reports it,
which this section first recommended and which left billed placements with
no date; prices written in the driver, numbers Octant cannot verify since Cua
chooses the cloud machine; counting only leases that already started, which
lets a burst of starts pass the cap before any is journaled; and ending
running desktops at the cap, which would cut a session off mid-task when the
spend it guards against is already reserved.

What the person is told, in every case:

- **At acquisition** for a placement off this machine: where it runs, and
  what the table says happens if this machine stops.
- **Daemon down at lease end.** Release calls the daemon; `daemon-unreachable`
  makes the lease `release-failed`, retried with the usual backoff. The
  Desktop tab and Settings say "Cua's daemon is not running on this
  machine; start it (`cua daemon start`) or delete the Space in Cua
  Spaces", with Retry, and new Cua leases are refused until it clears.
  Octant never starts the daemon or runs `cua daemon reap` itself.
- **Daemon down at restart.** Reconciliation's listing fails, so every
  unreleased Cua lease stays `release-failed` and no Cua lease is admitted
  until a listing answers, as for any provider that cannot list.
- **Absence** is confirmed only by a complete listing: `ListSpaces` without
  `known_now`, which waits for the relay and fails rather than answering
  partly, showing no Space labelled with the lease id. Octant confirms the
  Space is gone as the person's daemon reports it; it cannot see the cloud
  account or a pool host Cua keeps until the end of its paid time.

## Screen, input, and files

**Decision C6: everything through the
daemon's socket; no declared hosts.** The driver calls `ConnectSpace`, keeps
the passthrough key in memory (never journaled), and sends `cua.env.v1`
calls through `/v1/spaces/<key>/env/...` on the same socket: frames are
`ComputerService.Screenshot` as PNG at the recipe's screen size, input is
`Pointer` and `Keyboard`, a sent file goes in through the unary upload to a
staging name and is made read-only in `/home/user/inbox` (the path the E2B
driver uses), and `launch` copies and starts it with
`ProcessService.StartProcess` as an argument list, as host-local does. The
Space's own token stays in the daemon and the driver needs no network host,
so `hosts` stays empty for Cua. Agent control uses the shared
`desktopScreenshotControl`; Cua's accessibility tree is a later item. For
the person's other machines, the driver asks `GetSpaceRoute` before a view
opens and refuses the screen when the transport is `relay_https`, where
Cua's documentation says the relay can read the session in transit; the
end-to-end mesh, `direct`, and `local` routes are accepted. Rejected:
reaching `cua-spacesd` on port 3211 directly (it needs the Space's bearer
token in Octant and declared relay hosts), and Cua's `/media` WebSocket
(H.264 the host would have to decode and bound; per-frame screenshots
already fit the pane's polling).

## Isolation and network for a Space on this machine

**Decision C7: a Space on this machine
is a QEMU VM with network `none` until a live check proves otherwise.** The
driver asks for `kind` `vm`, `runtime` `qemu`, `network` `none`, no
`volumes`, `env`, `services`, `egress`, `durable`, or `reuse`, and
`on_expire` `delete`; the host destroys the Space and fails the lease when
`CreateSpaceResponse.network` is not `none`. QEMU's user networking can
forward a guest to the host's loopback, which would reach the Octant
server, so `allow` is refused for this placement as it is for host-local
desktops until the maintainer's smoke shows a Space with network cannot
connect to host loopback. Rejected: a gVisor or `runc` container placement,
where Cua documents no `network` `none`.

## Lifecycle mapping

- **Acquire.** `CreateSpace` with the lease id as `create_id`, labels
  `octant-lease` and `octant-host`, and `wait` off; then `SetSpaceLifetime`
  to the lease expiry plus two minutes with `on_expire` `delete`; then
  `ResolveSpace` polled, each call bounded, until the Space is running with
  `cua-spacesd`. Cancellation calls `CancelCreateSpace` with the lease id,
  which also works after a daemon restart. A Space whose labels or placement
  do not match what was asked is deleted and the acquire fails.
- **Extend.** `SetSpaceLifetime` again; the extension counts only when the
  `expires_at` the daemon returns reaches the new expiry.
- **Release and verify.** `DeleteSpace`, then the complete listing above.
  Octant deletes only Spaces this daemon created, so the delete never has to
  go through another device (`cloud_delete` other than `here`).
- **List.** `ListSpaces` filtered by `octant-host`; `failed` when the answer
  is partial, stale, or the daemon is unreachable.

## Availability

- Linux and macOS hosts, wherever the person installed Cua and runs its
  daemon; Octant detects it and never installs, starts, updates, or signs
  it in. `status` answers `not-connected` when the socket is missing or
  fails its checks, and `refused` when `DaemonService.GetInfo` reports a
  version below the one the driver was recorded against or no `spaces`
  feature, or the Space's `SystemService.GetCapabilities` reports another
  `cua.env.v1` protocol version. Windows has no Unix socket path here and
  offers no Cua provider.
- The driver is loaded for teardown and listed for leasing from the first
  start on both Linux and macOS hosts, behind the same `~/.cua/cua.sock`
  readiness check, so a recipe can name it before any lease exists; a Project
  uses it only after a person saves a recipe that does. Startup and passive
  provider listing ask the daemon nothing; the host contacts Cua only when a
  person starts a Cua lease, queries off-machine placements, or reconciles an
  already-journaled Cua lease
  ([Disposable desktops: offered providers](disposable-desktops.md#recipe-storage-keys-and-offered-providers)).
- When no Cua daemon is detected (`daemon-not-connected`), Settings shows a
  plain "Get Cua Spaces" link (Settings › Computer use › Disposable desktops
  and the Project desktop recipe editor); Octant never bundles, installs,
  starts, updates, or signs it in (maintainer decision, 2026-11-28).
- On macOS a Space gives a Mac with or without a screen a local disposable
  desktop provider. The person's Desktop tab screen and input ship first while
  [artifact transfer](disposable-desktops.md#artifact-transfer) — and therefore agent app launch and
  screenshot control that require a transferred app — stays refused
  (`path-unverifiable`) there until a handle-path check exists for macOS
  (maintainer decision, 2026-11-28).

## Threat model additions

| Risk                                                                    | Mitigation                                                                                                                                                                      |
| ----------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| The daemon socket can link clouds, set budgets, share Spaces, shut down | Declared method list in the driver's code, pinned by a test; no MCP or tool-call method; caller headers refused; confined tool launches get no home, so never the socket        |
| A planted or redirected socket impersonates the daemon                  | Home-relative declared path, no environment override, no symlink on any component, owner and `0600` checks, parent not writable by others, version and feature checks           |
| A Space outlives a host that died                                       | Labels and journal-before-create; restart reconciliation; a billed placement only with the cloud's own stop, told to the person and reserved in the spend estimate (C5)         |
| The relay reads the session                                             | Screen refused on `relay_https`; off-machine placements confirm where the Space runs                                                                                            |
| A Space on this machine reaches the Octant server                       | QEMU VM with network `none`, verified from the create's answer (C7)                                                                                                             |
| The daemon or Space answers with hostile or oversized data              | Port bounds on time and bytes; frames bounded before decoding; labels and names length-bounded; results taint the thread                                                        |
| Teardown is reported but billing continues                              | Octant claims only that the person's daemon no longer lists the Space; billed spend bounded by the monthly cap; Hetzner and Azure refused (C5)                                  |
| Ancestor-directory swap during artifact transfer on macOS               | Node exposes no open-handle path query on macOS, so artifact reads refuse `path-unverifiable` before asking, journaling, or delivering until a macOS handle-path check is built |

## Rejected alternatives

- **Bundling, installing, or launching the daemon.** Octant detects tools and
  never installs them. A daemon Octant started would hold the person's Cua
  sign-in and cloud links under Octant's lifecycle, and would be Octant
  operating another product's cloud client.
- **Talking to Cua's backends or the person's cloud directly** (the relay,
  Cua's OIDC issuer, or AWS with the person's credentials). It would put Cua
  account tokens or cloud keys in Octant, reimplement Cua's tagging and
  cleanup, and depend on another product's internal protocols.
- **Running the `cua` CLI for each call through a confined launch.** The
  capsule would need the home directory to find the socket, and parsing a
  CLI's output is a weaker contract than the published `.proto` files.

## Daemon port and protocol rules

Normative details settled across the `DesktopDaemonPort` (`apps/server/src/computerUse/desktopDaemonPort.ts`),
protobuf wire helper (`packages/plugin-api/src/protobufWire.ts`), and Cua driver
(`apps/server/src/plugins/cuaDesktop/`) implementations:

- **Strict daemon call shape.** A call carries only `method`, one unframed
  protobuf message, the response bound, whether the method streams its answer
  (`stream`), and an abort `signal`. Any extra field (including `headers`)
  refuses `request-invalid`. The host writes `content-type: application/grpc-web+proto`,
  `content-length`, and `grpc-timeout` itself.
- **Streamed and malformed responses.** `ProcessService.StartProcess` streams
  its answer; when `stream: true`, the port reads all messages in order within
  the shared 45-second and byte bounds (an app launch starts detached and ends
  its stream immediately; an unterminated stream times out). Unary calls fail
  `response-invalid` on a second message, non-200 HTTP status, wrong content
  type (`grpc-web-text` included), compressed or truncated frames, missing
  status, or trailing bytes; a headers-only gRPC error status is an answer.
- **Method and path verification.** Declared method paths match segment by
  segment where `*` matches exactly one plain segment (no `.`, `..`, empty
  segment, query, or percent-escape); declarations with two `*` or empty
  segments declare nothing. The home directory is read from the system user
  database (`/usr/bin/getent passwd <uid>` on Linux, `/usr/bin/id -P <uid>` on
  macOS, invoked by absolute path with an empty environment—never `$HOME` or
  Bun's `os.userInfo()`). Every directory from home down to the socket is
  checked via `lstat` (real directory, owned by Octant's uid, no group or other
  write bit); a missing component fails `daemon-unreachable`, any other error
  or host without a uid refuses `socket-unsafe`. Response bytes are bounded per
  message (+16 KiB frame/trailer headroom) and status text is truncated to
  1,024 characters.
- **Daemon identity and passive startup.** Startup and passive provider listing
  never contact Cua's socket; restart reconciliation skips daemon-run providers
  until the journal holds at least one lease for them. Each `desktop.lease-requested@1`
  records the declared socket path and uid; teardown confirms absence only
  through that exact daemon and uid, keeping the lease `release-failed` if
  either changed. Daemon-run providers refuse credential references at save and
  acquire.
- **Placement and machine selection.** Placement ids (`this-machine` "This
  computer", `other-machine` "Your other computer", and billed `aws`, `gcp`,
  `modal`) drive locality, billing, caps, confirmations, and transfer prompts
  (host copy always says "computer", never the host platform). A placement
  declaring `choosesMachine` (`other-machine`) requires the recipe to name a
  `machine`, listed for a local window (or person-paired device once UI lands;
  agents and `system` refuse `not-permitted`) via `recipe-machines` and
  `ListHosts` (capped at 64 machines and 128-char trimmed names, queried only
  when that placement is chosen). Creates target `location: "local"`,
  `host:<id>` (refusing `machine-not-found` or `machine-offline`, never
  `auto`), or `aws`/`gcp`/`modal` explicitly, name Spaces `octant-<lease id>`
  so an in-progress `CreatingSpace` never looks absent to `verifyGone` or
  `listOwned`, poll `ResolveSpace` every 2 seconds for up to 5 minutes until
  `running` with `cua-spacesd`, and destroy any Space whose labels, cloud,
  host, kind, or network mismatch what was requested.
- **Network, route checks, and screen control.** Network `allow` is refused at
  save and acquire (`no-provider-configured`) for every placement that cannot
  declare network safety. Before every view, frame, input, file transfer, and
  agent command on an off-machine Space, the driver checks `GetSpaceRoute`:
  `mesh`, `direct`, and `local` are accepted for another computer; `cloud` is
  accepted only for cloud Spaces; `relay_https` refuses
  `DESKTOP_SESSION_READABLE` (surfaced in the Desktop pane as `session-readable`
  with **Try again**, never auto-retried); any other or unknown transport
  refuses `route-unverified` (`provider-unavailable`). Pointer input binds to
  each PNG frame's `screenshot_id` in `COORDINATE_SPACE_SCREENSHOT`; files
  upload in <=1 MiB chunks with SHA-256 commit into `/home/user/inbox`; daemon
  and Space tokens in `GetInfoResponse` / `ConnectSpaceResponse` are never
  read. Recorded against Cua daemon >= `0.9.0` (`spaces` feature), `cua.env.v1`
  protocol v1, default Linux VM image `ghcr.io/trycua/linux:24.04`.
- **Spend cap scope and units.** Decision C5's monthly spend cap and per-lease
  estimate apply to every billed desktop provider (including E2B), measured in
  whole US cents (cap up to $1,000,000; hourly cost $0.01–$10,000). A billed
  recipe saved before hourly cost existed stays editable in place and refuses
  `spend-unestimated` until a cost is entered.

## Verification

Automated suites verify `DesktopDaemonPort` over a real Unix socket under both
Node and Bun (`desktopDaemonPort.test.ts`, including macOS `/usr/bin/id -P`
in CI), the Cua driver conformance suite across `this-machine`, `other-machine`,
and `aws`/`gcp`/`modal` placements against a recorded gRPC-Web daemon
(`cuaDesktopProvider.test.ts`), spend-cap enforcement and replay
(`desktopLeaseService.test.ts`, `desktopLeasePolicy.test.ts`,
`desktopPaneRoutes.test.ts`), and Settings/pane UI
(`DesktopSpendCapSettings.test.tsx`, `ProjectDesktopRecipeSection.test.tsx`,
`DesktopPane.test.tsx`).

Remaining maintainer gates (live smokes against a real Cua daemon):

- Local placement (Linux or macOS with `cua daemon` running, signed in, and
  QEMU installed): `bun run desktop:cloud:smoke cua run`, `… cua kill`, and
  `… cua restart` from `apps/server`, confirming zero remaining `octant-host`
  Spaces in `cua spaces list`.
- Other-computer placement: `bun run desktop:cloud:smoke cua-other-machine run|kill|restart`
  with a second machine running `cua host setup --provide-spaces`.
- Billed cloud placement (`aws`, `gcp`, or `modal`): maintainer live run on a
  linked cloud account confirming VM network `none`, `cloud` route, and
  complete teardown.

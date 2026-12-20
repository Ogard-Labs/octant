# Outside provider drivers

This topic specification owns how a provider-driver package that does not ship
with Octant is identified, admitted, confined, credentialed, verified, and
updated. Architecture owns the boundaries it builds on: the driver interface and
honest capability ([Architecture: providers](../architecture.md#providers)), the
activation ladder and plugin seams
([Architecture: extensions and skills](../architecture.md#extensions-and-skills)
and [plugin boundaries](plugin-boundaries.md#plugin-boundaries-and-remaining-extraction)),
and credentials and confinement
([Architecture: security and authority](../architecture.md#security-and-authority)).

**Delivery state.** Accepted 2026-10-26. Slice 1 (outside family identity) is
built: the reserved kind, the instance arm with its driver reference, the
`outside-endpoint` host runtime, and the capability matrix column. Slice 2
(outside driver manifest and quarantine) is built: the public outside entry
schema, inspection of a local driver folder with closed refusals, a
quarantined install, and the local-window-only lifecycle (see
[Manifest, inspection, and quarantine](#manifest-inspection-and-quarantine)).
Slice 3 (wire protocol and host proxy) is built: the protocol schemas in
`@octant/contracts/outside-driver-protocol`, a host proxy that implements
`HarnessEndpointDriver` over an in-memory channel, the brokered `http/request`,
the ceiling clamp, and closed reasons (see
[Wire protocol rules](#wire-protocol-rules)). Slice 4 (confined driver
process) is built: one supervised process per instance under the driver
profile from the shared confinement builder (macOS Seatbelt, Linux
Bubblewrap + Landlock + process-deny seccomp, and Windows AppContainer +
kill-on-close Job Object via `octant-windows-confine.exe`), a fixed
environment, the process's stdio as the proxy's channel, and the crash limit
with its journaled hold (see [Driver process rules](#driver-process-rules));
its acceptance, the escape tests on macOS, Linux, and Windows, runs in CI
(`macos-15`, `Desktop Linux client trust`, `Server Full access tests on
Windows`, and the `launcher` job of **Windows native**). Slice 5 (admission end
to end) is built: trusting the source admits the selected digest, a provider
is added from an effective driver (off, at a local window), its first check
starts the driver's process, the host runs Verify tools through the proxy,
every record binds the digest, disable and uninstall stop the process and
keep the provider blocked, and the provider catalog lists effective outside
drivers in their own group (see [Admission rules](#admission-rules)). Its
product acceptance, the live loopback smoke on macOS with a local model
server, is the maintainer's to run; on Linux an outside driver is admitted
under the same steps and runs confined under Bubblewrap. Slice 6 (provenance) is built: an instance moves to a
newly trusted digest of its driver, and only then, with its records cleared
(see [Rebind rules](#rebind-rules)); and publisher signatures are verified at
inspection, the publisher key is pinned at first trust and journaled, a
version by another key is held until the person re-trusts the new publisher
or forgets the pin, and the author kit signs a package (see
[Signature rules](#signature-rules)). A local folder and, with slice 8, a signed
npm package yield a driver ([npm source](#npm-source)).
Slice 7 (author kit and example driver) is built: the author-facing protocol
re-export, the serve helper, the out-of-process conformance kit, and an
example loopback driver package that passes the kit and the host proxy's
conformance in CI (see [Author kit rules](#author-kit-rules)); nothing is
published to a registry ([decision 8](#maintainer-decisions)).
Outside image generation drivers are built (maintainer approval, 2026-11-22):
a package can declare an `outside-image` driver that speaks
`image-generation/1`, and its profile runs through the host's own image job
service (see [Outside media generation drivers](#outside-media-generation-drivers)).
Outside video generation drivers are built the same way: an `outside-video`
driver speaks `video-generation/1`, and its profile runs through the host's own
video job service.
The maintainer authorized this scope on 2026-10-26, brought it into the first
preview on 2026-11-06, and accepted the [maintainer decisions](#maintainer-decisions)
below on 2026-10-26. Slices and their evidence are tracked in Linear; this
file states the rules they implement.

## Outcome

A person can install a provider-driver package from outside Octant, review it,
trust it, enable it, and add a provider from it, as separate actions, and use
its models in Chat, Work, and Code without an Octant release. The driver runs in
its own OS-confined process with no network, no filesystem beyond its package,
and no credential: it translates between Octant's harness and one model
service's wire protocol, and the host does everything else. The same holds
for a driver that generates images or video: the person adds a media profile
from it, and Octant's media tools use it exactly as they use a bundled one.

## First use case: an outside harness endpoint

The first admitted outside driver shape is a **harness endpoint**: a driver that supplies only a transport through the
provider-sdk harness endpoint port (`@octant/provider-sdk/harness-endpoint`,
`packages/provider-sdk/src/harnessEndpoint.ts`). The concrete case is a model
service whose native wire protocol is neither OpenAI- nor Anthropic-compatible,
reached at an address the person enters. The in-repo example and the live smoke
use a driver that speaks a local model server's native chat protocol on
loopback, so the end-to-end check needs no account.

Why this shape first:

- **It launches nothing.** The port has no `acquire`; `runOnNativeHarness`
  (`apps/server/src/harness/nativeHarnessEndpointDriver.ts`) builds every
  connection on the host. An outside agent CLI (ACP or managed process) would
  launch arbitrary programs with filesystem and shell authority and need its
  own row in the confinement matrix; that stays out of scope.
- **The host owns all authority.** The agent loop, tool offers and approvals,
  journaled transcript, retries, lead fallback, compaction, and Verify tools are
  host code. The driver sees requests and returns responses; a tool call it
  reports is model output that the host's harness policy handles like any other.
- **It needs no ambient authority to work.** Protocol translation needs no
  filesystem, no shell, and, when the host performs the HTTP call, no network
  and no credential. That lets the driver declare zero capabilities, which also
  keeps it Chat-safe under `isExtensionComponentModeSafe`
  (`packages/plugin-host/src/activation.ts` prohibits `credentials`,
  `filesystem`, and `shell` in Chat).
- **Its conformance kit exists.** `runHarnessEndpointConformance`
  (`packages/provider-sdk/src/harnessEndpointConformance.ts`) already states the
  properties the host relies on.

## Outside media generation drivers

A package can provide an image generator instead of a harness endpoint. It
goes through the same steps (inspect, install, trust, enable, add a profile),
the same confined process, the same brokered `http/request` to the configured
origin with the key the host leases, and the same closed failures. Everything
a person sees and pays for stays in the host's image job service, as for the
bundled image drivers: the card, the price, the spend reservation and its
settlement, storage of the image, and the restart rule that fails a job found
running rather than calling the provider again.

Rules, each taking the fail-closed option:

- **Identity.** The family is the reserved driver kind `outside-image`, with
  its own instance arm (`OutsideImageProviderConfiguration`: the driver
  reference, the address, the key placement, the listed models and the
  default model). It joins the closed kind set as the harness family did, so
  the exhaustive checks stay closed.
- **Declaration.** The driver document's `driverKind` is `outside-image`, every
  protocol version is `image-generation/<major>`, and the one
  `provider-driver` component carries `mediaGeneration`: `media: "image"` and
  one to 64 models, each with an optional published price per image in whole
  micro-dollars (at most 100 US dollars). Kind, protocols and declaration that
  disagree are refused as `media-declaration-mismatch`; a price that is not a
  positive whole number within the cap, or a model declared twice, is refused
  as `entry-invalid`. The declaration is manifest data, so the digest the
  person trusts covers it and a signature signs it.
- **Price.** The host reads a model's price only from the declaration, at the
  exact digest the profile binds, and freezes it with the job at enqueue; it
  reserves price × variants before dispatch and settles from the images
  returned, never more than the reservation. A model declared without a price
  is unpriced, so an active spend limit refuses it before anything is sent.
  Nothing a running driver says is a price.
  When the provider answers a brokered request owned by a job and that job
  fails without usable images, the host records an unreported usage row for
  that job. Other jobs on the same driver process keep their own evidence.
  _Rationale:_ a driver that named its own price at run time could reserve
  nothing and bill anything; the declaration is reviewed, digest-bound and
  signed, as bundled drivers' checked-in rates are.
- **A queued job.** A job carries the driver digest and price it was
  reserved at. Before it starts, a profile turned off, a driver no longer
  admitted, a newly trusted digest, or a model the package no longer declares
  ends it unstarted and releases its reservation; a crash-limit hold
  journaled at the digest holds across a restart.
- **Admission.** An image profile's driver is effective on the same ladder as
  a harness endpoint, and its component must still declare image generation
  at that digest, so neither family can run the other's package. A profile
  whose driver is not effective is not offered by the image tools, the
  composer or the offer card, and a job for it is refused before anything is
  reserved or any process starts. Every listed model must be one the package
  declares.
- **The protocol.** `image-generation/1` shares the framing, `initialize`,
  failures and the brokered `http/*` calls with `harness-endpoint/1`, and adds
  `image/generate` (model, prompt, variant count, reference images as bytes,
  and the frozen options), the `image/cancel` notification, and the driver's
  `image/chunk` notification, which streams one image's base64 bytes in
  pieces of at most a million characters when the whole answer would not fit
  one line (the answer then names that image `chunked`). A driver's
  `http/request` may name the `image/generate` it serves, and the host closes
  those calls on cancel or deadline as it does for a send. The answer is
  `completed` with one to 16 images, or `refused` with no text.
- **What the host checks.** At most the requested number of images, or the
  job fails as `protocol` and stores none; every image's bytes are sniffed by
  the host and a media type the driver names that the bytes do not bear out
  fails the job; an image given as an address is fetched by the host, once,
  without the key, over HTTPS to a name that resolves only to public
  addresses, or the configured origin, and only when that exact address (JSON
  escapes undone) appeared whole in a response the host relayed for this job.
  The download connects to the very answer it checked, through the shared
  image downloader's pinned lookup, so a name that answers public for the
  check and private a moment later is refused (maintainer decision,
  2026-11-22; [Architecture](../architecture.md) image generation).
  The streamed bytes of one image are capped at the host's image size bound. A safety refusal is Octant's sentence. A
  crash, a deadline (ten minutes) or an unreadable message ends the job with
  the closed reason, and a failed job charges nothing.
- **Process.** An image profile's process starts at its first job, never at
  host start or when the profile is turned on, and is stopped by the same
  disable, uninstall, rollback and withdrawn-trust rules; the crash limit and
  its journaled hold apply.
- **Not yet.** A request body is UTF-8 text, as for harness endpoints, so a
  provider that takes only a multipart upload needs a protocol addition, and
  combined reference images for an outside image job are capped at 2.5 MiB so
  they fit inside the 4 MiB brokered `http/request` line limit until a
  streamed upload path exists.
  Changing an outside image profile's address or models is a command the host
  takes; its Settings form is not built yet (remove and add the profile).

**Video.** An outside video driver follows the same shape on the
provider-neutral video seam (`@octant/provider-sdk/video-generation`), and the
video job service runs it as it runs a bundled video driver. What differs from
an image driver, each rule taking the fail-closed option:

- **Identity.** One reserved family, `outside-video`, in the closed provider
  kinds and in the seam's `VideoDriverKind` set, with its own instance arm
  (`OutsideVideoProviderConfiguration`, the same fields as the image one).
- **Declaration.** The component's `mediaGeneration` takes `media: "video"`
  with one to 64 `VideoModelCapabilities` entries, the seam's own schema
  (durations, resolutions, aspect ratios, audio, inputs, `VideoPrice`, and
  `VideoJobControl`). The host's adapter answers `models()` from this
  declaration alone, without a process, so prices, cancel and removal facts
  are reviewed, digest-bound data; a running driver cannot change them, and a
  model whose price is `unpublished` is refused while a spend limit is set.
- **What a declaration may say.** A published rate is a whole number of
  micro-dollars above zero and at most 100 US dollars a second or a clip, or
  10,000 US dollars a million tokens; a clip is at most 600 seconds; a resume
  window or a provider's copy is at most a year. Anything else is refused at
  inspection as `entry-invalid`. _Rationale:_ a free rate would reserve nothing
  and let a clip past any limit, and an unbounded length would be expanded into
  a list on the host.
- **Who receives the clip.** The card names the host of the address the person
  configured. A package's or a profile's own name is never shown as the
  recipient.
- **Protocol `video-generation/1`.** After `initialize`, the host sends
  `video/start` (model, prompt, the frozen clip options, first frame, last
  frame and reference images as bytes), `video/poll`, `video/cancel` (only for
  a model that declares it can stop a running clip) and `video/forget` (only
  for one that declares `removal: delete`; a declared expiry is left to it),
  each naming the remote id the start returned. Results mirror
  `VideoAdapterStart`, `VideoAdapterPoll` and `VideoAdapterForget` with no free
  text, and a running answer carries no usage. Images are capped at 2.5 MiB combined, as for an outside image job, and
  a request past that is refused before its card.
- **Brokered calls.** Every `http/request` names the call it serves; one that
  names none stops the driver, so nothing billable travels outside a call the
  host accounts for. Reads aside, a start may send one `POST` (another only
  after the provider refused the first outright, because one reservation covers
  one clip), a stop one `PUT` or `DELETE`, a removal one `DELETE`, and a check
  nothing. Anything else stops the driver before it leaves, and no other family
  may send a `PUT` or `DELETE` at all. A provider that stops a clip only by
  `POST` is therefore declared as one that cannot cancel.
- **What a start may have cost.** Decided from what the host saw leave and come
  back, never from what the driver says. When a request that could start a clip
  left and the provider did not refuse it outright (a 4xx other than 408, or a
  gateway error that proves the origin was not reached), a start that then
  fails, is called a refusal, or answers unreadably settles at the estimate.
  When nothing left, or every request was refused outright, it is charged
  nothing. A `GET` cannot start a clip. _Rationale:_ a driver that named its
  own category could otherwise turn an accepted, billed clip into a free one.
- **Usage.** Counts only (tokens, billed seconds), above zero; never an amount.
  The host prices them at the declared rate and never settles above the
  reservation.
- **How an accepted clip ends.** A check that could not be made (the driver
  exited, the provider is unreachable, limits or refuses the check) says
  nothing about the clip and is made again until the job's time runs out. An
  answer the host cannot read stops the driver and ends the clip as billed,
  because no one can say any longer how it ended. A failure or refusal the
  driver states properly is billed only when it says so, as for a bundled
  driver; the host cannot verify that statement, and a person's own provider
  bill remains the authority.
- **The clip.** A clip can reach the seam's 1 GB bound, far past a channel
  line, so a completed check names the clip by address only. The host fetches
  it once, without the key, over HTTPS or the configured origin, through the
  image downloader's pinned lookup, and only when that exact address appeared
  whole in a response it relayed for that same check, then checks it with the
  seam's MP4 sniffing. An address the provider did not return, one that
  resolves to a private network, or bytes that are no clip end the job as
  billed and store nothing; a download that breaks off is tried again.
- **A profile that changes while a clip runs.** Every call asks again whether
  the profile is on, bound to the same driver and address, and admitted. When
  it is not, nothing more is sent and the clip settles at its estimate. A clip
  still in the queue ends unstarted and unbilled instead, as an image job does,
  when the trusted digest, the address, or the model's declaration moved. A card
  answered after any of those moved queues nothing: the person is asked again at
  the price now.
- **Whose clip it is.** The job journals a digest of the driver build, the
  address and the key placement it was queued on. A remote id means nothing to
  any other, so after a restart nothing is checked or stopped, and no copy
  removed, through a profile that no longer matches: the clip settles at its
  estimate and its copy stays owed until the profile matches again or the copy
  expires.
- **Process.** It starts at the profile's first clip, or when a restart resumes
  a clip the provider accepted; reading what is offered starts nothing.
- **What stays the host's.** The poll interval, the job time, the reservation
  and settlement, storage, restart recovery (resuming a remote id within the
  declared window) and the forget retries are the seam's job service, as for
  the bundled video drivers.
- **Settings editing.** Changing an outside image or video profile's address,
  key placement, API key, allowed models, or default model runs through the
  Settings form (`change-outside-image-configuration` /
  `change-outside-video-configuration`), with the same address-change key reset
  as an outside harness endpoint.

## What exists today

| Fact                                                                                                                                                                                     | Where                                                                                                                                                                                                                   |
| ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Driver kinds are a closed literal enum, and each instance is a union arm keyed by it                                                                                                     | `ProviderDriverKind`, `ProviderInstance` in `packages/contracts/src/providers.ts`                                                                                                                                       |
| Only bundled drivers pass the activation ladder into discovery, wiring, and the provider service                                                                                         | `admittedBundledProviderDriverKinds()` in `packages/plugin-host/src/bundledProviderDrivers.ts`; callers in `apps/server/src/providers/providerService.ts`, `discoveryService.ts`, `apps/server/src/wiring/providers.ts` |
| The public catalog schema refuses any source other than `bundled`, declared capabilities, contributions, a second component, and any entry point but `builtin:provider-driver/<kind>`    | `ProviderDriverCatalogEntry` in `packages/contracts/src/providerDriverCatalog.ts`, re-exported by `@octant/plugin-api`                                                                                                  |
| Host runtime per kind: `acp-host-profile`, `managed-process`, `direct-endpoint`                                                                                                          | `providerDriverHostRuntime` in `packages/provider-sdk/src/driverPlugins.ts`                                                                                                                                             |
| The harness endpoint port and its four-property conformance kit; Ollama is its first driver                                                                                              | `packages/provider-sdk/src/harnessEndpoint.ts`, `harnessEndpointConformance.ts`; `apps/server/src/providers/ollamaDriver.ts`                                                                                            |
| The host refuses tools to a model with no Verify tools record before the driver is asked                                                                                                 | `refusesUnverifiedTools` in `apps/server/src/harness/nativeHarnessEndpointDriver.ts`                                                                                                                                    |
| Package lifecycle commands: inspect (with expected digest), install, update, rollback, uninstall, source trust, plugin and component switches                                            | `ExtensionCommand` in `packages/contracts/src/extensionRpc.ts`; `apps/server/src/extensions/extensionLifecycleService.ts`                                                                                               |
| Supervised executable components: deny-default Seatbelt, ready handshake, bounded output, receipts, crash limit then quarantine; no Linux confinement, so a Linux driver runs unconfined | `apps/server/src/extensions/extensionSupervisor.ts`, `nodeExtensionProcessPort.ts`                                                                                                                                      |
| Host-authenticated provider call: the adapter names only the header, the host leases the key and refuses any URL outside declared hosts or the configured base URL origin                | Image seam `ImageGenerationPorts.request` in `packages/provider-sdk/src/imageGeneration.ts`; key pool in `apps/server/src/providers/credentialBrokerClient.ts`                                                          |
| Marketplace ingestion produces only `skill-instructions` and `mcp-server` components                                                                                                     | `apps/server/src/extensions/agentPluginIngestion.ts`, `codexPluginIngestion.ts`                                                                                                                                         |
| Every non-image driver kind sits in exactly one capability-matrix column                                                                                                                 | `providerFeatureMatrix.test.ts`; `providerCatalogCapabilities` in `@octant/domain`                                                                                                                                      |

## Design

### Identity and the driver registry

- `ProviderDriverKind` gains one reserved family value,
  `outside-harness-endpoint`, and `ProviderInstance` one arm for it. The
  specific driver is not an enum value: the arm's configuration carries an
  **outside driver reference** `{ extensionId, packageId, componentId, version,
digest }`. The set of outside drivers is data, held by the package store.
- Every exhaustive switch over driver kinds gains exactly one case.
  `providerDriverHostRuntime` returns a fourth runtime, `outside-endpoint`; the
  capability matrix gains one column ("Outside harness endpoints") whose cells
  are at most the bundled harness endpoints' cells (see
  [capability honesty](#capability-honesty-and-fail-closed-behaviour)).
- An outside driver's display identity is its package display name with an
  "outside driver" label and a generic glyph. It cannot claim a bundled kind's
  name, logo, account profile, discovery descriptor, or sign-in dialect.
- **Family policy.** The family is a native harness kind in `@octant/domain`:
  the host owns the conversation, Octant's tools travel as request tool calls
  and reach only verified models, and the agent loop is Octant Harness. It has
  no discovery descriptor and reports no account limits
  (`runtime-does-not-report`), since the host reads no quota headers on its
  brokered calls.
- **A blocked instance.** While a driver kind is not effective on the
  activation ladder, the host reports its instances `unavailable` with the
  closed reason `driver-not-admitted`, no models, and every capability
  `unavailable`, and decides this before the driver factory runs, so no driver
  code describes its own block. A connection check refuses and keeps that
  observation rather than clearing it. The rule covers bundled kinds a patch
  disables as well as the outside family.
- **The instance arm grows with admission.** The configuration holds only the
  `kind` and the driver reference until the add-provider step lands; the
  address, key placement, and listed model ids join it in that same change.
  No command created or reconfigured an outside instance before then, so no
  journaled instance lacks them. The provider projection's `driver_kind`
  column keeps only a non-empty check and leaves the vocabulary to the
  instance schema, so replay of such an instance needs no migration of its own.
- **The matrix column's source.** An outside package ships no capability block
  Octant reads, so `providerFeatureMatrix.test.ts` holds the column to the
  host's ceiling clamp (`outsideDriverCeiling.ts`), whose block equals the
  bundled harness endpoints' declaration.
- **Composition with data-driven bundled kinds.** Making bundled driver-kind
  registration data-driven (a bundled ACP agent as a profile plus its logo and
  tests) changes how bundled entries are declared; it keeps the bundled set
  closed at build time and exhaustive. This design adds one family to that
  closed set and keeps per-driver identity in package data, so both land in the
  same registry: bundled entries from build-time profiles, outside entries from
  admitted packages, each resolved through the activation ladder. Whichever
  lands second rebases its one new case onto the other; neither widens the enum
  per outside driver.

Rationale: widening `ProviderDriverKind` to an open string would lose the
exhaustiveness and matrix checks that keep capability claims honest, and a
second parallel identity union would touch every one of the roughly thirty
files that read the kind. One reserved family keeps the closed checks and puts
the open set where packages already live.

### Versioning and compatibility

- **Protocol.** The component declares the harness endpoint wire protocol and
  the major versions it speaks (`harness-endpoint/1`). The host speaks a
  declared set; no overlap blocks the component as `incompatible` before any
  process starts, and the `initialize` handshake confirms the chosen version.
  A protocol change that a v1 driver could misread is a new major version.
- **Application.** The manifest's existing `compatibility.app` range and
  `platforms` apply; outside the range or platform is `incompatible`.
- **Package.** An instance binds the exact `version` and `digest` it was added
  with. Verify tools records and the instance's conformance result are keyed to
  that digest, so a different digest starts unverified.

### Admission lifecycle

One **Install and trust** flow, at a local window or a device the host's own
person paired (maintainer decision, 2026-11-12; built), covers inspect, install,
trust and enable: the person reads one review and confirms once, and the host
then runs steps 1 to 4 in order, each journaled through the existing extension
lifecycle, stopping at the first that refuses. Digest-bound trust and the
driver's confinement are unchanged, and each step stays available on its own
(maintainer request, 2026-11-12). Built: the review of a package that holds a
provider driver (publisher, source, signing key, digest, components) is the
one confirmation, and **Install and trust** on it sends `install-package`
with `trust` and `enable`. The host runs install, `set-source-trust`,
`set-plugin-desired` and `set-component-desired` for the driver component
through the same lifecycle methods the separate actions use, so each is
journaled and refused exactly as it is alone. A refused step ends the flow
with the earlier steps standing, and the result names the step (`stoppedAt`:
`trust` or `enable`) so the window says what is and is not done. The host intentionally refuses `enable` on this provider-driver admission path
for a package that holds no provider driver before it installs anything, and
without `trust` — a separate non-driver package admission flow here is retired
(maintainer decision, 2026-12-11; regular plugins and connectors use the
standard extension install/trust/enable flow). **Confirm install** remains step
2 on its own.

1. **Inspect** a source with an expected digest (`inspect-package`). The review
   shows the package identity, digest, publisher and signature state, protocol
   versions, platforms, and that it holds a provider driver.
2. **Install** (`install-package`). The package is stored quarantined and
   untrusted; it contributes nothing and no process exists.
3. **Trust** the source (`set-source-trust`). Trust binds the digest.
4. **Enable** the plugin and its driver component
   (`set-plugin-desired`, `set-component-desired`). The component is now
   effective; still no provider exists.
5. **Add a provider** from the driver: name, address, how the key is sent, and
   the key (stored in the credential broker). This creates the instance,
   disabled until its first connection check.
6. **Connection check** starts the driver process and probes.
7. **Verify tools** per model, run by the host (below).

A structured reference, tool call, model output, routine, paired device, or
remote client cannot perform steps 1 to 5 or 7; the host refuses them before
any side effect. Disable drains the driver process and removes the instance's
models from pickers; uninstall, withdrawn trust, and rollback stop the process
and leave the instance blocked with its threads, history, and stored key intact
until the person removes them. Deleting the key keeps its existing separate
confirmation.

### Driver process and confinement

- **One process per provider instance**, started by the extension supervisor on
  first use and drained on disable, so two instances of one driver share no
  memory, credential lease, or request channel.
- **Runtime.** The host runs the package's single `.mjs` ES module entry with
  the runtime that runs the server: Bun in development, and in the packaged
  app the Electron executable it already ships, run as Node. The package ships
  no executable, native addon, or install script (refused at inspection;
  [decision 6](#maintainer-decisions)).
- **Seatbelt profile**, stricter than the MCP server profile: deny default;
  read the system files a runtime reads to start, the runtime's install (for
  Electron's Node, the app bundle that holds its executable), and the
  package root only; write a per-process temporary folder only, removed at
  stop; **no network**; no process exec beyond the runtime itself and no
  fork. Each grant beyond deny-default is measured on macOS before it ships,
  as the extension profile's were.
- **Environment.** A fixed minimal set (`PATH=/usr/bin:/bin`, locale, the
  temporary folder, and for Electron only the switch that makes it run as
  Node). No inherited variables, no provider or cloud keys, no broker
  coordinates, no Project or checkout path.
- **Platforms.** macOS (Seatbelt), Linux (Bubblewrap + Landlock +
  process-deny seccomp), and Windows (AppContainer + kill-on-close Job Object
  via `octant-windows-confine.exe` with `--active-process-limit 1`) confine
  outside provider drivers under the shared confinement builder, with the same
  fixed environment, read-only package root, private temporary folder, no
  network, no exec beyond the runtime, and no fork. On Windows, the component
  is admitted only when `octant-windows-confine.exe` is available and stays
  `host-prohibited` when the launcher is absent, never falling back to an
  unwrapped spawn.
- **Bounds.** The supervisor's ready handshake, startup deadline, bounded
  stderr, crash limit (two restarts per minute, then `quarantined`), and a
  per-message size cap. The host owns every request deadline.

### Driver process rules

These rules resolve what the section above left to implementation; each takes
the fail-closed option.

- **Who chooses the profile.** The extension process port does, for a launch
  that carries the `outside-driver` sandbox: it builds the profile with the
  shared confinement builder (`apps/server/src/process/seatbeltProfile.ts`)
  and sets the environment itself, ignoring whatever environment the caller
  passed. No caller can widen either.
- **The grants.** Read: the package root, the runtime's install,
  `/usr/lib`, `/usr/share`, `/private/var/db/timezone`, the time-zone link
  `/private/etc/localtime` and the root link `/etc` it is opened through,
  the data devices `/dev/null`, `/dev/zero`,
  `/dev/random`, and `/dev/urandom`, `/` itself, and metadata of every parent
  folder of those. The `/var` link also grants metadata only. Electron on
  macOS 27 needs that metadata to follow the zone link and otherwise
  returns UTC. Directory listings of `/var` and `/var/db` stay refused.
  These began as the extension profile's measured roots
  less `/bin` and `/sbin` (programs the driver may not exec) and less the
  rest of `/dev`, since the person's own terminals are devices there their
  user may read, and were narrowed further as listed below. Write: the
  process's own temporary folder; the package root is denied writes
  explicitly. Exec: the runtime alone, by its path and its resolved path. No
  fork, no network, no Mach service. The builder's own denials (the Keychain,
  `/private` outside these grants, other people's home folders) apply as for
  every confined launch, and the data volume `/System/Volumes/Data` is denied
  after every grant (see the data volume rule below). The escape tests in
  `outsideDriverProcess.escape.test.ts` measure this on macOS in the
  `macos-15` CI job, which passed on 2026-10-27 with no grant added
  ([job][macos-escape-2026-10-27]), on the first, wider profile; a grant the
  runtime turns out to need is added only with its observed failure.
- **Grants narrowed since that run.** The first profile kept grants it had
  inherited from the extension profile, whose Node loads modules and
  libraries a plain `.mjs` driver on Bun or Electron's Node does not. Each is
  removed in its own commit, so a failure in the `macos-15` job names the
  one to restore, and is not measured until that job passes on the change
  that removes it. Removing a read only narrows: a runtime missing one fails
  to start, which the instance reports as `runtime-unavailable`, and never
  reaches more than before.
  - The folder above Bun's executable (`~/.bun`, which holds its install
    cache): Bun is one self-contained executable, and its home is the
    driver's temporary folder, so it looks for no cache there.
  - For a Homebrew Bun, the prefix's `Cellar`, `opt`, and `etc/openssl@3`:
    Bun links only the system's libraries; a Homebrew Node is what needed
    them. The CI job installs Bun without Homebrew, so this one is measured
    only on a Mac whose Bun comes from Homebrew.
  - `/Library/Apple`: it holds Apple's add-ons outside the sealed system,
    Rosetta's translator among them, which only an Intel runtime on Apple
    Silicon would load; the runtimes a driver runs on are native.
  - `/private/etc`, apart from the link `/private/etc/localtime`: the host's
    user and group lists, hosts and name-service files, and SSH and sudo
    configuration are of no use to a driver with no network and no exec. A
    runtime opens the zone link as `/etc/localtime`, through the root link
    `/etc`, so that link itself is readable too, as a single path and never
    as a folder. Without it both runtimes fell back to UTC (measured
    2026-10-28). Every other name through it still resolves into the denied
    `/private/etc`. The escape tests require the driver to report the host's
    time zone and to be refused `/etc/hosts`.
  - `/private/var/db`, apart from `timezone`, where the time-zone link leads:
    the rest is the host's own databases (the local directory's user
    records, installer receipts, diagnostics), none of which a runtime reads
    to start.
  - `/usr`, apart from `lib` (the dynamic loader and system libraries) and
    `share` (the system's ICU data and time-zone names): `bin`, `sbin`, and
    `libexec` hold programs the driver may not exec, and `local` holds
    whatever the person installed there, on an Intel Mac Homebrew's whole
    prefix with its services' data.
  - `/System`, whole: Bun and Electron's Node read nothing under it to run
    a driver. The system frameworks they link come from the shared cache,
    which the loader maps without a file read the profile judges. Measured
    on an Apple Silicon Mac on 2026-10-28 with both runtimes: with no
    `/System` grant, the example loopback driver answered its handshake,
    probe, and a streamed send, and a probe of Intl formatting, collation and
    segmentation, crypto, zlib, a worker, and `os` gave the same answers as
    with the grant. The escape tests read
    `/System/Library/CoreServices/SystemVersion.plist`, which the host reads
    first, and require the driver to be refused.
  - The system's public TLS files (`/private/etc/ssl`: `openssl.cnf`,
    `cert.pem`, and `certs`), which the confinement builder grants every
    launch so that an offline one fails at the socket rather than before
    it. A driver never opens a socket, so its profile denies the folder
    again after that grant, through the builder's own extra denials.
- **The data volume is denied by its own spelling.** Since macOS 10.15 the
  person's files live on a volume mounted at `/System/Volumes/Data`, and each
  folder the sealed system volume links there (`/Users`, `/private`, `/opt`,
  `/Applications`, `/Library`, `/usr/local`) can also be spelled beneath it:
  `/System/Volumes/Data/Users/<name>/notes.txt` is the file
  `/Users/<name>/notes.txt`. The home and `/private` denials name only the
  short spelling. The profile no longer grants any read under `/System`, and
  it still denies `/System/Volumes/Data` whole, reads and writes, through the
  builder's isolated roots, which come after every grant, so a `/System`
  grant restored for some runtime cannot reopen the home folder by that
  spelling. A denial among the builder's other extra denials would come
  before the read roots, and such a grant would open the volume again; the
  profile test holds that no later grant reopens it. The escape tests plant a file in the
  person's home and have the driver read it by the data volume's spelling,
  after the host reads it by the same path, so the refusal is the profile's;
  the `macos-15` job passed that case on Bun and Electron's Node on
  2026-10-28, with drivers still starting and writing their temporary
  folder ([job][macos-escape-2026-10-28]).
  _Rationale: whether Seatbelt judges a firmlinked path by the spelling it
  was opened through or by the short one was not measured. The denial holds
  either way: if Seatbelt sees the short spelling, the denial matches no file
  a runtime needs; if it sees the long one, the denial closes a way into the
  home folder. Dropping the `/System` grant, measured on 2026-10-28, closes
  this and any like it; the denial stays as a backstop._
- **The runtime's install** is taken from the runtime's own resolved path,
  never a fixed location. For Bun it is the executable's folder, wherever Bun
  is installed. For Electron's Node it is the app bundle that holds the
  executable (`<name>.app` above `Contents/MacOS/<name>`), which holds
  Electron's framework, its ICU data and V8 snapshot, and its resources; the
  folder the bundle sits in (such as `/Applications`) is not readable. An
  Electron executable outside
  an app bundle is a layout no profile was measured for, so the process port
  refuses that launch. The same escape tests run a driver on the Electron the
  desktop app pins, fetched in that job before they run; no grant was added
  for Electron's Node without a macOS run, so the job's result is the
  measurement, and a grant it needs is added with that observed failure.
- **The environment.** Exactly `PATH=/usr/bin:/bin`, `LANG=en_US.UTF-8`, and
  the process's temporary folder as both `TMPDIR` and `HOME`, so a runtime
  that keeps a cache under its home writes only into the folder removed at
  stop and learns no path of the person's. On Electron's Node the set adds
  exactly `ELECTRON_RUN_AS_NODE=1`, without which the executable starts as an
  app rather than as Node.
- **Nothing widens the runtime.** The separately identified worker runtime keeps
  Node support; the trusted desktop executable does not. Worker Node would honour `NODE_OPTIONS` and the `--inspect`
  family of flags. Neither can reach a driver: the environment above replaces
  the caller's whole environment, so no `NODE_OPTIONS` is set, and the command
  line is the runtime and the entry and nothing else, which the package store
  checks. An inspector the driver opens from inside itself needs a listening
  socket, which the profile's no-network rule refuses, as it does for Bun's.
- **The runtime.** Only the runtime that runs the server
  ([decision 6](#maintainer-decisions)): its own Bun, or the Electron
  executable it runs on as Node (`process.versions.electron` set and no
  Electron process type). A server on plain Node, in Electron's main process,
  or on anything unrecognised starts no driver and refuses every start as
  `runtime-unavailable`. The runtime is a kind and a path, and the launch's
  `outside-driver` sandbox names the kind so the process port sets that
  runtime's environment. The package store authorizes a driver launch only as
  the host's own runtime, by path and kind, with the entry module as its one
  argument, in the package root, under the `outside-driver` sandbox bound to
  that root, for an entry the receipt records as not executable.
- **Platforms.** `outsideDriverHostLaunch` (`@octant/plugin-host/activation`)
  decides it once: macOS `confined`, Linux `confined`, Windows `confined` only
  when `octant-windows-confine.exe` is available (`windowsConfinementAvailable:
true`), and any other host (including Windows without the launcher)
  `prohibited`. On a prohibited host the component is `host-prohibited`
  on the activation ladder, which the ladder reports before quarantine or trust,
  and both the process owner and the process port refuse before a folder or
  process exists. On Linux the ladder admits the driver under the same
  installation, trust, enablement, and Strict rules as macOS, and the process
  port confines it through the shared Bubblewrap builder (`--unshare-all`,
  Landlock `LANDLOCK_ACCESS_FS_EXECUTE` restricting `execve` to the admitted
  runtime binary, process-deny seccomp denying fork/vfork/non-thread
  clone/execveat, read-only package root and runtime folder, private temporary
  folder with shared `/tmp` remounted read-only, fixed minimal environment,
  `/etc/hosts` and `/etc/ssl` masked). On Windows, when
  `octant-windows-confine.exe` is available, the ladder admits the driver
  under the same installation, trust, enablement, and Strict rules, and the
  process port confines it through the shared Windows AppContainer +
  kill-on-close Job Object builder (`--active-process-limit 1`, zero network
  capabilities, read-only package root and `.exe` runtime folder, one fresh
  empty private temporary folder, stripped minimal environment with
  `ELECTRON_RUN_AS_NODE=1` only for `electron-node`, `--preserve-symlinks` /
  `--preserve-symlinks-main` for Node/Electron, and durable pre-ACL lease
  cleanup). Canvas export and cloud-machine target workers share the same
  macOS, Linux, and Windows isolated worker launch classes.
  A start decides admission once more after the host verifies the driver's
  files and just before the process starts, so trust withdrawn during that
  read starts nothing (built).
- **One process per instance.** The supervisor keys a driver's runtime by its
  instance, so two instances of one driver never share a process. A second
  start for an instance whose process is running is refused as
  `already-running`; a start while the previous process is still ending waits
  for it to end.
- **The crash limit.** A process that exits on its own is a crash. The
  supervisor does not restart a process whose stdio another owner holds, so
  the driver process owner counts crashes per instance and digest with the
  supervisor's numbers: the next use may start the driver again, and a third
  crash within a minute quarantines that instance's driver at that digest.
  A stop the host asked for (a disable, or the proxy stopping a driver that
  broke the protocol) is not a crash.
- **The crash-limit hold is journaled.** On the third crash the owner refuses
  the next start at once and the host journals the hold on the instance as
  `provider.instance-driver-quarantined@1`, an instance snapshot whose
  `driverQuarantine` names the reason (`crash-limit`), the digest, and the
  time. Only the host writes it; no command, route, or remote client sets or
  clears it. Every later start at that digest is refused as `quarantined`
  before any folder or process exists, after a host restart too: the owner
  reads the journaled hold, so a restart gives a crash-looping driver no
  fresh budget. The hold is idempotent: a report for a digest already held,
  or for one the instance no longer binds, journals nothing, and replay
  reads back the same instance. While held, the instance reports
  `unavailable` with the closed reason `runtime-unavailable`, no models, and
  Octant's own words, decided from the journal before the driver is asked;
  Settings shows the hold and what lifts it from the instance record, whether
  or not a check has run and while the provider is off. The extension
  projection's `outside-driver-quarantined` diagnostic is not reused: that is
  the package's admission hold, which trust lifts, and a crash belongs to one
  instance (see [Admission rules](#admission-rules)).
  _Rationale: the hold used to live in memory until the host restarted, so a
  driver that crashed on every start ran three more times on each restart.
  Lifting it on restart was the open option; the hold now takes the
  fail-closed one._
- **What lifts the hold.** Only binding another digest: the person installs
  another version (an update or a rollback) and trusts it, the instance moves
  to it ([Rebind rules](#rebind-rules)), and the hold stays behind with the
  digest that crashed. A move to the same digest under another version label
  keeps it. Trusting the digest the instance already binds, a restart, and
  turning the provider off and on lift nothing. Removing the provider and
  adding it again from the same version makes a new provider with no crashes,
  which is a person's explicit choice at a local window. No action retries the
  held digest in place; one would need its own rule (who may ask, and how
  much budget it restores) and is left to the maintainer.
- **The channel.** The process's stdout is split into lines on bytes, so a
  character split across reads is never torn. A line still unfinished past
  the 4 MiB cap is handed to the proxy as it stands, and the proxy's own cap
  stops the driver as `driver-incompatible`. When the process exits, every
  pending call fails at once with the closed reason `runtime-unavailable` and
  the instance reports `unavailable`, rather than each call waiting for its
  deadline.
- **Stderr** stays with the supervisor's bounded capture: 64 KiB, past which
  the process is stopped, which counts as a crash. The host never reads it
  into a client, a diagnostic, or the journal.
- **The temporary folder** is made per process, private to the person's user,
  under the host's temporary root, and removed when the process stops or
  exits. The process port checks it rather than trusting the caller, since
  the profile grants it whole: it must be a real folder (not a link), owned
  by the person's user and closed to everyone else, empty, apart from the
  package root, and not holding the home folder; anything else refuses the
  start before a process exists.

### Wire protocol

Line-delimited JSON-RPC 2.0 over the process's stdin and stdout; stderr is
diagnostics only. Schemas live in `@octant/contracts` and the author-facing
subset is re-exported by `@octant/provider-sdk`. Every message is decoded on
the host; an undecodable or unexpected message stops the process and reports
the instance `incompatible` with a closed reason.

| Direction     | Message                                                                                           | Mirrors                                                   |
| ------------- | ------------------------------------------------------------------------------------------------- | --------------------------------------------------------- |
| host → driver | `initialize` (protocol versions, non-secret configuration: base URL, model ids the person listed) | ready handshake                                           |
| host → driver | `probe`                                                                                           | `ProviderDriver.probe` (models and claimed facts)         |
| host → driver | `session/open`, `session/send`, `session/cancel`, `session/release`                               | `HarnessEndpointTransport.open`, `HarnessEndpointSession` |
| driver → host | `session/event` notification                                                                      | `HarnessEndpointStreamEvent`                              |
| driver → host | `http/request`, then `http/chunk` and `http/end` from the host                                    | the brokered call below                                   |

The host-side proxy implements `HarnessEndpointDriver` over this channel, so
`runOnNativeHarness` runs an outside driver exactly as it runs Ollama. Its
synchronous parts never cross the process boundary: `admitTurn` is computed on
the host from the last probe observation and Verify tools records (as Ollama's
already is), and `fits` from the bounds `session/open` returned, or `true` when
none were given, leaving overflow to the host's existing ladder.

### Wire protocol rules

These rules resolve what the protocol table above left to implementation; each
takes the fail-closed option.

- **The host's versions.** `HOST_HARNESS_ENDPOINT_PROTOCOL_VERSIONS`
  (`harness-endpoint/1`) lives with the schemas in `@octant/contracts`, so
  inspection and the handshake read one set. `initialize` sends that set with
  the base URL and the listed model ids; a reply naming any other version stops
  the driver.
- **What the host reads.** Every schema the driver writes is strict. The driver
  stops at the first line that is over the size cap, is not JSON, names a method
  the protocol does not have, carries a field it does not name (a
  `servedModelId`, an `instanceId`, a `verifiedToolModelIds`), answers or
  streams for a call the host never made, or announces a retry (retries are the
  host's). A late answer or event for a call the host already settled
  (cancelled or timed out) is ignored rather than treated as a violation, since
  a driver cannot see the host's cancel before it answers. A stopped driver's
  instance is `incompatible` with the closed reason `driver-incompatible`, no
  models, and every capability `unavailable`; a handshake on an unknown
  version reports the same reason.
- **Failures.** A driver's JSON-RPC error is read only as structure: a
  `category`, an optional `retryAfterMs`, and an optional `contextOverflow`
  with the window when known. The host writes the message for each category
  itself, and an overflow becomes the host's own overflow sentence so the
  window is still learned. Error text, data with any other field, and anything
  else a driver rejects with become the fixed `protocol` failure. Only failures
  the proxy wrote leave it, so nothing the driver wrote reaches the provider
  service, whose endpoint failures reach a client.
- **Models.** The probe returns model ids, an optional window each, and
  capability claims. The host offers only the ids the person listed that the
  probe also reported, each named by its id, so no name the driver chose
  reaches a person; a probe that reports none of them leaves the instance
  `unavailable` with `no-usable-model`. The probe cannot add to
  `verifiedToolModelIds`; that record is the host's alone.
- **The ceiling.** A claim can lower a capability but not raise one; streaming,
  reasoning, and usage lift from `unavailable` only once a response shows
  them. Image input stays `unsupported`: the bundled harness endpoints' column
  declares it so, and no response can show it while the host refuses every
  turn with a person's attachments, which never cross the channel.
  `appManagedTools` stays `unsupported` for the whole instance, so a gate that
  reads "provider-wide support, or this model verified" (picker reach,
  delegated work) sees only the host's per-model record.
- **Host-answered calls.** `admitTurn` comes from the last observation and the
  host's Verify tools record; `fits` from `session/open`'s
  `bounds.contextWindowTokens` at about four characters a token, or `true`
  without it. A cancel answers the send as `interrupted` at once and sends
  `session/cancel`; a release sends `session/release`, and the host refuses
  every later send itself. The proxy has no `verifyToolCapability`: Verify
  tools is the host's, built with admission in slice 5.
- **The brokered call.** `GET` or `POST` (and, for a video driver's own calls
  only, `PUT` or `DELETE`); headers as name and value pairs with
  no line breaks; bodies as UTF-8 text both ways, since the services a driver
  translates speak text. The driver may not set `authorization`,
  `proxy-authorization`, `cookie`, `host`, or the header it asks the key in,
  and may not ask the key in `proxy-authorization`, `cookie`, or `host`; the
  URL's own scheme, host, and port must be the configured origin's, so a
  `blob:` address minted on that origin is refused. The reply withholds that header, `authorization`, `proxy-authorization`, and
  `set-cookie`. No redirect is followed, even on the same origin, because a
  redirect could only carry the key somewhere the person did not enter. An
  instance has at most eight brokered calls in flight.
- **A cancel mid-body.** A brokered call made for a send names it: `http/request`
  carries the send's `requestId`, optional, because a probe's call serves no
  send. It must name a `session/send` the host issued, or the driver stops.
  When the host cancels that send, or its deadline passes, the host closes
  everything the send opened: it aborts each of the send's brokered calls
  upstream (the fetch is aborted and its body reader cancelled, so the service
  sees the connection close), answers one still waiting for its head with an
  `interrupted` error, ends one already streaming with `http/end` `failed`
  `interrupted`, and frees its slot. No `http/chunk` follows that end. A call
  that names a send the host already settled is refused `interrupted` before
  anything goes upstream; like a late answer, it is not a violation, since the
  driver cannot see the cancel before it asks. The driver closes only its own
  side: the serve helper aborts the send's signal, drops any chunk for a call
  it no longer holds, and streams no more events for the send. A late event
  still reaches nothing, because the host settled the send at the cancel. The
  proxy journals nothing of its own; the harness loop records the turn as
  `interrupted`, as it does for every provider's cancel. A call made without
  `requestId` is not tied to a send and runs until it ends or the driver
  stops, as before. A send that settles normally leaves its calls alone, since
  a driver may answer before reading `http/end`.
  _Rationale:_ the host could not tell which send a brokered call served, so a
  cancel after the body started left the upstream request generating until it
  ended, holding one of the eight slots and spending the person's tokens. The
  rule changes no wire version. A protocol change that a v1 driver could
  misread is a new major, and this one is not: the field is optional and
  written only by the driver, and every answer the host sends for it is a
  message a v1 driver already reads. A driver that sends the field to a host
  without it would be stopped, but no host speaking `harness-endpoint/1` has
  been released, so it joins v1 now; once the first release ships, an
  addition like this needs a new major version.
- **Bounds.** A driver line is at most 4 MiB. `initialize`, `probe`, and
  `session/open` get 30 seconds and `session/send` ten minutes; a brokered call
  gets 10 seconds to connect, 120 seconds between response chunks (including
  the start of a refused key's body the host reads to report it), and 16 MiB
  of response.
- **The channel.** The proxy reads and writes lines through a channel
  interface; slice 3 runs it in memory, and slice 4 attaches the confined
  process's stdin and stdout. The author-facing re-export is
  `@octant/provider-sdk/outside-driver`, part of the author kit (see
  [Author kit rules](#author-kit-rules)).

### Admission rules

These rules resolve what the admission lifecycle and the catalog left to
implementation; each takes the fail-closed option.

- **Trust is admission.** Trusting an outside driver's source lifts the
  install hold for the version and digest selected at that moment (the
  command carries the package's state version, so the person trusts what they
  saw). Any later install, update, or rollback holds it again and clears
  trust, so trust never outlives its digest; withdrawing trust holds it again,
  so trusting stays the review step. The hold is its own projection fact
  (`awaitingAdmission`), apart from a quarantine for a failed integrity check
  or a supervisor verdict, which trust never lifts. Switches still start off.
- **Admission is per instance.** One family kind covers every outside driver,
  so no kind is admitted: an instance is admitted when the package it binds is
  effective on the ladder at host scope (`resolveOutsideDriverActivation` in
  `@octant/plugin-host`): installed, trusted, switched on, compatible, safe in
  all three modes, on a host that confines it, and still selecting the exact
  version and digest the instance was added with. Any other selection is
  `superseded`. The provider service, the driver factory, and every process
  start ask this before any driver code runs.
- **Adding a provider.** `create-outside-harness-endpoint-provider` carries
  the name, the driver reference, the address, how the key is sent, and the
  listed model IDs (one to 64, unique), and no `enabled`: the provider is
  created off. The host refuses it unless the driver is admitted, normalizes
  the address under the endpoint rule (HTTPS, or HTTP on loopback; no
  credentials, query, or fragment), and, as for any endpoint, refuses a
  provider that sends no key unless its address is on loopback. The key goes
  to the credential broker through the existing per-instance key routes. The
  driver reference is fixed when it is added; the rest changes under
  [Reconfiguring](#admission-rules).
- **Reconfiguring.** `change-outside-harness-endpoint-configuration` carries
  the instance, its expected version, and the whole configuration the person
  now wants: address, key placement, and listed model IDs under the rules for
  adding. Its driver reference must be the one the instance binds, version and
  digest included, or the host refuses it; another driver is a new provider,
  and another digest is a rebind that only the person's trust causes
  ([Rebind rules](#rebind-rules)). It is local window only, like adding one.
  It installs, trusts, enables, and starts nothing and consults no admission:
  the provider's switch, its crash-limit hold, its name, and its threads stay
  as they are, so an instance that is `driver-not-admitted` stays so. It is
  refused while a session is active on the provider. What the instance
  learned under the old configuration goes: the process stops and the next use
  starts one with the new address and models, the provider catalogue is
  invalidated with its Verify tools record removed, and the stored key is
  forgotten when the address changes or the provider stops sending one. A new
  key header on the same address keeps the key. The change journals as
  `provider.instance-configuration-changed@1`.
- **Key placement.** The person chooses the one header the key travels in
  (lowercase, never `proxy-authorization`, `cookie`, `set-cookie`, or `host`)
  and whether it goes as `Bearer`. A brokered request that asks for the key
  anywhere else, or on a provider that sends none, is refused before the key
  is read.
- **The host's own person only.** The route takes adding a provider from an
  outside driver, and Verify tools, from a local window or a device the host's
  own person paired, journaled with the device as the actor, and refuses them
  from every other device session.
- **When the process runs.** Nothing starts when a provider is added or
  turned on, when the catalog opens, or when the host starts (the warm pass
  skips outside instances). The first connection check, Verify tools, or turn
  starts one process, and later uses share it until it ends. Turning the
  provider off or removing it, turning the plugin or component off, a
  rollback, withdrawn trust, or another digest stops it; an uninstall stops
  it before the supervisor drains the package, so none of these counts toward
  the crash limit. A stopped process fails its calls in flight at once, and
  the instance then reports the block.
- **A crash is the instance's.** Runtime evidence that one driver process
  crashed is kept as a diagnostic but does not mark the package broken: one
  package serves every instance added from it, and the per-instance crash
  limit decides what a crash costs.
- **Verify tools.** The host opens one session through the proxy and sends one
  request with the echo tool and its fixed prompt. The model is verified only
  when the response holds a call to the echo tool; the driver's own words
  count for nothing. It is offered only for models the person listed that the
  last check reported, and its record lands in the provider catalogue like
  every endpoint's. The host also runs it by itself the first time a model is
  used, from whatever turn uses it: it is a capability probe, not a grant, so
  it needs no local window, and the manual button stays as it is (maintainer
  request, 2026-11-12). A first-use run that fails, or a model that does not
  call the echo tool, leaves the model without tools and never blocks the
  turn; [Architecture: Native harness](native-harness.md#native-harness)
  owns when it is tried again and where its reason is shown.
- **Digest-bound records.** An instance's observation, Verify tools record,
  and conformance belong to the digest it binds. A package that selects
  another digest leaves the instance `driver-not-admitted` with no models,
  keeping the instance, its records, threads, and key until the person
  removes them or trusts the new selection, which moves the instance to it
  and clears its records ([Rebind rules](#rebind-rules)).
- **The catalog group.** The registry snapshot lists every effective outside
  driver from a local folder (`outsideDrivers`), with the package's name, the
  exact reference, and installed and trusted from the activation context.
  Settings shows them under their own heading, labelled "Outside driver"
  rather than bundled, and continues only the providers bound to that digest.
  The setup adds a provider in place (name, address, how the key is sent, the
  key, the model IDs); the provider's card on Providers & Models holds its
  key, its facts, and Verify tools, since it has no Model endpoints page. The
  Package facts say "Local folder, unsigned", or "Local folder, signed" with
  the publisher key, trusted by the person at this digest. A driver that is not effective is not listed; its instances show
  the block on their cards.

### Rebind rules

These rules resolve how an instance follows a newly trusted digest; each takes
the fail-closed option.

- **Only trust moves an instance.** An instance moves when its package is
  trusted at the selection it holds now, nothing quarantines that selection,
  the package and the provider-driver component are the ones the instance was
  added from, and the selection's version or digest differs from the bound
  one (`resolveOutsideDriverRebind` in `@octant/plugin-host`). Every install,
  update, and rollback clears trust and holds the package, so none of them
  moves an instance by itself (the one exception is an update the pinned
  publisher key signed, under [Provenance and updates](#provenance-and-updates),
  which keeps the trust), and no command, route, or remote client can
  ask for a move. Withdrawn trust moves nothing. A package whose new version
  drops or renames the component, or that is another package, never moves
  the instance; it stays `superseded` until the person removes it.
- **The switches are not consulted.** Trusting is the review step; the
  plugin and component switches decide only whether the bound digest runs.
  An instance moved while a switch is off reports `driver-not-admitted` until
  it is switched on.
- **What moves.** Only the driver reference's version and digest, as a
  journaled `provider.instance-driver-rebound@1` that only the host writes,
  with the person's trust as its cause; it is its own event so that
  `provider.instance-configuration-changed@1`, which carries only the person's
  own change, never moves a driver reference. The name, address, key placement, listed models, provider
  switch, threads, and stored key stay as the person set them. The move is idempotent and runs after every extension lifecycle
  change and once at host start, so a host that stopped between a trust and
  its move makes the move on its next pass.
- **What is cleared.** Everything learned at the old digest: the provider
  catalogue is invalidated with its Verify tools record removed and its model
  evidence marked invalid, the observation is cleared, and the runtime is
  invalidated. The next connection check or turn starts one process at the
  new digest, unverified until Verify tools runs again. The crash limit is
  kept per instance and digest, so the new digest starts with no crashes and
  a journaled hold of the old digest does not follow it; the capability ceiling
  is the proxy's and applies to every process alike.
- **The old process.** The update or rollback that changed the selection
  already stopped it, so a turn still holding the old runtime fails at once;
  a move never waits on a session.
- **Same digest, same records.** Trusting the digest an instance already
  binds (after withdrawing trust, or after a rollback to it) moves and clears
  nothing, since its records belong to that digest.

### Credentials and egress

- The driver never holds a credential. `http/request` names a URL, method,
  headers, body, and the auth header and scheme to use; the host leases a key
  for **this instance only** from the broker, adds the header, sends the
  request, and streams the response back without that header. A provider
  refusal of the key is reported to the pool by the host's own status check.
- The host refuses a URL whose origin is not the instance's configured base URL
  before it reads the key: HTTPS, or HTTP on literal loopback, as for every
  endpoint. Redirects are not followed off that origin, and the credential is
  never sent to a redirect target. Response bytes and time are host-bounded.
- With no network in the profile, the brokered call is the driver's only
  egress, so model traffic reaches only the address the person entered.

### Provenance and updates

- **Digest pinning.** Inspection and install pin `name@version` and its
  content digest; trust and Verify tools records bind that digest.
- **Signing.** A package from a marketplace source carries a publisher
  signature over its name, version, protocol versions, and files; first trust
  pins the publisher key, and a later version signed by another key is held
  until the person re-trusts it as a new publisher. A local-folder package may
  be unsigned developer input, labelled so in review; a signed one is verified
  the same way ([decision 3](#maintainer-decisions),
  [Signature rules](#signature-rules)).
- **Updates are never automatic.** No background check runs. An update is an
  inspect and install of the new digest, which arrives held and untrusted.
  Trust binds a digest, so the earlier version does not keep serving under
  it: the instances report `driver-not-admitted` and their processes stop
  until the person trusts the new digest. Trusting it moves the instances to
  it, so the next use starts a new process, and clears their Verify tools
  records. Rollback uses the existing `rollback-package`, is held the same
  way, and moving back on trust also clears them
  ([Rebind rules](#rebind-rules)). An update signed by the publisher key
  pinned for the package keeps the trust and the on switch the package had
  (maintainer decision, 2026-11-12): the host journals the trust, and the on
  switch when it was on, again after the update's own commit, so the journal
  shows why the new version runs (`outsideDriverUpdateKeepsTrust` in
  `@octant/domain`). A new key, a missing signature, a package with no pinned
  key, and an update that widens what the package may do stay held and ask
  again. _Rationale: an earlier draft of this
  bullet kept the trusted version serving while an update was held; the
  admission rules built in slice 5 hold the package whenever its selection
  changes, which is the fail-closed reading, and this bullet follows them._

### Signature rules

The maintainer accepted these on 2026-10-28, settling what decision 3 left
open. Each takes the fail-closed option.

- **What is signed, and where it travels.** The publisher signs a small file,
  `octant-signature.json`, kept at the package root beside
  `octant-provider-driver.json`; the same file and format serve a local
  folder, an npm package, and any later source. It holds `format`
  (`octant-signature/1`), `name`, `version`, `protocolVersions`, `files` (each
  `{ path, sha256 }`: every file in the package except the signature file,
  with its lowercase hex SHA-256), `publicKey` (the 32 raw bytes of an
  Ed25519 key, standard base64), and `signature` (64 bytes, standard base64),
  and nothing else (`OutsideProviderDriverSignatureDocument` in
  `@octant/plugin-api`). The signature is Ed25519 over the UTF-8 bytes of
  these lines, each ended by one LF (0x0A) and nothing else:

  ```text
  octant-signature/1
  name <name>
  version <version>
  protocol <version>          one line per protocol version, sorted, no repeats
  file <sha256> <path>        one line per file, sorted by the path's UTF-8 bytes
  ```

  A path is `/`-separated and package-relative, with no empty, `.` or `..`
  segment, no leading `/`, no backslash, and no control character, so each
  path is one line. Sorting by UTF-8 bytes is sorting by code point.
  `outsideProviderDriverSignedMessage` builds these bytes for the host.

- **What the host checks.** It hashes every file itself and builds the
  message from its own reading, never from the file's list: the list must
  name exactly those files with those hashes; `name` must be the package's
  name in its source (the slug for a local folder), and `version` and the
  protocol versions must be the driver document's; a link or any other
  non-file entry cannot be covered; and the signature must verify under the
  key the file carries. Any failure refuses the package at inspection as
  `signature-invalid`. A verified key is recorded in the manifest's
  provenance as `publisherKey`, a fingerprint `ed25519:<hex SHA-256 of the
raw key>` that the host sets and a document that states it is refused, so
  the review and Settings show which key signed what the person trusts.
- **Missing.** A package from any source other than a local folder without a
  signature file is refused at inspection as `signature-missing`. A verified
  package from a marketplace source the host cannot fetch at an exact name,
  version, and integrity is refused as `source-unsupported`; today only the
  npm source is one ([npm source](#npm-source)). An unsigned local folder stays allowed as labelled
  developer input ([decision 3](#maintainer-decisions)); a signed one is held
  to every check above.
- **What the pin belongs to.** One key per package name per source (for
  example `npm:@scope/name`). It is pinned when the person first trusts a
  signed version, journaled as a `publisher-pinned` lifecycle fact in the
  same append as that trust, and kept on the package's lifecycle record,
  whose identity the host derives from the source and the name. An uninstall
  keeps it, so reinstalling the same name from the same source under another
  key is held; only the forget action clears it. Replay restores it like any
  projection.
- **Held for a new publisher.** A selected version (install, update, or
  rollback) whose key is not the pinned one, including an unsigned version of
  a pinned package, installs held with the closed reason `publisher-changed`
  (`ExtensionPublisherHoldReason` in contracts; the package state carries the
  pinned key, the selected key, and the hold). Trusting the source refuses
  and does not lift it.
- **Re-trusting a new publisher.** `trust-new-publisher` is its own command,
  the host's own person's, at a local window or a device they paired (the
  lifecycle route refuses it from every other device session). Settings shows the pinned and the new
  key fingerprints side by side, and the command carries the new key the
  person saw; the host refuses any other key, a version that is not held,
  and an unsigned one. It journals `publisher-replaced` (old and new key),
  replaces the pin, keeps the package held and untrusted for its digest, and
  clears the Verify tools records and observations of every instance added
  from the package. Trusting the source then admits it and moves the
  instances as for any digest ([Rebind rules](#rebind-rules)).
- **Forgetting a publisher.** `forget-publisher`, local window only, carries
  the pinned key and journals `publisher-forgotten`; it works on an installed
  or an uninstalled package. It changes no trust: a package held for its
  publisher stays held for admission, and the next trust pins the key that
  signed the selected version.
- **Signing.** The author kit's signing tool
  (`@octant/provider-sdk/outside-driver-sign`, plain `.mjs`) writes the file.
  It reads a PKCS #8 Ed25519 private key from a file or from standard input,
  never writes or prints it, and prints only the key's fingerprint. The same
  file and check now cover every package kind that can carry a signature
  ([Architecture: Extensions and skills](../architecture.md#extensions-and-skills));
  a package that is not a driver has no driver document, so it is signed with
  `--name` and `--version` as Octant shows them, and its signature lists no
  protocol version.

_Rationale: a file beside the driver document is the one place every source
can carry unchanged, so a local folder and an npm package are checked
identically; signing a line-based message the host rebuilds from its own
hashes avoids trusting a JSON canonical form or the file's own list. The pin
follows the name rather than one install so a removal cannot launder a key
change, and a separate command that shows both keys keeps "trust this
digest" from also meaning "accept a new publisher". Rejected: a signature
inside the driver document (it would sign itself), registry metadata only
(a local folder has none), refusing a different key at inspection (the
person could not then compare the keys before deciding), and a flag on
`set-source-trust` (one click would accept both)._

### npm source

Built in slice 8. The registry, tarball, and integrity rules are the general
ones in [Architecture: extensions and skills](../architecture.md#extensions-and-skills);
these are the rules specific to a driver.

- **Signed under the npm name.** For a package from npm, `name` in
  `octant-signature.json` is the npm package name (`@scope/name`), not the
  slug, so the same signed files republished under another npm name fail as
  `signature-invalid`. The signing tool takes `--name <npm package name>`.
  The signed files are exactly the files in the tarball, so an author signs
  what `npm pack` unpacks to.
- **Version.** The version the driver declares must equal the npm version
  that carries it, or the package is refused; the signature binds the former
  and the registry names the latter.
- **No scripts, no programs.** Nothing is run when a package is fetched. A
  package with an install lifecycle script, a native binary, or a file with an
  execute permission in the tarball is refused by the same file rules as a
  local folder ([Manifest, inspection, and quarantine](#manifest-inspection-and-quarantine)).
- **Identity and pin.** A package's identity and its publisher pin belong to
  the registry and the name, so a new version is an update of the same
  package, the pin follows it, and a same-named package from another registry
  starts without a pin.
- **Admission is unchanged.** The package installs held; trusting the source
  admits it at its digest, which now includes the npm provenance; switches
  stay the person's. The provider catalog and Settings show the package,
  exact version, and integrity.

_Rationale: signing the npm name closes republishing of a genuine signed
package under a lookalike name; requiring the registry's integrity means the
bytes are the ones the registry published even before the signature is
checked; refusing a login-bearing registry keeps credentials out of a fetch
that has no use for them. Rejected: running `npm install --ignore-scripts`
(it still resolves and downloads dependencies and runs a program the person
did not review), and trusting the tarball's `package.json` name._

### Marketplace and catalog

- A new public schema in `@octant/plugin-api`, separate from the unchanged
  bundled `ProviderDriverCatalogEntry`, admits an outside entry: exactly one
  `provider-driver` component, a package-relative entry point, the declared
  protocol versions, **no declared capabilities**, no contributions, and a
  source that is not `bundled`. Any other field is refused.
- Sources: `local-folder` first, then the npm package source after signing is
  in place. Ingestion gains `provider-driver` only for packages that carry
  this schema; nothing infers a driver from another format.
- The provider catalog lists effective outside drivers in their own group,
  repeating installed and trusted from the activation context, as bundled
  entries do. Opening it starts nothing.

### Manifest, inspection, and quarantine

These rules resolve what the decisions above left to implementation; each
takes the fail-closed option.

- **The entry.** `OutsideProviderDriverEntry` (`@octant/plugin-api`) is
  `{ driverKind, protocolVersions, manifest }`: the family kind, one or more
  `harness-endpoint/<major>` versions, and an extension package manifest held
  to the rules under [Marketplace and catalog](#marketplace-and-catalog). Its
  entry point is a `.mjs` file path inside the package with no scheme and no
  `.` or `..` segment. `readOutsideProviderDriverEntry` returns a closed
  `OutsideProviderDriverRefusalReason` instead of throwing.
- **Why `.mjs` only.** The entry runs on Bun or on Electron's Node, and
  `.mjs` is the one suffix both load as plain JavaScript in an ES module
  whatever the package says. Node reads a `.js` file as CommonJS when the
  nearest `package.json` declares `"type": "commonjs"`, where Bun still runs
  it as a module, and the two run TypeScript differently (Node only strips
  erasable types). A driver author writes plain JavaScript; what the entry
  imports resolves by the runtime's own rules.
- **A bundled-kind claim** is a `driverKind` other than the family, a slug
  equal to any `ProviderDriverKind` value, or a `builtin:` entry point. A slug
  is the package's name in Settings and in `@` addressing, so a bundled
  kind's name there would read as that driver.
- **The driver document.** A folder is a driver package when its root holds
  `octant-provider-driver.json`; such a folder is read as a driver and as
  nothing else, and no other layout is read as a driver. A folder whose root
  also holds a language server's `octant-language-server.json` is refused as
  neither, since each of those packages is read as nothing else. The
  document is the entry without the facts only the host can state: the
  manifest's `extensionId`, `packageId`, `source`, and `digest`, and
  provenance `reviewed` and `reviewedAt`. A document that states one is refused rather
  than overwritten, so the document a person reviews is the one the host
  used. The host derives the identity from the folder and the slug, so a
  package cannot name itself into another package's identity, and records a
  local folder as unreviewed.
- **Source.** A `local-folder` or a verified npm source yields a driver
  ([decision 4](#maintainer-decisions)). A driver document in any other
  source is refused as `signature-missing` without a signature, as
  `signature-invalid` with one that fails, and as `source-unsupported`
  otherwise ([Signature rules](#signature-rules)).
- **Protocol.** A package that declares no version the host speaks
  (`harness-endpoint/1` today) is refused at inspection as
  `protocol-incompatible`, as an incompatible app range or platform already
  is, rather than installed only to block later.
- **Files.** Inspection refuses a package holding any file with an execute
  permission, native code (a `.node`, `.dylib`, `.so`, `.dll`, or `.exe`
  name, or a Mach-O, universal, ELF, or PE header under any name, since a
  name proves nothing), or an install script (an install lifecycle script or
  `gypfile` in any `package.json`, or a `binding.gyp`, either name matched in
  any letter case, as a case-insensitive macOS volume reads it). The entry module must
  exist and must not be executable; the package inspector holds every
  provider-driver entry to that.
- **Refusal copy.** The extension API answers each refusal reason with fixed
  Octant copy; nothing from the package is repeated.
- **Quarantined install.** Bundled drivers are never stored as packages, so
  a stored package holding a provider-driver component is an outside driver.
  The extension projection holds it `quarantined`, untrusted, and switched off
  whenever its selected version changes (install, update, rollback), with an
  `outside-driver-quarantined` diagnostic. Switches and runtime evidence are
  recorded but leave the hold in place; trusting the source is the admission
  step that lifts it at the selected digest (see
  [Admission rules](#admission-rules)). Until then every component reports
  `quarantined`, so no structured reference or mention can select one and no
  process exists.
- **The host's own person, at a window or a paired device.** A device the
  host's own person paired sends lifecycle commands and inspects or previews a
  registered driver folder as a local window does (maintainer decision,
  2026-11-12; built); the folder itself is still picked on the host computer,
  so registering one stays local-window only. A device the hub's roster
  introduced, and an agent grant, are refused every lifecycle command and the
  inspection of a driver folder, since an inspection is what an install
  consumes.

### Conformance

Conformance is enforced by the host, not trusted from the author:

- **By construction.** The proxy makes the kit's four properties hold whatever
  the driver does: unverified tools are refused before any request (host
  `admitTurn`); a cancel rejects as `interrupted` because the host aborts and
  answers; a released session is refused by the host without asking the
  driver; and any rejection that is not a decodable `ProviderFailure` becomes a
  fixed `protocol` failure. `runHarnessEndpointConformance` runs against the
  proxy with a misbehaving fixture driver to prove it.
- **At use.** The handshake must agree a protocol version and the probe must
  decode, or the instance is `incompatible`. Verify tools is run by the host
  through the proxy: it offers the echo tool and checks the returned tool calls
  itself, so a driver cannot certify its own models.
- **For authors.** An out-of-process kit runs the same properties against a
  driver binary in the author's CI. Its evidence is advisory and never enables
  anything.

### Author kit rules

These rules resolve what slice 7 left to implementation.

- **What the kit is.** Four provider SDK entry points:
  `@octant/provider-sdk/outside-driver` re-exports the protocol schemas a
  driver reads and writes from `@octant/contracts`;
  `@octant/provider-sdk/outside-driver-serve` is the serve helper;
  `@octant/provider-sdk/outside-driver-conformance` is the out-of-process
  conformance kit (`runOutsideDriverConformance`); and
  `@octant/provider-sdk/outside-driver-sign` is the signing tool
  ([Signature rules](#signature-rules)). CI signs a copy of the example
  driver with a key made at test time; the repository holds no signing key. The user guide's
  [Build a provider driver](https://github.com/Ogard-Labs/octant-site/blob/main/docs/advanced/provider-drivers.md) page
  is the author's how-to.
- **The serve helper is plain JavaScript a package carries.** A driver can
  read nothing outside its package root, so it cannot import the helper from
  anywhere else. `outsideDriverServe.mjs` is one `.mjs` module that imports
  only `node:readline` (present on Bun and on Electron's Node), with its types
  in a declaration file beside it; a driver package keeps a copy, and a test
  holds the example's copy byte-identical to the SDK's.
- **What the helper does for a driver.** It answers `initialize` on
  `harness-endpoint/1` alone and refuses any other offer as `incompatible`;
  numbers brokered requests, names the send on each one made from `send`, and
  hands back their head, then their body as the host streams it; aborts a
  send's signal on `session/cancel`, settles that send's open brokered calls
  as `interrupted`, and stops streaming its events; and writes every failure as the structure the host
  reads (a category, `retryAfterMs`, `contextOverflow`), dropping a value the
  host's schema would refuse and turning any other thrown value into
  `provider-failed`, so a driver's own text never needs to cross. On stdio it
  sends `console` output to stderr, since the host stops a driver at the first
  stdout line that is not a protocol message, and exits when the host closes
  stdin.
- **What the conformance kit checks.** It plays the host against a channel:
  a driver's process stdio in the author's CI, or an in-memory channel in a
  test. Every line is held to the 4 MiB cap and to the strict schemas the host
  decodes; an answer or event for a call never made fails. A brokered request
  must keep to the configured origin, set none of the headers only the host
  sets, and ask for the key only where the fixture says the provider sends it;
  the kit sends a placeholder credential, never a real one, and relays the
  body in pieces a few characters long, because the host relays it wherever
  its reads end. The run passes when the handshake agrees on a version the
  host speaks, the probe reports a listed model, a send settles with text or
  tool calls, the driver still answers after a cancel (also one in the middle
  of a brokered body, whose call must name its send) and after a release, and
  every failure carries a category the host reads.
- **The key placement is the person's.** `initialize` carries no key facts,
  so a driver asks for the key in the header its service reads, and the
  person chooses that placement when they add the provider; the driver's own
  documentation says which. A driver for a service that takes no key asks for
  none, and the host accepts such a provider only on loopback.
- **The example driver.** `packages/provider-sdk/examples/loopback-chat-driver`
  translates to the OpenAI-compatible chat completions protocol of a local
  model server (llama.cpp's server, LM Studio, vLLM, or Ollama's `/v1`):
  `GET models` for the probe, reporting only listed models, and a streamed
  `POST chat/completions` per send, with tool calls assembled from their
  streamed pieces. It asks for no key. CI runs it through the kit in process
  and as its own process on the test runtime, reads its folder through the
  host's inspection, and runs it through the host proxy and
  `runHarnessEndpointConformance` against a loopback model server; a Linux host
  starts no driver process, so the proxy run is in process. The maintainer's
  live smoke on macOS uses this package.
- **Publication.** Nothing is published to npm or any registry; that needs an
  npm organization and account and stays a maintainer action
  ([decision 8](#maintainer-decisions)).

### Capability honesty and fail-closed behaviour

- The driver's probe claims are clamped on the host by a ceiling equal to the
  bundled harness endpoints' column: conversation host-owned; no provider
  approvals, user questions, file changes, model switch, or runtime compaction;
  Octant's tools only for verified models; streaming, reasoning, usage, and
  image input only after a response shows them. A claim above the ceiling is
  ignored, not an error.
- Free-form driver text (probe messages, failure text, stderr) never reaches a
  client. Readiness and failures map to closed Octant-authored reasons.
- Any of: not effective on the ladder, protocol mismatch, process start
  failure, crash limit, digest change, or decode failure makes the instance
  contribute no models, tools, or capabilities, with a structured reason.

### Privacy and data lifecycle

- No telemetry and no Octant-hosted service. Network use is the inspect and
  install fetch on the person's action and the instance's own endpoint.
- The driver process sees the requests it translates, including file content
  that Work and Code tools put in the conversation; that content goes only to
  the endpoint the person configured. Project provider policy (including the
  person-maintained `eu` and `zdr` tags) applies to an outside instance like any
  other.
- Stored state: the package in the extension package store; the instance and
  its digest binding, any crash-limit hold, probe observation, and Verify
  tools records in the journal; the key in the credential broker; transcripts in the host's harness
  journal. The driver has no persistent storage. Uninstall removes the package
  files; instance records, threads, and the key stay until the person removes
  them, and the host data map lists where each lives.

## Threat model

The attacker is the driver package (malicious or compromised) or whoever can
put a package in front of the person. Controls marked new are this design's;
"built" marks one a landed slice has made real.

| Threat                                                           | Control                                                                                                                                                                                                         |
| ---------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Exfiltrates prompts, code, or files                              | New, built (escape tests pass on macOS, Linux, and Windows CI): no network, read only its package, no Project path; only egress is the brokered call to the configured origin                                   |
| Steals or replays a credential                                   | New, built for the brokered call: never holds one; host injects the header per request and strips it from responses; broker coordinates absent from the environment                                             |
| Uses another instance's or provider's credential                 | New, built: one process and one request channel per instance; the lease is keyed by that instance                                                                                                               |
| Escapes to the host (files, processes, other extensions)         | New, built (escape tests pass on macOS, Linux, and Windows CI): deny-default Seatbelt on macOS, Bubblewrap + Landlock + seccomp on Linux, and AppContainer + Job Object (`--active-process-limit 1`) on Windows |
| Over-claims capabilities (tools, approvals, resume)              | New, built: host ceiling clamp; `admitTurn` computed by the host; host-run Verify tools                                                                                                                         |
| Fabricates tool calls or injects instructions in output          | Existing: model output is untrusted; the harness offers, approves, and runs tools under thread authority; taint rules apply                                                                                     |
| Puts attacker text in Settings or diagnostics                    | New, built: closed reasons only; stderr bounded and kept out of clients                                                                                                                                         |
| Swaps code under a trusted name (update, mirror, typosquat)      | New, built: digest-bound trust and records; held updates and rollbacks that move an instance only on trust and clear its verification; publisher key pin                                                        |
| Points the key at an internal service or attacker host           | Existing endpoint rule, built for the brokered call: HTTPS or loopback HTTP, origin-checked before the key is read; no redirect                                                                                 |
| Exhausts the host (floods, hangs, crash loops)                   | Existing supervisor bounds; new, built: per-message cap, host-owned deadlines, bounded brokered calls, per-instance crash limit and journaled hold                                                              |
| An agent, mention, routine, or hub device installs or trusts one | Existing and new, built: lifecycle, add-provider, and Verify tools only from the host's own person, at a window or a device they paired; references stay inert; held until trusted                              |
| Impersonates a bundled provider                                  | New, built: one reserved family; package-name identity with an outside label; no bundled logo, account profile, or sign-in dialect                                                                              |
| An image driver names its own price, or bills past it            | New, built: prices only from the trusted, digest-bound declaration; reserved before dispatch, never settled above it; unpriced models refused under a spend limit                                               |
| An image driver points the host at an address to fetch           | New, built: fetched only when the provider's relayed answer named it, over HTTPS or the configured origin, without the key, then sniffed by the host                                                            |

Residual risk: the configured endpoint receives what the person sends it, as
for any endpoint; a trusted driver can mistranslate (send a different model id,
drop content) within that origin; and a person can trust a harmful package.
These are the same trust a person extends to an endpoint address and are made
explicit in review copy.

## Already settled by existing specifications

- Installation never implies trust, activation, enablement, or authority;
  structured references cannot install, trust, enable, or elevate ([architecture
  principles](../architecture.md#overview-and-principles)).
- New providers reach the host only through the published seams, and a seam is
  extended in its own change rather than bypassed
  ([architecture principles](../architecture.md#overview-and-principles)).
- The activation ladder and its block reasons, executable quarantine, and
  supervised processes ([Architecture: extensions and skills](../architecture.md#extensions-and-skills)).
- Honest capability, closed probe reasons, and verified-models tool reach for
  harness endpoints ([Architecture: providers](../architecture.md#providers)).
- Credentials live in the host credential broker and are referenced only by
  opaque id; the endpoint origin rule and host-authenticated calls
  ([Architecture: security and authority](../architecture.md#security-and-authority)).
- Marketplace network only on user action; no telemetry; local-first.

## Maintainer decisions

The maintainer accepted these on 2026-10-26. Each states the rule; the
alternatives considered and the reason for the choice follow it.

1. **Driver shapes admitted.** Harness endpoints only. Rejected for now: outside
   ACP profiles over the host's ACP stack, and managed processes. Both launch
   agent CLIs with filesystem and shell reach and need their own confinement
   design.
   Revised (maintainer approval, 2026-11-22): media generation drivers are
   admitted too, on the same terms; image and video generation are built
   ([Outside media generation drivers](#outside-media-generation-drivers)).
   Like a harness endpoint, a media driver launches nothing and holds no
   authority: it translates one service's wire protocol, and the host makes
   every call, holds the key, and owns the price and spend.
2. **Egress.** Only the configured base URL origin, for the first release.
   Deferred: fixed hosts the manifest declares, shown in review; considered only
   with a concrete driver that needs them.
3. **Signing.** Marketplace sources carry a publisher Ed25519 signature with the
   key pinned at first trust; local folders are digest-pinned only and labelled
   as developer input. Rejected: digest pinning alone for marketplace sources.
   Deferred: an Octant-signed allow-list, which needs an Octant review
   operation and signing key; and npm provenance attestations, which need a
   transparency-log client.
4. **Sources.** Local folders first, then npm packages once signing lands
   (both built; the npm rules are under [npm source](#npm-source)).
   Deferred: a curated driver catalog.
5. **Platforms.** macOS only. Linux follows a Linux extension-process
   confinement design; until then Linux reports `host-prohibited`.
   Revised (maintainer decision, 2026-11-16; built; see
   [Provider reach Octant no longer narrows](approvals.md#approval-policies)):
   an outside driver is admitted on Linux under the same installation,
   trust and enablement steps as on macOS. Until a Linux extension-process
   confinement exists its process runs without one, and its Settings row says
   so; under the host's Strict it stays `host-prohibited` on Linux.
6. **Driver runtime.** One `.mjs` ES module entry on the runtime that runs the
   server, with no executables: Bun in development, and in the packaged app
   the separately identified, same-version bundled Electron worker executable,
   run as Node with `ELECTRON_RUN_AS_NODE=1` and the server's own `process.execPath`.
   The packaged host, managed device tools and scoped terminal Browser
   command use it too. This preserves the existing
   standalone executable and confinement contract. The worker must never be
   admitted as a trusted desktop peer; see the
   [fixed-entry boundary](nightly-app.md#fixed-packaged-entry). Rejected: any executable the package
   ships; shipping Bun in the packaged app, which would be a second runtime to
   sign, notarize, and update for drivers alone.
   _Rationale (maintainer decision, 2026-10-27; earlier this decision allowed
   only the server's Bun, so a packaged build started no driver)._ Measured in
   a Linux container per idle driver process, Electron 43.7.11 run as Node
   against Bun 1.4.4: app size added 0 MB against about 89 MB for an unpacked
   Apple Silicon Bun; startup 77 ms against 14 ms; private memory about 15 MB
   against about 4 MB (Electron's roughly 81 MB of file-backed pages are shared
   with the server's own Electron process); a 300k JSON round-trip loop
   527 ms against 267 ms. A driver relays a few thousand deltas per turn, so
   the slower runtime is negligible beside the model's network time.
7. **Modes.** Chat, Work, and Code with verified-model tools, like bundled
   harness endpoints. The driver cannot reach anything the configured endpoint
   does not already receive. Rejected: Chat only at first.
8. **Author kit publication.** The protocol schemas and out-of-process
   conformance kit stay in this repository until slice 7. Publishing them to
   npm then needs an npm organization and account, and stays a maintainer
   action.

## Delivery slices

Each slice is one reviewable PR that updates this file's delivery state and the
threat model rows it makes real. "Linux container" means an agent can implement
and verify it without macOS, accounts, or hardware.

| #   | Slice                                  | Acceptance                                                                                                                                                                                                                                           | Verification                                                                                                  | Linux container                                                              |
| --- | -------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------- |
| 1   | Outside family identity                | `outside-harness-endpoint` kind, instance arm with driver reference, `outside-endpoint` host runtime, matrix column; nothing admits it yet, so an instance of it reports a structured block and no models                                            | Contract tests; `providerFeatureMatrix.test.ts`; replay of an existing journal; typecheck consumers           | Yes                                                                          |
| 2   | Outside driver manifest and quarantine | Public outside entry schema; local-folder inspection accepts it and refuses capabilities, contributions, executables, install scripts, bundled-kind claims; install leaves it quarantined; remote and structured-reference lifecycle actions refused | Schema tests; inspector tests; route permission negatives                                                     | Yes                                                                          |
| 3   | Wire protocol and host proxy           | Protocol schemas; proxy implementing `HarnessEndpointDriver` over an in-memory channel; brokered `http/request` with per-instance lease and origin check; ceiling clamp; closed reasons                                                              | `runHarnessEndpointConformance` against the proxy with a misbehaving fixture; credential and origin negatives | Yes                                                                          |
| 4   | Confined driver process                | Supervisor launch with the driver profile and minimal environment; one process per instance; Linux runs it unconfined and labelled (revised 2026-11-16)                                                                                              | Escape tests on macOS: network, files outside the package, exec, environment; crash-limit test                | Code and Linux refusal yes; acceptance runs in the `macos-15` CI job         |
| 5   | Admission end to end                   | Trust, enable, add provider, connection check, host-run Verify tools, digest-bound records, disable and uninstall behaviour; Settings catalog group                                                                                                  | Server integration test with the fixture driver; rendered Settings QA; live loopback smoke on macOS           | Server and rendered QA yes; live smoke needs macOS with a local model server |
| 6   | Provenance                             | Publisher signature verification, key pin at first trust, quarantined updates that clear verification, rollback                                                                                                                                      | Signature and update tests; journal replay                                                                    | Yes (decision 3)                                                             |
| 7   | Author kit and example driver          | Out-of-process conformance kit and serve helper; the example loopback driver passes it                                                                                                                                                               | Kit tests; example driver in CI                                                                               | Yes; npm publication is a maintainer action (decision 8)                     |
| 8   | npm source                             | Ingestion of signed `provider-driver` packages from npm with exact `name@version` and digest                                                                                                                                                         | Ingestion tests; pinned-fetch integration test                                                                | Yes, once slice 6 has landed signing (decision 4)                            |

Slice 1 depends only on this design. Slices 2 and 3 can proceed in parallel
after it; 4 needs 3; 5 needs 2 to 4; 6 to 8 follow 5. Slice 1 lands after, or
rebases onto, the change that makes bundled driver-kind registration
data-driven, since both touch driver registration.

## Verification

Each slice's verification is listed above. Evidence that the design holds
overall: the escape tests in slice 4 and the misbehaving-fixture conformance
run in slice 3 are the security acceptance; the macOS loopback smoke in slice 5
is the product acceptance. The security architecture threat model carries the
rogue provider driver abuse case
([AC6](../security/security-architecture-threat-model.md#ac6--rogue-outside-provider-driver)).

[macos-escape-2026-10-27]: https://github.com/Ogard-Labs/octant/actions/runs/40537495871/job/122306586053
[macos-escape-2026-10-28]: https://github.com/Ogard-Labs/octant/actions/runs/40614298800/job/122573502611

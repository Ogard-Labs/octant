# Release engineering

[Architecture](../architecture.md#current-release-boundary) states the system boundary.

## Feed signing, publication, and fleet updates

- **Update feed signing keys are per ring.** The desktop updater verifies a
  feed's Ed25519 signature against the compiled-in keys of the ring the signed
  release names, before any other field is believed. Stable trusts only the
  stable key (`OCTANT_UPDATE_PUBLIC_KEY`); preview and candidate trust the
  preview key (`OCTANT_UPDATE_PREVIEW_PUBLIC_KEY`) and the stable key. The
  nightly and preview release workflows build unreviewed code without an approval gate, so
  anything merged there can read the key it signs with; a shared key would let
  that code sign a `ring: "stable"` feed and make the stable approval
  meaningless. The stable key may sign previews because its holder can already
  sign stable, and it is how installs that predate the preview key reach a
  build that knows it. Those installs read `<ring>/<platform>-<arch>.json`;
  key-aware builds before the release named its app read
  `<ring>/<platform>-<arch>.preview-key.json`, and current builds read the
  app-named files above. Installs built before `product` existed decode a feed
  strictly and call a document carrying it malformed, so no product-bearing
  document is written at a name they read. Each candidate run also writes an
  old-shape document (no `product`, signed over the old encoding) at
  `candidate/<platform>-<arch>.preview-key.json`, moving those Octant installs
  to a build that reads the new name. The old preview names are left as last
  published (the last Octant preview build), because the installs reading them
  are Octant and the ring now carries Nightly: they are offered nothing and
  move on by choosing Octant's Preview channel (`candidate`). The bare
  `candidate/<platform>-<arch>.json` holds an old-shape bridge feed that the
  approval-gated `release-preview-bridge.yml` signs once with the stable key,
  pointing at a published candidate build that ships the preview key; it
  refuses preview tags. Nothing overwrites it, so an install offline for any
  length of time still finds a release it can verify. The release wizard mints a ring's key
  only when the app ships none for it: replacing a deployed key strands every
  install that trusts it, and rotation would need a staged overlap. The private
  halves are environment secrets:
  `OCTANT_UPDATE_FEED_PRIVATE_KEY` only in `stable`,
  `OCTANT_UPDATE_FEED_PREVIEW_PRIVATE_KEY` only in `preview`.
  `scripts/sign-update-feed.ts` reads the secret for the ring it signs and
  refuses a key whose public half the app does not trust for that ring, so an
  unset preview public key fails the release job instead of publishing a feed
  no install can verify. The signed ring must still equal the ring the app
  follows. The feed's publish credential is not part of this trust: a writer
  that can replace a feed file can withhold a ring's updates, never install
  something no trusted key signed.
- **The feed is published to GitHub releases.** Each ring has one fixed
  mailbox release, `feed-preview`, `feed-candidate` or `feed-stable`, a
  prerelease that holds only that ring's feed JSON files. The release workflows
  upload with the job's own token (`contents: write`) through
  `scripts/publish-update-feed.sh`; no server credential exists. The app keeps
  its compiled base `https://octant.sh/updates` and requests
  `<ring>/<file>`; octant.sh redirects that path to
  `https://github.com/Ogard-Labs/octant/releases/download/feed-<ring>/<file>`.
  The updater follows that cross-host redirect itself, at most five hops, and
  every hop remains HTTPS without URL credentials. The configured feed origin
  and a signed artifact origin retain their explicit authority, including a
  private self-hosted origin; a redirect that widens to another origin resolves
  and connects only to globally reachable addresses, pinned at socket lookup so
  DNS cannot rebind after validation. Feed bodies stop at 64 KiB and 30 seconds;
  artifact bodies stream only to their configured size limit and stop at 15
  minutes. Redirect and oversized bodies are canceled. The signature and
  artifact hash checks never depend on the host that served the bytes. The
  mailbox tags do not start with `v`, so no rule scoped to version tags reaches
  them. Whoever can write release assets in the repository can withhold a
  ring's updates, and nothing more, for the reason above.
- **The feed lists each headless build.** Beside the desktop documents, each
  Octant ring's mailbox holds `<ring>/<target>.octant-headless.json` for
  darwin-arm64, linux-x64, linux-arm64 and win32-x64. It includes the version, target, ring, the
  build's URL on its release and its SHA-256, signed with that ring's feed
  key over their canonical encoding. Its fields differ from a desktop
  release's (`target` where those name `platform` and `arch`), so neither
  kind's signature verifies as the other, and no desktop install reads the
  name. The release workflow's signing job writes it with
  `scripts/sign-update-feed.ts --headless` once the build is attached, using
  the key that job already holds. Nightly uses the preview ring.
  It is how a host downloads a build for a server it installs or updates
  over SSH ([Linked computers: adding a computer over
  SSH](hub-and-spokes.md#adding-a-computer-over-ssh)): only when no
  suitable build is in its data folder's `headless-builds` folder and the
  person has that sheet open, the host requests the listing for the server's
  target from the ring it follows, at the updater's feed base
  (`https://octant.sh/updates`, or `OCTANT_UPDATE_FEED_BASE_URL`; an unusable
  override turns downloads off), with the same transport, redirect rules and
  limits as the updater, then the build from its release on GitHub, the host
  octant.sh already redirects the feed to. The request names the ring and the
  target in its path and sends no version, account, cookie or identifier.
  Nothing in the listing is believed before its signature verifies; the
  build must then hash to its digest and pass its own release signature
  check before it is kept. The listing's signature, not the host, is the
  trust root, so this adds no host and no key beyond the updater's.
- **Fleet updates across connected computers** (maintainer decision,
  2026-11-28). From one confirmation in Settings › General › Updates (**Update all
  computers…**), a person sees every connected computer's Octant and provider
  CLI versions — desktop apps and headless servers alike — or a concrete skip
  reason. A failed Octant update check on a connected computer leaves its
  update status unknown. Show that the check failed even when a provider
  CLI can still update. Reserve “offline” for a lost connection or an
  unreachable computer. Other skip reasons include connecting, incompatible,
  already updating, no permission, unproved
  (**Pair this computer to update it.**), a release ring that publishes no
  headless build, or an older host without the update route. Being headless
  alone never prevents an update. Preserve the
  [compatibility recovery guidance](host-lifecycle.md#authoritative-host-update-management-and-automatic-policy)
  in the fleet row, including which side needs updating and the local command
  when the host needs it. One drain choice (**Wait up to N minutes for
  running work** or **Stop now**)
  governs remote Octant updates in the run. Execution runs in strict order:
  outdated provider CLIs first via each host's existing `update-provider-cli`
  command (never arbitrary shell commands; the desktop paired-computer channel
  allows `POST /api/providers/commands` with a 150-second timeout for
  person-paired hosts, and a channel timeout re-reads observed provider state
  rather than re-posting), then remote Octant updates (over-SSH headless
  servers through `/api/shield/servers/member-install`, plus standalone
  headless hosts and remote desktop apps through `/api/host-control/update`),
  then this local desktop app last (with **Later** deferring only this local
  app). One host's failure never stops another, and a failed or waiting remote
  update holds automatic local relaunch so the person can review and retry.
  - **Browser serving host.** In an authenticated browser window, General ›
    Updates shows the running version, policy, history and available actions
    for the computer serving the page. Opening Settings reads its status
    without checking a release feed. The fleet check lists that computer once
    with its providers and uses the host's update channel and authority.
    Pinned and externally managed installations show why they are skipped.
    A plan with no steps reports all computers current only when their checks
    confirm it. Before starting, recheck the serving host’s prepared request
    against the reviewed version and channel. A missing or changed offer needs
    a fresh review, including on retry.
    In a directly paired browser, Computer settings › Updates loads that host’s
    controls on demand only for a writable session acting as the host’s person.
    Restricted and read-only sessions get no update controls.
  - **One update per verified computer.** Combine SSH and paired entries
    only by a proven host identity. A changed private route keeps the
    same computer. Reusing an address grants no update rights. Keep an
    older SSH installation without a proven ID separate. Preserve normal
    signature checks, per-action consent and independent update settings.
  - **Host-owned update route and authority.** `POST /api/host-control/update`
    (`prepare`, `start`, `status`) is gated by `host.service.update` beside
    `host.service.restart`: only a local window or a device the host's own
    person paired at Full may call it; lower access levels, unproved
    devices, agent grants, routines, and peer computers
    are refused. Forwarding on the private listener and the desktop
    paired-computer channel admits `POST /api/host-control/update` for
    person-paired devices only. The request body carries intent only (request
    id, expected current version, drain choice and optional channel or exact
    version). The host resolves the signed build itself and accepts no URL, file
    path or command arguments. A fleet request without a channel or version
    follows that computer's saved channel and skips pins before fetching.
    On retry, prepare a new request on the paired computer without specifying
    a channel or target version. Start it only if the running version, offered
    version and reviewed channel still match. The host rechecks its policy
    before installing the prepared archive.
    One update runs per host, idempotent by request id. Every requested update and terminal or waiting step is
    journaled as `host-update.requested@1` and `host-update.step@1` with actor,
    versions, ring, drain choice, step, and a closed failure reason (never URLs
    or raw command output). Rollback holds the same exclusive reservation
    and follows the same request ID rules.
  - **Standalone headless execution, offline restore, and result file.** A
    standalone headless host downloads and verifies its own signed release
    through `HeadlessBuilds` (Ed25519 signature over the signed listing and
    artifact manifest plus SHA-256 digest; unsigned builds, downgrades, and
    `--self-built` are never accepted), drains via `HostDrain`, and spawns its
    installed `octant server upgrade` **outside its own service** (`systemd-run
    --user` on Linux; a private one-shot LaunchAgent loaded with `launchctl
    bootstrap` on macOS) so stopping the service never kills the upgrader. A
    crash or failure before the swap lifts the drain and keeps the old version
    running. After the swap, failed health polls stop the unhealthy candidate;
    when the store was migrated, the CLI verifies and atomically restores the
    pre-upgrade SQLite backup offline under exclusive maintenance ownership
    before switching `current` back and restarting the previous build. The
    snapshot must stand alone. A WAL-mode header is valid without sidecars,
    but an empty file or a nonempty WAL or rollback journal beside the backup
    makes the restore unsafe. Copying just the main file could lose events.
    If restore fails, Octant stays stopped and reports recovery-required.
    The CLI tells the operator to preserve the data directory, avoid any
    rejected backup and recover offline with a verified backup for this host
    and the previous version before restarting.
    Before touching the installation, the runner claims the private update
    context by atomic rename. A host restarting without a matching result
    can win that same rename instead. It records the interrupted launch once
    and the late runner must stop. A claimed, missing or legacy context
    leaves the reservation in place. Elapsed time cannot prove the runner exited.
    The runner writes an atomic result file (`host-update-result.json`) in the
    host's state directory. The host records the request ID alongside failure
    counts and quarantine in the existing scheduler state before committing
    the terminal `host-update.step@1` outcome. It retains the result through
    both writes so a restart can finish either operation exactly once.
    A late result cannot clear another request's marker. Status reads and
    retries by ID recover the recorded outcome from the journal. Receiving
    that result again leaves history and failure counts unchanged. If only
    the request was recorded and no marker remains, report the missing
    result and refuse to launch the same ID again. The host data map
    discloses when the host contacts the signed release feed. Manual and pinned
    hosts make no automatic checks. Other modes require an explicit opt-in
    under the [host update policy](host-lifecycle.md#authoritative-host-update-management-and-automatic-policy).
  - **Remote desktop app updates.** On a desktop host, `/api/host-control/update`
    records the intent-only request and hands it to desktop main over the
    loopback-only `/api/desktop/host-update` bridge (authenticated with the
    desktop bridge secret, never forwarded remotely). Desktop main runs the
    existing signed `appUpdateService` and preserves
    `resolveUpdateInstallReadiness` so running turns or agents hold relaunch
    until work completes. If a post-update host's protocol range no longer
    covers the requesting app, the row reports the incompatibility clearly.

## Stable artifacts and signed feeds

The release is signed with a Developer ID, notarized, and updates itself.
Those three are one deliverable: an updater on an unsigned app is an
unauthenticated code-delivery channel, and on macOS Squirrel.Mac refuses a
replacement that does not satisfy the running app's designated requirement. A
ring publishes a signed feed or publishes none. A local package built without
signing credentials a maintainer holds is unsigned. The headless build is
attached to a release of any ring only when signed with that ring's key, and the
ring's feed lists it
([Headless release builds](#headless-release-builds-and-shell-installer)).

The Octant app also ships as a disk image for first install,
`Octant-<version>-darwin-arm64.dmg`: the app, an Applications link, and a
prebuilt Finder layout (picture background, fixed icon positions, volume
`Octant`), made with `hdiutil` and files in `scripts/dmg/`, with no Finder
automation at build time. The disk image is signed, notarized and stapled on
the same condition as the app, and unsigned when the app is. The zip stays the
only artifact the update feed lists; the disk image is a download, never an
update source. Octant Nightly builds no disk image.

Browser [passkeys](browser-profiles.md#passkeys) need a provisioning profile
only a maintainer holds, given to packaging as the optional
`OCTANT_PASSKEY_PROVISIONING_PROFILE` (a file path) beside the signing
credentials. Without it a build is signed exactly as before. Packaging reads
the profile once, before staging, with `security cms -D` and `plutil`, and
hands that result to signing, so the manifest and the signature cannot
differ; signing embeds the file only while it still has the SHA-256 recorded
when it was read. For Stable alone, and only when the profile is an unexpired
Developer ID profile for macOS (`ExpirationDate`, `Platform` naming `OSX`,
`ProvisionsAllDevices`) issued to Stable's App ID and team that authorizes
`<TEAM_ID>.app.octant.desktop.webauthn`, it embeds the profile at `Contents/embedded.provisionprofile` before signing
and gives the app bundle's own signature, and no nested payload's, the
application and team identifiers and that Keychain group. When the profile
also grants Apple's browser passkey entitlement
(`com.apple.developer.web-browser.public-key-credential`), the app bundle
alone carries that too. The runtime manifest then names the group
(`octantPasskeyKeychainGroup`) and, with the entitlement, says
`octantSystemPasskeys: true`; a profile that authorizes neither leaves both
out and prints that passkeys are off. The system passkey sheet's module (`electron-webauthn`, MIT) ships with its
Apple Silicon native addon (`objc-js`, MIT) unpacked from the archive and
signed as a nested payload with the shared entitlements. Its macOS package is
patched (`patches/electron-webauthn-macos-1.4.0.patch`) to drop a line that
printed each new credential to standard output and to forward
`allowedCredentials` on hardware security-key assertion requests. Direct FIDO2
USB HID passkeys on macOS use `Contents/Resources/native/octant-fido-helper`
(built from `apps/desktop/native/fido-helper/OctantFidoHelper.swift` against
`IOKit`, signed with the hardened runtime and none of Octant's entitlements).

GitHub's latest release carries the public download link,
`https://github.com/Ogard-Labs/octant/releases/latest/download/Octant-darwin-arm64.dmg`.
Only stable may hold it once the first stable release exists; until then the
newest Preview holds it (maintainer decision, 2026-11-22). Only a last release
job, `scripts/publish-latest-download.sh`, moves the link: release creation
stays off latest. It runs only after every build row has published, refuses
a disk image that is empty or not fully uploaded, attaches that image a second
time under the fixed name `Octant-darwin-arm64.dmg`, checks the copy, and then
marks the release latest. A new copy is uploaded under a temporary name and
checked before it replaces an earlier one, so a failed replacement leaves the
old copy serving. A Preview builds as a GitHub prerelease and stops
being one only when this job promotes it, because `releases/latest` skips
prereleases. A promoted Preview stays a non-prerelease after stable takes the
link, so the job orders releases by tag, never by the prerelease flag. The
Preview and stable promotion jobs share one concurrency group; when three
overlap, GitHub cancels the one still waiting, and rerunning that job is
safe. A candidate
after the first stable release, or a release older than the one holding the
link, is left as it is, so rerunning an old run's job cannot move the link
backward. Re-promoting the release that holds the link changes nothing.
Nightly builds and the `feed-*` mailbox releases stay prereleases, so the
link never resolves to them. Whether an unauthenticated download of that URL
works is verified only after a real release, not by the workflow's tests.

## Nightly retention

Only a successful scheduled Nightly publication from `main` can expire a
release. The last job of [Release (nightly)](../../.github/workflows/release-nightly.yml)
runs inside the same `release-preview` concurrency group as publication and
rollback. It uses the scheduled commit and the job token, with no signing
environment. Skipped builds, dispatches, reruns and partial or stale
publications cannot clean up. No separate schedule publishes or removes builds.

The job verifies the signed documents in **every** `feed-*` mailbox, including
legacy, bridge and headless files, against the ring's trusted keys, the exact
repository download URLs and the uploaded assets' SHA-256 digests. The
Nightly feeds of all four desktop platforms (macOS, Linux x64 and ARM64, and
Windows), and every headless listing in that ring's mailbox, must offer this
run's release. Missing, staged,
unreadable or inconsistent feed data stops cleanup. Every feed target stays.

Only a published, mutable Nightly prerelease with exactly one of the expected
sets of files can qualify: the four desktop archives alone, or with the
headless, `.deb` and Windows headless files
([Headless release builds](#headless-release-builds-and-shell-installer)).
Its version, tag commit, publisher, asset uploaders and
timestamps must agree with a successful scheduled run on `main` **and** that
version's successful retention job. This positive evidence excludes earlier
Nightlies, legacy Octant previews, manual rollbacks, candidates, stable
releases, public downloads and builds changed after publication. Only the
latest 100 Nightly runs supply evidence. Missing or expired evidence keeps
the release.

Keep the live build, the three most recent earlier verified publications for
[rollback](nightly-app.md#nightlys-own-updates), and tags referenced in
release notes, including rollback sources. A release must be at least 30 full
days old **and** a verified successor must have completed at least 30 days
ago. This gives outstanding offers time to expire even after a publishing gap.
Pin any longer-lived external download by naming its tag in release notes
before sharing it. External links cannot be enumerated from GitHub.

`bun scripts/retain-nightlies.ts` with authenticated `gh` reports the plan
without writing. A live build without the opt-in job stays protected. A
pending Nightly or rollback skips deletion, even if it queues after the
first inventory. Only the scheduled job passes `--apply`. It checks again
for a pending rollback, repeats the inventory and decision, and rereads the
selected release by ID before removing at most the oldest eligible release
and its assets. Tags and feeds are never modified. GitHub has no atomic
cross-release check and delete, so keep manual release and feed edits out
of this window. The separate stable and bridge publishers can only offer
stable or candidate builds.

## Updates

**Updates** (`apps/desktop/src/appUpdateService.ts`, `appUpdateFeed.ts`,
`packages/domain` `appUpdatePolicy`):

- Trust comes from the feed signature, never the host. Octant verifies an
  Ed25519 signature over the canonical encoding of the feed's `release`
  object (the wrapper's `schemaVersion` is validated, not signed) against a
  public key compiled into the app, then requires the offered release to be strictly newer and to name
  this app (`product`: `octant` or `octant-nightly`), platform, architecture,
  and the ring the app asked for. A release for the other app is refused as
  `wrong-app` ("This update is for Octant Nightly, not Octant."), on Linux
  too, where nothing after the feed checks which app an image is. Every
  signer emits `product` and every reader requires it; a feed without it is
  malformed. The artifact's
  SHA-256 is inside the signature and the downloaded bytes are hashed before
  anything installs.
- On macOS the platform updater is then handed the verified bytes through a
  loopback feed Octant serves for the install, never the public feed, and
  checks the code signature as an independent second gate. A Linux AppImage
  is not code-signed, so the feed signature and artifact hash are its whole
  trust root: Octant replaces only the image it was launched from (`APPIMAGE`)
  atomically, and refuses a package or archive launch before any request. The
  relaunched image is told which process it replaces
  (`OCTANT_REPLACED_PROCESS_ID`, removed from its environment as it starts) and
  waits, for at most a minute, until that process has exited (on Linux, exited but
  not yet reaped counts) before it asks for
  the single-instance lock, so it never starts a host while the old one is
  still stopping; the old instance keeps its lock until it exits. A packaged
  Windows copy updates only through the signed installer, after feed signature,
  SHA-256, disk re-hash and Authenticode publisher verification succeed and the
  desktop stops its own desktop-owned host before hand-off
  ([Windows installer and signing](windows-platform.md#windows-installer-and-signing));
  unpacked Windows builds leave that hand-off absent. A platform or build with
  no wired signed channel (`supportsSignedDesktopUpdateChannel`) refuses with
  "untrusted-signature".
- Unverifiable is refused, never downgraded: an unparseable feed, unknown key,
  version that is not strictly newer, wrong app, platform or ring, unreachable
  service, or mismatched artifact yields no install, no override, and a
  refusal naming the check. The exact two-field empty document
  (`"status": "empty"`, schema version 1) means no release in this channel,
  not that the build is current.
- Rings are `stable` (tags), `preview` (scheduled `main` builds), and
  `candidate` (on-demand builds of a chosen ref, so a test install exercises
  the real update path) at `<base>/stable/<platform>-<arch>.json`,
  `<base>/candidate/<platform>-<arch>.octant.json` and
  `<base>/preview/<platform>-<arch>.octant-nightly.json`. Settings labels
  the rings Stable, Preview (`candidate`), and Nightly (`preview`); the ids
  stay, since feed paths and version tags that installed builds follow carry
  them. A build's default ring is read from
  its version; the signed ring field is what separates the streams. The base
  is overridable but must be HTTPS. Stable and candidate ship as Octant, one
  binary whose ring is the person's in-app channel choice (Stable or Preview);
  preview ships as a second app, Octant Nightly, with its own bundle id, link
  scheme, command-line name, and icon (maintainer decision, 2026-11-05). Nightly
  never runs a host on Octant's folder, so that journal keeps one writer and no
  nightly migrates data Octant must still open. On macOS and Linux it runs its
  own host on its own data by default, so it needs no Octant installed; set to
  Octant's data, it shares that data through Octant's running host
  (maintainer decision, 2026-11-27). Its command-line tool, `octant-nightly`,
  follows the same rule: it attaches to Nightly's own host or Octant's, and
  never starts or migrates one
  ([the `octant-nightly` command](nightly-app.md#the-octant-nightly-command);
  [Octant Nightly](nightly-app.md)). The channel split and the
  Nightly-channel install row (packaged macOS Octant, person-started,
  feed signature, artifact hash and a Nightly-specific code requirement) are
  built; a signed install from a published Nightly build has not been
  exercised. Nightly's own host on its own data (macOS and Linux: its own
  folder, port, logs and Keychain service names or Secret Service `service`
  values, the default with Octant's data the Settings opt-in, decided once at
  launch) is built; a signed Nightly running it has not been
  exercised. Identity and packaging foundations
  now stamp separate app flavors and restrict each packaged updater to its
  identity's rings. A separate authenticated native window bootstrap can load
  Nightly's own renderer with a short server-enforced lease. It never loads
  the host-owning module, owns a host or migrates shared data; it can ask a
  validated installed Stable to start without a window. Incompatible
  builds refuse; macOS additionally requires the signed application identity.
  Linux and Windows use the explicitly stated local-user kernel trust floor
  ([Linux](nightly-app.md#linux-client-trust),
  [Windows](nightly-app.md#windows-client-trust)), which does not attest
  application code. Bounded embedded frames and human input use the
  existing native Browser owner; complete Browser parity, other native brokers
  remain unfinished. Current-client retention precedes the existing terminal
  shutdown path; full signed lifecycle acceptance remains separate.
  Packaged macOS Nightly additionally seals its JavaScript entry in ASAR and
  disables alternate Node/loader entry paths. Its existing scoped terminal MCP
  command runs through a fixed bundled role. Stable uses a separately identified
  Node worker for host/tool execution and its fixed physical scoped terminal CLI;
  checkout confinement does not acquire GUI-service permissions. This is a prerequisite for peer admission, not
  evidence that a signed Nightly peer or embedded Browser bridge is usable;
  the owning [fixed-entry rules](nightly-app.md#fixed-packaged-entry)
  preserve authenticated registration and the functional publication gate.
- Rollback is a roll-forward. The updater accepts only a strictly newer
  version, so a bad Nightly is replaced by dispatching `Release (nightly)`
  from `main` with `rollback_ref`: it rebuilds a published `v*-preview.*` tag
  whose commit is on `main` as Nightly under a new version from the workflow's
  own date and run number. Any other ref is refused before checkout, because
  the build runs the source's own code beside the Apple credentials. The feed
  key lives only in a separate `feed` job that runs the workflow's own commit
  against the uploaded archive. Each published Octant release
  (stable and candidate) also carries `octant-host-features.json`: the native
  client protocol and the brokered features its host offers a Nightly window
  (`NIGHTLY_HOST_FEATURES`), for the Nightly preflight's compatibility check
  ([Octant Nightly](nightly-app.md#nightlys-own-updates)). It is
  unsigned and advisory; it must be signed or hash-pinned before it gates a
  release outside CI.
- Release notes for an offered update ride inside the signed release (at
  most 4,096 characters) and fail with it; notes for the running build are a
  bundled file read from disk (with optional bundled announcements, one to five, and their pictures read the same way), so What's New never adds a request.
- The person controls application: an update is staged and applied on a
  relaunch they start, and install waits while agents are active (a thread
  parked on an approval or question is still an active agent) or while the
  desktop cannot confirm what the host is running. A provider that is not
  signed in, not installed, or disabled never holds an install back: quitting
  asks on the same terms, because both read the one `workInFlight` reading of
  the host rather than its `attentionRequired` flag, which also marks the menu
  bar for provider readiness. This conservative reading currently counts open
  provider sessions, including idle sessions kept for another turn, so the quit
  warning describes sessions rather than claiming that each is running work.
  A Stable desktop running only as a client owns no host to drain. Check
  unsaved files before restarting it. Never probe or stop a paired computer
  when updating the client. When disabling Local environment, keep a local
  copy of the app's ring and automatic check preference. Restore and save
  those choices locally while running as a client. A missing or unreadable
  preference never enables automatic checks. The ordinary desktop with a
  host continues to use its journaled settings.

  Automatic checks are a setting that defaults to off — a store
  that never recorded the choice decodes to off, and the host starts with
  them off until the persisted choice arrives — then checks daily once the
  person turns the switch on. First run asks once whether to check for
  updates (maintainer request, 2026-11-12): the readiness view of setup in
  the desktop app carries the question, off until answered, and writes the
  same setting. A check is a
  plain GET carrying only version, platform, and architecture (the ring is in
  the path); it is not a telemetry channel.

An older ban on any updater for an unsigned build
predates the Linux AppImage feed; the rule above, where
the signed feed is the trust root for an image that has no platform signing,
is current.

## Headless release builds and shell installer

Headless archives (`linux-x64`, `linux-arm64`, `darwin-arm64`, `win32-x64`) are published and
signed for all three rings: Stable (`stable`), Preview (`candidate`), and
Nightly (`preview`).

- `release-build.yml` invokes `release-headless.yml` for every flavor (including
  Nightly and `source_commit` / `rollback_ref` overrides). Build jobs check out
  `source_commit || github.sha` with `persist-credentials: false`, while signing
  runs from the workflow checkout. On a Nightly rollback, both jobs check the
  selected source's headless target list for the Windows x64 entry. A source
  that predates Windows support skips only that target and leaves its feed
  unchanged.
- Each release tag `v<version>` receives the headless tarball, a signed
  per-version listing `octant-<version>-<target>.octant-headless.json` (served
  at `/updates/versions/<version>/<target>.octant-headless.json` so `feed-<ring>`
  mailboxes remain JSON-only), `octant-<version>-install.sh` (+ `.sha256`) on
  `linux-x64`, `octant-<version>-install.ps1` (+ `.sha256`) on `win32-x64`, and
  direct `.deb` packages (`octant-headless_<version>_<arch>.deb` + `.sha256`,
  built from verified signed Linux tarballs by `scripts/package-headless-deb.ts`
  with `~`-normalized prerelease versions and `owner: "package-manager"`; no
  hosted `apt` repository is created initially). The `sign` job always checks
  out `github.sha` (never `source_commit`). Release assets are uploaded via
  `scripts/publish-release-asset.sh` (upload to temporary name, verify state,
  size, and digest, remove prior asset, rename) rather than destructive
  `--clobber`. After `sign` succeeds on both Linux targets, the `container` job
  (without access to signing keys) builds and pushes the multi-arch image
  `ghcr.io/ogard-labs/octant-headless` (`linux/amd64`, `linux/arm64`) strictly
  from the verified signed tarballs via `scripts/build-headless-container.sh`.
- `scripts/retain-nightlies.ts` checks that all required headless `feed-preview`
  listings (and optional `win32-x64` when present) agree on `current`, and
  recognizes legacy desktop-only tags as well as combined desktop + headless,
  `.deb`, and Windows headless Nightly asset sets.
- `scripts/install-headless.sh` (also hosted at `https://octant.sh/install.sh`)
  is a self-contained POSIX `sh` installer with pinned Ed25519 public keys and
  no signature-bypass or key-override flags. It requires HTTPS (TLS 1.2+, max 5
  redirects, no embedded URL credentials), rejects external owners before
  downloading, verifies the Ed25519 listing signature via `openssl` (probing
  standard Homebrew OpenSSL 3 paths on macOS when LibreSSL lacks `-rawin`),
  verifies the archive SHA-256 and `tar` member paths before extraction,
  delegates to `server install --origin installer-script` or
  `current/bin/octant server upgrade`, and atomically links
  `~/.local/bin/octant` while refusing to overwrite unrelated files.
- `scripts/install-headless.ps1` (also hosted at `https://octant.sh/install.ps1`)
  provides the matching verified Windows 11 x64 bootstrapper: refuses elevated
  Administrator prompts, enforces TLS 1.2+, embeds the same pinned Ed25519
  public keys with a pure RFC 8032 C# verifier compatible with Windows
  PowerShell 5.1+, checks SHA-256 and `tar.exe` member paths before extracting,
  and installs via `octant.cmd server install --origin installer-script`.
- A path-filtered workflow (`.github/workflows/headless-lifecycle-smoke.yml`)
  runs `scripts/rehearse-headless-lifecycle.ts` on native `ubuntu-24.04` (x64)
  and `ubuntu-24.04-arm` (ARM64) runners and uploads a sanitized JSON matrix.
  It checks the runner and installer target against the matrix. The real shell
  installer fetches two signed fixture releases over loopback HTTPS. The first
  must remain usable after a rejected signature, a digest mismatch, feed and
  archive outages, and simulated low disk space. Each refusal must match its
  expected code and request sequence. A successful retry must switch the
  launcher, preserve the data sentinel and leave the first CLI runnable.
  The workflow runs on manual dispatch and on ready PRs changing the installer,
  rehearsal, upgrade and backup code, packaging, signing or release workflow.
- Run `bun scripts/rehearse-headless-lifecycle.ts --offline-recovery` for just
  the simulated recovery cases, without a listener. The full matrix includes
  these cases too. Each uses signed fixtures, the CLI upgrade coordinator and
  an isolated SQLite store. A simulated service fails health with and without
  applying the latest migration. The previous build must reopen the original
  schema, pass integrity checks and replay the same events with the same host
  identity. After a migration this requires the verified pre-upgrade backup.
  Corrupting that backup must leave the migrated store intact and Octant
  stopped for recovery. Only fixed descriptions and verdicts enter the matrix.
  Native service health, reboot and live pairing still need separate evidence.
- The paired update smoke test runs the server in disposable profiles. A
  phone with Read only or Approve and steer access must be refused over
  pinned loopback TLS before an update can fetch a listing or start a runner.
  Phone and browser clients reconnect to two hosts with the same request ID
  over in-process transports. Each host must report its own result exactly
  once, including after restarting with only journal history. The test
  supplies the runner files. Physical devices and native upgrades need
  separate evidence.

### Signed Linux service evidence

Run the following only on separately approved disposable machines, once for
`linux-x64` and once for `linux-arm64`. The fixture rehearsal reports
`nativePackageEvidence: "unavailable"` even when its runner matches the target.
A missing architecture stays unverified.

For a **one-shot archive check** on a separate clean Linux test account, use
`bun run smoke:headless-install --tarball "$ARCHIVE" --linux-target "$TARGET"`
from the trusted checkout. The smoke checks the release signature and file
inventory before inspecting the ELF files or running the archive. It installs
into an empty prefix, starts and stops the service and removes the test unit.
It refuses `--self-built` with this option and cannot establish reboot evidence.

For the **public installer and boot check**, use a clean headless Ubuntu 24.04
machine with a dedicated non-root account, linger already enabled, user systemd,
GNU readelf, glibc 2.35 or newer, curl and OpenSSL 3. Require an approved way to
run a command as that account **without opening a login session**, including
after boot. Stop if any prerequisite or permission is missing. Keep the test
account free of credentials, other installs, developer runtimes and checkouts.

1. On a trusted build machine matching the Linux target, prepare the standalone
   verifier with `bun build --compile scripts/verify-headless-linux.ts --outfile out/verify-headless-linux`.
   Use the approved transfer path for this executable and a trusted copy of
   `scripts/install-headless.sh` in `/opt/octant-check/`. Record their checksums
   independently. Use the same verifier across all observations.
2. In a fresh shell as the test account, set `TARGET` to the planned target,
   `VERSION` to the exact authorized release without the leading `v`, and
   `CHANNEL` to `stable`, `preview` or `nightly`. The following requires approval
   for the public downloads, disposable installation, service enablement and
   local test settings. It pins the release and records a sandbox setting to
   give the journal a real event. Keep command output and receipts private.

   ```sh
   set -eu
   umask 077
   export PATH=/usr/bin:/bin
   unset OCTANT_UPDATE_FEED_BASE_URL OCTANT_INSTALL_ROOT OCTANT_SERVER_PORT
   test "$(id -u)" -ne 0
   test "$(loginctl show-user "$(id -u)" -p Linger --value)" = yes
   test "$(systemctl --user show octant.service -p LoadState --value)" = not-found
   unit="$HOME/.config/systemd/user/octant.service"
   test ! -e "$unit" && test ! -L "$unit" || exit 1
   case "$TARGET:$(uname -m)" in linux-x64:x86_64|linux-arm64:aarch64) ;; *) exit 1 ;; esac
   run="$HOME/octant-evidence"
   mkdir -m 700 "$run"
   export OCTANT_DATA_DIR="$run/data"
   curl --proto '=https' --tlsv1.2 -fsS https://octant.sh/install.sh -o "$run/install.sh"
   cmp "$run/install.sh" /opt/octant-check/install-headless.sh
   install_release() {
     sh "$run/install.sh" --channel "$CHANNEL" --version "$VERSION" \
       --data-dir "$OCTANT_DATA_DIR" --bin-dir "$run/bin" --json
   }
   install_release > "$run/install.json"
   "$run/bin/octant" update --pin "$VERSION"
   "$run/bin/octant" server enable
   "$run/bin/octant" server start
   "$run/bin/octant" settings sandbox on
   /opt/octant-check/verify-headless-linux installed "$TARGET" "$VERSION" "$run"
   install_release > "$run/repeat.json"
   ```

3. Log out completely. Use the approved non-login channel with the same
   account, home, target and version. Run the first command below and save
   the result independently. Only after it passes, have the authorized
   operator perform and record a cold power cycle. Run the second command
   after systemd settles, **before any sign-in**. Never manually start the
   service to obtain a pass.

   ```sh
   /opt/octant-check/verify-headless-linux before-boot "$TARGET" "$VERSION" "$HOME/octant-evidence"
   # Separate invocation after the approved cold boot
   /opt/octant-check/verify-headless-linux after-boot "$TARGET" "$VERSION" "$HOME/octant-evidence"
   ```

Each phase verifies the signed installed tree, kernel and ELF architectures,
glibc loader and dependencies, active enabled service with zero systemd
restarts, supervisor and child executables, authenticated owner, diagnostics,
loopback health and an authenticated `octant listener status` read. The verifier
never enables the listener. It checks SQLite integrity and hashes every prior
journal row in sequence, allowing appends. The machine, account, host and
listener identity must persist. The service invocation and host instance must
survive repeat install and logout, then change along with the kernel boot ID.
Both boot observations require zero login sessions.

OpenTUI can ship both glibc and musl libraries for the same architecture.
Both undergo ELF inspection when present. The glibc library is required and
its dependencies must resolve. The optional musl library stays unloaded.

Retain the three observation files (`installed.json`, `before-boot.json`,
`after-boot.json`) and compare them with the separately saved results.
They contain digests instead of raw IDs and event contents. Treat them as
unsigned local observations. Only the final `verified` result counts
for that target. A changed boot ID alone cannot distinguish a cold start from
a warm restart. Keep the external power and login record with the evidence.
On failure or missing inputs, preserve the run for diagnosis. The verifier
refuses to overwrite evidence. After capture, use the approved disposal
procedure for the test machine. Provider turns, pairing, upgrades, recovery
and mixed-client checks require separate runs.

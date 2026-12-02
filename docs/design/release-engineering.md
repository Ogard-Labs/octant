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
  darwin-arm64, linux-x64 and linux-arm64: the version, target, ring, the
  build's URL on its release and its SHA-256, signed with that ring's feed
  key over their canonical encoding. Its fields differ from a desktop
  release's (`target` where those name `platform` and `arch`), so neither
  kind's signature verifies as the other, and no desktop install reads the
  name. The release workflow's signing job writes it with
  `scripts/sign-update-feed.ts --headless` once the build is attached, using
  the key that job already holds; Octant Nightly's preview ring lists none.
  It is how a host downloads a build for a server it installs or updates
  over SSH ([Hub and spokes: adding a computer over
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
  2026-11-28). From one confirmation in Settings › Updates (**Update all
  computers…**), a person sees every connected computer's Octant and provider
  CLI versions — desktop apps and headless servers alike — or a concrete skip
  reason. Headless is never a skip reason; valid reasons are offline,
  connecting, incompatible, already updating, no permission, hub-introduced
  (**Pair this computer to update it.**), a release ring that publishes no
  headless build, or an older host that refuses the unknown update route
  (**Update this computer once by hand, then it can update from here.**). One
  drain choice (**Wait up to N minutes for running work** or **Stop now**)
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
  - **Host-owned update route and authority.** `POST /api/host-control/update`
    (`prepare`, `start`, `status`) is gated by `host.service.update` beside
    `host.service.restart`: only a local window or a device the host's own
    person paired at Full may call it; lower access levels, hub-introduced
    devices, agent grants, routines, peers, and hubs acting on unowned hosts
    are refused. Forwarding on the private listener and the desktop
    paired-computer channel admits `POST /api/host-control/update` for
    person-paired devices only. The request body carries intent only (request
    id, expected current version, and drain choice — never a URL, file path,
    version choice, or command arguments); one update runs per host, idempotent
    by request id. Every requested update and terminal or waiting step is
    journaled as `host-update.requested@1` and `host-update.step@1` with actor,
    versions, ring, drain choice, step, and a closed failure reason (never URLs
    or raw command output).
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
    before switching `current` back and restarting the previous build. If
    restore fails, Octant stays stopped and reports recovery-required clearly.
    The runner writes an atomic result file (`host-update-result.json`) in the
    host's state directory; whichever version starts next journals the terminal
    `host-update.step@1` outcome and serves it on `status`. The host data map
    discloses that a headless host contacts the signed release feed only when
    explicitly asked to update, with no automatic checks.
  - **Remote desktop app updates.** On a desktop host, `/api/host-control/update`
    records the intent-only request and hands it to desktop main over the
    loopback-only `/api/desktop/host-update` bridge (authenticated with the
    desktop bridge secret, never forwarded remotely). Desktop main runs the
    existing signed `appUpdateService` and preserves
    `resolveUpdateInstallReadiness` so running turns or agents hold relaunch
    until work completes. If a post-update host's protocol range no longer
    covers the requesting app, the row reports the incompatibility clearly.

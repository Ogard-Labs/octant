# Linked computers

The file keeps its earlier name so existing links resolve. Octant once had groups
of computers led by a hub. Those are retired
([An earlier group ends](#an-earlier-group-of-computers-ends)), and everything
here describes one person's own computers, each independent.

## Direct computer links

A client can use any number of the same person's computers. A client pairing
lets the person operate a host. A separate, explicit decision lets one host
request work from another while the client is gone. There is no parent
computer, election, shared identity, required cloud service or automatic trust
between neighbors.

Start with a direct pairing on each computer. A paired browser opens the
chosen private HTTPS origin in a separate tab and the person pairs there.
The original page sends no code or key to it. A phone pairs with the chosen
computer too. A computer that only an earlier group introduced leaves a
window's and a phone's list. Pair it directly from the map or list to use it
again. A computer the person also paired directly stays.

- Review either direction, or both, from a directly paired window. A local
  window can review its own computer. Each remote host checks its own direct
  owner session at Full. Verify each endpoint by stable host identity, public
  key fingerprint, private HTTPS origin, pinned certificate and signed
  challenge before saving. A changed key requires revoking the old link,
  pairing again and explicitly approving the replacement. Check the revoked
  revision and prove the new endpoint before saving any permissions. No
  device key travels to the other host.
- The review shows served private addresses for the same listener. Limit
  one decision to the primary and seven alternatives to bound the outbound
  connections a single request can cause. Each address must separately answer
  a fresh signed challenge with that exact origin, host ID, key and pin.
  Skip unreachable addresses. A failed identity check stops approval.
  Only proven routes survive a restart. Review again to add a new address.
  Older reviews use just the primary address.
- Each sending computer prefers the local network by default. An owner at
  Full can order the already verified addresses for this direction, or
  return to automatic. All signed services on the link share this order
  and the last observed result for each path. Within each network class,
  automatic order favors the shortest observed connection time. Use the
  signed verification round trip initially and update it on each successful
  pinned handshake. Timings clear on restart and refresh on reapproval.
  A past success cannot guarantee current availability. Try another
  verified private path only if the TCP connection fails. For 30 seconds after a
  failed dial, try the other approved routes first so consecutive messages
  and transfer parts avoid repeated delays. If they fail too, the original
  path remains available immediately. A successful connection clears that
  delay. Replacing the grant or restarting forgets it. No background probes
  are needed. Check the grant before each dial and again after TLS.
  A changed certificate, lost permission
  or lost reply stops the request. Never resend an action on another path.
- A local owner may add SSH to a saved link from its **Routes** controls.
  Offer it only for a single matching registered installation with the same
  identity, key, certificate pin and verified private listener. The owner
  confirms use of the server sign-in on this computer. The reviewed choice
  binds the server record, login, sign-in method, listener and identity.
  Recheck those before opening the stream and again after TLS. Only the
  installed private address and port are eligible. No shell, local listener
  or externally supplied target is involved. Use the server's existing SSH
  key checks and sign-in. Prove the same signed hello over pinned TLS before
  recording the choice. SSH comes after the private addresses in automatic
  order. It may also be ordered manually or removed while offline. Changing
  the registration makes that path unavailable until explicitly approved
  again. Save the choice with the route order. A revocation clears both.
- Each receiving host admits **View only**, **Work with approval** or
  **Full access** for all Projects or a selection. The initial review offers
  View only in one direction. The requester and destination both cap work.
  The host runs the worker under its own provider. Even a worker started at
  Full cannot use other links to discover, read, wait on or act on a third
  computer. Moving threads requires a separate choice at both ends. A link
  for moves alone allows neither browsing threads nor starting agents.
  The desktop destination picker can pair another personal computer using
  the same code and confirmation as Settings. Closing before approval drops
  only the staged pairing. Pairing grants no move access. In the inline
  review, **Link and move** asks both computers to save the directional
  permission, then opens the transfer preview for that same computer. Default
  new links to moves alone. Show the scope of any additional access. Preserve
  reverse grants and require Settings for restricted Project lists. Saving a
  link never transfers the thread. The general worker grant provides no
  memory, credential or forge sharing.
- **Send checkpoints** defaults off. Only a local window can choose a
  destination, one at a time. Require permission to send moves and incoming
  access for that computer to probe and report a continuation.
- **Keep checkpoints** defaults off. Only a local window can enable it,
  independently for each source. Require incoming moves, an outgoing link
  and no phone confirmation for moves from that source. Selecting a phone
  clears this grant and removes the source's stored checkpoints.
- [Memory sync](memory.md#person-memory) defaults off. A pair can allow it
  independently of thread access. The person must also enroll both computers
  in their own local Memory settings. Each uses its approved private routes.
- [Plan-limit sharing](provider-usage.md) defaults off in each direction.
  The reporting computer must offer it and the reader must request it.
  This works with thread reads and actions off.
- [Sign-in requests](#shared-sign-ins) need a separate approval for
  each direction. A computer may ask for a local sign-in without receiving
  permission to read threads, start work or use the account.
- [Routine reminders](#wake-service) work over an independent direct link.
  Both computers opt in to each direction. Only one computer at a time
  can remind a given routine owner. No thread or Project access is implied.
- [Phone notifications](#phone-notifications-between-computers) use a
  separate permission. Each owner can choose one sender. A link alone
  grants neither delivery nor access to registered phones.
- Each computer checks the version the person reviewed and records its own
  decision. Show partial success by computer and refresh both before retry.
  Check the current grant at request time and before returning private data.
  A pending approval covers only the outgoing link and caller access it
  showed. If either changes, ask again before sending the action.
  Ending access on this computer works while the other computer is offline.
  Expiry and revocation hold affected work. Neither restores an older
  introduction. Keep existing device pairings separate.
- Show last use for the current grant on each computer. An optional idle
  limit of 1, 7, 30 or 90 days runs from approval or the most recent
  successful authorized use. A fixed expiry always wins if earlier.
  Inspecting permissions, checking connectivity and refused requests do
  not extend a link. Successful reads, including live previews, and
  confirmed transfer activations count. A move preview does not.
  Record only the grant version and time in a separate journal stream.
  Save first use immediately and coalesce subsequent writes over 15 minutes.
  After a crash the restored time can be earlier, shortening the idle period.
- In a local desktop window, the person can preview up to 32 recent open
  folder and checkout threads on an authorized computer, including delegated work.
  Follow one thread to read its 12 most recent messages within the signed
  reply's text limit. Mark truncation. Refresh only while visible and clear
  the transcript when access fails. A preview grants no interaction, files,
  terminal or artifact access. Pair directly to work on that computer.
- The map and list use the same review.

## An earlier group of computers ends

Groups were retired in December 2026. A device that a group introduced was held
back by group rules, so removing those rules while the device stayed would have
given it more access. A computer therefore ends its side of a group by itself.

- **When.** At the first start of a version without groups, before any route is
  served and before any listener or public entrance opens.
- **What is withdrawn.** Every device, session, grant, relay link, push
  registration and wake order that exists only because of the group. Each device
  is revoked through the ordinary device revocation, so the journal says so and
  the access activity shows it as revoked by this computer.
- **What stays.** A device the person paired directly, a direct computer link and
  an introduction through [Octant Connect](octant-connect.md) keep exactly the
  access they have. A device both introduced by a group and paired directly keeps
  only the access of the direct pairing. The journal's admission reason decides
  which it is. A device that the journal cannot prove is withdrawn, including one
  that joined with a group's join code. This holds on every computer whose journal
  shows that it was ever in a group, also when the group's state file is missing or
  empty, and after the database is put back from a backup made before the group
  ended. A phone that was approved with a group's join code but never finished
  joining looks like any other approved phone in the journal. It cannot be told
  apart, so it stays. The person can remove it under paired devices.
- **Order and repeats.** Devices are withdrawn first and the group's state is
  removed last. A crash between any two steps starts the same work again, and a
  second start finds nothing to do. A computer that never had a group is left
  untouched, byte for byte.
- **Fail closed.** If a withdrawal cannot be completed, the devices it names are
  refused and the group's state is kept for the next start. They are refused
  everywhere a registration counts, not only at sign-in: no notification is sent
  to them, the relay does not let them through and a device list does not show
  them as paired. Public services stay closed until it succeeds. If the state file
  is there but cannot be read, a computer that was in a group counts as not
  finished. Octant leaves the file as it is, keeps new settings from that file in
  memory only and finishes at the next start that can read it. A computer that was
  never in a group is not affected by an unreadable file in this way, so its
  paired devices keep working.
- **Telling the person.** One notice on the existing device alert list says that
  the group ended and names the withdrawn devices, until the person dismisses it.
  Only the computer's own window shows it, because an older phone reads that list
  strictly.
- **Own settings that outlive the group.** The computer's direct push choice and
  its own webhook addresses are kept. The addresses answer nobody until the person
  opens the public entrance again as a computer of its own. The
  computer's own visitor links and its list of devices allowed through the relay
  are withdrawn, since the person allowed both for the group's entrance. They can
  be made again.
- **No way back to an earlier version.** Once a group has ended on a computer, the
  previous version of Octant refuses to start on its data, so going back cannot let
  the withdrawn devices in again.
- **Peers and older clients.** A computer that still believes it is in the group
  gets a plain refusal on every former group route. So does an older phone app.
  Retired command lines name the replacement and exit with an error. One is still
  answered: `octant hub leave` says that this computer is in no group and succeeds,
  because an older computer runs it over SSH before it removes Octant from this
  one. While a group has not finished ending here, it fails instead.
- **Setup offers across versions.** `octant setup` changes nothing on a computer
  whose Octant does not say that it takes direct offers. It says that Octant there
  must be updated first, so a new command never turns on offers for a group.
- **Phones and windows.** A phone or window forgets the computers it only reached
  through a group, and the key it used for them. A phone that joined a group and has
  changed its key since cannot tell the group's computer from one it paired with
  directly. It keeps that computer until the computer itself says that the phone was
  removed. A computer that was paired directly is never forgotten this way.
- **History.** Event types already written stay registered and replay as no-ops.
  Stored files, backups and settings from the time of groups still load. Words
  such as `hub-roster` in stored rows keep their meaning: nothing proves that this
  computer's person paired that device. The code calls it an **unproved device**.
  Such a device never acts as the person.

## Terms

| Term            | Meaning                                                                                                              |
| --------------- | -------------------------------------------------------------------------------------------------------------------- |
| Linked computer | Another of the person's computers that this one has approved directly, in either direction                           |
| Paired device   | A phone, browser or desktop window this computer's own person approved                                               |
| Unproved device | A device for which the journal does not prove such an approval. It never acts as the person                          |
| Visitor         | Someone outside who holds a read-only link to one thread                                                             |
| Front           | What carries internet traffic to a computer's public entrance: Tailscale Funnel, or the person's own tunnel or proxy |

## Settled by existing specifications

These hold for every section and are not reopened here:

- The server that owns a thread is its authority. Authority checks run on that
  host before any side effect, never in a client and never on another computer.
- The journal is per host. No host replays, rewrites, or becomes the
  projection source for another host's journal.
- Credentials stay in the credential broker of each host that holds them, are
  never readable by an agent, and never appear in the journal, a log, or
  diagnostics. Nothing copies one to another computer.
- Install never implies trust or enablement. Nothing another computer sends
  installs, trusts, enables, or elevates anything here.
- A checkout thread starts approval-gated; Plan is read-only; a folder thread never silently becomes
  a checkout thread; an agent settles a thread only under the checks a person's own Settle
  passes. A request that arrives from another
  computer changes none of these.
- The private listener binds only private LAN or Tailscale addresses.
  Listener, pairing, and device administration need the person on the host:
  the loopback administration channel, or, for pairing and device
  administration, a device already paired with that host (maintainer decision,
  2026-11-12). The listener's own controls stay on the loopback channel.

## Design

### A computer serves without a window

Octant is server and client. The server is the authority and runs on its own;
the desktop app is one client of it, as are the web app, the phone app, and
the CLI.

- **Runs without the desktop app.** A headless host runs `octant server run`. A
  Mac that also runs the desktop app uses the same server
  ([decision H13](#decisions)).
- **Background startup.** The server runs under the person's own account
  without an open window. Startup depends on the platform ([decision H13](#decisions)).
  - macOS uses the per-user LaunchAgent that `octant server enable` installs.
    After a restart the Mac is unavailable until that user signs in.
  - Linux uses a systemd user service with lingering for startup at boot.
  - Windows uses its automatic service for startup at boot.

  Only Linux needs an administrator for this: the person runs
  `sudo loginctl enable-linger <user>`, which `octant up` prints. A login that an
  earlier group setup left lingering stays so until the person runs
  `sudo loginctl disable-linger <user>`.
  - **Secrets at boot.** A platform's login-bound secret store (the macOS
    login keychain, a Linux desktop keyring, Windows Credential Manager) is
    not reliably open before someone logs in. So on every platform the host
    keeps what it needs to serve in files of its own: its identity key and its
    listener and web certificates. They lie in the Octant data folder, where only
    the person's account can read them (file mode on macOS and Linux, an access
    list on Windows). Keep that folder on an encrypted disk
    ([decision H18](#decisions)). Credentials held only in a login-bound store,
    such as a provider app's own sign-in, are unavailable until someone logs in.
    The Windows server/member identity prerequisite uses only the native-held
    closed profile data root and the fixed `remote/private-listener-host-id`
    and `remote/private-listener-host-key.pem` records. Each read/create
    revalidates the native known-folder path, profile/control UUID and physical
    profile/data identities, and exact current-user ownership plus private
    user-and-SYSTEM DACLs. Reparse points, hardlinks, nonregular files and
    malformed/oversized records refuse without replacement. The fallback host
    UUID is separate from the profile/control UUID; an existing journaled host
    identity and display name retain precedence. The signing contract remains
    P-256 with SHA-256 over SPKI for its fingerprint and SHA-256/P1363 payload
    signatures. Private bytes cross only the internal native-storage boundary,
    never a public signing API, response, error, journal, argument or environment.
    Key records are capped at 4 KiB; the UUID record is at most 37 UTF-8 bytes.
    Creation is exclusive and flushed before use; a competing creation refuses
    or reads the existing winner, never overwrites it. A partial/corrupt record
    is unavailable and needs explicit recovery; neither restart nor a read
    silently rotates identity. The remote directory and each admitted record
    stay held against rename/write until actual process exit. Reading existing
    push signing never provisions a key or fallback identity. Missing native
    storage refuses instead of using Windows mode bits as access control.
    The dependent listener TLS store admits only
    `remote/private-listener-tls-key.pem` and
    `remote/private-listener-tls-cert.pem` through the same native profile
    checks. The P-256 TLS key is distinct from the host signing key, capped
    at 4 KiB, exclusively created and held against writes or replacement.
    An existing corrupt, exposed or aliased key refuses without rotation.
    Certificates are capped at 16 KiB. First use creates the certificate
    exclusively, like the key: a concurrent first use adopts the winner's
    certificate rather than replacing one another ensure already returned.
    Only renewal replaces it. A private regular certificate may be
    renewed using a flushed, exclusively created private staging file and a
    native handle rename into the held remote directory; an unsafe certificate
    entry refuses. The reopened destination must retain the staging file's
    physical identity. Renewal and restart keep the key's SPKI pin; no private
    bytes enter arguments, environment, journal, logs or public status.
    Explicit listener key transitions refuse on this store: their staged key
    and in-place key replacement are ordinary owner-only files, which native
    storage does not admit.
    Missing native TLS storage refuses instead of falling back to ordinary
    Windows file operations. Certificate reads release their file handles so
    renewal can replace the public certificate; the key and directory guards
    remain held until process exit.
    The two mutable authority records, `hub/hub-state.json` and
    `hub/tailscale-certificate.json`, use closed native
    storage ports on this same physical profile. Their domain schemas, history
    retention and positive-missing defaults stay owned by their existing stores.
    Corrupt UTF-8, invalid JSON/schema, unsafe records and I/O failures refuse;
    a save never resets or overwrites such a record. Missing native storage on
    Windows refuses before ordinary-file access.
    Native transfers use opaque environment/profile/purpose-bound sessions with
    sequential offsets and at most 16 KiB per chunk. Safe-integer lengths and
    exact completion preserve existing state sizes without new product limits.
    Read sessions hold an immutable snapshot. Only the currently claimed native
    host owner in that same process, environment and profile may replace state;
    merely preparing an owner grants nothing. Open and commit revalidate the
    native owner PID/birth record, private DACLs and physical profile identity.
    A replacement is exclusively staged and flushed, then renamed into the
    fixed leaf with native POSIX replacement semantics and checked against the
    reopened file identity. Existing read snapshots cannot block a newly
    committed revocation; a new read sees the replacement. The private stage
    excludes competing writers and deletion, permits snapshot readers, and is
    fully flushed before publication with no later content writes. Read handles
    share the publisher's existing write access so its final rename/flush/close
    interval cannot make a complete visible snapshot temporarily unreadable.
    This sharing grants no file permissions. Snapshot readers do
    not erase old lawful bytes. Owner loss aborts writes, environment teardown
    closes its sessions, and incomplete or invalid transfers discard their stage.
    The physical hub directory stays held for the process lifetime. Store calls
    remain synchronous inside the single owner process; services retain their
    existing reload and cancellation-generation fences across asynchronous work.
    Foreground host storage trusts the unconfined local account as an owner,
    as its private control endpoint already does. Private owner-and-SYSTEM
    ancestors, native owner exclusion and per-open unsafe/reparse/hardlink
    refusal protect this boundary. A connection's actual main SQLite handle
    must match its native admission before application SQL. Ordinary SQLite
    keeps its WAL/SHM/rollback lifecycle and connection sharing; native main-file
    guards end after actual connection close so migration recovery may replace
    the store. Foreign read-only consumers, checkpoints, migration snapshots,
    restore and crash recovery must retain their behavior. The existing bounded
    backup labels resolve only to the native-owned main database's backup family;
    its restore stage is fixed to the current process. Native no-create inspection
    checks main, backup, stage and sidecar aliases before lifecycle operations,
    and backup verification uses the same actual-handle admission as the live
    connection. Existing VACUUM and atomic copy/rename recovery run under the
    held private profile and claimed owner, with inspection before mutation and
    native admission on reopening. These checks rely on the stated local-owner
    trust boundary, rather than excluding arbitrary same-account programs.
    Foreground composition also uses four closed native boot files: bridge and
    host-info projections in the data directory, service policy in config, and
    bounded service logs in logs. Existing schemas, limits, redaction and log
    cursors remain authoritative. Discovery may read without claiming the host;
    writes and removal require its actual current owner. The child receives the
    existing bridge-secret launch seed and publishes its projections after
    acquisition; the desktop never writes on its behalf. Cleanup checks the
    expected instance and bridge value before removing only those two leaves.
    UTF-8 failure or unsafe reads refuse instead of becoming empty/default state.
    Bun connections use immediate close that finalizes all outstanding prepared
    statements; a failed close retains its native guard. A deferred SQLite close
    is insufficient because an ordinary cached statement can retain the file
    past the application connection's lifetime.
    This boundary does not protect from other unconfined programs running as
    the same owner. Admitted remote clients, provider replies and plugins must
    have no store-path mutation route. Folder and checkout turns on Windows follow
    [Windows below Full access](windows-confinement.md#windows-below-full-access):
    outside Strict every level below Full access runs with the provider's own
    approvals, and Strict below Full access is refused.
    The Windows foreground entry resolves the fixed native artifacts from the
    actual portable resources layout, claims the selected native profile before
    server/persistence imports, and composes its journal, usage cache, private
    authority stores, closed credential namespaces, logs and discovery ports.
    It starts the ordinary server on loopback (`apps/server/src/windowsForeground.ts`);
    which folder and checkout turns it admits is the
    [Windows below Full access](windows-confinement.md#windows-below-full-access) rule,
    and executable extensions stay unavailable until they have native private admission.
    CLI-backed provider construction is unavailable before catalog or session
    work; only existing in-process API providers are composed. This also keeps
    catalog/version discovery from launching a third-party executable at boot.
    Linked secret-store state remains unavailable until it has native private
    admission. Ready requires real native journal migration; owned local control
    mediates verified backup and graceful drain. A stop callback waits for its
    exact authenticated native connection's written-response/closed receipt,
    so releasing the owner cannot discard a queued acknowledgement. The existing
    bounded transport retires a peer that never reads; an unwritten or unrelated
    connection cannot dispatch a stop. Shutdown reports unconfirmed
    projection cleanup and always attempts native owner release even if broker
    shutdown fails. Foreground admission needs actual entrypoint ready, authority
    refusal, verified-backup and joined-listener/process cleanup evidence for
    both profiles; desktop and Nightly bootstrap have their own additional gates.
    Hosted native QA keeps the pinned runtime versions. When GitHub release
    delivery fails, the same Bun version may come from its official npm Windows
    artifact, verified against a pinned SHA-512 before extracting its sole regular
    executable into the isolated runner's temporary directory. Version and platform
    are checked before use; this changes test setup only.
    Native storage mechanisms alone do not admit Windows desktop/server startup;
    the boot service remains separate composition and acceptance work.
  - **Windows.** The native track is active. Its private profile, owner/control,
    identity, credential and storage boundaries compose the foreground host
    described above. Desktop and Nightly consumers require their own actual
    bootstrap evidence. Boot-service installation
    remains separate from this foreground implementation. Folder and checkout threads on
    Windows follow [Windows below Full access](windows-confinement.md#windows-below-full-access),
    which owns their admission; storage or packaging evidence alone does not
    grant it.

- **Serves the web app.** The private listener, on its Tailscale or LAN
  address, serves the same web app the desktop window shows. A phone or
  laptop with no Octant installed opens `https://<computer>.<tailnet>.ts.net` in
  a browser, pairs with that computer, and from then on uses Octant in that
  browser.
- **A certificate the browser trusts.** A browser cannot check a pin, so the
  web app needs a certificate the browser already trusts. On a tailnet with
  HTTPS turned on, the computer can ask the local
  Tailscale daemon for its `*.ts.net` certificate and renew it before it expires, instead of the person
  pasting one ([decision H14](#decisions)). Tailscale obtains that
  certificate from a public certificate authority, so the machine's tailnet
  name appears in public certificate-transparency logs; Octant says so
  before it asks, in a confirmation its switch opens, and confirming is the
  acknowledgement (a checkbox under the switch was the one row of its kind
  among Settings' switches). The phone and desktop apps keep using the pinned self-made
  certificate and need none of this. The listener serves the self-made
  certificate by default, to every client that sends no server name, an
  address, or any other name, and serves the Tailscale certificate only to a
  client whose TLS server name (SNI) is exactly this machine's `*.ts.net` name,
  which it also accepts as the Host. The second certificate is checked as the
  first is (it parses, its key matches, it is current, and it covers that
  name) and is refused otherwise, leaving the listener on its own certificate.
  Turning it on or off, and each renewal, restarts the listener the way its
  administration does, because neither server swaps TLS in place; the
  self-made key, certificate, and pin do not change. One port and one listener, so pinned clients are unaffected and
  nothing new is exposed. Every Octant TLS server (`bunServe.ts`,
  `nodeServe.ts`, `relayedConnection.ts`, and the tailnet-bound public
  entrance) and every Octant TLS client (`pinnedHubTransport.ts`,
  `remoteListenerTlsNode.ts`, and `remoteServerProxyRelay.ts`) configures
  `OCTANT_TLS_KEY_EXCHANGE_GROUPS` (`X25519MLKEM768:X25519:P-256` from
  `@octant/contracts`) so hybrid ML-KEM-768 + X25519 key exchange is preferred
  with classical fallback (maintainer decision, 2026-12-12). Outbound TLS to
  third-party services and loopback HTTP behind Funnel or `cloudflared` stay
  unchanged.
  Settings, or `octant hub certificate`, turns the request on.
- **Administration needs window authority.** The listener and the first pairing
  code are administered over the loopback channel: Settings in a desktop window
  on that computer, or `octant listener` in a shell on it. A headless computer
  needs a shell once, over SSH.

### Working on another of your computers

A person starts and manages a session on whichever of their computers they
choose, from any window, phone or browser paired with it. The computer that runs a
thread is its authority: its journal, files and checkouts, provider sign-ins,
sandbox and approval rules, and the final say on risky actions. The window talks
to it directly, and no other computer carries the session.

- **Starting a session there.** The new-task composer's computer
  picker lists every computer this window paired directly. A thread is created on
  the chosen computer, under that computer's rules, in one of its Projects, with
  its providers, models, and defaults, and its live turn, Needs you, and
  approvals reach the window from there. Choosing or binding a folder
  there uses that computer's own folder check, for a device it admits
  as its person. Until the window can route a create, a create aimed at
  another computer is refused with a reason and never runs on this one, as
  [Hosts never trust each other](remote-client-authority.md#host-trust-and-platform-identity)
  requires. When
  the checkout start screen's picker names it and its session is ready, the pane
  shows that computer's own checkout start screen and threads, the paired
  browser's checkout surface over that computer's session, and an open thread is
  followed by short reads through the desktop's paired-computer channel. A
  thread started there takes the same create a local start screen sends (a
  dedicated worktree when that is the Project's default, else the current
  checkout) and the first model the Project's provider policy allows. The
  chosen computer stays chosen while its session reconnects, with sending
  held until it is ready; opening a draft from one of this computer's
  Projects (its row, New coordinator) chooses this computer.
  Choosing a folder there and making it a checkout Project is open to a device
  its own person paired (the private listener forwards `/api/folders/browse`
  and `/select` scoped to that device, refusing unproved devices and
  agent grants, and the checkout start form offers **Add Project from a folder…**
  and **Add several folders…** on that computer, each folder becoming that
  computer's own checkout Project); **Clone from GitHub…** there clones with that
  computer's `gh` accounts into its folders and lets its host run the batch
  and make the Projects (the desktop's paired-computer channel forwards the
  GitHub profile, catalogue and clone routes but no GitHub sign-in route; see
  [Workspace: GitHub repository onboarding](workspace.md)); image attachments
  there are not built yet.
  The [new checkout draft's computer menu](start-screen.md#new-thread) checks
  a directly paired computer's current Projects on demand. A confirmed link
  from this Project to that computer takes precedence unless known repository
  identities conflict. Without a link, both Projects must identify the same
  Git host, owner and repository, compared case-insensitively. A display name
  alone never selects a Project. Only active, available matches can be chosen.
  An unreadable list, insufficient access or an unavailable linked Project
  must not be mistaken for a missing repository. With no match, the person
  can review a clone on a computer that admits this window as its own person.
  The returned Project ID selects the new Project on that computer. Recheck
  availability before starting and never substitute a different Project.

  A [checkout move review](code-worktrees.md#moving-an-idle-code-conversation)
  can open the same setup with both endpoints fixed. The direct pairing
  must independently allow setup. A move grant alone confers no clone rights.
  A desktop window can also bootstrap an existing local checkout Project onto
  another paired computer where the window acts as that computer's own person
  ([decision H28](#decisions)): one modal inspects the local repository's
  `origin` remote (deriving normalized SSH and HTTPS URLs and refusing unsafe
  protocols such as `file://` or `ext::`) and copyable plain gitignored files
  (excluding whole ignored directories such as `node_modules/`, OS metadata
  junk such as `.DS_Store`, `._*`, `Thumbs.db`, and `desktop.ini`, symlinks,
  and `.git/**`, with 0 files selected by default and explicit warning badges
  on files matching secret-guard patterns), lets the person edit the target
  folder (defaulting to `~/<repo>`), clones non-interactively on the receiving
  computer directly over the pinned paired session (hooks
  and templates suppressed, `BatchMode=yes` and `StrictHostKeyChecking=yes` for
  SSH, refusing non-empty existing folders), binds the cloned folder as a checkout
  Project via a one-time binding receipt, and copies only the explicitly ticked
  ignored files afterwards with `sha256`, byte/count caps, symlink-free path
  checks, and `mode & 0o777` permissions (keeping the cloned Project and
  reporting exact failed paths on partial copy). Unproved devices and agent
  grants are refused on every route. A two-machine live smoke is owed as a
  maintainer check.
  The window also lists every directly paired computer's active checkout threads
  under "On your other computers" in the checkout sidebar, and what those
  computers hold for the person in the Inbox and under Needs you on Home,
  each read over that computer's session every 15 seconds while the window
  is visible. A row opens its thread in that computer's checkout start
  screen, where it is answered. A computer that stops answering keeps its
  last rows in the sidebar, marked not connected and not openable, and only
  its cached titles in the [Inbox](decision-inbox.md#finding-a-decision). The
  Computer filter decides which computers the sidebar lists.

- **Connections map** (maintainer decision, 2026-11-28).
  Settings › Computers & devices shows a visual connections map and a full
  keyboard-accessible list equivalent derived from this computer, this window's
  federation registry, and what Octant Connect says about the account's
  computers.
  - **Add computer** focuses the existing direct pairing field when this
    window supports pairing, and in the desktop app looks once for
    [computers on Tailscale](remote-client-authority.md#finding-computers-on-tailscale).
    It pairs nothing.
  - **Map** draws the way to each computer. This computer stands on one side
    and the others on the other, with one stop between them for each path some
    computer here has: **LAN**, **Tailscale**, **Octant Connect** and
    **Public entrance**. A path is one stop however many computers share it,
    and its lines share a lane. A line is **In use** (solid, in the success
    tone), **Standby** (thin) or **Offline** (dashed), and a key under the map
    says so in words. Only an open connection has a line in use. An address
    stands by only beside one, unless it failed when last dialled. Octant
    Connect stands by while the computer is online there and may be reached
    through it. Computers on the same path are listed together, and those not
    connected come last. At rest only the lines in use are drawn, each meeting
    the middle of its card, and a path none is on says **Standby** or
    **Offline** at its stop. Pointing at a computer or a stop, or reaching it
    with the keyboard, draws every line of it and dims the others, and a line
    under the map says so. All drawn at once, the standby and offline lines
    shared lanes and could not be followed (2026-12-28). A tap draws them too,
    until a second tap there or a press elsewhere, since under a finger they
    showed only while it was down. A tap on the name selects the computer as
    well, and the lines come and go with its tick; the card's own buttons leave
    them drawn (2026-12-28). A computer that is removed, or that the search
    leaves out, dims nothing (2026-12-28).
  - A computer's card names it and says the way it is reached now. Its details
    open on the card: every path with its state, why it is trusted, its
    address, **Review link** and **Disconnect**. A map too narrow for lines
    lists the cards alone. **List** says the path in use and those standing by
    in words, for each computer.
  - **Map** and **List** share a name and address search. Keep this computer
    visible as the starting point. Show how many matching remote computers
    are connected. Keep selection across filters and views so a person can
    find each endpoint separately, then review all selected pairs together.
    Map zoom changes only the display. Fit returns to the available width.
  - Show **Reconnect** in both views when the existing connection permits a
    retry. Retry only that computer, on request. A change of identity or a
    revoked, lost or expired device key calls for pairing again. Show why
    beside the affected computer.
  - Every direct edge separates transport path from trust reason. **LAN** and
    **Tailscale** are classified purely from the address this window uses, and
    a relay is named only when the connection itself says which one carried it.
    The trust reason is **Paired by you** or the person's Octant Connect account.
  - The map only draws this device's own connections.
  - Dragging or selecting multiple computers opens a review per pair. Two
    other directly paired hosts can each approve the selected direction
    through their own owner session. Nothing is granted by selecting computers.

- **Unproved devices.** A device that the host's journal does not prove its
  person paired is never the person there. It keeps the restricted
  [remote action catalogue](remote-client-authority.md#remote-client-authority-and-pairing),
  below the person's own controls: it cannot raise a thread to Full access, merge,
  forward a port, manage devices or change settings. This keeps the hard line that a
  remote client never exceeds what the person allowed, so it holds with Strict off.
- **A computer without Octant.** A server the person reaches only over SSH
  is a [server Project](server-projects.md).
  [Adding a computer over SSH](#adding-a-computer-over-ssh) turns it into an
  independent Octant computer.

### Adding a computer over SSH

A local window or directly paired device can install a signed headless
build on a registered SSH server. The owner approves installation,
user service startup, the private listener and identity verification.
No pairing ticket or local listener is required. The
result is an independent computer. Pair a client or authorize a direct
link separately.

A server registered with **A key Octant keeps** is reached for install,
update and removal with that key alone, through an agent socket that offers
only it and shares no connection made with the person's keys; with no key
held for it, nothing runs. That agent is named for the destination on the
`ssh` command line (`IdentityAgent`, with `IdentitiesOnly=no`), which wins over
the person's config, while `SSH_AUTH_SOCK` stays the person's, so a `ProxyJump`
hop still signs in to its jump host with their own agent. A configured
`IdentityFile` cannot be cleared from the command line (OpenSSH adds it to the
list), so it may still be tried, only after the kept key.

**Who may.** In Settings › Computers & devices › Your servers a registered server's row
offers **Make this an Octant computer**. The host decides on its own route
(`/api/shield/servers/member-install`): a window on this computer, or a device
its own person paired, journaled as that device. A device whose pairing the
journal does not prove, an agent grant and a routine are refused before anything
is read.

**One sheet, before anything runs.** Preparing reads the server over its own
SSH connection (the person's SSH config and agent, the registry's pinned host
keys when it has them) and changes nothing anywhere. The sheet states:

- the server, its login, and the system read with `uname -sm` (darwin-arm64,
  linux-x64 or linux-arm64; anything else, Windows included, is refused with
  a sentence);
- the exact Octant version and ring, and that its release signature and every
  file's digest were checked on this computer, with the code
  `octant server install` runs;
- the install location, `install` in the login's own state folder (the
  headless CLI's default), and that Octant never uses sudo;
- that it runs as a user service of that login (a systemd user service on
  Linux, or a launchd user agent on a Mac; boot-without-login Mac LaunchDaemons
  are retired, maintainer decision 2026-12-11);
- for Linux, unless the login already lingers, the one administrator command
  for starting at boot with no one logged in, `sudo loginctl enable-linger
  <login>`, for the person to copy and run themselves ([decision
  H13](#decisions)); until then the service runs while the login has a
  session;
- the private addresses the server reported, Tailscale first, to pick the one
  it listens on (port 8443, the listener's own certificate). A server with no
  Tailscale or private network address is refused with a sentence and a link
  to the private network guide;
- that identification allows this installation to be maintained over SSH.
  Device pairing is separate.

**Where the build comes from.** The newest `octant-<version>-<target>.tar.gz`
in the `headless-builds` folder of this computer's Octant data folder is
used, as the release publishes it; a final release outranks the candidate or
preview build of the same version that led to it. An archive that would
unpack to more than 2 GiB is refused before it is unpacked. A build the person placed there by hand is
kept: while one for the server's target is there (for an update, one newer
than the installed version), Octant asks no release for anything. Otherwise
preparing downloads the build for the server's target from the ring this
computer follows (Settings › General › Updates; the ring its own version names until
the person picks one), as its own updater does (maintainer decision,
2026-11-19), and the sheet shows **downloading**, **verifying** and
**ready**, then reads the plan again. This computer downloads it; the server
needs no internet access to the release host. The download lasts only while
a sheet reads it: a sheet closed while its server is read starts none, sheets
asking for the same build share one, and when the last of them closes the
listing or build request is cancelled and nothing is kept. A sheet reads its
download once a second; a download no sheet has read for 30 seconds (a
window that closed or lost its connection without saying it left) stops the
same way.

1. **Listing.** The ring's signed listing of the build,
   `<ring>/<target>.octant-headless.json` under the updater's feed base (see
   [Architecture: the feed is published to GitHub
   releases](../architecture.md#security-and-authority)), names the version,
   target, ring, the build's URL on its release and its SHA-256. It is read
   through the updater's own transport, and nothing in it is believed until
   its signature verifies against the release keys of the ring it names; that
   ring must be the one this computer follows and the target the server's.
   For an update, a listed version not newer than the installed one is
   refused.
2. **Digest.** The build is downloaded over HTTPS (the updater's redirect,
   size and time limits) and must hash to the listed digest.
3. **Signature.** The build then passes the same check as a placed build:
   every file against its manifest, and the manifest's own release signature
   against the keys of its ring; its version and ring must be the listed
   ones.
4. **Kept.** It is written to a hidden temporary file in `headless-builds`,
   checked there, and only then renamed to its release name. A build that
   fails any step is deleted, so nothing unverified is ever kept or found.

Nightly headless builds use the preview ring. When the ring cannot be reached,
lists no build for the target, or refuses one, the sheet keeps the sentence
it shows when no build is on this computer and says where to place a build
by hand. A build that is unsigned, signed by a key not trusted for its ring,
or whose files differ from its manifest is refused before a byte is sent; it
is checked again when the person confirms, and a build changed since the
sheet was read is refused.

**The steps.** The person's one confirmation journals the request, then runs
copy, verify, install, start, listen and identify. Each
step shows its outcome; a failed step names what to fix, and nothing runs
after it.

1. **Copy.** The build goes to a private work folder in the login's state
   folder on standard input, and the server prints its SHA-256, which must be
   the digest checked here.
2. **Verify.** The server unpacks it, and the manifest and signature it holds
   must be the very files checked here.
3. **Install.** The build's own `octant server install --artifact …
   --install-root …` installs it, checking its signature again first; Octant
   never passes `--self-built` here. The CLI refuses only a version whose
   folder already exists; a different version already current is not
   refused there, and it is switched to without the upgrade flow, so this is
   no guard against installing over another version. When this computer's own
   earlier attempt on this server (since it last started) installed this
   build and failed at a later step, and `current` holds this exact signed
   build (the same manifest and signature), the retry goes on past Install
   instead of being refused as already installed. Otherwise that refusal
   stands, so a first attempt never takes over a server that already runs
   this build. The separate [SSH session review](#ssh-only-devbox-sessions)
   also protects other versions and existing services from replacement.
4. **Start.** `octant server enable`, then `octant server start`, from the
   installed copy.
5. **Listen.** `octant listener enable --hostname <picked address> --port
   8443`.
6. **Identify.** Read the selected origin and the listener key pin from
   the installed CLI over the same SSH connection. Require one of each.
   Challenge that exact private listener over pinned TLS. Require a fresh
   signed hello for the nonce and origin, the expected build and an
   overlapping protocol. Record the stable host ID, signing key fingerprint
   and listener pin for this installation. If any check fails, offer retry
   and grant no authority.

**Journal.** The request (`shield-servers.member-install-requested@1`) and
each step's outcome (`shield-servers.member-install-step@1`, with a closed
failure reason) are journaled on the server's own id in the server registry,
with the person or their paired device as the actor. They name the build, the
target and the address, never a private key,
and no credential is copied to the server.

**Update.** A server this computer made an Octant computer (the journal holds
a verified install, and no removal since) offers **Update** and
**Remove Octant** in place of Make this an Octant computer, for the same
principals on the same route, decided before anything is read. The unified fleet update confirmation in Settings › General › Updates also includes these
servers through this same route and drain choice, with no new authority;
standalone headless hosts and remote desktop apps paired directly at Full update
through the host-owned `/api/host-control/update` route described in
[Architecture: Security and authority, Fleet updates across connected
computers](release-engineering.md#feed-signing-publication-and-fleet-updates). Preparing
reads the install over SSH (the version its `current` link names, that
version's manifest, and the login's state and data folders) and this
computer's build, and changes nothing on the server. When no build newer
than the installed one is on this computer it downloads one from the ring,
as the install does. It refuses an install whose identity cannot be verified,
a build that is not newer than the installed one, and an unsigned or
untrusted build, exactly as the install does. The sheet states
the two versions and the ring, that the signature and every file were checked
here, how running turns stop (the person picks **Wait up to N minutes for
running work**, ten unless they pick another bound from 1 to 60, or **Stop
now**), that the store is migrated when the new build's store version is
higher, and what makes Octant roll back. The one confirmation reads the
install again and refuses a plan whose starting version is no longer current
(another sheet finished an update since). At preparation and confirmation, recheck the
listener over SSH and verify the signed hello against the recorded identity,
version and pin. Never substitute the computer now at an old address.
An installation that an earlier group added carries no recorded identity, so it
cannot be updated from here. Remove Octant there and add it again.
It then journals the request and runs over the same
connection:

1. **Copy** and **Verify**, exactly as the install does.
2. **Drain.** As the person chose (maintainer decision, 2026-11-19). **Wait**
   runs `octant server drain --wait <minutes>` from the installed copy: the
   computer refuses every new turn and routine run at once, lets running turns
   finish, and answers `drained` once none runs or `timed-out` with how many
   still run when the wait passes
   ([Architecture: draining before an update](host-lifecycle.md#draining-before-an-update)).
   Then `octant server stop`; a turn still running is stopped then, and the
   step says how many were. **Stop now** runs only `octant server stop`.
   Either way the computer's owner process stops gracefully and the turns the stop cuts
   off continue by themselves once it starts again (restart continuation).
   When the drain or the stop fails nothing is swapped: Roll back lifts the
   drain and starts the computer on the version it runs, and the attempt's
   copied build is removed from it. Octant never stops a
   computer asked to wait without that wait first; one whose installed CLI
   cannot drain fails the step and is rolled back, and the person can update it
   with Stop now. A routine run waiting for provider capacity, a due thread
   wake-up, and a usage-limit continuation are held rather than refused while
   the computer drains, and are offered again once it lifts or the computer
   restarts. A held wake-up keeps its on-time standing while the host stays
   up, however long the drain; a restart judges it by its due time again. An update that migrates the store skips the `octant server stop`:
   `octant server upgrade` takes its verified backup through the running owner
   and then stops it gracefully itself.
3. **Swap.** The installed copy's `octant server upgrade --artifact …
   --install-root …`, so the user service it rewrites keeps naming the
   install's `current` link. It checks the signature again, stages the new
   version, takes a verified backup when the store migrates, swaps, starts it,
   and puts the previous version back itself when its health polls fail.
4. **Confirm.** This computer reads the server's signed hello
   (`/api/remote/hello` with a fresh nonce) over its connection pinned to that
   computer's listener, found by the address and port the install recorded, and
   believes it only when the recorded identity key signed it and the host ID matches. The update is confirmed when the hello names the installed
   version and its protocol range covers this computer.

**Roll back.** After a failed drain or stop, a failed swap that left the
previous version current, a swap at the same store version whose new service
did not start, or a confirmation that fails because the hello does
not come within two minutes (the health check), is not signed by the computer's
key, names another version, or has a protocol range that does not cover this
computer, the **Roll back** step points `current` at the previous version
again, lifts the drain with `octant server drain --lift` when the computer was
asked to wait and nothing was swapped, starts it, deletes the refused
version so the update can be tried again, and reads the computer's signed hello
again over the pinned connection — succeeding only once the restored
version answers, signs its hello with its own key, names the previous
version, and covers this computer's protocol; the sheet says why. A
swap that `octant server upgrade` left stopped for a store restore
(`recovery-required`) is not rolled back, and neither is a confirmed swap
whose store was migrated: Octant never starts the previous build against a
migrated store, and the sheet tells the person to restore the backup. There
is no separate CLI rollback command; this is the previous `current` link
restored and the service started.

**Remove Octant.** Preparing reads the same facts (the data and state
folders resolved as the CLI resolves them, honoring `OCTANT_DATA_DIR`, with
the data folder's canonical path), and refuses an install
whose CLI does not list `server disable --remove-service` (a build from
before it), asking the person to update that computer first. The sheet says plainly
what is deleted (the user service, the install folder, and the data folder
only if ticked) and what stays (the data folder, with the computer's threads,
settings and keys, unless ticked; the server stays registered here). The one
confirmation journals the request and runs:

1. **Verify computer identity.** Check the SSH listener and pinned
   signed hello again before touching the service. Leave other pairings
   and links alone. An installation that an earlier group added has no recorded
   identity and skips this step.
2. **Stop.** `octant server disable --remove-service`: stops the service,
   disables it, and deletes its unit or launch agent.
3. **Delete.** `octant server uninstall --install-root …`, and the install's
   work folders. Only when the person ticked it, `--remove-data --confirm
   <data folder>`, where the CLI deletes the data folder only when it is that
   exact canonical folder the sheet named. Service logs inside the data folder go with it;
   logs kept outside it (for example `~/.local/state/octant/logs` on Linux or
   `~/Library/Logs/Octant` on a Mac) stay, and the sheet says so.

**Journal.** An update journals `shield-servers.member-update-requested@2`
(both versions, ring, target, and the drain chosen: `{ kind: "stop-now" }` or
`{ kind: "wait", minutes }`; `@1`, written before waiting was offered, is read
back as stop now) and
`shield-servers.member-update-step@1` for each step including Roll back (step,
outcome, a closed failure reason); a removal journals
`shield-servers.member-removal-requested@1` (whether the data folder is
deleted) and `shield-servers.member-removal-step@1`. Both go on the server's
own id with the person or their paired device as the actor, and name no key,
code, path or server output. Startup reads them back only to know which
servers are Octant computers now and at which version. Editing a registered
server's alias or login ends its standing as an Octant computer here, since
the new login may hold another install, until it is made one again.

**Not built yet.**

- Starting a Mac at boot with no login; the sheet says so.
- Offering Wait only to a computer whose CLI can drain: an older one fails
  the Drain step and is rolled back.
- Rolling back after a confirmed swap that migrated the store, which needs a
  store restore on that computer; the sheet names the backup instead.
- Updating or removing Octant from a computer that did not install it, or
  whose install record is gone.

Rationale: the SSH login is the person on that machine, so the install needs
no new credential and copies none.

### Setup offers

A setup offer sends a configuration proposal to one directly linked computer.
Offers require an explicit offer grant on the sending
computer and a matching receive grant on the destination. The sender also
turns on Send setup offers in Settings or with `octant setup on`. Start with
`octant setup status` to see eligible targets, sent offers and incoming
proposals. Pick a computer in Settings for stable or preview, or use
`octant setup offer <computer-id>` with the supported offer shapes below.
Every offer names one computer.

The private signed setup route checks the immediate peer and current
permission. The receiver sees the sender's name, reviews the proposal
locally and uses Apply or Dismiss. The equivalent commands are
`octant setup apply <id>` (add `--project <id>` for a routine) and
`octant setup dismiss <id>`. An automatic action needs its own opt-in for
that sender on that link. A changed grant invalidates
its pending proposals. Even with Strict off, only the chosen computer under
the original grant may fetch an offered feed. Check the local release
signature and the receiving grant again before changing channel. Withdrawing
an offer with `octant setup withdraw <id>` stops its mirror. Turning the
switch off clears the outgoing offers and mirrors on this computer. Neither
action retracts data already delivered.

Offers are data with closed fields, never code paths. The supported kinds are:

- an update channel. The sender may mirror the signed update feed, verified with
  the release public keys of `@octant/host-runtime`. The desktop updater does not
  read the mirrored feed yet, and the candidate channel is followed only by a
  computer already on it;
- an agent profile without secrets, refused if it asks for Full access or a
  remembered permission;
- a model endpoint row without secrets (HTTPS only, no key field,
  user/password/query/fragment, or credential-shaped free text), created switched
  off until the person adds a key;
- a routine definition. Applying one binds it to an active folder Project here, uses
  the first approval-gated folder profile and the folder default model, and journals it
  paused from its first event. Checkout routines refuse `kind-unsupported`.

Proposals lapse after seven days and a computer holds at most 32. Automatic
applying ([decision H5](#decisions)) covers only update channels and secret-free
profiles. Endpoint rows and routines always ask. A plugin offer from an older
computer cannot install a package or skill. The journal records offers, proposals
and their outcome with reason words only, never offer text.

### Shared sign-ins

A computer signs in for itself. No sign-in, key or token is ever copied to another
computer. A subscription sign-in held by a provider's own app refreshes its tokens,
so a copy and its source would log each other out, and the provider's terms are
unchecked ([decision H6](#decisions)). Work on a linked computer uses what that
computer holds. One computer may ask another to sign in there:

Each end approves the direction separately.
A local window
chooses one linked computer and one supported subscription kind. The
private signed route authenticates the immediate sender and checks
the receiving grant. The local inbox names that computer. Acceptance
shows local instructions. The owner signs in there and chooses Check
sign-in. Only a result word returns to the requester. An approval
never gives another computer a provider session or a credential.
Recheck the exact grant after each local account check, and for a
deferred report at each end. Expiry, revocation or a replaced grant
prevents disclosure even with Strict off. Direct requests and reports
survive restart. Direct links share a
local admission limit of three requests per hour. The existing
ten-minute lifetime and eight-request inbox limit apply.

### Messaging between computers

Agents use the same `octant_threads` actions for folder and checkout threads on another
[directly linked computer](#direct-computer-links). A text thread stays out. A
reference keeps its original computer ID through upgrades. Pair the computer
directly and review each direction. Preserve existing assignment IDs and journal
readers.

**Transport.** The asking computer A signs each request for B's pinned
private listener. The signature covers the exact `/api/computers/threads`
path and body. An older computer missing the direct route must be updated.

**The grant.** A needs permission to request work. B decides the Projects
and whether A can view threads, work with approval or work at Full access.
Without a first direct decision, a saved
wait or assignment remains pending subject to its existing expiry, and no
network request leaves for it.

**The ceiling.** A
thread A's agent starts or acts on runs at most at the lower of the calling
turn's level, which A sends, and the grant's level for that Project. A launch
naming a higher level is refused, since nobody on B can be asked, and a target
thread already above the ceiling is refused. Neither shows a card. After B's
person lowers the grant, nothing A's agents started on B runs above it: each
such thread above the grant's new level for its Project is set to that level
at once, as the person's own change on the thread applies, and then any turn
running on it is stopped, because a turn keeps the level it started with. The
level changes first, so a send A queued runs at the new level when that turn
ends. A thread whose level cannot be changed (tried twice, the second time on
the thread as it then stands), and every thread whose Project the grant no
longer names, as when the grant is turned off, also has its queue paused, the
person's own Pause and theirs to lift, so nothing queued runs with no grant
behind it. B reads the grant again as each thread a launch starts is recorded:
a thread started above a grant lowered while the launch ran takes no first
message and is held the same way.

**The fence.** Below Full access, A's agents change only threads A's agents
started on B. B records each start as `hub-and-spokes.thread-action@1` on the
started thread's own aggregate, with `fenced`, before the thread's first
message, and reads the fence from that record; a start B cannot record sends
no message. Reads are not fenced. A thread started under a fence works for A
alone: on B its own `octant_threads` changes and messages only threads A's
agents started there, and only while B's grant still names their Project and
the target runs at or below the grant's level there now, and
launches and forks none, and it reaches no third computer, so
neither its `octant_threads` nor its helpers go to a computer other than A. A
Full access grant still prevents a worker using B to reach C. Rationale: a limited grant says which of B's
threads A may change; without the fence, A could steer every thread the
person runs there, directly or through a thread it started (hard line: a
remote client never exceeds what the person allowed).

**Acting.** `octant_threads` sends every action on a remote reference
`<thread id>@<project id>@<member id>` (`send`, `interrupt`, `organize`,
`update`, `configure`, `queue` and `pending-requests`) to B's
`POST /api/computers/threads/act`, and `launch` with `member` and that
computer's `projectId` starts top-level threads there. `transfer` and
`attach` name the caller's own files or thread and stay on one computer. The
body limit is 512 KiB, enough for a message of 120,000 characters in any
script. A's host checks its own caller first (mode, Plan, the profile, and
Strict: under Strict on the calling thread every write asks the person there
first, with the card the same write shows on one computer, and a `queue` or
`pending-requests` read counts against the turn's read cap), and B checks the
grant, the Project, the ceiling and the fence before any side effect, then runs the action through the same folder and checkout thread actions a
folder turn uses on a thread in another Project, as B's host scope. Strict on
the target thread, or on the Project a launch starts in, or any other ask, is
refused as not approved. Listing or reading a thread's queued messages or
pending questions (`queue` and `pending-requests` with `list` or `read`)
returns its text, so B admits it as a read, exactly as `/threads/read`: Read
threads at `status-and-text` for the Project, an open thread, and no managed
connector history (hard line: nothing leaves unless the person sent it or
chose where it goes). Such a read is not fenced and not held to the level. A Project
with a provider rule takes no action, as it answers no read: B cannot verify
which model A's thread runs, and what the action returns would leave for a
provider the Project's rule does not name (hard line: nothing leaves unless
the person sent it or chose where it goes).

When a linked computer starts a thread in Plan with a first message and no
output schema, the receiving host asks for a direct reply if the helper can
answer from the supplied text and general knowledge alone. That request sits
outside the agent's data frame. It tells the helper that the sending agent can
read the reply, and grants no permission to call tools or share private
information.

**What crosses back.** A message B delivers marks the receiving thread with
`thread.external-content-ingested@1` and arrives framed as data, under a host
sentence that names an agent's thread on A. B's answer, with each reference
rewritten so A can act on it next, is text another computer wrote: A marks the
calling thread the same way before returning it, and frames it. Every
refusal before the action runs (the grant, the Project, the ceiling, the
fence, an unknown thread) answers `unauthorized` in the same words, so no
refusal confirms a thread exists. An admitted action's answer, a refusal from
B's own thread actions included, is B's host's answer and reaches the model
only framed as data.

**A computer that does not answer.** A call to a computer that does not answer
returns `unreachable` at once, and nothing queues on either side. A computer
that does not know the route answers `"That computer does not answer this
yet."`. An action may take up to two minutes to answer, since a launch of
several worktree threads there takes far longer than a read, and its answer
may be up to 512 KiB, the route's own limit. When the request went and no
answer came in time, A says the action may have run there and to list that
computer's threads before trying again, never that it is unreachable, so an
agent does not start the same threads twice.

**Records.** B journals each action it was asked for as
`hub-and-spokes.thread-action@1`: the asking computer, the action, the Project and
thread, and done, refused or failed. A refusal goes on the asking computer's
own stream, never on the stream of the thread it names, which need not
exist. A journals each one its thread sent as
`thread.member-action-sent@1` on that thread: the computer, the action, and
done, refused, unreachable, unsupported or failed. Neither carries a message,
title or any other text. A grant change is
`remote.computer-link-changed@1` on that computer's own link stream. A
thread A's agent started reads "Started by an agent on ‹A›" in B's rows and
pane header.

**Workers on the person's linked computers.** A coordinator can use a
[linked worker](coordinator-threads.md#workers-on-linked-computers) through
these signed thread actions. The grant answer optionally includes
`workerProjects` with platform, coarse load and up to 256 eligible Project
ids, names and modes, flagging truncation. The destination requires both
Read threads with text and Start and steer threads above Plan. It lists
active folder and checkout Projects that admit a default launch, with no provider
rule or Strict approval required there. It rechecks eligibility and the
requested `workerMode` at launch. Older answers without this field remain
readable and offer no worker placement.

The sender's action journal can also hold a worker assignment id or a remote
`octant_agents` helper `runId`, a pending launch and later worker or helper
states. These records contain no free text. A state
check uses the signed thread state route. Replies go through the ordinary
transcript read and outside-content marking. Both `octant_agents` and
`octant_threads` also inspect a linked computer's provider profiles, models,
per-model `options`, and unavailable provider reasons through signed `POST
/api/computers/threads/capabilities` (`projectId?`, `search?`, `callerLevel?`),
which requires an active `readThreads` or `threadActions` grant from the
answering computer, computes targets at the effective grant ceiling, and
journals `hub-and-spokes.threads-read@1` (`action: "capabilities"`) with byte
and target counts only. This adds no delegated sessions,
checkout transfer or automatic dispatch to computers that come online later.

The [composer](thread-view.md#choosing-a-subagent-model-in-a-prompt) reads
outgoing computer names locally. Only choosing a computer queries its grant.
Offer the intersection of worker Projects, status-and-text reads and thread
actions. Choosing a Project requests its signed capabilities with
`forComposer: true`, the Project and the source ceiling. The responder checks
the Project and effective level, omits hidden models and returns compact
labels and reasoning choices. An older peer that rejects the added field
with HTTP 400 can be retried once without it at the same Project and ceiling.
Older replies may have fewer labels. Drop replies after a change of link or
source authority. No prompt, file lookup or typed search travels to a linked
computer for this picker.

Bound the picker response to 1 MiB and the list to 256 profiles with up to
512 models each, reducing the count for large replies. A local search may
ask its own host for missing matches. Indicate a partial list at a destination.
Discovery never starts a thread or transfers a checkout.

**Finding and reading threads across computers (amended 2026-12-08).**
`octant_threads list` takes an optional `member`, a directly linked computer id. On any
running turn with the wider view, A's host sends B a signed, pinned
request (`POST /api/computers/threads`), and B answers with its open folder and checkout threads in the Projects B's Read threads grant covers for A, dropping any Project that carries a
provider rule because B cannot verify the remote asking thread's model. Rows
use the shared active-work row builder (at most 32, newest first, no PR or
issue titles) and remote references `<thread id>@<project id>@<member id>`.
`list` without `member`, on any turn with the wider view, names each linked computer,
whether it answered just now, and `mayDo`: what B's grant lets A's agents do
on B, as B answers it (`POST /api/computers/threads/grant`): Read threads with
its Projects and depth, Start and steer threads with its Projects, level and
the Projects where it is Full access, and the agent profiles a helper there may
run. B answers from A's own grant only and names no thread and no other
computer's grant. A computer from before that route stays listed without `mayDo`,
so the agent can choose a Project, level and profile B will take before it
sends. With depth
`status-and-text`, A may also `read` a remote reference via
`POST /api/computers/threads/read` (A marks the calling thread with
`thread.external-content-ingested@1` and frames the body as data before
returning it, journaling `thread.sibling-observed@2` with `targetMemberId`).
B shares transcript text only when it can verify the absence of managed
connector history. The signature proves the identity of the other
host, and connector sharing is granted to a specific provider account
([Hard lines](../architecture.md#overview-and-principles)).
With either depth, A may `wait` via a bounded loop of
`POST /api/computers/threads/state` reads (which return `working`, `waiting`,
`idle`, or `done` plus the newest completed turn id and timestamp when
present). B rate-limits per computer, journals `hub-and-spokes.threads-read@1`
without transcript text or titles, and collapses missing grants, provider-ruled
Projects, connector history it cannot share, and unknown threads into one
uniform `unauthorized` refusal. An offline computer marks `list`
`unreachable: true` and returns `unavailable` for `read` (nothing cached).

**Cross-host thread finish waits (amended 2026-11-29).** A person on computer A
may arm a one-shot `thread-finished` follow-up or routine wait watching a
thread on a linked computer B (`targetMemberId`) using the same
`readThreads` grant and `POST /api/computers/threads/state` route — no new peer
grant is introduced and no peer route starts work. B decides only its thread's
state; A alone captures the baseline completed turn at arming, polls B on a
30-second schedule backing off to 15 minutes, compares against baseline, and
decides whether to start its own follow-up once under a deterministic occurrence
key. The follow-up turn opens with B's canonical thread
reference (`<thread id>@<project id>@<member id>`) and never copies B's title or
reply text (so A's waiting thread is never tainted). While B is offline, A stays
armed and retries on schedule; if the `readThreads` grant is removed or B
changes identity, or the thread is deleted, archived, or moved, A marks
the wait `unavailable` ("cannot be checked") and starts nothing. An older computer
refusing `/api/computers/threads/state` with 404/405 fails arming with `"That
computer does not answer this yet."`.

### Moving a personal conversation

On desktop, **Move to another computer…** in the active local thread's
header menu and **Move thread to another computer…** in the command palette
open one review card above the composer. Repeating the command keeps the
review open. Environment retains the manual controls and recovery actions.
Show the computer, applicable Project choices, permissions and model together
in the review. Let the person expand file details and select new files.
Changing the Project or file selection requires a fresh preview. **Not now**
closes the review and keeps the draft. A link already approved stays in place.

The picker includes computers with a direct send grant and distinguishes
paired computers available for link review. The private listener verifies
the signed, addressed request at
`POST /api/hub/peer/threads/move` (the path keeps its earlier name so versions
interoperate) and a separate receive grant. A visitor link, read permission
or agent grant cannot substitute for either grant. A peer without support
or permission receives no conversation.

The sender resolves the [thread ID](journal-and-replay.md#thread-snapshots)
once and checks the current binding before reviewing or sending. A missing
or ambiguous source, a Tools off restriction or a missing handler for the
binding stops the move. A saved receipt cannot change which resources move.

**Ask in the thread.** In the active local thread, a direct request such as
`Please continue on @"Office Mac"`,
`Can you move this thread and work to @Office-Mac and continue there?` or
`Hi need to reboot this mac, please move this thread to @"Office Mac" and continue`
opens the same review. A phone that can [move the thread](#moving-from-a-phone)
opens its move sheet. The composer handles these requests before sending,
steering, queuing or saving a message for later. Opening a review needs no
model on the source and never stops a turn. Keep the draft available while
the person reviews, corrects a name or waits for work to finish.

After `move this thread to @` or `continue on @`, offer computers from the
thread's move picker. Check the current grant again on submission. Match one
complete name ignoring case, quote names with spaces and distinguish duplicate
names in the picker, even if only one has a grant. An existing computer
mention with a Project must match that Project. A missing or ambiguous
destination needs the person's attention.
Never choose a near match. Other prompts, including ordinary
[helper mentions](thread-view.md#choosing-a-subagent-model-in-a-prompt),
keep their usual meaning.

Only an explicit request to continue preselects **Continue with one message**
for an eligible destination. Offer the editable text **Continue from where
you left off.** Keep the choice through Project selection for that computer.
Going back to the picker clears it. The person reviews the message, model and possible
charge, and may turn continuation off. If the direct connection is missing,
require it before **Move and continue** or let the person choose to pause.
An ineligible move still pauses. No part of the move request is a message to
the destination. The [agent's suggestion](thread-lifecycle.md#suggesting-a-move)
needs the same review.

On a received thread, label the original computer **Move back** only
when it is eligible in the reverse direction. Verify the active receipt for
this exact thread and apply the full preview, permission and ownership
checks again. Earlier source copies stay read-only.
The receiving computer can require a second confirmation on a selected
directly paired phone. Pick the device in that computer’s link review.
Device registrations identify keys, not hardware types. Select a phone
running the mobile app. A remote link edit cannot choose a different phone
or remove this condition. No phone is required by default.

**Ask phone** sends the title and selection metadata to the receiving
computer. No conversation bodies or files travel while confirmation is
outstanding. The selected phone shows the request above the list in Threads,
and an iPad on its overview. It names the two computers, thread, mode and
expiry. The phone asks for local authentication to approve.
Declining needs no unlock. For a batch, each thread has its own decision.

The approval expires after five minutes. It covers a single move ID, both
link versions, the reviewed thread revision and digest, destination Project
and provider. A new request for the thread replaces the earlier one.
Only the receiving host holds the decision, in memory until preparation.
Before accepting the content it checks that the approval is still current.
A denial, change of permission, device revocation or restart before durable
preparation requires a fresh review. Prepared moves recover under the normal
one-writer protocol. The owner still confirms the move and any next message
on the source, at its window or from a
[phone that acts there as its person](#moving-from-a-phone).
The receiving computer's approval alone starts no move and no turn.

A readiness check includes the combined conversation and file byte count. Every binding checks
available space for durable journal writes on both computers, including
staged text on the receiver. Failure to verify that space stops the move
before release to protect recovery, even with Strict off. An estimate
reserves no space and never replaces a durable receipt. Only fixed refusal
reasons travel back to the sending host.
The command at `POST /api/thread-move-requests/transfer` checks the authority
of the window or device that sent it again across network waits.

Before confirming a single move or preparing to shut down, show how many
enabled or paused routines and scheduled follow-ups stay on the source.
Include definitions created from this thread, the routine that started it
when known, and local waits for this thread to finish. Call out which
can no longer post to a read-only thread and which still watch the original.
No move transfers a schedule or redirects an existing wait. If those
definitions change before release, require a fresh review to prevent
unnoticed loss of future work. A pending preparation can be cancelled.

Before moving folder or checkout threads, check for ongoing provider tasks, a checkout
debug session, a running checkout thread terminal or a command in the folder
thread shell. An idle folder shell at its prompt can stay behind. Wait for
active work to finish to prevent competing edits on two computers, even
with Strict off. Show when a Project terminal or development server stays
on the source. A change in that warning before release needs a new review.
No terminal details or process state travel to the destination.

For [text threads](thread-lifecycle.md#moving-a-personal-chat),
[folder and checkout threads](thread-lifecycle.md#moving-a-personal-work-conversation) with files,
the readiness request checks support for text files and, separately, images.
A destination that accepts only text cannot receive an image move.
Names and contents stay local until confirmation. The receiving computer
checks text, image type, metadata removal, file sizes and turn references
before acknowledging preparation.
A sent attachment stays in its original mode. The receiving host keeps
folder and checkout attachments with the conversation after checkout restoration.
An inspection lists file names, media types, sizes and indices. A local
owner window can request one indexed file from that thread after a fresh
access check. No attachment location or source identifier travels.

Require explicit peer support for stored text research and, separately,
for [Canvas histories](canvas.md#moving-a-canvas-with-its-thread) for all three bindings. Preflight carries capability flags. The content digest includes the
reviewed versions and cited evidence. Names, URLs and bodies stay local
until confirmation. Project file copies and Canvas versions stay out of
the carried provider transcript.

Up to 4,000,000 encoded bytes travel in a single preparation. Larger
conversations and reviewed text changes use signed, ordered 2 MiB parts on the
same route. The listener's per-request limit stays unchanged. Each part
binds the reviewed move, offset and total length. Recheck both grants and
the sending window while sending. On retry, the receiver can return the
next missing offset after verifying an identical first part. Never combine
different reviews, accept gaps, or acknowledge a mismatched digest.

To bound memory use while the host decodes and checks for private content,
one receiving host holds one incomplete upload of up to 64 MiB of encoded
content. This resource limit applies with Strict off. A larger move stops
before locking the source and offers remote work as a fallback. An idle
upload expires after two minutes. Cancellation removes it. Partial data
never reaches the journal, checkout or provider. A restart can discard it
because the source retains ownership until the full preparation is durable.

A review names the recipient and its enabled provider and model, counts
the active turns and bytes, and describes what stays here. Show transfer
size separately from estimated space on the destination. Use the journal
allowance and, for checkout threads, the size of the matching commit's files rounded
to disk blocks. The receiving host independently checks free space.
Confirmation binds
both computers, both permission versions, the thread id and revision,
the conversation digest and the target provider and model. Replacing either
grant invalidates a preview. After release, retry under current permission
can only reconcile the original transfer.

When several checkout or folder Projects qualify on the chosen computer, the reply
to the signed readiness check lists only eligible Project names, IDs and binding
revisions. Folder paths stay on that computer. The person chooses a Project
for that thread, including during shutdown preparation. Octant checks that
exact binding again and shows a fresh preview before confirmation. The
review binds the chosen Project and provider versions. Even with Strict
off, a stale choice cannot redirect a conversation to another Project or
expose it to a different folder.

A [folder move](thread-lifecycle.md#moving-a-personal-work-conversation)
binds both Projects and shows the destination Project and access level.
For No Project work, the readiness check names the scratch requirement.
A move grant alone cannot create a folder. Only the separate direct
owner pairing can authorize setup, after which the signed request must
name the resulting binding. Before sending scratch documents, require the
receiving computer to confirm support and check free space on the folder
volume. Only the size travels during preflight. Paths and document contents
stay on the source until confirmation.
A [checkout move](code-worktrees.md#moving-an-idle-code-conversation)
also binds the checkout, Project and binding revision. A move with files
additionally binds all selected file versions and the Project and provider
versions, even for a single match. Before sending new files the receiver
must explicitly report support for preserving their untracked state.
On a revision mismatch a separate signed check can request the
destination's committed base even when it has local edits.
If several eligible Projects exist, choose one
first. For a supported linear history the sender checks again with the
base, count, tip and updated size. Commit messages and file contents stay
local until confirmation. A peer without this capability still accepts
exact matches. The same Project, provider and content checks apply to
commit-only moves.
Unselected paths and contents stay on the source. Local transfer commands
allow a list of selected paths up to the private request size limit.
Hosts that negotiate checkout continuation
also bind those versions for a clean checkout. When a peer only supports
paused moves, the sender may retry the read-only readiness check without
the continuation option. An edited conversation or changed configuration
requires a new review. The receiving host cannot start work as a side effect.
See [thread eligibility](thread-lifecycle.md#moving-a-personal-chat) and
[durable ownership](journal-and-replay.md#personal-thread-ownership).

**Note for the agent.** For a folder or checkout move, the sending computer
asks whether the destination accepts a note. A strict older peer may
reject this check. Retry the read-only check without the note flag,
keeping checkout continuation available. Drop the continuation flag only
if that check is also rejected. Never retry a confirmed transfer this way.
A peer without note support receives the usual conversation alone.
A text thread keeps its existing import.

On confirmation, build the note locally at no model cost. Include the
objective and available Git binding, up to 4,000 characters each of
the latest instructions and answer, and the current plan. For checkout threads include
up to 200 distinct changed paths from the reviewed changes and commits
and the last recorded test verdict. Count new files left behind, running
Project terminals and schedules without disclosing their names. Sign-ins,
memory and tool activity stay here. Redact secrets, replace local folders
and omit unsafe text. Drop trailing sections to fit 32 KiB of UTF-8.

**Ask the agent to summarize** starts unchecked on an eligible single
move. Name the source provider, model and possible charge before the
person chooses it. Only the confirming local window, or the phone that
confirms the move as the source's person, can ask for this
one extra turn, after any phone approval. Use the thread's available
provider and model in a fresh, tool-free Plan session with an empty
working folder. Include turns from previous computers in chronological
order and apply the transcript limits once to the reviewed conversation.
Exclude earlier notes. Never send a provider session, resume identifier,
credential or tool result. Keep the source writable
while waiting. Prepend up to 8 KiB of checked summary text. On failure,
unavailability or a 120-second timeout keep the free note and record
the reason. Recheck authority and the snapshot before preparation.
Reserve this thread through the final checks and durable preparation so
two windows cannot pay twice. Changed work needs a new review. Recovery
never repeats a summary.
Preparing to shut down has no summary option. A destination continuation
is a separate choice and charge.

Send the note only with preparation or its first part. Verify its own
SHA-256 digest, size and portability separately from the conversation
digest and phone review. Discard an invalid note and keep the move.
Show the note under **Earlier conversation on another computer** and
include it once in the first turn's outside-content frame.

<a id="moving-from-a-phone"></a>

**Moving from a phone (maintainer request, 2026-12-26).** A device the source's
own person paired directly at Full runs the same move on the source that its
window runs. The host admits it as itself: the journal names the device, never
a window, and the check that it is still that person's active, unpaused Full
device runs again after every wait, so a revoke or a lower level stops a move
the device started before release. A device may inspect, review, confirm, retry
and cancel one thread's move, and nothing else on that route: checkpoints, Git
handovers, received-move lists and the files of an earlier conversation stay
with a window. A device paired at a lower level or by someone else, an unproved
device, and an agent session are refused.

The thread's menu on the phone offers **Move to another computer…**. The sheet
lists the computers, then shows what the source said moves and what it said
stays, new files the person may add, and a refusal in the source's own words.
**Move and pause** confirms. **Move and continue** also sends one message, which
goes from the phone straight to the destination, so it needs the phone's own
Full pairing there made by that computer's person; otherwise the sheet says so.
A destination that requires phone confirmation still gets it: the sheet says
who must answer, and shows the request itself where this phone is the chosen
one. The phone keeps no part of the move. It asks the source where the move
stands when the thread opens, when the app returns, and every ten seconds while
one is unsettled, so closing the app loses nothing. A reply that never came
holds the thread and offers **Check move**; the phone never repeats a
confirmation or a message on its own. While a move is pending, unconfirmed or
complete the phone's composer takes no message and a notice above it leads to
the move. After it, **Open there** opens the thread on its new computer while
the phone is connected to that one. A thread that arrived offers **Earlier
conversation on another computer** in its menu, with the note for the agent
and file names only. A missing checkout Project is added at the destination, not
from the phone. A source that does not know the command keeps
[Request a move…](remote-client-authority.md#requesting-a-move-from-mobile).

**Checkpoints.** To continue after an unplanned sleep, enable both grants on
the two linked computers. The source checks an eligible folder or checkout thread
ten seconds after a turn ends. Every five minutes it rechecks threads whose
turns ended during this run in the last seven days. Wait at least five minutes
after a delivery before sending changes to files, plans or Canvas versions
alone. A new turn still triggers its own check. Check one at a time, skipping
unchanged threads and their content. Stop a batch if delivery fails
and retry on the next tick. A busy thread or one waiting for the person
keeps its last idle checkpoint. A text thread never takes checkpoints.

Use the signed move route and existing size, privacy, Project and provider
checks. Require an unambiguous destination that accepts checkpoints and
notes before sending content. A Project choice or scratch folder setup
still requires a planned move. Include the full visible conversation and
free note, eligible tracked edits and commits. Leave untracked files
behind and count them in the note. A checkpoint never requests a summary,
starts a turn or locks the source. Keep only the newest per thread for
seven days, at most 32 per source. Older peers cannot receive checkpoints.

[Handovers on Home](start-screen.md#handovers) offers continuation only
while the source does not answer. Probe each source in parallel with a
ten-second deadline and cache the answer for one minute. A refusal from a
reachable host does not count as sleep. Check again when the person chooses
**Continue from checkpoint**. An awake source directs the person to move
the thread there. Otherwise recheck authority and activate a separate,
paused thread under the normal move rules. There is no automatic failover.

The destination reports the continuation immediately and retries on
startup and every five minutes until the source records its decision.
The source keeps working independently. If it is still idle with the same
revision, content, plan, Canvas versions, checkout or folder binding and
new-file inventory, show
**Continued on** with the destination and make the source read-only.
Otherwise keep both threads writable with **Also continues on** naming
the other computer. Never merge the copies or overwrite either checkout.
See [personal thread ownership](journal-and-replay.md#personal-thread-ownership).

**Prepare to shut down** in the desktop command palette and computer
settings lets the person select idle local threads and review the moves
together. **Threads on this computer** uses the same authorized local threads
as Home. A saved filter cannot narrow it. If two older histories share an ID,
show both and explain why neither can move. A selection never follows an ID
to another history during review. Tools off threads stay local.
Show the Project beside the title when available, including in the row's
accessible labels. Show live
turns, waiting questions, agents and terminals first, then idle threads. Within each set,
show the most recent activity first. Keep rows in place while the dialog
is open so that live updates do not move choices under the pointer.
Let the person wait until a row becomes idle, leave it on this computer or
open its own Project to use the normal Stop and approval controls. While
nothing is selected, Close is the dialog's only button and a line under the
list says so and what to select; with no open threads, it says there is
nothing to prepare. Never
stop a process or send a move when work settles. Keep a pending receipt
visible even when the original thread disappears from navigation.
Use one default destination and allow an override per
thread. Changing a destination clears the affected previews. Pending moves
and completed receipts keep their original destination. Each selected
thread gets its own preview, confirmation
and durable receipt. Send confirmed moves one at a time. Report refusals and
pending moves separately. A missing response is never a success. Retry or
check the affected move without submitting successful moves again.
While these requests run or a move is unconfirmed, hold the window's normal
quit check. The person may dismiss an unresolved batch by acknowledging
that the source must stay on. This action neither shuts down the computer
nor intercepts an operating system shutdown.

### An agent asks to link a computer

An agent can suggest a direct link using `octant_environment` `link`.
It supplies the person's name for the computer and a reason. It can suggest
an access level, a private address supplied by the person or an existing
direct computer to review. The result is `pending`. Only the owner can
pair a computer and approve a link.

The **Link a computer** card above the composer on desktop and phone points
to Settings › Computers & devices on the requesting computer. A person allowed
to answer the thread's approvals can confirm a newly approved outgoing
link, decline or report that linking failed. If the agent named a computer
by ID, only a fresh approval of that exact link counts. Reordering routes,
window pairings and changes to other links never qualify.
The host checks again at answer time and excludes expired or revoked links.

The answer reaches the thread as one host turn, started once per card: the
computer's id and the level this host gives it (where it keeps one),
with the computer's own name after it framed as data and the thread marked
first; or that the person declined, or that it did not link. A thread busy
with a turn takes it every 15 seconds until the turn ends. One card waits per
thread: asking again closes the earlier card as cancelled, and so do the
thread being archived or deleted and this host stopping. The host journals
`environment.link-requested@1` (the thread and the listed computer it named;
no address or reason) and `environment.link-answered@1` (the outcome, and the
computer and level when linked). Plan refuses `link`, because a link changes
the host. A thread that works for another computer is refused, as for
`forget` above.

### Connectivity

Linked computers reach each other directly on the person's private network, and
computer-to-computer traffic never touches the public internet. The addresses are
Tailscale (or a similar mesh) or LAN addresses.

- **Private between computers.** Pairing, administration, and every
  computer-to-computer request are served only on the private listener, which binds
  only LAN and mesh addresses. The public entrance never changes this.
- **One narrow public entrance.** A computer may open a second, separate
  listener, the [public entrance](#public-entrance), that serves only a
  closed route table to the internet through a front: the built-in
  Tailscale Funnel switch, or a tunnel or proxy the person runs themselves
  ([decision H29](#decisions)). It is off by default, and nothing on it reaches a
  private, pairing, administration, or computer-to-computer route.
- **No port forwarding.** Octant opens or asks for no port on the person's router.
  A paired device away from home reaches its computer through that computer's own
  entrance ([below](#your-own-devices-through-the-public-entrance)) or through
  [Octant Connect](octant-connect.md), both end-to-end encrypted. Without either it
  joins the mesh.

Rationale: the private network is the first lock. Only the person's own
devices can reach a private listener at all, and pairing over that network is what
proves a new device is theirs. The public entrance adds a second, much smaller door
with its own lock on every route (a signed link, a signed delivery, or a paired
device key), so opening it does not weaken the first.

### New-device alerts

Every device connected to a computer is told when a new device is let in there
(maintainer decision, 2026-11-19): its windows and its paired phones and browsers.
The alert names the new device, its address on the private network and its key
fingerprint, with **Remove** one tap away in a window. A device that was offline sees
it when it next connects.

- The address lives in the alert alone. The host takes it from the connection the
  device claimed its ticket over, never from the claim itself. Only a LAN or
  Tailscale address is kept. The journal records that an alert was raised or cleared
  (`remote.device-alert-changed@1`), never an address or a name.
- Every device reads the alerts on `GET /api/new-device-alerts`; an agent grant is no
  device and is refused. A device is told of the others and not of itself. **Remove**
  stays with a window on the host and a device paired at Full there; any other device is
  told where to go. A window can also dismiss an alert, and a device that loses its
  standing takes its alert with it.
- A device a host adds because the person [accepted it through Octant
  Connect](octant-connect.md#accept-once) raises the same alert, without an
  address, since it claimed no ticket. One that was accepted before this host was
  raises none.
- The phone push is a "device joined" kind with its own phone setting, on by default
  once push itself is on; turning it off leaves the in-app alert. Every phone paired
  with the host hears of it, except the new device itself, at high urgency. The
  receipt (`remote.push-device-joined-delivery-recorded@1`) names the alert, never
  the device or its address. The notification opens the phone's Computers screen,
  whose New devices list reads every paired computer's alerts.

### Public entrance

A computer can serve its own public entrance. It starts closed.
The owner opens it in **Settings › Experimental › Public entrance** or with
`octant public on`. The window then shows **Visitor links**, **Webhook
endpoints** and **Device relay**, each with its own controls. Opening the
entrance records the local host identity and uses the person's own front.
The CLI starts
Tailscale Funnel only with `--funnel`. Use `octant public status`,
`octant public address` and `octant public fronts` to inspect or configure
the front. The public switch grants no access between computers.

- `octant public visitor` retains a separate switch and one signed,
  read-only link per shared thread. The computer checks the visitor's
  browser proof and serves the thread locally.
- `octant public webhook` registers a signed endpoint for a local
  automation. Seal its delivery secrets to this host. Keep accepted
  deliveries on this host through a pause or temporary refusal.
- `octant public relay` requires both the relay switch and an active,
  individually allowed paired device. The encrypted connection terminates
  at the same computer's private listener. Pairing and administration
  remain unavailable through the relay.

The entrance accepts no requests forwarded by another computer and publishes no
copies to one. A changed identity never activates an earlier listener or
transfers retained deliveries. These checks protect the person's private content
and authority even with Strict off.

- **A separate listener.** It is its own HTTP server in the Octant server
  process, with its own route table, and shares no port, session, cookie,
  principal, or handler with the private listener. It sets no cookie and
  ignores any `Cookie`, `Forwarded`, or `X-Forwarded-*` header for authority.
  A request that reaches it from loopback (as every Funnel request does) is
  never loopback administration.
- **Where it binds.** On `127.0.0.1` at a port the computer picks and keeps,
  plain HTTP, for a front on the same machine (Funnel, or the person's own
  `cloudflared`). For the person's own proxy on another machine in the
  tailnet (Caddy on a VPS), it may instead bind the computer's Tailscale address
  with its Tailscale certificate and accept connections only from the
  front addresses the person entered. The person lists them with
  `octant public fronts <address>...` or the loopback administration
  route; each must be a Tailscale address literal (a name, or a LAN, public
  or wildcard address, is refused), at most eight. While any is listed the
  entrance listens only there, over TLS (using the shared
  `OCTANT_TLS_KEY_EXCHANGE_GROUPS` hybrid key-exchange list with classical
  fallback, while loopback HTTP behind Funnel or `cloudflared` stays
  unchanged), and closes a connection from any
  other address before the handshake; the computer's address comes from
  `tailscale status` (its IPv4 one when it has one, else its IPv6 one), a
  list with no front of that address's family, which could reach nothing,
  is refused (`no-front-in-address-family`), and the certificate is the one the person turned on
  for the private listener (`octant hub certificate`). The proxy is told the
  computer's tailnet name, which that certificate covers, so it can verify it
  without a hand-set server name,
  and without either the entrance stays closed rather than fall back to
  another address. Funnel, which carries the internet to loopback, is
  refused while fronts are listed, and fronts while Funnel is on. It never
  binds a wildcard, LAN, or public address.
- **A closed route table.** The visitor page and its assets, the visitor
  stream, webhook receipt, the device relay, and health.
  Every other path answers 404, and a known path with another method answers
  405 without reading the body. Webhook receipt takes GET, POST, PUT and
  PATCH for every scheme, since senders sign each of them; HEAD never starts
  a run, and a GET starts one only at a webhook address, with a signature
  that passes.
- **Off at three levels.** The computer's own Public entrance switch; the visitor
  link and device relay switches; and each link, endpoint, or device. Webhook
  receipt answers only for endpoints the person made. **Pause remote access**
  closes the entrance and turns its front off.
- **Outside content.** Webhook payloads taint the thread
  they reach and are never instructions or grants.
- **The front.** Settings › Experimental › Public entrance and `octant public`
  turn the Funnel switch on, which runs
  `tailscale funnel --bg --https=443 http://127.0.0.1:<port>` through the
  local Tailscale daemon, and off, which runs
  `tailscale funnel --https=443 off`; Octant runs no Tailscale or tunnel
  command the person did not turn on. Funnel listens publicly only on 443,
  8443, or 10000, needs MagicDNS, HTTPS certificates, and the `funnel` node
  attribute in the tailnet policy, and ends TLS on the computer, so Tailscale's
  relays do not decrypt it
  ([Tailscale Funnel](https://tailscale.com/kb/1223/funnel),
  [`tailscale funnel`](https://tailscale.com/kb/1311/tailscale-funnel)). The
  computer uses 443 and refuses a port its private listener already serves on the
  same Tailscale name. With the person's own front, Settings shows the
  entrance's address and the person points the front at it.
- **Limits.** Each webhook endpoint takes 60 requests a minute and a body of
  at most 1 MiB (the largest common senders send; the queue's 32 MiB, which counts
  each delivery as its state file holds it, the body as base64 with the headers
  and query beside it, keeps memory and the state file in check), and holds at most 500 queued deliveries or 32 MiB for at
  most 24 hours while its routine cannot take them. A visitor link expires after 24
  hours by default and 7 days at most, and is bound to the first browser that
  opens it with its secret, which is checked before it binds
  (decision H35). Each browser key on a link takes 120 requests a minute and
  holds at most 4 of the entrance's 64 streams, so
  someone who saw only a link id cannot spend the visitor's allowance; a
  stream ends when the visitor switch goes off.

#### Visitor links

Text, folder and checkout threads can be shared, from
`octant public visitor` and the window. In the window, Share with
visitor ends what the folder row opens to in the thread's Environment tool, shown
only for a thread on this computer in a local desktop window and only for a
kind of thread the visitor-link contract names; it opens a dialog, loaded as
its own chunk, with the thread's read-only links.
The entrance knows its public origin while its visitor switch is on, remote access
is not paused, and it has an address (the one typed with `octant public
address`, or Funnel's tailnet name and port). Knowing it, the dialog and the
command line give the whole `https://<address>/v/<id>#k=<secret>` link,
and the dialog offers Copy link. Without it they show the path, label it one,
ask the person to put the public address in front of it, and the dialog
offers Copy path.
While it is open and the window is shown, the dialog reads the links again 15
seconds after the last read ends; a dialog that opens in a hidden window first
reads when the window is shown; reads never overlap, and a failed one keeps the
last good view, with Stop sharing held back until a read succeeds. A new link
is shown once: until the person presses its Done, the window offers no Make
link that would put another in its place. Stopping the shown link clears it.
The person reaches the same links for one thread from a phone
(maintainer request, 2026-12-26): **Share with visitor…** in the thread's menu,
for a device the host's own person paired directly at Full. It asks
`GET /api/thread-visitor-links` and `POST` to its `/share` and `/stop`, which run
the same service, so a visitor sees nothing more than before. These routes
carry one named thread's links and never the host's list, another thread's
link, the visitor switch or the entrance's settings, and the journal names the
device that shared or stopped a link. Every other device and an agent session
are refused. The read also says why a link would not work: no public entrance,
visitor links not allowed in it, or a public address not known yet, and the
phone says which, and offers no Make link for the first two. The phone shows a
new link once, with Copy link and the system's share sheet, keeps none of it,
and forgets it when the sheet closes.
Settings › Experimental › Visitor links lists every link and holds the
switch. The thread list's menu has no Share item: the main chunk has
no room for one (`scripts/initial-renderer-budget.json`).

- **Sharing.** In a thread's Share menu on the computer that owns it, **Share
  with visitor** makes a read-only link with an expiry, and
  **Stop sharing** revokes it. The computer signs the link's grant with its host
  identity key ([decision H32](#decisions)) and checks revocation
  and expiry on every fetch, so a revoked link stops at once. The link's secret
  travels only in the URL fragment, which a browser never sends, so neither the
  front nor a log sees it. The viewer makes a P-256 key the browser
  cannot export, keeps it in that origin's storage, and signs every request
  with it (`octant-visitor-proof`: time, nonce, signature over method and
  path, 60 seconds of skew, each nonce once); the computer binds the link to the
  first key that opens it with the secret and refuses every other key. A
  first open that meets a busy computer, a rate limit, or no answer within 30
  seconds tries again on its own, waiting 3 seconds and doubling to a minute
  as the stream does. The 30 seconds include the body only where the viewer
  reads it: a 200's scope and a 403's reason; a 401, 404 or 410 ends
  on its status alone.
  The secret leaves the address bar only once the link opens, has ended, or
  is open in another browser; after a 401 (a skewed clock) or a 404 it stays, so
  a reload can still open the link.
- **What a visitor sees.** A projection the computer builds and redacts: the
  messages and the titles and states of steps, live. Never tool inputs or
  outputs, diffs, files, attachments, Canvases, paths, or approval contents;
  an approval shows only that the owner is deciding. Any absolute path, a
  network share, and a `file:` URL in a message read `[path]`; a path inside
  a web address, such as a login link's `?next=/docs/start`, stays. A web
  address ends at a bracket, comma or semicolon, so a path written right
  after one, as in a Markdown link, still reads `[path]`; a path inside an
  address after such a character is redacted too, which errs toward hiding.
  The newest messages that fit in 384 KiB, counting the whole projection, are
  shown. The page is a small
  viewer the entrance serves, separate from the web app, that runs no script from
  the thread: it writes every message as text. Built: the thread's title,
  its state (working, idle, or the owner deciding), and its messages (a checkout thread's
  prompts and replies, a text thread's messages and replies, a folder thread's prompts and
  replies from each turn's transcript, with a streaming reply's text so far)
  with paths and
  secret-shaped values replaced. A message the owner did not send stands as an
  agent's and starts with the kind of its sender ("Another thread:"), then the
  sender's own words, never the host's frame or a thread's or computer's name
  ([Who sent a message](thread-messaging.md#who-sent-a-message)). A turn Octant
  started by itself says only "Carried this thread on.", since the host's
  sentence for it can name another thread, an account or a check. A message sent
  into a running checkout turn is a message of its own with its own sender, after
  the one that started the turn.
  In all three bindings an in-progress reply
  shows only completed words, up to its last whitespace: the first characters
  of a secret do not yet have the shape that is replaced, so the unfinished
  last word is held back (the hard line that Octant redacts secrets). In
  progress means a text reply that did not complete (still being written,
  waiting, or stopped for good, since a stopped reply can also end inside a
  secret, so a visitor may miss its last word), a checkout
  reply whose turn has not completed (the newest one unless its turn's record
  says completed, and while it runs or waits on the person), and a folder
  reply still held live. A `Bearer` or `Basic` just before the held word is
  held back with it, and a credential written after one is replaced with the
  word, so no part of its value shows. The stream reads the thread again every two
  seconds and ends when the link no longer holds. Not built yet: step titles and states.
- **Comments (retired 2026-12-11).** Visitor links stay read-only; posting
  visitor comments into threads is retired under the one-person linked-machine
  scope ([Architecture: Security and authority](../architecture.md#security-and-authority)).
  A visitor never answers an approval, changes the model or mode, or acts on
  the thread.
- **Ends.** A link ends when it expires, is revoked, or its thread is
  archived. A thread that cannot be found or is already archived cannot be shared,
  and while the person pauses remote access no visitor is answered.
- **One browser, one key.** Two tabs opening one link at once
  settle on one stored key, and a key the browser could not store is never
  used.

#### Webhook triggers

- **An endpoint is a routine's event source.** The computer contributes a
  Webhook source on the ordinary integration-event trigger, and a routine
  names one of its endpoints, so a webhook routine takes the
  same run-first claims, framing, allowance, busy and output holds, and
  Review/Re-arm as any event routine. The computer mints the endpoint (Standard
  Webhooks, GitHub, Stripe or signed-body `hmac-sha256` signing) and, except
  for Stripe, which mints its own (below), its secret, shows the secret
  once, and keeps
  a log of recent deliveries; rotating gives a new URL and secret and ends the
  old pair at once. The new endpoint remembers the ids it replaced, so a
  routine that named the old one reads the new one without an edit or a
  re-arm.
  An endpoint id never begins with `-`, so the CLI never reads one as a flag.
  `octant public webhook create|list|rotate|remove|secret`, the loopback
  administration routes, and Settings › Experimental › Webhook endpoints
  (with the recent delivery log) do this. While the window shows a new
  secret and the person has not pressed Done, it offers no new endpoint, no
  Stripe secret form, and no rotation of another endpoint, any of which would
  clear a secret that is never read back; rotating or removing the shown
  endpoint still clears it.
- **Who sees an endpoint.** The endpoint id names the routine's public URL
  (`/hooks/<id>`). An agent whose turn is below a level the routine's runs
  take, and a device that is not the host's person for a routine whose runs
  take Full access, read the routine without it (`octant_routines` `list`
  and `get`, and Automation list, detail and run history); the person in the
  app and a caller at or above that level see it (maintainer decision,
  2026-12-08). The URL alone starts nothing, since every delivery must carry
  the endpoint secret's signature, and the secret never leaves the host's
  own window: only the loopback administration routes and the CLI show it.
- **Kept sealed.** The entrance holds each endpoint's secret sealed to a key pair of
  its own in the state file: hybrid X-Wing (`X25519` + `ML-KEM-768`), with a legacy
  P-256 pair kept so older seals still open (maintainer decision, 2026-12-12).
  Both open seamlessly, and neither the identity key nor another computer is
  involved.
- **Verify, queue, take.** The entrance checks each delivery's
  signature and timestamp on the raw bytes before it queues anything, and
  answers a forged one 401, a stale one 400, a repeat of one it still holds
  200, an oversized one 413, the sixty-first in a minute 429, and a full queue 503.
  It holds a delivery in the state file at most 24 hours, then drops it
  and counts it as expired, and journals counts, never a payload. It keeps the
  original bytes, the scheme's signing headers, the sender's other
  headers (at most 64, each value at most 4,096 characters) and the query
  string (at most 4,096 characters), bounds past what common senders send.
  They are bounds on outside input and limit no action of the person
  or an agent. A part past its bound is left out whole and the envelope names it
  (`headers`, `query`), so the run's data lists it with
  what was cut rather than dropping it silently. A header whose name marks a credential
  (`set-cookie`, or a name containing `token`, `secret`, `password`,
  `passwd`, `credential`, `auth`, `key`, `jwt`, `hmac`, `assertion`,
  `signature`, `cookie`, `bearer` or `session`, or with `sig`, `pass` or
  `pwd` as a whole part between `-`, `_` or `.`) is never kept except as
  a scheme's own signing header, and a query value with such a
  name is dropped before the delivery is queued (hard line: Octant never journals a
  secret value). The filter goes by name, so it cannot see a credential inside the
  value of a neutral name. The routine's side checks the bytes again, judging the
  timestamp at the time the entrance received it, and
  accepts a delivery only if none of its dedupe keys (the delivery id, and for
  GitHub also the body's digest, kept seven days) is already claimed. Claims
  are never evicted to make room: while an endpoint has 20 deliveries its routine
  has not taken, or its claims are full, the entrance keeps that endpoint's
  deliveries for a later look within the hold, while other endpoints go on. Reading
  the endpoint is read-only. An unread slot is freed only after the scheduler commits
  an observation and acknowledges deliveries that every enabled routine
  watching that endpoint without a permanent authority mismatch (including
  across rotated endpoint ids; recoverable pauses such as a temporarily disabled
  provider keep the barrier so re-enabling cannot overflow its pending list) has
  finished with: initial baseline, claimed for a run, or, while that routine
  watches, covered by its read and left out of its events. It is never freed for
  deliveries still pending or arriving while busy. Subsequent committed polls
  reconcile completed ids idempotently from each routine's durable checkpoint, so a
  failed state write, restart, or run-first claim recovery never strands unread
  slots. A routine starts at most one run a look, so a burst waits rather
  than overflow a busy routine.
- **GitHub deliveries carry no signed timestamp.** GitHub signs only the body,
  and its delivery id is not covered by the signature. The five-minute
  timestamp window applies to Standard Webhooks and Stripe, which sign a
  timestamp; GitHub has none. A GitHub delivery is claimed under both
  its delivery id and the SHA-256 of its body, and those claims are kept
  for seven days, so a captured body replayed under a fresh id inside
  that time starts nothing. A replay of a captured body after seven days is
  accepted residual risk: it is bounded like a leaked secret, to the defined
  routine and outside content.
- **Stripe deliveries use Stripe's own scheme.** Stripe mints the signing
  secret once it has the URL, so a Stripe endpoint starts without one: the
  person adds the URL in Stripe and pastes the secret Stripe shows with
  `octant public webhook secret <id>`, which reads it from standard input, or in
  Settings › Experimental › Webhook endpoints, which shows the URL, marks the
  endpoint as waiting for its secret, and takes the secret in a masked field
  it empties on send and never shows back. An agent sets it only by
  reference: `octant_propose_routine` takes `webhookSecretHandle`, a one-use
  handle from the secret card the person answered (`octant_request_secret`,
  delivery `handle`), checks it before making anything, and spends it once the
  routine and endpoint exist, through the `webhook-secret` consumer; the tool
  answers with the outcome's kind and never the value. Until
  then it takes no delivery;
  pasting again after rolling the secret in Stripe replaces it. Only a handle
  the agent requested with purpose `webhook-signing-secret` sets an
  endpoint's secret, so the card says, in the host's words, that it will be
  used as one; a handle requested for anything else is refused before it is
  spent (`other-purpose`). That refusal keeps the hard line that Octant never
  journals a secret value and credentials pass only through the credential
  broker ([Hard lines](../architecture.md#hard-lines)): the secret stays
  broker-held, never journaled or shown. Replacing an existing endpoint's secret this way
  asks on the routine card under Strict at every level, Full access included,
  and the card names the endpoint and how many routines use it; confirming it
  does not enable a routine Strict would create paused. That ask is
  behind Strict and protects no hard line: the person chose the turn's level,
  and the journal records the replacement. With Strict off it does not ask,
  and the tool's result says that the endpoint's signing secret was replaced,
  names the endpoint and says how many other routines use it, counted before
  this one binds it, as the card counts. The journal entry for the new secret records the
  thread that asked and whether the person confirmed it on the routine card,
  never the value. A replaced
  secret has two deadlines, because the entrance may have answered
  202 for a delivery signed with it that Stripe will not send again. The entrance
  takes a new delivery signed with it, as Stripe itself does,
  until its end: a day (`WEBHOOK_HOLD_MS`) after the paste that replaced it.
  When the routine takes it, a queued delivery verifies against it when it was still taken at
  the delivery's recorded receipt time, however much later within the
  delivery's hold that is. So each old secret is kept, sealed beside the current
  one, until a hold past its end. An
  endpoint holds at most two replaced secrets at once, and a paste that
  would need a third is refused (`too-many-replaced-secrets`) rather than
  drop one early. That limit is no guardrail a level changes: it keeps an
  answered delivery from being lost, it ends by itself when the oldest is
  dropped, and rotating the endpoint, which ends every old secret with the
  old URL, is there for a person who will not wait. The hard line it
  protects is that an answered delivery is never silently lost. Why two: every
  replaced secret is a further sealed copy in the state file, and two keep that
  file small without letting a paste add an unbounded history. The
  `Stripe-Signature` header holds `t=<unix seconds>` and one or more
  `v1=<hex HMAC-SHA256 of "<t>.<raw body>">` keyed with the whole secret; a
  delivery passes if any `v1` matches, compared in constant time, and `v0`
  and other schemes are ignored. The five-minute timestamp window applies as
  for Standard Webhooks. The dedupe key is the event `id` from the body, read
  only after the signature passes; a signed body with no `id` is refused.
- **A signed-body endpoint checks any HMAC-SHA256 sender.** Many senders
  sign only the raw body with HMAC-SHA256 and put the digest in a header of
  their own choosing. A `hmac-sha256` endpoint names that header (lower
  case), its encoding (`hex` or `base64`) and a prefix of at most 32
  printable characters that comes before the digest (`sha256=`, or none);
  the CLI (`--signature-header`, `--signature-encoding`,
  `--signature-prefix`), Settings and `octant_propose_routine` take the same
  three, and refuse them for another scheme, and refuse a header the public
  entrance never passes on (`authorization`, `proxy-authorization`, `cookie`,
  `forwarded`, `x-real-ip`, `host`, every `x-forwarded-*` and the hop-by-hop
  ones), naming it: no delivery would carry its signature. The entrance and
  these checks read one list. Both checks key
  HMAC-SHA256 with the secret's text over the raw body and compare it with
  the header after the prefix in constant time. The sender signs no
  timestamp and gives no id, so there is no timestamp window, the entrance mints
  each delivery a random 128-bit hex id, and a repeat is caught only by the
  routine's own replay key ([routines](routines.md)). The sender signs only
  the body: the query and headers, which fill a routine's `{{query.*}}` and
  `{{headers.*}}`, are not signed, so a captured body can be sent again with
  any of them. Nothing refuses such an endpoint; Settings, the agent tool's
  description and the spec say so, and the routine editor says so under the
  endpoint until the routine has a replay key. The named header
  is kept apart from the other headers, for verification only,
  and is never stored with the delivery. The computer mints a secret and shows it once, as for
  Standard Webhooks, or the person pastes the sender's own (16 to 246
  printable characters) with `octant public webhook secret` or in Settings, or
  an agent gives it by secret-card handle as for Stripe; a replaced secret is
  kept and bounded as a replaced Stripe secret is.
- **Every write method.** A webhook address takes GET, POST, PUT and PATCH
  for every scheme, and answers any other method 405 with those four in
  `Allow`. The method travels with the delivery (absent when it is POST)
  and is kept with its request; a GET carries an empty body.
- **A body waits in its own file until read.** Each accepted delivery's
  verified body, its content type, its query and its headers other than the
  signature, timestamp and id headers, without credential-named ones, go into
  one owner-only file,
  `hub/webhook-bodies/<endpoint id>/<SHA-256 of the delivery id>.json` in
  the data directory (folder `0o700`, file `0o600`, written to a fresh
  staging file and renamed), so the hub state file, written whole on every
  save, carries no body. The file is written before the delivery's row, so
  a crash leaves only an orphan; it is deleted once the delivery is read and
  with its endpoint, and each start removes files no unread delivery names.
  The delivery's row keeps its method, so a delivery whose file is gone still
  reads with it, its headers, query and body marked lost rather than guessed.
  A routine's read shows only unread deliveries, each in its window and, when
  it meets the routine's conditions, as an event
  ([Routines](routines.md#routines-and-the-automation-center)). On Windows
  the file takes the profile data directory's owner-and-SYSTEM access list
  ([Windows desktop and CLI](windows-platform.md)).
- **A delivery can be opened after it was read.** Each accepted delivery
  also leaves a copy under `log/` in its endpoint's folder, written the same
  owner-only way, with its method, content type, kept headers, kept query and body cut
  at 64 KiB, and whether it was cut. A copy lives while the endpoint's
  log of its latest 50 deliveries names it: it is deleted when its entry
  leaves the log, with its endpoint, and at start when no entry names it.
  The routine's detail lists the endpoint's log, a rotated endpoint's
  entries under the ids it replaced included, and opens one delivery, with
  the prompt its run received when it started one of the routine's runs, cut
  at 64 KiB. Each listed delivery says what came of it for that routine, judged
  from these copies, one at a time so a full log never holds up the host's
  windows (2026-12-29). The route reads for the host's own person only, at a local
  window or a device they paired, as the source's configuration does
  ([Routines](routines.md#routines-and-the-automation-center)).
- **A payload never changes authority.** The routine's own task, Project,
  profile, and allowance apply, and the delivery arrives as the event's data
  (its method, path, event, content type, kept headers, kept query and body,
  up to 120,000 characters, shrunk past that), framed as outside content, or
  only as the values the task's placeholders name, each framed
  ([Routines](routines.md#routines-and-the-automation-center)). The data is
  built from the delivery's body file when a routine looks, so the
  state file keeps no copy of it. A run a webhook starts
  runs at the level its routine was given, as any routine does, Full access
  included; with none it asks first (decision H34, amended 2026-12-07:
  [Routines](routines.md#routines-and-the-automation-center)). The payload
  is still outside content at every level.

#### Your own devices through the public entrance

A paired phone or computer away from the private network can reach the computer
it paired with through that computer's own public entrance, so no Octant-run relay
is needed ([decision H36](#decisions)). It serves its own devices only.

- **Pinned end to end.** The device opens a WebSocket to the entrance's relay
  route and names the computer. The entrance carries the bytes to the private
  listener on the same computer, and the device runs its ordinary TLS connection
  to that listener inside (offering `X25519MLKEM768` first with
  classical fallback on both ends of the inner tunnel), checking the
  certificate pin and
  the signed host hello it stored at pairing. The front sees only
  ciphertext, the host id, sizes, and timing. Every existing device-key
  proof, session, and origin check applies unchanged inside.
- **Only paired devices.** The entrance opens a relay only for a device whose key
  the person allowed, after the device signs a fresh
  challenge with that key. The computer serves relayed connections only for the
  routes a paired device already reaches, and refuses pairing and listener
  administration on them: pairing still happens on the private network or by
  QR. A session inside a relay must be the session of the device whose key
  admitted it, so a second credential the caller holds cannot ride that
  device's tunnel.
- **Off by default.** The owner enables Device relay and allows the
  specific paired device on that computer, in Settings › Experimental › Device
  relay or with `octant public relay allow <device-id>`. A phone or
  desktop app has nothing to choose: it learns the relay address over a direct
  connection and uses it by itself. A plain browser cannot check the pin and
  never relays.
- **When a device relays.** Only when it holds the relay address that host told
  it, or is signed in to the person's own [Octant
  Connect](octant-connect.md#reaching-a-computer-when-away), which goes first,
  and the direct private connection failed before anything was sent. A refused
  host key, or a failure after a request may have left, is never retried through
  a relay. A first hello gives the direct routes three seconds. After that the
  relay is asked beside a direct route that is still answering, and the first
  answer wins, since a hello carries no authority.
  After the relay answers, requests keep going through it. Every 30 seconds one
  look at the private network runs beside them, and they move home once it
  answers. A hello always has such a look beside it, and goes home itself when
  the look is answered before the relay is, so coming home never waits for a
  relay that has gone silent. At home, a request goes straight there while the
  last answer is under 10 seconds old. After a pause the device looks first, for
  2.5 seconds at most, then takes the way that answers. A look asks only for
  `/health`, so it carries nothing and can be given up on, while a request that
  was cut off may have arrived. A relay that cannot be reached, or a change to
  the pairing or the stored address, makes the device look home at once.
  Revoking the phone from the phone itself, or removing the computer there,
  forgets the address.
- **How a device learns the relay address.** The computer works out its
  own public address: the address the person typed for their own front
  (`octant public address <https-url>`, taken only as an `https:` origin
  with a DNS name), or else its Funnel front on its own tailnet name and
  port. It reads that name from the local Tailscale daemon
  (`tailscale status`) while Funnel and its relay switch are on, at most once
  a minute, because a private listener bound to an IP address has no name.
  Reading it changes nothing in Tailscale. It answers its own paired devices on the
  authenticated `GET /api/remote/relay-address`, only while the relay switch and
  entrance are on and the device is allowed and active. A device takes only a `wss:`
  relay address. The route
  answers only on the private network: through the relay it is refused
  (`relayed-admin-refused`), so a device keeps the address it learned at home
  and uses it when away. The phone asks each paired computer when its
  connection becomes ready and every ten minutes while it stays so, so an
  approval given after an earlier "unavailable" answer is learned while still at
  home. The signed host hello is unchanged. Rejected: a new
  field in the signed hello (it changes a signed contract), and typing the
  address into each device (error-prone).
- **On the desktop and the phone.** The desktop's main process runs the
  relay and its pinned TLS; the window keeps the device key and signs only
  text that reads exactly as `octant/relay/v1|<challenge>|<host>|<hub>` for
  the computer its key is paired with, at main's request, and main asks only
  for that text. The phone's pinned TLS module runs the same TLS and pin
  check over bytes the relay's WebSocket carries: an SSLEngine on Android;
  on iOS, which has no public TLS 1.3 over app-supplied bytes, the unchanged
  pinned exchange over a loopback listener that accepts only that exchange's
  own connection, checked by its port, and then stops listening.
- **How it is built.** The device answers the entrance's challenge with
  `octant/relay/v1|<challenge>|<host>|<hub>` signed by its device key, where both ids
  name this computer. The entrance admits it only if the person allowed that key,
  then opens a tunnel to the remote boundary inside the same process, with no
  route of its own on the private listener. The switch, the allowance and the
  pause are checked again there, and the bytes are served
  with the computer's own certificate through the same remote boundary, with
  each relayed device on its own admission key. A relayed request reaches
  only the routes a paired device uses with its session: the signed hello,
  negotiation and device sign-in, then the authenticated product routes.
  Pairing, window routes, agent access, the server proxy, any
  change to the device list or the pause, and any target with a dot segment
  (plain or percent-encoded), a backslash, or another origin answer
  `relayed-admin-refused` before routing. At most 32 tunnels are open at
  once. Open tunnels end when the entrance or relay switch goes off, remote access
  pauses, or the device or its allowance goes. Revoking a device takes its
  key off the list at once.
- **Relayed WebSockets.** WebSocket upgrades inside a
  relayed TLS connection pass through the same remote authentication, origin,
  and path policy as HTTP requests, capped at 16 concurrent WebSockets per
  relayed connection and torn down immediately when the outer relay tunnel
  closes.
- **Phone push is separate.** The relay carries a device's own connection,
  not notifications. A computer sends checked v2 notifications through a [phone
  notification service](octant-connect.md#phone-notifications), directly to
  Apple (APNs) or Google (FCM) with the person's own credentials, or through a
  [linked computer that agreed to send](#phone-notifications-between-computers).

### Wake service

A routine always belongs to one computer. Another linked computer can remind it, so a
routine can run on a computer that would otherwise be asleep. A routine owner checks for changed occurrences every
30 seconds. It asks its chosen sender for a fresh offer on a signed, pinned
private connection. Only an authorized sender can issue a single-use ticket,
valid for 30 seconds and bound to both link versions. While there are
occurrences, recheck the offer every five minutes to recover from a changed
sender grant. Checks alone do not count as link use.

The owner replaces the sender's list with the earliest 256 enabled next
occurrences. Each has a random identifier meaningful only to the owner and
a UTC time. No routine name, permanent id, prompt, Project or provider
travels. Send the served private LAN adapter's hardware address only when
both sides chose Wake on LAN and at least one time is pending. Otherwise
use signed reminders alone. A sleeping or unreachable sender never stops
the owner's scheduler.

The sender checks every 15 seconds from two minutes before a due time.
It can broadcast a wake packet once for that window and retry an unanswered
reminder until due. The owner rechecks both versions, the random id, the
exact time and its enabled routine. A reminder can only prompt the local
scheduler to check for work. A repeated reminder for that occurrence
is acknowledged without repeating the prompt.

An empty report clears the list. End the sender's local grant immediately
on revocation and discard its cached times. An owner changing a grant
also sends a signed withdrawal for the previous version. If the sender is
offline it may still send a previously authorized wake packet until those
times pass or the earlier grant deadline expires. The owner rejects old
reminders immediately. Neither side gains authority to start work remotely.

Rationale: keeping definitions on the owner means a compromised sender can at
worst wake a computer early or not at all. It can never start work the owner's
person did not define.

### Phone notifications between computers

The registration owner requests a sender and the sender agrees to send
for that owner. Both choices default off. The sender's own sender setting and platform
credentials determine readiness. A sender that itself uses a [phone
notification service](octant-connect.md#phone-notifications) sends for no other
computer, which can use that service without it. Report available platforms to the phone
including the owner's own configured platforms.

Use signed requests on the pinned private link at `/api/computers/push`.
Limit offers and status checks together to 60 per minute per owner.
An offer reveals a one-use id and the platform. The sender claims the id
in a signed callback. Before disclosing the phone token and checked v2
message, the owner checks the link, expiry and current registration and
consumes the offer once. The sender repeats the secret check, rechecks
permission and sends directly using its own credentials. It never relays
the message onward or saves the registration or message.

An unclaimed offer or confirmed platform unavailability permits local
delivery when available. Once claimed, a missing reply or uncertain
platform failure is unconfirmed. Do not retry or fall back in that case.
An accepted send stays accepted even if the phone registration changes
while the reply travels. This avoids sending a second notification.
Test notifications and held summaries follow the same registration
checks. A late rejection can clear only the registration used for that
delivery. A new phone registration stays in place.

A notification remains awareness only: opening it lands on the thread on the
computer that owns it, where that computer's authentication applies. Live delivery to
a physical phone remains a maintainer verification gate.

### Journal and authority boundaries

| Item                                          | Owner and journal                                                                                                 | Never                                                                           |
| --------------------------------------------- | ----------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------- |
| Threads, turns, approvals, Done               | The computer that runs them                                                                                       | Mirrored into another computer's journal                                        |
| Direct links and their permissions            | Each end records its own decision                                                                                 | Changed by the other end                                                        |
| A thread action from a linked computer        | The receiving computer (B), checked against A's grant, its level and its fence; recorded on both                  | Queued for a computer that does not answer; a message or title in either record |
| Retired group, delegation and handover events | Replayed as registered no-ops from existing journals; historical delegated thread ids still exclude person memory | Quarantining startup or failing journal compatibility checks                    |
| Wake times (random id, next time)             | The sender, only for the current grant                                                                            | A routine's prompt, Project, or profile                                         |
| Push messages in transit                      | Not journaled by the sender; counts and failure category only                                                     | Stored with message text or tokens; sent without re-checking free-text fields   |
| Visitor links (grant, revocation, binding)    | The computer that owns the thread                                                                                 | Widened or revived; accepting visitor comments                                  |
| Webhook endpoints, secrets, claims, and runs  | The computer that owns the routine; dedupe by delivery id in its journal                                          | Run twice for one delivery id; given more authority by a payload                |
| Webhook delivery queue                        | The same computer's state file, counts and failure category in the journal; held up to 24 hours                   | Journaled with its payload                                                      |
| Device relay traffic                          | Counts only. The device's requests are journaled as on the private network                                        | Readable by the front                                                           |
| Credentials                                   | The broker of each host that holds them                                                                           | Copied to another computer; journaled                                           |

The state behind the public entrance, visitor links, webhook endpoints, relay
allowances, setup offers and sign-in requests lives in one file in the Octant data
folder that only the person's account can read; a file that cannot be read back
exactly is treated as no state, except where [a group has not finished
ending](#an-earlier-group-of-computers-ends). Each change is also written to the journal with its
principal. Rationale: the file is what a restart reads, and the journal is the
record of who changed what.

All-computers views stay client-side merges, as Architecture's federation rule
says. No computer serves a merged read model of another's threads.

## Threat model

| Party                                                                    | Can                                                                                                                                                                                                          | Cannot, and why                                                                                                                                                                                         |
| ------------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| A compromised linked computer                                            | Use every permission this computer gave it in that direction: read threads, start and steer work up to the grant's level, send offers and sign-in requests, wake or notify where allowed                     | Approve here, read a credential, widen its own grant, loosen a sandbox, or reach a third computer through this one                                                                                      |
| A linked computer's agent                                                | Ask its own host to read, start, message, steer and stop threads here under the grant                                                                                                                        | Run anything above the lower of its own level and the grant, act on a thread it did not start below Full access, reach a third computer from a fenced thread, approve here, or carry a credential       |
| A lost or stolen paired phone                                            | What its access level allows on each computer it paired with, until revoked there                                                                                                                            | Outlive revocation, which also removes its key from the relay list                                                                                                                                      |
| A computer or phone still in an earlier group                            | Get a plain refusal                                                                                                                                                                                          | Regain any access: its devices are withdrawn, or refused while a withdrawal is unfinished                                                                                                               |
| Someone on the private network                                           | Reach the listener, and send Wake-on-LAN packets, as anyone on that network already can                                                                                                                      | Pass device authentication; make a computer run anything: a wake starts no routine its owner did not define                                                                                             |
| Anyone on the internet, once the public entrance is on                   | Reach the entrance's closed routes, rate-limited; learn that Octant answers there                                                                                                                            | Reach the private listener, pairing, administration, or a computer-to-computer route; start a run without a valid signature; read a thread without a link's secret; open a relay without an allowed key |
| A visitor link holder                                                    | Read the one thread's redacted projection live from one browser until the link expires or is revoked                                                                                                         | Act on the thread, answer approvals, see diffs, files, tool output or paths, change the model, open the link in a second browser, or outlive revocation                                                 |
| Someone holding a leaked webhook secret                                  | Start the routine that endpoint names, with outside content, within that routine's allowance and the hold limits                                                                                             | Change the routine's task, Project or authority, skip an approval, or replay a delivery id already claimed                                                                                              |
| The front operator (Tailscale with Funnel; the person's tunnel or proxy) | Funnel: see connection metadata (addresses, sizes, timing); TLS ends on the computer. The person's own tunnel or proxy: also see visitor-page and webhook plaintext, and the device relay's inner ciphertext | Read a visitor link's secret (it stays in the fragment), forge a link or a delivery, or read device-relay traffic, which is pinned end to end                                                           |

The public entrance adds internet reach that the private-network argument does not
cover. Its own locks are: a route table with no private, pairing or administration
route on it; a signed grant and a fragment-only secret per visitor
link; a signature over the raw bytes per webhook delivery, with a five-minute
timestamp window for Standard Webhooks and Stripe and a seven-day id-and-body claim
for GitHub, which signs no timestamp; a paired device key per relay;
and three levels of switches that all start off.

## Decisions

The ids are kept because other specifications refer to them. Decisions about groups
(H1 to H4, H7 to H12, H15 to H17, H20 to H25, H27, H30, H38 and H39) ended with
the groups.

| ID  | Question                                                              | Decision                                                                                                                                                                                                                                                                                                                                     |
| --- | --------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| H5  | May a setup offer apply without asking?                               | Per kind (update channel or profile without secrets) and per sender, off by default; an endpoint row and a routine always ask                                                                                                                                                                                                                |
| H6  | Can a subscription sign-in held by a provider's own app be copied?    | Never; these tokens refresh, so a copy and its source would log each other out, and the provider's terms are unchecked. Each computer signs in itself, and another may ask it to                                                                                                                                                             |
| H13 | Does the server keep running after a restart?                         | Linux runs a lingering systemd user service and Windows uses its service track; on macOS it runs as a user launchd agent after login, and boot-without-login Mac LaunchDaemons are retired (2026-12-11)                                                                                                                                      |
| H14 | Does a host fetch its own Tailscale certificate for the web app?      | Yes, through the local Tailscale daemon, off until the person turns it on after the certificate-transparency note                                                                                                                                                                                                                            |
| H18 | Where does a host keep its own keys so it can serve before a login?   | The same way on every platform: a file in the Octant data folder readable only by the person's account, on an encrypted disk (FileVault, LUKS, or BitLocker)                                                                                                                                                                                 |
| H19 | Which thread moves are in scope?                                      | Planned moves and person-enabled checkpoints to one chosen computer. No other background replication                                                                                                                                                                                                                                         |
| H26 | May a computer be added over SSH without visiting it?                 | Yes: the person's window, or a device this host's person paired directly, runs the signed headless installer over SSH after the person confirms, as a user service with no sudo. Octant never runs sudo; starting at boot with no login is one administrator command the person copies and runs. Each step is journaled without secrets      |
| H28 | How does a person bootstrap a local repository onto another computer? | From one modal over the directly paired session, limited to computers where the caller acts as that computer's own person, under the rules in [Working on another of your computers](#working-on-another-of-your-computers)                                                                                                                  |
| H29 | What carries internet traffic to the public entrance?                 | A built-in Tailscale Funnel switch (TLS ends on the computer, no port forwarding at home), or a front the person runs themselves (their own Cloudflare Tunnel, or Caddy on a VPS in the tailnet) pointed at the entrance. Rejected: a router port forward, which exposes the home address, and making `apps/share` a live relay (2026-11-26) |
| H31 | What are the outside person and the link called?                      | A **visitor** and a **visitor link** (2026-11-26)                                                                                                                                                                                                                                                                                            |
| H32 | Who signs a visitor link?                                             | The computer that owns the thread, with its host identity key. It checks revocation on every fetch (2026-11-26)                                                                                                                                                                                                                              |
| H33 | Who holds a webhook secret?                                           | The computer that owns the routine mints and keeps it. The entrance drops a forged request before queueing. GitHub, which signs no timestamp, is deduped by delivery id and body digest for seven days. Stripe mints its own secret, which the person pastes or an agent gives by secret-card handle                                         |
| H34 | How much may a run a webhook starts do?                               | The level its routine was given, as any routine, Full access included; Ask first with none (2026-11-26, amended 2026-12-07)                                                                                                                                                                                                                  |
| H35 | What are the public entrance's limits?                                | Those under [Public entrance](#public-entrance), Limits                                                                                                                                                                                                                                                                                      |
| H36 | Can the person's own devices reach a computer without the tailnet?    | Yes, through that computer's public entrance as an end-to-end encrypted channel pinned to the host key and certificate from pairing, so the front sees only ciphertext; pairing still happens on the private network or by QR; off by default. Octant runs no relay for it                                                                   |
| H37 | How does Settings show machine connections?                           | A connections map and a keyboard-accessible list derived from this computer, its registry and its Octant Connect account, separating transport path (LAN, Tailscale, Octant Connect or a public entrance) from trust reason                                                                                                                  |

In December 2026 the maintainer retired groups of computers altogether. Direct
links, direct pairing, Octant Connect and a computer's own public entrance cover what
groups were for, without one computer whose compromise reaches the others.

## Verification

Keep these testable. Only the host that runs a thread has authority over it. No
approval, credential, or sandbox change can come from another computer. A computer
that still held a group when it was updated withdraws every device the group
introduced before anything is served, whichever role it had, at every crash point,
and does nothing on the second start. A failed withdrawal refuses those devices. A
computer that never had a group is unchanged. Journals with retired membership,
delegation, thread-move, handover or push events replay with zero quarantined
projections, and stored files with retired fields load without losing the settings
that remain. Pairing happens only over a private network, and every service is off
until the person turns it on.

For the public entrance: no private, pairing, administration, or
computer-to-computer route answers on the public listener (a route-table test);
nothing opens until the entrance, the feature's own switch and the link, endpoint, or
device are all on, and Pause closes it (server tests); a signed delivery starts its
routine once, and an unsigned, stale, or replayed one starts nothing; a webhook run
runs at its routine's level; a revoked or expired link stops on the next fetch;
visitor links are read-only and refuse comment posting; and a relayed device's pin
is checked end to end. The live checks (a real Funnel URL from mobile data, a real
GitHub delivery, a visitor link on a phone outside the tailnet, and a relayed phone)
are maintainer gates.

## SSH-only devbox sessions

**Approved SSH-only session contract** (maintainer decision, 2026-12-18):
extends `POST /api/shield/servers/member-install` (person-only principal;
`restricted-device`, `agent-grant`, and `routine` remain refused with `403`,
and the existing persistent private-listener workflow is preserved unchanged).

In **Settings › Computers & devices › Your servers**, each registered account server
offers **Connect over SSH**, including computers already managed over SSH.
Project overrides and unregistered aliases do not offer this action. Opening
the dialog inspects the destination. It shows the SSH login, remote user,
system, installation owner and version where known, and the running computer's
identity and fingerprint when reported. A signed build download returns to
inspection when ready. No connection starts from inspection alone.

- **Reuse running Octant** sends the reviewed computer ID and any fingerprint.
  **Start temporary Octant** requires a verified build and no running service.
  A stopped installation can use a verified temporary copy. To reuse the
  installed copy, start it with its existing manager and choose **Review again**.
  The existing installation stays untouched.
  A shared session must still match the reviewed mode and identity. A refusal
  shows the reason without falling back to another mode.
- A connected dialog shows ownership, version, identity, client count and
  the forwarded address. **Copy address** supplies only the exact loopback
  address on the computer that opened the tunnel. An authorized client on
  that computer can use it while the dialog stays open. Copying the address
  grants no access and does not pair a device.
- **Open Octant** is a separate choice for the authenticated person in the
  local desktop app. Explain before the choice that the browser runs with
  the reviewed remote user's Octant permissions. Each click opens a fresh
  isolated browser for this attachment. Disconnecting or closing the dialog
  closes those browsers. A refused launch leaves the SSH connection available.
- **Refresh status** checks the session without opening another connection.
  **Disconnect** or closing the dialog releases this attachment. If the result
  is lost, **Retry disconnect** releases the same attachment idempotently.
  After disconnecting, show remaining clients or the temporary shutdown state.
  **Review again** starts a fresh inspection before another explicit choice.
- On a computer without an installation, **Review permanent install** opens
  the [private listener review](#adding-a-computer-over-ssh). For an interrupted
  install, **Review install retry** opens that same review when this controller
  reports a matching attempt. Installation still needs its own confirmation.
  Pairing remains separate. **Make this an Octant computer** continues to open
  the ordinary private listener review directly.

- **Discovery & review:** `inspect-ssh-host-session` runs a read-only probe over
  the registered SSH connection (`uname -sm`, remote user, existing owner,
  version, wire compatibility, and running loopback host) and starts a
  controller-side build download if no matching verified tarball is cached
  (supporting offline targets). A cancelled inspection cannot start a download.
  Plans expire after 10 minutes and bind to the server record, pinned
  `known_hosts` file and verified archive digest, where applicable.
- **Reuse vs. temporary runtime:** `open-ssh-host-session` verifies host
  identity/fingerprint (refusing `identity-mismatch`, `incompatible-existing`,
  and `other-user-owned` services). Mode `reuse` attaches only to a verified
  compatible running host (`ownership: "pre-existing"`). Before attaching,
  repeat inspection and match the host and instance in the owner and host
  receipts to the review. The loopback `/health` response must identify the
  same Octant instance. A missing expected fingerprint fails the check.
  Mode `temporary`
  streams the controller-verified signed tarball into a private (`0700`)
  `<state>/ssh-sessions/<sessionId>` directory, writes `installation.json`
  `owner: "temporary-ssh"` / `origin: "ssh-temporary"`, and starts the runtime
  strictly bound to `127.0.0.1` (no public, LAN, or Tailscale listener).
  Concurrent opens for the same server share one runtime only when their
  reviewed modes, identities and build digests agree. Confirm the live
  instance again before sharing a temporary runtime. Keep both state and
  logs under the session directory during installation and use.
- **Attachment lifetime.** The dialog requests a renewable attachment on open.
  It includes the returned attachment ID when checking status every 30 seconds,
  refreshing manually or disconnecting. A renewal requires the same
  registered destination and host key. If that check fails, close the
  isolated browsers and leave the existing expiry unchanged. A client
  can still disconnect. Three minutes without a renewal
  releases only that attachment through the normal disconnect path. An expired
  attachment cannot resume a session. A disconnect without an attachment ID
  can only decrease the shared count of legacy clients.
- **Local browser launch** (maintainer decision, 2026-12-23). On either mode,
  `launch-ssh-host-session` requires explicit confirmation, a live attachment
  belonging to this local window and the exact same loopback port on both
  computers. If that port is busy the ordinary forward can use another port,
  but it cannot launch a browser. Verify the destination, owner, running
  instance and listener again before granting or handing off a
  [single-use launch](workspace.md#local-client-context). The target's bridge
  secret stays on the target. The current ownership check needs a Linux
  target with `/usr/bin/python3`, `/proc` and a known installation owner.
  A target without this evidence keeps the ordinary SSH connection.
  The isolated desktop browser gets the token
  only for that exact loopback origin in a URL fragment. No shared browser
  profile, external browser fallback, saved link or automatic relaunch.
  Discard late grants after cancellation and close any late browser. This
  action neither pairs nor installs anything.
- **Forwarding & disconnect lifecycle:** Each session exposes a fixed local
  `127.0.0.1` port forwarded exclusively to `127.0.0.1:<remotePort>` over SSH
  (`ssh -W`). HTTP requests and WebSocket upgrades must use the advertised
  local address and port in a single `Host` header. The forward substitutes
  the verified remote loopback address and port for that header. The target
  still checks the listener address, origin and credentials. The session tracks
  its SSH processes. Mark the new private directory before transfer. On
  interrupted startup, verify the same server and ownership before cleanup.
  If the startup reply was lost, recover the runtime from its records and
  apply the normal work checks. Record the verified supervisor, child and
  instance together before reporting startup. If the supervisor exits first,
  retain the folder until both recorded processes have exited, even when the
  child has already removed its owner record. Only a matching instance can
  report idle.
  Close isolated browsers when the attachment can no longer be confirmed.
  On disconnect:
  - Remaining attached clients keep the session connected.
  - A `pre-existing` host is **never** stopped; only the local forward closes.
  - A `temporary-ssh` runtime needs a successful Octant `/health` response
    reporting `activeAgentCount: 0` both to start the idle timeout (default
    5 minutes, 1–60 minutes) and to stop at expiry. Active work or an
    unavailable, incomplete or invalid response clears the deadline. The
    controller checks again every 15 seconds and starts a full idle interval
    after it confirms zero. The session view keeps the last observed count
    (initially zero) and omits `idleShutdownAt` while waiting for confirmation.
    Reconnection cancels pending checks and the deadline. Shutdown stops only
    the recorded PID and removes only `<state>/ssh-sessions/<sessionId>`.
  - Each check and stop requires the same registered destination and host key.
    Reconnect waits for an in-progress stop, then rechecks registration and
    controller availability. If SSH never started the stop, the same session
    remains available. If the outcome is unknown, the controller keeps the
    session and refuses to open a duplicate to protect the person's work.
    It checks the session and PID records again before allowing reuse. After
    confirming process exit, it may remove a remaining directory only if
    both records match. A new runtime waits until both process and folder
    are gone. If registration or the pin changes, checks stop until a
    reconnect with the original binding resumes them. Attachment and drain
    timers belong to the running controller. Exiting that host can leave
    the remote runtime and its files in place.
- **Explicit adoption.** `adopt-ssh-host-session` requires literal
  `confirmAdopt: true` and prepares a private listener plan. Only
  `confirm-member-install` with the plan and an offered private address can
  start work. Check the registered SSH login, sign-in method and pinned host
  keys again before dispatch. Recheck the system, state directory, address and
  signed build at confirmation. Separate SSH commands can inherit different
  login environments. Bind adoption and retry to the same state, data,
  configuration and service paths. Recheck them before installation, service
  creation, status and listener enablement so a reviewed plan cannot configure
  a different profile. Replacing another installation or user service
  would transfer control of a persistent host. Refuse a fresh adoption when
  the install root, service descriptor, Linux system package or runtime
  receipts already exist, including when they appear during upload. An
  explicit install root, data directory override or stored data location
  prevents proving an empty default target, so decline adoption there.
  Require a signed build advertising `server start --create-service` before
  installing it. Older builds must not fall back to ordinary startup, which
  can replace a service. Reserve a fresh install directory exclusively and
  check for a service again before asking the CLI to create and start a
  [new user service](host-lifecycle.md). Wait for that same job to report
  readiness without writing it again. A running service can remain ready
  while another install changes `current`. Before starting the service,
  checking its status or enabling the listener, verify that `current` still
  selects the reviewed version directory with the same manifest and signature.
- **Interrupted adoption.** Only the same running controller can offer a retry
  after it installed the build, verified the running user service and a
  later step failed. Its optional
  `canRetryInstall` hint on the person's SSH inspection grants no authority.
  Recheck the same destination, state directory and original archive by path
  and digest, even when newer builds are available. Match
  the installed manifest and signature to that build before continuing.
  Before enabling the listener, require the original service descriptor and
  owner receipt, an active manager and an authenticated ready service with
  the same host, instance and version. A ready foreground host does not
  qualify. Never enable or restart a service on retry. The runtime host ID
  identifies its data directory. Verify the private listener's independent
  identity through its signed hello, using the origin and TLS pin seen over
  SSH. After controller restart, recover the verified
  maintenance identity from the journal for a successful installation. An
  interrupted attempt grants no maintenance access. Reusing the running host
  over SSH still requires a fresh inspection after a host restart.

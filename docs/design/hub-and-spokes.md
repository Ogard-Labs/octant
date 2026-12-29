# Hub and spokes

## Direct computer links

A client can use any number of the same person's computers. A client pairing
lets the person operate a host. A separate, explicit decision lets one host
request work from another while the client is gone. There is no parent
computer, election, shared identity, required cloud service or automatic trust
between neighbors. An existing membership can coexist with these links.

Start with a direct pairing on each computer. A paired browser opens the
chosen private HTTPS origin in a separate tab and the person pairs there.
The original page sends no code or key to it. A phone pairs with the chosen
computer too. Desktop, CLI, browser and phone no longer offer group
enrollment. Earlier setup commands point to direct pairing. `hub --help`
retains administration and removal for existing groups. The host refuses
new group setup, invitations, promotions and standby nominations. The
person can still resolve pending decisions, clear a standby order and end
an existing group. No new election runs. A computer already standing in
can return pending deliveries to their original owner.

A window checks old introductions for revocation only for the computers
it already holds. Merely being listed in a group never adds a new computer
to this window. Pair directly from the map or list. Compare the saved
introduction again at the time of each refresh or removal. A newer direct
pairing wins even if a late answer would replace the earlier device or
remove its key, pages and pin.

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
  only the staged pairing. Pairing returns to the computer list and grants
  no move access. Review that permission separately in the picker. Saving
  a link refreshes the picker and never moves a conversation by itself. The
  general worker grant provides no memory, credential or forge sharing.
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
  This works with thread reads and actions off. A direct decision supersedes
  the same computer's earlier membership-based usage permission.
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
  Work and Code threads on an authorized computer, including delegated work.
  Follow one thread to read its 12 most recent messages within the signed
  reply's text limit. Mark truncation. Refresh only while visible and clear
  the transcript when access fails. A preview grants no interaction, files,
  terminal or artifact access. Pair directly to work on that computer.
- The map and list use the same review. Standalone computers offer direct
  pairing. Older installations keep their existing administration, including
  leaving a group or disabling an existing hub. The legacy roles and services
  described below apply only to those installations.

## Existing memberships

The following sections describe the earlier protocol, stored roles and
features retained for existing installations. Where they describe starting
a group, joining, electing a replacement or granting agent access through
membership, those flows describe older clients only. The direct link rules
above govern current setup and access.

The earlier model used a hub-and-spoke topology on a
person's own devices: one running Octant host turned into the hub, an optional
standby hub that takes over when the hub is down, the person's other computers
joining as spokes, and their phones joining as guests. It covers how a member
joins and leaves, what the hub may do on a spoke, how spokes find and delegate
to each other, failover, the services the hub runs for its members (wake
and push), and the hub's narrow public entrance (visitor links, webhook
triggers, and the person's own devices away from the private network). Architecture owns the boundaries it extends: remote clients and the
rule that hosts never trust each other
([Security and authority](../architecture.md#security-and-authority)),
routines ([Modes](../architecture.md#modes-chat-work-and-code)), host-initiated
network calls
([Overview and principles](../architecture.md#overview-and-principles)), and
release scope
([Current Release Boundary](../architecture.md#current-release-boundary)).

**Status and 2026-12-11 scope update (one-person linked machines).** On
2026-12-11 the maintainer committed Octant to a simpler **one-person
linked-machine model** supporting any number of the person's own computers,
paired browsers, and phones over LAN or Tailscale. Within this model, paired
machines, private HTTPS listeners, read federation, direct SSH computer setup
as a user service, wake/push services, webhooks, read-only visitor links, and
the end-to-end encrypted device relay stay supported; the following
multi-member complexity is **retired** rather than open work:

- **Multi-member hub delegation** (spoke-to-spoke delegated Work/Code turns),
  removed from the runtime.
- **Cross-member thread moving and handovers** (moving active threads between
  hub members, Prepare to shut down, and handover continuation), removed from
  the runtime.
- **Visitor-link comment posting into threads** (visitor links stay read-only),
  removed from the runtime.
- **Roster trust migration** across rotated TLS keys
  ([Remote client authority](remote-client-authority.md#remote-client-authority-and-pairing)).
- **Boot-without-login Mac daemons** (macOS runs as a user launchd agent after
  sign-in; boot-time LaunchDaemons are retired and removed from the CLI).

Historical SQLite journal rows for retired delegation, thread-move, handover,
push-move-waiting, and hub-membership audit events remain registered as
replay-safe no-ops so existing host journals boot cleanly without quarantine,
and historical delegated thread ids continue to withhold host-wide person
memory. Existing `hub-state.json` files containing retired `acceptMovedThreads`,
`visitors.comments`, or `"comment"` visitor links strip those fields on load
without wiping the hub or its read-only links.

Existing sections below retain their anchors and document the underlying hub,
pairing, owner-device, wake, push, webhook, and device-relay mechanics.

Earlier design baseline (approved 2026-10-28; hub role, joining, phone guests,
and owner devices built): a host can act as hub, make a join code, approve and
remove members, and keep the roster; another computer can join, change its hub
grant, and leave. This works from Settings in a desktop window and from
`octant hub`, and the hub can run as a boot service. A phone can join as a
guest and reach each spoke that accepted it, and Settings and
`octant hub certificate` turn on the Tailscale certificate request, which the
listener serves to browsers beside the pinned one. Each host keeps its own owner
list; an owner device acts on a host that lists it as the host's person, with no
unlock, unless the person requires an unlock of it (maintainer decision,
2026-11-30; real-device check still owed); Confirm new members
and new-member alerts work; a window lists, confirms, and removes owners (the
roster carries each owner's unlock key, so nothing is pasted) and settles
alerts; a phone that joined with an owner code makes an unlock key and removes,
confirms, or dismisses alerts, and a passkey owner can confirm too. A remote
browser can join the hub that serves its page as a guest, with a plain or owner
code (Settings → Computers & devices → Hub); with an owner code it makes a passkey for
that origin first and keeps its identity, and it fails closed to a plain guest
when it cannot make one. A browser cannot check a pin, so it reaches only the
origin that served its page and the web app origins the hub's signed roster
names for spokes (a member's Tailscale name and port), each under its own
certificate check. The hub's page lists the members, links each spoke's own web
app, and can ask a spoke directly to admit the browser as a guest, as slice 4
records; the owner panel reads each spoke's alerts from that spoke's origin, and
acting on one still happens on that spoke's own page, where its passkey is. The
browser flow is tested with a faked authenticator and has not been run against a
real hub or a real Tailscale certificate. Nothing here has been run on a real phone, a real
passkey, or Android. An owner device's one unlock covers five minutes of
administration (the host keeps the session in memory), copies an API-key
sign-in between two spokes, reads a Code posture, and applies or dismisses a
provisioning proposal, read narrowly as slice 5 and slice 10 record; an owner can change an active local Work thread, Code thread or Code Project posture through the existing owner route, with host-local current-state checks and owner-device journal attribution. A Mac's Touch ID unlock key is built
(a Secure Enclave key made through the desktop's native helper and registered
when the Mac joins a hub, read narrowly as slice 5 records); the real Touch ID
prompt has not been run. The wake service is built (the hub's own
switch, spokes reporting opaque routine times, the Wake-on-LAN packet and signed
nudge, standbys holding the times), read narrowly as the last item of slice 8
records; it has run only between hosts on loopback with a fake socket, and a real
Wake-on-LAN wake of a sleeping Mac has not been tried. Failover is built (a named standby, member switching, stand-in,
step-down with merge-back, and promotion, which spokes that ticked Standby
follow without a person), read narrowly as the last item of
slice 7 records; it has run only between hosts on loopback, with the hub
stopped by blocking its address, never on a real network or after a real
reboot. Push through the hub is built (the hub's own switch, a spoke handing it
sealed, spoke-signed delivery requests, the hub forwarding them unchanged to the
push gateway, and a standing-in standby doing the same), read narrowly as the
last item of slice 9 records; it has run only between hosts on loopback against a
local stand-in for the gateway, never against the real gateway or to a real
phone. Direct sending is built too (the hub serves the gateway's two routes for a
phone app its person built, and sends to Apple and Google itself with the
person's own credentials), and has run only against local stand-ins for Apple and
Google, never to a real phone. Provisioning is built (the
hub's own switch, offers as data, proposals the spoke's person applies or
dismisses, and applying on arrival for three kinds), read narrowly as the last
item of slice 10 records; it has run only between hosts on loopback with fake
services behind each kind, though a real host now builds a routine offer and
checks a mirrored feed against the shared release keys. Hub-started sign-in is
built (the Sign-in grant item, a request the hub relays and a spoke's person
accepts, and one outcome word back), read narrowly as the delivery plan's
closing note records; it has run only between hosts on loopback with a fake
view of the provider's own app, never against a real provider sign-in. After this slice every delivery-plan slice up to 10 is built. Slice 11,
[messaging between members](#messaging-between-members), was added on
2026-11-07 and rebuilt to the 2026-12-08 rule. Slice 12,
[moving a thread to another member](#moving-a-thread-to-another-member), was
added the same day and is designed, not built. Slices 13 to 20, starting a
coding session on any member from one window, the hub as the front door, Code
delegation, adding a computer over SSH, telling every connected device of a
new one, and placement advice, were added on 2026-11-19; slices 13, 14 and
15 are built for directly paired computers, slice 16 is partly built (the
Act item bounds where a hub-introduced device starts threads, including the
Code start form, its Project list, checkout reads and Code turns, unticking Act
ends such a device's sessions, and a desktop window on a member lists the
hub and the other spokes as its computers, the hub bounding it by its own
Act list), slice 17 (Code delegation) and slice 19 (new-device alerts) are
partly built, slice 20 (placement advice) is built except showing the level
beside the roster, slice 18 is built for a hub, and the rest are designed,
not built
([The hub coordinates](#the-hub-coordinates-each-member-runs-its-own-work)).
What remains of slices 1 to 10 is
the maintainer's: the live checks the slices name (a real Wake-on-LAN wake, a
delivery to a real phone, a phone, passkey, and Touch ID run, a failover on a
real network, a browser against a real hub, a real Claude or Codex sign-in on a
second computer started from the hub) and Windows.
The hub uses only the Roster and Status grant items, the Owners item for
owner devices, the Standby item for naming a standby, the Wake item for the
wake service, the Push item for push, the Provision item for offers, and the Sign-in item for sign-in requests. The maintainer
asked for this design and authorized it as design-first work on
2026-10-28 (in scope for the first preview since 2026-11-06), and set its shape the same day: a running instance enabled as hub,
members paired by QR or manual code over a private network such as Tailscale,
a standby hub for failover, personal devices only, phones as guests that run
no agents, and a hub that runs as a server without the desktop app and serves
the web app to a phone or laptop over Tailscale. The maintainer settled the [decisions](#decisions) below
the same day. A rule below is in force once its
slice lands; until then each host is its own authority, paired computers
federate reads as Architecture describes, and routines are host-local.
On 2026-11-26 the maintainer added one narrow
[public entrance](#public-entrance) on the hub, for visitor links, webhook
triggers, and the person's own paired devices away from the private network,
with failover and no Octant-run service, and settled
[decisions H29 to H36](#decisions); slices 21 to 26 are built as the
delivery plan records, run only on loopback, and slice 27 is partly built: the
server side and the phone and desktop apps, with no relay through a standby.

## Outcome

A person runs Octant on their own devices, for example a Mac mini at home and
two laptops, and has a phone. The Mac mini runs the Octant server with no
desktop app open, and they turn it into the hub. Each laptop and the phone
joins by scanning the hub's QR code or typing its code, over Tailscale or the
home LAN. A phone or laptop with no Octant installed opens the hub's web app
in a browser at its Tailscale name. After that:

1. any member window or phone sees every spoke and can act on each one, within
   what that spoke allows;
2. an agent on one spoke can hand work to another spoke and get the result
   back, under the receiving spoke's own confinement and approvals;
3. every member knows every other member's private-network address and role,
   so it can reach them directly;
4. if the hub goes down, members switch to the standby hub the person chose,
   and switch back when the hub returns;
5. routines can be scheduled to run on a spoke that is asleep, and the hub
   wakes it;
6. phone notifications from every spoke go out through the hub;
7. a device the person marks as their own (an owner device) can set up and run
   any member as if sitting at it, after Face ID, Touch ID, a device passcode,
   or a passkey, so a headless hub never needs a screen or a shell after the
   first owner exists; and
8. before shutting down or restarting a computer, the person can move its
   threads to another member and carry on there, and a Code thread that cannot
   move hands over through its branch; and
9. from any member's window, a phone, or a browser that joined the hub, the
   person starts a coding session on whichever member they choose, in a
   Project on that member, and follows, steers and manages it from there, and
   an agent on one member hands Code work to another as it hands Work today
   ([The hub coordinates](#the-hub-coordinates-each-member-runs-its-own-work));
10. the person shares one thread with someone who has no Octant and no
    tailnet through a read-only visitor link that expires and can be revoked;
    the visitor follows the thread live in a browser
    ([Visitor links](#visitor-links));
11. an outside service (GitHub, a script) POSTs a signed request to a URL on
    the hub, which starts a routine on the spoke that owns it, waking that
    spoke first when it sleeps ([Webhook triggers](#webhook-triggers));
12. the person's own paired phone or computer reaches its hosts away from the
    private network through the hub, end-to-end encrypted, so the hub is the
    person's own relay ([Your own devices through the hub](#your-own-devices-through-the-hub));
    and
13. when the hub is down, the standby takes over the public entrance: no
    webhook delivery runs twice and visitor links keep working
    ([The public entrance during failover](#the-public-entrance-during-failover)).

Items 10 to 13 were added by maintainer decision on 2026-11-26; each one's
section says what is built, all of it run only on loopback.

**Not in scope (updated 2026-12-11):** members that are not the person's own
devices (teams, shared machines, other people's computers), cloud machines
Octant provisions, an Octant-run relay or tunnel, multi-member hub delegation,
cross-member thread moving, visitor-link comment posting into threads,
boot-without-login Mac daemons, and any path over the public internet except
the hub's [public entrance](#public-entrance), which the person turns on and
which serves only its closed route table. Joining, pairing, and every
member-to-member request stay on the private network.

## Terms

| Term             | Meaning                                                                                                                                                                                                                                                                                               |
| ---------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Hub              | A running Octant host (desktop or headless) with the hub role turned on. It is also a host in its own right with its own threads                                                                                                                                                                      |
| Standby hub      | A spoke the person names to take over the hub's role while the hub is unreachable. It holds a copy of the roster and wake times                                                                                                                                                                       |
| Spoke            | A computer running Octant, joined to one hub. It runs agents and keeps its own journal, files, credentials, sandbox, and approval policy                                                                                                                                                              |
| Guest            | A phone app or a browser joined to the hub. It runs no agents, has no files or Projects of its own, and acts on spokes as a paired device. It is a member of the roster like a spoke                                                                                                                  |
| Member           | The hub, the standby hub, a spoke, or a guest                                                                                                                                                                                                                                                         |
| Roster           | The hub's signed list of members; its fields are listed once, under [Discovery](#spoke-to-spoke-discovery-and-delegation)                                                                                                                                                                             |
| Hub grant        | The closed set of things a spoke lets its hub do (and a standby, when the spoke ticked Standby), chosen on the spoke when it joins and changeable only there                                                                                                                                          |
| Peer grant       | The closed set of things a spoke lets another member do to it, chosen on the receiving spoke                                                                                                                                                                                                          |
| Owner device     | A member the person marked as their own. On a host that honors owners and lists it, and that it was never paired with, it acts with the powers of a window there, with no unlock unless the person requires one of it; a device paired with a host needs neither the mark nor the unlock on that host |
| Unlock           | A signature from a key the device's platform uses only after the person proves presence (biometrics, device passcode, or a passkey with user verification)                                                                                                                                            |
| Introduction     | The hub vouching, through the signed roster, that a name belongs to an identity key and listener pin, so a receiver can check who is knocking. What the member may then do is the receiver's peer grant                                                                                               |
| Public entrance  | A separate listener on the hub with a closed route table (visitor page, visitor stream, webhook receipt, device relay, health), reached from the internet only through a front. Off by default ([Public entrance](#public-entrance))                                                                  |
| Front            | What carries internet traffic to the public entrance: the hub's built-in Tailscale Funnel switch, or a tunnel or proxy the person runs themselves (decision H29)                                                                                                                                      |
| Visitor          | Someone outside the roster who opens a visitor link in a browser. Not a member and not a guest: a guest is the person's own phone or browser (decision H31)                                                                                                                                           |
| Visitor link     | A link the spoke that owns a thread signs, letting one browser read that thread (read-only) until it expires or is revoked                                                                                                                                                                            |
| Webhook endpoint | A URL on the public entrance bound to one routine on one spoke, with a secret the spoke mints, that an outside service POSTs signed deliveries to                                                                                                                                                     |
| Device relay     | The public entrance's end-to-end encrypted channel that carries a person's own paired device to one of their hosts without the tailnet (decision H36)                                                                                                                                                 |

## What exists today

- **Each host is its own authority.** Every authority check runs on the host
  that owns the thread. A paired device holds a revocable device key and never
  exceeds host, mode, provider, Project, or thread authority.
- **Pairing.** A phone or computer pairs with a host's private listener (HTTPS
  on a LAN or Tailscale address only) by a pairing code, shown as a QR code
  and as text; both sides compare a code and the host approves.
- **Federation of reads.** A desktop window or phone keeps a registry of paired
  hosts and merges their read models client-side (`packages/client-runtime`,
  host federation registry). Credentials and mutable authority never cross
  hosts; create and mutation name one destination.
- **Paired computers.** A desktop can pair with another computer's listener and
  drive a fixed list of routes through the pinned main-process channel
  (Architecture: Security and authority, paired computers).
- **Headless hosts.** `octant server run` runs a host with no window
  (`packages/cli`, `scripts/package-headless.ts`), administered over the
  loopback channel and the `octant` CLI. The private listener serves the web
  app to an authenticated remote browser. A browser pairs only with a
  listener whose certificate it trusts, which today means a certificate the
  person pasted (for example one `tailscale cert` issued); a self-made
  certificate works only for the desktop and phone apps, which check its pin.
- **Push.** The host seals redacted notifications per phone and hands them to a
  transport that never sends until the push gateway lands
  ([Mobile maturity: delivery path](mobile-maturity.md#direct-delivery-any-host-and-hub)).
- **Routines.** Definitions, revalidation, and the scheduler live in the host
  that owns the Project. Nothing wakes a sleeping computer.

## Settled by existing specifications

These hold for every slice and are not reopened here:

- The server that owns a thread is its authority. Authority checks run on that
  host before any side effect, never in a client and never on the hub on the
  owner's behalf.
- The journal is per host. No host replays, rewrites, or becomes the
  projection source for another host's journal.
- Credentials stay in the credential broker of each host that holds them, are
  never readable by an agent, and never appear in the journal, a log, or
  diagnostics. Copying one to another host is an owner's explicit act (see
  [Shared sign-ins](#shared-sign-ins)).
- Install never implies trust or enablement. Nothing the hub sends to a spoke
  installs, trusts, enables, or elevates anything there.
- Code starts approval-gated; Plan is read-only; Work never silently becomes
  Code; an agent cannot mark a thread Done. A request that arrives from the hub
  or another member changes none of these.
- The private listener binds only private LAN or Tailscale addresses.
  Listener, pairing, and device administration need the person on the host:
  the loopback administration channel, or a device already paired with that
  host (maintainer decision, 2026-11-12; built for pairing and device administration; not built yet: the listener's own controls stay on the loopback channel, or an owner device with a fresh unlock; [Owner devices](#owner-devices)).

## Design

### The hub is a server first

Octant is server and client. The server is the authority and runs on its own;
the desktop app is one client of it, as are the web app, the phone app, and
the CLI. The hub depends on that:

- **Runs without the desktop app.** A hub is normally a headless host running
  `octant server run`. A Mac that also runs the desktop app uses the same
  server; quitting the desktop app does not stop a hub
  ([decision H13](#decisions)).
- **Background startup.** The server runs under the person's own account
  without an open window. Startup depends on the platform ([decision H13](#decisions)).
  - macOS uses the per-user LaunchAgent that `octant server enable` installs.
    After a restart the Mac is unavailable until that user signs in.
  - Linux uses a systemd user service with lingering for startup at boot.
  - Windows uses its automatic service for startup at boot.

  Only Linux needs an administrator for this. The hub commands no longer set it
  up, since nobody can turn the role on (2026-12-14): the person runs
  `sudo loginctl enable-linger <user>`, which `octant up` prints. On a Linux
  computer that still is a hub and starts at boot, `octant hub disable` turns
  the role off and prints the command that ends lingering, and
  `octant hub disable --remove-service` runs that command too. On macOS and
  Windows the flag changes nothing.
  - **Secrets at boot.** A platform's login-bound secret store (the macOS
    login keychain, a Linux desktop keyring, Windows Credential Manager) is
    not reliably open before someone logs in. So on every platform the hub
    keeps what it needs to serve in one store of its own: its identity key,
    roster signing key, listener and web certificates, and owner and member
    keys. That store is a file in the Octant data folder that only the
    person's account can read (file mode on macOS and Linux, an access list on
    Windows), on an encrypted disk ([decision H18](#decisions)). The hub's
    setup checks that the disk is encrypted and warns when it is not.
    Credentials held only in a login-bound store, such as a provider app's own
    sign-in, are unavailable until someone logs in, and the hub says which
    ones.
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
    The roster signer has a separate fixed native operation for
    `hub/roster-signing-key.pem` under that same profile boundary. Its P-256
    PKCS#8 key is at most 4 KiB, exclusively created and held with its hub
    directory until process exit. Reads and creation revalidate native
    profile/physical-directory identity, ownership and private DACLs.
    Empty, corrupt, wrong-curve, exposed or aliased keys refuse without
    replacement or permission repair. The public port retains base64url SPKI
    and SHA-256/P1363 signatures; transfer buffers are erased after import.
    Restarts and concurrent first-use preserve the existing key. Missing native
    roster storage refuses on Windows before ordinary-file operations.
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
    have no store-path mutation route. Work and Code turns on Windows follow
    [Windows below Full access](windows-confinement.md#windows-below-full-access):
    outside Strict every level below Full access runs with the provider's own
    approvals, and Strict below Full access is refused.
    The Windows foreground entry resolves the fixed native artifacts from the
    actual portable resources layout, claims the selected native profile before
    server/persistence imports, and composes its journal, usage cache, private
    authority stores, closed credential namespaces, logs and discovery ports.
    It starts the ordinary server on loopback (`apps/server/src/windowsForeground.ts`);
    which Work and Code turns it admits is the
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
    encrypted-disk setup checks and the boot service
    remain separate composition and acceptance work.
  - **The machine itself.** The hub's setup turns on starting up after a
    power failure where the platform allows it, and explains what full-disk
    encryption asks at boot. FileVault, and LUKS with a passphrase, ask for a
    password before the system starts, so a planned restart or update uses
    the platform's unattended restart where one exists (an authenticated
    restart on macOS), and after a power cut someone unlocks the machine once.
    BitLocker with a TPM, and LUKS unlocked by a TPM, boot unattended. A
    standby keeps the members working meanwhile.
  - **Windows.** The native track is active. Its private profile, owner/control,
    identity, credential and storage boundaries compose the foreground host
    described above. Desktop and Nightly consumers require their own actual
    bootstrap evidence. Boot-service installation and encrypted-disk setup
    remain separate from this foreground implementation. Work and Code on
    Windows follow [Windows below Full access](windows-confinement.md#windows-below-full-access),
    which owns their admission; storage or packaging evidence alone does not
    grant it.

- **Serves the web app.** The hub's private listener, on its Tailscale or LAN
  address, serves the same web app the desktop window shows. A phone or
  laptop with no Octant installed opens `https://<hub>.<tailnet>.ts.net` in a
  browser, joins as a guest with the hub's code, and from then on uses Octant
  in that browser.
- **A certificate the browser trusts.** A browser cannot check a pin, so the
  web app needs a certificate the browser already trusts. On a tailnet with
  HTTPS turned on, the hub (and each spoke a browser guest reaches directly) can ask the local
  Tailscale daemon for its `*.ts.net` certificate and renew it before it expires, instead of the person
  pasting one ([decision H14](#decisions)). Tailscale obtains that
  certificate from a public certificate authority, so the machine's tailnet
  name appears in public certificate-transparency logs; the hub says so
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
  self-made key, certificate, and pin do not change, and the roster's pin
  never does. One port and one listener, so pinned clients are unaffected and
  nothing new is exposed. Every Octant TLS server (`bunServe.ts`,
  `nodeServe.ts`, `relayedConnection.ts`, and the tailnet-bound public
  entrance) and every Octant TLS client (`pinnedHubTransport.ts`,
  `remoteListenerTlsNode.ts`, and `remoteServerProxyRelay.ts`) configures
  `OCTANT_TLS_KEY_EXCHANGE_GROUPS` (`X25519MLKEM768:X25519:P-256` from
  `@octant/contracts`) so hybrid ML-KEM-768 + X25519 key exchange is preferred
  with classical fallback (maintainer decision, 2026-12-12). Outbound TLS to
  third-party services and loopback HTTP behind Funnel or `cloudflared` stay
  unchanged.
- **Administration needs window authority.** Turning the hub role on, the
  listener, and the join codes are administered over the loopback channel
  (Settings in a desktop window on the hub, or `octant hub` and
  `octant listener` in a shell on it), from a device the hub's own person paired
  with the hub, which is the person there (not built yet), or from an owner
  device with a fresh unlock. A headless hub needs a shell once, over SSH, to
  turn the listener on
  and show the first join code with `octant hub join-code --owner`; after
  that the person sets it up from the browser or phone they joined as owner.
  An ordinary guest never administers the hub.

### Roles

- **Hub.** A computer that already acts as one keeps the role until its person
  turns it off, and nobody has been able to turn it on since 2026-12-14, when
  [direct pairing](#direct-computer-links) took its place. It needs a running private
  listener on a Tailscale or LAN address. The hub keeps the roster, shows the
  join code, and may run the wake service and the push sender (each its own
  switch, off by default). The hub is also its own spoke for its own threads,
  with no special authority over them beyond what it already has as their
  host. The expected hub is an always-on machine at home, such as a Mac mini.
- **Standby hub.** On the hub, the person may mark one or more spokes as
  standby, in order. A standby is a spoke whose computer can also act as hub;
  see [Failover](#failover).
- **Spoke.** Any of the person's computers running Octant, joined to one hub.
  A spoke is in one hub's roster at a time: one active hub, with standbys
  that take over the roster and coordination only while it is down
  ([decision H4](#decisions)).
- **Guest.** A phone app or a browser joined to the hub. A guest runs no
  agents, so it has no threads, Projects, files, or routines of its own and
  receives no delegated work. Otherwise it is a member like a spoke: it is in the roster,
  it learns every spoke's address and role, it follows failover, and each spoke
  decides what it may do there ([decision H2](#decisions)). A guest acts
  on a spoke as a paired device does today, and can start work on a spoke the
  same way.
  - A guest knocks on each spoke itself, with the device key it paired with at
    the hub. The spoke checks the signature against the roster entry's
    fingerprint and against its own Introduce item before it makes an
    ordinary paired device. The hub never carries a guest's request to a spoke,
    so a hub cannot admit a guest to a spoke that has not accepted it.
  - A guest's roster entry has no listener: the all-zero pin and no addresses.
    A guest is never dialled, so nothing in the roster could be pinned to it.
  - A roster entry may carry the port its listener serves on. A listener is
    not always on the default port, and a member without it cannot be reached.

Rationale: making the hub an ordinary host with a role, rather than a separate
product or service, keeps one server, one listener, one pairing protocol, and
one update path. A phone as a guest rather than a plain paired device lets it
follow failover and reach every spoke after joining once.

### The hub coordinates; each member runs its own work

Decided 2026-11-19 ([decision H24](#decisions)): a person starts and manages a
coding session on whichever of their computers they choose, from any window,
phone or browser connected through Octant. The hub coordinates the members;
it does not own their work. Designed, not built, except where a line says
otherwise.

- **What stays on each member.** The member that runs a thread is its
  authority, as [Settled by existing specifications](#settled-by-existing-specifications)
  states: its journal, its files and checkouts, its provider sign-ins and
  credentials, its sandbox and approval rules, and the final say on risky
  actions. A hub that goes away loses no member its work, and two computers
  can pair directly with no hub and get everything below except what only the
  hub provides.
- **The hub is the front door.** A device that joins the hub, or a member's
  window, learns every member through the signed roster and its
  introductions, so the person pairs once with the hub instead of with each
  computer. The device then talks to each member directly over the private
  network, as [decision H15](#decisions) settles for a browser; the hub never
  carries a session's traffic, because a hub that relayed every turn would be
  the one box whose compromise reaches every machine.
- **The hub is the directory.** Members, their roles and addresses, which
  member is online or asleep, and what each accepts (delegation, moves,
  messages, and its load level, under
  [Spoke-to-spoke discovery and delegation](#spoke-to-spoke-discovery-and-delegation))
  come from the roster and the live data beside it.
- **The hub owns the shared services.** A service a specification places on
  the hub runs there for every member: the roster and failover, the update
  mirror and other provisioning, the wake service, push, and the shared
  stores other specifications give it (artifact replicas, the to-do list's
  host). A service a specification keeps per host, such as person memory
  today, stays per host until its own specification moves it.
- **Starting a session on any member.** The new-task composer's computer
  picker lists every member the window can reach. A thread is created on the
  chosen member, under that member's rules, in one of its Projects, with its
  providers, models, and defaults, and its live turn, Needs you, and
  approvals reach the window from that member. Choosing or binding a folder
  there uses that member's own folder check, for a device the member admits
  as its person. Until the window can route a create, a create aimed at
  another computer is refused with a reason and never runs on this one, as
  [Hosts never trust each other](remote-client-authority.md#host-trust-and-platform-identity)
  requires. Built for a computer the window paired directly (slice 13): when
  the Code start screen's picker names it and its session is ready, the pane
  shows that computer's own Code start screen and threads, the paired
  browser's Code surface over that computer's session, and an open thread is
  followed by short reads through the desktop's paired-computer channel. A
  thread started there takes the same create a local start screen sends (a
  dedicated worktree when that is the Project's default, else the current
  checkout) and the first model the Project's provider policy allows. The
  chosen computer stays chosen while its session reconnects, with sending
  held until it is ready; opening a draft from one of this computer's
  Projects (its row, New coordinator) chooses this computer. A
  spoke the hub introduced is built the same way in slice 16 (below), and
  choosing a folder there and making it a Code Project is built for a device
  its own person paired (the private listener forwards `/api/folders/browse`
  and `/select` scoped to that device, refusing hub-introduced devices and
  agent grants, and the Code start form offers **Add Project from a folder…**
  and **Add several folders…** on that computer, each folder becoming that
  computer's own Code Project); **Clone from GitHub…** there clones with that
  computer's `gh` accounts into its folders and lets its host run the batch
  and make the Projects (the desktop's paired-computer channel forwards the
  GitHub profile, catalogue and clone routes but no GitHub sign-in route; see
  [Workspace: GitHub repository onboarding](workspace.md)); image attachments
  there are not built yet.
  The [new Code draft's computer menu](start-screen.md#new-thread) checks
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

  A [Code move review](code-worktrees.md#moving-an-idle-code-conversation)
  can open the same setup with both endpoints fixed. The direct pairing
  must independently allow setup. A move grant alone confers no clone rights.
  A desktop window can also bootstrap an existing local Code Project onto
  another paired computer where the window acts as that computer's own person
  ([decision H28](#decisions)): one modal inspects the local repository's
  `origin` remote (deriving normalized SSH and HTTPS URLs and refusing unsafe
  protocols such as `file://` or `ext::`) and copyable plain gitignored files
  (excluding whole ignored directories such as `node_modules/`, OS metadata
  junk such as `.DS_Store`, `._*`, `Thumbs.db`, and `desktop.ini`, symlinks,
  and `.git/**`, with 0 files selected by default and explicit warning badges
  on files matching secret-guard patterns), lets the person edit the target
  folder (defaulting to `~/<repo>`), clones non-interactively on the receiving
  computer directly over the pinned paired session (never via the hub, hooks
  and templates suppressed, `BatchMode=yes` and `StrictHostKeyChecking=yes` for
  SSH, refusing non-empty existing folders), binds the cloned folder as a Code
  Project via a one-time binding receipt, and copies only the explicitly ticked
  ignored files afterwards with `sha256`, byte/count caps, symlink-free path
  checks, and `mode & 0o777` permissions (keeping the cloned Project and
  reporting exact failed paths on partial copy). Hub-introduced devices without
  host-person standing and agent grants are refused on every route. Built,
  verified with automated unit/route/component tests; two-machine live smoke is
  owed as a maintainer check.
  The window also lists every directly paired computer's active Code threads
  under "On your other computers" in the Code sidebar, and what those
  computers hold for the person in the Inbox and under Needs you on Home,
  each read over that computer's session every 15 seconds while the window
  is visible (slice 15). A row opens its thread in that computer's Code start
  screen, where it is answered. A computer that stops answering keeps its
  last rows in the sidebar, marked not connected and not openable, and only
  its cached titles in the [Inbox](decision-inbox.md#finding-a-decision). The
  Computer filter decides which computers the sidebar lists.

- **Connections map and watching threads before direct pairing**
  ([decision H37](#decisions); built, maintainer decision 2026-11-28).
  Settings › Computers & devices shows a visual connections map and a full
  keyboard-accessible list equivalent derived from this computer, this window's
  federation registry, the hub roster, and what Octant Connect says about the
  account's computers.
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
    The hub is never a transport path. The trust reason is **Paired by you** or
    **Introduced by the hub**, such as `Introduced by the hub · Tailscale`.
  - Unconfirmed members stay visible as unconfirmed: a member that refused this
    window with `guest-not-confirmed` shows `Waiting for that computer to
    confirm you`, and a member held locally under Confirm new members shows as
    unconfirmed.
  - The list identifies two other computers in the same roster as
    `Both in the hub`. The map only draws this device’s own connections.
    Shared membership alone says nothing about a working link between peers.
  - Dragging or selecting multiple computers opens a review per pair. Two
    other directly paired hosts can each approve the selected direction
    through their own owner session. An introduction offers direct pairing
    first. Nothing is granted by selecting computers.
  - Threads on reachable hub-introduced computers open directly over this
    window's session to that computer (never relayed through the hub or an
    intermediate computer). When the window does not act as that host's person
    and the thread's Project is not named by that member's `Act` item (or the
    hub's Act list), the thread opens read-only with a **Watching** bar and
    **Connect to reply**, hiding the composer, approval prompts, and Stop
    controls while the host still refuses mutations. **Connect to reply** opens
    ordinary direct pairing verified against that computer's origin and
    certificate pin (with comparison code and approval on the destination
    computer); on approval, the direct record replaces the hub-introduced one,
    the session reopens, and the same thread stays open. On denial,
    cancellation, or mismatch, the window stays Watching.
  - **Residual risk (accepted 2026-11-28):** with `Act` unticked (or for
    Projects not named in `Act`), a hub-introduced device can still list and
    read Code threads and transcripts on that member over its direct session,
    while every mutation (start, send turn, answer approval or question, Stop,
    and port forward) is refused.
- **What a hub-introduced device may do.** A device the member's own person
  paired acts as that person there. A device that only the hub introduced acts
  within the member's **Act** hub-grant item: the Projects it names, and
  there three things: starting threads (Code included), answering their
  approvals and questions, and Stop (maintainer decision, 2026-11-20); never
  more than the member's own level allows. The item also grants a port
  forward for the Projects it names: such a device may forward the port of a
  running server of a thread in such a Project (that thread's Local servers
  row, or its Running services row), and no other port (maintainer decision,
  2026-11-21). Approvals stay on the member, as
  [What the hub may do on a spoke](#what-the-hub-may-do-on-a-spoke) says.
  Built for starting threads (slice 16): while a host is a hub member, a
  device only the hub introduced starts a Code or Work thread there only in
  a Project the member's Act item names, read at each start, so unticking
  Act or a Project refuses the next one with a sentence; a Code or Work fork from
  such a device is refused, because its Project is its source's and the
  route does not read it. The hub settings name those Projects under Act,
  offering only Code and Work Projects because Chat starts never read Act;
  `octant hub grant` keeps the Projects already named and cannot name new
  ones, so a headless member names them from a window. A
  host in no hub keeps its own rules for such a device. Unticking Act also
  ends every open session of the devices the hub introduced on that member
  (maintainer decision, 2026-11-20); they stay paired, so a new session opens
  under the rules then in force and its next start is refused. Built for
  answering and Stop: while a host is a hub member, such a device answers a
  Code or Work thread's approval or question, and stops its turn, only when
  the thread's Project is one the member's Act item names, read at each
  request; unticking Act or the Project refuses the next answer or Stop with
  a sentence that names what was refused. This holds on every route that
  answers or stops: a Code thread's approval and question answers and its
  Stop and Stop now, a Work request's answer or dismissal and a Work turn's
  Stop, a harness thread's approval and question cards, and the MCP tool and
  Browser prompts of a Code or Work thread. A thread the route cannot find
  names no Project and is refused. A local window, a device the member's own
  person paired, an agent grant's session, and a host in no hub keep their
  own rules and never read the Act item. A refusal of an answer or a Stop
  says which action was refused (maintainer decision, 2026-11-21). Built: on a
  member and on the hub, each refusal (unticked Act, a member out of its hub,
  a Project the Act item or the hub's list does not name) names the action it
  refused. Built for port forwards: such a
  device names the thread's listed server, never a port; the member checks
  the Act item for that thread's Project and observes the server as it would
  for a grant, takes the port from what it saw, and checks both again at
  every connection, closing the forward when Act no longer names the Project
  or the server no longer holds the port. Any other port is refused with a
  reason. The forward stays on the private listener, lasts an hour, and is
  journaled with the thread and Project ([Architecture: port
  forwards](remote-server-access.md#local-servers-proxy-sessions-and-port-forwards)); a device the
  member's own person paired still forwards any port, an agent grant none,
  and a host in no hub forwards nothing for such a device. A desktop window
  offers Forward port on a hub member's Running services only for a server
  in a thread; a paired computer's thread view lists that thread's Local
  servers with Open in Octant and Open in browser, but offers no Forward port
  there yet. Built (slice
  16): a desktop window on a member, or on the hub, lists the hub's other
  spokes and standbys as its computers. The window makes a device key of its
  own; its host asks the hub to list that key as a guest (the hub's own
  window, or a spoke's signed request naming its own window), named for the
  member whose window it is; and the window then asks each member, directly
  over the private network, to admit it, as a phone that joined does. Each
  member issues its own device and session, so no credential is shared
  between members, and the hub carries none of that traffic. The member
  holds the window to its Act item because the hub, not its person,
  introduced it, unless the member lists the window's computer as an owner
  and the window presents that computer's note
  ([An owner computer's desktop window](#an-owner-computers-desktop-window)).
  The desktop pins each member from the roster its own host
  names, never from the window, and a computer the person paired directly
  stays theirs. A member the roster drops leaves the window's list at its
  next read (on opening and every five minutes), and its device there is
  revoked with the roster; a member's window leaves the roster with that
  member, also when a standby removed that member and handed the removal
  back, and a newer window of the same member replaces the older one. A
  window guest the hub removed is not listed again when that window asks
  next. A member the person removes or revokes from the window's own
  computer list stays off it, though the roster still lists it: the window
  records the dismissal and its roster reads skip that member until the
  window leaves the hub or the person pairs it directly. When the hub
  re-admits the window under a replacement credential, previews and port
  forwards to that host sign with the replacement, not the credential the
  window first used there.
  A member's window is listed on the hub without a second approval, because
  the hub's person already approved that member, and every spoke still raises
  the new-member alert for it (its name, role, key fingerprint, and Remove),
  as for any member a roster adds (maintainer decision, 2026-11-21). The
  window is admitted on each spoke through the guest path, which adds the
  address of the connection it is admitted over to that guest's alert, so
  the alert carries its private address; the roster itself lists no address for a guest.
  The hub, which lists the window without its person approving it, tells
  its own connected devices too: when it gives a member's window its first
  device, it raises the direct-pairing alert for that device, with the
  roster's name for the window, the private address the window was admitted
  over, its key fingerprint, and Remove, which revokes that device on the
  hub so the window is not given another; a phone paired with the hub is
  pushed as for a direct pairing. A device replaced after it expired or the
  listener moved is the same window and raises no new alert.
  A device signs in only at the listener origin it was registered at, so
  when a spoke's or the hub's listener has moved, the window's next ask is
  given a new device at the current address and the old one is revoked, as
  for an expired device; a device the person revoked stays refused.
  Built for starting a Code thread from such a device: the member lists it
  only the Code Projects its Act item names (the Projects bootstrap and
  search), holds the start's checkout preparation and remote read to the
  same item, and holds a Code turn, the new thread's first message included,
  to it, each refused with the action's sentence (`send turns` for a turn).
  A paired browser and a desktop window's paired computer show such a device
  the Code start form with those Projects alone, never Add Project from a
  folder, and none when the item names no Code Project; a Project whose
  default is Full access starts at Ask first, since such a device may lower a
  thread but never raise one. Work turns in an existing thread (start, rewind,
  attachments, and Stop) and Chat threads (creates, turns, stops, question
  answers, moves, settings, and attachments) are held to the Act item as well.

  **The hub as one of a member window's computers** (maintainer decision,
  2026-11-21). A spoke's or standby's window also lists the hub, marked
  **hub** and Through the hub; the hub's own window does not list itself. The
  window asks the hub for a device directly, as it asks each spoke, and the
  hub admits only a window guest a spoke or standby asked it to list (the
  roster lists it with the key it presents, and the request is signed with
  that key); the hub's own window, a phone, and every other guest keep their
  own rules. The device carries no person's approval on the hub, so unless
  its note makes it the person there
  ([An owner computer's desktop window](#an-owner-computers-desktop-window)),
  the hub holds it to its own **Act list**: the Projects on the hub its person ticks
  under **Projects a member's window may work in** in Hub settings on the
  hub, the same checklist a member's Act item shows. Such a window starts
  threads, answers approvals and questions, and stops turns on the hub only
  in a Project that list names, read at each request exactly as a member
  reads its Act item, so taking a Project off refuses the next request with a
  sentence naming the action. With none ticked, the hub is still listed and
  nothing can be started there. Every route that holds a hub-introduced device
  to a member's Act item holds it to the hub's list on the hub. The list is
  changed only from a window on the hub, journaled with its principal (never
  the Projects), and kept when the hub role is turned off and on again. The
  window's device on the hub leaves with its roster entry, with the member it
  belongs to, when a newer window of that member replaces it, and when the
  hub role is turned off, since no list bounds it then; a device the
  person revoked stays revoked across turning the role off and on, so the
  window is not given a new one. A standby promoted to hub keeps the
  roster's window guests without knowing whose each is, so the member whose
  window asks again names it there. A revocation the device pairing cannot
  take yet waits on the pending list, as a spoke's does. The hub carries only that window's own session with the hub. Built,
  with a loopback smoke: the window lists the hub labelled hub, starts,
  answers, and stops there only in a Project the hub's list names, sees the
  hub with nothing to start when none is ticked, loses its hub device when
  the hub role is turned off, and every spoke and the hub's own devices
  alert on the window.

  Rationale: the hub was first left out of a spoke window's computers because
  it had no Act item of its own to bound a device it introduced to itself.
  The hub's own Act list gives it one, read the same way, so the hub is held
  to exactly what its person ticks and never more than a member would allow.

  Rationale: a spoke asks the hub to list its own window without the hub's
  person approving it again, because the hub's person already approved that
  member, the window is that member's person at that member, and every
  member that admits it still holds it to its own Introduce and Act items;
  the alternative, a join code per window, would ask the person to pair each
  window with the hub by hand, which is what the front door removes.

- **A computer without Octant.** A server the person reaches only over SSH
  is a [server Project](server-projects.md), not a member. Adding a computer
  as a member over SSH, without visiting it, is [decision H26](#decisions).

Rationale: Octant's authority, journal and credentials are per host, and a
coding session needs the files on the machine that runs it, so putting the
threads on the hub would rewrite replay, credentials and approvals and stop
every member when the hub is down. A coordinator that is the front door,
directory and owner of shared services gives one place to connect without
that cost.

### Joining: a member adds only the hub

Joining reuses pairing. It runs on the joining member:

1. On the hub, the person chooses **Add a device**. The hub shows a join code
   as a QR code and as text, with a short lifetime, as pairing does today. The
   code carries the hub's listener origin on its private-network address and
   its listener pin.
2. On a laptop, the person chooses **Join a hub** in Settings, or runs
   `octant hub join <code>`, and scans or types the code. On a phone, they
   scan or type it in the app's add-computer flow. The member must reach the
   hub's listener over Tailscale, a similar private mesh, or the same LAN;
   joining never goes through a relay.
3. Both sides show the comparison code; the person approves on the hub.
4. A spoke then shows the **hub grant** screen (below) with the roster entry,
   Introduce, and Owners ticked and everything else off, and the person
   chooses what the hub may do. If Owners stays ticked, the same screen lists
   the current owner devices and the person confirms them there
   ([Owner devices](#owner-devices)). A
   guest has no hub grant to choose, because there is nothing on a phone the
   hub can act on.
5. The member records the hub's identity key and listener pin, and receives
   the roster. For a spoke, the hub becomes a paired principal of a new kind
   `hub`, whose authority is exactly the hub grant; the spoke is a paired
   device of the hub.

A joining spoke needs its own private listener running with a certificate the
host made itself, as the hub does, so the hub can pin it. The hub and the spoke
each refuse to join or act while their listener is off, not on a private
address, or without a pin. Rationale: the join code carries the hub's pin, and
the hub reaches the spoke back only over a connection held to the spoke's pin.

After joining, members talk to each other on four signed routes on the private
listener: `/api/hub/join`, `/api/hub/leave`, `/api/hub/roster`, and
`/api/hub/status`. Each request is signed with the sender's host identity key
over its method, path, body hash, time, a nonce, and the recipient's member
id. The receiver accepts only the key the sender joined with, refuses a time
more than two minutes from its own clock, and refuses a nonce it has seen.
A request signed this way makes the hub a principal of kind `hub` on that
route and nowhere else; it never becomes an ordinary device principal and
carries no window capability. Rationale: a signature over the whole request
stops a change, a replay, or a forward to another host.

Leaving and removal:

Peer grants run in two directions, and the rules below name them. Grants
**held for** a member are the ones other spokes gave it. Grants **given by** a
member are the ones it gave other members on itself.

- **Leave** (on the member) revokes the hub principal, drops every grant given
  by the member, and forgets the roster. It also tells the hub, when the hub is
  reachable, so the hub drops the member from the next roster. A spoke's
  threads, Projects, and credentials are untouched. From the moment Leave
  starts, the spoke admits no more guests, and it revokes every guest device it
  holds when Leave ends. A device it cannot revoke yet, because the private
  listener has not started, is kept on a pending list on disk and revoked as
  soon as the listener's device pairing exists.
- **Remove** (on the hub) revokes the member's device on the hub and drops it
  from the roster.
- **Every spoke drops the grants held for a member** when it sees a newer
  roster without that member, whether it left or was removed. It keeps them
  while the hub is merely unreachable ([decision H3](#decisions)).
- **A removed spoke keeps the grants given by it** until it revokes them or
  sees itself missing from a newer roster; the hub cannot reach into the spoke
  to revoke them.
- Every join, grant change, leave, and removal is journaled on the host where
  it happened, with its principal.
- **An agent forgets a computer** with `octant_environment` `forget`, naming a
  computer from `octant_agents` `capabilities`. For a direct link the host
  ends its current outgoing link and associated grants with the same
  version check as Revoke. A missing, expired or already revoked outgoing
  grant cannot fall back to an older introduction. Window pairings and
  phones are separate. For membership alone it does what the person's own
  action for that computer does on its host, with no card: on the hub, Remove;
  on a spoke, for the hub itself, Leave; on a spoke, for a computer only the
  hub introduced, what Remove on that computer's alert does (the spoke ends
  every grant it gives the member, revokes its guest devices, and keeps it out
  while the roster lists it; the roster stays the hub's). Each is journaled by
  that action as this host's window, and `environment.computer-forgotten@1`
  names the thread whose agent did it. Plan refuses it and Strict asks, as for
  any change through Octant's own tools. A thread that works for another
  computer (one that computer's agent started here, a helper it delegated
  here while the delegated turn runs, or a thread that moved in limited to it;
  once the delegated turn ends, the person's later turns there act for this
  computer, and a turn that cannot be read counts as running) is refused `forget` and
  `link`; that refusal applies with Strict off and protects the hard line
  "Authority is checked on the host before any side effect", because such a
  thread acts under that computer's grant here, and no grant lets another
  computer change whom this one trusts. A computer paired directly with a
  window, outside any hub, is held by that window's client rather than by the
  host, so an agent cannot list or forget it; the person unpairs it in
  Settings. A phone in the roster is no computer either: an agent is never
  shown one, and the person removes a
  phone in Settings.

### Adding a computer over SSH

A local window or directly paired device can install a signed headless
build on a registered SSH server. The owner approves installation,
user service startup, the private listener and identity verification.
No hub, membership, pairing ticket or local listener is required. The
result is an independent computer. Pair a client or authorize a direct
link separately. Earlier installations retain their recorded relationships
until explicitly changed.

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
its own person paired, journaled as that device. A device the hub's roster
introduced, a device whose pairing the journal does not prove, an agent grant
and a routine are refused before anything is read.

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
target and the address, never a join code, ticket, comparison code or private key,
and no credential is copied to the server.

**Update.** A server this computer made an Octant computer (the journal holds
a verified install or historical join, and no removal since) offers **Update** and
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
An earlier group install still needs its original roster approval.
It then journals the request and runs over the same
connection:

1. **Copy** and **Verify**, exactly as the install does.
2. **Drain.** As the person chose (maintainer decision, 2026-11-19). **Wait**
   runs `octant server drain --wait <minutes>` from the installed copy: the
   member refuses every new turn and routine run at once, lets running turns
   finish, and answers `drained` once none runs or `timed-out` with how many
   still run when the wait passes
   ([Architecture: draining before an update](host-lifecycle.md#draining-before-an-update)).
   Then `octant server stop`; a turn still running is stopped then, and the
   step says how many were. **Stop now** runs only `octant server stop`.
   Either way the member's owner stops gracefully and the turns the stop cuts
   off continue by themselves once it starts again (restart continuation).
   When the drain or the stop fails nothing is swapped: Roll back lifts the
   drain and starts the member on the version it runs, and the attempt's
   copied build is removed from the member. Octant never stops a
   member asked to wait without that wait first; a member whose installed CLI
   cannot drain fails the step and is rolled back, and the person can update it
   with Stop now. A routine run waiting for provider capacity, a due thread
   wake-up, and a usage-limit continuation are held rather than refused while
   the member drains, and are offered again once it lifts or the member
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
   (`/api/remote/hello` with a fresh nonce) over its connection pinned to the
   member's listener, found by the address and port the install recorded, and
   believes it only when the recorded identity key signed it and the host ID matches. The update is confirmed when the hello names the installed
   version and its protocol range covers this computer.

**Roll back.** After a failed drain or stop, a failed swap that left the
previous version current, a swap at the same store version whose new service
did not start, or a confirmation that fails because the hello does
not come within two minutes (the health check), is not signed by the member's
key, names another version, or has a protocol range that does not cover this
computer, the **Roll back** step points `current` at the previous version
again, lifts the drain with `octant server drain --lift` when the member was
asked to wait and nothing was swapped, starts it, deletes the refused
version so the update can be tried again, and reads the member's signed hello
again over the pinned connection — succeeding only once the restored
version answers, signs its hello with the member's own key, names the previous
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
only if ticked) and what stays (the data folder, with the member's threads,
settings and keys, unless ticked; the server stays registered here). The one
confirmation journals the request and runs:

1. **Verify computer identity.** Check the SSH listener and pinned
   signed hello again before touching the service. Leave other pairings
   and links alone. Only a historical group install takes the following
   **Leave** step instead. Run `octant hub leave` on that member. When it cannot (its service
   may be stopped), or the hub still lists it afterwards (the command exits 0
   even when the hub did not hear it), this hub removes it from its roster
   instead. Both the check and the removal use the hub member identity the
   join step recorded (read from the roster right after the join the SSH
   connection approved), never the listener address, which another member
   may hold later. A member whose join recorded no identity is never removed
   by address: its leave counts only when no member is listed at its old
   address, and otherwise the step fails and the sheet asks the person to
   remove it from the hub's members. A retry after that cleanup counts the
   member's `not-a-spoke` answer (it already dropped its link) as left,
   because its old address is gone; an SSH or CLI failure never counts.
   Removal is refused before any step while this computer's hub role is off
   and the roster still lists the member: an off hub keeps its roster but
   never changes it, so the person turns the hub on first. Both this check
   and the leave step read that kept roster, by identity or, for a member
   whose join recorded none, by listener address; only a signed hello needs
   the role on.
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

- Joining a hub from a computer that is only a member: the ticket is approved
  on the hub, and the owner routes offer no pairing approval, so a member's
  window refuses with a sentence and the person uses the hub's window.
- Pairing the server with this computer when there is no hub: the paired
  computer's claim lives in the desktop app, not in the server, so a computer
  with no hub role refuses with a sentence.
- Starting a Mac at boot with no login; the sheet says so.
- Offering Wait only to a member whose CLI can drain: an older member fails
  the Drain step and is rolled back.
- Rolling back after a confirmed swap that migrated the store, which needs a
  store restore on the member; the sheet names the backup instead.
- Updating or removing a member from a computer that did not install it, or
  whose install record is gone.

Rationale: the SSH login is the person on that machine, so the install needs
no new credential and copies none; the comparison code read over that pinned
connection is what lets the confirmation also approve the join without a
second trip to the hub, and a code that does not match means another party
claimed the ticket.

### What the hub may do on a spoke

The hub grant is a closed list. Each item is off unless the table says it is
ticked by default, the person on the spoke can change every item, and the
spoke checks it on every hub request. A standby hub acting as hub uses the
same grant, except Status and Usage (below), only on spokes that ticked
Standby:

| Hub grant item | Lets the hub                                                                                                                                                                                                                                                                                                                                                         |
| -------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Roster         | The hub's signed list of members; its fields are listed once, under [Discovery](#spoke-to-spoke-discovery-and-delegation)                                                                                                                                                                                                                                            |
| Status         | Read host resources, running threads' titles and states, waiting approvals (count and kind), and update status, the same read a paired device has                                                                                                                                                                                                                    |
| Introduce      | Introduce other members to this spoke; each becomes a full member here (decision H2). Ticked by default                                                                                                                                                                                                                                                              |
| Wake           | Hold this spoke's routine wake times and wake it (see [Wake service](#wake-service))                                                                                                                                                                                                                                                                                 |
| Owners         | Let the person's owner devices, and an owner computer's desktop window, act on this spoke as the person (see [Owner devices](#owner-devices)). Ticked by default                                                                                                                                                                                                     |
| Standby        | Let a standby hub the person named use this same grant, except Status and Usage, while it stands in for the hub (see [Failover](#failover))                                                                                                                                                                                                                          |
| Push           | Receive this spoke's checked v2 phone notifications and send them directly to Apple and Google through the hub's push sender                                                                                                                                                                                                                                         |
| Provision      | Offer configuration (below). Every offer lands on the spoke as a proposal the person on the spoke applies, unless the person turned on auto-apply for that kind of offer ([decision H5](#decisions))                                                                                                                                                                 |
| Sign-in        | Ask this spoke's person to sign in to a provider account on this spoke. Nothing starts until a person on the spoke accepts; the hub learns one outcome word (see [Shared sign-ins](#shared-sign-ins))                                                                                                                                                                |
| Act            | Act on the spoke as a paired device would, within the Projects the person names: create threads, send turns, answer questions. Approvals stay on the spoke (below)                                                                                                                                                                                                   |
| Usage          | Read the spoke's provider plan-limit readings, the windows its own Limits view shows, through `GET /api/hub/usage` (maintainer decision C, 2026-11-26; optionally carrying non-secret provider display names and driver kinds for pooled Limits display, aggregated by the hub's local window via `GET /api/desktop/hub/usage`). Never a credential, thread, or cost |
| Public         | Hold this spoke's visitor-link grants and sealed webhook secrets, and carry visitor traffic and webhook deliveries between the [public entrance](#public-entrance) and this spoke. The spoke still checks every fetch and owns every run (built, run only on loopback)                                                                                               |
| Relay          | Carry this spoke's own paired devices to it through the public entrance as ciphertext the hub cannot read ([Your own devices through the hub](#your-own-devices-through-the-hub); built, run only on loopback)                                                                                                                                                       |

**Status and Usage stay with the hub itself.** A standby standing in uses
the spoke's grant for what keeps the network running (the roster, wakes,
push), but it may not read `/api/hub/status` or `/api/hub/usage`: both
answer only a request signed by the hub the spoke joined, even when the
spoke ticked Standby. This is a deliberate narrow reading of the Standby
item (maintainer decision, 2026-11-26): what a spoke's threads are doing and
which provider accounts it holds are not needed to stand in, so a standby
that is compromised or wrongly promoted learns neither.

**Direct setup offers** require an explicit offer grant on the sending
computer and a matching receive grant on the destination. The sender also
turns on Send setup offers in Settings or with `octant setup on`. Start with
`octant setup status` to see eligible targets, sent offers and incoming
proposals. Pick a computer in Settings for stable or preview, or use
`octant setup offer <computer-id>` with the supported offer shapes below.
Every direct offer names one computer. A group broadcast skips any computer
with a direct decision, including a revoked one.

The private signed setup route checks the immediate peer and current
permission. The receiver sees the sender's name, reviews the proposal
locally and uses Apply or Dismiss. The equivalent commands are
`octant setup apply <id>` (add `--project <id>` for a routine) and
`octant setup dismiss <id>`. An automatic action needs its own opt-in for
that sender on that link. The eligible kinds, local safeguards,
expiration and inbox limit below also apply here. A changed grant invalidates
its pending proposals. Even with Strict off, only the chosen computer under
the original grant may fetch an offered feed. Check the local release
signature and the receiving grant again before changing channel. Withdrawing
an offer with `octant setup withdraw <id>` stops its mirror. Turning the
switch off clears the outgoing offers and mirrors on this computer. Neither
action retracts data already delivered. Keep sent and received state separate
from membership across restarts.

**Existing group provisioning** offers are data with closed fields, never code paths, served
behind the hub's own window-only switch (`octant hub provision on|off`,
Settings › Computers & devices › Hub, off by default; turning it off forgets offers and stops any
mirror). Only the hub offers (never a standing-in standby, peer, or guest),
and a spoke without **Provision** ticked refuses `provision-not-granted`.
Supported offers include an update channel (the hub may mirror the signed
update feed, verified via `@octant/host-runtime`'s release public keys—desktop
maintains a test-verified copy, though the desktop updater does not read the
mirrored feed yet; the candidate channel is followed only by a spoke already on
it), an agent profile without secrets (refused if it asks for Full access
or a remembered permission), a model endpoint row without secrets (HTTPS only,
no key field, user/password/query/fragment, or credential-shaped free text;
created switched off requiring the person's key), and a routine definition.
Proposals lapse after seven days, a spoke holds at most 32, unsupported kinds
refuse `kind-unsupported`, and unticking **Provision** drops them. Apply and
Dismiss run via loopback window routes or an owner device with an unlock or
administration session (`owner-unlock`; no Settings row or phone screen yet).
Auto-apply ([decision H5](#decisions)) covers only update channels and
secret-free profiles. Endpoint rows and routines always ask. A legacy
plugin offer cannot install a package or skill, even with auto-apply enabled.
Applying a routine binds it to an active Work Project on the spoke
(`octant hub apply <id> --project <id>`; Code routines refuse
`kind-unsupported`), uses the first approval-gated Work profile and Work
default model, and journals it paused from its first event under the host's own
scope. Settings makes stable/preview channel offers while `octant hub offer`
makes all kinds; the desktop bridge allow-lists the six provisioning
operations, and the journal records offer/proposal/apply/dismiss/refusal with
reason words only, never offer text.

**What a spoke always keeps**, whatever the hub grant says:

- its files and checkouts, which the hub never reads except through a thread
  or tool read the spoke authorizes like any paired device's;
- its credentials (provider sign-ins, API keys, SSH identities, Keychain
  items), which leave the spoke only when an owner copies one
  ([Shared sign-ins](#shared-sign-ins));
- its sandbox, confinement posture, and approval policy, which the hub cannot
  set or loosen;
- the final say on risky actions: a Full access posture, a remembered "always
  allow", a Code approval, a Work-to-Code promotion, a credential copy, and a
  pull-request merge are each decided only by a person: on the spoke's local
  window or on a device paired with that spoke (maintainer decision, 2026-11-12;
  not built yet: today on an owner device with a fresh unlock, though no unlock
  reaches a merge yet (2026-12-28), or, for approvals, on a member the spoke
  accepted for that); never by the hub principal, a peer, a routine, or an
  agent;
- its own membership: only the spoke joins, and only it, locally or from an
  owner device with a fresh unlock, leaves or changes the hub grant.

Rationale: the hub is a convenience the person can lose without losing any
machine. If the hub could hold credentials or approve, compromising the one
always-on box would compromise every machine, which is the failure a
self-hosted control plane most needs to avoid.

### Owner devices

All members are the person's own devices, so the person should be able to do
from their phone or laptop what they could do sitting at any of them. An
**owner device** is a member the person marked as their own; it has the powers
of a window on every host that honors owners and lists it.

**An owner device acts as the person, with no unlock** (maintainer decision,
2026-11-30). A host judges a device its roster introduced as its own person
when all of these hold, read from the host's own state at each request:

- the device's member is on this host's own owner list;
- the key of the device registration this host made is the identity key that
  list pins, so a roster that later names another key for the member leads to a
  device the list does not name;
- the roster the host holds still lists the member, and not as the hub or a
  standby;
- on a spoke, the hub grant ticks Owners;
- the person does not require an unlock of that device (below).

Such a device is then what a device paired with this host at Full is, on every
product route: it raises a thread to Full access and starts one there, merges,
answers approvals, holds the Browser, writes to terminals, changes settings and
provider keys, and revokes devices and pauses remote access. It holds no access
level: it is the person or it keeps the hub grant. One rule
(`PersonDevices.isPersonDevice`) answers for every part of the server, so no
part judges it as the person on one path and as a guest on another. Removing
the owner, unticking Owners, a roster that drops the member, or requiring an
unlock ends the standing at the next request, and ends the sessions the device
had open as the person; it stays paired and signs in again under the rules it
has now. Rationale: every member is the person's own device, the person
confirmed this one on this host by name and both fingerprints, and an unlock
for each action stopped nobody but the person. A device paired with a host
already had this reach; an owner device now has it on each host that lists it.
Trade-off: one compromised owner device reaches every host that honors it. The
person marks as owners only the devices they drive from, and revoking a
device, pausing remote access and Require an unlock are the remedies.

**Require an unlock** is the person's choice for one owner device on one host,
off by default. While it is on, that device is not the person on the product
routes there: it keeps the hub grant, and acts with a window's powers only
through the owner routes, under the unlock ladder below (one fresh unlock for
one action, or the five-minute administration session). It is for a phone that
someone else could pick up. A window on the host sets it in the owner list
(Settings › Computers & devices › Hub), and so does an owner on that host's list
with its own fresh unlock, which an open administration session never
replaces: a device cannot lift its own requirement without the person
present. Each change is journaled as `owner-unlock-required-on` or `-off`.
An owner device reads a host's owner list (names and key fingerprints, never
a key) with `GET /api/hub/owner/owners`, a read that asks for no unlock and
that only an owner on that list is answered. The phone shows each computer's
owner devices with this switch in its Settings, the hub's own computer
included. An owner browser shows them for the computer whose own page it is
on, because its passkey belongs to that one origin; no other computer is asked
from there. A switch shows what the computer last said, so a refused or
cancelled unlock leaves it as it was. The hard line it protects when on is
none of Octant's own: it is a setting the person chooses, so it is off by
default.

A device paired with a host, which that host's person approved from a party
the host already trusted, is the person on that host and holds what a local
window holds there with no owner mark and no unlock (maintainer decision, 2026-11-12;
[Architecture: Remote clients](remote-client-authority.md#remote-client-authority-and-pairing)). That
holds at the Full access level, the default; a device the person paired at
Approve and steer or Read only is held to that level instead (maintainer
decision, 2026-11-22). Pausing remote access on a host refuses its paired
devices and outside agents: only the member-to-member routes between the
person's own computers keep working.
The unlock keeps meaning where the hub's own rules need the person present:
the owner list and its changes, the unlock requirement, confirming new
members, failover and standby promotion, a thread move's ticket, and
everything an owner device does while the person requires an unlock of it.
The unlock ladder below gates those and nothing a paired device, or an owner
device acting as the person, may do on the product routes: not Full
access, merge, approval answers, the Browser, terminals, provider keys, or
administration. A member a host accepted from the roster that is not on its
owner list is not the person there; it keeps its peer or guest grant.

- **Each host keeps its own owner list.** A host honors only the owner
  devices on its own list, each recorded with its identity key and unlock
  key. The hub's roster may show who the owners are, but an owner mark in the
  roster never adds anyone to a host's list, so a compromised hub cannot
  create an owner.
- **The first owner.** On the hub: in a desktop window, or by making the join
  code with `octant hub join-code --owner` in a shell on it; the member that
  joins with that code is the hub's first owner. On a spoke: when the spoke
  joins with Owners ticked, the person confirms the listed owner devices in
  the spoke's own window or `octant hub join` prompt, by name, identity-key
  fingerprint, and unlock-key fingerprint.
- **Adding later owners.** A host adds an owner to its list only when a
  window on that host confirms it, or when a device already on that host's
  list approves it with a fresh unlock that names the new device's
  identity-key and unlock-key fingerprints. Removing an owner works the same
  way. Each change is journaled on the host.
- **Which hosts honor owners.** Each spoke chooses at join, as the hub grant
  item **Owners** ("let my owner devices act as if they were here"). It is
  ticked by default, because every member is the person's own device, and
  can be unticked for a machine that should only ever be run in person
  ([decision H16](#decisions)). A spoke that honors owners still checks
  every owner request itself.
- **The unlock key.** When a member becomes an owner, it makes a second key
  that its platform uses only after the person proves presence: Face ID,
  Touch ID, or the device passcode on a phone (a Secure Enclave key, or an
  Android Keystore key that needs user authentication); Touch ID or the login
  password on a Mac; a passkey with user verification in a browser. The
  private key never leaves that hardware. The public key reaches the hub when
  the device joins with an owner code, and the hub's signed roster carries it
  on that member's entry. A host copies it into its own list only after its
  person, or an owner already on that list with a fresh unlock, confirms the
  device by name and both fingerprints (the two ways above that add an
  owner); a device cannot register its own unlock key on a spoke.
- **Using it.** A request on the owner routes that needs window authority
  carries the unlock key's signature over a fresh host challenge and the
  request's command id. The host accepts it for that one request, or, for
  administration screens only, for a short window ([decision H17](#decisions)).
  On the owner routes an owner device without a fresh unlock is an ordinary
  member, whether or not it acts as the person on the product routes.
- **One unlock, one action, 60 seconds.** The host's challenge names the
  owner, the method, the path, and the hash of the request body, ends 60
  seconds after the host issued it, and is forgotten once any request answers
  it, whether or not that request succeeds. Rationale: a signature that names
  its action cannot be replayed for another, and a client that never keeps an
  unlock open has nothing to leak.
- **An administration session, five minutes.** An owner device may spend one
  such unlock on a session for the administration scope
  ([decision H17](#decisions)). The host answers with a secret id, keeps it in
  memory only (a restart ends it), and binds it to that owner device and to an
  in-memory counter of owner-list changes (incremented on every add and remove,
  so removing and re-adding a device ends the session too). The device presents
  it beside its signed requests for administration-class actions: dismissing or
  removing from an alert, changing the hub grant, Confirm new members, a
  non-owner join code, the hub role, Remove, reading a posture, any posture
  change below Full access, and applying or dismissing a provisioning offer. It
  ends five minutes after it opened, on any owner-list change, and when the
  device is revoked or no longer listed. Opening a session, adding or removing
  an owner, confirming a member, leaving the hub, an owner join code, Full
  access, and a sign-in copy are the own-unlock class and are refused
  with `own-unlock-required` when only a session is presented. Reading private
  runtime approval facts and each approval
  answer ride the session by default; a setting asks for an unlock per answer
  instead (maintainer request, 2026-11-12). Built: the setting is "Owner
  unlock for each approval answer", off by default, set only in a window on
  the host (Settings › Computers & devices › Hub, beside the owner devices) and
  journaled as `owner-approval-answer-unlock-on` or `-off`. It covers runtime
  approval answers; readings ride the session either way. An answer that rode a session is delivered only while
  that session is still open when the runtime takes it. An owner client
  spends the unlock for its first reading on a session, and unlocks again for
  one answer only when the host refuses the session with
  `own-unlock-required`.
- **Mac unlock key.** On macOS, the desktop's native Keychain helper creates a
  P-256 key in the Secure Enclave requiring user presence (Touch ID or login
  password) and stores only the enclave-bound blob in Keychain; a Mac without a
  Secure Enclave or authentication configured refuses `unavailable` and never
  falls back to a software key. The window bridge exposes only create, sign,
  and forget, builds the unlock text itself, and refuses any path outside owner
  routes, non-GET/POST method, line break, or extra field. Joining a hub from
  desktop creates the key and forgets it on cancel or leave; it signs unlock
  text only (new-member confirmation uses a phone or browser key). The server
  routes and `client-runtime` calls (`openSession`, `readPosture`,
  `changePosture`, `copyApiKeySignIn`) and `desktopUnlockSigner` are built;
  posture and sign-in copy Settings/phone screens and physical Touch ID runs
  remain follow-ups or maintainer gates.
- **Posture recovery scope and freshness.** Posture routes cover a Code
  Project's remembered Full access default (never changing existing threads), a
  Code thread, or a local Work thread (exact Work levels, no remembered Project
  default; Server Projects excluded). Reading postures requires an unlock or
  open administration session and returns named active targets with a digest of
  current thread, Project, binding, and checkout records. Signed changes carry
  that digest, re-read records before the synchronous service transaction,
  refuse stale/removed/archived/rebound targets, journal `owner-unlock`, and
  discard legacy session grants; running turns keep their launch posture. UI
  readings, selections, and pending results belong to the selected member and
  client incarnation and clear on roster removal or client replacement without
  retrying against a replacement host.
- **Alerts live on spokes.** Each spoke compares a newer roster with the one it
  held and keeps an alert for every member added, whatever Confirm new members
  says. An owner device reads them from the spoke it concerns; the hub holds no
  alert and cannot clear or write one. Rationale: the party that might be
  compromised cannot be the one that reports.
- **Browser control belongs to a person-paired device, not hub ownership.**
  The former separate enrolled-owner Browser control path was removed when
  person-paired Browser hold shipped. A device the host's own person paired
  holds a live Browser page over its signed device session
  ([A paired device holds the page](browser-agent-tool.md#a-paired-device-holds-the-page));
  an owner device the host honors as its person holds it the same way, and any
  other roster device has no Browser control path and is refused
  `remote-control-not-person`.
- **Confirming a new member is signed by the unlock key.** The owner's unlock
  key signs a note naming the spoke, the member, its identity-key fingerprint,
  the owner, and the unlock key's fingerprint, and the spoke checks it against
  the key on its own owner list. A raw key signs the note itself. A passkey
  answers the note as a WebAuthn assertion whose challenge is the SHA-256 of
  the note, under the same rule as an unlock (the person present and
  verified), so a passkey owner can confirm too. A passkey signs one challenge
  per prompt, so a passkey owner is asked twice: once for the note, once for
  the action that carries it. A phone's raw key opens once for the whole
  action, so the person authenticates once and the key is dropped from memory
  afterwards.
- **Held members are readable.** A window, and an owner device (a read that
  asks for no unlock), can list the members a host holds status-only under
  Confirm new members. Confirm shows only for those.
- **The roster carries unlock keys but adds no owner.** When a member joins
  with an owner code, the hub records its unlock public key and the signed
  roster carries it as an optional field on that member's entry. A spoke never
  adds an owner because the roster says so: its window, or an owner already on
  its list with a fresh unlock, confirms each listed owner by name,
  identity-key fingerprint, and unlock-key fingerprint, and only then does the
  spoke copy that entry into its own owner list. Nothing is pasted by hand.
  If a later roster lists a different unlock key for an owner already on the
  list, the spoke keeps the key it confirmed and shows the mismatch. Rationale:
  a key that arrived through the hub could be one the hub chose, so the
  person's confirmation is what makes it an owner's.
- **The phone's unlock key is a biometric-gated secure-store key.** The phone
  makes a P-256 key, keeps its private half only in the platform's secure
  storage with user authentication required on every read, and asks for the
  system prompt before reading it. It is not a Secure Enclave or Keystore key:
  it is not bound to hardware, and it is in memory while it signs. Rationale:
  the app has no native module for a hardware key yet; the narrower key still
  keeps a thief without the person's face, finger, or passcode out of the owner
  powers.
- **What it allows,** on a host that honors owners: listener, pairing, and
  device administration (approving joins, revoking devices); setting provider
  keys and adding MCP servers with secrets; remembering Full access or an
  "always allow"; a Terminal Browser grant; changing that host's hub and peer
  grants; and copying sign-ins ([Shared sign-ins](#shared-sign-ins)). It allows
  no pull-request merge yet (2026-12-28; below). Each use is journaled on the
  host with the device and `owner-unlock`.
- **Threads, the Browser, and terminals.** Raising a thread to Full access or
  starting one there, navigating and typing in the host's agent Browser,
  writing to a thread terminal, and answering a profile's site approvals are
  open to a device the host's own person
  paired with that host, with no owner mark and no unlock
  (maintainer decision, 2026-11-12; who is asking is not an exception of
  [the Full access rule](approvals.md#guardrail-levels-and-strict)), and to an
  owner device the host honors as its person (maintainer decision,
  2026-11-30). The host reads who admitted a device from its own approval
  record and its own owner list: a device it knows only through the hub's
  roster that is no such owner, a guest and an owner device the person requires
  an unlock of included, is not such a device there. On the product routes
  that device is an ordinary roster member: it has no per-action unlock for any of these
  (removed by maintainer decision, 2026-11-13), starts no thread, writes to no
  terminal, and answers no site approval. What it does about a thread it does
  through the owner routes: the posture and runtime approval recovery in the
  [recovery inventory](#recovery-inventory), and the 60-second control of an
  open Code Private page above. Rationale: the unlock per action was a second
  ladder beside pairing that no client was built for; whether a paired device
  may take these actions is a rule about who paired it, not about owners. Not
  built yet: no device answers a profile's site approval, and no paired device
  takes the Browser page over from the agent or hands it back.
- **Before a paired client's merge.** A paired client's merge needs no owner
  unlock when the host's own person paired the device at Full access
  (maintainer decision, 2026-11-12) or the host honors it as its person
  (above). No other device can merge yet, with an unlock or without one, so the
  switch a host's window sets for the devices the hub's roster introduced, off
  by default, changes nothing for now (2026-12-28). The ask behind it is built:
  the owner device answers a challenge this host's owner route issued for the
  merge route's own path and body, and the merge carries the proof. The rule
  and its rationale are in
  [Architecture: pull-request merge](pull-requests.md#git-and-pull-requests).
- **What it never allows.** An unlock answers one person's direct action in a
  client. An agent, a routine, the hub principal, a standby, and a peer
  never carry one, and no tool can ask a device for it. An agent still cannot
  approve its own steps or mark a thread Done. Joining a spoke to a hub still
  happens on that spoke.
- **Browsers.** A passkey belongs to one web origin, so a browser owner
  registers one passkey per host origin it uses (with decision H15's direct
  option, one per spoke). A browser without a platform authenticator stays a
  plain guest and cannot be an owner. A browser cannot check a certificate pin,
  so it reaches only the origin that served its page or a spoke web-app origin
  derived from the signed roster (`https://` + first `.ts.net` name + listener
  port; no hub proxying), under the browser's own certificate check
  ([decision H14](#decisions)); it joins with only the ticket of a join code,
  never the code's address or pin, and asks each spoke to admit it via signed
  `POST /api/hub/guest`. A spoke answers the hub's own web-app origin (from the
  held roster) cross-origin only for three signed requests: `POST /api/hub/guest`,
  `GET /api/hub/owner/alerts`, and `GET /api/hub/owner/held-members`; every
  mutating action stays same-origin because passkeys are origin-bound. The
  hub's owner panel reads each spoke's alerts directly and points the person to
  that spoke's page to confirm, dismiss, or remove.
- **Losing a device.** Remove on the hub, an unmark from another owner device,
  or a revoke on any host ends its owner powers there; Remove ends them
  everywhere at the next roster. A thief holding the device without the
  person's face, finger, passcode, or passkey has only ordinary member powers
  until then.

#### An owner computer's desktop window

**The desktop window of an owner computer acts as you on each host that lists
that computer** (maintainer decision, 2026-12-01). From the app on one of the
person's computers they drive the others through the hub with full reach,
without pairing the app with each of them. The window still joins each member
as the guest the hub introduced (above); what changes is how a host judges
that guest.

- **The note.** Each time the window asks a member to admit it
  (`POST /api/hub/guest`), it first asks its own computer for a fresh note
  through that computer's loopback hub route, which answers only a window on
  that computer. The computer signs, with its identity key, the text
  `octant-hub-window-v1` over the hub's member id, its own member id, the
  window's member id, the window's key fingerprint, when it signed, and when
  the note ends: five minutes later. The note also carries the computer's
  identity public key, because a host keeps only that key's fingerprint on its
  owner list. The window forwards it unread in the `x-octant-hub-window-note`
  request header. The computer signs only for its own window: the one the hub
  last confirmed it introduced, under that window's key. Any other guest the
  roster lists (another member's window, a phone that joined) is refused as
  `not-own-window`, because a note for it would make an outsider's device act
  as the person wherever this computer is an owner. The hub's own computer and
  a standby sign none, so their windows stay guests everywhere: no host lists
  the hub or a standby as an owner. A computer the roster lists without an unlock key cannot be an owner
  anywhere, so its window gains nothing.
- **Checking it, at admission.** A host accepts the note only when the key it
  carries is the identity key its own owner list pins for that computer, the
  signature verifies, the note has not ended (a minute allowed for clocks
  either way, and never more than five minutes of life), and it names this
  hub, the window asking, and the key that signed the admission. The host then
  keeps, beside the window's device, which computer signed for it, that
  computer's key fingerprint, and the window key the note named, and journals
  `owner-window-accepted` as the computer's act. A note it does not accept,
  or none, admits the window as the guest it is, and an ask that carries none
  ends a standing an earlier note gave. The roster, its signed text, and the
  admission body are unchanged, so a host on an older build ignores the header
  and admits the window as before.
- **The person rule, at each request.** The window acts as the person while
  the owner-device rule above holds for the computer that signed, with that
  computer's key: still on this host's owner list with the same identity key,
  still in the roster and not the hub or a standby, Owners ticked on a spoke,
  and no unlock required of that computer; and while the window's device still
  holds the key the note named and the roster still lists the window. It is
  the same rule (`ownerDeviceActsAsPerson`, behind `PersonDevices.isPersonDevice`)
  with a different member and key, never cached. Removing the computer as an
  owner, unticking Owners, or requiring an unlock of the computer ends the
  window's open sessions, as it does a phone's.
- **On the hub.** The hub reads the note the same way against its own owner
  list. It never takes its own record of which member introduced the window
  in the note's place, so one rule covers every host. Without an accepted
  note the hub's own Act list bounds the window, as above.
- **What the person sees.** Each owner list (a window's in Settings › Computers & devices › Hub, the phone's, and an owner browser's) says on the computer's
  row that its desktop window acts as you there too, while the host holds an
  accepted note and the rule holds. The owner list read
  (`GET /api/hub/owner/owners`) carries this as `windowActsAsPerson`.
- **When it takes effect.** A host checks the owner list at admission, so a
  computer the person lists as an owner after its window was admitted becomes
  the person there at the window's next roster read (on opening, and every
  five minutes). A later change that takes the standing away ends it at once.

Rationale: a host cannot tell from the roster whose window a guest is, and it
believes no other member's word for it, the hub's included; the owner
computer's own signature over the window's key, checked against the key the
host's person confirmed, is what ties the window to that computer. A hub that
rewrites the roster can list its own guest, but cannot sign a note with an
owner computer's key, and a note seen in transit names the window's own key,
which only the window can sign an admission with. Trade-off: a compromised
owner computer, like a stolen owner phone, reaches every host that lists it;
the remedies are the same.

#### Recovery inventory

Work and Code access recovery is the bounded owner-device path, and it is what
is built today; a paired device that changes a level or answers an approval
directly (maintainer decision, 2026-11-12) needs none of it. It does not grant an
owner device every action that can unblock a task. The inventory below keeps
those decisions separate. A refused request has no effect; retry requires a
new authoritative reading and the proof required for that action.

| Request                                  | Eligible responder and current boundary                                                                                                                                                                                     | Queue and resume                                                                                                                                                          | Additional authority needed                                                                                                                                                                                                                           |
| ---------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Code thread or Code Project posture      | An owner on this host's current owner list; Full access needs its own fresh unlock. The existing owner route applies the change through the Code or Project service after checking its current-state token.                 | Changing a level affects subsequent launches; it does not answer a waiting prompt or restart a turn.                                                                      | Built through the existing posture routes and Settings/phone controls; no other grant follows.                                                                                                                                                        |
| Work level                               | An enrolled owner uses the existing signed posture route for an active local Work thread and Project. The exact target/current-state digest is required; Full access needs its own fresh unlock.                            | The next turn uses the chosen level; a running turn keeps its admitted level. No automatic resume.                                                                        | Built in the Work service and Settings/phone controls. No Plan, remembered Project default or approval answer is granted.                                                                                                                             |
| Approval answer                          | Existing paired-device answers to their own Code turns remain unchanged. Separately, an enrolled owner may recover one eligible live local Code or Work runtime file or Shell approval through the signed owner proof path. | Private details and each Allow once or Deny ride the open session, or a fresh unlock per answer where the host's window set that. No automatic retry or remembered grant. | Built for complete supported file calls and confined Shell callbacks within the current bound root; see [Owner runtime approval recovery](#owner-runtime-approval-recovery). Unsupported Shell runtimes and excluded capabilities remain unavailable. |
| File restore                             | The existing restore command and its approval, checkout freshness and live-writer checks.                                                                                                                                   | An owner posture change neither approves nor retries a restore.                                                                                                           | Any owner recovery path must reuse those checks and define its own proof.                                                                                                                                                                             |
| Saved-action launch                      | Existing action-launch authority on the selected host and checkout.                                                                                                                                                         | No automatic relaunch after a lost reply or posture change.                                                                                                               | Server action delivery remains a separate slice; posture recovery adds no launch grant.                                                                                                                                                               |
| Browser interaction, profile or transfer | Existing host-local take-over, profile and transfer rules. Owner posture recovery adds no remote controller or profile access.                                                                                              | Preserve the existing pause, hand-back and disconnect rules.                                                                                                              | A separate owner browser decision must name permitted operations, controller arbitration and local recovery.                                                                                                                                          |

Rationale: the earlier rule, that only a window on the host may administer it
or hold its most sensitive powers, assumed every other device might belong to
someone else. Inside one person's own devices that rule makes a headless hub
impossible to run without a shell, while adding little safety, because the
person is the same. The unlock key keeps what the rule protected: possession
of a member key alone, or a compromised hub, still cannot reach those powers
without the person's presence on the device.

#### Owner runtime approval recovery

An enrolled owner can answer **one** pending Code or Work runtime file or Shell approval
on its host, including a turn started by that host's local window. This is a
separate signed owner path. It preserves existing paired-device Code answer
authority and never falls back to that route. The host checks its current
owner list and grant. By default an open administration session covers
reading the private action facts and each Allow once or Deny answer; a setting
asks for a fresh unlock per answer instead (maintainer request, 2026-11-12).
Built: see the administration session rule under
[Owner devices](#owner-devices).

The private reading names the host, authenticated owner, mode, thread and Project.
Its digests bind the live callback, current thread/Project/binding and checkout
versions, provider configuration version, physical bound-root identity and every action field. The answer signs those exact identities,
versions and full-action digest. Changed, expired, settled, replayed,
cross-owner, cross-host or cross-thread targets refuse before delivery. The
host revalidates the owner, target and action immediately before the runtime
delivers its one-use answer. A durable callback claim is written first; a lost
or uncertain delivery is never replayed, including after restart. The audit
records the actual owner principal, identities, digests and outcome, never
private file contents or the provider callback. Thread purge removes it.

A driver may optionally report complete `ownerAction` facts for known file
`Read`, `Write` and `Edit` shapes and supported confined Shell callbacks. Every effect-bearing field must be present in
exact unredacted JSON, within **64 KiB of UTF-8** for the whole action. Unknown
fields, redacted/truncated facts, secret-shaped content, missing live context
or oversized actions are unavailable. The UI shows the entire consent body
before offering an answer and clears it after an answer, uncertainty or owner
client/host replacement. A Code turn settlement event withdraws the answered
card from other open thread views and preserves owner attribution on replay.
Refresh is explicit and never resumes a command.
The original runtime access policy remains in force.

This consumer supports live local Darwin/Linux file targets inside the
admitted root. Confined Claude `Bash` callbacks also carry the entire command
and validated working directory. The adapter binds the SDK's exact admitted-root
PreToolUse directory, tool-use identity and complete input digest before exposing
the pending callback. Directory and physical root identity join the version binding.
No guessed directory, Plan or Full access callback, background execution, sandbox
escape option or unsupported runtime is eligible. Shell input may contain only
`command`, a positive integer `timeout`, `description` and `run_in_background: false`.
Shell consent answers that one native callback; it changes no runtime filesystem,
network or secret protection and grants no additional capability. Command text is
not parsed as a substitute for confinement. Missing complete facts stay unavailable. Protected credential paths and `.git` administration paths,
including resolved aliases, are excluded. It grants no credentials, Browser or
profile control, publishing, structured Git administration, remembered grants,
unsupported Shell callbacks or unknown tool kinds. Missing driver facts and unsupported
native prompts show unavailable. Software-signature and deterministic runtime
fixtures do not establish physical unlock or live-provider acceptance.

### Recovery and approval scenarios

Every power above comes back from a machine the person can sit at, because a
window on a host always has that host's authority and needs no other device.
Losing one device never locks the person out, and a lost device is removed
from any device they still have.

| Situation                                                   | What the person does                                                                                                                                                                                                                                                                              |
| ----------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Add a new phone or laptop                                   | Scan the hub's QR code or type its code over the private network. With Confirm new members on, compare the short code and confirm in a spoke's window or on an owner device                                                                                                                       |
| Approve an agent's risky step                               | Answer it in the spoke's own window, or on a member that spoke lets answer approvals (a guest phone, by default)                                                                                                                                                                                  |
| Turn on Full access, merge, copy a sign-in, or add an owner | Full access and merge: in the host's own window or on a device its person paired at Full access; one known only through the roster needs an owner's own fresh unlock for Full access and cannot merge yet. A sign-in copy or a new owner: that window, or an owner device by its own fresh unlock |
| Lose the phone                                              | On a laptop's window, or another owner device: Remove the phone. Confirm and administer from the laptop's window until a new phone joins; mark the new phone as owner there                                                                                                                       |
| Lose a laptop                                               | Remove it from the hub (from a window on the hub, an owner device, or the hub's shell). Every spoke drops what it held for that laptop at the next roster; revoke anything left from each spoke                                                                                                   |
| Lose every owner device                                     | Sit at any spoke and use its window. For a headless hub, reach it over SSH on the private network and run `octant hub join-code --owner`; the device that joins with that code is the hub's new owner                                                                                             |
| The hub is down                                             | Members switch to the standby. Approvals and window powers on each spoke keep working, because they never went through the hub                                                                                                                                                                    |
| The hub is lost for good                                    | Promote the standby on its own window; spokes follow it as decision H11 says. With no standby, set up a new hub and join each spoke to it from that spoke's window                                                                                                                                |
| An alert shows a member the person did not add              | Tap Remove in the alert on any spoke or owner device, then check the hub; a member nobody added means the hub may be compromised                                                                                                                                                                  |

Owner powers on a stolen device still need the person's face, finger,
passcode, or passkey, so on a host that knows the device only through the roster
a thief has only ordinary member powers until the device is removed. On a host
the device paired with directly it is the person, so a thief with the unlocked
device holds a window's powers there, Full access included, until its session
expires or the device is revoked (maintainer decision, 2026-11-12).

### Shared sign-ins

An owner device with a fresh unlock can copy a sign-in from one host to
another, so the person signs in once:

- **What can be copied.** API keys and bearer tokens on a provider row from the
  credential broker (and planned for MCP server secrets). A copy takes two
  own-class unlocks on two spokes (the hub is neither source nor target): the
  owner unlocks on the receiving spoke to mint a two-minute one-time ticket
  naming the sending spoke and the receiving provider row, then unlocks on the
  sending spoke, which reads the key from its own row and sends it over the
  pinned link against that ticket. The receiving spoke never replaces an
  already-stored key (answering `already-stored`, including under concurrent
  redemption), refuses a multi-key pool, refuses subscription sign-ins as
  `subscription-sign-in`, and never returns the key to the owner device. No
  agent on either host can read it.
- **Records.** Both hosts journal the copy with the owner device, the source,
  the target, and the credential's name, never the value. The hub's view of
  copies and **Remove everywhere** are not built yet.
- **Removing.** Removing a sign-in on the source does not remove the copies;
  the person removes each one (or, once built, chooses **Remove everywhere**,
  which asks each reachable host to delete its copy and lists unreachable
  ones). A leaked key still needs rotating at the provider.
- **Never copied.** Subscription sign-ins held by a provider's own app (for
  example a Claude or Codex account login) are never copied
  ([decision H6](#decisions)). These tokens refresh, so a copy and its source
  would log each other out, and the provider's terms are unchecked. Delegated
  work never carries a sign-in; it uses what the receiving host holds.
- **Direct sign-in requests.** Each end approves the direction separately.
  A local window or an owner device with a fresh administration unlock
  chooses one linked computer and one supported subscription kind. The
  private signed route authenticates the immediate sender and checks
  the receiving grant. The local inbox names that computer. Acceptance
  shows local instructions. The owner signs in there and chooses Check
  sign-in. Only a result word returns to the requester. An approval
  never gives another computer a provider session or a credential.
  Recheck the exact grant after each local account check, and for a
  deferred report at each end. Expiry, revocation or a replaced grant
  prevents disclosure even with Strict off. Direct requests and reports
  survive restart separately from group state. Direct links share a
  local admission limit of three requests per hour. The existing
  ten-minute lifetime and eight-request inbox limit apply.
- **Existing group sign-in.** Where no direct decision exists for the
  same computer, an owner can ask a spoke to sign in
  itself. A window on the hub, or an owner device with a fresh administration
  unlock on the hub, asks one spoke to sign in to one closed kind
  (`claude-subscription` or `codex-subscription`; unknown kinds or missing
  enabled provider rows refuse `unknown-kind`, and a Claude API-key row never
  counts). The hub relays only the kind and a request id over the signed member
  link; it never signs in for a spoke, and a peer, a guest, an agent, and a
  routine cannot send the request. A spoke holds the request only if its person
  ticked the Sign-in grant item (off by default), listing it in its own
  Settings list beside new-member alerts and on dedicated owner-device routes
  (list, accept, decline, check). Nothing starts until a person in that spoke's
  own window, or that spoke's own owner device after an administration unlock,
  accepts. Accepting shows the provider's own sign-in command (built from the
  first enabled row for the kind), which the person runs in a terminal there;
  **Check sign-in** runs the ordinary probe and accepts only a verified
  subscription account. No token, code, address, or account name reaches the
  hub, the journal, or an answer (the journal writes only request id, kind, and
  reason/outcome words). When the request ends, the spoke tells the hub one
  word: `signed-in`, `declined`, `expired`, or `failed` (retried on the
  30-second lapse tick if the hub is unreachable). The hourly rate limit (three
  per hour, max eight open requests -> `rate-limited`) counts by the hub's key
  including post-grant refusals so asking cannot probe sign-in state; a request
  lapses ten minutes after arrival. Phone UI, CLI commands, and system
  notifications for hub-started sign-in are not built yet.

### Spoke-to-spoke discovery and delegation

**Scope update (2026-12-11):** Multi-member hub delegation (spoke-to-spoke
delegated Work and Code turns) is **retired** under the simpler one-person
linked-machine model ([Architecture: Security and authority](../architecture.md#security-and-authority)).
The discovery and peer-grant rules below remain for historical context while
linked-machine simplification is completed in Linear.

**Discovery and placement advice.** Every member holds the latest roster the hub
signed. The roster holds, for each member, its name, role, identity key
fingerprint, listener pin, private-network host names (for example a Tailscale
name) and addresses, and owner mark (with the unlock public key of a member
that joined with an owner code; it adds no owner), plus the standby order and a
sequence number. A member checks the hub's signature and keeps the roster with
the highest sequence number it has seen. Live data travels beside the roster,
unsigned and advisory: each member's online or asleep state from the hub, its
advisory load level (`light`, `busy`, or `heavy`, derived from memory pressure
and live turns and changing only after holding two minutes), whether it accepts
delegated work (controlled by a Hub settings switch that refuses new request
ids, including preparing starts, while letting retries of lost acceptances
return their original answer; displaying the level beside the roster is not
built yet), and what delegation a spoke accepts, which only that spoke can say
and serves itself.

**Introduction and the peer grant.** Before member A can do anything on spoke
B, A must appear in B's roster and B must accept it. A spoke introduces other
spokes as well as guests (never the hub); on signed peer calls the sender's
identity public key travels in `x-octant-hub-peer-key` and is accepted only
when its fingerprint matches the held roster. The hub and a standby never send
delegated work; guests neither send nor receive it. A spoke that ticked Introduce
accepts every new member automatically as a **full member** and lets its
person narrow or revoke that member's **peer grant** at any time
([decision H2](#decisions)). Pairing by QR or code over the private network is
the check that the new member is the person's own.

- **Alerts.** Every spoke, and every owner device, shows an alert when a new
  member is accepted: its name, role, and key fingerprint, with **Remove** one
  tap away. The alert comes from each spoke itself, not from the hub, so a
  hub that adds a member cannot hide it. Decided 2026-11-19
  ([decision H27](#decisions)): every device connected to the hub or to the
  host is told, not only spokes and owner devices. That covers the hub, every
  spoke, guests (phones and browsers) and each host's paired devices, whether
  the new device joined the hub (by code or over SSH) or paired with a host.
  The alert names the new device and its IP address on the private network,
  keeps the role and key fingerprint, and reaches a phone as a push
  notification when that phone turned push on; push is off by default, so
  every connected device also shows the alert in its own window or app while
  connected, and a device that was offline sees it when it next connects.
  Settled the same day:
  - The address lives in the alert alone. A spoke takes a member's from its
    roster entry; a guest names none there, so the spoke adds the address of
    the connection the guest is admitted over. A host takes a directly paired
    device's from the connection it claimed its ticket over, never from the
    claim itself. Only a LAN or Tailscale address is kept; a public or
    loopback one, or a hostname, never is. The journal records that an alert
    was raised or cleared (`new-member-alerted`, and
    `remote.device-alert-changed@1` for a direct pairing), never an address
    or a name.
  - Every device connected to a host reads its alerts on
    `GET /api/new-device-alerts`: a window, a device the person paired and a
    hub guest; an agent grant is no device and is refused. A device that paired
    directly is told of the others there and not of itself. **Remove** stays
    with a window on the host and an owner device with an unlock; any other
    device is told where to go. A window can also dismiss a direct pairing's
    alert, and a device that loses its standing takes its alert with it.
  - A device a host adds because the person [accepted it through Octant
    Connect](octant-connect.md#accept-once) raises the same alert as one paired
    with a code, without an address, since it claimed no ticket. One that was
    accepted before this host was raises none.
  - The phone push is a new sealed "device joined" kind with its own phone
    setting, on by default once push itself is on; turning it off leaves the
    in-app alert. Every
    phone paired with the host hears of a direct pairing and of a member the
    spoke's own roster comparison added, except the new device itself, at
    high urgency; the receipt (`remote.push-device-joined-delivery-recorded@1`)
    names the alert, never the device or its address. A phone from before
    the setting is told. The notification opens the phone's Computers screen,
    whose New devices list reads every paired computer's alerts.

  Partly built: the addresses, the read route, the direct-pairing alert, the
  alerts in the paired browser, the window (on both the hub and spokes) and the
  phone, the phone push with its setting, the hub telling its own devices about
  a member's window it admitted, and the hub alerting its own window and
  connected devices when a spoke or standby is added (including stand-in
  handback). The phone push has run only in tests; a real phone is a maintainer
  check.

- **Confirm new members (optional).** A spoke can turn on a setting that
  holds each new member at status-only until the person confirms it, after
  comparing a short code shown on the new device. They confirm either in that
  spoke's own window (a window on a host always has its authority) or from an
  owner device with a fresh unlock, which signs the confirmation with its
  unlock key; the spoke checks the signature against its own owner list. The
  hub cannot confirm for the person. It is off by default. Losing a device
  never locks the person out; see
  [Recovery and approval scenarios](#recovery-and-approval-scenarios).

A peer grant names:

- whether A may delegate work to B, and into which of B's Projects;
- the mode and the highest level B will run that work at (any level a thread
  runs at: Plan, Ask first, Accept edits or Auto; Full access only when an
  owner chose it for that peer and Project with a fresh unlock, and only where
  B's own Project allows Full access);
- which provider profiles on B that work may use;
- whether A may read B's status;
- whether A's agents may read open Work and Code thread status or transcripts
  on B (`readThreads`: named Projects or all of them, with depth `status` or
  `status-and-text`, bound to A's identity key fingerprint; in the full-member
  grant for all Projects with text, changed only on B, and an explicit empty
  list is off); and
- whether A's agents may start and steer threads on B (`threadActions`: named
  Projects or all of them; in the full-member grant for all Projects), at the
  grant's level, fenced below Full access (see
  [Messaging between members](#messaging-between-members)).

The hub keeps no peer grants, so it holds its own read-threads Project list
and depth for full members, editable in Settings and via `octant hub
read-threads`, and its own **Agents from other computers** switch.

The full-member grant lets A read B's status, read and act on B's Work and
Code threads, and delegate into every Project on B, at Ask first (Work
ask-first, Code approval-gated), with B's default provider profile. B's person
may set the grant's level to any level a thread runs at, and Full access for
named Projects or for all of them in one choice. For a guest it is the ordinary paired-device
authority in every Project on B, including answering B's approvals the way a
paired phone does today. A browser guest reaches a spoke the way
[decision H15](#decisions) settles.

**Delegation.** An agent on spoke A delegates by asking A's host for a remote
child run on B. A's host checks A's own rules first (the parent thread's mode
and authority, and that subagents are allowed), then sends B a signed request
naming the target Project, the task, and a narrowed authority.

The agent may name the helper's level, and a provider, model and reasoning
level, as for a helper on A (maintainer decision, 2026-12-07). The level is at
most the parent's own and the grant's: A refuses one above the parent's before
anything is sent (`level-above-parent`). A reads B's grant from the answer
that lists what its agents may do on B (`mayDo`), refuses a level above it in
its own words, and without a named level sends the lower of the parent's and
the grant's; a named level is never run lower. B still checks the grant before
any side effect and refuses one above it; when B gave A no such answer, A
lowers an unnamed level once to the level B's refusal allows. Both level
refusals hold the hard line that a remote client never exceeds what the person
allowed. Every refusal from B reaches the agent in the same words, whatever
its reason, except that B is not accepting new work, which changes no
grant. A provider's id means nothing on B, so A
sends its kind. With no provider named, B runs the helper on the Project's
default provider, as a new thread there starts. A named provider kind runs on
the first enabled provider of that kind in B's person's provider order whose
catalog holds the named model, or any model when none is named, and whose
Project provider policy allows it, at that model (or its first allowed one)
with the reasoning level as the model's option, so a helper may run on another
provider than the default (maintainer decision, 2026-12-09). That provider
must still take helper runs. Only a grant that names the provider profiles A's
work may use keeps the helper on the Project's default provider, and a model
only another provider offers is then refused (`profile-not-granted`, hard
line: a remote client never exceeds what the person allowed). A model no
provider there may run is refused
(`provider-unavailable`, hard line: providers fail closed). A Code
helper may name no Project: A sends B the remotes of the parent's checkout
with the Project list request, B marks each Code Project whose checkout shares
one (`sameRepository`), and A sends the helper to the one marked Project,
refusing when there are none or several, naming the ids to choose from and
asking for `targetProjectId`, with only the Projects' ids, since
their names are B's text and reach the agent only through `capabilities`. The remotes
go only to the member named, each without the user name, password, query and
fragment a clone made with a token names in its URL. Waiting on siblings, structured output and the
parent's conversation stay refused for a helper on another member. A B on an
earlier build refuses a model or a new level as invalid, which A tells the
agent as "That computer does not answer this yet". No new event records this;
the delegation's own records carry it. A thread that
has read outside content meets the same rule as a helper on its own host
(maintainer decision, 2026-11-13): at Full access, and outside Strict at any
level but Plan, it hands work on unasked; under Strict below Full access it
needs its person's one answer for the thread, the same
journaled `delegation` answer (`thread.standing-answer-recorded@1`) a helper on
A asks for, so one answer covers both kinds of helper; Plan stays refused
(`parent-tainted`). A Work thread under Strict below Full access asks through the host's
approval card, as for a helper on A; a Work routine run, which nobody can
answer, is still refused. B then:

1. checks the peer grant and clamps the request to the smaller of the peer
   grant and B's own Project authority (equal or narrower, as for any child
   run);
2. creates an ordinary thread on B, journaled with the principal `peer:A` and
   the delegating thread's reference, under B's confinement;
3. raises every approval on B, delivered to B's local windows and to members B
   lets answer. A's agent cannot answer B's approvals, and neither can the
   hub; and
4. returns the result to A as data with provenance (a summary, the final
   message, and artifact references), which A records as an external-content
   tool result. Nothing B returns becomes an instruction on A.

When a linked computer starts a thread in Plan with a first message and no
output schema, the receiving host asks for a direct reply if the helper can
answer from the supplied text and general knowledge alone. That request sits
outside the agent's data frame. It tells the helper that the sending agent can
read the reply. The message grants no permission to call tools or share
private information.

A delegated thread on B belongs to B. It appears in B's sidebar and optional
Board. B applies its own [settlement rules](workspace.md#thread-visibility-and-completion)
and retains person-only authority over legacy Done marks. A's thread shows the remote child's
state as read through B, and cancelling the parent asks B to interrupt the
child. A's agent reads the child through `octant_agents`: `status` lists the
helpers its own thread sent, and `wait` on a request id reads B and returns the
framed result once A marked the thread; another thread's request id answers as
not found, and nothing is sent to B for it. A result A records, or a fixed
notice that the child failed, also starts one delivery turn in the thread that
sent it, as for a local helper
([Agent runs](agent-runs.md#delegation-and-managed-child-runs)); one `wait`
already handed back starts none. A's agent may also cancel its own thread's
child with `octant_agents` `cancel` and the request id, over the same cancel
route; another thread's id answers as not found and nothing is sent, and a B
that cannot be reached, or does not yet know a request still awaiting its
acceptance, leaves the cancel owed for the poll to send (`cancel-pending`): the
helper will be cancelled, and may start and run briefly first. A start or
follow-up whose cancel was asked is never resent, so the same `delegate` or
follow-up again is a new request. Only the member that sent a delegation may cancel it; a cancel that
reaches B while the child is still starting waits for the start, and a cancel
B already carried out, sent again after a lost answer, answers `cancelled`
again and interrupts nothing more. A's agent
may send its own thread's child a follow-up with `follow-up` and the request id
(at most 4,096 characters), over a signed follow-up route. A first applies
the rules a new delegation from that thread meets, judged now, and refuses a
follow-up whose helper would run above the parent's current level
(`authority-above-parent`). B checks the peer
grant and that the thread is one it started for A, steers the message into the
delegated turn while it runs (as host-relayed words whose text names them the
delegating agent's, not a person's on B or B's host: no steer source names
that agent; the words sit inside a frame with every angle bracket and
ampersand escaped, so they cannot close it or pass for a line B wrote, and
B's transcript shows them as sent by the agent that delegated the task), and starts a new turn on a finished thread at
the delegated level, under a new request id that reports back to A as a new
result. Only that new turn counts against B's cap on open delegations; a steer
joins a turn that already runs and takes no room (A, too, sends a follow-up
to a running helper while it holds its own full count, since a steer adds no
delegation), a B making room for that new turn never forgets the delegation
it continues, and a B with no room answers
`too-many-open-delegations`, which A takes as decided (nothing started) and
tells its agent in those words. A B with Work turned off refuses a Work steer
as it refuses a new turn. That turn is one billed turn on B, under B's sign-ins and never one
that refuses helper runs. B starts no new turn on a thread its person marked
Done, put away or archived (`thread-closed`): a peer's follow-up never reopens
it. A keeps the new id before it sends, so a lost answer, or a B that says to
try again (408, 429 or a 5xx), leaves the turn found by A's poll, and the same
follow-up sent again to the same helper reuses it (the same words to another
helper get a new id). Which helper a pending follow-up follows is kept with
the request in A's delegation state, so after A restarts a resent follow-up or
start reuses its pending id and B applies it once (a follow-up B started is answered as started even after B forgot the delegation it continued), and a pending follow-up with
the same words is never taken for a start. B remembers
the follow-up ids it steered (the last 256, in memory), and a resend that
arrives while the first is still in flight awaits its answer, so a resend after
a lost answer is not steered into the running turn a second time; after B
restarts, such a resend may steer again. While the
delegated turn waits on B's person, B's status names the request: its kind and
id, and for a question that is not a secret its prompt and options, and a
question set as B's mode shows it (or that B withheld one it cannot show),
which A hands its agent only after marking the parent thread, for words it
hands on alone, held to a local helper's 16 KiB bound: once per question while
the mark stands, and again if the person clears it. B bounds what it reports
to the read route's 64 KiB response, sending a question set too large for it
as withheld. A request B cannot describe within the wire
bounds gives way to the next one that fits; when none fits, B reports the
turn waiting on its person with no request named. Only the delegated turn
counts, and only while it is the thread's newest: a question in a turn B's
person started is theirs. A's agent may answer such a question with `answer`
(at most 16,384 characters, as for a local helper; a set only in its own JSON
shape, checked on A before anyone is asked), over a signed answer route. A
holds the answer to the gates a follow-up meets (subagents on, the thread not
paused, and under Strict below Full access a thread that read outside content), refusing
rather than asking, since B's person has the question's card; and a question
id the wire does not take answers `invalid-question-id` before anything is
sent. The
route's body cap is derived from that bound (16,384 characters at six bytes each
when JSON escapes them, plus room for the ids), as the follow-up route's is from
its 4,096 characters, and B reads each route at the cap A sends to; A checks an
answer's encoded size against it before the person is asked under Strict, and a
413 from B is a decided refusal, never a B that did not answer. B admits the answer as it admits a follow-up
(delegated work on, A's grant still covering the Project at the delegated
level) and takes it only for a question whose waiter is still live and whose
set B sent in full (a set B's mode cannot show, or the wire could not carry,
answers `question-set-withheld` and stays B's person's), then
records it as A's agent (`peer-agent`, naming A and A's thread). B remembers each
answer it recorded for ten minutes (the last 256, in memory), and the same
answer resent after a lost reply answers `answered` as the first did; other
words to a settled question are not a resend. An approval or a
secret question carries no text and is never answered this way: approvals
stay with B's person (Authority is checked on the host before any side
effect), and a secret question with whoever B lets answer, since the journal
never holds a secret value. A follow-up or answer for another thread's id
answers as not found and nothing is sent; a member that did not start the
thread finds nothing on B; a B on an older build answers `remote-unsupported`.
A follow-up a person on B runs on that thread is neither a result A receives
nor something A can interrupt. A guest never receives delegated work.

A keeps the request on file before it sends it. If B's answer is lost (a
timeout, a reset connection, a reply that cannot be read), B may already run the
child, so the request stays pending under its id: A reports it as pending, a
later read finds B's child by that id, and cancel reaches B the same way. A
refusal B itself wrote removes the request. A pending request B has no record of
is dropped once its signature could no longer be accepted; a request B has
accepted and is still starting reads as starting, never as unknown, so A keeps
it. A missing delegation state file reads as no state; one this build cannot
read or decode fails the call that needed it and is left as it is, so a save
never overwrites delegations A still owes, on every platform. The failure names
the file and says to repair or restore it, or move it aside to forget the remote
helpers it records; a thread purge it stops shows those words
([Thread data](thread-data.md)). Erasing the parent thread stops its remote children and erases what A kept
of them, a result included; a read for them then answers as unknown. If B could
not be reached for that stop, A keeps only the request id and target, no task,
result or thread, and asks again until B answers or a day has passed.

**Credentials.** No credential crosses with a delegation. The work on B uses
B's own provider sign-ins and B's own Git and SSH identities, including any an
owner copied there ([Shared sign-ins](#shared-sign-ins)).

Rationale: delegation as a remote child run reuses the existing subagent rule
(equal or narrower, clamped server-side) and the existing paired-principal
path, so B never needs a new authority model. The result coming back as data
keeps a compromised spoke from steering another spoke's agent.

**Code delegation** ([decision H25](#decisions); partly built: the Project
mark is built, as a `project.code-delegated-code-changed@1` event the
host's person sets from the Project overview and a device the hub
introduced is refused; the receiving Code thread, the listing route, a
Code parent sending Code work, Stop reaching the remote child, and the
refusal to move a delegated Code thread while it is limited are built. The
three-host smoke exercises the handoff with a simulated child. A run through
the receiving Code runtime and a real-provider run remain to be verified). A
delegated Code thread runs on the first turned-on provider in the person's
provider order, at the first model in that provider's catalog order the
Project's provider policy allows (whitelist and EU/ZDR tags alike), as the
composer preselects, unless the agent named a model (above); a request naming
a provider profile is refused.
Its branch is
`octant/delegated/<slug>-<request id>`, made from the marked remote and base
branch. A pull-request outcome names its base as the `owner/repository` the
marked remote points at; when that remote names no GitHub repository the
request is refused before any thread is made; any other outcome keeps the Project's own identity as its base. The sender's grant is
checked again immediately before the provider turn starts. The delegating member reads the thread's state, and on completion
is told the changes are on the thread's own branch on this computer; the
thread's text stays here. Every active Code Project takes delegated Code work
(maintainer decision, 2026-12-07). One its person marked as accepting it keeps
the Git remote and base branch; any
other delivers the delegated branch itself (`local-implementation`), made
from the checkout's `origin` (else its only remote) and that remote's default
branch as the clone recorded it, and is refused (`project-unavailable`) when
the checkout names neither. A delegated Code thread is a managed thread on a branch
named from the request id, the way an automation names its branch, at the
level the sender's grant allows (Full access only under the owner rule above;
under Strict on B's Project, asking first at most), and marked as having
read outside content from its first turn, because its task is a peer's text.
A follow-up turn runs at most at the level the delegation was accepted at:
one on a thread B's person raised above it is refused.
A's agent lists the members that take delegated work and the Projects each
accepts through a read-only route B filters by its peer grant, with titles
and no paths. B bounds the listing it sends (names cut to 200 characters,
at most 500 Projects, within the route's reply budget) so one long name
cannot make the asker drop the member. The names are another member's
text: A marks the asking thread as having read outside content before its
agent sees them, frames them as data, and withholds the listing when that
mark cannot be recorded. Cancelling the parent cancels the remote Code child as it does a
Work child. On `octant_agents` and the native harness `delegate` tool,
capabilities report `remoteDelegation` honestly; a request naming a member
carries `targetProjectId` for Work (missing answers
`remote-delegation-project-required`), a request asking above the clamp refuses
with the allowable posture rather than running narrower, target refusal wording
is not echoed verbatim to the model, and `wait` polls at most every five
seconds. A delegated Work or Code thread moves only under a Full access
grant; below one it is limited to the sending computer and cannot move
([Moving a thread](#moving-a-thread-to-another-member)).

### Messaging between members

Agents use the same `octant_threads` actions for Work and Code on another
[directly linked computer](#direct-computer-links). Chat stays out. A
reference keeps its original computer ID through upgrades. An earlier
membership can help the owner find a computer in Settings, but supplies
neither a target nor permission to read or act. Pair it directly and review
each direction. Preserve existing assignment IDs and journal readers.

**Transport.** The asking computer A signs each request for B's pinned
private listener. The signature covers the exact `/api/computers/threads`
path and body. An older request for a membership route cannot act on a
new link. An older computer missing the direct route must be updated.
Never fall back to sending a request under the earlier group permissions.

**The grant.** A needs permission to request work. B decides the Projects
and whether A can view threads, work with approval or work at Full access.
Neither side consults a roster. Without a first direct decision, a saved
wait or assignment remains pending subject to its existing expiry. No
network request goes to an address saved only in a group. After a decision,
expiry or revocation never restores an earlier introduction.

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
neither its `octant_threads` nor its helpers go to a member other than A. A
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
grant, the Project, the ceiling and the fence before any side effect, then runs the action through the same Work and Code thread actions a
Work turn uses on a thread in another Project, as B's host scope. Strict on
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

**A member that does not answer.** A call to a member that does not answer
returns `unreachable` at once, and nothing queues on either side. A member
that does not know the route answers `"That computer does not answer this
yet."`. An action may take up to two minutes to answer, since a launch of
several worktree threads there takes far longer than a read, and its answer
may be up to 512 KiB, the route's own limit. When the request went and no
answer came in time, A says the action may have run there and to list that
computer's threads before trying again, never that it is unreachable, so an
agent does not start the same threads twice.

**Records.** B journals each action it was asked for as
`hub-and-spokes.thread-action@1`: the member, the action, the Project and
thread, and done, refused or failed. A refusal goes on the asking member's
own stream, never on the stream of the thread it names, which need not
exist. A journals each one its thread sent as
`thread.member-action-sent@1` on that thread: the member, the action, and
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
active Work and Code Projects that admit a default launch, with no provider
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

**Finding and reading threads across members (amended 2026-12-08).**
`octant_threads list` takes an optional `member`, a directly linked computer id. On any
running turn with the wider view, A's host sends B a signed, pinned member
request (`POST /api/computers/threads`), and B answers with its open Work and
Code threads in the Projects B's Read threads grant covers for A, dropping any Project that carries a
provider rule because B cannot verify the remote asking thread's model. Rows
use the shared active-work row builder (at most 32, newest first, no PR or
issue titles) and remote references `<thread id>@<project id>@<member id>`.
`list` without `member`, on any turn with the wider view, names each member,
whether it answered just now, and `mayDo`: what B's grant lets A's agents do
on B, as B answers it (`POST /api/computers/threads/grant`): Read threads with
its Projects and depth, Start and steer threads with its Projects, level and
the Projects where it is Full access, and the agent profiles a helper there may
run. B answers from A's own grant only and names no thread and no other
member's grant. A member from before that route stays listed without `mayDo`,
so the agent can choose a Project, level and profile B will take before it
sends. With depth
`status-and-text`, A may also `read` a remote reference via
`POST /api/computers/threads/read` (A marks the calling thread with
`thread.external-content-ingested@1` and frames the body as data before
returning it, journaling `thread.sibling-observed@2` with `targetMemberId`).
B shares transcript text only when it can verify the absence of managed
connector history. The member signature proves the identity of the other
host, and connector sharing is granted to a specific provider account
([Hard lines](../architecture.md#overview-and-principles)).
With either depth, A may `wait` via a bounded loop of
`POST /api/computers/threads/state` reads (which return `working`, `waiting`,
`idle`, or `done` plus the newest completed turn id and timestamp when
present). B rate-limits per member, journals `hub-and-spokes.threads-read@1`
without transcript text or titles, and collapses missing grants, provider-ruled
Projects, connector history it cannot share, and unknown threads into one
uniform `unauthorized` refusal. An offline member marks `list`
`unreachable: true` and returns `unavailable` for `read` (nothing cached).

**Cross-host thread finish waits (amended 2026-11-29).** A person on member A
may arm a one-shot `thread-finished` follow-up or routine wait watching a
thread on another connected member B (`targetMemberId`) using the same
`readThreads` grant and `POST /api/computers/threads/state` route — no new peer
grant is introduced and no peer route starts work. B decides only its thread's
state; A alone captures the baseline completed turn at arming, polls B on a
30-second schedule backing off to 15 minutes, compares against baseline, and
decides whether to start its own follow-up once under a deterministic occurrence
key; the hub does neither. The follow-up turn opens with B's canonical thread
reference (`<thread id>@<project id>@<member id>`) and never copies B's title or
reply text (so A's waiting thread is never tainted). While B is offline, A stays
armed and retries on schedule; if the `readThreads` grant is removed or B
changes identity, or the thread is deleted, archived, or moved, A marks
the wait `unavailable` ("cannot be checked") and starts nothing. An older member
refusing `/api/computers/threads/state` with 404/405 fails arming with `"That
computer does not answer this yet."`.

### Moving a personal conversation

The active local thread offers **Move to another computer…**
in its header menu. This opens the thread's Environment with its folder row
open and hands the move's controls the keyboard. The picker lists the person's
computers with an explicit direct
send grant. The private listener verifies the signed, addressed request at
`POST /api/hub/peer/threads/move` and a separate receive grant. A roster,
visitor link, read permission or agent grant cannot substitute for either
grant. A peer without support or permission receives no conversation.
For a local thread in front, **Move thread to another computer…** in the
command palette does the same. Asked for again, the row stays open. Picking
this command cannot confirm a move.

The sender resolves the [thread ID](journal-and-replay.md#thread-snapshots)
once and checks the current binding before reviewing or sending. A missing
or ambiguous source, a Tools off restriction or a missing handler for the
binding stops the move. A saved receipt cannot change which resources move.

**Ask in the thread.** In the active local thread, a direct request such as
`Please continue on @"Office Mac"` or
`Hi need to reboot this mac, please move this thread to @"Office Mac" and continue`
opens the same review. A phone that can [move the thread](#moving-from-a-phone)
opens its move sheet. The composer handles these requests before sending,
steering, queuing or saving a message for later. Opening a review needs no
model on the source and never stops a turn. Keep the draft available while
the person reviews, corrects a name or waits for work to finish.

After `move this thread to @` or `continue on @`, offer computers from the
thread's move picker. Check the current grant again on submission. Match one
complete name ignoring case, quote names with spaces and distinguish duplicate
names in the picker. An existing computer mention with a Project must match
that Project. A missing or ambiguous destination needs the person's attention.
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

A readiness check includes the combined conversation and file byte count. Every mode checks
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

Before moving Work or Code, check for ongoing provider tasks, a Code
debug session, a running Code thread terminal or a command in the Work
thread shell. An idle Work shell at its prompt can stay behind. Wait for
active work to finish to prevent competing edits on two computers, even
with Strict off. Show when a Project terminal or development server stays
on the source. A change in that warning before release needs a new review.
No terminal details or process state travel to the destination.

For [Chat](thread-lifecycle.md#moving-a-personal-chat),
[Work and Code](thread-lifecycle.md#moving-a-personal-work-conversation) with files,
the readiness request checks support for text files and, separately, images.
A destination that accepts only text cannot receive an image move.
Names and contents stay local until confirmation. The receiving computer
checks text, image type, metadata removal, file sizes and turn references
before acknowledging preparation.
A sent attachment stays in its original mode. The receiving host keeps
Work and Code attachments with the conversation after checkout restoration.
An inspection lists file names, media types, sizes and indices. A local
owner window can request one indexed file from that thread after a fresh
access check. No attachment location or source identifier travels.

Require explicit peer support for stored Chat research and, separately,
for [Canvas histories](canvas.md#moving-a-canvas-with-its-thread) in all three
modes. Preflight carries capability flags. The content digest includes the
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
allowance and, for Code, the size of the matching commit's files rounded
to disk blocks. The receiving host independently checks free space.
Confirmation binds
both computers, both permission versions, the thread id and revision,
the conversation digest and the target provider and model. Replacing either
grant invalidates a preview. After release, retry under current permission
can only reconcile the original transfer.

When several Code or Work Projects qualify on the chosen computer, the reply
to the signed readiness check lists only eligible Project names, IDs and binding
revisions. Folder paths stay on that computer. The person chooses a Project
for that thread, including during shutdown preparation. Octant checks that
exact binding again and shows a fresh preview before confirmation. The
review binds the chosen Project and provider versions. Even with Strict
off, a stale choice cannot redirect a conversation to another Project or
expose it to a different folder.

A [Work move](thread-lifecycle.md#moving-a-personal-work-conversation)
binds both Projects and shows the destination Project and access level.
For No Project work, the readiness check names the scratch requirement.
A move grant alone cannot create a folder. Only the separate direct
owner pairing can authorize setup, after which the signed request must
name the resulting binding. Before sending scratch documents, require the
receiving computer to confirm support and check free space on the folder
volume. Only the size travels during preflight. Paths and document contents
stay on the source until confirmation.
A [Code move](code-worktrees.md#moving-an-idle-code-conversation)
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
Hosts that negotiate Code continuation
also bind those versions for a clean checkout. When a peer only supports
paused moves, the sender may retry the read-only readiness check without
the continuation option. An edited conversation or changed configuration
requires a new review. The receiving host cannot start work as a side effect.
See [thread eligibility](thread-lifecycle.md#moving-a-personal-chat) and
[durable ownership](journal-and-replay.md#personal-thread-ownership).

**Note for the agent.** For a Work or Code move, the sending computer
asks whether the destination accepts a note. A strict older peer may
reject this check. Retry the read-only check without the note flag,
keeping Code continuation available. Drop the continuation flag only
if that check is also rejected. Never retry a confirmed transfer this way.
A peer without note support receives the usual conversation alone.
Chat keeps its existing import.

On confirmation, build the note locally at no model cost. Include the
objective and available Git binding, up to 4,000 characters each of
the latest instructions and answer, and the current plan. For Code include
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
with a window. A device paired at a lower level or by someone else, one known
only through a hub's roster, an owner device included, and an agent session
are refused as before.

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
and file names only. A missing Code Project is added at the destination, not
from the phone. A source that does not know the command keeps
[Request a move…](remote-client-authority.md#requesting-a-move-from-mobile).

**Checkpoints.** To continue after an unplanned sleep, enable both grants on
the two linked computers. The source checks an eligible Work or Code thread
ten seconds after a turn ends. Every five minutes it rechecks threads whose
turns ended during this run in the last seven days. Wait at least five minutes
after a delivery before sending changes to files, plans or Canvas versions
alone. A new turn still triggers its own check. Check one at a time, skipping
unchanged threads and their content. Stop a batch if delivery fails
and retry on the next tick. A busy thread or one waiting for the person
keeps its last idle checkpoint. Chat never takes checkpoints.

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
revision, content, plan, Canvas versions, checkout or Work binding and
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

### Moving a thread to another member

**Scope update (2026-12-11):** Cross-member thread moving is **retired** under
the simpler one-person linked-machine model
([Architecture: Security and authority](../architecture.md#security-and-authority)).
Continuing Code work on another computer uses Git branches directly. The
section below is retained for anchor compatibility and historical context.

A person about to shut down or restart the computer a thread runs on can move
that thread to another of their computers and carry on there. The move happens
before the source goes away: the source freezes the thread and sends it
directly to the chosen member, which opens it as a new thread with the whole
history and the work in progress, and the source erases its copy once the
destination has it. When a move cannot finish, a Code thread falls back to a
**handover**: its work is committed to its branch with a note, so the person
picks it up on any computer that can fetch that branch.

For unplanned sleep, see the current [personal checkpoint rules](#moving-a-personal-conversation)
and [decision H19](#decisions).

**Who starts it.** A person, and for one thread only from that thread's
Environment tool: its folder row opens to the member computers, and the move
sheet states what moves, what stays, and that the source is erased
([Moving a thread: screens](#moving-a-thread-screens) shows the
screens). A header menu or command palette entry only leads there; none of
them, and no row menu, moves a thread.
[Prepare to shut down](#prepare-to-shut-down) is the one host-wide entry,
for many threads at once. An owner device acting on the source host uses the
same Environment view. A routine, the hub, a standby, and a peer cannot start
a move or a handover.

**An agent asks; the person moves.** A Work or Code thread's own running
turn may ask to move its thread with `octant_threads` `move`, naming a member
computer, that computer's Project, and what is left to do there (at most
120,000 characters). It is offered while the host is in a hub with another
member to move to, in Plan too, since asking moves nothing. The request is
journaled as `thread.move-requested@1` and shown above the thread's composer
as a proposal card, in a window and on a paired phone alike: **Move** accepts
the agent's suggestion, **Keep here** declines it, and the move sheet chooses
any other computer, which accepts the request too. Each names the request
the card showed, and a request the agent has since replaced is refused, so
the destination never runs text the person did not see (hard line: nothing
leaves unless the person sent it or chose where it goes); a move that names
none, as Prepare to shut down's, carries no agent text and ends the request. An accepted move waits for
the turn to end, and for any message the person queued before accepting,
which runs here first; a message the person writes before then cancels it,
since the person is still working with the thread here. The card names the
computer and the Project there, by the name that computer gave it when the
agent asked or else by its id, and shows the agent's text whole before the
person accepts. Anyone who may answer the
thread's approvals answers the card, a phone paired at Approve and steer
included, on a thread its window shows; an agent's grant never does. The
journal names who answered: the request's acceptance or decline, and a limited
thread's adoption, carry a paired device's own id, never the person here. Once the
move commits, the destination starts one turn with that text, or a fixed
sentence when there is none, marked as external content and framed as data
the agent reads as its own earlier note, never as the person's instruction.
The note stays with the move until a turn is admitted, since the source has
already erased the thread: a busy thread is offered it again every 15
seconds and at the next start, and when this host will not start the turn
(Work turned off, say) the thread's card keeps the note for the person until
they dismiss it. Either outcome is journaled as `thread.move-continued@1`,
naming the sending member's move as its cause. The offer carries
the thread's level on the source, and the thread opens there no higher than
that level and, when limited, its grant's: in Plan when either is Plan, else
at Ask first (hard line: a remote client never exceeds what the person
allowed). A person's own move starts no turn. The tool refuses a thread that is archived, limited to
another computer (below), already moving or held, and any call but the
thread's own running turn, a helper's included, since a helper has no thread of
its own. None of these is a limit the person set: an archived thread is not
there to move, a moving one is already going, and only the thread's own
running turn speaks for it (hard line: authority is checked on the host
before any side effect, and no caller exceeds what the person allowed). A
turn a device paired below Full, or one the hub introduced, started is
offered no `move`, since such a turn takes no thread action at all (hard
line: a remote client never exceeds what the person allowed).

**A move goes on Move in; an owner's unlock makes it the person's own**
([decision H20](#decisions)). The destination accepts a move only when its
peer grant for the source has the **Move in** item. With a fresh unlock, of
the own-unlock class (an administration session never covers it), from an
owner device on the destination's own owner list, the moved thread is the
person's own thread there. Without one (**Move without unlock** in the move
sheet, or an agent's request the person accepted), it arrives as the source's
grant on the destination allows: under a Full access grant for its Project as
an ordinary thread, and below Full access **limited** to the source member,
journaled as `thread.moved-in@2` with that level before it opens. Its level
is the one the source's **Start and steer threads** item gives there, and
it lands only in a Project that item names: any other answers
`no-eligible-project`, since only the source's agents act on a limited
thread (hard line: a remote client never exceeds what the person allowed).
A limited
Work thread opens at Ask first, and a Code thread approval-gated, or Plan
under a Plan grant; it carries [the fence](#messaging-between-members) exactly as a thread
the source's agents started there, so only the source's agents act on it.
Its cards say which computer it works for and at what level, and **Make it
mine**, from a person on the destination (a window there or a device paired
at Full; never an agent's grant, a device paired below Full, or a device
another computer's person reached it with), lifts the fence, since it makes
the thread the person's own (hard line: a remote client never exceeds what
the person allowed). A
limited thread cannot move on to a third computer; the refusal is
`delegated`. Both the limited level and this refusal hold the same hard line:
a remote client never exceeds what the person allowed. Whatever its level,
a thread that arrives without an owner's unlock is marked as outside
content under the source label `moved-thread`, a Chat thread included: its
conversation is text no owner here confirmed, and the mark is what holds
it to the guardrails outside content gets (hard line: a remote client never
exceeds what the person allowed). A Chat thread has no level
and no other computer's agent reaches it, so it is never limited. A person on the destination
can still raise a limited thread's level, as on any thread there. Move in is in the
full-member grant ([decision H2](#decisions)); a destination with Owners
unticked refuses every move. Usually the source is itself an owner device, so
the person touches Touch ID on the laptop they are leaving; a phone that is an
owner on both hosts can unlock the move instead, from a move the person started
in the source's window ([Confirming on a phone](#moving-a-thread-to-another-member),
below). A source that is not an owner on the destination is told so, with how
to mark it, and offered the phone.

A full member's grant stored before Move in existed has no such item. It
reads as on while the rest of it is still exactly the full-member grant, and
as off once the person narrowed it, so existing hubs take moves without
re-joining. Rationale: a member joining now gets Move in, which alone lets a
move arrive only as the member's grant allows; the owner unlock is what makes
the moved thread the person's own.

**The hub as a destination.** The hub keeps no peer grants, so its own
**Accept moved threads** setting stands where a spoke's Move in item does. It
is on by default, only a window on the hub turns it on or off (Settings ›
Hub › Moved threads), and each change is journaled. The hub checks a move's
sender against the identity key that member joined with, takes moves only
from a spoke or a standby (never a guest). With the fresh own-class unlock
from an owner device on the hub's own owner list the thread is the person's
own; without one it arrives limited at Ask first, as the hub keeps no grant
to read a higher level from. Off, it
answers every move with the same `refused` as a spoke without Move in. A
host whose hub role is on judges a move only as the hub, as its owner routes
do: a spoke that turned its hub role on keeps its old link, and the peer grants
from that link never let a move past Accept moved threads. The hub moves no
thread away: no spoke grants it Move in.

On a Mac source, the window asks its own host for the destination's owner
challenge, which the source fetches signed with its member identity and which
names the ticket route and that exact request body; the desktop's unlock key
signs it after Touch ID, and only the signature passes back through the
source, which sends the ticket request with it. The ticket that answers lasts
fifteen minutes and opens one move from that source. Rationale: Move after
this turn waits for the turn to end without asking the person again, and a
turn that outlasts the ticket ends the move with `unlock-required`.

**Confirming on a phone.** A window with no Touch ID key, or a person who
would rather use their phone, presses **Confirm on your phone** instead. The
source then holds the move, freezing and sending nothing, for at most five
minutes. A phone that is an owner on the source reads what waits there (an
owner read that asks for no unlock, `GET /api/hub/owner/thread-moves/confirmations`),
showing each held move's threads by title and its destination by name. On
**Confirm move**, the phone asks the destination for the move ticket itself, as
an owner on the destination's own list: the destination's owner challenge
names the ticket route and that exact body (the source the phone read the wait
from, never one the listing names, and exactly the held threads), the phone's
own unlock key signs it after Face ID, Touch ID, or the passcode, and the
destination issues the ticket only after that fresh own-class unlock. The phone
then hands the source only the ticket id
(`POST /api/hub/owner/thread-moves/confirm`, an administration-class owner
action on the source). The source spends the confirmation whatever the ticket
turns out to be and moves the threads, destination, and Projects it holds;
the phone cannot change them. A ticket the destination did not issue, or
issued for another source or other threads, is refused at the offer, and that
move ends in This thread can't move with `refused`. A thread that can no
longer be read when the confirmed move launches (a Code thread whose managed
worktree receipt became unreadable) ends with `transfer-failed` and the rest
of its batch carries on. A wait no phone answers ends with `unlock-required`,
and Don't move in the window ends it sooner. Each thread has one claim, from
the moment a window asks to move it until its move starts or its wait ends,
shared by Move with Touch ID, Stop and move, Prepare to shut down, and the
phone: a second way to move a thread already claimed is refused as `busy`
rather than started twice. A phone-held row set to Stop and move stops its
turn only once the phone confirms and the thread is read again, never while
it waits. In Prepare to shut down, Confirm on your phone holds every
destination's rows at once, one confirmation per destination on the phone;
one press uses one way to unlock, so Touch ID for one destination and the
phone for another in the same press is not offered. Every row a batch asks
for, by phone or Touch ID, either starts or comes back named as left out with
its reason: a thread already gone ends as `refused` with its own failure, and
one another move or wait already holds comes back as `busy` with no failure
of its own, since that move says how it ends. The window waits only on the
rows the host took. The phone asks every spoke and
standby computer it can reach for what waits there, since a standby is a spoke
that can move threads away; it never asks the hub, which moves nothing away.
Holding the phone's raw unlock key open for the one confirmation lets the
person authenticate once for both computers; the key is dropped afterwards.
Rationale: the destination's own owner check, with its challenge bound to the
ticket route and body, is unchanged and stays the only thing that authorizes
the move; the source learns nothing it could replay, because a ticket opens
moves only from that source and only of the threads it names; and asking for
an unlock on the source as well keeps a stolen phone without the person's
face, finger, or passcode from even spending a confirmation there. The
waits live in memory only, so a restart ends them and the person asks again.

**Telling the phone a move waits.** When a move starts waiting, the source
tells its owner phones through the phone notification path it already uses for
a waiting approval ([Mobile maturity: delivery path](mobile-maturity.md#direct-delivery-any-host-and-hub),
and the [push sender on the hub](#push-sender-on-the-hub) when the spoke ticked
Push); nothing else is contacted. It sends one notification per wait, never
one per thread: a Prepare to shut down batch for one destination is one
notification, and a batch across destinations sends one for each destination,
since each is its own confirmation. It goes only to the paired devices this
host made for guests on its own owner list, the phones that can confirm here,
and only to one whose Approval needed setting is on; a device paired with the
source some other way hears nothing. The sealed text says only that a move
waits and the destination's name ("A move is waiting for your phone", "To
Office iMac"), with no thread title whatever the phone's thread-names
setting, and tapping it opens the phone's Computers screen, where Moves
waiting for you reads the held threads from each computer itself. With
Notifications off, or no phone registered, nothing is sent and nothing fails:
the list still shows the wait when the person opens the app. Each delivery is
journaled as a receipt naming the device, the outcome, and the time, but no
thread and no wait, since the wait lives in memory only. Rationale: an owner
can already read the held threads' titles from the list, so leaving them out
of the notification costs nothing and keeps them off a lock screen; and
reusing the approval path keeps the phone's own Notifications choices, the
hub's grant, and the rate limit in charge.

**A browser passkey does not confirm a move, and none is planned.** A passkey belongs to the one
origin that registered it, and the destination checks a passkey owner only on
its own origin, so a browser on the source's page holds no passkey the
destination would accept. Confirming from a browser would need the person to
open the destination's own page, which would then have to read what the source
holds and hand the source the ticket: a cross-origin read and a cross-origin
write to the source. Every request that changes something stays same-origin
(see [Owner devices](#owner-devices), Browsers). Touch ID and
an owner phone cover the move, so no new credential, origin allowance, or
related-origin passkey is added for it.

**The person is the same everywhere.** A host has one person, and every member
is that person's own device, so a moved thread arrives as the person's own
thread, as if they had made it in a window on the destination. It is journaled
with the owner device and `owner-unlock`, never as `peer:A`, and its history is
the person's own conversation, not outside content. Taint the history already
carried travels with it. Rationale: the owner unlock is what makes this safe. A
member key alone cannot plant a thread with an invented history, because a
move without the person's presence on an owner device is refused.

**Where it can go.** A thread moves only into a Project of its own mode, and
its kind never converts:

- a Chat thread into a Chat Project, or into no Project;
- a Work thread into a Work Project the person picks, bringing the files of
  its own folder when it has one ([What moves](#moving-a-thread-to-another-member),
  below); and
- a Code thread only into a Code Project bound to a clone of the same
  repository: a remote the source checkout also has, and a base commit the
  destination holds or fetches with its own Git identity.

A move is refused for a thread limited to another computer (delegated here
below a Full access grant, or moved in limited; `delegated`, hard line: a
remote client never exceeds what the person allowed), a thread with a running turn, a thread waiting on the
person, and a thread with a running child run or a pending remote child run.
The move sheet offers **Move after this turn**, which waits for the turn to
end, and **Stop and move**, which stops it and cancels its pending approvals
and questions.

**Stop and move** is only ever the person's own choice in a window, and the
source checks it per thread on the server: the window route acts only on a
thread that window shows, and Prepare to shut down only on a thread its
redeemed batch ticket names that is on this host and not delegated to it.
The destination's unlock is redeemed first, so a declined or expired unlock
stops nothing. The source then stops the thread's work through each mode's
own Stop, the one the person presses in the thread: the running Chat
attempt, the Code provider turn, or the Work turn, which ends the approvals
and questions that turn was waiting on. It also cancels every child run the
thread started here, with its own children, and asks each member running a
child the thread delegated there to stop it. The move starts once the thread
reads as idle; the thread's status says it is stopping meanwhile. A turn
still running two minutes after the stop did not take it, and the move ends
with `busy` rather than waiting on a turn the person asked to end.
Rationale: a runtime that can be force-stopped keeps its turn streaming until
it really ends, so the stop is not instant, but the person is about to switch
the computer off and needs a clear answer. A thread already idle moves at
once without anything being stopped. Nothing freezes the thread between the
stop and the move: a new turn that starts in that moment (a delivered child
result, a message from another member) makes the move end with `busy`, as
for Move after this turn.

**What moves.**

- The thread's journal cut in the `octant.thread-bundle/1` form (transcript,
  evidence, provenance, and taint), plus each thread-owned part that export
  lists as an omission: attachment bytes, admitted original inputs, generated
  images, retained Browser captures, and the Canvases the thread owns with
  their versions. Each is its own manifest part with its size and digest, and
  the destination records it under the new thread with new ids:
  - An attachment arrives on the turn that sent it, and one added but not
    sent arrives unsent. An original input a turn admitted from another
    thread arrives as an attachment of the moved turn, because that thread
    stays on the source. The source reads it with its whole recorded
    reference (thread, Project, attachment, and digest) through the same
    reader a provider turn's inputs pass, so an input a turn could no longer
    be given (its source thread moved to another Project, or the attachment
    is gone or changed) stays behind and is named, and a move never makes it
    available again. The other bulk parts are the moving thread's own: its
    attachments, the images generated in its scope, the captures kept for
    it, and the Canvases whose provenance names it.
  - A generated image arrives as a completed image of the new thread. It
    records no usage on the destination: it ran, and was billed, on the
    source, whose accounting keeps it.
  - A Browser capture arrives without the name of the Browser profile its
    page lived in, because profiles never move.
  - The Canvases the thread owns are every Canvas whose provenance names it,
    the ones its erase would remove. Each arrives with every version, in
    order, in the Project the thread moves into (none for a Chat thread moved
    into none). Its content is unchanged, so a source reference in it still
    names the computer it was read on, with one exception: a design asset
    that names a generated image or Browser capture which travelled with the
    thread is pointed at the copy that arrived, because the destination draws
    a design from its own stores. An asset naming one that stayed behind
    keeps its old reference and draws as missing; the receipt names the part. A Canvas that recorded outside content
    on the source carries that mark from its first version, and marks every
    agent that reads it.
  - A part whose bytes cannot be read on the source, or no longer match the
    digest a turn admitted, stays behind. The move goes on, because the person
    is about to shut the computer down, and the "Moved to" record names each
    part that stayed, up to the first 1,000 (each name cut to 512
    characters), and counts them all. The source bounds the list when it
    packs, before anything is erased, so the record it writes after the erase
    always fits. The erase removes the part with the thread. A part the
    destination cannot record refuses the arrival with `transfer-failed`, so
    the source keeps the thread.
  - The Secret guard reads a Code thread's checkout and a Work thread's
    folder files, not these parts. Rationale: they are
    content the thread already holds and handed its provider, sent to the
    person's own computer over the pinned member link, and a part the guard
    kept back would be destroyed by the erase rather than kept the way a
    refused worktree file is.
- For a Code thread, a Git bundle of its checkout: the commits on the thread's
  branch that the source's remote-tracking refs do not hold, and the
  uncommitted work as two snapshot commits that never join the branch: an
  index commit whose tree is the staged state, on the branch's head, and a
  working-tree commit on top of it whose tree is the working tree, including
  untracked files Git does not ignore. The destination restores the index from
  the first and the working tree from the second, so a file with both staged
  and unstaged edits arrives with both. Rationale: one commit holds one tree,
  and a file staged at one version and edited again holds two. The Secret
  guard checks every file that travels; a file it refuses stays behind and is
  listed. Ignored files (build output, installed dependencies, `.env` files)
  never travel.
- For a Work thread, the files of its own folder, landing where the thread
  works on the destination (maintainer request, 2026-11-09):
  - **Which folder.** Work threads in a Project share its folder, and a turn
    writes files through its shell and the provider's own tools as well as
    through Octant, so which files one thread made cannot be told reliably. A
    move therefore carries a folder only when the thread is its sole user: the
    subfolder of the Project's main folder the thread was started in, when no
    other Work thread on the source that is not deleted works in it or below
    it and no Project's folder is it or inside it. A thread working in a
    folder above it (the Project folder itself, usually) does not count,
    because the subfolder was the one this thread was started in. A thread
    working in the Project folder itself, or in an extra folder (shared by
    definition), moves only itself, and its files stay where they are.
    Folders are compared by the real folder each path names, links resolved,
    so a thread working through a link to the subfolder shares it. A thread
    whose Project has been relinked since it started belongs to the old
    binding and never worked in the new folder, so it carries nothing from
    there and moves only itself.
    Rationale: carrying or removing files another thread or the Project still
    uses would take work from under it, and a guess at which files are this
    thread's could do that silently.
  - **What stays.** The folder is read as a worktree is: ignored files (by the
    Git rules of the repository the folder sits in, when it sits in one), the
    `.git` folder, symbolic links, anything that is not a plain file or
    folder, a path a working directory could not name, and a file the Secret
    guard refuses stay behind. The source walks the folder without following
    a link, so nothing outside it is read, and a folder that is itself a link
    is not carried. A folder inside must still be a real folder at its own
    path both before and after it is listed, so one swapped for a link
    during the walk stays behind, and each file is read only through a
    handle whose device, inode, and real path match what the walk found. A move carries at most 10,000 files and empty folders from
    one folder, and at most 10,000 folders around them (each carried entry
    takes the permission bits of every folder it sits in, and a deep tree
    names more folders than files), the bounds the moved transcript holds its
    entries to; the rest stay behind and are listed.
  - **How it travels.** Every file that travels goes back to back in one
    `work-files` part, with the part's size and digest in the manifest and
    each file's path, size, digest, and permission bits (`mode & 0o777`;
    setuid, setgid, and sticky bits never travel) in the thread bundle's file
    list, so the offer stays one manifest row however many files the folder
    holds. Packing and landing complete every partial filesystem write before
    advancing. A write that makes no progress or fails never acknowledges
    arrival; the source retains any file that could not be packed, and a
    destination checks each completed file size before accepting its landing.
    holds. The list also carries the permission bits of the folder itself
    and of every folder inside it that travels. A
    file up to the Secret guard's read limit (2 MiB) is read once, checked,
    and written from that same read; a larger one travels unread, as a large
    Code file does. Every read goes through a handle, never a path: an
    editor or terminal can swap a file, or a folder on its way, for a link
    after the walk, and reading by path would then pack whatever the link
    points at, outside the folder. Each file is opened without following a
    link in its last step, and the open handle must be a plain file with the
    device and inode the walk recorded, which a swapped folder on the way
    also fails; a file that does not match stays behind and is named. The
    erase's comparisons and the destination's check of an earlier landing
    read the same way. An older destination that does not know the part refuses
    the move rather than dropping the files.
  - **Where it lands.** In the same subfolder of the destination Project's
    main folder, and the new thread works there. A path that holds anything
    (a file, a link, or a folder with anything in it) is never written into;
    the files land instead in a fresh folder beside it,
    `<folder>-moved-<move>`, and the thread works there. When that is taken
    too, the arrival is refused with `transfer-failed` and nothing is written,
    so the source keeps the thread. The files are written into a staging
    folder of the move's own, directly in the Project's main folder (by its
    real path), and renamed into place in one step once every folder on the
    way has been made or found as a plain folder inside it, so a folder
    swapped for a link meanwhile refuses the arrival rather than carry the
    files outside the Project, before the
    thread opens, so a stop leaves either nothing or the whole folder, and a
    file lands with its own permission bits: it is created with them, which
    the umask can only narrow, and then set to exactly them, so a private
    file is never readable by others even while it is written and a script
    stays runnable. Folders are the same: the staging folder and every folder
    in it are made private (`0o700`) while the files are written, each then
    takes its own bits deepest first, and the folder itself takes its own
    just before it is renamed into place, so a private folder never lands
    wider than it was. A retried arrival that finds a folder holding exactly
    these files uses it as it is, rather than landing a second copy, and
    never changes its permission bits: such a folder may be the person's
    own. The thread opens on the Project binding the files landed under: a
    Project relinked to another folder meanwhile refuses the arrival with
    `transfer-failed`, so the thread never works in files that are not the
    moved ones and the source keeps it. A move that is discarded after
    landing leaves that copy where it is; the source still holds its own.
- There is no size limit ([decision H22](#decisions)). A large thread or
  worktree takes longer; the move sheet and Prepare to shut down show the
  size and an estimate, read before anything freezes. The size is what a
  move would send now: the thread bundle exactly, and for a Code thread
  about its Git bundle, read as the on-disk size of the objects the head
  reaches that no remote-tracking ref holds plus each changed or untracked
  file Git does not ignore, counted once at its size on disk. For a Work
  thread with its own folder it adds the size on disk of every file in it
  that is not ignored or a link (a file the Secret guard would refuse is
  still counted, since telling would mean reading every file now; the thread
  bundle is then exact short of the folder's file list); a Work thread whose
  folder stays shows no files row with a size. The bulk parts
  count too, exactly the ones a move would carry: each attachment, admitted
  original input, generated image, and Browser capture at the byte size its
  store recorded, and each owned Canvas as the very text its part would hold,
  read from the versions the Canvas projection already holds (a Canvas records
  no byte size). An admitted input is sized through the same scope check as
  the reader that packs it, so one that would stay behind (its source thread
  moved to another Project, or its attachment is gone or no longer the one the
  turn recorded) is not counted; a part whose bytes turn out unreadable only
  when the move reads them is counted and then stays behind as above. Reading
  it packs, freezes, and writes nothing (not even the index's stat cache), and
  reads no part's bytes. A thread that cannot be measured shows **Size
  unknown** and still moves; a kind of part whose sizes cannot be read leaves
  the rest measured, is left out of the total, and shows its row as **Size
  unknown**, and it never holds the move back. The
  estimate divides the size by the rate the latest full chunks to that
  member reached (up to the last 32 full 512 KiB chunks, kept while the host
  runs), or by an assumed 1 MiB a second when no full chunk to that member
  has been timed, and says which. A batch's moves run one after another, so
  its estimate is its total's. Rationale: a short chunk's time is mostly the
  round trip, so only full chunks set the rate; a rate from an earlier run
  may be from another network, so it is not kept; and the assumed rate errs
  long, because a person about to switch the computer off is better served
  by an estimate that is too long than one that is too short.
- Never: credentials and sign-ins, the provider's own session, remembered Full
  access, session grants and "always allow" answers, running terminals and
  processes, dev-server previews, Browser pages and profiles, device panes,
  routines, Project memory, and Project artifacts (which
  [artifact replica sync](artifact-replica-sync.md) carries when it is on).
  The receipt names each one that applied to the thread.

**Steps.**

Before the person picks a destination, Environment asks each member
which of its Projects would take the thread
(`POST /api/hub/peer/thread-moves/projects`, naming the mode and, for Code,
the source checkout's remotes, each without the user name, password, query
and fragment a clone made with a token names in its URL, as a handover's
notice names its remote too; hard line: nothing leaves unless the person
sent it or chose where it goes). A member answers with Project names and ids
only when its peer grant for the source has Move in; every other sender gets
the refusal a move would, and a member that does not answer is listed as
unreachable.

1. **Freeze.** The source journals `thread.move-started@1`, and the thread
   becomes read-only, showing "Moving to" and the member's name. Nothing leaves
   the source before the freeze is recorded, so at most one copy can take a
   turn.
2. **Offer.** The source asks the destination for an owner challenge naming
   the offer route and the offer's hash, the person unlocks, and the source
   sends the signed offer (`POST /api/hub/peer/thread-moves`): the move id, the
   mode, the destination Project, and the manifest of parts with their sizes
   and digests. The destination checks the unlock, the Move in item, and the
   Project rule above, and answers `ready` with a one-use receiving ticket
   bound to that move id.
3. **Transfer.** The source sends the parts in chunks
   (`POST /api/hub/peer/thread-moves/chunk`, naming the move, part, and chunk) directly over the
   destination's pinned listener; the hub carries nothing. Each chunk is
   checked against its digest. A cut transfer resumes from the last chunk the
   destination acknowledged, after a reconnect or a source restart, and the
   destination keeps a partial transfer for seven days.
4. **Arrive.** `POST /api/hub/peer/thread-moves/finish`. The
   destination checks the whole manifest, creates the new thread with its own
   id, journals `thread.moved-in@1` with the origin member, the origin thread
   reference, and the move id, and holds the thread as **arriving**: listed,
   read-only, and unable to start a turn. For Code it makes a managed
   worktree, checks out the branch (keeping its name when that is free there,
   otherwise adding a suffix), and restores the index and the working tree
   from their two snapshots. For a Work thread with its own folder it lands
   the files first, as [What moves](#moving-a-thread-to-another-member)
   says, and opens the thread working where they landed. It answers
   `arrived` with the new thread's reference.
5. **Commit.** The source sends
   `POST /api/hub/peer/thread-moves/commit`. The destination journals
   `thread.move-committed@1`, makes the thread active, and answers
   `committed`. The source then journals `thread.moved-out@1` and erases its
   copy.

Every request carries the move id and is idempotent, the way a delegation
request is: a lost answer is asked again, and a state the destination already
reached is answered again rather than repeated.

**Erase on the source** ([decision H21](#decisions)). Once the destination
answers `committed`, the source erases the thread through the ordinary thread
purge: its bulk content, projections, attachments, and child runs go, and its
token and cost aggregates stay for host accounting, as for any purge. The
journaled `thread.moved-out@1` keeps the move id and the destination reference,
so an old link, a notification, or a search on the source shows "Moved to" the
member with **Open there**; the purge tombstone itself stays as it is for
every purge. A managed worktree the thread owned is removed with its
local branch only when everything in it travelled. When it holds anything that
stayed behind (a file the Secret guard refused, or any ignored file such as a
`.env` or a local configuration, or an edit made in the folder after the
snapshot), the source moves the worktree out of the managed folder, beside it
as `<worktree>-moved-out-<move>`, so the purge leaves it in place; it is no
longer owned by any thread, and the tombstone lists those files with **Remove
worktree**, which only a person can choose. The source decides this at erase
time by comparing the folder with the snapshot it sent, because a Code
thread's freeze stops its turns and commands but not an editor or terminal the
person has open there. The move sheet names the same
files before the move starts. Rationale: those files have no other copy, so
removing the folder would destroy work the move never carried. Nothing is
pushed or deleted on a remote. A thread that worked
in the Project's current checkout leaves that folder as it is, because Octant
never resets the person's own checkout, and the receipt says the changes also
remain there. A Work thread's own folder that travelled is cleared at erase
time, deleting only what the erase has just proved travelled, because a
frozen Work thread stops its turns, not an editor or terminal the person has
open there, and a check of the whole folder followed by a recursive removal
could destroy a file written in between. Each file that travelled is first
renamed into the move's set-aside folder beside the folder,
`.<folder>-octant-moving-<move>` (same file system, named for the move, each
file in it named by its position in the move's file list, which the source
keeps), so a write to its path afterwards makes a new file that stays; only
the moved file is then compared with the size and digest that travelled and
deleted when it matches. Only the very file that was packed is set aside:
the source keeps each file's device and inode from packing (never sent), and
a file found at the path with another identity (one reached through a folder
swapped for a link, or one the person replaced since) stays where it is, and
something swapped in just before the rename goes straight back through the
same path. One that no longer matches is put back, or kept
beside its path as `<file>-kept` when the path has been taken again. Folders
that travelled (empty ones the move carried, and those holding a carried
file) are then removed bottom-up one at a time with a plain remove that fails
on any folder still holding something, so a folder the move left out stays
and keeps the folder with it, the set-aside folder only when empty,
and nothing is ever removed recursively. A clean-up can stop after setting a
file aside and before settling it (the host stops, or a step fails), and that
file may be the only copy of an edit made after the move packed. So the
source records that the clean-up started, and where it sets files aside,
before it sets aside the first one, replacing that note whole (written
beside it, then renamed over it) so a stop mid-write cannot empty it, and an
erase that finds the note unreadable fails rather than finishing without it;
a failed clean-up records no outcome, so
the erase runs again; and every clean-up first settles whatever the
set-aside folder already holds the same way (deleted when it matches what
travelled, otherwise put back or kept as `-kept`), before setting anything
else aside. A clean-up that has started finishes even if another thread has
started working in the folder since. The erase reports the folder removed
only when nothing is left in it or set aside. When anything is
left (an ignored file, a link, a file the Secret guard refused, one past the
bound, a file changed since the move packed, or one added during the
clean-up), the folder stays where it is with exactly that, and the tombstone
names it and those files; a file that could be neither put back nor kept
beside its path stays set aside and is named by its path there. It is the
person's folder, so nothing offers to remove it. A folder another thread has
started working in since the move packed, before any clean-up started, is
kept as it is. The source keeps what travelled and what the erase decided
beside the move's parts, never sent, so an erase run again after it finished
reports the same and removes nothing twice. The purge also starts the existing withdrawals: messages the
thread sent that are not yet delivered are withdrawn, and messages waiting for
it are refused.

**The tombstone and Remove worktree.** A thread pane on the source whose
thread this host recorded as departed shows the tombstone in its place.
Opening the thread again after its pane closed (an old link, a notification,
or a search) opens that pane even though the purge erased the thread's
record: the shell opens a Chat, Work, or Code thread's own pane, and none of
its other surfaces, for a thread id that matches a departure this host
recorded, and binds no Project, so the window keeps the context it reads and
gains no thread authority (no command, composer, or thread data). Any window
on the source may open one, because it carries nothing; only a local desktop
window shows its content, because the status and Remove worktree routes are
the loopback desktop routes, and any such window may already read every
departure this host records. A thread id with no departure is refused as
before. The
files it lists are the ones the erase-time comparison found: every path whose
content differs from the snapshot, and every ignored entry (Git names a wholly
ignored folder by the folder). The departure records the first 200 by name
and counts the rest, because the snapshot is forgotten once the move settles.
A Work thread's kept folder is listed the same way (the first 200 entries that
stayed, then the rest counted, a wholly ignored folder named by the folder),
with no Remove worktree, because the folder is the person's own.
Remove worktree is a window action on this host: the window must show the
thread's pane in a mode it reads on this computer, and the request names the
move, never a folder. The host removes only the folder that move's departure
recorded, and only while Git lists it as a linked worktree of its repository,
never a main checkout or a folder Git does not list; the removal is forced,
because the untracked and ignored files are exactly what the person chose to
remove. The thread's local branch and every remote stay. It journals
`thread.moved-out-worktree-removed@1` on the move and records the removal on
the departure; a second press answers `removed` without removing or journaling
again, and a folder already gone counts as removed. No agent, routine, tool,
peer, or paired device reaches it.

**Open there** opens the moved thread on the destination's own web app, in
the person's default browser, not in this window. The page is the
destination's web app origin, as its signed roster entry names it (H15:
`https://`, its first `.ts.net` name, and its listener port), with the
continue link that member's paired-browser screen reads at load
(`?continueMode={mode}&continueThread={thread}`), which opens a Chat, Work,
or Code thread by its id with no Project. That page admits the browser the
way it already would there (a guest, an owner's passkey) or asks it to pair,
so this computer grants nothing and the destination judges every action as
it does for any browser. The status route reports the destination's web
origin beside its name, read from the roster this host holds when asked, so
a member that left the hub or lists no Tailscale name has none. The window
names only the thread to a desktop channel (`thread-move:open-there`); the
desktop main process asks the host for that thread's status with the
window's own capability (a window that does not show the thread is refused
as for every departure route), builds the page from the reported origin and
destination thread, refuses anything but https on a `.ts.net` name with no
path, query, or credentials of its own, and hands it to the default browser
through its validated open-external path. No departure records a
destination Project, because the page needs none. When there is no web
origin, the window has no such channel, or the desktop refuses, Open there
copies the moved thread's link in the form an Octant phone opens
(`octant://hosts/{member}/threads/{mode}/{thread}`; a member is named by its
host id), and the line under it says this window can't open threads on that
member and that the Octant phone app opens the link. Rationale (checked
2026-11-09): no window shows a thread another member holds in place. A
pane's content always comes from the window's own host, whose context is
always this computer; a pane's host id only marks a thread as elsewhere and
refuses it, and the federated paired computers a desktop window reads carry
Running services and resources, not threads. Handing the `octant://` link to
the system does not help either: the desktop app registers the scheme, but
its handler takes only Code links and the Work and Chat `new` and `thread`
links, each of which opens a thread on this computer's host.
The destination's own page is the one existing view of its threads, so Open
there uses it; a view of another member's thread inside this window is not
built.

**Interruptions.**

- **The source goes away after `arrived` and before `commit`.** Once the
  source has been unreachable for five minutes, the destination offers
  **Activate anyway** on the arriving thread, a person's act there (a window,
  or an owner device with a fresh unlock). The source's freeze is already
  recorded, so the source cannot have continued. When the two next reach each
  other, the source learns `committed` and erases.
- **The source restarts during a move.** A frozen thread with a move in
  progress resumes by itself: a `committed` answer erases it, `arrived` sends
  the commit, a partial transfer resumes, and a refused, discarded, or unknown
  move unfreezes it with a receipt that says why.
- **Cancel.** The person can cancel until `committed`. The source asks the
  destination to discard what it holds and unfreezes when the destination
  answers. While the destination cannot be reached the thread stays frozen and
  offers **Take back here**, which unfreezes it at once and journals that the
  destination may still hold a copy. If that copy is later activated, both
  threads show "Also continues on" the other member, and neither is erased
  automatically.

**Continuing on the destination.** The thread keeps its guardrail level where
the destination Project allows it; Full access never carries and needs its
own unlock there. Its provider and model are re-resolved against the
destination's catalog, as for any handoff: a Code thread arrives on the
destination's own instance of the provider kind it ran on, with the same
model, and a destination with no provider of that kind refuses the move with
`no-matching-provider`, because another kind cannot be assumed to know the
model. A Code thread arrives as a managed thread started from the moved
commit and the two snapshots, and its earlier conversation arrives as a moved
transcript the first turn carries once; past operations are not recreated
one by one.
The next turn runs on the destination's own sign-in with the ordinary
disclosed text handoff and original-input checks
([Architecture: stop reasons](provider-sessions.md#stop-reasons)). The
provider's own session never moves.

#### Prepare to shut down

Prepare to shut down moves many threads at once, for the moment the person is
leaving. It asks before anything moves, and its defaults are chosen so that
the usual case is one press and one unlock.

- **Where it opens.** From **Prepare to shut down…** in the application menu
  (File on Windows and Linux) and the menu bar, and from the existing quit confirmation: when Quit would
  ask about open sessions and this host is in a hub with a member that can take
  at least one of its threads, the confirmation gains **Move threads first…**,
  which opens Prepare to shut down instead of quitting. Cancel stays the
  default there and Quit and stop work is unchanged. An operating-system
  shutdown, logout, or updater restart stays immediate and offers nothing,
  because it cannot wait for a person.
- **Which threads.** Every thread on this host with a running turn or a
  question waiting on the person, and every open (not completed or archived)
  thread with a turn in the last 14 days. Older open threads fold under one
  "Older threads" row, closed, each staying here unless the person opens it and
  chooses otherwise. Delegated threads are listed as staying here with their
  reason.
- **The destination.** One **Move to** choice applies to every row set to
  move: the member the person last moved a thread to, otherwise the hub when it
  can take threads, otherwise the first eligible member that is online. A row
  may name another member through its own choice: its menu lists, after its
  own choices, **Move to** each other member that can take it (after this
  turn when it is busy), and the row then moves there whatever the head
  names. Changing the head leaves such a row alone, as it does every row the
  person set.
- **Each row's starting choice.** A thread the destination can take starts on
  **Move**. One with a running turn or a waiting question starts on **Move
  after this turn**; nothing is stopped unless the person picks Stop and move.
  One the destination cannot take starts on **Leave here** with its
  [reason](#a-thread-that-cannot-move) shown, and when it is a Code thread its
  choice also offers **Hand over**. A handover writes a commit and may push, so
  it is never preselected. Only a Code thread that cannot move offers it: one
  that can moves with its whole history, which a handover would leave behind.
  Changing the destination re-evaluates every row that
  still holds its starting choice and leaves the person's own choices alone.
- **One press, one unlock per destination.** The primary action moves every
  row set to move or hand over. A batch is one ticket per destination naming
  every thread in it: the destination's owner challenge covers that list, and
  the ticket then opens one move of each named thread and nothing else, so
  one unlock covers the batch it names and nothing else. The batch's moves run
  one after another, so most are done early, and a thread set to move after
  its turn starts when that turn ends. When rows move to more than one member,
  the press asks each destination's owner challenge and Touch ID in turn, the
  head's first. A destination whose unlock is declined, whose challenge is
  refused, or whose request fails outright moves nothing; the others still
  move, its rows count as staying here with the reason on each row, and the
  screen names that destination. Rows set to hand over are handed over one
  after another once the unlocks are asked, each telling the head's
  destination so it shows under its Handovers; one that is refused or whose
  request fails stays here, named on its row and in the screen's alert. A row
  set to move or hand over that did not is never counted toward Safe to shut
  down. A handover that pushes but leaves files out, because the Secret guard
  refused them, counts as handed over, yet those files have no other copy:
  its row names them, and the screen never says a plain Safe to shut down
  while any are left, saying instead how many files stay on this computer
  and naming them, as a move's tombstone names the files its kept worktree
  holds. Like the listing and the batch, a row's handover acts for the whole
  host, so it reaches a Code thread in any Project, open in this window or
  not; the window route for one thread's handover still acts only on a
  thread that window shows. The source hands over that way only what the
  listing offers Hand over for: a Code thread on this host, not delegated to
  it and not waiting to move, that the head's destination cannot take. The
  handover itself is the same as from the move sheet, so it still refuses a
  held or frozen thread. It never runs the agent's summary turn, since the
  dialog has no switch to ask for one, and no tool, agent, or routine
  reaches it.
- **Progress in the menu bar.** While the batch runs, the menu bar shows how
  many of its threads have ended out of how many (`3/9` beside the glyph,
  after only the host's own `!`) and a **Moving threads** line in its menu,
  so hiding the dialog leaves the progress in sight. **Prepare to shut down…**
  sits in the menu bar while the window last saw this host in a hub with
  another member, or a batch runs, and brings the dialog back in the window
  that runs the batch. Only that window's dialog changes the menu bar's
  progress, so another window's dialog with nothing running cannot clear it;
  closing that window lets the batch's progress go.
- **Finishing.** The screen says **Safe to shut down** only when every chosen
  thread is committed, or handed over and pushed. A thread whose move cannot
  finish shows [This thread can't move](#a-thread-that-cannot-move) with its
  reason and recovery on its row, and while any chosen thread failed, the
  screen says how many threads stay on this computer and lists them instead.
  When it was opened from the quit confirmation, it ends with Quit Octant as
  its primary action; quitting still goes through the guarded shutdown.

Rationale: a person shutting down wants their work to come with them, so
moving is the default wherever it can succeed, and the screen asks once, not
once per thread. Anything that writes outside the thread (a commit, a push) or
stops work (Stop and move) stays a choice the person makes.

#### Handover

When a Code thread cannot move properly (no member is reachable, the
destination has no Project bound to the repository, the destination refuses,
or the transfer fails or cannot finish in time), or the person picks **Hand
over instead**, the source offers a handover:

1. **Freeze**, as for a move, journaled as `thread.handover-started@1`.
2. **Write the note.** The host composes it from the journal: the thread's
   title and objective or Git binding, the person's latest instructions,
   the agent's latest answer, the plan or task list, the files changed against
   the branch's base, the last recorded check or test result, the approvals and
   questions the freeze cancelled, and what stays behind (ignored files,
   terminals, previews). When the thread's provider is reachable and the person
   left **Ask the agent to summarize** on, one bounded turn of the thread's own
   agent adds where the work stands and what comes next; if that turn fails or
   runs past two minutes, the note goes without it. The note is at most
   32 KiB, passes the Secret guard and redaction, and names no absolute path.
   The turn is sent the way a thread hand-off document is: a fresh single-use
   session on the thread's provider and model, with Plan access, no tools
   and an empty scratch folder, reading the thread's export cut in its prompt,
   so it can change nothing. It runs on Commit and push only, never for the
   preview, and only when the window's request says so; a request that does
   not say spends no turn. The answer is filed under its own heading, "The
   agent's summary", clipped like the other sections, and the whole note,
   that section included, is redacted and has every home, temporary, system,
   and drive folder replaced by "a folder on" the source computer. It never
   enters the thread's transcript: `thread.handover-started@1` records whether
   it was `added`, or why not (`unavailable`, `failed`, `timed-out`), and is
   silent when the person turned it off.
3. **Commit everything.** One commit on the thread's branch, or on a new
   `octant/handover/<thread slug>` branch when the thread works on the default
   branch or a detached head, takes the tracked changes and the untracked files
   Git does not ignore, under the Secret guard as for a move. Its message is
   the note, with the trailers `Octant-Handover: <handover id>` and
   `Octant-Origin: <member name>`, under the thread's own commit identity.
4. **Push**, when the branch has a remote: the existing Code push with the
   person's own Git identity, never forced and never to the default branch.
   Without a remote, or when the push fails, the handover stays on this
   computer and the receipt says so.
5. **Tell the destination**, when one was chosen and can be reached: a signed
   notice (`POST /api/hub/peer/handovers`) naming the repository remote, the
   branch, and the handover id, so it shows under **Handovers** on the
   destination's start screen before its next fetch.

The source thread stays frozen, marked "Handed over" with the branch. It is
erased the same way as a moved thread once a destination reports that it
continued the handover (`POST /api/hub/peer/handovers/:handoverId/continued`),
then or the next time the two reach each other. **Take back here** unfreezes it
instead; a handover continued after that leaves both threads with the "Also
continues on" notice.

On the destination, **Continue handover** is a person's act. It fetches the
branch with the destination's own Git identity, creates a Code thread in a
Project bound to that repository on a managed worktree at that branch, and gives
the first turn the note as a labeled text handoff. A branch whose tip carries
an `Octant-Handover` trailer is listed after the destination's next fetch even
without a notice: the destination reads the remote-tracking branches its Code
Projects' clones already have and fetches nothing to look. A found branch names
no provider, so it continues on the destination's own default model (the one
delegated Work runs on) and is refused as `no-matching-provider` without one.
Its continued report goes to the one member whose name its `Octant-Origin`
trailer gives; with none or several, no report goes and Take back here stays
open on the source. A found handover the destination made itself, already
lists from a notice, or already settled is not offered. A host tells its own
handovers by their ids, never by the `Octant-Origin` name, which another
computer may share; it keeps the id of each handover continued here, and of
each it made that was continued elsewhere or taken back, because the branch
tip still names it. A notice that arrives for a handover already settled
here is answered but not listed. The source
erases only for a report naming the commit it made, since anyone who can push
to the repository can write a branch claiming a handover's id. A note read
from a branch came through a remote others may be
able to push to, so it is framed as outside content and marks the thread with
`thread.external-content-ingested@1` under the source label `handover-note`.

Chat and Work threads have no branch to carry them, so they have no handover:
when their move cannot finish they stay on the source, unfrozen. Nothing is
exported to a file ([decision H23](#decisions)).

#### A thread that cannot move

A move that cannot finish always ends in an explicit error, never a silent
return to the source. The source journals `thread.move-failed@1` with one
reason, unfreezes the thread, and shows **This thread can't move** with that
reason in the move sheet and as a notice on the thread itself, which stays until
the person dismisses it or the thread moves. The reasons are:

| Reason                    | Meaning                                                                                                                                                                                                   |
| ------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `busy`                    | A turn runs, the thread waits on the person, or a child run or remote child run is still going, and the person did not choose Stop and move, or the turn did not stop within two minutes of Stop and move |
| `delegated`               | The thread was delegated to this host by a peer and belongs to that delegation                                                                                                                            |
| `unlock-required`         | The person declined the unlock, it expired, or this device is not an owner on the destination                                                                                                             |
| `refused`                 | The destination refused: no Move in item, Owners unticked, or the source is no longer in its roster. It answers every one of these in the same words                                                      |
| `no-eligible-project`     | The destination has no Project of the thread's mode that accepts it (for Code, none bound to the same repository)                                                                                         |
| `destination-unreachable` | The destination could not be reached before the offer, or stopped answering during the transfer and the person gave up waiting                                                                            |
| `transfer-failed`         | A part failed its digest check twice, or the destination could not unpack it                                                                                                                              |
| `no-matching-provider`    | The destination has no provider of the kind the thread ran on, so it cannot continue it                                                                                                                   |

For a Code thread the same error offers **Hand over instead**. A handover that
cannot finish its push says so as its own error (`push-failed`, or `no-remote`
when the branch has no remote): the commit and note stay on this computer, and
the receipt says the work is not on any other computer yet. Rationale: the
person is about to switch the computer off, so a thread left behind without a
clear error would look moved and be unreachable until the computer comes back.

Rationale: a move is a fork to another computer with an erase behind it, not a
shared or replicated journal. Each host keeps one writer and its own journal,
which the rest of this design depends on, and freezing before anything is sent
and erasing only after `committed` means two copies can take turns only when
the person chose Take back or Activate anyway. Git carries a handover because a
Code thread's work already lives there and every member fetches it with its
own identity, so no new transport or file format is needed.

#### Moving a thread: screens

**Moving a thread starts in Environment and nowhere else in the thread.** The
behavior and its rules are in
[Hub and spokes: moving a thread](#moving-a-thread-to-another-member);
this is how it looks.

- **Where it stands.** Environment leads with the computer's row: the screen
  glyph, the host's name and what opens or copies the folder
  ([Environment tool](workspace-presentation.md#environment-tool)). It is the
  first thing Environment says, because where a thread runs is what a move
  changes. Moving is rarer than reading or opening, so its controls stand in
  the folder's row right under it, last in what that row opens to. The row opens
  by itself while a move waits for the person or its outcome is unknown, and
  when the thread's menu or the palette asked for the move. On a host that is
  not in a hub, the controls are
  one neutral sentence, "Join a hub to move threads between your
  computers", with **Set up** opening Settings › Computers & devices › Hub. A paired
  screen without owner powers on the source sees the row without its move
  content.
- **Choosing a destination.** The controls list the person's other
  computers from the roster under **Move to**, guests excluded, each a 36px row:
  its glyph, its name, and one chip for its state. Eligible members come first
  (Online, or Asleep when the hub's wake service could wake it). Members that
  cannot take this thread stay listed and disabled, with the reason as the chip
  (No matching repository, or No matching Project for Chat and Work; Not
  accepting moves; Offline), so the person learns why rather than wondering
  where a computer went. A member answers Move in off, Owners off, and a
  source it no longer lists in the same words, so they share one chip; a Mac
  that is not an owner there is told so at the unlock, in the move sheet. Choosing a
  member shows its Project under it: chosen for the person when exactly one
  Project fits, otherwise a compact picker listing only Projects that fit (for
  Code, each with its repository in mono). **Review move** is the row's own
  action, a full-width secondary button, disabled until a member and Project
  are chosen.
- **The move sheet.** Review move opens a dialog, 480px wide, a full-height
  sheet at phone width. Its title is "Move to" and the member's name, with the
  thread title under it in meta ink. A route line reads from the source to the
  destination: each host's glyph tile and name, an arrow between them, and the
  destination Project after a slash. **What moves** follows as rows with their
  sizes in tabular figures at the right: Conversation (the turn count), one
  row for the attachments, admitted inputs, generated images, Browser
  captures, and Canvases together (None when the thread has none), the
  branch name in mono with its commit count and uncommitted `+`/`-` counts
  (Code), and the files in its own folder with their size (Work, when the
  thread is that folder's only user; a Work thread whose folder the Project
  or another thread shares says, in their place, that only the thread moves
  and its files stay on this computer). A total line gives the size, every row included, and an estimate,
  and one meta sentence under it names what the estimate rests on: the speed
  earlier moves to that member reached, or the assumed rate when none has
  been timed. The sheet opens at once; the line reads Measuring… until the
  sizes arrive, and Size unknown when they cannot be read. A row whose parts
  could not be sized reads Size unknown in place of its figure, and the total
  counts the rest and ends "1 size unknown". Neither holds the move back. **Stays here** is a closed disclosure naming each part that
  applies (terminals, previews, Browser pages, ignored files with their count,
  Full access and grants, sign-ins, and for Work the folder's ignored files,
  links, and files holding a secret, with which the folder stays). When the worktree holds files that stay
  behind (refused by the Secret guard, or ignored), the disclosure opens by
  itself, lists them, and says the worktree folder stays on this computer
  with them. One sentence states the consequence in
  plain words, never a warning colour: "This thread is erased from this
  computer once" and the member's name "has it." A busy thread adds a two-way
  choice above the buttons, Move after this turn (selected) and Stop and move.
  Choosing Stop and move turns the consequence sentence's tail into "The
  running turn stops now, and its pending approvals and questions are
  cancelled." and the primary into **Stop and move with Touch ID**; until the
  turn has stopped, the move's line in Environment reads Stopping and its progress
  line "Stopping this turn, then moving to" the member's name.
  The primary button names the unlock it asks for: **Move with Touch ID**, or
  **Confirm on your phone** in a window with no Touch ID key. Beside Move with
  Touch ID, **Confirm on your phone** is an outline button, and one sentence
  above the buttons names the phone it means (one that is an owner on the
  destination). A browser passkey does not unlock a move, so no **Move with
  passkey** button is offered. **Move without unlock** is an outline button
  after Cancel; the same sentence says that without an unlock the thread moves
  only if the destination takes threads from this computer and, for Work and
  Code below Full access, works only for this computer's agents there until a
  person there makes it theirs. Cancel sits beside them, and a Code thread has
  **Hand over instead** as a quiet text button at the sheet's start edge. Focus
  lands on the primary button, Escape cancels, and the unlock prompt is the
  platform's own.
- **Waiting for your phone.** Confirm on your phone closes the sheet and puts
  the move's line in Environment on Waiting for your phone. Under it stands
  "Confirm on your phone to move this thread to" the member's name, with the
  time the wait ends, and **Don't move** as an outline button. The host
  freezes nothing while it waits, but the composer gives its place to the
  frozen bar titled Waiting for your phone, with the same sentence and Don't
  move, because a message sent then would start a turn the move would have to
  wait for. The phone app lists each waiting move under **Moves
  waiting for you** ("Move" the thread's title, or the thread count, "from"
  this computer "to" the member), with **Confirm move**, which asks for the
  phone's unlock once. A wait that ends unanswered becomes This thread can't
  move.
- **While it moves.** The sheet closes when the unlock succeeds. The composer is
  replaced by a frozen bar in its place and height: a determinate progress
  line, "Moving to" and the member's name, the moved and total sizes with the
  estimate in tabular figures, and **Cancel move** at the end. The transcript
  stays readable and every control that would change the thread is disabled
  with "Moving" as its reason. The move's line in Environment reads Moving with the
  percentage, and the title row's environment mark carries a small arrow
  badge. Assistive technology hears the start, every quarter, and the end
  through one polite live region, never each chunk. The same bar, without the
  progress line, holds the composer's place whenever something else holds the
  thread: "Moving to" the member "after this turn" with **Don't move** (a
  message sent then would start another turn and keep the move waiting),
  "Handed over on" the branch in mono with **Take back here**, and on the
  destination "Arriving from" the member, with **Activate anyway** once it is
  offered. A failed move holds nothing, so its composer returns.
- **Moved.** On `committed` the pane becomes the tombstone: the source and
  destination route line, "Moved to" and the member's name with the time, and
  **Open there**, which opens the thread on that member's own web page in
  the default browser and says under the button, in one polite line,
  "Opened on" the member's "own page in your browser." When that member
  serves no web page it copies the thread's link in the form an Octant phone
  opens instead and says "Link copied. This window can't open threads on"
  the member, "the Octant phone app opens this link." Nothing opens inside
  this window
  ([why](#moving-a-thread-to-another-member)).
  The thread's
  sidebar row leaves this host's list; a window that reads both hosts shows it
  under the destination with the cloud glyph, so it appears to travel rather
  than vanish. One notification says the move finished. When the worktree was
  kept, the tombstone adds one row under the route line: the files that stayed
  with it in mono (the first 200, then "and" the rest counted), the folder,
  and **Remove worktree** as a quiet button that asks once before removing
  it, saying the files have no other copy and that the branch and its remote
  stay. Once removed, the row says so in one sentence. When a Work thread's
  own folder was kept, the row says "Its folder stayed on this computer at"
  the folder in mono, lists what stayed the same way, and offers no remove
  action, because the folder is the person's own; the Moved notice says its
  folder held files that stayed here and names the folder. Opening the moved
  thread again after its pane closed (an old link, a notification, or a
  search) opens the same tombstone in the active pane without changing the
  window's Project; a window that cannot read this computer's moves (a remote
  client) shows the pane without the tombstone. When a part of the thread
  could not be read and stayed, the tombstone and the Moved notice name each
  one in a sentence after the time (the first 1,000, then "and" the rest
  counted).
- **This thread can't move.** A failed move unfreezes the composer and says so
  in its pill and among the move's controls in Environment: the title
  "This thread can't move", the reason in one sentence, and its recovery as
  buttons (**Try again**, **Choose another computer**, and for Code **Hand over
  instead**). It uses the warning ink, because the person is about to switch
  this computer off and must not mistake the thread for moved; it stays until
  dismissed or the thread moves.
- **Arriving.** On the destination the thread's row and pane show an Arriving
  chip, a neutral wash, with the source's name. When the source has been
  unreachable for five minutes, the pane's notice offers **Activate anyway**
  with one sentence saying the source froze before it went away.
- **Handover sheet.** Hand over instead opens the same dialog shape titled
  "Hand over through Git": the branch in mono (or the new
  `octant/handover/` branch it will create), the remote it pushes to, a
  read-only note preview closed to its first lines, the Ask the agent to
  summarize switch (on) with one muted sentence saying one turn of the
  thread's agent adds where the work stands and what comes next and that the
  note goes without it if the turn fails or takes over two minutes, and
  **Commit and push** as the primary button, or **Commit** when there is no
  remote, with a sentence saying the work then stays on this computer. While
  the summary turn runs, a status line reads "Asking the agent to
  summarize…" and the switch is disabled.
- **Prepare to shut down.** One dialog, the medium width (560px) and at most 80% of the
  window's height, with its list scrolling between a fixed head and foot. It
  reads as a decision already made for the person, which they can glance at
  and confirm:
  - **Head.** The title "Prepare to shut down", one meta sentence ("Move your
    threads to another computer before this one goes off."), and the **Move
    to** control: a compact menu button with the destination's glyph, name,
    and state chip, listing every member with its own chip (eligible ones
    first, ineligible ones disabled with their reason).
  - **Rows.** One 44px row per thread, with running and waiting threads
    first, then newest activity. Show the title (truncating first), the
    Project in meta ink, the size in tabular figures, and the row's
    choice as a trailing menu button showing its current word (Move, After this
    turn, Stop and move, Hand over, Leave here). Its menu lists the row's own
    choices, then **Move to** each other member that can take the thread ("Move
    to" the member's name, with "after this turn" for a busy one). A row moving
    somewhere other than the head's destination names that member in the
    button, and drops the head's reason chip. A row that cannot move shows
    its reason as a small neutral chip before the button. A running thread
    carries the spinner the sidebar uses; a waiting one, the warning dot.
    "Older threads" is one closed disclosure row with its count.
  - **Foot.** One summary line that updates as choices change, in plain words
    with tabular figures ("8 move to Mac mini · 1 hands over · 2 stay here ·
    1.4 GB, about 2 min"), with the estimate's basis under it as one meta
    sentence, as in the move sheet; a row whose size cannot be read says
    Size unknown and still moves, and one whose bulk parts alone could not be
    sized says "At least" what was measured, counted in the total as one size
    unknown. Then the buttons: Cancel, and the primary, which
    names the count and the unlock (**Move 9 threads with Touch ID**; **Move 9
    threads** when more than one destination needs its own unlock, asked in
    turn; **Hand over 2 threads** when only handovers are set, which need no
    unlock). **Confirm on your phone** sits beside it as an outline button, and
    is the primary in a window with no Touch ID key: every destination's rows
    are held for the phone at once, one confirmation per destination on the
    phone, and a row it holds reads Waiting for your phone until the phone
    confirms. With nothing set to move, the primary is disabled and the summary
    says why. When a destination's unlock is declined or its request fails,
    the foot's alert names it, the other destinations still move, and each of
    its rows reads Stays here with a small neutral chip saying why (Not
    unlocked, Not an owner there, Offline, Not accepting moves, Couldn't
    start, or Moves next past one unlock's limit). A row the host did not take
    from a batch it started reads Stays here with Already moving (another move
    or wait holds it) or Can't move (its thread is gone), and the batch never
    waits on it.
  - **While it runs.** The dialog stays and becomes the progress view: a
    determinate bar under the head for the whole batch, and on each row a thin
    progress line and a state word in place of its choice (Waiting, Moving with
    its percentage, After this turn, Stopping, Moved with a check, Handing
    over, Handed over, Handed over, not pushed, Can't move, Can't hand over).
    A handover that left files out because they hold a secret reads "Handed
    over · 2 files stayed here", with the file names in mono meta ink after it.
    Escape or closing hides the dialog without stopping anything; the menu bar
    shows the batch's progress as the ended and total counts beside its glyph
    ("3/9") and a disabled "Moving threads · 3 of 9" line above **Prepare to
    Shut Down…**, which brings the dialog back in the window that runs the
    batch. The menu bar lists Prepare to
    Shut Down… while the window last saw this host in a hub with another
    member, or while a batch runs. Each moving thread also shows the single-move frozen bar
    in its own pane. Assistive technology hears the start, each thread that
    finishes or fails, and the end, through one polite live region.
  - **Done.** The head becomes a success check and **Safe to shut down**, with
    the count moved and where ("8 moved to Mac mini, 1 to Desktop, 1 handed
    over."). When a handover left files out, the head reads "Safe to shut
    down; 2 files stay on this computer" and the meta sentence adds "Left out
    because they hold a secret:" with their names, never a plain Safe to shut
    down. Opened from Quit, the primary is **Quit Octant**;
    otherwise **Done**. With failures, the head instead reads how many threads
    stay on this computer in the warning ink, failed rows rise to the top with
    their reason and recovery buttons (Try again, Hand over for Code), and the
    buttons are **Done** and, from Quit, **Quit anyway**.
  - **Nothing to decide.** With no listed threads the dialog says "Nothing to
    move" and Safe to shut down at once. On a host outside a hub it says
    "Join a hub to move threads between your computers" with Set up. With no
    member able to take any thread, every row reads Leave here with its reason,
    and Code rows still offer Hand over.
  - **Keyboard.** Focus opens on the primary button, so Return accepts the
    defaults; Tab reaches Move to, then each row's choice, then the foot. Each
    row's choice is named for its thread ("Choice for" and the title), and its
    menu opens on Space or Return.

**Protocol, bounds, and handover mechanics.** Moves cross six `POST` member
routes under `/api/hub/peer/thread-moves` (`offer`, `chunk`, `finish`, `commit`,
`status`, `discard`, each naming the move id) and loopback window routes under
`/api/desktop/hub/thread-moves/` (including `sizes` up to 512 threads measured
at most four at a time, `shutdown/sizes`, `phone-ask`, `shutdown/phone-ask`,
`shutdown/handover`, and `remove-kept-worktree`). Move notices and the last 500
"Moved to" records persist beside move state across restarts. A Prepare to shut
down batch moves at most 64 threads per owner unlock (to fit the 16 KiB
owner-challenge body cap), leaving remaining rows for a follow-up unlock. Under
`stop-and-move`, the source stops the thread and its local and remote children
and waits up to two minutes (`busy` if still running); delegated rows refuse
`delegated`. Bulk parts (Chat attachments, completed generated images, retained
Browser captures oldest-first, and every version of provenance-linked Canvases)
travel as manifest parts over the chunked transfer under deterministic ids so a
retried finish records each once. A Code handover builds its commit from a
throwaway index (never switching the checkout) on the thread branch or a fresh
`octant/handover/…` branch with `Octant-Handover` and `Octant-Origin` trailers
and a redacted note (max 32 KiB, no host paths; optional agent summary turn
capped at two minutes), notifies a chosen destination via
`POST /api/hub/peer/handovers`, opens on the destination marked `handover-note`,
and reports back via `POST /api/hub/peer/handovers/continued` (retried at
startup and every minute until the source erases its frozen copy). A
`move-waiting` sealed phone notification links to `octant://hosts/<host>/moves`.
Open there currently opens the destination's web app (or copies its link when
none is served); opening another member's thread inline inside this window and
showing turn/commit/`+`/`-` counts beside sizes remain follow-ups.

Rationale: Environment already answers "where does this thread run", so the
control that changes the answer belongs beside it, and a person looking for
it in a menu finds the one place that also shows what will and will not
travel. The dialog is where the consequence is stated, because a move erases
the source, and the frozen bar keeps that state on screen where the composer
was, the first place the person would try to type.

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
window pairings, membership and changes to other links never qualify.
The host checks again at answer time and excludes expired or revoked links.

The answer reaches the thread as one host turn, started once per card: the
computer's member id and the level this host gives it (where it keeps one),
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

All members are the person's own devices on one private network, and
hub-and-spoke traffic never touches the public internet. Members reach the
hub, and each other, directly under the existing address rule: a Tailscale
(or similar mesh) address, or a LAN address. The roster carries each member's
private-network names and addresses, so members connect without the hub in
the path.

- **Private for members.** The hub role, joining, pairing, administration,
  and every member-to-member request are served only on the private listener,
  which binds only LAN and mesh addresses. A host refuses to turn the hub role
  on while its private listener has a public address, and refuses a join code
  or roster entry that names one. The public entrance never changes this.
- **One narrow public entrance.** The hub may open a second, separate
  listener, the [public entrance](#public-entrance), that serves only a
  closed route table to the internet through a front: the hub's built-in
  Tailscale Funnel switch, or a tunnel or proxy the person runs themselves
  (decision H29). It is off by default, and nothing on it reaches a private,
  pairing, administration, or member-to-member route (built, run only on
  loopback; the device relay is partly built on the server and in the phone and
  desktop apps, with no relay through a standby; maintainer decision,
  2026-11-26).
- **No Octant relay, no port forwarding.** No traffic goes through a relay or
  tunnel Octant runs, and no member opens or asks for a port on the person's
  router. The person's own hub can carry their paired devices' encrypted
  traffic ([Your own devices through the hub](#your-own-devices-through-the-hub));
  without it, a device away from home joins the mesh.

Rationale: the private network is the first lock. Only the person's own
devices can reach a member's private listener at all, and pairing over that
network is what proves a new member is theirs. The public entrance adds a
second, much smaller door with its own lock on every route (a signed link, a
signed delivery, or a paired device key), so opening it does not weaken the
first.

### Public entrance

An independent computer can serve its own public entrance. It starts closed.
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

A standalone entrance accepts no forwarded requests and publishes no copies
to other computers. A missing group, lost role or changed identity never
activates an earlier listener or transfers retained deliveries. These
checks protect the person's private content and authority even with Strict
off. The following group and standby behavior applies only to existing
group configurations. Both paths use the same narrow route table.

- **A separate listener.** It is its own HTTP server in the Octant server
  process, with its own route table, and shares no port, session, cookie,
  principal, or handler with the private listener. It sets no cookie and
  ignores any `Cookie`, `Forwarded`, or `X-Forwarded-*` header for authority.
  A request that reaches it from loopback (as every Funnel request does) is
  never loopback administration.
- **Where it binds.** On `127.0.0.1` at a port the hub picks and keeps,
  plain HTTP, for a front on the same machine (Funnel, or the person's own
  `cloudflared`). For the person's own proxy on another machine in the
  tailnet (Caddy on a VPS), it may instead bind the hub's Tailscale address
  with the hub's Tailscale certificate and accept connections only from the
  front addresses the person entered. The person lists them with
  `octant hub public fronts <address>...` or the loopback administration
  route; each must be a Tailscale address literal (a name, or a LAN, public
  or wildcard address, is refused), at most eight. While any is listed the
  entrance listens only there, over TLS (using the shared
  `OCTANT_TLS_KEY_EXCHANGE_GROUPS` hybrid key-exchange list with classical
  fallback, while loopback HTTP behind Funnel or `cloudflared` stays
  unchanged), and closes a connection from any
  other address before the handshake; the hub's address comes from
  `tailscale status` (its IPv4 one when it has one, else its IPv6 one), a
  list with no front of that address's family, which could reach nothing,
  is refused (`no-front-in-address-family`), and the certificate is the one the person turned on
  for the private listener (`octant hub certificate`). The proxy is told the
  hub's tailnet name, which that certificate covers, so it can verify it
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
- **Off at three levels.** The host's own Public entrance switch; each
  spoke's Public (and, for the device relay, Relay) hub-grant item; and each
  link, endpoint, or device. Visitor links and the device relay also have
  their own switch on the hub; webhook receipt answers only for endpoints a
  spoke handed the hub under Public, so the spoke's item and the endpoint are
  its switches. **Pause remote access** on the hub closes the entrance
  and turns its front off; pause on a spoke refuses that spoke's links,
  deliveries, and relayed devices.
- **The spoke stays the authority.** The spoke that owns a thread or routine
  creates and revokes its links and endpoints, checks every visitor fetch,
  and owns runs, claims, and dedupe in its own journal. The hub holds only
  ids, spoke-signed grants, sealed secrets, the delivery queue, and counts.
- **Outside content.** Webhook payloads taint the thread
  they reach and are never instructions or grants.
- **The front.** Settings › Experimental › Public entrance and `octant hub public`
  turn the Funnel switch on, which runs
  `tailscale funnel --bg --https=443 http://127.0.0.1:<port>` through the
  local Tailscale daemon, and off, which runs
  `tailscale funnel --https=443 off`; Octant runs no Tailscale or tunnel
  command the person did not turn on. Funnel listens publicly only on 443,
  8443, or 10000, needs MagicDNS, HTTPS certificates, and the `funnel` node
  attribute in the tailnet policy, and ends TLS on the hub, so Tailscale's
  relays do not decrypt it
  ([Tailscale Funnel](https://tailscale.com/kb/1223/funnel),
  [`tailscale funnel`](https://tailscale.com/kb/1311/tailscale-funnel)). The
  hub uses 443 and refuses a port its private listener already serves on the
  same Tailscale name. With the person's own front, Settings shows the
  entrance's address and the person points the front at it.
- **Every member forwards to the acting hub.** A member whose own entrance is
  on and that is not the acting hub forwards each request unchanged to the
  acting hub over the pinned private transport; only the acting hub serves
  (decision H30). A visitor's open and stream are the exception:
  a member's entrance answers them 501 itself rather than forward them
  ([Visitor links](#visitor-links)), so a front that sends a visitor to a
  member's connector shows the viewer's "ask for the hub's address" page
  instead of the thread, and a front for visitor links points at the acting
  hub's entrance alone. A front with connectors on the hub and the standby (a
  Cloudflare Tunnel, or Caddy with both as upstreams) therefore keeps one
  stable address across failover. With Funnel alone, a URL names one machine
  ([The public entrance during failover](#the-public-entrance-during-failover)).
- **Limits.** Each webhook endpoint takes 60 requests a minute and a body of
  at most 1 MiB (the largest common senders send; the queue's 32 MiB, which counts
  each delivery as its state file holds it, the body as base64 with the headers
  and query beside it, keeps the hub's memory and state file in check), and holds at most 500 queued deliveries or 32 MiB for at
  most 24 hours while its spoke is away. A visitor link expires after 24
  hours by default and 7 days at most, and is bound to the first browser that
  opens it with its secret, which the spoke itself checks before it binds
  (decision H35). Each browser key on a link takes 120 requests a minute and
  holds at most 4 of the entrance's 64 streams, so
  someone who saw only a link id cannot spend the visitor's allowance; a
  stream ends when the hub's visitor switch goes off or the host stops
  acting as hub.

#### Visitor links

Built for a hub and its spokes, for Code, Chat and Work threads, from
`octant hub visitor` and the window (slice 25). A standing-in standby serves
them too (slice 26). In the window, Share with
visitor ends what the folder row opens to in the thread's Environment tool, shown
only for a thread on this computer in a local desktop window and only for a
kind of thread the visitor-link contract names; it opens a dialog, loaded as
its own chunk, with the thread's read-only links.
Sharing publishes the link to the hub this computer joined. In its answer to a
spoke's grant list, over the pinned, signed hub link, the acting hub names its
public origin while its visitor switch and entrance are on, remote access is
not paused there, and it knows the address (the one typed with `octant hub
public address`, or Funnel's tailnet name and port), as it names its relay
address. The spoke keeps it only from the hub it follows, never from a
standby, and only while Public is ticked. Knowing it, the dialog and the
command line give the whole `https://<hub address>/v/<id>#k=<secret>` link,
and the dialog offers Copy link. Without it they show the path, label it one,
ask the person to put the hub's public address in front of it, and the dialog
offers Copy path. While the hub cannot be reached, the spoke uses the origin
that hub last named. The spoke holds that origin in memory only, so after a
restart it shows the path until the hub answers again; saving it would make an
older build, which reads the hub state strictly, drop all of it on rollback. A
whole link is never built from this computer's own Funnel address, which would
name a host that never receives it.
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
link, the hub's switch or the entrance's settings, and the journal names the
device that shared or stopped a link. Every other device and an agent session
are refused. The read also says why a link would not work: no public entrance,
visitor links not allowed in it, or a public address not known yet, and the
phone says which, and offers no Make link for the first two. The phone shows a
new link once, with Copy link and the system's share sheet, keeps none of it,
and forgets it when the sheet closes.
Settings › Experimental › Visitor links lists every link and holds the
hub's switch. The thread list's menu has no Share item: the main chunk has
no room for one (`scripts/initial-renderer-budget.json`).

- **Sharing.** In a thread's Share menu on the spoke that owns it, **Share
  with visitor** makes a read-only link with an expiry, and
  **Stop sharing** revokes it. The spoke signs the link's grant with its host
  identity key (decision H32); the hub and standbys check the signature
  against the roster's key for that spoke, and the spoke checks revocation
  and expiry on every fetch, so a revoked link stops at once on the hub and
  every standby. The link's secret travels only in the URL fragment, which a
  browser never sends, so neither the front nor the hub's logs see it. The
  hub keeps a grant only when its signer is the roster's key for the spoke
  it names, and holds no thread id. The viewer makes a P-256 key the browser
  cannot export, keeps it in that origin's storage, and signs every request
  with it (`octant-visitor-proof`: time, nonce, signature over method and
  path, 60 seconds of skew, each nonce once); the spoke binds the link to the
  first key that opens it with the secret and refuses every other key. A
  first open that meets a busy hub, a rate limit, or no answer within 30
  seconds tries again on its own, waiting 3 seconds and doubling to a minute
  as the stream does. The 30 seconds include the body only where the viewer
  reads it: a 200's scope and a 403's reason; a 401, 404, 410, or 501 ends
  on its status alone.
  The secret leaves the address bar only once the link opens, has ended, or
  is open in another browser; after a 401 (a skewed clock) or a 404 (a grant
  that has not reached the hub yet) it stays, so a reload can still open
  the link.
- **What a visitor sees.** A projection the spoke builds and redacts: the
  messages and the titles and states of steps, live. Never tool inputs or
  outputs, diffs, files, attachments, Canvases, paths, or approval contents;
  an approval shows only that the owner is deciding. Any absolute path, a
  network share, and a `file:` URL in a message read `[path]`; a path inside
  a web address, such as a login link's `?next=/docs/start`, stays. A web
  address ends at a bracket, comma or semicolon, so a path written right
  after one, as in a Markdown link, still reads `[path]`; a path inside an
  address after such a character is redacted too, which errs toward hiding.
  The newest messages that fit in 384 KiB, counting the whole projection, are
  shown, so the answer crosses the private link whole. The page is a small
  viewer the hub serves, separate from the web app, that runs no script from
  the thread: it writes every message as text. Built: the thread's title,
  its state (working, idle, or the owner deciding), and its messages (Code's
  prompts and replies, Chat's messages and replies, Work's prompts and
  replies from each turn's transcript, with a streaming reply's text so far)
  with paths and
  secret-shaped values replaced. A message the owner did not send stands as an
  agent's and starts with the kind of its sender ("Another thread:"), then the
  sender's own words, never the host's frame or a thread's or computer's name
  ([Who sent a message](thread-messaging.md#who-sent-a-message)). A turn Octant
  started by itself says only "Carried this thread on.", since the host's
  sentence for it can name another thread, an account or a check. A message sent
  into a running Code turn is a message of its own with its own sender, after
  the one that started the turn.
  In all three modes an in-progress reply
  shows only completed words, up to its last whitespace: the first characters
  of a secret do not yet have the shape that is replaced, so the unfinished
  last word is held back (the hard line that Octant redacts secrets). In
  progress means a Chat reply that did not complete (still being written,
  waiting, or stopped for good, since a stopped reply can also end inside a
  secret, so a visitor may miss its last word), a Code
  reply whose turn has not completed (the newest one unless its turn's record
  says completed, and while it runs or waits on the person), and a Work
  reply still held live. A `Bearer` or `Basic` just before the held word is
  held back with it, and a credential written after one is replaced with the
  word, so no part of its value shows. The stream asks the spoke again every two seconds and
  ends when the spoke refuses. Not built yet: step titles and states.
- **Comments (retired 2026-12-11).** Visitor links stay read-only; posting
  visitor comments into threads is retired under the one-person linked-machine
  scope ([Architecture: Security and authority](../architecture.md#security-and-authority)).
  A visitor never answers an approval, changes the model or mode, or acts on
  the thread.
- **Ends.** A link ends when it expires, is revoked, or its thread is
  archived. A spoke refuses to share a thread it
  cannot find or one already archived, and while its person pauses remote
  access it answers no visitor.
- **Streams through the hub's own entrance.** A member's entrance answers a
  visitor's open and stream 501 without forwarding them: the live
  stream does not cross members yet, and an open there would bind the link
  to a key only that origin keeps. The viewer then says to ask for the hub's
  address and leaves the secret in the address bar; a front for visitor
  links points at the hub's entrance. Two tabs opening one link at once
  settle on one stored key, and a key the browser could not store is never
  used.

#### Webhook triggers

Built for a hub and its spokes (slice 24) and a standing-in standby (slice 26).

- **An endpoint is a routine's event source.** The spoke contributes a
  Webhook source on the ordinary integration-event trigger, and a routine
  names one of the spoke's endpoints in it, so a webhook routine takes the
  same run-first claims, framing, allowance, busy and output holds, and
  Review/Re-arm as any event routine. The spoke mints the endpoint (Standard
  Webhooks, GitHub, Stripe or signed-body `hmac-sha256` signing) and, except
  for Stripe, which mints its own (below), its secret, shows the secret
  once, and keeps
  a log of recent deliveries; rotating gives a new URL and secret and ends the
  old pair at once. The new endpoint remembers the ids it replaced, so a
  routine that named the old one reads the new one without an edit or a
  re-arm; a rotate refused for want of Public leaves the old pair working.
  An endpoint id never begins with `-`, so the CLI never reads one as a flag.
  `octant hub webhook create|list|rotate|remove|secret`, the loopback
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
- **Sealed to the hub.** The hub and each named standby keep two sealing keys
  in their state file: a hybrid X-Wing (`X25519` + `ML-KEM-768`) sealing key
  generated on first use alongside the legacy P-256 sealing key kept for
  compatibility, and hand them out signed with their host identity key
  (`octant/sealing-key/v2|<memberId>|xwing|<publicKey>` for the hybrid key and
  `octant/sealing-key/v1|<memberId>|<publicKey>` for P-256). On
  `POST /api/hub/public/sealing-key`, the hub omits `hybrid` unless the spoke
  requests `{ "acceptHybrid": true }`, so older spokes whose strict four-field
  schema decoder rejects unknown fields continue to fetch the P-256 key and
  publish endpoints during rolling upgrades (older hubs ignore the request body
  and return the four-field P-256 response, which upgraded spokes accept). A
  spoke takes a
  sealing key only when every signature passes against the roster's identity
  key for that member (refusing an unlisted key or tampered hybrid signature),
  so no roster field is added and the identity key is never used for key
  agreement. The spoke seals each endpoint secret with v2 hybrid X-Wing
  (`@noble/post-quantum` `ml_kem768_x25519` KEM + HKDF-SHA256 with info
  `octant/webhook-secret/v2|<endpointId>|<recipientMemberId>` + AES-256-GCM)
  whenever the recipient published a verified hybrid key, falling back to v1
  P-256 ECDH only when the recipient has not published one yet (maintainer
  decision, 2026-12-12: using `@noble/post-quantum`'s pure-JS fixed X-Wing
  construction lets Bun dev and headless hubs open hybrid seals where Bun lacks
  `crypto.encapsulate`, avoids a home-made hybrid combiner, and protects stored
  sealed secrets against harvest-now-decrypt-later compromise of a hub state
  backup). Recipients open both v2 and existing v1 seals seamlessly, and when
  a hub or standby starts publishing a hybrid key, spokes detect the upgrade on
  their next look and re-send their endpoint list so existing endpoints are
  re-sealed under v2. The spoke hands the hub endpoints only while its person
  ticks Public; unticking it withdraws them all. Only a spoke or a standby may
  hand the hub endpoints, never a guest, and an endpoint id another member
  already holds stays that member's. A spoke sends one list at a time, and a
  list that was out while an endpoint changed does not count as the newer one
  sent.
- **A new scheme needs the hub updated first.** The hub and every named
  standby must run a build that knows a scheme (Stripe, or the signed-body
  `hmac-sha256`) before a spoke makes an endpoint that uses it. An older one
  refuses the spoke's whole endpoint list once one entry uses it, so it
  keeps the list it last took and no later change to any of that spoke's
  endpoints reaches it, and the spoke shows the list as not published. There
  is no version negotiation: update the hub and standbys, or remove that
  endpoint.
- **Verify, queue, forward.** The acting hub checks each delivery's
  signature and timestamp on the raw bytes before it queues anything, and
  answers a forged one 401, a stale one 400, a repeat of one it still holds
  200, an oversized one 413, the sixty-first in a minute 429, and a full queue 503. It holds a delivery in its state file at most 24 hours, then drops it
  and counts it as expired, and journals counts, never a payload. It hands the
  spoke the original bytes, the scheme's signing headers, the sender's other
  headers (at most 64, each value at most 4,096 characters) and the query
  string (at most 4,096 characters), bounds past what common senders send
  that keep what travels beside a body, the state file and the forward read
  small. They are bounds on outside input and limit no action of the person
  or an agent. A part past its bound is left
  out whole and the envelope names it (`headers`, `query`), as a member's
  entrance names a query it left behind, so the run's data lists it with
  what was cut rather than dropping it silently. A header whose name marks a credential
  (`set-cookie`, or a name containing `token`, `secret`, `password`,
  `passwd`, `credential`, `auth`, `key`, `jwt`, `hmac`, `assertion`,
  `signature`, `cookie`, `bearer` or `session`, or with `sig`, `pass` or
  `pwd` as a whole part between `-`, `_` or `.`) is never forwarded except as
  a scheme's own signing header, and the hub drops a query value with such a
  name before it queues the delivery, as the spoke does again before it
  stores anything (hard line: Octant never journals a secret value). The
  filter goes by name, so it cannot see a credential inside the value of a
  neutral name. A member's entrance
  forwards the query to the acting hub with the request, and the acting hub
  reads a forwarded request up to the bound its parts make: the largest body
  as base64, then the entrance's 16 KiB of headers, 4 KiB of query and 2 KiB
  of path, each doubled for escaping, and 16 KiB for the envelope, so it reads
  every request a member's entrance took. The hub, standbys
  and spokes are updated together: an older spoke refuses a delivery that
  carries a query or another header. The spoke checks them again with its
  own secret, judging the timestamp at the time the hub received it (which
  may lead the spoke's clock by up to five minutes), and
  accepts a delivery only if none of its dedupe keys (the delivery id, and for
  GitHub also the body's digest, kept seven days) is already claimed. Claims
  are never evicted to make room: a spoke holding 20 of an endpoint's
  deliveries its routine has not taken, or whose claims are full, answers
  busy and the hub keeps that endpoint's deliveries for a later look within
  the hold, while other endpoints on the spoke go on. Reading the endpoint is
  read-only; the spoke frees an unread slot only after the scheduler commits
  an observation and acknowledges deliveries that every enabled routine
  watching that endpoint without a permanent authority mismatch (including
  across rotated endpoint ids; recoverable pauses such as a temporarily disabled
  provider keep the barrier so re-enabling cannot overflow its pending list) has
  finished with — initial baseline, claimed for a run, or, while that routine
  watches, covered by its read and left out of its events — and never for deliveries still pending or arriving while
  busy. Subsequent committed polls reconcile completed ids idempotently from
  each routine's durable checkpoint so a failed state write, restart, or
  run-first claim recovery never strands unread slots. A routine starts at most
  one run a look, so each new-claim look frees at most one of those 20 places
  (zero when another routine on the same endpoint still needs that delivery;
  while initial baselining and retry reconciliation free
  every already-finished place together), and a burst waits on the hub rather
  than overflow a busy routine. A spoke whose
  person paused remote access answers paused, and the hub keeps its
  deliveries for the hold without waking it. The hub drops the endpoints and
  queue of a spoke its roster no longer lists.
- **GitHub deliveries carry no signed timestamp.** GitHub signs only the body,
  and its delivery id is not covered by the signature. The five-minute
  timestamp window applies to Standard Webhooks and Stripe, which sign a
  timestamp; GitHub has none. A GitHub delivery is claimed under both
  its delivery id and the SHA-256 of its body, and the spoke keeps those
  claims for seven days, so a captured body replayed under a fresh id inside
  that time starts nothing. A replay of a captured body after seven days is
  accepted residual risk: it is bounded like a leaked secret, to the defined
  routine and outside content.
- **Stripe deliveries use Stripe's own scheme.** Stripe mints the signing
  secret once it has the URL, so a Stripe endpoint starts without one: the
  person adds the URL in Stripe and pastes the secret Stripe shows with
  `octant hub webhook secret <id>`, which reads it from standard input, or in
  Settings › Experimental › Webhook endpoints, which shows the URL, marks the
  endpoint as waiting for its secret, and takes the secret in a masked field
  it empties on send and never shows back. An agent sets it only by
  reference: `octant_propose_routine` takes `webhookSecretHandle`, a one-use
  handle from the secret card the person answered (`octant_request_secret`,
  delivery `handle`), checks it before making anything, and spends it once the
  routine and endpoint exist, through the `webhook-secret` consumer; the tool
  answers with the outcome's kind and never the value. Until
  then the spoke hands the hub nothing for it and it takes no delivery;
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
  secret has two deadlines, because the hub or a standby may have answered
  202 for a delivery signed with it that Stripe will not send again. The hub
  and a standby take a new delivery signed with it, as Stripe itself does,
  until its end: a day (`WEBHOOK_HOLD_MS`) after the paste that replaced it.
  At hand-off (the hub checking what a standby hands back, and the spoke's
  own check) a queued delivery verifies against it when it was still taken at
  the delivery's recorded receipt time, however much later within the
  delivery's hold the hand-off comes. So the spoke
  keeps each old secret, and hands each holder a further sealed copy of it
  after the current one, until a hold past its end; then both drop it. An
  endpoint holds at most two replaced secrets at once, and a paste that
  would need a third is refused (`too-many-replaced-secrets`) rather than
  drop one early. That limit is no guardrail a level changes: it keeps an
  answered delivery from being lost, it ends by itself when the oldest is
  dropped, and rotating the endpoint, which ends every old secret with the
  old URL, is there for a person who will not wait. The hard line it
  protects is that an answered delivery is never silently lost. Why two: every
  replaced secret is a further sealed copy in the endpoint list the spoke
  hands each holder, and keeping replaced secrets bounded to two keeps
  hand-off lists small and predictable without letting a paste push an
  unbounded history onto the acting hub. With v2 X-Wing seals carrying a
  1,120-byte encapsulated key per copy, `/api/hub/public/webhook-endpoints`
  takes up to 2.5 MiB (`WEBHOOK_ENDPOINTS_MAX_WIRE_BYTES`), which comfortably
  fits 64 endpoints carrying up to 16 v2 sealed copies each (~2.11 MiB worst
  case, ~412 KiB for a spoke's 64 endpoints × 3 copies) while staying well
  under the private listener's 32 MiB ceiling. The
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
  these checks read one list. The hub and the spoke key
  HMAC-SHA256 with the secret's text over the raw body and compare it with
  the header after the prefix in constant time. The sender signs no
  timestamp and gives no id, so there is no timestamp window, the hub mints
  each delivery a random 128-bit hex id, and a repeat is caught only by the
  routine's own replay key ([routines](routines.md)). The sender signs only
  the body: the query and headers, which fill a routine's `{{query.*}}` and
  `{{headers.*}}`, are not signed, so a captured body can be sent again with
  any of them. Nothing refuses such an endpoint; Settings, the agent tool's
  description and the spec say so, and the routine editor says so under the
  endpoint until the routine has a replay key. The named header
  travels to the spoke apart from the other headers, for verification only,
  and is never stored. The spoke mints a secret and shows it once, as for
  Standard Webhooks, or the person pastes the sender's own (16 to 246
  printable characters) with `octant hub webhook secret` or in Settings, or
  an agent gives it by secret-card handle as for Stripe; a replaced secret is
  kept and bounded as a replaced Stripe secret is.
- **Every write method.** A webhook address takes GET, POST, PUT and PATCH
  for every scheme, and answers any other method 405 with those four in
  `Allow`. The method travels with the delivery (absent when it is POST)
  and is kept with its request; a GET carries an empty body.
- **Waking a sleeping spoke.** While a spoke does not answer, the hub sends
  it a Wake-on-LAN packet at most every five minutes, only when the wake
  service is on and the spoke's own person entered its address, and hands
  the delivery on when it returns ([Wake service](#wake-service)). The
  routine reads it at its next look, at most its poll interval later.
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
  at 64 KiB, and whether it was cut. A copy lives while the spoke's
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
  ([Routines](routines.md#routines-and-the-automation-center)). The spoke
  builds the data from the delivery's body file when a routine looks, so the
  hub state keeps no copy of it. A run a webhook starts
  runs at the level its routine was given, as any routine does, Full access
  included; with none it asks first (decision H34, amended 2026-12-07:
  [Routines](routines.md#routines-and-the-automation-center)). The payload
  is still outside content at every level.

#### Your own devices through the hub

A paired phone or computer away from the private network can reach the hosts
it paired with through the hub's public entrance, so the hub is the person's
own relay and no Octant-run relay is needed (decision H36). Partly built: the
hub's admission, the host's list and tunnel, the refusals, the address a
device learns, and the phone and desktop apps' relay are built and run
between hosts on loopback; what is not built is listed below.

- **Pinned end to end.** The device opens a WebSocket to the entrance's relay
  route and names one host. The hub carries the bytes to that host over the
  pinned private transport, and the device runs its ordinary TLS connection
  to that host's private listener inside (offering `X25519MLKEM768` first with
  classical fallback on both ends of the inner tunnel), checking the
  certificate pin and
  the signed host hello it stored at pairing. The hub and the front see only
  ciphertext, the host id, sizes, and timing. Every existing device-key
  proof, session, and origin check applies unchanged inside.
  This is the one place the hub carries session traffic, against
  [decision H24](#decisions), and it carries only ciphertext for a device
  that chose the relay.
- **Only paired devices.** The hub opens a relay only for a device whose key
  the target host listed for relay, after the device signs the hub's
  challenge with that key. A host serves relayed connections only for the
  routes a paired device already reaches, and refuses pairing and listener
  administration on them: pairing still happens on the private network or by
  QR. A session inside a relay must be the session of the device whose key
  admitted it, so a second credential the caller holds cannot ride that
  device's tunnel. A host the hub's roster no longer lists keeps no relay:
  the hub forgets its device keys and ends its open tunnels. Only the hub's
  own roster decides this: a former hub that joined another hub keeps its
  own hosts' keys, so turning its role back on restores their relays. A spoke the
  hub removed ends the relayed tunnels it still holds. A spoke that follows
  a promoted hub sends that hub its device keys again.
- **Off by default.** The owner enables Device relay and allows the
  specific paired device on the serving computer. A standalone computer
  can serve its own devices (`octant public relay allow <device-id>`).
  Earlier groups additionally require the host's Relay grant. A phone or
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
- **How a device learns the relay address.** The acting hub works out its
  own public address: the address the person typed for their own front
  (`octant hub public address <https-url>`, taken only as an `https:` origin
  with a DNS name), or else its Funnel front on its own tailnet name and
  port. The hub reads that name from the local Tailscale daemon
  (`tailscale status`) while Funnel and its relay switch are on, at most once
  a minute, because a private listener bound to an IP address has no name in
  the roster. Reading it changes nothing in Tailscale, and a standby standing
  in never does it. While its relay switch and entrance are on, the hub names
  `{ hubMemberId, relayUrl }` in its answer to each host's relay device list,
  over the signed, pinned hub link, and a host sends that list again every ten
  minutes; the hub saves and journals a list only when it differs from the one
  it holds. A spoke and a device take only a `wss:` relay address. Each host answers its own paired devices on the authenticated
  `GET /api/remote/relay-address`, only while Relay is ticked, the device is
  listed and active, and the address names the hub it follows. The route
  answers only on the private network: through the relay it is refused
  (`relayed-admin-refused`), so a device keeps the address it learned at home
  and uses it when away. The phone asks each paired computer when its
  connection becomes ready and every ten minutes while it stays so, so an
  approval given after an earlier "unavailable" answer is learned while still at
  home. The signed host
  hello is unchanged. Rejected: a new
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
- **How it is built.** The device answers the hub's challenge with
  `octant/relay/v1|<challenge>|<host>|<hub>` signed by its device key; the
  hub admits it only if that host listed the key's fingerprint, then opens a
  WebSocket on the host's listener at `/api/hub/relay/<fingerprint>`, signed
  like any hub request over the pinned private transport. The host checks
  its own list, its Relay item and its pause again, and serves the bytes
  with its own listener certificate through the same remote boundary, with
  each relayed device on its own admission key. A relayed request reaches
  only the routes a paired device uses with its session: the signed hello,
  negotiation and device sign-in, then the authenticated product routes.
  Pairing, member and window routes, agent access, the server proxy, any
  change to the device list or the pause, and any target with a dot segment
  (plain or percent-encoded), a backslash, or another origin answer
  `relayed-admin-refused` before routing. At most 32 tunnels are open at
  once on the hub and on each host. The hub ends open tunnels when its
  entrance or relay switch goes off, its hub role ends, remote access
  pauses, or a host withdraws that device's key; a host ends a device's open
  tunnels when its Relay item, its allowance for that device, or the device
  itself goes, or remote access pauses there. Revoking a device takes its
  key off the hub's list at once.
- **Relayed WebSockets and standby failover.** WebSocket upgrades inside a
  relayed TLS connection pass through the same remote authentication, origin,
  and path policy as HTTP requests, capped at 16 concurrent WebSockets per
  relayed connection and torn down immediately when the outer relay tunnel
  closes. A forwarding member forwards `/relay/v1` upgrades over signed
  `/api/hub/public/forward-relay` to the acting hub or standing-in standby,
  and a named standby holding the spoke's `Standby` and `Relay` grant items
  admits relayed devices once the hub is verified unreachable (refusing
  split-brain admission while the hub answers) and tears down every open
  tunnel immediately on step-down. The switch and each host's device list are
  in Settings › Experimental › Device relay as well as the CLI.
- **Phone push is separate.** The relay carries a device's own connection,
  not notifications. Any host sends checked v2 notifications through a [phone
  notification service](octant-connect.md#phone-notifications) or directly to
  Apple (APNs) or Google (FCM) with the person's own credentials, or a spoke whose hub grant ticks Push hands
  checked v2 messages over the signed hub link for the hub to re-check and
  deliver directly
  ([Mobile maturity: direct delivery](mobile-maturity.md#direct-delivery-any-host-and-hub),
  [decision H7](#decisions)).

### Failover

The person keeps one hub active and may name standby hubs in order. Members
connect only to the active hub; the roster tells every member who the standbys
are and how to reach them.

- **What a standby holds.** A standby is a spoke whose hub grant to the hub
  includes Standby, and which the person marked on the hub through a signed
  naming handshake (the spoke answers only while Standby is ticked). A standby
  signs rosters with its own host identity key (presented beside its signature
  and matched to the latest hub-signed roster fingerprint; no separate standby
  roster key). The hub sends it each new roster and the wake times, so it can
  take over the hub's services. It holds no more authority on other spokes than
  the hub has: each spoke's hub grant names whether it applies to the standby
  too, and it does only when the spoke ticked Standby at join (off by default);
  a spoke that later unticks Standby refuses to stand in, and members that did
  not tick it refuse its rosters.
- **When members switch.** Every member measures hub silence via signed
  heartbeats and accepts a standby-signed roster only after a fresh heartbeat
  fails and silence has lasted the roster's failover time (default five
  minutes). A member that cannot reach the active hub for that time tries the
  standbys in order. A standby that sees no hub for that time starts acting as
  hub: it serves the roster it has, runs wake and push for members whose grants
  allow it, and tells members it is standing in by signing and sending the next
  roster.
- **Membership while standing in.** A standby that is standing in may add
  spokes only (never owners or guests; guest joins and owner codes wait for the
  hub) and remove spokes (never the hub or a standby, which every member
  refuses), signing each roster update with its own key; Leave is told to the
  hub only. A member accepts a standby-signed roster only from a standby the
  latest hub-signed roster names, and only while that member cannot reach the
  hub. A member that joins for the first time during a stand-in has no
  hub-signed roster yet, so it trusts the standby the way a device trusts the
  hub when it joins: it reads the standby's join code and compares codes, and
  it receives the hub-signed roster that names the standby along with the
  update. A standby never changes the standby order or promotes itself
  ([decision H10](#decisions)). A member installs a roster, whoever signed it
  and however it arrives (a push, the hub's heartbeat answer, a hand-back),
  only where its person ticked Roster. Where Roster is off, a heartbeat still
  shows the hub is reachable, but nothing it carries is installed.
- **Switching back.** When the hub is reachable again, the standby steps down
  and hands back the wake times (`wakeTimes`) and membership changes it made
  with the hub-signed sequence it stood in on, and members return to the hub.
  From the moment the hand-back is built until the hub has taken it, the
  standby refuses joins and removals (`handing-back`), so none is lost when the
  stand-in ends; if the hub does not take the hand-back, the standby unfreezes
  and tries again at the next look. The hub merges with
  `mergeStandInMembership` against its own removal log (removal wins), drops
  unsigned owner/unlock/port claims on added spokes, and refuses the whole
  hand-back (`handback-invalid`, journaled `stand-in-refused`) if it removes
  the hub, a standby, or the sender or adds anything but a spoke. If both are
  reachable at once to different members (a split network), the only duplicated
  work is a second wake nudge or a delayed notification: neither can start
  work, because spokes decide.
- **Replacing the hub for good.** Promoting a standby to hub permanently, for
  example after the Mac mini dies, is a local action on the standby confirmed
  in its own window or via `octant hub promote --confirm`, which clears the
  standby order, drops the old hub, and signs with its own roster key
  ([decision H11](#decisions)). A spoke whose hub grant ticks both Standby and
  Roster follows automatically (`decideHubFollow`, journaled `new-hub-accepted`
  with reason `standby-granted-hub-silent`) only after the old hub has been
  silent for the full failover time, preserving its grants and owners (another
  standby currently standing in does not auto-follow). Every other spoke
  accepts the new hub explicitly via its own window or `octant hub accept-hub`.
  Guests the standby admitted as a spoke are revoked and join the new hub
  again. Stand-in join codes, stand-in removal, and accepting a promoted hub
  are `octant hub` commands and loopback routes only.

Rationale: the hub holds little authority (a roster, wake times, and a send
path), so a short-lived second hub costs little, and failover needs no
consensus protocol. Membership changes made during a stand-in merge back
under one rule (removal wins), so a split network cannot keep a removed
member in the roster.

#### The public entrance during failover

Built, run only between three hosts on loopback (maintainer decision,
2026-11-26):

- **What a standby holds.** A spoke whose Public and Standby items are both
  ticked hands each named standby the same copies it hands the hub: its
  endpoints, each secret sealed to that standby's own sealing key, and its
  spoke-signed link grants. A standby takes copies only from a spoke its
  hub-signed roster lists, with the key that roster fingerprints; a spoke
  that ticked only Public hands the standby nothing. Unticking Standby
  sends a named standby an empty list so it keeps no copy; a standby the hub
  takes out of the order is no longer a copy target, and forgets every copy
  it holds at its next look. A roster with a new sequence sends the lists
  again, so a standby put back in the order gets its copies back; the
  sequence counted is the one the list was sent under, not one that arrived
  while it was out. A host takes deliveries for its own endpoints only while
  its own hub's Public grant stands: a standby that turned its own hub role
  on keeps that link and still runs them while it stands in, while a
  standby promoted to hub is no one's spoke, so its own endpoints answer
  404 there rather than accept a delivery no routine will run. A standby that is a spoke too keeps its own endpoints and
  grants on itself, so it serves them while it stands in. Each recipient
  receives only the secret sealed to its own key. An
  endpoint made, rotated or removed while the hub is down reaches the
  standby only once the hub is back; until then the standby still accepts
  deliveries signed with the old secret, which the spoke refuses.
- **When it serves.** A standby serves its entrance only while it stands in,
  only while it is not handing back, and only if its own person turned on
  Serve while standing in (`octant hub public standby on`; off by default,
  journaled). That choice covers visitor links too, whatever the standby's
  own visitor switch says. The rest of the time its entrance, if on,
  forwards like any member's, and a member following a standing-in standby
  forwards to that standby. Octant runs no Tailscale command when a stand-in
  starts or ends: a Funnel the standby's own person turned on stays on and
  forwards to the hub until the standby serves. `octant hub public status`
  on each member lists the standbys' Tailscale URLs for senders that accept
  a fallback address: the standby's own on the Funnel port its person
  chose, and another standby's on 443 unless its person chose another,
  which the list says. With the person's own multi-connector front, the
  address does not change. With Funnel alone, a visitor who opened a link
  at the hub's URL cannot continue it at the standby's: the browser's key
  belongs to the hub's origin and the link stays bound to it, so visitor
  links wait for the hub, while webhooks fail over.
- **Hand-back.** Stepping down first freezes the stand-in (`handing-back`),
  so the standby's entrance stops serving and forwards new requests to the
  hub like any member's; then it hands the hub each delivery it still
  queues, one request each, before the membership hand-back. The hub checks
  each as it checks one from the internet: the signature on the original
  bytes with its own copy of the secret, the timestamp at the time the
  standby received it, and dedupe keys it works out itself, so a standby can
  neither slip in a forged delivery nor name keys that would make a genuine
  one a duplicate; it refuses one that fails, and the standby drops it on
  the record. The hub queues a delivery once: one whose keys it already
  queues is a duplicate. A delivery counts as handed back only when the hub
  answers that it queued or already holds it, and what it took leaves the
  standby's queue in one write; an endpoint whose queue is full on the hub
  waits for the next look while the others go back, and if the hub cannot
  be reached the stand-in goes on until the next look. A delivery whose endpoint the hub no longer holds is dropped
  and journaled (`webhook-deliveries-dropped`). A hub that refuses hand-back
  altogether (it no longer names this host a standby) cannot take the rest,
  so they are dropped on the record too and the stand-in ends, rather than
  standing in forever. A hub from before hand-back answers its route 404 and
  counts as refusing it, so upgrade the hub before, or with, its standbys:
  a standby that stands in for an older hub drops what it still queues
  when it steps down.
- **No delivery runs twice.** Dedupe is the spoke's: a delivery id the spoke
  has already claimed starts nothing, so a split network in which both hubs
  forward the same delivery still runs it once. A spoke takes a delivery or a
  visitor question from a standby only when its person ticked Standby and
  the spoke itself cannot reach the hub, checking Standby again after that
  probe; a named standby's delivery is refused while the hub is up and waits
  in the standby's queue.
- **Links keep working.** The spoke checks every visitor fetch, so a link the
  spoke revoked is refused on the standby as on the hub, and a stopped link
  is also withdrawn from each standby the spoke reaches. The spoke answers a
  standby's fetch only while its person ticked Standby and the spoke itself
  cannot reach the hub; a named standby is refused while the hub is up.

### Wake service

**Direct reminders.** A routine owner checks for changed occurrences every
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

**Existing memberships.** The hub inside the Octant server may run a
self-hosted wake service for spokes whose hub grant includes Wake:

- **The spoke keeps the routine.** Definitions, authority snapshots,
  revalidation, and runs stay on the spoke. Each report replaces the hub's held
  list for that spoke with every enabled routine's next occurrence under a
  random id kept only in hub-link state (dropped on disable, removal, or
  leave), never its prompt, Project, or profile. Reports are filed under the
  signing member key (guests and the hub itself are refused; the hub's own
  routines are never reported), serialized one at a time, and numbered with a
  persisted monotonic sequence (`>= clock ms`); older sequences answer
  `stale-report`. Unticking Wake withdraws the list and hardware address (with
  a persisted pending-withdrawal flag cleared only on confirmation), and the
  spoke refuses nudges whenever Wake is unticked.
- **The hub wakes, the spoke decides.** Shortly before an occurrence (default
  two-minute lead time), the hub broadcasts one Wake-on-LAN magic packet
  (`6 × 0xFF` plus `16 × MAC` on `255.255.255.255:9`) when the spoke supplied a
  hardware address in its own window, then sends signed nudges every 15 seconds
  until the spoke answers or the occurrence passes (then recorded unreachable).
  The spoke accepts a nudge only if the id maps to an enabled routine, the time
  is within one minute of its next occurrence and within ten minutes, and Wake
  is ticked; accepting pokes the scheduler (never directly starts a run), and
  anything else is ignored and journaled. A standby's nudge also requires
  Standby ticked and hub silence for the full failover time.
- **The switch is the hub's own, and a stand-in obeys it.** `octant hub wake
  on|off` and Settings › Computers & devices › Hub (loopback window only; desktop bridge allow-lists
  `wake` and `wake-hardware-address`) control the hub's wake service. Turning
  it off clears held times, tells standbys to clear theirs, and refuses
  reports. The hub sends standbys revisioned copies (`stale-copy` 409 for older
  or equal revisions; copy/hand-back bodies sized up to ~8 MiB plus 1 MiB for
  membership, with a 413 on hand-back journaling `wake-times-dropped` and
  handing back membership alone). A standby takes reports and wakes spokes only
  while the copy says the switch is on (`wake-service-off` otherwise).
- **Times the hub cleared are sent again.** Turning the switch off or on
  clears the hub's times and moves a wake generation. Turning the hub role off
  and on does the same, and the generation never goes backwards. The hub's report answer
  and heartbeat carry it, and a spoke that sees it change forgets what it last
  sent and reports in full on its next look, without any routine changing. The
  hub keeps the last result per spoke (`nudged`, `ignored`, `refused`,
  `unreachable`) for Settings and `octant hub status`, and journals only
  principal, count, and reason words (never routine ids, names, or times).
- **Held webhook deliveries.** A webhook delivery queued for a spoke that
  is asleep sends the same nudge, when that spoke's Wake item is ticked; the
  spoke runs it on return if it is still within the 24-hour hold. A nudge
  never carries the payload, and the spoke fetches queued deliveries itself.
- **Hub-held schedules.** A routine the person wants to run "on whichever
  spoke is awake" is not in this design; a routine always belongs to one
  spoke's Project.

Rationale: keeping definitions on the spoke means a compromised hub can at
worst wake a computer early or not at all. It can never start work the spoke's
person did not define.

### Phone notifications between computers

The registration owner requests a sender and the sender agrees to send
for that owner. Both choices default off. A selected direct sender takes
precedence over a membership sender. Its own sender setting and platform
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

### Push sender on the hub

The hub can send phone notifications for every spoke, so a guest gets
notifications from all of them after joining once without storing Apple or
Firebase credentials on every spoke:

- Spokes whose hub grant includes Push hand their checked v2 push messages and
  platform token to the hub instead of needing their own Apple/Firebase
  credentials (bounded at 16 KiB per hand-off and 60 requests per minute per
  spoke). Before each send, the hub confirms the Push grant live with the spoke
  over the pinned link (uncached, refusing `grant-unconfirmed` or
  `push-not-granted` so unticking Push takes effect immediately), repeats the
  host-side secret check on every free-text field, and sends directly to Apple
  and Google using its own stored push credentials. Direct sending is gated by
  a window-only switch on the hub (`/api/desktop/hub/direct-push`, off by
  default, requires hub role on; no CLI switch). Apple (`.p8` key, key ID, team
  ID, bundle ID; production vs development sandbox chosen in Settings) and
  Google service-account credentials live in their own credential namespace and
  are never journaled, logged, or returned (status reports `stored` or
  `not-stored`). A standing-in standby sends for spokes only when it holds its
  own push credentials; credentials are never copied to standbys. The hub keeps
  per-spoke counts and last result in memory and journals only spoke, size, and
  reason word (rate-limit refusals at most once a minute per spoke).
- The hub sends for its spokes only with its own push keys. One set to a [phone
  notification service](octant-connect.md#phone-notifications) sends its own
  notifications through it and none for spokes: the service would learn from one
  address about every spoke's phones, and each spoke can use it without the hub.
- Older spokes still speaking v1 sealed handoffs are refused (`update-member`)
  ([decision H7](#decisions),
  [Mobile maturity](mobile-maturity.md#phase-c-host-originated-push)).
- A notification remains awareness only; opening it lands on the thread on the
  spoke that owns it, where that spoke's authentication applies. Live delivery
  to a physical phone remains a maintainer verification gate.

### Journal and authority boundaries

| Item                                              | Owner and journal                                                                                                        | Never                                                                                             |
| ------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------- |
| Threads, turns, approvals, Done                   | The spoke that runs them                                                                                                 | Mirrored into the hub's journal                                                                   |
| Joining, hub grant, peer grants, leave            | The member, locally or by an owner's unlocked act                                                                        | Changed by the hub or a peer                                                                      |
| Roster, standby order, removal                    | The hub; a standby adds and removes while standing in                                                                    | Changed in standby order by a standby                                                             |
| A thread action from another member               | The receiving member (B), checked against A's grant, its level and its fence; recorded on both                           | Carried by the hub; queued for a member that does not answer; a message or title in either record |
| Retired delegation / move / handover history      | Replayed as registered no-ops from existing SQLite journals; historical delegated thread ids still exclude person memory | Quarantining startup or failing journal compatibility checks                                      |
| Wake times (routine id, next time, hardware addr) | The hub and standbys, rebuilt from spoke reports                                                                         | Holds the routine's prompt, Project, or profile                                                   |
| Push messages in transit                          | Not journaled on the hub; counts and failure category only                                                               | Stored with message text or tokens; sent without re-checking free-text fields                     |
| Visitor links (grant, revocation, binding)        | The spoke that owns the thread; the hub and standbys hold the spoke-signed read-only grant                               | Created, widened, or revived by the hub; accepting visitor comments                               |
| Webhook endpoints, secrets, claims, and runs      | The spoke that owns the routine; dedupe by delivery id in its journal                                                    | Run twice for one delivery id; given more authority by a payload                                  |
| Webhook delivery queue                            | The acting hub, counts and failure category only; held up to 24 hours                                                    | Journaled with its payload on the hub                                                             |
| Device relay traffic                              | Not journaled on the hub; counts only. The host journals the device's requests as it does today                          | Readable by the hub or the front                                                                  |
| Credentials                                       | The broker of each host that holds them                                                                                  | Copied except by an owner's unlocked act; journaled                                               |

Hub and spoke membership state (the hub's roster and members, and a spoke's
hub link, grant, and roster) lives in one file in the Octant data folder that
only the person's account can read; a file that cannot be read back exactly is
treated as no state. Each change to it is also written to the journal with its
principal. Rationale: the file is what a restart reads, and the journal is the
record of who changed what.

All-hosts views stay client-side merges, as Architecture's federation rule
says. The hub does not serve a merged read model of spokes' threads; a member
reads each spoke directly.

## Threat model

| Party                                                                     | Can                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                          | Cannot, and why                                                                                                                                                                                                                                                     |
| ------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| A compromised hub                                                         | Use every hub grant each spoke gave it; add a fake member to the roster, which spokes accept as a full member unless they turned on Confirm new members, and which every spoke alerts on; drop or delay wakes and push; read roster metadata and readable push labels/tokens for spokes that granted Push; list a fake member window, which may act on the hub itself only within the hub's own Act list                                                                                                                                                     | Approve on a spoke itself, hide a new-member alert, read a spoke's credentials, add an owner to any host's owner list, pass its guest off as an owner's window, change a hub or peer grant, loosen a sandbox, or act on a spoke that never granted Act              |
| A compromised standby                                                     | While standing in, what a compromised hub can except read Status or Usage, limited to the spokes whose grant covers the standby                                                                                                                                                                                                                                                                                                                                                                                                                              | Stand in while members still reach the hub, change the standby order, promote itself, or anything a compromised hub cannot                                                                                                                                          |
| A compromised spoke                                                       | Use the peer grants other spokes gave it; send bad results back to a delegating spoke; start and steer threads on other members within the grants they gave it, at most at each grant's level and only on threads it started below Full access, with text that arrives framed and tainting, spending those members' provider usage; move a thread onto a member that granted it Move in, arriving marked as outside content, and limited and fenced at most at that grant's level, which starts one turn there with its text; claim to be standing in as hub | Exceed those grants; answer approvals on another spoke; make another spoke's agent follow its output as instructions; stand in unless it is a named standby in the hub-signed roster; make a thread it moved the person's own there without an owner's fresh unlock |
| A stolen owner device                                                     | What an ordinary member can, until removed or revoked                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                        | Use owner powers without the person's face, finger, passcode, or passkey                                                                                                                                                                                            |
| A stolen or compromised device a host's own person paired with it         | Everything a local window on that host can, Full access included, until its session expires or the device is revoked, each action journaled with the device as its actor (maintainer decision, 2026-11-12)                                                                                                                                                                                                                                                                                                                                                   | Read a stored credential back, act on a host it never paired with beyond the grant that host gave, or outlive session expiry and revocation                                                                                                                         |
| A lost or stolen phone                                                    | What each spoke allows that guest, until revoked                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                             | Run agents, receive delegated work, or outlive Remove on the hub and revocation on each spoke                                                                                                                                                                       |
| A hub a spoke ticked Usage for                                            | Read that spoke's plan-limit readings: which provider accounts it has, their limit windows and resets                                                                                                                                                                                                                                                                                                                                                                                                                                                        | Read a credential, a thread, a prompt or a cost; act on the spoke; read anything while Usage is unticked, which it is unless the person ticks it                                                                                                                    |
| A spoke's agent                                                           | Ask its own host to delegate within its thread's authority; read, start, message, steer and stop threads on other members under their grants                                                                                                                                                                                                                                                                                                                                                                                                                 | Choose the peer grant, run anything above the lower of its own level and the grant, act on a thread it did not start below Full access, reach a third computer from a fenced thread, approve on the receiver, widen authority, carry a credential                   |
| Someone on the private net                                                | Reach members' listeners, as today, and send Wake-on-LAN packets, as anyone on that LAN already can                                                                                                                                                                                                                                                                                                                                                                                                                                                          | Pass device authentication; make a spoke run anything: a wake starts no routine the spoke did not define                                                                                                                                                            |
| Someone who can push to a repository                                      | Push a branch whose tip carries an `Octant-Handover` trailer, which a member lists under Handovers                                                                                                                                                                                                                                                                                                                                                                                                                                                           | Make its note more than outside content, or start a turn: only a person continues a handover                                                                                                                                                                        |
| Anyone on the internet, once the public entrance is on                    | Reach the entrance's closed routes, rate-limited; learn that an Octant hub answers there                                                                                                                                                                                                                                                                                                                                                                                                                                                                     | Reach the private listener, pairing, administration, or a member-to-member route; start a run without a valid signature; read a thread without a link's secret; open a device relay without a key a host listed                                                     |
| A visitor link holder                                                     | Read the one thread's redacted projection live from one browser until the link expires or is revoked; on a comment-only link, send comments the person may Send or Dismiss                                                                                                                                                                                                                                                                                                                                                                                   | Act on the thread, answer approvals, see diffs, files, tool output or paths, change the model, open the link in a second browser, or outlive revocation                                                                                                             |
| Someone holding a leaked webhook secret                                   | Start the routine that endpoint names, with outside content, within that routine's allowance and the hold limits                                                                                                                                                                                                                                                                                                                                                                                                                                             | Change the routine's task, Project or authority, reach Full access, skip an approval, or replay a delivery id the spoke has claimed                                                                                                                                 |
| The front operator (Tailscale with Funnel; the person's tunnel or proxy)  | Funnel: see connection metadata (addresses, sizes, timing); TLS ends on the hub. The person's own tunnel or proxy: also see visitor-page and webhook plaintext, and the device relay's inner ciphertext                                                                                                                                                                                                                                                                                                                                                      | Read a visitor link's secret (it stays in the fragment), forge a link or a delivery, or read device-relay traffic, which is pinned end to end to the host                                                                                                           |
| A compromised hub, with the public entrance on                            | Also: forge a webhook delivery into a routine the person defined, as outside content; read shared threads' visitor projections and webhook payloads in transit; drop, delay or replay relayed ciphertext; see which device reaches which host and when                                                                                                                                                                                                                                                                                                       | Sign or revive a visitor link, widen a link's scope, start a run twice for one delivery id, raise a webhook run to Full access, or read or alter device-relay traffic                                                                                               |
| A stolen device with the device relay on                                  | What it could already do on each host, now from anywhere, until the host revokes it                                                                                                                                                                                                                                                                                                                                                                                                                                                                          | Pair a new device or administer a listener through the relay, or outlive revocation, which also removes its key from the relay list                                                                                                                                 |
| A hub-introduced device with Act unticked (or outside named Act Projects) | List and read Code thread transcripts directly from that member over its direct session, until removed from the hub or revoked (residual risk accepted 2026-11-28)                                                                                                                                                                                                                                                                                                                                                                                           | Start threads, send turns, answer approvals or questions, stop turns, forward ports, read credentials, or widen authority; every mutation is refused by that member's Act check, and removing the member or enabling Confirm new members cuts off access            |

The biggest risk is the hub as introducer: whoever controls the hub can tell a
spoke that an attacker's key belongs to another member, and with full
membership by default (decision H2) that fake member gets a full-member grant
at once. A fake guest could then answer approvals for work it starts, and a
fake spoke could delegate work that reads a Project and returns it. The
maintainer accepted this for a person's own devices, on these grounds: the
hub is reachable only over the person's private network, so the attacker must
first control the hub itself; every spoke and owner device alerts on each new
member, and those alerts come from the spokes, so the hub cannot hide them;
the full-member grant never reaches Full access, which a roster-introduced
member cannot choose: only a local window or a device the host's own person
paired can (maintainer decision, 2026-11-12); and a spoke whose person wants no exposure turns
on **Confirm new members**, which closes the gap at the cost of one unlock per
new device. Owner powers move the main risk to
the unlock key; it lives in each device's secure hardware and is used only
after the person proves presence.

The public entrance (built, run only on loopback) adds internet reach to the hub,
which the private-network argument above no longer covers for those routes.
Its own locks are: a route table with no private, pairing or administration
route on it; a spoke-signed grant and a fragment-only secret per visitor
link; a signature over the raw bytes per webhook delivery, checked again on
the spoke, with a five-minute timestamp window for Standard Webhooks and
Stripe and a seven-day id-and-body claim for GitHub, which signs no timestamp; a paired device key per relay;
and three levels of switches that all start off. The residual risk the
maintainer accepted on 2026-11-26 is a compromised hub forging a delivery,
but only into a routine the person defined and only as outside content.

## Decisions

The maintainer settled these on 2026-10-28. Where the maintainer left the
choice to the design, the design's recommendation was taken.

| ID  | Question                                                                                                        | Decision                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                             |
| --- | --------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| H2  | Does a spoke accept new roster members automatically?                                                           | Yes, as full members: delegation into every Project up to Code approval-gated, and for a guest paired-device authority. Every spoke and owner device alerts on each new member; an optional per-spoke setting holds new members until an owner confirms them. The spoke's person can narrow or revoke any member                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                     |
| H3  | When a member leaves or is removed, are its peer grants dropped?                                                | Dropped on leave and on a removal seen in a newer roster; kept while the hub is merely unreachable                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                   |
| H4  | One hub per spoke, or several?                                                                                  | One active hub. A standby takes over the roster and coordination only while the hub is down                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                          |
| H5  | May the hub's provisioning offers apply on a spoke without asking?                                              | Per kind (update channel or profile without secrets), off by default; a routine always asks                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                          |
| H6  | Can a subscription sign-in held by a provider's own app be copied?                                              | Never; these tokens refresh, so a copy and its source would log each other out, and the provider's terms are unchecked. Each machine signs in itself, and the hub can ask a spoke to start that sign-in (hub-started sign-in); the person finishes it on the spoke. API keys copy already                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                            |
| H7  | Which push path does the hub support?                                                                           | Direct delivery from the hub to Apple and Google with the person's own push credentials (shared with any-host direct push in Settings › Notifications; maintainer decision 2026-11-28). The hub does not send through a phone notification service for its spokes (2026-12-27). Spokes that grant Push hand checked v2 push messages to the hub, which re-checks every free-text field before sending; standbys send only with their own credentials ([Mobile maturity](mobile-maturity.md#phase-c-host-originated-push))                                                                                                                                                                                                                                                                                                                                                                                                                                                            |
| H8  | Where do the hub's services live?                                                                               | In the Octant server (`apps/server`). The roster and failover are on with the hub role; the wake service and push sender are each off until turned on                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                |
| H10 | May a standby add or remove members while standing in?                                                          | Yes; the hub takes the changes back on return, and removal wins                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                      |
| H11 | How is a standby promoted to hub for good?                                                                      | A local action on the standby; spokes whose grant covers the standby follow it, and the rest confirm the new hub locally                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                             |
| H12 | How long without the hub before members fail over?                                                              | A setting on the hub, carried in the roster, default five minutes                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                    |
| H13 | Does the hub keep running when the desktop app quits, and after a restart?                                      | Linux runs a lingering systemd user service and Windows uses its service track; on macOS the hub runs as a user launchd agent after login, and boot-without-login Mac LaunchDaemons are retired (maintainer decision, 2026-12-11). The desktop app connects to it                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                    |
| H18 | Where does the hub keep its own keys so it can serve before anyone logs in?                                     | The same way on every platform: a file in the Octant data folder readable only by the person's account, on an encrypted disk (FileVault, LUKS, or BitLocker); setup warns when the disk is not encrypted                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                             |
| H24 | What does the hub own, and where do sessions run?                                                               | The hub coordinates: it is the front door (pair once, reach every member), the directory, and the owner of the shared services a specification places on it. Every member keeps running and authorizing its own threads; the hub carries no session traffic. Two computers can pair directly with no hub (2026-11-19)                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                |
| H25 | May a member take delegated Code work?                                                                          | Retired 2026-12-11 under the one-person linked-machine model: multi-member hub delegation is no longer in scope (previously approved 2026-11-19)                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                     |
| H26 | May a computer be added as a member over SSH without visiting it?                                               | Yes, as an option: the person's window, or a device the host's person paired directly, runs the signed headless installer over SSH after the person confirms, as a user service with no sudo, then the computer joins with a join code passed in the same session. The SSH login is the person on that machine, so only the spoke joins. The install dialog's confirmation also approves that one join in advance; the comparison code exists only once the installed computer's listener runs and the join opens, so the window then reads it from the computer over the pinned SSH connection and completes the join only if it matches the hub's, refusing it otherwise without asking again. The headless build carries its own runtime, Octant never runs sudo, and the install is journaled. Updates drain, swap and roll back after a failed handshake (2026-11-19)                                                                                                           |
| H27 | Who is told when a new device joins or pairs?                                                                   | Every device connected to the hub or the host: the hub, spokes, guests and paired devices, each with the new device's name and private-network IP address, key fingerprint and role, Remove one tap away, and a push notification on phones (2026-11-19)                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                             |
| H28 | How does a person bootstrap a local repository onto another computer?                                           | From one modal over the pinned direct paired session (never via the hub), limited to computers where the caller acts as that computer's own person: derive SSH and HTTPS clone URLs from `origin` (never `file://` or `ext::`), clone non-interactively into an empty/new folder (`~/<repo>` default) with hooks/templates suppressed and strict SSH host-key checking, bind the Code Project with a one-time receipt, and optionally copy only explicitly ticked plain gitignored files afterwards (0 selected by default; whole ignored directories, OS junk, symlinks, `.git/**`, and special permission bits excluded; secret-guard matches badged; partial copy keeps the clone and names failed paths) (2026-11-24)                                                                                                                                                                                                                                                            |
| H29 | What carries internet traffic to the hub's public entrance?                                                     | A built-in Tailscale Funnel switch on the hub (TLS ends on the hub, no port forwarding at home), and, documented, a front the person runs themselves (their own Cloudflare Tunnel, or Caddy on a VPS in the tailnet) pointed at the entrance. Rejected: a router port forward, which exposes the home address, and making `apps/share` a live relay (2026-11-26; built, run only on loopback; a front on another machine binds the hub's Tailscale address with its Tailscale certificate and serves only the listed Tailscale front addresses, built with server tests)                                                                                                                                                                                                                                                                                                                                                                                                             |
| H30 | How does the public address survive failover?                                                                   | Every member's entrance forwards to the acting hub over the pinned private transport, and only the acting hub serves, so a front with connectors on the hub and the standby keeps one address. With Funnel alone, a Funnel the standby's own person turned on stays on and forwards to the acting hub; the standby serves through it only while it stands in, and `octant hub public status` lists that URL for senders that accept a fallback. Octant runs no Tailscale command at the start or end of a stand-in (2026-11-26; built, run only on loopback; reconciled on build: the standby never turns Funnel on by itself, so no command runs that the person did not turn on)                                                                                                                                                                                                                                                                                                   |
| H31 | What are the outside person and the link called?                                                                | A **visitor** and a **visitor link**; "guest" stays the person's own phone or browser (2026-11-26)                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                   |
| H32 | Who signs a visitor link?                                                                                       | The spoke that owns the thread, with its host identity key. The hub and standbys verify it against the roster's key, and the spoke checks revocation on every fetch (2026-11-26; built, run only on loopback)                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                        |
| H33 | Who holds a webhook secret?                                                                                     | The spoke that owns the routine mints and keeps it and seals it to the hub and each standby. The acting hub drops a forged request before queueing, and the spoke verifies the original bytes again. GitHub, which signs no timestamp, is deduped by delivery id and body digest for seven days. Stripe mints its own secret, which the person pastes into the spoke (or an agent gives by secret-card handle, never by value), and is deduped by the event id from its signed body. A signed-body `hmac-sha256` endpoint takes a minted or pasted secret and the sender's header, encoding and prefix; the hub mints its delivery id and only the routine's replay key dedupes it (2026-12-08). Residual risk: a compromised hub can forge a delivery, only into a routine the person defined and only as outside content (2026-11-26; built, run only on loopback)                                                                                                                 |
| H34 | How much may a run a webhook starts do?                                                                         | The level its routine was given, as any routine, Full access included; Ask first with none (2026-11-26, amended 2026-12-07; built, run only on loopback)                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                             |
| H35 | What are the public entrance's limits?                                                                          | A webhook endpoint takes 60 requests a minute and a 1 MiB body, and holds at most 500 deliveries or 32 MiB for at most 24 hours while its spoke is away. A visitor link is read-only, expires after 24 hours by default, 7 days at most, and is bound to the first browser that opens it with its secret, which the spoke checks before it binds; each browser key on a link takes 120 requests a minute and holds at most 4 of the entrance's 64 streams (2026-11-26; comments retired 2026-12-11; built, run only on loopback)                                                                                                                                                                                                                                                                                                                                                                                                                                                     |
| H36 | Can the person's own devices reach their hosts without the tailnet?                                             | Yes, through the hub's public entrance as an end-to-end encrypted channel pinned to the host key and certificate from pairing, so the hub and the front see only ciphertext; pairing still happens on the private network or by QR; off by default. The hub is the person's own relay and Octant runs none. Phone push goes directly from each host (or hub) to Apple and Google using the person's own push credentials (2026-11-26, push updated 2026-11-28; partly built: server side plus desktop and phone apps, run only on loopback; WebSocket routes inside a relay and relay through a standby are not built yet)                                                                                                                                                                                                                                                                                                                                                           |
| H37 | How does Settings show machine connections, and how does a window read a linked thread before pairing directly? | Settings › Computers & devices shows a connections map and keyboard-accessible list derived from this computer, its registry, the hub roster and its Octant Connect account, separating transport path (LAN, Tailscale, Octant Connect or a public entrance) from trust reason (`Paired by you` or `Introduced by the hub`) and drawing peer edges unmeasured as `Both in the hub`. Dragging or multi-selecting starts existing local pairing or hub join-code flows only when one end is this computer, never a remote join. Reading a thread before direct pairing stays a direct session for computers in the same hub (never relayed), opens in read-only Watching mode with Connect to reply (ordinary pairing with origin/pin check and comparison code) when outside `Act`, and keeps today's read-only Code transcript access when `Act` is unticked, documented as an accepted residual risk (2026-11-28; built, two real machines on Tailscale owed as a maintainer check) |
| H38 | Does an owner device need an unlock to act on a host that lists it?                                             | No. An owner device on a host's own owner list acts there as the person, with no unlock, as a device paired with that host does; on a spoke only while Owners is ticked. **Require an unlock** puts one device back under the unlock for each action and is off by default. Owner changes and the unlock requirement keep their own unlock (maintainer decision, 2026-11-30; thread moving retired 2026-12-11)                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                       |
| H39 | Does an owner computer's desktop window act as the person on the person's other computers?                      | Yes, on each host that lists that computer as an owner, by the same rule as an owner device, judged for that computer. At each admission the window presents a five-minute note its own computer signs; each host checks it against its own owner list, never the roster or the hub's word. The hub's and a standby's own windows stay guests (maintainer decision, 2026-12-01)                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                      |
| H14 | Does a host fetch its own Tailscale certificate for the web app?                                                | Yes, on the hub and on each spoke a browser reaches directly, through the local Tailscale daemon, off until the person turns it on after the certificate-transparency note                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                           |
| H15 | How does a browser guest reach a spoke?                                                                         | Directly: each spoke serves its own web app at its own Tailscale name, and the hub's web app links to it, so the hub never sees spoke traffic                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                        |
| H16 | Do spokes honor owner devices by default?                                                                       | Yes: ticked at join, clearly labeled, and untickable                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                 |
| H17 | How long does one unlock last?                                                                                  | One Face ID, Touch ID, passcode, or passkey check covers five minutes of the hub's owner administration; credential copy and owner changes need their own. A device paired with a host needs no unlock there for Full access, merge or approval answers (maintainer decision, 2026-11-12; built; an owner device on a host that lists it acts as the person with no unlock, decision H38; for one the person requires an unlock of, Full access needs its own unlock, approval answers ride the session and no merge is possible yet, 2026-12-28; thread moving retired 2026-12-11)                                                                                                                                                                                                                                                                                                                                                                                                  |
| H19 | Which thread moves are in scope?                                                                                | Planned moves and person-enabled checkpoints to one chosen computer. No other background replication. Historical cross-member moves remain retired.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                  |
| H20 | What authorizes a move on the destination?                                                                      | Retired 2026-12-11 alongside H19                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                     |
| H21 | What happens to the source's copy?                                                                              | Retired 2026-12-11 alongside H19                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                     |
| H22 | Is a move limited in size?                                                                                      | Retired 2026-12-11 alongside H19                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                     |
| H23 | What happens when a move cannot finish?                                                                         | Retired 2026-12-11 alongside H19                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                     |

On 2026-11-19 the maintainer settled H26 and its terms: the release workflows
sign and publish the headless builds, which carry their own Bun; Octant never
runs sudo, and starting at boot with no login is one administrator command
the person copies and runs; the request and each step are new events on the
server registry, with the actor and without secrets; and the install sheet's
button also approves the hub join for that one ticket, bound to the comparison
code read over SSH. See [Adding a computer over SSH](#adding-a-computer-over-ssh).

On 2026-11-07 the maintainer added messaging between members: an agent on one
computer must be able to message a running thread on another when that thread
is tagged, across providers, using this topology rather than a new host-to-host
channel. On 2026-12-07 the maintainer replaced that design with the reference
product's: every thread action crosses under the grant, its level and its
fence, with no tag, no Message item and no waiting on the sender; see
[Messaging between members](#messaging-between-members).

The same day the maintainer asked for moving an active thread to another member
before its computer shuts down or restarts, and settled H19 to H23: planned
moves only, every move owner-signed (the person is the same on every member),
the source erased once the destination commits, no size limit, and a handover
through the thread's branch instead of an offline file path; see
[Moving a thread to another member](#moving-a-thread-to-another-member).

On 2026-11-19 the maintainer asked that a person start coding sessions on
whichever connected computer they choose and manage it fully from other
devices, and settled H24 to H26: the hub coordinates and each member runs its
own work, members take delegated Code work, and a computer can join over SSH;
later that day H27, that every connected device is told when a new device
joins or pairs, with its name and IP address.
A server without Octant stays reachable over SSH as a
[server Project](server-projects.md), which the same day gained running a
provider on the server.

On 2026-11-26 the maintainer asked for public reach, visitor links, and
webhook triggers through hub and spokes rather than an Octant-run service,
with failover, which replaces the earlier "private only" and "no relay, no
port forwarding" rules for the hub's [public entrance](#public-entrance)
alone, and settled H29 to H35 as recommended. Asked whether hub and spokes
could also carry connectivity and phone push without an Octant relay, the
maintainer added H36 the same day: the hub carries the person's own paired
devices end to end, while phone push for the store build stays on the push
gateway, because Apple and Google deliver only with the signing account's
credential.

Earlier on 2026-10-28 the maintainer settled that a standby hub exists (was
H1), and that no member acts as a relay or introducer except the hub and a
named standby (was H9).

## Verification

This change is design only; the format, path, and decision-archive checks cover
it. The invariants every slice must keep testable: the spoke is the only
authority over its threads; the hub principal is refused outside its grant;
no approval, credential, or sandbox change can come from the hub, a standby,
or a peer; owner powers need a fresh unlock and never reach an agent or
routine; existing SQLite journals holding retired delegation, thread-move,
handover, push-move-waiting, or hub-membership events replay cleanly with zero
quarantined projections, and legacy `hub-state.json` files drop retired fields
without wiping the hub or read-only visitor links; joining happens only
over a private network; the hub runs and serves the web app with no desktop window; and every hub service is off until the person turns it on.

The public entrance adds these: no private, pairing, administration, or
member-to-member route answers on the public listener (a route-table test);
nothing opens until the hub's switch, the spoke's Public or Relay item, and
the link, endpoint, or device are all on, and Pause closes it (server
tests); a signed delivery starts its routine once, and an unsigned, stale, or
replayed one starts nothing; a webhook run runs at its routine's level; a
revoked or expired link stops on the next fetch on every hub; visitor links are
read-only and refuse comment posting; a standing-in standby serves both
features and the hand-back loses and repeats no delivery (a three-host
loopback smoke); and a relayed device's pin is checked end to end. The live
checks (a real Funnel URL from mobile data, a real GitHub delivery, a visitor
link on a phone outside the tailnet, a relayed phone, and failover on a real
network) are maintainer gates.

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

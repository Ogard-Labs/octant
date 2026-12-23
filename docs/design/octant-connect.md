# Octant Connect

This topic specification owns Octant Connect: a service a person runs on their
own server so their devices can sign in once, find their computers, reach them
when away and carry one profile. It owns the service's sign-in, its list of
computers and devices, the relay, profile sync, and how the [Canvas share
service](canvas-public-links.md) is deployed beside it. [Remote client
authority](remote-client-authority.md) owns pairing and what a paired device may
do; Connect changes neither.

Ogard Labs runs no Connect service, and Octant has no default address for one.
Everything in Octant works without it. See [Hosted Connect feasibility](#hosted-connect-feasibility)
for the proposed alternative.

## What signing in gives

Signing in answers three questions: which computers are mine, how do I reach one
from here, and what do I look like. It never answers what a device may do.

- **Sign-in opens no computer.** A signed-in device sees names and whether each
  computer is online. To use one it is paired with that computer, by that
  computer's own pairing code and approval, once. After that it reconnects by
  itself while the pairing holds.
- **Connect decides nothing on a computer.** It cannot pair, approve, raise
  access or revoke. Each computer checks the device's key, session and access as
  it does for a direct connection.
- **Direct pairing stays complete without it.** No account is needed to pair or
  to use a paired computer. Signing out, or a Connect server that is down,
  leaves direct connections working.

_Hard line protected:_ authority is checked on the host before any side effect.
Someone who takes over a mailbox or a Google account must not get a terminal on
the person's computer.

## The service

`apps/connect` is one deployment with one address. A Compose file starts three
processes: Connect (sign-in, the list, profiles, the relay), the share service,
and a proxy that holds the certificates. The person sets one domain, such as
`octant.example.com`; the share pages and their design frames use `share.` and
`content.` under it.

- The app needs only the Connect address. Connect answers which sign-in methods
  it offers and where its share service is.
- It serves HTTPS only. Plain HTTP is accepted on loopback, for trying it on one
  computer.
- It starts only when at least one email address may sign in and at least one
  sign-in method is set: mail, a provider, or codes printed on the server alone.
  The first person to arrive is never made the owner. Setup adds the first
  address. After that a command on the server adds and removes them, and a
  change applies within a second, without a restart.
- Network addresses for its limits come from the proxy in the same deployment
  and no other forwarded header is believed. Without that rule every client
  would share one limit.
- Mail and OpenID Connect secrets are read from the environment or secret files.
  They are never stored in its database, answered or logged. Mail is sent only
  over TLS, except to a mail server on the same computer. It goes through a mail
  server the person names, or through Resend when they give an API key. Neither
  is set by default. The mail service can read the codes it carries, so whoever
  controls the sending account can sign in as any address on the list.
- Several people may use one Connect service. Each sees only their own
  computers, devices and profile. Nothing is shared between accounts.

_Rationale, one deployment and separate processes:_ the person wants one place
to set up. The share service reads what is published and answers anonymous
visitors, while the relay carries connections to private computers. Keeping them
in separate processes and on separate host names means a fault in drawing a
stranger-facing page does not sit beside the relay's keys.

## Signing in

Only an address on the service's list can sign in. An unlisted address gets the
same answers, limits and timing as a listed one: the answer goes out before any
mail is sent, and both are counted the same way, in memory of a fixed size.

- **Email code.** Eight digits, valid for ten minutes and one use. A code
  belongs to the request that asked for it, so it works only in that app, and
  another request neither ends nor replaces it. Five wrong tries end it. An
  address gets at most 5 codes an hour and 20 a day, and requests are also
  limited by network address. The mail holds the code, the service's address,
  the time, and that nobody else should be given it. It has no link and repeats
  no text the requester supplied.
- **Google, or any OpenID Connect provider.** The person registers their own
  client with the provider. Sign-in opens in the system browser with state,
  nonce and PKCE, held to that one browser, and returns to the Connect address.
  The page there shows an eight-digit code, which the person types in the app
  that asked. It works only in that app, as a mailed code does. Connect asks for
  `openid email profile` only, checks issuer, audience, signature and expiry,
  and keeps no provider token.
- **What ties a provider to an account.** The provider's issuer and `sub`, never
  the email address, which can change hands. The first link needs an address on
  the list that the provider states is verified (`email_verified` is true), so
  whoever runs the service accepts that provider's word. If the account already
  exists, the address is not enough: the person signs in with an email code and
  links the provider from there. Removing the link signs out the devices that
  came in through it.
- **From the server.** The person with a shell on the server can print a one-use
  code for a listed address: sixteen characters, valid for ten minutes. It needs
  no mail and works when someone has used up an address's codes.
- **No password.** There is none to choose, store or leak.

_Rationale, a typed code after a provider:_ handing the answer to an app by a
link needs a link scheme any other app may claim, and a loopback port does not
exist on a phone or a computer reached over SSH. With a typed code, opening
somebody else's sign-in link signs nobody in by itself.

Signing in registers a **Connect key** made for this service alone, one for each
installation, and kept in its protected key storage. A phone keeps its own. A
computer's is held by its host in the [credential
broker](credentials.md#provider-keys-and-the-credential-broker), so a window
never holds it: it asks its own host. Every later request is signed with the
key, so the service holds public keys and no session token. The signature covers
a version tag, the Connect address, the method, path and body digest, the time
and a nonce; one that is older than a minute or seen before is refused. An
installation unused for 90 days signs in again. A new sign-in is on the
account's list at once, and is mailed when mail is set up.

Signing in again with the same address and email keeps what was chosen on that
computer. Another service or account starts from nothing chosen, and the sign-in
it replaces is ended.

On iPhone the app offers the email code only. App Review requires a
privacy-preserving alternative beside a third-party sign-in, so Google there
waits for an answer on what satisfies it.

## Computers and devices

A **computer** runs Octant and holds threads. A **device** is an app that
connects to one. A desktop app with a local host is both: signing in in its
window makes it a device, and listing it as a computer is a separate choice
there. Signing in never lists the computer by itself.

- For a computer the list holds its name, platform, Connect key, host id, the
  fingerprint of its host identity key, whether it is online, when it was last
  in contact and whether it can be reached through Connect. It holds no address,
  certificate pin, Project, thread or provider.
- For a device it holds its name, platform, Connect key and when it was last
  used.
- An entry's name proves nothing. A device treats an entry as a computer it is
  paired with only when the host id and the identity fingerprint match its own
  pairing record, and then shows the name from that record.
- Listing a computer, signing it in and letting it be reached through Connect
  are done in a window on that computer or with `octant connect` there, like the
  listener's own controls. A paired device, a browser and an agent cannot do
  them or read the list through the computer.
- A computer signed in with `octant connect` is a computer only: the service
  shows it no list. Being on one account gives one computer nothing on another;
  links between computers stay
  [direct](hub-and-spokes.md#direct-computer-links).
- A listed computer keeps one outgoing WebSocket to Connect, which is how the
  list knows that it is online. It keeps it while reach is off too.

_Rationale, readable names:_ a new device shows the list before it has paired
with anything. Encrypting the names would need a trusted device present first,
and key recovery when the last one is lost. The person runs the server, so they
choose who can read it. The person can give a computer another name for Connect.

## Reaching a computer when away

Connect can carry a paired device's connection to a computer that neither has a
public address nor accepts connections from the internet. The computer dials
out.

- **Off until chosen, on both sides.** The person turns on **Reach this computer
  through Connect** on the computer, for the paired devices they tick, and each
  device chooses Octant Connect for that computer. Turning it on also lists the
  computer. Taking the computer off the list turns it off and clears the ticks.
- **Last, never silent.** A device tries its direct routes first. It uses
  Connect only when they failed before anything was sent. A refused key, or a
  failure after a request may have left, is never retried through Connect. The
  window and phone say **Through Connect** while it is in use.
- **How it runs.** While the switch is on, the computer gives Connect, over its
  one outgoing WebSocket, the pairing-key fingerprints of the ticked devices,
  which Connect holds only while that WebSocket is open. When a device asks,
  Connect checks that both belong to one account and that the device's
  fingerprint is listed. The computer then opens a second outgoing WebSocket for
  that one connection, and Connect joins the two. Each end gives the other room
  for 1 MiB at a time, so a slow reader slows its sender and not the service.
- **The computer checks the device itself.** Before it serves a byte it sends a
  one-use challenge, and the device signs it with its pairing key together with
  a version tag, the host id, the Connect address and the connection's id. A
  Connect server alone therefore cannot open a connection to the computer's
  listener, and the signature is useless anywhere else.
- **Encrypted end to end.** Inside runs the device's ordinary TLS connection to
  the computer's private listener, with the pin and signed hello checked as at
  home. Connect sees which device reaches which computer, network addresses,
  sizes and timing. It cannot read or change the contents.
- **The same limits as a [relayed
  device](hub-and-spokes.md#your-own-devices-through-the-hub).** The session
  must be the session of the device whose key opened the connection. Pairing,
  listener administration and changes to the device list are refused. At most 32
  connections are open for one computer.
- **What ends it.** Turning the switch off, unticking or revoking the device,
  pausing remote access, signing either end out or removing the address from the
  service's list closes open connections within a second.
  A device that changes its own pairing key still gets the answer that says so.
  The old key opens nothing from that moment, and the connection closes behind
  the answer.
- A paired browser never uses it, because it cannot check the pin. Connect's own
  web page signs in, lists devices and signs them out. It opens no computer.
- Visitor links, webhooks and phone notifications do not pass through Connect.
- A computer may also have its own [public
  entrance](hub-and-spokes.md#public-entrance). A device keeps one choice for
  each computer beside its pairing record: **Private network only**, **Its
  public entrance** or **Octant Connect**. The Connect address comes from the
  device's own sign-in, never from the computer.

_Rationale, dialling out:_ a relay on the person's own computer needs a public
entrance on each computer. One small server the person runs serves all of them
and leaves every computer closed to the internet.

## Pairing stays where it is

A device pairs over the private network with the computer's own code and
approval, as [Remote client authority](remote-client-authority.md) describes.
Connect refuses pairing. A device signed in from elsewhere sees the computers
and is told to pair with each one when it is on the same network or Tailscale.

_Rationale:_ pairing over a service on the internet would let anyone who can
sign in ask every computer on the account for access. The six digits compared
today are made by the computer and shown by the device as received, which is
enough on a connection already held to the key in the pairing code. Alone,
through a service that could stand in the middle, they would prove nothing.

## Profile

The profile (name, email, accent and avatar) can follow the person. It
authenticates and authorizes nothing, on Connect as in [Settings](settings.md).

- **Sync my profile** is its own switch on each computer. Connect holds one
  copy, which each computer reads when it starts and every ten minutes, and
  writes when the person edits it there. When only the other side changed, the
  computer takes the newer copy. A copy that comes back older, from a restored
  backup, is shown beside the computer's own instead of taking its place.
- When both have a profile the first time, or both changed since, the computer
  shows them beside each other and the person picks one. Neither is overwritten
  unasked, and an edit made against an older copy is refused.
- **Delete copy…** removes Connect's copy, and every computer stops syncing.
  What each shows stays.
- A phone has no profile of its own and syncs none.
- The avatar keeps the limits it has on the computer. Each computer checks it
  again as an untrusted image.
- A name from Google fills an empty name field for the person to accept. Its
  picture is not fetched.
- Nothing else syncs. Theme, shortcuts, providers and other settings stay on
  each computer.

## Share links

When a computer is signed in, Settings offers Connect's [share service
address](canvas-public-links.md#off-until-the-person-turns-it-on). The person
accepts it with **Use this address**, and it never replaces another address by
itself, since that would send later links somewhere the person did not choose.
Public links stay off until turned on, and each publish still needs its approval
card.

- Deployed with Connect, the share service runs in a mode that accepts a new
  link only with a pass from Connect. The pass names the one link id it is for
  and the service, lasts five minutes and is signed with a key the deployment
  gives both processes. In this mode the older create request without an owner
  proof is refused, since it carries no pass.
- The owner proof still controls updating and revoking, so a link can be revoked
  after signing out.
- Anyone with the link and any required password can open it. Naming who may
  view, live viewing and contributions are not part of Connect. The
  [sharing walkthrough](#sharing-across-instances) explores those choices with
  synthetic data.
- A share service run on its own works as before.

## Signing out, losing a device and starting over

- **Signing out a device** ends its Connect connections and its place on the
  list. It stays paired with each computer. The confirm says so and names the
  way to finish: revoke it on each computer.
- **A lost device** is signed out in Connect, which stops it from outside the
  person's network, and revoked on each computer, which stops it everywhere.
- **Losing every device.** Signing in again shows the computers and opens none.
  Pair again with a code made on each computer.
- **Removing an account** is done on the server, so a taken-over mailbox cannot
  do it. It deletes the account's keys, list, provider links and profile. A
  person can sign out every device and delete the profile themselves. Computers
  and pairings are untouched. Published links stay until they expire or their
  computer revokes them, and the command says so.
- **Restoring a backup** goes through the service's own restore command, which
  removes every Connect key, so everyone signs in again and a device removed
  since the backup does not come back. A copy of the whole disk put back by hand
  cannot be told apart, and the setup guide says to sign everyone out after one.
  Either way a computer still refuses a device it has revoked.

## What the service keeps

| Kept                                                               | Until                                   |
| ------------------------------------------------------------------ | --------------------------------------- |
| The account's email address and linked provider's issuer and `sub` | The link or the account is removed      |
| Each computer's and device's entry, as above                       | It is signed out or the account removed |
| The pairing-key fingerprints each computer ticked, in memory       | That computer's contact ends            |
| The profile                                                        | It is deleted or the account removed    |
| A code sent by mail, as a keyed digest in memory                   | Used, ended or ten minutes              |
| A code printed on the server, as a digest                          | Used, replaced or ten minutes           |
| Published links, in the share service                              | Expiry or revocation                    |

It keeps no relayed content and writes no access log, network address or user
agent. Rate limits are counted in memory. The proxy in the Compose file logs no
requests. A person who runs Connect for others decides what those people are
told and answers for their data.

## Threats

| Who                                            | Can                                                                                                                                                            | Cannot                                                                                                     |
| ---------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------- |
| Someone in the person's mail or Google account | Sign in; read computer names, platforms and online status, and the profile; change the profile; sign devices out                                               | Open a computer, start a connection to one, pair, or remove the account                                    |
| Someone who controls the Connect server        | All of that for every account; see who connects when and from where; refuse or cut connections; read published links and profiles; offer a false share address | Reach a computer's listener without a ticked device, read or change a relayed connection, pair, or approve |
| Anyone on the internet                         | Use up an address's codes for a day, which the server's own code gets around; from hundreds of networks at once, end provider sign-ins that are under way      | Learn which addresses are listed, end a code someone is waiting for, or reach a computer                   |
| Someone with a stolen, unlocked device         | What it could do on each paired computer, now also from outside the network where that was turned on                                                           | Outlast being revoked on the computer, or pair and administer through Connect                              |
| Another account on the same service            | Use bandwidth                                                                                                                                                  | See or reach anything of the person's                                                                      |

## Where it appears

- **First run** offers **Octant Connect** under Optional setup, after Computer
  use, in a window on that computer. It is not a counted step, and leaving it
  closed is the way to skip it. It asks for the address, then for a sign-in,
  then whether to list this computer, reach it when away and sync the profile.
  Nothing is contacted before the person continues from the address.
- **Settings › Octant Connect** holds the same choices, the computers and
  devices, linking a provider, the profile copy, a guide to setting a service up
  and Sign out ([Settings](settings.md#octant-connect)). A paired browser says
  that a computer is signed in on that computer.
- **The phone** has it under This phone and beside pairing a computer. Signing
  in lists the computers, and says each is paired on the same network with its
  own code. The phone's key and a sign-in that waits for its code are in
  protected storage, because the app locks while the person reads their mail; it
  opens again where the code is typed. Signing out everywhere, linking a
  provider and the profile copy are on a computer.
- **A computer without a window** uses `octant connect`: `sign-in <address>` with
  `--email <address>` or `--provider`, `status`, `reach on|off`,
  `allow <device-id>`, `forget <device-id>` and `sign-out`. The code is typed
  there.

Signing out works without an answer from the service. The computer or phone
forgets its key at once and says that the service may still list it.

## Verification

- The service refuses to start without an address or a sign-in method. An
  unlisted address gets the same answers, limits and timing as a listed one.
- A code fails when it is late, used, tried from another app or past five tries,
  and survives another person's request. A provider sign-in fails on a wrong
  issuer, audience, nonce or state, on an unverified email, and when it matches
  an existing account by email alone.
- A replayed, late or altered signed request is refused, as is one signed for
  another Connect address.
- With a sign-in and no pairing, no byte reaches a real computer's listener.
- A Connect server that swaps the computer's certificate, joins the wrong
  computer, replays bytes, invents a device or presents another device's key is
  refused by the device or the computer. Its recorded traffic holds no
  plaintext.
- Each thing that ends a connection closes one that is open and refuses the
  next.
- The share service in Connect mode refuses a create without a pass, with a pass
  for another link, and in the older form.
- After a restore through the command, every earlier key is refused.
- Direct connections work with Connect stopped, and after signing out.
- One account sees and reaches nothing of another's.
- Live: a phone on mobile data and a laptop on another network each reach two
  computers behind separate routers, with a stream, a file transfer and a
  terminal, across a change of network and a restart of Connect.

## Sharing across instances

**Discovery only.** A wants to tell B which gate to use and later ask B to
improve one Canvas document. They have independent Octant instances, accounts
and model plans. C receives a forwarded link. All three are fictional. No
one joins another person's device list.

### What works today

- The self-hosted [relay](../../apps/connect/src/relay.ts) looks up the target
  computer on the requesting device's account. The [computer](../../apps/server/src/connect/connectContact.ts)
  checks the selected pairing key itself. Signing B in cannot give B a view
  on A's computer.
- A [visitor link](hub-and-spokes.md#visitor-links) gives a live, redacted
  thread view. The [owner](../../apps/server/src/hub/spokeVisitorService.ts)
  binds it to the first browser key and checks each fetch. This identifies
  a browser, which could be C's if C opens the link first.
- A [thread snapshot](canvas-public-links.md#thread-snapshots) starts as a
  private Canvas draft. A separate publication sends a readable copy to
  the self-hosted share service. As long as that service stays online, it
  can serve the copy while A's computer is off. An approved update can
  replace the copy under the same URL.
  A signed-in computer has five minutes to use a [pass from Connect](../../apps/connect/src/api.ts)
  to [create one particular link](../../apps/share/src/api.ts). Viewing needs
  no pass. The [link itself](canvas-public-links.md#link-terms) defaults to
  30 days.

### Reproduce the comparison

With repository dependencies installed, run
`bun --no-install docs/design/fixtures/connect-sharing.ts` from the root.
The [offline fixture](fixtures/connect-sharing.ts) first runs the existing
[snapshot builder](../../apps/server/src/threadShareSnapshot.ts). Given three
messages and a Code change, the draft kept the title “Staff only”, the earlier
“Budget 40.”, both gate messages and a Changes block with `+staff only`.
Publishing that draft unchanged would include context A meant to leave out.

Everything below is a proposal. The remaining assertions compare simulated
views and edits in memory. They exercise no real sign-in, transport, clock,
provider, billing or storage. They cannot prove isolation or stream teardown
in a running service.

### What leaves A and what B sees

A previews each item locally. In this example the preview flags “Pine” in
“Which gate for Pine?” and A replaces it with “[group]”. Cancelling sends
nothing. **Share** uses the reviewed content. The private title, budget,
Code change, tool result “12 staff” and attachment `roster.csv` stay with A.
Adding any surrounding conversation, files or tool records would require
explicit selection and a new preview.

In **Shared by me**, A sees each item, its audience and expiry beside
**Revoke**. Named access defaults to seven days. The separate guest option
defaults to 24 hours and warns that anyone can forward the link. A can
change expiry before sending. B signs in to see named items in **Shared
with me**. Each row below is a separate choice. A sends all four at hour
zero for comparison.

| A's choice                     | B opens it                                                                       | C opens the forwarded link                   |
| ------------------------------ | -------------------------------------------------------------------------------- | -------------------------------------------- |
| Frozen snapshot for B          | “Which gate for [group]?” and “Use the east gate.”                               | No content                                   |
| Follow live for B              | The same two messages, with future messages enabled                              | No content                                   |
| Gate card for B, revision 7    | “Use the east gate.” and “Bring a badge.” Only that revision, without the thread | No content                                   |
| Anyone with the link, 24 hours | The frozen pair in a browser without installation or sign-in                     | The same pair. A cannot identify the readers |

A must enable live separately and acknowledge that future messages can
reveal new information without another preview. Keep omissions and redaction
in force. No live guest link. A signed-out reader gets no named content.
Viewing permits no replies, approvals, turns, edits or Project access.

Try “Is the gate accessible?” as B. With read-only access there is nowhere
to post it. With separate, opt-in feedback it would appear only in a
discussion attached to the share. Neither path appends a thread message
or starts a turn. Defer discussion until identity, moderation, retention
and revocation have been reviewed.

| Event                                                                           | What changes for recipients                                                                                                                                     |
| ------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Hour 1, A adds “Use the west gate instead.” and changes Gate card to revision 8 | Only B's live view gains the third message. Both frozen copies still say east. The artifact link still shows revision 7.                                        |
| Hour 2, A revokes one link at a time in independent trials                      | That link ends for every holder. Revoking live closes the open stream and blocks the next read. Each of the other three keeps its hour 1 content.               |
| No revocation, hours 23 and 24                                                  | Both guest browsers can still read at hour 23. At 24 the link expires for both. B's three named views remain.                                                   |
| Hours 167 and 168                                                               | B still sees the three named views at 167. At 168 all expire, including the open live stream.                                                                   |
| A disconnects while all four are valid                                          | All four lose fresh reads, including the frozen ones. Live stops. On return, recheck each grant before sending anything. No expired or revoked view comes back. |

Check access on every fetch and before sending an update. Stop delivery at
expiry or revocation, including queued updates. Label a retained view as
stale. Even a read-only viewer can save text or take a screenshot. Ending
access cannot recall those copies.

### One contribution from B's own instance

Start again at revision 7. A invites B by name to contribute to **Gate card**
(`A/gate`) for seven days. B needs this separate invitation even with all
four views open. Revision numbers stand for exact versions of this document
on A. A's history is authoritative. B receives only the invited version and
the outcome of B's own submissions.

| Step                                  | A's instance                                                                                                                            | B's instance and model use                                                                                                                                           |
| ------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Invite and edit                       | A sees an invitation against 7. The document is unchanged.                                                                              | B opens 7 in Shared with me and tries “Carry a badge.” offline. That draft stays private. No model use.                                                              |
| Request assistance after reconnecting | A permits B to send only the badge sentence of 7 to Blue. A sees no private prompt or draft.                                            | B previews “Bring a badge.” plus “Use a verb for presenting it.”, provider Blue and payer B. B confirms one simulated call on B's plan. Blue returns “Show a badge.” |
| Submit                                | A sees B's attributed diff against 7, changing “Bring a badge.” to “Show a badge.” with Blue assistance. The gate line stays untouched. | B sees a pending suggestion. Only the diff, document ID and base, author and assistance credit cross back. No further call.                                          |
| Review with 7 current                 | A accepts explicitly, creating 8 with the east gate and “Show a badge.” History credits B and records A's acceptance.                   | B sees acceptance. Rejecting or requesting changes instead leaves 7 current and returns that decision. No model use.                                                 |

Blue and Green are fictional providers. Keep permission tied to the reviewed
provider, revision and selection. Switching to Green, using revision 8 or
including the gate line requires a new owner decision and B's confirmation
before any transmission. A manual suggestion needs no provider and carries
manual credit. Neither instance shares credentials,
private prompts, tools or Project authority with the other. If A independently
asks a model to review, A would need to preview that input and pay on A's
own plan. No such call occurs here.

Repeat submission and acceptance independently with these changes.

- **Concurrent edit.** A changes east to west in 8. If B learns this in
  the check before sending, B keeps the draft privately. If A changes it
  after submission, A has the diff but cannot accept it against 8. Check
  the base and current rights together with the write. Preserve both versions
  even though the lines differ. Show the conflict without disclosing 8 to B.
  A explicitly shares 8 with B. B resubmits the same badge change against
  8 without another call. A reviews and accepts it as 9, now west with
  “Show a badge.” Restoring 8 creates 10, west with
  “Bring a badge.” Revision 9 and its credits survive.
- **Lost access.** An expired invitation opens nothing. Check B's current
  authority both when submitting and when applying. Expiry or revocation
  at either point blocks the change. If B withdraws a pending suggestion,
  A cannot apply it from an old review screen. No new revision appears.
  A may already have read the diff. Withdrawal cannot undo that disclosure.
- **Offline.** With either side disconnected, keep edits on B. No silent
  upload or model call on reconnect. B can retry after a fresh check.
  A revocation while B was away leaves B's local copy and blocks submission.

### What the comparison leaves open

Prefer a reachable direct path. For isolated networks, evaluate an explicitly
chosen, end-to-end encrypted outbound relay with independently verified
endpoint keys. It would see routing identifiers, network addresses, timing
and byte counts. Verify that only endpoints hold content keys and assess
who supplies the code in a guest's browser. Neither route provides fresh reads while
A's computer is offline. Do not silently switch routes or fall back to a
stored public link. Defer hosted copies, simultaneous editing, collections,
inline comments, private continuation and remix.

The [release boundary](../architecture.md#current-release-boundary) stays
in place. Before an implementation decision, establish recipient identity
and recovery, test cancellation and races on independent instances, and
review who handles content and metadata, including B's chosen provider.
Operator costs, retention, deletion and backups, privacy review and any
required agreements remain open. These examples authorize no service or
change to [the distribution model](../legal/README.md).

## Hosted Connect feasibility

**Revise before implementation.** An optional outbound relay could connect
isolated networks without either person running a public server. A directory
alone cannot. Running today's service would expose names and synced profiles
to Ogard Labs and still give a collaborator no way to open a shared view.
Keep direct pairing free and account-free. Self-hosters pay for their server,
domain and mail.

### Two computers and a lost phone

This synthetic walkthrough draws on self-hosted [restart and stream tests](../../apps/server/src/connect/connectHost.smoke.test.ts)
and [relay visibility and revocation tests](../../apps/server/src/connect/connectReach.smoke.test.ts).
The two-host scenario still needs verification on real networks.

1. **Direct.** Pair a phone and a laptop with Home and Office on the private
   network. Compare identities and [approve each pair](remote-client-authority.md#remote-client-authority-and-pairing)
   once. Four pairings need no hub. Restart Home and interrupt the phone's
   network. Both clients reconnect without prompting after the host identity,
   device key and current grant check out. Reduce the phone to Read only on
   Home. Its open requests end and a write fails. The other three grants hold.
2. **Repeat with Connect.** Sign-in alone opens neither host. List both and
   [enable the relay](#reaching-a-computer-when-away) for the phone and Home
   at both ends. Interrupt the network again. Away from the LAN only that
   pair can reconnect through Connect. Show the route. Use it only if
   direct routes fail before sending anything. Never retry a refused
   identity or a possibly delivered write.
3. **Interrupt service.** A mail outage blocks new email codes while
   signed-in devices keep working. Stop Connect. Discovery, profile sync and
   relay traffic stop. All four LAN links work. Restart Connect and recheck
   authority. Switch Office off. Home still works. Office offers no fresh
   reads or turns. Mark cached data stale. Moving work requires an explicit
   transfer.
4. **Lose the phone.** Sign it out of Connect to cut the relay. Revoke it
   on Home to end direct sessions and streams. Revoke it separately on
   Office when it returns. Until then an unexpired pairing there remains
   valid. The laptop still works.
   In separate trials, expire a pairing or present an unexpected host key.
   Both block return. Verify identities and pair again locally.

For hosted discovery, encrypt names and capabilities for enrolled endpoints.
Show availability and last contact alongside them. A trusted endpoint can
admit a replacement to the directory. Rotate affected keys on loss. Without
any trusted key, account recovery gives only opaque records. Rebuild the
descriptions and pair locally at each host. The service cannot recover old
content or workspace rights.

### Who would receive what

Compare [current traffic](host-protocol.md#local-first-traffic-inventory)
and [retention](#what-the-service-keeps) with the proposed EEA-only service,
including support and backups. All limits need supplier evidence.

| Purpose and recipient                                | Exposure and lifetime to review                                                                                                                                                                                      |
| ---------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Connect sign-in                                      | Keep email until account deletion and provider issuer and subject until unlink or deletion. Discard provider tokens.                                                                                                 |
| Mail and identity providers                          | Mail sees recipient, service, time and a ten-minute code or sign-in notice with platform. The identity provider sees the sign-in and requested scopes. Verify both suppliers' retention separately.                  |
| Directory                                            | Keep public keys, opaque IDs, fingerprints, last use and encrypted descriptions until sign-out, 90 days of inactivity or deletion. Presence lasts for the connection. Omit readable [profile sync](#profile).        |
| Relay                                                | Connect sees the endpoint pair, IPs, connection IDs, timing and byte counts. Hold pairing fingerprints in memory during contact. Only verified endpoints hold content keys. Retain no relay bodies or offline queue. |
| [Views and contributions](#sharing-across-instances) | A checks grants and ends streams at expiry or revocation. B receives the previewed selection. A keeps accepted diffs and credits. B's drafts and copies can survive.                                                 |
| B's model provider                                   | Only after approval, B sends the permitted text and B's prompt on B's plan. Review the provider's retention and region separately. Switching providers requires fresh approval.                                      |
| Operations                                           | No analytics or access logs. Keep minimal security events for at most seven days. Expire encrypted metadata backups within 30 days. Exclude content, logs and private keys.                                          |

Named sharing needs a way to verify contributor B and route invitations
without adding B to owner A's devices. Who sees that relationship and
when is it erased?
A guest trusts the [browser code publisher](remote-client-authority.md#publisher-trust-and-privacy-review),
which can see IP and request time and supply code able to read the view.
Keep link secrets and selections out of logs and third-party previews.

With a stored encrypted snapshot and a valid key, B could read while A is
offline. Storage exposes size, audience and expiry. Defer it until demand
justifies key recovery and deletion costs. Revocation cannot recall decrypted
copies. Today's [public copy](canvas-public-links.md#privacy-and-limits) is
readable by the share service and survives Connect account deletion.

### Monthly cost example

Assume 1,000 distinct active installations. All loads and euro rates are
invented. Count outgoing decimal GB once across both directions. Assume free
ingress and zero Connect cost for direct use without discovery.

| Item                                             | Calculation                                                        | Monthly cost |
| ------------------------------------------------ | ------------------------------------------------------------------ | -----------: |
| Directory, idle connections and metadata backups | €60 fixed + 1,000 × 2 emails × €0.005                              |          €70 |
| Support                                          | 20 cases × 0.25 hours × €40/hour                                   |         €200 |
| Optional relay                                   | 200 devices × 5 GB × €0.05/GB                                      |          €50 |
| Deferred snapshot example                        | 100 GB × €0.02/GB-month for one month + 100 GB of reads × €0.05/GB |           €7 |

Discovery with support costs €0.27 per active device. Adding relay brings it
to €0.32 (€320 total, excluding snapshots). Doubling support adds €200.
Doubling relay traffic adds €50.
Test free personal discovery against actual support load, abuse, peak
connections and supplier rates before pricing sharing or bandwidth. Budget
separately for on-call cover, business controls and regional operation.
No automatic paid fallback or cross-billing of model calls.

### Evidence needed for a hosted decision

- **Engineering and operations.** Can a person export and erase their records?
  Back up on day one, unlink a provider and delete an account on day two,
  then restore in isolation. Today's [store](../../apps/connect/src/store.ts)
  drops entries and codes but brings back the old address list, accounts,
  provider links and profiles. Prove that later deletions and revocations
  take effect before serving anyone. Test key loss, outages and cancellation
  during live reads and conflicting edits on independent hosts.
- **Product and privacy counsel.** Under the GDPR, who acts as controller,
  joint controller or processor for each purpose? Apply the [EDPB role guidance](https://www.edpb.europa.eu/sme/learn-the-basics/data-controller-or-data-processor_en).
  Document lawful bases, notices, regions, transfers, subprocessors and
  deletion evidence, including a contributor's different provider.
  When does a data processing agreement (DPA) apply? How can customers obtain,
  sign and retrieve it? The [distribution terms](../legal/README.md) supply none.
- **Maintainers.** Name accountable owners and incident contacts, exercise
  escalation and notification, and review evidence and cost attribution with
  privacy counsel. Without that review and a separate decision changing the
  [release boundary](../architecture.md#current-release-boundary), keep
  hosted implementation blocked. Deployment needs separate authorization.

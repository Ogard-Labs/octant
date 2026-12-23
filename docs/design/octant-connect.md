# Octant Connect

This topic specification owns Octant Connect: a service a person runs on their
own server so that each of their devices signs in once, is accepted once, and
then has all their computers, at home and away. It owns the service's sign-in,
accepting, the list of computers and devices, the relay, profile and thread settings sync, and how
the [Canvas share service](canvas-public-links.md) is deployed beside it.
[Remote client authority](remote-client-authority.md) owns pairing with a code
and what a paired device may do; Connect changes neither.

Ogard Labs runs no Connect service, and Octant has no default address for one.
Everything in Octant works without it. See [Hosted Connect feasibility](#hosted-connect-feasibility)
for the proposed alternative.

## What signing in gives

The person signs in once on each computer and phone, and accepts it once on a
computer they already use. From then on it has all their computers, the ones
added later too, and it connects to each by whichever way works. There is
nothing to pair one by one, no route to choose, and no need to be on the same
network.

- **Signing in on a computer is enough for it to be found and reached.** It is
  listed under its name, remote access is turned on when it was off, and Connect
  may carry the person's own devices to it. Each of these can be turned off
  again.
- **A sign-in alone opens no computer.** Until it is [accepted](#accept-once), a
  signed-in device sees names and whether each computer is online.
- **Connect decides nothing on a computer.** It cannot accept, pair, approve,
  raise access or revoke. The person's computers sign who is accepted, and each
  one checks that for itself, as it checks the device's key, session and access
  on a direct connection.
- **Pairing with a code stays complete without it.** No account is needed to
  pair or to use a paired computer. Signing out, or a Connect server that is
  down, leaves direct connections working.

_Hard line protected:_ authority is checked on the host before any side effect.
Someone who takes over a mailbox or a Google account must not get a terminal on
the person's computer. The one question on a computer already in use is what
keeps them out, so it stays however short the rest becomes.

_Rationale (maintainer decision, 2026-12-22):_ signing in, listing the computer,
turning on reach, ticking devices, pairing each device with each computer on the
same network and choosing a route on each device were six steps that all asked
whether something was the person's own. One accept answers it for all of them.

## The service

`apps/connect` is one deployment with one address. A Compose file starts three
processes: Connect (sign-in, the list, profiles, thread settings, the relay), the share service,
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
  computers, devices, profile and shared thread settings. Nothing is shared between accounts.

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

## Accept once

A new phone or computer that signs in shows a six-digit code. Every computer
already in asks, in whatever window is open there, **Accept iPhone?** with the
same code. One **Accept**, on any one of them, lets the new one in on all.

- **The first computer to sign in starts the list.** Nobody is asked, since
  nobody else is there. A phone that signs in first says to sign in on a
  computer, and looks for one every fifteen seconds while it is open.
- **Who can accept.** A computer that is in: in its window, or with
  `octant connect accept` on one without a window. A phone, a paired browser and
  an agent cannot.
- **A new computer asks back.** Once accepted, it shows the code again and asks
  its own person whether the other computer showed the same one. Until they say
  so it lets nobody in. A phone asks that only when the list it was on was
  started over, and keeps the computers it has until the person answers. The
  first time it does not ask, since nobody connects to a phone.
- **A list has room for 150 accepted in all**, those taken off since included.
  Taking someone off always fits. When it is full, the computer says to sign out
  everywhere and sign in again, which begins a new one.
- **Not mine** ends the request and that sign-in, and tells the person to check
  who can open their mail. Putting the question away leaves it in Settings.
- **After that nobody is asked.** An accepted app has each computer add it by
  itself, within a minute of both being online. A computer that signs in later is
  accepted once like any other, and then every app gets it.
- **Which computers an app shows** is that app's own choice: a switch beside each
  computer, on from the start. Turning one off forgets that app's key for it and
  changes no other app.

**How it holds.** The computers keep one signed list between them of who is in.

- Each entry adds or removes one key and names the entry before it. It is signed
  with the host identity key of a computer that was in at that point. A computer
  is in by its host identity key, a phone by its Connect key. The one thing a
  phone signs is that it is out itself.
- **Which sign-in is which computer is shown, not said.** Before anything else a
  computer signs, with its host identity key, that this sign-in is its own.
  Anyone signed in to the account can write another computer's name and host id
  on their entry. It is then shown as signed in and not accepted, asks and
  declines for nobody, and signing it out leaves the computer it named alone.
- Connect stores the list and passes it on. Every computer and phone checks all
  of it again, keeps what it has seen, and takes only a longer list that begins
  with that. So Connect can add nobody and cannot change or shorten the list
  unnoticed. A service restored from a backup is given its missing end back by
  the computers, and a phone uses nothing from it meanwhile.
- **A list is one account's alone.** Connect takes no copy of it from another
  account. A computer that was removed still has the old list and a key that
  signs, and could otherwise go on from it where a computer that was away reads.
- **A service without lists**, one put back to an earlier version included, still
  carries the connections of paired devices. The computer and the phone say that
  it is older.
- **The code covers the new key and the list.** The new device first sends a
  digest of its random half, a computer answers with its own half, signed, and
  only then does the new device show the half it had hidden. Both show six digits
  made from both halves, the new key and the list. A service in the middle that
  swaps a key has one guess in a million and cannot try first. A computer answers
  at most ten requests in ten minutes, and a request lasts thirty minutes.
- **Adding a computer to an app.** The app makes a key for that one computer and
  sends it through Connect, signed with the key it was accepted by. The computer
  checks it against its own copy of the list and adds the device as if it had
  been paired with a code: the same first access, the same place under Paired
  devices, the same rename, limits and revoke. Its answer (addresses, certificate
  pin) is signed with its host identity key and sealed to that request, so
  Connect reads neither. A desktop window asks through its own computer, which
  vouches for it.
- A device already paired with a code keeps that pairing, and the computer notes
  whose it is.
- A computer whose listener serves a certificate the person pasted is not added
  this way. Its pin changes outside Octant's sight, so it is paired with a code.
- **Taken off on one computer stays off there.** Revoking such a device under
  Paired devices keeps that computer from adding it again until the person
  chooses **Let back in** in Settings › Octant Connect there.

_Rationale, six digits after a hidden half:_ codes sent in the open could be
matched by a service that tries keys until one fits. Hiding the first half until
the second is fixed leaves one guess, so the code can stay short enough to
compare at a glance.

_Rationale, the question only on a computer:_ a computer is where the person
already works and where the authority is. Letting a phone accept others would make
one stolen, unlocked phone enough to add the next device.

## Computers and devices

A **computer** runs Octant and holds threads. A **device** is an app that
connects to one. A desktop app with a local host is both, and signing in there
makes it both at once.

- For a computer the list holds its name, platform, Connect key, host id, the
  fingerprint of its host identity key, whether it is online, when it was last
  in contact and whether it can be reached through Connect. It holds no address,
  certificate pin, Project, thread or provider.
- For a device it holds its name, platform, Connect key and when it was last
  used.
- An entry's name proves nothing. Which computers are the person's own comes from
  the [signed list](#accept-once); Connect only adds the name and whether it is
  online. An app keeps the name the person gave a computer there.
- Signing a computer in, accepting others and changing whether it is reached
  through Connect are done in a window on that computer or with `octant connect`
  there, like the listener's own controls. A paired device, a browser and an
  agent cannot do them or read the list through the computer.
- A computer signed in with `octant connect` is a computer only: the service
  shows it no list and it opens no connection to another. It can accept others,
  and they can use it.
- Accepting gives a computer's window the person's other computers. It gives the
  computer itself, its agents and its routines nothing on them; links between
  computers stay [direct](hub-and-spokes.md#direct-computer-links).
- A signed-in computer keeps one outgoing WebSocket to Connect, which is how the
  list knows that it is online. It keeps it while reach is off too.

_Rationale, readable names:_ a new device shows the list before it is accepted.
Encrypting the names would need a trusted device present first, and key recovery
when the last one is lost. The person runs the server, so they choose who can
read it. The person can give a computer another name for Connect.

## Reaching a computer when away

Connect can carry a paired device's connection to a computer that neither has a
public address nor accepts connections from the internet. The computer dials
out.

- **On with the sign-in, and nothing to choose on a device.** Signing in turns on
  **Reach this computer through Connect**, and remote access when it was off: on
  the address it had, or on one of the computer's own private addresses with a
  certificate it makes itself. Every device paired with the computer that is
  signed in to the same account may come through. The person can turn the switch
  off on the computer. Devices that have the computer then reach it directly
  only, and one accepted meanwhile gets it when the switch is on again.
- **Direct first, by itself.** A device uses its direct routes while they answer
  and Connect while they do not, and [moves between them by
  itself](hub-and-spokes.md#your-own-devices-through-the-hub). No request waits
  for an address that has gone silent. A refused key, or a failure after a
  request may have left, is never retried through Connect. The window and
  phone say **Through a relay** while it is in use.
- **A computer away from its own address stays reachable.** A laptop that starts
  on another network has no address to listen on. Remote access stays on and
  waits for it, so the laptop is reached through Connect meanwhile, and listens
  directly again as soon as the address is back.
- **How it runs.** While the switch is on, the computer gives Connect, over its
  one outgoing WebSocket, the pairing-key fingerprints of its paired devices,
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
- **What ends it.** Turning the switch off, revoking or signing out the device,
  pausing remote access, signing either end out or removing the address from the
  service's list closes open connections within a second.
  A device that changes its own pairing key still gets the answer that says so.
  The old key opens nothing from that moment, and the connection closes behind
  the answer.
- A paired browser never uses it, because it cannot check the pin. Connect's own
  web page signs in, lists devices and signs them out. It opens no computer.
- Visitor links, webhooks and phone notifications do not pass through Connect.
- A computer may also have its own [public
  entrance](hub-and-spokes.md#public-entrance). A device that learned its address
  tries it after Connect. The Connect address comes from the device's own
  sign-in, never from the computer.

_Rationale, dialling out:_ a relay on the person's own computer needs a public
entrance on each computer. One small server the person runs serves all of them
and leaves every computer closed to the internet.

_Rationale, no route setting:_ which way works changes as the person moves, and
none of them is safer than another, since the same pinned TLS runs inside each.
A choice of private network, entrance or Connect on each device could only be
wrong.

## Pairing with a code

A device can still pair over the private network with a computer's own code and
approval, as [Remote client authority](remote-client-authority.md) describes. It
needs no account, and it is the way for a paired browser, for a computer with a
certificate of its own and for a person without a Connect server. Connect refuses
that exchange.

What came in by a code and what came in by accepting are told apart. Signing out
of Connect takes away only the second.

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

## Thread settings

**Sync thread settings** starts off on each accepted computer, even when
the person syncs their profile. Before turning it on they can choose any
combination of the four groups below. Only the first two start checked.
The selection belongs to this computer. Pairing and accepting a computer
never enable sync.

| Group                   | Shared choices                                                                                                                                                                                                               |
| ----------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **Settle rules**        | Automatic Settle, each trigger, the hold for an open pull request and the inactivity interval. Keep the triggers when the switch is off. An older computer with no inactivity rule keeps it off.                             |
| **Archive timing**      | How long to wait before archiving settled threads, including Never.                                                                                                                                                          |
| **Stalled-turn limits** | The ordinary and Full access limits, tool-call pause limit and background session idle limit.                                                                                                                                |
| **Compaction defaults** | Global [compaction](automatic-compaction.md) choices for Octant and runtime windows, idle time, account limits, background summaries and Claude Code quiet and scheduled runs. Automatic summaries can use paid model calls. |

An older computer may have stored preferences for a Done mark or a finished
report. Keep those values in the signed copy for compatibility. A difference
in those two hidden preferences alone never prompts someone to pick a side.

Each host asks for, sends and journals only selected groups. Provider accounts,
overrides, paths, permissions, sign-ins, secrets, appearance and other settings
stay local. The service operator can read shared settings. Only a signed-in
computer with a proven identity on the accepted list can read, replace or
delete the copy. Each group carries its writer's signature over the list
identity, revision, group and normalized choices. The receiver checks all
returned groups against its selection and its own list before applying any.
An unrecognized or removed signer pauses sync. Check the accepted computers
before deleting that copy and turning sync back on.

A computer checks when sync starts, after a selected edit commits, at startup
and about once a minute. It retains the selection and the last agreed values
and revision per group across restarts. The first computer to share a group
sends its choices. When copies differ at first, both sides have changed or
a restore brings back different values at an earlier or equal revision, the
person picks a side for the displayed conflicts together. The host checks
both copies again before acting. Other groups keep syncing independently.

A write names the latest revision for the whole copy and replaces only the
groups it includes. Other groups keep their revision and signature. A stale
write causes another read. An outage leaves local edits available for the
next check. A service without the route leaves sync paused until updated.

Unchecking a group stops sync for it here and keeps both copies. Checking it
again compares the copies afresh. Turning the switch off or unchecking the
last group stops all thread settings sync here, even offline. **Delete
settings copy…** removes all shared groups for this account only if the
revision is still current. A new copy keeps the revision of the last deletion.
Each participating computer records the revision it saw before its first write
and stops syncing when it learns of a deletion, even if the reply was lost or
someone has shared a new group since. It keeps its local settings. Signing
out locally, changing accounts or starting a new list of accepted computers
clears the sync choice.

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

- **Signing out a computer or device from a computer** takes it off the signed
  list first, and then ends its sign-in. Every computer then revokes what
  accepting gave it, a pairing with a code that it had noted as that device's
  included, and closes its connections. If the list cannot be written, nothing is
  signed out and the person is told, since a device that is signed out and still
  accepted would go on reaching every computer directly.
- **A computer that was signed out this way** ends its own sign-in when it hears
  of it, revokes what accepting gave there, and asks nobody to let it back in.
  One that was away finds only that its sign-in ended. It then asks Connect, with
  its host identity key, how the list stood when it was taken off, and does the
  same. It asks again every ten minutes while the person leaves it signed out.
  It takes only a list that goes on from its own, so a service that answers
  something else, or nothing, removes nobody.
- **A sign-in that only ended**, because it was unused for long, the address left
  the service's list or somebody ended it at the service, takes nobody off by
  itself. Signing in again picks up where it was.
- **Still accepted with no sign-in.** Such a one, and one signed out from a phone
  or from Connect's own web page, stays on the signed list, since neither of
  those can sign for another. A computer's **Computers and devices** shows it as
  signed out but still accepted, by the name that computer knows it by, with
  **Take off…**. The phone and the page say to finish on a computer.
- **Signing out here** takes the computers that came through Connect off this
  app, and takes the app off the signed list, a phone too. What was paired with a
  code stays, on both sides. Signing in again means being accepted again. When
  the list could not be written, or the sign-in had ended before, the keys are
  deleted all the same, so what is left of a phone on a computer opens nothing,
  and the person is told to take it off on another computer.
- **Signing out everywhere** takes everyone off the signed list in one step, this
  computer last, and ends every sign-in. The next computer to sign in begins a
  new list.
- **A lost device** is signed out on any computer. That stops it everywhere,
  directly too.
- **Losing every computer.** A phone cannot accept, so the next computer to sign
  in has nobody to ask. It offers **Start over…**, which begins a new list with
  itself alone. Every other computer and device then has to be accepted again and
  loses what the old list gave it. Someone in the person's mail can start over
  too: they get a list with their own computer on it, and none of the person's
  computers or phones follows it unasked. The person's computers then show that
  they wait to be accepted, and let nobody new in until the person starts over on
  one of their own.
- **When the last computer signs out**, nobody is left on the list to ask. The
  next computer to sign in therefore starts a new one without a question. It gets
  nothing on the others, which signed out and revoked what accepting gave.
- **Removing an account** is done on the server, so a taken-over mailbox cannot
  do it. It deletes the account's keys, list, provider links, profile and
  shared thread settings. A person can sign out every device and delete either
  shared copy themselves. Pairings made with a code stay in place. Published links stay until they expire or their
  computer revokes them, and the command says so.
- **Restoring a backup** goes through the service's own restore command, which
  removes every Connect key, so everyone signs in again and a device removed
  since the backup does not come back. The signed list is restored with it, and
  the computers add the end it lacks. A copy of the whole disk put back by hand
  cannot be told apart, and the setup guide says to sign everyone out after one.
  Either way a computer still refuses a device it has revoked.

## What the service keeps

| Kept                                                               | Until                                   |
| ------------------------------------------------------------------ | --------------------------------------- |
| The account's email address and linked provider's issuer and `sub` | The link or the account is removed      |
| Each computer's and device's entry, as above                       | It is signed out or the account removed |
| The signed list of who is in: public keys, roles, host ids, times  | The account removed or started over     |
| Which computer an entry was shown to be, by its identity key       | That entry's end                        |
| A request to be accepted, in memory                                | Answered, or thirty minutes             |
| The pairing-key fingerprints of each computer's devices, in memory | That computer's contact ends            |
| The profile and the separate signed thread settings copy           | Each is deleted or the account removed  |
| A code sent by mail, as a keyed digest in memory                   | Used, ended or ten minutes              |
| A code printed on the server, as a digest                          | Used, replaced or ten minutes           |
| Published links, in the share service                              | Expiry or revocation                    |

It keeps no relayed content and writes no access log, network address or user
agent. Rate limits are counted in memory. The proxy in the Compose file logs no
requests. A person who runs Connect for others decides what those people are
told and answers for their data.

## Threats

| Who                                            | Can                                                                                                                                                                                                                                                                                                                                                                                                                                                  | Cannot                                                                                                                                                                                                              |
| ---------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Someone in the person's mail or Google account | Sign in; read computer names, platforms and online status, and the profile; change the profile; sign devices out of Connect; start the signed list over; ask to be accepted, with a code the person's own device does not show                                                                                                                                                                                                                       | Open a computer, start a connection to one, get onto the list the person's computers hold, or remove the account                                                                                                    |
| Someone who controls the Connect server        | All of that for every account; see who connects when and from where; refuse or cut connections; hold back the newest entries of a list, a computer's own removal included, show a computer another list so that it lets nobody new in until the person starts over, or leave a computer out of what an app is shown; read published links and profiles; offer a false share address; show a phone that was never accepted before a list of their own | Reach a computer's listener without a paired device's key, read or change a relayed connection, add or remove anyone on a list a computer or phone holds, or read what a computer tells a device it adds            |
| Anyone on the internet                         | Use up an address's codes for a day, which the server's own code gets around; from hundreds of networks at once, end provider sign-ins that are under way                                                                                                                                                                                                                                                                                            | Learn which addresses are listed, end a code someone is waiting for, or reach a computer                                                                                                                            |
| Someone with a stolen, unlocked phone          | What it could do on each of the person's computers, also from outside the network, and get onto a computer added later                                                                                                                                                                                                                                                                                                                               | Accept anyone else, or outlast being signed out on one of the computers. With the person's mail too it can start the list over, and a computer whose sign-in had ended then hears of it only when it signs in again |
| Someone at a stolen, unlocked computer         | What that computer's window could do on the others, and accept further devices                                                                                                                                                                                                                                                                                                                                                                       | Outlast being signed out on another computer                                                                                                                                                                        |
| Another account on the same service            | Use bandwidth                                                                                                                                                                                                                                                                                                                                                                                                                                        | See or reach anything of the person's                                                                                                                                                                               |

The service can read shared thread settings, withhold edits or remove the
copy. It cannot sign a new choice as one of the person's accepted computers.
Someone who starts a new list can read or delete the account's copy, but
computers on the original list reject settings signed for another list.

A phone that signs in for the first time takes the list it is accepted into on
Connect's word that the person's computer did it. A false service could then show
it computers that are not theirs, and read what the person sends to those. It
gets nothing from the person's own. What gives it away is that the phone lists
computers the person does not have, and that none of their own ever asked.

## Where it appears

- **First run** offers **Octant Connect** on its last step, under **Your other
  devices**, in a window on that computer. It stands in view rather than among
  the folds of Optional setup, because on a second computer it is what brings the
  others there. It is not a counted step, and leaving it is the way to skip it.
  **Set up** opens it: it asks for the address, then for a sign-in, then shows the
  code this computer is accepted by. Reach is on and the profile is offered.
  Nothing is contacted before the person continues from the address.
- **Any desktop window** asks whether to accept a new device, on whatever page is
  open, and adds the person's computers to its list by itself.
- **Settings › Octant Connect** holds the same question and choices, the computers
  and devices, linking a provider, the profile and thread settings copies, a guide to setting a service
  up and Sign out ([Settings](settings.md#octant-connect)). A paired browser says
  that a computer is signed in on that computer.
- **The phone** offers it on its first screen beside pairing with a code, first
  under Add computer, and in Settings. It asks one thing on each page, shows the
  code it is accepted by, and ends on the person's computers and an offer to turn
  notifications on for them. From then on it lists the computers, each with a way
  to take it off the phone. The phone's key and a
  sign-in that waits for its code are in protected storage, because the app locks
  while the person reads their mail; it opens again where the code is typed, or
  shown while no computer is there yet. Accepting others, linking a provider,
  profile and thread settings sync and signing out everywhere are on a computer.
- **A computer without a window** uses `octant connect`: `sign-in <address>` with
  `--email <address>` or `--provider`, `accept [<code>]`, `decline <code>`,
  `start-over`, `status`, `reach on|off` and `sign-out`. The code from the mail is
  typed there. `sign-in` then shows this computer's own code and waits until
  another computer accepts it. `accept` asks for the code the new device shows and
  prints none, so a person cannot accept without having looked.
  `octant connect thread-settings on` selects Settle rules and archive timing.
  With `on --groups` supply the full comma-separated selection from `settle`,
  `archive`, `limits` and `compaction`. Use `off` to stop. When
  `octant connect status` shows conflicts, `octant connect thread-settings use-here`
  or `octant connect thread-settings use-connect` selects a side for those groups.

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
- With a sign-in that was not accepted, no byte reaches a real computer's
  listener.
- One accept on one computer lets a phone onto every computer, and signing it out
  on one takes it off all, open connections included.
- A list with an entry no computer in it signed, with one left out or in another
  order, is refused. A shorter one is put back, and another one is not followed
  without the person's word, on a computer or a phone.
- A service that swaps the key of a new device shows two different codes, and
  gets no second try at one.
- A sign-in that names another computer's identity is not taken for it, and
  signing it out does not take that computer off.
- A phone that signs itself out comes off every computer. A computer that was
  away while it was signed out takes off what accepting gave when it is back.
  A list that is older or another one, or no answer, takes nothing off.
- Signing out everywhere leaves nobody on the list and nothing that accepting
  gave on any computer. While Connect is away it changes nothing.
- Someone whose sign-in is gone and who is still accepted is shown, and can be
  taken off.
- A device taken off on one computer is not added there again by itself.
- Signing out takes off what accepting gave, and leaves what was paired with a
  code.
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
alone cannot. Running today's service would expose names, synced profiles and thread settings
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
2. **Repeat with Connect.** Sign-in alone opens neither host. Sign in Home, then
   [accept](#accept-once) Office, the phone and the laptop on it. Turn
   [reach](#reaching-a-computer-when-away) off on Office. Interrupt the network
   again. Away from the LAN only Home can be reached, through Connect. Show the
   route. Use it only if
   direct routes fail before sending anything. Never retry a refused
   identity or a possibly delivered write.
3. **Interrupt service.** A mail outage blocks new email codes while
   signed-in devices keep working. Stop Connect. Discovery, profile and thread settings sync and
   relay traffic stop. All four LAN links work. Restart Connect and recheck
   authority. Switch Office off. Home still works. Office offers no fresh
   reads or turns. Mark cached data stale. Moving work requires an explicit
   transfer.
4. **Lose the phone.** Sign it out on Home, which cuts the relay and ends its
   direct sessions and streams there. Office does the same when it returns.
   Until then an unexpired pairing there remains valid. The laptop still works.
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
| Directory                                            | Keep public keys, opaque IDs, fingerprints, last use and encrypted descriptions until sign-out, 90 days of inactivity or deletion. Presence lasts for the connection. Omit profile and thread settings sync.         |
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
  provider links, profiles and shared thread settings. Prove that later deletions and revocations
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

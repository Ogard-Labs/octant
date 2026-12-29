# Octant Connect

This topic specification owns Octant Connect: a service a person runs on their
own server so that each of their devices signs in once, is accepted once, and
then has all their computers, at home and away. It owns the service's sign-in,
accepting, the list of computers and devices, the relay, profile and thread settings sync, the
[phone notification service](#phone-notifications), and how the [Canvas share
service](canvas-public-links.md) is deployed beside it.
[Remote client authority](remote-client-authority.md) owns pairing with a code
and what a paired device may do; Connect changes neither.

Ogard Labs runs one public Connect at `connect.octant.sh` (maintainer decision,
2026-12-27), and that is [the address Octant comes
with](#the-address-octant-comes-with).
Everything in Octant works without it, and anyone can run their own. See [Hosted Connect feasibility](#hosted-connect-feasibility)
for the proposed alternative. Connect can also keep a person's artifacts in step,
locked so that the service cannot read them. The [Connect artifact
library](connect-artifact-library.md) owns that.

## What signing in gives

The person signs in once on each computer and phone, and accepts it once by
typing its eight digits on a computer they already use. From then on it has all
their computers, the ones added later too, and it connects to each by whichever
way works. There is nothing to pair one by one, no route to choose, and no need
to be on the same network.

- **Signing in on a computer is enough for it to be found and reached.** It is
  listed under its name, remote access is turned on when it was off, and Connect
  may carry the person's own devices to it. Each of these can be turned off
  again.
- **A sign-in alone opens no computer.** Until it is [accepted](#accept-once), a
  signed-in device also sees no names and [can change next to
  nothing](#what-a-sign-in-that-waits-may-do).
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
`content.` under it, or names of their own. A second Compose file adds [phone
notifications](#phone-notifications) as a process of its own.

- The app needs only the Connect address. Connect answers which sign-in methods
  it offers and where its share service is.
- It serves HTTPS only. Plain HTTP is accepted on loopback, for trying it on one
  computer.
- It starts only when at least one email address may sign in and at least one
  sign-in method is set: mail, a provider, or codes printed on the server alone.
  The first person to arrive is never made the owner. Setup adds the first
  address. After that a command on the server or [the panel](#the-panel) adds
  and removes them, and a change applies within a second, without a restart.
  Whoever runs it may also [let people sign up](#letting-people-sign-up).
- Network addresses for its limits come from the proxy in the same deployment
  and no other forwarded header is believed. Without that rule every client
  would share one limit.
- Mail and OpenID Connect secrets are read from the environment or secret files.
  They are never stored in its database, answered or logged. Mail is sent only
  over TLS, except to a mail server on the same computer. It goes through a mail
  server the person names, or through Resend when they give an API key. Neither
  is set by default. The mail service can read the codes it carries, so whoever
  controls the sending account can sign in as any address on the list, and then
  waits to be accepted like anyone else.
- Several people may use one Connect service. Each sees only their own
  computers, devices, profile and shared thread settings. Nothing is shared between accounts.

_Rationale, one deployment and separate processes:_ the person wants one place
to set up. The share service reads what is published and answers anonymous
visitors, while the relay carries connections to private computers. Keeping them
in separate processes and on separate host names means a fault in drawing a
stranger-facing page does not sit beside the relay's keys.

_Rationale, names of their own:_ a page may ask for a passkey, and set a cookie,
for any name above its own. Shared pages that are not under the Connect name
cannot do either for it. Connect refuses both, whatever they are called, so this
is a second lock. Names under one registered domain still share that domain.

- **A computer learns where the share service is** when it signs in, and again
  each time Octant starts. Where its links go stays what the person chose.

## Signing in

Only an address on the service's list can sign in, and gets on it by whoever
runs the service, or by [signing up](#letting-people-sign-up) where they allow
it. An unlisted address gets the same answers, limits and timing as a listed
one: the answer goes out before any mail is sent, and both are counted the same
way, in memory of a fixed size.

- **Email code.** Eight digits, valid for ten minutes and one use. A code
  belongs to the request that asked for it, so it works only in that app, and
  another request neither ends nor replaces it. Five wrong tries end it. An
  address gets at most 5 codes an hour and 20 a day, and requests are also
  limited by network address. The mail holds the code, the service's address,
  the time, that nobody else should be given it, and that it is not the six
  digits a computer asks for. It repeats no text the requester supplied, and its
  only links are to the [terms and the privacy
  notice](connect-terms-and-data.md#terms) that whoever runs the service set.
- **Passkey.** Used in the system browser, on a page at the Connect address,
  with a fingerprint, a face or the screen lock. [Passkeys](#passkeys) has the
  rules.
- **Google, or any OpenID Connect provider.** The person registers their own
  client with the provider. Sign-in opens in the system browser with state,
  nonce and PKCE, held to that one browser, and returns to the Connect address.
  Connect asks for `openid email profile` only, checks issuer, audience,
  signature and expiry, and keeps no provider token.
- **How the browser's answer gets back.** After a passkey or a provider the
  browser returns to the app by itself, so there is no code to read or type. The
  app says where when it starts the sign-in: a port on 127.0.0.1 for a computer,
  the app's own link for a phone. The service sends the answer nowhere else. It
  is a one-use code of 24 random bytes that lasts a minute and works only with
  the key of the app that asked. For a phone it stands in a link on the page,
  which somebody could copy, so the page says to send it to nobody. The page also
  says to close it when the person did not just press this in Octant.
- **On the command line** a provider's page shows an eight-digit code instead,
  and the person types it in the command that asked. It works only there, as a
  mailed code does. The command line offers no passkey, since a server without a
  screen has no browser and a code printed on the server proves the same.
- **What ties a provider to an account.** The provider's issuer and `sub`, never
  the email address, which can change hands. The first link needs an address on
  the list that the provider states is verified (`email_verified` is true), so
  whoever runs the service accepts that provider's word. If the account already
  exists, the address is not enough: the person signs in another way and links
  the provider in a window on a computer that is [in](#accept-once). Removing
  the link signs out the devices that came in through it.
- **From the server.** The person with a shell on the server can print a one-use
  code for a listed address: sixteen characters, valid for ten minutes. It needs
  no mail and works when someone has used up an address's codes. It also shows
  who the person is when they [start the list over](#starting-the-list-over).
- **No password.** There is none to choose, store or leak.

_Rationale, the way back:_ a loopback port and an app link both exist, and
neither is trusted. The port proves the same computer and not the same person:
another user of that computer could hold it. The link can be claimed by another
app. What either of them catches is worth nothing, because the code works only
with the asking app's key. Someone who opens a sign-in page another person sent
them sends the answer to their own computer or phone, where the app that asked
is not. A code that is shown can be asked for, so one is shown only where no
browser can come back.

Signing in registers a **Connect key** made for this service alone, one for each
installation, and kept in its protected key storage. A phone keeps its own. A
computer's is held by its host in the [credential
broker](credentials.md#provider-keys-and-the-credential-broker), so a window
never holds it: it asks its own host. Every later request is signed with the
key, so the service holds public keys and no session token. The signature covers
a version tag, the Connect address, the method, path and body digest, the time
and a nonce; one that is older than a minute or seen before is refused. An
installation unused for 90 days signs in again. A new sign-in is on the
account's list at once. It is mailed when mail is set up, with what to do when
it was somebody else: choose **Not mine** if a computer asks, or sign it out in
Settings, and check who can read the mailbox.

Signing in again to [start the list over](#starting-the-list-over) or put it back
is for the account the computer uses, and so is signing in again after its
sign-in ended while it still holds a list. When the answer is for another one,
as with another person's passkey in the same browser, that sign-in is ended at
once and nothing changes on the computer. To change account the person signs out
there first. When the sign-in worked and what it was for did not, the computer
says so until the person tries again.

Signing in again with the same address and email keeps what was chosen on that
computer, and turns neither remote access nor reaching it through Connect on
again. Another service or account starts from nothing chosen, and the sign-in
it replaces is ended.

On iPhone the app offers the email code and a passkey. App Review requires a
privacy-preserving alternative beside a third-party sign-in, so Google there
waits for an answer on what satisfies it.

### Letting people sign up

Nobody new gets in unless whoever runs the service adds them. They can change
that, and back, at any time. It is off on a new server and after a restore.

- **Closed**, as it starts: an address that is not listed gets nothing.
- **Waiting list**: the address is written down and mailed once that it waits.
  Whoever runs the service lets it in, which mails it again, or declines it,
  which mails nothing. An address nobody answered is forgotten after 90 days,
  and at most 1,000 wait.
- **Open**: the address gets a code, and is listed when that code is typed. It is
  the ordinary code, in the app that asked, and every other rule for it holds.

Whatever it is set to, every address gets the same answer at the same time, as
[above](#signing-in). What becomes of one that is not listed is settled after
the answer has left, and only whoever reads its mail learns it. Only an email
code signs somebody up: a provider's word and a passkey need an address that is
listed.

| While it is open or has a waiting list                   | At most                                                            | Past it                                                      |
| -------------------------------------------------------- | ------------------------------------------------------------------ | ------------------------------------------------------------ |
| New people in 24 hours                                   | 50, which can be changed                                           | The address goes on the waiting list                         |
| Of those, from one mail domain and those under it        | Half                                                               | The address goes on the waiting list                         |
| Addresses listed in all                                  | 1,000, which can be changed                                        | The address goes on the waiting list                         |
| Mails with a code or about the waiting list, in 24 hours | Four for each of the day's places, and one for each address listed | An address not listed is mailed nothing and not written down |
| Of those, asked for from one network, and to one mailbox | 10, and 3                                                          | The same                                                     |

- **Every address counts.** One that is listed or blocked takes from these limits
  and holds a place as a new one does, and a listed one gets its code whatever is
  left. A stranger could otherwise ask for somebody's address, and then see by
  what their own addresses still get whether it was listed.
- **One mailbox, many spellings.** For the limit a tag after a plus sign is left
  out, and so are the dots where the provider does not count them. No address is
  refused for it, and each is an account of its own.
- **A place is held** for whoever has a code until it is typed or ends, so what
  was offered is there, also when somebody is added by hand or a number is
  lowered meanwhile.
- **An address shows as it is.** One with characters that show as nothing, or
  that change how the text around them shows, is refused, since it ends up in
  front of whoever runs the service.
- **Blocking** an address takes it off the list, signs it out and keeps it from
  signing up. The block outlives a restore, and adding the address by hand lifts
  it. One that was only removed can sign up again while sign-up is open.
- **Closing** sign-up signs nobody out, and ends the codes of those who were
  signing up.

_Rationale, limits that slow a flood and do not stop it:_ an address costs
nothing to make, so somebody with many networks and mail domains can take a
day's places. They get accounts that see nothing of anyone else's and share what
[one account may take](#reaching-a-computer-when-away), and the others go on the
waiting list in the meantime. They can also use up the day's mails, so that
nobody new gets one until the next day. Whoever owns a whole mail domain can be
sent more than three mails a day, one to each of its made-up addresses, within
what the day has. Somebody who fills the waiting list to its last place could
tell whether one more address took it. That takes days, and shows on the panel.

### Passkeys

A passkey belongs to the account and lives on the Connect address itself: its RP
ID is that exact host name. An address that is a number, such as `127.0.0.1`,
has none. `localhost` does.

- **It skips no question.** A phone or computer that signs in with a passkey
  waits to be [accepted](#accept-once) like any other.
- **It shows who the person is.** For thirty minutes after signing in with a
  passkey, or with a code printed on the server, a sign-in counts as the person
  themselves. That is what [starting the list over](#starting-the-list-over)
  asks for, and what lets Connect's own web page work.
- **Adding and removing** is done in a window on a computer that is in. A phone
  and the command line do neither. An account has at most ten, each listed with
  the computer it was added on and when it was last used. The service keeps a
  new one only when the app that asked comes back with the browser's code.
- **It is mailed**, when mail is set up, that a passkey was added or removed, or
  a provider linked or unlinked. The mail holds no name anybody chose.
- **What ends one.** Removing it, which signs nobody out. When another computer
  takes a computer off the list, the passkeys that computer added go too. One
  that signs itself out leaves its own. Taking the address off the service's
  list or removing the account deletes them, and restoring a backup brings none
  back. Putting a list back takes with it every passkey and provider link added
  while the other list stood, and that is mailed like any other removal.
  Starting over and signing out everywhere keep them, so the person looks
  through them after either: one that was added on a computer that is not on the
  list says so.
- **What the service checks.** The challenge, which is new each time the page
  asks and spent whatever comes of it; the page's exact address; the RP ID; that
  the person was there and was verified; the signature; and that the passkey is
  that account's. ES256, EdDSA and RS256 are accepted and checked with the
  platform's own crypto. There is no attestation and no counter: a synced
  passkey sends zero for the one, and nothing here would decide on the other.

**Connect's own web page** signs in with a passkey and in no other way, so no
code is ever typed on a web page. It shows the account's computers and devices
and signs them out. After thirty minutes it asks for the passkey again. Its own
sign-in is never on the signed list. A sign-in it starts is not served on any
page a link can lead to, so nobody can be sent one. While the address is a
number, or nobody has added a passkey, it says why it cannot sign anyone in.

_Rationale, in the browser at the Connect address:_ an app can use a passkey by
itself only for an address built into it. Anyone can run Connect at an address of
their own, and those cannot be built in. In the system browser the address the
page has is enough, and the browser gives the passkey to no other.

_Rationale, a passkey does not replace accepting (maintainer decision,
2026-12-23):_ every new device is accepted on a computer already in use, however
it signed in. A passkey can be synced to an account someone else gets into, and
a person can be talked into using it on a page they were sent. Neither may be
enough for a terminal on their computer.

### The panel

A page for whoever runs the service. It is off unless its address is set, and
then it has a port and a name of its own. The service's own address never answers
for it, and Compose publishes it on the server alone. Whoever runs the service
brings it to their own devices over a private network.

- **What it shows:** how many people, computers and connections there are, how
  much is carried and by which accounts, which limits were met in the last day,
  mails that failed, memory, processor and disk, how much the [artifact
  libraries](connect-artifact-library.md) take, when the last backup was written
  and when the certificate ends. It draws how much was carried and the most
  computers and connections at once for each half hour of the last day. Those are
  totals for everybody together, held in memory, and start over with the service.
  It shows an account's address, how many apps it has, when it was last used,
  [which terms](connect-terms-and-data.md#terms) it accepted and whether it was
  asked to be deleted.
  It shows no names of computers, no network address and nothing the relay
  carries.
- **How it is laid out:** an overview, the people and the security of the panel
  itself, chosen in a sidebar that also says which service it is and whether
  something needs a look. Where there is no room for a sidebar the choice is
  along the top. The overview begins with what needs a look: somebody waiting, a mailed
  code that alone opens the panel, no mail or mails that failed, people who may sign up without
  terms, a missing or late backup, a certificate about to end, and a server, a service or the room for artifact libraries
  that is nearly full. When
  nothing does, it says that everything is running. It has the look of octant.sh
  and loads nothing from there or from anywhere else but itself.
- **What it does:** adds, lets in, declines, removes and blocks addresses, signs
  an account out, deletes or [forgets](connect-terms-and-data.md#on-the-server-and-in-the-panel)
  one, and sets the sign-up rules, [the plans](connect-allowances.md#plans) and which of them
  each account has, the terms, and how long an account that nobody uses is kept. The commands on
  the server do the same. It reads no profile, prints no code that signs in and no copy of what
  is kept about somebody, and cannot restore a backup.
- **Whose it is:** one email address, the first one of the setup unless another is
  set. It is no account, and an account opens nothing here. The page asks for no
  address and does not say which it is.
- **The first time:** a code of eight digits goes to that address and opens it.
  Without mail, or when a mail cannot be sent, the code is written to the
  service's own log instead, which only whoever runs the server reads. It works
  once, for ten minutes and five tries, on the page that asked for it. At most
  five are sent in an hour.
- **After that:** whoever has it open can add up to ten passkeys and one
  authenticator app. From the first of either, a code alone opens it no more, and
  whoever had it open elsewhere by a code alone is signed out. A passkey opens it
  by itself. With the authenticator app, a sent code opens it together with one
  from the app, which works once. Ten wrong ones beside a right sent code stop that
  way in for the rest of a day, and the panel shows that it happened. Each of them
  can be taken off there, and after the last one a code alone opens it again. The
  address is mailed about each one added or taken off.
- **A lost one:** a command on the server takes them all off, ends every code that
  was sent and signs everyone out of the panel.
- **How long:** fifteen minutes without anybody doing something, eight hours at
  most, or until what opened it is taken off or the service restarts. The page
  asking for news by itself does not count as somebody.
- **What is refused:** a request under another host name than its own, a change
  that did not come from its own page, and more than 30 tries at opening it in a
  minute.
- **What is written down:** each change, when, and what the one who made it had
  opened it with, for a year and at most the last 1,000.

_Rationale, a code first:_ whoever sets a server up has a mail account or its log
at hand, and nothing else that it knows. A passkey as the only way in needed a
command, a code and a browser that agrees, before there was anything to see.

_Rationale, a private name and more than a code:_ whoever opens it can sign anyone
out and let anyone in. That still opens no computer, but it is enough to ruin the
service for everyone on it. An address the internet cannot reach leaves nobody to
try. Somebody on the private network who also reads the mail gets in while a code
alone opens it, so the panel says so until a passkey or an app is added.

### The address Octant comes with

The phone, the desktop window, the command line and the computer read one shared
address, `PUBLIC_OCTANT_CONNECT`: `https://connect.octant.sh`. A build without one
asks for an address to sign in at, sends notifications through no service unless
its person chose one, and contacts nobody by itself. With it:

- **Signing in starts at the email address.** Nobody is asked where their Connect
  is. The page names the service that will mail the code, and offers a passkey.
  Nothing is contacted before the person presses a button there.
- **Use another server** leads to the address step, and stays chosen when the app
  locks on the way. A sign-in that ended starts again at the server it was made
  with, whichever that was.
- **Its terms and its privacy notice** are [built in
  too](connect-terms-and-data.md#the-service-that-octant-comes-with), so that page
  links them.
- **A person with a server of their own still gets notifications through the
  public one,** because only its keys can send to the published app. The address
  step says so in one line.
- **A computer that nobody set up otherwise sends phone notifications through
  it.** That needs no sign-in, and signing in turns no notifications on.

_Hard line protected:_ nothing about a phone or a thread goes to a notification
service before the person turned notifications on for that computer on that phone.
Until then the computer may only ask the service what it can send. This holds for
the lock screen card too, which is otherwise on without being asked for.

## Accept once

A new phone or computer that signs in shows eight digits. Every computer already
in says, in whatever window is open there, that it asks: **Accept a new iPhone or
iPad?**, with when it asked. The person types the digits
there, on any one of them, and that lets the new one in on all.

- **The digits are on the new device's screen and nowhere else.** A computer
  that is asked never shows them: not in a window, on the command line or in any
  status. It compares what was typed with every open request it can vouch for,
  and accepts the one that made them. A code that fits none accepts nobody and
  signs nobody out. Five wrong codes in ten minutes stop that computer from
  taking more for the rest of the ten minutes. They count for the computer and
  not for a request, since it cannot know which request a wrong code was meant
  for.
- **The question says where the code is.** Only the Octant app on the new device
  shows it. One that came in a mail, a message or on a web page is somebody
  else's, and the answer to it is **Not mine**.
- **It is called what it is until it is accepted**: _a new Mac_, _a new iPhone or
  iPad_. Whoever signs in chooses the name it has, and could put a code in it, in
  letters that look like digits or half in one name and half in another. A
  computer that is in, and a phone, therefore show no name that is not on their
  own copy of the list, and a phone reads the list before it shows any. The name
  comes once it is accepted. A device that was accepted before, or a false
  service, can still put digits in the name of an accepted one. Connect's own web
  page, and an app that holds no list yet, show names as they are.
- **The first computer to sign in starts the list.** Nobody is asked, since
  nobody else is there. A phone that signs in first says to sign in on a
  computer, and looks for one every fifteen seconds while it is open.
- **Who can accept.** A computer that is in: in its window, or with
  `octant connect accept` on one without a window. A phone and a paired browser
  cannot, and Octant gives an agent no tool for it.
- **A new computer asks back.** Once accepted, it asks its own person whether
  they typed its code on one of their other computers. Until they say so it lets
  nobody in. A phone asks that only when it holds a list already and was
  accepted on another. The first time it does not ask, since nobody connects to
  a phone.
- **A list has room for 150 accepted in all**, those taken off since included.
  Taking someone off always fits. When it is full, the computer says to sign out
  everywhere and sign in again, which begins a new one.
- **Not mine** ends the request and that sign-in, and tells the person to check
  who can open their mail. Putting the question away leaves it in Settings.
- **After that nobody is asked.** An accepted app has each computer add it by
  itself, within a minute of both being online. A computer that signs in later is
  accepted once like any other, and then every app gets it.
- **The person's computers say who came in.** A computer that adds a device, or
  another computer's app, for one that was accepted after the computer itself
  raises the same [new-device
  alert](hub-and-spokes.md#spoke-to-spoke-discovery-and-delegation), and the
  same push to phones, as pairing with a code does. A computer that first takes
  a list raises none for those already on it. A phone's last page says which
  computer accepted it, with **That was not you? Sign out**.
- **Which computers an app shows** is that app's own choice: a switch beside each
  computer, on from the start. Turning one off forgets that app's key for it and
  changes no other app.

_Hard line protected:_ the accepting side never shows the code, so nobody can
accept without the new device in front of them. What is left is a person who is
sent somebody else's code and types it in, and the question tells them not to.

_Rationale, typing it (maintainer decision, 2026-12-23):_ with the same code on
both screens and a button beside it, the question was answered by a look, or by
habit, and someone who had signed in as the person could wait for that. Typing
eight digits cannot be done without having read them off the new device. It is
done once for each, and nothing is asked again after it. There is no QR code: a
person who signs in should see their computers, and not first have to point one
device at another.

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
  the computers, and a phone uses nothing from it meanwhile. A computer that got
  no answer when something changed reads it again at its next look, within the
  minute.
- **A list is one account's alone**, for as long as that account exists. Connect
  takes no copy of it from another one. A computer that was removed still has the
  old list and a key that signs, and could otherwise go on from it where a
  computer that was away reads.
- **A list that ended stays ended.** Connect keeps the last it had of every list
  another one took the place of. One that everyone was signed out of is not taken
  again, whoever asks and however they signed in. An earlier one that did not end
  is put back only by a computer that is on it, for someone who shows who they
  are with a passkey or the server's code. So a stolen computer's key and the
  person's mail do not bring it back. The longer copy counts, so nobody who was
  taken off comes back with it.
- **Ten new lists a day** is what an account can begin with a mailed code or a
  provider, and ten more with a passkey. Connect keeps them all, so without a
  limit one address could fill its disk. One begun with a code printed on the
  server is not counted, so nobody can use up that way back.
- **A service without lists**, one put back to an earlier version included, still
  carries the connections of paired devices. The computer and the phone say that
  it is older.
- **The code covers the new key and the list.** The new device first sends a
  digest of its random half, a computer answers with its own half, signed, and
  only then does the new device show the half it had hidden. The new device
  shows eight digits made from both halves, the new key and the list. Each
  computer that is in works out the same eight and keeps them to itself. A service
  in the middle that swaps a key cannot try first, and is left with the digits
  it happened to get.
- **It gets few tries.** A new device shows its hidden half at most three times
  in thirty minutes, counted where it keeps its key. After that it shows nothing
  and says that the code kept changing. It goes on when the person presses **Try
  again**, or by itself once the oldest is thirty minutes old. A computer
  answers at most ten requests in ten minutes, five of them from one key, and
  an answer is good for thirty minutes. One that did not reach Connect is sent
  again as it was, never made anew, and a request that found no answer left gets
  one as soon as there is. So a service that swaps the new key gets
  at most ninety chances in a hundred million from each computer that is in, for
  one new device in half an hour. That is about one in 1.1 million.
- **Six digits are never taken.** Octant showed six at first, which left about one
  chance in 11,000. A computer that asks for eight takes no six, whatever the
  service says about the other's version, and says to update Octant on the new
  device. A new device shows eight and never six, and says to update a computer
  that asks for six. The two numbers are made under different names, so no part
  of the eight fits a computer that knows only six. Taking both would let a false
  service choose the weaker one.
- **The code from the mail has eight digits too,** and nothing can tell the two
  apart by their length. The mail says that it is not the code on a new device's
  screen, and a code that fits nothing is answered with where the mail's is typed.
- **Adding a computer to an app.** The app makes a key for that one computer and
  sends it through Connect, signed with the key it was accepted by. The computer
  checks it against its own copy of the list and adds the device as if it had
  been paired with a code: the same first access, the same place under Paired
  devices, the same rename, limits and revoke. One that is added again gets the
  access the person last left it with, also when it ran out, comes with another
  key, or was let back in, and when this computer signed out meanwhile. Its
  answer (addresses, certificate pin) is signed with its host identity key and
  sealed to that request, so Connect reads neither. A desktop window asks
  through its own computer, which vouches for it.
- A device already paired with a code keeps that pairing, and the computer notes
  whose it is. The app asks for that also when the person pairs it with a code
  after Connect added it. A pairing noted for two sign-ins of one device goes
  with the last of them.
- A computer whose listener serves a certificate the person pasted is not added
  this way. Its pin changes outside Octant's sight, so it is paired with a code.
- **Taken off on one computer stays off there.** Revoking such a device keeps
  that computer from adding it again until the person chooses **Let back in** in
  Settings › Computers & devices there, also after that computer signed out and
  in again. The same holds for one paired with a code that was revoked while the
  computer was signed out: its pairing stays through a sign-out, and so does
  what the computer knows about whose it is. Pairing it with a code again is the
  person's own word that lets that device in.
- **What has to go while remote access is off goes when it is on again,** also
  once the computer's sign-in has ended or while a new one waits.

_Rationale, digits after a hidden half:_ codes sent in the open could be
matched by a service that tries keys until one fits. Hiding the first half until
the second is fixed leaves it only as many tries as there are codes shown and
answers given. Both are counted by the person's own devices, so the code can
stay short enough to type.

_Rationale, the question only on a computer:_ a computer is where the person
already works and where the authority is. Letting a phone accept others would
make one stolen, unlocked phone enough to add the next device. A program or an
agent that runs as the person, outside a sandbox, can do at that computer what
the person can. It can accept a device whose code it knows, such as one it
signed in itself. No question on that computer changes that, which is why the
person's other computers and phones say who came in.

### What a sign-in that waits may do

The service works out from the stored list, on every request, whether the
sign-in's own key is on it. Nothing about it is stored, so taking a key off the
list takes effect with the next request. While the list has a computer and the
key is not on it, the sign-in waits:

| A sign-in may                                                                                | When it is in                                                         | While it waits                                   |
| -------------------------------------------------------------------------------------------- | --------------------------------------------------------------------- | ------------------------------------------------ |
| Name itself, sign itself out, show its identity, read the signed list and ask to be accepted | Yes                                                                   | Yes                                              |
| Keep its contact connection, and open a connection to a computer it is paired with           | Yes                                                                   | Yes; that computer checks the pairing key itself |
| See who asks to be accepted                                                                  | Yes                                                                   | Its own request alone                            |
| Read the names on the account                                                                | An app. A computer signed in on the command line reads none           | Only while it counts as the person               |
| Sign another out                                                                             | An app. A phone signs out no computer on the list, and never everyone | Only while it counts as the person               |
| Change ways to sign in: passkeys and the provider                                            | A window on a computer                                                | No                                               |
| Read or write the profile, get a [share pass](#share-links), ask a computer to add it        | As its kind may                                                       | No                                               |
| Read, write or delete the shared [thread settings](#thread-settings)                         | A computer                                                            | No                                               |
| Use the [artifact library](connect-artifact-library.md#who-may-do-what)                      | A computer, as far as it has a right to it                            | No; only order that all of it goes, or stop that |
| Put another list in place of the one stored                                                  | [Only so](#starting-the-list-over)                                    | [Only so](#starting-the-list-over)               |

With no computer on the list there is nobody to wait for, and a sign-in may do
what its kind may. Changing ways to sign in and sharing thread settings need one
that is in all the same. A sign-in that waits sees the keys, roles, host ids and
times on the signed list, which it needs in order to check it, and no names. It
counts as the person for thirty minutes after signing in with a
[passkey](#passkeys) or a code printed on the server.

_Rationale (maintainer decision, 2026-12-23):_ a code from the mail proves a
mailbox. Before anyone had accepted it, that alone was enough to read the names
of the person's computers, change their profile, sign their devices out and link
a provider that would outlast the visit. A person who just signed in on a new
phone needs none of it, since the phone is accepted a moment later. A phone
signs no listed computer out because it cannot take one off the list, and
because ending the computers' sign-ins is what would let the person's mail alone
start the list over.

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
- Each one says when it was accepted and on which computer, by the word of the
  computer that signed it.
- Signing a computer in, accepting others and changing whether it is reached
  through Connect are done in a window on that computer or with `octant connect`
  there, like the listener's own controls. A paired device and a browser cannot
  do them or read the list through the computer, and no tool Octant gives an
  agent does. A program that runs as the person, outside a sandbox,
  [can](#threats).
- A computer signed in with `octant connect` is a computer only: the service
  shows it no names and it opens no connection to another. It can accept others,
  and they can use it.
- Accepting gives a computer's window the person's other computers. It gives the
  computer itself, its agents and its routines nothing on them; links between
  computers stay [direct](hub-and-spokes.md#direct-computer-links).
- A signed-in computer keeps one outgoing WebSocket to Connect, which is how the
  list knows that it is online. It keeps it while reach is off too.

_Rationale, readable names:_ the service stores the names as they are. The
person runs the server, so they choose who can read it, and a sign-in that waits
[is shown none](#what-a-sign-in-that-waits-may-do) unless it counts as the
person. Encrypting them would keep them from the person's own server alone, and
would need key recovery when the last computer is lost. The person can give a
computer another name for Connect.

## Reaching a computer when away

Connect can carry a paired device's connection to a computer that neither has a
public address nor accepts connections from the internet. The computer dials
out.

- **On with the sign-in, and nothing to choose on a device.** Signing in turns on
  **Reach this computer through Connect**, and remote access when it was off: on
  the address it had, or on one of the computer's own private addresses with a
  certificate it makes itself. Every device paired with the computer that is
  signed in to the same account may come through.
- **Off, Connect only finds it.** The person can turn the switch off on the
  computer. Connect then carries nothing to it, and still lets the person's
  devices find it: one that is accepted adds it as before, and connects over the
  local network, Tailscale or another private network such as a VPN. A device
  that cannot get to it asks it through Connect where it answers now, about once
  a minute while the app is open, and tries it there. A window finds out that a
  computer moved when it next renews its session with it, within fifteen
  minutes. Only a computer that Connect added is asked. The answer is sealed, so
  Connect does not learn the addresses it names.
- **Direct first, by itself.** A device uses its direct routes while they answer
  and Connect while they do not, and [moves between them by
  itself](hub-and-spokes.md#your-own-devices-through-the-hub). No request waits
  for an address that has gone silent. A refused key, or a failure after a
  request may have left, is never retried through Connect. The window says
  **Through Octant Connect** while it is in use and draws it on its
  [connections map](hub-and-spokes.md), and the phone says **Through a relay**.
- **Recovery is per computer.** When a relay cannot open, the phone can
  retry the connection with the saved pairing. The relay cannot tell the
  phone whether the computer would accept it. If the computer refuses
  authorization or the protocol is incompatible, automatic retries stop.
  Waking the app, learning a new address or changing networks leaves the
  refusal in place. The person can try again. If the phone cannot reach the
  computer during that attempt, automatic retries stay off for that pairing
  until the computer accepts it. Locking the phone closes live connections.
  During the same app run, unlocking keeps the refusal for the same pairing,
  and which way last reached each computer, so the first request does not wait
  again for an address that was silent.
  The phone forgets the refusal on removal or replacement of that pairing.
  Reconnecting never repeats a write whose answer was lost.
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
- **Connections are used again.** Opening one costs a device several round trips
  before it carries anything, about half a second on a mobile network, so the
  phone and the desktop app send the next request on one that has finished its
  answer. They keep up to eight for each computer, for two minutes. A connection
  carries one request at a time. Each request still shows its own session and
  proof, and the computer checks the session, its device, the access level and
  the pause for each, as on a new connection. A computer's hello always opens a
  connection of its own, since it asks who answers there now. So does every
  request while the computer is changing its certificate, and every request
  through a [public entrance](hub-and-spokes.md#public-entrance).
  - _A silent one is asked first._ A phone that left Wi-Fi may not hear that its
    connections are gone. When the computer has said nothing on a kept connection
    for three seconds, the app asks it there whether it is still in reach. An
    answer on another connection does not count, since that one may be new.
    Without an answer within a second and a half, the app closes them all and
    opens a new one. The question changes nothing, so no request is lost or sent
    twice. A request that was written and got no answer is never sent again by the
    connection.
  - _Two more open beside a hello._ What an app asks for once it has a session it
    asks for together, and each request would wait for a connection of its own.
    So a hello through Connect opens two that nothing is written on yet, counting
    those that wait or are on their way. They close after twenty seconds when
    nothing uses them, and give up their places like any that waits.
  - _They end with what opened them._ The app closes them when it is locked or put
    away, when its sign-in to Connect changes, and when the computer is forgotten
    or paired again.
  - _They leave room._ While a computer carries more than 16, it ends those that
    have waited five seconds or more, the longest waiting first. That leaves half
    of its 32 places free, so what one device keeps never keeps another out for
    longer than that. The app asks first on one that has been quiet for three
    seconds, so a request does not cross the closing. A connection waits only once
    its answer is out, however long the device takes over it.
- **Packed for the way.** Through Connect or a [public
  entrance](hub-and-spokes.md#public-entrance) the computer packs an answer when
  the app says it can unpack one. A thread comes to about a third of its size,
  which a phone on a slow network waits half as long for. At home nothing is
  packed. An older app or computer goes on as before.
  - _Only what is whole and read._ JSON that a device asked to read, from 1 KB to
    4 MB. An event stream is never packed, since each word would show its length,
    and neither is an answer that sets a cookie or any route under `/api/remote`,
    which hand out what a device signs in with.
  - _Its length says little._ Connect sees how long an answer is. The length of a
    packed one also depends on how well one text in it repeats another, so
    somebody who can put text in a thread and see the traffic could try guesses
    at the rest. Up to 128 characters of a random number go along with each, so
    one guess takes hundreds of readings of the same thread. It makes this slow,
    not impossible.
- **Counted for the sign-in.** One signed-in device or computer may ask for 1,200
  connections a minute, whoever else is on its network. What shows no sign-in, or
  one past its own limit, counts for the network address, which may have 240 a
  minute.
- **Nobody takes the place of others.** Connect may carry connections for people
  who do not know each other, so each account and each network has a share, and
  the one that takes more is the one that notices.

  | What                                       | Limit                                                                                                                                 | Past it                                                                                                                                              |
  | ------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------- |
  | Connections to the server from one address | 512 at once and 100 new a second, where [its firewall holds them](../../apps/connect/README.md#one-address-with-too-many-connections) | The next is refused before the proxy sees it                                                                                                         |
  | Sockets that have not said who they are    | 64 from one network, 2,000 in all                                                                                                     | The network waits. In all, the one silent longest ends                                                                                               |
  | Sockets that have                          | 6,000                                                                                                                                 | The account that has most gives up its oldest connection, and a waiting computer only when it has none. If it is the one asking, that one is refused |
  | Connections of one account                 | 128, and 32 to one computer                                                                                                           | The next is refused                                                                                                                                  |
  | What one account's connections carry       | 200 megabits or 12,000 messages a second                                                                                              | It is held back and let through in turns, and nothing is lost                                                                                        |
  | What waits in memory for one connection    | 4 MB                                                                                                                                  | It ends                                                                                                                                              |
  | What waits in memory for one account       | 64 MB                                                                                                                                 | The connection most of it waits for ends                                                                                                             |
  | What waits in memory for all               | A quarter of what the service may use                                                                                                 | The same, for the account that most waits for                                                                                                        |
  | What a computer in contact may send        | 600 messages a minute                                                                                                                 | Its contact ends, and it comes back                                                                                                                  |
  - _An honest end seldom meets the ones on memory._ Each keeps to a window of
    1 MiB, so all that one computer can have on its way fits. Several computers
    whose devices all stopped reading at once can come past it, and the app
    connects again.
  - _What a sender leaves behind still arrives._ When one end closes, what was
    held back from it goes on at the account's own speed, and the other end
    closes after it.
  - _The server decides how many fit._ The proxy keeps about 160 KB for each
    socket, so the number goes with the memory it has. Whoever runs the service
    sets that and the speed.
  - _What this leaves open._ An account with many sign-ins on many networks still
    counts as one. Many accounts do not, which is why [signing up has limits of
    its own](#letting-people-sign-up). A flood of new sockets from thousands of networks at
    once can end one that is just about to say who it is, and the app tries
    again.

- **What ends it.** Turning the switch off, revoking or signing out the device,
  pausing remote access or turning it off, signing either end out or removing the
  address from the service's list closes open connections within a second, those
  that wait for a request included.
  A device that changes its own pairing key still gets the answer that says so.
  The old key opens nothing from that moment, and the connection closes behind
  the answer.
- A paired browser never uses it, because it cannot check the pin. Connect's own
  web page signs in with a [passkey](#passkeys) alone, lists the computers and
  devices and signs them out. It opens no computer.
- Visitor links and webhooks do not pass through Connect. Phone notifications
  never use the relay or an account: [a process beside it](#phone-notifications)
  sends them, for any computer that was given its address.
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

A computer that was paired with a code is never replaced under another identity
key because a list names one. The app shows it as **Not the computer you paired
with**, asks it for nothing and leaves the pairing as it is, until the person
chooses **Replace…**, which is for a computer where Octant was reinstalled. One
the app got by accepting follows the list by itself.

_Rationale, asking before replacing:_ a phone's first list comes on Connect's
word, and that must not be enough to put another computer in the place of one
whose key the person has checked.

## Profile

The profile (name, email, accent and avatar) can follow the person. It
authenticates and authorizes nothing, on Connect as in [Settings](settings.md).

- **Sync my profile** is its own switch on each computer that has been
  [accepted](#accept-once). Connect holds one copy, which each computer reads
  when it starts and every ten minutes, and writes when the person edits it
  there. When only the other side changed, the computer takes the newer copy. A
  copy that comes back older, from a restored backup, is shown beside the
  computer's own instead of taking its place.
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
| **Stalled-turn limits** | The ordinary and Full access limits, the time allowed for a running tool and the background work limit.                                                                                                                      |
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
out locally, changing accounts, starting a new list of accepted computers or
being accepted on another one clears the sync choice. A computer that [keeps its
own list](#when-another-list-appears) while another one stands keeps the choice,
sends nothing meanwhile, and goes on once its list is back.

## Share links

When a computer has been accepted, Settings offers Connect's [share service
address](canvas-public-links.md#off-until-the-person-turns-it-on). The person
accepts it with **Use this address**, and it never replaces another address by
itself, since that would send later links somewhere the person did not choose.
Public links stay off until turned on, and each publish still needs its approval
card.

- Deployed with Connect, the share service runs in a mode that accepts a new
  link only with a pass from Connect, which gives none to a sign-in that waits.
  The pass names the one link id it is for and the service, lasts five minutes
  and is signed with a key the deployment gives both processes. In this mode the
  older create request without an owner proof is refused, since it carries no
  pass.
- The pass also says how many links the account may have at once and how many days one may
  last, by its [allowance](connect-allowances.md#what-counts), with a mark that is the same for
  each of its links. An older share service does not know this form and refuses it. So it is
  updated before Connect, or together with it.
- The owner proof still controls updating and revoking, so a link can be revoked
  after signing out. A computer sends a pass with an update too, where it can get one, since only
  that can make a link last longer than it had to.
- Anyone with the link and any required password can open it. Naming who may
  view is not part of a link. [Connect shared artifacts](connect-shared-artifacts.md)
  owns sharing with people, which is not built yet.
- A share service run on its own works as before.

## Phone notifications

Apple and Google take a message for a phone app only from whoever holds that
app's push key. Octant's app is Ogard Labs', so a person with the published app
has no key to give their computer. A Connect server that holds the key sends for
them: a computer hands it what to send, and it passes that on to Apple or Google.
Someone who builds the phone app under an app ID of their own runs the same
thing with their own key.

It is part of the same program and off until its own Compose file is used. Which
service a computer sends through is chosen on that computer
([Mobile maturity: direct delivery](mobile-maturity.md#direct-delivery-any-host-and-hub)),
apart from where it signs in. One Connect can carry the connections and another
send the notifications.

- **Nothing before Turn on.** A phone gives its token to a service only through
  its own computers, and those pass on nothing about it until its person has
  turned notifications on. A lock screen card the phone shows by itself while
  Octant is open stays on the phone until then. The same goes for a computer whose
  hub sends for it, since it uses the service when the hub does not answer.
- **No account.** A computer does not sign in to it, and a request names no
  computer or account. It holds the phone's push token, which the phone gave to
  its own computers and which is all that lets anyone send to it. Pairing with a
  code is therefore enough for notifications.
- **It cannot read an alert.** The phone makes a key pair for each computer and
  registers the public half with its token. The computer encrypts the alert's
  words to it, bound to that computer and device and padded to one length, and
  only the phone can open them. The service, Apple and Google see fixed words:
  "Octant" and "A paired computer has an update". A phone that gave no key gets
  those words alone. The service takes no alert in any other form.
- **It can read a card.** iOS draws a lock screen card itself and gives no app
  the chance to decrypt it first. A card therefore carries status words, counts,
  times and opaque IDs, and says "Your computer" where the computer's name would
  stand. The phone puts the name it knows back. Names are on it only while the
  person has **Show thread names** on for that phone.
- **A card is known by a name only the computer has.** The computer makes 32
  random bytes for each card. One request makes the card's Apple channel and
  starts the card, and later ones update or end it by that name. The service
  deletes the channel itself eight hours and ten minutes after the start, when
  the card can be on no phone.
- **Apart from Connect.** It is a process of its own with its own files. The push
  keys are there and not where people sign in, and it holds no account, list or
  relay key. It has no page and no administration.
- **Bounded.** One network may make 600 requests a minute and start 300 cards an
  hour. One phone gets at most 30 alerts and 30 updates a minute and 30 cards an
  hour, whoever sends them, and one card 30 updates a minute. An end is never the
  one too many. There is room for 9,500 cards, since Apple allows an app 10,000
  channels. A computer's [own limits](mobile-maturity.md#live-status-start) are
  much lower.
- **It says what went wrong in closed words.** A refusal carries one reason and
  when to try again, and never Apple's or Google's text. What only the operator
  can mend, such as a key Apple refuses, is a line in the service's own log, at
  most once an hour for each kind and with nothing of the request.

_Rationale, no account:_ the sender must know the phone's token in any case, and
that is as hard to guess as a key. Asking for a sign-in as well would tell the
service whose phone each token is, and would leave out everyone who pairs with a
code.

_Rationale, encrypted alerts and readable cards:_ an alert passes through the
app on the phone before it is shown, so its words can be encrypted. A card does
not. Rather than leave both readable, each says as much as it must.

_Hard line protected:_ what a thread is about is not readable outside the
person's own devices unless they chose it. The computer still checks every word
for secrets before it encrypts, as it does without a service.

## Signing out, losing a device and starting over

- **Signing out a computer or device from a computer** takes it off the signed
  list first, and then ends its sign-in. Every computer then revokes what
  accepting gave it, a pairing with a code that it had noted as that device's
  included, and closes its connections. If the list cannot be written, nothing
  is signed out and the person is told, since a device that is signed out and
  still accepted would go on reaching every computer directly. The question
  before signing a computer out names what that computer accepted, which stays
  accepted, and says when a [passkey](#passkeys) it added goes too.
- **Signing out never claims more than it did.** A computer that holds no list,
  or another list than the service, cannot take anyone off it. It still ends the
  sign-in where [the service lets it](#what-a-sign-in-that-waits-may-do), and
  says that the person's other computers may still accept that one.
- **A phone** signs out other devices, and computers that were never accepted. A
  computer that is in is signed out on a computer, and so is everyone at once.
  On a phone the person takes a computer off that phone alone.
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
  app, signs `close` or `left` for any [shared artifact](connect-shared-artifacts.md#when-an-account-goes)
  where this computer is the person's last one in the share, and takes the app off the signed list, a phone
  too. What was paired with a code stays, on both sides. Signing in again means being accepted again. When
  closing or checking shared artifacts fails, the desktop app lets the person retry or choose **Sign out here
  anyway**; when the list could not be written, another list stands at the service or the sign-in had ended
  before, the keys are deleted all the same, so what is left of a phone on a computer opens nothing. The
  person is told that their other computers may still accept this one (and, if shares were unresolved, that
  other people may still have access), and to finish on another accepted computer.
- **Signing out everywhere** takes everyone off the signed list in one step,
  this computer last, and ends every sign-in. The next computer to sign in
  begins a new list. A computer that was away still learns how the old one ended,
  also when a new one stands there by then, and takes off what accepting gave.
  The earlier lists that this computer was on cannot be put back after it. One
  it was never on can, by [who may put one back](#accept-once), so that somebody
  who began a list of their own cannot end the person's. A computer that still
  holds an earlier list, because its person never answered whether they started
  it over, keeps what that one gave until they do. Only a computer that is in can
  do it. Connect's own web page ends every sign-in and leaves every list as it
  is.
- **A lost device** is signed out on any computer. That stops it everywhere,
  directly too.
- **When the last computer signs out**, nobody is left on the list to ask. The
  next computer to sign in therefore starts a new one without a question. It gets
  nothing on the others, which signed out and revoked what accepting gave. One
  that was waiting already is told that no computer is on the list any more, and
  begins a new one by signing in again, for which a mailed code is enough. One
  that still holds a list of its own begins none by itself: its person chooses
  between a new one and their own. A phone says to open Octant on a computer.
- **Deleting the account** is for [its
  person](connect-terms-and-data.md#deleting-the-account), at once on a computer
  that is in and otherwise in seven days, and for whoever runs the service. A
  taken-over mailbox is not enough while there is anything to lose. It deletes the
  account's keys, passkeys, lists, provider links, profile, shared thread settings
  and artifact library, and ends its published links. A person can also sign out
  every device and delete either shared copy alone. Pairings made with a code stay
  in place.
- **Restoring a backup** goes through the service's own restore command, which
  removes every Connect key and every passkey, so everyone signs in again and a
  device removed since the backup does not come back. What the same server has of
  an account's lists stands, the ended ones too, and of two copies of one list
  the longer counts. An account that is newer than the backup goes, unless it has an
  [artifact library](connect-artifact-library.md#backup-and-restore) or was begun after its person
  deleted the one in the backup. One that was
  [deleted since](connect-terms-and-data.md#deleting-the-account) stays deleted. The backup's list stands where the server has none, and the
  computers add the end it lacks. A new server cannot know that somebody signed
  out everywhere since the backup. Their computers then wait for one that never
  answers, so the command says to ask them to start over. The person signs in
  on one of their own computers first: until one of them is signed in, nothing
  at the service keeps someone in their mail from [starting the list
  over](#starting-the-list-over). Passkeys are then added again. A copy of the
  whole disk put back by hand cannot be told apart, and the setup guide says to
  sign everyone out after one. Either way a computer still refuses a device it
  has revoked.

### Starting the list over

A phone cannot accept, so when every computer is lost the next one to sign in
has nobody to ask. It offers **Start over…**, which begins a new list with
itself alone. Every other computer and device then has to be accepted again. The
service takes another list in place of the one it holds only from a sign-in that
may put it there:

- **While a computer on the list is signed in**, a lost one too, it takes
  someone who signed in within the last thirty minutes with a
  [passkey](#passkeys) or with a code printed on the server. A mailed code or a
  provider is not enough.
- **When none of the listed computers but the one asking has a sign-in left**,
  any sign-in does. A person whose only computer lost its own copy of the list
  goes on by themselves.
- **When nobody's computer is on the list**, it takes a sign-in made after that
  list was written. One that was left waiting while everyone signed out does not
  take over.
- **A list it has had before** it takes only as [How it holds](#accept-once)
  says: that always takes the person, also when nobody is left on the other one.

When it is refused, the app asks for the passkey or the server's code and then
carries on by itself. On the command line the person signs in again with the
server's code. The service keeps in memory that a sign-in was made in one of
those two ways. A restart only means signing in again, and removing a passkey
ends it for the sign-ins made with one.

_Rationale (maintainer decision, 2026-12-23):_ someone in the person's mail
could start the list over with one code. It gave them none of the person's
computers, but it took the person's own off the list the service hands out, and
made each of them ask to be accepted at a moment somebody else chose. A passkey
and a shell on the server are both out of a mailbox's reach. The time limit
keeps an old sign-in from having that power for as long as it lasts.

### When another list appears

**A computer keeps the list it had.** When another list stands at the service,
one with nobody on it included, the computer first asks how its own ended. If it
was taken off there, it leaves that list and asks to be accepted like any new
computer. If not, it keeps its own and everything it accepted, lets nobody new
in, and asks: _Your list of computers was started over. Was it you?_ It says when
that was. When the other list is no newer than its own, it says instead that an
earlier list was put back.

- **Yes, it was me:** it asks to be accepted on the other list like any new
  computer, and keeps its own until that is done. **Put my list back** stays
  beside it meanwhile.
- **No:** it keeps its own, tells the person that someone else can sign in as
  them and to check who can open their mail, and offers **Put my list back**.
  That takes a passkey or the server's code, whoever is signed in. It removes
  the ways to sign in that were added while the other list stood, and says so
  first. The person can still choose the other list, and that is what is left
  when their own has ended meanwhile.
- **A list it began itself, whose answer was lost,** it takes without a question.
  It does so only when it got no answer at all, and not after a refusal.
- **Nothing is revoked before the person has answered yes and been accepted.**
  The devices it accepted go on using it, at home and through Connect.
- **A phone does the same.** A list with nobody on it, or another list, never
  makes it forget the one it holds, so it always asks its person before it
  follows another. When a list it left is put back, it steps off it and asks to
  be accepted again.

_Rationale (maintainer decision, 2026-12-23):_ a computer that dropped its own
list as soon as another one appeared let whoever could put one there take every
device off it, and left the person to be accepted into a list of somebody
else's. Asking costs one answer when the person did start over. When they did
not, it is how they hear of it, and it leaves everything working while they
decide.

## What the service keeps

| Kept                                                                                                                                                 | Until                                                                                             |
| ---------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------- |
| The account's email address and linked provider's issuer and `sub`                                                                                   | The link or the account is removed                                                                |
| Each passkey: its credential id and public key, the computer it was added on, and when it was added and last used                                    | It is removed, another computer takes that one off the list, or the address or account is removed |
| Each computer's and device's entry, as above                                                                                                         | It is signed out or the account removed                                                           |
| The signed list of who is in, and the last of each one that another took the place of: public keys, roles, host ids, times, and when it was replaced | The account removed                                                                               |
| Which computer an entry was shown to be, by its identity key                                                                                         | That entry's end                                                                                  |
| That a sign-in was made with a passkey or the server's code, in memory                                                                               | Thirty minutes, a restart, or the passkey's removal                                               |
| A request to be accepted, in memory                                                                                                                  | Answered, or thirty minutes                                                                       |
| The pairing-key fingerprints of each computer's devices, in memory                                                                                   | That computer's contact ends                                                                      |
| The profile and the separate signed thread settings copy                                                                                             | Each is deleted or the account removed                                                            |
| A code sent by mail, as a keyed digest in memory                                                                                                     | Used, ended or ten minutes                                                                        |
| A code the browser takes back to an app, as a keyed digest in memory                                                                                 | Used, or one minute                                                                               |
| A code printed on the server, as a digest                                                                                                            | Used, replaced or ten minutes                                                                     |
| That an address signed itself up, and when                                                                                                           | The address is removed                                                                            |
| An address on the waiting list, and when it asked                                                                                                    | It is let in, declined or blocked, or 90 days                                                     |
| That an address was let in from the waiting list                                                                                                     | It is mailed about it, normally within a second                                                   |
| A blocked address, and when it was blocked                                                                                                           | It is unblocked or added                                                                          |
| Each passkey of the panel, what it is called, and when it was added and last used                                                                    | It is taken off                                                                                   |
| What the panel's authenticator app shares with the server, and when it was added and last used. No backup holds it                                   | It is taken off                                                                                   |
| A code for the panel, as a keyed digest in memory. In the service's own log when it was not mailed                                                   | Used, or ten minutes; the line stays as long as the log                                           |
| What was done on the panel, when and opened with what, with the address it was about                                                                 | A year, or 1,000 later ones                                                                       |
| How often each limit was met, and by which accounts, in memory                                                                                       | A day, or a restart                                                                               |
| Of each lock screen card, in the notification process: a digest of its name, its Apple channel, the app and Apple environment                        | Eight hours and ten minutes after it started, or until Apple takes the deletion                   |
| A digest of each phone's push token and each card's name, to count its limits, in memory                                                             | An hour, or a restart                                                                             |
| The plan of one account, the numbers it has of its own, and the last day of each                                                                     | It is taken back, or the account removed                                                          |
| Published links, in the share service, each with the mark of its account and the last day it may get                                                 | Expiry or revocation                                                                              |
| Each file of an [artifact library](connect-artifact-library.md), locked, with its place, size and time, and what key files say in the open           | It is dropped, its row deleted, or the account removed                                            |
| That a file was dropped                                                                                                                              | Its row is deleted, or the account removed                                                        |
| Which [terms](connect-terms-and-data.md#terms) an account accepted last, when, and whether by signing in or in Octant                                | It accepts others, or the account is removed                                                      |
| When an account was last used, by the day, and that it was mailed about terms or not being used                                                      | The account is removed                                                                            |
| Under which lists an account got passes for public links, and the last day such a link can have                                                      | The account is removed                                                                            |
| That an account was asked to be deleted, and when it goes                                                                                            | It is taken back, or the account is removed                                                       |
| Of an account that was removed: its random number, when, and whether its links were ended                                                            | For good, since a backup of any age may be put back                                               |
| The signed list that a computer [ended together with its account](connect-terms-and-data.md#deleting-the-account)                                    | 90 days                                                                                           |
| Which rows of a library are over, and the signature that says so                                                                                     | The account is removed                                                                            |

It keeps no relayed content and writes no access log, network address or user
agent. Rate limits are counted in memory. The proxy in the Compose file logs no
requests. A person who runs Connect for others decides what those people are
told and answers for their data.

## Threats

| Who                                                                                                                        | Can                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                     | Cannot                                                                                                                                                                                                                                                                                                                                                                                                                                                             |
| -------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Someone in the person's mail or Google account                                                                             | Sign in and wait; see the keys, roles, host ids and times on the signed list; ask to be accepted, with a code that is on no screen of the person's; once no computer on the list has a sign-in left, start another list, and then read the account, sign its devices out, add a way to sign in, and delete it when it has neither an artifact library nor links; ask often enough that a computer answers no new device for ten minutes, until the person signs those sign-ins out; open the panel, if it is the operator's mail, they can reach the panel's private address and nothing but a code guards it yet                                                       | Open a computer, start a connection to one, get onto the list the person's computers hold, or delete an account with a library or links. While a computer on the list is signed in, read a name or the profile, sign anyone out, add a way to sign in, or start the list over                                                                                                                                                                                      |
| Someone who gets the person to use their passkey on a page they sent, and who has a program on that same computer or phone | Get a sign-in that waits and counts as the person for thirty minutes: read the account, save the copy of what the service keeps, sign others out, order the account to go in seven days, start the list over and then change its profile and ways to sign in                                                                                                                                                                                                                                                                                                                                                                                                            | Get anything without that program, unless the person also sends them the link on the page within the minute. Open a computer, or be followed by any computer or phone of the person's unasked                                                                                                                                                                                                                                                                      |
| A program or agent that runs as the person, outside a sandbox, on a computer that is in                                    | Do there what the person can: accept a device whose code it knows, one it signed in itself included, take others off the list and add a passkey                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                         | Do it unseen on the person's other computers and phones, since each computer that adds the device says so. Keep that device or passkey once the person signs the device and this computer out on another one                                                                                                                                                                                                                                                       |
| Someone who controls the Connect server                                                                                    | Read the names, online status and profile of every account and change the profile; sign anyone out of Connect; see who connects when and from where; refuse or cut connections; hold back the newest entries of a list, a computer's own removal included, show a computer another list so that it lets nobody new in until the person answers, or leave a computer out of what an app is shown; put a key of its own in place of a new device's, with about one chance in 11,000 from each computer that is in for each half hour the device waits; read published links; offer a false share address; show a phone that was never accepted before a list of their own | Reach a computer's listener without a paired device's key, read or change a relayed connection, add or remove anyone on a list a computer or phone holds in any other way, have a computer or phone drop its list unasked, or read what a computer tells a device it adds                                                                                                                                                                                          |
| Anyone on the internet                                                                                                     | Use up an address's codes for a day, which the server's own code gets around; from hundreds of networks at once, end browser sign-ins that are under way and slow down new connections; learn which ways to sign in the service offers, and whether anybody there has a passkey                                                                                                                                                                                                                                                                                                                                                                                         | Learn which addresses are listed, end a code someone is waiting for, or reach a computer                                                                                                                                                                                                                                                                                                                                                                           |
| Someone with a stolen, unlocked phone                                                                                      | What it could do on each of the person's computers, also from outside the network, and get onto a computer added later; read the names on the account, sign other devices out, and order the account to go in seven days, which is mailed and stands on every computer                                                                                                                                                                                                                                                                                                                                                                                                  | Accept anyone else, sign out a computer that is in, add a way to sign in, or outlast being signed out on one of the computers. With the person's mail too it can start the list over only once no computer on it has a sign-in left                                                                                                                                                                                                                                |
| Someone at a stolen, unlocked computer                                                                                     | What that computer's window could do on the others; accept further devices, add a passkey, link a provider account of their own, take the others off the list, save the copy of what the service keeps, and delete the account                                                                                                                                                                                                                                                                                                                                                                                                                                          | Outlast being signed out on another computer, which takes its passkeys along. What it accepted is named there and signed out too. If the others were taken off first, outlast the person starting the list over. Bring back a list everyone was signed out of. A passkey they added stays when the person started over, until they remove it, and can start over in turn. A provider they linked stays until the person unlinks it, and gives a sign-in that waits |
| Someone who controls the notification service, or its server                                                               | See each phone's push token, the network address and time of each request, and what a card says, a computer's opaque ID included; hold notifications back; send phones that use it fixed words, or cards with words of its own                                                                                                                                                                                                                                                                                                                                                                                                                                          | Read an alert, learn from it whose phone it is, or change what an alert says. Open a computer or a thread, or answer anything there: a notification only opens the app, behind its lock                                                                                                                                                                                                                                                                            |
| Someone who learns a phone's push token                                                                                    | Have the service show that phone its fixed words, or a card with short words of theirs, within the phone's limits, until the phone's token changes                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                      | Send readable alerts, read or end a card a computer started, or reach anything                                                                                                                                                                                                                                                                                                                                                                                     |
| Another account on the same service                                                                                        | Use its share of the bandwidth, memory and connections                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                  | See or reach anything of the person's                                                                                                                                                                                                                                                                                                                                                                                                                              |
| Someone who signs up under many addresses                                                                                  | Take a day's places, so that others go on the waiting list; get accounts that each have a share of the bandwidth, memory and connections                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                | Learn who is on the service, have it mail one mailbox more than three times a day about signing up, as far as the spellings of one can be told and until a restart, add more people than the day or the service has room for, or see or reach anything of anyone else's                                                                                                                                                                                            |
| Someone who gets into the panel                                                                                            | See every address on the service, how many apps each has and when they were used, and who waits; let anyone in, sign anyone out, block, delete or forget them, change the terms that people are mailed about, and open sign-up; add a passkey or authenticator app of their own, which the operator is mailed about, until the server takes them all off                                                                                                                                                                                                                                                                                                                | Sign in as anyone, read a name of a computer, a profile or a relayed connection, reach a computer, or do it without the panel's log saying so. Get to its page from the internet when it is published as described                                                                                                                                                                                                                                                 |

The service can read shared thread settings, withhold edits or remove the
copy. It cannot sign a new choice as one of the person's accepted computers.
Someone who [starts a new list](#starting-the-list-over) can read or delete the
account's copy, but computers on the original list reject settings signed for
another list.

A phone that signs in for the first time takes the list it is accepted into on
Connect's word that the person's computer did it. A false service could then
show it computers that are not theirs, and read what the person sends to those.
It gets nothing from the person's own. What gives it away is that the phone
names the computer that accepted it, that it lists computers the person does not
have, and that none of their own ever asked.

When something was accepted, and on which computer, is the word of the computer
that signed it. The order on the list is signed, and the times are each signer's
own clock.

## Where it appears

- **First run** offers **Octant Connect** on **Your first thread**, under **Your
  other devices**, in a window on that computer. It stands in view rather than
  among the folds of Optional setup, because on a second computer it is what
  brings the others there. Leaving it is the way to skip it. **Set up** opens
  it: it asks for the address where [Octant comes with
  none](#the-address-octant-comes-with), then for a sign-in, then shows the code
  this computer is accepted by. Once it is in, reach is on and the profile is
  offered. Nothing is contacted before the person presses a button in it.
- **Any desktop window** asks for a new device's code, and whether the person
  started the list over, on whatever page is open. It adds the person's
  computers to its list by itself.
- **Settings › Computers & devices** holds the same questions and choices, the
  computers and devices, passkeys, linking a provider, the profile and thread
  settings copies, the [terms](connect-terms-and-data.md#where-it-appears), a guide to
  setting a service up, Sign out, a copy of what the service keeps, signing
  everything out and deleting the account, last under Account
  ([Settings](settings.md#octant-connect)).
  Until this computer is accepted, the page shows its sign-in and what the
  person must answer, and reads nothing of the account.
  A paired browser says that each computer signs itself in, in its own Octant
  app or with `octant connect`.
- **The phone** offers it on its first screen beside pairing with a code, first
  under Add computer, and in Settings. It asks one thing on each page, shows the
  code it is accepted by, and ends on the person's computers and which of them
  accepted it. Then comes the [question about
  notifications](mobile-maturity.md#the-question-about-notifications), the same
  as after pairing with a code. From then on it
  lists the computers, each with a way to take it off the phone. The phone's key
  and a sign-in that waits are in protected storage, because the app locks while
  the person reads their mail or is in the browser; it opens again where it was.
  An address or email address that was only typed is kept in memory for the same
  return. Opening the keyboard leaves a step's question in view.
  It has the service's terms, and deletes the account. Accepting others, signing
  a computer out, ways to sign in, profile and thread settings sync, the copy of
  what the service keeps and signing out everywhere are on a computer.
- **A computer without a window** uses `octant connect`: `sign-in <address>`,
  where the address can be left out once [Octant comes with
  one](#the-address-octant-comes-with), with `--email <address>` or
  `--provider`, `accept [<code>]`, `decline`,
  `start-over`, `put-back`, `status`, `reach on|off`, `accept-terms`,
  `keep-account` and `sign-out`. The code
  from the mail is typed there. `sign-in` then shows this computer's own code
  and waits until another computer accepts it. On a computer that is in,
  `accept` says who asks and when, and asks for the code on its screen.
  `decline` says the same and asks which one is not the person's, since the code
  of a stranger's device is one the person does not have. Neither prints a code
  of another device. On a computer that is not in, `accept` picks up the
  questions `sign-in` left. `put-back` puts this computer's own list back after
  another was started. `accept-terms` shows [the service's
  terms](connect-terms-and-data.md#terms) and asks, and `keep-account` stops [a
  deletion that waits](connect-terms-and-data.md#deleting-the-account). `status`
  says when either is wanted. The copy of what is kept is saved in a window, and
  the account is deleted there or on the phone.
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
- A listed, an unlisted, a waiting and a blocked address get the same answer in
  the same time, whatever sign-up is set to. A day with one place left lets one
  person in and puts the next on the waiting list, also when both had asked
  before either typed a code. One mail domain cannot take the day. What a
  stranger's own addresses get after they asked for a listed, a blocked or a new
  address is the same.
- Sign-up is closed on a new server and after a restore, and a blocked address
  stays blocked after one. Closing it ends a code that would have signed
  somebody up.
- The panel answers nothing at the service's address, under another host name or
  to a change from another page. An account's sign-in and passkey do not open it.
  Its code works once, within ten minutes and five tries, on the page that asked
  for it, and alone only until a passkey or an authenticator app is added. A code
  from the app works once. Nothing can be added before it is open, and what the
  page asks for by itself does not keep it open. What the app shares with the
  server is in no backup.
- One address past its share of connections is refused, over IPv4 and IPv6, on a
  host that publishes a container's port, while another address still gets in,
  and a container's own connections to others are left alone.
- A code fails when it is late, used, tried from another app or past five tries,
  and survives another person's request. A provider sign-in fails on a wrong
  issuer, audience, nonce or state, on an unverified email, and when it matches
  an existing account by email alone.
- A passkey fails with a challenge that is spent or another's, from another
  address, for another RP ID or account, without the person verified, or with a
  signature that does not hold. One that was made is kept only when the computer
  that asked comes back for it.
- What the browser brings back works once, within a minute, with the key of the
  app that asked. An answer for another sign-in is refused and ends nothing.
- With every silent place taken, a signed-in device still gets in. With every
  other place taken, the account that has most gives one up. An account that
  sends too fast, in large messages or tiny ones, or whose devices stop reading,
  slows or loses its own connections, and what was held back arrives in order,
  also when its sender has left.
- An answer a computer packed reads the same on the device, on a host with and
  without a window. A damaged one, one too large and one packed another way fail
  as a cut answer does. What signs a device in is never packed.
- A replayed, late or altered signed request is refused, as is one signed for
  another Connect address.
- With a sign-in that was not accepted, no byte reaches a real computer's
  listener. It reads no name, no profile and no request but its own, signs
  nobody out and changes no way to sign in.
- No window, command or status of a computer that is asked holds the code. One
  that fits no request accepts nobody and signs nobody out, and five of them
  stop that computer for the rest of ten minutes. With two requests open, the
  code picks the right one.
- One accept on one computer lets a phone onto every computer, and each says so
  once. Signing it out on one takes it off all, open connections included.
- A list with an entry no computer in it signed, with one left out or in another
  order, is refused. A shorter one is put back, and another one is not followed
  without the person's word, on a computer or a phone. Until then nothing is
  revoked, also when the other list has nobody on it.
- A mailed code does not start the list over while a computer on it is signed
  in. A passkey and the server's code do, and only for thirty minutes. A sign-in
  left waiting while everyone signed out does not take over, and is told how to
  go on.
- A list everyone was signed out of is refused when it is put up again, also
  longer, after another list was begun in between, with a passkey, and from
  another account. An earlier one that did not end is refused with a mailed code,
  and is over for a computer that was taken off it. An honest one can be put back with a
  passkey or the server's code. Nobody who was taken off it comes back with it,
  and what was added to sign in with meanwhile goes.
- An intruder who began a list of their own, and signs everyone out, does not
  end the person's list. Nor does Connect's own web page.
- Showing who one is with another account's passkey changes nothing on the
  computer and leaves no sign-in behind.
- The name of a sign-in that waits is on no window, command, phone or status of
  a device that is in, whatever it says.
- A service that swaps the key of a new device gets another code than the person
  types, no second try at one, and no fourth in thirty minutes.
- A sign-in that names another computer's identity is not taken for it, and
  signing it out does not take that computer off.
- A phone that signs itself out comes off every computer. A computer that was
  away while it was signed out takes off what accepting gave when it is back,
  also when another list was begun in between.
  A list that is older or another one, or no answer, takes nothing off.
- Signing out everywhere leaves nobody on the list and nothing that accepting
  gave on any computer. While Connect is away it changes nothing.
- Someone whose sign-in is gone and who is still accepted is shown, and can be
  taken off. Signing out where the list cannot be written says that others may
  still accept it.
- A device taken off on one computer is not added there again by itself.
- A computer paired with a code is not replaced under another identity key until
  the person chooses it.
- Signing out takes off what accepting gave, and leaves what was paired with a
  code.
- A Connect server that swaps the computer's certificate, joins the wrong
  computer, replays bytes, invents a device or presents another device's key is
  refused by the device or the computer. Its recorded traffic holds no
  plaintext.
- Each thing that ends a connection closes one that is open, or that waits for
  its next request, and refuses the next.
- A paired device sends one request after another on one connection, over the
  phone's own TLS on both platforms and the desktop's. When the relay goes away
  without a word, the connection is not used again. A write goes out once, also
  when its connection is lost before the answer.
- With the switch off, an accepted device adds the computer, and no byte is
  carried to it. A device that knew an old address learns the new one.
- A device asks for 1,200 connections in a minute from one network and gets each
  answered. The next one is refused, and another device's there is not.
- A device added again has the access the person last left it with, also after
  the computer signed out and was accepted again. One the person took off there
  stays off, also when it was paired with a code. Signing in again leaves remote
  access and the switch as they were.
- The share service in Connect mode refuses a create without a pass, with a pass
  for another link, and in the older form.
- After a restore through the command, every earlier key and passkey is refused,
  and the lists the same server had are as they were.
- Direct connections work with Connect stopped, and after signing out.
- A headless host is reached through Connect as the desktop app is. The two run
  the host on different runtimes, so the relayed connection is tested on both.
- One account sees and reaches nothing of another's.
- The notification process refuses to start without a push key, answers which
  phones it sends to, and takes no alert with readable words. A sealed alert
  opens with the phone's key for that computer and with no other, on the phone's
  own Swift and Kotlin code too. A second card under one name is refused, an end
  passes the card's limit, a channel is deleted when its card can be on no phone
  and at once when no card started on it, and a limit counts one phone however
  its token is spelt. No answer or log line holds a token, a card's name or
  anything of a request. A computer never falls back to its own keys, or from
  them to a service.
- Live: with the published app's keys on the public service, a computer that
  holds none notifies an iPhone and an Android phone, the alert shows its own
  words on the phone, and a card starts, follows the work and ends with Octant
  closed.
- In the [loopback recovery test](../../apps/server/src/connect/connectReach.smoke.test.ts),
  a synthetic phone already paired with Studio and Office reads from each over
  pinned TLS. Its Studio key cannot open a relay to Office. Connect stops
  after Studio receives a write and before the phone gets the answer. Both
  session renewals fail and Office revokes the phone during the outage.
  After the restart both computers reconnect and the phone's supervisors
  retry automatically. Studio answers with the same device ID and sees the
  write only once. Neither an old session nor a fresh attempt reaches Office
  through Connect. When its direct route returns, Office refuses the phone
  and retries stop for Office alone. Network changes and automatic retries
  on a physical phone still need live verification.
- Live: a phone on mobile data and a laptop on another network each reach two
  computers behind separate routers, with a stream, a file transfer and a
  terminal, across a change of network and a restart of Connect.
- Live: a passkey kept by the system on macOS, Windows, iPhone and Android is
  added on one computer and signs in on another and on a phone. Each browser
  returns to the app, the phone's lock asks in between, and cancelling leaves a
  way to start again.

## Sharing across instances

**Discovery only.** What was decided since, for artifacts, is in [Connect shared
artifacts](connect-shared-artifacts.md), which holds where the two differ. A wants to tell B which gate to use and later ask B to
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

With repository dependencies installed, run these checks from the root.

```sh
bun --no-install docs/design/fixtures/connect-sharing.ts
bun run --cwd apps/server test src/threadShareSnapshot.test.ts \
  src/canvas/canvasPublicShareService.test.ts src/hub/spokeVisitorService.test.ts \
  src/hub/hubVisitorService.test.ts src/connect/connectCircleKeeper.test.ts
bun run --cwd packages/client-runtime test src/connectComputers.test.ts src/connectDeviceCircle.test.ts
```

The [offline fixture](fixtures/connect-sharing.ts) runs today's
[snapshot builder](../../apps/server/src/threadShareSnapshot.ts) and
[public link builder](../../packages/domain/src/canvasSharePolicy.ts) locally.
The unchanged draft and outgoing document both include “Staff only”, the
earlier “Budget 40.”, both gate messages and a Changes block with `+staff only`.
Even the link summary includes the budget and “Pine”. Nothing is published.
The [visitor contracts](../../packages/contracts/src/hubPublic.ts) accept a
read and reject a comment grant or feedback text attached to a read.

The [visitor tests](../../apps/server/src/hub/hubVisitorService.test.ts) run
the hub and owner in memory. After the owner stops a link, the open stream
gets a revocation notice on its next poll and closes before the next edit
reaches it. In a separate trial the standby still holds two grants while
the owner is unreachable. A fresh read fails. When the owner returns, the
stopped link is refused and the other shows the edit, even before the standby
receives the updated grant list.

The [Canvas tests](../../apps/server/src/canvas/canvasPublicShareService.test.ts)
use a stand-in for the share service. An undelivered revocation stays pending
and the host retries it after restart. Personal device removal is a separate
check. The [client](../../packages/client-runtime/src/connectComputers.test.ts)
keeps its pairings when the list is unavailable. When the list returns empty,
it removes the pairing Connect added and keeps the one made with a code.

**Proposed behavior.** The remaining fixture assertions compare simulated
views and edits in memory. They exercise no real sign-in, transport, clock,
provider, billing or storage. They cannot prove isolation or stream teardown
between independent instances.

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
expiry or revocation, including queued updates. Mark retained views stale.
In a separate trial, the west gate message is still waiting when A disconnects
and revokes live at hour 2. B keeps the original pair. When A returns at
hour 24, B can fetch the frozen pair and revision 7. Live stays revoked and
the guest link has expired. Even a read-only viewer can save text or take a
screenshot. Ending access cannot recall those copies.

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

The maintainer decided on 2026-12-27 that Ogard Labs runs one public Connect,
with [phone notifications](#phone-notifications) for the published app, at
`connect.octant.sh`. Whom it lets [sign up](#letting-people-sign-up), and what
must be in place first, stay separate maintainer actions. The
notification process alone needs no account and receives what [its
section](#phone-notifications) says. The rest of this section is about sign-in,
the directory and the relay, and its questions are still open.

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
   [accept](#accept-once) Office, the phone and the laptop by typing the code of
   each on it. Turn [reach](#reaching-a-computer-when-away) off on Office.
   Interrupt the network again. Away from the LAN only Home can be reached,
   through Connect. Show the route. Use it only if direct routes fail before
   sending anything. Never retry a refused identity or a possibly delivered
   write.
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

- **Engineering and operations.** A person can [export and erase their
  records](connect-terms-and-data.md). Back up on day one, unlink a provider and
  delete an account on day two, then restore in isolation. The service that
  deleted the account keeps it deleted. A new one brings it back, and either
  brings back a provider that was unlinked, a profile that was deleted and an
  address that was only taken off the list. Prove that later deletions
  and revocations take effect before serving anyone. Test key loss, outages and
  cancellation during live reads and conflicting edits on independent hosts.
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

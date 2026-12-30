# Connect shared artifacts

This topic specification owns sharing an artifact with another person on the same
[Octant Connect](octant-connect.md): inviting somebody and letting them in, what they may
do, how the files stay locked, and how it ends. It covers **Shared with me** and
**Shared by me**.

[Connect artifact library](connect-artifact-library.md) owns a person's own artifacts on
Connect. [Octant Connect](octant-connect.md#accept-once) owns the signed list of a person's
computers. [Connect allowances](connect-allowances.md) owns how much room there is and for
how many people. [Public links](canvas-public-links.md) stay what they are: a readable copy
for anyone with the link.

The maintainer decided on 2026-12-28 that an artifact can be shared with named people,
that the owner lets in each new one, that Octant sets no most number of them, and that a
link that needs no account stays for viewing only.

## What it gives

- **One artifact, some people.** The owner chooses for each person: **Can view** or **Can
  edit**. Nothing else of the owner's can be opened with it.
- **Whoever runs the service cannot read it.** That holds for Ogard Labs' and for one the
  person runs, and it is the same program. [Threats](#threats) says what it takes to get
  around that, and what a person can do against it.
- **It works while the owner's computers are off**, apart from letting somebody new in.
- **It needs no sync.** A person can share one artifact and keep the rest of their
  library off the service.
- **The owner's artifact stays the owner's.** Nobody it is shared with can delete it, let
  others in or change what others may do.
- **It takes the owner's room**, whoever wrote the files. Receiving takes none.

## What a person sees

Anna shares, Ben receives.

**Sharing.** In an artifact, **Share › With a person…**

1. Anna picks somebody she shares with already, or **Copy an invitation**.
2. She chooses what they can do. **Can view** is chosen beforehand.
3. The first time she shares an artifact, she sees it as it will leave, with what is
   [taken out](#what-goes-along) named. The dialog says that everybody it is shared with
   can see the names of the others and every version from now on, that they can copy what
   they read, and that what they give their own agents goes to their own AI provider. For
   somebody who is added later it says that they also see the versions that are kept from
   before.
4. When somebody uses the invitation, each of her computers asks: **Ben (ben@example.org)
   used your invitation. Let them in?** The answers are **Let in** and **No**.
   There is also a [number to compare](#a-number-to-compare). Comparing is up to
   her, unless Octant asks for it.

_Hard line protected:_ an invitation alone opens nothing. It can be forwarded, and only
Anna knows whom it was meant for.

**Receiving.** The invitation is a short message with a code in it. Ben copies it and
pastes it in **Artifacts › Shared with me**.

1. When he is not signed in to that Connect, Octant says which one it is and offers to
   sign in. An invitation gives nobody a place on the service. Where sign-up is closed or
   has a waiting list, Octant says so.
2. Octant says who wants to share, by the name she wrote and the address the service gives
   for her, and not what. It says that the others will see his name, and that what he writes
   becomes Anna's too. **Ask to be let in** sends his name and address to her.
3. Once she lets him in, the artifact stands in **Shared with me**, with its title, who
   shared it, what he can do and when it last changed.
4. What Anna shares with him later comes there by itself, with no new invitation, for as
   long as she shares something with him.

**Taking it away.**

- **Remove from Shared with me** takes the artifact, its files and its keys off all of
  Ben's computers. Anna sees that he left, and her artifact is as it was. To share that one
  with him again takes a new invitation. **Leave everything from Anna** does it for all of
  them.
- **Stop sharing with Ben**, or **Stop sharing** for everybody: they get nothing newer and
  Octant takes it off their computers. The dialog says that what they have read or copied
  cannot be called back.
- **Keep a copy** makes an artifact of Ben's own, with no tie to Anna's.
- **What Ben wrote** stays on the computer he wrote it on for 30 days: the last version he sent,
  and what he had not sent yet. He keeps it as a copy or throws it away. That holds when a share
  ends, and also when others have written so much that his version is no longer among [those that
  are kept](#the-book).

_Rationale, at once and not after some days:_ the owner's artifact holds what was shared, and what
others wrote as soon as [one of her computers took it in](#editing). When somebody ended a share by
mistake, or a thief did, sharing again brings that back, and each writer still has their own.

**Turning it off.** Whoever runs the service turns sharing between people on, with
`octant-connect sharing on`. It starts off. Turning it off again takes no new shares,
invitations, people or versions. What is shared can still be read, left and ended.

**Only in a window on a computer.** Inviting, letting in, changing and ending are done there,
and Octant gives an agent no tool for any of it.

_Rationale:_ this is the rule for [the library](connect-artifact-library.md#where-it-appears).
A paired browser or an agent could otherwise hand a person's work to somebody.

## The same service, and only that

- An invitation belongs to one Connect address, and both have to be signed in there. It
  makes no difference whether Ogard Labs or somebody else runs it. Services do not talk to
  each other, and one that a person runs contacts no other.
- A computer is signed in to one Connect at a time. When the invitation is for another,
  Octant says so, and that what the person shares and is shared on the present one waits
  until they come back.
- **Nobody can look anybody up.** No request answers whether an address has an account.
  Anna sends the invitation herself, and later shares go to people she has met this way.
- **An older service** does not know any of this. Octant says that it is older, and changes
  nothing.

## How it is built

**Each shared artifact is a share, and each share has one book.** The book is a list of
signed entries, numbered from 1. They say who is in, what each person may do, which key
locks what is written from then on, and which versions there are. The service fills one
place at a time, and takes an entry only when it names the last one before it. So there is
one order that everybody goes by. What somebody wrote before they were let go is told from
what came after by its place, and by nothing else.

Beside the book lie locked files: the text of each version, and what it shows. The book
names each by its digest.

**One set of rules reads the book everywhere.** The service checks each entry against what
those before it say, before it takes it. Every computer checks the same again when it reads,
and believes nothing because the service says so. An honest service has no entry that a
computer would refuse. A computer that finds one all the same stops there and says that the
service gave it something wrong.

**The first entry says which rules hold,** by a number. They say which entries there are and what
each holds, who may write it, what makes a version one that can be used, and how many are kept. A
share keeps the rules that it began with, so nobody with a newer Octant can bring in something that
the others cannot read. Where an Octant does not know the number, it says to update.

_Rationale, one book and not a row for each computer as in the library:_ a library's rows
have no order between them, so its computers work out how far the row of one that was taken
off counts. That is right for one person, whose computers are often away from each other for
long. Among several people who come and go, with rights that change, it takes a rule for every
pair of them, and two of those rules soon disagree. A share needs its service at hand
anyway. What a false service can do with a book is to hold back its end, [and no
more](#threats).

### A card

Each computer has one **card** for all shares: a key it signs with and a key it receives
keys with. Its name is the digest of both. The private halves are kept [as the library's
are](connect-artifact-library.md#the-keys), so a computer without a credential store cannot
take part.

- **When it makes one:** when it first shares or answers an invitation, or hears that its
  account is in a share. It makes a new one after each time that it was accepted on the
  signed list, and when it lost the private half.
- **It states its card** with its host identity key, in a text that names the list entry that
  let the computer in and those of its person's others that it [knows](#whom-a-computer-goes-by).
  When it knows one more, it states the same card once more. The service takes that from this
  computer alone. It hands it to the person's own computers and to nobody else.
- **Others see two keys**, and in a book which of them are one person's.

_Rationale, not the signed list itself:_ a person's list says which computers and phones they
have, when each came and who let it in. None of that is needed to share an artifact.

### Whom a computer goes by

A computer reads a book only when something other than the service's word says that it is
the right one:

1. **It began the share**, or it answered an invitation to it. The
   [offer](#an-invitation) names the digest of the first entry.
2. **One of its own person's computers let it in.** The entry with its card in it is signed
   by a computer that it knows.
3. **Its person is a guest there, of an owner that it has met.** One of the entries is signed as
   the owner's by a card that is in as the owner's in another share, where this person is a guest
   and which this computer goes by. A share that ended less than thirty days ago, as this computer
   heard it, still counts for this, with the cards that were in at its end.

Each entry names the digest of the one before it, so one that is signed vouches for all of
them. Nothing is shown of a share that none of the three holds for. A false service can make
up an Anna, and this is what stops it.

- **A computer never takes a share for its own person's** by the third rule. So nobody whom Anna let
  in can begin a share in her name.
- **It has to be a card that is in now.** So a computer that Anna took off begins nothing in her
  name, and Ben finds what she shared from it before, since one that is still in has written there
  since.
- **Two guests of one share have not met.** Each has met the owner alone.
- **Knowing one of its own person's computers** is what it is in [the
  library](connect-artifact-library.md#whom-a-computer-knows): the two matched eight digits, or
  one that it knows says so. That one does it in a key file, beside its card, or by an entry that lets
  the other in. So three that were accepted one on the other all know each other, and some that only
  know each other prove nothing. What a computer knows it keeps.
- **What stands beside a card counts only while its computer is in** on the signed list. Nobody can
  say later whether it was written before that computer was taken off.

### The book

| Entry     | Says                                                                                                                                                                                                       | By whom                                               |
| --------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------- |
| `open`    | Which rules hold, the cards of the owner's computers, a mark by which these find the artifact among their own, the first key, the owner's name, locked, and which share it [goes on from](#beginning-anew) | A computer of the owner's. It is entry 1              |
| `give`    | A new person by number, what they may do, their cards, which answer it follows, and their name, locked                                                                                                     | A computer of the owner's, when no new key is due     |
| `right`   | What a person may do from now on                                                                                                                                                                           | A computer of the owner's                             |
| `admit`   | More cards of the signer's own person                                                                                                                                                                      | Anybody who is in                                     |
| `drop`    | Cards of the signer's own person that are out                                                                                                                                                              | Anybody who is in                                     |
| `end`     | A person is out                                                                                                                                                                                            | A computer of the owner's                             |
| `left`    | The signer's person is out                                                                                                                                                                                 | A computer of somebody it is shared with              |
| `key`     | A new key, and the earlier ones locked with it                                                                                                                                                             | A computer of the owner's or of somebody who can edit |
| `version` | A version's file, what it brings along and what it shows                                                                                                                                                   | The same, when no new key is due                      |
| `close`   | The share is over, and which one goes on from it                                                                                                                                                           | A computer of the owner's                             |

- **A person has a number** in each share: the owner 0, and the others from 1 in the order
  they were given it. Somebody who is let in again later is a new one.
- **A card is in once at a time**, for one person, and a person has at most 20 of them in. The
  service lets an account be one person at a time in a share, so nobody can be let in twice.
- **Dropping a person's last card** is the same as leaving, and for the owner the same as
  closing. Nothing comes after a share is closed.
- **A new key is due** after an `end`, a `left` and a `drop`. No version and no `give` is taken
  before it is there. So the next computer that has something to send makes it, and one that has
  nothing to send does nothing. Letting in one's own computers does not wait for it.
- **Several entries can be sent as one run**, such as a new key and the version that needed it. The
  service takes all of them or none.
- **A version has no name but its place** in the book, so no two can have the same one.
- **The newest fifty versions are kept**, with what they show. Older ones go from the service
  and from everybody the artifact is shared with. That can be less than an hour of work, and the
  list of versions says so. The owner's artifact keeps all its own. The owner's last one stays also
  when it is older than those, since what was taken out of the artifact is put back from it.
- **The time in an entry** is what the signer's clock said. The service takes none that is further from its
  own than any request may be. It is shown and decides nothing.

### The keys of a share

- **A version and a name are locked with the present key.** Keys are numbered. The entry that begins
  one holds a digest that only that key has, so one key cannot be passed off as another.
- **Each computer that is in gets the present key sealed to its card.** These seals lie loose
  beside the book. Whoever adds an entry that needs some sends them with it: for `key` one
  for each card that is in, and for `open`, `give` and `admit` one for each new card. The
  service refuses the entry when one is missing, and hands each computer its own alone.
- **Whoever has the present key can open everything that is kept.** The entry that begins a
  key also holds, locked with it, every earlier one that is still needed: for a version that is
  kept, and for the name of somebody who is in or wrote one. What its writer did not have itself
  stands there as zeros.
- **A seal that does not open to the key that the book means** is no use, and the computer that got it
  knows. It says so, and any other that is in and has the key can seal it once more. The service keeps
  one from each of them, so a wrong one never stands in the way of a right one. The computer tries all
  of them, and the owner is told whose were wrong.
- **An owner's computer that got a wrong one** begins a new key at once, and one of somebody who can
  edit does so when it has something to send.
- **A key that none of the owner's computers has is lost.** It stands as zeros from the next key on,
  what was locked with it cannot be used, and it keeps nobody from coming in.

_Rationale, seals outside the signed entries:_ whom a key is sealed to is not for the service
to decide, and the entries say it: the cards that are in. What it could do with a loose seal is
hand out a wrong one, which the digest shows, or none, which it can do with everything.

### The files

- **A version's file** holds the artifact as it [goes along](#what-goes-along) and a list of what it
  shows. When one of the owner's computers made it, it also holds a mark by which the others find the
  version among their own. It is compressed, filled up to a fixed size and locked as [a file of the
  library](connect-artifact-library.md#a-locked-file) is, with the same largest sizes.
- **What it shows** is cut into pieces as [there](connect-artifact-library.md#what-an-artifact-shows),
  each a locked file, the last one filled up too. The book gives each thing a number when a version
  first brings it, and every version says in the open which numbers it shows. So a thing is sent once,
  and is kept for as long as a kept version shows it.
- **Only the owner's computers bring things.** Somebody who can edit can move, copy and delete
  the pictures that are there.
- **The entry that brings a thing holds a digest of its description:** which content it is, how long,
  and the key it is locked with. Every version repeats the description of what it shows, and it has to
  make that digest. So nobody can put something else in a picture's place for those who come later.
- **What is small comes with the version**, up to 8 MB. When there is more, or something is not at
  hand yet, the version goes first, and the picture's place says that it is not here yet. When the
  owner's computer has sent the rest, the next version names it. That is one with the same text when
  nobody has written meanwhile.
- **A file is sent before the entry that names it.** One that no entry names within a day is
  dropped. A file that has to be sent again is the very same. What has changed since is locked anew.

**Which version stands.** It is the last one that can be used. One that cannot is passed over, and the
artifact says whose it was. That is one that does not open, is not in its one form, has something in it
that [does not go along](#what-goes-along) or that Octant's own checks of an artifact refuse, or whose
list of what it shows is not the one in the book.

- **When the last one cannot be used**, an owner's computer sends the one before it again. So it takes
  nobody's changes away to write something broken.
- **A version in a newer artifact format** than this Octant knows is not broken, and Octant says to
  update. This computer then sends nothing over it, but the owner can go back to an earlier one.

### A person's own computers

- **A computer that is in lets in the others of its person's that it knows**, as soon as their
  cards are at the service. So Ben opens on his laptop what he was given on his desktop. When the
  only one that is in is off, the other one says that it waits for that one.
- **Where the two do not know each other**, and no third one tells them, waiting does not help. Each
  says which two they are, and what does: sign one of them out, and accept it on the other with eight
  digits.
- **It also drops them.** Each time it looks, it reads the book, then its person's cards and then
  their signed list. It drops a card whose statement names an acceptance that is over, and one that
  the same computer has stated a newer one for, whoever let it in. So a computer that was signed out is
  out of every share. A card without a statement is let be, since the service may have lost it, and the
  person sees that there is one.
- **Somebody at a stolen computer that is in** can drop the others first. Each of those says so.
  For a guest it helps to tell the owner, who ends it and invites again. An owner takes the
  computer [off the signed list](octant-connect.md#signing-out-losing-a-device-and-starting-over).
  An honest service then gives it nothing more, and stops the share when another of the owner's
  computers [asks it to](#when-it-ends).
- **What it did before stays, and is shown.** Beside each person stands which computer let them in or
  last changed what they may do, when that computer is off by now. An invitation that it could read ends
  with it.
- **A list that was started over** has none of the cards that are in. It is the same: the owner
  shares anew, and a guest is invited again.

_Rationale:_ somebody in a person's mail can start their list over, and somebody at a stolen
computer can take the others off, sign out and in, and begin a new one. Taking the new list on
the service's word, or on that computer's, would hand them everything that was shared with that
person.

### An invitation

The invitation is a message to send in any way the person likes. It says who invites, how to
paste it, where to get Octant, and holds a code: the Connect address and 32 random bytes, with
four characters that show a mistake in copying. From the random bytes come a name, which the
service is told, and a key, which it is not.

_Hard line protected:_ the code is never in an address that a browser opens, and no page
asks for it. A page behind a link would come from the service, which could read the link
there, stand between the two and read everything they share. Pasting costs a few seconds,
once for each person. The code is written so that no mail or chat program makes a link of it.

1. **The offer.** The share is begun first, with its first version. Anna's computer then leaves an
   offer under that name, locked with that key: which share, the digest of its first entry, what
   Ben may do, its own card, the name she goes by, and until when. It is signed by the card. The
   random bytes are sealed to her other computers that are in, so any of them can go on.
2. **The answer.** Ben's computer opens the offer and checks it. When he asks to be let in, it
   sends an answer locked with the same key: the digest of the offer, its own card and his name. It is
   signed by his card. The service adds the address of his account beside it.
3. **Letting him in.** Anna's computer opens the answer and checks it. On her yes it adds a `give`
   that names the answer's digest. The service refuses one whose cards are not of the account that
   sent that answer. Ben's computer takes the share when the `give` with its card names its own
   answer and the first entry is the one from the offer. It then lets his other computers in.

- **One invitation is for one person.** It ends when somebody is let in by it, when Anna takes it
  back, or after seven days. The service takes one `give` for each, so two of her computers cannot let
  in two people by one. Each account answers it once, at most twenty in all. One that got a **No** is
  told so and cannot ask by it again, and the service takes no `give` for that answer any more.
- **The address is the service's word**, and the name is what Ben wrote. The question says so. The
  others in the share see the name as Anna's computer passed it on.
- **Without an invitation** Anna can give another artifact only to somebody whose cards are in a
  share of hers. She gives it to the cards that are in there. The service refuses any other card, and
  any for a share that Ben left himself. So when the last share that she has with him ends, they need an
  invitation the next time, and the dialog says so before. What Ben shares with Anna takes an invitation
  of his.

_Rationale, no list of people one has met:_ keys go out of date. The cards in a share that is open
are kept right by the computers of whoever they belong to.

### A number to compare

Somebody who reads the invitation on its way, and works together with the service, could answer
it under Ben's address, and stand between the two from then on. A number rules that out.

- **Each card has a number** of twenty digits, worked out from its two keys alone. The question on
  Anna's computer shows Ben's and hers, and so does Ben's once he has asked. When both show the same two,
  nobody is in between.
- **They can be compared at any time**, by phone or by a photo of the screen,
  before Ben is let in or later, and nobody has to unless Octant asks for it.
  The list of people in a share shows them.
- **Octant asks for it** when the address is one that this computer has seen with another card. It says
  that this is somebody they know at a computer they do not know, and **Let in** waits until the person
  says that the numbers are the same. For the one who is invited it is the same, before **Ask to be let
  in**.

_Rationale, the owner's yes and no digits by default (maintainer decision, 2026-12-28):_
the code already ties the two computers together by a secret the service does not have.
What is left is that it reached somebody else, and Anna sees who asks. Comparing takes a call
for every person, so it is for what matters more.

_Rationale, twenty digits and not eight as when [accepting a computer](octant-connect.md#accept-once):_
eight are enough only when both computers exchange a hidden half at the same moment. These two people
are seldom at their computers together. A number that stands still has to be so long that nobody can try
keys until one has it.

### When it ends

- **A signed `end`, `left`, `drop` or `close`** ends it for whoever it names as soon as their
  computers read it. They delete the files, the keys and what they had worked out from them, apart from
  [what was written there](#what-a-person-sees). Somebody who is out can still read the book to the entry
  that says so, and no further.
- **Before it signs a `close`**, a computer with the artifact reads the book to its end and takes in what
  stands. One that cannot, because the artifact is not there or its thread is in Plan, says whose changes
  the artifact may lack, and keeps that version for 30 days as [its own work](#what-a-person-sees) is kept.
- **A share that nobody is in** and nobody has been invited to for a day is closed by the owner's
  computer.
- **Deleting the artifact** for good, or its thread or Project, closes the share. The question names how
  many people lose it. When the service is away, the artifact goes at once and the `close` is sent as
  soon as it can be.
- **Without a signature** nothing is deleted anywhere. When the operator closed a share, the
  owner's account is gone or the owner asked the service itself to stop it, the files go from the
  service. The others are told that it is no longer kept there. They keep what they have and can
  keep a copy.
- **The service can be asked without a book**, by any computer on the account's signed list: an
  owner stops a share that none of their computers can sign for any more, and a guest asks to be
  out of one. The owner's computers then sign the `end`, as they do for somebody whose account is
  gone.

### Beginning anew

An owner's computer can go on with a share in a new book. It begins one that says which it goes on from
and up to where, sends the version that stands, and gives it to everybody who is in the old one, with the
same cards and the same right. Then it closes the old one, and that says which one goes on.

- **Nobody needs an invitation**, since each still has the old share in common with the owner while they
  are given the new one.
- **For the others** the one takes the other's place. What they wrote after the place where it goes on
  from, and what they had not sent, is a change that has not been sent yet in the new one.
- **It is for two things:** a book that is [full](#what-the-service-does), and a restore.

**After a restore.** A service that was put back from a backup lacks the newest entries. It does not
know who was let go since. So it holds every share that came from the backup: such a share can be read,
and takes nothing but its `close`. Somebody who wants to be out of it [asks the
service](#when-it-ends). The owner is asked once for all of them whether to go on, with each artifact
and who is in it, as that computer's own copy of the book says. On a yes each is begun anew. Somebody who
came in after the backup was made is not known to the service, and the question says that they have to be
invited again.

- **A `close` counts** from the owner's card also when the book on this computer goes on further than the
  one it was signed on.
- **A share that is over** is remembered by its name alone when its book is gone. So no backup opens it
  again.

_Rationale, not handing in what was lost:_ the entries that are missing are on some computers, but nobody
can say whether those are all. Whoever was let go in between could write on the older book first, and
people who had not heard of it would go on with them. The owner knows who should be in.

### Exact forms

Names and the parts after them are joined by `|`, digests are SHA-256 in lowercase hex, keys and
signatures have the one written form that [the library](connect-artifact-library.md#exact-forms)
gives them, and every text is [canonical](artifact-format.md#canonical-text).

| What                                        | Made with                                                                                | Name and parts                                                                                                                                                       |
| ------------------------------------------- | ---------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| A card's name                               | SHA-256                                                                                  | `octant/share-card/v1`, the signing key, the receiving key                                                                                                           |
| The statement of a card                     | Host identity key                                                                        | `octant/share-card-of/v1`, the digest of the list entry that let the computer in, a number, the card's name, and those entries for each other computer that it knows |
| A card's number                             | PBKDF2 with SHA-256 over the card's name, 65,536 rounds, 16 bytes, modulo 10²⁰           | `octant/share-number/v1` as salt                                                                                                                                     |
| An entry                                    | Signing key of the card, Ed25519                                                         | `octant/share-entry/v1`, the digest of its text                                                                                                                      |
| Which key it is                             | 32 bytes from the key                                                                    | `octant/share-key/v1`, share, number of the key                                                                                                                      |
| A key, sealed to a card                     | ECDH with a key made for this seal, then AES-256-GCM with a random nonce                 | `octant/share-seal/v1`, share, number of the key, the public key it is sealed by, the card's name                                                                    |
| The earlier keys                            | AES-256-GCM under a key from the new one, random nonce                                   | `octant/share-ring/v1`, share, number of the key                                                                                                                     |
| A person's name, filled up to 256 bytes     | The same, under the present key                                                          | `octant/share-words/v1`, share, number of the key                                                                                                                    |
| A version's file                            | AES-256-GCM under a key from the present one with 32 random bytes as salt, nonce zero    | `octant/share-text/v1`, share, number of the key                                                                                                                     |
| A thing's description                       | SHA-256                                                                                  | `octant/share-thing/v1`, share, the digest and size of its content, its own 32 random bytes                                                                          |
| A piece of a thing                          | AES-256-GCM under a key from the thing's own random bytes, nonce zero                    | `octant/share-piece/v1`, share, which piece it is                                                                                                                    |
| The mark of the owner's artifact            | SHA-256                                                                                  | `octant/share-artifact/v1`, share, the artifact's id                                                                                                                 |
| The mark of a version of the owner's        | SHA-256                                                                                  | `octant/share-own-version/v1`, share, the version's id                                                                                                               |
| The id of a version that was taken in       | The first 16 bytes of a SHA-256, written as an id                                        | `octant/share-taken-in/v1`, share, the digest of the entry                                                                                                           |
| The id of two versions put together         | The same                                                                                 | `octant/share-merged/v1`, share, the ids of what both were made from, of the first and of the second                                                                 |
| An id or a path that points home            | The same                                                                                 | `octant/share-place/v1`, share, the artifact's id, what kind it is, what it was                                                                                      |
| An invitation's name of 16 bytes, its key   | From the random bytes                                                                    | `octant/share-invitation-name/v1` and `-key/v1`, the Connect address                                                                                                 |
| The offer, the answer                       | Signing key of the card, then AES-256-GCM under the invitation's key with a random nonce | `octant/share-offer/v1` and `octant/share-answer/v1`, the invitation's name, the digest of the text                                                                  |
| The random bytes, sealed to an own computer | As a key                                                                                 | `octant/share-invitation-seal/v1`, the invitation's name, the public key it is sealed by, the card's name                                                            |

- **An entry** is a text with its format (`octant.share-entry/1`), the share's name of 16 random
  bytes, its place, the digest of the one before it, the time, the card and what it says. The digest
  of the first one's predecessor is zeros. Its signature lies beside it.
- **A file's name** is the digest of all of its bytes. It begins with `octshr/1`, and a version's has
  its salt after that. What is inside a version's file has a length before it, and zeros after it up to
  the library's sizes. A piece is locked as it is, and the last one of a thing has zeros after it.
- **A nonce of zero** stands only where a key locks one text ever. So a version that did not get
  through goes again as the same bytes, and any other gets a salt of its own. A thing whose content is
  another gets random bytes of its own.
- **What a version shows** stands in its file with the name that the artifact calls it by, its number in
  the book and its description. So whoever can open the version can open what it shows, and a new key has
  nothing to do with it.
- **The four check characters** of a code are the first 24 bits of a digest over
  `octant/share-invitation/v1`, the address and the 32 random bytes.

## What goes along

What leaves is the artifact as it can be read and worked on, and nothing of where it was made.

- **Taken out:** the Project, the thread and the computer it was made on, what or who wrote the
  versions before, the list of sources, how it was asked to be presented, and where a design system
  came from.
- **What points home loses its meaning.** Each id of a source, another artifact, a thread, a file or a
  picture, and each path in the Project, is swapped for one that says nothing. It is worked out from the
  share, the artifact and what it was, so the same place always gets the same one, and nobody who does not
  have the artifact's id can test a guess. Others see such a link as its words, and a picture by its content.
- **Put back for the owner.** What others wrote comes back with the owner's own ids and paths, wherever they
  moved or edited what was around them. What was taken out comes back from the last version of the owner's
  before it in the book, and what that one does not know, such as a picture in a version somebody went back
  to, from the owner's earlier ones there.
- **Everything else in it goes along,** more than with a public link: a presenter's notes, the formulas and
  hidden rows of a sheet, and answers that were chosen beforehand. The dialog says so.
- **What it last showed stays.** A block that was drawn from a source is sent as what stood there. A
  picture that was not kept is sent as its description.
- **Not shared:** an artifact with an action block, as with a public link, and one that the [share
  filter](artifact-format.md#share-filter) stops. When a later version gets one, it does not go, the
  last one that did stays, and the artifact says what holds it back, and which block. The filter is the
  same as for sync, on the way out.
- **It begins with the version that is shared.** Older ones stay with the owner, since they
  may hold what was removed since.
- **Pictures, videos and fonts** go along as [in the
  library](connect-artifact-library.md#what-an-artifact-shows), whether the library is on or not.
- **Names of the others** are seen by everybody in the share. Their addresses are shown to the
  owner, and the owner's to them.

**What others write becomes the owner's too.** It goes into the owner's artifact as it arrives, and
from there into the owner's library, folder or bucket like every other version. So it is there after
the share is over and after a recovery. Ben is told so before he asks to be let in.

**What others write is checked like what an agent writes.** It has to be a whole artifact of a known format,
within every size that Octant sets, with nothing in it that would act. Otherwise it is [passed
over](#the-files), on every computer alike.

## Editing

- **Can edit.** Ben's change is a new version with his name on it, and everybody gets it. The
  owner and those who can edit can go back to an earlier one, which is a new version too.
- **By hand it needs no thread.** A shared artifact opens on a page of its own, where Ben reads it
  and changes it. It is in no Project of his. What he cannot do there is left out: comments, choices
  that write an answer, running a prototype with the network, exporting, sharing on and everything an
  agent is asked for. Anna changes hers where it is, in the artifact. The page shows her what is shared,
  with whom, and who wrote what.
- **A change is sent** after ten seconds without another, two minutes after the first one at the
  latest, and by one computer once a minute at most. Only the newest goes. So not every version on
  the owner's computers becomes one in the share.

**Two changes at once are put together by block.** A version is always made from the one before it
in the book. When somebody else's came first, the computer compares both with the one that its own was
made from, which it keeps for as long as something waits to be sent.

- A block that only one of them changed is taken from that one. The same change by both counts once.
- Where both changed it, both stay, first the one in the book. Of a text only the paragraphs that both
  changed stand twice. The second one's id is worked out from the first one's and what is in it.
- A block that one deleted and the other changed stays, as it was changed.
- The order is the one in the book, unless only the other moved something.
- Where the two cannot stand in one artifact together, such as two decks of the same slides, the one in
  the book stays.
- The person whose computer did this is told which blocks stand twice, and which change of theirs is not in
  it. Nobody has to choose between two versions.
- When no artifact comes of it that Octant can take, the one in the book stands. The other stays where it was
  made: Ben's as [his own work](#what-a-person-sees), and Anna's as an earlier version of her artifact.

**The owner's artifact and the share are two.** Each of the owner's computers that has the artifact
does the same with it, and what comes of it does not depend on which one did it:

- **Out:** a version that was made in the artifact goes to the share, unless what stands there says the same
  already. The mark in its file tells the owner's other computers which version it is. One that came from the
  share is never sent back to it.
- **In:** what somebody else wrote becomes a version of the artifact, with an id worked out from its place in
  the book. What it follows, what is put back and when it was made come from the book too. So two
  computers that take in the same one make the same one.
- **A version by another of the owner's computers** is not taken in from the share. It comes as the artifact
  itself does, by the library, a folder or a bucket. Until it is there, this computer waits, since it cannot
  put back what it does not have, and says that its artifact is behind and which computer has the newer
  one.
- **A computer without the artifact** lets people and its person's computers in, shows the share and ends it. It
  takes nothing in and sends nothing.
- **While the artifact's thread is in Plan**, nothing goes either way.
- **It goes nowhere else by itself:** not to Ben's library, folder or bucket, and not to a public
  link. For that he keeps a copy. The [mirror to a
  folder](artifact-replica-sync.md) leaves an artifact out once somebody else has written in it, and
  says why, since what lies there as a file has no [mark](#what-reaches-agents).
- **Not live.** Nobody sees another's cursor, and a change shows when it is a version.

## What reaches agents

Text by somebody else can be written to steer an agent. This holds for Ben with Anna's
artifact, and for Anna with a version by Ben.

- **It enters no thread by itself.** No tool lists, reads or changes what is shared with a person.
  Ben can keep a copy and use that. It goes in as [outside
  content](artifact-replica-sync.md#artifact-sync-publish-and-pull), which marks the thread.
- **An artifact of Anna's in which somebody else has written** keeps a mark from then on. Every thread is
  marked when an agent there reads it, the one it belongs to included, and also after a person cleared that
  thread before. A later version of her own keeps it.
- **On her other computers** it needs no mark of its own. A version that comes there from another computer marks
  whoever reads it, whoever wrote it.
- **Nothing another person does starts a turn**, answers an approval or runs an action. A
  routine does not start by it.
- **What runs, runs closed in.** A design or prototype that somebody else has changed runs
  when it is opened, in the same container as every other, with no network. What the person
  allowed before a change by somebody else is asked again.

## What a computer keeps

Shares lie in a store of their own on each computer, apart from the event journal and from the
person's own artifacts: the books, the locked files of the versions as they came, what those show once
it has been fetched, what was written here for as long as [it is kept](#what-a-person-sees), and the keys
(including attachment keys for drafts, last-sent versions and kept work), [kept as the library's
are](connect-artifact-library.md#the-keys). The text of a version is fetched at once and what it shows
when it is opened — with one bounded exception for locally authored guest work: once a guest saves a
draft, their computer pins already-cached media and fetches small missing media referenced by that
draft in the background up to an 8 MB aggregate budget per snapshot (respecting the 1 GiB free-space
reserve), while larger media stays on demand with an explicit **Download media for offline use** option.
Cached attachment pieces and decoded videos for active shares are pruned alongside version history
whenever older versions roll past the newest 50.

When a share ends or edit access is removed before large or offline media was fetched, kept work
preserves the person's text and every verified piece already on this computer. Ordinary **Keep a copy**
remains atomic and refuses to drop declared media silently; for kept work with missing files, the person
is shown what is missing and can choose **Keep a copy without missing media**, which replaces missing
pictures and videos with inert placeholders, falls back safely for missing fonts, preserves outside-content
marking and disabled prototype networking, and leaves the original 30-day kept work intact.

## What the service does

It keeps the books and files, and hands them out. On every request it works out who is asking [from
the signed list](octant-connect.md#what-a-sign-in-that-waits-may-do), and which card is that
computer's own.

| Request                         | Who may                                                                                               | What it checks beside the [rules of the book](#the-book)                                                                                                                                                                                                                       |
| ------------------------------- | ----------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Hear what there is              | A computer that is in on its person's list                                                            | Nothing. It is told of its account's shares, invitations and cards, and of an address only the owner's or, as the owner, those of the others                                                                                                                                   |
| State a card                    | The same, for itself                                                                                  | The statement, that it names the entry that let this computer in, that its number is higher than any for that entry, and that no other account states the same card                                                                                                            |
| Read a book, a file or a seal   | A computer whose card is in, each its own seals. Once it is out, the book alone, to where that stands | Nothing                                                                                                                                                                                                                                                                        |
| Add to a book                   | A computer whose card signs                                                                           | That the files are there, that a seal is there for each card that needs one, that new cards are of the account they are said to be of and why they may be given it, the [room](connect-allowances.md), the number of people, and that the share is not [held](#beginning-anew) |
| Send a file                     | A computer whose card is in, of the owner or of somebody who can edit                                 | Its size, the room and the limits below                                                                                                                                                                                                                                        |
| Say that a seal is wrong        | A computer whose card is in, of its own                                                               | Nothing                                                                                                                                                                                                                                                                        |
| Seal the present key once more  | A computer whose card is in                                                                           | That the card it is for is in and has asked. One from each                                                                                                                                                                                                                     |
| Make or take back an invitation | A computer of the owner's whose card is in                                                            | The limits below                                                                                                                                                                                                                                                               |
| Open an invitation, answer it   | A computer that is in on its person's list and says its name. To answer, it has stated its card       | That it is not the owner's own, that the account is not in the share already, and the answer's first time for it                                                                                                                                                               |
| Stop a share, or ask to be out  | A computer that is in on the list of the owner, or of the guest                                       | Nothing                                                                                                                                                                                                                                                                        |

- **It says that something is new** as for the library, and with nothing about what. It says so to a
  computer that has told it that it knows about shares.
- **Off until the operator turns it on,** with `octant-connect sharing on`. While it is off, it takes no
  `open`, `give` or `version`, no file, and no new invitation or answer. All the rest goes on, so everybody
  can still read, leave and end.
- **A share that is closed** drops its files at once and keeps its book for 90 days. A person who was
  away for longer hears from the service alone that it is over, and [keeps the
  copy](#when-it-ends).
- **Backups** are as for [the library](connect-artifact-library.md#backup-and-restore), with the files in a
  folder `shares` beside `library`. A restore adds the shares that are missing, [holds
  them](#beginning-anew), and opens none that was closed. A share that is there already stays as it is, and
  no invitation comes back.

| Limit                                                                     | At most                                                                                                                              |
| ------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------ |
| People an account shares with                                             | As its [allowance](connect-allowances.md) says. Octant sets no number of its own (maintainer decision, 2026-12-28)                   |
| Open shares of one account, those it gives one person, and those it is in | 500, 200, and 2,000                                                                                                                  |
| Computers of one person in a share, and new ones in a day                 | 20, and 10                                                                                                                           |
| New invitations of one account in a day, and open at once                 | 20, and 50                                                                                                                           |
| Books kept of one account's shares, those that are over among them        | 10,000                                                                                                                               |
| One file, and all files in one account's shares                           | 4 KB to 7 MB, and 200,000                                                                                                            |
| Files one person other than the owner sends in a day, and new keys        | 1,000, and 50                                                                                                                        |
| Times in a day that one computer says of a share that no seal opens       | 50                                                                                                                                   |
| What others wrote, in all of an owner's shares                            | Half the owner's room, and one person an eighth                                                                                      |
| Entries in one book                                                       | 50,000, and a quarter of them by one person other than the owner. An `end`, `left` and `drop` fit up to 60,000, and a `close` always |

- **What many people cost.** After somebody goes, the next computer that writes seals the new key to
  each that stays, at about 250 bytes for one. That is half a megabyte for 1,000 people with two each,
  and a reader checks the book once from its start. So a share works with thousands of people and is
  at its quickest with tens. For many who only read, a [public link](canvas-public-links.md) costs
  nothing of this.
- **When the owner's room is full**, new versions, keys and people wait on the computers that made or
  wanted them, and nobody who can only view gets to edit. Everybody who can edit is told. The entries of a
  book count as room too.

  _Hard line protected:_ full room never keeps anybody from ending something. An entry that takes away a
  person, a computer or a right, lets a person's own computers in, or closes the share is taken however full it is.
  They are small, and the limits above keep them few.

- **A full book** takes no more versions. The artifact says so when nine tenths of it are used, to the
  owner and to a person whose quarter it is. The owner [begins it anew](#beginning-anew), or lets that
  person go. At one version a minute a book lasts for more than 800 hours of work.
- What somebody reads counts toward [their own
  share](octant-connect.md#reaching-a-computer-when-away) of what the service carries.

**Misuse.** Whoever runs the service cannot read what is shared, and so cannot look for misuse.
**Report…** in a shared artifact shows whom to write to — which the operator sets with
`octant-connect report-to <contact>` (or `OCTANT_CONNECT_REPORT_TO`) — and what the share is
called at the service. It sends nothing by itself. The operator can end a share by that name, with
`octant-connect stop-share`, turn sharing off for the whole service, or block the account.

### What the service keeps

| Kept                                                                                                               | Until                                                            |
| ------------------------------------------------------------------------------------------------------------------ | ---------------------------------------------------------------- |
| Each book: which cards are in, as which person, what each may do, when, and which files of which size were written | 90 days after the share closed                                   |
| Which account each card in it is of                                                                                | The same, or the account goes                                    |
| Each locked file                                                                                                   | Nothing that is kept shows it any more, or the share ends        |
| A computer's card with its statement                                                                               | It has been off the signed list for 90 days, or the account goes |
| An invitation and its answers, locked, with the accounts they came from                                            | Somebody is let in by it, or it ends, seven days at most         |
| Which accounts left a share themselves                                                                             | The book of the share goes, or the account                       |
| The name of a share that is over, with nothing beside it                                                           | It does not go                                                   |

### When an account goes

[Deleting an account](connect-terms-and-data.md#deleting-the-account) says who may and when. With
shares it also:

- says which shares the person owns, that those people lose them, and that the person leaves what
  others share.
- signs a `close` for each share the person owns and a `left` for each they are in, on a computer that
  may do it at once.
- closes no share by a signed entry when it goes in seven days, so the others [keep what they
  have](#when-it-ends).

**The last computer that is in a share** checks membership authoritatively before signing out, asks
first, and signs `close` or `left`, also where the person has other computers. If Connect is unreachable
or closing fails, Octant surfaces the unresolved shares rather than proceeding silently: the person can
retry or choose **Sign out here anyway**, which deletes local sign-in credentials and warns that other
people may still have access until another accepted computer stops sharing. Taking a computer off on
another one checks shares independently of the artifact library — confirming a library warning never
suppresses a sharing warning — and distinguishes an established empty set from an unavailable check
(**Take off anyway** may override an unavailable share check, while the signed-list update itself must
still succeed). For **Sign out everywhere** and immediate account deletion, unresolved share closures
require explicit acknowledgment before continuing; scheduled seven-day deletion keeps its existing
non-signed semantics. Nobody could come back to shares after their last computer leaves them.

**What stays on the service** is each book until its 90 days are over, so that the others learn that a
share is over and can check it. None of it holds an address or a name that anybody outside the share can
read.

## Threats

| Who                                                   | Can                                                                                                                                                                                                                                                                                                                                           | Cannot                                                                                                                                                                                                                                             |
| ----------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Someone who controls the service                      | See which accounts share with each other, what each may do, when, and how many files of about which size. Refuse, hold back or delete. Say that somebody who asks has another address than they have. Put a page of its own where somebody looks for Octant, and ask for the code there                                                       | Read an artifact, a title or a name. Let anybody in, give more than was given, or write a version. Leave out one entry and hand out the next. Make up somebody that a computer has met                                                             |
| Someone who reads an invitation on its way            | Ask to be let in, under their own account and the name they write. See the name of who invites                                                                                                                                                                                                                                                | Open anything before the owner says yes. Learn what it is about                                                                                                                                                                                    |
| Both of these together                                | Ask under the address of the person it was meant for, be let in when the two do not compare the numbers, and then stand between them                                                                                                                                                                                                          | Do it unasked with an address that this computer has seen with another card, or go unseen when the numbers are compared                                                                                                                            |
| Somebody it is shared with                            | Copy, photograph and pass on all they can read. See the names of the others and how many computers they use it on. Who can edit: write over it as often as they like, so that the service has only their fifty versions, fill an eighth of the owner's room, and give out keys that do not fit, which the others notice and the owner is told | Take part after it ended, delete the owner's artifact or any version in it, let others in, or do more than they were given. Keep the owner from ending it. Take from others what they wrote. Read what is written after an entry that they are out |
| Someone at a stolen, unlocked computer of the owner's | What the owner can: share anything, let anybody in, stop sharing                                                                                                                                                                                                                                                                              | Do it unseen, since every entry says which card signed it and the others say so. Go on once it is taken off, on an honest service                                                                                                                  |
| Someone at a stolen, unlocked computer of another's   | What that person can in each share. Take that person's other computers out, and so go on as them until the owner is told                                                                                                                                                                                                                      | Outlast the owner ending it, or see any other share                                                                                                                                                                                                |
| Somebody in another person's mail                     | Start their list over once none of their computers has a sign-in left, and so stop them from taking part until they are invited again. Stop what they share at the service. Ask to be let in as them                                                                                                                                          | Get what is shared. Their card is in no book, and Octant asks for the numbers when an address it knows comes with another card                                                                                                                     |

- **What was read stays read.** Ending gives no newer version. It takes nothing out of
  anybody's head, backup or camera.
- **What a false service can hold back is the end of a book.** Somebody who is not told that Cara was
  taken off goes on writing under a key that she has. From that place on there are two books, though, and
  nobody who reads the one gets anything of the other. So a person in the dark stops getting everybody
  else's changes, and the people notice.
- **A computer of the owner's that was taken off and works together with a false service** can go on as if it
  were in, with those who are kept from hearing of it. That is so for a thief who dropped the owner's other
  computers first, and for an owner's last one. The owner's word by another way is all that tells them.
- **A name is what somebody calls themselves.** Ben can write Anna's brother's name. The
  address beside it is the service's word, and the number is the only proof. To the others in a share the
  name is Anna's word.
- **Whom a person shares with is known to the service.** Its operator says so in the privacy
  text.

## What this leaves out

- **Editing without an account.** It would take a readable copy on the service and a second
  editor for the browser (maintainer decision, 2026-12-28).
- **Suggesting without editing**, comments, answers to decision forms, and notifications.
- **Reading on a phone or in a paired browser.** A copy that is kept shows there like every other
  artifact of the person's.
- **Going on by itself after a person's only computer signed out and in.** They are invited again.
- **An invitation that opens by a click.** It would put the code where the service can read it.
- **One invitation for several people.**
- **Sharing back without an invitation.** Somebody who was let in could otherwise fill the owner's list.
- **Mending a book after a restore.** The owner [begins anew](#beginning-anew).
- **Writing together live**, and seeing who is there.
- **Sharing a Project, a folder or a group of artifacts**, and groups of people.
- **Handing an artifact over** to another owner.
- **An end date for a person.** The owner ends it.
- **Turning off Keep a copy.** Whoever can read it can copy it.
- **Sharing between two services.**
- **Commands for a computer without a window.** Such a computer takes part and lets the person's others
  in, and its person chooses in a window on another.

## Verification

- **Fixed examples** for a card and its number, an offer with its answer, every kind of entry, a version's file
  and a piece, with damaged twins that must be refused, each for one thing. A reader that shares no code reads
  them.
- **The rules of the book**, by a list of every kind of entry against every state and signer, and by long
  random runs. The service and a computer that read the same book end in the same state, and no order of
  steps lets somebody in, or gives a right, without an owner's card.
- **Whom a computer goes by:** an owner nobody has met, one that another guest of the same share opened, a
  guest who names the owner's card as one of their own, and a card of an earlier acceptance show nothing and
  get no keys. A share that was begun on a computer that is off by now is still found.
- **Every order of steps** in random order, with stops halfway and computers away: let in, change a right,
  end, leave, drop a computer, sign out and in, start over, restore, begin anew, close. Everybody who may view
  ends on the same artifact, and nobody else opens anything written after.
- **Nothing honest is lost:** a change made at the moment its writer is let go, by two at once, just before the
  share was closed or before fifty others, is in the artifact or stays with its writer.
- **Two of the owner's computers** with the library on, each with changes of its own while others write, end on
  one version and not two, and what comes from the share is never sent to it.
- **What goes along,** for every kind of block: no source, Project name, thread, computer, id or earlier
  version is found in what another person's computer was given, and what comes back to the owner unchanged
  is what the owner had. A new field that could hold an id fails a test until somebody has decided about it.
- **Agents:** what somebody else wrote marks the owner's threads, also on the owner's other computers and
  in a copy. It starts no turn, and has no network.
- **A false service** hands out made-up people, swaps an answer, changes an entry, leaves one out, hands out a
  wrong seal and shows two people different books. Each gets no further than this page says.
- **Many people:** a share with 1,000 of them, who have two computers each, is written in and read, one is
  let go, and one is let in. All who may read the next version do, and nobody else.
- **Somebody who fills things up,** lets computers in and out, or gives out keys that do not fit gets no further
  than their part, everybody else goes on, and the owner can end it.
- **Nothing readable**, names and titles included, is found in the service's disk, memory dump, log or
  backup.
- **Two real people on two real networks**, one round on a self-hosted service and one on the public one:
  share, edit at once, lose a laptop, leave, stop. The library has first been used between a person's own
  real computers.
- **An independent review** of this design, and one of the finished code before it is offered to people who
  do not run the server.

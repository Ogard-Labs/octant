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

**Specified, not built.** The maintainer decided on 2026-12-28 that an artifact can be shared with
named people, that the owner lets in each new one, that Octant sets no most number of them, and
that a link that needs no account stays for viewing only.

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
   used your invitation. Let them in?** The answers are **Let in**, **No** and **Check
   with eight digits…**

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
   long as the two have a share in common.

**Taking it away.**

- **Remove from Shared with me** takes the artifact, its files and its keys off all of
  Ben's computers. Anna sees that he left, and her artifact is as it was. To share that one
  with him again takes a new invitation. **Leave everything from Anna** does it for all of
  them.
- **Stop sharing with Ben**, or **Stop sharing** for everybody: they get nothing newer and
  Octant takes it off their computers. The dialog says that what they have read or copied
  cannot be called back.
- **Keep a copy** makes an artifact of Ben's own, with no tie to Anna's.
- **What Ben had not sent yet** when it ended stays on his computer until he keeps it as a
  copy or throws it away.

_Rationale, at once and not after some days:_ the owner's artifact holds everything that
was shared, what others wrote included. When somebody ended a share by mistake, or a thief
did, sharing again brings all of it back.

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
service gave it something wrong. One of a kind, or with a field, that it does not know was
written by a newer Octant. It stops there too, and says to update.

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
  let the computer in. The service takes that from this computer alone. It hands it to the
  person's own computers and to nobody else.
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
3. **Somebody it has met gives it.** The first entry is signed by a card of somebody who is
   on the other side in another share that it goes by: the owner there where this person
   is a guest, or a guest there where this person is the owner. A share that ended less than
   thirty days ago, as this computer heard it, still counts for this.

Each entry names the digest of the one before it, so one that is signed vouches for all of
them. Nothing is shown of a share that none of the three holds for. A false service can make
up an Anna, and this is what stops it.

- **Two guests of one share have not met.** Each has met the owner alone.
- **Knowing one of its own person's computers** is what it is in [the
  library](connect-artifact-library.md#whom-a-computer-knows): the two matched eight digits,
  or one that it knows says so in a key file. An entry of one that it knows that lets the
  other in says so too.

### The book

| Entry     | Says                                                                                                                                                       | By whom                                                                              |
| --------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------ |
| `open`    | Which rules hold, the cards of the owner's computers, a mark by which these find the artifact among their own, the first key, and the owner's name, locked | A computer of the owner's. It is entry 1                                             |
| `give`    | A new person by number, what they may do, their cards, which answer it follows, and their name, locked                                                     | A computer of the owner's                                                            |
| `right`   | What a person may do from now on                                                                                                                           | A computer of the owner's                                                            |
| `admit`   | More cards of the signer's own person                                                                                                                      | Anybody who is in                                                                    |
| `drop`    | Cards of the signer's own person that are out                                                                                                              | Anybody who is in                                                                    |
| `end`     | A person is out                                                                                                                                            | A computer of the owner's                                                            |
| `left`    | The signer's person is out                                                                                                                                 | A computer of somebody it is shared with                                             |
| `key`     | A new key, and the earlier ones locked with it                                                                                                             | A computer of the owner's at any time. One of somebody who can edit, when one is due |
| `version` | A version's file, what it brings along and what it shows                                                                                                   | A computer of the owner's or of somebody who can edit, when no new key is due        |
| `close`   | The share is over                                                                                                                                          | A computer of the owner's                                                            |

- **A person has a number** in each share: the owner 0, and the others from 1 in the order
  they were given it. Somebody who is let in again later is a new one.
- **A card is in once at a time**, for one person.
- **Dropping a person's last card** is the same as leaving, and for the owner the same as
  closing. Nothing comes after a share is closed.
- **A new key is due** after an `end`, a `left` and a `drop`. No version and no `give` is taken
  before it is there. So the next computer that has something to send makes it, and one that has
  nothing to send does nothing. Letting in one's own computers does not wait for it.
- **The newest fifty versions are kept**, with what they show. Older ones go from the service
  and from everybody the artifact is shared with. The owner's artifact keeps all its own. When an
  owner's computer finds none among the fifty that can be used, it sends the last one that could.
- **The time in an entry** is what the signer's clock said. It is shown and decides nothing.

### The keys of a share

- **A version and a name are locked with the present key.** Keys are numbered. The entry that begins
  one holds a digest that only that key has, so one key cannot be passed off as another.
- **Each computer that is in gets the present key sealed to its card.** These seals lie loose
  beside the book. Whoever adds an entry that needs some sends them with it: for `key` one
  for each card that is in, and for `open`, `give` and `admit` one for each new card. The
  service refuses the entry when one is missing, hands each computer its own alone and
  replaces none.
- **Whoever has the present key can open everything that is kept.** The entry that begins a
  key also holds, locked with it, every earlier one that is still needed: for a version that is
  kept, and for the name of somebody who is in or wrote one. What its writer did not have itself
  stands there as zeros.
- **When something is wrong with it,** the computers mend it. One whose seal does not open to
  the key that the book means says so, and the service then lets any other that is in seal it
  again. A computer of the owner's that finds an earlier key missing or wrong, and has it,
  begins a new key. It does so also when its own seal is wrong. It lets nobody in before that
  is mended.

_Rationale, seals outside the signed entries:_ whom a key is sealed to is not for the service
to decide, and the entries say it: the cards that are in. What it could do with a loose seal is
hand out a wrong one, which the digest shows, or none, which it can do with everything.

### The files

- **A version's file** holds its id, which version it was made from, when, whether an agent made
  it, as the app it was made in says, the artifact as it [goes along](#what-goes-along), and a
  list of what it shows. It is compressed, filled up to a fixed size and locked as [a file of the
  library](connect-artifact-library.md#a-locked-file) is, with the same largest sizes.
- **What it shows** is cut into pieces as [there](connect-artifact-library.md#what-an-artifact-shows),
  each a locked file. The book gives each thing a number when a version first brings it, and
  every version says in the open which numbers it shows. So a thing is sent once, and is kept
  for as long as a kept version shows it.
- **Only the owner's computers bring things.** Somebody who can edit can move, copy and delete
  the pictures that are there.
- **What is small comes with the version**, up to 8 MB. When there is more, or something is not at
  hand yet, the version goes first and says what is still missing. An owner's computer that has it
  names the version that stands once more when all of it is there, whoever wrote it. The two are one
  version, by whoever was first.
- **A file is sent before the entry that names it.** One that no entry names within a day is
  dropped.
- **The last version that can be used stands.** One that cannot is passed over, and the artifact says
  whose it was. It does not open, is not in its one form, holds what the [share
  filter](artifact-format.md#share-filter) keeps out, or has an id that was there before with
  something else in it.
- **A version with something in it that this Octant does not know** may need a newer one, and Octant
  says that. Nobody who cannot read it sends anything over it, but the owner can go back to the one
  before.

### A person's own computers

- **A computer that is in lets in the others of its person's that it knows**, as soon as their
  cards are at the service. So Ben opens on his laptop what he was given on his desktop. When the
  only one that is in is off, the other one says that it waits for that one.
- **It also drops them.** Each time it looks, it reads the book, then its person's cards and then
  their signed list. A card that belongs to no acceptance on that list is dropped, whoever let it
  in. So a computer that was signed out is out of every share, and so is a card that a stolen one
  made up.
- **Somebody at a stolen computer that is in** can drop the others first. Each of those says so.
  For a guest it helps to tell the owner, who ends it and invites again. An owner takes the
  computer [off the signed list](octant-connect.md#signing-out-losing-a-device-and-starting-over).
  An honest service then gives it nothing more, and stops the share when another of the owner's
  computers [asks it to](#when-it-ends).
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
once for each person.

1. **The offer.** The share is begun first, with its first version. Anna's computer then leaves an
   offer under that name, locked with that key: which share, the digest of its first entry, what
   Ben may do, its own card, the name she goes by, and until when. It is signed by the card. The
   random bytes are sealed to her other computers that are in, so any of them can go on.
2. **The answer.** Ben's computer opens the offer and checks it. When he asks to be let in, it
   sends an answer locked with the same key: the digest of the offer, its own card, his name, and
   the digest of a random half for the [eight digits](#eight-digits). It is signed by his card. The
   service adds the address of his account beside it.
3. **Letting him in.** Anna's computer opens the answer and checks it. On her yes it adds a `give`
   that names the answer's digest. The service refuses one whose cards are not of the account that
   sent that answer. Ben's computer takes the share when the `give` with its card names its own
   answer and the first entry is the one from the offer. It then lets his other computers in.

- **One invitation is for one person.** It ends when somebody is let in by it, when Anna takes it
  back, or after seven days. Each account answers it once, at most twenty in all. One that got a
  **No** is told so and cannot ask by it again.
- **The address is the service's word**, and the name is what Ben wrote. The question says so.
- **Without an invitation** Anna can give another artifact only to somebody whose cards are in a
  share that she has in common with him, and where one of the two is the owner. She gives it to the
  cards that are in there. The service refuses any other card, and any for a share that Ben left
  himself. So when the last share between two people ends, they need an invitation the next time,
  and the dialog says so before.

_Rationale, no list of people one has met:_ keys go out of date. The cards in a share that is open
are kept right by the computers of whoever they belong to.

### Eight digits

Somebody who reads the invitation on its way, and works together with the service, could answer
it under Ben's address. **Check with eight digits…** rules that out. Both have to be at their
computers, on a call:

1. Ben's computer sent a digest of a random half with its answer.
2. Anna's computer sends its own half, signed by its card.
3. Ben's computer shows its half. Both then show eight digits made from the two halves, both cards,
   the offer and the answer.
4. When they are the same Anna lets him in, and he stands as **Checked** in the share. When they
   differ, it is a **No** and the invitation ends.

- Each computer takes part at most three times in thirty minutes.
- **They are asked for** when the address is one that the person shares with already and the card is
  not. That holds for the answer and for the offer. The question says that this is somebody they
  know at a computer they do not know. They can also use a computer that is in.

_Rationale, the owner's yes and no digits by default (maintainer decision, 2026-12-28):_
the code already ties the two computers together by a secret the service does not have.
What is left is that it reached somebody else, and Anna sees who asks. Digits take a call
for every person, so they are for what matters more. The order of the messages is that of
[accepting](octant-connect.md#accept-once), so nobody in between can try keys until the
digits fit.

### When it ends

- **A signed `end`, `left`, `drop` or `close`** ends it for whoever it names as soon as their
  computers read it. They delete the files, the keys and what they had worked out from them.
  Somebody who is out can still read the book to the entry that says so, and no further.
- **A share that nobody is in** and nobody is invited to any more is closed by the owner's
  computer.
- **Deleting the artifact** for good, or its thread or Project, closes the share first. The
  question names how many people lose it.
- **Without a signature** nothing is deleted anywhere. When the operator closed a share, the
  owner's account is gone or the owner asked the service itself to stop it, the files go from the
  service. The others are told that it is no longer kept there. They keep what they have and can
  keep a copy.
- **The service can be asked without a book**, by any computer on the account's signed list: an
  owner stops a share that none of their computers can sign for any more, and a guest asks to be
  out of one. The owner's computers then sign the `end`, as they do for somebody whose account is
  gone.

### After a restore

A service that was put back from a backup lacks the newest entries. Any computer that is in hands
them in again, with the files they name that are missing. The entries carry who signed them, so it
matters to nobody who brings them. For ten minutes after a restore the service takes nothing else in
a share that came from the backup.

- **When two books have parted**, since one computer wrote on before another had handed in the end,
  they are not put together. A computer that finds another entry than its own in a place takes
  nothing more from that share. One of the owner's closes the one at the service. A `close` counts
  for everybody, in whichever of the two books it stands, when its card is in as the owner's where
  the reader is. The owner is told, and shares again.
- **A share that is over** is remembered by its name alone when its book is gone. So nobody hands it
  back.

_Rationale, no mending:_ putting two books together needs rules for every way in which they can
differ, and each of those is a way to bring somebody back.

### Exact forms

Names and the parts after them are joined by `|`, digests are SHA-256 in lowercase hex, keys and
signatures have the one written form that [the library](connect-artifact-library.md#exact-forms)
gives them, and every text is [canonical](artifact-format.md#canonical-text).

| What                                        | Made with                                                                                | Name and parts                                                                                              |
| ------------------------------------------- | ---------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------- |
| A card's name                               | SHA-256                                                                                  | `octant/share-card/v1`, the signing key, the receiving key                                                  |
| The statement of a card                     | Host identity key                                                                        | `octant/share-card-of/v1`, the digest of the list entry that let the computer in, a number, the card's name |
| An entry                                    | Signing key of the card, Ed25519                                                         | `octant/share-entry/v1`, the digest of its text                                                             |
| Which key it is                             | 32 bytes from the key                                                                    | `octant/share-key/v1`, share, number of the key                                                             |
| A key, sealed to a card                     | ECDH with a key made for this seal, then AES-256-GCM with a random nonce                 | `octant/share-seal/v1`, share, number of the key, the public key it is sealed by, the card's name           |
| The earlier keys                            | AES-256-GCM under a key from the new one, random nonce                                   | `octant/share-ring/v1`, share, number of the key                                                            |
| A person's name                             | The same, under the present key                                                          | `octant/share-words/v1`, share, number of the key                                                           |
| A version's file                            | AES-256-GCM under a key from the present one with 32 random bytes as salt, nonce zero    | `octant/share-text/v1`, share, number of the key                                                            |
| A piece of what it shows                    | The same, under a key from the thing's own 32 random bytes                               | `octant/share-piece/v1`, share, which piece it is                                                           |
| The mark of the owner's artifact            | SHA-256                                                                                  | `octant/share-artifact/v1`, share, the artifact's id                                                        |
| An invitation's name of 16 bytes, its key   | From the random bytes                                                                    | `octant/share-invitation-name/v1` and `-key/v1`, the Connect address                                        |
| The offer, the answer                       | Signing key of the card, then AES-256-GCM under the invitation's key with a random nonce | `octant/share-offer/v1` and `octant/share-answer/v1`, the invitation's name, the digest of the text         |
| The random bytes, sealed to an own computer | As a key                                                                                 | `octant/share-invitation-seal/v1`, the invitation's name, the public key it is sealed by, the card's name   |
| Eight digits                                | As [accepting](octant-connect.md#accept-once): a hidden half, a signed half, then both   | `octant/share-match/v1`, `octant/share-match-answer/v1` and `octant/share-match-code/v1`                    |

- **An entry** is a text with its format (`octant.share-entry/1`), the share's name of 16 random
  bytes, its place, the digest of the one before it, the time, the card and what it says. The digest
  of the first one's predecessor is zeros. Its signature lies beside it.
- **A file's name** is the digest of all of its bytes. It begins with `octshr/1` and the salt. What
  is inside a version's file has a length before it and zeros after it, up to the library's sizes. A
  piece is locked as it is.
- **What a version shows** stands in its file with the name that the artifact calls it by, the digest
  and size of its content, its number in the book, and its own random bytes. So whoever can open the
  version can open what it shows, and a new key has nothing to do with it.
- **The four check characters** of a code are the first 24 bits of a digest over
  `octant/share-invitation/v1`, the address and the 32 random bytes.

## What goes along

What leaves is the artifact as it can be read and worked on, and nothing of where it was made.

- **Taken out:** the Project, the thread and the computer it was made on, what or who wrote the
  versions before, the list of sources and every place in the artifact that points at one, links to
  other artifacts, threads and files, and where a design system or a direction came from. A picture
  or font out of the Project loses its path and gets a name made from its content.
- **What it last showed stays.** A block that was drawn from a source is sent as what stood there. A
  picture that was not kept is sent as its description, and a link as its words.
- **Not shared:** an artifact with an action block, as with a public link, and one that the [share
  filter](artifact-format.md#share-filter) stops. When a later version gets one, it does not go, the
  last one that did stays, and the artifact says what holds it back. The filter is the same as for
  sync, on the way out and in.
- **It begins with the version that is shared.** Older ones stay with the owner, since they
  may hold what was removed since. A version has an id of its own in the share, worked out from
  the owner's, so that nobody learns that one.
- **Pictures, videos and fonts** go along as [in the
  library](connect-artifact-library.md#what-an-artifact-shows), whether the library is on or not.
- **Names of the others** are seen by everybody in the share. Their addresses are shown to the
  owner, and the owner's to them.
- **Put back for the owner.** What was taken out of a version of the owner's comes back in one that
  somebody else made from it, block by block, where the block is still there and is of the same
  kind. A picture that somebody else moved is the owner's own again.

**What others write becomes the owner's too.** It goes into the owner's artifact as it arrives, and
from there into the owner's library, folder or bucket like every other version. So it is there after
the share is over and after a recovery. Ben is told so before he asks to be let in.

## Editing

- **Can edit.** Ben's change is a new version with his name on it, and everybody gets it. The
  owner and those who can edit can go back to an earlier one, which is a new version too.
- **By hand it needs no thread.** A shared artifact opens on a page of its own, where Ben reads it
  and changes it. It is in no Project of his. What he cannot do there is left out: comments, choices
  that write an answer, running a prototype with the network, exporting, sharing on and everything an
  agent is asked for.
- **A change is sent** after ten seconds without another, two minutes after the first one at the
  latest, and by one computer once a minute at most. Only the newest goes. So not every version on
  the owner's computers becomes one in the share.
- **Two changes at once are put together by block.** A version is always made from the one before it
  in the book. When somebody else's came first, the computer compares both with the one that they
  were made from. A block that only one of them changed is taken from that one. Where both changed it,
  both stay, one after the other, and the person whose computer did this is told which. Nobody has to
  choose between two versions. When no artifact comes of it that Octant can take, the one in the book
  stands, and the other stays on its computer to be kept as a copy.
- **The owner's artifact and the share are two.** Each of the owner's computers that has the artifact
  carries versions between them. What it takes in has an id worked out from the share, the version and
  the one of the owner's whose [removed parts](#what-goes-along) were put back. So two that do the
  same make the same, and somebody else's version never has the id of another one of the owner's.
  While the artifact's thread is in Plan, nothing goes either way.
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
- **An artifact of Anna's in a thread** marks that thread when an agent there reads what somebody
  else wrote, on each of her computers. A later version of her own that is built on it keeps the
  mark.
- **Nothing another person does starts a turn**, answers an approval or runs an action. A
  routine does not start by it.
- **What runs, runs closed in.** A design or prototype that somebody else has changed runs
  when it is opened, in the same container as every other, with no network. What the person
  allowed before a change by somebody else is asked again.

## What a computer keeps

Shares lie in a store of their own on each computer, apart from the event journal and from the
person's own artifacts: the books, the locked files of the versions as they came, what those show once
it has been fetched, and the keys, [kept as the library's are](connect-artifact-library.md#the-keys).
The text of a version is fetched at once and what it shows when it is opened. A piece can be made again
to the last byte from its salt and its content, so everything that a restore of the service lost can be
handed in as it was.

## What the service does

It keeps the books and files, and hands them out. On every request it works out who is asking [from
the signed list](octant-connect.md#what-a-sign-in-that-waits-may-do), and which card is that
computer's own.

| Request                         | Who may                                                                                              | What it checks beside the [rules of the book](#the-book)                                                                                                                                          |
| ------------------------------- | ---------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Hear what there is              | A computer that is in on its person's list                                                           | Nothing. It is told of its account's shares, invitations and cards, and of an address only the owner's or, as the owner, those of the others                                                      |
| State a card                    | The same, for itself                                                                                 | The statement, that it names the entry that let this computer in, and that its number is higher than any for that entry                                                                           |
| Read a book, a file or a seal   | A computer whose card is in, each its own seal. Once it is out, the book alone, to where that stands | Nothing                                                                                                                                                                                           |
| Add to a book                   | A computer whose card signs                                                                          | That the files are there, that a seal is there for each card that needs one, that new cards are of the account they are said to be of, the [room](connect-allowances.md) and the number of people |
| Send a file                     | A computer whose card is in, of the owner or of somebody who can edit                                | Its size, the room and the limits below                                                                                                                                                           |
| Seal the present key again      | A computer whose card is in                                                                          | That the card it is for is in, and has none or said that it is wrong                                                                                                                              |
| Make or take back an invitation | A computer of the owner's whose card is in                                                           | The limits below                                                                                                                                                                                  |
| Open an invitation, answer it   | Whoever is signed in and says its name                                                               | That it is not the owner's own, and the answer's first time for that account                                                                                                                      |
| Hand in what a restore lost     | A computer whose card is in                                                                          | The same as when it was new, except who brings it                                                                                                                                                 |
| Stop a share, or ask to be out  | A computer that is in on the list of the owner, or of the guest                                      | Nothing                                                                                                                                                                                           |

- **It says that something is new** as for the library, and with nothing about what. It says so to a
  computer that has told it that it knows about shares.
- **Off until the operator turns it on,** with `octant-connect sharing on`.
- **A share that is closed** drops its files at once and keeps its book for 90 days. A person who was
  away for longer hears from the service alone that it is over, and [keeps the
  copy](#when-it-ends).
- **Backups** are as for [the library](connect-artifact-library.md#backup-and-restore). A restore adds
  what is missing and opens no share that was closed. Of two books for one share the longer stays when
  the shorter is its beginning, and otherwise the one that was here.

| Limit                                                     | At most                                                                                                                       |
| --------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------- |
| People an account shares with                             | As its [allowance](connect-allowances.md) says. Octant sets no number of its own (maintainer decision, 2026-12-28)            |
| Open shares of one account, and shares an account is in   | 500, and 1,000                                                                                                                |
| Computers of one person in a share                        | 20                                                                                                                            |
| New invitations of one account in a day, and open at once | 20, and 50                                                                                                                    |
| Files one person other than the owner sends in a day      | 1,000                                                                                                                         |
| What others wrote, in all of an owner's shares            | Half the owner's room, and one person an eighth                                                                               |
| Entries in one book                                       | 50,000, and a quarter of them by one person other than the owner. An `end`, `left`, `drop` and `close` still fit up to 60,000 |

- **What many people cost.** After somebody goes, the next computer that writes seals the new key to
  each that stays, at about 250 bytes for one. That is half a megabyte for 1,000 people with two each,
  and a reader checks the book once from its start. So a share works with thousands of people and is
  at its quickest with tens. For many who only read, a [public link](canvas-public-links.md) costs
  nothing of this.
- **When the owner's room is full**, new versions wait on the computers that made them, and everybody
  who can edit is told. Entries that name no file still fit, up to 8 MB beyond it.
- **A full book** takes no more versions. The artifact says so when nine tenths of it are used, to the
  owner and to a person whose quarter it is. The owner stops that share, or that person, and shares
  again, which begins a new one. That takes no new invitation. At one version a minute a book lasts for
  more than 800 hours of work.
- What somebody reads counts toward [their own
  share](octant-connect.md#reaching-a-computer-when-away) of what the service carries.

**Misuse.** Whoever runs the service cannot read what is shared, and so cannot look for misuse.
**Report…** in a shared artifact shows whom to write to, which the operator sets, and what the share is
called at the service. It sends nothing by itself. The operator can close a share by that name, turn
sharing off for the whole service, or block the account.

### What the service keeps

| Kept                                                                                                               | Until                                                            |
| ------------------------------------------------------------------------------------------------------------------ | ---------------------------------------------------------------- |
| Each book: which cards are in, as which person, what each may do, when, and which files of which size were written | 90 days after the share closed                                   |
| Which account each card in it is of                                                                                | The same, or the account goes                                    |
| Each locked file                                                                                                   | Nothing that is kept shows it any more, or the share ends        |
| A computer's card with its statement                                                                               | It has been off the signed list for 90 days, or the account goes |
| An invitation and its answers, locked, with the accounts they came from                                            | It is answered or ends, seven days at most                       |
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

**Signing out of the only computer** asks first, and signs the same. Nobody could come back to those
shares after it.

**What stays on the service** is each book until its 90 days are over, so that the others learn that a
share is over and can check it. None of it holds an address or a name that anybody outside the share can
read.

## Threats

| Who                                                   | Can                                                                                                                                                                                                                                                                               | Cannot                                                                                                                                                                                 |
| ----------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Someone who controls the service                      | See which accounts share with each other, what each may do, when, and how many files of which size. Refuse, hold back or delete. Say that somebody who asks has another address than they have. Put a page of its own where somebody looks for Octant, and ask for the code there | Read an artifact, a title or a name. Let anybody in, give more than was given, or write a version. Leave out one entry and hand out the next. Make up somebody that a computer has met |
| Someone who reads an invitation on its way            | Ask to be let in, under their own account and the name they write. See the name of who invites                                                                                                                                                                                    | Open anything before the owner says yes. Learn what it is about                                                                                                                        |
| Both of these together                                | Ask under the address of the person it was meant for, be let in when the two do not compare the eight digits, and then stand between them                                                                                                                                         | Do it with somebody the owner shares with already, or go unseen when the digits are compared                                                                                           |
| Somebody it is shared with                            | Copy, photograph and pass on all they can read. See the names of the others and how many computers they use it on. Who can edit: write over it as often as they like, so that the service has only their fifty versions, and fill an eighth of the owner's room                   | Take part after it ended, delete the owner's artifact or any version in it, let others in, or do more than they were given. Read what is written after an entry that they are out      |
| Someone at a stolen, unlocked computer of the owner's | What the owner can: share anything, let anybody in, stop sharing                                                                                                                                                                                                                  | Do it unseen, since every entry says which card signed it and the others say so. Go on once it is taken off                                                                            |
| Someone at a stolen, unlocked computer of another's   | What that person can in each share. Take that person's other computers out, and so go on as them until the owner is told                                                                                                                                                          | Outlast the owner ending it, or see any other share                                                                                                                                    |
| Somebody in another person's mail                     | Start their list over once none of their computers has a sign-in left, and so stop them from taking part until they are invited again. Stop what they share at the service. Ask to be let in as them                                                                              | Get what is shared. Their card is in no book, and Octant asks for the eight digits when an address it knows comes with another card                                                    |

- **What was read stays read.** Ending gives no newer version. It takes nothing out of
  anybody's head, backup or camera.
- **What a false service can hold back is the end of a book.** Somebody who is not told that Cara was
  taken off goes on writing under a key that she has. From that place on there are two books, though, and
  nobody who reads the one gets anything of the other. So a person in the dark stops getting everybody
  else's changes, and the people notice.
- **An owner's last computer** that signed itself out and works together with a false service
  can go on as if it were in. Nobody is left who could say otherwise.
- **A name is what somebody calls themselves.** Ben can write Anna's brother's name. The
  address beside it is the service's word, and the digits are the only proof.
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
- **One invitation for several people**, and comparing the digits after somebody was let in.
- **Writing together live**, and seeing who is there.
- **Sharing a Project, a folder or a group of artifacts**, and groups of people.
- **Handing an artifact over** to another owner.
- **An end date for a person.** The owner ends it.
- **Turning off Keep a copy.** Whoever can read it can copy it.
- **Sharing between two services.**
- **Commands for a computer without a window.** Such a computer takes part and lets the person's others
  in, and its person chooses in a window on another.

## Verification

- **Fixed examples** for a card, an offer with its answer, the three messages of the eight digits, every
  kind of entry, a version's file and a piece, with damaged twins that must be refused, each for one
  thing. A reader that shares no code reads them.
- **The rules of the book**, by a list of every kind of entry against every state and signer, and by long
  random runs. The service and a computer that read the same book end in the same state, and no order of
  steps lets somebody in, or gives a right, without an owner's card.
- **Whom a computer goes by:** an owner nobody has met, one that another guest of the same share opened,
  and a card of an earlier acceptance show nothing and get no keys.
- **Every order of steps** in random order, with stops halfway and computers away: let in, change a right,
  end, leave, drop a computer, sign out and in, start over, restore, close. Everybody who may view ends on
  the same artifact, and nobody else opens anything written after.
- **Nothing honest is lost:** a change made at the moment its writer is let go, or by two at once, is in the
  artifact or stays with its writer.
- **What goes along,** for every kind of block: no source, Project name, thread, computer, id or earlier
  version is found in what another person's computer was given, and what comes back to the owner unchanged
  is what the owner had.
- **Agents:** what somebody else wrote marks the owner's threads, also on the owner's other computers and
  in a copy. It starts no turn, and has no network.
- **A false service** hands out made-up people, swaps an answer, stands between the two during the eight
  digits, changes an entry, leaves one out, hands out a wrong seal and shows two people different books.
  Each gets no further than this page says.
- **Many people:** a share with 1,000 of them, who have two computers each, is written in and read, one is
  let go, and one is let in. All who may read the next version do, and nobody else.
- **Somebody who fills things up** gets no further than their part, and everybody else goes on.
- **Nothing readable**, names and titles included, is found in the service's disk, memory dump, log or
  backup.
- **Two real people on two real networks**, one round on a self-hosted service and one on the public one:
  share, edit at once, lose a laptop, leave, stop. The library has first been used between a person's own
  real computers.
- **An independent review** of this design, and one of the finished code before it is offered to people who
  do not run the server.

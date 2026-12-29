# Connect shared artifacts

This topic specification owns sharing an artifact with another person on the same
[Octant Connect](octant-connect.md): inviting somebody and letting them in, what they may
do, how the files stay locked, and how it ends. It covers **Shared with me** and
**Shared by me**.

[Connect artifact library](connect-artifact-library.md) owns the rows, key files and
locked files this is built from. [Octant Connect](octant-connect.md#accept-once) owns the
signed list of a person's computers. [Connect allowances](connect-allowances.md) owns how
much room there is and for how many people. [Public links](canvas-public-links.md) stay
what they are: a readable copy for anyone with the link.

**Specified, not built.** The maintainer decided on 2026-12-28 that an artifact can be
shared with named people, that the owner lets in each new person, that Octant sets no most
number of people, and that a link that needs no account stays for viewing only.

## What it gives

- **One artifact, some people.** The owner chooses for each person: **Can view**, **Can
  suggest** or **Can edit**. Nothing else of the owner's can be opened with it.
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

1. Anna picks somebody she has shared with before, or **Copy an invitation**.
2. She chooses what they can do. **Can view** is chosen beforehand.
3. The first time she shares an artifact, she sees it as it will leave, with what is
   [taken out](#what-goes-along) named. The dialog says that everybody it is shared with
   can see the names of the others and every version from now on, that they can copy what
   they read, and that what they give their own agents goes to their own AI provider.
4. When somebody uses the invitation, each of her computers asks: **Ben (ben@example.org)
   used your invitation. Let them in?** The answers are **Let in**, **No** and **Block**.

_Hard line protected:_ an invitation alone opens nothing. It can be forwarded, and only
Anna knows whom it was meant for.

**Receiving.** The invitation is a short message with a code in it. Ben copies it and
pastes it in **Artifacts › Shared with me**.

1. When he is not signed in to that Connect, Octant says which one it is and offers to
   sign in. An invitation gives nobody a place on the service. Where sign-up is closed or
   has a waiting list, Octant says so.
2. Octant says who wants to share, by the name she wrote and the address the service gives
   for her, and not what. **Ask to be let in** sends his name and address to Anna.
3. Once she lets him in, the artifact stands in **Shared with me**, with its title, who
   shared it, what he can do and when it last changed.
4. What Anna shares with him later comes there by itself, with no new invitation.

**Taking it away.**

- **Remove from Shared with me** takes the artifact, its files and its keys off all of
  Ben's computers. Anna sees that he left, and her artifact is as it was. When she shares
  it with him again, it waits for his yes.
- **Stop sharing with Ben**, or **Stop sharing** for everybody: they get nothing newer and
  Octant takes it off their computers. The dialog says that what they have read or copied
  cannot be called back.
- **Keep a copy** makes an artifact of Ben's own, with no tie to Anna's. She can turn it
  off for an artifact. The page says that this is a request and not a lock.
- A version of Ben's that did not arrive before it ended stays on his computer, and he can
  keep it as a copy.

**Turning it off.**

- **Settings › Computers & devices › Show artifacts shared with me** is on, since nothing
  comes before the person has answered an invitation. Off, the section is gone, and that
  computer fetches no artifact, tells nothing and deletes the copies it had. What the
  person wrote there and has not gone out yet is sent first, or kept until it can be. The
  computer still hands on keys and goes by who was taken off, so nobody else is held up. It
  leaves no share, and turning it on brings all of it back.
- **Block** hides everything from that account, now and later, and drops its invitations.
  Nobody is told. It is listed in Settings, where it can be lifted.
- Whoever runs the service turns sharing between people on, with `octant-connect sharing
  on`. It starts off. Turning it off takes no new files, invitations or people. What is
  shared can still be read, left and ended.

**On a phone or a paired browser**, shared artifacts show through the person's own
computer, as their own do. Inviting, letting in, changing and ending are done in a window
on a computer, and Octant gives an agent no tool for any of it.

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

## How it is built

**Each shared artifact is a share**: a small locked library with one artifact in it, with
its own rows, keys and room for more than one person. Its name is 16 random bytes. Three
things are new beside the library's rows, key files and locked files:

| What            | What it is                                                                                                                    | Who makes it                                              | Who is given it                      |
| --------------- | ----------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------- | ------------------------------------ |
| The access list | A signed list for each share: who may, and what. In the open, since the service goes by it too. It holds no name and no title | The owner's computers. Somebody who leaves adds just that | Everybody in the share               |
| A card          | The keys one computer is given shares by, and which of its person's other computers it knows                                  | Each computer that has shared or been shared with         | Everybody in a share with its person |
| An invitation   | What two computers need to be sure of each other the first time                                                               | A computer of the owner's, and one of the invited         | Those two, through the service       |

_Rationale, not the library's own keys:_ a file key could open one file for somebody. Every
new version would then need its own, and a person could not write back. A small library of
its own reuses what is built and tested, and holds nothing else.

### The card

A computer makes one when its person first shares or answers an invitation. It is signed with
the host identity key, and holds the entry on the signed list that let the computer in, a
number, the digest of its card before that one, an Ed25519 key it signs with, a P-256 key it
receives with, and every other computer on its own list that it
[knows](connect-artifact-library.md#whom-a-computer-knows). Of two for one entry the higher
number counts. The private halves lie with the library's keys. A computer without a credential
store cannot take part.

- **A new one** is made when it comes to know another computer or takes one off, when it is
  let in again,
  and when its own data was put back from a backup.
- **Everything else here is signed with the card's key**, so the host identity key is asked
  for this one text alone. What was signed names the card, and is checked against that one
  also when a newer has come. Keys are given to the newest alone.
- **Of a computer that is off,** the last card that counts is the one that the computer that
  took it off names in its own, by the digest. The signed list says which one that was. It
  reads the other's newest card before it takes it off, and names it in every later card of
  its own. When it is off too, the same is asked of the one that took it off. A computer that
  takes itself off says in its last card that it is the last.
- **So one that was taken off** can no longer say that it knows somebody, or put another card
  in the place of an earlier one, and the way from a computer that was met to the one that
  replaced it stays whole. Where no card names the last one, a reader keeps to the
  computers it already goes by. Those it does not, come in by a new invitation.
- **Because the card is there beforehand**, Anna can give Ben's computers the keys at once,
  though they are all off.

### Whom a computer goes by

Two questions come before every other: is that person who they say, and is that computer
theirs?

**A person** is an account's signed list. A computer goes by somebody else's list when:

- the two have been **introduced**, by an invitation that this computer made, answered or
  let somebody in by;
- a computer of its own person has left its **word** that it was introduced. The word names the
  list, how far it was read and the computer it met, is signed with the card's key, and is
  handed to that person's own computers alone;
- or, in one share only, the owner's access list names them.

**A computer** is gone by when it is the one that was met, or is
[known](connect-artifact-library.md#whom-a-computer-knows) to one that is, by its card, and
so outward. Of its own person's it goes by those that it knows itself. This holds for all
that a computer signs: a card, a word, an access entry and a file. So a computer that a
false service got onto somebody's list is given nothing, and nothing it signs counts.

- **Going by a computer lasts.** It stays true when that computer has been taken off since,
  and so for those that are gone by through it. Whether one that is off still gets keys, and
  how far what it signed counts, are other questions, answered below. A person can replace
  their laptop, and what they wrote on it stays.
- **A word is handed on.** A computer that goes by another's word leaves it too, and names
  the computer it began with. When that one is taken off, all that rests on it alone ends.
  The person is shown whom they had met on it, and keeps those they know. Until they have
  answered, nothing new is shared with the others or taken from them.

Nothing is shown of a share whose owner a computer does not go by. A false service can
make up an Anna, and this is what stops it.

### An invitation

The invitation is a message to send in any way the person likes. It says who invites, how to
paste it, where to get Octant, and holds a code: the Connect address and 32 random bytes.
From those bytes come a name, which the service is told, and a key, which it is not.

_Hard line protected:_ the code is never in an address that a browser opens, and no page
asks for it. A page behind a link would come from the service, which could read the link
there, stand between the two and read everything they share. Pasting costs a few seconds,
once for each person.

1. **The offer.** Anna's computer leaves it under that name, locked with that key: the
   share, what Ben may do, her signed list as far as she has read it, her card and the name
   she goes by. The service sees which account it is from and when it ends. The bytes are
   sealed to her other computers that this one knows, so any of them can go on.
2. **The answer.** Ben's computer opens the offer, reads Anna's signed list, checks all of
   it and that her card belongs to it. When he asks to be let in, it sends an answer locked
   with the same key: his list, his card and his name, and the digest of the offer. The
   service adds the address of his account beside it.
3. **Letting him in.** Anna's computer opens the answer and checks his list and card in the
   same way. On her yes it adds him to the access list and gives the keys to every computer
   of his that is in and that it goes by. That computer has then been introduced, also when
   another of hers made the offer, and leaves its word.

- **It lasts seven days** and stops when the first person is let in. Anna can choose
  **For several people**, and then it stops when she ends it or the days are over. Taking
  one of her computers off ends every invitation that it could read, and Octant says which.
- At most 200 people wait for an answer at once, over all of an account's invitations. An
  account asks once for each invitation, and one that got a **No** cannot ask by that one again.
- **The address is the service's word**, and the name is what Ben wrote. The question says
  so. When Anna typed the address she meant to send it to, the question says whether it is
  that one.
- **Somebody she has met before, with another list,** is let in by the eight digits alone,
  whichever invitation they answered.

**Eight digits.** Somebody who reads the invitation on its way, and works together with the
service, could answer it under Ben's address. **Check with eight digits…** rules that out.
It is offered with the question, and later beside the person's name. Both have to be at
their computers, on a call:

1. Ben's computer sends a digest of a random half.
2. Anna's computer answers with its own half, signed.
3. Ben's computer shows its half. Both then show eight digits made from the two halves, both
   cards, both lists and the offer.
4. Each says whether they are the same. When both have, the person stands as **Checked**.

Each side takes part at most three times in thirty minutes for one person. The three
messages have names of their own: `octant/share-match/v1`, `-answer/v1` and `-code/v1`. They
go through the service, sealed to the other's card.
Digits that differ end the invitation, or the sharing that came of it.

_Rationale, the owner's yes and no digits by default (maintainer decision, 2026-12-28):_
the code already ties the two computers together by a secret the service does not have.
What is left is that it reached somebody else, and Anna sees who asks. Digits take a call
for every person, so they are for what matters more. The order of the three messages is
that of [accepting](octant-connect.md#accept-once), so nobody in between can try keys until
the digits fit.

### The access list

Entries are numbered from 1 and each names the digest of the one before it. Each holds how
much of its signer's own signed list the signer had read. The service fills a place once. A
computer that finds it taken reads the list again and looks whether its change still makes
sense.

| Entry   | Says                                                                                                                                                                    | Signed by                         |
| ------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------- |
| `open`  | The share's name and the owner's signed list. It is entry 1                                                                                                             | A computer of the owner's         |
| `give`  | A person's signed list as far as it was read, the computer that was met, and what they may do. A change also holds the `end` of the earlier one, which stands by itself | A computer of the owner's         |
| `end`   | Which `give` is over, and the last file that counts in each row begun under it                                                                                          | A computer of the owner's         |
| `left`  | The same, by the person                                                                                                                                                 | A computer of the person who left |
| `stand` | How far what one computer of the owner's gave counts, once that one is off, and which of its ends are confirmed                                                         | A computer of the owner's         |
| `close` | The share is over                                                                                                                                                       | A computer of the owner's         |

- **An entry counts** when the reader [goes by](#whom-a-computer-goes-by) the computer that
  signed it, and that one was in on the list it names, at the place it names.
- **What a person may do belongs to one `give`.** Each row is begun under one and names
  it. Changing what somebody may do ends the old one and gives a new one in the same entry,
  and their computers begin new rows.
- **An end cuts off nothing by accident.** Before an `end`, a change or a `close`, the
  computer asks the service to take nothing more in that person's rows. The service does so
  for a minute at a time and ten at most, once an hour for one person, and only for a computer
  that may sign the entry. The computer reads the rows to their newest file, takes in what
  they wrote, and writes the entry with those files as the last. It names every row that it,
  the service or a key file it has read knows of. The service refuses an entry that leaves out
  a row or a newer file, unless it says so.
- **What cannot be opened is said before.** The person sees how many files would be left out,
  and that another of their computers can do it better. Changing what somebody may do waits
  for that one. Ending can go on.
- **A row that is not named in the owner's entry counts for nothing.** So nobody can begin one
  afterwards under a `give` that is over, or sign a version and say that it is from when they
  could still edit.
- **`left` takes nothing back.** It names the person's own list. Their rows count as far as
  `left` says, and also as far as somebody other than that person had read them, in a file
  from before it on the access list. A row that it does not name counts that far alone. A
  thief at that computer could otherwise take away what others have built on.
- **What only takes away always stops the keys.** An `end`, `left` or `close`, the `end` in a
  change included, by a computer that was in at the place it names stops keys and new versions
  at once, whatever became of that computer since and whichever of two lists it stands in.
  Copies are taken off a computer only when the one that signed it is still in, or when a
  `stand` has [confirmed](#a-computer-that-is-taken-off) it. So somebody with a computer that
  was taken off can hold sharing up, as the service can, and destroys nothing. The owner sees
  it and shares again.

#### A computer that is taken off

This is about a computer of the owner's. The one that does it first reads every access list to
its end. It shows what the other one gave and to whom, takes it off the signed list, and adds a `stand` to each share with the entry it had read to, by its digest. What the
other one signed after that counts for nothing, also where a later entry follows it, except
that what takes away still stops the keys.

- **What it ended is confirmed or not.** The person sees whom the other one stopped sharing
  with and what it closed, and says which of it was their own doing. When they say that the
  computer was only replaced, all of it was. The `stand` names those, in a closed share too,
  and copies are taken off by it. What is not confirmed still stops the keys, and the owner
  can share again. What the other one had confirmed is shown with the rest.
- **A share that was left** by a computer of the person's own that is then taken off is
  confirmed in the same way, by another `left`.
- A `stand` holds for one acceptance, so a computer that is let in again begins afresh. It
  undoes no `end`, `left` or `close`, and not the `end` in a change: of that one only the new
  right falls away, and the person is out until the owner gives them one again. The first about
  an acceptance says how far, and a later one can only confirm more.
- Until it is there, the others keep to what they already went by and take nothing newer from
  that computer. When the one that did it stopped halfway, it goes on when it next starts, and
  otherwise the first of the others to find that a `stand` is missing writes it.
- When a computer took itself off, the first of the others to hear of it writes the `stand`,
  which confirms what that one had ended as far as the `stand` goes. It asks its person first
  when that computer had given something that no other had read. The last computer that is in
  writes its own, as the last thing it does before it goes, and one like that counts only when
  no other was in.

**When nobody is in on the owner's list**, the access list stands as it is.

#### Lists that have parted

Every computer keeps the longest list it has checked, takes only
one that begins with it, and hands in what the service has lost. So an ordinary restore mends
itself. When two computers of the owner's have still written different entries for one place, as
after a restore while one was away, nobody sends anything more in that share, and Shared by me
offers **Share again with the same people**. That closes it and opens a new one whose `open`
names the old. It holds everybody who had a `give` that is over in neither, with the lesser
right where the two differ. Nobody has to be invited again, and what was written is in the
owner's artifact.

_Rationale, a new share and no mending:_ putting two lists together needs rules for every way
in which they can differ, and each of those is a way to bring somebody back.

_Rationale, in the open:_ the service has to refuse a file from somebody who may not send
one, and a file it should not hand out. It knows both accounts anyway. What it could not
know otherwise, names and titles, is locked.

### Rows and keys in a share

[Key files](connect-artifact-library.md#a-key-file) and [locked
files](connect-artifact-library.md#a-locked-file) are the library's, with these
differences:

- **A row names the share and its `give`**, or that it is the owner's, in place of the
  library's statement. That is signed with the card's key.
- **`list` names the access list too**, and how much of it the writer had.
- **Whom a key file gives to:** every computer that is in and gone by, of everybody who may
  view now, the owner's included. Of one person that is at most 20 computers, the first let
  in first.
- **For more than 300 computers there are several.** One key file names no more. So a computer
  writes as many with the same lock key as it takes, each for its part of them, and sends
  nothing that is locked with a new key before all of them are there. Somebody who is let in
  later needs one more, and no other is written again.
- **The ring holds every lock key of the share** but the owner's own, below,
  so somebody who is let in opens every version since it began. Where there are more than a
  ring has room for, the newest go in first. What stands now can then always be opened, and
  what was written under the oldest may stay closed to somebody new.
- **A new lock key** is made before a computer sends anything more, once somebody who had
  the old one may no longer read: a person whose `give` is over, a computer that went off any
  of the lists, or everybody on a list that a [newer one](#when-somebody-starts-over) took the
  place of. A computer with nothing to send makes none, and writes nothing.
- **What is the owner's alone** has a second ring in the owner's key files, sealed to the
  owner's computers and to nobody else, with lock keys of its own. No other ring ever holds
  one of those. They lock small files, each about one version: which of the owner's versions it
  is, and what was [taken out](#what-goes-along) of it. None is changed later, so two computers
  never have to agree. Of two about one version, the one by the computer that sent the version
  counts, and otherwise the one that is first in the order of rows and numbers.
- **Somebody who can only view** has a row only to hand keys on: a computer of theirs begins
  one when it has the keys and another computer of its person's, that it knows, was not given
  them. It holds key files for that person's computers and nothing else.
- **A note may name key files** in one case, which the library's never does: when it is the
  owner's, and drops [what somebody sent](#what-the-service-does) under a `give` that is over.
- **There is no recovery code for a share.** The owner's artifact is in the owner's own
  library, if they have one. Somebody who lost all their computers is let in again.
- **Before it sends**, a computer has read the access list, the signed lists of everybody
  whose files or keys it goes by, their cards and the other rows' key files within the last
  minute. The service answers all of it in one, with what is new since the last time.

**Which files count.** Among the rows of one person, as in [the
library](connect-artifact-library.md#which-files-count). A computer that its person replaced
or lost goes on counting, to the end that their other computer set or else to the furthest
reading. The one that takes it off sets that end in a row of its own in each share, and begins
one for it where it had none. Where it was not in the share, there is no end to set. Around
that stand two more rules:

1. The row was begun under a `give` that counts, and the file lies no later than where an
   `end`, a `left` or a change put the last one.
2. What is inside is allowed by that `give`:

| What is inside                               | Can view | Can suggest | Can edit | Owner |
| -------------------------------------------- | -------- | ----------- | -------- | ----- |
| A version                                    | No       | No          | Yes      | Yes   |
| What a version or suggestion of theirs shows | No       | Yes         | Yes      | Yes   |
| A suggestion                                 | No       | Yes         | Yes      | Yes   |
| A comment, or an answer to a decision form   | No       | Yes         | Yes      | Yes   |
| Accepting a suggestion, or turning it down   | No       | No          | Yes      | Yes   |
| Choosing between two versions made at once   | No       | No          | Yes      | Yes   |
| The names of the people in the share         | No       | No          | No       | Yes   |
| A deletion, or a note that files are gone    | No       | No          | No       | Yes   |

The service sees which kind of row it is and refuses a locked file in one that may only
hand on keys. It cannot see what is inside, so each computer checks the rest and leaves
out what is not allowed. The owner's Settings names who sent it. What is held back
[shows](connect-artifact-library.md#what-is-held-back-is-noticed) as it does there.

### When somebody starts over

A person's list can begin anew, and the new one is a stranger to everybody they shared
with. A computer that has been shown a newer list of somebody's, and has checked it, gives no
more keys to the old one and [locks with a new
key](#rows-and-keys-in-a-share), since a lost computer may be why. The owner is told that Ben's
computers are new, and what to do: talk to him, and send an invitation. It takes the eight
digits, and the old `give` ends when he is let in. When Ben puts his old list back, it goes on
as before.

An owner who started over shares the artifact anew. The old share is
[deleted](connect-artifact-library.md#deleting) with the rest of what the old list left.

**Signing out of the only computer** ends its list, so it does the same. The question before it
says that what the person shares and is shared stops until people have met again.

_Rationale:_ somebody in a person's mail can start their list over, and somebody at a stolen
computer can take the others off, sign out and in, and begin a new one. Taking the new list on
the service's word, or on that computer's, would hand them everything that was shared with that
person. An exception for a person with one computer was tried on paper, and a service that
shows a shortened old list gets around it.

## What goes along

What leaves is the artifact as it can be read and worked on, and nothing of where it was
made.

- **Taken out:** sources and what they point to, the Project's name, threads, prompts,
  computer names and who or what wrote the versions before. A block that was drawn from a
  source keeps what it last showed. The [share
  filter](artifact-format.md#share-filter) is the same as for sync, on the way out and in.
  An artifact with an action block cannot be shared, as with a public link.
- **Put back for the owner.** What was taken out is kept for each block, in the [owner's own
  file](#rows-and-keys-in-a-share), and comes back in a version by somebody else where the
  block is still there. Each of the owner's computers works out the same version from it. One
  that does not have the artifact opens it from the share.
- **It begins with the version that is shared.** Older ones stay with the owner, since they
  may hold what was removed since. A version has an id of its own in the share.
- **Pictures, videos and fonts go along**, each once in a share, as [in the
  library](connect-artifact-library.md#what-an-artifact-shows): by a list of what a version
  shows, and by the pieces of it. Only the person who sent a version or a suggestion says what
  it shows. A list about it by anybody else counts for nothing.
- **Names.** The owner's computers write the names of the people in the share in a locked
  file. Addresses are shown to the owner and of the owner, and not between the others.

**What others write becomes the owner's too.** It goes into the owner's artifact as it
arrives, and from there into the owner's library when that is on, so it is there after the
share is over and after a recovery. It carries that somebody else wrote it, and who, beside
the entry, in a locked file with a format number of its own (`octlib/2`). An app that does not
know it leaves the file alone and says to update. A folder or a bucket has no place for the mark
yet. Until their format has one, such a version and every later one built on it stay on the
computer and are not sent there, and the artifact says so.

## Editing

- **Can edit.** Ben's change is a new version with his name on it, and everybody gets it. The
  owner and those who can edit can go back to an earlier one, which is a new version too.
  When an agent made the change, his app says so. That is his app's word.
- **Can suggest.** His change waits as a suggestion beside the artifact, at most one from
  each person at a time. The review is the one for [an agent's
  suggestions](canvas.md#suggestions-from-the-agent), with his name. What is accepted
  becomes one version by whoever accepted it, and names the suggestion it came from, so
  nobody can put words under his name. A suggestion on a version that has been followed by
  another can only be turned down, and his computer offers to make it again on the newest.
- **Two versions made at once** are both kept, as in
  [sync](artifact-replica-sync.md#artifact-sync-publish-and-pull), and the owner or somebody
  who can edit chooses.
- **By hand it needs no thread.** A shared artifact opens on a page of its own, where Ben
  reads it and changes it. It is in no Project of his.
- **It goes nowhere else by itself:** not to his library, folder or bucket, not to a mirror
  or a public link. For that he keeps a copy.
- **Not live.** Nobody sees another's cursor, and a change shows when it is a version.

## What reaches agents

Text by somebody else can be written to steer an agent. This holds for Ben with Anna's
artifact, and for Anna with a version, suggestion, comment or answer by Ben.

- **It enters no thread by itself.** No tool lists or searches what is shared with a person.
  Ben adds it to a thread himself, and it goes in as [outside
  content](artifact-replica-sync.md#artifact-sync-publish-and-pull), which marks the thread.
- **An artifact of Anna's in a thread** marks that thread when an agent there reads what
  somebody else wrote, on each of her computers. A later version of her own that is built on
  it keeps the mark. **Keep a copy** keeps it too. The tool says who wrote it.
- **Nothing another person does starts a turn**, answers an approval or runs an action. A
  routine does not start by it.
- **What runs, runs closed in.** A design or prototype that somebody else has changed runs
  when it is opened, in the same container as every other, with no network. What the person
  allowed before a change by somebody else is asked again.

## What the service does

- **What it hands out, and to whom.** The access list, the cards and the files go to computers
  that are in on a list with a `give` that is not over, and to the owner's. The signed lists of
  those who write go to everybody in the share. Those of people who can only view go to the
  owner and those who write, who need them to give keys. A person's word goes to their own
  computers. While two people share nothing, each still gets the other's signed list and cards,
  as long as the other's own word says that they have met and they are not blocked. That shows
  when a computer comes or goes. So **Shared by me** lists whom a person has met, and
  **Forget…** takes the word back. Octant offers it when the last share with somebody ends. The
  two then meet again before they share.
- **Somebody whose `give` is over** can still read the access list up to the entry that ended
  it, and every later `stand`, for a year. With them comes what shows who signed each: the
  owner's signed list, those computers' cards and the ones that lead to them. So their
  computers take the artifact away on the owner's word and never on the service's.
- **What it takes** is the next place in a row of the asker's own, in a share that is open. A
  key file is taken from anybody with a `give` that is not over, and a locked file only where
  that `give` allows one. An access entry is taken from a computer that may sign that kind, with
  the next number, when the [allowance](connect-allowances.md) has a place for one more person.
  After a `close` it takes a `stand` alone, and from somebody who has left another `left`.
- **It says that something is new** as for the library, and with nothing about what.
- **A share that is closed** drops its files at once and keeps the access list for a year.
- **When no computer of the owner's closed it**, as when the operator did, or the account was
  removed at the service, there is no signed entry. The others then keep what they have, are
  told that it is no longer kept there, and can keep a copy.
- **Backups and restore** are as for [the
  library](connect-artifact-library.md#backup-and-restore). A restore adds what is missing and
  opens no share that was closed.

| Limit                                                     | At most                                                                                                     |
| --------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------- |
| People in one share                                       | No number of its own. As many as the [allowance](connect-allowances.md) lets in and the room has places for |
| Open shares of one account                                | 2,000                                                                                                       |
| New invitations of one account in a day, and open at once | 20, and 50                                                                                                  |
| People who wait for an answer from one account            | 200                                                                                                         |
| Files in one share                                        | 200,000, as in the library                                                                                  |
| Files one person sends to one share in a day              | 1,000                                                                                                       |
| What others send, in all of an owner's shares             | Half the owner's room, and one person an eighth                                                             |
| Kept free for the key files of one person in one share    | 256 KB, and a quarter of it for one computer                                                                |
| Entries on one access list                                | 100,000. All but `open` and `give` still fit after that                                                     |

- **There is no fixed number of people** (maintainer decision, 2026-12-28). A service can set
  one for an account. Without it the owner's room decides, since each person in each share has a
  place in it: 100 MB has room for 400 places, and 25 GB for about 100,000. The list's most
  entries are there so that a stolen computer cannot fill the service with them.
- **What many people cost.** Once somebody goes, the next computer that writes seals a new key to
  each computer that stays, at about 350 bytes for one. That is 0.7 MB for 1,000 people with two
  each. Each reader checks the access list from its start, which is about as much. So a share
  works with thousands of people and is at its quickest with tens. For many who only read, a
  [public link](canvas-public-links.md) costs nothing of this.
- **Key files count toward the owner's room** and toward the sender's eighth, as every other
  file does. Beside that, 256 KB for each person in each share is kept free, out of the owner's
  room, from the moment that one is let in. It is for key files alone, once the rest of the room or the
  person's eighth is full. One computer can use a quarter of it. What it has not used is kept
  for it, until it is off, from all of that person's that were let in later. Those that find
  nothing left rely on the earlier ones.
- **A key file that uses it** gives to its person's own computers alone, which is enough, since
  nothing else is sent then. So nobody who fills their part keeps anybody else from handing on
  keys or taking a computer off.
- **What others send never goes beyond the owner's room.** Letting somebody in waits when there
  are no 256 KB left for it. The owner's own key files and notes fit as [in the
  library](connect-artifact-library.md#what-the-service-does).
- **What somebody sent can be dropped** after they were let go. The owner's computer first
  sends again, in its own row and under their name, the version that stands and the pictures it
  shows. It repeats in a key file of its own how far those rows said that the rows of others
  go. Then it writes a note that names every file in them, key files included. Nobody hands
  those back, and the rows are over and empty. In a share a note says that files are gone, and
  not that the artifact is.
- What somebody reads counts toward [their own
  share](octant-connect.md#reaching-a-computer-when-away) of what the service carries.

**Misuse.** Whoever runs the service cannot read what is shared, and so cannot look for
misuse. **Report…** in a shared artifact shows whom to write to, which the operator sets,
and what the share is called at the service. It sends nothing by itself. The operator can
close a share by that name, turn sharing off for an account, or block the account.

### What the service keeps

| Kept                                                                                                                       | Until                                       |
| -------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------- |
| Each access list: which signed lists, what each may do, when, and which computer signed it                                 | A year after the share closed               |
| Each locked file with its place, size and time, and what key files say in the open                                         | The share closes, or a note drops it        |
| The signed lists that an access list or a word names, and every card of the computers on them, those that are off included | Nothing names that list any more            |
| A person's word about whom their computers have met, and whom they blocked                                                 | It is taken back, or the account is removed |
| An invitation and its answers, locked, with the accounts they came from                                                    | It is answered or ends, seven days at most  |

### When an account goes

[Deleting an account](connect-terms-and-data.md#deleting-the-account) says who may and when. With
shares it also:

- says which shares the person owns, that those people lose them, and that the person's own
  place in what others share goes too.
- signs a `close` for each share the person owns and a `left` for each they were given, on a
  computer that may do it at once. Being in on the signed list that stood when each was opened or
  given is part of what makes it one, so the service notes that list with each.
- closes no share by a signed entry when it goes in seven days, so the others [keep what they
  have](#what-the-service-does).

**What stays on the service** is each access list for a year, with the signed lists and cards
that show who signed it, so that the others learn that a share is over and can check it. None of
it holds an address or a name.

## Threats

| Who                                                   | Can                                                                                                                                                                                                                                                                               | Cannot                                                                                                                                                                           |
| ----------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Someone who controls the service                      | See which accounts share with each other, what each may do, when, and how many files of which size. Refuse, hold back or delete. Say that somebody who asks has another address than they have. Put a page of its own where somebody looks for Octant, and ask for the code there | Read an artifact, a title or a name. Let anybody in, give more than was given, or write a version. Make up somebody that a computer has been introduced to                       |
| Someone who reads an invitation on its way            | Ask to be let in, under their own account and the name they write. See the name of who invites                                                                                                                                                                                    | Open anything before the owner says yes. Learn what it is about                                                                                                                  |
| Both of these together                                | Ask under the address of the person it was meant for, be let in when the two do not compare the eight digits, and then stand between them                                                                                                                                         | Do it with somebody the owner has met before, or go unseen when the digits are compared                                                                                          |
| Somebody it is shared with                            | Copy, photograph and pass on all they can read. See the names of the others, and from the signed lists they are given how many computers and phones those people have and when each came in or went. Fill up to an eighth of the owner's room when they can send                  | Take part after it ended, delete it, let others in, or do more than they were given. Read what is written after a writer's computer has heard that they were taken off           |
| Someone at a stolen, unlocked computer of the owner's | What the owner can: share anything, let anybody in, stop sharing                                                                                                                                                                                                                  | Do it unseen, since the others say so. Let anybody in, or bring anybody back, once it was taken off. Give back a right that another computer had lowered, by taking that one off |
| Someone at a stolen, unlocked computer of another's   | What that person can in each share, until that person or the owner takes it off. Take that person's other computers off, and so go on as them until the owner is told                                                                                                             | Go over to a list of their own unasked, or outlast the owner ending it                                                                                                           |
| Somebody in another person's mail                     | Start their list over once none of their computers has a sign-in left, which stops new keys to that person until the owner decides. Ask to be let in as them                                                                                                                      | Get what is shared, since the owner has met them and Octant then takes nobody new under that address without the eight digits                                                    |

- **What was read stays read.** Ending gives no newer version. It takes nothing out of
  anybody's head, backup or camera.
- **A computer kept in the dark goes on.** One that is not told that somebody was taken off
  goes on giving them its new keys until it hears of it from another's file, as in [the
  library](connect-artifact-library.md#threats).
- **An owner's last computer** that signed itself out and works together with a false service
  can go on as if it were in. Nobody is left who could say otherwise.
- **A name is what somebody calls themselves.** Ben can write Anna's brother's name. The
  address beside it is the service's word, and the digits are the only proof.
- **Whom a person shares with is known to the service.** Its operator says so in the privacy
  text.

## What this leaves out

- **Editing without an account.** It would take a readable copy on the service and a second
  editor for the browser (maintainer decision, 2026-12-28).
- **Going on by itself after a person's only computer signed out and in.** They meet again.
- **An invitation that opens by a click.** It would put the code where the service can read
  it.
- **Writing together live**, and seeing who is there.
- **Sharing a Project, a folder or a group of artifacts**, and groups of people.
- **Handing an artifact over** to another owner.
- **An end date for a person.** The owner ends it.
- **Sharing between two services.**
- **Commands for a computer without a window.** Such a computer takes part and hands on
  keys, and its person chooses in a window on another.

## Order of building

1. [Allowances](connect-allowances.md), with numbers for each account. This is built, apart
   from the number of people.
2. Cards, invitations, the access list and **Can view**, with what artifacts show. **Shared
   with me** and **Shared by me**, leaving, stopping, blocking and turning off.
3. **Can edit** and **Can suggest**, with names on versions.
4. Comments, answers and notifications.

The second and third are offered together. The library has first been used between a
person's own real computers, since this rests on it.

## Verification

- **Fixed examples** for a card, an offer with its answer, the three messages of the eight
  digits, every kind of access entry, a key file and a locked file, with damaged twins that
  must be refused, each for one thing. A reader that shares no code reads them.
- **Whom a computer goes by:** an owner nobody was introduced to, a computer that came in
  with six digits, one that only that one knows, and a card for an earlier acceptance get no
  keys. Nothing they sign counts, an access entry and a word included.
- **A replaced laptop:** the person's versions, the people they had met and what is shared with
  them stay, for them and for everybody else, also when it was the one that was met, and for a
  computer that first reads all of it afterwards. A card that the old one signs after it was
  taken off, with a new number or an earlier one, counts nowhere. Somebody it had stopped
  sharing with, whose computers were away, loses the copy. One that signed itself out, and
  signs an `end` later, takes nobody's copy.
- **Rights:** each kind of content from each kind of person, also from a changed app that
  ignores its own rights. A version signed after the end with an earlier number, one in a row
  that the end does not name, and one from after **Can edit** became **Can view** count
  nowhere.
- **Nothing honest is lost:** a version sent at the moment its writer is let go, by an owner's
  computer that was away for a month, is taken in or stays with its writer.
- **The access list:** two computers of the owner's change it at once; one is taken off and
  signs more, with and without the service's help, before and after the `stand`; the service
  shows two people different lists, an older one, and one put back from a backup while
  another computer wrote on. A stolen computer takes an honest one off and writes its `stand`,
  before and after a right was lowered.
  Nobody who was ended gets a key by any of it, and no copy is lost.
- **What is the owner's alone** is opened by no other person's computer, whatever that one was
  given.
- **Every order of steps** in random order, with stops halfway and computers away: let in,
  change, end, leave, take a computer off, sign out and in, start over, restore, close.
  Everybody who may view ends on the same artifact, and nobody else opens anything written
  after.
- **What goes along:** no source, Project name, thread, computer name or earlier version is
  found in what another person's computer was given. A version by somebody else keeps the
  owner's sources on each of the owner's computers.
- **Agents:** outside content marks both people's threads, also on the owner's other
  computers, after a recovery and in a copy. It starts no turn, and has no network.
- **A false service** hands out made-up people, swaps an answer, stands between the two
  during the eight digits, changes a right in an entry and holds one back. Each gets no
  further than this page says.
- **Many people:** a share with 1,000 of them, who have two computers each, is written in and
  read, one is let go, and one is let in. All who may read the next version do, and nobody else.
- **Somebody who fills things up:** one person sends all they may, in versions and in key
  files, from as many computers as they can let in. Everybody else goes on, that person's
  earlier computers included, takes computers off and hands on keys. What they sent is dropped,
  no other computer hands it back, and the owner has the room again.
- **Nothing readable**, names and titles included, is found in the service's disk, memory
  dump, log or backup.
- **Two real people on two real networks**, one round on a self-hosted service and one on the
  public one: share, edit at once, lose a laptop, leave, stop.
- **An independent review** of this design before the second step is built, and one of the
  finished code before it is offered to people who do not
  run the server.

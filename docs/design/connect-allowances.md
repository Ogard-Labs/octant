# Connect allowances

This topic specification owns how much one account may keep and share on an
[Octant Connect](octant-connect.md): the numbers, who sets them, what counts, what happens
when they are reached, and how a person makes room or leaves.

[Connect artifact library](connect-artifact-library.md) owns the files that take the
room, [Connect shared artifacts](connect-shared-artifacts.md) owns sharing with people, and
[Public links](canvas-public-links.md) owns links. What one account may send at once is
[another limit](octant-connect.md#reaching-a-computer-when-away), and no allowance changes
it.

**Specified, not built**, apart from one number of gigabytes for every account alike and one
for all of them together, which [the library](connect-artifact-library.md#what-the-service-does)
has today. The maintainer decided on 2026-12-28 that an allowance is about room and numbers
alone, and that every feature is free on every service.

## The allowance

| Number          | What it limits                                                     | On a new service |
| --------------- | ------------------------------------------------------------------ | ---------------- |
| Room            | Bytes of locked files the account keeps                            | 1 GB             |
| People          | How many others the account shares with at once, each counted once | 50               |
| Public links    | How many are live at once                                          | 100              |
| Days for a link | The longest a new public link may last                             | 365              |

- **Nothing else differs between accounts.** An allowance turns no feature on or off, and
  Octant shows and does the same whatever it is. An app never learns why an account has the
  numbers it has.
- **The standard** holds for every account without numbers of its own. Changing it changes
  all of those.
- **Numbers of its own** can be given to one account, each by itself, with a last day where
  that is wanted. After it the standard holds again.
- **Any of them can be set to no limit.** What the service has in all still holds: 10 GB for
  every account together to begin with. The allowances may add up to more than that. The
  [panel](octant-connect.md#the-panel) says when four fifths of it is used.

_Hard line protected:_ an allowance never deletes anything, stops nobody from reading what
is theirs, and never keeps anybody from ending a share, taking a computer off or leaving.

_Rationale, on the service and not in the app:_ whoever runs a Connect pays for its disk, so
the number is theirs to set. What a person may do with their own artifacts on their own
computers is not.

## Who sets it

Whoever runs the service, in the panel under a person's name, or on the server:

```sh
octant-connect allowance                                # the standard
octant-connect allowance room 5                         # gigabytes, for everybody
octant-connect allowance ben@example.org                # what one account has and uses
octant-connect allowance ben@example.org room 25 --until 2027-12-31
octant-connect allowance ben@example.org people standard
```

- `none` in place of a number sets no limit. `library-each` goes on working and sets the
  same number as `allowance room`.
- The panel writes down each change, as it does [the others](octant-connect.md#the-panel).
- The person's computers learn of it at their next look, and say so in Settings.
- **Nothing in Octant or in a self-hosted service names a plan, a price or a payment.** If
  Ogard Labs sells room on its own service one day, that is a program of its own beside
  Connect that sets these numbers and nothing else. It is not part of this page, and its
  failure changes no number.

## What counts

- **Room:** every file of the account's library, and every file in the shares it owns, whoever
  sent it, key files included. Each counts with its locked size, which is 4 KB at least. So
  does what is [kept free](connect-shared-artifacts.md#what-the-service-does) for each person
  in each share. Backups do not count. What others share with the account counts for them.
- **People:** each account that has a `give` that is not over, in any of the shares the
  account owns. Somebody in ten shares is one. A person who starts over is the same one
  again.
- **Public links:** those that were published with a [pass](octant-connect.md#share-links)
  and are not over. The pass carries the number, the most days, and a mark that is the same
  for each link of one account. The mark is made with the key that Connect and the share
  service have in common, and tells the share service nothing else. It counts by it, and
  keeps the last day a link may get, so an update cannot put it later without a new pass.
- **Links from before** have no mark and do not count.

## When a number is reached

| Reached     | What waits or is refused                                                                                      | What goes on                                                        |
| ----------- | ------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------- |
| Room        | New versions wait on the computer that made them, also those of people it is shared with. Letting somebody in | Reading, key files, notes, letting somebody go, ending and deleting |
| People      | Letting in or adding somebody new                                                                             | Sharing more with those who are in, and changing what they may do   |
| Links       | Publishing one more                                                                                           | Updating, revoking and reading those there are                      |
| The service | The same as for room, for every account                                                                       | The same                                                            |

- **It is said beforehand.** From four fifths of its room, Settings on each of the account's
  computers says how much is left, and once more when it is full. It is said in Settings and
  one notice each time, and never over what the person is doing.
- **Somebody else's edit that has no room** waits at theirs. It says that there is no room
  left where the artifact is kept, and that the owner is told.
- **When a number is lowered,** or its last day has gone by, everything stays and can be
  read. Nothing is added until the account is below it again. No share and no link ends by
  it.
- **Whether the operator deletes something later** is for their own terms. The service does
  not do it by itself.

## Making room

**Settings › Computers & devices › Sync** shows what is used out of what there is, in three
parts: the library, what the person shares, and what others sent to that. **What takes
room…** lists artifacts by size, with how many versions each has. The computer works the
list out, since the service knows no names. A computer that cannot open some of it says how
much that is.

- **Delete from Octant Connect…** on one artifact is the
  [note](connect-artifact-library.md#deleting) about all of its files in the library. It says
  that the other computers will show the artifact as deleted, that each keeps what it has
  until it is purged there, and that backups keep it for up to 14 more days. When it is
  shared, it names how many it is shared with, and sharing stops first.
- **Only a computer with every key** for the artifact's files offers it, since a note names
  each of them. Another says which computer to use.
- It is done in a window on a computer. A phone and a paired browser see what is used, and
  Octant gives an agent no tool for it.

## Leaving the service

Today only whoever runs the service [removes an
account](octant-connect.md#signing-out-losing-a-device-and-starting-over). A person can
then do it too: **Delete my account on this Octant Connect…**, in a window on a computer
that is in.

1. It says what goes: the library, the shares the person owns and that those people lose them,
   its place in what others share with it, public links, the profile and thread settings kept
   there, passkeys and every sign-in. It says what stays: every artifact on every computer, and
   pairings made with a code.
2. It says which artifacts are on the service and not on this computer, and offers to fetch
   them first.
3. The person types the account's address. The computer signs a `close` for each share the
   person owns, a `left` for each they were given, and the order, the last with its host
   identity key.
4. The service revokes the links by their mark, deletes the rest and mails the address. Links
   from before the mark are named, and each is revoked where it was made.

- **At once only from a computer with a right to all of it:** the
  [library's](connect-artifact-library.md#who-may-do-what) to every row, and for a share the
  person owns, one they were given, or a link, that it is in on the signed list that stood when
  that was opened, given or published. The service notes that list with each. An account with
  none of the four is deleted by any computer that is in, since nothing is there that such a
  one could not delete already.
- **Otherwise it takes what deleting the library takes** from [somebody without such a
  computer](connect-artifact-library.md#deleting): the server's code, or a passkey that was
  added on one, and seven days. The address is mailed at once and every computer says so. Any
  computer with a right to any of it can stop it, one whose sign-in waits included. No share is
  then closed by a signed entry, so the others [keep what they
  have](connect-shared-artifacts.md#what-the-service-does).
- **A mailed code is never enough**, and neither is a list that was started over with one.
- **What stays on the service** is each access list for a year, with the signed lists and cards
  that show who signed it, so that the others learn that a share is over and can check it. None
  of it holds an address or a name. Backups lose the rest after 14 days, or what the operator
  set.
- **The same address** can sign in again as a new account, if it is still listed. It gets
  nothing back.

_Rationale, a computer and not the mailbox:_ it is the rule for deleting [the
library](connect-artifact-library.md#deleting). Somebody in the person's mail must not be able
to end their account.

## What this leaves out

- **Keeping fewer old versions.** The library's note says that an artifact is gone. One that
  drops some of its versions and keeps the rest needs a form of its own.
- **Choosing which Projects are synced**, and **moving to another service**. Each needs a
  design of its own, and neither changes what an allowance is.
- **Videos.** They are not kept on the service.
- **Plans, prices and payment.**

## Verification

- Each number at its limit, one past it, lowered below what is used, without a limit, and on
  the day after its last. Two computers that take the last place at once get it once.
- A full account reads, ends a share, takes a computer off, makes a recovery code, deletes an
  artifact and leaves.
- An app is given the numbers and what is used, and no word of why.
- Everything a person may do on a self-hosted service they may do on Ogard Labs', and the
  other way around, in one test that runs against both setups.
- A link published for one day cannot be updated to last longer than the allowance.
- The share service cannot tell from a mark which account it is, and an older one without
  marks goes on as before.
- Leaving: from the only computer, from one of three, without a computer, by somebody who
  started the list over from the person's mail, also when the person was only given shares and
  owns nothing, stopped within the seven days, and with the
  service stopped halfway. Nothing of the account is left on disk
  but what this page names, and a restore from the day before does not bring it back.

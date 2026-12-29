# Connect allowances

This topic specification owns how much one account may keep and share on an
[Octant Connect](octant-connect.md): the numbers, the plans that hold them, who sets them,
what counts, what happens when they are reached, and how a person makes room or leaves.

[Connect artifact library](connect-artifact-library.md) owns the files that take the
room, [Connect shared artifacts](connect-shared-artifacts.md) owns sharing with people, and
[Public links](canvas-public-links.md) owns links. What one account may send at once is
[another limit](octant-connect.md#reaching-a-computer-when-away), and no allowance changes
it.

**Not built yet:** the number of people, since sharing with people is not built either, and
[leaving the service](#leaving-the-service). The rest of this page is.

_Rationale (maintainer decision, 2026-12-28):_ an allowance is about room and numbers alone.
Every feature is free on every service. Nothing in Octant sets how many people an account
can share with. A service may, and where it does not, there is no such number.

## The allowance

| Number          | What it limits                                                     | On a new service |
| --------------- | ------------------------------------------------------------------ | ---------------- |
| Room            | Bytes of locked files the account keeps                            | 1 GB             |
| People          | How many others the account shares with at once, each counted once | No limit         |
| Public links    | How many are live at once                                          | 100              |
| Days for a link | The longest a new public link may last                             | No limit         |

- **Nothing else differs between accounts.** An allowance turns no feature on or off, and
  Octant shows and does the same whatever it is. An app is told the numbers. It never learns
  why an account has them, and not the name of its plan either.
- **The standard** holds for every account without a [plan](#plans) or numbers of its own.
  Changing it changes all of those.
- **Numbers of its own** can be given to one account, each by itself, with a last day where
  that is wanted. It holds through that day, in UTC. After it the account's plan holds again,
  or the standard. One of these goes before the plan's, also when it is lower.
- **Any of them can be set to no limit.** What the service has in all still holds: 10 GB for
  every account together to begin with. The allowances may add up to more than that. The
  [panel](octant-connect.md#the-panel) says when four fifths of it is used.
- **Sizes are counted by 1,024**, as Octant shows every size: 1 GB is 1,024 MB. A service
  from before counted by 1,000. A size that was set there is read as the same number of
  gigabytes, so whoever typed 5 still has 5.

_Hard line protected:_ an allowance never deletes anything, stops nobody from reading what
is theirs, and never keeps anybody from ending a share, taking a computer off or leaving.

_Rationale, on the service and not in the app:_ whoever runs a Connect pays for its disk, so
the number is theirs to set. What a person may do with their own artifacts on their own
computers is not.

## Plans

A plan is a name with a set of numbers, made up by whoever runs the service, such as Free and
Plus. It is given to one account at a time, by hand.

- **The standard is the first of them.** It is what everybody has who was given no other. It
  can be called something else, and cannot be removed. A new service has no more than that one.
- **A number that a plan leaves out** is the standard's, today and after the standard is
  changed.
- **One account has one plan**, with a last day where that is wanted. It holds through that
  day, in UTC, and the standard after it.
- **Changing a plan** changes what everybody has who is on it, at once.
- **Removing one** gives those who had it the standard. The panel says how many that is before
  it does so, and the command says who they were.
- **A name** is 1 to 40 characters without an `@`, and no two are alike, whichever case they
  are written in. A few words that the command uses cannot be names.
- **No price and no payment.** Octant and Connect know neither. If Ogard Labs sells room on its
  own service one day, that is a program of its own beside Connect that gives plans and nothing
  else. It is not part of this page, and its failure takes no plan away.

_Rationale (maintainer decision, 2026-12-29):_ whoever runs a service for others chooses a
person's plan in the panel. It is one thing with a name there, and what it gives is changed in
one place for everybody who has it.

## Who sets it

Whoever runs the service. In the [panel](octant-connect.md#the-panel), **Plans** holds the
standard and the others, and **Change** under a person's name chooses that one's plan and, where
they need it, numbers of their own. On the server:

```sh
octant-connect plan                                         # the plans, and how many have each
octant-connect plan add Plus                                # a new one, the same as the standard so far
octant-connect plan Plus room 25GB                          # what it gives
octant-connect plan rename standard Free
octant-connect plan ben@example.org Plus --until 2027-12-31
octant-connect plan ben@example.org standard                # take it back
octant-connect plan remove Plus
octant-connect allowance                                    # the standard
octant-connect allowance room 5GB                           # for everybody without a plan or a number of their own
octant-connect allowance ben@example.org                    # what one account may have, and how much it uses
octant-connect allowance ben@example.org room 25GB --until 2027-12-31
octant-connect allowance ben@example.org links standard     # take its own number back
```

- What can be set is `room`, `links` and `link-days`. Room is an amount such as `100MB` or
  `5GB`, and a number alone is gigabytes. The others are whole numbers. `none` sets no limit.
  The standard has no last day.
- `library-each` goes on working and sets the same number as `allowance room`.
- An address that has not signed in yet has no account to give a plan or numbers to.
- The panel writes down each change, as it does [the others](octant-connect.md#the-panel). It
  changes only what was typed there, so what was set on the server meanwhile stays.
- **A restored backup** brings the plan and the numbers of the accounts that come back by it. An
  address that has an account here keeps what it has here, also when that is nothing, and also
  when the backup's is an earlier account of the same address. A plan that somebody comes back
  with comes too, unless it is here or another here has its name. That one then holds. The
  standard is a rule of the service itself, as who may sign up is, and is set again on a new
  server.
- The person's computers learn of it at their next look, and say so in Settings.

## What counts

- **Room:** every file of the account's library, and every file in the shares it owns, whoever
  sent it. Versions, comments and answers count, and so do the [pictures, videos and
  fonts](connect-artifact-library.md#what-an-artifact-shows) that artifacts show, key files and
  notes. Each counts with its locked size, which is 4 KB at least. So does what is [kept
  free](connect-shared-artifacts.md#what-the-service-does) for each person in each share.
  Backups do not count. What others share with the account counts for them.
- **People:** each account that has a `give` that is not over, in any of the shares the
  account owns. Somebody in ten shares is one. A person who starts over is the same one
  again.
- **Public links:** those that were published with a [pass](octant-connect.md#share-links)
  and are not over. The pass carries the number, the most days, and a mark that is the same
  for each link of one account. The mark is made with the key that Connect and the share
  service have in common, and tells the share service nothing else. It counts by it, and
  keeps the last day a link may get, so an update cannot put it later without a new pass.
- **Links from before** have no mark and do not count. They go on as they were.

## When a number is reached

| Reached     | What waits or is refused                                                                                      | What goes on                                                        |
| ----------- | ------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------- |
| Room        | New versions wait on the computer that made them, also those of people it is shared with. Letting somebody in | Reading, key files, notes, letting somebody go, ending and deleting |
| People      | Letting in or adding somebody new                                                                             | Sharing more with those who are in, and changing what they may do   |
| Links       | Publishing one more                                                                                           | Updating, revoking and reading those there are                      |
| The service | The same as for room, for every account                                                                       | The same                                                            |

- **Pictures, videos and fonts wait a little before texts.** The last tenth of the room, and
  10 MB at most, is left for what artifacts say. A video goes only when there is room for all
  of it, so that no half of one takes up what the rest would need.
- **A link that would last too long** is not refused. It ends when the account's most days are
  over, and its receipt says when. The card offers no more days than that, and **never** only
  where there is no limit.
- **One link too many** is refused at the share service. Octant then says how many the account
  may have, and to revoke one first. What one had stays as it was.
- **Somebody else's edit that has no room** waits at theirs. It says that there is no room
  left where the artifact is kept, and that the owner is told.
- **When a number is lowered,** or its last day has gone by, everything stays and can be
  read. Nothing is added until the account is below it again. No share and no link ends by
  it.
- **Whether the operator deletes something later** is for their own terms. The service does
  not do it by itself.

### It is said beforehand

- **Settings › Computers & devices › Sync** shows under **Space used** how much of the room is
  used. From four fifths on it says **Nearly full**, and **Full** once something waits for room
  or nothing is left.
- **One notice for each of the two**, in the window, whatever page is open: how much is left,
  that new versions then wait on the computer that made them, and **What takes room**. It counts
  as said on that computer once the person has put it away or followed it, so it comes back after
  a restart until then. Once there has been room again, it is said anew.
- **Settings and `octant connect status`** say how many public links the account may have at
  once and how long each may last, where there is a limit. The card says how long too.
- A paired browser sees how much is used. A phone shows nothing of sync, and says how long a
  link may last where it publishes one.

## Making room

**What takes room…** lists artifacts by size, with how many versions each has and with what they
show. A version that is on its way there counts among them, and so does one that the service lost
and gets back, since those go with the rest. The computer works the list out, since the service
knows no names. Fifty are shown at a time, at most a thousand by themselves, and a search finds one
by its name. Under the list stand the sums that are of no one artifact there: smaller ones, what was
deleted on any computer and is still there, what was deleted and only the computer that sent it can
remove, what this computer cannot read, and keys with the notes about what was deleted. Together
they are what the service counts. They are more only while the service lacks a file that others in
its row follow: it says how many it lacks and not which, so that one counts until a computer hands
it back, and counts on where no computer has it any more.

**Delete from Octant Connect…** beside an artifact deletes [all of it from the
library](connect-artifact-library.md#deleting-one-artifact) once the person has said yes. The
question says how many versions go and how much room that makes. It also says that every computer
keeps what it has and shows the artifact as deleted, that restoring or changing it sends it
again, and that backups may keep it, still locked, for a while.

- **Nothing goes that the person was not shown.** When the artifact got or lost a version after the
  list was read, nothing is deleted. The person is told, and sees the list as it is now.
- **It is said what became of it:** deleted, deleted as soon as the service answers, or that some
  of it is still there, which only **Delete everything** on the computer that sent it removes. When
  that shows only later, the sums say it.
- **A computer that cannot read all that the others sent** yet cannot tell what is part of the
  artifact. It says so, and to delete it on the computer that it waits for.
- **On the command line,** `octant connect library room` prints the list with the first part of
  each artifact's id, and `--json` all of it. `octant connect library delete-artifact <id>` asks
  the same question, and only on a terminal. `octant connect library` says when little room is
  left.
- It is done in a window on a computer or on its command line. A phone and a paired browser do
  not offer it, and Octant gives an agent no tool for it.
- **An artifact that is shared** names how many it is shared with, and sharing stops first. That
  comes with [sharing](connect-shared-artifacts.md).

_Rationale, the whole artifact and not its oldest versions:_ a deletion is one thing that every
computer can say in the same way. Dropping some versions and keeping the rest needs a form of its
own, and leaves people unsure of what is still there.

## Leaving the service

**Not built yet.** Today only whoever runs the service [removes an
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
  computer](connect-artifact-library.md#deleting-everything): the server's code, or a passkey
  that was added on one, and seven days. The address is mailed at once and every computer says so.
  Any computer with a right to any of it can stop it, one whose sign-in waits included. No share is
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
library](connect-artifact-library.md#deleting-everything). Somebody in the person's mail must not
be able to end their account.

## What this leaves out

- **Keeping fewer old versions.** The library's note says that an artifact is gone. One that
  drops some of its versions and keeps the rest needs a form of its own.
- **Choosing which Projects are synced**, and **moving to another service**. Each needs a
  design of its own, and neither changes what an allowance is.
- **Prices and payment.**

## Verification

- Each number at its limit, one past it, lowered below what is used, without a limit, and on
  the day after its last. Two computers that take the last place at once get it once.
- A plan given, changed, ended by its last day, taken back and removed, each beside a number of
  the account's own, and the same after a backup is put back on this server and on a new one.
- A full account reads, ends a share, takes a computer off, makes a recovery code, deletes an
  artifact and leaves.
- An app is given the numbers and what is used, and no word of why.
- What each kind of sign-in may do is the same with the standard, with the least that every
  number can be and with no limit, in one test that runs with all three.
- A link published for one day cannot be updated to last longer than the allowance, and the receipt
  says the day on which each one ends.
- The share service cannot tell from a mark which account it is, and an older one without
  marks goes on as before.
- The list of what takes room, with its sums, comes to what the service counts, also right after
  a deletion and while one waits.
- Little room is said once on each computer, again after a restart until the person has answered,
  and again after there was room.
- Deleting one artifact: with the service away, after a restart, while another computer writes the
  next version, after one did since the list was read, on a computer that lacks another's keys,
  after the service was restored to before it, while sync is off, and with a service that answers
  something odd, has lost the note or keeps some of the files. The same with more versions beside
  each other than an entry has room for, over and over, with a file that arrived while its answer
  was lost, and with a computer that was away until the artifact was restored or changed. No other
  artifact loses anything, and whatever of it that computer can take in is still there: every
  version, comment and answer. What keeps standing on the service does not make a note each day.
- Leaving: from the only computer, from one of three, without a computer, by somebody who
  started the list over from the person's mail, also when the person was only given shares and
  owns nothing, stopped within the seven days, and with the
  service stopped halfway. Nothing of the account is left on disk
  but what this page names, and a restore from the day before does not bring it back.

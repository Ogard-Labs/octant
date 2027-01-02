# Connect terms and personal data

This topic specification owns what a person is told and can do about themselves on an
[Octant Connect](octant-connect.md): the terms they accept, a copy of what the service keeps
about them, deleting their account, and what becomes of an account that nobody uses.

[Octant Connect](octant-connect.md#what-the-service-keeps) owns what is kept and for how long,
[Connect allowances](connect-allowances.md) owns how much, and the [Connect artifact
library](connect-artifact-library.md#deleting) owns deleting artifacts alone.

_Rationale (maintainer decision, 2026-12-29):_ Ogard Labs runs one service for others. Whoever
uses that one accepts its terms, and it has to follow the GDPR. Whoever runs another for
others answers for it in the same way, so all of this is part of the service and not of that
one place. On a service for a family nothing of it has to be set up.

## Terms

A service has no terms until whoever runs it sets three things: the address of the terms, the
address of the privacy notice, and the day the terms hold from. That day is also the name of
this version of them. Both addresses are `https`, and Octant only ever opens them in the
browser.

- **Every way to sign in says it first.** _By signing in you accept the terms of
  connect.octant.sh. Its privacy notice says what it keeps about you._ Both are links. It
  stands where Octant asks for the email address, in the mail with the code, on the page
  that asks for a passkey, on Connect's own web page, and on a page of its own with
  **Continue** before a provider. The command that prints a code on the server prints it too,
  to pass on with the code. So it is said also to an app from before there were terms.
  Somebody who is signed in and adds another way to do it is asked nothing.
- **A sign-in that was completed accepts them,** and there is no box to tick. What it accepts is
  the version that stood when it began, since that is the one it named.
- **The privacy notice is shown and never accepted.** Hearing what is kept is a right, and no
  condition for anything.
- **What is written down** for each account is the version it accepted last, when, and whether
  that was by signing in or in Octant.
- **Another day is another version.** Each account that has not accepted it is mailed once: from
  which day it holds, that using the service after that day means the same as accepting, how to
  accept it now, and how to delete the account instead. The mails begin ten minutes after the
  day was set, so that a mistake can be put right first. Another link under the same day asks
  nobody again. The panel advises to leave people 30 days.
- **Octant says so too,** once in a window, with **Read** and **Accept**, and in Settings until
  somebody has accepted it on any of the account's apps.
- **Nobody is signed out for not having accepted,** and nothing stops working. Whoever runs the
  service sees who has not, and decides.
- **Whoever is put on a waiting list** did not sign in and accepts nothing. The mail that tells
  them so links the privacy notice.

_Rationale, nobody is signed out:_ a computer that is signed out cannot be reached any more by
somebody who is away from it. New terms are no reason to do that to anyone.

_Rationale, a mail beside the notice in Octant:_ a person has to hear of new terms on
something they can keep, and may not open Octant before the day.

### The service that Octant comes with

Octant has the addresses of that service's two pages beside [the service's
own](octant-connect.md#the-address-octant-comes-with). Its sign-in shows them without asking
anyone, since nothing is contacted before the person presses a button. Any other service is
asked for its terms together with what else it offers.

## A copy of what is kept

**Download…** under Account in a window saves one JSON file with everything the service keeps
about the account: the address and since when it is listed, the plan and its numbers, the
terms it accepted, each app and computer that is signed in, passkeys, linked providers, the
profile, the thread settings, the signed lists, how much each row of the artifact library
takes, what it was mailed about, and what the panel's log says about the address. It says in
its first lines what it holds and what it does not.

- **The files of the artifact library are not in it.** They are locked, so the service could
  hand out nothing anyone could read. They are on the person's own computers, each of which
  exports them.
- **Nor are the public links.** The share service knows no accounts. Each link is on the
  computer that published it.
- **Who gets it:** a window or phone that is in, one on an account with no computer to wait
  for, and one that counts as the person for having signed in with a
  [passkey](octant-connect.md#passkeys) or the server's code. The phone does not offer it. A
  sign-in with a mailed code that waits gets nothing, as it [reads no
  names](octant-connect.md#what-a-sign-in-that-waits-may-do) either.
- **On request:** `octant-connect copy <email>` prints the same on the server, for whoever asks
  by mail.

## Deleting the account

**Delete my account…** stands last under Account in a window on a computer, and on the
phone's Connect page.

1. It says what goes: every sign-in, passkeys, the signed list, the profile and thread settings
   kept there, the artifact library and the public links. It says what stays: every artifact on
   every computer, and pairings made with a code.
2. It says so when the library holds something this computer does not have, or may not.
3. The person types the account's address.
4. A computer on the signed list takes everyone off it and sends that with the request. The
   service writes it down, deletes the account, ends its links by their
   [mark](connect-allowances.md#what-counts), and mails the address. This app then forgets its
   sign-in as if it had signed out.

**When it happens:**

| Who asks                                                                                                                                                                               | When                                                    |
| -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------- |
| A window on a computer that is in, with a [right](connect-artifact-library.md#who-may-do-what) to every row of the library, and that was on every list that links were published under | At once                                                 |
| Any app, where no computer is on the list and nothing was left under another                                                                                                           | At once                                                 |
| A phone or another computer that is in, and was on every list that rows or links were left under                                                                                       | In seven days                                           |
| Somebody who counts as the person by the server's code, or by a passkey that was added on a computer that could do it at once                                                          | In seven days                                           |
| Anyone else: a mailed code or a provider alone, or a list that was started over with one                                                                                               | Not at all. Whoever runs the service can do it for them |

- **Within the seven days** the address is mailed at once, and every computer says it with
  **Keep my account**. Whoever was in anywhere and was not taken off by another can stop it, one
  whose sign-in waits included, and so can somebody who counts as the person or could delete it
  at once.
- **The order ends** when another computer takes off the phone or computer that gave it, and the
  address is mailed that the account stays. It goes on when that one takes itself off, or when the
  person signs out everywhere.
- **For an hour after the service starts** nothing goes by itself, so whoever could not reach it
  when the day came can still keep the account.
- **Being taken off a list by another** ends what one could do by having been on it. Signing
  oneself out does not.
- **For links,** the service writes down under which list it gave a
  [pass](octant-connect.md#share-links), until the last day a link by that pass can have. A list
  that an earlier one was put back over counts for nothing here, and neither do links from before
  the service wrote this down.
- **It deletes everything of the account,** the address on the list included, so whoever wants
  back in signs up or is added again, and gets nothing back. The address stays when it is the
  last one there is, since a service that nobody may sign in to does not start.
- **The signed list ends with the account** when a computer on it deletes that at once. Both are
  written down together or neither. Every other computer then stops letting in what it accepted by
  the list, as after [signing out
  everywhere](octant-connect.md#signing-out-losing-a-device-and-starting-over). The service
  keeps the ended list for 90 days, so that one that was away can still ask how it ended, and
  takes it from nobody again.
- **It does not end by itself** when the account goes in seven days, by whoever runs the
  service, or since nobody used it. No computer of the person's takes part then, and [the
  service's word alone](octant-connect.md#signing-out-losing-a-device-and-starting-over) takes
  nobody off. Each computer goes on accepting the others on networks they share, until its
  person signs out there. Octant says so before it asks for the seven days.
- **What is left** is the random number the account had, when it was deleted, and for 90 days the
  ended list, which has keys, roles, host ids and times, and no name or address. The panel's log
  keeps its lines, with _a deleted address_ where the address was.
- **Its links are ended** by a request to the share service that names the mark and is signed with
  the key the two have in common. It is made until it was answered, and once more when no pass
  from before can be used any longer.
- **Links from before they had a mark,** or from before that key was changed, cannot be found by
  it. They end on their last day, or where they were published. An older share service knows no
  such request, and its links go on until it is updated.
- **A restored backup** does not bring the account back on the service that deleted it, nor its
  address, unless that was listed again since. An account begun after that is kept. Of an address
  that had no account nothing is left to go by, so one that was only listed or waiting is back
  after it. A new service cannot know what was deleted since the backup it is given, so whoever
  runs it deletes it there again.
- **Backups lose it** when they are deleted, which is up to whoever runs the service, and their
  notice says when.
- **Shares with other people** are closed or left with a signed entry, on a computer that may do
  it at once ([When an account goes](connect-shared-artifacts.md#when-an-account-goes)).

_Hard line protected:_ somebody in the person's mail can neither end their account nor read what
it keeps. It is the rule of [the library](connect-artifact-library.md#deleting-everything) for
the same reason.

_Rationale, no signature by the computer's own key:_ the service already knows which computer a
sign-in is, by what that computer signed when it was let in. Deleting has nobody else to
convince, so another signature would show nothing more.

_Rationale, also on the phone:_ somebody may have an account there and no computer, and has to
be able to delete it where they made it.

### On the server and in the panel

- **Delete account** and `octant-connect delete-account <email>` delete the account and end its
  links within a minute. The address may sign in again.
- **Forget** and `octant-connect forget <email>` do it for somebody who asked for that: the
  account, the address on the list and on the waiting list, and its name in the panel's log. A
  block stays, since it is there to keep the address out.
- Neither can be taken back.
- The panel shows who asked to be deleted and when they go.

## Accounts that nobody uses

Whoever runs the service may set after how many months an account that nobody uses is deleted,
from 6 to 120, in the panel or with `octant-connect unused <months>`. It is off until then.

- **Use** is any request by an app or computer that is signed in, a computer that is only
  switched on included. It is written down once a day at most.
- **It is said 30 days before,** by mail, with the day and that signing in once keeps the account.
  One that could not be mailed is not deleted, so on a service that sends no mail this does
  nothing. An address that takes no mail is tried again a day later, and keeps nobody else
  waiting.
- **Taking an address off the list pauses deletion for inactivity.** Someone without access
  cannot sign in to keep the account. Skip queued warnings while the address is off the list.
  If it returns and the account is still unused, send a fresh warning and give the person
  at least 30 days. A warning from before access was removed, even one still on its way,
  cannot count. Check again when deleting. A separate request to close the account still stands.
- **Nothing is counted from before the setting or a restore,** so neither deletes an account
  sooner than its months after it.
- It is deleted as when its person does it, and mailed.

_Rationale:_ a service for others may not keep an address for good that nobody comes back to.
How long is right depends on the service, so it has no number until somebody chose one.

## Where it appears

- **Signing in** in a window, on the phone and in `octant connect sign-in` names the terms above
  what asks for the address. Terms and notice are links, and there is no box.
- **A window** says once that there are terms nobody has accepted yet, and once that the account
  was asked to be deleted, on whatever page is open. Both also stand in Settings for as long as
  they hold.
- **[Settings › Computers & devices](settings.md#octant-connect)** in a window has **Terms** with
  links to both pages, and at the end of Account **Download…** and **Delete my account…**. A
  computer that waits to be accepted has the last of them alone.
- **The phone's Connect page** has the terms, the notice and **Delete my account…**.
- **`octant connect status`** says what is waiting for an answer, on a computer without a window.
  `octant connect accept-terms` and `octant connect keep-account` give it.
- **The panel** has the terms and accounts nobody uses under **People**.

A service that has no terms, or is too old to know of any, shows nothing of the first two. One
that is too old for the rest says that it cannot do it yet.

## What the service cannot do for whoever runs it

Terms and a notice that are right for their service, agreements with whoever hosts it and
sends its mail, a list of what they process and why, answers to the people who write to them,
and what to do when something leaks. Reports about a published page [come in
already](canvas-public-links.md).

## Threats

| Who                                                | Can                                                                                                                                                                      | Cannot                                                                                                       |
| -------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------ |
| Somebody in the person's mail                      | Accept the terms, as every sign-in does. Once no computer on the list has a sign-in left, start a list over and delete an account with no library or links under another | Read the copy or order the deletion while a computer is on the list                                          |
| Somebody with a stolen, unlocked phone that is in  | Save nothing, since the phone offers no copy. Order the account to go in seven days, which is mailed and shown on every computer                                         | Delete it at once, or go on once the phone is taken off                                                      |
| Somebody at a stolen, unlocked computer that is in | Save the copy, and delete the account, which that computer could empty and leave without anyone before too                                                               | Delete an artifact on another computer                                                                       |
| Whoever runs the service                           | Read everything in the copy, change the terms, and delete accounts                                                                                                       | Have an app accept terms without its person, or write down an acceptance the app did not send, without lying |
| Somebody who asks the share service to end links   | Nothing without the key that Connect and it have in common                                                                                                               | End a link by knowing its address                                                                            |

## Verification

- With terms set, each way to sign in names them before it is done, in an older app too, and an
  account that signed in has accepted the version that stood when the sign-in began. Without
  terms nothing of it shows, and nobody is asked for anything.
- A new day is mailed once to each account that has not accepted it, not before ten minutes, not
  again after a failed mail that was sent later, a restart or a corrected link, and to nobody
  after the terms were taken away. Accepting an earlier version does not count for it.
- The copy of one account holds nothing of another's, and somebody new who reads it finds every
  table that names the account. A sign-in that waits does not get it.
- Deleting: from the only computer, from one of three, from a phone alone, from a phone beside a
  computer, with the server's code and a passkey, by somebody who started the list over from the
  person's mail, by a computer that was taken off, stopped within the seven days by a computer that
  waits, ended when the phone that ordered it is taken off, and with the service stopped between
  the steps.
- Nothing of a deleted account is left in the database or on the disk but its number and the list
  that ended with it, and that one goes after 90 days. A restore from the day before brings back
  neither the account nor its address, unless the address was listed again.
- A computer that was away when another deleted the account learns it from the signed list and
  stops letting in what it had accepted. It does not after a deletion that no computer signed.
- Its links are ended also when the share service was away, once and with the right key alone, and
  no other account's are.
- An account that is used in its last days is not deleted, nor one that could not be mailed, nor
  any right after the setting or a restore. Removing access stops automatic deletion even
  if a warning went out. Restoring access starts a fresh notice period when a warning is sent.
- An app that knows of none of this goes on with a service that has it, and the other way round.

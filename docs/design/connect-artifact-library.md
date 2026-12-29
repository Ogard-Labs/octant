# Connect artifact library

This topic specification owns the artifact library: a third place, beside a folder and a
bucket, where a person's computers can keep their artifacts in step. It is held by
[Octant Connect](octant-connect.md) and locked on the computers, so that whoever runs
the service cannot read it. This page owns the keys, the rows of files, what the service
checks and keeps, recovery and deletion.

[Octant Connect](octant-connect.md#accept-once) owns the signed list of accepted
computers this rests on. [Artifact format](artifact-format.md) owns the entry inside a
locked file. [Artifact replica sync](artifact-replica-sync.md) owns how an entry applies
once it is open, and sync through a folder or a bucket, which this changes nothing
about.

**Whoever runs the service turns it on there**, and it starts off. Until they do, Octant
says that this Octant Connect does not keep artifacts.

## What it gives

- **Nothing to set up beyond signing in.** A computer that is
  [accepted](octant-connect.md#accept-once) can turn it on. There is no storage to rent,
  no key to copy and, with one [exception](#whom-a-computer-knows), no second approval.
- **Only the person's own accepted computers can open it.** Each can read and edit. An
  edit is a new version. Two edits of one version at once are both kept, and the person
  chooses, as with every other store.
- **Whole artifacts are synced:** their versions, comments and answers to decision forms,
  through the same share filter as in a folder or a bucket, and [the pictures, videos and
  fonts that they show](#what-an-artifact-shows) (maintainer decision, 2026-12-28). Chats,
  code, credentials and the event journal never leave the computer, and of all other files
  only those that an artifact shows do.
- **A computer accepted later gets all of it**, with every version.
- **Public links are something else.** A [public link](canvas-public-links.md) stays a
  separate, readable copy.
- **A phone has no part in it.** It reads artifacts through a computer, as today.
- **Each computer decides for itself.** The switch starts off on every one. Turning it
  off stops sending and reading artifacts there and removes nothing. A computer that has
  a row still looks at the others and writes key files, so that it can accept them and
  take them off.
- **What was made before it was turned on** is sent only when the person says so, and
  then every version. Comments and answers to decision forms from before stay on that
  computer.

_Rationale (maintainer decision, 2026-12-27):_ artifacts may be kept on a Connect server
the person chooses, Ogard Labs' included, because the server cannot read them. A service
that stored readable copies would hold what people work on, and that stays out of
bounds.

## How it is built

**Each computer has one row at the service, and only that computer adds to it.** A row
is made of files, numbered from 1, each naming the one before it. There are two kinds:

- a **key file** says which key the row is locked with from there on, and hands that key
  and every other the computer has to the computers that may read;
- a **locked file** holds one change to an artifact, [what a version
  shows](#what-an-artifact-shows) or a piece of that, or a [note](#deleting-one-artifact)
  about files that are gone.

Nothing is written together. No computer waits for another before it can send, there is
no shared page two of them could write at once, and a computer that is away holds nobody
up.

_Rationale, a key for each row:_ with one key and one book for everybody, each removal
is something they must all agree on, and a service that shows two computers different
books, or comes back from a backup, leaves them in two camps. Here a removal is
something each computer does for itself, before the next thing it sends. The price is
that each one seals its keys to all the others, which is little for the number of
computers a person has.

## The keys

| Key           | What it is                                  | Made                                                               | Who has it                           |
| ------------- | ------------------------------------------- | ------------------------------------------------------------------ | ------------------------------------ |
| Host identity | P-256, signs. The one the signed list holds | It exists already                                                  | That computer                        |
| Writing key   | Ed25519, signs that computer's row          | With each new row                                                  | That computer                        |
| Receiving key | P-256, receives keys from the others        | With the writing key                                               | That computer                        |
| Lock key      | 32 random bytes                             | With the row, and anew when somebody who had it may no longer read | Every computer the key files give it |
| File key      | Worked out from a lock key for one file     | With each file                                                     | Nobody keeps it                      |
| Recovery code | 130 random bits, shown once                 | When the person asks for one                                       | The person, and nobody else          |

- A computer keeps its own keys and every lock key it was given beside the files, each
  locked with one key that is in the host credential store. That key lies where its
  Connect sign-in does, which no other route reaches. One without a credential store
  cannot turn the library on. When that key is gone, the computer begins a new row.
- A computer **states** its writing key and receiving key in a text signed with its host
  identity key. The statement names the list entry that let the computer in, so one made
  for an earlier acceptance is worth nothing later. It has a number, and of two for one
  acceptance the higher counts. A row has one statement, and a key file in it with
  another is not taken.
- **When a computer begins a new row:** when it first turns the library on, after each
  acceptance, after the library was deleted, and when its own data was put back from a
  backup. In the last case it no longer knows how far its row had come, and a second
  file with a used number would look like a copied key. It keeps the number of its last
  file with the key in the credential store, and knows that it was put back when its
  data ends before that, or when the service has a file of its own that it does not
  know, or [had one](#deleting-one-artifact) that was deleted since.
- **Signing out keeps the keys** on that computer, so it can bring the library along
  when it signs in again. The others lock with new keys, so what it kept opens nothing
  newer.
- **A new lock key is stored before the key file that names it is sent.** Otherwise a
  computer that stops in between could not open its own row.
- Only parts that are in Octant already are used: ECDH on P-256, HKDF-SHA256,
  AES-256-GCM, Ed25519 and SHA-256. It adds no dependency.

_Rationale, a file key of its own:_ one file can later be opened for a named person
without giving them more. Working it out from the lock key and a random salt needs no
second lock, and no count of how often one key was used.

_Rationale, writing and receiving keys beside the host identity:_ the host identity key
signs what paired devices rely on. It is asked for a few short texts here and never
handles what comes from another computer.

### Whom a computer knows

Being on the signed list is not enough. A computer **knows** another when one of these
is true:

- **The two have matched eight digits.** Accepting with [eight
  digits](#accepting-takes-eight-digits) does that for the new computer and the one the
  digits were typed on, and it counts both ways. The new one goes by it only when its
  person has [said there](octant-connect.md#accept-once) that they typed them on the
  computer it names.
- **A computer it knows says that it knows that one**, in a key file that
  [counts](#which-files-count), and that one is on a list that this computer holds. This
  stays true when the one that said it has been taken off since, so two computers that
  were both accepted on a third still know each other.
- **The person typed the recovery code on it.** It then knows the computer that the code
  was made on.

This is worked out from the computer's own matches and outward, so a group of strangers
that all know each other proves nothing. What a computer knows it keeps and says in
every later key file, also when the file it learned it from is gone.

Two things follow, and everything below rests on them:

- **It gives its keys** to those it knows that are in on its own copy of the list and
  have stated their keys, and to nobody else.
- **It takes nothing from the row of one it does not know:** no key, no artifact, no
  note, no recovery code and no word about anybody else.

So a computer that came in with six digits is on the list, and is neither given anything
nor believed, whatever it says about itself. It has to match eight digits first with one
that has the library. The same goes for one that was accepted on a computer that never
had the library, since nothing says then that the digits matched. The person signs one of
the two out and [accepts](octant-connect.md#accept-once) it again on the other. Settings
says which two, and that this is what helps.

_Rationale:_ a false service has a small chance of getting a computer of its own onto
the list. That computer must not be able to read, and just as little to write, or to put
a recovery code of its own in place of the person's.

## A key file

It can be read by the service, apart from the keys in it.

| It holds          | Which is                                                                                                                                                                                                                                                                                                   |
| ----------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Its place         | The row, its number, the digest of the file before it, and the number and digest of the key file before it                                                                                                                                                                                                 |
| The statement     | This computer's writing key and receiving key, as above                                                                                                                                                                                                                                                    |
| The list          | Which signed list, how many entries of it the computer had, and the digest of the last                                                                                                                                                                                                                     |
| Its lock key      | A digest that shows which key the row is locked with from here on, without giving it away                                                                                                                                                                                                                  |
| The ring          | Every lock key this computer has that some row is locked with, its own and those it was given, locked with a ring key made for this file                                                                                                                                                                   |
| Receivers         | Each computer it gives to, by its list entry and the number of its statement, with the ring key sealed to its receiving key                                                                                                                                                                                |
| Whom it knows     | Every computer it knows, by its list entry, also one that has no row yet                                                                                                                                                                                                                                   |
| Rows that stopped | Each row that no longer goes on, how far it counts, the last file before each place that nothing leads back past, and whether that is an [end or a reading](#which-files-count). Also whom it took off, whose rows are among these with their end when it had set one. And whether it is taking itself off |
| Recovery          | Each recovery code that stands: the public halves of its two keys, the file it was made in, and the ring key sealed to it. Also each code that no longer stands, and why: it was replaced, used, or at hand on a computer that is off                                                                      |

A row begins with one. A computer writes another:

- **with a new lock key**, when any computer went off the list or a recovery code
  stopped standing since the file its lock key was made in. It does this as soon as it
  hears of it, and always before it sends anything else;
- **with the same one**, when it knows somebody more, one that it knows stated new keys,
  a recovery code was made where there was none, a row stopped, or it was given a key
  that its newest ring lacks. For the last it waits up to an hour, so that several go
  together.

It takes a key out of a file only when it has the signed list as far as that file names
it, and only a key that some row it holds is locked with, by a key file or by what
stands in the open on a locked one. So it cannot pass a key on to somebody who, as the
key's maker knew, had been taken off.

**There is a most of each thing:** 2,000 computers that it knows, 1,000 files in rows
that stopped, 20 codes that stand, 500 that do not and 4,000 lock keys. A key file with
the most of all of them is still smaller than the 1 MiB that one may be. Where there is
more, the writer leaves some out. What is its own goes in first, and then the ends that
it set, those of the longest rows before others. What comes from computers that others
took off goes in last. Between those, the first of every computer goes in before the
second of any, and of two firsts the one of the computer that was let in first. An
end goes in whole or not at all. A locked file names at most 1,000 rows that its writer
had read, by the same order.

**A row has no hole at its start.** Its first file is a key file, and names none before
it. Every later one names the file before it, and a key file also names an earlier key
file. A file that does not is refused.

_Rationale, a most and an order:_ a stolen computer that is still in can make up as many
names and rows as it likes. That must crowd out only its own, and must never keep
another from writing a key file, since taking the stolen one off takes one.

_Rationale, a new lock key whoever went:_ the others hand a computer's key on in rings of
their own, also to a computer or a code that this one never gave it to. So it cannot
tell who has its key, only who may have it.

_Rationale, key files that name each other:_ a computer often has no key to some of the
locked files between two of them. It can still check that no key file was left out or
swapped.

## A locked file

**What is inside** is one signed text with the row and the file's number, and:

- for a change, the entry itself, in the [replica entry](artifact-format.md#replica-entry) format. The
  kinds about a Canvas are allowed and the membership kinds are not, since the list and
  the key files take their place. The entry's `origin` has to be this row: the instance
  id made from the writing key, which is also the row's name, this file's number, and
  the writing key itself. `after` leaves out rows that have stopped and that this
  computer has read to their end. A [note](#deleting-one-artifact), and [what a version
  shows](#what-an-artifact-shows), have `gone`, `shows` or `piece` in place of it;
- `previous`, the digest of the file before it, of either kind. Numbers run from 1 with
  none left out;
- `list`, which signed list this computer goes by, how many entries of it it had, and
  the digest of the last;
- `seen`, for each other row that counts, the number and digest of its newest file this
  computer had read.

The digest of a file of either kind covers [its place](#exact-forms), the digest of the
file before it and its text, never the locked bytes. After the text of a piece come its
bytes, and the digest covers those too. The writer signs it with its writing key.

**How it is locked:**

1. The text is compressed with DEFLATE, with no header around it. A piece is as small as
   it gets already, so its text and bytes are packed without trying. The length of what
   is packed in four bytes, highest first, stands before it. After it come the 64
   bytes of the signature, and zeros until the whole file has a fixed size: 4 KB, and
   above that the next eighth of a power of two. So a size says little, and at most an
   eighth is spent on it.
2. The file key is worked out from the lock key, 32 random bytes made for this file, and
   the place it goes: row, number and which lock key.
3. AES-256-GCM locks it, with the text that names that place as its additional data. The
   nonce is fixed, because the key is used once.
4. In the open stand the eight characters `octlib/1`, the digest that shows which lock
   key it is, and the 32 random bytes. After them come the locked bytes and their tag.

A locked file is at most 7 MiB, which has room for the largest artifact a host
publishes. A computer unpacks no more than 16 MiB and refuses a file that has more in
it, one that is a step larger than it has to be, and one with something left over after
the compressed text.

**When a computer may send.** It has read the list and the other rows' key files within
the last minute, everybody its own newest key file gives to is still in, and no computer
that is in names more of this list than it has, in a file that counts. When an answer
was lost, it asks for the file that is there and opens it. If that is its own, it
arrived.

## What an artifact shows

A version's text only names its pictures, videos and fonts. They go along in locked files of
their own, so that the artifact looks the same on each of the person's computers.

**What goes along** is each picture and font that a block or its design system declares, whether
or not it is drawn just now, and each finished video. A picture is a raster image of at most
3 MiB, a font is WOFF2 of at most 512 KiB, and a video is at most 1 GiB. What comes with Octant
itself does not go along. Nothing is fetched for it: a face of a Google font goes along when it
was downloaded to that computer already.

**Two kinds of file carry it.** Their text has the format `octant.library-enclosure/1`, and to the
service and to the [order of a row](#which-files-count) they are changes like any other:

- **`shows`** is a list of what one version shows: the artifact, the version, and for each thing
  its name, the digest of its bytes and how many they are. The name says what it is on every
  computer alike: a path in the Project, the id of a generated picture, a Browser capture or a
  video, the digest of a kept picture, or a font's family, weight and style. Each version has its
  own list, also where an earlier one says the same, so a computer that never had the earlier one,
  or deleted it for good, learns what this one shows. A list has at most 4,000 things, and a
  version that shows more has several lists;
- **`piece`** is some of the bytes of one thing: the artifact, the digest and length of all of
  it, and where this piece begins. The bytes follow the text as they are. A piece has 16 KiB
  less than 4 MiB, and the last of a thing what is left. Locked it is 4 MiB at most.

_Rationale, a format of its own beside the version's:_ a version's file stays as it was, so an app
from before these kinds reads every text all the same, and says that something is missing.

### Who sends it

- **The computer that a version was made on** keeps a copy of what it shows as soon as it is made,
  of what the version's own thread may read and nothing else. So a file that changes later changes
  nothing in that version. It then sends the list, and the pieces that the library lacks. The bytes
  of a thing that several versions of an artifact show are sent once. Another computer that sends
  the version again, as after the library was deleted, does not become the one that made it.
- **What others say of that version keeps none of it back.** Its own list goes also where another
  computer has said the same, and whatever is dropped of what it sent goes again. A computer goes by
  what another one's row has of a thing only once it has compared every file there that has some of
  it with its own, also one that came in the place of another. So those come once to a computer that
  has the thing already, and are not kept twice.
- **What it does not have itself** and an earlier version brought along, it takes over from the
  versions that this one was made from, the nearest first, as the computer that each of those is
  from said it. That is so too when that computer says it only later, as of a video that was still
  being made there or one more face of a font. A version that somebody put beside those, or what a
  third computer said of them or of this one, is never passed on as this computer's own word.
- **A file of the Project** it takes over like that only for the version that stands, and only when
  it is certain that there is no such file here. One that is being written, is too large, is nothing
  a design draws, or lies in a folder that is away may be something else than what came along, so
  nothing is said of it until that is known. A folder that stays empty in its place while its disk
  is away is not told from one without the file. One that is written here only after that goes along
  with the next version, as a change does.
- **In another thread than its own** a version may meet another file by the same path, since that
  thread may be in another Project. So a file of the Project is looked for only while the version is
  open in the thread that it was made in. Once an older backup was put back it may be open in none,
  or in another one, and nothing is said of such a file until it is in its own again. A version that
  was restored, or chosen of two, while the artifact was open in no thread shows what the one did
  that it was made from. It takes over all of that, wherever it is opened later, also in the thread
  that the one before it was made in. Where the artifact is open in a thread, such a version is the
  next one of that thread, and it shows the files of that thread's Project as any other does.
- **A file of the Project in an earlier version** is looked for as well, as when the library is
  turned on later. By then it may be something else. When a version is made, Octant writes down the
  digest of each picture that its designs name, or that there is none. A picture goes along only as
  it was written down. A font, or a version that nothing was written down for, goes by the time: the
  file must not have been changed since. That says nothing of where a link leads, so nothing is said
  of a file behind one.
- **After all texts.** Lists go first, then pieces, and those of the newest version before others. A
  video has room or [waits](connect-allowances.md#when-a-number-is-reached) as a whole. What has no
  room keeps nothing smaller waiting, and pieces wait for the list of a version that shows them.
  What earlier versions show is looked for all the same, and kept as it is then.
- **What another computer has said and not finished** is sent by any that has it: at once where that
  computer is off, and otherwise when nothing more of such things came for 24 hours. Each begins
  with something else, so two seldom send the same.
- **A version that no list speaks of**, as one from an older Octant, is spoken for by any computer
  that has the version and what it shows. For its first 24 hours with the library a computer does
  that only for versions that were made on it, since it may not be able to open the others' lists
  before one of them has handed on its keys.
- **A thread in Plan** lets nothing of its artifacts out, and this neither. What was signed before
  the thread went to Plan and is not at the service yet is taken back. It goes on where it stopped
  once the thread is out of Plan. The same is done with what was signed of an artifact that was
  deleted for good here meanwhile, also when Octant stopped right then.
- **What the disk gives back otherwise** than it was kept, or not at all, is not sent. It is looked
  for anew, and only the very same takes its place, since the version was said to show that. Where
  there is no such thing it is looked for once more when Octant starts again, if not before.
  Nothing else waits for it. A file is read through before any of it goes, and once more when
  something was written to it since.
- **What was not there yet when the version was made** goes along with it once it is: a video that
  is finished by then, a font that was downloaded, and a file of the Project while that version
  stands and once nobody has written to it for ten seconds. What the version has already stays as it
  is, so a file that was changed without a new version goes along with the next one. A file that is
  nothing a design draws is read again only once it was changed, and each time where a link leads to
  it, since the time of that says nothing of the next link.
- **What waits is looked for again** whenever something comes or goes, and with every
  [look](#what-the-service-does) at the service, so after five minutes at the latest. That is so
  too while the service cannot be reached or a text waits for room there, so a file is kept as it
  was then, and not as it is once all can go.

### What a computer keeps

Each computer that has the library on gets all of it, large videos too. It lies in
`artifact-enclosures` in the data directory, by artifact and digest, apart from the library that
it came through. A video that was made there is a second name for the same file where the disk has
such.

- **A thing is here when one row has all pieces of it** and they make its digest. When they do not,
  that row is passed over for it, and another computer that has it may send it anew.
- **It counts as still to come** for 30 days after its version came, and longer only where the
  library has all of it, as when this computer has no room. What a version shows that was made on
  this computer counts only in that second case, since no other computer has it before.
- **It stays** when the library is turned off or deleted on the service. **It goes** when the
  artifact is deleted for good on that computer, with its title and every name in the lists of it.
  That is so in each library that is kept there, whoever is signed in to Octant Connect at that
  moment, and also for a list that comes only later. That the files were there stays, with which
  artifact and version each was of, its digest and its size. A change of it that was read and not
  taken in yet goes too, and nothing later waits for that one. A later version comes as any other,
  with what it shows.
- **From that moment** nothing of it goes out or is taken in, also where that was about to happen
  and only waited for the service. What had left the computer already may get there. What the
  service had before and [lost](#backup-and-restore) may still go back to it for as long as it is
  here, since nobody could check the files around it otherwise.
- **What the disk did not let go of then** goes before anything else is read or sent, and what was
  left when Octant stopped in the middle goes when it starts the next time. So nothing that was said
  of the artifact goes out after that either. After such a stop one change can still come, as a
  later one would: one that another computer made and that was read here and not taken in yet, in
  the library of an account that was not signed in at the deletion, or where one more of that
  artifact came at the same moment. For as long as the disk takes nothing, or does not say which
  libraries there are, sync stands still and [says so](#where-it-appears).
- **An older backup of Octant's own database** knows nothing of what came later, and that was not
  deleted. Once such a backup is put back, all that this computer has sent or read since comes
  again, from the library here or from the service. So does what was deleted for good after the
  backup, since that database says what is here. Octant writes there that it is done with a change
  before the library lets go of it, so one that was let go of without such a word is from after the
  backup. That word names the file by its digest beside its place, since the place of one that was
  never sent goes to the next. What follows such a change waits for it, as for [anything else that is
  missing](#what-is-held-back-is-noticed), so no artifact shows two versions meanwhile. What this
  computer had sent still counts as made on it, by its row. So what such a version lacks is still
  looked for, a file of the Project once the version is in its thread again. What a
  [note](#deleting-one-artifact) deleted since does not come again.
- **Where Octant cannot go through every library as it starts**, it lets go of no picture that time.
  After such a backup it could not tell which of them are still to be sent.
- **One case is not told apart.** Something of a new artifact was sent, the answer was lost, and
  Octant stopped before it asked again. If an older backup is put back right then, this computer
  takes that artifact for one that was deleted before it went out. The other computers have it, and
  here it comes again with its next version.
- A computer that would have less than 1 GB free with what is still to come of a thing takes no
  more in and says so. It asks for the rest once there is more, and so does one that had the library
  off meanwhile.
- **The same goes for what is made there.** What has no room is neither kept nor sent, and the
  computer says that too. It goes along once there is more: a file of the Project as it is then
  while the version stands, and in any other version only where it is still the same. A video that is
  a second name needs no room.
- When the folder is lost, what the library has of it comes from there again. What this computer
  said of its own versions holds then too, also where a file is something else by now, and goes
  before what others say. Its index is put aside only when it is damaged. While the disk is full or
  away the index stays as it is, and Octant goes on without it until it starts the next time.

### Which bytes a version shows

- **Who says it:** first the computer that this version is from, and only where that one said
  nothing any other. For a version made here it is this computer. So nobody changes what another
  computer's version shows. Which computer that is stays known when the library that the version
  came through is gone. Of a version that came through a folder or a bucket nobody knows it, so what
  is said of that one is shown here and never passed on.
- **What a list is believed about:** only names that the version's own text has. How long something
  is that is here already, a computer knows itself. Bytes that do not make their digest, or say
  that it has another length, are passed over in that row and change nothing that is here.
- **A version that was made here** shows what is on this computer, as without the library. The
  copy stands in where that is gone, or is known to be something else than when the version was
  made. Open in [another thread than its own](#who-sends-it) it shows a file of the Project as one
  from another computer does.
- **A version from another computer** shows a file of that one's Project from the copy. A file by
  the same path here may be something else, so it is shown only when it has the digest that the list
  says. A generated picture, a capture, a kept picture, a video or a font is the same wherever it is
  found, so it is shown from here where it is here.
- **Where this version has no word about a name**, the last version before it that has one stands
  in, or else the first after it, unless the version is known to have had other bytes there.
- **The copy is shown also when the file was moved, deleted or protected since.** It is what the
  version shows, and the other computers have it too. Deleting the artifact takes it away.

**Not here yet.** What is known to come, or may since the version itself came less than ten minutes
ago, is shown as not here yet. A window asks again after five seconds, then after about as long as
it has waited so far, and every ten minutes in the end. A prototype that runs and a slide that is
drawn already keep the placeholder until they are opened again. An export, a snapshot or a public
link made meanwhile goes without it. When no list has come after ten minutes, a version is drawn as
before there were any.

## Which files count

A computer takes a file when its place matches what is written inside, what follows the
signature is zeros, the signature holds with the row's writing key, it
[knows](#whom-a-computer-knows) the row's computer, and the row counts that far:

| The row                                                                              | Counts                                                                                                        |
| ------------------------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------- |
| Of a computer that is in on this computer's list, by a statement for that acceptance | All of it                                                                                                     |
| Of a computer that was taken off by another                                          | To the **end** that one set                                                                                   |
| Of a computer that took itself off                                                   | To the first key file from before that in which it says so. Without one, to the furthest reading              |
| An earlier one of the same acceptance, when the computer began another               | To the furthest **reading**                                                                                   |
| One from an [earlier list](#when-the-list-is-started-over)                           | Where a computer on this list brings it along: to where it ended there, and otherwise to the furthest reading |
| Of a computer that is off, where nobody could set an end                             | To the furthest reading                                                                                       |

- **An end is set by the computer that takes another off**, in its own row and before
  the signed list shows it. It counts for nothing without the removal, and one that is
  set by anybody else counts for nothing either. The key file that the same computer
  writes [right after the removal](#taking-a-computer-off) holds it once more. What the
  first of those says of a row stands. Where it says nothing of one, since it had no room
  for more, the last one from before the removal does. A row whose end there was no room
  for in either goes to the furthest reading. Nothing said later moves an end.
- **A reading is how far a computer had read.** Every file that counts gives some: what
  it says of rows that stopped, what it had `seen`, and in a note the file before each
  one that is gone. Each names one file by its number and digest, and only that file
  can count by it. So the furthest one counts that is true, and one that is not takes
  nothing from the others.
- **Whose word it is matters.** What the rows of this list say counts in full. A row
  that was brought along from an earlier list may be of somebody that the person never
  let in here again. What it says of other rows counts no further than somebody on this
  list had read them.
- **A row from an earlier list ends where that list and the key files begun on it say**,
  as far as those count here. What the one that brings it along says of its end changes
  nothing. A computer that took itself off there has an end only where somebody had read
  the file that says so, since it can still add to its row. Nobody waits for an end on
  an earlier list.
- **A computer that says it is going** writes nothing more in that row, and nothing past
  that file counts. One that stays after all begins a new one. What it says there takes
  nothing before it from the others, since a thief can say the same: what they had read
  counts as in a row that has no end.
- **When there should be an end and none is given,** the row waits where this computer
  had come to, and Settings says that something is held back. There should be one when
  this computer knows the one that took the other off, that one is in, and it has not
  yet said whether it set one. When this computer is given no row of that one at all,
  there should be one only if a computer that is in says so, in a file from after the
  removal. If there is none, the furthest reading counts. Nothing is concluded from a
  file that is not there, and nothing else waits for it.
- **An end and a reading are both a number and a digest**, and the same for the newest
  key file up to there. Each file names the digest of the one before it, so that fixes
  every file up to there. Nobody can later fill a gap or swap a file with a stolen key,
  which is what [kept slots](artifact-replica-sync.md#membership-as-wired-today) are for
  in a folder or bucket. What a computer had read itself, it does not forget, also when
  files are lost since. Only an end takes some of it back.
- **An end fixes the key files before it too**, also for a computer that has no key to
  the locked files between them. Each names the one before it, so one that they pass
  over was signed later, or whoever set the end was not given it. It does not count, not
  even where this computer had read it.
- **Beyond that, what a key file says of the one before it only adds.** It may give any
  file, as only its own computer stands behind that. When it gives a locked file, or one
  that a note says was deleted, that one and what came before it count as they would
  have. When it gives one from further back than another key file that is there,
  whoever sets an end names that other one, so that the end leads to it all the same.
- **Where nothing leads back past a place, they name one file more:** the last one
  before it, with its newest key file. So a file that was lost by then, or one that
  names another before it than what was there, takes nothing along that whoever says so
  had read. A key file that no later one names is such a place too, since somebody may
  have no key to what follows it. A row has at most nine files named this way, the one
  that it goes to among them. An end goes no further than the ninth, and the computer
  that sets it says how many files are left out before it goes on.
- **A row goes on past a file that is not there.** The next one gives its digest. When a
  [note](#deleting) names the file, it is **deleted**, and nothing is wrong. Otherwise
  it is **missing**, and Settings says so. Up to the furthest file that a computer that
  is in names, what is not there is missed too. In a row that has stopped, what lies
  before a file that is not there counts only when a digest for it comes from somewhere
  else: from the end, from the note, from a later key file, or from what another
  computer had read. Where the end of the row or the file after it fixes which file was
  there, no other counts, and what the note says came before that one is certain too,
  since [its digest](#exact-forms) shows it. Where a key file that the end leads back
  to, or that somebody had read of a row without an end, names another for one place
  than the file after it does, either can count, so that neither takes anything from the
  other. Where the row has no end, a file that somebody had read counts beside it,
  whatever else comes to light.
- **A place counts as deleted only by a note of the very file that was there.** Before a
  file that is missing nobody can tell which one that was, so that place is missing too
  until then. Past the last file that is there, every one that others had read for a
  place has to be deleted.
- **Files of one row may contradict each other** over and over, so that a place would
  change without end. Then nothing counts at that place. Only the row's own computer can
  sign such files.
- **No note says that a key file or another note is gone.** One that does is not
  believed in that, and whoever has the file still hands it back. What came before that
  file is still true, since the digest shows it.
- A file that fails, or that does not fit the ones around it, is not applied and is
  named in Settings. The computer asks for that place again, since the service may have
  handed it something else than it hands the others. What a good one holds is then
  judged as [from any other
  store](artifact-replica-sync.md#artifact-sync-publish-and-pull).

### What is held back is noticed

A service can always refuse. It can also keep quiet about something, and that has to
show.

- A file names what its writer had seen. When that is a file this computer has not been
  given, it asks for it, and after ten minutes says what is missing and from which
  computer. When it is more of its own list, it sends nothing until it has read that, or
  until the person, who is told after the same ten minutes, lets it go on. That lets it
  go on for as much of the list as was named by then. Only a file that counts, from a
  computer that is in, can do either. So whoever has a stolen one can hold the others up
  until it is taken off, and no longer.
- What a computer takes back before it got to the service, as a picture without room,
  nobody ever had. So nobody waits for it, that computer included.
- Two different files with the same row and number, both signed, mean that the writing
  key was copied. So does a file that names another before it than the one that is
  there. The computer keeps what it had read of that row and what that leads back to,
  takes no more from it and says to take that computer off. When it is handed another
  than the one that was there before something it had read already, it leaves that out,
  says that the place is missing and goes on. Only the files of the row itself show
  this, never what somebody else says of them.
- **What does not show:** a change that nobody this computer hears from has seen. If the
  computer that wrote it is silent, or the service keeps two computers wholly apart,
  only the service knows. The signed list has the same limit. Settings says when each
  computer last sent something, so a person can see it.

### Exact forms

Each signature, seal and derived key has a name of its own, so nothing made for one use
fits another. The name and the parts after it are joined by `|`, as on the [signed
list](octant-connect.md#accept-once). That text is what is signed, or the `info` of
HKDF-SHA256, whose salt is empty where none is named. Digests are SHA-256 in lowercase
hex. The text of a file is canonical, as [Artifact
format](artifact-format.md#canonical-text) defines it.

| What                     | Made with                                                                              | Name and parts                                                                                                                                                             |
| ------------------------ | -------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Statement                | Host identity key, ECDSA P-256 with SHA-256                                            | `octant/library-keys/v1`, the digest of the list entry that let the computer in, the statement's number, the writing key, the receiving key                                |
| A file's digest          | SHA-256                                                                                | `octant/library-place/v1`, row, number, the digest of the file before it, the digest of its text and, in a piece, the bytes after it                                       |
| File of either kind      | Writing key, Ed25519                                                                   | `octant/library-file/v1`, the digest of the file                                                                                                                           |
| Code at hand             | The recovery code's signing key, Ed25519, beside a key file's signature                | `octant/library-code-here/v1`, the digest of the key file                                                                                                                  |
| Library deleted          | Host identity key                                                                      | `octant/library-over/v1`, the digest of a canonical text: the signed list, the entry that let the computer in, the rows with the number of the last file of each, and when |
| Eight digits once more   | As [accepting](octant-connect.md#accept-once): a hidden half, a signed half, then both | `octant/library-match/v1`, `-answer/v1` and `-code/v1`, with the list and the list entries of both computers in each                                                       |
| Which lock key it is     | 32 bytes from the lock key                                                             | `octant/library-key-id/v1`                                                                                                                                                 |
| The ring key, sealed     | ECDH with a key made for this seal, then AES-256-GCM with a random nonce               | `octant/library-seal/v1`, row, number, the public key it is sealed by, the one it is sealed to                                                                             |
| The ring                 | AES-256-GCM under a key from the ring key, nonce zero                                  | `octant/library-ring/v1`, row, number                                                                                                                                      |
| A locked file            | AES-256-GCM under a key from the lock key with the 32 random bytes as salt, nonce zero | `octant/library-lock/v1`, row, number, which lock key                                                                                                                      |
| The code's receiving key | 48 bytes from the code, modulo the order of P-256 less one, plus one                   | `octant/library-code-receive/v1`                                                                                                                                           |
| The code's signing key   | 32 bytes from the code, an Ed25519 seed                                                | `octant/library-code-sign/v1`                                                                                                                                              |

A zero nonce stands only where a key is used for one text ever.

**Each key and signature has one written form**, and a file with another is refused, in
a statement and beside a sealed ring key too. A P-256 key is a SubjectPublicKeyInfo of
91 bytes with the whole point, in base64url. An Ed25519 key and signature are as
[Artifact format](artifact-format.md) has them.

_Rationale:_ crypto libraries disagree about the other forms. A key that some computers
cannot use would keep them from giving their keys to anybody.

## Taking a computer off

1. The computer where the person does it reads the other's row, also when the library is
   turned off there.
2. It writes the end in its own row, for every row that the other began since it was
   last let in: the last file that it had read and found good. It does so when it knows
   the other and has the key that one of those rows began with. Files that are deleted
   or missing are passed over. The first one that is there and does not open is past the
   end, and so is all that follows, so a thief cannot prevent an end by sending
   something broken or by beginning a row that nobody can open. When files are left out
   only because this computer was not given their key yet, it says how many before it
   goes on, and that another computer can do it better. When more than a minute goes by
   before the next step, it reads and writes it again.
3. It takes the other off the signed list, as
   [today](octant-connect.md#signing-out-losing-a-device-and-starting-over). The service
   gives that one nothing more from that moment.
4. When it has a row, it writes a key file right away, also when it never gave the other
   a key. That holds the end once more, or says that no end was set. So the rest can
   tell the one from an end that is held back. A computer that stopped before it wrote
   this does so when it next starts.
5. Each computer that hears of it locks with a new key before it sends anything more.

- **An end with no removal after it** counts for nothing, so stopping halfway leaves
  everything as it was.
- **When it cannot set an end**, because it never had the library, does not know the
  other or was not given that key yet, it takes the other off without one. The others go
  by the [furthest reading](#which-files-count). The person is told before it happens
  that this is less certain, and that another computer can do it better when there is
  one.
- **When no other computer has the library**, the person is told before it happens that
  nobody can open it after that without a recovery code.
- **A recovery code goes too** when a computer that [had it at hand](#the-recovery-code)
  goes off the list, whether another took it off or it signed out itself. Settings on
  each computer that stays says that it went, and asks for a new one.
- **An end lasts as long as the file that says so.** When the one that set it is taken off
  in turn, and its own row ends before that file, the end goes with it. The other row then
  goes to the furthest reading.
- **Files past an end that another computer had already applied stay there**, as with a
  folder or a bucket. A person who wants one in the library sends it from there, as a
  version by that computer.
- **Signing everyone out** asks nothing about it. The computer where the person does it
  keeps its keys, and brings the library along when it signs in again.
- **It cannot take back what was read.** A computer that is off keeps what it had.

## The recovery code

The code opens the library when no computer that can is left.

- It is 28 characters in seven groups of four, from `0` to `9` and `A` to `Z` without I,
  L, O and U. Typed in small letters, or with I or L for 1 and O for 0, it is the same
  code. The first 26 are random. The last two are the first ten bits of the digest of
  `octant/library-code/v1|` and those 26, and find a typing mistake.
- It is shown once, on the computer that makes it, and only there. The key file with it
  is written when the person has typed its last two groups back.
- Two keys are worked out from its first 26 characters: one receives ring keys and one
  signs. The key file it is made in holds their public halves and the code's own
  signature. Without that signature the file is refused, so the service cannot take it
  away and leave the person with a code that nobody seals to. Every other computer seals
  its ring to the code from its next key file on, without ever having it.
- **A computer had the code at hand** when its row has a key file with the code's
  signature: the one it was made on, and any it was typed on. This goes by the computer
  itself, whichever acceptance and list the row was begun by. So a code is gone when that
  one goes off the list at any time after, and when it never came along to a [list that
  was started over](#when-the-list-is-started-over), since it may be the reason for
  that. That it signed out itself makes no difference: whoever has a stolen computer can
  do that too, and would otherwise keep the code.
- **A code that signs a second time is used up.** A computer that finds the code's
  signature on any key file but the one it was made in, on whatever list and by
  whomever, seals nothing more to it. This is the one thing it takes from a row it does
  not otherwise go by, since nobody without the code can make it.
- **Making a new one** replaces every code its maker knew of, and always one that was
  made earlier in the same row. Each computer that knows the maker then locks with a new
  key, so the old code opens what was written before and nothing after. A code that was
  replaced never comes back. Two that were made at the same moment both stand until
  another is made. Every other computer says of a new code on which computer it was made
  and when, and of one that is gone why it is.
- **It brings back what the computer it was made on knew**, or came to know of since,
  and nothing else. That one may have left before it knew of a computer that came later.
  Each computer works out whether the code would bring back its own row, and when it
  would not, Settings there asks for a new code.
- **It is optional and asked for clearly.** While only one computer has the library and
  there is no code, Settings says that this computer is the only way in. Octant never
  calls the library safe then.
- **Neither the service nor whoever runs it can help** a person who has lost every
  computer and the code. Setup says so before the library begins. They begin again with
  new rows, and [delete the old ones](#deleting).

**Using it.** The person signs in on a new computer and [starts the list
over](octant-connect.md#starting-the-list-over), which asks for a passkey or the
server's code while a lost computer is still signed in. They type the recovery code
there. The computer then:

1. finds the key file that the code was made in, by its public halves, and checks the
   code's own signature on it. That file names the earlier list and a point on it;
2. reads that list and checks all of it, first entry to last. It has to pass through
   that point;
3. follows the library when the list was started over since: where a computer it knows
   began a row on a later list with the same host identity key, it goes on to that list
   too, and so to the last. Where another had taken a computer off on one of the lists,
   it asks first, when that computer has a row from another time it was in, or when the
   one that took it off had itself been taken off by another. It asks nothing about one
   that was let in again on the same list, unless by one that may be stolen too. It
   gives the name, when it was taken off and by which, and asks whether the person had
   it afterwards. Signing out everywhere looks the same as taking off a stolen one, a
   thief can take off the person's own, and only the person knows which it was. Where
   they say yes, a removal by one that they did not have afterwards is nothing;
4. takes the rows that count on any of these lists, for one that knows the computer the
   code was made on, and opens every ring that is sealed to the code. The file the code
   was made in and all before it count from the start. A row goes to its end where one
   of the lists has one. Otherwise every file counts that does on any of them, since an
   earlier list may have been put back and used after a later one was begun, but none
   past the file in which its computer said that it was going. A computer that was taken
   off on one of them, and that the person did not say yes to, counts on the others only
   as far as an end, a reading or what others had `seen`. That is worked out from the
   computers that nobody had taken off, or that the person said yes to, and outward, so
   two that were taken off cannot vouch for each other. Nothing waits here, since nobody
   is left who could say more: a row whose end is held back goes as far as others had
   read it;
5. begins a row of its own on the new list, which [brings the others
   along](#when-the-list-is-started-over). The code signs its first key file too, and
   the person is given a new code. The used one opens nothing that is written from then
   on.

_Rationale, starting from the file the code was made in:_ anyone can seal something to a
public key. Without a file the code itself has signed, a false service could hand the
new computer a list and a library of its own making, and they would be taken for the
person's.

## When the list is started over

Rows belong to the list they were begun on, and a computer goes by its own list alone.

- **A computer on the new list that had the library begins a new row** there. Its first
  key file hands on every lock key it has and says of each earlier row how far it
  counts, and whether that was an end. That brings the library along for everybody that
  knows it. The statement of an earlier row is checked against the list it was begun on,
  which the service keeps.
- **Computers accepted on the new list** are given keys as
  [always](#whom-a-computer-knows).
- **Someone in the person's mail who starts a list over** gets files they cannot open.
  What they add is on their own list, which no computer of the person's goes by.
- **A computer that [keeps its own list](octant-connect.md#when-another-list-appears)**
  sends and reads nothing meanwhile. When its list is put back it goes on with its own
  row where it stopped. It may delete the rows that were begun on lists that came after
  its own, which would otherwise take up room, and asks the person first.

## Deleting

There are two actions, and neither deletes anything from a computer.

### Deleting one artifact

**Delete from Octant Connect…** beside an artifact in [what takes
room](connect-allowances.md#making-room) is its own action, beside [synchronized
deletion](artifact-replica-sync.md#artifact-sync-publish-and-pull), which leaves every
version in the store. The computer writes a **note** and then asks the service to drop
the files it names. The note is a locked file with `gone` in place of the entry: the
artifact, as an entry names it, and at most 10,000 files, each by its row, its number,
the digest of the file before it and the digest of its text with what follows that. Whoever
reads it works out the digest of the file from those. So nobody can say of a file that another
one came before it, and a note that tries to speaks of a file that never was. It never names a
key file or another note. An artifact with more files has several notes.

**What goes** is every file of the artifact that the computer knows of when it is told to: every
version, comment and answer, whoever wrote them, with what they show. It reads the library to its
end first. When the artifact has other versions by then than the person was shown, nothing is
deleted and they are [told](connect-allowances.md#making-room). What is made later on another
computer is not named, and stands beside the deletion.

- The service drops the bytes and keeps that a file was there. A row is still whole for
  a computer that reads later, since the note shows the digests.
- A file that is gone with no such note is shown as missing, also when a note names
  another file for its place. So neither the service nor a note that is not true can
  pass off a loss as the person's wish. The computers that had read the file keep it, and hand
  back what the service lost. What it was told to drop it does not take back, since that place
  counts as filled.
- **The computer that deletes takes in all of it first**: versions, comments and answers, also what
  waits for an earlier file, so Restore has them there as well. What it cannot take in goes too, and
  is then only on the computer that made it: a version that sync
  [refuses](artifact-replica-sync.md#artifact-sync-publish-and-pull), such as one with a password in
  it, or that is nearly as long as an entry may be.
- **Every computer shows the artifact as deleted**, the one it was deleted on included: it reads
  **Deleted on** that computer, with **Restore**. Each works that out for itself from the versions
  that it holds and the note names, and records it as a [synchronized
  deletion](artifact-replica-sync.md#artifact-sync-publish-and-pull) from there. It goes by the
  files, whatever the note says that it is about: each artifact that one names versions of shows as
  deleted, and at once. It does so only once the note is at the service, since one that is not may
  still be taken back. The version that stood in a thread on the computer it was deleted on counts
  as deleted by the notes of that deletion alone, sent or not. One from an earlier deletion says
  nothing of it.
- **What a computer holds stays** until it is deleted there for good. Restoring the artifact, or
  changing it, sends it anew. Such a version names up to sixteen earlier ones, also the last of
  those that this computer had deleted for good, so a computer that was away meanwhile goes on from
  the one it has. It shows two versions only where that one is from before all of those. A computer
  that turns the library on later with **Everything already here too** sends the versions that it
  has, but none that it knows was deleted there, also where it learns that while the rest still goes
  out. One that it never read there does go, and shows as deleted until somebody restores or changes
  the artifact.
- **What waits to be sent of it is withdrawn** on the computer that it was deleted on, before
  anything else, so that no version, comment or answer from before goes out after it. That is
  [written down](artifact-replica-sync.md#artifact-sync-publish-and-pull) too, and holds after a
  restart.
- **A file may have arrived without its computer hearing of it**, when the connection was gone right
  then, and be deleted on another before that is made up for. The service says only that some file
  was deleted in that place. A note that gives this one's digest shows that it had arrived, so its
  computer goes on after it. Where no note does, something else was there, and it begins a new row.
  Its own notes do not count for that, since they wait behind that file. What arrived so counts as
  sent before any deletion is taken in, so the artifact shows as deleted on that computer too. The
  same goes for a change that an older backup has waiting once more, also where the artifact was
  deleted for good since and its text is gone here. It keeps back nothing that waits after it.
- **It goes on by itself** once the person has said yes, after a restart too. While the service is
  away the note waits. While the library is off on that computer none goes out, and it goes on once
  it is on again. A note that the service lost is handed back first, and no other deletion waits for
  that. One from an earlier row of this computer is written anew, since it may be that nobody can
  hand that back.
- **After [a restore](#backup-and-restore) that brought the files back,** the computer that wrote
  the note asks again, in each row that it ever had. It does so once the service has had more files
  than it should for an hour, since until then another computer may still be at it, and then once a
  day until they are gone. For each file it goes by the newest note that it wrote, and writes one
  more only when the service does not go by that. Nobody else asks for it. When that computer is
  gone too, the files take up room until everything is deleted.
- **It is refused** on a computer that waits for another's keys, since it cannot tell what those
  files are of. What it cannot read for good, as from an earlier list, may be of the artifact as
  well. That stays, and is listed as what this computer cannot read. It is not refused for an
  artifact whose thread is in Plan: the person does it themselves in Settings, and nothing in the
  thread changes.
- **What the computer has no [right](#who-may-do-what) to** stays, and the person is told so. That
  takes a row by a computer that never gave its keys to this one or to anybody that did, which is
  rare. The service also refuses a note that another computer handed back, or that is older there
  than the files. So the computer writes one anew, and says that something stays only when that is
  refused too. It asks again once a day. [What takes room](connect-allowances.md#making-room) has a
  line for it. The computer that sent it removes it with everything else.
- **No other answer ends it.** A service that says anything else, or something in between that does,
  is asked again with the next look.
- **A note takes 4 KB**, so a small artifact with one version makes no room.
- A thread that is deleted for good on a computer takes that computer's copy with it, and nothing on
  the service.

_Rationale, a deletion that every computer works out for itself:_ a note can only name files. Who
wrote it may have other versions than the computer that reads it, and no text that says what was
deleted could be true for all of them.

### Deleting everything

**Delete everything on Octant Connect** removes every row the asker has a
[right](#who-may-do-what) to. It never deletes an artifact on a computer. The library
turns off on each, which says who did it. Turning it on again begins a new row.

- **A computer that is in** does it at once, after one question. It signs which rows are
  over. The others go by that when they know it and it is in. When it has been taken off
  since, they ask their person whether to send everything again, in new rows.
- **Someone who has no such computer** can order it for every row. That takes the
  server's code, or a passkey that was added on a computer with a right to them, which
  the service [keeps](octant-connect.md#what-the-service-keeps). A passkey added by
  somebody who started the list over from the person's mail is neither. It happens after
  seven days. The address is mailed, every computer says so, and any computer with a
  right to the rows can stop it, one whose sign-in
  [waits](octant-connect.md#what-a-sign-in-that-waits-may-do) included.
- **A mailed code or a provider alone is never enough.** Who has nothing else asks
  whoever runs the service, or leaves the old rows. They harm nothing, but take up room,
  and new versions wait when the storage is full.
- **It stays over.** The service keeps which rows are over and the signature. A computer
  that goes by it takes nothing more from those rows and hands nothing of them back.
  After the service was put back to before that, any computer hands the signature in
  again. What was ordered without a computer has to be ordered again.
- [Removing the
  account](octant-connect.md#signing-out-losing-a-device-and-starting-over) on the
  server removes the library with it.

## What the service does

It keeps the rows and hands them out. On every request it works out who is asking [from
the signed list](octant-connect.md#what-a-sign-in-that-waits-may-do).

### Who may do what

A computer that is in has a **right**:

- to its own rows;
- to every row that gave it keys, and to every row that a computer which gave it keys
  has a right to;
- to every row that a recovery code opens, when that code has signed this computer's
  first key file. A code gives none, to any row, when a computer with a right to the row
  that it was made in had said before that file came that the code was replaced, or was
  at hand on a computer that is off. That it was used takes no right away, so a computer
  that was still there does not lock out the one that was recovered.

A computer that another one took off a list has none from before that, and a code gives
it none either. A list that [an earlier one was put back](octant-connect.md#starting-the-list-over)
in the place of says nothing about that: somebody in the person's mail could have let their
computers in there and taken them off again. The service goes by what key files say in the
open, in the order they came. It keeps at most 2,000 such things of one computer and
50,000 for an account. When one has said more, or more than 20 rows began with a code, no
code gives a right there.

| Request                                   | Who may                                                                                                                                                                                                 | What it checks                                                                                                                                                         |
| ----------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Read rows, and the lists they name        | A computer that is in                                                                                                                                                                                   |                                                                                                                                                                        |
| Begin a row                               | A computer that is in                                                                                                                                                                                   | The statement, that it names the entry that let this computer in, and that its number is higher than any it has for that entry                                         |
| Add to a row                              | The computer whose row it is                                                                                                                                                                            | That it is the next number, its size, the space left, and for a key file the signature and what the file names of the list. A place is filled once                     |
| Hand back what is missing after a restore | A computer with a right to it, counting the key files it hands in                                                                                                                                       | The key files' signatures, their statements against the list, and that the place is empty. What the row's own computer sends takes the place of what another handed in |
| Drop files                                | A computer with a right to all                                                                                                                                                                          | That it names a file this computer itself sent after all of those it drops, and that none is a key file. The other computers check that this file is the note          |
| Delete rows                               | [As above](#deleting), those begun on a [later list](#when-the-list-is-started-over) by a computer whose list was put back, and those of a computer that is off the list that stands, by one that is in | The right, which list came first, or who is off                                                                                                                        |

- **It says that something is new.** A computer that is online hears it over its open
  contact, with nothing about what. Each looks every five minutes as well. Only one that
  has said that it keeps a library is told, and it says so only to a service that has
  answered it about one.
- **Off until the operator turns it on.** Turning it off again stops new versions, and
  an account that never had a library begins none. Whoever has one can still read and
  delete it, and send key files and notes.
- **How much room an account has** is its [allowance](connect-allowances.md): 1 GB on a new
  service, and 10 GB for all accounts together, which the operator can change. 1 GB is about
  25,000 versions of a 40 KB page, or a few hundred pictures. An account has at
  most 200,000 files at once, a million places that ever had one, and 20,000 rows. A
  computer begins at most 50 rows for each time that it was let in. Rows that are over
  leave their names. Of rows that the service does not have, an account may say 1 MB and
  10,000 names, so that a restore is told of them and nobody fills the service with them.
- **A computer counts what it is given, and not how far a row is said to go.** It stops
  for that time when more came than an account can have, so a false service cannot keep it
  reading for ever. How far a row goes is not held against the service: somebody at a
  stolen computer can hand back files far ahead in another's row.
- **When it is full**, new versions wait on the computer, and [the person is
  told](connect-allowances.md#it-is-said-beforehand) before that and then. Nothing
  old is dropped to make room. Key files and notes still fit, up to 8 MB that each
  computer sent, in whichever row, and 256 MB for the account. What a computer has not
  used of its part is kept for it from all that were let in later. The service keeps 1 GB
  of its disk free for them and for everything else it does.
- **[The panel](octant-connect.md#the-panel)** shows how much each account and the whole
  service uses, and sets how much each may. It cannot open, change or list files.
- **What an account sends and reads counts toward [its
  share](octant-connect.md#reaching-a-computer-when-away)**, and so does the work of
  finding out who has a right to what, which grows with what its own computers put
  there. A request that comes too soon is told how long to wait. Connections to a computer
  go before the library there, so a large video does not slow down a remote session.
- **A computer reads for at most 20 seconds at a time**, and lets what waits to be sent have its
  turn in between. So a first look at a large library holds nothing up.
- **Who sends is known before anything is read.** The request is signed over the digest
  of what follows, and the service reads no more than was announced. Nothing is spent of
  an account's share for a sign-in that is not in.
- **A row's name is its account's own.** Nothing that one account says of a name has a
  bearing on another's.

_Rationale, an end to what key files may take:_ a stolen computer that is still in could
otherwise fill the disk for everybody. Each computer has a part of its own, so a stolen
one cannot use up what the others need to take it off, not even with the help of those
that it lets in itself. Once they are off, any computer that is in may delete what they
left there, though they gave their keys to nobody. A stolen computer gains nothing by
that: it has a right to the rows of all that gave it their keys as it is.

### Backup and restore

- A file never changes, and one that takes its place has another name, so a backup copies
  it once and names it again in each later one.
  What the service knows of each is copied every time.
- What was deleted leaves the backups on the server after 14 days, unless the operator
  sets another time. Copies kept elsewhere last as long as the operator keeps them, and
  the operator's privacy text says how long that is.
- **A restore adds and never takes away.** What came since the backup stays, and so does
  what was deleted since: a file that was dropped is not put back, and a row that is
  over stays over. An account that is newer than the backup stays when it has rows, with
  its lists, and lets nobody in before the operator adds its address again.
- The service looks its disk over once a day. A place whose file is lost there counts as
  empty from then on, so that a computer hands it back. A disk that does not answer has
  lost nothing. What the service does not know of goes, unless it came within the hour,
  since it may be a backup that is being put back.
- **After a restore** the service has less than the computers. Each sends what is missing from its
  own row before anything new, and what is missing from a row whose computer has not come within a
  day. A locked file is locked anew, and the digests still fit. To be able to, a computer keeps the
  signed text of every file it has read, as sync does with [its
  entries](artifact-replica-sync.md#artifact-sync-publish-and-pull) today. The service had all of
  that before, so it goes back also while its thread is in Plan. What no computer has any more, as
  when the only one that had it deleted the artifact for good, is
  [missing](#what-is-held-back-is-noticed). A computer that comes later can then miss what was sent
  just before and after it too, as [below](#threats), until those artifacts are changed.

## Threats

| Who                                                                   | Can                                                                                                                                                                                                                                                                                                                                                                                                   | Cannot                                                                                                                                                                                                                                                                                                      |
| --------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Someone who controls the service, its disk or a backup                | See the account, which computer sent a file, when, how many there are and roughly how large, which were dropped together, who gives keys to whom, and that there is a recovery code. Refuse, hold back or delete. Put a key of its own in place of a new computer's, with about one chance in 1.1 million for each computer that is in and half hour it waits, and then do what a stolen computer can | Read an artifact, its name or its Project. Change or add one. Move a file to another place. Bring back a computer that was taken off                                                                                                                                                                        |
| Someone in the person's mail                                          | Sign in and ask to be accepted. Once no computer on the list has a sign-in left, start another list, download the locked files and use up the account's space                                                                                                                                                                                                                                         | Open the library, add to what the person's computers go by, or delete from it                                                                                                                                                                                                                               |
| Someone with a computer that was taken off                            | Read what it had. Read what was written before the others learned of it, if the service gives that out all the same                                                                                                                                                                                                                                                                                   | Read what a computer that has seen the removal sends. Have a file of theirs count on a computer that has seen it, when that one knows the computer that took it off, is given its row, and an end was set, other than as said below                                                                         |
| Someone at a stolen, unlocked computer that is in                     | Everything the person can: read, write, delete, take the others off, let one of their own in, make a new recovery code, delete everything on the service. Hold the others up until it is taken off                                                                                                                                                                                                    | Do it unseen, since the others say that a code was made, a computer let in or taken off, an artifact deleted, or the library deleted. Keep the code once that computer is off. Swap a file of another's row, or end or shorten one without taking its computer off. Keep another from writing its key files |
| Someone who finds the recovery code                                   | Open every file they get hold of: from the service or a backup. If they can also start the list over as the person, bring the library to their own list and delete it                                                                                                                                                                                                                                 | Get the files with the code alone. Make the person's own computers follow                                                                                                                                                                                                                                   |
| A program or agent that runs as the person on a computer, unsandboxed | What the person can there                                                                                                                                                                                                                                                                                                                                                                             | Be given a tool for it by Octant                                                                                                                                                                                                                                                                            |

- **What a stolen computer did while it was in stays done** once it is taken off: what
  it wrote, what it deleted, the code it replaced, and whom it took off and where it
  ended them. One that it let in stays in until it is taken off too, and Settings gives
  who let each one in. In a row of its own it can sign that something else came before a
  file, over and over. That shows, and costs what it wrote after the ninth such place
  and nothing from before the first. It can say that it had read a file that never was,
  where the newest of a row was deleted. Then that shows as a loss.
- **It can delete comments and answers without a word.** A note that names none of an artifact's
  versions shows nothing as deleted. The computers that had read those files keep them, and one that
  comes later never hears of them. Pictures that such a note names are sent again by the computer
  that made the version, and [after a while](#who-sends-it) by another that has them, since that
  version still stands.
- **A lost file can take others along, for a computer that comes later.** An end or a
  reading names what leads back when it is written. When the service loses a locked file
  after that, from the middle of a row that has stopped, a new computer cannot tell what
  came before it, down to the next file that an end, a key file or a reading names. It
  shows all of that as missing. The same goes for a deleted file when the note about it
  counts no more. A computer that had read them keeps them, and hands back what the
  service lost.
- **Holding files back can shorten a row that is being ended.** A false service that keeps
  very many files of it from the computer that sets the end makes that many places that
  nothing leads back past. That computer says what is missing and what is left out before
  it goes on, and another one can do it better.
- **A new computer cannot tell what it was not told.** One that comes in by the recovery
  code alone, with no other computer left, has only the service's word that it was
  handed the newest files. A false service that works together with someone who has a
  computer that was taken off could hide that it was, leave out what came after, and add
  files of theirs to what the person gets back. The same goes for someone who was given
  a computer that had signed out itself. What the person writes afterwards is locked
  with a new key that none of them has.
- **A new computer has its person's word for who accepted it.** A false service that
  works together with someone who has a computer that was taken off can show a new one a
  list on which that computer is still in, and say that it was accepted there. The new
  one names the computer and asks. Somebody who answers yes without having typed the
  digits there gives it what the new computer writes.
- **A computer kept in the dark goes on as before.** When a false service hides that a
  computer was taken off, the others send under the old key and take that computer's
  files until they hear of it from each other. Where no end was set, what they took
  counts as read.
- **Where no end was set, one computer can be shown what the others are not.** Someone
  who has a computer that was taken off can sign other files for places that nobody had
  read, and a false service can give them to one computer alone. They change nothing
  that another had read. The same goes before an end, where the file after a place was
  lost in a restore, or where this computer has not been given the key to it. One of
  theirs that somebody had read may take the place of a real one there, until the next
  one can be read. A key file of theirs cannot, where the end leads back to another or
  past that place.
- **What an artifact quotes can move its size.** Someone who can both put text into an
  artifact and see its size learns a little by trying. Fixed steps and one size for each
  version keep that slow.
- **A large video shows as one.** Its pieces come one after another, so whoever runs the service
  can tell that something of about that size was sent, by which computer and when. Neither what it
  is nor which artifact shows it can be told from that.
- **A stolen computer that is in can fill the others' disks**, as far as the account has room on
  the service. Each stops taking pictures, videos and fonts in while less than 1 GB is free there,
  and goes on with texts. What comes for an artifact that a computer does not have goes from there
  after a day.
- **It can say what a version shows** where the computer that this version is from has said nothing.
  That is no more than it can do with a version of its own, and what the other says takes its place.
  Nothing that it signs makes the others let go of what they have, or keeps waiting what a computer
  sends of its own versions. What one would send in the place of another it can hold up for a day,
  and for longer by sending some of that itself now and then.
- **Storing is still storing.** Whoever runs the service for others holds data they
  cannot read, answers for it, and tells people so.

## Accepting takes eight digits

[Accepting](octant-connect.md#accept-once) showed six digits at first. With six, a false
service has about one chance in 11,000 for each new device and half hour, and what it
won was a list of computers it still could not open. With the library it would win every
artifact. Eight make it about one in 1.1 million.

- Eight digits replace six for every device, phones too. They are shown in two groups of
  four.
- An updated computer never takes a six-digit code, whatever the service says about the
  other's version. It says to update Octant on the new device first. Taking both would
  let a false service choose the weaker one.
- An updated device shows eight and never six. A computer that only knows six never
  finds a match for it, so the person accepts it on an updated one.
- An older computer on the list can still accept an older one with six. What it lets in
  [is not known](#whom-a-computer-knows) to the others, and so is neither given keys nor
  believed.

_Rationale (maintainer decision, 2026-12-26):_ the digits are typed once for each
device, and two more cost a second.

## Where it appears

- **Settings › Computers & devices › Sync** offers None, **Octant Connect**, a folder and
  a bucket. A computer has one at a time. Choosing Octant Connect opens a part of its own
  and sends nothing. Leaving it for another place asks first, and turns it off. Before
  the computer is signed in, that part has one line and a way to Octant Connect.
- **Turning it on** says what is sent, that whoever runs the service cannot read it, and
  that nobody can help without a computer or the code. It asks whether to send **New
  versions only** or **Everything already here too**, with the number of versions that are
  not there yet and how large they are with what they show. Nothing is chosen beforehand. It says
  so when there is not room for all of it. The first computer is then offered a recovery code.
- **Turning it off** takes hold at once and deletes nothing. No version, comment or
  answer goes out any more, one that waits for its turn or that did not get through
  included. One that was on its way is asked about, since the service may have it
  without having said so, and is taken back if it does not. If it does, that one is
  taken in like any other once it is on again. One that the service told to wait is not
  tried again, and one that the service lost is not handed back before it is on again.
  Key files still go. What was not sent stays on the computer. The page goes on showing
  Octant Connect until the person leaves it.
- **Coming from a folder or a bucket**, a computer that is in a replica there leaves that
  first. One that only chose the place stops using it. With **Everything already here
  too** it sends every version it holds that the library lacks, those another computer
  wrote included, under its own name. A version that it can read there is not sent again, nor is one
  that it knows was [deleted there](#deleting-one-artifact). Until
  another computer has handed on its keys it cannot tell, so a version that both hold may be sent
  by each, and takes room twice.
  While the library is on, sync through a folder or a bucket cannot be turned on. While
  one of those is on, turning on the library and using a code both say that it stops.
- **The status** is one of: up to date, sending or reading with how much is left, signed
  out, waiting for eight digits, waiting for another computer to give its keys, waiting
  for the list to be settled, no room left, paused by whoever runs the service, something
  is missing, or not syncing and why, which may be this computer itself, as when its disk is full.
  Once every change is where it should be, it says how many
  pictures, videos and fonts are still to go or to come, and how large they are. When they wait for
  room on the service or on this computer's disk, it says that. Each says what the person can do. **Go on without
  it…** stands beside a list that is waited for. It waits for keys only to a file under a
  key that a computer which is in says it locks with. No key will come to any other.
- **The recovery code** says whether there is one, where and when it was made, whether it
  would bring back what this computer has, and what became of the last one. It says
  nothing before the service has answered, since what is kept here does not tell that. A
  new one is made there, and is ready only when the service has it. Until then it says
  that the code is not in use yet, and sends it by itself. **Use a code…** takes its place
  where this computer cannot open what is there.
- **Your computers** lists each that is in, and whether it is in step, off, waits, or
  sent something that is missing. It names one whose key seems to be copied.
- **Space used** says how much of the account's room is taken, and from four fifths on that little
  is left. A notice [says it too](connect-allowances.md#it-is-said-beforehand). **What takes
  room…** lists the artifacts, and **Delete from Octant Connect…** beside each [makes
  room](connect-allowances.md#making-room).
- **Older artifacts** shows when rows from an earlier list take up room and this computer
  cannot open them. It offers the code, and on a computer with no part in the library,
  deleting all of it in seven days. While that is ordered, every computer says when, with
  **Stop it**, one that had the library on and syncs through a folder or a bucket by now
  included.
- **Delete everything on Octant Connect** stands under the space that is used, and asks
  once. Afterwards every other computer says which one did it, and that its own artifacts
  are still there.
- All of it is done in a window on that computer, or with `octant connect library`
  there, which says the same and asks the same. A script that chose what to send with
  `--send` is asked nothing, and is told what stops and what does not fit. A recovery code
  is typed at its question and never given as an argument, where a shell would keep it,
  and it is shown on a terminal only, never written to a file or another command. A paired
  browser sees how it goes, with how much waits whatever the reason and how much room is used, and
  none of the rest. It changes nothing. A phone shows none of it.
- An app that does not know this store leaves it alone, and one that meets a newer
  format says to update and settles nothing.

_Rationale, a window or a terminal on the computer itself:_ a paired browser or an agent
could otherwise send a person's artifacts to a service, read a recovery code, or delete
the library.

## What this leaves out

- **Named people.** An artifact that is shared gets a small locked library of its own, as
  [Connect shared artifacts](connect-shared-artifacts.md) describes. It is not built yet.
- **Locking a folder or a bucket.** The locked file would work there. Their
  [membership](artifact-replica-sync.md#membership-as-wired-today) stays as it is, and what their
  artifacts show stays on the computer that has it.
- **Reading keys first.** A new computer opens nothing before it has the newest key files, which
  lie last in each row. So it downloads everything first, which takes a while where there are many
  videos.
- **Choosing what a computer keeps.** Each has all of it.
- **Accounts nobody uses.** How long an unused library is kept is for the terms of
  whoever runs the service.

## Verification

- **Fixed examples** are checked in, for a reader in another codebase, in
  `docs/design/fixtures/connect-library/vectors.json`: a statement, a key file with a
  receiver, a code and a row it counts, a recovery code with its keys, a locked file
  at the smallest size and at a step, a list of what a version shows, and a piece. They have
  damaged twins that must be refused, each for one thing: another row or number, another lock key, a changed length, padding that
  is not zero, a signature by another writer, a key or signature in another form, a
  place that does not fit the files before it, a recovery code whose signature is gone,
  a size that is a step too large, something left over after the compressed text.
  A reader that shares no code with the first reads the examples and what each build
  writes. The largest file is made and read in a test, and a key file with the most of
  everything fits.
- **Whom a computer knows:** one that came in with six digits, one that says it knows
  itself, and one that only those two know get no keys, and nothing in their rows is
  applied: no artifact, no note, no recovery code. Two that were accepted on a third
  know each other after the third is taken off.
- **Which files count:** a swapped file, one past an end, one whose origin is another
  row, and one from a row that waits do not. An end that was set after the removal, or
  by a computer that did not take that one off, counts for nothing. One that is held
  back is waited for, and one that could not be set is not. All of this is tried with
  artifacts deleted for good in every row. Two computers that read the same rows and
  list in any order reach the same library, also after the list was started over.
- **A stolen computer that is still in** says whatever it can sign: other files, ends and readings
  for every row, more of the list than there is, names, codes and keys by the thousand, and notes
  about files it never had. The others lose nothing that they had read by it. They go on, and take
  it off with an end in each of its rows. What the one who sets that end had read is in it. Notes
  that are not true hide no loss and take nothing along. Neither does a file of its own row that
  names another before it, or a key file that names one that was deleted or never was a key file,
  whether the row is ended, its computer goes itself or nobody sets an end. A note that says to be
  about one artifact and names another's versions shows both as deleted. A row of tens of thousands
  of files that contradict each other is read in a moment.
- **A recovery code** that was replaced, used, or at hand on a computer that is off is
  sealed to no more. Typed after another computer has said that it was replaced, or went
  with a computer that is off, it gives no right.
- **Every order of steps:** taking off, giving, making a code, starting over, signing
  out everywhere, putting a list back and restoring a computer or the service are run in
  random order, with stops halfway and computers away, with and without a stolen
  computer among them. All that are in end on one library, each can send as soon as it
  has read the list, and none waits for something that cannot come.
- **What an artifact shows** is the same on another computer: a picture whose file changed after the
  version was made, one whose path is something else there, a generated picture, a downloaded font,
  and a video in many pieces, also when the computer that sends it stops halfway and another goes
  on. A thing that several versions show is sent once. A piece that is not what it says is passed
  over, and comes from another computer. Without room on the service or on the disk the rest waits,
  and texts and what is smaller go on. Nothing of an artifact whose thread is in Plan goes out, also
  when it is put in Plan halfway through a video, and nothing that the thread may not read. What a
  stolen computer signs of it keeps nothing else waiting and makes nobody let go of a file. When it
  has the pictures of another's version dropped, says that they are there, or puts others in their
  place, a new computer gets the right ones all the same, also where the library was off meanwhile
  on the computer that made the version, or its copies were lost. After an artifact is deleted for
  good, no name of a file that it showed is left there, whoever is signed in, nothing that was
  signed of it goes out, nothing else waits for it, and a later version brings its pictures again.
  That holds where Octant stops at that moment, where some of it was about to be signed, sent or
  taken in, and where its disk is full or does not say which libraries there are, which the person
  is told. What the service lost goes back to it all the same. An older backup of its own database
  deletes nothing, also where not every library could be gone through, and brings back what was
  deleted for good after it, as one version and with its pictures, and with a word of what the
  service does not hand out. What was sent in the place of something that never was comes back too.
- **Deleting one artifact, and what takes room,** are tested as [the allowances
  say](connect-allowances.md#verification).
- **A false service** in a test holds back a file, a key file and a list entry, shows
  two computers different rows, makes a library of its own for a recovery code, swaps a
  new computer's key, and works together with a computer that was taken off. Each shows
  up as this page says, or gets no further than it says.
- **Someone in the person's mail** starts the list over, twice, adds a passkey and tries
  every request in the table. None opens the library, adds to what the person's
  computers go by, or deletes from it.
- **On real computers:** take one off while it writes, lose all and recover with the
  code, fill the storage, restore the service from a backup, see the pictures and a video of an
  artifact that another one made, delete an artifact and the whole library.
- **Nothing readable** is found in the service's disk, memory dump, log or backup after
  a library with known words in it was synced.
- **An independent review** of this design comes before any of it is built, and one of
  the finished code before the library is offered to people who do not run the server.

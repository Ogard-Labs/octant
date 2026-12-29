# Artifact replica sync

This topic specification owns how artifact replicas are written, read, and
reconciled: what each entry kind means, the store contract, membership
derivation, publish, pull, restore, comment and decision-form answer sync, the
synced library, binding, and store selection.
[Artifact format](artifact-format.md) owns the bytes: the canonical text of an
entry and a bundle, the keys a store holds them under, what a store is asked
on the wire, and the conformance vectors. Architecture owns what a replica is
and its boundaries
([Architecture: persistence](../architecture.md#persistence)) and the membership
and store-endpoint security rules
([Architecture: security and authority](../architecture.md#security-and-authority)).
Whoever runs a folder or a bucket can read what is in it. Octant Connect can
hold a store that whoever runs it cannot read. It has its own membership, and
[Connect artifact library](connect-artifact-library.md) owns it.

## Entries

A store a person sets aside for sync holds one
write-once JSON entry per committed artifact version or deletion, at
`<instanceId>/<sequence>.json`, with a detached signature beside it at
`<instanceId>/<sequence>.sig`. The payload is the artifact bundle the
artifact mirror writes (`octant.artifact-bundle/1`),
not a second document; on the computer that wrote a version the two differ
in one header line, as [Artifact format](artifact-format.md#artifact-bundle)
says. Reconciling an
artifact entry appends a version, keeps both
heads when two computers revise the same parent, or records a tombstone. It
cannot overwrite. An unknown or revoked instance, a bad or missing
signature, a content-hash mismatch, or an entry that names a local artifact
as foreign is refused. Artifact entries share each instance's sequence with
its membership records, and a writer skips a slot someone else's file
took, so a sequence has gaps by design: an artifact entry waits as
`sequence-gap` only while an earlier slot of its writer that the store
lists has no lasting verdict on this host - a membership record held, an
artifact entry applied or refused for its own content, or a file found not
to be a valid record. A slot the store does not list never holds it back.
An unknown entry format fails closed. A later version after a tombstone appends; the
tombstone stays in the history. A restore is the one exception to waiting
on a gap, and only for versions and tombstones: see artifact sync below.
A `canvas-comment` entry carries one change to a Canvas's comment
threads - a comment, a reply, a resolve, or a `tombstone` deleting a
comment and its replies - with the artifact origin, a content hash over
the canonical change, and `after`: for each other computer, the newest
comment entry on that Canvas its writer held when the change was made. A
comment carries its author, text, anchor, and time; the device it came
through stays on its computer. A comment entry waits as `sequence-gap`
until its writer's earlier listed slots are settled and every slot its
`after` names is applied or settled here, so each computer applies
comment changes in an order its writers saw. Its other rules are a
version's: signed, write-once, refused when its writer is not admitted,
its hash does not match, it names a local artifact as foreign, or its
text fails the share filter.
A `canvas-choice-answer` entry carries one change to a Canvas decision form's
saved answers — a saved answer (`set`, with the question fingerprint, chosen
option ids and labels, optional written answer or note, recommendation flag,
author, and time, never the `keeps` the admitting host pinned, which name
versions on that computer and are dropped on the way out and on the way in;
the same choice arriving under the same fingerprint keeps the pin made here) or
a `clear` (with author and time) — with the artifact
origin, a content hash over the canonical change, and `after`: for each other
computer, the newest choice-answer entry on that Canvas its writer held when
the change was made. It reuses the comment entry's ordering and admission rules
unchanged: signed, write-once, waiting as `sequence-gap` until its writer's
earlier listed slots and every slot `after` names are applied or settled here,
and refused when its writer is not admitted, its hash does not match, it names
a local artifact as foreign, or its text fails the share filter. An older
reader that does not know `canvas-choice-answer` fails closed and settles its
slot as unreadable, as it does for any unknown entry kind.
The detached signature covers an entry's encoded bytes whole - origin, kind,
parents, the claimed content hash, and the bundle - so a rewrite of any of
those is a different signature, not the same one the log recorded. The log
also carries membership records, in entry format `octant.replica-entry/2`:
every entry's origin carries its writer's public key, and an instance id is
derived from that key, so whether a record is valid depends on its own file
alone. Who counts as a member is described under artifact replica
membership below.

## Store

A replica-store contribution offers list, get, and
put-if-absent. put-if-absent returns already-exists and leaves the existing
bytes unchanged. The store's status is ready, not-connected, or refused. A
disabled or uninstalled store is not offered and is not called. The in-tree
folder store writes only under `<folder>/Octant Sync/`. A write lands in a
temporary file in that same directory, then an exclusive hard link onto the
key only when that key is absent, so a published key is never replaced or
half-written. A half-written temporary file is not an entry. A
file the sync client has not downloaded, and a conflict copy the sync client
left behind, are reported instead of being treated as entries. A folder
outside the user's home is refused unless the standing access-outside-project
approval exists — the same rule as the artifact mirror's global folder. Its
Test connection writes one empty probe under `Octant Sync/.octant-probe/`
through the same confined write-once path, deletes nothing, and `list` skips
that directory. The
in-tree S3-compatible store sends every request to the configured endpoint and
only while sync is on. Its settings are the endpoint URL, region, bucket,
optional key prefix, and path-style or virtual-host addressing. The access key
and secret live in the host credential store — macOS Keychain or freedesktop
Secret Service — in the bucket-key namespace described under replica store
selection, and are never journaled. A plaintext endpoint is refused and
no credential is sent on it. A publish uses a conditional create
(`If-None-Match: *`), and an endpoint has to enforce it:
[Artifact format: store](artifact-format.md#store) says why a store that
replaces a key is no store for this format. The store module also holds a
HEAD-then-PUT fallback for a provider without the header. It can race, no
setting selects it, and a host always sends the conditional create.
[Artifact format: a bucket](artifact-format.md#a-bucket) lists the requests
a bucket is sent and the answers the host acts on. A
failure is a typed outcome — unauthorized, not-found, throttled, unreachable;
a throttled or unreachable answer is retried a bounded number of times with
backoff, while a rejected credential or a missing object is not. A Test
connection action writes one probe object in a reserved key namespace and
deletes nothing; `list` skips that namespace. Publish and pull are not this
store; they call it.

## Membership, as wired today

Membership is a pure
function of two inputs: the founder this computer pinned, and the set of
valid membership records it holds. Two computers that hold the same records
derive the same members, keys, parents, and cuts, whatever order they read
them in.

- **Records.** Every record is a write-once file at
  `<instanceId>/<sequence>.json` with a detached Ed25519 signature beside it,
  and its origin names the writer's id, name, sequence, and public key. The
  instance id is the first 16 bytes of SHA-256 over the key's SPKI bytes,
  written as a UUIDv8. A record is valid when its body decodes, its origin is
  the path it is filed under, its id is its key's id, and the signature
  verifies under that key; an approval is valid only when its subject is
  its subject key's id. Nothing else is consulted, so every reader reaches
  the same verdict, a key once admitted cannot be replaced, and an old key
  is always the old identity. A file is a record only in its canonical
  bytes: the body is exactly the encoding of the entry it decodes to, a key
  is written as its own base64 text, and the signature file is exactly the
  signature's 88 base64 characters. A copy with a byte-order mark in front
  or an invalid UTF-8 sequence decodes to the same entry, and one with spare
  bits set in a key's last character names the same key bytes in another
  text, so its writer could file one record in several byte forms, each with
  a valid signature and a different hash; such a copy is unreadable, or a bad
  signature when the signature file is the odd one. The key has to be sound
  as well: the 44 bytes of an Ed25519 SubjectPublicKeyInfo, its number below
  the field prime, and not a point of small order. The runtimes a host runs
  on disagree about such keys, and a key of small order has no secret: under
  the neutral point one fixed signature verifies for any bytes, and under
  the others for one text in two, four, or eight. So a record under one is a
  bad signature on every host. The first half of a signature is held to the last of those
  rules for the same reason: a key holder can choose one of small order, one
  runtime then takes the signature and the other refuses it, and two
  computers reading one store would hold different records. A file signed
  that way is a bad signature on every host. A record longer than the
  journal keeps is unreadable too: 65,536 UTF-16 code units for a membership
  record and 8,388,608 for an entry about a Canvas, which is twice the number
  of the bundle bound and past anything a host publishes. A host could not
  keep such an entry once it applied it, and a pull that stopped on it would
  stop at the same slot on every computer, every time. The kinds are
  `replica-founded` (the
  founder's sequence 1), `join-request` (a joiner's sequence 1, with the
  time it was written), `join-approved` (subject, key, and name),
  `join-accepted` (signed by the joiner, naming the one approval it
  accepted by writer, sequence, and SHA-256 of the approval file's bytes,
  and the founder it pinned), `revocation` (subject and cut, the last of
  the subject's sequences that still counts, 0 meaning none, and `kept`,
  described below), and `replica-left` (signed by a member leaving, at a
  sequence after its first, naming the founder it pinned). Version 1
  entries fail closed.
- **Kept slots.** A revocation names, as `kept`, which of the subject's
  slots at or before its cut its writer read as the subject's own valid
  signed entries: membership records it held, and artifact, comment, and
  choice-answer entries it published, settled, or read in the revoke's own
  read. `kept`
  is an encoding version (1) and ascending runs of sequences that never
  touch or overlap, all at or before the cut, at most 1,024 of them. A slot
  the revoker did not read as the subject's (empty, listed but not
  downloaded, a file that is not a valid record, or another writer's file)
  is not kept, and an entry the subject's key signed there does not count
  on any computer, whatever its kind; an artifact entry after it does not
  wait on it, nor does a comment or choice-answer entry whose `after` names it. A revoker whose view needs more runs moves the cut earlier,
  to the end of the last run that fits. A reader that does not know the
  encoding version fails closed on the whole record. A revocation without
  `kept`, as written before it existed, keeps every slot at or before its
  cut, as it always did.
- **Derivation.** Two different records in one slot can only both be signed
  by the key holder, so a second one is evidence the key was stolen: that
  computer is capped just before the slot, and records at or after it do
  not count. Each computer's parent comes from its own lowest-sequence
  `join-accepted`, and only when the approval it names is held, approves
  that computer, and is not past such a cap. The parents form a tree from
  the founder; nothing reaches a computer that is not in it. Standing is
  then weighed top-down in one pass. A record of a computer counts when it
  sits at or before that computer's cut and, when a counting revocation
  named kept slots, in every such revocation's kept slots. A computer is
  admitted when its parent is admitted and the approval counts as the
  parent's, and its cut is the lowest cut named by a revocation that a
  strict ancestor signed while admitted and that counts as that ancestor's.
  Its kept slots are the slots every such revocation that names them keeps,
  so two revocations narrow each other in any order. An admitted computer
  whose lowest counting `replica-left` record names the pinned founder
  left: its cut is then just before that record, and it shows as left
  rather than revoked. A revocation that cut it before the
  record came first, so it stays revoked; a left record naming another
  founder is a copy from another replica and is inert. An entry counts when
  its writer is admitted and the entry counts as its writer's, so a
  computer approved after its approver's cut, or in a slot its approver's
  revocation did not keep, is not admitted, and nothing below it is either. Leaving cuts nobody below: computers a leaver approved
  before it left stay admitted, and only its ancestors can revoke them. Records the pass does not use - an approval nobody
  accepted, a descendant's revocation of an ancestor, a ghost's records -
  are inert. The founder cannot be revoked; losing its key means moving to
  a new store.
- **Reading.** A pull lists the store and reads every slot this computer
  holds no record in, from any instance, member or not, and keeps every
  valid membership record it reads. It refuses nothing on the way in and
  does not stop at a gap, so a record from a computer that is not a member
  yet still counts once the approval admitting it arrives. A pull never
  reads a slot again once it holds a record there, so a computer keeps the
  first version of a slot it read; it detects a rewrite of that slot (two
  records in one slot) only if it also came to hold the other version, as
  the limits below say. A file that is not a valid record is reported
  and journaled once. Valid artifact entries from the same read are then
  reconciled, as artifact sync below describes.
- **Journal.** The `replica.*@2` events are inputs only: this computer's
  identity and role, the founder it pinned (a founding identity pins
  itself, so a host that stops right after creating it is still pinned), each valid record it holds
  (bytes and signature, keyed by slot and hash), a signed local entry
  whose publish has not landed, and diagnostics - unreadable files,
  refused commands, and store failures. Members, keys, the tree, cuts, and
  which entries count are derived on every read and never journaled as
  facts. The projection is held in memory and rebuilt from the journal on
  every start. Earlier `replica.*@1` membership names decode to nothing, so a journal
  that holds them starts with no replica identity.
- **Commands.** The host serves create a replica, write a join request,
  approve a join, confirm a join, preview a revoke, revoke, pull, and leave
  on the `/api/replica-membership/commands` route for a local window or a
  Full host-person paired device (maintainer decision, 2026-11-12; restricted,
  read-only, approve-and-steer, hub-introduced, and agent-grant devices are
  refused with `403`, and paired-device changes are journaled with the device
  as actor). Creating a
  replica or asking to join creates a new device key, and the id comes from
  it, so asking again - after a request went stale, a revocation, a cut that
  removed this computer's approval, or leaving - is always a new identity. Approving
  needs a member in good standing - admitted with no cut - and only the
  store's own signed copy of a fresh request from a computer that is not
  in the tree can be approved. Confirming reads the store, finds the
  approver's approval of this computer, and walks parent edges up from the
  approver to the one founder they reach; each edge is a record its child
  signed, so the walk is unique. It checks the matching code against the
  approver's key and that founder, checks that an acceptance would admit
  this computer, and only then pins the founder and signs `join-accepted`;
  an identity has one parent forever. Confirming's read follows the
  restore's progress model: it lists the store once and reads every slot
  this computer holds nothing in and did not already read, newest first,
  in batches of 25, inside the command line. The journal holds
  `replica.join-read-started@2` (the identity and the unread total),
  `replica.join-read-progress@2` after each batch with the slots it read
  and holds no record for (artifact entries and files that are not
  records), and `replica.join-read-stopped@2`, `replica.join-read-resumed@2`,
  and `replica.join-read-finished@2`. The read is marked running before
  the listing, so `stop-join-read` on the same route also ends it there;
  otherwise it stops after the current batch, without queueing behind
  the confirmation, and the
  confirmation is refused as `join-stopped`; confirming again, also after
  a restart, re-lists and carries on at the next unread slot, adding what
  the store gained to the total. A read the journal says is running while
  no confirmation in this process reads shows as stopped. Its state and
  counts are `joinRead` in the sync status until it finishes. Artifact
  entries count only once this computer is a member, so the restore after
  the join reads them again. Revoking needs good standing and a
  subject this computer brought in, directly or through others; a sibling
  or cousin is revoked from a shared ancestor, the founder at worst.
  Revoke reads the store first, then cuts at the end of the subject's
  unbroken run of slots from its first: each slot the store listed, or
  this computer holds or settled, artifact entries included, so what the
  subject already signed keeps counting. A slot missing from the run ends
  it, so a stolen key cannot fill a hole below the cut after the
  revocation; a slot the store does not list yet (a lagging sync client)
  moves the cut earlier, never later. Every revocation it writes carries the
  kept slots for its subject at its cut, so a slot the run counted because
  the store listed it, though this computer did not read it as the
  subject's, stays closed too. A store that cannot be read leaves
  that cut and those slots at what this computer already holds or settled,
  and the result says so. A revoke
  preview returns that cut, the computers the subject brought in that are
  not revoked yet, each with its parent and the parent's sequence of its
  approval, and the revocations the subject itself already wrote, each at
  its sequence. A revoke can name some of the computers it brought in to
  revoke in the same step, and can move the subject's cut earlier - before
  one of its revocations, say - but never later. Each revocation is its own
  publish; when the subject's lands and a later one stops, the result is
  revoked-in-part and names the computers that were not revoked. Pull is
  allowed to any computer with an identity. Settings › Computers & devices › Sync reads a
  membership view from the journal alone on `/api/replica-membership/state`
  for a local window or a Full host-person paired device (refusing restricted,
  read-only, approve-and-steer, hub-introduced, and agent-grant devices): this computer's standing, the
  admitted computers with their approver, whether each is revoked and
  whether this computer may revoke it, fresh join requests with their
  matching codes, and, on a joining computer, each member in good standing
  of a replica it read with the code that member will show. A read-only
  status view without codes, requests, ids, or revocability
  (`/api/replica-sync/status`) is on the shared product dispatch, so a
  paired device of this host can read it under `project.overview.read`;
  the paired-browser shell shows it read-only. Each listed computer says
  whether it was revoked or left; never both.
- **Leaving.** A host person leaves from Settings › Computers & devices › Sync after a
  confirmation that says what follows. A member in good standing first
  finishes a stopped publish, then publishes a `replica-left` record at its
  next slot through the ordinary write path; a record that already landed
  is not written again. Only then is `replica.left@2` journaled (the
  identity, and whether the record is in the store). The projection drops
  the identity, its pinned founder, the membership records it held, its
  stopped publish, and its last store failure; artifact sync drops its
  queue, so nothing queued under the identity that left publishes, there or
  under a later identity in another store. Versions, tombstones, comments,
  decision-form answers, and settled slots stay, so the library and every Canvas's history are
  unchanged. Then Settings › Computers & devices › Sync's switch turns off and the device key is
  deleted from the credential store; each step is journaled once it
  happened (`replica.left-cleanup@2`), and a step not journaled yet is
  retried on host start and before every membership command, so a host
  that stops right after leaving, or a locked credential store, does not
  leave the key or the switch behind. With no identity, pull, publish,
  restore, and every membership command but create and join answer before
  any store call. Joining again, in this store or another, is a new
  identity with a new key. What the computer published before it left stays
  in the store and keeps counting, as a revoked computer's entries up to
  its cut do. A joining computer, a revoked one, or one cut out above it
  writes nothing when it leaves: no record of it would count. The founder
  may leave too (maintainer decision, 2026-10-14). The cost: the computers
  it approved directly can never be revoked afterwards, since only a strict
  ancestor revokes and the founder was their only one, and no computer can
  take over as founder; the replica keeps working for everyone else, the
  same as when the founder is lost. Refusing it would instead leave the
  founder unable ever to change its store.
- **Leaving with the store out of reach.** When the record cannot be
  published - sync is off (`not-configured`), the store does not take it,
  or the key cannot sign - leaving is refused and nothing changes: the
  identity, key, queue, and switch stay as they were, and leaving again
  finishes the same signed record. It is not kept to publish later: that
  would need the old store's location and credentials after the person
  chose another store, a store call this computer promised to stop making,
  and a write into a store the person may be leaving because they no
  longer trust it. For a store that is gone for good, the person can
  leave `withoutStore` after a second confirmation; nothing is written, and
  the other computers keep listing this one until an ancestor revokes it;
  a founder that leaves this way stays listed for good.
  Its key is deleted either way, so nothing new can be signed with it here.
- **Writing.** A command that publishes journals the signed entry before
  either file is written, writes the signature and then the entry, and
  journals the record as held once both landed. If a publish stops
  part-way, the next command finishes it first with the same bytes and the
  same deterministic Ed25519 signature; a finished identity's stopped
  publish is dropped. A slot that already holds bytes this computer did
  not write is journaled as slot-occupied and skipped, up to 32 slots in a
  row; then the publish stops with a visible error. A person recovers from
  that flood by deleting the files with the storage provider's own tools,
  rotating the store credentials, or moving to a new store.
- **Limits.** A stolen founder key can revoke anyone and cannot itself be
  revoked; recovery is a new store. A store, or a sync client that lags,
  can show a computer fewer files, and a computer that has not read a
  revocation keeps counting the revoked computer's later entries until it
  does; records it already holds are never lost. A rewrite of a slot is
  detected only by a computer that holds both versions; since a pull never
  re-reads a held slot, a computer that read only the later version keeps
  it, and computers that read different versions may differ until one of
  them holds the other's. Anyone who can
  write the store can mint valid records under fresh keys; they are inert
  and cost only disk and time, within the listing bounds. A pull whose
  listing does not end inside its bound is refused rather than read in
  part. Approvals a stolen key made before the revoker read the store
  still count under the default cut, which is why the revoke preview lists
  them. Kept slots close every slot below the cut the revoker did not read
  as the subject's, but only on computers that hold the revocation: until a
  computer reads it, it counts what it reads in the gap, as the lag limit
  above says. Once it arrives, a membership record taken in from the gap
  stops counting, since membership is derived again on every read; an
  artifact or comment entry already imported from it stays. A slot the
  revoker did read keeps the file it read; someone holding the subject's
  key and write access to the store who swaps that file for another is the
  slot rewrite above, seen only by a computer that holds both. A revocation
  written before kept slots existed keeps every slot at or before its cut,
  so its gaps stay open to the subject's key: an ancestor cannot revoke a
  computer that already has a cut, so nothing closes them short of moving
  to a new store. A computer running a build
  from before kept slots fails closed on a revocation that carries them, as
  on any record it cannot read, so the revocation does not count there
  until it updates. Kept slots do not cover the subject's own
  `join-accepted`: a computer's parent is fixed from its lowest accept
  before any revocation is weighed, so a stolen key that writes an earlier
  accept into a gap, naming a second approval of the same key by another
  member, would move it under that member. A member approves only a fresh
  request from a computer that is not in the tree, so this takes a second
  member acting against the person.
- **Keys.** Device signing keys live per instance in their own namespace of
  the host credential store - a separate macOS Keychain service,
  `app.octant.replica-device-keys.v1`, or a separate Secret Service
  attribute - keyed by the derived id and reached through the credential
  broker's device-key routes. The provider credential routes reach a
  different namespace, so a provider instance created with the same UUID
  cannot read, replace, or delete a device key. The private half never
  leaves the host.
- **Store.** The membership service asks Settings › Computers & devices › Sync's store selection
  for its store on every command; with sync off or no store chosen, every
  command that needs the store answers a typed `not-configured` refusal and
  makes no store call. Settings › Computers & devices › Sync sets up a replica, joins, approves,
  revokes, and leaves through these commands. A computer changes its store
  by leaving its replica first.

## Artifact sync: publish and pull

`ReplicaArtifactSyncService` and
`ReplicaArtifactImport` in `apps/server/src/replica/`.

- **Publish.** The Canvas service's committed-version hook - the seam the
  artifact mirror listens on - hands every committed version to artifact sync,
  whichever surface made it; a deletion is queued through the same service as a
  tombstone over every version head this host knows. Nothing is queued while
  sync is off or this host has no replica identity, nor for a Code thread with
  Plan access, so neither calls the store. Before queuing, the title, every
  string a block carries, and each source's display name pass the share filter;
  a version that fails, or exceeds the bundle size bound, is journaled as a
  refused publish and never queued. A queued entry is journaled first
  (`replica.artifact-queued@2`) with its kind, artifact origin, parents, and the
  artifact bundle whose header names the artifact's replica origin - the
  instance that first published it, since every host calls itself `local` - plus
  the Project name it is filed under. Its parents are the previous local version
  and those before it, back to the last that sync has or has queued, since one
  in between may never go out, as one made in Plan. They are all of those where
  sync has none, as they may go later. Once the artifact was ever deleted they
  are all of those too, with what sync knows from before the first one here. Of
  more than 16 they are the nearest 15 and the furthest. Drains run oldest first
  through the membership service's single command line, at the identity's next
  free slot, after finishing any stopped membership publish; only a member in
  good standing drains. The entry is built for the slot it is about to take, so
  a retry at that slot is the same bytes and the same signature, and a publish
  that landed before the host stopped is found already there. A landed slot is
  journaled inside that line (`replica.artifact-published@2`), so a membership
  entry never takes it. A publish that does not land stays queued, in order,
  across restarts, and is journaled as a receipt once per reason
  (`replica.artifact-publish-failed@2`); the local version is never unwound. An
  imported entry is never published again.
- **Pull.** On host start, every five minutes, and on the membership pull
  command, the read described above holds membership records and then
  hands each valid artifact entry, in instance and sequence order, to the
  import. The import refuses an entry whose text fails the share filter
  (`unsafe-content`), runs the rest through `reconcileReplicaEntry` with
  standing from the derived membership, and journals each outcome
  (`replica.artifact-reconciled@2`): imported, already present, concurrent
  head, or tombstone with the entry's exact text, or refused with its
  reason and no content. A refusal is journaled once per slot and reason.
  Refusals that depend only on the entry's bytes - content-hash mismatch,
  a local artifact named as foreign, unsafe content - settle the slot; a
  refusal that standing or another slot could change is read again by a
  later pull. A store failure is the membership read's own receipt. An
  entry reaches the import only after its signature verified under the key
  it names, and only an admitted computer's entry within its cut is
  imported, so imports from this person's own computers are not tainted as
  untrusted; they enter no thread until bound.
- **Restore.** A computer whose identity is a member in good standing
  restores the whole library on its first sync: a fresh or wiped
  computer that joins gets every live artifact and its full version
  history. The restore lists the store once and reads every slot this
  computer holds nothing in, each computer's slots newest first, taking
  one from each computer in turn, in batches of 25. Each batch takes the
  membership command line once, so publishes and commands run between
  batches; it holds membership records, then reconciles its entries with
  `restoring` set, which lets a version or tombstone apply ahead of its
  writer's earlier slots. Heads are derived from the whole set of
  versions and tombstones, so the library a restore ends with does not
  depend on the order it read them in, and every listed slot is read
  before it finishes; a version id already held keeps the body it was
  first held with. Comment and choice-answer entries still wait on their
  writer's earlier slots. Entries that wait on another slot are tried again within the
  same read while others keep applying. After the last batch, one pull in
  writer order takes in what still waited, then the restore is finished.
  The journal holds `replica.restore-started@2` (the identity and the
  unread total), `replica.restore-progress@2` after each batch once its
  entries are journaled, and `replica.restore-stopped@2`,
  `replica.restore-resumed@2`, and `replica.restore-finished@2`. A restart
  lists the store again and resumes at the next unread slot; slots read
  before it are held, so nothing applies twice, and what the store gained
  meanwhile is added to the total. A batch holds only the membership
  records it read, so a revocation written after this computer confirmed
  its join and read in a later batch does not undo entries an earlier
  batch already imported - the lag limit membership already states,
  narrowed by the join having held every record in the store when it
  was confirmed. Until it finishes, the restore reads in
  place of the interval pull. A person can stop it from Settings › Computers & devices › Sync on
  the host; a stopped restore stays stopped across restarts, and
  nothing reads the store until the person resumes it: background sync
  skips its pull, and the membership commands that read the store - pull
  (Check the store), approve a join, preview a revoke, and revoke - are
  refused as `restore-stopped` before any store call, and a restore
  listing or batch that waited in the command line finds the Stop and
  reads nothing. Settings › Computers & devices › Sync
  turns those controls off and says why. Publishing continues; it only
  writes, and reads back a slot it writes only when that slot is taken.
  Stop and Resume use the membership commands route (`stop-restore`,
  `resume-restore`). The read-only sync status includes the restore's state,
  read count and total.
- **Comments.** The Canvas comment service tells artifact sync about each
  comment change a person makes on this host. Only a Canvas the replica
  carries - one this host published or imported - has its comments
  published; a Canvas that never left this host keeps them here, as does
  Plan access and sync off. A change is queued in the same queue as versions
  (`replica.comment-queued@2`) with `after` taken at that moment, and a
  comment or reply whose text fails the share filter is journaled as a
  refused publish and never queued. A pulled comment entry is first taken
  into the Canvas's `canvas-comments` aggregate - as a comment or reply
  whose origin names the writing computer (`replica`, with its instance id
  and name), a resolve, or a deletion - and then journaled as kept, so a
  host that stops in between reads the slot again and the second take
  changes nothing. A change about a comment no longer held here changes
  nothing, and so does one past this computer's per-Canvas comment or
  reply budget: its slot settles, so a full thread does not hold the
  writer's later entries behind it, and that change is not taken in later. Taken-in changes are never announced again, so they are not
  published under this host's sequence. Comments land on the aggregate
  whether or not the Canvas is open here, and show once it is. A purge
  or Project erase drops queued comment changes and rewrites kept ones to
  content-free erased slots, as for versions.
- **Decision-form answers.** The Canvas choice-answer service tells artifact
  sync about each saved answer or clear a person makes on this host. Only a
  Canvas the replica carries - one this host published or imported - has its
  answers published; a Canvas that never left this host keeps them here, as
  does Plan access and sync off. Each change is queued in the same queue as
  versions and comments (`replica.choice-answer-queued@2`) with `after` taken
  at that moment; an answer whose chosen labels, written answer, or note fails
  the share filter is journaled as a refused publish and never queued. A pulled
  choice-answer entry is reconciled under the comment entry's ordering rule
  and, before its slot is journaled as kept, settled against every change held
  (or still queued locally) for that question via `resolveReplicaChoiceAnswer`:
  any change another writer saw before writing its own is superseded, and
  concurrent maximal changes settle to one deterministic winner by time and
  writer identity, so every computer holding the same set of changes settles to
  the same answer regardless of arrival order. The winning change is then taken
  into the Canvas's `canvas-choice-answers` aggregate idempotently (an answer
  whose question fingerprint no longer matches the Canvas head is still kept
  and reads as stale, never as an answer to the revised question) and never
  announced again, so it is not republished under this host's sequence. Answers
  land on the aggregate whether or not the Canvas is open here, and show once
  it is. A purge or Project erase drops queued choice-answer changes and
  rewrites kept ones to content-free erased slots, as for versions and
  comments.
- **Library.** Imported versions and tombstones live in the in-memory
  `ReplicaArtifactProjection`, rebuilt from those events on every start;
  a restart part-way through a pull resumes from what was journaled and
  reaches the same state. Heads are versions no version or tombstone names
  as a parent, plus every tombstone. `replicaArtifactStanding` (domain)
  derives what the person sees, counting this host's still-queued versions
  as written here: `current`, `two-versions` (two or more version heads to
  choose between), or `deleted` (every head is a tombstone). For a Canvas
  held here, the version standing here is a candidate unless a version from
  another computer revises it, and a head already in its own history is not
  one; a single version from elsewhere that revises it is `ahead`. The
  host-wide library lists, for a local window or a paired device (maintainer
  decision, 2026-11-12; the paired browser offers the library to the host's
  person and the host refuses hub-introduced devices), each synced artifact
  this host holds no Canvas for, under the Project name it was filed under
  and the name of the computer that wrote the version shown, with its
  standing; a deleted one shows the version its tombstone named and the
  computer that deleted it. Each held Canvas's
  card carries the computer that wrote its current version once this host
  has a replica identity, and its standing when it is not current. The
  library query applies to synced entries: mode, kind, and text match (text
  also matches the computer's name), and a Project filter or the Shared tab
  matches none, since they have no Project or share here.
- **Binding.** `SyncedArtifactService` serves the `POST /api/artifacts/synced`
  route to a local window or a device acting as the host's person. The paired
  browser sends the open command from its Artifact library.
  Opening a synced artifact binds it to a thread the
  person chooses among those `decideReplicaArtifactBinding` finds
  compatible from the thread's durable state: same mode, active thread,
  active Project of that mode, a workspace the host resolves now, and not
  Plan access. It is checked again at the commit. The content first enters
  the thread through thread external-content ingestion
  (`replica-artifact:<canvas>:<version>`, labelled with the writer's name),
  which taints it, then becomes the Canvas's first version there through
  `CanvasService.adoptVersion`, which takes the thread, Project, and mode
  from the authorized context and never from the bundle. The version keeps
  its id, so the publish hook, which skips a version the replica already
  holds or has queued, does not publish it again. Each source keeps the origin's
  replica host id, so a refresh or Open here fails closed rather than resolving
  another computer's references. With nothing compatible the command is
  refused as `no-compatible-thread`, and the library names the mode to start
  a thread in (offering to start one only for Chat, the kind it starts) or
  leaves it unbound. Keep, Merge, and Restore refuse as `sync-off` before
  committing anything when this computer cannot publish, re-check the bound
  thread before recording ingestion on it, and report a version the share
  filter or size bound kept here as refused rather than published. After each pull the sync service makes, a
  bound Canvas takes in an `ahead` version the same way.
- **Resolving.** Keep this one publishes a version with the chosen content whose
  parents are every candidate, the chosen one first. Restore publishes one whose
  parents are the version it shows, then the tombstones' parents, the last
  tombstone first, then what came before that version, also what only sync knows
  from before the first one open here. By those a computer that was away for the
  rest goes on from what it has. An entry has room for 16 parents
  (`replicaParentsFor`): with more, the first goes in, then those that no other
  one was made from. A candidate that has no room stands beside the new version
  until the person resolves that too, and a deletion of more versions is several
  tombstones. Unbound, it is queued directly, with a thread id that no thread
  has, since the version it is made from may name one that is open here; bound,
  it is the thread's next version through `adoptVersion`, with the parents
  handed to the publish hook just before the commit. Merge needs a thread:
  unbound, it binds the newest candidate first, then commits a version through
  `CanvasService.revise` whose blocks are every candidate's
  (`mergeReplicaArtifactBlocks`: both sides of a block changed differently are
  kept, and a block naming a source the merged manifest lacks is left out and
  counted), with every candidate as parents. None of these overwrites a version
  or removes a tombstone. Keep and Restore of an unbound artifact need sync on
  and a replica identity (`sync-off` otherwise).
- **Withdrawal.** Deleting an artifact from [the library on Octant
  Connect](connect-artifact-library.md#deleting-one-artifact) journals
  `replica.artifact-withdrawn@1` with the Canvas, the version that stands here
  and the ids of the notes that it is about to write. What was queued of it
  before that, a version, a comment or an answer, does not go out, and a
  publication of historical versions stops until the person resumes it. That is
  journaled before the deletion is written down, so a host that stops in between
  has deleted nothing and sends nothing from before. The deletion covers the
  version that stood here, sent or not, once one of those notes is there. What
  is made of it after that is queued as always, and stands beside the deletion.
  A folder or a bucket has no such action.
- **Deletions from a note.** What says there that files were deleted is one
  file, and may name more versions than the 16 parents of a tombstone, of more
  than one artifact. Each host then makes as many tombstones of it as that
  takes, all at the slot of that note. Nothing else shares a slot.
- **Erase.** A thread purge or Project erase also erases artifact sync's
  copies of the Canvases it takes: a queued publish is dropped, and a kept
  entry's event is rewritten to a content-free
  `replica.artifact-slot-erased@2` that keeps its slot settled, so a later
  pull does not import the erased content again. Published slots keep
  their content-free record, and a withdrawal goes. Copies already in the store
  are not deleted. [The library on Octant
  Connect](connect-artifact-library.md#what-a-computer-keeps) may also have a
  change that sync never took in, or that was never sent. It journals
  `replica.artifact-change-erased@1` for each of those before it lets go of it,
  with its slot and the digest of the file. That settles no slot: a file that was
  never sent leaves its slot to another.
- **Publish existing versions.** A local library card's Versions dialog previews
  historical local versions without reading or writing the store. It names the
  exact folder or bucket destination, computer identity, each version's size and
  eligibility, queued/published state, and exclusions from the share filter,
  bundle limit, Project and current thread write authority. Only explicit selected
  versions (at most 24 per publication) leave after a separate consent to the
  readable text, previews, Project name and computer identity sent there. A
  digest binds consent to the identity, destination, local history and known
  replica heads; a changed preview refuses and must be reviewed again. No
  unselected ancestor is implicitly published. Each selected version names the
  nearest earlier local version already published or explicitly queued, even
  across separate publication requests; consecutive batches do not invent
  independent roots. The journal records selection,
  queue entries and stop/resume; retry and restart reuse the same entries. Progress
  counts actual published versions, names pending membership or store failures,
  and Stop takes effect after the current atomic upload. A stopped publication
  stays stopped across restart, while unrelated queued work can continue. Source
  authority is rechecked before queueing and each upload; sync off calls no store.
  Only a visible window with the publishing artifact selected refreshes its
  progress. Returning to the window refreshes it immediately. Publication
  itself continues when the window is hidden.
- **Synchronized deletion.** A separate, explicitly confirmed action in Versions
  publishes a tombstone for the known version heads, preserving local history and
  the provider's stored copies. It uses an already published bundle, so deletion
  does not disclose unpublished local text. A changed preview refuses; a
  concurrent revision remains a visible conflict until a person chooses again.
  Pending historical publication stops when a deletion is queued locally or
  learned on pull, before any subsequent upload. Restore remains available when
  an unpublished local revision stands beside that deletion. A durable intent
  binds the person’s explicit Restore to its new version and a digest of the
  known deletion slots before committing it. Historical publication can resume
  only once that restored version is published; queued/offline restoration does
  not suffice. A subsequently learned deletion requires a fresh Restore. The
  same rule survives restart, and local purge removes the intent with its batch. Local erase/purge stays local and publishes nothing;
  it also erases queued historical bundles from both journal and live projection.
- **Remaining limits.** A folder or a bucket holds the text of a version and not the
  pictures, videos and fonts that it shows, since [a bundle holds no
  file](artifact-format.md). They go along through [Octant
  Connect](connect-artifact-library.md#what-an-artifact-shows) alone. Binding selects an
  existing compatible thread; it does
  not create one. Keep and Merge resolve version heads only: a tombstone beside
  a revision stays a head, and the artifact stays visible. A pull through the
  membership route rather than the sync service takes `ahead` versions into bound
  Canvases on the next interval. Old versions are never published automatically,
  including the library retained when leaving one replica and joining another.

## Store selection

Settings › Computers & devices › Sync chooses this host's
store: a synced folder, an S3-compatible bucket, or none, with a sync switch
that starts off. A host that can sign in to Octant Connect also offers that,
which has a switch of its own. While no store is chosen the page is one step, one sentence
and the store choice; the switch, the test, this computer's replica and the
status appear once a store is picked, or when a link points at one of them.
A chosen bucket is a section of its own under the store, one row per field
with the field at the row's end and Save last, and a problem with a field is
said under that field: stacked over 620px fields, it read as a separate form
dropped into the page. A local window or a Full host-person paired device reads and
changes it (maintainer decision, 2026-11-12): `/api/replica-store` and
`/api/replica-membership` run on the shared authenticated product chain and
refuse restricted, hub-introduced, and agent-grant devices, and the paired
browser's Settings › Computers & devices › Sync mounts store and membership setup for Full
host-person sessions. A
folder arrives as a candidate from the host's folder browser, which the host
resolves and judges inside home, never as a path. A bucket's settings carry
no secret: the access key and secret travel once, in the command that saves
them, into the host credential store, and the settings hold only an opaque
reference to that entry, which is removed when another store is chosen. The
key pair lives in a namespace of its own, keyed by that reference — a
separate macOS Keychain service, `app.octant.replica-store-credentials.v1`,
or a separate Secret Service attribute, `octant.replica-store-credentials.v1`
— reached only through the credential broker's bucket-key routes. Neither the
provider credential routes nor the device-key routes reach it, so a provider
instance or device key with the same UUID cannot read, replace, or delete a
key pair. Unlike a device key, a key pair is replaced when the person enters
a new one: the new pair is written to a fresh entry, the settings are
journaled to point at it, and only then is the old entry deleted; if the
journal write fails, the new entry is deleted and the old one stays in use.
A saved key pair is reused only for the same endpoint, bucket, and
addressing, the three that decide which server receives the signed
requests; changing any of them without a new key pair is refused as
`credentials-required`, so a key pair is never sent to a server it was not
entered for. A host with no credential broker cannot keep one, so saving a
bucket there is refused as `credential-store-unavailable` and only a folder
can be chosen. The choice is journaled whole as one host settings
aggregate, rebuilt on every start, and versioned, so two windows cannot
overwrite each other. Replay keeps the journal's head version even when the
newest frame does not decode: the last choice that does decode is kept with
sync off, so the next change is accepted and no store is called until the
person turns sync on again. Choosing or changing the store turns sync off, so the
person reads Settings' statement that the provider can read the files again
before turning it back on; saving a bucket with identical settings, such as
a new key pair alone, keeps sync as it was. Choosing no store asks for
confirmation in the page first, naming that sync stops and that a bucket's
key pair is removed from this computer. With sync off or no store, the selection is
`not-configured` and no store is opened or called; with sync on, the in-tree
folder or bucket store is opened as installed and enabled by the switch.
The store handed to a membership command re-reads the settings before every
store call and answers `not-connected` once sync is off or the settings it
was opened under have changed, so turning sync off mid-command stops further
calls. Test connection writes one probe file only while sync is on; with
sync on and a store that cannot be opened, it answers
`credential-store-unavailable` or `not-connected`.
While this computer belongs to a replica — it has a founder or joiner
identity in the membership projection — every command that would change the
store's kind or location (choosing a folder, a bucket's endpoint, bucket,
addressing, or prefix, or no store) is refused on the server as
`member-of-replica` before any side effect, and Settings › Computers & devices › Sync says so,
points at leaving, and disables those controls. Turning sync on or off, and
a new key pair for the same bucket, stay allowed. Leaving the replica turns
sync off and lifts the lock, so the person can choose another store.
While artifacts go through [Octant
Connect](connect-artifact-library.md#where-it-appears), turning sync on for a
folder or a bucket is refused as `connect-library-on`. Turning that on is
refused in turn while this computer belongs to a replica, and turns sync off
for a store that is only chosen, whose settings it keeps.

## Verification

Tests beside the implementation in `apps/server/src/replica/`:
`replicaMembershipService.test.ts`, `replicaMembershipConvergence.test.ts`,
`replicaMembershipRoutes.test.ts`, `replicaArtifactSync.test.ts`,
`replicaDeviceKeyService.test.ts`, `replicaStoreSettingsService.test.ts`,
`replicaStoreSettingsRoutes.test.ts`, `syncedFolderReplicaStore.test.ts`,
`s3ReplicaStore.test.ts`, `syncedArtifactRoutes.test.ts`, and
`artifactFormatVectors.test.ts` and `artifactFormatMembers.test.ts`, which
hold the formats to the [conformance vectors](artifact-format.md#vectors) and
the [member listing](artifact-format.md#member-listing).

## Artifact replicas

- **Artifact replicas.** A replica is an append-only log in a store the user
  owns — a synced folder, or an S3-compatible bucket. Each host writes only
  its own write-once entries, one per committed artifact version or deletion,
  named by host id and sequence. No file is written by two computers, so a
  sync client's conflict copies and lost updates cannot happen. An entry is a
  readable JSON bundle in the
  artifact mirror's format, with a detached
  signature from the writing instance's device signing key. The storage provider can
  read those files; they are not encrypted. Before an entry is written, and
  before an imported entry is accepted, the host applies the same refusal and
  redaction as a shared bundle: credentials, secret-shaped values, and absolute
  filesystem paths in free-form text do not leave, and a bundle that still
  contains them is refused. Each host's own journal stays the source of truth.
  A pull imports other hosts' entries as appended versions with provenance —
  the computer's name, the host id, and the origin sequence. It never adopts
  another journal and never overwrites a version. An imported entry keeps that
  origin identity. The importing host does not publish it again under its own
  sequence. A later edit on this host is a new version and a new entry. If two
  computers revise the same artifact from the same parent, the library shows
  both heads. The person picks one or merges them, and the merge is a new
  version. Nothing is silently chosen. Deletion is a tombstone entry. A
  tombstone and a revision from the same parent are two heads: the revision
  stays visible, and the tombstone is not discarded. Other computers hide the
  artifact only when the tombstone is the only head, and they offer to undo.
  A later version from another computer after a tombstone is a new version;
  the tombstone stays in the log. Each host's own erase and purge rules still
  apply locally. The mirror and the export stay separate. They still write
  plain files for people and other tools, and they still never push to git.
  Sync is Octant to Octant through the store. The log holds every artifact
  version, so a computer that joins can import those versions. It does not
  recreate threads, Projects, or settings. Binding an imported version to a
  local Project follows the existing artifact import rule and is not widened
  here. Scope is artifact and Canvas versions and tombstones, and changes to
  a Canvas's comment threads under the same rules; a Canvas owned by a Chat
  thread outside every Project has no Project to file under and is never
  published. Threads and settings are
  not in this log. A
  replica-store contribution offers list, get, and put-if-absent. A folder
  store and an S3-compatible store ship in-tree on that seam. Direct cloud
  APIs for a host with no desktop sync client come later as plugins. Every
  publish, pull, refusal, and failure is journaled. A failed upload never
  unwinds a local version. Plan access, and a host with sync off, make no store
  calls.
- **Artifact replica sync.** What each entry kind means, the store contract,
  membership derivation, publish, pull, restore, comment sync, synced library,
  binding, and store selection are specified in
  [Artifact replica sync](#artifact-replica-sync), and the bytes of an entry and of a bundle in
  [Artifact format](artifact-format.md). Their boundaries:
  membership is derived from signed, write-once records and never journaled as
  a fact; only an admitted computer's entries within its cut are imported, and
  an import enters no thread until a person binds it under that thread's
  authority; store selection, membership commands, and binding are the
  person's, from a local window or a Full host-person paired device (maintainer
  decision, 2026-11-12; restricted, read-only, and hub-introduced devices are
  refused with `403` and read only the status view under `project.overview.read`).
  A Full host-person paired browser can set up the store and manage membership
  in Settings › Computers & devices › Sync and bind a synced artifact from its library.
  Store credentials and device keys live in their own
  credential-store namespaces and never leave the host; and with sync off, no
  store chosen, or Plan access, no store call is made.

## Replica membership and endpoints

- **Artifact replica membership.** Each replica entry carries a detached
  Ed25519 signature from the device signing key the writing host holds for its
  replica instance, in a credential namespace of its own that provider
  credentials cannot reach — not a paired client's device key. There is no
  replica key. The entry names that key, and the instance id is derived from
  it, so a record that fails verification under its own key, names an id
  that is not its key's, or is not the canonical encoding of its entry with
  the canonical base64 text of its signature, is not valid and is journaled as
  unreadable.
  Membership is derived from the valid records a host holds and the founder it
  pinned; an entry counts only when its writer is admitted through a chain of
  signed approvals and acceptances from that founder and the entry sits at or
  before any cut on it and, when a revocation names the slots its writer read
  as the subject's own (`kept`), in every such revocation's kept slots, so a
  slot the revoker did not read as the subject's stays closed to its key. A new computer joins by writing a join request into
  the store, signed over the time it was written; a request older than a day,
  or stamped later than the approving computer's clock, is not offered for
  approval. A member in good standing approves it by name,
  and only the store's own copy of the request can be approved, not a copy a
  caller hands over. A short matching code, compared on both screens, is a
  consistency check that the request, the approving computer's key, and the
  founder are the ones the joining computer means. It is not a secret and not
  a tamper proof: six digits leave room for someone who can write the store
  to search offline for a substituted join request that yields the same
  code. The signatures and the verified approval chain, not the code, make
  the records authoritative. The joining
  computer then signs its acceptance of that one approval, which makes the
  approver its only parent. Revoke writes a signed revocation, and only a
  computer that brought the revoked one in, directly or through others, can
  revoke it. A member leaves by signing a left record with its own key, which
  cuts it just before that record; it then forgets its identity and deletes
  its device key. Store setup, joining, revoking, and leaving are done by the
  person at a local window or a Full host-person paired browser or desktop
  session (maintainer decision, 2026-11-12; restricted, read-only, and
  hub-introduced devices are refused). Store credentials live in the host credential store — macOS
  Keychain or freedesktop Secret Service — and are not written into the
  replica. An S3-compatible store is contacted only over authenticated TLS. A
  plaintext endpoint is refused, and store credentials are not sent on it.
  The storage provider can read the synced content: the artifact versions and
  tombstones are plain files. Settings and the user guide
  (`octant-site/docs/use/sync-artifacts.md`) say so before sync is turned on.
  Opt-in encryption of replicas is not this rule. A replica import appends
  versions to this journal and adopts nothing else. Membership accepts an
  entry signed by an admitted instance's device signing key, within its cut
  and its kept slots, as authentic. It does not delegate host authority between hosts.
- **Replica store endpoints.** A bucket endpoint must be `https` with no path,
  query, or user info, and must not be link-local — IPv4 `169.254.0.0/16` or
  IPv6 `fe80::/10`, literal or IPv4-mapped — where cloud instance metadata
  answers; the contract refuses it before any request is signed. Loopback and
  private ranges stay allowed, because a self-hosted bucket server such as
  MinIO on the same machine or LAN is a legitimate store. A host name is not
  resolved to check where it points; the endpoint is whatever the person on
  the host typed, and only that person can set it.

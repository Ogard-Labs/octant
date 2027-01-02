# Checkouts and worktrees

[Architecture](../architecture.md#one-thread-and-its-bindings) states the system boundary.

<a id="moving-an-idle-code-conversation"></a>

## Moving an idle checkout conversation

A [personal move](hub-and-spokes.md#moving-a-personal-conversation) keeps the
source checkout intact. The computer running the thread checks the local
window, inspects the branch and exports the completed conversation. The
destination must have an eligible, active single-root checkout Project
with the same origin digest and an eligible base, an allowed provider and a current
binding. When several qualify, the person chooses one before reviewing
the move. No checkout path, repository address, file content, provider
session or standing approval travels in the checkout description. Check the
branch name for sensitive text before even the first readiness request.

When the destination has no eligible matching repository, a fresh preview
can offer **Add Project** from the desktop window's direct owner pairing.
Open the existing clone dialog with this local Project and that computer
fixed. If either disappears, never substitute a different one. Cloning
requires a separate explicit action and a new or empty folder. Closing
the dialog cannot start a move. On success, recheck the destination and
show a fresh review if the original review is still open. Keep the cloned
Project even if the person decides to stay here. The source remains
writable throughout setup.

To avoid competing writers or lost context, refuse active work, waiting
approvals, live thread terminals, debug sessions, provider tasks, pending
saves, missing evidence, unsupported attachments,
artifacts, unsupported edits, detached heads, unresolved matches
and stale reviews. A Project conversation, coordinator, worker, profile,
fork, alternate folder or linked checkout also stays here because a new
checkout cannot recreate those dependencies or restrictions. These checks
apply with Strict off. The source rechecks its branch and conversation
before release. The destination validates managed creation before accepting
the text and rechecks the Project before activation. A shared Project
terminal stays on the source and is disclosed in the move review.
[Sent files](thread-lifecycle.md#moving-a-personal-work-conversation)
belong to messages. Restoring the checkout never writes these files into
the repository.

Preflight reads Git metadata, the index, commit and working status locally
without fetching, invoking checkout filters or refreshing the index. It blocks
unresolved Git operations, locked or incomplete checkouts, hidden index
changes, nested untracked repositories on the source, submodules, repository-defined
filters and Git LFS rules or pointers. These cases can omit work, execute
a repository program or create an incomplete checkout even with Strict off.
Ignored files stay on the original computer. A move never writes to the
destination Project's working files, index or current branch. Of its local
edits, only unmerged paths and staged, unstaged or untracked changes to
`.gitignore` or `.gitattributes` block the move. Resolve these first so
the two checkouts agree on which files Git ignores and how it treats them.
Only the rule's fixed filename may travel in a refusal. Directory names
and other local paths stay on the destination.
For working changes the destination also runs a confined Git index check
during review and again before accepting files. If the Git sandbox cannot
start, the source remains writable.

The source lists untracked paths locally with nothing selected. Show the
number of excluded entries without exposing sensitive names. Enumerating
the choices reads file metadata only. The person can select ordinary
non-executable text files. Each change obtains a new review and verifies
the selected contents. Confirmation repeats the exact selection, even
when empty. To prevent work being silently omitted, the review binds the
inventory and selection as well as the content digest. A changed inventory
or selected file blocks release even with Strict off. Never stage a new
file on either computer. The destination writes it only to the working
tree and verifies that it remains untracked at the reviewed path.

Review lists each changed relative path, whether edits or deletions are
staged or unstaged, and total encoded bytes. Staged and unstaged versions
of the same file travel separately. The signed readiness request carries
the file-support requirement, size and optional continuation capability
alongside the checkout description.
The complete content digest binds every version and deletion to the
confirmation. An edit during preparation invalidates the review.

To prevent disclosure or silent conversion even with Strict off, transfer
only ordinary UTF-8 text without secret or private path matches. Reject
unsafe or sensitive paths, links, collisions, mode changes, automatic
line-ending conversion and unsupported Git attributes. Recheck paths and
modes against the local base tree before accepting the data. Large text
changes use the [signed parts of a personal move](hub-and-spokes.md#moving-a-personal-conversation).
An unsupported change stops the whole move. A staged file is measured
before reading the Git object. Decode UTF-8 across pipe boundaries so a
character split between reads arrives intact.

Prefer an exact commit match. If the destination is behind, it can report
its clean HEAD as a possible base. The source checks that this is an
ancestor along a linear chain of ordinary, unsigned text commits. Show the
range, subjects and paths in order and disclose that author information,
full messages and committed changes will travel. Review binds the base,
count, tip and exact content. Check every intermediate change and commit
message, including changes later removed. To prevent disclosure, corruption
or silent loss of metadata even with Strict off, refuse sensitive text,
merges, signatures, unsupported headers and unsupported file changes.

Before accepting, reconstruct each tree and commit in temporary object
storage using the destination's base and local file modes. Verify the
parents, tree ids, final commit id and any additional file layers. Activation
may install the verified objects only after source release or a local
[checkpoint continuation](hub-and-spokes.md#moving-a-personal-conversation)
while the source is unreachable. A checkpoint carries no untracked files.
Check the source origin, branch, HEAD and file state before and after the
final conversation export. If these change, keep a planned move cancellable
or, on wake, keep both threads writable.
The same base revision check applies before creating the worktree. Recheck
the complete chain before an opted-in first turn. No branch is pushed,
merged or reset. A different branch name or lack of a tracking branch
alone does not block the move. The
destination checks its managed worktree location and estimates space from
the local committed file sizes. Neither file names nor Git diagnostics are
sent back. It rechecks before accepting the conversation and again before
activation.

Activation creates a new managed worktree from the exact local commit on a
fresh branch without fetching, pushing, committing or running hooks. Build
the reviewed trees with a temporary index. Restore and check the real index
and raw working files before binding the thread. An interruption between
checkout creation and activation can reuse only the matching managed receipt,
branch and commit. Refuse an unexpected edit without overwriting it. The destination
starts with Strict on to preserve protections across different host defaults.
Plan stays Plan. Other conversations start with approvals required. The
person can change permissions there. Earlier conversation text is available
to read on the new thread. Its next accepted message carries the
[move note](hub-and-spokes.md#moving-a-personal-conversation) when
supported, then up to the last 12,000 characters of history, framed once
as outside content. The note includes reviewed relative paths and the
latest recorded test verdict when available. It omits file bodies, test
logs and names of new files left behind. The review discloses the history
limit. The original remains readable under
[personal thread ownership](journal-and-replay.md#personal-thread-ownership).

**Move and pause** is the default unless the person
[asked to continue](hub-and-spokes.md#moving-a-personal-conversation).
With a ready direct pairing and a destination that supports continuation
and needs no setup, the person can
choose **Move and continue**, review one message and confirm the destination
Project, provider, model and possible charge. The private move carries no
prompt or permission to run a provider. After a fresh activation receipt,
the confirming window submits the message through the ordinary authenticated
checkout turn route. The move id identifies this operation and its new session.

To prevent an unintended provider run or an edit in a different checkout
even with Strict off, the destination checks the original thread version,
managed checkout and ownership receipt, Project binding and version, provider
version, model, managed branch, commit and restored edits. A temporary
permission must not widen the reviewed access. The host checks again
after provider preparation and before accepting the turn. It requires no
previous turn or pending setup and never runs a setup recipe during the
move. A failed submission leaves the move intact. An ambiguous receipt,
retry or interrupted first message waits for the person to check the
destination before sending again.

## Git handover

If a checkout thread's move is refused, the owner of an idle, independent thread can
choose **Hand over with Git**. This is a distinct publication. The thread,
conversation, index and checkout stay here. Show the exact origin, base,
new branch, final tracked changes, selected new files, exclusions and the
person's note. Ignored files and intermediate staged versions stay behind.
The move file checks also apply to the files and note. The note becomes the
commit message and is visible to everyone with repository access. No
automatic summary or provider request is involved.

Review and cancellation write nothing. **Commit and push** requires a fresh
local window and the same thread revision, send grant, file inventory,
selection, contents, author and note. Publish from a branch tip already on
origin so a commit cannot leak unreviewed history. Refuse a rewritten
address or separate push URL. Build the final tree in a temporary index.
Create a new `octant/handover/` branch for the reviewed snapshot without
switching branches. Never force a push. Retain that branch on failure.
Identical retries use the same commit and branch. Report local creation,
remote publication and direct notice delivery separately.

After publication send the receiving computer a signed notice with a
repository digest, branch identity, commit and Plan restriction. Require a
current receive grant. An endpoint requiring phone approval refuses this
notice. The local owner picks a matching Project on
[Home](start-screen.md#handovers) before a fetch. Check the exact branch tip
and fetch only the pinned commit into the chosen repository. Preserve Plan,
create a new strict thread in a managed worktree using the local provider,
and treat the note as external content. Wait for the person's next message.
No ownership change or remote deletion follows.

## Saved file review

From a file in current Changes a person can inspect retained final turn
comparisons across providers. A live provider checkpoint takes precedence.
The fallback uses the recorded Git baseline and final tree on the same thread
and checkout. It includes other writers. The host offers up to 64 recent
visible turns with the selected path in their bounded change records. It
reads only exact regular text blobs up to 256 KiB per side and verifies the
object hashes. Missing objects, aliases and protected paths cannot supply
a writable comparison.

A local window with write access can mark the comparison reviewed in
Octant's journal or confirm reversal of just that file. A decision is bound
to the window, turn, checkout, policy and file revision. The checkout queue
revalidates the path, file identity and contents before applying the host's
reverse patch. A changed file requires fresh review. The index is untouched.
These actions do not restore native approval state. Historical review views
stay read-only.

## Code line attribution

- **Code line attribution.** A checkout-bound read reuses that thread's final
  review captures. A private bare Git repository under the host data directory
  links each changed baseline to the previous final tree and each final tree
  to its turn. Git alternates read the checkout's common object store, including
  for a linked worktree. Git writes synthetic objects and refs only in the
  private repository. Live attribution blames confined file bytes and captured
  review blames its exact final tree. For a working comparison, if the raw
  bytes do not match its blob, only CRLF-to-LF conversion may be tried. Blame
  uses those converted bytes only when they match, and runs no checkout
  filters. The retained history is keyed by the
  checkout and its final captures and rechecks tree availability on every
  read. A missing tree breaks the chain at that turn and the reachable newer
  suffix can still identify lines it changed. Thread purge removes its private
  repository. [Workspace](workspace.md#file-editing) owns the controls
  and meaning of the readings.

## Repository identity

On desktop, open **Environment → Thread folders and repositories** in an
active checkout thread with an available plain-folder checkout, including one
started with **No Project**. The control requires the desktop folder picker
and disappears once the thread is settled or marked Done. The owner chooses
**Attach folder** for one real directory outside Git or **Attach repository**
for one local Git root. Repeat for another selection. Cancelling the picker
changes nothing. Attaching leaves the working folder in place, never promotes
a [scratch Project](workspace.md#scratch-folders) and shares no access with
other threads.

Each selection spends a single-use checkout folder picker receipt for the current
window. An owner-paired device can use its own receipt for a Git root only.
The host omits plain folders from paired reads and refuses paired changes
to them. The host checks the thread and selection
versions, binding, checkout, Strict setting and folder policy. Both kinds
count toward the same limits. Selections plus the thread's existing linked
checkouts cannot exceed 15. Selections plus the Project's extra folders
cannot exceed 16.

The host journals folders, repositories and their grants together in one
versioned snapshot. Replay restores them only for the same thread, Project,
binding revision and primary checkout.
A private folder belongs to its first thread even after archival. Preparing
that folder never discovers nested repositories for the thread.

**Inspect** shows the selected root's identity and availability. For a Git
root it also shows the current HEAD. The host rechecks the canonical path,
device, inode and kind before access, plus repository and checkout identity
for Git. A missing, replaced or inaccessible root is unavailable. A plain
folder that becomes a Git repository or falls inside one also becomes
unavailable. The host never converts the selection or carries its grant
over to a repository. A shared parent, a workspace file and other worktrees
confer no authority.

On macOS and Linux the owner can attach an existing linked worktree
separately after selecting its main repository. Each counts toward the
thread limit. The host checks Git's registration at the main root, the
reciprocal pointers and the common directory. It rejects locked or stale
worktrees and pointers outside the selected main repository. The main
root and each linked checkout have independent file and agent grants.
A linked worktree supports file access only. Removing the main selection
detaches its linked worktrees without removing any folders from disk.

File access starts at **Inspect** independently for each root, including
older selections with no recorded grant. Only an explicit owner request
changes it. **Read** lets the owner open existing text files. **Edit** adds
manual saves. Each file request names the thread, current thread and
selection versions, and one root. The response identifies the same root
so identical paths stay distinct. The host rechecks the effective posture.
Plan permits reads and refuses edits, including a request to grant Edit.

The dialog groups results under each canonical root. Git checkouts show
their branch or detached revision and abbreviated commit when available.
On ordinary Git roots with Read or Edit, **Staged changes** and
**Unstaged changes** request separate diffs. A truncated result is
labelled partial. For any root with Read or Edit, enter a relative path
and choose **Open file** to inspect an existing file. With Edit, change
the text and save it there. Save or discard an unsaved edit
before closing, refreshing or changing the selection. Refresh reads the
current grant and root availability. **Remove** withdraws that selection
without deleting files or changing unrelated selections.

A file request uses a path relative to the verified local root and the
confined native checkout file helper. It accepts regular UTF-8 text up to 512 KiB
within the command size limit. A save requires the expected file identity
and digest. No links, nested checkouts, Git metadata or protected files
are admitted. Those boundaries hold even with Strict off because a file
grant covers just the work in the selected root. Owner reads never
receive a reusable content reference.

**Agent access** defaults to **Off** for each plain folder and Git checkout,
including older selections without an agent grant. The owner explicitly
grants **Read** or **Edit** for one root through
`set-code-thread-repository-agent-access`. The grant cannot exceed that
root's file access. It survives restart until revoked or detached. Lowering
file access below a grant turns it off. Raising file access again never
restores it. No selection grants shell access. Plain folders grant no Git
access, including diffs or staging, even with Edit.

A new grant applies on the next direct turn from a local window when the
provider supports app-managed tools. Read exposes the names and IDs of
granted roots and bounded file reads through the same confined helper.
Only ordinary Git roots permit diffs. Results pass through redaction
and external content tracking. Edit also permits one exact replacement
after a complete, unredacted read of the same file in the same turn.
Normal approval, allowlist and Plan limits still apply. A prompt requires
the person. Neither another thread nor a routine, delegate or paired
client inherits these tools.

On an ordinary Git root with Edit outside Plan, the desktop owner can
confirm **Stage changes** for a reviewed unstaged diff or **Unstage changes**
for a staged diff.
The host binds a single-use two-minute receipt to the window, thread,
checkout, versions, scope and complete patch. It rechecks the diff and
applies that patch to a private index copy under confinement. It publishes
the index under Git's lock only while the selection, reviewed changes and
original index are current. Binary or partial patches, unsupported Git
configurations and indexes over 64 MiB cannot be applied. This operation
never rewrites working files. The agent receives no index receipt.

The host journals removal or a narrower grant without reopening the
folder. It immediately rejects requests from the old selection version,
cancels pending work and checks authority again before each file helper
step. A native write already dispatched may finish. The host waits for
acknowledgement and reports `stopping` after two seconds if a request
has yet to finish. Further access waits for confirmation. A stale save
must be reconciled with a fresh open if access is restored.

The host pins the selection version to a granted turn. Changing that
version interrupts the turn, including outstanding approval requests.
A granted turn starts a separate provider session with a text handoff
when continuing a conversation. Its session marker has no resume cursor.
The next turn also starts fresh so revocation cannot reopen a provider
session with the old tools. Revocation blocks future access. It cannot
withdraw information already shared in the conversation.

These commands leave Project folders, terminal and provider filesystem
roots, managed worktree creation, commits, pushes and remote access
unchanged. Broader folder access granted independently still applies.

A repository is identified by an opaque digest of its canonical Git common
directory, never by a path. File, terminal, test, and Git operations are
server-owned services; panes are their clients. Managed worktrees (single-repo,
multi-repo worktree sets, and delegated child worktrees) live under a sibling
root by default—or under a host-configured custom worktree location (global or
per Project, with `null` in a Project override resetting to the sibling root,
Stable and Nightly isolated by host folder name, missing folders auto-created
only when their parent/mount is present and unmounted drives refused with
`location-unavailable`, and existing worktrees staying where they were created,
tracked by `customWorktreeRoot` on their host-owned receipt; maintainer
decision, 2026-11-29)—need their own confirmed grant, get an ownership receipt
before use, and are never silently reset or reused. On Windows the host can use
up to four Git checkout workers for new managed worktrees with at least 1,000
eligible files. An explicit Git checkout worker or threshold setting takes
precedence. Local Windows commits use a command-local Git setting to skip the
automatic maintenance child. Local Windows checkout observations read the patch
and line totals in one Git invocation; separate reads handle whitespace
filtering and output that exceeds the combined command's buffer. Local history
reads the head and shallow-repository state in one Git invocation. When starting
from remote, the host fetches and resolves the base branch's tracked upstream branch even
when its remote branch name differs from local, falling back to
`<remote>/<branch>`. A new worktree launched from a detached checkout, with no
base branch named, starts from the commit that checkout stands at when the
launch runs, never from a remote. The base is then a commit id, not a branch:
`origin/<commit>` cannot be fetched and no local branch carries that name, so
the Project's start-from-origin setting does not apply to it. The same holds
for an agent's launch in its own Project and in another (maintainer ruling,
2026-12-08). Operations use checkout-relative targets, symlink and
identity checks, atomic writes, bounded output, and structured verdicts.

_Leftover creations._ A creation can fail after its folder exists. The host
then rolls the folder back, with its branch if the branch never moved. While a
creation is still binding its checkout to the thread, another window opening
a checkout thread leaves that checkout alone. A removal that fails leaves the receipt
`cleanup-pending`. A failed removal can also leave a folder Git no longer
lists; the receipt stays `cleanup-pending` while that folder is there.

At start, before the host accepts commands, it rolls back `creating`, `ready`
and `cleanup-pending` receipts, single and set, that no thread ever bound. A
later rollback of a single `cleanup-pending` receipt follows the same rule.
"Never bound" needs two complete reads: the journal holds nothing for a thread
under the receipt's id, and no purge record names that id. A thread that was
erased therefore never reads as a leftover. A read that fails removes nothing,
and an unreadable receipt is logged and skipped.

Neither read survives a database reset or a restore of an older backup, so the
folder must also be untouched. It sits on the branch and commit creation left
it on, and holds no change, untracked or ignored file, or initialized
submodule. A folder that cannot be read this way stays. So does a fork's
leftover that holds copied changes.

The start-up pass also keeps:

- imported receipts and restorable cleanups (`reclaim`, `reclaimed`,
  `restoring`);
- a receipt that records a later branch switch or restore;
- a moved conversation or Git handover (`octant/move-…`), which waits to be
  activated again;
- a delegated child's worktree (`octant/agent-run/…`), which never has a
  thread.

A move to a worktree and an imported thread's continuation bind a new folder to
a thread that already exists, so their failed removals are not retried. The
pass spends at most 30 seconds and tries again at the next start.

Each receipt claims its folder, so two receipts never name one folder. A claim
whose receipt was removed gives way to the next creation there, through a
takeover only one creator can hold; the start-up pass removes a takeover a
crash abandoned. A set member's claim whose member receipt was never written,
which a crash between the two leaves, still refuses: a creation still under
way looks the same. Creating that thread's set again is then refused, and
Retry (a new thread, so a different folder) is the way out.

_Recovering one thread's creation._ A creation that crashed or failed partway
can also be recovered by its thread id alone, through the host's own
`CheckoutThreadService.recoverUnboundCreation`. It is host-only, never a command, and a
workflow uses it before it creates a step's thread again under the same id.
It reads only that thread's records:

- Each worktree receipt and set receipt has an index entry, in a folder named
  for its thread, written before the receipt itself. A crash after the entry
  leaves an entry with no receipt, which reads as nothing. Another thread's
  receipt is never read, so its damage never holds this thread. Erasing the
  thread removes its index folders with its receipts.
- Receipts written before the index have no entry. They are not migrated: the
  start-up pass above still finds them.

Recovery answers one of four ways:

- `bound`: a thread or purge record exists under the id, and nothing changes.
- `clear`: no `creating`, `ready` or `cleanup-pending` receipt or set of the
  thread is left, either before or after its rollback.
- `pending`, with the folders a rollback did not remove, and among them the
  ones it kept. A folder whose removal could not finish has its receipt left
  `cleanup-pending`, and the next call rolls it back again. A folder that cannot
  be read as unchanged since creation is kept, and its receipt stays as it was,
  because the thread's record may be gone (a database reset or an older
  restore) and only the folder shows that someone worked in it. That covers a
  folder with edits, untracked files or a commit, one moved off its branch or
  onto a detached head, a checkout a crash left half made (Git lists it, but its
  files are incomplete), and a set whose creation initialized submodules (any
  initialized submodule counts). Asking again does not clear a kept folder,
  unless it was kept only because a Git read failed: such a folder may clear
  on a later call. To discard it, the person runs
  `git worktree remove --force <folder>`, which discards the folder's changes;
  plain `git worktree remove` refuses some of the folders recovery keeps (ones
  with changes, untracked files or submodules). The next call then answers
  `clear`, and creating the thread again has these outcomes:
  - The branch still at the commit creation left it on (a folder with only
    edits or untracked files, or one left on a detached head) is deleted, and
    the thread is created again.
  - A branch that gained a commit is kept with that commit, so creating the
    same thread again is refused as `branch-collision`; a new thread is not.
    A new thread keeps that commit. Deleting the branch
    (`git branch -D <branch>`) lets the same thread be created again, and
    discards any commit only that branch holds.

  A kept folder that is not discarded stays as it is; the thread is created
  again only once recovery answers `clear`.

- `read-failed`, with the file when one is known: the thread record, the index
  or a receipt could not be read. Nothing is changed, and no mutation is
  retried after a failed read.

A creation of that thread still under way in the same process answers
`read-failed`, so the caller waits instead of racing its own rollback.

A folder deleted outside Git is not kept: recovery answers `clear` at once,
with no `pending` step. The folder stays registered with Git, and Git keeps
its branch. Every new checkout in that repository, for any thread or branch,
is refused as `inventory-ambiguous` until the person runs
`git worktree prune` (or removes the stale entry with
`git worktree remove`). After that, creating the same thread again is
refused as `branch-collision`: Git kept the branch, and recovery does not
delete it once the receipt is removed. A new thread is created as usual and
keeps that branch. Deleting the branch (`git branch -D <branch>`) lets the
same thread be created again, and discards any commit only that branch
holds. Recovery and a creation's rollback never forget Git's record of a
folder that is only absent, because Git lists a folder on a disk that is not
mounted the same way as a deleted one. So a rollback of Octant's own that
was cut short after Git deleted the folder, before Git dropped its entry,
leaves the same state. (A thread's own cleanup does drop its one
registration; see
[Rebinding and managing worktrees](#rebinding-and-managing-worktrees).)

## Turn changes and checkout records

**Records of what a turn changed** describe the observed checkout delta. A
folder turn watches its folder from before the provider starts until it settles
and records relative paths only, reading no file; an unnameable or refused
path marks the record truncated, and a host that cannot watch records
nothing. A checkout turn compares the checkout tree to tree at start and settle
and journals at most 32 paths with lines added and removed and a binary flag;
a rename is both paths. When HEAD moved because commits from the branch's
upstream (or the remote's default branch) came in by a merge, a rebase or a
pull, a file whose whole difference from the start is that incoming change is
left out of the record and the review, and the review says how many commits it
left out. A file the turn also edited stays, labelled as including the incoming
commits, and so does a commit the agent wrote. One it pushed does not count as
incoming: Git logs that move of the remote-tracking branch as a push, apart from
a fetch, and the review skips it. With
no upstream known the full comparison is shown. Reading trees and commits Git
already holds, it needs no newer Git. With no starting capture (Plan, an unreadable
checkout) or no change it records nothing. Recording never fails or delays a
turn. [Line attribution](workspace.md#file-editing) uses those
recorded comparisons to infer the turn window in which surviving lines changed.

**Review changes since this message** compares the checkout immediately before
the selected checkout message with one fresh snapshot of that same checkout. The
comparison includes later edits by other people or agents and incoming commits.
It omits changes already present at the start and changes reverted before the
snapshot. Review labels both trees and the snapshot time, flags a partial patch
or path list, and offers **Full review** alongside this read-only view.

Only the person's local window or paired device with Full access can request
the snapshot. The host looks up the starting tree in that thread's own history
and checks the binding, checkout and access throughout capture. A missing
checkpoint, changed checkout or unreadable tree leaves the comparison unavailable.
Plan cannot take a snapshot because Git needs to write temporary objects and
a scratch index. Each request releases its temporary anchor and leaves the
journal, saved single-turn evidence and review findings unchanged.

## Rebinding and managing worktrees

Rebinding a checkout Project supersedes the checkout its existing threads were
created against, and no later observation can produce those threads' checkout
ids again, so the server reports them as unavailable rather than waiting on a
reconnection nobody is attempting. That refusal names
a way out: the thread's fail-closed surface offers an explicit rebind that moves
it onto the checkout the Project binds now. The server authorizes and journals
the move, and it never happens on its own — a matching filesystem root is not
consent to change what authority a thread holds. A session grant of Full access
does not survive the move; the thread lands on its persisted posture. Every
shell the thread started under the checkout it leaves ends with the move, a
start still under way once it has started: a terminal command reaches a shell
only under the thread's current checkout, so a shell left there could never be
stopped and would keep the old folder counting as work. Other threads' shells
there, and the thread's shells under its new checkout, keep running. A thread that owns a managed worktree is refused, because that checkout is the
thread's own tree rather than the Project's. A thread imported onto a
user-created linked Git worktree is refused for the same reason: its checkout is
that linked worktree, never the Project's main folder.

**Imported sessions on user-created linked worktrees.** Starting a checkout thread
on an existing linked Git worktree outside the Project's own folder is not
offered in general thread creation. The one narrow exception is importing an
outside provider CLI session that ran in a user-created linked worktree of a
checkout Project's repository (see
[Sessions started outside Octant](runtime-claude.md#sessions-started-outside-octant)).
The host discovers eligible linked worktrees strictly through
`git worktree list --porcelain -z` for the Project's bound repository, excluding
the Project's main folder, missing, prunable or locked entries, and every
Octant-managed worktree (single-repo, multi-repo worktree sets, delegated child
runs, custom worktree roots, and worktrees imported from Octant). No client
request supplies a worktree path.

An imported thread bound to a user-created linked worktree is **never** a
managed worktree: Octant writes no `ManagedWorktreeReceipt` or
`ManagedWorktreeSetReceipt` for it and instead records a read-only host binding
under `<dataDirectory>/external-linked-worktrees/` keyed by the deterministic
`existing-worktree` checkout id derived from the linked worktree's canonical
path. Managed worktree cleanup, reclamation sweeps, archive removal,
**Restore**, **Move to a new worktree…**, thread Project moves, and
`continueImportedThread` completely ignore external linked worktrees and never
modify, archive, reclaim, or delete them.

Every host checkout-root resolver routes through one shared fail-closed
resolver (`resolveCodeCheckoutRoot` / `resolveCodeCheckoutRootPathSync`). An
`existing-worktree` checkout resolves to the Project's own folder only when its
checkout id matches the Project's main folder derivation; any other
`existing-worktree` resolves only through its external linked-worktree binding
verified against live `git worktree list --porcelain -z` output, and fails
closed (`undefined`) whenever the linked worktree is deleted, moved, prunable,
locked, detached to another repository, or superseded by a Project rebind—never
falling back to the Project's own folder. Rationale: keeping the journaled
checkout kind as `existing-worktree` preserves wire compatibility with older
paired clients and journal replay while completely isolating user-owned folders
from managed-worktree destruction paths.

**Moving a thread into its own worktree.** A thread on the checkout it shares
with its Project can move onto a managed worktree of its own
(`move-code-thread-to-worktree`; maintainer decision, 2026-11-26). The person
starts it from the Branch row's "Move to a new worktree…", from a window or a
device the host's own person paired; an agent schedules it through
`octant_threads`' `move-to-worktree`. Octant's own tools ask only under
Strict ([Approvals](approvals.md#guardrail-levels-and-strict)), so outside
Strict, and at Full access, the agent's call schedules the move with no card
(maintainer decision, 2026-12-07, applied to this tool on 2026-12-09; before, it asked at every level by a decision of 2026-11-26);
under Strict below Full access it asks the person, and only a local window or
a device the host's own person paired at Full may allow that ask. Plan refuses
it. An optional continuation prompt must fit whole on that card where one
shows, and otherwise only within the bound any prompt that starts a checkout turn
meets (64 KiB). Its follow-up turn runs at no higher level than the turn that
scheduled the move (the host clamps that level to the thread's grant, as for
any turn), with the thread's Auto as it stands then, which every turn but an automation's follows: outside Strict
nobody reads those instructions, and a turn can run below its thread (an
automation given a lower level, a level narrowed for one message), so the
thread's own level is not the turn's to pass on. An automation's run ends
with its turn and cannot continue as that run, so its move happens without
the follow-up, and the thread's note says the follow-up was not started and
why; a follow-up whose turn's level is not known, or that the host refuses to start, is not started either, and the note says so. Strict is read on the host when the agent calls: a move scheduled with no
card still runs if Strict turns on before the turn ends, and a card still
waits for its answer if Strict turns off meanwhile. It is offered to a turn a
local window, a device the host's own person paired at Full, or the host
itself (an automation, a usage-limit resume, a helper's result) started,
never to one a device held below the person's grant started (an unproved one, or one paired below Full), which takes no thread action at all;
a turn the host started has nobody to ask, so under Strict below Full access
it is refused instead. Rationale: the earlier rule asked at every level
because the move ends the session and changes the checkout; it protects no
hard line, since a thread at Full access can make a worktree from its own
shell, and the maintainer's standing direction is that Octant is no stricter
and adds no more friction than the agent workspace it is measured against,
whose equivalent tool moves the thread with no card. The move runs only after the
agent's turn completed (a stopped, interrupted or failed turn moves nothing),
and the thread is then marked for the person's follow-up with what happened:
"Moved to worktree <branch>", or the refusal and its reason. The host captures the source
checkout as Git trees (objects only, as a fork's fresh capture does), makes a
managed worktree at the captured head on a new branch (the one the person
named, otherwise one derived as for a fork), and lays the trees over it, so
staged, unstaged and untracked work all arrive; the move writes none of the
source checkout's files, so it keeps every change, and the dialog says so
(Octant does not remove them there; a one-click reviewed Discard of them is
not built). It refuses an archived or completed thread, a thread that already owns a
worktree, a plain folder, a server Project's checkout, Plan, a task working
in another of the Project's folders (a worktree of the main folder does not
hold it, so the task would keep editing that folder), a running turn, and
another thread's running turn on the same checkout, which the refusal names
(a turn that waits for the person's answer works on nothing, so it does not
hold the move back), and reads the last
two again inside the journal unit that records the move, so a turn started
during the copy refuses it. A second move of the same thread is refused
while the first runs. It refuses too, naming the paths and which case applies, when a
submodule has changes of its own (commit them there first) or an untracked folder, at any depth below
an untracked parent, is a repository of its own (move it out, add it to `.gitignore`, or add it as a submodule): a capture records either
only as a commit pointer, so a copy would leave that work behind. The search
for such folders walks at most 100,000 untracked entries per move, skipping
folders Git ignores; past that it refuses rather than claim a full copy. A
rolled-back creation removes its worktree forced (no thread ever owned it, so
it holds only what creation put there, such as the copied changes the source
still has) and deletes the branch it made while that branch still points at
its start and no worktree holds it, so a retry under the same name is not
refused as a collision. Only after the
worktree holds the changes does it journal, in one unit, the new checkout's
`checkout.observed@1` and, on the thread's aggregate,
`thread.moved-to-worktree@1` (the checkout it left, the new one, the
branch, the captured head and trees) followed by `thread.updated@1` with
the new checkout and branch. Any earlier failure removes the new worktree and
leaves the thread as it was. Grants are revoked, and the thread's shells under
the checkout it left are ended, as for a rebind; so are they when an imported
thread continues onto a worktree of its own, and when a thread on the Project's
folder is [moved to another Project](thread-lifecycle.md#one-thread-and-its-bindings) bound to the same
folder. A terminal start already under way when the thread leaves is refused
before it launches, once it sees the thread is no longer on its checkout. The thread
keeps its id and history; its next turn finds its last session on the
checkout the move record names and, because every provider keeps its session
under the folder it ran in, starts a new session on the worktree with the
same disclosed text handoff a provider switch takes (journaled as
`context-handoff-attached`, reason `provider-switch`, with the same provider
and model on both sides). A session from any other checkout is still
refused.

Archiving a checkout thread, by a person or the host's completed-thread timer,
keeps the thread and tells the host once the journal records it. The host then
waits 30 seconds, the time a person has to Undo the Archive and for that
command to arrive (maintainer request, 2026-12-19), and only if the thread is
still archived asks `ManagedWorktreeService.cleanup` to remove the thread's managed worktree
with `onArchive`, which stands in for a person's confirmation only when the
worktree has no uncommitted or untracked changes, holds no ignored files unless
the person set **Ignored files on automatic cleanup** to Remove, and its commit
is delivered: contained in a remote-tracking branch (pushed) or in a local
branch other than its own (merged), as `git for-each-ref --contains HEAD`
reports, or its branch's pull request is merged with no local commit newer than
the merge, which covers a squash or rebase merge. Anything else
is refused before anything is touched and the worktree stays. Archiving does
not stop a turn that is starting, running, or waiting on the person, and its
commands still use the folder, so while the runtime reports one
(`turnInProgress`) the host skips the removal and the worktree stays listed.
Removal keeps the
branch, so committed work is never lost.
The removal reads the thread again when the wait ends, and its idle check,
asked again once it holds the receipt's lock, also reads the lifecycle, so a
Restore that lands before then leaves the worktree as it was. A second Archive
of the same thread starts the wait again. A host that stops during the wait
removes nothing, and the worktree stays listed below.

**Restore** of an archived checkout thread (see
[Workspace: Archive](workspace.md#navigation-and-projects)) changes its lifecycle and nothing
else: it never adds, restores or removes a worktree, so it neither repeats
**Restore worktree** nor races it. A thread whose worktree is still there takes
a turn at once. A thread whose worktree a restorable cleanup removed (below)
comes back to its cleaned-up card and **Restore worktree**; while the thread is
archived only its archived notice shows, so the person never sees two Restores
at once. A thread whose worktree the archive itself removed comes back on its
kept branch without a folder, and the host refuses its turns as for any
checkout that no longer resolves.
A worktree holding an initialized submodule is never force-removed by archive,
cleanup, or Settings Remove: non-erase removal refuses and names the submodule
so unpushed submodule commits survive, whereas confirmed erase deletes it after
warning explicitly that initialized submodule commits will also be deleted.
Multi-repository worktree sets are listed in Settings › Worktrees
alongside single-repository worktrees and follow all-or-nothing archive and
Remove checks across every member (locking receipts in receipt order);
restorable/automatic cleanup refuses worktree sets.
Settings › Worktrees lists the managed worktrees archived threads still
keep, largest first, with the Project, branch, folder, and a bounded size
(200,000 entries, then "more than"). Remove asks once and runs the same
cleanup as a confirmed local-user request: it refuses uncommitted changes, an
active thread, and a thread whose turn is still in progress, and keeps the
branch. Listing and removing are the person's, at a local window or a paired
device (maintainer decision, 2026-11-12; a browser the host's own person paired
lists and removes them, and an unproved or restricted device is refused
both, because the list names folders on this
computer and removal deletes from its disk). The receipt's
`cleanup-pending` and `removed` states record each removal, as they do for the
other cleanup callers. Cleanup on archive is on unless a person turns it off in
Settings › Worktrees.

_Restorable cleanup (maintainer decision, 2026-11-25, extended 2026-11-29)._ A managed worktree folder can also be removed so that it can be brought back
(`ManagedWorktreeReclaimService`). It runs for a person's global or per-Project choices in
`worktrees.cleanup`: **inactivity** (a number of days without a turn or change,
off by default; open and archived threads alike; a restore, or a cleanup the
person's choices abandoned, counts as a change, through the receipt's
`readyAgainAt`, so a worktree just restored is not removed again by the next
pass), **settled** (a number of days after the thread's `completedAt`, `0` for
the next pass; off by default), **merged** (a day after the
last activity, once the branch has a commit of its own that is pushed, merged,
or delivered by a merged pull request whose `headBranch` matches with no local
commits newer than the merge, covering squash and rebase merges as well as
archive cleanup; a worktree nobody committed to is not counted as delivered;
off by default), and **unchanged** (after an hour idle when the worktree is
clean and has zero commits beyond its starting commit; off by default). By
default (`ignoredFiles: "keep"`), restorable cleanup refuses any worktree that
holds ignored files. That includes the dependency folders and opted-in
`.env` files [cloned at creation](#project-actions-hooks-and-worktree-setup).
With **Ignored files on automatic cleanup** set to **Keep them**, even archive
cleanup keeps these worktrees, just as it does after a setup command installs
dependencies. Setting `ignoredFiles: "remove"` keeps uncommitted edits and
untracked files refused while allowing `git worktree remove` to delete
ignored files (such as `.env` and `node_modules`). With no automatic rule on
(globally or per Project) the host removes nothing, and the timer reads no thread's
activity: it looks at the receipts once at startup, to settle a cleanup a restart
cut short, and then only while a cleanup it began is unsettled. The person's
choices are read for each worktree, not once for the pass, and again right
before a removal starts, together with the idle check: one turned off during a
pass stops the folders not yet begun, while a removal Git already started is
settled as below. The inactivity and settled choices also remove
[scratch folders](workspace.md#scratch-folders) nobody uses, by their own
rules there; that removal is permanent, since a scratch folder has no branch
to restore from. The service removes a folder only when
all of these hold, each read fresh from the server: the receipt is Octant's own
and `ready` (or an interrupted restorable cleanup of the same record); the thread
and checkout it names are the host's and the folder is the one derived for that
thread; the repository identity, branch and head match; the receipt's own worktrees
are unambiguous (its folder and any worktree holding one of its branches are not
locked, prunable or detached; a locked, missing or prunable worktree of
something else in the repository never refuses it); nothing the host tracks for the
thread is working (the idle check below), asked before and again after the
receipt leaves `ready`, and the branch, commit, changes, ignored files and hidden
edits are read once more, right before Git is asked (a commit, checkout or edit in a terminal outside
Octant in between gives the worktree back, so the recorded commit never differs
from the folder's); the folder is clean; it holds nothing a branch cannot
give back, meaning no untracked file, ignored file or empty folder; and Git is
not hiding anything: no file marked skip-worktree or assume-unchanged (an edit
to one shows in neither status nor removal), no sparse checkout, no submodule or
gitlink, no merge, rebase, cherry-pick, revert or bisect under way in the
worktree's own Git directory, and no `config.worktree` there: settings kept only
for that checkout are not in the receipt, which holds the branch and the commit,
so a restore would not bring them back and the folder stays. These are read without running anything the
repository configured; a repository whose config names a filter command, a
read that fails or whose output does not fit its bound, and a Git port that
cannot look are all refused, never taken as clear. The idle check is one
predicate (`threadHasWork`) over what the host itself tracks, with no process
scanning: a turn starting, running or waiting on the person; a live turn; a child
run or a task handed to another computer; a debug session; a terminal of the checkout
thread itself, starting or running (counted from the moment the start is asked
for, before it resolves its checkout, and an owner only while its process runs);
a running shell or
development server of the thread's Project (a shell records its Project, not a
folder, so any of the Project's running shells holds every one of its worktrees);
a queued message, paused and held ones included, since it is a person's unsent
work; and a waiting wake-up. A read that cannot answer counts as work. Removal
on archive makes the same check, except that it does not count a shell
somewhere in the Project: the host cannot say which folder a shell is in (it can
move between the Project's folders), and archive has never waited for one. A
language server the host started for the folder is not stopped by cleanup,
because the host has no per-folder stop; it ends with its own idle sweep, and
the host's own dev-server listings only observe a server, so neither is counted
as work or made to register before it resolves a folder: neither writes a
person's files. A shell or a debug session does, so each counts as work from the
first line of its start, before it resolves any folder: a start that resolved
the folder just before the receipt left `ready` and spawns after the second idle
check is therefore seen by that check, and one that resolves after finds the
receipt not `ready` and is refused. Removal on archive asks the idle check again
once it has the receipt's lock, since a restore or another cleanup may have held
it while work began. It
uses `git worktree remove` without force and never deletes a branch or
releases checkpoint refs, so the thread's history and checkpoints survive. Git
is not stopped once it has started deleting: the host's stop does not reach the
removal. A removal Git rejects while the folder is still whole returns the
receipt to `ready`. A cut-short removal is settled by what it left,
and never leaves the thread without a way back. A folder with tracked files
missing and nothing else changed is finished with force on the next pass (the
recorded branch and commit hold every file), but only after a removal of this
host's was started: the receipt's record notes that just before Git is asked
(`reclaim.removalStarted`, in the receipt, not the journal), because before it a
missing file is one the person deleted while the cleanup sat pending, and that
folder is handed back as it is with their deletion left alone. That forced removal, the only one
the service makes, is proven fresh each time: the folder is still registered on
the recorded branch and commit, no hidden flag, sparse checkout, submodule or
operation is present, the thread is idle, and, read last, right before the
removal, only tracked files are missing; any failing proof hands the folder back
instead. A folder with other changes
beside the missing files, or with a hidden flag, is handed back whole: the
missing tracked files are put back from the folder's own index with
`checkout-index`, which replaces no existing file, the cleanup is dropped and the
receipt is `ready`; nothing is deleted. Handing back never leaves the receipt
`cleanup-pending`: when nothing is missing it goes straight to `ready`, and when
putting files back fails it still goes to `ready` (the thread has its folder)
and the person is told what to do (`git checkout -- .` in the folder). A person's Restore of a cleanup still
pending does the same and never forces a removal. A removal that stopped after
Git deleted the folder's `.git` file, or while it was deleting the registration's own
admin directory, leaves the receipt's own registration: its path with the
recorded branch and commit, or with no branch, a detached HEAD or an all-zero
head, listed as prunable. An entry at the receipt's own path is matched on that
path alone and its branch and head are taken from the receipt. If the folder is gone, that
one registration is dropped with `git worktree remove` on its path, which deletes
that admin entry and nothing else (never the repository-wide `git worktree
prune`, which would also drop other worktrees' entries), and the cleanup
finishes. If the folder remains and the entry is the recorded branch and commit, its `.git`
file is written back, naming the registration's own admin directory (found the
way worktree discovery finds it, so relative paths and Windows separators and
case match) and replacing nothing, so Git lists it as the
worktree it was and any file the commit does not hold is an ordinary change;
the rules above then decide between finishing and handing back. A folder Octant
cannot relink asks the person to move it away. So does a pending cleanup whose
registration is gone (someone ran `git worktree prune`) while its folder is
still there: Restore refuses with a message naming the folder, and works once
the folder is moved. Every Git call made under a receipt's lock is bounded and the lock is
released only after the child's whole process group is gone: SIGTERM to the
group, a two-second grace, then SIGKILL, and the call settles only when the
group is confirmed absent, however the direct child and its pipes ended (a
helper that ignores SIGTERM and closed its pipes is still found and killed). A
group still there ten seconds after SIGKILL (a process stuck in the kernel)
settles the call so it cannot hang, but is kept in a registry that is looked
at and killed again every quarter second, under the receipt whose operation
started that Git. That receipt's lock neither starts nor releases an operation
while the registry holds one of its groups: a restore that has to wait is told
a cleanup still holds the receipt, and nothing writes in the folder while that
helper might. Other receipts are not held up by it. Once killed, a group counts as
gone when it has no running process: one that has exited and that its parent
never reaps (a container without an init) writes nothing and cannot be killed. A process
list that cannot be read counts the group as still there. Windows has no process groups: the tree is
ended with `taskkill /T /F` at the stop, while the root still names it, and
only the root is confirmed gone. Reads stop at two
minutes and a removal, forced removal, leftover drop, `git worktree add`, the
removal of a folder a restore made itself and an archive removal at fifteen, and a
stopped call is interrupted, not failed, so the next pass settles it. A person's
Restore waits at most 10 seconds in all, however many are queued, and says
whether a cleanup or another restore holds the receipt; the ones that gave up
do not run later. The receipt records the branch and commit (`reclaim`) when the
cleanup starts and ends `reclaimed`; `cleanup-pending` with a record is an
interrupted restorable cleanup, which the sweep resumes while its choice still
stands, or returns to a working checkout when it does not and the folder is
whole, and which the plain cleanup refuses to finish as a removal. One receipt
changes one step at a time: cleanup, resume, abandon and restore, and the
archive cleanup of the same receipt, take turns on one in-memory lock per
receipt in the service, so a restore of a row still cleaning up waits for the
removal and then restores what it left. A restore never demotes `restoring` to
`reclaimed` while a matching folder is there. Erasing a thread takes
the same lock, so a restore in flight cannot recreate a
folder and branch for a thread being erased. The erase takes the locks of all
the thread's receipts before it stops, releases or deletes anything, and holds
them until it is done. It takes them in receipt order, every other operation
holds one receipt and waits for no second, and it waits at most 30 seconds for
each, so no two can wait for each other; a wait that gives up leaves the thread
whole to be purged again. A turn cannot start between the `ready` read and the receipt
leaving `ready`: a turn holds its thread as starting before it reads any
receipt, and the second idle check, made after the receipt has left `ready`,
sees that hold or the live turn it became, while a turn that reads the receipt
after that finds it not `ready` and is refused. The checkout root resolves only for a `ready` receipt, and every
reader of a managed receipt's folder (turns, tools, terminals, child runs,
mentions, Files) checks that state, so a thread takes no turn while its cleanup
is under way, once it is cleaned up, and while a restore is under way. The
thread says so: `CheckoutThreadView.worktreeCleanup` (sent only to a client that
reads the thread with `?reads=worktree-cleanup`, because an earlier client's
strict view decoder refuses a key it does not know; it sees the unavailable
checkout it always saw; an earlier host answers 400 to any query, so a client
reads again without it and remembers that for the host, while a 400 the plain
read shares is shown as it is) makes the thread view show "This thread's worktree was cleaned up…" with
**Restore worktree** and hold sending, and the host's refusal of a turn, a
queued message or a wake-up that fires names the same sentence. **Restore
worktree** (the thread's notice and Settings › Worktrees › Cleaned-up
worktrees) recreates the folder with `git worktree add` on the recorded branch
and makes the receipt `ready` only after the new folder reports that branch and
commit and its own index exists, no `index.lock` is left and status is clean;
a branch that moved or was deleted (the refusal names the recorded branch and
commit, so the person can put the branch back; Restore then works), a branch
another worktree holds, or a folder that is already there refuses it. `git
worktree add` runs with `core.hooksPath` pointing nowhere, so no hook the
repository or the person's config names (a `post-checkout` that writes a file)
runs, and the restore recreates only the recorded checkout. A folder found at
the path that is not on the recorded branch and commit is never removed: Git
deletes ignored files even without force, and the folder may be the person's
after an interrupted restore, so it is kept, the checkout stays cleaned up and
Restore names the folder to move away. Only a folder this very call made, and
only when every file in it is the commit it landed on, is taken away again. A restore killed during `git worktree add` leaves its entry locked
`initializing` with a partial folder, an `index.lock` and no index: it is
recognised as this service's own on its path and recorded branch, discarded
(`git worktree remove --force --force`) only when every file in the folder is
the recorded commit's file, byte for byte, and added again once. A folder with
anything else is kept, nothing is deleted, and the person is told to move it
away; a checkout filter that changes file bytes also keeps the folder. A refusal that needs the person says what to do (move or
unlock the folder, look at the repository's worktrees); "try again in a moment"
is said only where waiting can help. A restore a restart interrupted resumes the same way. The
setup recipe is not run again by a restore; it stays under its existing explicit
recovery controls. Listing and restoring follow the archived list's admission: a
window on this computer, or a device the host's own person paired, whose
browser restores over its session (`/api/code/cleaned-up-worktrees/restore` is
forwarded with a one-thread body limit); an unproved or restricted device
reads the sentence and gets neither the button nor the route. The notice goes
with the host's answer, and a worktree another window already restored counts
as back. A cleanup writes no journal event, so an open managed-worktree thread
reads its standing again on the navigation refresh already running, at most
every 30 seconds and only for that kind of thread, in both directions (cleaned
up under it, restored from another window). A window the desktop opens on a
person-paired computer's thread gets the same restore over that session. A
warning from a restore that handed the folder back with files missing stays on
screen after its row or card is gone, until it is dismissed or the next restore. No new journal event is involved: the choices ride on the Code
settings event and the record lives in the receipt.

_Version skew._ `worktrees` is an optional field of `CheckoutSettings` and
`worktreeCleanup` an optional field of the thread view. A client reads a host's
answer through `decodeHostAnswer`, which drops a field its build does not know,
so an earlier client reads the settings without the worktree choices and keeps
the stored choice when it saves (an update without `worktrees` keeps them). The
host's own decodes stay strict, so an earlier host rejects an update that names
`worktrees.cleanup`: a host that has cleanup therefore always answers with a
`cleanup` object (empty for the defaults, though storage keeps none, and
whatever naming choices are stored), and a window shows the naming controls on
every host and the cleanup controls only for an answer that carries one. A receipt in a state or with a `reclaim` record an earlier host does not
know fails that host's strict receipt decode, so the receipt reads as invalid
and the thread takes no turn rather than running in a folder that is gone.

_Branch naming (maintainer decision, 2026-11-25)._ A new managed worktree's
delivery branch is a configurable prefix (`octant/` unless changed in Settings ›
Worktrees) and either a short id, the default, or words from the person's
own prompt (`deriveDeliveryBranch` in the domain, derived on this computer).
**Semantic prefix (model)** has a model choose the words, and a prefix such as
`feat/` in place of that one. The
words are conservative, because a branch name is pushed: after a word that says
a secret follows (password, passwd, pass, secret, token, key, credential,
bearer, auth, pin, login code, compounds such as `DB_PASS` and `API_KEY`, and the
Norwegian passord, hemmelig, nøkkel and kode) the rest of that clause is dropped;
so is every word with `=`, every URL, path, email and host, every word that
mixes letters and digits beyond an ordinary shape (`v2`, `utf8`, `h264`,
`oauth2`, issue numbers such as `#123` stay), long digit runs and protected
names (`.env`, `.ssh`, `id_rsa`). A clause ends at a sentence stop or a line end.
When a line ends inside a clause that named a secret, the lines after it are left
out too, up to a blank line, since the value is often pasted there.
The text is redacted first, so a token shaped like a key never gets this far.
At most 40 characters are kept, and with fewer than two words left the id name
is used. Windows reserved names (`con`, `prn`, `aux`, `nul`, `com1` to `com9`,
`lpt1` to `lpt9`, with or without an extension) are never produced and are
refused when typed or used as a prefix segment. A name is always a valid Git ref
and never the base branch (a prefix that is not one is ignored). A branch or tag
named like the prefix, or like a part of it, blocks every name below it, so the
prefix's slashes then become dashes (`feature/` with a `feature` branch gives
`feature-abc123`). The phone's start, which shows the
name in its branch picker when the person asks to check the branch
first, and the starts that show none (a paired browser, a worker) read the
taken names too when the person chose a prefix, as a paired browser does for a
name with words from the prompt; a
host that cannot say leaves the name to its own check.

A name is numbered (`-2`, `-3`) when a branch of that name, or one above or below
it, exists, compared without case, against every name the host lists with
`list-code-worktree-branch-names`: local branches, remote branches with the
remote's name removed, and tags. That read is names only, apart from the
200-entry display list the Where picker shows, and returns at most 20,000
names; a repository with more, a host that cannot read them, and a Project on a
server (whose refs this host cannot read) answer `truncated`, and the composer
then falls back to the id name, since nothing proves a worded name is free. The
composer shows the name in Worktree options before Send and sends exactly it. The
host holds creation to the same rule (the same names, case-insensitive, above and
below) before it makes the worktree, and when the previewed name was taken in the
meantime it refuses with a message and does not choose another name; the composer
reads the names again after a refused creation, so the name shown is the one
that would be tried next. The host keeps its exact local-branch check when the
listing is cut short or fails. A choice (typed or suggested) belongs to the
Project and base branch it was made for, and is forgotten when either changes.
A typed name that is refused is not shown as if it would be used: the field
returns to the name Send will create and says why.

A model is asked for words only when the person presses **Suggest name**, or sends
a new thread while **Branch name** is **Semantic prefix (model)**:
`suggest-code-worktree-branch` carries the draft and the model the composer has
selected, and nothing else about the Project or checkout. The client sends the
draft after redaction and after the reduction above, so no dropped clause is
sent, and at most 2,000 characters, so a long draft works. The host redacts and
reduces it again, checks the Project's provider rules, sign-in and spend ceilings
(the request is not a turn and is reserved against token ceilings as 4,000
tokens, or refused where a monetary ceiling cannot price it), runs one short
request, and reduces the reply with the same word rules. What a sent request used
is recorded under the checkout Project on the usage ledger before its reservation is
released (a `worktree-branch-suggestion` request on its own
`worktree-branch-suggestion-usage` aggregate, whose id is the Project's, since no
thread exists yet), so the Project's ceilings and the usage view count it. A sent
request that got no answer is recorded as unreported usage, as a stopped turn is;
one that was never sent gives its reservation back. The call stops when the composer goes away, when the
Project changes, or when the person types a name; a window has at most one
suggestion in flight on the host, and a second is declined as busy. A refused,
failed or outdated answer changes nothing and the local name stays. A device the host's own person paired
may ask for one; an unproved or agent-gated caller may not.

The prefix applies wherever a person starts a new checkout thread: the composer on
the host's start screen, a paired browser's thread start, the phone's thread
start, and a worker approved from a paired browser or the phone or started by a
coordinator on the host. Follow-up suggestion, checkpoint, automation,
delegation and other host-made threads keep their own names
(`octant/<short id>` and the like). The words of a prompt are used on the host's
start screen, once the taken names are known, and in a paired browser's thread
start, which leaves a name it could not check to the host; the other starts use the
prefix and an id. The `settings.worktrees` field is read by older clients as a
host answer, which ignores a field it does not know, so they keep working
without showing the choices.

The host reads a worktree's changes outside any sandbox, so it runs nothing a
repository configured: Git starts with `core.fsmonitor=false`,
`GIT_OPTIONAL_LOCKS=0`, no global or system config, and
`--ignore-submodules=dirty`, and a repository whose local or worktree config
gives a filter a clean, smudge or process command is not read at all (its worktree is
never found clean). Archive and timer cleanup also disable file monitors and
hooks during the final removal, including Git's own check in the linked
checkout. This applies with Strict off because permission to reclaim a folder
does not authorize programs chosen by that folder.

Settings › Worktrees › Worktrees on this computer lists the Git worktrees other
tools and agents made, found without an index: a bounded walk of the home
folder (400,000 entries, 20 seconds, depth 10) reads names only and follows
each linked worktree's `.git` file to its repository's common folder, and
each checkout Project's repository is added whatever the walk finds; each
repository is then asked once with `git worktree list`, so a worktree is
found wherever it lives. The walk skips package and toolchain caches,
`node_modules`, the Trash, and the platform's per-user application data
(`Library` on macOS, `AppData` on Windows, `.local` on Linux), does not enter
a repository's working tree once found, and asks a clone with no
`worktrees` folder nothing. Spotlight is not used: it does not index `.git`
files. A scan runs only when the person asks, one at a time, and its result
is kept in memory until the host restarts; worktrees Octant owns are left
out, that of an agent that works or has yet to start among them. Each row says whether its folder is gone, Git locked it, its commit is
pushed or merged, when Git last recorded using it, and a bounded size.
Removing one works everything out again from Git: it refuses the
repository's own checkout, a bare repository, a locked worktree, one Octant
owns, a folder now linked to another repository or whose link is broken,
uncommitted or untracked changes, and a repository that sets a filter
command. Commits only this worktree's branch reaches are listed and must be
confirmed as the same set (up to 200), a detached HEAD's are refused, and
Git's own records changing in the last 15 minutes ask once more, since
another program may be working there. Then `git worktree remove`, never
forced, removes it and the branch stays. A worktree whose folder is gone has
only its own `worktrees/<name>` record removed, not the repository's other
prunable entries, and is refused when it was on a detached HEAD whose commits
no branch, tag or remote-tracking ref keeps: that record's HEAD and reflog may
be all that keeps them from collection. Removing several at once asks once
first, as removing one does. Paths are compared as the host compares them:
on Windows without regard to letter case or slash direction, because Git for
Windows records a worktree as `c:/Users/…` beside the `C:\Users\…` the
person or another tool used, and an exact comparison would report a present
worktree as not found or list one Octant owns. Settings › Data & storage › Xcode builds, on a Mac, lists the build
folders in `~/Library/Developer/Xcode/DerivedData` whose `info.plist`
workspace is gone (orphaned) or that Xcode has not opened for 30 days
(unused); a workspace on an unmounted volume is neither. Removing one reads
it again and keeps a folder Xcode has opened since. Both lists and every
removal are the person's, at a local window or a paired device (maintainer
decision, 2026-11-12; a browser the host's own person paired does both as a
window does, and an unproved or restricted device is refused); nothing is journaled, because none of
these folders is Octant's.

## Background fetch and pull

The host keeps each active local checkout Project's remote-tracking branches
current, so Environment can say how far a thread's branch is behind without a
network read of its own (maintainer decision, 2026-12-07).

- **Background fetch.** For each remote the Project's threads deliver to
  (`origin` when none names one), the host runs
  `git fetch --quiet --no-tags --no-recurse-submodules --no-write-fetch-head -- <remote>`
  in the Project's own folder. It writes remote-tracking refs and objects only:
  no branch, index, file, tag, submodule or `FETCH_HEAD` changes, and nothing
  is pruned. Settings › Worktrees › **Fetch in the background** sets the
  interval in seconds for every Project (0 to 86,400; absent is 30; 0 turns
  it off). The host checks every five seconds, so a shorter interval acts as
  five; while both fetch slots are busy, or fetch is off, the check reads no
  Project at all. The most overdue repository is fetched first, so slow
  repositories that hold both slots cannot keep the others from ever being
  fetched. Fetch keeps running while no window or client is connected:
  routines and pull request watches read the same refs. A server Project's
  folder is not fetched.
- **Which Git.** Outside Strict the fetch runs on the host's own Git with the
  person's configuration, including the system configuration that holds the
  macOS keychain helper Apple's Git ships with, credential helpers and SSH
  agent, with every prompt off (`GIT_TERMINAL_PROMPT=0`,
  `GCM_INTERACTIVE=Never`). When the Project or any
  of its threads is under Strict, it runs on the confined Git every other
  mutation uses. Octant supplies no credential of its own either way. Host
  Git runs in a session of its own, with `SSH_ASKPASS_REQUIRE=never` and no
  inherited `GIT_ASKPASS` or `SSH_ASKPASS`, so nothing can prompt, and its
  whole process group stops at the time limit.
- **What the background fetch runs.** Nobody asked for the background fetch,
  so it runs no code the repository names beyond what reaching the remote
  needs: `-c core.hooksPath=/dev/null -c core.fsmonitor=false` and
  `--no-auto-maintenance` keep hooks (`reference-transaction` among them), the
  file monitor and automatic `gc` or maintenance from running, and
  `-c core.askPass=` keeps an askpass program the person's configuration names
  from opening a prompt. The automatic pull's fast-forward runs with the same
  `-c` settings, so no `post-merge` hook runs with nobody watching. Credential
  helpers, `core.sshCommand` and URL rewrites stay, because the fetch cannot
  reach the remote without them; a provider outside Strict that can write
  `.git/config` can therefore name a command the fetch runs, as it can for the
  person's own `git pull`. The person's own Pull runs Git as their own
  `git pull` would.
- **Bounds.** At most two fetches run at once across the host, and each stops
  after five minutes. A failed fetch backs off on the shared cache backoff
  (30 seconds, doubling to 15 minutes) instead of retrying hot. These, and the
  five-second check, are resource bounds on a background job the host starts
  by itself: they limit no action of the person, whose own Pull is not paced
  by them. Environment names
  why a repository's fetch is paused: `off`, `no-remote-branch`,
  `auth-failed`, `timeout` or `backoff`. Nothing about a background fetch is
  journaled.
- **Commits behind.** Environment counts
  `git rev-list --count HEAD..refs/remotes/<delivery remote>/<branch>` for the
  branch the checkout holds, against the ref the last fetch wrote. It is
  absent when that ref does not exist or a detached HEAD holds no branch,
  never invented as zero.
- **Pull.** `pull-git` (the operation scope, `gitOperationId`,
  `expectedStateToken`, `expectedHeadOid`) fetches the delivery remote's
  branch of the checkout's own name, then runs `git merge --ff-only`. It never
  merges or rebases: a branch that has diverged is refused as
  `not-fast-forward` and left as it was, and a branch the remote lacks as
  `no-remote-branch`. Pull fast-forwards to what the remote holds when it
  runs, not to the count Environment showed. The token and head bind it to
  the checkout as it was read when the person clicked: they are checked
  before the fetch and again after it, together with the branch, so a switch,
  a commit or a staged file that lands while the fetch is on the network
  stops the pull as `stale-state` and no other branch is fast-forwarded.
  Only the person, or a device paired as the person, sends it; an agent's
  route never carries it, which holds nothing back because the agent's own
  shell can still run `git pull` (hard line: authority is checked on the host
  before any side effect). Plan refuses it (hard line: Plan is read-only). It
  shows no card outside Strict; under Strict below Full access it needs the
  approval bound to it. It runs while a turn runs, as the person's own
  `git pull` would, and is refused only while another overwrite of the folder
  (a switch, a restore, an automatic pull) is in flight, because two writers
  of one folder's branch and files would leave it half of each (this protects
  the folder's data). Git gets five minutes for it: a Git process that never
  ends would hold the folder's overwrite slot forever, so the pull stops
  there, says Git did not finish in five minutes, and can be run again. Its
  result is `git-mutation-state` with mutation `pull`; its runtime work is
  kind `git` and reaches the network.
- **Auto-pull.** Settings › Worktrees › **Pull the default branch** (every
  Project, or per Project; absent is off) fast-forwards a Project's own folder
  after a background fetch when the folder is on the remote's default branch
  (`refs/remotes/<remote>/HEAD`), clean, with nothing to push and something
  to take, and only after a fetch of the remote that branch tracks. Worktrees
  and other branches are never pulled. It uses the branch the background
  fetch just wrote, takes the same per-checkout Git queue as the person's
  Pull and registers as an overwrite of the folder, so a switch, restore or
  Pull is refused while it runs and it never starts during one. It waits
  (`turn-running`) while any thread in that folder, Plan included, has a
  running turn, because a turn that read a file before the pull would write
  its stale copy back; the next fetch tries again. The person's own Pull does
  not wait for turns. A refused or failed auto-pull leaves the folder as it
  was and is logged on the host only.

## Forking a checkout

A checkout fork (`fork-code-thread`) is a managed-worktree creation the host
resolves itself: the client names the source thread and a finished turn, and
the host picks the files from its own record — the checkpoint the next writing
turn captured before it ran (a Plan turn in between writes nothing and is
skipped), or a fresh capture of the source checkout when the named turn is the
newest. It refuses a turn that has not finished and a point a writing turn
passed without a capture rather than guess. The worktree starts at that
checkpoint's commit on a new delivery branch, and the captured trees are laid
over it, so uncommitted work arrives too; a failure to lay them down removes
the worktree and creates nothing. The fork starts approval-gated with
current-session persistence and inherits no profile, pending outcome proposal,
running turn, or session grant. Every checkout thread creation checks a
`forkedFrom` origin on the server: it must name another thread of the same
Project, and the fork's text handoff (below, "Fork handoff (checkout threads)") must be
selectable from that thread through the named turn right now. A fork or
Restore from here whose handoff cannot be built is refused with the reason
before any worktree is prepared, because the text handoff is the one
conversation transfer every fork can fall back to.

## Checkout restore and hunk operations

An in-place restore writes back only a restore point the thread recorded on the
checkout it targets. A point is either the checkout as it stood before one of
the thread's turns, which `conversation-turn-started` records with its
`checkoutId`, or what one of its restores replaced, which the restore result
records with the `checkoutId` it ran on; the files part of a rewind records it
too. Worktrees of one repository share Git objects, so another checkout's point
would apply there and overwrite work it never saw. `restore-git-checkpoint`
refuses any other point as a `conflict` before it takes an undo point or
touches a file, and refuses as `unavailable` when it cannot read the thread's
points. The files part of a rewind takes the same check on the turn checkpoint
it would put back. When the point belongs to another checkout, the preview
reports the files `unavailable` with reason `unreadable` and detail
`other-checkout`, and a rewind that includes files is refused as `unavailable`
before any file or turn changes. A rewind of the conversation only is still
offered. The detail is a field of its own, not a new reason: a phone built
before it decodes only the reasons it knows, so a new reason would fail the
whole preview and leave the phone unable to rewind at all. A host answer drops
a field the phone does not know, so an older phone still decodes the preview,
shows its own sentence for `unreadable`, and rewinds the conversation only. A
point that recorded no checkout (journaled before turns or restores recorded
one) is trusted only on a thread whose every recorded turn names the target
checkout. A turn that recorded none counts as having run elsewhere, so a thread
holding one has moved (maintainer decision, 2026-11-26). The conversation page
offers Undo restore only for the thread's newest restore that ran, and only
when that restore belongs to the thread's current checkout by the same rule.
After a move to a replacement checkout, the page carries no `restoreUndo` until
a restore runs there. The renderer offers Restore files to this point only on a
message whose recorded checkout is the view's. The menu's row reads **Restore files to this
point…** over the line "The conversation stays as it is.", and asks once in a dialog,
**Cancel** or **Restore files**, before anything is sent. A declined approval leaves
the earlier Undo restore in place.

For [Rewind](thread-lifecycle.md#rewind-and-fork-instead-of-edit), the host
journals the preview and accepts its operation id and a choice of this thread
or the whole folder. The client supplies no paths. Only the explicit folder
choice can reset the checkout. The host checks the preview against the turn
range, checkout, checkpoint and fresh undo capture (HEAD, index and working
tree) inside the Git queue. Before capture and again before writing, the
host rechecks live Project access, thread authority, binding, checkout root
and the journaled turn range. A missing or stale preview refuses the write.
A client reading an older host without this selection offers conversation
only. Ordinary **Restore files to this point** remains a full restore, and asks
first in the [shared confirm](../../DESIGN.md#octantconfirmdialog): what goes
back, whose later edits it replaces, and that Undo restore follows.

The default requires a path-specific file-change event from the running
provider session, corroborated by the host's Git observation and a change
from this turn's starting checkpoint. A report alone, a diff, or an editor
save during an otherwise quiet turn never selects a file. The host bounds
these confirmations to 32 reports per turn. It keeps the comparison tree ids
at confirmation and settlement with the file list when no other writing
turn overlapped. They grant no restore authority. Both the index and working
version must still match from confirmation to settlement, and across the
gaps between turns and up to the preview. This protects an edit
between turns even when this thread edited that file again. Missing or
truncated evidence, an unreadable comparison, incoming changes or competing
writers leave uncertain paths out. The host bounds gap comparisons to 64
tree pairs and leaves unverified paths in **Other edits**. Git receives only
literal file names. A directory, submodule, symlink, ignored collision or
unmerged index cannot be silently overwritten. The host journals the exact
selection with the undo point. Undo restores only these paths, refuses newer
versions and preserves the staged and unstaged split.

A turn that reports a file change ends as **Failed** when the host's Git should
have answered for the checkout and did not. Where there is no Git here to ask,
in a plain folder or a server Project's checkout, the change is recorded as not
confirmed and the turn ends as the agent ended it.

An in-place restore (`restore-git-checkpoint`, sent by both Restore files to
this point and Undo restore) overwrites a checkout other threads may share, so
the host refuses it, as a `conflict` before Git is touched and before any undo
point is taken, while another thread has a live turn that may write there: a
turn in state `running` or `waiting` whose posture is not Plan. A turn parked
on an approval counts, because it writes as soon as it is answered. Compare
resolved paths across Projects, including selected working folders and extra
writable folders. A parent or child folder overlaps too. Distinct managed
worktrees do not overlap unless their writable folders intersect.
The refusal names the other thread by title (cut to 100
characters) only when it is in the requesting thread's Project; otherwise it
says a thread in another Project is writing. A writing turn counts from just
before the host captures its checkpoint, through the runtime's preparation
(credentials, session seeding, fork preparation), until the runtime has taken
it on, so a restore cannot land between the capture and the launch. A start
that is refused or fails while preparing stops counting at once and holds
nothing back after that. Stopping a turn that is still preparing releases its
root at once, even if a preparation step never returns, and the turn is
refused at its next admission check, at the latest just before the runtime
takes it on, so it never reaches its provider. The stop is journaled as the
start's result when Stop returns, so the transcript shows the turn stopped and a
retry of that operation, including a start recovered after a restart, answers
from the journal instead of launching it. A stopped start whose preparation
settles later clears and settles only its own runtime bookkeeping (pending
start, spend reservation), keyed by its operation, never that of a newer turn
on the same thread. The other order is serialized
by root too: a turn that starts while a restore that passed this check is still
overwriting the same root holds the root, so no further restore starts, and
waits for the overwrite to finish before it captures its checkpoint, so it
starts from the restored files. A second restore of a root that is being
overwritten is refused as a `conflict` as well. Git operations serialize by
physical checkout root across Project bindings. The live-turn gate also
covers non-Git writers and recovered starts that take no checkpoint.
Restore from here and Fork from here create a thread on its own worktree
and are not subject to the check. The files part of a rewind (below) is an
in-place restore and takes the same check and the same serialization. Discard
uses the same live-writer check and root serialization, checked after approval
and immediately before Git is called. A writing turn that starts during discard
waits before capturing its checkpoint; another restore or discard is refused
until the overwrite finishes, including when it fails. Discard also refuses
while its own thread has a starting or live turn, as a rewind does: that turn
could otherwise write the files being discarded. The existing reviewed-state
token and tracked-path checks still apply. Stage and unstage do not discard
files and keep their existing rules. Reversing selected unstaged hunks uses
this same destructive-operation gate, own-turn refusal and root writer hold.
It reverses only the selected patch; it never substitutes whole-file discard.
No command here reaches commit revert.

[Saving an Office file in checkout threads](workspace.md#editing-local-office-files)
and merging a local run back into the Project take the same overwrite hold
on the destination checkout. Refuse either operation if another overwrite
holds that root. Even a clean Git observation can miss a save that is about
to replace a file. The run's separate source worktree stays available.

Current Review can select exact text hunks from **Index → Working tree** for
stage or reversal, or **HEAD → Index** for unstage. A combined HEAD-to-working-tree
view is not an unstaged comparison. The host retains the canonical comparison,
its digest, hunk identities and an opaque digest of the original host root/binding
witness; commands carry only its operation reference and
selected identities, never renderer-supplied patches. Before applying, the host
revalidates the original live principal, Project binding, checkout and physical
root, current posture, reviewed state and exact canonical bytes. It checks again
after queued work and native preflight, with a final synchronous authority/root
proof after launch preparation. Git receives a bounded patch on stdin with no
three-way or whitespace fallback. The host recounts each selected hunk's
header for omitted earlier hunks that change the line count, so a preflight that
still relocates a hunk is genuine drift and is refused.
A replaced physical root cannot adopt an old comparison even when its Git bytes
match. A missing original witness requires a fresh comparison; the stable host
witness remains usable after restart while the same root and authority remain.
The managed writer hold excludes competing Octant writes during reversal.
Unmanaged external processes can still race after the last native preflight and
state check; this is not a filesystem-wide atomic compare-and-swap.

Binary, rename, conflict, nonregular-file/mode and ambiguous-path comparisons
explain why selection is unavailable. Truncated or non-UTF-8 bytes cannot become
an editable patch. Captured, historical and branch review views remain read-only.
The person confirms reversal and ordinary approval policy still applies. After a
write, Review rereads current state. If authority retires after a launched write,
the private operation stream retains only its minimal mutation outcome, never
fresh comparison or error bytes; the retired caller is told the checkout may
have changed and must Refresh. An authorized replay reads that outcome instead
of applying the same operation again; an uncertain native result stays failed
rather than being presented as proof that nothing changed.

## Previewing branches

The [Board preview](agent-runs.md#integrate-selected-branches) is a local
Git read for a host window or the host person's Full device. Ordinary Board
read access cannot inspect worktrees. Start from the caller's listed, idle
checkout threads and resolve their current checkouts through the host's root
authority. Require one active Project binding and one Git common directory.
An alternate working folder, linked repository set, remote root or plain
folder cannot stand in for a source. Even with Strict off, a root whose
identity cannot be rechecked, a missing common Git directory or an
incomplete status cannot establish which work a preview covers.

[Board conflict warnings](workspace.md#boards-and-integrations) use this
same authority through a separate read. A pass takes up to six distinct
visible idle branches in one Project, with one repository and binding.
Use the matching local base named by their Git bindings. Compare
each clean source with its merge base by path only, skipping incomplete
lists and those over 512 paths or 64 KiB. Check up to three overlapping
pairs in sequence, with one automatic pass at a time on the host and a
15-second deadline. Changes to the same file alone prove nothing.

For each pair, require each commit to combine cleanly with the same pinned
base on its own before attributing a combined conflict to the pair. Use
the preview's quarantined first step and test the second source against
both the original base and that step. Show up to five safe relative paths
Git reports as conflicted that both sources changed. Verify the common
directory, distinct physical worktrees, base, heads, status and caller's
idle listing again before returning any warning. Recheck each thread's
eligibility, version, checkout, binding and proposed base even if its ID
is still listed. No pass changes refs, worktrees or journal state.

Resolve exact local branch refs independently of each worktree's HEAD.
Include staged, unstaged and untracked changes. Refuse a dirty source,
detached head or mismatched ref. Refuse index flags that hide edits and
gitlinks whose nested repositories could invoke unchecked commands. Disable
network access, lazy fetching and recursive status. Decline configured
filter commands and merge drivers. Calculate the combined tree in order
with Git's read confinement, using a temporary object directory for trees
and synthetic parents. This preserves ancestry across steps without
writing to the repository. Mark a commit already reachable from the base
or earlier steps as included. Show selected ancestors in either order,
excluding commits already in the base. Count each ancestor commit once.
Branches pointing to the same commit must agree on its ancestors. A later
ancestor is already included by its earlier descendant. Require one result
per pinned commit in order, with consistent dependencies and a full tree ID
for each clean merge. Recheck eligibility and pins before reporting success
or the first conflicting step. Discard interrupted or incomplete Git output
even if it contains a result tree.

Two paths to the same physical worktree cannot count as distinct sources.
Each managed source needs its own ownership receipt. Reject a repeated
receipt before resolving roots, even if the checkout IDs differ. The
Project's own checkout and user-created linked worktrees need no receipt.
The review digest covers the local Git common directory, resolved worktree
paths, devices and inodes, checkout kinds, managed ownership receipts and
ordered simulation results. Compare the values of each step in a fixed
field order. Only the digest crosses the boundary for host identities and
temporary tree IDs. An unavailable Git answer never counts as a clean result.

The [recovery simulation](agent-runs.md#integrate-selected-branches) also
checks the destination against an independent host record for the exact
reviewed order. This in-memory record stays outside the Board query and
response. The rehearsal creates no destination worktree or ownership receipt.

## Host reads of a bound root

- **Host reads of a bound root.** Every read, listing, and search the host
  process makes in a checkout or folder thread's folder (file reads, search,
  repository-test discovery, ACP client reads, file mentions, the Files panel,
  Side Chat reads, Canvas design images) and every folder thread write runs one confinement
  sequence: `lstat` the candidate, check a link's target, `realpath`, check the
  canonical path against the canonical root, then open that canonical path and
  require the handle's device and inode to be the ones resolution saw. Each
  step resolves the path afresh and `O_NOFOLLOW` guards only the final
  component, so an agent that flips an ancestor between a directory and a link
  to a host folder can make `stat` and the open both reach the host object; a
  rename loop on Linux read host bytes in roughly one attempt in fifty to one
  in a hundred on every such surface. The open must therefore itself land on
  the canonical path. On Linux the kernel's path for the handle
  (`/proc/self/fd/N`) must equal it. On macOS the open carries `O_NOFOLLOW_ANY`
  (macOS 11+, so every supported Apple Silicon host), and the kernel refuses a
  link in any component; a canonical path holds none. Any other platform
  refuses the open. The identity `stat` itself is read from such an open,
  because listings report its kind and size without opening the file: a path
  `stat` after the swap put a host file's size in the Files panel. An entry
  the host process cannot open is therefore not listed. Canvas refresh opens its source through the same open, so
  a link anywhere in that path refuses it too. Artifact mirror re-import reads
  its bundle the same way: the bundle must resolve inside the destination root
  it was written under, and the open must land on that path, because a plain
  read followed a mirrored folder swapped for a link to a host folder. Mirror
  writes and removals, including a thread or Project purge's removal of each
  Canvas's mirrored files, are held inside the destination root the same way.
  Creating the folders by path and then checking where they resolved compared
  a folder with itself, so a mirrored folder swapped for such a link received
  the bundle and its sidecars, and removing a renamed artifact's stale file or
  purging a thread's mirrored files deleted the host files of those names. A
  purge removes each path a mirror receipt names from under that receipt's
  destination root (the folder destination's stored root, used only while it
  still resolves to exactly that path, since such a folder can sit inside a
  checkout where the root itself can be swapped for a link; or the Project's
  checkout for a repository destination, whose receipt paths already begin
  with the destination folder); a re-import's recorded bundle path is removed
  only from under one of those roots. A refused or
  failed removal leaves that file and the purge goes on, so a planted link
  cannot make a thread impossible to purge. A mirror write takes a folder thread's
  confined write: a file being replaced is opened where the open must land on
  its canonical path, and a new file and any missing folders are created
  relative to folders held open from the root down, one no-follow name at a
  time. A removal unlinks the name relative to a folder proved to sit at its
  canonical path: on Linux under `/proc/self/fd/N` of a proved open; on macOS,
  which offers Node no descriptor-relative unlink, from a child process whose
  working directory `/bin/pwd -P` reports at that path. On macOS a folder
  create that loses a race against such a swap can leave one empty folder in
  the host folder; no file is written or removed there. A global-folder
  destination's root is held to its stored path as the export folder's is. The
  chosen folder is stored by its real path (a folder named through a link, or
  one not created yet, by where it resolves), and a materialization whose root
  no longer resolves to exactly that path is refused as an unavailable
  destination before anything is written or removed. A folder stored earlier
  by a path that is not its real path, and the host default
  `<default folder>/Artifacts` under a default folder stored as typed through
  a link before the default folder was stored by its real path, refuse the
  same way until a folder is chosen again. The refusal is journaled in the
  mirror receipt, which records the refusal reason, and the mirror settings
  read reports it for the Project (see the artifact mirror under
  [Persistence](../architecture.md#persistence)), because a receipt nothing on screen read left
  a mirror that stopped writing with nothing shown. The default folder is
  stored by its real path when it is chosen, and until one is chosen it sits
  under the home folder's real path, so the host default holds to the same
  rule. The inside-home check for a mirror, export, or synced replica folder
  and for the default folder compares real paths on both sides: folders are
  stored by their real path, so where the home folder is itself a link
  (some Linux hosts) a home compared as written refused every newly chosen
  folder, and a link inside home that leads out of it is outside home.
  Resolving the root afresh
  for each use let a folder inside a checkout, swapped itself for a link to a
  host folder, receive every write the confinement above then held inside the
  link's target. A missing root is created on demand only beneath a folder
  still at its own real path; a swap between that check and the create can
  leave one empty folder in the host folder, never a file. Removals and
  re-import stay anchored on the stored path through the confined operations
  above. A
  checkout's `.git` marker is read through the same open; see the confined Git
  rule for the linked-worktree pointers it leads to. The managed-worktree
  identity check, the folder browser's repository test, and managed-clone
  verification never read a marker themselves: Git reads it, and each acts only
  on an answer it checks again (the gitdir's backlink and an unchanged marker
  inode, a reported top level equal to the browsed folder, a common directory
  inside a staging folder Octant created), so a swapped marker yields a refusal
  rather than host bytes or a grant. A Linux listing enumerates the held directory through
  `/proc/self/fd/N`; a macOS listing resolves the path once more, so every name
  it yields is re-resolved and a name present in both the root and the
  swapped-in folder is the remaining residual there. General reads allow hard
  links. [Local Office edits](workspace.md#editing-local-office-files) and
  [folder thread Office revisions](workspace.md#legacy-work-office-revisions) require
  a single-link source and use guarded publication in the proved directory.
  On Linux a top-level exclusive create that loses the race can leave
  one empty file at the swapped-in location; it never receives bytes.
  Folder thread renames and deletes, and the native harness's `write` and `edit`, act
  the same way. Each runs after its containment check and authority decision,
  on the canonical path the check returned, and a path `rename`, `unlink`, or
  `writeFile` resolved the ancestors again: an ancestor swapped for a link to a
  host folder in that window moved, removed, or wrote the host file of that
  name from the unsandboxed server. A folder thread rename stays within its directory.
  Office renames use an exclusive link and guarded removal. Other folder thread renames act relative to the directory proved at its canonical path (on
  Linux under `/proc/self/fd/N`; on macOS by `mv -h` from a child whose working
  directory `/bin/pwd -P` reports at that path, refusing first when the new
  name is an existing folder, which `mv` would move the entry into), and a
  delete removes the name
  as a mirror removal does. A harness write or edit takes a folder thread's confined
  write: an existing file is opened where the open must land on its canonical
  path, and a new file and any missing folders are created under the existing
  contained folder held open, one no-follow name at a time, with the mode a
  plain write gave a new file. A write that cannot be proved is refused and
  writes nothing; another platform refuses all of them.

## Project actions, hooks, and worktree setup

- **Project actions.** A folder or checkout Project keeps up to twelve named
  actions on its record: a unique name, a one-line command and a relative
  directory. The person saves the list from the Project overview through the
  existing versioned Project events; a Full host-person paired browser or mobile
  companion launches saved actions through the same host-resolved preview and
  `/api/code/project-terminals` commands (maintainer decisions, 2026-11-12 and
  2026-12-11; restricted, read-only, and unproved sessions are refused).
  Suggestions from package scripts and Makefile targets remain read-only until
  confirmed. Running first previews the host-resolved folder and branch.

  A repository may also check in `.octant/project.json`: `{ "version": 1,
  "actions": [...], "hooks": [...], "setupAction": "<action name>" }`, at most
  64 KiB, read from the Project folder (never through a symlink) and decoded
  strictly with the bounds of saved actions and hooks. An unknown field, a
  version this host does not read, an oversized or malformed file offers
  nothing and the overview says why. Its contents appear as suggestions marked
  "From the repository", each command shown in full. Nothing is saved or run
  until the person adds it and saves; a pushed commit can change the file, so
  an edit leaves saved actions as they are and the overview says the
  repository's suggestions changed, offering the new commands for the same
  review; a suggested command under a saved name replaces that row on request instead of adding a duplicate, and a hook already saved is not offered again. No setting applies the file automatically. Hooks are offered only in
  a local Project window, never to a paired device, and are added turned off
  with a prompt hook's text shown in full. A folder Project is not offered a
  before-commit hook, which only a checkout Project can save. `setupAction` only labels one
  suggested action: the review-and-enable step under Worktree setup still
  happens on the local host.
  A task with a recorded working-folder choice defaults to that approved folder
  and relative subdirectory; a legacy checkout thread defaults to its active checkout.
  The Project folder and approved extra folders remain explicit choices. A selected extra folder
  is shared, not a child worktree. A Project-level run uses the Project folder.
  Changed checkout identities, revisions, bindings, task authority or saved
  commands refuse stale launch. Plan never starts an action. A task-bound run
  stops when its task, checkout or execution authority is revoked.

  `start-action` launches a fresh command process under the existing terminal
  confinement and sanitized environment, not input into a running shell.
  Server Projects instead resolve actions and task identity on their server
  and use dedicated, explicitly reviewed SSH runs with no OS confinement;
  see [Server Projects](server-projects.md#threads). Their remote completion
  remains uncertain after connection loss or Stop. The
  request names a saved action and checkout identities, never executable text.
  Its terminal start is journaled before launch; a repeated request identity,
  including after host restart, never starts another process. The legacy
  `run-action` command refuses rather than writing into an existing shell.
  Output, completion, exit status and cancellation use the terminal lifecycle.
  The action dialog stays beside the task without entering Zen; **Open terminal**
  is the explicit handoff to that view. Closing the dialog leaves the run alone;
  the window retains its run identity in session storage and reattaches on
  reopening, with host authority checked again. A lost response is unknown,
  never automatically retried. Preparing a new run is an explicit decision;
  an interrupted run is never restarted by reopening or restarting the host.

- **Project hooks.** The person configures up to ten named hooks in a local
  folder or checkout Project window. The host journals the setting on the Project.
  Paired devices can read a thread's results through its usual read authority.
  A routine, an agent grant, or a window outside the Project cannot change the
  setting. Text threads, server Projects and Plan have no hook execution.

  An enabled after-turn hook uses the settled turn's folder file observation or
  checkout comparison. No recorded file changes means no trigger. The
  observation describes changes during the turn and can include another
  writer. Stopping a turn stops its automatic continuation. A manual hook
  runs from the open thread at the person's local window. A before-commit
  hook runs inside the serialized Git commit operation, after the staged
  selection is verified and before Git changes the index or commit. A failed,
  refused or timed-out blocking check refuses the commit. A reporting check
  records its result and the commit can proceed if the staged state still
  matches. Commits issued by a provider or person in a shell do not pass
  through the Octant commit operation.

  Each command starts in the folder Project's bound folder or the checkout thread's
  checkout. It uses an offline harness shell with a read-only
  workspace and a private writable temporary home. The runner never receives
  a request's tool grants, cloud or SSH credentials, or network access. This
  boundary protects host authority, secrets and the staged state the person
  reviewed, including at Full access. An unavailable OS confinement backend
  refuses the command. The journal keeps the redacted first 8 KiB of each
  result along with its hook, trigger, turn or operation and outcome.

  An after-turn prompt, or a failure configured to ask the agent to fix it,
  can start a follow-up at the same thread's current level through ordinary
  admission. Command output is framed as outside content and its taint is
  recorded before delivery. A chain runs at most two host-started follow-ups
  per person turn. The limit preserves the person's authority over unattended
  work and each turn still obeys spend ceilings, Plan and host-started tool
  restrictions. A refusal or a reached limit is visible with the result.
  Provider-native hooks remain subject to the runtime's own settings.

- **Dependency clone.** [Settings › Worktrees](settings.md#permissions) turns
  **Clone dependencies into new worktrees** on by default. After Git confirms
  each new managed checkout and the journal binds it to its thread, the host
  clones installed dependencies from the Project's repository. This keeps
  unbound checkouts free of clone artifacts so recovery can still protect all
  ignored files. The same order applies when adopting an interrupted creation
  and to every worktree-set member, each using its own repository. A delegated
  child has no thread binding. It clones from the Project folder before its
  receipt becomes ready, even when the parent works elsewhere.
  Personal moves, restores and existing checkouts skip it.
  Cloning runs with or without a setup recipe. First turns and setup retries
  from any window wait for every member's clone to finish. A reviewed recipe
  then runs and can reconcile dependencies with the new lockfile.

  Only a Mac with both paths on the same APFS volume can clone. The host
  checks the filesystem type and device for each source and target parent.
  It uses copy-on-write with no full-copy fallback. Git's ignored directory
  entries select `node_modules`, `Pods`, `.turbo` and only the `cache` inside
  `.next` at any depth. The host does not descend into other ignored folders,
  clone Python environments or build output, or run repository programs.
  [Secret guard](secret-guard.md#secret-guard) checks each folder as a search
  root, so a protected entry excludes the folder. An admitted folder is
  cloned intact, including its internal links.

  **Also clone .env files** is independent, off by default and per Project
  only. A local window can select a Project even while it follows every-Project
  settings. The host refuses changes from paired devices, unproved
  devices and agent grants, including at Full access and with Strict off.
  This protects the hard line that a phone or web client never exceeds what
  the person allowed on the host. Saving other worktree choices preserves
  this list. Only Git-ignored `.env` and `.env.*` files in existing worktree
  folders qualify. Each must pass Secret guard individually. Keys (including
  `.env.keys`), certificates and credentials are excluded. The agent can
  read the cloned files in its checkout, as it can in the Project folder.
  Octant never injects their values into the provider's environment.

  The host skips linked sources and redirected parents and never overwrites
  existing entries. It stages each clone beside its destination and renames
  it only after success. Each worktree gets at most 256 folders, 64 environment
  files and 120 seconds. A timeout stops the clone and removes the partial
  entry. A skip or failure leaves creation and setup free to continue.

  **Check out files** stays Running during creation. **Clone dependencies**
  then shows its own time, deducted from checkout, before **Run project
  setup** and **Start agent**. The stage reports the first three folder
  names, any remaining count and the number of environment files, or the
  reason for a skip or failure. Only the latest 64 receipts have results
  in host memory. Inspection returns them even without a recipe. The
  journal holds no clone outcome, so after restart the stage shows
  **Skipped** without detail.

- **Worktree setup.** A checkout Project may designate one saved action as its
  optional worktree preparation recipe (intentionally local-host only;
  maintainer decision, 2026-12-11). The person reviews the command and
  relative folder before enabling automatic use. Each new managed worktree
  records the reviewed recipe separately from its Git readiness. The first
  agent task waits for preparation; child runs use their admitted task access.
  A multi-repository worktree set is prepared once, in the primary
  repository's linked worktree where its turns are bound, and only while every
  member is ready; the other members are not prepared.
  Plan and tasks without shell/write authority cannot execute setup. A child’s admitted network ceiling remains enforced. Enabling a recipe does not grant wider access.
  The shared confined process runner owns the recipe's shell, bounded output,
  ten minute timeout, cancellation and descendant cleanup; an existing task startup ceiling may end automatic child preparation earlier. Its environment is
  allowlisted. The recipe runner copies no secret files, arbitrary credentials
  or parent environment. The independent Project opt-in above can already
  have placed permitted `.env` files in the checkout. The recipe folder resolves
  inside the new checkout. A changed recipe
  or revoked task authority refuses launch and cancels an active preparation.

  Pending, running, succeeded, failed, cancelled, interrupted, skipped and
  uncertain cleanup are separate recorded states. Running is journaled before
  spawn. Retry carries a durable decision identity; replay never starts it again, even after another attempt or host restart. Failure needs an explicit Retry or Skip in **Worktrees → Setup**, beside
  the task; child checkouts are selectable there. A skipped preparation stays
  visible. Restart first reconciles owned processes, then exposes interrupted
  setup without replaying it. Unconfirmed descendant cleanup blocks Retry and
  Skip. Failed startup reconciliation leaves the host usable and refuses setup
  launches and Skip until cleanup is confirmed and the host restarts.
  Output is a bounded host-lifetime tail, not journal content, and is
  unavailable after restart. The recipe’s ordinary action button opens this same lifecycle for a managed checkout, avoiding an independent second preparation. A new recipe does not retroactively alter an
  existing worktree's recorded recipe.

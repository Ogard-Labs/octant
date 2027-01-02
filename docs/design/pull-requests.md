# Pull requests and forge actions

[Architecture](../architecture.md#one-thread-and-its-bindings) states the system boundary.

## Git and pull requests

An `observe-git` read may narrow the diff text to one literal path or both
names of a rename with `diffPaths`, while status, changed paths, the state
token, line totals and all other facts still cover the whole checkout.

### Sharing a pull request between personal computers

Each direction of a direct link can name one connected checkout Project, its
forge, repository and signed-in account. Both computers start at Off.
The person enables **Offer** on the computer with the repository and **Use**
on the other. Apply the narrower choice. Read returns the title, number,
state and revision. **Read and act** additionally permits an explicit
review comment when the receiving host granted Full access to that Project.
The action names the account and computer. Merge, approval and other
protected operations keep their existing review flows.

Only the requesting host's local owner window initiates the signed request.
The acting computer checks the direct link, Project, repository, account
and exact revision. Submit the comment for the reviewed commit. A change or
lost reply during submission leaves the outcome unconfirmed. Read again
before deciding whether to retry. No automatic retry, forwarded device
session, credentials, local paths or raw forge response crosses the link.

### Newly skipped tests

Review and merge confirmation name possible new test skips in the available diff
for the reviewed revision, as one warning in the panel or the confirmation, with
how many there are. Show the file and line alongside each name; the whole list
can be read there. The phone names the first three and says how many more there
are.
Look for added, literal JavaScript and TypeScript test or suite declarations
with `.skip` or an `x` prefix. Discount matching removals in the same file,
including moves across hunks. Ignore stale evidence. Apply the review's
display masking before showing names and paths.

This is a hint for the reviewer. Dynamic names, other test frameworks,
omitted changes and other forms of weakened coverage can go unnoticed.
Silence gives no assurance about coverage. A notice never changes readiness,
the confirmed revision or the authority needed to merge.

### Pull request descriptions

For GitHub, **Suggest title and description** uses the first single-file
template in the committed base tree. Octant checks
`.github/pull_request_template.md`, `pull_request_template.md` at the root,
then `docs/pull_request_template.md`, ignoring case. It ignores directories of
templates, links, the index and working files. An invalid first file (over
16 KiB, invalid UTF-8, NUL or a mismatched blob) means no template.

Octant tries the local tracking refs for remotes whose fetch URL names the
base repository, delivery remote first among matches. With no match it tries
the delivery remote. The local base branch is last. The first ref that exists
decides, even if it has no template. Octant never fetches. If the template is
unavailable it still drafts from the branch diff when possible.

The model receives the template as outside data. It keeps headings and
checklists in order, drops HTML comments and writes “Not applicable” where
the diff supplies no answer. Drafts include a `Fixes` line for each linked
issue they do not already name. Create sends the person's edited text. Neither
Create nor a push requests a draft. Commit messages read no template.

The agent reads the same template through `octant_pull_request` with
`operation: "template"`, including in Plan. After pushing to a pull request
its thread opened, it updates an outdated description in the same turn with
`update`, keeping the template structure. This uses no separate draft call.
Create and unnumbered body updates include missing linked issue lines before
Strict approval, even with reviewer changes. A numbered update sends the body
as written.

When a GitHub pull request is created from the thread's primary checkout,
the existing `thread.checkout.operation-event-recorded@1` result records `openedBy` as
`person` for the person's Create or `agent` for a tool call. The summary keeps
the first recorded opener alongside the latest result. Older events replay
with the opener unknown. Only a matching repository, number and delivery
branch with a person's creation record gives the linked thread an
`openedByPerson` checkout in the review view. Older snapshots omit it.

### Local actions

**Git and pull requests.** Pull requests a thread delivers also feed the host's
settle pass from the refresh cache, never from GitHub: a merged one settles the
thread, and a closed-unmerged one does when the closed rule is on
([Workspace](workspace.md#thread-visibility-and-completion)); the cache keeps a
thread's closed rows as it keeps its merged ones. A checkout thread may push its own branch and open,
update, and stack pull requests from it, and merge them unless the person turned
the Project's Agents may merge switch off (maintainer decisions, 2026-10-31 and
2026-12-07). The line sits at force-pushes the person did not ask for and at
other people's branches, because those are where an agent could destroy someone
else's work. Every forge
change goes through one journaled Octant pull-request tool, and these rules
hold for every action in it:

- **Where.** Only the repository the thread's Project binds, and only a base
  inside that repository.
- **Whose branch.** A thread owns the branch its checkout works on, the head
  of its Git binding. It never acts on another thread's branch,
  except that a `create` may push and open from the `head` it names while a
  worktree of the same repository holds that branch, fast-forward only
  (Force-push, below). It acts on the default or a protected
  branch only through that `create`, a merge under the rule below
  or a force-push the person asked for (the forge's own protection still
  applies); a stacked pull
  request may only target
  the branch of the thread or linked thread it stacks on.
- **Refusals.** Plan access allows `read`, `list`, `list-linked`, `template`, `unwatch`
  and `guide`, and revoked
  forge access refuses every action that reaches the forge. `guide` only reads
  a review guide the host already holds, so Plan allows it. `unwatch` stops the thread's own watch,
  which only takes reach away, so Plan allows it and it never asks (see
  Watching its own pull request below). The tool's `help` operation is not an
  action: it returns the tool's own usage text in any posture, asks nothing,
  and reaches no forge.
- **Force-push.** Replacing the thread's own branch on the remote is a
  force-push, also after a rebase, with a lease, and when nobody else pushed
  (maintainer decision, 2027-01-01). It uses force-with-lease (`push-git` with
  `force`), which names the remote head it replaces, so a branch someone else
  moved is refused by Git. The host accepts a force only on the thread's own
  delivery branch. Every force-push, with or without a lease, happens only with
  the person's approval for that one act, which a standing Full access grant
  does not stand in for; the person's own click in a window is that approval.
  The one standing choice that stands in for it is the Project setting below.
  It covers the branch, the commit it replaces, the new head and the remote's
  address, so other work in the repository while the card waits does not take it
  back, and a new commit on the branch does. The thread's journal keeps the card
  and who answered it. A rebase GitHub or GitLab makes at an agent's request is a
  force-push too, because the forge rewrites the branch (maintainer decision,
  2027-01-01). No Octant tool asks a forge for one on its own: the agent rebases
  in its checkout and sends `force-push`. A rebase that is part of a merge the
  person already allowed follows that merge's rule and is no force-push of its
  own. `octant_pull_request` never force-pushes the repository's
  default branch. Where neither Git nor the forge names it, a thread's branch
  that is also its base, as on the Project's own checkout, counts as it. A provider runtime's own shell is
  the exception: it follows that runtime's permission mode, and Octant records
  the push and says so ([below](#local-actions)). Not built, and asking each
  time until then: taking the person's own words in the thread as the request.
  The checkout Project setting **Agents may replace their own branch**
  (`agentOwnBranchReplace` on the Project,
  `change-code-project-agent-own-branch-replace`, journaled as
  `project.code-agent-own-branch-replace-changed@1`) lets an agent's
  `force-push` run with no card (maintainer decision, 2027-01-01). It is off by
  default, is set where the default-branch setting below is, and shows in the
  menu of a GitHub Project only, since Octant cannot read which branch is the
  default on GitLab. With it on, the push shows no card where an ordinary push
  shows none: at Full access, and below it outside Strict. The host reads the
  setting again at the push. It covers Octant's own tool, with a lease, and
  nothing else. It covers only a thread in a worktree Octant made for it, and
  only a branch the thread itself put on the remote: Git said that a push from
  the thread, by its agent's tool or the person's own click, made the branch
  there, and the push's record keeps that (`createdBranch`). A branch of the same
  name that was there first is someone else's work, whether someone pushed it
  since the last fetch or the thread started from its pull request. A branch of a
  second repository the thread works in does not count either. Known limit: a
  branch someone makes again under the same name, after the thread's own was
  deleted there, still counts as the thread's, and only the lease guards it. What Octant
  cannot show this for asks as before, such as a branch first pushed from a shell
  or one whose first push ended unconfirmed. It never covers another branch, the repository's
  default branch or one the host cannot tell from it, a branch that is the
  thread's base too, a branch another active thread of the Project works on, or
  Plan; what it does not cover asks as before. A force-push from a shell Octant reads first, and a
  rebase the forge makes, stay refused and point to the tool, because such a
  command does not prove which branch it replaces. The record of the thread's
  push keeps the commit it set out to replace and that the Project allowed it.
  A push or pull-request step that an agent's tool sends ends on the thread's
  record with the answer the tool got, as the person's own does. One refused for
  a reason Octant can name, or stopped because the pull request could not be
  read first, has failed. One that ended without a reason Octant can name may
  have landed, and is held for a look at the remote, or for the person's word. A
  comment that neither could ever settle, because its record does not say where
  it was posted or what stood there before, ends without holding the thread, and
  whoever sent it is told it may be there.
  A push to the default branch follows a
  Project setting (maintainer request, 2026-11-12). Built: the checkout Project
  setting **Agents may push to the default branch** (`agentDefaultBranchPush`
  on the Project, `change-code-project-agent-default-branch-push`, journaled
  as `project.code-agent-default-branch-push-changed@1`), off by default and
  set from a local window or a device the host's own person paired, journaled
  with that device as the actor (maintainer decision, 2026-11-12; built). Its
  switch shows in the Project's pull-request menu once an agent push path to
  the default branch exists (maintainer decision, 2026-11-12); `create` from a
  named head is one, so it is shown. With
  it off, a push to the default branch needs the same one-act approval. With
  it on, the host, which reads the switch again at each push, lets an ordinary
  `push-git` to the default branch follow the thread's usual push rule: it
  asks below Full access and does not ask at Full access. The switch never
  covers a force of either kind onto the default branch. `push-git` is where
  Octant decides a push before it runs: a paired device's push arrives there
  gated as an agent's. The one agent tool that sends it is
  `octant_pull_request`: `create` pushes the thread's own branch, fast-forward
  only, before it opens the pull request, and `force-push` replaces that branch
  on the remote after the person allows it on a card, at every level, or on the
  Project's own-branch setting (see the authority table). When that branch is the
  base it pushes nothing: a pull request merges one branch into a different
  base, so there is no head to push, and this is what a pull request is rather
  than a refusal. A `create` that names `head` pushes and opens from that local
  branch instead, only when the host finds it checked out in a worktree of the
  same repository. The head is never the base, for the same reason. The push
  names that branch on both sides, is never forced, and holds while that
  worktree's head is the commit the agent read. A named head that is the
  repository's default branch follows the default-branch rule above: with the switch off the person
  answers a card for this one act at every level, and with it on the push asks
  below Full access and not at Full access. The push remote's `HEAD` naming the branch settles that it is the
  default; otherwise GitHub's answer decides, since that `HEAD` is what the
  remote said at clone time and stays behind a rename. When GitHub cannot
  tell, the push asks as a push to the default branch does. Only that
  push of a `create` lets an agent reach a branch the thread does not own; any
  other agent push of such a branch is still refused, because the host has no
  rule that tells another thread's branch, or a shared one, from a branch the
  agent may update. The person's own push also reaches the branch the thread's
  checkout stands on, which is another one after a switch or a new branch
  (maintainer request, 2026-12-26): from a window or a device they paired at
  Full, to the same name on the remote, and never forced. Git refuses it unless
  the checkout is on that branch at the commit the person saw. Not built, and failing closed: a named head that no worktree holds
  (the host reads a branch's commit from the worktree that holds it), and a
  named head on a server thread, whose repository is on its server. Under
  Strict, the card names the branch and its worktree. Any other agent push goes
  through the shell and
  follows the shell rules below, which the switch does not change. Both are
  journaled with the thread's other Git work.
- **Labels, close, and reopen.** `update-pull-request` also adds and removes
  labels the repository already has (a label it lacks is refused, never
  created) and closes or reopens the thread's own pull request. `state` stands
  alone, and reopening a merged pull request is refused. The branch is never
  deleted.
- **Comments and review replies.** `comment-pull-request` posts a comment, or a
  reply in one review thread, under the person's name. At Full access it
  does not ask. Below Full access the Project switch "Agents may comment on
  pull requests" stands in for the per-post ask on a thread that has read no
  outside content; a thread that has read outside content still asks before
  posting, switch on or off (maintainer decision, 2026-11-12; outside Strict
  the mark stops adding this ask under
  [Octant adds no restrictions of its own unless Strict is on](approvals.md#approval-policies),
  built); with the switch off the agent
  drafts the post by asking, and the approval shows the whole text
  (maintainer request, 2026-11-12). The level is the one the turn runs at, and
  a host that cannot tell whether the thread is marked asks. Built: the switch is `agentPullRequestComments`
  on the Project (`change-code-project-agent-pull-request-comments`, journaled
  as `project.code-agent-pull-request-comments-changed@1`), on when never set (maintainer decision, 2026-12-07) and
  set from a local window or a device the host's own person paired, journaled
  with that device as the actor (maintainer decision, 2026-11-12; built). With
  it in force the tool sends the post as `authorization: standing` naming
  `project`; the host does not take that word, it reads the switch again at
  the post, with the thread's outside-content mark, and refuses with
  `unauthorized` when the switch is off or the thread is marked, and it accepts a
  `full-access` claim only from a thread that is at Full access. Plan refuses
  every post.
- **Continuing work after a merge.** On the person's request, a checkout thread's
  tool accepts `watch` with `until: "merged"`, a continuation in `prompt`, and
  optionally a PR number and target `base`. The PR can belong to another
  thread in the connected Project repository. The host-owned
  [one-shot follow-up](routines.md#wake-ups-a-threads-agent-schedules)
  starts the requesting thread once on the confirmed merge. A folder thread's
  tool offers the same condition through `octant_routines` with `watch-merge`
  and an explicit repository and PR number. Reading a PR alone remains
  passive. Neither a watch nor its continuation grants authority to merge.
- **Watching its own pull request.** The tool's `watch` lets the host wake the
  thread when its pull request changes, instead of the agent polling; it is
  not a forge change, and `unwatch` ends it. The host resolves the thread's own
  open linked pull request (a supplied number must match a link), and `watch` needs no
  approval at any level (maintainer request, 2026-11-12). Plan refuses `watch` (not `unwatch`,
  which only takes reach away), and so does a turn the host
  started on its own (`automation-recursion`), such as a wake:
  a wake must not renew its own watch. The rules are under
  [Merge when ready and Auto-fix](#git-and-pull-requests) below.
- **Record.** Each action journals the actor, the repository, the number, and
  the head SHA, as Octant's own record beside the forge's history.
- **Forge host.** A Project's pull requests live on the GitHub host of its
  connected repository: `github.com`, a `*.ghe.com` host, any host with a DNS
  label exactly `github` (such as `github.acme.example`), or another host the
  person's `gh` is signed in to (a profile in state ready, non-https, or
  insecure-storage). The first three connect from the remote alone, and only
  when the host's last label is a top-level domain (letters, or `xn--` for an
  IDN) and no `github` `com` label pair stands anywhere but at its end: a
  look-alike such as `github.com.evil.com` is never offered a sign-in line, and
  an SSH alias such as `github.com-work` stays unconnected unless `gh` holds a
  profile for it. A name written with a trailing dot (`github.com.`) is not
  recognised from its name. An HTTPS remote's port stays part of the host. Every forge call for the Project names
  that host (`--repo HOST/OWNER/NAME`, `--hostname HOST`), never a window's or
  a tool argument's, so a same-named repository on another host is never
  reached. Signing out the default `gh` login affects Projects using that
  default on that host. On a recognised GitHub host, Octant checks a
  Project's selected login separately even if the active login is unavailable.
  A recognised host with no usable profile stays connected. Its reads answer
  `unauthenticated`, and the view names `gh auth login --hostname HOST`. A
  `gh` profile keeps the port it was signed in with, so a `host:port` remote
  matches it. A Project whose remotes name several repositories on one GitHub
  host (a fork's `origin` and `upstream`) is on that host, `github.com` or an
  Enterprise host `gh` is signed in to. A Project whose remote names a host
  that does not connect has no forge host, and so does one whose remotes could
  not be read (git timed out, a volume is not mounted) and whose host is not
  already known; a failed read keeps a host the Project already resolved. A remote counts by the host it
  names in any form (credentialed, plain `http`, one label, a trailing dot),
  so one that names any host but `github.com` is never read as `github.com`.
  If the separate GitLab resolution below also finds no repository, Octant
  asks no forge. A same-named repository on `github.com` may belong to
  someone else. Watch, Auto-fix, Merge when
  ready, turning auto-merge off, CI logs and reruns, the reviewer, the
  coordinator's evidence and the agent's pull-request calls answer
  unavailable, and the agent's reads and issue writes refuse with a line that
  names no host: such a remote may be on GitLab, a look-alike or an SSH alias,
  and nobody is told to sign in there. A pasted issue address names its host
  in the sign-in line only when that host is recognised as GitHub's. Only a
  Project whose remotes name no host but `github.com`, or no remote at all,
  uses `github.com`. The host and the repository both come
  from the delivery remote, never one from each source. A resolved host is
  forgotten when the Project resolves unconnected, and an unconnected answer
  is remembered for 30 seconds. The Project's GitHub issues, the agent's issue
  writes and `octant_github` reads, `#` mentions, the issues a person links,
  and Home's GitHub activity follow the same host. Project pull requests,
  agent reads and linked issue writes use the Project login below when set.
  Other reads use the host's active `gh` profile. A typed reference (`#12`, `OWNER/REPO#12`) is on the Project's
  host; a pasted full issue address (`https://HOST/OWNER/REPO/issues/12`) is
  on its own host when that host is `github.com` or connected, and is refused
  with the sign-in line otherwise. The agent's `linked` listing names each
  issue's host. A pull request's `Fixes` lines name only linked issues on the
  pull request's own host. An issue a thread's tool calls wrote to shows on
  its row only once the Project's host is known, never as a `github.com` link
  before then. A thread started from an issue reads it on the Project's host
  only when it is the Project's own repository; the picker lists `github.com`,
  so any other issue is read and linked there. Home reads each repository on
  its own host, as the login `gh` is signed in as there, so a person signed in
  to an Enterprise host alone still sees that host's activity. Its cache is
  kept per sign-in on every host read, so a login change on any of them reads
  again. A connected repository whose host has no sign-in is left out; the
  view is partial with the reason `signed-out`, names the hosts, and shows
  `gh auth login --hostname HOST`. A Project on a host that is not GitHub's
  is never named there and leaves the view as it is. An exported token
  (`GH_TOKEN` and its siblings) does not stop Home: it reads as the login `gh`
  holds for each host.
  When every repository is signed out the view is that partial view with no
  rows. A person signed out of `github.com` with no repository on another host
  sees what Octant recorded, as before. A delivery on a host other than
  `github.com` carries that host in its id (`HOST/OWNER/REPO#N`), and Octant's
  own record of it keeps the host it was witnessed on, so its link is right
  after a restart before any read; `github.com` ids keep their stored form.
  The repository catalogue, Gist export and automations stay on `github.com`.
- **Forge identity.** A linked pull request's stable identity is
  its GitHub GraphQL node ID (`pullRequestNodeId`) together with the **base**
  repository's node ID (`baseRepositoryNodeId`; for a fork pull request, the
  head owner remains a display field only). Owner/name and number stay mutable
  display and lookup fields. Built: `GhPullRequestPort` reads both node IDs
  (falling back cleanly when offline, rate-limited, or unavailable, never
  refusing an action for a missing ID); operation results carry them as optional
  fields so pre-existing journals replay identically; the journal-backed
  `code-pull-request-link` stream (`PullRequestLinkService`) is the single forge
  identity owner—recording links on creation or first observation, backfilling
  missing forge IDs idempotently once, updating display fields via
  `checkout.pull-request-link-display-updated@1` when an observation reports a
  renamed or transferred owner/name while preserving the link, threads, watches,
  and switches, and reconciling duplicate pre-backfill links resolving to the
  same PR node ID within a Project by keeping the earliest link, appending
  `checkout.pull-request-link-merged-into@1` to the later link without deleting
  journal history, moving its linked threads to the survivor, keeping Merge when
  ready, Auto-fix, and pull-request watch ON only when ON in both links, turning
  mixed switches OFF, and notifying affected threads naming each disabled switch
  and why. Every pull-request reader—the Project pull-request list and detail
  snapshots, thread board joins and operational metadata, failing-checks
  follow-ups, Merge when ready, Auto-fix, pull-request watch, operation
  settlement, and pull-request actions/merges—resolves canonical identity
  through `PullRequestLinkService` (collapsing a stale second remote pointing at
  the old repository name when GitHub confirms the same base repository node ID,
  while continuing to fail closed for distinct repositories). Merges, Merge when
  ready, and Auto-fix wakes still check the reviewed head SHA and required
  checks after a rename, and refuse or ignore any forge response whose pull
  request node ID disagrees with the linked pull request so a head check never
  passes against another pull request's row.

  The identity is forge-neutral (maintainer decision, 2026-12-15), so a GitLab
  merge request fits it as a GitHub pull request does. A repository is
  `{ forge, host, path, forgeId? }`: `forge` is an open token (`github`,
  `gitlab`); `host` is lowercase with one trailing dot dropped, an HTTPS
  non-default port kept and an `ssh://` port dropped; `path` is 2 to 22
  segments of `[A-Za-z0-9_.-]` (never `.` or `..`, at most 1,024 bytes),
  stored as observed (a GitLab path relative to its instance, below) and
  compared ignoring ASCII case; `forgeId` is always the base (target)
  repository's id. Two repositories are the same only when
  forge, host and path all match, so the same path on gitlab.com and on a
  self-managed host is two repositories. GitHub keeps exactly two segments,
  its owner and name. A change request is `{ number, forgeId? }`: GitHub's
  `#n` and pull-request node ID, or GitLab's `!iid` and the merge request's
  REST global `id` as a decimal string (never a `gid://` URI). GitLab's base
  repository id is its numeric `target_project_id`, also as a decimal string.
  A lookup by forge id also matches the forge, and the link resolver keeps
  matching the host. A remote resolves
  through the one forge rule that claims its host; no rule, or two rules
  claiming it, leaves it unconnected, and a look-alike of a declared host
  (`gitlab.com.evil.com`, `gitlab.com-work`, `gitlab.com:8443`) is another
  host.

  A GitLab path is the project's path relative to its instance, as GitLab's
  API names it, and the host resolves it from the remote. An SSH remote never
  carries the subfolder an instance is served from, so its path is used as
  given, and a top-level group named like that subfolder stays that group. An
  HTTPS remote's URL carries the subfolder, which only `glab`'s login names
  (its `instance_url`): the host drops it once, matched exactly, so an HTTPS
  and an SSH remote of one project name the same repository. gitlab.com is
  never served from a subfolder, so an HTTPS gitlab.com remote names its path
  as given without asking `glab`. Any other HTTPS remote outside that
  subfolder, or on a host where `glab` holds no login whose instance URL is on
  that host, names no repository.

  The journal keeps `@1` wherever the identity fits it and adds `@2` where a
  nested path cannot: `checkout.pull-request-link-created@2`,
  `checkout.pull-request-link-display-updated@2`,
  `checkout.project-pull-request-merge-recorded@2`, `…-action-recorded@2`,
  `…-stack-rebase-recorded@2`, and `@2` of the Merge when ready, Auto-fix and
  watch switch records, whose target is `{ projectId, repositoryPath, number }`.
  A writer appends `@1` when the repository is on `github` with one owner and
  one name that GitHub's patterns admit, and `@2` otherwise. Thread-attached,
  forge-ids-backfilled and merged-into stay `@1`; the link's `forge` says how
  to read their ids. Readers decode each name with its own schema and read a
  `@1` link as forge `github`, path `owner/name`, its host (or a record's
  `repositoryHost`, absent meaning github.com) and its node IDs as the forge
  ids, so a journal written before the change replays to the same links,
  lookup keys and switch states.

  GitLab writes link creation, merge, Merge when ready, Watch and Auto-fix as `@2` even for a
  two-segment path. Each direct merge attempt, including each stack layer,
  records the resolved repository, method, reviewed head, result (including
  `queued`) and `allowedBy` (`person`, `approved`, `agents-may-merge` or
  `routine`). An agent's merge carries `caller: "agent"`. When Octant rebases,
  `rebasedHeadSha` records the new head GitLab showed, under the same
  authority. Merge when ready records `allowedBy` on `enabled`. All three
  switches replay on the GitLab-only `code-project-gitlab-pull-request-switches` aggregate.
  This keeps a GitLab path that also fits GitHub's owner and name out of
  GitHub's switch history.

- **Forge router.** Every forge call goes through one router, which answers
  it with the single forge that claims the call's host, by the same rule as
  the remote; a host no forge claims, or two claim, gets the call's
  `unavailable` answer with no forge call, the same answer as having no `gh`.
  GitHub answers through a host bridge over `gh` that is present whenever
  `gh` validates and is unaffected by the GitHub plugin switch, so the
  pull-request plumbing stays on when that plugin is off
  ([Plugin boundaries](plugin-boundaries.md#plugin-boundaries-and-remaining-extraction)).
- **Credential.** Octant stores no forge token for Git or pull request work, as
  under the merge rules below.
- **GitLab host.** The bundled GitLab plugin (`gitlab`) answers for a host the
  adapter claims: `gitlab.com` (an `altssh.gitlab.com` remote counts as
  `gitlab.com`), a host with a DNS label exactly `gitlab` whose last label is a
  top-level domain, or a host where `glab` held a login within 30 seconds. A
  host GitHub claims is never GitLab's: one GitHub's name rule recognises, and
  one `gh` signs in to, such as a GitHub Enterprise host named
  `code.gitlab.acme.com`. The router sets GitLab's claim aside on such a host
  and reads `gh`'s hosts before it routes a GitLab claim, so no GitHub call
  changes. `gitlab.com.evil.com` or an SSH alias is never offered a sign-in
  line. For a host nobody claims the
  router asks `glab` once for that host and path and checks the claim again.
  Every call names the Project's resolved host and repository, so the same path
  on two hosts is two repositories. The router routes, signs in, scopes the
  host port and checks the forge's links on the canonical host, so a call for
  an `altssh.gitlab.com` remote goes to and is checked against `gitlab.com`.
  A listed merge request is kept only when its link is on the sign-in's origin
  (plain `http` only where `glab`'s login names it), beneath the instance's
  subfolder and inside the repository; any other row is dropped.
- **GitLab credential.** The login is read from the person's own `glab` for
  each call with `glab auth credential-helper --repo https://HOST/PATH` (never
  `glab config get token`). The run uses an allowlisted environment, so an
  exported `GITLAB_TOKEN`, a CI or debug variable hides no stored login:
  `PATH`, `HOME`, the temporary-folder and locale variables, `XDG_CONFIG_HOME`,
  `XDG_CONFIG_DIRS` and `GLAB_CONFIG_DIR` pass through (plus
  `DBUS_SESSION_BUS_ADDRESS` on Linux and `APPDATA`, `LOCALAPPDATA`,
  `USERPROFILE` and `SystemRoot` on Windows), and `GLAB_NO_PROMPT=1`,
  `GLAB_SEND_TELEMETRY=0`, `GLAB_CHECK_UPDATE=false` and `NO_COLOR=1` are set.
  The process runs without a shell, with no stdin, in an empty Octant-owned
  folder, as its own process group; it is killed at a 5-second deadline, its
  output is capped at 64 KiB and never logged, at most four run at once, one
  per host at a time, and a host that timed out is not asked again for 10
  seconds; reads already queued for that host start no run. The JSON answer is
  parsed, and `not_authenticated`, `refresh_failed`, `keyring_unavailable`,
  `unsupported_auth_source` and `unknown` all read as signed out. On macOS a
  locked keychain answers `not_authenticated` at once, with no prompt
  (`glab` 1.140.0, checked 2026-12-16). Both a
  success and an error answer exit 0; any other exit is a broken run, which
  reads as signed out on a recognised host and unconnected elsewhere. A CI job token is
  unconnected. `glab` creates or rewrites `config.yml`, `aliases.yml` and
  `config.lock` in its own config folder even for this command. `glab` older
  than 1.130.0 counts as missing. Octant stores, journals, logs and returns no
  GitLab token and a plugin never sees one: the token is held only in memory
  (registered for redaction) until the call settles, and the plugin gets an
  opaque single-call reference. The host's scoped fetch sends it as
  `Authorization: Bearer` (for both personal access tokens and OAuth logins)
  only to the Project's own origin and `/api/v4/*` or `/api/graphql` beneath
  the instance's subfolder; it refuses another origin, a caller-set
  `Authorization`, `PRIVATE-TOKEN`, `JOB-TOKEN`, `Cookie`, `Host`,
  `Forwarded`, `X-Forwarded-Host` or `Proxy-Authorization` header and any
  other reference, follows at most three same-origin redirects and sends the
  credential to none other. Unless a write below treats 401 as a permission
  refusal, the host reads the login again on a 401 and retries once. A second
  401, or `refresh_failed`, shows the host signed out. The login is
  attached only to calls of the bundled plugin, never to another plugin that
  names the forge. Octant reads the login only through `glab`'s own commands
  and opens no `glab` file: `config.yml` can hold the token in plain text when
  the keyring is unavailable. A host with `client_cert` set is unconnected, as
  Octant sends no client certificate; `glab config get client_cert --host HOST`
  answers it (the path, or nothing when unset), and only whether the answer is
  empty is kept. `glab`'s `custom_headers` are not applied: requests go
  without them, and a host that needs them shows the could-not-reach line.
  `glab config get` prints nothing for that list, so detecting it would mean
  opening `config.yml`. `glab`'s `ca_cert`, `client_key` and
  `skip_tls_verify` are not followed: the host trusts the operating system's
  certificate store ([Desktop and host lifecycle](host-lifecycle.md#development-loop)).
  Only in-memory caches exist: the login state per host and the login name for
  30 seconds, `glab`'s path and version for 5 minutes, and the GitLab version
  for 1 hour (5 minutes when below the floor, unreachable, or on an untrusted
  or client-certificate host; a 401 or 403 is not cached). **Check again**
  clears them.
- **GitLab states and floor.** The first request per cache window calls
  `GET /api/v4/version` with the login; its `major.minor` is compared with a
  dated constant, 19.4 (fixed on 2026-12-16, before GitLab 19.7 shipped),
  on `gitlab.com` too. **Signed in** reads "Signed in to HOST as @login".
  **Signed out** covers a recognised host with no login, `refresh_failed`, a
  locked or unavailable keychain, a missing or too old `glab`, and a login the
  host refused, and shows `glab auth login --hostname HOST` (or "Install glab
  1.130 or later") with the reason. **Unconnected** covers a host nobody claims,
  a CI job
  token, a client certificate, a login whose API host differs from the
  Project's, a host Octant could not reach, and an untrusted certificate, which names the TLS error
  code and the fix: add the certificate authority to the system store. **Too
  old** reads "HOST runs GitLab 18.11. Octant needs 19.4 or later." A 403 on
  the version or user read whose body is GitLab's JSON error with `error`
  `insufficient_scope` or `insufficient_granular_scope` shows the host signed
  out with one reason: the `glab` login on HOST cannot read the GitLab API; it
  needs a token with `read_api`, or a fine-grained token with User, Metadata
  and Project read. The body is read up to
  16 KiB and never logged. Any other 403, such as a proxy's or a firewall's
  page, is not the login's fault and shows "Octant could not reach GitLab on
  HOST." The plugin reads the repository, the viewer, the merge-request list
  and one merge request, and writes only the merge-request actions it declares
  ([GitLab merge requests](#git-and-pull-requests)); every other write is
  refused before any call. Switching the plugin off
  runs no `glab`, sends no request and deletes nothing.
- **GitLab merge requests.** A Project on GitLab lists and opens its merge
  requests beside GitHub's, on a separate path that leaves GitHub's state,
  cache, journal, revocation and links untouched (maintainer decision,
  2026-12-16). The person and agents comment on, review, edit, open, close
  and reopen them. Merge requests can link to threads, merge individually
  or in a stack, and use GitLab's auto-merge and merge trains. Active
  watches and [event routines](routines.md) observe GitLab independently of
  the Pull requests page.
  - **Which Projects.** A Project is read as GitLab only when GitHub's remote
    parser connects nothing for it. Every fetch and push URL must name the same
    host and path (compared ignoring ASCII case) and none may carry
    credentials; a Project that mixes GitLab and GitHub remotes, or whose URLs
    name two projects, stays unconnected. A self-managed HTTPS remote on a host
    the claim rule above recognises, while `glab` holds no login or is missing,
    reads as **signed out** and the view names the address (`signedOut` on the
    unconnected connection); a look-alike or unrecognised host stays
    unconnected. A `gitlab.com` Project always resolves, because Octant needs
    no `glab` answer to name it; with no login its first list read answers
    signed out, and the view then names `gitlab.com` in `signedOut` the same
    way. A list read GitLab refuses with 403 keeps the Project connected and
    shows the refusal note below. An SSH remote on a host that is neither recognised nor holds a
    `glab` login names no repository, so a `bitbucket.org` remote is never
    offered a GitLab sign-in. A resolution is remembered for 30 seconds and
    served as last known after that, at most four at once.
  - **When it is read.** Refresh pull requests, a Project refresh, and a person
    opening the Pull requests page or Home ([Boards and
    integrations](workspace.md#boards-and-integrations)) read the list from
    GitLab. Detail refreshes, actions and the Merge when ready check below make
    their own reads on demand. No background tick asks GitLab. A merge request
    that its own read finds merged or closed leaves the list with that read,
    and a list read that began earlier does not bring it back.
    Every GitLab list read and detail read takes a rising
    sequence number, and a finished read is kept only when no newer read of the
    same Project (or the same merge request) has already been kept; otherwise
    it is dropped, and a dropped detail read answers the newer detail held.
    Rows live in memory only. Confirmed thread links and Merge when ready
    changes reach the journal. After a restart GitLab Projects read as
    unchecked until the next refresh. A single Project refresh reads GitLab
    and skips GitHub's refresh.
  - **Failures stay per Project.** A refused or failed read marks only that
    Project stale and keeps its previous rows. A 403, or a 401 or a refused
    sign-in on an address Octant does not recognise as GitLab's, is stale with
    `staleReason` `disconnected`, and the page shows the Project's refusal
    note, "<Project name>: GitLab did not let Octant read this Project's merge
    requests. Check Settings › Integrations." (the **GitLab connection**
    section of Settings; there is no GitLab page in Settings). A rate limit, a
    timeout or a malformed answer shows only the page's "could not be
    refreshed" count, and a 429 keeps its retry time as `retryAfter`; a
    `Retry-After` too large to turn into a time leaves `rate-limited` with no
    `retryAfter`, and the refresh still succeeds. A read answered signed out
    (a refused host sign-in such as no `glab` login on `gitlab.com`, or a 401
    that renewal did not fix) on a recognised address, `gitlab.com` included,
    shows the Project as an unconnected connection with `signedOut` and no rows,
    so the page shows the sign-in group with `glab auth login --hostname
    <host>`; the next successful read clears it. No host is revoked, and
    GitHub's freshness, revocation and refresh outcome are never GitLab's.
    GitHub's own sign-out never hides GitLab rows.
  - **The merged list.** GitLab rows join GitHub's by last update, newest
    first, capped at 100 rows across both forges. GitLab lists are requested
    with a limit of 101: the adapter pages at 100 rows a page (`page=N`) while
    GitLab names a next page, fewer than 101 rows have arrived and the page was
    not empty, and the service keeps the first 100 and records, per Project,
    that more existed. `pullRequestsTruncated` is GitHub's flag, or any
    included GitLab Project's, or a combined list of more than 100 rows. A row carries `forge: "gitlab"`, the namespace as owner (`a/b`), the
    last path segment as name, its linked threads and `!12` as its number. A row
    is kept only when its link is on the sign-in's origin and inside the
    repository, its author is at most 128 bytes, its branches pass the branch
    rule, and its `updatedAt` is a UTC time; any other row is dropped.
  - **List mapping.** Mergeability comes from `detailed_merge_status`, with
    `has_conflicts: true`, `conflict` and `broken_status` giving conflicting
    and an explicit set of statuses that say nothing about git conflicts
    (`mergeable`, `draft_status`, `not_approved`, `ci_must_pass`,
    `ci_still_running`, `discussions_not_resolved`, `blocked_status`,
    `requested_changes`, `external_status_checks`, `jira_association_missing`,
    `title_regex`, `merge_time`, `security_policy_violations`, `locked_paths`,
    `locked_lfs_files`) giving mergeable. Any other value, including
    `need_rebase`, `commits_status`, `checking` and one GitLab adds later, is
    unknown, never mergeable. Requested reviewers come from `reviewers`,
    unique ignoring case; a `null` list leaves them absent. One GraphQL read per
    20 merge requests adds the head pipeline's status (success is passing;
    failed, canceled and canceling are failing; skipped or no pipeline is
    unknown; the rest are pending) and the review decision: changes requested,
    then approved by anyone, then pending for a reviewer who has not reviewed or
    has started, otherwise none. GitLab answers `null` for a reviewers or
    approvers list the account cannot read and an empty list when there is none,
    so a `null` list leaves the review unknown, while empty lists read as none.
    A batch that errors, is rate limited or answers badly leaves checks and
    review unknown for that batch only; the list still answers. For at most five
    failing rows, read two at a time, one more read names the failing required
    jobs, the job rows and their counts; a failed read leaves the row as listed.
    Pipelines and review need GitLab features some tiers lack, so an absent
    value means unknown, not none.
  - **Opening one.** The detail reads the merge request, its commits (oldest
    first, with no author), its diff (the adapter writes the file headers and
    cuts at a whole line; a collapsed or too-large file, a further page or a
    cut marks the diff truncated and the file list stale), its discussions
    (system notes skipped, at most five pages, each thread's first note as a
    comment, resolved and outdated kept) and one GraphQL read for the review
    decision (unknown on a `null` list, as in the list) and the head
    pipeline's id and latest jobs. The detail also reads the project's merge
    settings. Only a pipeline whose `sha` matches the merge request's head
    can pass required checks. A different commit leaves "Pipeline for the
    current head" pending, including a merged-results pipeline whose source
    head REST does not expose. Only an explicit `head_pipeline: null`
    establishes that there is no pipeline. That means no checks only
    when the project explicitly permits merging without one. If GitLab
    withholds `head_pipeline`, the checks are unknown. Every GraphQL job
    page must match the REST `head_pipeline.id`. GraphQL answers at most 100 jobs, trigger
    jobs included, and the read port admits no cursor, so a pipeline with more
    is read again through REST, 100 a page, for at most six pages in all:
    `pipelines/<id>/jobs` (latest attempts only, as GraphQL's
    `retried: false`), then `pipelines/<id>/trigger_jobs` (GitLab 19.2
    renamed it from `bridges`), because the jobs list leaves trigger jobs out
    and a failed downstream trigger would otherwise vanish. The trigger-jobs
    list takes no `include_retried` and GitLab does not say it drops retried
    attempts, so each name counts once, as its highest-id attempt. The REST read runs only when GraphQL's
    head pipeline is the merge request's own `head_pipeline` (the same id);
    after a push between the two reads it would name an older pipeline. A
    different pipeline, a failed or malformed page, pages left past the cap,
    or more than 500 checks leaves the checks absent and stale rather than
    showing part of the pipeline as the whole. Home's failing-job names come
    from this same read. A job becomes a check: success passes, failed fails when required (not
    allowed to fail) and is neutral otherwise, canceled fails, skipped is
    neutral, manual awaits approval, the rest are pending. A pipeline that
    belongs to a fork is one check named "Pipeline" with the merge request's own
    pipeline status, and no call names the fork. A section that cannot be read
    is absent and named stale, never empty. An observed detail may carry the
    review decision
    (`reviewDecision`); a read with a different number, an ambiguous answer, an
    `http` link or a link outside the repository is unavailable. GitLab's
    approvers are not listed and reviews are empty; a description is cut at
    256 KiB and a diff at 1 MiB. The detail is authorized only for a Project
    resolved as GitLab whose path equals the request's, and every call names
    the resolved address and path, never the caller's spelling.
  - **Request cost.** A list costs one read plus one per 20 rows plus at most
    five check reads. A detail refresh also reads the permitted methods,
    viewer permissions and auto-merge state. A pipeline of over 100 jobs
    costs up to six more reads. GitLab answers rate limits per Project.
    Plain-`http` instances read only where `glab`'s login names `http`; a link
    on plain `http` is never opened (the detail answers unavailable).
  - **The read-only port.** A forge read call gets a host port that admits only
    `GET` and `HEAD` beneath `/api/v4/projects/<the resolved path>` (compared
    ignoring ASCII case) and one GraphQL `POST`. Anything else is refused
    before any request with "Forge request refused: a read reaches only its own
    project", so the credential is never attached to it; the check repeats on
    every redirect and on the retry after a 401. The port keeps the credential
    on the host and the check on the host, as
    [Octant stores no forge token for Git or pull request work](../architecture.md#hard-lines) and
    "authority is checked on the host before any side effect" require. The
    GraphQL `POST` is admitted only when all of these hold:
    - The sign-in carries a GraphQL allowlist (GitLab's sits beside its REST
      paths); a read call with none sends no GraphQL.
    - The path is exactly `<prefix>/api/graphql` with no query string, the
      media type is `application/json` (parameters such as `charset` allowed,
      case ignored; form, `text/plain`, multipart, a combined value, a missing
      type and any `content-encoding` are refused), and the body is UTF-8 JSON
      with exactly the keys `query` (a string) and `variables` (an object).
      Every string in `variables` is the resolved path or one to twenty decimal
      digits.
    - The query lexes with only names, `{ } ( ) : $ ! [ ]`, unsigned integers,
      whitespace, commas and `#` comments; a string, a block string, `...`,
      `@`, `=`, `|`, `&`, a float, a negative number or any other character is
      refused.
    - It is `query` with optional variable definitions, or a bare selection
      set, with no operation name. A variable is named for an allowlisted
      argument (`fullPath`, `iids`, `first`, `iid`, `retried`), typed `ID` or
      `String` (a list or `!` allowed), and has no default. `mutation` and
      `subscription` fail because only `query` is accepted.
    - The one root field is `project(fullPath: $v)`, with no alias, whose
      variable holds the resolved path, and nothing follows it.
    - Every nested field is on the allowlist under its parent, with no alias,
      no fragment and no repeated argument. An argument is on that field's list
      and takes a declared variable, an integer, `true` or `false`; a leaf takes
      no selection and an object field needs one. The allowlist is the merge
      request's `iid`; its `headPipeline` id, status and jobs (`name`, `status`,
      `allowFailure`, `webPath`, `pageInfo.hasNextPage`); `approvedBy` and
      `reviewers` usernames and review state. No field names another project:
      no group, namespace, `projects`, fork or source or target project, no
      nested `project`, and no user merge requests or memberships. The one
      reach past the project is a fork merge request whose pipeline runs in
      the fork: its `headPipeline` jobs are read as GitLab shows them on the
      merge request itself. Introspection
      (`__` names) fails because no such name is on the list.
  - **Older clients.** The views carry `forges: ["gitlab"]` (on a query and on
    both refresh commands) and `forge: "gitlab"` (on a connected connection, a
    row and a detail) as optional fields. A client that sends no `forges` gets
    GitHub's view byte for byte; GitLab appears only when the query asks, the
    plugin is effective and a Project resolves. The view echoes `forges` only
    when GitLab was added, which is what the page reads to use GitLab wording.
  - **GitLab actions.** The person's comment, reply, approve, request
    changes, line-comment review, close and reopen, and an agent's create,
    update (title, description, draft, state, reviewers), comment, reply,
    resolve and review use the same server-private authority as Merge,
    Merge when ready and Merge stack (maintainer decision, 2026-12-17).
    Each write names the host and path the Project resolved as GitLab's,
    never the caller's spelling, and the person's login stays on
    the host as for reads. A login whose token lacks the `api` scope reads
    but cannot write; GitLab's 403 answers `refused/failed`.
    - **A separate write path.** The shared pull-request actions reach the
      reviewer, pull requests shared between linked computers, the Project ports and the
      thread-scoped port, so they stay GitHub-only and refuse a plugin forge.
      A separate router surface answers a plugin forge's writes, and only the
      GitLab authority holds it. Each write checks every capability its
      request needs before the sign-in is read (a review needs `review`, plus
      `review.request-changes` and `review.line-comments` when it carries
      them), so an undeclared write never reaches the login.
    - **Write reach.** A write call's port admits every read plus only its
      own action's requests, each with a method, a path and a closed set of
      JSON keys whose values the router fixed (with `M` the merge request):
      create `POST merge_requests` (source and target branch equal to the
      router's, title, description); edit, draft, state and reviewers one
      `PUT M` each (`title` and `description`; `title`; `state_event` close
      or reopen as asked; integer `reviewer_ids`); comment `POST M/notes`;
      reply `POST M/discussions/<id>/notes`; resolve `PUT M/discussions/<id>`
      with `resolved` as asked; unapprove `POST M/unapprove` with no body;
      review `POST M/draft_notes` (a position only on the head the router
      fixed, at most one per line comment, and one general draft only for an
      approval's note or a request for changes' message), `DELETE` of a
      draft this call created, and one
      publish: `bulk_publish` (`reviewer_state` only `requested_changes`, only
      for request changes) or `approve` with the head's `sha` and
      `publish_review: true`. Approval rules, train management and GraphQL
      mutations are never admitted. A write carries no query string and is
      never redirected, method-override headers are refused on every request
      (GitLab keeps Rails' method override), and each write counts once per
      request, so the one retry after a renewed login goes out but a call
      cannot publish or approve twice. Anything else is refused with "Forge
      request refused" before the login is attached. _Rationale:_ one `PUT`
      on a merge request carries its title, state, target branch and
      reviewers, so method and path alone would let a call gated as a comment
      or an edit close, retarget or approve.
    - **GitLab merge reach.** The host checks [authority before each side
      effect](../architecture.md#hard-lines). The router fixes the project
      `P`, merge request `M`, head and method. For a merge call the port
      checks the JSON it receives in a 200 response to `GET P` or `GET M`
      in that call. The path must match exactly. A query on `M` is fine.
      A response from `M/commits` or invalid JSON proves nothing.
      - **Merge** permits one `PUT M/merge` with `sha` equal to the reviewed
        head and `squash: true` exactly for squash. It permits
        `auto_merge: true` only when the router allowed the train and the
        port saw `merge_trains_enabled: true` on `P`.
      - **Rebase** can replace that merge only when the router allowed it.
        The port must have read `P` without trains and seen the expected
        `sha`, no rebase in progress and equal source and target project
        ids on `M`. It then allows one bodyless `PUT M/rebase`. One call
        can never send both writes.
      - **Auto-merge** permits one `PUT M/merge` with the same head and
        squash rules and requires `auto_merge: true`. **Cancel** permits
        one bodyless `POST M/cancel_merge_when_pipeline_succeeds`.
      - **Retarget** permits one `PUT M` with only `target_branch` equal
        to the stack destination. This is the only one of these writes
        that renews the login on a 401. The others treat it as a permission
        refusal and leave the host signed in.

      No other keys are allowed, including `squash: false`, custom commit
      messages, `should_remove_source_branch`, `merge_when_pipeline_succeeds`,
      `skip_merge_train` and `skip_ci`. The port admits no direct write to
      a merge train.

    - **Quick actions.** GitLab runs a line that starts with `/` and a
      command as the person whose login sent it, in a comment, reply, draft
      note or description, so `/merge` or `/approve` would bypass Plan,
      Agents may merge and the journal's record of every merge. Octant
      removes every carriage return, as GitLab does, and refuses any text in
      which a line starts with `/` and a letter: the window before sending
      ("That was not sent: a line that starts with / would run a GitLab quick
      action. Reword that line."), the GitLab authority before any request,
      and the port again. It protects [Plan and the merge and force-push
      record](../architecture.md#hard-lines); the person rewords the line.
    - **A review lands on the head that was read.** GitLab re-anchors a line
      comment on a moved head instead of refusing it, so the adapter checks
      the head itself: it reads the merge request before drafting and answers
      stale on any other head, places each line comment as a draft note on
      the diff read at that head (diffs are paged up to 50 pages; a file
      GitLab collapses or does not show, or a line outside the diff, is
      refused, since GitLab silently drops a draft it cannot place, which
      [fails closed](../architecture.md#hard-lines)), reads the
      head and the person's drafts again just before publishing, and then
      publishes once. An approval publishes and approves in one call guarded
      by the head, which GitLab checks before it publishes anything; on
      GitLab's 409 the call's drafts are deleted and it answers stale. A head
      that moves after publishing answers stale, and the comments stay on
      the older commit, as on GitHub. Any failure before publishing, the
      review's own 40-second budget inside the call's 60 seconds included,
      deletes the drafts this call made. The first draft sets the person's
      reviewer state to "review started" while it exists, and deleting the
      last draft sets it to "unreviewed".
    - **Pending drafts.** GitLab before 19.7 publishes every draft the person
      has, so a review is refused while the person has drafts of their own on
      the merge request, and refused if one appears before publishing: a
      draft Octant did not write is text it did not check, and GitLab runs
      its quick actions on publish, so this protects the same hard lines as
      the quick-action rule. A draft written in GitLab in the one request
      between that read and the publish is still published with the review
      (residual risk).
    - **Comment and request changes.** A comment review never sends
      `reviewer_state`, because GitLab's "reviewed" lifts the person's own
      earlier request for changes. GitLab answers success to a request for
      changes it records as "reviewed" on some tiers, so the reviewers are
      read before and after publishing and the request is done only when a
      reviewer moved into `requested_changes`; otherwise it answers
      `refused` ("GitLab did not record all of it"), since [a capability is
      reported honestly](../architecture.md#hard-lines). A write call cannot read
      the person's own user, so the request's message goes in as one draft
      note without a position, inside the review, rather than as the
      publish's summary (maintainer decision, 2026-12-17): any draft moves
      the person's own row to `review_started`, so a person already at
      `requested_changes` who asks again is seen moving back to it. The
      message still lands as one note on the merge request. With neither a
      message nor line comments, a person already at `requested_changes`
      is not seen to move, and the request is refused (fails closed).
    - **Approvals.** GitLab answers 401 to a person it will not let approve,
      so an approve or unapprove 401 answers `refused` and never signs the
      host out. Approving checks `user_can_approve` before any draft.
      An agent withdraws its own approval with `octant_pull_request`
      `review` verdict `unapprove` (maintainer decision, 2026-12-17), which
      takes only a number and reaches `review.unapprove` through the GitLab
      authority under the same rules as every review verdict: Plan refuses
      it, and it asks only under Strict below Full access. On GitHub, which
      has no unapprove, the verdict is refused with that reason before any
      forge call, and under Strict before any card asks. No window route
      offers it.
    - **Draft and reviewers.** Draft is GitLab's title prefix: making one
      ready strips every stacked prefix in GitLab's own loop, making one a
      draft adds `Draft: `, and an edit keeps the state the title had.
      Reviewers are named by username within the project and set as one
      replacement of the whole set. An unknown name is refused. Only a stack
      merge can retarget a layer.
    - **Create.** An agent's `create` and the person's Create pane push the
      branch first through the person's own Git, which never receives the
      GitLab login, then read the open merge requests for the branch before
      and after creating: one existing answers `existing`, and GitLab's 409 is
      read again the same way. GitLab is asked for that source branch's merge
      requests only, so a hundred newer open ones elsewhere in the project do
      not hide it; one from a fork with the same branch name is set aside.
      The `pull-request-state` result carries `forge: "gitlab"`, and the four
      readers that take such a frame for a GitHub pull request (the legacy
      link seed, known and own pull requests, and the cached observation)
      skip it. The Create pane reads the Project's pull-request connection
      when it opens, so on a GitLab Project, signed in or not, a create that
      fails or is unavailable names GitLab and glab rather than GitHub, before
      any result has said which forge answered; a created one reads "Open
      merge request !12". Labels on GitLab are refused before anything is
      pushed.
    - **Thread links.** The Create pane and the agent's `create` link
      a new or existing merge request on the thread's own checkout at
      once. For a [glab create](runtime-claude.md#gitlab-merge-request-references),
      the host waits for a GitLab read that confirms the number in the
      Project's resolved repository. The forge, host and whole path must
      agree. An existing link gains the thread through `thread-attached@1`.
      Rows and detail show linked threads, and the thread's pull-request
      view includes its linked merge requests. A shell review, edit or
      merge creates no link. Since unlinking is unavailable, only a create
      establishes that the merge request is the thread's own.
    - **Agents.** GitLab follows GitHub's agent rules exactly (maintainer
      decision, 2026-12-17): Plan refuses every write; comment, reply and
      resolve follow the Agents may comment switch through the same decision
      at the tool, and the GitLab authority reads the thread's posture and
      the Project's choice again, so a claim that no longer holds is refused;
      a review of any verdict shows no card outside Strict and asks under
      Strict below Full access, and is not under Agents may comment; an
      approval needs `expectedHeadSha`. A write that names no number finds the
      open merge request of the thread's own branch, read the same way as
      Create's. These actions and merges work without `gh` and name the
      merge request as `!12`.
    - **Agent merges.** The tool routes every GitLab merge here, by branch
      or number, including `auto` and `stack`. It asks for the one act
      unless Agents may merge or the routine's merge choice covers it.
      The host reads Plan and the claimed choice again before any forge
      call. A missing or revoked choice refuses the merge under the
      [host authority rule](../architecture.md#hard-lines). Every direct
      agent merge and each stack layer must pass required checks at the
      reviewed head. For `auto`, GitLab waits for the checks itself.
    - **The person's devices.** A local window and a device the host's
      own person paired at Full can post comments and replies, approve,
      request changes, close, reopen, merge a reviewed head or stack and
      switch Merge when ready, Auto-fix and Babysit. The phone previews line
      comments and submits them with an approval or change request on
      the reviewed commit. Standalone line reviews stay on desktop.
      The existing link, owner, approval and [paired-device authority](remote-client-authority.md)
      checks apply. A different device session cannot act for the person.
      The phone keeps the forge, host, full repository path and number
      together for navigation, stored reviews, confirmations and actions.
      Each review, comment or state change attempt is journaled as
      `checkout.project-pull-request-action-recorded@2`, refusals included, with
      the host the Project resolved and no text; a Project whose GitLab host
      cannot be found without asking `glab` again records nothing, since
      there is no repository to name. The outcome carries no message, so
      `invalid` covers any text, line or discussion GitLab would not take and
      `failed` covers a refusal or a review GitLab did not record in full,
      each in GitLab's words.
    - **Server Projects.** A Project on a server answers "GitLab merge
      requests in a Project on a server are not available in Octant yet"
      (later layer; the server runs `gh` by name, and the refusal
      [fails closed](../architecture.md#hard-lines) rather than reach
      GitHub).
  - **Unavailable on GitLab.** Editing labels, reactions, Viewed changes and
    the separate Rebase stack
    action remain unavailable. The host [fails closed on unsupported
    capabilities](../architecture.md#hard-lines) before any write, with no
    fallback to GitHub. The following refusals journal nothing, even for a
    linked merge request. Attempting to unlink it answers "Unlinking
    a GitLab merge request is not available in Octant yet." (later layer).
    A done-when condition on a merge request: "A done-when condition cannot
    wait on a GitLab merge request yet." (later layer;
    [Coordinator threads](coordinator-threads.md#host-checked-done-when-condition)).
    Line notes: "Line notes from a GitLab merge request are not available yet.
    Nothing was sent." (later layer). The Guide: "The Guide does not run on
    GitLab merge requests yet." (HTTP 409, reason `unavailable`; later layer,
    and a feature it cannot provide fails closed rather than reading another
    forge, per [Providers report capabilities honestly and fail
    closed](../architecture.md#hard-lines)). The reviewer: "The reviewer does
    not run on GitLab merge requests yet." (HTTP 400, reason `unsupported`;
    later layer, same line; it never reads a merge request or sends one to a
    model). Turning the reviewer off is never refused for this: one that was on
    before the Project moved to GitLab can be turned off for the Project and
    for one thread, and the Project's refused read carries the saved settings
    beside the reason, so that its page can show them (2026-12-28). The Guide
    and the reviewer first check that the window may access the Project and
    only then ask which forge it is on; a window without access gets the
    ordinary not-authorized answer. The refusals apply to a
    Project on an address GitLab's name vouches for, or one a GitLab read has
    resolved since the host started (the memory counts only while the remotes
    are unchanged); GitHub is asked first, so a Project with GitHub remotes is
    never GitLab. The refusals do not ask whether the plugin is on, so they
    also hold with it off, and nothing falls back to GitHub. Any other
    Project, such as a self-managed address known only through a `glab`
    login before its first read, behaves as any unconnected Project does and
    gets main's answer.
  - **Merging on GitLab.** The host checks the merge request is open
    on the reviewed head and any confirmed base. GitLab checks the head
    again on the merge itself (`sha`, 409 if stale). The person's
    confirmation, every direct agent merge and each stack layer require passing
    checks on that head. Unsupported methods fail closed under the
    [capability rule](../architecture.md#hard-lines).
    - **Methods.** Both `merge` and `rebase_merge` make a merge commit,
      so both offer `merge`. A project set to `ff` offers `rebase`.
      The separate `fast-forward` action is GitHub-only. The project's
      `squash_option` can require or forbid squash. With `default_on`
      or `default_off` either method is available unless the merge request
      already has squash set. Then only squash is possible, since GitLab
      stores that choice and sending false cannot clear it.
    - **Rebase, then stop.** On `ff` and `rebase_merge` projects without
      automatic rebase or trains, `need_rebase` means Merge rebases first,
      even for squash. The detail keeps mergeability unknown and carries
      `mergeOptions.rebaseNeeded` only for the reviewed head on a confirmed
      same-project branch. A fresh, open review can then offer the selected
      merge method and explain the stop before confirmation. Other unknown
      states, including `checking`, keep Merge disabled. Merge when ready
      cannot start while a rebase is required.
      A fork needs a rebase on GitLab because its branch
      lies outside the Project's [write authority](../architecture.md#hard-lines).
      GitLab's rebase accepts no head. A push between the last read and
      the job can therefore be rebased too. Octant waits up to 40 seconds
      for the rebase to finish **and** the head to change. It then answers
      `stale`. The person or agent must review the new head and merge again
      so the next call pins and checks the head that can land. Failure or
      timeout also stops the merge. This rebase is part of the merge the person
      allowed, so it asks nothing of its own, and the merge's record keeps the
      new head.
    - **Trains and stacks.** Both Merge and Merge when ready join a
      project's merge train through `auto_merge`. The train handles its
      own rebase. On these projects an open merge request with auto-merge
      enabled reads `queued`. Octant claims no position. A stack checks the
      whole chain and the reviewed heads first, then merges bottom up. Only after a
      layer has landed may the next be retargeted to the destination and
      merged. A train hold stops the stack with `not-landed`, and a rebase
      stops it with `stale`. Neither touches the layers above.
- **Approval shows the whole text.** Under Strict below Full access, a title
  or body change, a close or a reopen asks the person; outside Strict none
  asks, as Octant's own tools show no card outside Strict (maintainer decision, 2026-12-07). It asks the person in the thread with the exact repository, base, head, draft
  state, title, and body; the answer becomes a one-use approval bound to that
  command and the Git binding. The prompt shows the whole title and body or
  none of it: text too long for the approval prompt (the 2 KB summary bound) is
  refused rather than shown cut, because an approval never covers text the
  person could not read.
- **Merging on the person's say.** A checkout thread may merge, turn on auto-merge,
  or merge a whole stack with no card while the Project's Agents may merge
  switch is on, which it is unless the person turned it off (maintainer
  decision, 2026-12-07). With it off, it merges when the person allowed that one
  merge in the thread, or through a routine the person created with merging
  allowed
  ([Routines](routines.md#routines-and-the-automation-center)). The merge must match the reviewed
  head SHA and the repository's required checks, and is journaled with who
  allowed it. Built: with the switch off, an agent merges only after the person
  approves that one merge in the thread, at every guardrail level
  (`merge-pull-request`). The approval names the method and the head;
  the host refuses unless the head is still that one and the required checks
  pass. Also built: a checkout Project's **Agents may merge** switch
  (`agentMerge` on the Project, where an absent value reads as on,
  `change-code-project-agent-merge`, journaled as
  `project.code-agent-merge-changed@1`) and a checkout routine's **Merge the pull
  requests it opens** choice (`agentMerge: "allowed"` on the routine
  definition, copied into every run's snapshot). Each is its own stored
  choice, set from a local window or a device the host's own person paired (maintainer decision, 2026-11-12), and neither is inferred from a request-time approval. With a stored
  choice in force the tool sends the merge as `authorization: standing` naming
  `project` or `routine`; the host does not take that word, it reads the
  stored choice again at the merge and refuses with `unauthorized` when it no
  longer backs the claim, so switching the choice off stops the next merge
  even in a thread that relied on it. The head and required-checks rules hold
  unchanged, and the command, journaled with the thread's other delivery
  work, carries which choice allowed it. The extended `merge` (with `number`,
  `auto` or `stack`) holds the same rule: the tool hands the host the stored
  choice it relied on, and the host reads that choice again before anything
  reaches the forge and refuses `pull-request-merge-unauthorized` when it no
  longer allows the merge, so the hard line that authority is checked on the
  host holds there too; an extended merge the person declined sends nothing.
  Its merge, stack and Merge when ready records name the thread's agent as the
  actor, not the person's window. GitHub's merge record
  (`checkout.project-pull-request-merge-recorded@1`) has no field for which stored
  choice allowed an agent's merge, so on the extended path that is not yet
  recorded. Rationale: the Project switch covers
  every thread in that Project; a routine's choice covers only the thread one
  of its runs created (a new-thread checkout run of the same Project), and only
  while the live routine is enabled and still allows it, because the narrower
  reading keeps a merge from reaching work nobody scheduled. A comment follows
  its own rule above.
  Auto-merge reaches the forge two ways, and both use the forge's own
  auto-merge on a named head through the same service. The person turns on
  Merge when ready (below) from the pull request's review, from a paired
  device on GitHub that sends `confirmed: true` for the head it reviewed, or from the
  thread's follow-up offer. An agent's `merge` with `auto: true` follows the
  same rule: no card while the switch is on, and an ask for that one act when it
  is off and no routine's merge choice allows it. Babysitting stops at a ready
  head with a follow-up and never merges.
  An agent's review (`review`, any verdict) shows no card outside Strict at
  any level (maintainer decision, 2026-12-07). An approval needs
  `expectedHeadSha`, and the host refuses it when the head has moved. Under
  Strict a review asks below Full access and not at it, and an approval there
  must name its pull request number, so the card names what it approves. Plan
  refuses.
  The forge does not let a pull request's author approve their own.

| Action                                     | Who                                                                                                                 | Approval                                                                                                                                                                                                                                                                                                                                                                           | Still refused                                                                                                                                                                   | Built                                                                                                                                                                                                                                                                                                                                 |
| ------------------------------------------ | ------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Fast-forward push to its own branch        | Agent or person                                                                                                     | A person's push asks for each act below Full access, as a Git pane push does, and may also be of the branch the checkout stands on. An agent's push, sent only by `create` before it opens the pull request, shows no card outside Strict; under Strict one card below Full access names it with the pull request                                                                  | A branch the thread does not own, except a `create` `head` a worktree of the same repository holds (as the default branch, it follows the default-branch row); any force option | Yes (`push-git`)                                                                                                                                                                                                                                                                                                                      |
| Open a pull request                        | Agent or person                                                                                                     | An agent's `create` pushes the thread's branch, or the `head` it names (a local branch checked out in a worktree of this repository), first, then opens it and adds its labels, with no card outside Plan and Strict; under Strict below Full access one card names every act. A person's Create commits what is staged, pushes and opens, each step asking as for a person's push | A repository outside the binding; a base outside it; a `head` no worktree holds (not built, failing closed)                                                                     | Yes, ready or draft (`create-pull-request`; an agent's `create` sends `push-git` first unless the remote already holds the head)                                                                                                                                                                                                      |
| Open a draft pull request                  | Agent or person                                                                                                     | As for push                                                                                                                                                                                                                                                                                                                                                                        | As for opening                                                                                                                                                                  | Yes (`create-pull-request` with `draft`)                                                                                                                                                                                                                                                                                              |
| Mark ready for review                      | Agent or person                                                                                                     | As for push                                                                                                                                                                                                                                                                                                                                                                        | A pull request the thread does not own                                                                                                                                          | Yes (`update-pull-request`, `draft: false`)                                                                                                                                                                                                                                                                                           |
| Stacked pull request on its parent         | Agent or person                                                                                                     | As for push                                                                                                                                                                                                                                                                                                                                                                        | A parent branch no thread or linked thread of this one owns                                                                                                                     | Yes (`create-pull-request` with `base`; the parent branch needs an open pull request)                                                                                                                                                                                                                                                 |
| Amend and push with force-with-lease       | Agent or person, own branch only                                                                                    | The person's approval for this one act, at every level; their own click is that approval; for an agent, the Project switch "Agents may replace their own branch" (off by default) stands in for it where an ordinary push shows no card and the thread put the branch on the remote                                                                                                | A protected or a shared branch; any other thread's branch                                                                                                                       | Yes (`octant_pull_request` `force-push`, which sends `push-git` with `force: with-lease`; a standing Full access grant does not cover it, and the Project switch does)                                                                                                                                                                |
| Plain force-push, or to the default branch | Agent or person, when the person asks in that turn                                                                  | The person's approval for this one act, at every level; a push to the default branch follows the Project switch "Agents may push to the default branch"                                                                                                                                                                                                                            | Without that approval; another thread's branch                                                                                                                                  | Yes (`push-git`; a standing Full access grant does not cover it, and the Project switch covers only an ordinary push to the default branch; no agent tool sends a plain force)                                                                                                                                                        |
| Edit title or body                         | Agent or person                                                                                                     | As for push                                                                                                                                                                                                                                                                                                                                                                        | A pull request the thread did not open and is not linked to                                                                                                                     | Yes (`update-pull-request`; the person's `actions` route)                                                                                                                                                                                                                                                                             |
| Add or remove labels                       | Agent or person                                                                                                     | As for push                                                                                                                                                                                                                                                                                                                                                                        | Creating repository-wide labels                                                                                                                                                 | Yes (`update-pull-request` with labels; the person's `actions` route)                                                                                                                                                                                                                                                                 |
| Review replies and comments                | Agent or person                                                                                                     | None at Full access; below it the Project switch "Agents may comment on pull requests" (on when never set) on a thread that has read no outside content under Strict, else each post asks                                                                                                                                                                                          | An approving review, which has its own row                                                                                                                                      | Yes (`comment-pull-request`; the person's `actions` route)                                                                                                                                                                                                                                                                            |
| Approve or request changes                 | Person; agent                                                                                                       | An agent's review shows no card outside Strict; under Strict it asks below Full access                                                                                                                                                                                                                                                                                             | The pull request's own author, by the forge's rule; a moved head; Plan                                                                                                          | Yes: the person's `actions` route, on the head they read; an agent's `review`                                                                                                                                                                                                                                                         |
| Close or reopen                            | Person or agent                                                                                                     | No card outside Strict; under Strict asks below Full access                                                                                                                                                                                                                                                                                                                        | Deleting the branch; reopening a merged pull request                                                                                                                            | Yes (`update-pull-request` with `state`; the person's `actions` route)                                                                                                                                                                                                                                                                |
| Watch its own pull request                 | Agent or person                                                                                                     | None at any level                                                                                                                                                                                                                                                                                                                                                                  | Plan; a host-started turn; another pull request                                                                                                                                 | Yes (the tool's `watch` and `unwatch`; see Merge when ready and Auto-fix)                                                                                                                                                                                                                                                             |
| Merge, auto-merge, or merge a stack        | Person on any of their windows, phone, or web client; checkout thread unless the person turned Agents may merge off | None while the Project's Agents may merge switch is on (the default); otherwise the person's approval for that one merge or a routine's merge choice; reviewed head SHA and required checks                                                                                                                                                                                        | Hub or peer hosts                                                                                                                                                               | Yes: a person merging one pull request or a stack from a window, phone, or web client; Merge when ready from a window, phone, or web client with the same confirmation; an agent's merge with no card under the switch or a routine's merge choice, and with the person's approval of that one merge (`merge-pull-request`) otherwise |
| Rebase a stack                             | Person on a window or a device paired as the person; not built for agents                                           | The person's Confirm stack rebase for the heads it names; each layer pushed with force-with-lease on that head                                                                                                                                                                                                                                                                     | Agents, other paired devices, peer hosts                                                                                                                                        | Yes: every attempt, with each layer's old and new head and who asked                                                                                                                                                                                                                                                                  |
| GitLab merge request actions               | Person on a local window or their Full pairing, or a checkout agent                                                 | As for the same action on GitHub in the rows above (maintainer decision, 2026-12-17); the GitLab authority reads Plan and Agents may comment again                                                                                                                                                                                                                                 | Plan; a quick-action line; a moved head; a device without the host person's Full pairing; what [GitLab actions](#git-and-pull-requests) lists                                   | Yes: the person's `actions` route; an agent's `create`, `update`, `comment` and `review`                                                                                                                                                                                                                                              |
| GitLab merge and Merge when ready          | Person on a local window or their Full pairing, or a checkout agent                                                 | The reviewed head and a permitted method. Agents may merge, a live routine choice or one approval for the agent. The forge waits for checks on auto-merge.                                                                                                                                                                                                                         | Plan, a device without the host person's Full pairing, a moved head or confirmed base, a rebase on a fork, failed or unknown required checks on a confirmed direct merge        | Merge, rebase then stop, join a train, enable auto-merge and let a person cancel it                                                                                                                                                                                                                                                   |
| GitLab stack merge and retarget            | Person on a local window or their Full pairing, or a checkout agent                                                 | As for GitLab merge. Read the chain first and check every head.                                                                                                                                                                                                                                                                                                                    | As above. A train hold or rebase stops before touching the next layer.                                                                                                          | Merge bottom up and retarget each higher layer to the destination once the layer below lands                                                                                                                                                                                                                                          |

Which path reaches the forge depends on the thread's
[guardrail level](approvals.md#guardrail-levels-and-strict):

- **Guarded and Reviewed.** A provider runtime's own `git push`, `gh` and
  `glab` writes are an ordinary ask, as they are in the runtime on its own
  (maintainer decision, 2026-11-14): at Guarded and Accept edits the person
  approves the pending command, and at Reviewed Shield decides it, its forge
  hard lines included under Strict (outside Strict a provider runtime's own
  merge or force-push follows its own permission mode, so Shield judges it
  without them; built), or hands it to the person. Octant's structured
  pull-request tools, with their repository, branch, revision, consent,
  required-check and live-authority checks, stay an option the agent may
  use, not a requirement. The Octant Harness, whose shell is Octant's own,
  still refuses a recognizable push or pull-request write before its shell
  runs it and sends the agent to those tools. Claude Code runs its commands
  in its own sandbox below Full access, which today cannot read `~/.ssh`,
  `~/.gitconfig` or `~/.config/gh` (once
  [Providers run in their own sandbox](provider-confinement.md#sandbox-and-confinement-matrix) is built,
  that sandbox follows the person's own Claude Code settings instead); a push or `gh` call the sandbox stopped
  is retried outside it (`dangerouslyDisableSandbox`), and Octant always
  asks about that retry itself, whatever the person's own permission rules
  allow, naming it as a command outside the sandbox, so once approved git
  and `gh` read their own credentials and config. The `user.name` and
  `user.email` git resolves in the checkout (every scope, `include` and
  `includeIf` files included) are carried into sandboxed commands as
  `GIT_AUTHOR_*` and `GIT_COMMITTER_*`. A provider reviewer that answers internally never sends Octant
  that pending command; the change is still journaled when it starts.
  _Rationale:_ refusing a push the person would approve in the runtime on its
  own broke the plain workflow of committing, pushing and opening a pull
  request below Full access, and the forge journal and Shield's hard lines
  keep the record and the brakes.
- **Full access.** The provider's own `git` and forge command-line tool
  are the person's choice, as they would be outside Octant. Octant journals
  each push or pull-request change it observes (a shell command whose
  activity the provider reports), with the actor and the command, and the
  hard lines still hold: Octant refuses a force-push, with or without a lease,
  and a push to another thread's branch when it can see them before they run,
  and records what it could not see. A merge from the shell follows the
  Project's Agents may merge switch (maintainer decision, 2026-12-07): while the
  switch is on, as it is by default, the merge runs and is journaled; where the
  person turned it off, Octant refuses the merge before it runs, and the agent
  uses Octant's merge tool, which asks for that one merge. A folder thread has no
  such switch, so its shell merge runs and is journaled.
  A connector (MCP) merge follows the same switch on both forges.
  `forgeConnectorToolChanges` recognises `merge_pull_request` on a server
  whose name says GitHub and `accept_merge_request` on a server whose name
  says GitLab. The GitLab check uses the name alone and links no thread.
  A call that goes through Octant's own tool transport (a connector added in
  Octant, from any runtime) is refused before it reaches the server while the
  switch is off or cannot be read, at every level, with a message that names
  Octant's merge tool. A call a provider runtime makes with a connector of its
  own is reported only as it starts, so Octant journals it as
  `shield-forge-changes.observed@2` with the tool's name as its command,
  `seen-after-start`, and at Full access flags `merge-not-asked` while the
  switch is off. It cannot stop a call already running.
- **Shell record.** `forgeShellChanges` in
  `packages/domain/src/forgeShellChangePolicy.ts` recognises `git push`,
  `gh pr`, `gh api` and the GitLab changes below, including in a nested
  shell, a compound command or behind a wrapper such as `timeout`. A
  here-document's body is data. Each observed change is journaled under the
  thread with who ran it (`octant-harness` or `provider-runtime`), kinds,
  branches, the redacted command cut to 2 KB and what happened.
  `shield-forge-changes.observed@2` records the forge for any merge,
  auto-merge or force-push on either forge. Other changes keep `@1` and
  earlier records replay unchanged. A merge in this record means the
  command requested a merge. Only the forge can confirm it landed.
  `gh pr merge --auto` records `auto-merge`. A plain Git force-push uses
  the Project's forge when known.
  At Full access a checkout thread's merge or auto-merge records
  `allowedBy: "agents-may-merge"`. Other changes there, including a folder
  thread's merge, record `full-access`. Below Full access, `runtime-ask`
  and `toolCallId` identify the call whose approval history shows who
  answered. A runtime's own reviewer may answer internally. No authority
  is inferred for a refusal, a crossed line or a runtime ask without a
  usable call id.

  An Octant Harness command is read before it
  runs: at Full access one that force-pushes, with or without a lease or by
  asking the forge to rebase a branch, deletes a
  branch other than the thread's own, names another active checkout thread's branch in the
  same Project (`--all` and `--mirror` count when there is one), or merges where
  the Project's Agents may merge switch is off or cannot be read, is refused as
  `forge-<line>` with a message that names the merge tool or
  `octant_pull_request` `force-push`, which ask the person for that act (a merge
  while Agents may merge is off, a force-push at every level unless the Project
  lets agents replace their own branch), and journaled
  `refused`. A folder thread, a child run, a workflow command step and Windows
  under Strict have no such tool, so there the push is left to the person, as is
  a branch that is not the thread's own. A rebase the forge makes reads as a
  plain force-push and a pull-request write: `gh pr update-branch --rebase`, a
  GraphQL `updatePullRequestBranch` whose method is `REBASE`, and the GitLab
  forms below. A branch the command names is held to the rules above. A number
  or an address shows no branch, so the record says `unreadable`, and the
  command is refused all the same, since no setting covers a force-push from a
  shell.
  `gh pr update-branch` without `--rebase` and GitHub's REST `update-branch`
  merge the base in and stay pull-request writes. `gh pr merge --rebase`,
  `glab mr merge --rebase` and a merge train stay merges. Not read as a
  force-push yet: a command
  typed in `octant_terminal` or in the terminal Octant runs for an ACP agent, a
  command on a server Project, a branch moved through `gh api`, deleting the
  branch and pushing it again, and a forge rebase asked for in text Octant
  cannot read (a `gh api graphql` body from a file, a note a connector posts, or a
  `glab api` note whose endpoint Octant cannot read, which counts as an
  unreadable merge). A line that ends in a backslash is read both ways, since the
  text does not say which shell runs it: carried on to the next line, and ended
  there, as on Windows, where a path may end in one. After a backslash that
  stands alone, `gh` and `glab` count as a command only when one of their own
  commands follows, since a list carried over lines may name them; one that
  stands alone inside double quotes ends no line, so a command in a nested
  script's escaped quotes goes unread, as it does on one line. A command with
  more such lines than anyone writes by hand is read as an unreadable merge and
  force-push.
  Every other Full access command runs and is journaled `ran` with its exit code,
  and a record that cannot be kept withholds its output. A Full access push
  is also refused when the branches other threads own cannot be read;
  unavailable authority never becomes an empty branch list. A provider runtime
  reports a command only as it starts, and only the first line its tool
  start names, so a change on a later line goes unseen; Octant journals it `seen-after-start` and, at Full access,
  names the line it crossed; it cannot stop it. A target behind an
  expansion (`git push origin "$BRANCH"`) is journaled `unreadable` and not
  refused, since a word check cannot tell where it goes. A merge is the
  exception: a `gh` command whose first word is not one of gh's own commands
  or their built-in aliases (the closed list in `GH_COMMANDS`, read from gh's
  source at a pinned commit), or whose word after `pr` is not one of `gh pr`'s
  own, reads as an unreadable merge. Such a word is an alias
  (`gh alias set m "pr merge"`, set earlier or in the same command), an
  installed extension, or one of gh's stubs that installs an extension, and
  each can run `pr merge` under another name; `gh extension exec` runs an
  extension and reads the same way. So it is journaled as a merge and, where
  the Project's Agents may merge switch is off or cannot be read, refused
  before it runs (the `merge-not-asked` line, which keeps a merge the person's
  to allow). `gh alias set` itself changes nothing on GitHub and stays
  unread; running the alias is what is caught. The exception is `co`, the
  one alias gh ships in its default config (`co: pr checkout`): `gh co` reads
  as `gh pr checkout`, so a `gh alias set` that names `co` (or names an
  expansion) and a `gh alias import --clobber` read as an unreadable merge,
  since either can point `co` at `pr merge`. An edit to gh's config file
  outside a `gh` command is not read here. An alias under another of gh's
  command groups (`gh repo m`) is not yet read. _Rationale:_ a
  refusal is not a prompt, so Full access still asks nothing; the agent is
  sent to the tool, and the rules above decide whether that asks. A push to the default branch through the shell is recorded, not
  refused, because only the sentence above names the acts Octant stops
  there.

- **GitLab shell changes.** The same [host authority and journal
  rules](../architecture.md#hard-lines) apply wherever Octant can read a
  command. Every possible merge crosses `merge-not-asked` while Agents may
  merge is off. The Harness refuses it before execution, and below Full
  access refuses every recognised forge write. Under Strict, Shield asks
  about a pending merge. A provider's report after start is evidence only.
  - **Commands.** An unknown top-level `glab` word may be a user alias and
    counts as an unreadable merge. The reader skips the value of `-R` or
    `--repo`. Under `glab mr` only `list`/`ls`, `view`/`show`, `diff`,
    `checkout`, `issues`/`issue`, `approvers`, `note list` and
    `note draft list` count as reads (`comment` aliases `note`). Every
    other subcommand counts as a write. `merge`/`accept` counts as both
    merge and auto-merge because glab can enable auto-merge when a pipeline
    exists. With `--auto-merge=false` or `--when-pipeline-succeeds=false`
    it counts only as merge. `create`/`new` with `--auto-merge` enables
    auto-merge. With `--push`, or `--fill` unless `--push=false`, it also
    pushes the named source or current branch under the existing branch
    rules. `glab mr rebase` counts as a plain force-push and a merge-request
    write. `glab stack sync` counts as a plain force-push with an unreadable
    target and a merge-request write. Other stack commands are local.
  - **API.** A `glab api` call writes with POST, PUT, PATCH or DELETE,
    or when it supplies fields, a form or an input with no explicit method.
    On a write the reader fills `--placeholder` values
    and decodes the endpoint. An unreadable endpoint or unresolved custom
    placeholder counts as an unreadable merge, unless the endpoint as written
    is a merge request's rebase. Writes under `merge_requests`
    and `merge_trains` count as merge-request writes. Both
    `merge_requests/N/merge` and `merge_trains/merge_requests/N` count as
    merges, and `merge_requests/N/rebase` as a plain force-push too. In
    GraphQL, `mergeRequestAccept` merges, other merge-request
    mutations and note creations or updates write, and an unreadable body
    counts as an unreadable merge. Other readable mutations are outside
    this merge-request policy.
  - **Quick actions and push options.** GitLab can merge from a line such
    as `/merge`. A quick-action line in note or description text, including
    on create or in an API write, counts as both merge and auto-merge. A
    `/rebase` line is the exception: it counts as a plain force-push, and as a
    merge only when another quick action stands beside it.
    Unreadable text from a file, template, editor, stdin or expansion counts
    as an unreadable merge. The reader cannot see commit text supplied by
    `--fill` or `--fill-description`. On any forge, `git push` options supplied with `-o`,
    `--push-option` or `git -c push.pushOption=…` count as writes for
    `merge_request.*` and `mr.*`. The `auto_merge` and
    `merge_when_pipeline_succeeds` options count as auto-merge, quick
    actions in a title or description count as possible merges, and an
    unreadable option counts as an unreadable merge. The command reader
    cannot see options already set in Git config or through `GIT_CONFIG_*`
    environment variables.
  - **Linking.** Only a [confirmed glab create](runtime-claude.md#gitlab-merge-request-references)
    can link the thread. Other shell and connector changes remain subject
    to the merge rules regardless of linking.

At Guarded and Reviewed a known gap remains: a checkout agent's shell can
reach forge credentials today, and an approved command outside Claude's
sandbox does so by design. (At Full access no runtime is sandboxed,
so a command can use the host's forge command-line login and Git credential
helper; that reach is the person's choice at that level, as above.) Under
Codex's prompting postures, a shell command the person approves escalates out of
Codex's `read-only` sandbox with the same reach. Claude's prompting postures
run each command inside the runtime's own sandbox, which denies reads outside
the project root (so `~/.config/gh` and `~/.ssh` are out of reach); whether a
Keychain-backed credential helper is reachable there has not been measured.
A command may leave that sandbox the way Claude Code lets it on its own
(`dangerouslyDisableSandbox`), and every such command asks first at Guarded
and Accept edits and goes to the reviewer at Reviewed, is journaled as
unsandboxed, and is refused in Plan (maintainer decision, 2026-11-14); once
allowed it has the same reach as an approved Codex escalation.
A push or pull-request change made through that gap is journaled as a
forge change where Octant sees the command (above), but none of the rules
above can be enforced after it starts. The pre-action refusals above cover
only recognizable commands Octant executes or receives as pending approval
calls, and below Full access they are now asks rather than refusals for a
provider runtime. Provider-reviewer decisions and Full access tool-start observations
are records, not consent or pre-action enforcement. Arbitrary scripts,
aliases, expansions and commands that a runtime does not report cannot be
classified reliably by this command reader. Complete confinement of those
provider paths at Guarded and Reviewed remains unsupported.

**Pull-request merge.** A person merges one open pull request from its review
(`POST /api/code/project-pull-requests/merge`). Beside it, the person may turn
on **Merge when ready** and **Auto-fix** for a checkout thread's pull request
(rules after these). The merge rules:

- **Who.** For GitLab the window, Full pairing and agent rules above apply.
  On GitHub a person can merge a single pull request or a whole stack from
  any of their windows, phone or web client. A checkout thread can merge with
  the person's permission as above. A `local-window` principal or a paired
  phone or web client can merge one pull request
  (`POST /api/code/project-pull-requests/merge`) or a whole stack in one
  step (`/merge-stack`). The agent uses the pull-request tool.
  A paired client must send `confirmed: true` for the head
  it reviewed, and the server then reads the repository's required checks and
  refuses unless they pass (`checks-not-passing`, or `checks-unknown` when
  they cannot be read). The local window's confirmed merge sends the same
  confirmation. No provider, plugin, routine or peer host reaches the
  routes. Merge when ready from a paired device is built, under its own rule
  below. An agent's merge on a Project setting or routine is built, under the
  merge rules above. A paired client's merge needs no unlock: the authenticated device is the person, and the reviewed-head confirmation and
  the required-checks gate are the whole of the check (maintainer decision,
  2026-11-12). Built: a device the host's own person paired at Full access
  merges as a local window does. No other
  device can merge: the merge routes are in no remote action catalogue, so the host
  refuses an unproved device or one below Full. The same merge sent as a checkout operation is refused from it too,
  where **Agents may merge** used to let it through (2026-12-28). Peer hosts never
  merge on a person's behalf. A client that reaches an older computer asking for an
  unlock says so in one sentence and merges nothing.
- **Stack.** The command lists one to ten pull requests bottom first, each
  with the head the person reviewed. The server reads every one first and
  refuses the stack whole unless each is open and each base is the head
  branch of the one before it (`not-a-chain`, `duplicate`, `too-long`,
  `unreadable`), each head is the one the command names (`stale`), and the
  bottom lands on the branch the command names, when it names one
  (`base-changed`). It then merges one at a time through the same path as a
  single merge, each held to that branch as well as to its head, because a
  changed base moves no commit. A layer is pointed at the destination before its
  merge; GitHub then says its mergeability is unknown for a moment, which the
  merge refuses, so the host waits for the answer within a bound. A layer counts
  as merged only when the forge shows it merged: one GitHub took but holds in a
  merge queue stops the stack (`not-landed`) before the next is touched. It stops
  at the first that does not merge, answering what landed, why it stopped, and
  the branch that layer is now based on: it is not pointed back, because the
  layer below has landed and its old base would strand it. The review's Merge
  stack sends the heads and the branch its confirmation read and named
  ([Workspace](workspace-presentation.md#pull-requests-and-issues)).
- **Rebase a stack.** On GitHub **Rebase stack** is offered on every layer
  of a stack's review (`POST /api/code/project-pull-requests/rebase-stack`).
  It reads every layer again and opens an inline confirmation naming each
  head and the branch the bottom is rebased onto; nothing runs until the
  person chooses Confirm stack rebase, which sends `confirmed: true`, the
  base branch, and every layer's number and head, bottom first, with no
  layer cap. A draft or a layer that conflicts with its base may be rebased.
  - **Who.** Only the person: a local window, or a device the host's own
    person paired at Full access. Any other device is refused before the
    service runs (hard line: authority is checked on the host). Not built for
    agents: this is a window action only, no agent tool sends it, and an
    agent-grant session is refused; an agent rebases its own branch in the
    shell and replaces it on the remote with `force-push`, which asks unless the Project lets agents replace their own branch and the thread put it there. Not built for server Projects, which
    answer `unavailable`.
  - **What a stack is.** A line of open pull requests, bottom first, each based
    on the head branch of the one below, on the named base, with the
    repository's default branch as the trunk under the bottom, never a layer:
    a layer whose head is the default branch makes it `not-a-chain`. Every
    layer except the top lives in the base repository, since a pull request's
    base is always a branch of the base repository; a fork head below the top
    makes it `not-a-chain`. The base remote's `HEAD` naming a layer's branch
    settles that the layer is the default branch; anything else asks GitHub,
    because that `HEAD` is only what the remote said at clone time and stays
    behind a rename. When GitHub does not answer, the stack is `unreadable`,
    since the host could not tell whether a layer is the trunk;
    like the checks below, that keeps the push matching what the person
    confirmed. An open pull request outside the stack based on a layer's
    branch is no refusal: the confirmation names it, since the rebase moves
    its base.
  - **Checks first.** As for a stack merge, every pull request must be
    authorized for the Project, open, at the head the person confirmed
    (`stale`), one chain (`not-a-chain`, `duplicate`), and on the named base
    (`base-changed`). These are no policy: they keep the push matching what
    the person confirmed. A fork's head counts only when its pull request
    lets the base repository's maintainers push, or the person can write to
    the fork; otherwise `head-not-pushable` refuses the whole stack, which
    only GitHub's own answer gives: that the person cannot push, or that it
    will not show them the fork at all. When GitHub could not be asked, the
    answer is `push-permission-unreadable`, to try again.
  - **How it runs.** The host fetches the base and every head into temporary
    `refs/octant/stack-rebase/…` refs (a fetch through a named remote also
    updates that remote's tracking refs, as any fetch does; no local branch
    moves) and rebases each layer onto the one below in a scratch worktree
    under its own data folder, never in a thread's checkout. A conflict
    pushes nothing and names the layer and up to 20 paths. Otherwise every
    layer is pushed with `--force-with-lease` on the head that was read, in
    one `git push --atomic` per repository the heads live in, the base
    repository first; a fork is pushed to its own remote when the Project
    names one, else to the fork's address in the form the base remote uses.
    Within a repository every layer moves or none.
  - **Hooks off.** Repository hooks do not run for the rebase or its push:
    the scratch worktree is not the person's checkout, so hooks written for
    that checkout (installs, test runs) would fail or act on the wrong tree.
    A `pre-push` check the person relies on runs when they push from their
    own checkout.
  - **A push that stops.** The journal records the planned push before it
    starts. The push is not stopped when the request is (a closed window),
    and when it fails or runs past its time limit the host reads what the
    remote now holds for every branch (`git ls-remote`) and reports, and
    journals, only the layers that really moved (`push-refused`, naming any
    layer whose branch could not be read back as unconfirmed, and any thread
    checkout on a moved branch as diverged). The scratch worktree and refs
    are removed in every outcome, and swept when the host starts after
    stopping mid-run.
  - **Thread checkouts.** A checkout on one of those branches is never reset;
    the answer names it as diverged, for the person to reset to the pushed
    head or rebase onto it; Pull refuses it, since it fast-forwards only.
  - **Which Git.** Host Git with the person's configuration and prompts off;
    confined Git, with the person's profile as committer, when the Project's
    Strict is on. Octant gives Git no credential of its own. Host Git keeps
    `commit.gpgSign`, so a person who signs commits is asked by their signing
    tool for each rewritten commit; a prompt left unanswered runs into the
    time limit. Confined Git reads no global configuration and writes
    unsigned commits, so a repository rule that requires signed commits
    refuses the push.
  - **Bounds.** One rebase per repository at a time (`busy`), which keeps
    each journaled force-push's old and new heads true (hard line: the
    journal records every force-push, with who allowed it). Two minutes per
    Git command, so a fetch or rebase that hangs ends (`timed-out`, nothing
    pushed); at the push the limit is always followed by the read-back above.
    Outcomes are `rebased`, `up-to-date`, `refused`, `conflict`,
    `push-refused`, `timed-out`, `unavailable`, and `busy`.
  - **Journal.** Every attempt that passes authorization appends
    `checkout.project-pull-request-stack-rebase-recorded@1` on its own aggregate,
    read by no projection: the Project, repository, base branch and tip, each
    layer's number, head repository, branch, and old and new head, the result,
    and the actor (the person, or the device paired as the person). A run
    that reaches the push writes two: `pushing` with the planned heads just
    before the push, then how it ended.
- **Confirmation.** The review enables Merge only for a fresh, unambiguous,
  open, mergeable observation. A check or a review that speaks against it never
  disables Merge; the reason is given with it ([Tool
  lifecycles](workspace-tool-lifecycles.md)). Merge opens an inline confirmation
  that names the reviewed head and focuses Cancel; nothing merges until the
  person confirms. The confirm button names the act and its request, Merge #13
  (GitLab: Merge !13), wherever it is asked, the phone included. Turning Merge
  when ready on asks the same way, and its confirm button says Merge when ready;
  turning it off is immediate.
- **The phone.** The [phone review](mobile-maturity.md) refreshes the
  pull or merge request before confirmation. The person confirms the
  method and the reviewed commit. A change to the head requires a fresh
  review. Confirm sends `confirmed: true` for that head and the host applies
  the checks above. Turning off Merge when ready needs no confirmation.
  The phone also supports comments, replies, review, close and reopen.
  GitHub label edits stay GitHub-only.
- **Server checks before the effect.** The command names the Project, the
  repository, the number, a method (merge, squash, or rebase), and the head SHA
  the person reviewed. The server refuses unless that Project is connected on
  this window and resolves to exactly that repository on its GitHub host, and
  refuses while that host's access is revoked. It then re-reads the pull request and refuses
  `not-open`, `not-mergeable`, or `stale` (head moved), and passes
  `--match-head-commit` so GitHub also refuses a head that moves in between.
- **Project login.** A local window can save one GitHub host and login for a
  checkout Project under **Settings → GitHub login** on the Project's page. Opening the picker
  checks the live binding and delivery repository. Only HTTPS, keyring-backed
  logins on that exact host that can read the repository qualify. Prefer the
  active login if it qualifies. Preselection leaves the Project unchanged
  until the person chooses **Use login**. Saving rechecks the login, access,
  Project version and window authority. **Use CLI default** clears the choice
  even offline. Existing Projects without a choice keep the CLI default.
  Only the host and login enter the Project journal and its projection.
- **Using the choice.** Resolve the login from the authorized Project or
  thread for each GitHub pull request read, write, review, check and watch,
  including agent calls. Recheck the Project choice before each command,
  including a write after a permission or ownership check. If the host, login
  or use of the CLI default changes, stop the remaining commands.
  Keep concurrent observations separate across logins.
  Give `gh` a private temporary `GH_CONFIG_DIR` naming only the host, HTTPS
  protocol and user. Verify the viewer before use, even for the currently
  active login, because a missing keyring entry can otherwise select a
  different user. Remove the directory when the operation ends. Never run
  `gh auth switch` or request a token. If the saved login is signed out or
  unavailable, say so for that Project and refuse the call. Falling back
  could post a review or merge as another person. Other Projects on the same
  host keep their own access. The choice grants no new repository, tool,
  approval or execution rights.
- **Changes of login.** Changing or clearing a Project login invalidates its
  cached pull requests and reads still in flight. Other Projects keep their
  background refreshes. A confirmed sign-out on a list or detail read also
  removes that login's cached rows and diffs before any other refresh.
  Save the Project login alongside cached rows so a restart cannot expose
  them to another login.
  Discard older snapshots without this information and repopulate the list
  on refresh. A timeout or rate limit leaves the saved login and cached
  data intact. Only confirmed loss of access marks the login signed out.
- **Credential.** The host's installed `gh` CLI with its own stored login for
  the repository's GitHub host. Octant stores no GitHub token for pull request work. The four ambient
  token variables (`GH_TOKEN`, `GITHUB_TOKEN`, `GH_ENTERPRISE_TOKEN`, and
  `GITHUB_ENTERPRISE_TOKEN`) are stripped, as are `GH_HOST` and `GH_REPO`, and
  prompts are disabled. An ambient token hides none of `gh`'s stored profiles.
  Every command then names its host itself; for an active Enterprise profile,
  `prepareGhProfileEnvironment` sets `GH_HOST` to that host again.
- **Record.** Every attempt that reaches the server merge path appends one
  `checkout.project-pull-request-merge-recorded@1` event, as its own aggregate,
  before the outcome returns: the local user as actor, the Project, the
  repository, the number, the method, the approved head SHA, and the result
  (merged, refused with its reason, unavailable with its reason, or failed as
  `aborted` or `error` when the merge call throws and the effect is unknown;
  the error is rethrown and its text is never journaled). The payload carries
  no credential, title, or body, and no projection reads it;
  it is Octant's own record beside GitHub's history. A failed local append
  fails the request even when GitHub already merged; the next refresh still
  observes Merged. The outcome also drops the cached detail and list rows. A
  thread linked to the pull request reaches Done only through the ordinary
  observed-state rule, never from this record.

**The person's pull-request actions.** `POST /api/code/project-pull-requests/actions`
accepts adding or removing labels, a comment, a reply in one review thread,
approval, requesting changes, a comment-only review (`review-comment`),
`edit`, `request-reviewers`, `react`, close or reopen for a pull request in
the repository a Project binds. The
person's click is the approval, at a local window or a device the host's own person paired (maintainer decision, 2026-11-12; the service refuses any other caller as `not-authorized`). It
refuses unless the Project is connected on this window and resolves to
exactly that repository on its GitHub host, and while that host's access is
revoked. A
label the repository lacks is `label-not-found`, never created; reopening a
merged pull request is refused as `merged`; the branch is never deleted. An
approval or a request for changes names the head the person read
(`headSha`): the host reads the pull request first and refuses `stale` when
the head moved and `not-open` or `merged` when it is not open, and the review
is recorded through GitHub's review API against that commit. GitHub accepts a
review for an older commit rather than refusing it, so the host reads the pull
request again after the post and answers `stale` instead of `done` if the head
moved in between; the review then stays on the commit the person read. A request for changes
needs a note or at least one line comment; an approval may carry a note and
line comments, and a comment-only review carries one or more line comments and
an optional note. Line comments are anchored to the same `headSha`: when the
head had already moved, the whole review is refused `stale` and nothing is
posted, and a review that races a push may land on the older commit and still
answer `stale`, with its line comments already on GitHub. GitHub refuses a review of the
person's own pull request, which Octant reports as `own-pull-request`. No agent
or routine reaches this route; an agent's review goes through its own
pull-request tool under the rule in "Merging on the person's say". A device
the host's own person paired at Full acts here as a local window does and is
journaled as that device; a device paired below Full, an unproved device
and an agent grant are refused before anything decodes. Every attempt that reaches
the server appends `checkout.project-pull-request-action-recorded@1` as its own
aggregate before the answer returns: the local user, the Project, the
repository, the number, the action, the label names, the length of a comment
(never its text), and the result.

**The person's issue answers** (maintainer request, 2026-12-26). `POST
/api/issues/actions` takes one answer to a GitHub or Linear issue, and `POST
/api/issues/action-context` reads what the person's controls may name on one:
its labels, people and, on Linear, its team's statuses. The phone offers them
on an open issue; the computer's own issue browsers stay read-only.

- **Actions.** On GitHub `comment`, `close` (completed or not planned),
  `reopen`, `labels`, `assignees` and `create`. On Linear `comment`,
  `set-state`, `labels`, `assign` and `create`. Nothing else decodes. One label
  or assignee change adds and removes at most ten. A comment is at most 16 KiB
  on GitHub and 4 KiB on Linear, a new issue's description 16 KiB and its title
  256 characters.
- **Who.** The person's tap is the approval, so only a local window or a device
  the host's own person paired at Full gets past the route. A device below
  Full, an unproved device and an agent grant are refused before anything
  decodes. Agents keep their own narrower rule under Issue writes below.
  An answer goes on when the phone's connection drops. The host asks before
  each thing it sends whether that device may still answer, so one revoked
  while the issue was being read is refused `not-authorized` with nothing sent.
- **Which account.** GitHub goes through the host's active github.com `gh`
  login, which its issue pages are read with, and needs the GitHub integration
  on. Linear goes through the connected account the issue was read with, and
  needs its `write` scope. Any repository or team that account reaches can be
  answered; no Project has to bind it.
- **Checked first.** Before a GitHub write the host reads the repository and
  the issue with that account. An archived repository, a locked conversation
  without write access, issues turned off, a number that is a pull request, an
  issue moved to another repository, a missing label or person, and labels or
  assignees without triage access are each refused by name with nothing sent. A
  label is never created. What the person wrote goes to `gh` as JSON on
  standard input, never as an argument.
- **Once.** Every request carries an id the client makes. The host journals
  `issue.action-started@1` before it sends anything and
  `issue.action-settled@1` with the outcome, under an aggregate of that id. The
  same request again gets the first outcome back, or waits for it while it
  runs. The same id with other content is refused `request-reused`. An answer
  GitHub or Linear may have applied without saying so is `unconfirmed`, also
  after a restart, and is never sent again by the host. The records name the
  issue, the action, the labels and people, and the length of any text, never
  the text itself; they carry the window or device as actor.
- **Afterwards.** The host drops its cached issue pages of that repository, so
  the next read shows the change.
- **An older host** has no such route and answers 404. The phone then still
  reads issues and says that Octant on that computer needs an update before it
  can answer them.

GitLab and Jira have no issue reading on the host, so neither is offered.

**Redraft description** appears in Description for open or draft GitHub
pull requests the person opened with Create from a linked thread's primary
checkout. The pane needs the recorded opener, the reviewed head commit,
a body hash or update timestamp, and both draft and edit actions. It uses
the first eligible linked thread.
Pull requests opened by an agent, outside Octant or before opener recording are
not offered it.

Each press runs `draft-git-text` once as a read on that thread. The checkout
must still be on the reviewed branch at the reviewed commit before any model
call. Both the path list and diff use that commit even if the checkout moves.
The comparison and template use the pull request's current base branch,
including a lower stack layer or a retargeted base. Refreshing to a different
head or base clears the draft.

The draft uses the thread's provider and model in a single-use Plan session
with no tools, at most 24,000 bytes of branch diff, 16 KiB of template,
100 paths, 64 events and 30 seconds. A provider that refuses background
calls cannot draft. No draft runs on open, tab switch, refresh, push or update.

The person compares the current description with an editable draft. **Cancel**
sends nothing. **Replace description** sends only the edited body through
`edit`, guarded by the body hash held when drafting began, or the update
timestamp if the hash was missing. It never sends a title. A stale refusal
asks the person to refresh and redraft. The action record keeps the body
length, never its text.

In the review pane the person can remove a label the pull request has, add one
the repository already has (a free-text label is not offered, because the host
never creates one), comment, reply on each open review thread, and review with
**Approve**, **Request changes** (which needs a note or a line comment) or, once
a line comment is drafted, **Submit review comments**. They can close or reopen
the pull request (none of this is offered once it is closed or merged). On the
desktop the person drafts line comments from the diff with **Comment on
GitHub**: they stay in this window's session storage, keyed by the pull request
and the head they were written on, and the review counts them. A line comment
may span lines only inside one hunk on one side of the
diff, because GitHub refuses a range that leaves the hunk and with it the whole
review; **Comment on GitHub** stays off, with the reason, for a "through" line
outside the hunk. A refused submit keeps the drafts. Only drafts on the current
head count toward the 50-comment cap. A draft written on an older head is
listed as outdated, can be removed, and is never sent. The journal records how
many line comments went, never their text. A comment or reply
says it posts under the person's name. What the controls name comes from
`POST /api/code/project-pull-requests/action-context`, a read-only query with
the same Project check and never journaled:
the pull request's labels, the repository's labels (up to 100), and up to 50
review threads with their id, path, first author, and the start of the first
comment. A local window or a device the host's own person paired at Full
can read it. The host refuses restricted, unproved and agent-grant
sessions before decoding the query.

**Until checks finish.** A local window or the host person's Full pairing
can snooze an active checkout thread for one linked, open GitHub pull request
or GitLab merge request. A fresh list can offer pending checks, including
a pending job beside a failure. A fresh read at the chosen head must
confirm the link, request identity and pending checks before the host
[saves the snooze](thread-data.md#data-lifecycle). The choice grants no
new forge access and changes no watch, baseline or wake budget. It cannot
start a turn, rerun a job or merge.

The existing non-overlapping observation pass runs about once a minute.
It rotates through at most eight check snoozes per pass. Waits for the
same forge, host, repository and number in the batch share one observation,
including a watch or workflow read already planned for that request.
Admission and each group's check observation have a 15-second deadline.
A shared read must finish within the snooze's remaining time. A timeout
leaves the snooze pending and frees the next pass to retry. Recheck the
owner session, checkout access, Project and binding, current link, generation
and request identity before reading and again before waking. Replay makes
no forge calls. A new checkout navigation or bootstrap from an authorized
window or pairing resumes observation for its visible waits.

Wake once on confirmed pass or failure at the chosen head, after pending
checks finish. A different head, a closed or merged request, or a confirmed
lost link ends the snooze with that explanation. A rejection, sign-out,
unavailable check, stale pipeline or incomplete result leaves the wait
unresolved. A GitHub rollup at the 100-row page limit cannot prove completion.
A GitLab placeholder for an unread pipeline cannot prove a pending job.
Manual Wake, replacement, early attention, Settle, Done, archive, a Project
move or rebind and purge all take precedence over a late result.

**Merge when ready and Auto-fix.** A checkout thread's pull request or merge request review
carries two switches (`POST /api/code/project-pull-requests/merge-when-ready` and
`/auto-fix`; `POST /api/code/project-pull-requests/switches` reads them). The
person's click is the approval; nothing else turns either switch on. The
switches show while the request is open. A merged or closed one has none,
except a switch that is still on, so it can be turned off. An
agent turns the forge's auto-merge on only through its `merge` tool with
`auto`, under the merge rule above. Beside them, a
thread's agent may watch its own pull request, which needs no approval
(maintainer decision, 2026-11-05: an agent waiting on
CI or reviewers should be woken, not left polling; maintainer request,
2026-11-12, removed the per-watch approval).

- **The Auto-fix offer.** When a person or agent opens a new GitHub pull
  request from an active checkout thread's own local checkout, **Pull request
  updates** offers Auto-fix once if that thread is its only recorded link
  and Auto-fix is off. Skip existing pull requests, attached or server
  checkouts, archived threads, ignored or ambiguous links and threads with
  an open manual reminder. Never retry a skipped or dismissed offer.
  **Start Auto-fix** enables it for that pull request and thread.
  **Not now** dismisses the offer without changing either switch. Only
  a local window or a device the host person paired at Full shows the
  buttons. There is no shortcut and Enter cannot start Auto-fix. The offer alone
  does not count as waiting for the person, so it is never a card above the
  composer: it stands in the conversation with the turn it belongs to. **Merge
  when ready** can appear alongside it, and the question about Auto-fix then
  comes last, so its answers end the card. A notice for the same pull request
  replaces both.
- **The same offer at the coordinator** (maintainer decision, 2026-12-28). A
  coordinator's transcript ends with the Auto-fix offers its own workers still
  have open. Each names the worker, which it opens, and the pull request, with
  **Start Auto-fix** and **Not now**. Two or more also have **Start Auto-fix for
  all N**, one click that starts them one after another. They are the workers'
  own offers and no new
  ones. Every start names that worker's thread and pull request, and the host
  checks it as it checks a start in the worker's thread. An answer in either place
  answers both. One the host refuses keeps its row with the reason, and the rest
  start. What was started is named until the conversation goes on. The offers
  stand here only in a window on the computer that runs the coordinator; a
  paired browser shows each one in its worker's own thread. There is no shortcut
  and no Enter here either. The list leaves out a
  settled worker, a pull request that is merged or closed, and one Auto-fix
  already watches. Nothing tells the coordinator's agent about the offers, and it
  cannot answer one.

- **GitLab Merge when ready.** A local window or the host person's Full
  pairing can use the switch. An agent uses `merge` with `auto` under the merge rule above. Both pin the reviewed
  head and use a permitted method. With none chosen, the switch takes the
  first available of squash, merge and rebase. GitLab may merge immediately
  or wait for the pipeline, approvals, resolved discussions, conflicts,
  changes requested, external checks, blocking requests and the project's
  title, issue, timing, locked-file and security rules. A draft must be
  marked ready before enabling auto-merge. Off a train,
  a required rebase blocks enabling auto-merge because GitLab cannot wait
  for it. Use Merge first to rebase and review the new head. A successful
  response must show the merge request merged or auto-merge on. The author
  and anyone who can merge may cancel. Octant reads the merge request again
  after cancel and reports failure if GitLab left auto-merge on. A confirmed
  cancellation takes precedence until the next detail refresh.
  On a switch read, including a detail refresh, Octant checks each switch it
  believes is on. A merged request records `merged`. If GitLab turned it off
  without a cancel from Octant, the host records `turned-off-by-forge`.
  If a fresh detail at or after that observation shows auto-merge back on,
  the switch shows it on and offers cancellation again.
  Each explicit list refresh checks up to ten recorded enabled requests
  across the Projects and repository paths it refreshed successfully. This
  includes requests that have left the open list. Successive refreshes give
  the remaining requests a turn. An enabled switch also joins the active pass
  below, including after replay. An observation started before a cancellation
  or a new enrollment cannot change the later choice.
- **GitLab watches and repairs.** The host checks active watches, Auto-fix,
  Babysit, Merge when ready and one-shot waits about once a minute. It shares
  observations of the same merge request, bounds a switch read to 15 seconds
  and backs off on rate limits. An idle Project makes no watch requests.
  A watch or CI operation requires a link to the acting thread in its current
  Project. The host checks the resolved GitLab host, full path and number
  and the stable numeric merge request ID before dispatch. It records that
  ID on creation or the first confirmed read of an older link. Closed links
  cannot displace the thread's only verified open request. An ambiguous
  implicit target is refused. A numbered watch
  must match a link. The Guide keeps its GitHub-only resolver. A prompt with
  `until: merged` is a separate, explicitly assigned [one-shot wait](routines.md#wake-ups-a-threads-agent-schedules)
  and needs no switch link. A watch without a prompt uses the ordinary wake
  and lifetime limits below.
  - The normal person, pairing, Plan, wake, typing, approval and repair limits
    apply. A GitHub sign-out has no bearing on GitLab. A GitLab sign-out
    pauses a wait as `gitlab-disconnected`. Ordinary watches and Auto-fix
    need a fresh window after restart. Babysit rechecks the active local
    window or the exact paired session under the same rule as GitHub.
  - The watch reports the head pipeline settling, approval changes, new
    comments, conflicts, a required rebase, blocking manual jobs and the final
    merge or close. Optional manual jobs need no approval. GitLab review notes
    are comments. A new removal system note can report a train exit that
    happened between two reads. A confirmed transition from queued to open
    off the train also counts. The two observations of an exit wake once.
    A failed read, the person's own cancellation and a merge never establish
    a removal. Reasons and all other forge text are outside content.
  - Read the newest 100 notes, including train events. The host excludes the
    signed-in account's own replies using its existing account read. The
    plugin's read scope stays within the project. Check at most 20
    distinct authors per pass through the project's `members/all/:id`.
    Only a verified Developer or higher, or a verified project or group bot,
    can supply feedback for automatic repair. An unknown, unverified or
    excess author stays outside. This protects the [authority boundary](../architecture.md#hard-lines)
    against untrusted input starting repair work. Unresolved outside
    discussions hold readiness for a person.
  - A repair can bring in the target branch by merging it. It cannot rewrite
    pushed history. Babysit hands back the observed commit only on complete
    evidence of an open, non-draft, mergeable request with no blockers,
    outstanding approvals or discussions, passing selected checks, and any
    required label present. All checks requires at least one reported check.
    Missing labels never satisfy a required label. A separate confirmation
    authorizes the merge of that head.
- **Who on GitHub.** A `local-window` principal or a device the host's own
  person paired can turn on Auto-fix. Its route returns 403 to any other
  device session before decoding. Merge when ready accepts a `local-window`
  principal or a paired phone or web client that sends `confirmed: true` for
  the head it reviewed on turning it on (without it the service refuses
  `not-authorized` before reaching the forge); turning it off needs no
  confirmation. The forge itself still waits for the required checks and
  reviews, so the server does not read them. A device's turn-on is journaled
  with `caller: remote-device`. Both refuse unless the Project is connected on
  this window and resolves to exactly that repository on its GitHub host. These
  routes are the person's own controls: no provider, agent tool, plugin, or
  routine can reach them. (An agent's auto-merge, on the person's request or
  under a stored merge choice, goes through the pull-request tool and its rules
  above, and so does its watch, below.)
  Reading the switches needs only that Project check.
- **Merge when ready on GitHub** turns on the forge's own auto-merge with
  `gh pr merge <n> --auto --<method> --match-head-commit <head the person saw>`.
  The host first reads the repository's settings. If it does not allow
  auto-merge it answers `unsupported` (`auto-merge-not-allowed`) and turns
  nothing on. It never imitates auto-merge with a loop of its own. The method
  is the one the person picked in the review, refused as
  `method-not-allowed` when the repository forbids it, or, when none is sent,
  the first the repository allows (squash, merge, rebase). Turning it off runs
  `--disable-auto`. While it is on, the host observes the pull request about
  once a minute and shows what it waits on (checks, reviews, a conflict); it
  records `merged` when the forge merged and `turned-off-by-forge` when the
  forge dropped auto-merge or the pull request closed.
- **Auto-fix** binds the pull request to one checkout thread linked to it (the
  host refuses any other thread as `thread-not-linked`). While it is on, the
  host observes the pull request about once a minute: failed required checks
  (`gh pr checks --required`) with the tail of each failed job's log (at most
  4 KB, four jobs), unresolved and not-outdated review threads (every page of them) with their
  comments, and a merge conflict with the base. On a new failure it wakes the
  thread with one provider turn, through the same host path a routine
  follow-up takes, so the thread's own access level and approvals apply. The
  turn states Octant's rules first (never force-push, never rewrite pushed
  history, never skip, delete or weaken tests to make a check pass, and
  merge the base branch instead of rebasing). After a fix the agent
  may reply to the review thread and resolve it with its ordinary tools.
  The forge's text follows inside an outside-content block. Before the turn
  starts the host records `thread.external-content-ingested@1` on the thread
  (label `pull-request-auto-fix`), so the taint rules apply; when that mark is
  refused, no turn is sent.
- **Babysit a pull request.** Choosing `/babysit` ("Babysit a pull request…") in a checkout thread opens its
  linked pull requests. The person selects one and starts Auto-fix with a
  completion rule. With none linked, the dialog offers the thread's own
  **Create pull request**, whose request is linked to the thread. From the Pull
  requests list, a row offers the same controls and a choice of repairing thread
  when several are linked. Until that choice is made the dialog already shows
  the rules, starting waits, and the dialog says that a thread must be chosen
  first. Rules set before the choice carry into it. Both Babysit dialogs open
  with focus on Cancel. The dialog for several, **Babysit multiple…**, says
  before the start that each thread repairs its pull request until it is ready
  to merge, or, from a thread's own `/babysit`, that this thread repairs them
  all. It says why the start waits: a ticked pull request has no thread, or none
  is ticked. A request with one linked thread names it, and each request says
  how its start went. A request no thread is linked to offers **Start a thread
  for #N**: a checkout draft in the request's Project that asks to babysit
  it. Each PR keeps its
  own rules and stop state, including when several belong to the same thread.
  Either surface can start a selection with shared conditions. The host applies
  each start independently and preserves any active owner's rules. The list
  shows the repairing thread and latest blocker or the completed head.
  **Needs me** narrows it to watches with a human gate or a handoff. It handles required checks by default, or every reported
  check if selected (this choice waits for at least one check to report).
  The person can also require a named GitHub label. A
  missing approval or label waits for the person. A branch GitHub requires
  to be up to date receives a follow-up to merge its base. New top-level
  comments and submitted review notes from owners, members, collaborators, or GitHub bot
  accounts go to the same thread for triage once per GitHub ID. An open inline thread from
  another author waits for a person to resolve it. Its comments cannot spend the repair
  budget. Each started turn carrying review feedback, including an inline review thread,
  spends one of the **Turns per pull-request watch** set in Settings for this enrollment,
  counted apart from the thread's own watch, including after restart. When more feedback arrives at the limit, or two consecutive quiet
  polls after a repair see the same head and the same previously handled failures, the watch
  stops and requests a human follow-up in **Needs me**. The host stops babysitting when it
  observes an open, non-draft, mergeable head with passing selected checks, cleared
  repository gates, no current unresolved review threads and the requested label. It
  confirms the head after the detail reads and records completion with a thread follow-up
  naming that head. A thread's open PR follow-up keeps the latest handoff for each
  repository and PR until acknowledged. The overview shows feedback turns used and the
  limit, and names a requested reviewer, code owner or required deployment when GitHub
  supplies the evidence. After a repair or feedback handoff, **Resume** starts a new
  enrollment with its saved rules. Reopening the watch dialog also restores those rules for
  editing. The ready follow-up and overview offer a separate **Merge** action that requires
  the person to confirm the recorded head and method. The host checks the head and merge
  requirements again.
- **Auto-fix limits.** A failure is a check name, a review thread id, or the
  base conflict. Each started wake spends one attempt on every failure it
  carried; at most three attempts per failure, or the number in Settings ›
  Limits ([Octant's own limits become settings](approvals.md#approval-policies); built), after which Auto-fix stops
  (`attempt-limit`) and opens the thread's follow-up marker. The same failures
  on the same head never start a second turn; a wake that started none (the
  thread refused it, or the outside-content mark was refused) is tried again
  on the next pass, spends no attempt, and journals an identical refusal once.
  A wake waits while a turn runs or is
  ambiguous in the thread, while its session compacts, or for a minute after
  the person last typed in its composer (`POST /api/code/composer-activity`,
  sent by the composer at most every fifteen seconds); waiting is shown, never
  journaled. Auto-fix stops when the pull request merges or closes, when the
  thread is archived, completed, or gone, when the Project no longer connects
  the pull request's repository (`authority-lost`), or when the person turns
  it off. The host asks the Project check again before every pass, not only
  at the click; a revoked GitHub login or a thread that no longer links to
  the pull request holds Auto-fix quiet. After restart, babysitting resumes on
  a host pass when a registered local window can authorize the saved Project,
  repository, PR and repairing thread. The host remembers the recovered scope
  and stops the watch if it loses project authority. A host-person-paired device
  can also authorize the watch by opening its controls. Its exact device session
  must remain current, including on a host with no local window. Polling does
  not extend the session. The gateway’s guarded clock determines idle and
  absolute expiry. Expiry or revocation stops the watch.
  Other Auto-fix sessions wait for a window
  to reopen the PR review. Turning it on again starts a fresh attempt count.
- **Watch.** The pull-request tool's `watch` (rules above) binds the
  thread's own open pull request, the one linked to it on the board, to that
  thread; one thread watches a pull request at a time
  (`watched-by-another-thread`). The host checks the Project and the link,
  asks nobody at any level, then reads the pull
  request once and journals what is already true (settled checks, the review
  decision, a conflict, a branch behind its base, a workflow run awaiting
  approval) as the baseline it never wakes for. The baseline holds only what
  that first read reported: a merge state GitHub had not yet worked out (common
  right after a push), or the facts of a second query that failed, are not in
  it, and wake the thread once when they become known. It shares Auto-fix's
  pass, its pauses (a turn running or ambiguous, compaction, a minute after the
  person typed), its outside-content mark (label `pull-request-watch`), and its
  host path for the turn, but it fixes nothing: the turn names the pull
  request and the wake, tells the agent to decide what its task needs under its
  usual rules and how to `unwatch`, and puts everything the forge supplied
  (check names, workflow names, logins, a merge queue removal's reason, review
  and comment text up to 2 KB each) inside the outside-content block. In this
  turn and Auto-fix's, a line of forge text that reads as the block's begin or
  end marker (in any case, spacing, dash character or number of dashes, after
  any character that reads as a line break, with invisible format characters
  ignored) is quoted with `> `, so a comment cannot close the block early and
  pass what follows as Octant's own words. A pass
  reads `gh pr view --json statusCheckRollup,mergeStateStatus,mergeCommit,mergedBy,…`
  (every check on the head, not only required ones) and one GraphQL query for
  the newest 50 reviews and 50 comments, whose bodies `gh`'s own jq cuts before
  they reach the host. Asking `gh pr view` for reviews and comments instead
  would page through the whole history and, past 1 MiB, fail every pass. While
  the pull request is open, a second GraphQL query reads the host's own login,
  the newest 10 merge queue removals, and up to 50 check suites on the head
  with whether each run awaits approval; check suites are ignored when the
  queried last commit is not the head the pass observed. If that query fails,
  the pass still observes everything else, without those facts. A watch skips the required-check,
  review-thread, and log reads it alone does not need.
- **What wakes a watch.** Checks on the head settling (none still running),
  once per head and outcome, passed or failed; the review decision changing
  from the one the thread last heard; a review or a comment posted after the
  watch began, once per id (a pending review is not counted, nor a comment the
  host's own `gh` login wrote, which is the person or the agent under their
  name); a conflict with the base, once per head; the branch falling behind,
  once per head, when GitHub reports merge state `BEHIND` (the base requires
  an up-to-date branch), never while it conflicts or while the state is
  unknown (maintainer decision, 2026-12-07); a workflow run on the head
  waiting for a person's approval (a run held for approval, or one waiting for
  an environment's reviewers), once per head, naming at most 10 workflows and
  saying how many more await; and the
  merge queue removing the pull request after the watch began, once per
  removal, except a removal the host's own `gh` login made or the one the
  queue logs when it merges the pull request (the merge has its own wake).
  Everything new on one pass goes into one turn (at most 32 signals). A wake
  that started no turn is tried again and spends nothing, as for Auto-fix.
  When the pull request merges or closes, nothing else is considered: the
  thread gets one final wake that names the merge commit, base branch and
  merging login, or says it closed without merging, and says the watch has
  ended (it does not ask the agent to `unwatch`); the watch then stops as
  `merged` or `closed`. The final wake is held while a turn runs or the person
  types and retried while it starts no turn. It is skipped when no wake is
  left, when the watch is past its lifetime, and when the thread's own
  pull-request tool call merged it (a plain merge, not auto-merge or a stack)
  or closed it: that call ends the watch as the agent's own `disabled`
  change, because the wake would only tell it what it just did (maintainer
  decision, 2026-12-07). If that call cannot end the watch, the watch stays
  on and the final wake arrives on a later pass. A thread that also has a resume-after-merge wake-up
  gets both turns on a merge.
- **Workflow waits.** An open [Workflow pull-request wait](workflows.md#pull-request-waits)
  requests read-only observation through this same tick. The host checks the
  Workflow's authority independently from the switches and observes a canonical
  target once per tick with the fields those authorized readers need. Each
  Project keeps its own grant, thread, check scope and required label. A single
  observation can require several forge calls to read those fields and confirm
  the head. Each waiting run queues receipt and its own authorization check
  before deadline recovery, using the time the observation arrived. A slow
  delivery check does not hold up another run. A wait alone needs no failure
  logs and grants no switch or merge authority. Ending the
  last demand for a demand-only read aborts that read. GitHub
  and GitHub Enterprise use the existing forge port. Other forges can take part
  once their link and observation capabilities are available.
- **Watch limits.** A watch ends when the pull request merges or closes (after
  its final wake, above; a watch already past its lifetime is ended as
  `expired`, with its notice, before the pass reads the pull request, so it
  gets no final wake), when
  the thread is archived, completed, or gone, when the Project no longer
  connects the repository (`authority-lost`), when the agent calls `unwatch`,
  when the person stops it from the thread,
  after ten started wakes (`wake-limit`), or three days after it began
  (`expired`), both settings in Settings › Limits with those defaults
  ([Octant's own limits become settings](approvals.md#approval-policies); built), checked even while nothing vouches for it; the last two open the
  thread's follow-up marker. Three days covers a review round across a weekend
  without leaving a forgotten watch running. Asking again turns nothing new
  on; after a stop it starts a fresh budget. Known gap: the vouching window is
  not journaled, because window ids do not outlive the process, so after a
  host restart a watch stays quiet, with its clock still running, until a
  window shows the pull request's review or the thread's agent asks to watch
  it again from a window that may act on it.
- **What a thread waits on.** `GET /api/thread-waits?mode=<work|code>&threadId=<id>`
  lists everything an idle folder or checkout thread still waits on, to a window or
  the host person's own paired device that may open the thread (maintainer
  decision, 2026-11-26): live background tasks kept past the last turn (each
  marked `stoppable` only where the driver reports it can stop that task
  alone), checkout pull-request waits (the agent's own watch and the Auto-fix or
  babysitting this thread repairs, read through the separable pull-request
  port), pending or missed wake-ups, and working subagents (managed runs in
  `queued`/`starting`/`running`, an agent started from a side task among them,
  provider-started children observed since the host started, and threads a
  side task started before side tasks ran as agents whose turn is working). It
  reads local state only: no forge call, no new journal event shapes, and
  unlike a pull request's own view it vouches for nothing. A pull-request wait
  reads paused while no window vouches for it, while GitHub access is revoked
  (read from local state, so it shows before the next pass), or after a pass
  could not read or wake it, until a pass can again; the last two name their
  reason, and the vouch is kept so the wait resumes by itself. Each watch and
  Auto-fix is judged on its own: one whose thread lost its link does not pause
  the other on the same pull request. A switch that is off holds no pause. When
  a window vouches again for a wait nothing vouched for, the host raises the
  thread follow-up notice, because nothing is journaled. A settled or archived
  thread lists nothing. The same aggregator projects the earliest start across
  all four kinds as `waitingSince` on folder and checkout navigation rows (omitted
  while a turn runs or waits on the person, or when the thread is settled or
  archived). `POST /api/thread-waits/commands` runs person-only actions on one
  thread's own waits (`stop-live-tasks`, `stop-live-task` where the driver
  supports stopping one task alone, `stop-pull-request-wait`, `cancel-wakeup`,
  `run-missed-wakeup`, and `stop-subagent` for managed runs only): windows that
  cannot open the thread, non-person callers (agents, routines, unproved
  devices), and cross-thread targets are refused. Stopping a pull-request wait
  only takes reach away, asks the forge and the Project nothing, checks that
  the thread owns the wait and its start timestamp, and journals the existing
  `disabled` change with the person or paired device as actor. The earlier
  checkout-only `/api/code-thread-waits` and `/api/code-thread-waits/stop` routes
  remain alongside the unified routes for older clients
  ([Thread view: Background work](thread-view.md#background-work)).
- **Watch reach.** GitHub is a separable integration
  ([Plugin boundaries](plugin-boundaries.md#plugin-boundaries-and-remaining-extraction)), so the
  checkout runtime and its pull-request tool hold only a watch port (`watch`,
  `unwatch`, and the outcomes above), never the switch service. The server's
  composition root binds that port to the switch service, which also wakes
  the thread through the runtime's follow-up path; an extracted GitHub package
  satisfies the same port, and moving the switch service behind it is
  separate extraction work.
- **GitLab CI logs and job retries.** These operations use the same thread
  tool and permissions as GitHub CI. No new person-facing CI route is exposed.
  `ci-logs` returns redacted tails of failed jobs on the current head, within
  the requested line count and 32 KiB total. Octant requests the last bytes
  using the job's reported trace size. If GitLab sends the whole trace, the
  host streams it once and retains only the tail. A missing size or a response
  larger than the reported size makes that log unavailable. The host drops a
  potentially incomplete first line and redacts before exposing trace bytes to
  the adapter and again before returning them. Reading logs marks the thread
  as having read outside content.
  `ci-rerun` plans only failed jobs by ID, optionally by exact name. Under
  Strict below Full access the confirmation names the request, head and jobs.
  The host rechecks the Project and link after confirmation and verifies
  the merge request identity, head, pipeline and job IDs before writing.
  A replaced pipeline, even with the same commit, cannot spend the approval.
  The only write is a bodyless job retry. No pipeline retry or new inputs
  are admitted. A fork or train pipeline runs different code or under
  different authority. The [authority and data integrity rules](../architecture.md#hard-lines)
  exclude both and bound the cost of retries to three jobs per pipeline,
  counting earlier attempts. Incomplete retry history and plans larger than
  the remaining allowance are refused before writing. A later failure reports
  which retries actually started.
- **GitHub CI logs and reruns.** The pull-request tool's `ci-logs` and `ci-rerun`
  reach only the thread's own linked pull request, resolved and authorized by
  the host exactly as for a watch (an archived or completed thread is
  refused), through a second port (`PullRequestCiPort`) the composition root
  binds to the switch service (maintainer decision, 2026-11-26). Every read
  compares the pull request's node id with the link's and refuses a number
  that now names another pull request. `ci-logs` reads every check on the
  current head with `gh pr checks --json` (added in GitHub CLI 2.50.0;
  `ghAuthenticationPort` requires GitHub CLI 2.81.0 or newer so both
  `gh auth status --json hosts` and `gh pr checks --json` are supported); only a check whose link is a job in the
  same repository's Actions counts as one, and only when its run's head is
  the current head and the run lists that job (anything else is reported as
  an outside service's check or another commit's: a commit status may pair
  the head's run with any job of the repository). For each such failed job (at most four per read, or
  the one named) it reads `gh run view --job <id> --log-failed`, keeping a
  rolling 256 KB tail, so a log past `gh`'s 1 MiB output limit still yields
  its end (a cancelled job with no failed step gives its whole log instead),
  then the last `tailLines` lines (1 to 2,000, 200 by default)
  within 32 KB in all, with the host's secret redaction applied. A check with
  no log says why: still running (`gh` gives no job's log until its whole
  run finishes), expired (GitHub's 410), not an Actions
  job, another commit's, or passed. Check names are flattened to one line.
  `ci-logs` never asks; its result marks the thread as having read outside
  content. `ci-rerun` first plans on the current head: every run must have
  that head's SHA, have finished, and have fewer than three reruns (GitHub's
  own run attempt counts them, so the cap survives a restart and counts
  reruns started elsewhere). The cap is read per workflow run, a deliberate
  narrow reading of "three per check per head" (maintainer decision,
  2026-11-26): every rerun of any check in a run raises that run's attempt,
  so a run holding several checks can reach the cap before each check has
  had three reruns of its own. Counting per job would need a journal event
  or a read of every attempt's jobs, and the stricter cap fails closed. Under
  Strict below Full access the person is then asked with the pull request,
  head and checks named; Full access and outside Strict do not ask (maintainer decision, 2026-12-07). After the answer the forge reads
  the pull request and every planned run again and refuses a superseded
  head, a run that has started meanwhile, one that reached the limit, or
  one whose attempt changed since the plan (someone else reran it, so the
  jobs `--failed` would rerun are not the ones the approval named), so two
  approvals asked at once start at most one rerun past it; then it runs
  `gh run rerun <run> --failed`, or `gh run rerun --job <id>` for one named
  check. A named check that two workflows share reruns each failed job of
  that name, never whichever GitHub listed first. Plan refuses both. A rerun adds no event of its own: the tool call
  and any approval are journaled on the thread.
- **Record.** Every switch change and every wake appends one event on the
  `code-project-pull-request-switches` aggregate type, each its own aggregate:
  `checkout.project-pull-request-merge-when-ready-recorded@1` (enabled with method
  and head, disabled, merged, turned off by the forge),
  `checkout.project-pull-request-auto-fix-recorded@1` (enabled, disabled, woke
  with the head, failure identities, attempt, and whether the turn started,
  was refused, or was never sent because the mark was refused; stopped with
  its reason), and `checkout.project-pull-request-watch-recorded@1` (enabled with
  its baseline signals, disabled, woke with the head, signal identities, wake
  number, and result; stopped with its reason). A merge or close journals
  `woke` with its one `merged` (keyed by the merge commit, or the head when
  GitHub names none) or `closed` signal, then `stopped`; a stop lost between
  the two is repaired on the next pass with no second turn. Signal kinds
  added later (`behind`, `workflow-approval`, `merge-queue-removed`,
  `merged`, `closed`) joined `@1` without a version change; a host built
  before them fails strict decoding while replaying such a journal. The throw
  fails the whole server start: the server prints the `startup-failed` report
  ("Octant could not start the local server.") and exits, and the desktop
  shows "Octant could not start" with Retry and Quit. Retrying fails the same
  way until a build that knows the new kinds runs again; nothing is rewritten.
  Clicks are journaled as the
  local user, a watch's enabled and disabled as the thread's agent (an `agent`
  actor naming its provider instance and thread), observations as the host. Payloads carry no log, comment, or credential text. The host rebuilds
  both switches, every attempt count, and every watch's baseline, seen signals,
  and wake count by replaying these events on start.
- **Host-local.** The observation runs in the Octant server only while a
  switch or a watch is on, through the host's `gh` login. It is not a routine
  and needs no hosted service; a stopped host observes nothing.

**Second-model pull request reviewer.** Octant ships a bundled, switchable
first-party pull request reviewer plugin (`pull-request-reviewer`, component
`second-model-pull-request-reviewer`, registered under
`octant/second-model-pull-request-reviewer`) built strictly on top of the
`@octant/plugin-api/pull-request-reviewer` and
`@octant/plugin-host/pull-request-reviewers` seams.

- **Settings and authority.** Off by default. Turned on per checkout Project in the
  Project overview (`POST /api/code/pull-request-reviews/project`), with a
  per-thread override in checkout thread Environment
  (`POST /api/code/pull-request-reviews/thread`). The reviewer route specifies
  provider instance, model, and optional effort; the picker suggests providers
  different from the worker while still allowing the same provider, and carries
  **no default model** (review stays off and refuses `no-route-configured` until
  a model is explicitly picked). **Post findings as a PR comment** is a
  per-Project opt-in, off by default; **Send blocking findings to the worker**
  is a per-PR opt-in on the pull request review surface
  (`POST /api/code/pull-request-reviews/pr`), off by default. Every mutation
  requires `principalActsAsHostPerson` (a local window or a device the host's
  own person paired); unproved and restricted devices are refused 403
  server-side. Every setting change and run record is journaled with
  `eventActorForPrincipal` on `pull-request-review-*` aggregates and rebuilt by
  replay on restart. Per-PR hand-back settings, review runs, and review guides
  are keyed by the linked pull request's GitHub node ID when known (with safe
  replay fallback for pre-node-ID coordinate keys and live adoption of merged
  duplicate links), so repository renames and owner transfers preserve them
  while distinct pull requests reusing an old repository name never share them;
  client requests never supply an authoritative node ID, and live GitHub head
  and diff reads fail closed when GitHub reports a different node ID.
- **Trigger, read-only gate, and staleness.** Runs at most once per pushed PR
  head SHA (deduplicated across repeated pushes, refreshes, and restarts) after
  the linked checkout thread's worker turn settles. The linked thread is the first
  one working on the pull request; a thread linked only because it read the
  pull request ([Workspace](workspace-presentation.md#sidebar)) is
  passed over, and a pull request with only such threads gets no review. Executes as a host-scope
  (`ROUTINE_HOST_SCOPE_ID`), research-only, read-only review turn at Plan's
  read-only gate (`executionPolicy: "plan"`, zero tools, no child-run tool),
  whatever the parent thread's guardrail level (Full access included): file
  edits, shell writes, Git mutations, forge writes/reviews, and child-run
  spawns are all refused. Bound to the exact PR head SHA it read; if the head
  moves while running, the review settles as `stale`, records no current
  findings, posts no comment, and wakes no worker.
- **Findings, comments, and hand-back.** Recorded findings use the existing
  `CodeReviewFinding` contract with `author.kind = "agent"`, structured
  `provenance.kind = "pull-request-reviewer"` (reviewer id, review id, run id,
  provider instance, model, optional effort, head SHA), severity, file digest,
  and diff anchor; stale anchors stay visible as stale in Review and support
  selection into the existing correction-request draft composer. By default,
  nothing is posted to GitHub and hand-back is the person's own act. When
  **Post findings as a PR comment** is on, the host posts at most one plain
  summary comment for that head via the person's own `gh` login and never
  approves or requests changes. When **Send blocking findings to the worker** is
  on for the PR, blocking (`error`) findings wake the linked thread through
  Auto-fix's wake path after recording an outside-content mark (source label
  `pull-request-review`; a refused mark sends nothing); under Strict, Auto-fix's
  three-attempt cap applies, while outside Strict there is no attempt cap.
- **Spend and unavailable state.** Every review turn counts, at its input plus
  output tokens, toward the parent checkout thread's spend ceiling
  (`SpendCeilingService`), usage ledger
  (`pull-request-review-usage`), and `TurnMetricsStore`. When no reviewer can
  run (`no-route-configured`, `no-account`, `route-refused`, `capacity`,
  `spend-ceiling`, `not-effective`), the host records and the Review pane shows
  the explicit reason and never falls back silently to another model.

**Review guides and Viewed files.** A pull request's review has a Guide, and
each file in it can be marked Viewed (maintainer decision, 2026-11-26).

- **Writer seam.** A guide is written by a `pull-request-guide-writer`
  contribution (`@octant/plugin-api/pull-request-guide-writer` and
  `@octant/plugin-host/pull-request-guide-writers`). Like a reviewer, it gets
  a port with two calls: read the host-verified diff at the head, and run one
  read-only turn at Plan's gate with zero tools in a scratch folder outside the
  Project. It has no checkout, shell, credential or forge token. It only
  proposes stops; the host owns the limits and the journal. Octant bundles one
  switchable first-party writer plugin (`pull-request-guide-writer`, component
  `bundled-pull-request-guide-writer`, id
  `octant/bundled-pull-request-guide-writer`) resolved through
  `@octant/plugin-host` effective activation; installation, trust, and
  enablement remain separate preconditions, discovery grants nothing, and when
  no writer plugin is active every guide run is refused (`not-effective`)
  before asking or billing anything. The run uses the reviewer's host runtime:
  the same diff capture, route inspection, read-only turn, usage record and
  spend ceiling. GitHub stays a separable integration: the guide service
  reaches the thread's own pull request through the pull-request switch
  service's resolver, and Viewed through its own `gh` port.
- **Model and budget.** The guide model is `guideRoute` on the Project's
  pull-request review settings (`pull-request-review.project-settings-updated@1`
  gains the optional field; older events replay unchanged). There is no
  default, and with none picked every start is refused (`no-model`). Each run
  reserves through `spendCeiling.admit` under a linked thread (the agent's own,
  or for the person the first active linked thread; a pull request with none is
  refused), settles at input plus output tokens, and records usage even when the
  provider reports none. One run per link at a time. The diff is cut to the
  review prompt limit with the cut stated in the prompt.
- **Journal and projection.** One `pull-request-guide` aggregate per
  pull-request link: `pull-request-guide.run-started@1` (guide id, link id,
  head, provider and model, who asked, reservation id),
  `pull-request-guide.recorded@1` (guide id, head, stops, usage) and
  `pull-request-guide.run-failed@1` (`no-model`, `spend-ceiling`, `head-stale`,
  `invalid-output`, `cancelled`, `unavailable`). The projection keeps the latest
  guide per link, rebuilt by replay; stale is the guide's head against the head
  the reader shows (the agent's read uses the forge's current head). A guide
  holds at most 30 stops, 8 anchors a stop, a 120-character title and a 1 KB
  "why"; model output over 16 KB is `invalid-output`. Every anchor must name a
  file the diff changes at that head (not a deleted one) and a line range that
  meets a hunk on the head side; others are dropped, and a stop left with none
  stays as unanchored. A push between the start and the record is `head-stale`;
  a head GitHub does not answer for is `unavailable`. A run gives its spend
  reservation back however it ends, a writer that throws included, and
  stopping the agent's turn cancels the run its `guide-write` started. A
  failure shows only for the head it was for. A run cut off by a restart is
  not repeated. A run that leaves no stop (every proposed stop malformed, or
  a diff GitHub did not give) is `invalid-output` and keeps the saved guide.
  The bundled writer reads the bare reply first, then one fence around all
  of it, so a stop that quotes a fenced snippet still parses.
- **Who starts a run.** The person, from a local window
  (`POST /api/code/pull-request-guides/write`). The agent, through the
  pull-request tool's `guide-write` on its own linked pull request: Plan refuses
  it, and under Strict below Full access the person is asked first because
  the run is billed; outside Strict it runs with no card (maintainer decision, 2026-12-07). A paired device reads guides (`/query`, catalogued as a read) and is
  refused 403 on everything else. The agent's `guide` never asks, and its
  result marks the thread as having read outside content.
- **Viewed.** GitHub's `viewerViewedState` for the person, read with
  `files(first:100)` paging (at most 3,000 files) and written with
  `markFileAsViewed` or `unmarkFileAsViewed` on the pull request's node id,
  through the host's `gh api graphql`, from a local window only
  (`/viewed/query`, `/viewed`), after the same pull-request authorization the
  review uses. `DISMISSED` reads as `changed`. Octant stores and journals
  nothing for it: GitHub holds the state, and a write acts under the person's
  GitHub login. Every call names the repository's host with `--hostname`,
  whatever `GH_HOST` says. A mark carries the head the person reviewed and is refused (409,
  `head-moved`) once a push moved it, since GitHub would mark the newer
  file; an unmark is not. A path the host cannot carry (one not in NFC)
  drops that file alone from the list. The Changes panel asks for Viewed
  only once it is open.

**The GitHub plugin switch.** GitHub is a bundled first-party plugin
(component `github-integration`) a person can switch off; it is on by default,
and a missing store row counts as on. Switching it off removes the GitHub
account integration and keeps its data. The server refuses on the effective
state, not the renderer: the GitHub authentication, catalogue and recents
routes, the managed-clone routes, issue context for create-from-issue, and the
`octant_github` read tools all refuse or are absent, and the Canvas export list
no longer binds the GitHub Gist destination, so an export to it is refused as an
unknown destination without a `gh` call. The renderer reads the same effective
state and drops the GitHub Settings section, the Issues destination, the
GitHub tab and repository picker in project creation and the composer, the
create-from-issue and issue-reference entries, and the GitHub cards on the home
screen, and sends no GitHub authentication request. Git, worktrees and the
pull-request plumbing that checkout delivery uses (the pull-request pane and chip,
review, switch and merge actions, the `pull-requests` sidebar destination,
failing-check follow-ups, the board's pull-request join) are not the
integration and stay on with the plugin off. MCP connector catalog entries for
GitHub are separate connectors the person adds, and keep their own sign-in and
activation.

**Reading GitHub (`octant_github`).** A checkout thread's agent reads the
repository its Project delivers to through one read-only family, offered to
checkout threads on a provider that carries app-managed tools while the GitHub
integration is effective and the thread's tool constraints allow it. The host
fixes the repository to the thread's Git binding; no input names a
repository, host, endpoint, or flag, and an input field an operation does not
take is refused rather than ignored.

- **Operations.** `issues`, `pull-requests`, and `projects` list rows (number,
  title, state, author, last update, link) newest first. `issue` reads one
  issue or pull request by number in detail: labels, body, and the newest ten
  comments of its conversation, never review comments or a diff. `search`
  finds issues and pull requests in that repository whose title or body match
  a query of at most 160 characters; the server composes the search, always
  with its own `repo:` qualifier, and keeps only `author:` and `#number` from
  the query's terms, so a search never leaves the repository. `help` returns
  the full usage without reaching GitHub.
- **Bounds.** A page is 1 to 30 rows (20 by default), and a size outside that
  is refused as invalid input rather than clamped; further pages follow an
  opaque cursor bound to the same read. In `issue`, the body is cut to 8 KB and
  each comment to 2 KB, each marked truncated when cut, and `commentsOmitted`
  counts the older comments left out, so a cut is always stated.
- **Authority.** Every call re-checks the thread (same binding, still active),
  its profile's tool constraints, and the GitHub capability for that read on a
  fresh snapshot before anything is read: `issues-read` for `issues`, `issue`,
  and `search`, which go through GitHub's Issues endpoints that serve pull
  requests too, `pull-requests-read` for `pull-requests`, and `projects-read`
  for `projects`. Reads change nothing on GitHub. A successful read is journaled
  as outside content (`github-issues`, `github-pull-requests`,
  `github-projects`, `github-issue`, `github-pull-request`, or
  `github-search`) before the model receives it, and a read that cannot be
  journaled is withheld.
- **Issue writes.** The same family adds `create`, `comment` and `close` (as
  completed) for issues of the delivery repository, and `octant_linear` adds
  `create`, `set-state` and `comment` for issues in the Project's Linear
  scope, linked to the thread or not. The server decides
  before any call, after the same per-call authorization a read gets: Plan
  refuses, Full access writes, and below it the person is asked with the
  whole text unless the Project's Agents may create and update issues is on
  (it is when never set (maintainer decision, 2026-12-07)). Under Strict a new
  or unlinked issue still asks below Full access, and so does any issue once
  the thread has read outside content
  (`decideAgentIssueUpdate`, the pull-request comment rule). Only a window
  on the host or a device the person paired may allow the ask. The tools reach the host's checks and
  writes through one injected port (`LinkedIssueUpdatePort`), never the
  tracker services themselves. The Linear plugin's write operations are
  refused on the client-facing integration route for every client, because
  nothing there says whose act a write is; the person's own issue answers reach
  them only through their own route, which checks that first (maintainer
  request, 2026-12-26). A GitHub write
  needs the GitHub integration effective and first proves triage or push
  permission on the repository;
  a Linear write needs the `write` scope. Each attempt is journaled as
  `tracker.issue-write-recorded@1`, a comment by digest only. When the
  Project's Keep linked issues up to date is on, the host makes the same
  writes at the thread's moments (In Progress, In Review, Done with a merge
  comment) and never moves an issue backwards
  ([Workspace](workspace.md#linked-issues-kept-current)). Merge when
  ready stays the person's act: the thread's follow-up only offers it.

# Browser profiles and extensions

This topic specification owns where a Browser page keeps its cookies and site
data, how a person signs in once and reuses that sign-in, what an agent may do
on a signed-in page, and how browser extensions are installed and enabled.
Architecture owns the boundary: who may open, read, and drive a Browser, and
what an approval covers
([Architecture: security and authority](../architecture.md#security-and-authority)).
Workspace owns the Browser pane
([Workspace: tool lifecycles](workspace-tool-lifecycles.md)). DESIGN.md owns
the controls and the approval card.

Status: profiles, their storage, site approvals, refusals, Settings, cookie
import, and browser extensions (install, per-profile enablement, popups) are
built, including importing an extension from another browser and importing one
site's cookies, and the `chrome.tabs` support for popups and the
`chrome.action.onClicked` event for an extension without a popup page.

## Profiles

A profile is the store a page keeps cookies, local storage, IndexedDB, cache,
and service workers in. The initial three choices keep their behavior, with
additional named account profiles on the same host:

| Profile       | Lives                                           | Shared by                                                        | Survives a restart |
| ------------- | ----------------------------------------------- | ---------------------------------------------------------------- | ------------------ |
| Private       | In memory, one per browsing context             | That page and the tabs it opens                                  | No                 |
| Project       | On disk, one per Work or Code Project           | Every page of that Project, in any thread                        | Yes                |
| Personal      | On disk, one per host                           | Every page that chooses it, in any Project                       | Yes                |
| Named account | On disk, one per host-assigned account identity | Every page that explicitly chooses that account, across Projects | Yes                |

- Private is the initial default. A person can choose a different default for
  their Project pages or explicitly for a Work or Code task, as described below.
  Private remains an isolated, ephemeral context.
- A Project profile is how a team of threads shares one sign-in: sign in to the
  staging site once in that Project's profile, and every thread of the Project
  that opens a page in it is signed in.
- The Personal profile is for sites the person uses across Projects. It is not
  their everyday browser's profile: Octant never opens another browser's profile
  in place. The `existing-profile` profile mode in the Browser contract is
  retired: the schema no longer decodes it, so no caller can ask for it. The one
  way another browser's sign-ins reach Octant is the person's explicit
  [cookie import](#cookie-import) into a stored profile. An
  extension from another browser reaches Octant only as a copy, through
  [Importing from another browser](#importing-from-another-browser).
- Chat has no Browser, so it has no profile. A Chat Project has no Project
  profile.
- The person signs in manually or approves a selected-item brokered fill under
  the [held Browser sign-in boundary](browser-agent-tool.md#asking-the-person-to-sign-in).
  Octant keeps credential references rather than a password vault. Fill and
  submit are separate approvals, and neither proves authentication.

### Named account profiles

A person at a local window creates an account profile in Settings › Browser ›
Named account profiles and gives it a label (1–80 characters, at most 64
per host). The native owner assigns an immutable opaque identity and a separate
persistent partition; labels are display text, never filesystem paths or grants.
The native registry lives beside the host's profile stores, outside the journal
and artifact replica. Profile stores and this registry are not exported or synced.
A host with no native owner or no registered identity refuses, rather than opening
another store or falling back to Private.

A person explicitly selects an account in the existing page or task profile
control. It behaves like Personal for local-person eligibility and reuse across
Projects, while its origin approvals, model binding, extensions, cookies and data
remain separate from Personal and every other account. A name or selected profile
never grants Project access, site access, credential use or delegated authority.
The site prompt resolves the label from the native host and identifies the account;
a missing registry entry cannot mint a profile or an approval. A newly created
profile opens no page and changes no default. Fork/import rules for task defaults
remain unchanged. The shared Browser tool schema advertises `account:<id>`
alongside Private, Project and Personal, including on terminal MCP endpoints;
the selector itself grants no profile or site authority. The agent may select a
named account explicitly or through its selected task default; both paths retain
the same profile and site checks. Existing Private, Project and Personal
arguments retain their behavior.

Sign out and Clear cookies retain the account's identity and label while removing
the confirmed data scope. Existing cookie import and extension enablement are
explicit local actions per account; no Personal grants or enabled extensions carry
across. Multiple account creations serialize their atomic registry replacements.
Missing or invalid native metadata refuses creation/use without removing stores.

### Choosing a profile

- The profile is fixed per page. A new page uses its applicable default, initially
  Private. The person changes
  it from the profile icon after the Browser toolbar's address field
  (Private, Project, Personal and the named accounts on this host). Changing it opens the same address in the chosen
  profile as a new browsing context; the old context closes, and nothing it held
  (cookies, approvals, an agent's binding) carries over. The host turns "Project"
  into the thread's or window's own Project, so a caller cannot name another
  Project's profile.
- Tabs a page opens stay in its profile.
- The control remembers the person's last choice per Project for new pages they
  open. It never changes the profile of a page the agent opens.
- An agent's own new page is Private unless the person explicitly chose a
  **Default browser profile for this task**. That Work or Code thread's
  optional `browserTaskProfile` choice is journaled on the host with the
  thread and survives turns and host restart; absence keeps Private. The
  host resolves Project to the thread's live Project, never another Project
  named by a caller. A fork or new task starts without the choice.
- Only a person, at a local window or a paired device, changes this default
  (maintainer decision, 2026-11-12; server policy admits a person-paired device
  and refuses hub-introduced devices; paired UI follow-up remains). A routine, child, terminal grant, agent, plugin, or imported thread cannot set
  it. It is a default, not a pin: an explicit agent profile request still
  follows the ordinary approval path and does not rewrite the default.
  Selecting a stored profile grants no access; callers that cannot use it are
  refused rather than silently moved to Private.
- Changing the task's default while its shared agent page is open stages a
  replacement at the current address, then saves the versioned choice and
  retires the old page only after creation and live authority checks succeed.
  A failed creation, storage write or concurrent task/page edit closes the
  staged page and keeps the old page and choice. A person handoff must finish
  before switching. The replacement remains the task's shared Browser, not a
  dedicated person-only tab. The task, conversation and composer draft stay;
  page form state is lost, and cookies, snapshots and refs are not copied.
  The new context's model/site/profile binding is revalidated before agent
  reads or actions, under the existing approval policy including a valid
  remembered grant. A new model or authority cannot inherit the old binding.
- The person's own per-Project page preference stays separate. Project and
  Personal profiles still share their store with the same pages described
  above, so signing out affects every page in that profile; a saved task
  default is no sign-in or approval grant.
- The agent may ask to open a page in the
  Private, Project or Personal profile (a `profile` argument on the Browser tool's
  `navigate` operation, honoured only when no page is open). The host decides,
  not the tool argument: the request raises a site approval naming the profile
  unless the person already remembered that (origin, profile) pair, and
  rebinding a page to a different model or authority still asks (see below). A
  page keeps the profile it opened in; the agent changes it only by stopping its
  Browser and opening again, which asks again.
- The thread-less Project Browser (the person's own browser for a Project) uses
  the same control. It has no agent, so no approval applies there.

### Storage

- The desktop app keeps a profile in a persistent Electron partition:
  `persist:octant-profile-personal` and `persist:octant-profile-project-<project id>`.
  A Private page keeps its in-memory `octant-browser-<context id>` partition.
- That partition is the only store a profile has. A profile page opens only in
  the desktop app's native Browser. When the native Browser is not available
  (a host with no desktop app, or the app not running), a profile page is
  refused with `profile-unavailable` rather than opened in a headless page;
  Private pages still fall back to a headless page as they do today.
- Rationale: the host routes each new browsing context to the native or the
  headless runtime and falls back to headless when the native owner is gone. A
  second, headless copy of a profile would hold different cookies from the
  native one, so pages of one "shared" profile would disagree about who is
  signed in. One store, refused elsewhere, keeps the promise exact.
- Profiles are never written inside a Project folder.
- On macOS, Chromium encrypts a persistent profile's cookies with a key it keeps
  in the login keychain. Octant adds no second encryption layer.
- Profiles are declared in the host data map (the desktop app tells the host the
  folder it keeps them in) and listed in Settings › Browser under
  "Browser profiles", each with its size. The size is the space the profile's
  folder occupies; the host never reads a cookie to produce it. The Personal
  profile is always listed; a Project profile is listed once it has a store, by
  the Project's name, or as "A Project that no longer exists" when the Project
  is gone.
- Profiles are never in a thread export, a Canvas share, replica sync, a backup
  Octant makes, or the diagnostics export. A profile holds sign-ins, which are
  credentials.

### Reopening a page a restart took

A restart or crash of the host ends every Browser page, and the person had one
open in a thread's Browser pane. The pane offers it back (maintainer decision,
2026-11-25); the rules for what is recorded and who may reopen are in
[Architecture: Browser sessions](#browser-sessions).

- The thread's Browser pane shows, in place of a page, a line that Octant
  restarted and closed the page the person had open, with **Reopen page** and
  **Dismiss**. If the profile that page was in no longer exists (a named account
  that was removed), the line says so and offers only Dismiss. If the host
  cannot read the profile list just now, the line says the profile could not be
  checked and keeps both controls; the open itself then finds out.
- Reopen page reserves the page for this window or device, moves focus to the
  address field, and shows the start page with that page's profile preselected.
  It opens no page and restores nothing: the person enters an address, and the
  page opens through the ordinary open, which asks for the site in that profile
  as always. The preselection is this thread's choice, kept if the person
  switches threads and back, and never shown in another thread. It never
  changes the task's saved default or the per-Project preference.
- Nothing ends until the reserved open's first address has loaded. A declined
  approval, a failed open, an address that fails to load, a reload, or a page
  that ends before any address loaded leaves the offer: the line says the open
  failed and the offer is still there, and Reopen page reserves it again. The
  first address that loads ends the old record as reopened. A reservation lapses
  after two minutes; the open that names the page then takes it again, or, when
  another window or device holds it now, says so and keeps the address the
  person typed.
  A first load that failed and then came back through the desktop's own Reload is
  not seen by the host as a navigation, so the old record stays: closing that page
  offers the profile again, and Dismiss ends it.
- The offer shows in the thread's Browser wherever it appears: the pane, and a
  dock tab whose saved page is gone or that was just added. A tab beside another
  tab's live page shows no offer and does not take that page.
- Dismiss ends the offer and moves focus to the address field, the start page's
  first control.
- The offer exists only while the thread has no page open. A local window and a
  device the host's own person paired at Full see it; a device paired below
  Full, a restricted device, and a hub-introduced device see no offer and get no
  action. The phone and paired browser add no control of their own.
- Reopen page reserves the page for one window or device at a time and Dismiss
  ends the offer for every window; archiving or deleting the thread ends it
  too. A thread whose mode is switched off or whose Project is archived keeps
  its offer, unseen, until it can open a Browser again. A restart that follows
  an ended offer does not offer it again.

### Signing out and clearing

- The profile control's menu has "Sign out of this profile…". After a
  confirmation it closes every page of that profile and clears all of its
  storage (cookies, storage, cache, service workers). The Settings row has the
  same action.
- Clearing is the person's, at a local window or a paired device (maintainer
  decision, 2026-11-12; server policy admits a person-paired device and refuses
  hub-introduced devices; paired UI follow-up remains), and has two scopes: all of a
  profile's storage (what "Sign out" does) or its cookies alone. The host closes
  the profile's pages, in the server's records and in the desktop app's views,
  before it removes anything, and journals `browser.profile-cleared@1` with the
  profile and the scope. The record names no site, cookie, or count.
- Archiving a Project closes its profile's pages and keeps the profile.
  Purging the Project removes the profile with the Project's other data: its
  pages close, its extensions turn off, and its whole store is cleared, which
  journals the same `browser.profile-cleared@1` as signing out. Without the
  desktop app running there is no store to clear here; the profile then stays
  listed in Settings as a Project that no longer exists, where the person can
  sign out of it.
- Turning a mode off closes its Projects' profile pages and keeps the profiles.
- Full clearing (`scope: "all"`) and Project purge also clear that profile's
  profile-scoped [passkey](#passkeys) metadata (`session.clearAuthCache`, the
  partition's Touch ID `metadata_secret` in `<partition>/Preferences`, and any
  profile-scoped entry in Octant's Keychain access group when available),
  leaving sibling profiles and the person's system Safari/Chrome passkeys
  untouched. Cleanup is idempotent and records its outcome (`cleared`,
  `not-applicable`, `unavailable`, or `partial-failure`) on
  `browser.profile-cleared@1` without failing deletion or leaving dangling
  Octant metadata when a platform passkey API is unavailable. Cookie-only
  clearing (`scope: "cookies"`) leaves passkeys untouched.

### Page rules that do not change

A profile changes only where site data is kept. Every other page rule stays as
it is for a Private page: an agent's download
is held and saved under the switch and the ask that
[Browser for agents: Download](browser-agent-tool.md#download) owns, and a
download the person starts saves to their Downloads folder; camera,
microphone, location, notifications, devices, and screen capture are refused; only http and https
addresses open; a loopback HTTPS certificate is accepted only by the context
opened for it; the host's session ceiling and tab limit apply.

Credential-use permission is separate from profile cookies, store unlock and
website sign-in. **Login permission** records a selected item for one exact
HTTPS top-frame origin and profile. Project scope can be reused by eligible
threads of that Project; Personal still has Project scope, and Private only
permits the exact task/context. The snapshot expires on host restart or after
eight hours. Cookies never renew it. Clearing a profile invalidates its pending
reviews and saved permissions. Matching reads revalidate item/link facts and
remove changed permission; no atomic/background invalidation or credential
fill is implied. See [the credential boundary](credentials.md#linked-secret-stores).

## Cookie import

A person can bring the sign-ins they already have in another browser on this Mac
into one stored profile, so they do not sign in again.

- **Only on the person's pick.** Settings › Browser › Browser profiles has
  "Import cookies…" on each stored profile, and the profile menu in the
  Browser toolbar offers the same "Import cookies…" action on every page
  (pre-filling "One
  website only" with the open page's host when an HTTP(S) page is loaded). A
  Private page keeps no cookies of its own, so its dialog also asks which
  stored profile takes them, Personal first; afterwards the page says to switch
  to that profile to use them. Why Private offers it: new pages open Private,
  so the import could not be found from the page that needed it (maintainer
  request, 2026-12-20). The
  dialog lists the browsers installed on this Mac and each one's profiles by the
  names that browser shows; nothing is read from a cookie store to produce the
  list. The person chooses a browser and one of its profiles and presses Import.
  Octant never imports in the background, on startup, on a schedule, or because
  an agent, a routine, or a plugin asked. A local window sends the command,
  since macOS Keychain and Full Disk Access apply on this Mac; the host refuses
  every paired device before it reads anything (maintainer decision, 2026-11-19).
- **Importing again.** The desktop app remembers, for each Octant profile, the
  browser and browser profile it last imported from and whether that import
  took the whole of it. The dialog opens on that browser and profile while
  they are still on this Mac. Where the last import took a whole browser
  profile, the profile's menu in the Browser toolbar also offers **Import
  again from** that browser and profile ("Import again from Google Chrome ·
  Person 1"), which repeats it in one press and says what arrived in the
  page's notice row. That press is the person's pick like the dialog's
  Import, in a local window, and the host journals it the same way; nothing
  repeats an import by itself. An import of one website is not repeated this
  way, because the site it named is kept nowhere: the dialog opens on the same
  browser and profile and, from a page, on that page's host. What is
  remembered is a browser's id and name, a profile's id and name and one flag,
  in the app's own storage on this Mac: no cookie, name, site, or value. A
  browser or profile that is gone when it is asked for again is forgotten, and
  a source that needs Full Disk Access opens the dialog, which explains it.
  Rationale: a sign-in that expired in Octant is usually still fresh in the
  browser it came from, and choosing the same browser and profile again each
  time was the whole cost of bringing it back (maintainer request, 2026-12-20).
- **Which browsers.** Safari, Chromium-family browsers (Chrome, Chromium, Brave,
  Edge, Vivaldi, Arc, Opera, Dia), and Firefox-family browsers (Firefox, Zen,
  LibreWolf) on macOS (maintainer request, 2026-12-09).
- **Safari and optional Full Disk Access.** Safari keeps its cookies in
  `Cookies.binarycookies`, inside a macOS privacy-protected container. The
  desktop app probes whether that file can be opened without reading any bytes:
  when macOS denies access (`EPERM`/`EACCES`), Safari is still listed with
  `access: "full-disk-access-required"`, and choosing Safari in the dialog shows
  a short setup guide explaining that Full Disk Access is optional and broader
  than Safari, with buttons to open **System Settings › Privacy & Security ›
  Full Disk Access** and to show Octant in Finder (**Show in Finder**, the name
  the data folder's button has). Choosing another browser works
  immediately without Full Disk Access. When Safari is imported, the desktop app
  copies `Cookies.binarycookies` to a fresh owner-only temporary folder, parses
  it in memory, deletes the copy, and writes the cookies directly into the
  chosen Electron profile session without crossing loopback HTTP. Rationale:
  macOS binds Full Disk Access to the `.app` bundle, so performing the probe and
  read inside the desktop app works even when the host server runs as a separate
  background service, and keeps Safari cookie values inside one process.
- **One site or the whole profile.** The dialog imports every cookie in the
  chosen profile, or, when the person chooses "One website only" and types a
  site (a host such as `github.com` or a pasted address), only that site's
  cookies and its parent domains'. A cookie matches when it is stored for the
  site itself, or as a domain cookie of a parent (`.example.com` for
  `app.example.com`); a host-only cookie of a parent, a sibling's cookie, and a
  bare top-level domain do not. For SQLite browsers, the filter runs on the
  database rows before any value is decrypted, so another site's cookie is never
  decrypted, and a Keychain prompt appears only when the site has an encrypted
  cookie. An input that names no web host is refused before anything is read.
  Counts "left behind" cover the site's own cookies only. Rationale: the site's
  rows are selected in the database query, so a very large profile's row cap
  cannot hide them; a parent domain is any parent of at least two labels, with
  no public-suffix list, so a domain cookie stored for a suffix such as `co.uk`
  would be imported.
- **The browser's own encryption.** A Chromium-family browser on macOS encrypts
  cookie values with a key it keeps in the login Keychain as "<Browser> Safe
  Storage". Octant asks for that key through the platform's documented tool
  (`security find-generic-password`), which makes macOS show its own Keychain
  prompt naming the item. If the person declines, or macOS cannot answer, the
  import reports "macOS did not allow Octant to read the browser's cookie key"
  and imports nothing. A database with nothing encrypted needs no prompt, and
  Safari and Firefox-family browsers store values without a Keychain cookie key.
  The key is held in memory for the one read and dropped. A decrypted value is
  accepted only when it proves itself: where the database prefixes values with
  the SHA-256 of their host, the prefix must match the row's own host key, and
  the value must be valid UTF-8, which is rejected rather than repaired. A row
  that fails is left behind and counted; if no encrypted row checks out, the key
  is wrong or stale and the import fails with nothing imported.
- **How it reads.** The host copies the browser's cookie database (and its
  write-ahead files) into a fresh owner-only temporary folder, reads the copy
  read-only, and deletes the folder, so the browser may be running and its own
  files are never touched. The source is accepted only if the listing offered it,
  so a profile name cannot become a path.
- **What it keeps and leaves.** Cookies for web hosts, with an expiry in the
  future (or none), a name and value a browser would store, and a shape its
  prefix rules allow, are set in the chosen profile's own session by the desktop
  app. Expired cookies, malformed ones, cookies partitioned by top-level site, and
  a Firefox container tab's cookies are left behind and counted. Imported cookies
  merge with what the profile already holds; a cookie of the same name, domain,
  and path is replaced.
- **Where cookies go.** From the source database, through the host's memory, to
  the desktop app over the authenticated loopback broker in batches of at most
  200, into the profile's session. They are never sent off this Mac, never
  written anywhere else, and never in a journal, a log, an answer to a window, a
  thread, a capture, an export, or anything an agent reads. A failure reports a
  fixed sentence that names no cookie or site.
- **The record.** The host journals `browser.cookies-imported@1` with the source
  browser, its profile id, the Octant profile, the number imported and left
  behind, and whether the import was limited to one site. It holds no cookie,
  name, site, or value; the site the person typed is not recorded. A store failure part way
  still records what arrived.
- **Clearing.** "Clear cookies…" on the same row removes a profile's cookies and
  keeps its other storage (it is the `cookies` scope of the clear described
  above); "Sign out…" removes everything.

## The agent on a signed-in page

A Project, Personal or named account page is treated as signed in, whether or not it is. The
host cannot tell, and a page in a shared profile may hold a sign-in another
thread made.

- **A site approval for every origin.** Before the agent reads or acts on an
  origin in a profile page, the thread raises a site approval that names the
  origin and the profile: "Let the agent use github.com in the Personal profile?"
  The approval covers reading (snapshots, screenshots, text) as well as acting,
  because reading a signed-in page reads the person's account. It is asked at
  every level, Full access included: it is on the closed list of
  [the Full access rule](approvals.md#guardrail-levels-and-strict), where a
  Private page needs no site approval. An unanswered approval waits in Needs
  you instead of expiring (maintainer request, 2026-11-12): no Browser ask has
  an expiry, and each ends with an answer, its turn, its thread's archive, its
  window, or the host. A site the person types into a profile
  page themselves joins that page's approved origins without an approval, and
  the agent may then use it there with the page's sign-in (maintainer decision,
  2026-12-04; [Browser for agents](browser-agent-tool.md)); the page keeps its
  profile and store.
- **Remembered per profile.** "Always allow" on that approval remembers the pair
  (origin, profile) in the shell settings
  (`rememberedBrowserProfileSites`), journaled like today's remembered origins:
  it grows only through the approval answer, and a settings write may forget a
  pair but never add one. The pairs are listed in
  Settings › Permissions › What you have allowed, under Remembered websites, with
  the profile beside the site. A remembered Private origin never covers a profile page, and a pair
  remembered for one Project's profile never covers another Project's profile or
  the Personal profile.
- **Allow all sites in this profile.** The same card offers "Allow all sites
  in this profile", which remembers the profile itself, so no later origin in
  that profile asks. Only the person's answer at the approval sets it, it
  covers no other profile, and it is listed and forgotten in the same Settings
  list (maintainer request, 2026-11-12). Built: the answer is stored in
  `rememberedBrowserProfileSites` as the profile with the site `*`, so it is
  journaled, grows only through the approval answer, and is forgotten like a
  pair; a settings write can add neither it nor a pair it would cover. A
  Project profile is one Project's by construction; the Personal profile and a
  named account are allowed in every Project that uses them, as their
  remembered pairs are. The answer changes no open page: a page already open
  in the profile keeps the one site it was approved for, and the agent reaches
  another site by `stop` and `navigate`, which then does not ask.
- **Rebinding to a different model or authority still asks**: a remembered pair
  covers the page, not a new controller. A person-switched replacement for the
  same live task/model/authority uses the ordinary site/profile approval policy,
  including a valid remembered pair; its pending identity alone grants nothing.
- **Fixed readers protect credential fields.** Fixed actions never type into
  or return password/one-time-code values, and a screenshot of a frame that
  holds one is withheld. Explicit page scripts have ordinary DOM/account
  authority; see [bounded page scripts](browser-agent-tool.md#bounded-page-scripts).
  At Full access they are offered to Work as well as Code. Below Full access, a
  local Code task needs exact-source one-use permission
  naming that account authority, plus native credential/coverage checks. Private
  describes storage lifetime and never proves that a page is signed out.
- **Plan access** admits on every profile only the reads of the page already
  open and stopping the thread's own Browser, and refuses every other
  operation ([Browser for agents: Plan access](browser-agent-tool.md#plan-access));
  a read of a profile page still needs its (origin, profile) approval.
- **Paired devices.** A person-paired device opens a profile page, switches a
  page to a profile, answers a profile site approval, acts on a profile page,
  lists and clears a profile, and sees a profile page's picture, text, address,
  and title, as a local window does (maintainer decision, 2026-11-12; built
  under [What a paired device sees of a signed-in page](#what-a-paired-device-sees-of-a-signed-in-page)).
  A turn that a person-paired phone started raises the approval and that phone
  answers it, as does any window or person-paired device that can see the
  thread. A roster-only or restricted device still sees "Signed-in page — open
  it on this Mac." and neither sees nor answers profile site approvals. An
  approval for a page outside a profile is answered as every Browser approval
  is.
- **Unattended turns.** A routine or managed child uses a stored profile only with
  the explicit, persistent [delegated session permission](#delegated-sessions) below; it
  never inherits another caller's page, sign-in permission or authority.
  A routine's default or explicit Private navigation keeps the ordinary
  remembered-origin approval path; account delegation does not replace it.
  Explicitly selecting a stored profile stops the earlier Private context.
  A refused or expired stored permission never falls back to Private. Returning
  to Private requires an explicit profile choice and closes the stored context
  before navigation; concurrent calls refuse until cleanup finishes, and an
  earlier context's pending observation is withheld.
- **Terminal Browser grant.** A CLI in a thread terminal may drive the thread's
  Private pages by default. A stored profile needs its own explicit delegated
  session permission, bound to that exact live terminal grant.
- **Taint.** What the agent reads on a profile page taints the thread as any
  Browser observation does.
- **Captures.** A screenshot the agent or person keeps from a profile page is
  kept by the thread under the usual
  [Browser captures](browser-captures.md) rules, and its record names the
  profile (Project, Personal or named account). A capture of a Private page names none.

The agent's activity on a profile page is visible: while the agent drives one,
the line under the Browser's toolbar ("The agent is using this page with the
Personal profile"), or among several pages the tooltip and spoken name of that
page's tab, and the floating page preview all show the profile's name. The toolbar's profile
icon shows the page's profile at all times. The person can take the page
from the agent with **Take over**
([Person and agent together](browser-agent-tool.md#person-and-agent-together));
a person-paired device can too (maintainer decision, 2026-11-12; built under
[A paired device holds the page](browser-agent-tool.md#a-paired-device-holds-the-page)).

### What a paired device sees of a signed-in page

Built (maintainer request, 2026-11-18). A device the host's own
person paired is the person, so it sees a profile page as the person at the
Mac does; what changes is how the content travels and what may keep it.

- **Who.** A `person-paired-device` principal only. A device the hub's roster
  introduced, an agent grant and a caller with no session keep today's
  answer: the page exists, and "Signed-in page — open it on this Mac."
- **What it sees.** The page's address, title, picture and the text the
  person's own Browser pane reads, as a window does. The picture is a
  person-only frame (the
  [frame rules](browser-agent-tool.md#a-paired-device-holds-the-page)): never
  in an agent observation, a capture, the journal, an export or a log, and
  kept by no client past the one it shows. A capture the person takes from a
  device is a person capture under [Browser captures](browser-captures.md),
  naming the profile, as at a window.
- **Only while open.** The host streams a profile page's content only while
  the device's Browser pane shows that page (a headless page live, as a
  [watcher](browser-agent-tool.md#a-paired-device-holds-the-page)) or holds
  its lease; a device's
  list of pages carries each profile page's site, profile and title, never its
  content, and nothing is pushed to a device in the background or to a
  notification.
- **What is withheld still.** A frame is withheld while brokered fill or a
  page script holds private custody, and while a native permission or
  authentication prompt covers the page. The fixed readers' credential
  protections stay: the text a device reads never carries a password or
  one-time-code field's value. What the page itself shows the device shows.
- **Approvals.** A profile site approval raised by any turn is offered to every
  window and every device paired at Full that can see the thread (a device
  below Full is shown none and answers none, and keeps nothing), the phone that
  started the turn included, and the first answer settles it, journaled with
  its answerer. "Always allow" and "Allow all sites in this profile" from a
  device are remembered exactly as from a window. The phone draws each Browser
  prompt on the thread's screen with the site, the profile, the direction and
  files of an upload or download and the agent's reason, and offers only the
  answers the host keeps for its session: a session that is not the host's
  person is offered the one-time answer and Deny, never "Always allow". An
  approving answer asks the phone for its confirmation first, a Deny does not,
  and when another client answered first, the prompt ran out, or the host
  refuses, the card says which. A script or a page tool's arguments is shown
  whole, selectable and scrollable, and text the card cannot show in full
  leaves Cancel the only answer. No site ask comes from a Private page: it
  asks nothing per origin at any level, for the agent and a terminal's grant
  alike ([Computer asks only under Strict](approvals.md#guardrail-levels-and-strict)),
  so every site ask names its profile. The card stays settled after the phone's own answer until
  the host's list drops the prompt. A session that may only watch is refused
  these prompts, so the phone does not read them for it.
- **Opening, switching, listing and clearing.** A device opens a profile page,
  switches a page to a profile, lists profiles and clears one through the
  same routes as a window, each journaled with the device as the actor; the
  refusal "A profile page opens at a window on this computer." and
  `profile-not-local` are retired for a person-paired device. Cookie import
  keeps its own rule ([Cookie import](#cookie-import)): its Keychain prompt
  appears on the Mac, which a person at a phone cannot answer.
- Rationale: the 2026-11-12 decision already lets the device see the page;
  the design only has to stop the content outliving the view. Streaming only
  while the page is on screen, as frames nobody keeps, gives the person what a
  window gives and adds no new copy of a signed-in page anywhere.
- Rejected: a text-only view of profile pages for devices (it would still be
  the account's content, so it protects nothing, and loses what the page
  shows); and a per-page confirmation at the Mac before a device may look,
  which would make the phone useless away from the Mac and contradicts the
  rule that a person-paired device is the person.

## Delegated sessions

The person, at a local window or a device they paired at Full, may review and
grant a same-Project managed child, named routine or running terminal grant
permission to use an existing sign-in; other devices are refused. Settings › Browser › Automation permissions
lists eligible callers and current permissions. The person explicitly chooses
the caller, stored profile and exact HTTPS origins (including any non-default port).
Child and terminal permissions last 15 minutes, one hour or eight hours; a
terminal permission always ends with its exact terminal grant. Routine permissions
default to seven days, with an explicit duration capped at 30 days; Settings
offers seven and 30 days. Every review shows the absolute expiry. A second review shows the
host-derived caller, account label, model, host and expiry before Grant. The
review is bound to the window or device that opened it and expires after two minutes. Profile
choice, a remembered origin, parentage and an unlocked vault grant nothing.

The permission binds one execution host, run/generation, model/provider,
Project/workspace authority, profile and origin set. Another Project's profile,
HTTP, URL paths, credentials and query values refuse. Queued and waiting
children may be reviewed without starting or resuming them; only a currently
active child with its own tool authority can execute. Work retains its
ambient `network: false`: the explicit site-limited host Browser permission
allows only this Browser context, without granting network access to the
child process or other tools. Completed, failed or cancelled
children, Chat children, provider-native children and unavailable or unverified
workspaces are not eligible.
For Code routines, the reviewed source checkout remains part of the definition
identity. A new-thread run executes in its own managed checkout. A same-thread
follow-up instead uses the reviewed origin thread and its exact bound checkout.
The host proves that checkout belongs to the exact run thread and repository, and checks
its current Project binding, provider and model before granting Browser access.
Browser operations carry that execution checkout's authority; a missing,
unavailable or unrelated checkout refuses rather than borrowing the reviewed
source checkout's authority.

A routine permission binds its definition revision, execution profile/model,
Project binding and effective authority. Only enabled local Work/Code routines
with current Project/provider/profile receipts and managed-tool support are
offered. A run must carry the dispatcher's exact run reference, current thread,
matching definition and authority snapshots, and no cancellation or terminal
state. The run owns an independent context, separate from earlier runs and
ordinary turns in the same thread. Reading its page taints the actual run's
thread. A changed definition, model, task posture, authority, Project binding,
profile or provider refuses further effects and observations. Run end closes
that run's context without revoking the permission for future unchanged runs.
Granting starts no run. No eligible native owner means unavailable on every
platform; there is no profile copy or headless fallback.

A terminal permission is separate from the local person's transport switch. It
binds one running terminal grant, Code task/model/authority, stored profile and
exact HTTPS sites. Review identifies the terminal session, not only the task.
Its stored-profile context belongs to the terminal grant; it never borrows the
managed turn's profile page. Closing the terminal, switching its transport off,
ending its task, revoking its window or stopping the host ends that permission
and closes its context. A replacement terminal never inherits it. Changed task
model, posture, binding or tool constraints invalidates the old permission.
A stale profile read refuses; it never falls back to the task's Private page.
Returning to Private requires an explicit navigate with that profile. Concurrent
calls during profile cleanup refuse busy until the earlier context closes.
Observations taint the actual Code task. Credentials, scripts and file transfers
remain separately refused, and no account authority enters the terminal's
ambient filesystem or network permissions.

Only children admitted to this execution host with current managed-tool support
are offered; a permission never redirects a remote child to the local account.

Each child owns an independent Browser context and checks its current permission
before creation, before each queued effect and before returning an observation.
The child's managed-tool schema accepts an explicitly granted Project, Personal
or named-account profile. A missing-profile refusal lists only that child's
current granted profile choices, sites and expiry so it can retry explicitly.
Permission never chooses an account or navigates automatically. The context
uses the execution host's single native profile store. By default it needs a
real local owner window able to open the Project, preferring the review window;
closing that window closes its child contexts. A new context may use another
eligible local window without changing the permission's execution-host or child
identity. The explicit background-owner option below admits a separate native
execution principal instead. No owner means unavailable; no headless copy or
parent page is substituted.

### Background native ownership

Settings › Browser › **Keep Browser available without windows** is a
local-person host preference, off by default. Enabling it starts no task and
upgrades no existing permission. A subsequent local session review states
whether the permission can continue when windows close. Review and confirmation
bind the native owner's exact generation; a changed generation requires a fresh
review. A renderer can select neither the generation nor an execution lease.

Managed children and dispatcher-proven local Work/Code routine runs may use that
reviewed generation. The server binds every native lease to the current grant,
execution/task, Project, model/provider, authority revision, stored profile,
exact HTTPS sites and grant expiry. It checks the current run and grant before
each queued effect and before returning observations; the native host checks its
own generation, lease cancellation and expiry at input/observation boundaries.
An unavailable owner refuses with no headless fallback or window impersonation.
The real review window ID is retained only as private provenance and a tool
service routing key; it grants no native or human authority after closing.

The same desktop process and profile partition own these pages, through hidden
native views rather than another engine or copied cookies. Closing the last
renderer closes ordinary window contexts and retains only opted-in execution
ownership. Reopening a window does not replay a task, recover a grant or adopt a
background page. These execution pages admit no renderer attach, human takeover,
credential fill or page scripts. File transfers require separate permissions.

A managed child or routine outside Plan can explicitly request `sign-in` on
its active, granted HTTPS origin. A routine respects both its definition and
the running thread's Plan state. The owning thread (the parent for a managed
child) shows a sign-in card naming the origin and stored profile, including
the account name where applicable. A person signs in on a separate page in
that profile on the execution computer. While waiting, the delegated page
admits only Stop. The child's working-time limit pauses for this ask. The
host holds the active page before checking permission. Cancellation or loss
of the page ends the ask. Continue checks Plan, caller, owner, page, origin
and grant again. Lost authority closes only that execution's context. A
successful Continue returns unverified so the caller can revisit a safe page
and confirm access.
It never extends permission or replays an earlier effect. Unavailable recovery
returns `browser-needs-login`. Terminal grants remain window-bound and cannot
request the handoff.

Cancellation/run end, grant revocation/expiry, changed task/model/authority,
profile clear and switch-off end the affected leases. Turning the preference off
invalidates background-bound permissions. A backend or broker restart rotates
the native generation and ends its leases, even if the same
profile store survives; a persistent routine or child grant
([Delegated sessions](#delegated-sessions)) takes a fresh lease on the
replacement generation, and today, until that is built, a confirmed
replacement generation invalidates old permissions. Explicit accepted Quit closes all execution views and prevents
re-enabling that stopped native owner. Native admission retires synchronously
before the accepted quit awaits window-state flushing; later host shutdown joins
the same bounded cleanup. Lost replies, late creates and failed
cleanup retain their own reservations until cleanup is confirmed; they never
close a foreign context or report uncertain cleanup as complete. An already
dispatched external action may have happened and is never automatically replayed.

The native owner admits at most 64 live or uncertain execution reservations.
Create settles within ten seconds, individual cleanup is bounded to two seconds,
and the broker sweeps expired leases every second. Grant expiry has a 30-day
ceiling; normal active-page idle limits remain independent. Transport fixtures
exercise the production broker/runtime with synthetic native views. Actual
packaged last-window-close/reopen, host restart and explicit-Quit acceptance
still require the separately approved native test Space; fixture passes do not
claim that evidence.

A background execution page hibernates when nothing uses it: after five minutes
with no queued or direct action in flight, no agent control, recording, page
script hold or owner-control hold, and its lease still current, its tabs' native
views close. At most four execution contexts stay live; past that, the least
recently used one that meets the same conditions hibernates. Hibernation keeps
the context, its lease, its profile partition (so cookies and storage), its
diagnostics and each tab's id, address and title; Browser state reads report
those without reopening anything. The next action or read reopens each tab at
its last address through the ordinary navigation guard, so an address the policy
no longer admits leaves that tab blank. In-page state, back/forward history and
earlier snapshot refs do not survive, so the agent reads the page again before
acting on it. Window-owned contexts never hibernate.

Rationale: each live page holds a Chromium renderer of roughly 100–300 MB, and
up to 64 reservations can each hold several tabs for as long as their grant
lasts, so an idle fleet held gigabytes. A page an agent is driving is never
closed under it; the cost is a reload on return to an idle one.

If permission, caller or owner ends during an operation, the result withholds
both new and cached observations. An already dispatched site action may have
happened, so its effect is reported as unknown and is never automatically
retried. Stopping the child closes its own context without returning page data.

Expiry or explicit Revoke closes the permission's contexts immediately; changed
caller, authority, model or workspace refuses and invalidates it. Profile clear
invalidates its reviews and permissions. A child end, cancellation or failure
closes only that child's contexts, with bounded cleanup and an honest interrupted
outcome if cleanup cannot be confirmed. The shared native engine and other
threads stay owned by the host. A routine's or a managed child's permission is one persistent grant, "this
routine or child may use profile X on sites Y": it survives a host restart and
an app update until its expiry, Revoke, or a changed binding ends it, and it
replaces the review that lapsed on every restart (maintainer request,
2026-11-12). A terminal permission still ends with its terminal and the host.
The persistent grant widens nothing else: it carries no upload or download
manifest and no owner control. A revocation must be durable before it is
confirmed, because replaying history cannot otherwise distinguish a committed
grant from a later revocation whose write failed; a grant whose revocation
state cannot be proved after a restart is not restored.
Journal records retain permission and revocation metadata, never cookies or
credential values. Built, with one part remaining:

- The review states whether the permission survives a restart, and the host
  sets that for a routine or a managed child only. A permission journaled
  without it, a terminal's included, is never restored.
- A clean host close journals `browser.session-held@1` for each surviving
  grant still live at that moment. A restart restores only a grant whose
  history is the person's `browser.session-granted@1` followed by nothing but
  held and resumed records, the newest one a held record, and it journals
  `browser.session-resumed@1` before the grant authorizes anything. A grant
  with no revocation on record is not proof: a revocation whose write failed
  and a host that was killed leave the same history, so only the clean-close
  record restores. A host that crashed or was killed, a record that does not
  decode, a gap in the history and an unreadable journal therefore restore
  nothing, and the person reviews again.
- Revoke is confirmed only after its record is journaled. When that write
  fails the grant is still withdrawn for the running host, the person is told
  the record was not saved, and the grant is not restored.
- A restored grant keeps the expiry the person reviewed (a routine's seven
  days, 30 at most; a child's 15 minutes, one hour or eight hours) and is
  checked against the caller as it is now. A changed routine definition
  revision, execution profile or model, Project binding or effective
  authority, a changed child run, workspace or authority, a caller that is no
  longer eligible, a profile that no longer exists and a passed expiry lapse
  it instead, and the lapse is journaled so that changing back restores
  nothing. Restoring waits for the host's providers to finish warming,
  because a routine's eligibility reads what its provider supports; a
  provider that is not available then lapses the grant.
- A restored persistent grant also requests a lease on the background native
  owner when background native ownership is enabled, so restored grants keep
  running without a local window holding the Project open.

Credential fill/submit, sign-in, page scripts, uploads and download saves retain
their separate gates. A delegated session permission authorizes none of them. A named routine may
separately receive an explicit [fixed-content upload manifest](browser-agent-tool.md#recurring-upload-manifests);
account permission alone still authorizes no file transfer. Plan
still refuses new pages and effects; credential-field, origin, stale-ref,
concurrency and account-store protections still apply. The child must explicitly
retry or resume after a person grants permission; granting alone starts nothing.

## Extensions

Browser extensions add features to pages (for example an ad blocker or a
reading tool). They run inside the page's profile and can see and change every
page they are allowed on, including what the agent reads.

### What works

- The desktop app loads extensions with Electron's `session.extensions` API.
  Electron supports Manifest V3 extensions with a subset of the `chrome.*`
  APIs; an extension that calls an unsupported API fails inside itself.
  Extensions that need native messaging (most password managers) or a store
  sign-in do not work.
- A headless host does not load extensions. Its Browser says "Extensions need
  the Octant app on this Mac."
- Manifest V2 extensions are refused.

### Installing

- Only the person installs an extension (at a local window, since the folder
  picker is native; importing below is open to a paired device), from an unpacked
  extension folder chosen with the native folder picker (a host-issued binding
  receipt, as for Add Project), or by
  [importing it from another browser](#importing-from-another-browser) on this
  Mac. There is no web store.
- The host validates the manifest (Manifest V3, a name, a version), copies the
  folder into the host data directory under `browser-extensions/<extension id>/`,
  and journals `browser.extension-installed@1` with the name, version, content
  hash, and the permissions and host patterns it asks for. Later edits to the
  source folder change nothing; installing the folder again updates it and
  journals `browser.extension-updated@1` with the same fields.
- Installing never enables. A newly installed extension is off everywhere.
- An update that asks for any permission or host pattern the installed version
  did not is disabled in every profile, and each profile needs the person's
  confirmation again, showing what is new. An update that asks for the same or
  less stays enabled where it was, and Settings shows the new version.
- Removing an extension disables it in every profile and deletes its copy.

### Importing from another browser

Settings › Browser › Browser extensions has "Import from another
browser…" beside "Install extension…".

- **Which browsers.** Chromium-family browsers (Chrome, Chromium, Brave, Edge,
  Vivaldi, Arc, Opera, Dia). The dialog lists each browser's profiles by the names it shows
  and the extensions installed in the chosen profile by name and version. Listing
  reads only each extension's manifest and its translated name. The person picks
  one extension and presses Import.
- **Copy, never in place.** The host copies the extension's newest version folder
  into `browser-extensions/<extension id>/` through the same bounded copy a picked
  folder gets (no links, bounded files and bytes), leaving out the source
  browser's `_metadata` integrity folder. Octant never loads another browser's
  profile or extension folder in place, and the pick must be one the listing
  offers, so a profile or extension name from a window never becomes a path.
- **Same path from there.** The copy is validated as Manifest V3 and journaled as
  `browser.extension-installed@1` (or `-updated@1`, when the same name is already
  installed) with the same fields as a picked folder plus the browser it came
  from. It is installed but off everywhere, is enabled per profile after the
  person confirms what it can read and change, and never loads into a Private
  page. Importing is the person's, at a local window or a paired device
  (maintainer decision, 2026-11-12; server policy admits a person-paired device
  and refuses hub-introduced devices; paired UI follow-up remains).
- **Unsupported, with the reason.** An extension that uses Manifest V2 is listed
  as unsupported ("It uses the older Manifest V2 format, which Octant cannot
  run."), and so is one that needs native messaging ("It needs to talk to a
  program on your Mac (native messaging), which Octant does not support."). An
  unsupported extension cannot be picked, and a direct request for one is refused
  with the same words. An extension whose name cannot be read is not listed.
- **It may not work.** The dialog says some extensions may not work here, because
  Octant supports only part of the `chrome.*` APIs an extension can call.
- Rationale: Firefox is not offered, because its add-on format differs from
  Chrome's; only the newest installed version of an extension is offered, because
  that is the one the other browser runs; and the dialog has no store sign-in, so
  an extension that is only installed through one stays unsupported. The narrower
  choices keep the existing install path and authority unchanged.

### Enabling

- An extension is enabled per profile: in the Personal profile, or in one
  Project's profile. It is never loaded into a Private page. An agent's own
  Private page therefore never runs an extension.
- Enabling shows what the extension asks for in plain words (the sites it can
  read and change, and its permissions) and needs the person's confirmation. It
  journals `browser.extension-enabled@1` with the profile; disabling journals
  `browser.extension-disabled@1`.
- A local window or a paired device enables or disables (maintainer decision, 2026-11-12;
  server policy admits a person-paired device and refuses hub-introduced devices
  with `extension-not-local`; paired UI follow-up remains). An agent cannot install, enable, or disable an extension, and
  no plugin, skill, or structured reference can either.
- An extension's own pages (`chrome-extension://` addresses: popups, options)
  are outside every agent allowlist. The agent cannot open or act on them.

### Popups

Electron alone does not show an extension's toolbar popup or implement most of
`chrome.tabs`. Octant builds this support itself, after the extensions above
work without it, and takes no extension-support package:

- Choosing an extension in the extensions button's list opens its
  `action.default_popup` page, or its options page, in a small Octant popover
  anchored to the button, loaded in the page's profile. The popover is a
  sandboxed native view in that profile's session: it cannot open windows, is
  refused every permission, and cannot navigate away from its extension. At most
  one is open per window; clicking another, pressing Escape, clicking outside
  it, focus leaving it, its window moving or resizing, a dialog, sheet, palette
  or menu opening in the window, or the window or its renderer going away
  closes it. Only an extension the profile's session has loaded can
  be shown, so a disabled or removed one has no page to open.
- An extension without a popup page is listed and can be chosen. If its manifest
  has an `action`, the click fires `chrome.action.onClicked` in its background
  worker with the active page of the profile in that window as the tab; the
  worker is started if it is asleep, and a click that arrives before the worker
  has added its listener is held for a few seconds rather than lost. An extension
  with neither a popup page nor an action opens nothing.
- The popup, the options page, and the background worker get the part of
  `chrome.tabs` a popup needs, scoped to the page's profile: `query` (for
  `active`, `currentWindow` and `lastFocusedWindow`), `get`, `create` and
  `update` (an address, and bringing a tab to the front), and `sendMessage` to a
  tab's content script. They list only the profile's own pages in the window the
  popup is in. A tab call never reaches another profile, another window, or a
  Private page, and a tab id from anywhere else is unknown. A tab's address and
  title are shown only to an extension whose manifest asks for the `tabs`
  permission, as in Chrome.
  - An extension opens or navigates a page only to a web address (`https:` or
    `http:`) or a blank page, and only to an origin that window's page already
    admits, from the agent's approval or from the person's own browsing. An
    extension is not the person browsing: it cannot widen what the agent may act
    on, and a refused address is an error inside the extension, not a prompt.
  - `sendMessage` first asks the app whether the tab is one of the profile's
    pages, and only then lets the runtime deliver the message.
  - The background worker serves the whole profile, so it acts in the window the
    person last used that profile's extensions button in; before any use it sees
    no pages.
  - Rationale: the narrower choices (no address-only grant for an extension, no
    `url` or `title` query filter, no tab close, move or group) keep existing
    authority boundaries; each can be widened later without changing what is
    built. The bridge is a preload on the popup view and on the profile
    session's workers; a website's worker in the same session has no extension
    address and gets no bridge.
- Anything else in `chrome.tabs` stays unsupported: the function does not exist,
  and a call fails inside the extension, as other unsupported APIs do.
- Rationale: the one package that adds popups is offered under GPL-3.0 or a
  paid commercial license; the maintainer chose to build the needed part
  rather than take either.

### Showing it

- The Browser toolbar shows an extensions button (a box icon between the address field and the profile icon) when at
  least one extension is enabled in the page's profile. It lists them, opens an
  extension's options page, and has "Manage extensions…", which opens Settings.
- When the agent drives a page whose profile has extensions enabled, the
  button carries a count badge, and the site approval card says so ("2
  extensions are on in this profile and can read what the agent reads"),
  because they can read and change what the agent sees.
- Settings has a Browser extensions list on its Browser page, beside Browser
  profiles: each extension with its version, where it is enabled, Enable per
  profile, and Remove.

## Passkeys

A site may ask for a passkey or FIDO hardware security key on any desktop
Browser page, whoever drives the page: the person, an agent or a paired device.
Every ceremony waits for the person's direct consent — the macOS Touch ID or
system passkey prompt, Windows's native security-key prompt, or Octant's native
FIDO security-key sheet (touching the physical key, entering its PIN, and
choosing an account when several match).
Octant adds no approval card and no separate ask, at every guardrail level,
Strict on or off, in every mode, and checks nothing about who drives the page
(maintainer decisions, 2026-12-07). Neither a passkey nor a security-key PIN
leaves the host or authenticator. No passkey, PIN, credential id, user handle,
account name or site is journaled, logged, exported, synced or shown to an
agent, so the [hard line](../architecture.md#overview-and-principles) that
credentials reach a provider only through the credential broker is unchanged.
The rules below that refuse a request (only the page's current top frame, one
ceremony at a time, the allow list enforced, a relying party that matches the
origin and is no public suffix, the size bounds on a request) are the browser's
and the WebAuthn standard's own rules, carried over because the bridge sits
outside Chromium; none adds an Octant limit.

- **FIDO2 / CTAP2 / U2F hardware security keys (macOS and Linux).** On macOS
  (whenever Apple's browser passkey entitlement is not present — including
  unentitled Stable, Nightly, local development builds, and Nightly-shown
  pages) and on Linux, a human-owned Browser page's top frame routes
  non-conditional WebAuthn requests through Octant's native FIDO2 engine over
  USB HID (`0xF1D0` / `0x01`): `octant-fido-helper` (`IOHIDManager` scoped
  strictly to the FIDO usage page without seizing or Input Monitoring) on
  macOS, and `/dev/hidraw*` filtered by HID report descriptor on Linux (where
  missing udev access is reported honestly). Octant speaks CTAPHID, CTAP 2.0
  and 2.1 (ClientPIN Protocol 1 and 2, initial PIN setup, biometric UV,
  discoverable multi-account selection, `allowCredentials` batching, ES256 /
  EdDSA / RS256 public key export, and `CTAPHID_CANCEL` on cancel, abort,
  navigation or timeout) plus CTAP1/U2F fallback (including `appid`). A
  sandboxed modal sheet (or standalone dialog for a Nightly-shown page) guides
  key insertion, PIN entry, touch confirmation and account selection while the
  page is focused or currently visible as the active Browser tab, admitting
  `https` and loopback `http` (`localhost`, `127.0.0.1`, `[::1]`). When
  Octant's Touch ID Keychain group is also configured on macOS, requests asking
  for `authenticatorAttachment: "platform"` fall back directly to Chromium's
  Touch ID, and the FIDO sheet offers a **Use Touch ID** fallback.
- **Octant's Keychain group (macOS).** A signed Stable build whose provisioning
  profile is issued to Stable's App ID and team and authorizes Octant's
  Keychain group serves passkeys with Touch ID,
  kept in that group on this Mac and not synced. Every Browser partition's
  session on every platform gets the `select-webauthn-account` listener: one
  matching passkey is used at once and the OS prompt follows; several show a
  native choice at the page's window, or standing alone for an unattended or
  Nightly-shown page; dismissing it cancels. Private, unattended and
  Nightly-shown pages are served the same way.
- **The system's passkeys (entitled macOS Stable).** When the profile also
  grants Apple's browser passkey entitlement, the top page of a Stable window
  sends its passkey requests to the system passkey sheet, which offers the
  person's synced passkeys and hardware security keys (including
  `allowCredentials` for non-discoverable security-key logins). Desktop admits
  such a request only from the page's current top frame, on `https` or on
  `http` at `localhost` or `127.0.0.1`, one ceremony at a time per page, while
  the page is focused in a window that still exists; otherwise the page gets
  `NotAllowedError`. Registration offers the P-256 (ES256) algorithm only, a
  relying party that is a public suffix (an unlisted top-level name such as
  `internal` included) is refused, a sign-in must use a credential the page
  allowed, and a result is discarded if the page navigated meanwhile. A request
  whose user handle is outside 1 to 64 bytes, or whose credential id is over
  1,023 bytes, gets `TypeError` as in the browser; a challenge over 64 KiB or a
  credential list over 1,000 entries, far above what sites send, is refused the
  same way. `http://[::1]` keeps Octant's group on entitled builds: the sheet's
  module does not read that host as a loopback address. The wait ends at the
  page's own timeout, at most one hour (ten minutes when it names none), plus
  five seconds. Conditional (autofill) requests and conditional registrations
  stay with Chromium, so a page cannot open any prompt unprompted. When the
  page aborts a system-sheet request, the page's promise rejects at once but
  the system sheet stays until the person closes it, and a new request from
  that page is refused meanwhile; aborting a direct FIDO2 request cancels the
  security key (`CTAPHID_CANCEL`) and closes Octant's sheet immediately. The
  bridge exposes only `register`, `signIn` and `cancel`.
- **Windows.** On Windows, Chromium delegates WebAuthn directly to Windows's
  native `webauthn.dll` (Windows Hello and USB/NFC/BLE FIDO2 security keys with
  PIN, touch and account UI), and Octant installs no preload bridge.
- **Limits.** Octant's own window and other contents outside a Browser page,
  such as Canvas frames and extension popups, get no bridge and no account
  choice, so a discoverable sign-in there is cancelled. Unattended execution
  pages get no interactive passkey sheet. Cross-origin frames keep Chromium's
  own path (and Octant's group where configured). In an entitled macOS build a
  top page no longer offers a passkey made earlier in Octant's group for that
  site. A passkey made on a Private page may not outlive the page. Signing out
  of a stored profile (`scope: "all"`) or purging its Project clears only that
  profile's partition auth cache, partition WebAuthn `metadata_secret`, and
  Octant-owned Keychain cleanup hook (never sibling profiles, hardware keys, or
  system passkeys), reporting `unavailable` or `partial-failure` honestly if
  platform cleanup cannot complete. The prompt for a Nightly-shown page names
  Octant, the Stable app that serves it. The headless Browser serves no
  passkey.
- **The sheet's module.** Its macOS package prints each new credential to
  standard output and omitted `allowedCredentials` on security-key assertion
  requests; the repository patches both, and a test fails if an upgrade drops
  either fix.
- An unsigned package, a development run and a build without a provisioning
  profile still serve FIDO2/U2F hardware security keys on macOS and Linux, and
  serve no macOS Keychain/system platform passkey. Turning macOS platform
  passkeys on in a release waits for the maintainer's provisioning profile,
  entitlement, and live checks. Signing is in
  [Release engineering](release-engineering.md#stable-artifacts-and-signed-feeds).

## Refusals

| Reason                      | When                                                                                                                                                             |
| --------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `profile-not-local`         | A hub-introduced or restricted device tries to open, switch to, list, create, or clear a profile, or any remote device tries to run local Keychain cookie import |
| `profile-needs-a-person`    | A routine, a subagent, or a terminal Browser grant tries to use a profile page                                                                                   |
| `profile-unavailable`       | The Project is archived, its mode is off, the native Browser is not available, or the store is locked                                                            |
| `source-not-found`          | A cookie import names a browser or profile that is not on this Mac                                                                                               |
| `invalid`                   | A cookie import's site names no web host                                                                                                                         |
| `keychain-refused`          | The person declined the Keychain prompt for the browser's cookie key, or macOS would not answer                                                                  |
| `full-disk-access-required` | A Safari cookie import was requested while macOS Full Disk Access is off for Octant                                                                              |
| `source-unreadable`         | A cookie store could not be opened, parsed, or decrypted, or the browser keeps no key in the Keychain                                                            |
| `extension-not-local`       | A caller other than a local window or person-paired device (such as a hub-introduced or restricted device) tries to install, enable, or disable an extension     |
| `extension-unsupported`     | The manifest is not Manifest V3, it needs native messaging, or the host has no desktop app                                                                       |

Each refusal is a value the pane shows in words; none is a silent no-op.

## Rationale

- **Rationale for per-pair approvals.** Remembering an origin for Private pages
  is safe because a Private page carries no sign-in. The same origin in a
  profile acts as the person's account, so the grant has to name the profile it
  covers, and a grant for one profile cannot spill into another.

### Brokered fill and SSO

A saved selected-item permission never supplies a credential automatically.
Every fill needs the current person-held page, reviewed top-frame form and
fresh account/item/revision, origin, profile and grant checks. Fill and submit
are separate approvals; neither asserts successful authentication. Both the
page origin and form destination, including ports, must appear in fresh item
metadata before native custody reads any credential. An unlisted destination
requires manual sign-in or a person correcting the item’s saved websites. Approved
SSO outbound/return hops preserve the task/profile with a bounded temporary
permission for that view's top frame. They grant no iframe, other-tab,
agent-origin or credential use on the SSO site. Cookies do not renew the grant.
MFA, CAPTCHA and unsupported forms remain manual; a [passkey](#passkeys) is
finished by the person at the macOS prompt. See the
[credential boundary](credentials.md#linked-secret-stores) for custody,
cancellation, observation exclusion and the site's ability to reflect inputs.

## Native browser broker and favicons

The Browser runtime broker owns its acquired surface subscriptions and loopback
listener even when listening fails. Failed startup and ordinary close share one
idempotent completion. Cleanup attempts both subscription removals, surface
shutdown, and HTTP shutdown in that order even if an earlier stage throws;
held HTTP connections are closed and listener completion is awaited. Failures
remain explicit, including startup and cleanup errors together. This reuses the
desktop's existing quit deadline rather than adding a separate watchdog.

A Browser page's favicon is the one image the desktop host fetches for the
person's tab strip. On the page's `page-favicon-updated` the host takes the first
http(s) icon address and fetches it once, through the page's own session (so it
follows the profile and network rules the page already has, without the page's
cookies), only from a site the context admits for the page itself. A redirect is
refused, not followed: only the declared address is checked against the admitted
sites, and an admitted site must not be able to send the host on to an address
the page is kept from, such as one on this computer or its network. One fetch
runs per tab; a newer declaration ends the older fetch, and a page that rewrites
its icon address in a loop starts at most one fetch a second. The fetch has
a 5 second timeout and a 64 KB cap, accepts only PNG, ICO, JPEG, GIF, WebP and SVG
by sniffing the bytes (the declared type and the address are not trusted), and
keeps the result as a `data:` URL in memory for the tab, refetched only when the
icon address changes. Any failure leaves no icon, which the renderer draws as
the globe. The icon is never written to disk, its address is never logged, and
it rides only the person's own reads: the preview read (the `faviconDataUrl`
of the Browser observation, at most 90,000 characters, validated by the server
before it is kept) and, for every tab of a context rather than only the front
one, the desktop's own tab-icons IPC. The strip's read is narrower than the
observation's: the preload and the in-memory Recent list keep only the raster
types (PNG, ICO, JPEG, GIF, WebP) under the same 90,000-character bound — a
page's SVG markup never becomes a tab-strip or Recent image. That read is
person-only in the same way as the preview picture — the window and thread
must own the context, a context an agent owns answers nobody, and no owner of
agent kind ever reads any context's images — and it answers as a delta against
the icon revisions the window already holds, so an unchanged icon never crosses
the bridge twice and a tab the read no longer lists is forgotten. It is a
memory read only: it never wakes a hibernated context, never fetches an icon
to answer, and a row it returns for a sleeping tab carries the retained icon
marked `sleeping` so the strip draws it dimmed. Today that mark has no reader:
only execution-owned contexts hibernate, and they have no window to own them,
so the read refuses them before the sleeping rows are reached — the flag is
contract-ready for an authorized person presentation of an agent's context
rather than evidence such a read exists. A top-level navigation, including one
inside the same site, clears the old icon until the new document declares its
own. None of it is ever part of an agent's tool result.

## Browser sessions

- **Browser sessions.** A Browser session is the person's open page in a
  thread's Browser pane in a Work or Code thread (maintainer decision,
  2026-11-25). The host journals its start as `browser.page-opened@1` and its
  end as `browser.page-closed@1`, one aggregate per page, so a start with no end
  when the host next starts is what a restart, a crash or a Quit took. A record
  names the page id, the thread, the window, the mode, the profile kind
  (Private, Project, Personal, or a named account by its stored profile id,
  never a site account or an email) and the thread's Project, and never an
  address, a title, or page content. Only the person's own open route records a
  page: it says the person opened it, and an agent, a subagent, a routine, a
  saved flow, a terminal grant and a page the host runs for its own owner open
  pages in the same context without saying so, so none is recorded, nor is a
  page opened for one Open of its own, and Chat has no Browser. Every ordinary
  ending writes the end, with the actor of the request that caused it (the
  device at any access level, the local person for a window, the agent whose
  Browser stop it was): the person closing the page, the agent stopping its
  Browser, the window closing, a remote device's session ending, the thread's
  authority ending, a cleared or removed profile, a profile switch (which
  records the replacement page and ends the old record as superseded), the page
  expiring, and the Browser runtime being lost; the last two are the host's own
  doing and carry the host's actor. Only a Quit and the host's own shutdown
  keep the record open. The desktop says on the window-revoke request itself
  that its app is quitting (`desktopQuitAccepted`, set once the quit was
  accepted, whether the person, the system, a signal or an update asked for it,
  and for a Quit that closes the windows and leaves a host running for other
  clients); the host reads it per request, holds that window's pages' records,
  and offers them again at once from the running host as well as at the next
  start. Only the desktop's bridge secret reaches that route, so no paired
  device can use the field, and a desktop or host that predates it keeps
  working (the desktop asks again without the field when a host refuses it).
  After a quit is accepted the desktop stops reporting pages gone to the host,
  so its windows closing is not recorded as a lost Browser runtime. A person
  closing a window while the app keeps running writes the end. A crash or a power
  loss revokes nothing and
  offers the page. The start settles what is left: a page whose thread is
  archived or deleted is ended, a page whose thread is live but cannot open a
  Browser now (its mode switched off, its Project archived) is held and not
  shown until it can, only the newest page of each thread stays, and no more
  than 25 pages stay in all. The projection holds only the pages open now. A run
  deletes nothing from the journal: the persistence start removes the events of
  ended pages before it records the journal verification watermark, as it does
  for superseded checkout observations. A whole ended page leaves with both of
  its events, so the rows that stay are the rows the scan decoded, and that
  start records the watermark again at the head that is left. Superseded person
  memory leaves the same way: each block cut, distilled digest and typed-turn
  mark is an aggregate of its own, a run erases none of them, and the start
  removes the cuts and digests a thread has outlived (all but the newest) and
  the marks beyond its newest 200, whole aggregates with their heads and
  quarantine rows in one transaction, never a released event, and records the
  watermark after it. A start that stops between the two only loses the
  watermark and scans everything the next time. A thread purge takes a thread's records
  and a Project erase takes a Project's, and no export, replica sync, usage or
  activity view, or support bundle carries them beyond the event name in the
  bundle's recent-event list and the kind-name count in Journal growth. The
  thread's Browser read carries the offer for the host's person only: a local
  window, or a device the person paired at Full; a device paired below Full, a
  restricted device, and a hub-introduced device see no offer and cannot claim,
  release or dismiss one, checked on the host before any record is read. A claim
  is a short exclusive reservation in memory for one window or device: of two
  windows only one holds the page, and it is given back when the open it was for
  fails or is declined, when the window goes away, or after two minutes (a remote device's session ending leaves its reservation to lapse that way). An
  open that names the page after its reservation lapsed takes it again in one
  step unless another window or device holds it, which refuses that open with
  a reason the pane shows and keeps what the person typed. The offer ends only
  when the reserved open's first navigation succeeds, which records the new page,
  ends the old record as reopened and supersedes the thread's other older
  offers, or on dismiss, archive, delete or purge. A reserved page that has
  loaded no address records nothing, so a failed first address, a page that
  ends first, or a crash in between leaves exactly the old offer, and the next
  start offers that one alone. The thread's Browser
  read carries the offer while no page of the thread is open, and a dock tab
  reads it from the thread when its saved page is gone or it is added fresh,
  without taking another tab's page. Reopening never restores the page: it names the profile, the
  start page preselects it, and the person's address goes through the ordinary
  open with its site approval. A profile that no longer exists is said so
  instead of offered; a profile list that cannot be read now keeps the offer and
  says it could not be checked. Detail is in
  [Browser profiles: Reopening a page a restart took](#reopening-a-page-a-restart-took).

## Project browsing contexts, pages, and profiles

- **Project browsing contexts.** A person may open a browser for a Work or Code
  Project with no thread, under the same separation: it is the person's
  browser, never an agent's. Its page lives in its own isolated, ephemeral
  context unless the person chose a Browser profile for it, registered with the browser runtime under an owner id derived from
  the Project (never a thread id), so no thread's surface can attach to it and
  no thread's origin approval carries into it. A separate Project browser
  service owns these contexts; the agent's browser tools resolve contexts only
  through the thread-owned automation service, which never sees them, and the
  runtime is handed only the page action, never an authority. Only the person,
  at a local window whose workspace holds that Project for its mode or at a
  paired device that reaches it, may open, read, or close it (maintainer
  decision, 2026-11-12). Built: a device the host's own person paired opens,
  reads and closes its own Private page for an active Work or Code Project;
  the page belongs to the device's scope and closes when the device is
  revoked or expires. A profile page, which opens in the desktop's native
  Browser with the person's sign-ins, opens only at a window, and a device
  the hub's roster introduced is refused, because a Project page has no
  thread whose approval could stand in. It opens only http and https addresses; a
  page on the same site takes a new address in place, and another site starts
  a fresh context whose allowlist is that site. It carries the host's usual
  session ceiling and is not journaled, like a thread's browsing context.
  Archiving the Project, relinking its root, turning its mode off, the window
  moving to another Project, or the window's authority ending closes it. On the desktop app the page is a live native view; elsewhere the
  host drives a headless page and shows its picture.
- **Parallel thread pages.** A thread's Browser page is reachable only through
  that thread: its agent tool, a subagent's, and a terminal grant are each built
  for one thread, and the automation service refuses an agent action that names
  a context another thread owns, though the two threads of a Project hold the
  same authority. Actions queue per context, never across contexts, on the
  headless and the desktop Browser. The list of a Project's live agent pages is
  a server route for a window that holds the Project and the thread: it returns
  names (page title and host, thread id and title, whether an agent drives it)
  and never page text or a picture; a paired device reads the same list
  (maintainer decision, 2026-11-12; built for a device the host's own person
  paired; a hub-introduced or restricted device is told only that a
  stored-profile page exists).
- **Browser profiles and extensions.** A Browser page is Private (in-memory,
  per browsing context) unless the person, at a local window or a paired device, puts it in their
  Project's persistent profile or the host's Personal profile; a profile page
  opens only in the desktop app's native Browser, never headless. Octant never
  opens another browser's profile in place. The Work and Code agent adapters
  accept a stored profile request and the task's journaled default profile;
  neither grants access by itself. An agent reads or acts on an origin in a profile page only after a site approval naming the profile, or after the person typed that site into that page themselves (maintainer decision, 2026-12-04);
  a paired device uses profile pages and answers their site approvals as a local window does (maintainer decision, 2026-11-12; built for a device the host's own person paired; a hub-introduced or restricted device is still refused on profile pages). A managed child, named routine
  or selected terminal session may use an existing sign-in only through an
  explicit grant from the person, "this routine or child may use this profile on
  these sites", which is persistent and survives a host restart and an app
  update (maintainer request, 2026-11-12). It keeps its reviewed expiry and
  its host/recipient/model/authority/profile/HTTPS binding, and is restored
  only when a clean host close journaled it as still live; a terminal's
  permission ends with the host. Not built yet: a restored grant takes no
  lease on the background native owner. It is
  revalidated before effects and observations; it owns its context and receives
  no parent authority or transfer permission. See [delegated sessions](#delegated-sessions).
  A hub-introduced or restricted device sees only that a signed-in page exists.
  The person signs out of a profile (closing its pages and removing its storage)
  at a local window or a device they paired (the host admits a person-paired
  device; the phone has no control for it yet), and the host journals
  that it happened without naming a site or
  a cookie. The person may also import another browser's cookies into one
  profile, only by picking a browser and profile in Settings: the host reads a
  copy of that browser's cookie database, asks macOS for the browser's cookie key
  through its own Keychain prompt (a refusal imports nothing), verifies each
  decrypted value against its host, and hands the cookies to the desktop app's
  store without logging, journaling, or returning them; the journal records the
  source, the profile, and counts. The import may be limited to one site and its
  parent domains, which the journal records only as a flag. Purging a Project
  clears its profile with its other data. Browser extensions install only from an
  unpacked Manifest V3 folder chosen with the native picker, or from a copy of
  an extension in another Chromium-family browser on this Mac that the person
  picks in Settings (the native picker needs a local window; the host copies it under
  `browser-extensions/<id>/` and journals the install), start disabled, are
  enabled per profile after the person reads what they can read and change, and
  never load into a Private page; an update that asks for more turns off
  everywhere until reconfirmed, and the desktop app loads them into the profile's
  Electron session, with `chrome.tabs` for the profile's own pages and
  `chrome.action.onClicked` answered by the app. A signed-in page's approval from a phone-started turn is answered on that phone or at any window or paired device that may drive the thread
  (maintainer decision, 2026-11-12; a browser the host's own person paired reads and answers it; a hub-introduced or restricted device never sees it), and a kept screenshot's record names the profile. Detail is in [Browser profiles and extensions](#browser-profiles-and-extensions).

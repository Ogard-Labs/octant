# Settings

How Settings is organised and what its particular pages hold. The kit every Settings page is built from (page header, sections, rows, compact rows, saved state, destructive groups) is in [DESIGN.md: Settings page](../../DESIGN.md#settings-page); provider catalog and model endpoint pages are in [Providers and model endpoints](model-endpoints.md).

## Settings beside the threads

Settings is a page in the window's stage, like the Inbox: the rail and the
sidebar stay beside it and keep working (maintainer decision, 2026-12-23). It
is two columns on the page's own ground with one hairline between them: the
list of its pages, and the open page. The list does not take the sidebar's
ground, or it would read as a second sidebar beside the first. Under Glass and
over a [background](application-ground.md) both columns are as see-through as every
other page: opaque, Settings was the one place where neither showed, on the page
where a person chooses them (maintainer request, 2026-12-27). Settings is a region named **Settings**, not a dialog:
no scrim, no frame, no focus trap, and no close button of its own.

**Opening.** Settings opens from the account menu, the command palette, a link
to a page or a row, and in the desktop app from the application menu. It opens
on the page last used in this window, else on General; a link opens its own
page and row, and a menu still open anywhere in the window closes. The rail's
account face, whose menu holds Settings, takes the
current look, no destination does, and no thread row looks selected. Focus goes
to the row a link names, else to the search field, or in one column to the
title, so a phone's keyboard stays down.

**Leaving.** A thread row, a place in the rail or the sidebar, New thread,
Home and every other shortcut that shows something leave Settings and go there.
Escape and the window's Back go back to what Settings was opened over, with
focus on the control that opened it: a thread with its draft and selection, a
page, Zen or the Usage page. Settings is a step in the
[window's history](workspace-presentation.md#icon-rail-and-window-controls), so
Forward opens it again. Escape works only while focus is inside Settings, and a
press on a page's words or empty ground keeps it there: it closes an open menu,
list or dialog, then clears a search, then leaves. A send
that finishes by itself never takes the person out of Settings.

**What it covers.** The threads under Settings stay as they are: drafts,
panels and running tools keep their place, out of sight and out of reach. A
covered thread is not in front, so it goes on notifying and counting as unread.
A dialog open over a thread or a page goes out of sight with it, with what was
typed in it, and is back afterwards: a link in one can open Settings. From the
application menu Settings waits for an open dialog to be answered.
A native Browser page leaves the window while Settings is open. Zen covers the
stage, so opening Settings from it leaves Zen, and entering Zen closes Settings.

**Unsaved text.** Most settings save as they change. Text typed into a form
with its own Save is kept when the person leaves before saving, and is there
when they come back in this window. It is kept the same way when they go to
another page, or search, inside Settings. A password, a key, a pairing code or a
sign-in code typed or pasted there, also inside a callback address, is not kept:
its field is empty. A field that saves as the person leaves it saves when they
leave Settings too, also one they have just cleared. Text counts as unsaved while
it differs from what the field held when the person came to it, so a field with
its own Save that they emptied is kept as well. A dialog open over a page
goes with Settings and comes back with it. With nothing unsaved, leaving takes
Settings or the page down, so it opens again on what the host says now. A save
the host has not answered counts as unsaved: the page stays, out of sight, until
the answer, and goes down then unless the person is back on it. Words a
field goes on showing after they were saved are not unsaved: the row's own Saved
mark says so, and a form that keeps showing what it saved marks itself with
`data-text-saved`.

**Width.** How much room Settings has depends on the sidebar, the side panel
and a split, so every rule here follows Settings' own width, never the
window's. The list is about 17em wide, at least 236px, and the page's text stands in
a column of at most 760px, or 880px where Settings is 1480px wide or more, centred
in what is left. Below 920px the two take
turns: the list is Settings' index, with its name where a page's title stands
and rows 36px tall, and a page replaces it with **Back to Settings** before its
title. Settings then opens on its index until a page has been used in this
window. A search shows the field with its results under it and no index.
Making Settings wider or narrower keeps the page, the search and what is
typed. The description under a page's title is one line, and wraps in a column
of 720px or less. At 560px or less the text stands 20px from each edge. For a finger the
rows, the field and the way back are 44px. With the sidebar hidden, the list
starts under the window's own controls.

The outline drawn while Settings loads has the same columns at every width. A
saved edit is marked by a small tick at the end of the row that changed, for two
seconds and without moving anything; a screen reader hears "Saved", and a change
with no row of its own says it in the row over the page's title. Changes are
saved in the order they are made, and the last one holds, also when it goes back
on one that is still being saved. When another
window saved these settings first, the change made here goes onto what it saved,
one setting at a time, and neither is undone. Fields that make one choice, such
as an access level or a model on its account, go together. A list whose entries
have no id counts as one setting, and what was taken out of a list in either
window stays out. A change that still cannot be saved says so in words: with the
host's reason when it refused the change, or to make it again when another
window or a lost connection was in the way. Selecting a
result or opening a setting directly clears the search, so the destination is
visible, and focus goes to the row, or to the page's title where a page was
picked. Usage keeps its own full-window view.

A page of four sections or more that runs past its window has **On this
page**: a quiet list of its sections in the empty margin beside the column,
in page order, drawn only where Settings is at least 1480px wide. It marks the
section in view as the page scrolls, and a link opens any folded section before
scrolling to it. In a narrower Settings the margin is not there and neither is
the list: the search and the page's tabs do its work, and a row of links under
the title took two lines from every long page. It stands outside the column, so
nothing it does moves the page.

The search is a row of the list until it is used: its glyph and words stand on
the rows' own edges and it takes a quiet fill under the pointer, while it has
focus, with the shared focus edge, and while it holds words.

## Groups and pages

Long page names wrap in the list. **Appearance** opens on **Theme**: three
picture cards, Dark, Light and System, each a small window (the rail, the
sidebar, the page and a composer) in the colours that theme's own preset paints,
System parted between the two on a slant and saying which it follows now. A
theme chosen by eye was three words in a tray. **Accent** shows six swatches and
keeps any other selected swatch visible. **Theme accent** shows and restores the
preset's own colour. The row's sentence says what the chosen accent does, follow the
theme or replace its own colour, since its name alone read as a repeated label
(2026-12-29). **All colors** reveals the full palette. Custom seed
swatches retain hex readouts and one-click Reset.
**Transparency** is one row of three words, Off, Sidebar and Window, whose
sentence says what shows through now; three drawn cards took a third of the page
to say the same.
The background follows the window's glass. Its section opens on
one row of picture tiles, each a still of what it gives, drawn by that
background's own renderer: **None**, **Pictures**, **Your photo**, **Pixels**,
**ASCII** and **Flowing**, since a choice made by eye was a list of words. **None** gives the plain page and keeps every other choice,
and picking a tile again brings back what it last drew
([Application ground](application-ground.md)). What tunes the chosen one stands in
one **Adjust** fold under the tiles, and a renderer loads when its tile is first
drawn.
Under the tiles stands the live workspace preview, at the current interface and
reading sizes: what it shows is what the choices above and below it make, and at
the top of the page it stood between a person and every setting there. New
interfaces start at 14px. Keep saved sizes, weights, density and font choices,
including a saved 13px size. Editor, terminal and transcript sizes stay independent. The preview shows
project rows, conversation text, a request, the composer and an inspector with
a selected tool; the composer's strip has the parts and the order the real one
has (a start screen's Project and branch or a thread's branch, then the model,
its reasoning, the access level and a thread's context ring). The sample stands
on the two grounds and the one line of the window itself, opaque
or as the glass would tint them over a quiet grey desktop, which lends them no colour of its own. Beyond which screen it shows (**Start screen** or **Thread**) and its size it has no controls of its own: it follows the real theme, scheme, transparency and background as they are chosen, and draws the
chosen background with the renderer the window uses, faded toward the foot and cleared behind the question and
the composer, which stand as on New thread, so what is seen is what the
workspace gets (a picture had no clearing until 2026-12-28, and its question was dark on a night sky); Light, Dark and Glass switches for the preview alone stood beside
the real ones and answered to neither. Reduced transparency and increased contrast keep
the sample opaque. At preview widths up to 680px or 48em, whichever is wider, start with
the conversation so the saved controls are in reach. **Full preview** expands
the sample without saving a preference. **Compact preview** folds it back.
The fonts are set on the Text tab alone, so one choice has one place. Sidebar's
Thread rows editor is the sidebar dialog's editor drawn on the page, part for
part and word for word: the view tabs, the preview with Sample and Your
threads, the layout line with Compact/Default/Detailed and + Spacer, the four
lines open (no fold), Row height, then Copy from and Reset at its foot, with
no Done (maintainer decision, 2026-12-20: the page's fold, its own caption and
its preview beside the layout made one editor read as a second one). The
preview's sample titles are short enough to show whole at a sidebar's width, and
each sample Project carries its two letters in a colour of its own, as a named
Project does in the sidebar.
The preview shares the sidebar row, typography and density. Its rows keep their
natural height and scroll when they need more room. The height choices use
plain labels with this preview. A disabled suggestion switch names the setting
that enables it in the same row, including for keyboard and touch users.
The list holds fifteen pages in four groups, parted by a gap and nothing else:
fifteen rows are read at a glance, and a label over each group made the list a
third longer. A screen reader hears each group's name. When the list is taller than its column, it
fades over 24px at the bottom edge while more lies below, and at the top edge
once scrolled, so a page cut off at its foot reads as a list that scrolls
rather than as the last page (maintainer request, 2026-11-29); a list that fits
draws no fade. The groups and pages, in order:

| Group     | Pages, in order                                             | The question it answers                                       |
| --------- | ----------------------------------------------------------- | ------------------------------------------------------------- |
| Octant    | General · Appearance · Notifications · Keybindings          | Who you are, how it looks, what it tells you and its keys     |
| Threads   | Models · Threads · Agents & limits · Code & worktrees       | Which model answers, and how a thread starts, runs and ends   |
| Tools     | Skills & connectors · Browser & apps · Permissions · Memory | What a running agent may use, reach and remember              |
| Computers | Computers & devices · This computer · Usage                 | Which computers it talks to, what it stores and what it costs |

A page read in one part has that part's name. A page of several has a name of its
own and shows its parts as tabs under its title, each with the name, the link and
the search results it had as a page of the list:

| Page                | Its tabs, in order                                                        |
| ------------------- | ------------------------------------------------------------------------- |
| General             | General · Experimental                                                    |
| Appearance          | Appearance · Text · Sidebar                                               |
| Models              | Providers & Models · Navigator & background tasks · Voice, images & video |
| Threads             | Threads · Instructions · Compaction                                       |
| Agents & limits     | Orchestration · Limits                                                    |
| Code & worktrees    | Worktrees · Editor & terminal                                             |
| Skills & connectors | Connectors · MCP servers · Skills · Integrations · Claude and Codex       |
| Browser & apps      | Browser · Computer use                                                    |
| Permissions         | Permissions · Password manager                                            |
| This computer       | This computer · Data & storage · Diagnostics                              |

The list was thirty rows under seven labels, longer than most windows and
read from the top each time. Tabs and not one long scroll, because the rule below
still holds for each: words elsewhere that point to "Settings › Limits" name the
tab, and the search says the whole way there ("Agents & limits › Limits").
Below, "page" means what one tab shows. **Computers & devices** has tabs of its
own (Devices, Connections, Sync & activity), since its parts share one list
([below](#computers--devices)). The line that says where the page's settings
apply, when they apply in more than one place, stands at the page's foot.

A page holds the settings of one question. No page holds more than thirty
settings, and a page of one to three is
folded into the page that asks the same question (maintainer decisions, 2026-11-25 and 2026-11-26: Permissions
had grown to fifty settings, Appearance to forty and General to thirty-eight,
while GitHub, Linear, Web search, Device tools and To-dos held one to three
each, and Chat and Work each held a single section of defaults). Keybindings
and Usage are one tool each and stay pages, and so is Instructions, two texts
every agent reads first.

The thirty count what a person passes on the page. A row that is drawn only
inside another setting's form or fold, or only once that setting is on, is part
of that setting: it names the setting it belongs to, it stands on the same
page, and it does not count. Search still finds it and a link still opens it.
A result whose row the page draws only in some windows or on some computers
says what it needs beside its page: **needs the desktop app**, in a browser
window, or **needs a linked password manager**. A link that still finds no row
and nothing to stand in for it says so at the top of the page it opened.

"Hub" finds the page, as do the words for what linked computers offer: waking
one, and asking one to sign in (2026-12-29).
Computers & devices has such rows (the steps of the set-up guide, the
fields of a sign-in or a store), and so does Orchestration (the six
bounds in the Review flows Limits fold).

A page that was renamed keeps its id, and a page that was folded away keeps
answering: every page id and every setting id a link may carry opens the page
that holds the setting now, on its row. A folded page's own link opens on the
part it became (Background on its tiles, Sync on Where synced files go), not on the
top of the longer page. A setting whose row became part of another opens that
row, and a row that is not drawn now hands its link to the setting it belongs
to. A list of what happened is landed on as itself, never on the button that
undoes its first line. A page still reading its first answers keeps the linked
row in view as the parts above it fill in, until the person scrolls or presses
something, and a row whose control is not ready takes focus itself.

- **General** holds your identity, app updates, the background service's own
  switches, what the quit shortcut asks, and the default folder.
- **Appearance** holds the theme, the window's glass, the background (its
  tiles, the live preview, its Adjust fold and where it shows), accessibility,
  and theme import and export.
- **Text** holds Typography (the interface, code and terminal fonts) and
  Reading (transcript text size and width).
- **Sidebar** holds the sidebar's width, destinations, headings and rows, and
  the **Views switcher** of a Project's page. The provider icon is one of the
  details a thread row can show, chosen in the Thread rows editor alone.
- **Navigator & background tasks** starts with one line saying what Navigator is, since
  this is where a person first meets the name, then its
  [avatar and color](bots.md#navigator-avatar) and default model, then Automatic model calls (thread titles, the judge,
  memory and decision review).
- **Threads** holds how a thread starts, answers and ends, in this order:
  Access (Default access, whose sentence says what the chosen level does, with
  Strict on or off, and whose details mark says that Auto is recommended, what
  runs unasked at Ask first and Accept edits, with Strict on as well, and at
  Accept edits what Strict off changes (2026-12-29);
  Auto reviewer, Strict), New threads (the
  default model, whether a Git repository is required, Continue after restart),
  Composer, Replies (Stream replies and Reply detail, which cover every
  thread), Settled threads, then one closed fold named **Text conversations
  and folder threads**. The fold always shows. It holds the settings for
  which options appear in New thread, their suggestions and their defaults.
  A folder thread runs at a level as a general thread does, so the Access row
  for folder threads says what Default access says of the same level and Strict,
  in the sentence and behind the details mark (2026-12-29).
- **Instructions** holds Your instructions and Orchestration. Each stands under
  a heading that says who reads it: **For every thread** and **For
  coordinators**. Neither heading is its row's name, which read as a heading
  said twice. A long text scrolls inside its field, at most two fifths of the
  window high, so its count, any error and Save stay in sight.
- **Orchestration** holds how work is split between agents, whichever provider
  runs them, and how long they may take: Coordinators (who starts workers, where
  workers show, how many stay open, how many coordinators a Project has), Model
  roles, Review flows (the checks a change gets), Agents (the posture, how many
  run at once, how long they work), Waiting for agents, Coordinator playbooks,
  Stalled turns (how long a silent provider may stall), and Automations, those
  agents make. A coordinator, its workers and the models they run on are set on
  one page (maintainer decision, 2026-12-23). A section that brings a word of
  its own (agent, role, playbook) says what it means under its heading. Its
  limit on agents at once and the one under Limits both apply, the lower
  winning, and each of the two says so.
- **Editor & terminal** holds the language services, the diff layout, the
  external editor, the apps Open in offers, the terminal's shell on Windows,
  and the terminal's own settings. Those are this client's own, kept with it
  like its keybindings, and never reach the host: **Terminal scrollback**, the
  lines each terminal keeps to scroll back through and search, and how many a
  reopened window is replayed (10,000 by default, 1,000 to 100,000). Each
  terminal holds them in this window's memory, about 10 MB for 10,000 lines 80
  columns wide and more for wider ones, which is why it is a setting. **Ask
  before stopping a busy terminal**, on by default, asks before Stop terminal,
  Close or Restart ends a terminal while a program runs in it, naming the
  program; a terminal at its prompt never asks. The known language servers and
  debug adapters that Octant did not find share one **Not found** row
  in their section, which names them and holds **Check again**, and whose details
  say where Octant looks and that one elsewhere is added by its path; those it
  found, and every one the person added, have a row each. **Add language
  server** and **Add debug adapter** open a Settings form dialog, where each
  missing or wrong field is marked and says what it needs. A row for each missing
  one, eight of them with nothing to press, pushed the terminal's settings a
  screen down (2026-12-29).
- **Computers & devices** joins what were Remote access, Octant Connect and
  Sync ([below](#computers--devices)).

**Compaction** holds the defaults for automatic compaction and sits
in Threads because it is what happens to a long one; each rule can differ per
provider account (maintainer
decision, 2026-12-14; the rows had filled General past thirty, and **Compact
Claude threads** sat apart under Providers & Models). It opens on **When the
window fills** (Compact threads on Octant's agent, Compact threads on a provider's agent), then **When
a thread goes quiet** (Compact quiet threads, Compact Claude threads after a break, Claude threads
between scheduled runs), **Other rules** (Compact near
a usage limit and Background compaction, two one-row sections whose headings
repeated their rows' names before they were one), and ends on **Each account**: one compact row per
enabled account that can compact (an image or video profile cannot), saying
"Uses the defaults" or how many own choices it keeps. Its name opens the rules
that apply to its runtime, one row each: the rule's name, "Default: …" as its
sentence, and a 180px select led by "Use default", as the page's own selects
are: the share for threads Octant keeps on an Octant Harness or
model endpoint account and the runtime share on a runtime's, the quiet minutes
and the usage-limit share on every account, the two Claude cache rules on a
Claude Code account, and Background compaction on an Octant Harness or model
endpoint account (Octant prepares those summaries) and where the runtime takes
it. For Codex, the account's Background compaction row shows its choice and
offers **Open Experimental**. Other account rules stay here. The rules are in
[Automatic compaction](automatic-compaction.md#settings-and-provider-accounts); links to the
rows' places on General and Providers & Models open them here.
Each account's row is the Settings fold (`SettingsFold`), its state at the row's end in the meta
ink; drawn as a compact row it was a filled pill, a second look for the one fold.
**Computer use** opens on one section named for the computer (**On this Mac**),
whose first row says whether it works here (a state word beside the switch: Ready
in green, what is missing in amber, a driver that does not run in red) and
turns it on. Until it works, **Set up**
follows with the guided steps, each step's state a word before its button; once it
works, the same steps wait in a **Permissions and test** fold under the switch,
and where it cannot run here nothing about setting it up is drawn: a full page of dead controls stood there.
The switch shows the saved choice and can be changed on every computer, because the
same choice decides whether anyone may start or use a
[disposable desktop](disposable-desktops.md) there. On a computer that cannot use its
own apps (it says it is not a Mac, or its own app answers that Computer use is not
supported) that is all it decides: the row's sentence says so, its state word is
**Disposable desktops only** or **Off**, and its details say what the computer's own
apps need. Held off there, the switch read Off while desktops could be used, and a
person who had turned it off could not turn it on again. Elsewhere the details say
that disposable desktops follow the switch too. A window that cannot ask (a browser,
a paired device) has no state word, and the row's sentence says to set it up in the
Octant desktop app on that Mac (2026-12-28).
**Remembered approvals** is one group of two fold rows, **Remembered
applications** listing each Project and application remembered from a
below-Full-access approval with **Forget** and **Remembered desktop files** listing
each Project whose agents' files into a disposable desktop on this machine were
remembered, with **Forget**; each says **None** while it holds nothing and opens
when it holds one. **Disposable desktops** holds the billed desktops' **Monthly
cap** first, then its other limits. The cap is the shared number field in whole
dollars with `USD` in its unit slot, alone at the row's end; it offers 50 while
billed desktops are off. **Set cap** and, while a cap is set, **Turn off** stand at
the end of the month's count under the row. Until the host answers, and in a window
it does not answer, the row has no field or buttons and the line under it says why,
so nothing stands disabled without a reason. When no Cua daemon is detected, the
**Cua Spaces** row ends in **Get Cua Spaces**, the ordinary row button with the
glyph for a page that opens outside Octant. **Tool updates** is one fold, last: the
driver's version, its automatic updates and **Check for updates**, then the
simulator and emulator tools Octant ships, each named for what it is (**iOS
Simulator stream**, **Android emulator stream**), and **Check device tools**. An
update row's answer ("Up to date", each tool's state) reads under the row's name
and only its check stands at its end.
**Integrations** opens with plain built-in switches (GitHub, GitLab, Git branch
delivery, second-model pull-request reviewer, and pull-request review guide) so
turning GitHub or GitLab off keeps its switch visible to turn back on. Below
them it draws one section per enabled integration (GitHub, then GitLab, then
Linear), and web search last (the data policy, then the backends), since a
service is what a person comes here to connect. A service is headed by its own mark and name. Its row says whose account
Octant reads, with the connection's state word (Connected in green,
Not connected plain, a failed read in red), and GitLab's says at once when `glab` is
missing or too old; it offers one
main action (**Connect** while nothing is connected) and **Manage**. Manage
opens the account's rows in the card's own group, under the account and on
the page's edges, with no section head inside the card and at most one fold
level: GitHub's are the one-time code while a sign-in is under way, **What
Octant can read** and **Signed-in profiles** as folds whose closed line says
what they hold ("All available", "3 of 4 available", "2 profiles"; a read that
is not available opens its fold, with why), **Connection** as a row (Refresh
status, Enable Projects metadata), **Diagnostics** as a fold (the Git protocol
and the granted scopes), and **Log out** last in a group of its own, its
sentence naming where the authorization is revoked on GitHub. Four section
heads on an indented edge behind a rule read as a page inside the page, and a
head with a lone menu under it as a section with nothing in it. Manage opens
by itself while the service needs the person: a sign-in under way, a command
that failed, an account list that could not be read, or a link to one of its
settings. GitLab's and Linear's Manage opens headed sections under the
card, on the same page edges and with no rule down their side. The switches at
the top say what they show and that they connect no account, so a service
standing on there and Not connected in its own section reads as two things. No line
names an environment variable: where Linear sign-in is not set up on this
computer, the card says so and points to a personal API key. A plugin switched
off takes its card with it.
**GitLab connection** says that `glab` is GitLab's own command line tool, then
shows its version (or Not installed) and which GitLab Octant works with. What to
install or update is said once, on the card. **GitLab addresses** below it has one row per GitLab address a Project's
remote names (a recognised GitLab name, or a host where `glab` holds a login;
any other host, and every host GitHub claims, gets no row) with its state
(signed in as @login, signed out, unconnected, too old), the GitLab version and
the token kind, the reason line of a state (for a login GitLab refuses for
its scope, the token it needs), a copyable `glab auth login --hostname HOST` beside a signed-out line,
and **Check again**, which clears the caches. A paired device shows a note that
the GitLab sign-in is read on the computer that runs Octant: the routes serve
that computer's own windows only. It has no sign-in or log-out button and never runs `glab auth
login`: the login belongs to `glab`, whose flows prompt in a terminal. The
opt-in [Settings display scope](secret-guard.md#file-previews-and-settings)
uses numbered servers and hides account details, commands and error text.
**Copy** still copies the original sign-in command. The states and their rules are in
[Pull requests](pull-requests.md#local-actions). **Limits** opens
on what the person has changed, then what bounds agents and spending, then
Octant's own limits, a line each (see below). The **Workflows** section and its
search results appear only while [Workflows](workflows.md#settings) is on.
While off, links to any of its four limits open the switch in Experimental. **Data & storage** opens on
**Your data**, one section of four rows: **Data folder**, **Backup** (its
sentence names the newest backup's date and size once there is one, read from
the backups on the computer and not from the last button press; a field
with **Name (optional)** over it in the row label's size, 180px as every Settings field, its placeholder the form a name takes
("before-upgrade") and no spelling marks, with **Create backup** beside it (named by
its placeholder alone, the field read as filled in, and with its name on the line the
row's sentence lost a hundred pixels, 2026-12-28), and
a name the host would refuse said in red under the field, whose edge stays red while
the person types in it: a name is lowercase letters, digits and dashes and starts with a
letter or a digit, since it becomes part of a file's name), **Restore** and **Export
my data** (its button says Export). As four sections of one row each they cost
a screen, and the export was named three ways (section, row and button). **Data folder**, in
Octant's desktop app on macOS and Linux, is where this
computer's Octant keeps its data, with **Show in Finder** on a Mac and
**Move…**, a line while a move waits
for the next launch (**Don't move**, **Relaunch now**), and after a move
**Previous data folder** with **Move to Trash…**, and why that folder stays
follows Your data's group as every Settings notice does; its rules are in [Desktop and
host lifecycle](host-lifecycle.md#data-folder-location). Then come **Tool-call records** (**Keep tool inputs
and outputs**), **Xcode builds** and **To-dos**, the computer that keeps
the list, then **Thread retention** and, last on the page and in a destructive
group of its own, **Purge thread history**. A link to a folded page opens
the page that holds its settings now, and the command palette finds a page by
the command of a page it took in, typed whole ("Settings: GitHub") or by name;
it does not offer the name of a switched-off plugin's page. Web search's rules are in
[Web search backends](web-search-backends.md#settings). An earlier Privacy & data
group had grown to seven pages answering three different questions, Modes stood
apart from the models its pages choose, and Advanced held two pages. This computer opens on Computer resources (automatic or manual local-work limits,
Pause new work, and **Keep the computer awake while agents work** — `Always`
by default, `While on power`, or `Never`, one row whose one line is a quiet counts-only status
that reports held, idle, or unavailable and never shows thread titles (live on
the desktop app, and as of the last load in a window with no desktop app), with
what it prevents behind its details mark, since the explanation, the state and More
stacked to four lines beside one select; **Load readings** is one row whose sentence is the figures, cores, memory and CPU, with the last reading and why new work waits behind its details mark, because four lines of figures read as a block among one-sentence rows; **Automatic limits** saves at once, as every switch does, and is held while new work is paused, since switching it would start that work again; one **Save** under the four numbers covers those four only, keeps what was typed when it fails or while it is on its way, and is held until one of them differs from the saved one; a change that failed is said under its own row for as long as it is true, and settings that could not be read again say so above the card, with **Retry** (2026-12-29); how many agents may run at once is on Limits), ahead of the background service (see below); General had
opened on those ten rows, before who the person is. General opens on Your identity (the profile, whose Name, Email and Avatar color are rows like every other, the label on the left and the control at the end, because labels above two half-width fields were a third form style; the section says all of it is optional, so no one field is marked so), then **Hide account emails and usernames** (off by default, kept on this device only): when it is on, every place this window draws an account email, username or signed-in name shows a placeholder of similar width instead of the value. Click the placeholder, or press Enter or Space, to reveal it; it hides again when that control loses focus, including when its popover closes. The real value is not in the page, its title or its accessible name while it is masked, so copying and a screen reader cannot read it. Stored accounts, what agents see, and other computers stay as they are. The profile editor's own fields stay editable so a name or address can still be typed. The account face draws the person glyph instead of initials while names are hidden; a photo they imported is left. **Your instructions** (a
multi-line field with its count, limit, a likely-secret warning, and Save,
read-only where the window cannot change it) and Orchestration, the same field
for coordinator threads ([Octant instructions](octant-instructions.md#settings)),
open Instructions. **Hide account emails and usernames** remains
independent of the [Broadcast display policy](secret-guard.md#broadcast-display-masking).
Broadcast is off by default. Its [transcript](secret-guard.md#transcript-rendering),
[terminal](secret-guard.md#terminal-rendering),
[diff preview](secret-guard.md#diff-previews) and
[file preview, Usage and Settings](secret-guard.md#file-previews-and-settings)
rendering scopes have no Settings control, saved preference or effect on
the existing reveal action. Threads has a **Settled threads** group with **Settle threads automatically** (the master switch, setting id
`put-away-when-done`, on by default; it was labelled **Settle threads when they're done** before the
rules existed; its id and deep link are unchanged and its earlier search words still match) followed by its rules:
**When its pull request merges** and **When its pull request closes without
merging** (on by default), **Keep threads that have an open pull request**
(off by default), then **Settle after no activity** (a select,
setting id `put-away-when-inactive`, **After 7 days** on a new store and **Off** on an existing
one (maintainer decision, 2026-12-13), or 1, 3, 7, 14 or 30 days; at start-up the host journals
`threadSettleRules: {}` into a store that holds threads but never saved settings, so the choice
is made once and a later write of any kind keeps it, and journals the default into a store
with no threads and no saved settings, so it keeps the 7-day default after a restart; its help text says a queued follow-up, a wake-up, an automation or an unanswered
question waiting on the thread keeps it open and that
settled threads are archived by the setting after it), then **Archive settled threads**. The rule
switches are disabled, with their choices kept, while the master switch is off; each saves the
whole `threadSettleRules` setting, and Navigator manages it beside the master switch. The rules
are in [Workspace](workspace.md#thread-visibility-and-completion); they are changed on the
desktop only.
Threads also has a **Composer** group with **Suggest my next message**
(**In reply** by default, **Prefer provider**, or **Off**) and a switch for
general threads; the switches for text conversations and folder threads stand
in the **Text conversations and folder threads** fold with their other
defaults. The switches keep their separate stored choices and start on.
Off disables them without changing those choices. Tools off conversations never offer suggestions.
In reply works with every provider. Prefer provider allows a supported provider to
make an extra request on the same account. The row's one sentence tells
the person about possible plan or API usage before they choose, even while
Off. The selector announces it and the row's details mark explains the extra request.
The general threads row says which threads it is for, every one but text conversations
and folder threads, since nothing else on the page did (2026-12-29).
See [prediction sources](native-harness.md#next-message-predictions) for
eligibility and fallback. The [composer](thread-view.md) accepts a suggestion
with Tab or Right Arrow and hides all choices with Escape. Alt or Option with
Up or Down cycles through the available choices. The group also has
**While a turn runs** (Steer or Queue, Steer by default, kept on this
device only), which says what a Chat, Work or Code message sent during a turn
does (Chat since maintainer decision, 2026-12-13)
([Thread view](thread-view.md#message-queue-and-stop)).

**Notifications** is a page of its own after General (maintainer decision,
2026-12-17: the phone's push keys and the automation alerts had grown General
to about 4,900 pixels). It opens with **Desktop notifications** (Banner,
Sound, Banner and sound, or Off for every banner; Banner by default in the
desktop app and Off in a browser; kept on this device only) and its **Show
notices in the app** switch, off by default, a row of its own
([Workspace: Desktop notifications](workspace.md#desktop-notifications)), then
what Octant sends while a person is away: **Phone notifications**, whose second
row, **Send through**, chooses between a [phone notification
service](octant-connect.md#phone-notifications) and **Your own keys** and says
under the choice who can read what. It offers **Octant's service** once there is
one, and **Octant Connect server…**, which opens the address in a Settings
form dialog, filled in with the Connect this computer is signed in to. The
address is kept only when a service answers there. With **Your own keys** the
Apple push key and Google service account are rows in the same group, with
**Development build**, and they are hidden while a service sends, since nothing
uses them then. Where [Octant comes with a
service](octant-connect.md#the-address-octant-comes-with), the switch says that
notifications go through it and that it cannot read their text, and **Send
through** and its rows are in a closed **Advanced** fold, since another server or
your own keys reach only an app the person built and signed themselves. The fold
names the way in use when it is another one. Each key row says whether it is stored, with **Add key…** or **Add
account…** opening the fields in a Settings form dialog (a key is set once,
so its four fields no longer fill the page every visit). The group's last row,
in the shared notice as Automation notifications ends its group (a grey box
under the group was a second notice look), shows the host's audience, whether a pilot is required,
pilot size when applicable and aggregate registration and failure counts, in
plain words: a pilot is a trial group ("Trial group of 4 phones."), and
that only a trial group may get them is said only where the audience does not
already say it (an audience that is off).
Unavailable counts stay distinct from zero. Who receives them is said only
while this computer can send, and with one of the person's own keys stored only
that key's phones; with the switch off or no key stored the line says that this
computer sends nothing, and the counts stay (2026-12-28). This snapshot proves
neither permission nor delivery. A browser window cannot set phone notifications
up, so there the group says to open this page in the Octant app on the computer
that runs the threads (2026-12-29). The page does not point at **Push sender**:
that switch is drawn on Computers & devices only for a computer still in a group
from before, so on every other computer the way there led to nothing
(2026-12-29). Next comes **Automation notifications**, whose on and off is a switch like
every other setting's, in one card with what delivery looks like now as
ordinary rows (one **Delivery** row, Not set up, On or Off, since a provider
delivery row over a delivery row said one thing twice; with push set up and no
phone registered, one line says to pair a phone and turn notifications on in
the Octant app, instead of **Off** and **0**) and, while push is not
set up on the computer, that notice as the card's last row. Each section's first row is named for what it does
(**Banners and sound**, **Send to paired phones**, **Send automation
updates**) and carries the section's introduction as its sentence: a first
row that repeated its section's title, under an introduction standing loose
above the group, read as the same thing said three times.
Permissions opens on **What you have allowed**, since what a person once said
yes to is what they come back to take away: remembered websites and remembered
tool approvals as fold rows that open while they hold something, then a row each
for what Computer use and Browser remember, with how many and a button that
opens that page. Then come the files no agent may touch, the provider tools the
person blocked, the network places agents may reach (**Network limits**, which
holds the safe networks), what they may do on the person's servers, and last
**Protections**, what Strict holds a thread to. The counts and waits that
bound unattended work are on Limits (see below). Profile was a page of one
control, and Access was the other half of the question Permissions answers, so
the rail listed pages a person rarely needed alone; links to those pages open
the page that holds them now. Data & storage holds what the host keeps
(caches, backup, recovery, export, retention, purge, the to-do list's place),
with room for a setting of what Canvas mirrors. A backup is put back only while
Octant is stopped. In the desktop app that runs this computer's Octant, the
**Restore** row has **Restart and restore…**, which asks first (the backup's
date, that everything recorded since is lost, and how many agents would be
stopped) and then does the whole of it
([Host lifecycle](host-lifecycle.md#putting-a-backup-back-from-settings)). With
no backup, in a browser or on another device, and while the background service
runs Octant, the row has no button and says why. What
**Create backup** and **Export my data** did is said in their own rows, under
the button. The purge row names what the
scope chosen above it covers ("Expired threads on this computer", the
Project's or the thread's own name) and says in one sentence what goes: a
computer or a Project loses only threads past their window, a Project also its
memory and canvases, and a chosen thread goes whatever its window is.
**Purge…** is `destructive` and asks in the shared confirm dialog, whose question
names the same thing ("Purge Dive plan?") and says that it cannot be undone and
that backups made before it still hold the history. With no Project or thread
chosen it is held, and the row says to choose one.
What it deletes and keeps, in words ("thread history", "the usage totals") and
never the store's own ids, waits in the group's **What a purge removes**
fold under it, since in view it ran to five lines and as the row's details its
chevron sat indented. A retention window applies when it is chosen, as every other select on
the page does; a separate Set button under the select pushed the row's sentence
down. The select shows the window saved for the chosen scope, so the choice in
view is the one in force; a Project or thread with no window of its own reads
"Not set". The data folder row names the folder itself beside **Move…**, with
the whole path in its tooltip; the full path as a line of its own under the
sentence made the row a line taller to say what the name says. On a Mac an
outline **Show in Finder** stands between the name and **Move…**, since a
folder named but not reachable left the person to find it by hand; the
request names no folder (the desktop shows the one it runs on), and a browser,
a paired client or Linux, where the app names no file manager, draws no
button. **Browser** holds what the agent's Browser keeps and may
fetch or send (extensions, profiles and accounts, automation permissions, the uploads and
downloads switch and limits,
captures kept per thread (a lower number asks first, and a typed number is
read when the field is left), keeping the Browser **Without windows** (not "Background", the name of the look's own setting) and
recorded flows), which
filled Data & storage past 6,000 pixels; uploads, downloads and captures came
from Permissions once Browser had a page, so Permissions answers what agents
may do and Browser what it keeps. Its sections are named without the page's own word ("Extensions", not "Browser extensions"), and each list says
what it holds in the section's sentence, then has one row per item, and its Add
(Install extension…, New account profile…, New permission…) as the last row, or
at the end of the empty line while there is none. **Automation permissions** holds
session permissions and recurring downloads and uploads in one section: Refresh at
its head, one row per permission of every kind, and one **New permission…** menu
that offers each kind; as three sections of one shape they read as one list split
in three. When nothing can take a permission yet (no Browser
profile, or no automation in the Project), the button stays off and the
empty line beside it says why. Each list is a permission, not a "manifest".
**Diagnostics** opens on **Health**, one row that answers the question people
come with: a state word and one sentence, from what the host read and nothing
else. **No problems found** needs the database's integrity check to pass and its
layout to be current; **Needs repair** says to save diagnostics before a
restart; low memory and a run that ended without a clean stop are said in amber.
A count of connected windows, open sessions or recorded events is no sign of
health and is not read as one: the number of read models stood beside the number
of events as "42 recorded, 42 applied", and read as work left undone where the
two differed on a computer with nothing wrong. **Refresh status** is at the
section's head. Then **Reports**, whose note says which to start with
for an ordinary problem, since four rows gather something to send (Troubleshoot Octant, Save diagnostics and the failure report,
which asks what failed, for the ID shown with the error and for a
description, in
the Settings form dialog from **Export a failure report…**, because labels over
full-width fields were a form of its own among one-line rows). Last is
**For support**: one **Copy**, which
takes the versions, ids, readings and capabilities as plain lines and never a
path or a Project's name, and under it **Details for support**, one closed fold.
It holds **Versions and
ids** (Octant version, wire version, computer id, instance, all in the code
face, as things to quote), **Capabilities**, **Readings** (counts and states in
words, all in the ordinary face: one value face per group, each named for what
it counts, so windows are those of the last 24 hours and not the ones open now,
then **Journal growth**) and the **Data
map** with every path. Its facts are the ordinary
rows This computer draws its facts with, the label in the row label's 14px ink
at the start and the value at the end, because small grey labels here and dark
ones there read as two kinds of fact; the data map's facts read the same way
inside its folds, for the same reason. Capabilities have no value, so they are
one row of tags: as a row each, six names took six 52px rows with
nothing at their end. Its lines are balanced, as the On this page row's are,
so no tag sits alone under a full line. While the status cannot be read the
fold still holds Journal growth and the data map, and a link to any of its rows
opens it.

**This computer** keeps what the computer is and does: its resources, the
service, its memory, its automation notices and maintenance. **Background
service** is one group for one thing, where a service section, a policy section
and a lifecycle section had held three rows between them: **Automatic startup**
is a switch ("Starts Octant when you sign in to this computer. On since Aug 11.", the
app's short date, not a long date with the year and the minute; held, with the
host's reason, where the host cannot change it), then what runs now (Runs as,
Octant version, Uptime), then **Restart or stop**. A
reason the host gives in a row's sentence keeps each hyphenated word on one
line ("per-user"), since the row broke it after its hyphen. A
limit with a unit ends at the field column's edge with its
unit after it, so the limits stand in one column. Its buttons say only their
action (**Save**, **Pause**, **Refresh**, **Restart**, **Stop…**,
**Reset**), the row's label naming what they act on and the spoken name
keeping the whole phrase ("Save limits"). **Stop…** is `destructive` and asks
first, "Stop the background service?": running work is interrupted until Octant
starts again, this window loses its connection, and threads and settings are
kept. It names no number of threads, since the status counts open provider
sessions as they were when the page was read. **Restart** stays `secondary` and
asks nothing.

Each computer's state on Computers & devices is a word before what its row
offers (Connected, Can't be reached, Not allowed), never its host id or a
reason code, and the line that says how an action went names the computer
through the same label as its row ("Revoked this device's access to Office."),
masked where the row is; it said the raw id. On a connected computer **Revoke…** is `destructive` and asks first,
since this device must then pair again; **Remove…** is `destructive` and asks
first while this device's key may still work, because it deletes that key. With a
key that has expired, was revoked or lost, or whose computer changed identity,
it only clears the entry, so it reads **Remove**, is `secondary` and asks
nothing. Maintenance's rows are **Pane
layout** and **Window size and position**. Resetting the pane layout
replaces the current workspace's panes with one start pane and preserves
threads, other layouts, sidebar and dock preferences. The panes are behind
Settings, so the row answers "Layout reset." once the reset is saved, and says
nothing if it failed. With that answer comes **Undo**, before **Reset**, for as
long as the page stays open: it opens the same surfaces again in the same
splits, sizes and order, each as an ordinary open the host checks, and answers
"Your panes are back.", or "Not every pane could be put back." when one of them
is gone or something else has been opened there since.

The data map names things for what they hold: **History**
is the record of everything that happened on this computer, and **Current
state**, rebuilt from it, is listed only when it is a separate file (not
"Workspace", a word the app already uses for other things) (both were "Journal"
and "Projections", one file listed twice); credentials read "Keychain · 9
items" ("Credential store" off a Mac) with the service names behind the rows'
quiet **Names** disclosure, which opens in the value's own column (a chevron
fold there was a third left edge for folds); a label stands on its value's
first line, not halfway down a tall one; a subhead (Artifacts, Caches) or a
Project starts after a hairline, 12px down, like a row; service names are in the code face, and a path is read, not
copied, so it is in the ordinary face, from the data folder down
("data/chat/scratch"), with the whole path in its tooltip; one too long for its
line breaks after a slash, never inside a name (a full path wrapped mid-word,
and cut with an ellipsis a bound folder's path was shown whole nowhere); what leaves this computer reads each kind's sentence under its name, in the meta line's ink, since a sentence set at the row's end stood ragged on its left over two lines; and every Project sits in one **Projects** fold, so the On this
page row names only the page's own sections. The Data map is reference
material: one group among the details for support, holding two fold rows, **Octant's own files**
and **Projects**, each closed line saying what it holds ("25 places on This
Mac", "3 Projects"), because as two folded cards of their own they were a
second fold look; Journal growth is a fold row under the readings, its closed
line the totals, that opens to its table, in the rows' 14px with its head and caption in the
meta line's 13px, each kind named in words ("Code thread", not
"code-thread"), and the 14-day lines are left out when most kinds draw the
same shape, which says nothing the totals do not. Together this took
Diagnostics from over 6,000 pixels to about 2,000.

On Computer use and Diagnostics a folded section is a row like any other: its
name in the row's ink and weight, and what it holds ("None", "No cloud machines")
at the row's end. On Permissions every fold is the one fold row
(`SettingsFold`) at the end of its section's group, closed until opened unless
what it holds is in force or waits for a decision: Remembered websites and Remembered tool
approvals, Built-in protections, Safe networks while limits are off and
Recently refused, What each profile allows and a Project's own servers, and
Configure protections with its Advanced protections and limitations inside it. Four fold looks on one page (pill names, the browser's
own disclosure, single-row cards and an indented chevron line) read as four
controls, and closing what is rarely opened took the page from 3,824 to about
3,300 pixels at 1440 wide. A bold heading on the page ground with its summary beside
it was a third section style on pages whose other sections are groups. AI
lists each provider kind on the page of what it serves: Providers & Models
holds the agent runtimes Octant drives (ACP agents, CLIs, the Agent SDK, RPC
runtimes).

When this window holds a paired computer, **Threads**, **Providers & Models**,
**Navigator & background tasks**, **Orchestration** and **Compaction** share a
**Computer** selector. It starts on this computer and hides during provider and
endpoint setup. The heading names the selected computer in place of local scope
labels. A paired computer must confirm that this session acts as its own person
at **Full** access. Recheck while the page is visible. Offline, connecting,
incompatible and narrower pairings show a status in place of the controls.

With the [Settings display scope](secret-guard.md#file-previews-and-settings)
on, the selector shows **This Mac** or **This computer** and gives each paired
computer a number. The number follows the computer when the list changes and
appears in its heading, access notices and provider sign-in prompts.

On a paired computer, **Threads** shows just **Settled threads**, with the settle
rules and archive timing. **Providers & Models** runs discovery, the catalog,
installation and account setup, key entry, model endpoints and provider channels
against the selected computer. It can adopt a binary from that computer's latest
scan. The native file picker, secret store setup and desktop-managed OpenCode
updater stay local. **Orchestration** edits that computer's model roles, its
**Agents in threads you start** choice and its **Choose agent models per thread**
switch (one record with the roles), its review flows (through the flows' own
route, under the rule its model roles follow), whether its threads start agents,
with the agents' limits, and its stalled turns. Coordinators, Waiting for agents,
Coordinator playbooks and Automations are this computer's own and are hidden
while another computer is selected. **Navigator & background tasks** edits that
computer's Navigator avatar, models and automatic model calls. **Compaction** uses its
defaults and provider accounts. A link to any other row opens this computer's
page. No credential, model or local desktop bridge follows a change of computer.
A settings replacement uses the version the person edited. If it has changed,
offer **Reload settings** before another attempt.

**Provider channels** includes **Usage access**. One switch per supported
runtime lets a person stop reading that runtime's local history for
[Spending](provider-usage.md). It applies to all its accounts on the selected
computer because accounts can use the same session files. Start with the
existing readers enabled. Request accounting, plan limits and other computers
are independent of this choice. The Codex, Claude Code and Antigravity
cards show the selected computer's observed plan limits. A paired card
reads the existing snapshot without launching a provider or installing a hook.

**Providers & Models** shows the person's providers, what the scan found, their
model endpoints, the Advisor and one closed **Advanced** fold. The list's head holds **Check
again**, which scans this computer and checks each provider that is on. **Found on
this computer** follows the list only while the scan found a runtime that is not
in it, or while a scan the person asked for has an answer to give; it is silent
otherwise. A finding's state is a word (Ready, Needs sign-in, Not compatible,
Doesn't start) before its **Turn on**. **Model endpoints** is a section of its own
once there is one, with the **Advisor** under it; before that its empty line and
the Advisor are in Advanced. **Advanced** holds,
in this order: Defaults (How long approvals last, whose choices **Up to the whole
session** and **One action at a time** say what each does, in a select wide enough
for both; neither choice keeps an answer for the Project, 2026-12-28), the endpoint line, **ACP
agents**, the Advisor, Claude Code, Provider channels and Let through under Strict, Octant's
own OpenCode copy, and the Provider catalog. On a paired computer it holds the same
rows but for the OpenCode copy. It opens by itself for a link to one
of its rows, and its rows keep their ids. Those sections stood open under the
list as five empty lists and a catalog.

With no provider added, one group takes the list's place: the marks of the
providers Octant drives, **Connect your first provider** with one sentence, and
**Add provider**, filled, the page's one thing to do. A window that may not change
providers says where to do it in one line.

A length of time is written the way the number fields' units are (`30 min`,
`2 hr`, `s`), in the menus too, so one page never writes it three ways.
Stalled turns says what a stalled turn is, shows its **Stalled-turn limit** and folds its three other limits
under **More limits**. **Add provider**, the last row of the list, is a secondary button in
words alone, as every Add in a list is, and opens one
wizard for every kind (maintainer decision, 2026-12-17): its first step lists
the accounts, every API provider (the sign-ins and the named services) and
**Custom endpoint** (Azure AI Foundry, Amazon Bedrock, OpenAI-compatible,
Anthropic-compatible, Local (Ollama)). **Model endpoints**, every endpoint Octant calls over an API itself,
follow the providers in their own section, with **Add endpoint** as its last row,
which opens the same wizard. A
sign-in endpoint (ChatGPT plan, OpenRouter) shows its terms under its choice
once chosen and signs in from the wizard's main button. Two places to add a
provider (an account form here, endpoints on another page) had people
looking for an API key's home on the wrong page. The **Advisor** follows
Model endpoints in its own section, one role row, because only a thread that
runs on a model endpoint has one, and waits in Advanced while there is no
endpoint. For OpenCode, choose
**OpenCode login** to use a local copy and `opencode auth login`, or
**External server** to enter a server origin and password. Only local copies
use Octant's installer and updater. For an external account, manage model
sign-ins and updates on that server and replace the password through
`octant provider key set`. [OpenCode](provider-runtimes.md#opencode) explains
which Projects can connect. **Orchestration**
holds what a coordinator, a worker and an agent run on, whichever provider
runs them: it opens with **Coordinators** (Starting workers, Automatic worker
review, Show workers, Open workers per coordinator, Coordinators per Project), then model roles with **Agents in threads you start**, the choice of whether an agent of a thread the person starts uses the thread's model (the default) or the roles, and under it **Choose agent models per thread**, a switch, off by default, that adds an Agents row to the model picker of a thread the person starts, where they choose the model its agents run on (maintainer decision, 2026-12-23; [Model endpoints: Model roles](model-endpoints.md#model-roles), [Thread view: Agents row](thread-view.md#agents-row)), **Review flows** (which checks a change gets and which role does each: the flows as strips of stages, the checks outside the flows, **Use flows in** and a **Limits** fold of six bounds; it follows Model roles because a stage names a role and edits that role's models in place, [Review flows: Settings](review-flows.md#review-flows-1)), **Agents**, **Waiting for agents**, **Coordinator playbooks** (Steps per playbook, 16; Playbooks per Project, 32; Step result size, 32 KB, shown and typed in KB since a bare 32768 read as a count; each with no ceiling, [Coordinator threads: Playbooks](coordinator-threads.md#playbooks)), **Stalled turns** and **Automations**. **Navigator & background tasks** holds Navigator's
models and Automatic model calls. No page is named after the built-in harness:
a page under that name held settings that reach every provider, and a person
who runs Claude Code or Codex did not look there (maintainer decision,
2026-12-23; the page's old links open Orchestration, and each moved setting's
link opens its new row). Voice &
images holds transcription (one Transcribe with menu: Off, Apple Speech on
this Mac where the host can run it, each endpoint's transcription model,
Other model…, a select at the row's end whose one sentence says what the choice
does now, since stacked under its sentence it read as a second row style; what
the row is for and how to name a model wait behind the details mark, since all three ran
to three lines beside the select, and its list lines up with the select's end;
Apple Speech says whether its model is on this Mac, with a
Download model button beside the select that fetches it on request), the dictation Language and Your
dictionary, speech (one **Read aloud with** row that says which voice reads,
this computer's or an endpoint's, or this computer's while that endpoint cannot
be used, with **Choose a voice…** or **Change…**), the
Microphone dictation records from on this computer, a Test
microphone row that plays a
short clip back on this computer, the image providers, custom image
sources (a row per source that says what it runs), with **Add image source**,
**Add image provider** and **Add video provider** each the last row of its list,
the secondary button in words alone (it opens its form below, not a menu, so it
carries no chevron, and reads **Cancel** while the form is open). A setting that needs an endpoint nobody has added is the
first row of its own section, the empty line that says what it needs with **Open
Model endpoints** at its end; while nothing here works yet, dictation and reading
aloud are one **Speech** section with that one line. Notices over the page's first
heading said the same thing four times. The form's fields stand as Settings rows, label at
the start and control on the content edge, since labels over fields in two
columns read as a form of its own among the page's rows,
and, once two image providers are ready, **Used without asking** with one
select, **Image provider used without asking** (First ready provider, then each ready
provider by name), the one a general or folder thread at Full access, or
outside Strict, uses instead of asking when its Project keeps no choice (maintainer decision,
2026-12-07). The Provider catalog lists every bundled driver of both kinds and
sends each one to the page that configures it. A sign-in
endpoint's row says who is signed in, its detail page offers sign out and
sign in again, and its configuration fixes the base URL and asks for no key. The
instances, commands, and credentials are the same on every page. A setting lives
on the page of the thing it changes, and a moved setting keeps answering links
to its old page. Appearance holds the look (theme, window glass, accessibility and
the background), Text (typography, and Reading: transcript text size and width)
and Sidebar, in five groups (2026-12-29), since one long Layout group held a tall list
and six rows about other things: **Layout** (width, the icon rail and plan usage at its
foot), **Thread list** (Headings in the thread list, off by default; **Thread groups**
([Thread groups](workspace.md#thread-groups), off until the person turns it on or chooses
Groups in the sidebar; on, it shows **Let agents suggest groups**, on by default, and
**Sort new threads into groups**, off by default; off, it keeps the groups and rules; the
person's paired phone has the same switch for each computer under Settings › Threads, and
the two under it stay on the computer; it stood under Experimental until 2026-12-27, whose
links and search words still lead here); and the Project view switcher), **Destinations**
(listed in the three places they can have, **Shown**, **Under
More** (**In the account menu** while the More row is off) and **Hidden**, so
the page reads as the sidebar will; each row has a handle to drag it by, within
its place or to another, up and down arrows as the keyboard way to move it, and
a "…" menu that puts it in another place, and a move is announced with where
the row landed ("Board moved to Hidden, position 1 of 2"); Inbox cannot be
hidden, so its row says "Always shown" in the menu's place, a row the sidebar cannot draw
yet says what it waits for beside its name ("Appears once GitHub is connected",
2026-12-28), and only the
workspace destinations (To-dos, Board, Agents, Automations, Artifacts) can wait under More; and the
More row), **Background**, and **Thread rows**: the slot-based row editor on the page itself, one
list at a time (Activity, Projects, the sidebar's own names for the two views whose rows differ), drawn as the sidebar's dialog
draws it, with the live preview above the layout at a sidebar's width and
Copy from the other list and Reset at its foot. A page says once what its settings apply to, and only where that differs from
row to row: one line at the page's foot names what most of them apply to and then
the exceptions ("Applies to this app, except Default folder, which applies to
this computer."), the first two and a count when there are more than three; a
section whose rows all differ is named once by its heading ("except Agents and
Coordinator playbooks"); it wraps where the window is narrow, since the exceptions are the point of it. A row
most windows do not draw, such as the choice between two image providers, is left
out, and so is a row the page does not have now: one this window cannot draw, such as
phone notifications where the computer sends none, one that is still being read or could
not be read, one that comes with a switch that is off, such as the two under Thread
groups, or one on another tab, as Usage's preferences are while Requests is in front
(2026-12-28). No row carries a mark of its own, since on a mixed page nearly every row had one,
and a page of one place says nothing in view and keeps the scope in the header
for a screen reader. Settings folds long choices it does not need
open: the built-in background pictures are the **All pictures** fold under the tiles,
whose closed row names the picture in use, and
the dials that tune it stand in its Adjust fold. A picture's tile
takes the room its still and its name need; hover, focus and the picture in
use are drawn on the still and the name, never as a ground behind the tile.
The ASCII field's pattern, characters, density and speed sit in that fold. The starter set menu gains a "From plugins" group, each entry named with its plugin, while installed, trusted and enabled plugins offer grounds; a pick is copied and saved once. Importing a theme file whose photo is not on this computer leaves the photo out and says so in one quiet line under the import buttons, whose two lines are kept from the first paint, so nothing moves when it fills in. A Pixels ground showing another scene drops the dead photo quietly, since it draws no photo.
Rows in Settings are `SettingRow`; rows everywhere else are `surface-row`. Both
draw the same hairline. A row has a sentence only when its label and control do
not already say it, and never one that restates them. The sentence fits
one line beside its control at the column's ordinary width, about 70 characters, and a
section's note fits two lines (maintainer decision, 2026-12-27): most rows ran to two
and three lines, and a page of twelve settings read as an essay. **Details**
(`more`) is for a whole further fact with a consequence, never for one clause that
belongs in the sentence or nowhere. It waits behind one quiet mark, the 16px info
glyph at the end of the sentence, named "More about" the row for assistive technology;
as a chevron and the word More it stood on every other row and read before the setting
did. A default is named beside a value control (`defaultValue`, `atDefault`) rather
than in the sentence ([Design system: Settings page](../../DESIGN.md)). A safety
condition, an assurance or a cost is never dropped to make a sentence short: its first
sentence stays on the row and the rest moves behind the details mark.
Each sentence is whole and says what the setting does for the person ("Lets an agent
save files from web pages."), never the mechanism behind it: an endpoint, a runtime, a
wake, a prompt cache. A condition is written out with the name of the choice it hangs
on ("With Strict on, Octant asks you before each download."), since "Only Strict below
Full access asks first" took a second reading (2026-12-28). It holds whatever the setting
is, its default first: a switch's says what on does, and a value that can be Off, Never or
the provider's own is never "this long" (2026-12-28). A setting renamed for this is still
found in Settings search by its old name.

**Settings › Limits** opens on one row that says whether anything was changed:
"All limits are at their defaults", or "3 changed" with **Show changed**, which
narrows the page to those, and **Reset**, which asks first and names each limit
with what it is and what it goes back to. A reset touches those limits alone and
leaves what was set on a thread, a Project or a coordinator. The row vouches for
nothing it could not read. **Agents and spending** comes next, the two limits
people come for: **Agents at once** (4, 1 to 16), the most agents Octant runs on
this computer, and **Spend ceiling**, which says that a ceiling belongs to a
thread or a Project and opens the switch on Usage that shows it there, since
there is no ceiling for the whole computer to set here.

Every other limit is one line (`SettingsCompactRow`), under a section whose one
sentence says what its limits are about: its name, which opens what
it counts and what holds beside it, and its value at the row's end. The default
is named beside the field once the value differs, so a changed limit stands out
in a plain list; a limit where 0 lifts it says "0 is no limit" while it is 0,
and a Strict-only limit says **Under Strict** on the closed line, with what holds
outside Strict under its name. The unit follows the field in a slot of its own,
so the fields of the page end on one edge (the title does not repeat the unit;
the field's spoken name does). In a narrow window the name wraps and its state
goes under it, so the field keeps its size and stays on the page. As rows with a sentence each, twenty-odd limits
nobody had changed ran past three screens.

**Octant's own limits** are host settings, most of them here and the rest beside
what they bound, in sections of number steppers (1 to the stated top, unless a
limit can be lifted with 0) and switches
([Octant's own limits become settings](approvals.md#approval-policies)):
**Tool steps** (Tool steps kept per turn, 64; the same at Full access, 0, no
limit; Extra turns an agent may start by itself),
**Wake-ups and messages** (Wake-ups an agent may set in one thread, 8, up to 64;
Times messages may start a thread in an hour, 30; Replies back and forth before
threads pause, 10; Questions to other threads per turn,
3, up to 20, under Strict only; Reads of other threads per turn, 8, up to 64,
under Strict only; Waits for other threads per turn, 4, up to 32, under Strict
only; and the switch **Run missed wake-ups on return**, on),
**Octant Shield** (Denials in a row before you decide, 3, up to 50; Denials
per thread before you decide, 20, up to 500), **Pull requests**
(Turns per pull-request watch, 10, up to 100; How long a pull-request watch lasts,
3 days, up to 30; Auto-fix tries per failure, 3, up to 20), **Waiting** (How late a
follow-up may run, 24 hours, up to 720; How long a provider command waits for
you, 10 minutes, up to 1,440, which says a secret held
for the command is deleted when the time runs out; Longest
Browser wait, 10 minutes, up to 60, under Strict only, which
says there is no wait limit with Strict off and that Claude Code
still ends one tool step at eleven minutes) and, while Workflows is on,
**Workflows**. A limit is named for what a person sees happen, never for the
mechanism that counts it, since the closed row shows its name alone; search
still finds the names it had before 2026-12-28. Orchestration holds Coordinators per Project, 4, up to
32, and **Waiting for agents** (Longest wait for an agent and Longest wait for
another thread, 120 seconds each, up to 3,600). Browser holds **Pick element**
(Properties to look
through, 32, up to 1,024; Levels to look through, 8, up to 64; past
either, a pick adds the element without its component), **Browser
recording** (Browser recording, frames a second, 30 or 60, 30 by default;
Browser recording, size limit, 50, 100 or 200 MiB, 50 by default; each a
segmented choice with its unit, 30 fps or 50 MiB, rather than a number field,
since the recording takes those values only, and as selects among the page's
number fields they read as numbers held back; [Browser captures: Recordings](browser-captures.md#recordings)).
**Automations**, last on Orchestration, has the switch **Start
agent-created automations active at Full access**, on. On, an automation an agent suggests while its thread runs at Full access starts
enabled, with no card. Off, it is created paused and waits for the person to turn it
on. One on a schedule or a webhook that the person asked for starts enabled; under
Strict or once its thread has read outside content, it starts paused unless its
thread runs at Full access with this switch on. Outside Strict, one requested in a
text conversation that has read outside content waits for a card. Below Full
access a suggested one on a schedule or a webhook starts paused, or waits for a
card under Strict. One that follows new issues, pull requests or merge requests
starts enabled there and follows this switch at Full access, whoever asked for it.
A follow-up and a wait for another thread start enabled at every level, but wait
for a card in a text conversation. Under Strict all three wait for a card
([Proposed from a thread](routines.md#routines-and-the-automation-center)). The row
says what on does and keeps the rest behind its info mark (2026-12-28). Next is the
switch **Confirm automations an agent repeats in its own thread**, off: on, the
person is asked first; off, the automation starts at once with that turn's access
(at Full access the switch above decides whether it starts), except
under Strict, which asks either way. Plan never creates
one, and under Strict it always waits for the card. Each change is the
ordinary journaled settings replacement a local window or a device the host's
own person paired makes; the server reads each value where it applies.

Selecting a page replaces its controls as well as its heading. Plugin pages
resolve the currently selected entry point; a missing entry point shows an
error instead of retaining another integration's account controls.

## Computers & devices

One page says which computers and devices this one knows, how others reach it,
and what goes on between them (maintainer decision, 2026-12-23: Remote access,
Octant Connect and Sync each had a list of computers of its own).

The page is read in three tabs of its own, each a question. **Devices** is the
list and what adds to it; **Connections** is how others reach this computer;
**Sync & activity** is what goes on between them. As one page it ran to sixteen
sections, with the links between them in three rows over the list. Every tab
keeps what was typed or read on it, a link to a setting opens the tab that holds
it, and what waits for an answer (a paused remote access, a device to accept)
stands under the tabs whichever is open.

**Your computers and devices** opens the page and holds one row for each:
devices paired with this computer, computers this app is paired with, those on
the person's Octant Connect account, and servers, in that order. Each row's
line opens on the word that says what it is:

- **Paired** may connect. A paired device has its access level, **Rename** and
  **Revoke…** on its row, and a paired computer its own controls. **Revoke every
  device** is the list's last row while a device is paired.
- **Listed on Octant Connect** is signed in to the same account there, and
  nothing more. It has Connect's controls on its row (**Sign out…**, the switch
  **Show in this app**, with its words beside it, and **Let back in**) and never
  Revoke or a level, since being listed lets nothing in. The switch is the
  person's choice, so the row's line never says on or off again; a computer that
  is wanted here and could not be added says what it waits for ("Added when it is
  next online", or "Not added yet" and why). "Not in this app yet" beside a bare
  switch that was on said two things (2026-12-28).
- **Server** is a machine agents reach over SSH. The row says what it is; what
  agents may do there is on [Permissions](#permissions).

The section's sentence says the same three things. A computer that is both
paired and listed is one row, led by Paired, with Connect's state after it. It
is matched by the computer's own id, never by its name, so two computers
sharing a name stay two rows. With nothing to show the list is the one line
"Nothing is paired with this computer yet."; while a listener that was set up
is off nothing can read its devices, and the line says that instead of calling
the list empty.

Below the list, still on Devices, come the set-up guide, **Pair a device**,
**Other computers**, **Your servers** and **Projects on your servers**.
Connections holds **Remote access**, **Octant Connect**, **Public entrance**,
**Public links** and the map of **Connections**. Sync & activity holds
**Sync**, where new work runs, **Access activity**, **Phones receiving
notifications** and **Agent access**. When Sync goes [through Octant
Connect](connect-artifact-library.md#where-it-appears), that has a part of its
own under it. A device that paired unseen stands first in the list.

The guide, **What do you want to do remotely?**, is there until a device or a
computer is paired or listed, and whenever a link names it. **Public entrance**
is one row that says whether it is open and leads to its switch on Experimental.

A paired browser sees the computers it is connected to and the servers, with a
line on each part that only a window on the computer itself can set up. A
window Octant manages says once that the Octant app sets these up.

**Connections**, the section of that name on the Connections tab, lists each computer's direct
pairing separately from any background access between computers. Review
each direction, Project scope, expiry and thread moves before saving. A
saved link can be revoked here without reconnecting to the other computer.
Each computer can also end a link after a fixed interval or after a period
without use. Show its last use and both limits in the saved link. Count
saved links separately from the number of connected computers.

**Disconnect** in Map, List and the client-only computer picker ends
this window's session. Keep the saved pairing, cached work marked stale,
other sessions and any running work or host permissions. A background
refresh leaves that session disconnected. **Reconnect** uses the existing
pairing, as does reopening the app.

With Local environment off, **Updates on this computer** in the computer
picker controls the Stable desktop app even when every computer is offline.
Offer manual checks, download, relaunch, Stable or Preview and automatic
checks. The selected computer's settings remain its own.

On a link with several verified addresses, show **Routes** for each
direction in both the saved link and the access review. Refresh the last
observed results when opened. Moving an address up or down or restoring
automatic LAN preference takes effect on the next connection, even if the
other computer is offline. Keep unsaved access choices separate.

**Sign-in requests** default off. In each direction the review names
the computer asking and the computer where sign-in happens. Show the
pending request, source, local expiry time and decisions in Settings on
the receiving computer. Show local instructions only after acceptance.
The requesting computer sees the last outcome for each provider kind.

**Automation reminders** default to Off in each direction. Identify the sender
and the computer that owns the routines. Explain that the sender receives
the next run times. Wake on LAN additionally shares the owner's active LAN
hardware address when available. Show differing choices on the two
computers and require an explicit choice to reconcile them.

**Phone notifications** default to Off for each link direction. Show
which computer supplies the phone token and checked message, and which
uses its own platform credentials to send them. Each owner can choose
one sender. Name an existing selection before allowing a switch. Show
when the two permissions differ and let the person reconcile them.

**Load balancing** is off by default in each desktop client. For ordinary
new Code drafts the person may link specific local and remote Projects and
choose Preferred, Normal, Less often or Manual only per computer. Only
currently ready, authorized, matching Projects qualify. Use fresh free CPU
and memory measurements and locally observed availability. A manual choice
wins. Explain the chosen computer or ask for a destination if none qualify.
Keep the draft bound to that computer and Project. A lost session or missing
Project cannot redirect a send. Existing threads never move automatically.
While visible, refresh remote Project lists only for computers with linked
Projects. Opening the link picker or To-dos also requests unlinked computers
so a person can choose a new Project. Sample ready, stale and unavailable
connections on a 30-second interval. Skip intermediate connection and permission states.
Recent observations count more. Show unknown history without penalizing it.
Restored links wait for the first interval before requesting load. A person
editing a link can refresh load immediately without affecting the estimate.
In the desktop app the section's card ends on **Prepare to shut down**, an
ordinary row with a **Prepare…** button (it was a button the width of the
page); without load balancing the row stands in a section of its own.

The page says plainly what is not set up: while remote access is off
and has no address, its facts are the group's first row, the one
grey line "Remote access is off. Turn it on below to give paired devices
an address to connect to.", not a table of dashes. While it is on, **Turn
off…** is `destructive` and asks first, "Turn off remote access?": the paired
devices, counted once the list has been read, stay paired but cannot reach this
computer until it is turned on again, and work on this computer goes on. Settings
never says "listener": it is the name of the part that answers, not of what a
person turns on, and only the command line keeps it, for `octant listener`.
Every empty line on the page
is that one line ending on a period (the list, Access activity, Connections,
Agent access): a bold title over a sentence, a box with and
without a period and a plain row read as four empty styles on one page. **What do you want to do remotely?** is one group.
Its first row is a segmented control of the three journeys, with one line in
the meta ink saying what stays where: as buttons they looked exactly like the
page's section chips above them. Control an Octant computer is chosen until
the person picks another, since a segmented control with no segment chosen
read as no choice at all; choosing starts nothing. Then come **How it works**,
a fold holding the journey's steps and notes; for a server journey, the server
(and folder and runtime) to check as rows; **Read-only checks**, a row whose
state (Not checked, Checking…, Reconnecting…) is plain meta text before its
button at the row's end, as Computer use's Working test says its state, because
a chip with the button's fill read as a second, dimmed button, with what it
found as the row under it; once a check answers, that answer says the state in
its tone and the word gives way, and the button reads **Check again** ("Stopped
· Recheck read-only" over a notice saying it stopped said one thing twice); **Next step**, a row whose Continue is the secondary
button; and the two server setup guides, **Connect with Tailscale** and **Set
up Cloudflare private routing**, as folds whose closed line says what each
holds. The steps stood open as a page of text, with the checks' buttons and
"Not checked" loose under them. **Pair with another computer** is the shared
add form, the code field with **Pair** beside it at the row's end, and a code
the desktop app refuses is said in red under the field until it is edited (a
red card under the group sat apart from the field it was about); making a code from a terminal (`octant pair`) waits
behind the row's details mark, since a command in the row's sentence read as running
text. **Find computers on Tailscale** is the row under it, with **Find
computers** at its end reading "Looking…" while it runs; what it found follows
as rows in the same group, each a name over "Found on Tailscale" and its
address with **Pair…**, which names that computer over the code field and moves
there. The field stays above the results so it does not move while someone
pastes into it, and a look that found nothing says why in the group's one grey
line. After **Pair**, the computer name, key fingerprint and actions use the
full width of the row below the instructions. The comparison code appears
there while approval is pending.

A row's action is the Settings secondary button and a destructive one the
destructive button, whose label rests in the reading ink and turns to the danger ink
under the pointer, on focus and while its question is open (a red word on every row
read before the names did; a destructive group of its own keeps the ink at rest); the solid one is kept for **Approve** where a request waits
and for **Turn on…** while remote access is off, so the page never shows
two. Remote access's Hostname, Port and Certificate (and the two PEM fields for
your own certificate) are rows of one group with their fields at the trailing
edge, and the last row, Turn on remote access, holds its buttons: labels over
full-width fields read as a second form style. Hostname and the PEM fields are
the wide 288px field, as Sync's addresses are, since an address does not fit
180 and at twice a select's width they were a third field width. Port is the
shared number field and Certificate the shared 180px select (**Made by Octant** or **My own
certificate**); a text field a select's width and a select grown past it left
two ragged edges. An address Octant will not listen on (loopback, public, or
not an address) is said in red under Hostname, with the field
`aria-invalid`, once the person leaves the field, and goes as soon as the
address is private; it was a neutral row three rows below the field. A link to
Remote access lands on Hostname. **Pair a device** is one group: **Pairing network** (while
remote access is on), **Pairing link** (or **Pairing code** for one serving
its own certificate) with its Create button at the row's end, and **Keep
devices paired for**, which was a section of its own; the network was a select
the card's width over an empty band. With no other computer, **Connections**
is its group with the one line "No other computers. Add one to pair with it and
see here how they connect."; the search, Map and List,
zoom and Link selected come with a second computer, in one group with the map,
since a toolbar and a count loose above an empty map read as unfinished. The connected-computers strip names a known reason in words after the
state ("Not allowed · credential expired") and leaves out a code it cannot
name. **New agent grant** is a 560px form on the shared dialog frame, its fields
two to a line (Name and Days until it ends, the Projects and the Modes
checklists, the two levels, then what else it may do), every group named at the
field label's 15/500, so the whole grant shows at a desktop size: in one
420px column it ran past the 640px cap and scrolled at 1440. Why **Make
grant** waits is the footer's one line ("Add a name for this grant.", "Choose a
Project for Code or Work.", "Fix the number of days."), and a number of days it
cannot take is said in red under its field. **Connect to** a computer from a
watching thread says a refused pairing code under its field the same way, and
why **Connect** waits in its footer. A Settings form dialog whose body scrolls
draws a hairline over its answers, saying the rows go on beneath, and its rows
fade into the footer while more wait under it; every scrolling form dialog
does both, since one dialog with the fade beside others without it read as two
kinds. New agent grant's name field's example reads "For example, Home bot",
and a new cloud machine's "For example, Build box", since a bare name read as
one already filled in.

A paired computer has no route to choose. The app takes a direct address while one
answers, and otherwise [Octant Connect](octant-connect.md#reaching-a-computer-when-away)
or the computer's public entrance. While a connection is carried the row adds
**Through Octant Connect** or **Through its public entrance**.

**Public entrance** is the last section of Settings › Experimental. Closed,
it is the **Open the public entrance** switch alone, the row named for what it
does under the section's name (titled "Public entrance" too, it repeated the
heading; Settings search still finds it by those words), with the section's
line above it saying what the door is for ("Lets visitor links, webhooks and
your own devices reach this computer from the internet."), since a
switch that opens this computer to the internet says so before it is on and
the single row said nothing else. Once it is open it offers
**Tailscale Funnel** in the same card, then **Visitor links**, **Webhook
endpoints** and **Device relay**
([Linked computers: public entrance](hub-and-spokes.md#public-entrance)). Visitor links and Device relay each need a separate switch, and the relay
lists only this computer's paired devices. A window that cannot administer the
entrance keeps the switch's row with the reason. Settings search finds every
one of these controls, and a link to one that is not drawn lands on the
switch. Links from the former Public entrance page and its later location with
remote access open Experimental. The section loads as its own chunk.

**Pause remote access** is that group's last row. While paused, the page
leads with **Remote access is paused** and **Resume**, above the list. A paired
device's row leads with its name, then Paired, its host address and last seen
time. The full access level stays visible, taking a row above the actions when
space is short. Rename and the destructive Revoke are separate from the level;
Rename, Refresh, Sign out all other devices and Pause remote access are
`secondary` buttons, as every row action in Settings is.
Each pairing request groups the device and host with the comparison code in
two groups of three digits. **Device key fingerprint** reveals the full
fingerprint, there and on a new device's alert, which says what to do before it
offers the key. This computer's own facts are its state, its address and who
can reach it; every other address, the certificate and its fingerprint wait
behind **Other addresses and certificate**. The device name repeats only in controls' accessible names.

A paired browser's Computer settings uses the same rows, followed by New
device and Every device. Signing out the others, pausing and revoking every
device are a row each, each saying what it does to this browser, and a
device's access menu is labeled **Access**. **Sign out all other devices** and
its confirmation say which browser stays paired. When the current session matches an active
device in the inventory, mark it and count the other active devices. The
host decides [which devices to revoke](remote-client-authority.md).

**Agent access** on Settings › Computers & devices has, on each grant, **Sign in an
app** (also offered as the last step after making a grant) for a window or a
device the host's own person paired. It shows a one-time sign-in code such as
`K7QM-4TZP-2WXR` with a Copy button, says it works once, only for that grant,
and for how long it has left (five minutes), and shows the address to give the
app: this computer's loopback address, and when Tailscale HTTPS is on also
`https://<name>.ts.net:<port>/api/agent-access/mcp`. Under each grant, **signed-in
apps** list what each calls itself ("Calls itself Claude Code"), when it signed
in, its last use and where from, and when it expires, with **Sign out** where
the person may end it. A grant with none shows nothing extra. The grants lead
the section's group, so with none "No agent or app has been given access yet." is
its first row, as every empty line is; the **Agents on other computers** row with
**New agent grant…** follows them. **Connect an app**
is the group's last row, whose **Set up an app…** opens a dialog: the person picks Claude Code, Codex, OpenCode,
Hermes Agent, OpenClaw, Other MCP client (the address and "sign in with
OAuth") or Bridge (no OAuth), and sees that client's own command or config for
a remote Streamable HTTP server with OAuth sign-in, each block with its own
Copy. When two addresses are known, an Address choice picks one; hosted cloud
apps are not listed. The rules are in
[Agent access](agent-access.md#oauth-sign-in).

**Phones receiving notifications** sits on Settings › Computers & devices, only in a
local window. Each phone that receives this computer's notifications is a row
with its last result, one plain sentence of what to change when it failed (for
example "turn Development build off" for a TestFlight build Apple refused as
the wrong environment), **Send test**, and **Stop**. Their accessible names
name the phone ("Stop notifications for Ada's phone"), and the labels stay
short so the buttons sit beside the name as a paired device's do. A test's answer
is said in the row's own line. A test that finds the phone's registration gone
clears it, so that row leaves the list and its answer is said under the list
with the phone's name. The Apple key form in Settings › Notifications starts with the
Bundle ID `app.octant.mobile`, and an ID ending in `.notification-service`,
`.status-widget` or `.share` shows a hint, not a refusal.

**Access activity** follows what it reports on, the list and the ways in. Its rows are page rows, newest first: a
device added at its level, changed from one level to another, or removed
(removed, signed out with every other device, removed itself, pairing
expired), with a meta line naming who did it (you on this computer, a device
by its label, an agent by its name, or this computer) and how long ago. With
nothing recorded the section is the one line "No device has been added, removed
or given another access level yet.". It refreshes as each change is journaled. Above the list,
each change notice, a paired device or an agent raising a thread's level or
adding or replacing a provider key, is a row naming who changed what, with
**Undo**, **Revoke…** with the device's name (or **End…** the agent's access,
both asking first) and **Dismiss**; a replaced key's row has no Undo and says the earlier key is not
kept, and a refused action shows the host's reason. On a window, a key's
Undo runs through the notice route this computer's desktop sends with its
secret, and the revoke through this computer's own device and grant
controls. In the opt-in [Settings display scope](secret-guard.md#file-previews-and-settings),
access history, notice rows and confirmations use numbered aliases, and a
refusal shows a generic message. The independently loaded window toast
identifies a device or agent by role to avoid conflicting numbers. A window's notice stack
shows the newest notice with **Review**, which opens this section, and a
browser paired at Full shows the notices beside its new-device alerts. The
phone shows the same list and notices in each paired computer's Settings
panel, to a session the host says acts as its own person alone. The
rule is in [Architecture: Security and authority](../architecture.md#security-and-authority).

## Octant Connect

**Octant Connect** is a section of [Computers & devices](#computers--devices),
after Remote access. The rules are in [Octant Connect](octant-connect.md) and
[Connect terms and personal data](connect-terms-and-data.md);
the section works only in a window on the computer itself, and a paired browser
shows one line saying so.

- **Signed out,** the section starts with **Connect service** and the
  **Octant Cloud** and **Use your own Connect** choices where [Octant comes with an
  address](octant-connect.md#the-address-octant-comes-with). The latter goes to
  **Address** with **Continue**, as does a build with no built-in service. The
  ways the chosen service offers follow: **Email address** with its send button,
  **Passkey** when one can work there, and the provider's button.
  **Use another server** changes the address; **Use Octant Cloud** returns to
  the built-in choice. Neither service is contacted by choosing it. After a mail, a row asks
  for its eight-digit code. After a passkey or a provider it says **Finish in your browser**,
  with **Open it again** and **Cancel**, and goes on by itself. A refusal is
  said in red under its field. **Set up your own Octant Connect** is a fold with
  the steps and the Compose commands. A sign-in that ended says so and keeps the
  address.
- **What signing in accepts** is one sentence above the email address wherever the
  service has terms, with a link to them and to its privacy notice. There is no
  box to tick.
- **Signed in,** it leads with the email address, the service and whether the computer
  is in contact, with **Sign out…** at the row's end, then **Name of this
  computer**, which is its name on Connect only. **Terms** comes last where there are
  any, with links to them and to the privacy notice, and says when the person accepted
  them. New ones say from which day they hold and have **Accept**. While the account is
  about to be deleted, **Your account will be deleted** stands above it all with the day
  and **Keep my account**. In any other page of a window both are notices, and new terms
  have **Read** there too.
- **Accept** leads the page, and only while there is something to answer. The same questions
  stand as a notice in any other page of a desktop window, and not as both at
  once.
  - **Accept a new iPhone or iPad?** says when it asked, with **Enter its
    code…** and **Not mine**. It names what the device is, never what it calls
    itself, and no code is on this screen. The dialog behind the first has a
    field for the eight digits on the other device's screen and says that only the
    Octant app there shows them. It sends them by itself half a second after the
    eighth, and stays open when a code is wrong.
  - **Waiting to be accepted** has this computer's own code, to be typed on a
    computer already in, and **Start over…**. **Put my list back** stands beside
    it while the computer still holds a list of its own. With nobody's computer
    on the list the row is **No computer is on your list**, with **Start a new
    list…**, for which a mailed code is enough, and says when this computer still
    has a list of its own. **The code kept changing** has
    **Try again**. **Did you just accept this computer?** has **Yes** and **No,
    sign out**.
  - **Your list of computers was started over** asks whether it was the person,
    with **Yes, it was me** and **No**. It is **An earlier list of your computers
    was put back**, with no time, when the other one is no newer. After a yes in
    a notice, the next notice says where this computer's code is and opens this
    page. After a no the row stays, with **Put my list back** and **Use the other
    list**, or with the second alone when its own list has ended.
  - Starting over while another computer is signed in, and always putting a list
    back, opens a dialog that asks the person to show who they are, with a
    passkey or a code from the server, and then goes on by itself. For putting a
    list back it says which ways to sign in are removed. When the
    person signed in and the list was still not changed, the row says so and why.
- **Until this computer is in,** the rows below are not there, since the
  service shows such a sign-in [none of
  it](octant-connect.md#what-a-sign-in-that-waits-may-do). **Delete account** stands
  alone under **Account**, for whoever has no other computer left. With an older service
  that keeps no list they are there at once.
- **Its computers and devices** are rows of the page's one list, with their state,
  and in each one's details when it was accepted and on which computer. A computer
  has a switch for whether this app shows it, on from the start, and each entry but
  this one **Sign out…**. The question before signing out a computer names what
  that computer accepted, and says that a linked account stays. One that was taken
  off here offers **Let back in**. One paired with a code that is another computer
  now says so, with **Replace…**. A computer signed in from the command line says
  that it sees none of the others.
- **This computer** holds **Reach this computer through Connect**, which signing in
  turned on, and **Sync my profile**, which starts off. The first says when remote
  access is off or paused, and while its switch is off, that Connect only lets
  devices find the computer. When both sides have a profile, **Choose a profile**
  shows the two as buttons, each with its avatar and name. A name the provider
  gave is offered while the profile has none. **Public links** offers the share
  service beside Connect with **Use this address**, says when it is in use, and
  leaves the Public links switch as it is.
- **Sync thread settings** starts off and is separate from profile sync.
  Show a checklist before enabling it on each accepted computer. **Settle
  rules** and **Archive timing** start checked. **Stalled-turn limits** and
  **Compaction defaults** start unchecked. Explain that automatic compaction
  can trigger paid calls. The Connect operator can read shared values.
  Per-account overrides, paths, credentials, permissions, provider choices
  and appearance stay local. With sync on, changes to the checklist take
  effect immediately. Clearing the last group turns sync off. Keep local
  values when sync stops. Show only the differences in conflicting groups,
  each under the name its row has in Settings (2026-12-28),
  and let the person choose a side while other groups keep syncing. Refresh
  open Settings when the host accepts changes. A pause explains why and
  offers **Try again**. See [Octant Connect](octant-connect.md#thread-settings)
  for signed copies, revision checks and account-wide deletion.
- **Account** holds the linked provider with **Unlink…** or **Link…**, the
  passkeys, the separate **Delete settings copy…** for shared thread settings, the
  profile copy with **Delete copy…**, and **Lost a computer or a phone?**
  with **Sign out everywhere…**: it acts on the account and not on the list, so it
  stands here and not over the page's rows. **Your data** has **Download…**, which saves
  what the service keeps as one file. **Delete account** is last, with **Delete my
  account…**: its dialog says what goes and what stays, warns when this computer may not
  have every artifact that is kept there, and takes the account's address, typed. Its
  answer is **Delete account**, or **Delete in seven days** where the service [wants
  that](connect-terms-and-data.md#deleting-the-account). A computer signed in from the
  command line has neither. Each passkey says on which computer it
  was added and when it was last used, with **Remove…**. One added on a computer
  that is not on the list says so, and to remove it if the person does not know it.
  The rows are absent where there can be none, as on an address that is a number.
  Each of these but **Link…** is `destructive`, and each of them and each sign-out
  asks first; a sign-out says what stays paired. One that could not take the device
  off the list says that the other computers may still accept it.

## Experimental

**Experimental** is the last page in This computer. Each feature is a separate
choice on this host or one of its provider accounts. Existing choices carry
over. Older settings decode both `browserPageToolsEnabled` and
`cloudMachineProvisioningEnabled` as false. The store version advances so
older hosts cannot replay settings they do not understand.

- **Workspace** holds [Bots](bots.md#experimental-host-switch) and
  [Workflows](workflows.md#settings), both off by default.
  Only a local window can change Bots. Paired replacements preserve the host's
  choice and Navigator cannot change it.
  Links from This computer follow the controls here.
- **Browser and cloud** holds two host switches, both off by default.
  With [Browser page tools](browser-agent-tool.md#page-declared-tools) on,
  agents can list and call forms a website declares as tools (WebMCP).
  Ordinary Browser actions keep their permissions.
  [Create cloud machines](server-projects.md#machines-in-the-persons-cloud-account)
  allows storing new cloud credentials and creating billable machines.
  Turning it off leaves existing machines in **Computers & devices › Your servers**.
  The person can still bind Projects, wake machines on open and destroy them.
- [Claude Code Mode](model-endpoints.md#claude-code-mode) starts off per
  account. Enabling it requires confirmation. Local account details in
  Providers & Models show the current state and offer **Open Experimental**.
  A row here is one account and says so ("Account: Claude Code"), as Codex
  background compaction's are; the account's bare name under a heading of
  nearly the same words read as a second name for the feature.
- [Codex background compaction](automatic-compaction.md#background-compaction)
  follows the shared default on Compaction (initially off). An account can
  override it here. **Use default** removes only that override.
- With no account of the kind set up, the Claude Code Mode and Codex background
  compaction rows say which one to add and hold **Open Providers & Models**, a
  secondary button, where the switch would stand. The section's heading stays
  the row's printed name. While the accounts are loading or this computer is out
  of reach the switch stays, disabled, with that reason.
- [Public entrance](hub-and-spokes.md#public-entrance) starts closed.
  Opening it reveals the controls for **Visitor links**, **Webhook endpoints**
  and **Device relay**. These keep their own permissions and grants. Pairing
  and private connections stay on Computers & devices.

## Search

**Search.** The search field is always shown at the top of the list, under
the "Settings" heading, with its shortcut (Cmd/Ctrl+F) at its trailing edge
until something is typed. The search hint and enabled, unselected choices use secondary ink so they remain legible beside
selected controls. Every typed word must match the start of a word in
a row's name, keywords, or page, in any order; filler words ("my", "the")
are ignored, and everyday words map to the rows' own (dark mode → colour
scheme presets, password → credentials, delete → purge, telemetry → what
leaves this machine, connector → MCP). Results rank a row named by the query
above one that only lists it as a keyword, mark each matched word whole in
weight, with the [search hit's yellow](../../DESIGN.md#colour-roles-and-surfaces) behind it in light
(2026-12-28; marking only the typed letters split a word in two weights), and name the page a row is on ("in Sync", its matched word marked
too, so a row found by its page shows why; a tab is named with its page, "in
Agents & limits › Limits"). A row that neither its name nor its page ties to
what was typed says how it was found: by a word that begins as typed ("in
Appearance · matches “darkness”"), or by one that means about the same ("related to
“dark”"), so Contrast under a search for dark is not a riddle. A page whose own name holds the
query ("browser", "diagnos") is the first result, with no note beside it (a
**Page** tag beside "in X" on every other row read as a second kind of note),
and its rows lead their tier; the list shows exactly the pages the results
name, in its own order, and one with a single matching tab opens on that tab. A query nothing matches keeps the field and draws one grey line,
**No settings match.**, with a **Clear search** link, like every empty list in
Settings. When a page's name answers the
query, a result that matches only in its hidden keywords is dropped, since a
person cannot see why it came up ("browser" no longer offers Desktop
notifications); elsewhere keywords keep finding rows by the words people use. The results are
plain rows on the page's own ground with a hairline between them, as every list
in Settings is, and the lit row a rounded fill that runs past the text on both
sides. Where results apply (This app, This computer) is said once, as
the heading of its results, not on every row; each scope keeps the ranking's
order and the best result's scope comes first. Enter opens the top
result, Down moves into the list, and Escape clears the field, then leaves
it. Every Settings row a person can see is indexed; a test fails when a new
row is not.

## Settings page layout

Settings is a grouped form page. The list stays fixed while the page's one
centred reading column scrolls. The page title,
section labels, and row labels have distinct roles; sections stand 24px
apart ([DESIGN.md: Settings page](../../DESIGN.md#settings-page)). Navigation groups use quiet sentence-case labels
without hairlines between groups. Page names use reading ink. At the default
size, a 15px semibold section heading leads 14px row names and 13px
explanations. A control's height (28px) and the column its fields and menus
share (180px) are sizes at the default and grow with the interface size; a
width in pixels elsewhere in this document is at that size. The code and
terminal fonts and the transcript size each show a line set in them, in their
row. Section actions wrap when the column narrows. A section is a
label and its one-line description, one hairline, then hairline-divided rows on
the page's own ground with their text on the heading's left edge (maintainer
decision, 2026-12-23: a grey box round every group, most of them with one or two
rows, put forty boxes on a page and gave none of them meaning). A box is kept
where it says something: a live preview, the Thread rows editor, a setup card, a
destructive group, and the one composed group of a page with nothing on it.
Discrete editors and install reviews keep their own boundaries
inside a section. In a box everything takes its 16px inset; on the page nothing
is inset, and a row's lit state runs past the text on both sides. A setting's form that a row opens on demand (an
endpoint for speech or transcription, a custom image source, an agent grant, a
cloud machine) opens in a dialog with its fields in one column and its acting
button last, so the page keeps its rows. That dialog (`SettingsFormDialog`) is
on the shared title block and footer: the reason a held acting answer waits
stands at the footer's leading edge, a wrong or missing value is one red line
under its own field, and only a refusal of the whole answer (the computer said
no, a save failed) stands above the answers; it drew its own title and said
every problem in one line under the last field. A row's small add form (Add folder,
Block a tool, Let a credential through, a service address) is
`SettingsAddField` in the row's control slot: the row's title and description
keep the start, and the field (at the controls' 180px), a select when the entry
needs one (180px, as every select in Settings; sized to its choice a provider
select stood 121px wide) and the button sit on one line at the row's end, ending on the
content edge, with a refused entry's reason under them: one red line as wide as
the line, starting at the field's edge, while the row's name and sentence keep
the row's top (left to its own width the reason stood 0px wide, one word to a
line, and the name sank to the middle of the row). In a window 560px wide or
less, where every row's control stands under its sentence, the line stands there
too and wraps, and so do a tray of choices and the profile's fields. A path or address the field
can never hold is that line, never a notice under the section. A form with more than
two fields opens in `SettingsFormDialog` instead. Stacked under the row or
running the card's width, these forms read as a page of their own dropped into
a list of rows. Keybindings have their own
destination. A **Shortcuts** row leads it with a search field in its control
slot, and each area (App, Threads, Composer, Files, Review, Terminal) is a
section of its own, the page's **On this page** links. Rows of one subject
stand together (the panels, then Zen), not in the order the actions were added,
and the first row that names a part of Octant says what it is in one line under
its name (Navigator, Zen, a Zen space, a coordinator). The search filters by what a shortcut
does or by its keys, written as symbols (⌘⇧P) or as the JSON writes them
(Mod+Shift+P); each chord is drawn in full ink with one spelling per key on
every page (⌘⌥↓), since the key is the thing a person reads the list for, on the
key's own face alone and ending on the rows' control edge, since the button's
fill around it drew a box in a box; an
action with no chord reads **Not set** as words in the meta ink, and neither has
the button's fill until the pointer is on it, since drawn as a keycap it read as a key
named "Not set". While a row records, its button is outlined and reads
**Press the keys, Delete to clear or Esc to cancel**, and the line about a shared or refused
chord stands under the row, so the key stays on the rows' control edge. Both
rows of a shared chord say it: the one that loses names the holder, and the one
that keeps the keys names what will not run. Open thread 1 to 9 is one row, **Open thread 1 to 9**, whose
shortcut is one chord with the digit left open; nine rows of one sentence buried
the list. A cleared shortcut reads **Not set**, stays off its default until
**Reset**, and is an empty chord in the JSON. A **Changed** filter beside the search shows only what differs from
the defaults, and **Reset all** stands beside it, off until something does; it acts at
once and offers **Undo** in the window's notice ("Shortcuts reset"), which puts
the person's own shortcuts back. A search with no match keeps
the search row and every area's **On this page** link and says **No shortcuts
match.** with **Clear search** as the next row; the areas it hid come
back with the link, which clears the search. The raw JSON is the page's last
section, **Keybindings file**, in the one Settings fold (**Edit keybindings
JSON**), drawn as Appearance's Theme file is: the field at the group's inset and
**Save JSON** at the end, off until the text changes. A file
that does not parse is said in one red line under the field, which is marked
invalid, until the text changes; a plain line and a heading-less fold were a
second look of the same editor. Below the shortcuts, a **Typing in the
composer** section (named apart from the shortcuts' Composer area)
holds **Send with** (Enter, ⌘↩ for multi-line prompts, or ⌘↩ always; Enter by
default, kept on this device only), which says which key sends a prompt, and
**Markdown as you type** (on by default, kept on this device only: lists
continue, the prompt's Markdown is drawn formatted, ⌘B, ⌘I, ⌘⇧S and ⌘E
format the selection, and ⌘⇧C checks a task) ([Thread view](thread-view.md#composer-behavior)). They sit with the keys, since a key is what a person looks for here; the
composer's other choices are on Threads. Inline profile and provider editors keep
their aligned row edges, measured from the card's inset. Ready providers
open onto a bounded model list with search, shown counts, and shared visibility
switches. Routine connection diagnostics and capabilities use a separate
disclosure; setup and authentication guidance remains visible. Visual theme
previews and confirmation dialogs retain their discrete boundaries. A
destructive group is its own section at the end of its page, marked by that
placement and by its confirm control, not by heading colour. Labels and
descriptions align left, controls align right, and compound editors may expand
below. A row's description is one short line in the meta ink at 12px. A number
is the shared field (`oct-field`), right-aligned, with its unit as text
inside it (the arrow keys step it; there is no minus and plus). The unit sits
in a slot at the field's trailing end, as wide as the longest unit ("lines",
"USD") with 4px on each side and growing with the text size, and every number
field keeps that slot, unit or not, so a page's fields end on the content edge with its
selects and its numbers on one x (with the slot after the field, the fields
ended at 1160 beside controls ending at 1200). A switch is on in the active accent (`--oct-accent`,
indigo by default under Colour style; neutral primary ink under Mono and
Increased contrast) with its thumb in `--oct-accent-on`. A preset choice leads with a small swatch
window drawn from the preset's own tokens, so a theme can be seen before leaving
Settings. An error or a scan finding under a provider's name is its own 12px
line in the name's column. A row's "more" (network details, what an update
check sends) sits behind one `.settings-disclosure` recipe: a 12px summary with
the app's chevron, never the browser's marker. Rows or a field that wait until
asked for (a custom font stack, Advanced cleanup) sit in the one fold described
under "Optional Settings details". Loading and status lines are one
quiet sentence; only an error keeps a box. Essential labels and explanatory
text are at least 12px at the default interface scale. Every control uses the
owned Octant/shadcn adapter, inherits the interface typography projection, and
either saves immediately or uses a compact Save action for a compound form.
Save controls retain a contextual accessible name. Model visibility changes keep
the open editor, filter, focus, and drafts stable; hiding the last model does not
trigger provider discovery.
Scope metadata remains available to assistive technology but does not compete
with the setting label.

A size on a Settings page reads in KB, MB and GB, counted in 1024s, so one page
never spells the same measure two ways.

## Settings stability

The app and Navigator open **Threads** with `threads` and **Instructions**
with `instructions`. The [link decoder](../../packages/contracts/src/settings.ts)
takes a saved link to the text or folder defaults straight to the right row
on Threads. An explicit row takes precedence. It keeps the link's sandbox
scope and translates only [known settings IDs](../../packages/contracts/src/threadSettingsWire.ts).
The host encodes links for installed clients when handing a request to a window.

Background refresh preserves already loaded controls and active drafts. Use the
initial loading view only before a surface has data. Provider and theme feedback
occupy bounded, scrollable status slots; a changed status must not push the form
below it. A provider row's status line keeps its place under the name and shows Checking during probes.
Last observed model facts are presentation only and never authorize selection
or execution. Saved thread settings revisions reconcile untouched fields without
remounting the form. Keep deliberate section expansion, text growth, and manual
resizing distinct from unsolicited layout movement.

## Optional Settings details

Keep common preferences and host health visible. Use the shared
`SettingsDisclosure` for optional inventories or specialist controls; it keeps
its contents mounted so closing it does not discard an unfinished field.
A deep-linked setting reveals its enclosing details before receiving focus.

A fold is one row. `SettingsFold` is the fold of a Settings page: closed it is an
ordinary row of its group, 44px tall, with the chevron at the row's start and
the title in the row's ink and weight, and what it holds may be named at the
row's end in the meta ink. Open, its content follows inside the same group under
a hairline with no fill of its own; what it holds starts at its title's text
edge, the chevron and its gap in from the fold, so its rows read as the fold's
and not as the group's next ones, and a field in a fold ends on the content
edge with the controls above it. Every row in it starts at the title's text edge,
a folder or a service a person added, a remembered approval, a notice and a
blocked action as well as a setting (2026-12-28). A fold that stands alone is a one-row group, never a
card of its own. Five fold looks (a filled pill when open, a chevron on the
right, a 74px card for one line, an indented chevron line, a bold category
head) read as five different controls, so they became one.
A fold among an open fold's rows starts where those rows do, its chevron under
the open fold's title, and its content one step further in. Text's **Custom font
stack** belongs to the font row above it and stands one step in from that
row, under Interface font as under Code font: at the group's edge it read as
the group's next fold and not as part of the font it sets.
In a browser the Updates group's first row says only that the browser does not update itself; **Update all computers…** stands in an **All computers** row of its own under the computers, since on the browser's row it read as updating the browser. A computer that can check but not install says to install new versions there yourself.
General's **What a check sends**, the Updates group's last row, and every fold on Usage
(Operational details, More turn metrics, Turns by day, Octant health's two) are this fold too: an
indented 32px line and a 52px card read as two more looks.

Text's **Code typography** and **Terminal typography** are this fold too, their
sentence at the row's end in the meta ink: they open their rows in place, in
one group with the Custom font stack fold, and a trailing chevron beside it
drew one control two ways. Appearance's **Theme file**, alone in its group, is
this fold too, its sentence moved to the section's note: a 70px drill-in row with
a trailing chevron was one more look of a fold. What it opens follows under a
hairline at the group's inset, its buttons at the end with **Import theme JSON**
last as the acting one. The four stand on one line on a wide window and break
two and two on a narrow one, never three and one: the theme's two are drawn
as **Export theme** and **Import theme** under the row **Theme JSON** and keep
the whole phrase as their names. A pasted theme that is refused (not JSON, too large or
not a theme) says why in one red line under the field, which is marked invalid,
until the text changes; it said nothing.
Opened, the Theme file ends at the group's 16px inset under its buttons: the import note's status
takes no room until an import fills it in, since two blank lines held under them read as a gap.
Text keeps interface typography visible, with editor and terminal fonts
in named disclosures. **Reset theme** is the last row of Appearance's Color
scheme group, an outline button at the row's end, and it acts, like theme import
and export on the same page, on the whole theme: the look, the background and
the fonts. It acts at once and offers **Undo** in the window's notice ("Theme
reset"), which puts the whole theme back as it was. In the page header it stood
beside the title as if it reset the page. Host data inventory lives under Stored data. Installed
skills and collision diagnostics scroll within a bounded collection while
search, counts, and Show all remain outside that scroller.

The user profile (an optional name, email, accent and avatar) authenticates and
authorizes nothing. It stays on the computer unless the person turns on
[Sync my profile](octant-connect.md#profile). An avatar image is inlined in
settings, downscaled to 128px and at most 96 KB encoded. Looking an avatar up by the email's hash is the one
other part that leaves the computer: it runs only on a button press, says it sends a
hash, and copies the result, so the host never contacts that service again by
itself.

Appearance also offers a continuous **Contrast** slider (`0–100`, default `50`)
for built-in presets that softens or sharpens borders, controls, and muted text
while holding enabled labels at 4.5:1 on the workspace, selected tool, popup,
cards and opaque composer. Increased contrast disables this slider. Density
offers Compact, Comfortable or Spacious, and moves the rows of every list page, of Settings
and of the sidebar; menus get closer in Compact alone, and cards, fields and figures keep
their size ([DESIGN.md](../../DESIGN.md)). **Depth** offers Flat (default), Subtle
and Raised for cards and the open thread's row, never for the window's frame
([DESIGN.md: Depth](../../DESIGN.md#depth)). Settings saved before the choice existed
are Flat. Increased contrast and forced colours temporarily use Flat.
Changing depth leaves layout, density and transparency intact.
A Custom preset per mode starts with
readable Ground, Ink and Accent seeds at Soft, Standard and Firm. A refused
edit shows the failing role, a colour sample and its contrast ratio while
keeping the last valid palette. Appearance also offers
a Smooth text switch for grayscale smoothing on a high-resolution display (on by default), shown only on a Mac; a standard display always takes the system's fuller strokes, and the weights are the same either way. The values are
in [DESIGN.md: Appearance](../../DESIGN.md#appearance).

## Models, providers, and skills

**Add provider** keeps its steps on one line (Provider, then an account's
Sign-in, Details, Connect and Done, or an endpoint's Connect, Models, Verify,
Agents and Done), with a compact progress indicator on narrow screens. The
two sides keep their own steps because they are different work: an account
chooses a sign-in and is named, an endpoint picks and checks its models. The
numbered strip is the only count on screen; "Step 2 of 5" is said to a screen
reader as the step changes, not printed above the strip that already shows it.
The dialog is one size on every step, the medium width (560px) and at most 600px tall; only the
content scrolls. Every step has the same header and a Cancel, and Back where
there is a step to go back to. The first step shows one side at a time, under
a two-way switch: **Accounts**, or **API providers and endpoints** (API
providers, then Custom endpoint, each headed). On Accounts the providers found
on this computer come first under **Found on this computer** and the rest wait
under a **More providers** fold, because eighteen cards in one scroll left four
in view; with none found, or every one, the cards are one list. Being found
only orders the list: nothing is chosen for the person, and the fold opens by
itself only when the chosen card is in it. The page's **Add provider** and
first run open on Accounts; **Add endpoint** opens on the endpoint side.
Either side opens with nothing chosen and Next off until a card is chosen,
and the numbered step strip keeps its room but waits, empty, until then: a
card chosen for the person read as the dialog's decision, and a strip that
changed with the switch named steps nobody had picked. Every card's mark sits
in one tile of one size, corner and ground, the licensed logo or, where there
is none, the provider's two letters, so logos and letters read as one family.
A provider's own **Add account** opens the same dialog titled **Add account**,
with its provider chosen and on the step after it, Sign-in; Back still reaches
the cards. Asked to choose the provider again under the title Add provider, the
person was told to repeat what they had just done. On Connect
the account name, instructions and selectable command identify the sign-in.
Codex, Claude Code subscriptions, both Google account choices for
Antigravity and [supported separate ACP accounts](runtime-acp.md#separate-acp-account-sign-in)
offer **Sign in** here too. The selected computer determines support and
the prompt names it. A separate account keeps its terminal command for
older versions under a disclosure.
The person can open the page or copy its link. If the clipboard is unavailable
the link is selected for manual copying. For remote Codex, Grok Build,
Kimi Code or Kilo, enter or confirm the displayed code on the provider's
page. For Claude Code, Devin or Antigravity, paste
the code from the provider's page into Octant when prompted. **Cancel**
stops the waiting CLI on the selected computer.
Copy takes the entire command, including when the preview is shortened.
If copying fails, Octant selects the text for manual copying. **Check
connection** is the primary action until the host reports Ready. **Skip for
now** leaves the saved account unconfirmed. A failed check keeps the host's
reason and retry action available.

Chat and Navigator defaults use the same compact model chooser as composers,
with the current selection in the row and the searchable catalog in a bounded
popup. Unconfigured defaults say Choose model. In a Settings row the chooser
looks exactly like the shared select (its edge, inset and chevron ink, no
provider mark or letter badge beside the value, so None is plain text), and so
does a role's chooser in Orchestration's roles table, at one
wider width, 288px, because a model's name was cut at 180px; one width serves
every select of a group, so a group that holds a model chooser gives all its
selects that width rather than mixing 288 and 180.

Operational settings use progressive disclosure. Provider and skill lists lead
with compact readiness counts. On Providers & Models each provider group is
one aligned list on the Settings grouped-row surface, one row per provider,
rows divided by the surface's inset hairline and never filled. A row holds a
20px provider mark with no tile (the licensed bundled mark, or a monogram when
there is none, never an approximation of a brand mark), the name in the
row-label role, one status line in secondary ink (state, model count, maker
and runtime), and the details chevron and enable switch at the trailing edge.
The chevron is the row's disclosure (`aria-expanded`). A provider a person
opens becomes the page: its row and details stand alone, with every control and
fact, and the other rows, the group headings, the list's heading, the sections
around it and the page outline step away. One **Providers** Back control above
it, the chevron, or Escape returns to the list and puts focus back on the
row's chevron. The page opens at most one row by itself, in place in the list,
the first that needs attention (a sign-in, or a binary the scan found for a
broken runtime), and none when no provider does; a row that comes to need
attention while a provider's page is up waits, open, in the list. What the
runtime reported about itself, its Integration facts and the Capabilities
list, waits behind one **Runtime details** fold after Connection details; nested
inside it, its rows stood a third step in from the provider's edge. A
provider's details stand on two edges only: the provider's own (Configuration
and its rows, the fold chevrons) and, one title step in, what a fold holds,
since rows, facts and notes at five edges read as five levels of nesting.
Every fact in them (Connection details, Integration, Capabilities) is one
layout: its name at the start in the secondary ink and its value on the
content edge, since "Process: Running" in two columns beside label and value
rows was two layouts in one card. Configure's fields take the wide 288px
column, so every field starts and ends on the column's edges; the name's own
Save shows beside it, inside that column, only once the name is edited (Enter
saves too), since shown at rest it ended the name 57px short of the paths under
it and put a second Save in the section. Agent-eligible models are rows
named in words with a switch, the provider under the name and the id in its
tooltip, under one plain sentence.
Both folds are fold rows of the provider's
card, drawn as a folded section's row (the chevron on the text edge, the name
at the row label's size and regular weight), since as small chips they were a
third fold style on the page. Runtime details is closed each time, also for a provider that needs a
sign-in; the row's state, its fix, the failure facts and the enable switch
keep saying what is on and what is failing while it is closed. Connection
details starts closed for a provider that is ready or only needs a sign-in,
whose fix stands above it, and open for any other failure, whose facts are
the fix. **Agent-eligible models** and **Octant's OpenCode copy** are fold
rows of their own sections, their state (how many models, the installed
version) on the row, since open they were a page of checkboxes and status
under rows that did not need them. A provider's routine actions are at most
two buttons and a **…** menu at the end of their own **Connection** row, named
and laid out like Data handling above it (without a name they floated under
that row's chips): **Sign in** while the account
needs it, otherwise **Check connection**, then **Configure**; the menu holds
the rest (Check connection or Sign in, Locate binary…, Add account, Update
CLI). For a ready CLI account with built-in sign-in, the menu offers
**Change account…** and, where supported, **Sign out…**. Each confirmation
names the account and computer and explains which login changes. A separate
Google account offers only **Change account…** because CLI sign-out can
affect the shared personal login. **Add
account** keeps the existing login. Six buttons side by side wrapped into a loose second row and gave a
rare action the weight of the one the state asks for. Open with the
rest, the grid made such a provider's page about four screens long. Remove is the
last thing in those details, alone under a hairline with one line saying what
it does, never among Check connection, Configure and the other routine actions.
It asks first: a confirmation dialog names the account, the model choices kept
for it and, when it has one, its saved key or sign-in, and starts on
**Cancel**; nothing is removed until **Remove provider**, since there is no Undo.
A card per provider, two to a row, made the boxes the loudest thing on the
page; details expanded in place, one row at a time, still grew the page by a
provider's models and actions among rows that had nothing to do with them, to
about four screens. The state line
reads from a dot that carries the state without colour: a filled ink dot is
ready, a ring in ink needs setup or a sign-in, a muted ring is off or not
checked, and a failure keeps its red role. Only under Colour does ready turn the
palette's green and setup the palette's orange. The detected, supported-but-not-
detected, and other groups are Settings sections; the readiness summary is the
label's description. Ordering controls appear only in an explicit Reorder mode.
A runtime installed in an unusual location is fixed from its own row rather
than a manual form: the row's **…** menu carries a "Locate binary…"
action, shown only where the desktop's file picker
exists and only for a runtime whose version probe the host can run. Its
answer is one quiet line under the actions (the version the host read), or a
warning box saying why the host refused the file. A scan repairs a saved
binary that no longer exists by itself. A row whose saved binary is still
unusable, while the latest scan found that runtime elsewhere, says "Found at
~/.local/bin/claude (2.1.306)." on the row beside a "Use it" button,
visible while the details are closed; pressing it opens the details and gives
the same answer without the picker. A provider that is off and whose binary
the latest scan did not find where it looked, or did not check, can still be
switched on; its section says so once, naming the providers when it does not
mean all of them, since the same sentence on three rows in a row read as three
findings. See [Providers and model endpoints](model-endpoints.md).

**Automatic model calls** sits on Navigator & background tasks, after Navigator's
models, because both are jobs Octant runs on a model by itself. Its old links
still land on its rows. A scan the person asked for that finds nothing says "Nothing new. Add provider sets one up by hand.", never that none was found.

Under **Automatic model calls**, **Thread titles** switches between **Use first
message** (the default), **API provider**, and **Subscription** for new threads. Each model-backed source remembers its model. With no
eligible endpoint connected, its model row opens Model endpoints for setup.
The row says what leaves the host and names the selected endpoint.
Each other job's row says what it does for the person and whose model it uses
("Answers approvals for you in threads on Auto, using Team key."). What that
model is sent waits behind the row's details mark.
See [Thread titles](model-endpoints.md#thread-titles) for routing and fallback.

A row that chooses a provider and model (Navigator, text conversations and their
fallback, folder threads, general threads) holds **Set up a provider** at
its end while no provider is ready. It is a secondary button, because one page
can hold three, and it opens Providers & Models.

### Provider channels

Providers & Models carries a **Provider channels** section in Advanced with two
host switches, each read at the next provider launch:
**Let providers send their own telemetry** (off by default, including for a
store saved before the switch existed: Octant sets the provider's telemetry
guards wherever the provider has one a launch can set; on, each provider's
own settings decide its usage metrics, error reports and feedback uploads) and **Let providers update
themselves** (off by default: Octant keeps each provider's self-update guard
set, since it installs and updates provider CLIs itself; **Update CLI** is
unaffected). Strict keeps every telemetry and self-update guard set whatever
the switches say, and so does a thread that keeps or chose a sandbox. Off
does not mean telemetry is off for every provider: some have no switch
Octant can set. Which guards each provider takes, which providers have none,
what Octant cannot stop and what a person can do themselves are in the table
in [Provider runtimes](provider-runtimes.md#provider-channel-switches), and the rule
in [Approval policies](approvals.md#approval-policies).

Below them, **Let through under Strict** lists, per provider, the host
environment variables the person adds to that provider's fixed list under
Strict (maintainer decision, 2026-11-25).
Its description says that outside Strict a provider already gets the person's
environment, that under Strict it gets a short fixed list, and that a variable
named here, such as GH_TOKEN, joins that list for one provider. The add row's details mark
says that a provider terminal also runs the shell's startup files, which may set
credentials again. Outside Strict the list is not read. The empty line reads
"None added." The list is empty by
default, holds names only, never values, at most 64 per provider, and offers
Claude Code, Codex, OpenCode, Pi, each ACP agent and the added ACP agents together. Each
row reads "`NAME` · Provider · Let through" with **Remove**; the add row is
**Let a credential through**, a `SettingsAddField` with the name field, the
provider picker and **Let through** on one line at the row's end, as every
row's small add form, since its own stacked form read as a staircase. A name that can never be
added is refused under the field with its reason, the field marked
invalid and the draft kept: one that is not an environment variable name, one
of Octant's own (`OCTANT_*`), a model provider's key (a provider already gets
its own and never another's), or a 65th name. A search result for the list
lands on its first row, or on the add row while the list is empty. The section
says that a provider terminal also runs the person's shell startup files,
which may set credentials again. The rule is in
[Architecture: Security and authority](../architecture.md#security-and-authority)
and [Approval policies](approvals.md#approval-policies).

Provider catalog and the model endpoints on Providers & Models (rows, detail
sub-pages, and Add provider) follow
[Providers and model endpoints](model-endpoints.md): one link per
row named with its state, the state in words beside a dot whose shape carries
it, one plain fix per problem, and precise protocol terms only in Diagnostics.
Skill rows show the source class and one state. An opened skill says in one sentence
whether it is in use and where it comes from; whether the person reviewed and trusted it,
its size and its identifier live behind Details, and no line repeats its own label. Usage opens on requests,
input, output, and how the tokens were counted (**Exact**, **Estimated**,
**Corrected later**, **Out of date**, **Not counted**; the filter **Token count**
uses the same words, and a kind of request is named in words too). A thread
nothing was counted for says so across its row, and that it failed when it did;
one missing figure is a dash. When activity rows exist, the Activity
section draws a compact accent SVG bar chart directly above the daily, weekly,
or cumulative breakdown table. Centre dates beneath their calendar slots.
A missing report leaves a gap marked **No report**. A reported zero keeps
its baseline mark. Comparable figures use tabular digits and align to the
end of their columns. Every count on the Usage pages, the thread table's
included, reads in one compact form (`55.2K`, `3.1K`): the thread table takes
Thread info's readings but writes them so, because "55k" beside "92K" read as
two scales. Its thread table shares readings with Thread info. Input cache
hit, speed, and first token are columns when measured. On narrow screens the
readings follow the thread name in two columns, with **Show turns** beside the
name. Opening a row lists that thread's turns. Hairlines separate the rows.
Reasoning, cache, execution time, and
latency live in one Operational details disclosure, a fold row between
hairlines as every Settings fold is. Delete usage data's two rows keep a box,
since what they do cannot be undone. Technical filters stay
collapsed in Settings. The standalone Usage destination also exposes provider
capacity independently of ledger loading. Each provider window leads with its
remaining percentage and an accessible meter, followed by its reset countdown.
Account, model, and provider-instance scopes remain distinct. An elapsed reset
shows Awaiting updated limits until a fresh reading arrives; it never implies
refilled capacity. On Usage each provider leads with a large share left, taken
from its reading closest to running out and naming that window (and the account,
where accounts pool; never an average), with an arrow when spending is ahead of
or behind an even pace over the window. Each bar carries a pace marker where
even spending would be now (on a bar of what is left, the elapsed share measured
from the full end), and a forecast: what comes back and when ("+30% back in
1d 1h"), and whether the share left lasts until the reset or runs out about
when, at the pace up to the reading. The forecast uses only the used share, the
window's length as its name states it, its reset time and when it was read. A
window with no reset shows neither; a window whose length is not named (monthly,
overage, request and token buckets) gets only what comes back; a spent window
and the first twentieth of a window get no pace; and a reading kept after a
failed refresh, whether the host reported the failure or the refresh request
itself failed, gets only the marker. The forecast works from the unrounded
share; only what is shown is rounded down. A window the provider flags
exhausted while extra usage is still allowed (pay as you go, overage) reads 0%
left and is not called a limit reached. When the provider stops an account and
flags every window, the headline names the window with the least left, and says
No window reported full when each still has a share. No plan size, vendor usage
endpoint or credential is involved. A provider with more than one account on this computer
reads as one row (maintainer decision, 2026-11-26): each limit window is one
bar with one segment per account, side by side and ordered by which refills
first, and the bar names the soonest reset. There is no averaged share, since
Octant does not know each account's plan size; an account with no reading for
a window, including one that has not reported yet, is a dashed segment
labelled No reading, never zero, and is not listed again under Not reporting
limits; an account the provider says is spent says Limit reached, keeping the share a
window still reports beside it ("Limit reached · 60% of this window left"),
since Codex flags the account rather than the window that ran out; a reading whose reset passed says Awaiting
updated limits; and the row says
each account is counted on its own, because Octant has no account identity to
tell that two entries are one account. A provider pools only when it has a window to draw, so an account that
reports only an account-wide limit keeps its own row and warning. Only
accounts of one service pool:
Claude Code, Codex, OpenCode, Devin and Mistral Vibe. Two OpenAI-compatible,
Anthropic-compatible or Azure Foundry endpoints keep their own rows, since one
protocol is often two services with their own quotas. Each account's full
reading sits behind **Each account**. Provider cards use the shared surface typography and tokens
and stack at narrow widths. Inside Settings, Usage has no title of its own: its
controls sit above kit sections (overview, token totals, provider limits,
breakdown), each a heading, its hairline and its rows on the page's ground,
and the Settings header is the only title.

## Skills & connectors, and Usage cards

Usage totals stand on the page's ground inside Settings, in the kit's flat
section. Provider create forms and artifact cards use the flat card recipe; in
Settings, **Skills & connectors** has one row of tabs and no second one under it:
**Connectors** (the curated catalog, Cloud documents and package downloads),
**MCP servers** ([every server with its switch](connectors.md#mcp-servers-page)),
**Skills**, **Integrations**, and **Claude and Codex** (what a person adds to those
programs themselves). Claude and Codex is a tab of its own because opening it asks each
program for its list, and Claude Code starts its servers to answer. Removing or signing in
to something listed there asks in a dialog over the list, with the command and both
answers. A link to a setting that stood on MCP & Connectors opens the tab that
holds it now. **Skills** renders discovered
`SKILL.md` skills directly above **Skill folders** without sub-tabs or a
Marketplace view. A connector row names its item at the row label's 14px medium
weight (15px semibold was the heaviest text in Settings) and says after it what the
service is, from the bundled list's own description, cut at the end with the whole
line in its tooltip: "Connector catalog" stood on every row and told nothing apart.
An installed item or a found server says where it comes from instead, or its
category where that differs from the fold it sits in. The search has one **Filter**
menu beside it (Kind, State and, with more than one, Provider), as every list page
has (maintainer decision, 2026-12-27); three selects and a link to the next view
stood between the switch and the first row. A row says **High authority** in words only on
an item that has it, the level of the others kept for assistive technology:
dots with one "High" read as an unexplained rating. A search or filter that
leaves nothing is the section's empty row, **No tools match.** with **Clear
search** (**Clear filters** while a filter is set), as every no-match in
Settings says it.

## Permissions

Inline provider, extension, and Browser permission requests use
`OctantApprovalCard` in the thread column. It owns the neutral card material,
pending icon, readable summary and detail, wrapping action row, and inline
failure announcement. The requesting feature supplies the scope, choices, and
callbacks; the existing host or server still decides whether an action may
proceed. Native Code approvals keep their isolated host-owned document. The
extension tool request names the plugin, its server, and the tool, and its
choices follow what the host says an approval covers
(maintainer decision, 2026-11-12). Where the approval is kept for the Project
(for the account on a Chat thread outside a Project), the main action is "Allow
all tools of this server", the detail says a server is asked about once, and a
local window also offers "Allow only this tool". For a network server on a
thread that has read outside content the action is "Allow this server in this
thread", and the detail says why. Otherwise it is "Approve once". Not built
yet: the mobile approval card does not show these choices. Settings › Permissions lists those answers by
Project, each with Revoke, under **What you have allowed**, beside Remembered
websites. Taking a remembered answer back narrows what an agent may do, so
**Forget** and **Revoke** there run at once and are not red. Settings › Threads shows the
global guardrail level with one-click change, which governs Work and Code alike; a Work or Code Project overrides it from
its overview (Default access, and
[Highest access](approvals.md#a-projects-highest-level) for the most its threads
may do), and each thread's header shows the level in force
and the scope it came from, in one quiet line ("Auto · set by this Project").
The levels, top to bottom, are Ask first,
Accept edits, Auto, and Full access; Full access is the lowest, and there is
no separate switch below it. The first time a machine or a Project picks Full
access, a one-time warning asks to confirm, in the warning role: "Agents can
change any file and run any command without asking, with no sandbox, and can
read protected files such as SSH and cloud keys. Secret values are redacted
from what Octant records." It
offers Cancel (focused) and Use Full access, and is not shown again for that
scope. **Protected files** follows What you have allowed on Settings ›
Permissions: the built-in groups still protected are one **Built-in protections**
fold row whose closed line counts them ("11 protected"); open, each group (SSH
private keys, cloud credentials, and so on) is a row whose sentence names at
most two of the paths it covers on this host and counts the rest ("+3 more"),
with the whole list, one path a line, and the channel that replaces them behind
its details mark, and a secondary **Remove** button. A path is one unit: the sentence
breaks only between paths, and a path too long for the line is cut in the
middle with the whole path in its tooltip, because every path wrapped at its
spaces made the fold a wall of four- and five-line rows. A path outside
the home folder, such as Octant's own data folder, shows its last two folders
("…/data/remote") with the whole path in its tooltip, because a build folder's
absolute path ran the row's width for one fact. A removed group leads the
group outside the fold, reads "(not protected)" and offers **Protect again**. Remove opens
`OctantConfirmDialog` in the destructive role ("Stop protecting …?", Cancel
focused, **Stop protecting**), because every agent can then read those
files; the host journals the confirmed removal. Paths the person added follow
as rows with Remove (no confirmation), then one "Protect another path" row whose
field and **Add** end the row (`SettingsAddField`); a refused path is said
under its field (`OctantFieldError`, the field `aria-invalid`) and goes as soon
as the path changes, while a refused removal is the section's notice. A grey
line under the card read as a fourth way to say something was wrong. A device the host's own person paired edits the section as a
local window does (maintainer decision, 2026-11-12), from Permissions in the
paired browser's Computer settings; any other paired device sees none of it.
**Blocked tools** follows Protected files in Settings › Permissions: one row
per blocked tool, its name with the provider and "Blocked" as meta and an
**Unblock** button, then a "Block a tool" row whose add line ends the row
(`SettingsAddField`): a text field taking the provider's own tool name or
`server__tool` for a tool of one of its MCP servers, a provider select (Claude
Code, Codex, OpenCode, Pi, Oh My Pi) and a **Block** button, the field at the 180px of
every add field on the page (Add folder, a local service, Protect another path,
a safe place's value), since 140, 180 and 240px fields read as three forms. The list starts empty and applies with or without Strict, at every
level, from the next launch of that provider. A name the provider cannot
block (Codex blocks only shell, view_image, web_search and MCP server tools)
is refused under the field, and the draft stays. A paired
device may change the list on the host; a window with no client for it says
the list is set on the host machine. Enforcement is in [Architecture:
Security and authority](../architecture.md#security-and-authority).
**Protections**, last on Settings › Permissions, opens on one row, **Strict**,
that says in words what new threads start with ("Off for new threads, unless a
Project or a thread turns it on."), where general and folder threads differ, and
that an earlier choice protects Full access only while it does. **Open Threads**
at its end opens where Strict is chosen, so the choice has one place. Everything
a policy can hold waits in one **Configure protections** fold, closed and named
**Standard** while no policy is saved; a saved policy, a blocked action waiting
for an answer, a draft and a link that names a Project or a thread open it. Its
line says **In use** only while Strict is on for what the policy covers, and
"Saved, but not used while Strict is off" otherwise. While the host cannot save a
new policy its closed line says so, and the fields inside are held.
Strict applies at thread, Project and Settings scopes, independent of access level.
Saving a policy does not enable Strict. With Strict off the saved configuration
is inactive. Project can inherit Settings; an explicit Off overrides an inherited
On. Existing Full-access-only sandbox choices remain visibly marked as previous
choices until the person chooses Strict or Off; no silent broadening is described
as migration. There is no second Keep the sandbox switch, on Windows either: the
previous Full-access-only choice never returns as a Windows control, and Windows
gets the same Strict control as it becomes accepted there
([Windows Strict, phase 1](windows-confinement.md#windows-strict-phase-1)).

The fold's rows sit in groups (`.setgroup`), like every other Settings page: Applies to (each scope named on two lines at most of its 180px list, a
session's thread title cut after a whole word at about 40 characters, since the
list is as wide as its select and a long title wrapped onto three lines; cut to
one line, two sessions that began alike read as one) in one group whose last row is one notice (the Strict line,
then enrollment and running-work notes when they apply), since a run of stacked info lines read as a second notice style; **In force now** (the Strict state for new or running work, in words) through
Personal files and credentials in the next, whose selects are 240px wide so
"Follow Safe networks settings" is never cut (its add fields keep the page's
180px; a refused folder is said under its field), ending on the Advanced
protections and limitations fold row (its own lines in plain words: what a
turn "can also read" and "can also write"), a **Recently blocked actions** row that
says how many wait (each then follows with its Allow, Remember and Keep blocked
answers) or, when none does, is followed by the one grey line "Nothing has been
blocked lately." (a "None" at the row's end was one more empty look), and a **Save these protections** row with Reload, Clear
the choice made here and Save protections at its end. A row whose protection
waits for Strict says "Off while Strict is off", never that it is saved for it. The panel shows effective Strict state and source, full folder paths, supported
read/write grants and recorded Safe networks settings. Private caches, scratch,
toolchain reads, provider authentication and host-owned control channels appear
separately in expanded details. Unsupported requirements and enrollment limits
are explicit. Configuration cannot disable mandatory Strict limits or reset the
person's Network limits choice. Full access · Strict says that some actions still
require approval; Claude's native escape asks for each command and is never a
remembered folder or session grant.

Local service exceptions accept an exact `127.0.0.1:port` or `[::1]:port` and
enable ambient host-service blocking. The address field and Add end the row,
like every other row's control, and each endpoint let through is a row of its
own under it with Remove. The entered endpoint remains a draft
until Save; invalid input keeps focus and an associated error, and stale saves
retain the draft. Each endpoint can be removed. The description and inline
denial card say that agents can do whatever that service can do, also outside
the Project, rather than claiming that it can affect only Project files. Credential-command
approval shows the effective Strict boundary, including at Full access, while
the existing fixed recipient/account/reference review and one-use consent stay
in Password manager.

Running protection and requested changes are distinct. **Changes pending** means
the old admitted policy remains in effect; stop the turn and start a new run to
apply the change. Merely editing a setting cannot alter a running process.
Views in Settings and Projects include their matching running sessions and
personal terminals. When those sessions use different admitted policies the
panel says so, rather than presenting one saved default as already active.
Scope changes retain drafts; stale-version refusals preserve them, Reload discards only
the current draft, and denial refreshes never replace it. One grouped composer
notice explains the exact resource, operation and scope before **Allow for this
session**, **Remember for this Project**, or **Keep blocked**. Only supported
grantable dimensions offer those actions. Mandatory denials and per-command
native escapes do not offer remembered bypasses. The host checks and journals a
local person's or host-person-paired device's changes; agents and unpaired callers
cannot authorize themselves. Backend coverage and rollout are owned by the
[security specification](../architecture.md#security-and-authority).

**Worktrees** has its own page, Settings › Worktrees (split from Code when Code
reached the page limit, with earlier `code` deep links still opening it;
maintainer decision, 2026-11-29). It opens with a **Scope** section when Code
Projects exist (**Applies to**: Every Project, with a summary count when any
Project overrides the defaults, or a single Code Project labeled `(custom)` when
overridden, with **Use its own rules** and **Follow every Project**; per-Project overrides can explicitly disable globally-enabled
inactivity/settled rules or reset a global custom location back to the default
sibling folder via `null`), then **Creation** (**Worktree location**, a
host-local directory path such as `/Volumes/Data/Worktrees` or `~/worktrees`,
shown at rest as a value at the row's end ("Beside each repository", or the
path shortened with the whole of it in a tooltip) with **Change…**, as the
default folder is, because a field under the sentence hung alone beside every
other row's control; Change… opens the path field and a desktop **Browse…** folder picker through a single-use brokered receipt
and live status/path preview—missing folders are created automatically on first
worktree when their parent/mount is present, and unmounted external drives are
reported and refused—while existing worktrees stay where they are; **Start
from remote**, a switch on by default, and **Clone dependencies into new
worktrees**, also on by default and following Scope. On a Mac the latter
clones Git-ignored `node_modules`, `Pods`, `.turbo` and `.next/cache` on the
same APFS volume before setup. **Also clone .env files** appears only for a
selected Project at a window on this computer. It is off by default and
independent of both dependency cloning and **Use its own rules**. The
agent can read the cloned Git-ignored `.env` and `.env.*` files. Keys,
certificates, credentials and protected files stay excluded. Both kinds of
clone count as ignored files for automatic cleanup. See
[Dependency clone](code-worktrees.md#project-actions-hooks-and-worktree-setup).
Creation continues with **Fetch in the background**, the shared number field with "s" in its unit slot, how often every Project's remote
is fetched, 30 unless changed and 0 for off;
and **Pull the default branch**, a switch off by default that also follows the
Scope; see [Background fetch and
pull](code-worktrees.md#background-fetch-and-pull)), **Branches** (**Branch prefix**,
`octant/` unless changed, checked on blur and refusing Windows-reserved
segments; and **Branch name**: Prefix and short id, Prefix and words from the
prompt leaving out secrets and paths, or opt-in Semantic prefix (model)
preferring the person's configured lightweight title model when ready and
allowed by Project policy, otherwise the selected model, to choose prefixes
such as `feat/`, `fix/`, and `refactor/` from the same reduced words), and
**Cleanup** (shown only when the host answers with a `cleanup` object): **Clean
up when a thread is archived** (on, following the ignored-files policy),
**Clean up merged worktrees** (off, recognizing pushed branches, merged
branches, and squash/rebase-merged pull requests verified by PR `headSha`
commit ancestry so newer local commits are never discarded), **Clean up after
inactivity** (off, with **Days of inactivity** 1 to 365, default 30), an
**Advanced cleanup** `SettingsDisclosure` holding **Clean up settled
worktrees** (off, with **Days after settling** 0 to 365, default 2, where 0
removes at the next pass), **Clean up unchanged worktrees** (off), and
**Ignored files on automatic cleanup** (Keep them by default, or Remove them
while keeping uncommitted edits and untracked files, disclosing that `.env`
and build caches such as `node_modules` are deleted), and on local hosts the
group's last row, **Check every worktree now** with **Run cleanup now**, that
runs a sweep immediately and refreshes the lists below (a group of its own
under no heading, it read as a section that had lost its name). Archiving runs its
own rule, so while none of the other four is on the button is held back and the row
names them (2026-12-28). Each control saves as it changes. **Worktrees kept after archiving** follows it, listing the managed worktrees archived threads still keep, largest first: the thread's title, then
a line of Project, branch in mono, and size ("more than" when the count stopped
early), then the folder in mono. Each row's secondary **Remove…** opens
`OctantConfirmDialog` in the destructive role ("Remove this worktree?", Cancel
focused, **Remove worktree**), saying the folder and its ignored files go and
the branch and its commits stay. A refusal (uncommitted changes, or a turn
still running in the thread) is said in the
section's feedback line and the row stays. With none kept it says so in one
line; a device the host's own person paired uses the section as a local window
does, from Permissions in the paired browser's Computer settings (maintainer
decision, 2026-11-12; the server refuses unproved devices)
([rules](../architecture.md#modes-chat-work-and-code)).
**Cleaned-up worktrees** follows the archived list and appears only when the host has cleaned one up, or when a link or a search result names it, where it then says that none has been: a row per thread with
the Project, the branch in mono and what state it is in (cleaned up, cleanup
interrupted, restore interrupted), and **Restore worktree**, which restores at
once, since it only recreates the folder and the host checks the branch first. A
refusal, such as a branch that moved (it names the recorded branch and commit to put it back at) or a pruned registration whose folder is still there (it names the folder), a cleanup or another restore still
running (it says which), or a folder a cut-short restore left with files the
branch does not hold (it says to move it away), is said in the feedback line and
the row stays. Search lists the three Worktrees lists (kept after archiving,
cleaned up, on this computer) only in a window that draws them. A person-paired device may change these choices and restore; an unproved device may not. The same restore is offered in the thread itself
(see [Thread view](thread-view.md#cleaned-up-worktree)).
**Worktrees on this computer** follows it: a first row says when the host last
scanned ("Not scanned since Octant started" until then) and how many it found,
with **Scan** and, when any qualify, **Remove N merged or gone…**, which asks
once in the destructive role (ignored files go with each folder), then removes
each and says how many stayed, then names up to five of them, each with why it
stayed. Worktrees are
grouped under their repository's path in mono; each row is the branch (or
"Detached HEAD"), then a line of facts (Folder is gone, Locked by Git, Merged
or pushed, or Has commits only here; size; last used) and the folder in mono,
with **Remove…** (**Forget…** when the folder is gone; disabled when locked).
Remove asks once in the destructive role; when the host answers that commits
exist only on the branch it asks again listing up to ten of them, and when the
worktree was used in the last 15 minutes it asks once more ("Remove a worktree
in recent use?"). Each answer is **Remove worktree** or **Cancel**.
**Xcode builds** is on Settings › Data & storage, on a Mac only, listing DerivedData folders whose project is
gone or that Xcode has not opened for 30 days, largest first, each with its
state, size and workspace path in mono, a **Remove…** per row and **Remove N
whose project is gone…**, both asking once. **Open in applications** is on Settings › Editor & terminal: one row per detected app with its switch,
or, where the window cannot list apps, one quiet line saying where to choose them; an enabled app is moved as a
Sidebar destination is, by a handle to drag it by and up and down arrows as
the keyboard way, shown for the row under the pointer or holding focus, with
the move announced ("Finder moved to position 1 of 3"). Arrows on every row
read as a second way to move beside the Sidebar page's handles. An app that is
off or not detected has no handle and no room for one, since an empty gutter
read as a missing mark; those rows follow the enabled ones.

The section also shows, each
as an account default a Project
may override: **Auto reviewer** (Provider's own / Octant Shield), **Safe
networks** (trusted hosts, domains, address ranges, and private-network tags),
and **Servers** (registered SSH hosts, each with a Read-only, Operate, or Admin
profile and an optional notes file), and, with the memory distiller's model, the account choices under **Automatic
model calls** (each thread's provider with its smallest model, or one configured
account and model). The rules behind them are in
[Octant Shield](shield.md#octant-shield-1). Built for Code and Work: Auto
reviewer in Settings › Threads, under Access and in the fold for folder threads, **Automatic
model calls** in Settings › Providers & Models (a section with one select per
job, a plain note of where the work goes, and the account's problem when it has
one; second opinions start at **Off**, and thread titles start at **Use first
message**), and the reviewer override as a select on a Code or Work Project's
overview; **Your servers** is on two pages, one for each question. Settings ›
Computers & devices sets them up: each server is a row of its list, and **Your
servers** there adds one and has a **Project** picker that says whether the chosen Project uses the account's servers or
its own list, which starts as a copy of the account list and is edited with
the same rows and form. **Network limits** on Settings › Permissions, after
Blocked tools, holds the switch and the places it lets through, one section for one
question: **Limit where agents can connect**, off by default (maintainer decision,
2026-11-14), with a sentence saying plainly whether limits are on
(and, when on, that they hold sandboxed runtimes only),
and that a change applies to the next runtime started. While limits are on the
safe networks follow it in view; while they are off they wait in one **Safe
networks** fold whose closed line says what is saved and that it is not used, and
a link to them opens it. They are the **Every
Project** list, a **Project** picker as a row (its label at the
start, the 180px select at the row's end, never a label above it, and under its
label the sentence that a Project follows the every-Project list unless given
one of its own) that says whether the chosen Project follows the every-Project
list or has its own (with
**Use its own list** and **Follow every-Project list**), and last **Recently
refused**, which stays in view while a refusal waits. A place row shows its
kind in the meta role, its value in the code font, an optional port, and a
quiet Remove. Each list is rows like every Settings list: it opens with a row
naming it and its count, with Save at that row's end (Save sends the whole
list); an empty list is the one grey line "No places trusted." where its places
would be, since a count of none in the hint under the name was a third empty
look on the page, and the row naming that list then has no line under its name,
so the name stands level with Save; and it ends with an **Add a place** row whose Kind, value, optional Port
and Add place end the row (Kind and value 180px, as every select and add field
in Settings, the port 88px), their names spoken rather than printed above them,
because labels over full-width fields were a second form style on a page of
rows. A port out of range, or no value, is said under the add line with its
field `aria-invalid`, gone once that field changes. Add place is held until the place has a name or address, as Add and
Block are on the same page. A refusal from the host shows inline in the alert
role and marks the refused row; nothing decides validity in the renderer
beyond a port's range. Each refused host row shows `host:port`, the runtime,
its count and age, and a quiet **Trust**, which adds that host and port to
the list being edited. When the host cannot route
runtimes through these rules, a plain note says the lists are saved but not applied
([Provider runtime network](network-egress.md#provider-runtime-network)).
**Your servers** on Computers & devices opens with a sentence saying agents
reach these servers with the person's SSH agent or a key Octant makes and keeps
for one server, and Octant never reads key files, then the group's notice row
(info glyph, 13px) when no SSH agent is running, then the row that adds one.
**Your servers** on Permissions, below Network limits, says what agents may do
there: how many servers there are, with **Open Computers & devices**, whether
agents are told the aliases in the local SSH config, and
**What each profile allows**, a fold row whose closed line says destructive
actions always ask, opening to the whole sentence (lock-out and destructive
actions always ask) and one line per profile (Read-only, Operate, Admin), since
that sentence standing loose between the notice and the empty line read as a
third block. The **Project** picker is a row, as Network limits' is, with the sentence that a Project's own list replaces the account list under its label. A server row shows `user@alias` in the code font, its
profile, its runbook path, how many deploys it has, and "Key Octant keeps"
when it signs in with one, with quiet Change and Remove, and **Show key** for
such a server. Show key opens a line under the row: "Add this line to
`~/.ssh/authorized_keys` for <user> on <alias>.", the public key in the code
font, wrapping, and a quiet Copy that reads Copied once it has; a refusal
shows there in the alert role. An account server's row offers
[**Connect over SSH**](hub-and-spokes.md#ssh-only-devbox-sessions) to inspect
the destination and review reuse, temporary use or a permanent installation.
The SSH action stays available on managed computers. An account server's row also offers **Make
this an Octant computer**, which opens one dialog naming the server: it
states what Octant read over SSH and will do there (server and `uname -sm`,
version and signature check, install location, user service, the boot
command with a quiet Copy, a **Listens on** select of the server's private
addresses and how to pair directly), with **Install and verify** and Cancel. Once
confirmed it lists the six steps (Copy the build, Verify it on the server,
Install, Start the service, Turn on remote access, Verify computer identity), each with
Waiting, Running…, Done, Failed with what to fix, or Not run. A refusal shows
in the alert role, with **Open the private network guide** for a server with
no private address
([Linked computers](hub-and-spokes.md#adding-a-computer-over-ssh)). A server
this computer made an Octant computer reads "Octant computer, version <v>"
under its open row, and offers **Update** and **Remove Octant** in place of
that action. Update opens a dialog stating both versions and the ring, the
signature check, how running turns stop, the `octant server upgrade` swap in
the install folder and any store migration, and what makes Octant roll back.
Running turns is a radio group of **Wait up to N minutes for running work**,
chosen first, and **Stop now**; with Wait chosen a minutes field (1 to 60,
default 10) follows, and the line under it says the server refuses new turns
at once, lets running ones finish for up to that long, then stops, and that a
turn still running continues once it starts again; with Stop now it says the
server refuses new turns and stops now. It lists the five steps (Copy the
build, Verify it on the server, Drain running turns, Swap to <v>, Confirm its
signed hello) before **Update to <v>** and Cancel, then their states, the
Drain step saying how many turns were still running when a wait ran out, with
Roll back to <v> added after a failed drain, swap or confirmation and a
closing line saying why it was rolled back.
Remove Octant shows the identity check, how its user
service is stopped and removed, what is Deleted and what is Kept, with one
**Also delete the data folder** checkbox, unticked, that moves the data
folder from Kept to Deleted with "This cannot be undone." (Deleted always
names the install and its install and update work folders, and Kept then names
service logs Octant keeps outside the data folder, with example paths, since
logs inside it go with it, and files it did not make); it lists Verify computer identity, Stop and remove the service, and Delete the install (or the install and
the data folder), with **Remove Octant** (or **Remove Octant and its data**)
and Cancel. The form is Alias, User, Profile, Sign in with
(Your SSH agent, the default, or A key Octant keeps), Deploy commands (one per
line, shown for Operate and Admin), and Runbook path. A refusal from the host shows inline in the alert role.
Below it, **Projects on your servers** lists each server Project as its
name and its kind and `alias:folder` (`Work · web-1:/srv/notes`) in the code
font with a quiet Remove, and a form of Project kind (Code, the default, or
Work), Project name, Server (`user@alias`), and Folder on the server whose button
reads **Bind folder** and **Checking the folder…** while the host checks it
over SSH; with no registered server the form is replaced by a line asking for
one ([Server Projects](server-projects.md)).
A Work Project's **Developer tools** switch is presentation, not a
permission, so it lives on that Project's overview, not here
([Workspace](workspace.md)). A Browser request from a
CLI in a Code thread's terminal names the origin and the thread and says a
program in the terminal asked, not the thread's agent
([Terminal Browser grant](terminal-browser-grant.md#the-window)).

## Password manager

Settings › Password manager sits with Permissions under Safety and is
host-scoped. Until a store is linked the page is one composed group: **Use the
password manager you already have**, one sentence (Octant asks it for a key each
time and never stores, logs or shows one), and one button, **Link 1Password**. On
a host with no keychain Octant can use, the group says that this computer cannot
link a password manager and where 1Password can be linked, and offers no button; it
uses the page's own word, password manager, since secret store, keychain and keyring
read as three names for one thing (2026-12-29). The page itself is **Password
manager** for the same reason.
A store that is locked, not installed or out of reach says so on a line of its
own under the group, with the warning or error mark and **Retry**, never at the
end of the sentence on what linking gives. The line under the page's title names
only what is there in every state, so it does not promise the thread secrets a
person may have none of (2026-12-28).
Checking an item and both command lines read from a linked store, so as five
empty sections they had nothing to act on; one that was set up before
the store was unlinked, and a secret a thread already has, stay on the page to be
taken away. A link to any part of the page lands on that group.

Once a store is linked, **Linked password manager** is a plain row per
tool: the tool's name, one line saying whether it is linked and ready, and one
button, Link or Unlink. A store that is not ready has the same line with
**Retry** under its row. Unlink waits for a confirmation that says which providers stop getting
their key and that nothing in the store is changed. A refusal (a locked store,
a missing tool) appears in the section's feedback slot, in the host's own words.
**Check an item** takes an item reference and answers Found, locked, missing, or
unreachable; it never shows what an item holds. **AWS command line**
lists its two item fields first and then the **Key pair** row with **Use these
items**, since above the fields it acted on items not yet named. The page's
item and address fields take the wide 288px column, since an item's address
("op://Vault/Google/service account JSON") was cut at 240px, and the Google
OAuth scopes field keeps one scope URL per line, scrolling sideways rather
than breaking a URL mid-word.

**Thread secrets** is one list: every thread's
[active secrets](credentials.md#thread-secrets), a row each with its title, then
its time left, its source, its thread and its name, and **Revoke**; then every
secret Octant remembers by name, with whether
the value is in this computer's credential store or is a 1Password item's address,
and **Forget**. Both delete a value, so both are `destructive` and wait for a
confirmation: Revoke's says that the thread loses the secret at once and that a
command that already read it keeps what it read, Forget's what is deleted and that
a thread that has it keeps it. The list never shows a value. An action that did not
happen keeps the row and says so.

**Credential commands** has **New command…** on the section's own line and a
row per saved command (its name, then its Project, account and op version, its
command line behind the name, and **Remove binding**); with none saved, the
group's one grey line says "No credential command saved.", since a row named
for the section saying "None saved." was a third empty look on the page.
New command… opens the fields, their checks and the trust note in
the shared Settings form dialog, with Cancel and **Save command binding** in
its footer. Save is never held: pressed with no Project chosen, "Choose a Code
Project." stands under the Project field, since a grey Save beside an outlined
Cancel gave no reason. Standing open, the form was a second page-sized heading in a white
card with eight full-width fields under rows that put their controls at the
edge, on a page most people visit to link a store.

The page and its list keep their name, and every sentence about what a person
links, there and elsewhere, says password manager, never a store; the computer's
own store for secrets is another thing (2026-12-29).

A provider's key from a store lives on the provider's own card, under **Key from
a password manager**, beside the API keys. It appears only when a store is linked or
the provider already points at an item, so a card never carries a section most
people do not use. It shows the item reference in code type with Check, Change
item, and Remove, or one reference field with Use this item. No control on
either surface has a field for a key, and nothing on them shows one.

## Save diagnostics

**Troubleshoot Octant** in the desktop command palette or Diagnostics ›
Reports opens a separate, unsent text draft for this computer. Ask what
happened, what the person expected and how to reproduce it. Show the exact
optional facts, starting with all four groups selected. The person can remove
any group. Preview desktop and host builds separately and say when they differ.
A missing observation is unavailable. An unstamped version has unverified
source. See [build identification and terminal recovery](host-lifecycle.md#troubleshooting-without-the-desktop).
A browser window cannot open that draft, so there the Reports row gives the terminal
command that prints the same brief, with **Copy**, as the GitLab page gives its
sign-in command, and its details say to run it in a terminal outside Octant
(2026-12-29).

**Review brief** opens the editable text, including a request to distinguish
observations from likely causes, cite evidence, identify gaps and suggest a
safe next check. **Draft bug report** prepares editable text for the person
to copy and file. Neither creates a conversation or exports a file. Cancel
leaves the earlier conversation and its draft in place. There is no automatic
repair, upload or filing.

Only **Send** starts a new [Tools off conversation](thread-lifecycle.md#tools-off-for-a-folderless-conversation)
on this computer. Show the model, account, destination and possible charge
before Send. A missing or ineligible destination leaves a copyable brief.
If the destination changes, keep the draft and require a fresh choice.
The host checks the selected model and reviewed destination before creating
the thread. A mismatch leaves no thread and sends nothing. The desktop
also compares the returned binding before handing over the text.
The person reviews their words and the [limited diagnostic facts](journal-and-replay.md#diagnostics-recovery-and-reads)
together. No files or background context accompany the text.

Computers & devices › Sync speaks of a **sync group**, the computers that
share through one store, and never of a replica, which is the design's own word
([artifact replica sync](artifact-replica-sync.md)). Sync status shows only
what the host reports: a row with nothing to say is left out, not marked as
missing.

Diagnostics › Reports holds Save diagnostics beside the failure report. Each
row's button sits at the row's end like any other row's control, and the row
gives what it opens (the list below, an export's receipt) its whole width only
once it is open. The row's
button, **Save diagnostics…**, saves nothing: it opens a plain list in place,
headed "This file will include", with one row per section (name, how many
entries it holds now or "Not available", and one sentence on what it holds),
then "It never includes" and its plain lines. Only **Save file** asks the host
to build the bundle; **Cancel** closes the list. In the desktop app Save file
opens the native save dialog, offering `octant-diagnostics-<date>.zip` in
Downloads; dismissing it returns to the list with nothing written. A browser
paired at Full (Computer settings › Diagnostics) downloads the zip instead; the
phone has no diagnostics screen. The saved line names the file and says
nothing was sent. A host that cannot list or
build the bundle shows one error sentence and keeps the button. The list is
text and tabular counts on the page ground, with a hairline between rows and no
cards. The rule for what the file holds is in
[Architecture: persistence](../architecture.md#persistence).

## Connection removal and device keys

Settings connection removal uses the same confirmation while retaining its
host command and GitHub's explicit local-logout confirmation.

Remote device-key rotation uses the same confirmation. It remains limited to
the paired browser and requires its own explicit choice after opening the
dialog; cancellation leaves the key untouched.

## Usage

The Usage Settings page leads with **Show spend ceiling**, off by default: on,
every thread's Usage group and every Project page show the spend ceiling row;
off, a row shows only where a ceiling is set or has refused a turn. A settings
store from before the switch reads as off (maintainer request, 2026-11-17).

Below it, two host switches, both off by default, set what happens when a
provider's usage limit stops a turn and names its reset, whoever started the
turn (maintainer decision, 2026-12-07):
**Resume at reset by default** schedules the resume at that reset, and
**Snooze until reset by default** hides the thread until then. Neither applies
to a billing stop, a thread that will hand off to another account on a limit,
or (for the resume) a provider that refuses Octant's own continuations; the
strip above the composer
says "(default)" with Cancel ([Thread view: usage-limit strip](thread-view.md#usage-limit-strip);
maintainer decision, 2026-11-26).

The Usage destination opens local provider history by default when that host
supports it. Its sources are named for what a person reads (maintainer
request, 2026-11-29; they were Provider history, Octant records and
Diagnostics): **Spending** is the providers' own history on this computer, with
cost. **Requests** shows the requests and tokens Octant counted itself.
**Turn health** shows how turns went. Spending and Requests stay separate.
Requests and Turn health cover the Projects open in the window. When that is not
all of them, one line under the tabs names those they cover, or says that none is
open, and an empty Requests page never says that nothing was recorded.
Their totals are never added. Spending opens on Tokens when no model used in the
period has a price Octant knows, and says once that the cost is unknown: opened on
Cost it was a page of "Unavailable" over figures it had. A measure the person
picks stays. Overview then offers **See plan limits**, which such an account is
billed by, and a figure no provider reported is a small "Not reported" and never a
headline. How exact the Requests totals are is one meta line in words ("13
exact · 1 estimated"), not chips reading "Exact: 13", under **Total requests**,
the count it qualifies (on a line of its own it read as a stray note); when every
request was exact it says **All measured exactly**, since "4 exact" alone left the
reader to ask of what. Requests' filters read their empty value as **Any
provider**, **Any model**, **Any computer** (an id placeholder asked for a value
nobody knows), and its dates use the app's one date field. Each filter is a field at
the page's 28px with the field's own inset, as every Settings field is; at 34px with
a 16px inset they were the one place on the page a control stood over the rest. The state of a read rides
on one line in the 24px between the toolbar and Overview, so an empty state
leaves no gap there. A period change replaces the query, cancels the previous read, and cannot
render a late result under the new period. A refresh keeps the previous reading
visible. Resumable imports continue in bounded batches; read errors and hard
limits remain visibly partial.

Under **Requests**, **Threads** shows [each thread's readings](provider-usage.md#context-and-usage-accounting)
in a table with hairlines between rows. Quiet labels sit above medium-weight
figures with tabular digits. Wide rows share column headings and scroll within
the section when necessary. Narrow rows give the thread name the space beside
**Show turns** or **Hide turns** and group the reported figures below it.
Turn costs distinguish estimates from provider reports.

**Provider limits** lives as the third choice (`Limits`) of the measure select beside `Cost` and `Tokens` in the Spending toolbar (hiding the period select while active) and pools a provider's accounts across this computer and directly paired computers that share their readings with this window. The **Environments** menu chooses which computers to show. Each provider section groups its quota windows into full-width horizontal capacity bar cards: the left column states the window name, remaining share, pace trend, and forecast, while the right column renders a tall rounded bar track with a diagonal-hatched empty track, provider- or account-tinted filled segments, a vertical even-pace marker, and inline account/countdown chips. Each account's full reading remains one disclosure (`Each account`) away. The same sign-in on two computers counts twice because Octant does not match account identities across computers. A disconnected computer keeps its last reading marked **Stale** while the view is open. A missing reading is **Unavailable**. Refused access clears the computer's reading.

Settings › Usage leads with Spending and places Usage preferences in a
**Preferences** section below it, shown under Spending alone (under Requests
where the host has no Spending), since they govern what happens when spending
meets a limit; a search that lands on one opens Spending. Every tab shares one
toolbar row: the tabs at the start, that tab's own controls and refresh last at
the end, on the rows' control edge (1200 at 1440) as every Settings control is;
ending on the groups' outer edge, refresh stood 16px past the controls under
it. Its buttons stand at the 28px of every Settings button. Turn health names
its time zone on the read line under its filters.
Spending's period and measure are two selects at the toolbar's end (Last 30
days, Cost), because a filter is never a second segmented control: under the
tabs a second row of them read as more tabs. Requests keeps Filters beside the
tabs and ends with when its figures were read (**Updated 4m ago**, the full
date in the tooltip) and an **Export** menu (CSV, JSON) before refresh: as an
Export section and a closing **Queried** line they sat loose between the tables
and the delete group. That group, **Delete usage data**, has one word for one act: the two
buttons, their questions and their answers all say Delete, never Purge or Reset
(2026-12-28). Turn health's four filters do not fit beside the tabs,
so they are one row of selects right under the toolbar, each the 180px of every
Settings select and the last ending on the rows' control edge under refresh,
each named by its value (Last 7 days, All modes, All providers, By day) with no
label above it; labels over full-width selects read as a form, and four selects
stretched to 184px stood on edges no other select in Settings has. In Top consumers and By provider
the subject or model takes the widest column on one line, its whole name in the
tooltip; in Top consumers the kind, one short word, gives the subject the room it
left, since a thread title was cut with space beside it. The tabs stay a segmented control, because they switch
the view rather than jump to a section as page chips do. Inside Settings each
table, and the Activity chart over its table, stands on the page's ground under
its section's hairline, its text and rules on the rows' own edges, as every
section of plain rows does, and every section label on the
four tabs is a Settings section head in the primary ink, as Spending's were; the
other three tabs kept the page kit's grey label. A
section's own actions (**Refresh**, **Import suite**) end on the rows' control
edge too. Filters that match nothing keep the filters where they stand and say
**No usage matches.** in the line where the tables were, with **Clear filters**
as its link, as every no-match in Settings does: one grey line as a one-row group,
the link beside the sentence (under it on a line of its own, the link read as a
second, indented paragraph); a titled empty state with a sentence and an
outline button was an older look. A dated reading (Provider limits' last update, Octant health's peaks)
uses the short date, the full date in the tooltip. History leads with the total and provider
list beside a daily chart. A period with no recorded request says so once, as
one quiet line (**No usage in this period.**) in place of the total, Totals and
the breakdown, with Source coverage kept below it; it led with a 36px
**Unavailable** over a row of zeros. In Settings that line is the Overview
section's empty row, as every empty Settings section's is, not a title over a
hint; where no provider with a history on this computer is set up, it ends with
**Open Providers & Models**, since that is what would change it. A read that failed with nothing to show says
so once, in a danger notice (**History could not be read.**) with its own
**Try again**, since a notice that said "Refresh to try again" left the person
to find the refresh mark at the toolbar's end; there is no total, tiles or
empty breakdown under it: a grey line, an
**Unavailable** total and six Unavailable tiles said it four times. Totals stand
three to a row in Settings, so the six tiles' labels wrap alike. Keep the estimate label and info mark together.
Each row shows the swatch, provider glyph and full name, with the primary
reading aligned at the end. The session count, share and other measure sit
below the name.

Show how many distinct days have reports and the first and last such dates, beside
the chart's title. The legend stands on a line of its own under the plot, and the line
above the plot is empty until a day is read: title, dates, legend and an instruction
over the plot were four things to read before the chart (2026-12-29).
The plot reserves each calendar day of the returned range in its viewing
time zone. A run of days nobody reported is a dotted baseline, named **No report** in the
legend and in the reading above the plot: a grey block as tall as the plot was
the loudest thing on a chart of what was not measured. The total and each
figure that cannot be given is left out, not shown as Unavailable, while there
is anything else to read. A reported zero is a reading, and
an unpriced record reads **Unavailable** under Cost. Each day is one bar, stacked by provider from the baseline in a fixed order, Codex
first, with 2px of the page between two parts and a round top on the bar alone (4px, less on a
narrow bar). A bar is at most 34px wide and narrows as the days grow. A day is
a solid line on the baseline, never the dotted one, when every provider that reported gave
zero (2026-12-28: separate points per provider left the day's sum to be worked out). When a
request that day has no price, the day's cost is only partly known, also where its provider has a
figure for the rest: the bar ends in the dashed outline of one more part, which stands on the
baseline when nothing else is there to draw, and the legend, the day's reading and the figure in
the chart's table say **Some costs unknown** (2026-12-28: what was known drew as the whole day,
and a zero beside it as a day that cost nothing). Only a missing price is unknown: a provider
whose cost is of the kind not chosen under Cost source reads **Recorded cost only** or **Estimate
only**, with no outline for it, and a day with nothing else to draw stays empty.
A part takes its provider's own hue, as its ring and its limit bars do, in the nearest
shade that shows on every bundled theme and can be told from every other provider's, with
red-green colour blindness too: any provider can be missing from a day, so any two can meet
([Mono and custom themes](../../DESIGN.md#colour-roles-and-surfaces)). The dot on its row is the
chart's legend, in the part's colour and texture. Providers without a colour of their own share
one grey part with a fine diagonal hatch, named **Other** in the legend when there are several.
Under Mono, increased contrast and forced colours a part is one of three steps of the ink, solid
or hatched, the same for a provider in every period, so any two differ in the step or the hatch
(2026-12-28). Round ticks start at zero and cover the largest day. A tick or cost under a cent keeps enough digits
to distinguish it from zero. Pointing at a day or focusing it shows its
readings above the plot, washes its column and sets the other bars back. The plot never moves for
it: a reading longer than its one line runs on over the room above the plot. The plot is one tab stop. The arrow keys, Home and
End move between days, Escape closes the readout, and each day's mark is
named with its readings.

Totals follow in one horizontal stat strip: processed tokens (with Cost chosen; with Tokens chosen the headline is that figure), input cache hit rate and estimated cache savings above **Tokens by type**, which alone splits the total into its kinds, so no figure stands twice under two names. It is one stacked bar of input, cache read, cache write and output, with a legend of each. Input already includes cache reads and writes, so input no request measured by type is its own part (Input not broken down); a type nobody measured reads Unavailable, and a partly measured one says how many requests measured it. The bar carries no cost split: the history has one cost per request, not one per token type.

Cost and Tokens share the same geometry. Model and Day breakdowns are compact read-only tables; a model row, ordered by the selected measure, leads with its provider glyph and model name in words (the id in its tooltip), and its share is the Share figure alone: a rank before the name and a share bar under it said the share twice, and the bar in a provider's colour could hardly be seen on the dark ground. Individual chart readings also have a disclosed table, at the row label's size,
its first column left-aligned and its figures right-aligned, and in Settings it
grows with its rows rather than scroll inside the card; opened, it takes the
card's width under the chart, the total and providers standing above it, since
in the chart's column it grew the card beside an empty left column. Unknown prices and missing quota measurements are unavailable, never zero. API estimates, provider-recorded costs, pricing revisions, and measured-record coverage remain distinguishable.

One visible line on each of the three sources says what it counts, since their figures for
the same work differ, and inside Requests the thread table and Top consumers each say how
they add up. Other explanations wait behind an info mark that opens on hover or a press: where the
history comes from, that costs are in USD and are not a subscription invoice,
and what provider limits include. A state of the read itself (reading, failed,
incomplete, no source) and the count of unpriced requests stay on the page.

Turn health is the third source in the same toggle group, offered when the host
answers turn diagnostics. It reads how turns went across every provider and mode
([architecture: reading how turns went](provider-usage.md#context-and-usage-accounting))
and has its own Range (24 hours to all recorded turns), Mode, Provider, and
Trend-by controls. The headline shows typical output speed, typical wait for
the first token, finished share and failed turns. **More turn metrics**, a
fold row a card's step under the headline tiles, shows
turn count, stopped turns, turns cut at the output limit, tool failure rate,
slow first token, typical and slow turn length, retries, provider-reported cost
and likely cache misses. Both groups keep sparklines where measured and, for a
bounded range, each reading's change against the same span before, toned by
which way is good. The charts use Canvas visuals with hover readings and a
disclosed table, in the sans face with headers and names on one line and figures
right-aligned under right-aligned headers, as Turn health by model has them (in the
monospace face "Category" broke as "Catego/ry"). They cover How turns ended (its
chart titled **Finished, stopped and failed, by day**, so it does not repeat the
heading over it; finished, stopped, and failed stacked by day or hour, beside the share that failed or stopped, which is left out while nothing did; finished
is drawn in the success colour, stopped, a person's own choice, in quiet ink and
failed in danger, never in the order of the categorical palette, which drew
finished turns brown and stopped ones green); Speed over time (typical first token and speed); Model
comparison (ranked bars of typical and p95 first token and speed, full model
names); and What fails most (failed turns by cause, failing tools), in the same quiet
ink: a failing tool's bar is the share of its calls that failed, so one of seven
is not drawn as long as one of one. A tool is named as a thread names it, never
by the name its server gives it, in the tables too. A tile's
change is shown only beside the reading whose span it was measured against.
The details follow under their own headings, with no Details heading stacked on
the first of them: Turn health by model with p50 and p95 first-token, speed, and turn
length, its rarer figures (input cache hit, tool failures, retries, likely
misses, cost) on a line under each model so six columns fit the group at every
width; Turns by day or hour as a disclosed table of every bucket's turns,
failures, stops, tool failures, retries, first token, and speed; Failures by
cause with the newest redacted message; Tools, most failures
first; Retries, limits, and waits; Turns to investigate, whose Open button
leaves Usage for that thread; Likely prompt-cache misses, worded as a
likelihood; and Octant health, a restart note over two folds, **Show as
charts** (one small chart per measure on its own scale: memory in use,
event-loop stalls, longest stall, slow database statements, request p95,
database size, each with its peak and when) and **Show as a table**, both
closed at first, since six charts open grew the page by a third for a reading
wanted when something went wrong. A figure no turn measured is left out or reads Unavailable,
never zero. Inside Settings every one of them, a note that stands for an empty
table and the Retries grid included, stands on the page's ground under its
heading and hairline, and a disclosed table (Turns by day, Octant health's
charts and table, More turn metrics) is that section's one fold row; the
headline tiles and the charts keep the grey ground and hairline, since a tile
is a figure of its own and not a row. A range with no turns says so in the
section's empty row. A Settings table wraps its words rather than cut a column at
the group's edge or scroll sideways. The header copies the whole report as JSON for offline analysis.
Turns to investigate keeps each cell to one line instead: a date in three lines, a model id broken at
its hyphen and a header in two read as a ragged list. Its date is short ("Dec 17, 10:37 PM", the year
only when it is not this year) with the full date in the tooltip, the thread takes what the other
columns leave, a long thread, model or reason ends in an ellipsis and is whole in its tooltip, and a
window too narrow for that scrolls the table inside its group, never the page. Turn health by model's
rarer figures run under each model across the table as label and value pairs, the label in the
secondary ink, parted by " · ": as one run in one ink they read as a sentence and the last wrapped alone.
Every Usage table, chart and drill-down names a model in words, as the composer names one no
catalogue has described ("atlas-large" reads "Atlas Large"), with the id in its tooltip: the Model
filter takes the id, and a raw id stood beside providers and threads that were already named. The
line that says when Turn health was read uses the short date, since the reading is a moment old and
its year said nothing. A note every turn of a thread shares (as "Speed was not
measured") is said once under its turns, not under each.

The following canonical map applies to the Usage flow and its Settings entry:

| Capability      | Canonical owner                                                             | Source of truth                                 | Allowed variants                                                                | Verification                                 |
| --------------- | --------------------------------------------------------------------------- | ----------------------------------------------- | ------------------------------------------------------------------------------- | -------------------------------------------- |
| Table Selection | UsageWorkspace, ProviderUsageHistoryWorkspace, and TurnDiagnosticsWorkspace | Usage contracts and this document               | Read-only model/day/detail tables; no bulk selection                            | Usage component tests and narrow rendered QA |
| Select/Listbox  | OctantSelectField and OctantToggleGroup                                     | Shared UI adapters                              | Select fields for filters, period and measure; a toggle group for the source    | Shared-control and Usage interaction tests   |
| Date            | ProviderUsageHistoryWorkspace period controls                               | LocalUsageHistoryRequest                        | Last 24 hours, 7, 30, and 90 days; explicit viewing timezone                    | Range and stale-response tests               |
| Form            | UsageDashboard filters and shared field adapters                            | UsageQueryFilter                                | App-owned validation; retained filter values                                    | UsageDashboard tests                         |
| Scrollbar       | Usage workspace viewport and table scroll regions                           | usageWorkspace.css and providerUsageHistory.css | One page scroller; horizontal table overflow and disclosed chart-data scrolling | Narrow viewport and keyboard QA              |
| Toast           | Inline usage status and error regions                                       | Query and provider-limit state                  | Retained stale readings and inline recovery; no critical toast-only feedback    | Failure, refresh, and client-switch tests    |
| CRUD            | UsageDashboard in Settings                                                  | Usage client and retention/export contracts     | Main Usage is read-only; retention and export stay in Settings                  | Existing usage action tests                  |

## Web search

Web search, which ends Settings › Integrations, follows
[Web search backends and data policy](web-search-backends.md#settings). The
data policy is a select of the four policies; each backend is a compact row
whose name opens its address, the two statements (a statement the vendor's
terms do not offer is shown disabled with the terms), where the terms were
read from, its key field for a kind that takes one, and Move up, Move down,
and Remove; the row's meta is its state as the host reports it (Ready, Needs
key, Held back until you state what the policy asks for, Off, or Not saved). Each change
is saved as it is made, and a refusal puts the saved list back with the host's
reason. A wrong address in **Add a search service** is said under its own field and keeps
what was typed. A key is asked for only once the list
holding its entry is saved; it goes to the host's credential store and the
field empties. The SearXNG address stands here alone: a link to
its old row opens this page, and a Chat save carries the stored address
unchanged. The page says the policy covers only its backends: a provider's
own search and a key provider's own web search and fetch are not locked by it.

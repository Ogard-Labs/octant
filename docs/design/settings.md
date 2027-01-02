# Settings

How Settings is organised and what its particular pages hold. The kit every Settings page is built from (page header, sections, rows, compact rows, saved state, destructive groups) is in [DESIGN.md: Settings page](../../DESIGN.md#settings-page); provider catalog and model endpoint pages are in [Providers and model endpoints](model-endpoints.md).

## Decided

The maintainer's wishes about how Settings looks and is ordered. Decisions about
behaviour, permission and data stand in the text below.

- Settings is as see-through as every other page (2026-12-27).
- The list of its pages stands where the threads do, and the threads are back
  when it closes (2026-12-30).
- A page's parts stand in that list, under the page (maintainer request,
  2027-01-01).
- A page holds the settings of one question. No page is endless, and none is
  made for one or two settings (2026-11-26).
- Octant Harness is an experimental feature and a provider of its own, with a
  page for what is its own (2027-01-01). A setting that reaches every provider
  is never on that page (2026-12-23).
- A coordinator, its workers and the models they run on are set on one page
  (2026-12-23). So is what connects this computer to others, with one list of
  them (2026-12-23).
- Notifications, Compaction and Worktrees each have a home of their own
  (2026-12-17, 2026-12-14, 2026-11-29).
- One way to add serves every kind of provider (2026-12-17).
- There is one editor for the sidebar's thread rows, wherever it opens
  (2026-12-20).
- Usage names its sources for what a person reads (2026-11-29), and a provider
  with several accounts reads as one row (2026-11-26).

## Settings beside the threads

Settings is a page in the window's stage, like the Inbox, and the rail beside it
keeps working (maintainer decision, 2026-12-23). It has two parts, the list of
its pages and the open page. The list stands in the sidebar, in the threads'
place and in their form: the search on top, then the pages (maintainer decision,
2026-12-30). The threads stay behind it as they were, with their scroll, their
folds and what was typed in their search. Settings is a region named
**Settings**, not a dialog: no scrim, no focus trap, and no close button of its
own.

Where no sidebar stands beside it, hidden or a phone's drawer, the list is in
the page itself. Hiding or showing the sidebar moves the list, and the control
that had the keyboard keeps it. Where no rail stands beside the list, the
person's face is at its foot as it is under the threads, since that is what
opened it.

**Opening.** Settings opens from the account menu, the command palette, a link
to a page or a row, and in the desktop app from the application menu. It opens
on the page last used in this window, else on General; a link opens its own page
and row, and a menu still open anywhere in the window closes. While it is open
the rail marks the account face, whose menu holds Settings, and no destination
as the current place. Focus goes to the row a link names, else to
the search field, or in one column to the title, so a phone's keyboard stays
down.

**Leaving.** A place in the rail and every shortcut that shows something, New
thread and Home among them, leave Settings and go there. The shortcut for the
threads' search opens the search window, since the field it otherwise goes to is
out of sight. Escape and the window's Back go back to what Settings was opened
over, with focus on the control that opened it: a thread with its draft and
selection, a page, Zen or the Usage page. Settings is a step in the
[window's history](workspace-presentation.md#icon-rail-and-window-controls), so
Forward opens it again. Escape works only while focus is in Settings, its list in
the sidebar included, and a press on a page's words or empty ground keeps it
there: it closes an open menu, list or dialog, then clears a search, then leaves.
A send that finishes by itself never takes the person out of Settings.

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

**Width.** With its list in the sidebar the open page has the rest of the window
and a readable column in it. With the list in the page, how much room there is
depends on the side panel and a split, so the layout follows Settings' own width,
never the window's, and the open page gets the larger part. Where there is no
room for both, the two take turns: the list is Settings' index, and a page replaces it
with **Back to Settings** before its title. Settings then opens on its index
until a page has been used in this window. A search shows the field with its
results under it and no index. Making Settings wider or narrower keeps the page,
the search and what is typed. For a finger the rows, the field and the way back
are 44px. The exact points are in the code. Check a change at narrow, ordinary
and very wide windows.

A saved edit is marked on the row that changed, for two seconds and without
moving anything. A screen reader hears "Saved", and a change with no row of its
own says it over the page's title. Changes are saved in the order they are made,
and the last one holds, also when it goes back on one that is still being saved.
When another window saved these settings
first, the change made here goes onto what it saved, one setting at a time, and
neither is undone. Fields that make one choice, such as an access level or a
model on its account, go together. A list whose entries have no id counts as one
setting, and what was taken out of a list in either window stays out. A change
that still cannot be saved says so in words: with the host's reason when it
refused the change, or to make it again when another window or a lost connection
was in the way. Selecting a result or opening a setting
directly clears the search, so the destination is visible, and focus goes to the
row, or to the page's title where a page was picked. Usage keeps its own
full-window view.

A page of four sections or more that runs past its window has **On this page**,
a list of its sections, where Settings is wide enough to hold it beside the
column. It marks the section in view as the page scrolls, and a link opens any
folded section before scrolling to it. Nothing it does moves the page. In a
narrower Settings the search and the page's parts do its work.

Every page is drawn one way. It has one title size and no line under the title
that explains the page; only a page of another computer's settings says there
whose they are. A section is a heading and its rows with room between them and no
line, and 40px to the next (maintainer decision, 2026-12-31). The lines come back
with increased contrast and forced colors. At the default interface size a field, menu, choice or button
is 32px high (the long lists of keys and limits keep 28px) and a switch is 34 by
20px. A select's list hangs from the select's end, so the controls' edge holds,
and is as wide as its longest choice and never narrower than the select; a list
whose choices say what they do keeps its own width. A notice or a failure is a
line among the rows, with its tone's mark and its button where a row's control
is, never a box. A page with nothing on it yet is one tall row: its mark, its
title, one sentence and the button that starts it.

## Groups and pages

**Appearance** is chosen by eye, and what is chosen first stands first: the
theme, the background, the glass and the accent, then density and depth, then
**Colors** and accessibility (maintainer decision, 2026-12-30).

- **The theme** is three pictures of a small window, **System**, **Light** and
  **Dark**, each in the colours its own preset paints, over the background in use
  and with as much glass as the window has. They show what every choice below
  them makes, so the page needs no sample of its own.
- **Background** is a tile for each background, a kind at a time: **Scenery**,
  **Abstract** and **Photo**, which begins with **Add your own**. Each drawn one
  is a still by the renderer the window uses. **None** stands at the end of the
  row of kinds, gives the plain page and keeps every other
  choice, and picking a tile again brings back what it last drew ([Application
  ground](application-ground.md)). The rows under the tiles are only the ones
  the chosen background can use: **Dots**, **Strength**, **Motion**, **Show
  behind** and **Effect**. **Show behind** is two small windows drawn
  with the chosen ground: **Everything**, the standard, first, and **Message
  box** second. The ring says which tile is in use, so no
  saved mark stands beside a set of pictures.
- **Glass** is one slider, from none to the thinnest coat the text on it can
  stand, and its sentence says what shows through now or why nothing can.
  **Glass area** is the sidebar or the whole window, and is there while there
  is glass over the desktop. With a background behind the whole window the slider
  says how much of it the side panels let through, in a browser too, and there
  is no area to choose ([Behind everything](application-ground.md#behind-everything)).
- **Accent** keeps the selected colour in view, also one that is not among the
  first. **Theme accent** shows and restores the preset's own colour. The row's
  sentence says what the chosen accent does, follow the theme or replace its own
  colour. **All colors** reveals the full palette. Custom seed swatches keep
  their hex readouts and a one-click Reset.

Every slider in Settings is one row of dots, filled up to where it stands, with
its value at the row's end.

New interfaces start at 14px. Keep saved sizes, weights, density and font
choices, including a saved 13px size. Editor, terminal and transcript sizes stay
independent, and the fonts are set on Text alone, so one choice has one place. Sidebar's Thread rows editor is the sidebar dialog's editor on the page,
drawn as the page's own rows with no box round it. The preview shows Sample or
Your threads, and the editor has Compact, Default and Detailed layouts, +
Spacer, Row height, Copy from the other list and Reset. The preview shares the
sidebar row, typography and density. A disabled suggestion switch names the
setting that enables it in the same row, including for keyboard and touch users.

The list of pages is in groups, and a screen reader hears each group's name. It
is short enough to read at a glance. Which pages it holds is a description and
may change, as long as old links and the search still land. The groups and
pages, in order:

| Group     | Pages, in order                                             | The question it answers                                       |
| --------- | ----------------------------------------------------------- | ------------------------------------------------------------- |
| Octant    | General · Appearance · Notifications · Keybindings          | Who you are, how it looks, what it tells you and its keys     |
| Threads   | Models · Threads · Agents & limits · Code & worktrees       | Which model answers, and how a thread starts, runs and ends   |
| Tools     | Skills & connectors · Browser & apps · Permissions · Memory | What a running agent may use, reach and remember              |
| Computers | Computers & devices · Storage · This computer · Usage       | Which computers it talks to, what it stores and what it costs |

A page read in one part has that part's name. A page of several has a name of its
own, and once it is opened its parts stand under it in the list, a step in. Each
has the name, the link and the search results of a page:

| Page                | Its parts, in order                                                                        |
| ------------------- | ------------------------------------------------------------------------------------------ |
| General             | General · Experimental                                                                     |
| Appearance          | Appearance · Text · Sidebar                                                                |
| Models              | Providers & Models · Octant Harness · Navigator & background tasks · Voice, images & video |
| Threads             | Threads · Instructions · Compaction                                                        |
| Agents & limits     | Orchestration · Limits                                                                     |
| Code & worktrees    | Worktrees · Editor & terminal                                                              |
| Skills & connectors | Connectors · MCP servers · Skills · Integrations · Claude and Codex                        |
| Browser & apps      | Browser · Computer use                                                                     |
| Permissions         | Permissions · Password manager                                                             |
| This computer       | This computer · Data & storage · Diagnostics                                               |

The page's own row opens its first part, and a first part with the page's own name
is that row, so no name stands twice. The open part has the mark and is the title
over the page beside it, and its page keeps the open page's ink. A page keeps its
parts in view until Settings closes or the list moves to or from the sidebar, so
opening another takes no row from the keyboard and moves the one pressed only
where the list has to scroll to show its parts. The list stays one Tab stop, and
the arrow keys go through the parts as through the pages.

Where the list and the page take turns, the index and a search list the pages
alone, and an open page has its parts as tabs beside its title. A part that has
the keyboard keeps it when the window's width or the sidebar turns its tab into a
row or back. A row with no tab leaves it to the page's title.

Words elsewhere that point to "Settings › Limits" name the part, and the search
says the whole way there ("Agents & limits › Limits"). Below, "page" means what
one part shows. **Computers & devices** (Devices, Connections, Sync & activity)
and **Usage** (Spending, Requests, Turn health) keep their parts themselves, since
those share one list or one period ([Computers & devices](#computers--devices)).
The list shows them in the same way.

Keybindings and Usage are one tool each and stay pages, and so is Instructions,
two texts every agent reads first.

A page holds at most thirty settings, and one of one to three joins the page
that asks the same question (`octantSettingsRegistry.test.ts`). The thirty count
what a person passes on the page. A row that is drawn only inside another
setting's form or fold, or only once that setting is on, is part of that
setting: it names the setting it belongs to, stands on the same page, and does
not count. Search still finds it and a link still opens it. A result whose row
the page draws only in some windows or on some computers says what it needs
beside its page: **needs the desktop app**, in a browser window, or **needs a
linked password manager**. A link that still finds no row and nothing to stand
in for it says so at the top of the page it opened.

A search for "Hub" finds Computers & devices, as do the words for what linked
computers offer: waking one, and asking one to sign in. Computers & devices has
such rows (the steps of the set-up guide, the fields of a sign-in or a store),
and so does Orchestration (the six bounds in the Review flows Limits fold).

A page that was renamed keeps its id, and a page that was folded away keeps
answering: every page id and every setting id a link may carry opens the page
that holds the setting now, on its row. A folded page's own link opens on the
part it became, not on the top of the longer page. A setting whose row became
part of another opens that row, and a row that is not drawn now hands its link
to the setting it belongs to. A list of what happened is landed on as itself,
never on the button that undoes its first line. A page still reading its first
answers keeps the linked row in view as the parts above it fill in, until the
person scrolls or presses something, and a row whose control is not ready takes
focus itself.

- **General** holds, in this order, who you are, whether the desktop app keeps
  running and opens at login and what the quit shortcut asks, the default
  folder, app updates and the built-in workspaces. The background service is on
  This computer.
- **Appearance** holds the theme, the background (what it is, how it is drawn and
  where it shows), the window's glass, the accent, density and depth, the colors
  (presets, contrast, style and the theme file), and accessibility.
- **Text** holds Typography (the interface, code and terminal fonts) and Reading
  (transcript text size and width).
- **Sidebar** holds the sidebar's width, destinations, headings and rows, and
  the **Views switcher** of a Project's page. The provider icon is one of the
  details a thread row can show, chosen in the Thread rows editor alone.
- **Octant Harness** holds what is that provider's own, in the order a person
  sets it up: its switch, **Endpoints**, **Models**, **Advisor**,
  **Instructions**, **Tools** and **Limits** ([what each
  does](model-endpoints.md#the-octant-harness-page)). The list shows the page
  while Octant Harness is on, while the computer keeps an endpoint and while the
  page is open, so a person who uses neither never passes it. A link to the page
  where it has nothing to show lands on the switch in Experimental, and a search
  for what the page holds ("sign in with ChatGPT", "verify tools") finds that
  switch until the page is in the list.
- **Navigator & background tasks** starts with one line saying what Navigator
  is, since this is where a person first meets the name, then its [avatar and
  color](bots.md#navigator-avatar) and default model, then Automatic model calls
  (thread titles, the judge, memory and decision review).
- **Threads** holds how a thread starts, answers and ends: Access (Default
  access, whose sentence says what the chosen level does, with Strict on or off,
  and whose details say that Auto is recommended, what runs unasked at Ask first
  and Accept edits, with Strict on as well, and at Accept edits what Strict off
  changes; Auto reviewer, Strict), New threads (the default model, whether a Git
  repository is required, Continue after restart), Composer, Replies (Stream
  replies and Reply detail, which cover every thread), Settled threads, then one
  fold named **Text conversations and folder threads**. The fold always shows.
  It holds the settings for which options appear in New thread, their
  suggestions and their defaults. A folder thread runs at a level as a general
  thread does, so the Access row for folder threads says what Default access
  says of the same level and Strict, in the sentence and in the details.
- **Instructions** holds Your instructions and Orchestration. Each says who
  reads it: every thread, or coordinators. A long text scrolls inside its field,
  so its count, any error and Save stay in sight.
- **Orchestration** holds how work is split between agents, whichever provider
  runs them, and how long they may take: Coordinators (who starts workers, where
  workers show, how many stay open, how many coordinators a Project has), Model
  roles, Review flows (the checks a change gets), Agents (the posture, how many
  run at once, how long they work), Waiting for agents, Coordinator playbooks,
  Stalled turns (how long a silent provider may stall), and Automations, those
  agents make. A section that brings a word of its own (agent, role, playbook)
  says what it means. Its limit on agents at once and the one under Limits both
  apply, the lower winning, and each of the two says so.
- **Editor & terminal** holds the language services, the diff layout, the
  external editor, the apps Open in offers, the terminal's shell on Windows, and
  the terminal's own settings. Those are this client's own, kept with it like
  its keybindings, and never reach the host: **Terminal scrollback**, the lines
  each terminal keeps to scroll back through and search, and how many a reopened
  window is replayed (10,000 by default, 1,000 to 100,000). Each terminal holds
  them in this window's memory, about 10 MB for 10,000 lines 80 columns wide and
  more for wider ones, which is why it is a setting. **Ask before stopping a
  busy terminal**, on by default, asks before Stop terminal, Close or Restart
  ends a terminal while a program runs in it, naming the program; a terminal at
  its prompt never asks. The known language servers and debug adapters that
  Octant did not find are named together, with **Check again**, and the details
  say where Octant looks and that one elsewhere is added by its path. **Add
  language server** and **Add debug adapter** open a form where each missing or
  wrong field is marked and says what it needs.
- **Computers & devices** is described [below](#computers--devices).

**Compaction** holds the defaults for automatic compaction. Each rule can differ
per provider account (maintainer decision, 2026-12-14). The defaults cover what
happens when the window fills (Compact threads on Octant Harness, Compact
threads on a provider's agent), when a thread goes quiet (Compact quiet threads,
Compact Claude threads after a break, Claude threads between scheduled runs),
near a usage limit (Compact near a usage limit) and ahead of time (Background
compaction). **Each account** then has one row per enabled account that can
compact (an image or video profile cannot), saying that it uses the defaults or
how many own choices it keeps. It opens the rules that apply to its runtime,
each with its default and a way back to it: the share for threads Octant keeps
on a model endpoint and the runtime share on a runtime's account, the quiet minutes and the
usage-limit share on every account, the two
Claude cache rules on a Claude Code account, and Background compaction on a model endpoint (Octant
prepares those summaries) and where the runtime takes it. For Codex, the account's Background compaction row
shows its choice and offers **Open Experimental**. Other account rules stay
here. The rules are in [Automatic
compaction](automatic-compaction.md#settings-and-provider-accounts); links to
the rows' earlier places on General and Providers & Models open them here.

**Computer use** says first whether it works on this computer (ready, what is
missing, or a driver that does not run) and has its switch there. Until it
works, **Set up** follows with the guided steps, each with its state. Once it
works the same steps wait in a **Permissions and test** fold, and where it
cannot run here nothing about setting it up is drawn. The switch shows the saved
choice and can be changed on every computer, because the same choice decides
whether anyone may start or use a [disposable desktop](disposable-desktops.md)
there. On a computer that cannot use its own apps (it says it is not a Mac, or
its own app answers that Computer use is not supported) that is all it decides:
the row's sentence says so, its state is **Disposable desktops only** or
**Off**, and its details say what the computer's own apps need. Elsewhere the
details say that disposable desktops follow the switch too. A window that cannot
ask (a browser, a paired device) has no state, and the row's sentence says to
set it up in the Octant desktop app on that Mac. **Remembered applications**
lists each Project and application remembered from a below-Full-access approval
with **Forget**, and **Remembered desktop files** lists each Project whose
agents' files into a disposable desktop on this machine were remembered, with
**Forget**. Each says **None** while it holds nothing and opens when it holds
one. **Disposable desktops** holds the billed desktops' **Monthly cap**, in
whole US dollars, and its other limits. The field offers 50 while billed
desktops are off. **Set cap** and, while a cap is set, **Turn off** stand with
the month's count. Until the host answers, and in a window it does not answer,
the row has no field or buttons and says why, so nothing stands disabled without
a reason. When no Cua daemon is detected, the **Cua Spaces** row offers **Get
Cua Spaces**, which opens a page outside Octant. **Tool updates** holds the
driver's version, its automatic updates and **Check for updates**, then the
simulator and emulator tools Octant ships, each named for what it is (**iOS
Simulator stream**, **Android emulator stream**), and **Check device tools**.
The answer to a check is said on its own row.

**Integrations** has a switch each for GitHub, GitLab, Git branch delivery, the
second-model pull-request reviewer and the pull-request review guide. Turning
GitHub or GitLab off keeps its switch there to turn back on. Each enabled
service then has a section, and web search has one (the data policy, then the
backends). A service's row says whose account Octant reads, whether it is
connected, and a failed read; GitLab's says at once when `glab` is missing or
too old. It offers one main action (**Connect** while nothing is connected) and
**Manage**. GitHub's Manage holds the one-time code while a sign-in is under
way, **What Octant can read** and **Signed-in profiles**, each saying what it
holds (a read that is not available opens its fold, with why), **Connection**
(Refresh status, Enable Projects metadata), **Diagnostics** (the Git protocol
and the granted scopes) and **Log out**, whose sentence names where the
authorization is revoked on GitHub. Manage opens by itself while the service
needs the person: a sign-in under way, a command that failed, an account list
that could not be read, or a link to one of its settings. The switches at the
top say what they show and that they connect no account. No line names an
environment variable: where Linear sign-in is not set up on this computer, the
card says so and points to a personal API key. A plugin switched off takes its
card with it.

**GitLab connection** says that `glab` is GitLab's own command line tool, then
shows its version (or Not installed) and which GitLab Octant works with.
**GitLab addresses** has one row per GitLab address a Project's remote names (a
recognised GitLab name, or a host where `glab` holds a login; any other host,
and every host GitHub claims, gets no row) with its state (signed in as @login,
signed out, unconnected, too old), the GitLab version and the token kind, the
reason line of a state (for a login GitLab refuses for its scope, the token it
needs), a copyable `glab auth login --hostname HOST` beside a signed-out line,
and **Check again**, which clears the caches. A paired device shows a note that
the GitLab sign-in is read on the computer that runs Octant: the routes serve
that computer's own windows only. It has no sign-in or log-out button and never
runs `glab auth login`: the login belongs to `glab`, whose flows prompt in a
terminal. The opt-in [Settings display
scope](secret-guard.md#file-previews-and-settings) uses numbered servers and
hides account details, commands and error text. **Copy** still copies the
original sign-in command. The states and their rules are in [Pull
requests](pull-requests.md#local-actions).

**Limits** is described below. The **Workflows** section and its search results
appear only while [Workflows](workflows.md#settings) is on. While off, links to
any of its four limits open the switch in Experimental.

**Data & storage** opens on **Your data**: **Data folder**, **Backup**,
**Restore** and **Export my data**. Backup's sentence names the newest backup's
date and size once there is one, read from the backups on the computer and not
from the last button press. Its name is optional, which that sentence says too, and
a name the host would refuse is said under the field while the person types: a
name is lowercase letters, digits and dashes and starts with a letter or a
digit, since it becomes part of a file's name. **Data folder**, in Octant's
desktop app on macOS and Linux, is where this computer's Octant keeps its data,
with **Show in Finder** on a Mac and **Move…**, a line while a move waits for
the next launch (**Don't move**, **Relaunch now**), and after a move **Previous
data folder** with **Move to Trash…**, and why that folder stays; its rules are
in [Desktop and host lifecycle](host-lifecycle.md#data-folder-location). Then
come **Tool-call records** (**Keep tool inputs and outputs**), **Xcode builds**
and **Notebook**, the computer that keeps it, then **Thread retention** and,
apart at the end, **Purge thread history**. A link to a folded page opens the
page that holds its settings now, and the command palette finds a page by the
command of a page it took in, typed whole ("Settings: GitHub") or by name; it
does not offer the name of a switched-off plugin's page. Web search's rules are
in [Web search backends](web-search-backends.md#settings).

This computer opens on Computer resources (automatic or manual local-work
limits, Pause new work, and **Keep the computer awake while agents work** —
`Always` by default, `While on power`, or `Never`, whose status counts and never
shows thread titles: it reports held, idle, or unavailable (live on the desktop
app, and as of the last load in a window with no desktop app), and its details
say what it prevents; **Load readings** is one row whose sentence is the
figures, cores, memory and CPU, and whose details hold the last reading and why
new work waits; **Automatic limits** saves at once, as every switch does, and is
held while new work is paused, since switching it would start that work again;
one **Save** under the four numbers covers those four only, keeps what was typed
when it fails or while it is on its way, and is held until one of them differs
from the saved one; a change that failed is said under its own row for as long
as it is true, and settings that could not be read again say so above them, with
**Retry**; how many agents may run at once is on Limits), ahead of the
background service (see below).

General opens on who you are, with no heading: the profile is one row with the
face, the name (**Your profile** until there is one) and **Edit**, then **Hide
account emails and usernames**. Edit unfolds Name, Email, Picture and, until
there is a picture, Avatar color as rows under it, all optional, and becomes
**Done**; a link or a search result for the profile opens them. **Hide account
emails and usernames** is off by default and kept on this device only: when it
is on, every place this window draws an account email, username or signed-in
name shows a placeholder of similar width instead of the value. Click the
placeholder, or press Enter or Space, to reveal it; it hides again when that
control loses focus, including when its popover closes. The real value is not in
the page, its title or its accessible name while it is masked, so copying and a
screen reader cannot read it. Stored accounts, what agents see, and other
computers stay as they are. The profile's own fields stay editable so a name or
address can still be typed. The profile row's face and the account face draw the
person glyph instead of initials while names are hidden; a photo they imported
is left. **Your instructions** (a multi-line field with its count, limit, a
likely-secret warning, and Save, read-only where the window cannot change it)
and Orchestration, the same field for coordinator threads ([Octant
instructions](octant-instructions.md#settings)), open Instructions. **Hide
account emails and usernames** remains independent of the [Broadcast display
policy](secret-guard.md#broadcast-display-masking). Broadcast is off by default.
Its [transcript](secret-guard.md#transcript-rendering),
[terminal](secret-guard.md#terminal-rendering), [diff
preview](secret-guard.md#diff-previews) and [file preview, Usage and
Settings](secret-guard.md#file-previews-and-settings) rendering scopes have no
Settings control, saved preference or effect on the existing reveal action.

Threads has a **Settled threads** group with **Settle threads automatically**
(the master switch, setting id `put-away-when-done`, on by default, still found
by its earlier search words) followed by its rules: **When its pull request
merges** and **When its pull request closes without merging** (on by default),
**Keep threads that have an open pull request** (off by default), then **Settle
after no activity** (a select, setting id `put-away-when-inactive`, **After 7
days** on a new store and **Off** on an existing one (maintainer decision,
2026-12-13), or 1, 3, 7, 14 or 30 days; at start-up the host journals
`threadSettleRules: {}` into a store that holds threads but never saved
settings, so the choice is made once and a later write of any kind keeps it, and
journals the default into a store with no threads and no saved settings, so it
keeps the 7-day default after a restart; its help text says a queued follow-up,
a wake-up, an automation or an unanswered question waiting on the thread keeps
it open and that settled threads are archived by the setting after it), then
**Archive settled threads**. The rule switches are disabled, with their choices
kept, while the master switch is off; each saves the whole `threadSettleRules`
setting, and Navigator manages it beside the master switch. The rules are in
[Workspace](workspace.md#thread-visibility-and-completion); they are changed on
the desktop only. Threads also has a **Composer** group with **Suggest my next
message** (**In reply** by default, **Prefer provider**, or **Off**) and a
switch for general threads; the switches for text conversations and folder
threads stand in the **Text conversations and folder threads** fold with their
other defaults. The switches keep their separate stored choices and start on.
Off disables them without changing those choices. Tools off conversations never
offer suggestions. In reply works with every provider. Prefer provider allows a
supported provider to make an extra request on the same account. The row's one
sentence tells the person about possible plan or API usage before they choose,
even while Off. The selector announces it and the row's details explain the
extra request. The general threads row says which threads it is for, every one
but text conversations and folder threads. See [prediction
sources](native-harness.md#next-message-predictions) for eligibility and
fallback. The [composer](thread-view.md) accepts a suggestion with Tab or Right
Arrow and hides all choices with Escape. Alt or Option with Up or Down cycles
through the available choices. The group also has **While a turn runs** (Steer
or Queue, Steer by default, kept on this device only), which says what a text, folder or checkout message sent during a turn does (text threads since maintainer decision,
2026-12-13) ([Thread view](thread-view.md#message-queue-and-stop)).

**Notifications** opens with **Desktop notifications** (Banner, Sound, Banner
and sound, or Off for every banner; Banner by default in the desktop app and Off
in a browser; kept on this device only) and its **Show notices in the app**
switch, off by default ([Workspace: Desktop
notifications](workspace.md#desktop-notifications)), then what Octant sends
while a person is away: **Phone notifications**, where **Send through** chooses
between a [phone notification service](octant-connect.md#phone-notifications)
and **Your own keys** and says under the choice who can read what. It offers
**Octant's service** once there is one, and **Octant Connect server…**, which
asks for the address, filled in with the Connect this computer is signed in to.
The address is kept only when a service answers there. With **Your own keys**
the Apple push key and Google service account are set here, with **Development
build**, and they are hidden while a service sends, since nothing uses them
then. Where [Octant comes with a
service](octant-connect.md#the-address-octant-comes-with), the switch says that
notifications go through it and that it cannot read their text, and **Send
through** and its rows are in a closed **Advanced** fold, since another server
or your own keys reach only an app the person built and signed themselves. The
fold names the way in use when it is another one. Each key row says whether it
is stored, with **Add key…** or **Add account…**. A last line shows the host's
audience, whether a pilot is required, pilot size when applicable and aggregate
registration and failure counts, in plain words: a pilot is a trial group
("Trial group of 4 phones."), and that only a trial group may get them is said
where the audience does not already say it. Unavailable counts stay distinct
from zero. Who receives them is said only while this computer can send, and with
one of the person's own keys stored only that key's phones; with the switch off
or no key stored the line says that this computer sends nothing, and the counts
stay. This snapshot proves neither permission nor delivery. A browser window
cannot set phone notifications up, so there the group says to open this page in
the Octant app on the computer that runs the threads. The page does not point at
**Push sender**: that switch is drawn on Computers & devices only for a computer
still in a group from before. **Automation notifications** has a switch and says
what delivery looks like now: Not set up, On or Off. With push set up and no
phone registered, one line says to pair a phone and turn notifications on in the
Octant app, instead of **Off** and **0**. While push is not set up on the
computer, a notice says so.

Permissions opens on **What you have allowed**, since what a person once said
yes to is what they come back to take away: remembered websites and remembered
tool approvals, each open while it holds something, then a row each for what
Computer use and Browser remember, with how many and a button that opens that
page. Then come the files no agent may touch, the provider tools the person
blocked, the network places agents may reach (**Network limits**, which holds
the safe networks), what they may do on the person's servers, and last
**Protections**, what Strict holds a thread to. The counts and waits that bound
unattended work are on Limits (see below).

Data & storage holds what the host keeps (caches, backup, recovery, export,
retention, purge, the to-do list's place). A backup is put back only while
Octant is stopped. In the desktop app that runs this computer's Octant, the
**Restore** row has **Restart and restore…**, which asks first (the backup's
date, that everything recorded since is lost, and how many agents would be
stopped) and then does the whole of it ([Host
lifecycle](host-lifecycle.md#putting-a-backup-back-from-settings)). With no
backup, in a browser or on another device, and while the background service runs
Octant, the row has no button and says why. What **Create backup** and **Export
my data** did is said in their own rows. The purge row names what the scope
chosen above it covers ("Expired threads on this computer", the Project's or the
thread's own name) and says in one sentence what goes: a computer or a Project
loses only threads past their window, a Project also its memory and artifacts,
and a chosen thread goes whatever its window is. **Purge…** is `destructive` and
asks in the shared confirm dialog, whose question names the same thing ("Purge
Dive plan?") and says that it cannot be undone and that backups made before it
still hold the history. With no Project or thread chosen it is held, and the row
says to choose one. What it deletes and keeps, in words ("thread history", "the
usage totals") and never the store's own ids, waits in **What a purge removes**
under it. A retention window applies when it is chosen, as every other choice on
the page does. The select shows the window saved for the chosen scope, so the
choice in view is the one in force; a Project or thread with no window of its
own reads "Not set". The data folder row names the folder itself beside
**Move…**, with the whole path in its tooltip. On a Mac it has **Show in
Finder**; the request names no folder (the desktop shows the one it runs on),
and a browser, a paired client or Linux, where the app names no file manager,
draws no button.

**Browser** holds what the agent's Browser keeps and may fetch or send
(extensions, profiles and accounts, automation permissions, the uploads and
downloads switch and limits, captures kept per thread (a lower number asks
first, and a typed number is read when the field is left), keeping the Browser
**Without windows**, a name apart from the look's own Background, and recorded
flows). Permissions answers what agents may do and Browser what it keeps. Each
list says what it holds, and an empty one offers the way to add. **Automation
permissions** holds session permissions and recurring downloads and uploads
together, and one **New permission…** offers each kind. When nothing can take a
permission yet (no Browser profile, or no automation in the Project), the button
stays off and the empty line beside it says why. Each is called a permission,
not a "manifest".

**Diagnostics** opens on **Health**, which answers the question people come
with: a state word and one sentence, from what the host read and nothing else.
**No problems found** needs the database's integrity check to pass and its
layout to be current; **Needs repair** says to save diagnostics before a
restart; low memory and a run that ended without a clean stop are said as
warnings. A count of connected windows, open sessions or recorded events is no
sign of health and is not read as one. **Refresh status** reads it again. Then
**Reports**, whose note says which to start with for an ordinary problem:
Troubleshoot Octant, Save diagnostics and the failure report, which **Export a
failure report…** opens and which asks what failed, for the ID shown with the
error and for a description. Last is **For support**: one **Copy**, which takes
the versions, ids, readings and capabilities as plain lines and never a path or
a Project's name, and **Details for support**, which holds **Versions and ids**
(Octant version, wire version, computer id, instance), **Capabilities**,
**Readings** (counts and states in words, each named for what it counts, so
windows are those of the last 24 hours and not the ones open now, then **Journal
growth**) and the **Data map** with every path. While the status cannot be read
the fold still holds Journal growth and the data map, and a link to any of its
rows opens it.

**This computer** keeps what the computer is and does: its resources, the
service, its memory, its automation notices and maintenance. **Background
service** holds **Automatic startup**, a switch ("Starts Octant when you sign in
to this computer. On since Aug 11.", held, with the host's reason, where the
host cannot change it), then what runs now (Runs as, Octant version, Uptime),
then **Restart or stop**. A button's words are its action alone where the row
names what it acts on, and its spoken name is the whole phrase ("Save limits").
**Stop…** is `destructive` and asks first, "Stop the background service?":
running work is interrupted until Octant starts again, this window loses its
connection, and threads and settings are kept. It names no number of threads,
since the status counts open provider sessions as they were when the page was
read. **Restart** asks nothing.

Each computer's state on Computers & devices is a word before what its row
offers (Connected, Can't be reached, Not allowed), never its host id or a reason
code, and the line that says how an action went names the computer through the
same label as its row ("Revoked this device's access to Office."), masked where
the row is. On a connected computer **Revoke…** is `destructive` and asks first,
since this device must then pair again; **Remove…** is `destructive` and asks
first while this device's key may still work, because it deletes that key. With
a key that has expired, was revoked or lost, or whose computer changed identity,
it only clears the entry, so it reads **Remove** and asks nothing. Maintenance's
rows are **Pane layout** and **Window size and position**. Resetting the pane
layout replaces the current workspace's panes with one start pane and preserves
threads, other layouts, sidebar and dock preferences. The panes are behind
Settings, so the row answers "Layout reset." once the reset is saved, and says
nothing if it failed. With that answer comes **Undo**, before **Reset**, for as
long as the page stays open: it opens the same surfaces again in the same
splits, sizes and order, each as an ordinary open the host checks, and answers
"Your panes are back.", or "Not every pane could be put back." when one of them
is gone or something else has been opened there since.

The data map names things for what they hold: **History** is the record of
everything that happened on this computer, and **Current state**, rebuilt from
it, is listed only when it is a separate file. Credentials read as the keychain
or credential store and how many items it holds, with the service names behind
**Names**. A path is shown from the data folder down, with the whole path in its
tooltip, and is never cut without a way to the whole. What leaves this computer
has a sentence for each kind. The map has two parts, **Octant's own files** and
**Projects**, each saying how much it holds. Journal growth shows the totals and
opens to its table, with each kind named in words, never by its stored
name.

On Permissions what is rarely opened is folded: Remembered websites and
Remembered tool approvals, Built-in protections, Safe networks while limits are
off and Recently refused, What each profile allows and a Project's own servers,
and Configure protections with its Advanced protections and limitations. Each is
closed until opened unless what it holds is in force or waits for a decision.
Settings lists each provider kind on the page of what it serves: Providers &
Models holds the agent runtimes Octant drives (ACP agents, CLIs, the Agent SDK,
RPC runtimes) and Octant Harness as one row, and Octant Harness's own page holds
the endpoints its models come from.

When this window holds a paired computer, **Threads**, **Providers & Models**,
**Octant Harness**, **Navigator & background tasks**, **Orchestration** and **Compaction** share a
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
installation and account setup, key entry and provider channels
against the selected computer. It can adopt a binary from that computer's latest
scan. The native file picker, secret store setup and desktop-managed OpenCode
updater stay local. **Octant Harness** is the whole page on that computer: its
switch, endpoints, keys, models, prices, Advisor, instructions, tools and limits
are kept and checked there. Where that computer's settings cannot be read, the
page says so and its endpoints can still be managed. A change to its switch or a
limit shows at once, and several are saved one after the other. One that is
refused goes back to what that computer holds, and its row says why with
**Reload settings**; reading the settings again keeps the page and what is typed
on it. **Orchestration** edits that computer's model
roles, its **Agents in threads you start** choice and its **Choose agent models per thread**
switch (one record with the roles), its review flows (through the flows' own
route, under the rule its model roles follow), whether its threads start agents,
with the agents' limits, and its stalled turns. Coordinators, Waiting for agents,
Coordinator playbooks and Automations are this computer's own and are hidden
while another computer is selected. **Navigator & background tasks** edits that
computer's Navigator avatar, models and automatic model calls. **Compaction** uses its
defaults and provider accounts. A link to any other row opens this computer's
page, and so does a link from a page without a **Computer** row, such as Voice or
Experimental, whose own rows are this computer's. No credential, model or local
desktop bridge follows a change of computer.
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

**Providers & Models** shows the person's providers, what the scan found and one closed **Advanced**
fold. **Check again** scans this computer and checks each provider that is on. **Found on this
computer** follows the list only while the scan found a runtime that is not in
it, or while a scan the person asked for has an answer to give; it is silent
otherwise. A finding says its state (Ready, Needs sign-in, Not compatible,
Doesn't start) and offers **Turn on**. **Advanced** holds Defaults (How long approvals
last, whose choices **Up to the whole session** and **One action at a time** say
what each does; neither choice keeps an answer for the Project), **ACP agents**, Claude Code,
Provider channels and Let through under Strict, Octant's own OpenCode copy, and the Provider catalog. On a
paired computer it holds the same rows but for the OpenCode copy. It opens by
itself for a link to one of its rows, and its rows keep their ids.

**Octant Harness** is one row among the providers, after the accounts the person
sorts, and wears the mark **Experimental**. It is there while Octant Harness is
on or the computer keeps an endpoint, and it counts as one provider however many
endpoints it has. The row says its state in a word (Ready as soon as one
endpoint answers, else Needs an endpoint, Needs you, Checking, Not checked, Its
endpoints are off, or Off), then how many endpoints it has and how many of them
wait for the person, and how many models it offers. Its switch is the one in
Experimental, its arrow opens its own page, and with no endpoint it offers **Add
endpoint**. On a computer older than the switch the row has none. While a paired
computer's settings are being read, or cannot be read, the row says what that
computer's endpoints say of the harness.

With no provider added, the page is **Connect your first provider** with **Add
provider**, the page's one thing to do. A window that may not change providers
says where to do it in one line.

A length of time is written the way the number fields' units are, in the menus
too, so one page never writes it two ways. Stalled turns says what a stalled
turn is, shows its **Stalled-turn limit** and keeps its three other limits under
**More limits**. **Add provider** opens one wizard for every kind (maintainer
decision, 2026-12-17). Its first step asks what runs the agent, and Octant
Harness is one of the answers. Choosing it asks where its models come from: every API provider
(the sign-ins and the named services) and **Custom endpoint** (Azure AI Foundry,
Amazon Bedrock, OpenAI-compatible, Anthropic-compatible, Local (Ollama)). While
Octant Harness is off that question says that adding one turns it on, and the
switch goes on once the endpoint exists, so a person who gives up halfway has changed nothing.

Octant Harness's page holds the endpoints, which Octant calls over an API itself,
and the **Advisor**, because both belong to the threads that run on it. **Add
endpoint** there opens the same wizard on its second question and leaves the
switch as it is. A sign-in endpoint (ChatGPT plan, OpenRouter) shows its terms under its
choice once chosen and signs in from the wizard's main button. For
OpenCode, choose **OpenCode login** to use a local copy and `opencode auth
login`, or **External server** to enter a server origin and password. Only local
copies use Octant's installer and updater. For an external account, manage model
sign-ins and updates on that server and replace the password through `octant
provider key set`. [OpenCode](provider-runtimes.md#opencode) explains which
Projects can connect.

**Orchestration** holds what a coordinator, a worker and an agent run on,
whichever provider runs them: **Coordinators** (Starting workers, Automatic
worker review, Show workers, Open workers per coordinator, Coordinators per
Project), then model roles with **Agents in threads you start**, the choice of
whether an agent of a thread the person starts uses the thread's model (the
default) or the roles, and under it **Choose agent models per thread**, a
switch, off by default, that adds an Agents row to the model picker of a thread
the person starts, where they choose the model its agents run on (maintainer
decision, 2026-12-23; [Model endpoints: Model
roles](model-endpoints.md#model-roles), [Thread view: Agents
row](thread-view.md#agents-row)), **Review flows** (which checks a change gets
and which role does each, the checks outside the flows, **Use flows in** and a
**Limits** fold of six bounds; a stage names a role and edits that role's models
in place, [Review flows: Settings](review-flows.md#review-flows-1)), **Agents**,
**Waiting for agents**, **Coordinator playbooks** (Steps per playbook, 16;
Playbooks per Project, 32; Step result size, 32 KB; each with no ceiling,
[Coordinator threads: Playbooks](coordinator-threads.md#playbooks)), **Stalled
turns** and **Automations**. **Navigator & background tasks** holds Navigator's
models and Automatic model calls. Each moved setting's link opens its new row.

Voice & images holds transcription (one Transcribe with menu: Off, Apple Speech
on this Mac where the host can run it, each endpoint's transcription model,
Other model…, whose sentence says what the choice does now and whose details say
how to name a model; Apple Speech says whether its model is on this Mac, with a
Download model button that fetches it on request), the dictation Language and
Your dictionary, speech (**Read aloud with** says which voice reads, this
computer's or an endpoint's, or this computer's while that endpoint cannot be
used, with **Choose a voice…** or **Change…**; plus **This computer's voice**
when system speech is active, distinguishing verified on-device voices from
system network voices with a manual **Sample** button, **Reading speed** from
0.75× to 2×, **Read aloud style** for Full reply or Short version, and a
three-path **Guided setup** panel ordering local on-device speech, verified
connected accounts, and provider setup with explicit destination/billing
disclosure and consent before activating metered routes, while keeping the
active coding agent unchanged), the Microphone dictation records
from on this computer, a Test microphone row that plays a short clip back on
this computer, the image providers, custom image sources (each says what it
runs), with **Add image source**, **Add image provider** and **Add video
provider**. A setting that needs an endpoint nobody has added says once what it
needs, with **Open Octant Harness**. An endpoint serves these settings with
Octant Harness off too. Once two image providers are ready,
**Image provider used without asking** (First ready provider, then each ready
provider by name) is the one a general or folder thread at Full access, or outside
Strict, uses instead of asking when its Project keeps no choice (maintainer
decision, 2026-12-07). The Provider catalog lists every bundled driver of both
kinds and sends each one to the page that configures it. A sign-in endpoint's
row says who is signed in, its detail page offers sign out and sign in again,
and its configuration fixes the base URL and asks for no key. The instances,
commands, and credentials are the same on every page. A setting lives on the
page of the thing it changes, and a moved setting keeps answering links to its
old page. Appearance holds the look (theme, background, glass, colors and
accessibility), Text typography and reading, and Sidebar five groups: **Layout**
(width, the icon rail and plan usage at its foot), **Thread list** (Headings in
the thread list, off by default; **Thread groups** ([Thread
groups](workspace.md#thread-groups), off until the person turns it on or chooses
Groups in the sidebar; on, it shows **Let agents suggest groups**, on by
default, and **Sort new threads into groups**, off by default; off, it keeps the
groups and rules; the person's paired phone has the same switch for each
computer under Settings › Threads, and the two under it stay on the computer;
links and search words from Experimental still lead here); and the Project view
switcher), **Destinations** (listed in the three places they can have,
**Shown**, **Under More** (**In the account menu** while the More row is off)
and **Hidden**; each can be dragged, within its place or to another, moved with
up and down arrows from the keyboard, or put in another place from its menu, and
a move is announced with where the row landed ("Board moved to Hidden, position
1 of 2"); Inbox cannot be hidden, so its row says "Always shown", a row the
sidebar cannot draw yet says what it waits for ("Appears once GitHub is
connected"), and only the workspace destinations (Notebook, Board, Agents,
Automations, Artifacts) can wait under More; and the More row), **Background**,
and **Thread rows**: the row editor, one list at a time (Activity, Projects, the
sidebar's own names for the two views whose rows differ), with the live preview.

A page says once what its settings apply to, and only where that differs from
row to row: one line names what most of them apply to and then the exceptions
("Applies to this app, except Default folder, which applies to this computer.").
A row most windows do not draw is left out of it, and so is a row the page does
not have now: one this window cannot draw, such as phone notifications where the
computer sends none, one that is still being read or could not be read, one that
comes with a switch that is off, such as the two under Thread groups, or one on
another part, as Usage's preferences are while Requests is in front. A page of
one place says nothing in view and keeps the scope for a screen reader.

Importing a theme file whose photo is not on this
computer leaves the photo out and says so in one line under the import buttons.
A drawn background showing another scene drops the dead photo quietly, since it
draws no photo. Rows in Settings are `SettingRow`; rows everywhere else are `surface-row`. A row has a
sentence only when its label and control do not already say it, and never one
that restates them. **Details** (`more`) is for a whole further fact with a
consequence, never for one clause that belongs in the sentence or nowhere; when
a row has no sentence, the details mark sits beside its label. It is
named "More about" the row for assistive technology. A default is named beside a
value control (`defaultValue`, `atDefault`) rather than in the sentence ([Design
system: Settings page](../../DESIGN.md)). A safety condition, an assurance or a
cost is never dropped to make a sentence short: its first sentence stays on the
row and the rest moves to the details. Each sentence is whole and says what the
setting does for the person ("Lets an agent save files from web pages."), never
the mechanism behind it: an endpoint, a runtime, a wake, a prompt cache. A
condition is written out with the name of the choice it hangs on ("With Strict
on, Octant asks you before each download."). It holds whatever the setting is,
its default first: a switch's says what on does, and a value that can be Off,
Never or the provider's own is never "this long". A setting renamed for this is
still found in Settings search by its old name.

**Settings › Limits** opens by saying whether anything was changed: "All limits
are at their defaults", or "3 changed" with **Show changed**, which narrows the
page to those, and **Reset**, which asks first and names each limit with what it
is and what it goes back to. A reset touches those limits alone and leaves what
was set on a thread, a Project or a coordinator. It vouches for nothing it could
not read. **Agents and spending** comes next, the two limits people come for:
**Agents at once** (4, 1 to 16), the most agents Octant runs on this computer,
and **Spend ceiling**, which says that a ceiling belongs to a thread or a
Project and opens the switch on Usage that shows it there, since there is no
ceiling for the whole computer to set here.

Every other limit is one line (`SettingsCompactRow`): its name, which opens what
it counts and what holds beside it, and its value. Its section says what its
limits are about. A limit whose value differs names its default beside the
field; a limit where 0 lifts it says "0 is no limit" while it is 0, and a
Strict-only limit says **Under Strict** on the closed line, with what holds
outside Strict in the details. The field's spoken name has the unit.

**Octant's own limits** are host settings, most of them here and the rest beside
what they bound, in sections of number steppers (1 to the stated top, unless a
limit can be lifted with 0) and switches ([Octant's own limits become
settings](approvals.md#approval-policies)): **Tool steps** (Tool steps kept per
turn, 64; the same at Full access, 0, no limit; Extra turns an agent may start
by itself), **Wake-ups and messages** (Wake-ups an agent may set in one thread,
8, up to 64; Times messages may start a thread in an hour, 30; Replies back and
forth before threads pause, 10; Questions to other threads per turn, 3, up to
20, under Strict only; Reads of other threads per turn, 8, up to 64, under
Strict only; Waits for other threads per turn, 4, up to 32, under Strict only;
and the switch **Run missed wake-ups on return**, on), **Octant Shield**
(Denials in a row before you decide, 3, up to 50; Denials per thread before you
decide, 20, up to 500), **Pull requests** (Turns per pull-request watch, 10, up
to 100; How long a pull-request watch lasts, 3 days, up to 30; Auto-fix tries
per failure, 3, up to 20), **Waiting** (How late a follow-up may run, 24 hours,
up to 720; How long a provider command waits for you, 10 minutes, up to 1,440,
which says a secret held for the command is deleted when the time runs out;
Longest Browser wait, 10 minutes, up to 60, under Strict only, which says there
is no wait limit with Strict off and that Claude Code still ends one tool step
at eleven minutes) and, while Workflows is on, **Workflows**. A limit is named
for what a person sees happen, never for the mechanism that counts it, since the
closed row shows its name alone; search still finds its earlier names. The two
Pick element limits still carry the mechanism's names. Orchestration holds
Coordinators per Project, 4, up to 32, and **Waiting for agents** (Longest wait
for an agent and Longest wait for another thread, 120 seconds each, up to
3,600). Browser holds **Pick element** (Properties to look through, 32, up to
1,024; Levels to look through, 8, up to 64; past either, a pick adds the element
without its component), **Browser recording** (Browser recording, frames a
second, 30 or 60, 30 by default; Browser recording, size limit, 50, 100 or 200
MB, 50 by default; each a choice of these values, since the recording takes no
other; [Browser captures: Recordings](browser-captures.md#recordings)).

**Automations** on Orchestration has the switch **Start agent-created
automations active at Full access**, on. On, an automation an agent suggests
while its thread runs at Full access starts enabled, with no card. Off, it is
created paused and waits for the person to turn it on. One on a schedule or a
webhook that the person asked for starts enabled; under Strict or once its
thread has read outside content, it starts paused unless its thread runs at Full
access with this switch on. Outside Strict, one requested in a text conversation
that has read outside content waits for a card. Below Full access a suggested
one on a schedule or a webhook starts paused, or waits for a card under Strict.
One that follows new issues, pull requests or merge requests starts enabled
there and follows this switch at Full access, whoever asked for it. A follow-up
and a wait for another thread start enabled at every level, but wait for a card
in a text conversation. Under Strict all three wait for a card ([Proposed from a
thread](routines.md#routines-and-the-automation-center)). The row says what on
does and keeps the rest in its details. The switch **Confirm automations an
agent repeats in its own thread** is off: on, the person is asked first; off,
the automation starts at once with that turn's access (at Full access the switch
above decides whether it starts), except under Strict, which asks either way.
Plan never creates one, and under Strict it always waits for the card. Each
change is the ordinary journaled settings replacement a local window or a device
the host's own person paired makes; the server reads each value where it
applies.

Selecting a page replaces its controls as well as its heading. Plugin pages
resolve the currently selected entry point; a missing entry point shows an
error instead of retaining another integration's account controls.

## Computers & devices

One page says which computers and devices this one knows, how others reach it,
and what goes on between them.

The page is read in three parts of its own, each a question. **Devices** is the
list and what adds to it; **Connections** is how others reach this computer;
**Sync & activity** is what goes on between them. Every part keeps what was typed
or read on it, a link to a setting opens the part that holds it, and what waits
for an answer (a paused remote access, a device to accept) stands first whichever
is open.

**Your computers and devices** is one list with a row for each: devices paired
with this computer, computers this app is paired with, those on the person's
Octant Connect account, and servers. Each row says what it is:

- **Paired** may connect. A paired device has its access level, **Rename** and
  **Revoke…** on its row, and a paired computer its own controls. **Revoke every
  device** is offered while a device is paired.
- **Listed on Octant Connect** is signed in to the same account there, and
  nothing more. It has Connect's controls on its row (**Sign out…**, the switch
  **Show in this app**, and **Let back in**) and never Revoke or a level, since
  being listed lets nothing in. The switch is the person's choice; a computer
  that is wanted here and could not be added says what it waits for ("Added when
  it is next online", or "Not added yet" and why).
- **Server** is a machine agents reach over SSH. The row says what it is; what
  agents may do there is on [Permissions](#permissions).

A computer that is both paired and listed is one row that says Paired and
Connect's state. It is matched by the computer's own id, never by its name, so
two computers sharing a name stay two rows. With nothing to show the list says
that nothing is paired with this computer yet; while a listener that was set up
is off nothing can read its devices, and the line says that instead of calling
the list empty.

Devices also holds the set-up guide, **Pair a device**, **Other computers**,
**Your servers** and **Projects on your servers**. Connections holds **Remote
access**, **Octant Connect**, **Public entrance**, **Public links** and the map
of **Connections**. Sync & activity holds **Sync**, where new work runs,
**Access activity**, **Phones receiving notifications** and **Agent access**.
When Sync goes [through Octant
Connect](connect-artifact-library.md#where-it-appears), that has a part of its
own. A device that paired unseen stands first in the list.

The guide, **What do you want to do remotely?**, is there until a device or a
computer is paired or listed, and whenever a link names it. **Public entrance**
says there whether it is open and leads to its switch on Experimental.

A paired browser sees the computers it is connected to and the servers, with a
line on each part that only a window on the computer itself can set up. A
window Octant manages says once that the Octant app sets these up.

**Connections**, the section of that name in the Connections part, lists each computer's direct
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

**Load balancing** is off by default in each desktop client. For ordinary new
checkout drafts the person may link specific local and remote Projects and choose
Preferred, Normal, Less often or Manual only per computer. Only currently ready,
authorized, matching Projects qualify. Use fresh free CPU and memory
measurements and locally observed availability. A manual choice wins. Explain
the chosen computer or ask for a destination if none qualify. Keep the draft
bound to that computer and Project. A lost session or missing Project cannot
redirect a send. Existing threads never move automatically. While visible,
refresh remote Project lists only for computers with linked Projects. Opening
the link picker or Notebook also requests unlinked computers so a person can
choose a new Project. Sample ready, stale and unavailable connections on a
30-second interval. Skip intermediate connection and permission states. Recent
observations count more. Show unknown history without penalizing it. Restored
links wait for the first interval before requesting load. A person editing a
link can refresh load immediately without affecting the estimate. The desktop
app also offers **Prepare to shut down**, with or without load balancing.

The page says plainly what is not set up: while remote access is off and has no
address, one line says so and that turning it on gives paired devices an address
to connect to. While it is on, **Turn off…** is `destructive` and asks first,
"Turn off remote access?": the paired devices, counted once the list has been
read, stay paired but cannot reach this computer until it is turned on again,
and work on this computer goes on. Settings never says "listener": it is the
name of the part that answers, not of what a person turns on, and only the
command line keeps it, for `octant listener`.

**What do you want to do remotely?** offers three journeys and says for each
what stays where. Control an Octant computer is chosen until the person picks
another; choosing starts nothing. Each journey has **How it works** (its steps
and notes); for a server journey, the server (and folder and runtime) to check;
**Read-only checks**, which say their state (Not checked, Checking…,
Reconnecting…) and then their answer, with **Check again**; **Next step**, whose
Continue goes on; and the two server setup guides, **Connect with Tailscale**
and **Set up Cloudflare private routing**. **Pair with another computer** is the
shared add form, a code field with **Pair**, and a code the desktop app refuses
is said under the field until it is edited; making a code from a terminal
(`octant pair`) is in the row's details. **Find computers on Tailscale** lists
what it found, each with its name, its address and **Pair…**, which names that
computer over the code field and moves there. The field does not move while
someone pastes into it, and a look that found nothing says why. After **Pair**,
the computer's name, its key fingerprint and the actions show. The comparison
code appears there while approval is pending.

The page has at most one filled button: **Approve** where a request waits, or
**Turn on…** while remote access is off. Remote access has a Hostname, a Port, a
Certificate (**Made by Octant** or **My own certificate**, with two PEM fields
for the latter) and Turn on remote access. An address Octant will not listen on
(loopback, public, or not an address) is said under Hostname, with the field
`aria-invalid`, once the person leaves the field, and goes as soon as the
address is private. A link to Remote access lands on Hostname. **Pair a device**
holds **Pairing network** (while remote access is on), **Pairing link** (or
**Pairing code** for one serving its own certificate) with Create, and **Keep
devices paired for**. With no other computer, **Connections** says so in one
line; the search, Map and List, zoom and Link selected come with a second
computer. The connected-computers strip names a known reason in words after the
state ("Not allowed · credential expired") and leaves out a code it cannot name.
**New agent grant** asks for the Name and Days until it ends, the Projects, the
Modes, the two levels, and what else it may do. Why **Make grant** waits is said
beside it ("Add a name for this grant.", "Choose a Project for general or folder threads.",
"Fix the number of days."), and a number of days it cannot take is said under
its field. **Connect to** a computer from a watching thread says a refused
pairing code under its field, and why **Connect** waits, the same way. A
Settings form dialog whose body scrolls shows that more waits beneath its
answers, and an example in a name field reads as an example.

A paired computer has no route to choose. The app takes a direct address while one
answers, and otherwise [Octant Connect](octant-connect.md#reaching-a-computer-when-away)
or the computer's public entrance. While a connection is carried the row adds
**Through Octant Connect** or **Through its public entrance**.

**Public entrance** is on Settings › Experimental. Closed, it is the **Open the
public entrance** switch alone, with a line saying what the door is for ("Lets
visitor links, webhooks and your own devices reach this computer from the
internet."), since a switch that opens this computer to the internet says so
before it is on. Once it is open it offers **Tailscale Funnel**, then **Visitor
links**, **Webhook endpoints** and **Device relay** ([Linked computers: public
entrance](hub-and-spokes.md#public-entrance)). Visitor links and Device relay
each need a separate switch, and the relay lists only this computer's paired
devices. A window that cannot administer the entrance keeps the switch's row
with the reason. Settings search finds every one of these controls, and a link
to one that is not drawn lands on the switch. Links from the former Public
entrance page and its later location with remote access open Experimental. The
section loads as its own chunk.

While remote access is paused with **Pause remote access**, the page leads with
**Remote access is paused** and **Resume**. A paired device's row has its name,
Paired, its host address and last seen time, and its full access level always
stays visible. Rename and the destructive Revoke are separate from the level.
Each pairing request shows the device and host with the comparison code in two
groups of three digits. **Device key fingerprint** reveals the full fingerprint,
there and on a new device's alert, which says what to do before it offers the
key. This computer's own facts are its state, its address and who can reach it;
every other address, the certificate and its fingerprint wait behind **Other
addresses and certificate**. A control's accessible name has the device's name.

A paired browser's Computer settings uses the same rows, flat on the page with no
box around them, followed by New device
and Every device. Signing out the others, pausing and revoking every device each
say what they do to this browser. **Sign out all other devices** and its
confirmation say which browser stays paired. When the current session matches an
active device in the inventory, mark it and count the other active devices. The
host decides [which devices to revoke](remote-client-authority.md).

**Agent access** on Settings › Computers & devices has, on each grant, **Sign in
an app** (also offered as the last step after making a grant) for a window or a
device the host's own person paired. It shows a one-time sign-in code such as
`K7QM-4TZP-2WXR` with a Copy button, says it works once, only for that grant,
and for how long it has left (five minutes), and shows the address to give the
app: this computer's loopback address, and when Tailscale HTTPS is on also
`https://<name>.ts.net:<port>/api/agent-access/mcp`. Under each grant,
**signed-in apps** list what each calls itself ("Calls itself Claude Code"),
when it signed in, its last use and where from, and when it expires, with **Sign
out** where the person may end it. A grant with none shows nothing extra. With
no grant, a line says that no agent or app has been given access yet. **Connect
an app** has **Set up an app…**, which opens a dialog: the person picks Claude
Code, Codex, OpenCode, Hermes Agent, OpenClaw, Other MCP client (the address and
"sign in with OAuth") or Bridge (no OAuth), and sees that client's own command
or config for a remote Streamable HTTP server with OAuth sign-in, each block
with its own Copy. When two addresses are known, an Address choice picks one;
hosted cloud apps are not listed. The rules are in [Agent
access](agent-access.md#oauth-sign-in).

**Phones receiving notifications** sits on Settings › Computers & devices, only
in a local window. Each phone that receives this computer's notifications is a
row with its last result, one plain sentence of what to change when it failed
(for example "turn Development build off" for a TestFlight build Apple refused
as the wrong environment), **Send test**, and **Stop**. Their accessible names
name the phone ("Stop notifications for Ada's phone"). A test's answer is said
in the row's own line. A test that finds the phone's registration gone clears
it, so that row leaves the list and its answer is said under the list with the
phone's name. The Apple key form in Settings › Notifications starts with the
Bundle ID `app.octant.mobile`, and an ID ending in `.notification-service`,
`.status-widget` or `.share` shows a hint, not a refusal.

**Access activity** lists, newest first, a device added at its level, changed
from one level to another, or removed (removed, signed out with every other
device, removed itself, pairing expired), naming who did it (you on this
computer, a device by its label, an agent by its name, or this computer) and how
long ago. With nothing recorded it says so in one line. It refreshes as each
change is journaled. Above the list, each change notice, a paired device or an
agent raising a thread's level or adding or replacing a provider key, is a row
naming who changed what, with **Undo**, **Revoke…** with the device's name (or
**End…** the agent's access, both asking first) and **Dismiss**; a replaced
key's row has no Undo and says the earlier key is not kept, and a refused action
shows the host's reason. On a window, a key's Undo runs through the notice route
this computer's desktop sends with its secret, and the revoke through this
computer's own device and grant controls. In the opt-in [Settings display
scope](secret-guard.md#file-previews-and-settings), access history, notice rows
and confirmations use numbered aliases, and a refusal shows a generic message.
The independently loaded window toast identifies a device or agent by role to
avoid conflicting numbers. A window's notice stack shows the newest notice with
**Review**, which opens this section, and a browser paired at Full shows the
notices beside its new-device alerts. The phone shows the same list and notices
in each paired computer's Settings panel, to a session the host says acts as its
own person alone. The rule is in [Architecture: Security and
authority](../architecture.md#security-and-authority).

## Octant Connect

**Octant Connect** is a section of [Computers & devices](#computers--devices).
The rules are in [Octant Connect](octant-connect.md) and [Connect terms and
personal data](connect-terms-and-data.md); the section works only in a window on
the computer itself, and a paired browser shows one line saying so.

- **Signed out,** the section starts with **Connect service** and the **Octant
  Cloud** and **Use your own Connect** choices where [Octant comes with an
  address](octant-connect.md#the-address-octant-comes-with). The latter goes to
  **Address** with **Continue**, as does a build with no built-in service. The
  ways the chosen service offers follow: **Email address** with its send button,
  **Passkey** when one can work there, and the provider's button. **Use another
  server** changes the address; **Use Octant Cloud** returns to the built-in
  choice. Neither service is contacted by choosing it. After a mail, a row asks
  for its eight-digit code. After a passkey or a provider it says **Finish in
  your browser**, with **Open it again** and **Cancel**, and goes on by itself.
  A refusal is said under its field. **Set up your own Octant Connect** is a
  fold with the steps and the Compose commands. A sign-in that ended says so and
  keeps the address.
- **What signing in accepts** is one sentence above the email address wherever
  the service has terms, with a link to them and to its privacy notice. There is
  no box to tick.
- **Signed in,** it leads with the email address, the service and whether the
  computer is in contact, with **Sign out…**, then **Name of this computer**,
  which is its name on Connect only. **Terms** is there where there are any,
  with links to them and to the privacy notice, and says when the person
  accepted them. New ones say from which day they hold and have **Accept**.
  While the account is about to be deleted, **Your account will be deleted**
  stands above it all with the day and **Keep my account**. In any other page of
  a window both are notices, and new terms have **Read** there too.
- **Accept** leads the page, and only while there is something to answer. The
  same questions stand as a notice in any other page of a desktop window, and
  not as both at once.
  - **Accept a new iPhone or iPad?** says when it asked, with **Not mine**
    and **Enter its code…**. It names what the device is, never what it calls
    itself, and no code is on this screen. The dialog behind the second has a
    field for the eight digits on the other device's screen and says that only
    the Octant app there shows them. It sends them by itself half a second after
    the eighth, and stays open when a code is wrong.
  - **Waiting to be accepted** has this computer's own code, to be typed on a
    computer already in, and **Start over…**. **Put my list back** stands beside
    it while the computer still holds a list of its own. With nobody's computer
    on the list the row is **No computer is on your list**, with **Start a new
    list…**, for which a mailed code is enough, and says when this computer
    still has a list of its own. **The code kept changing** has **Try again**.
    **Did you just accept this computer?** has **Yes** and **No, sign out**.
  - **Your list of computers was started over** asks whether it was the person,
    with **Yes, it was me** and **No**. It is **An earlier list of your
    computers was put back**, with no time, when the other one is no newer.
    After a yes in a notice, the next notice says where this computer's code is
    and opens this page. After a no the row stays, with **Put my list back** and
    **Use the other list**, or with the second alone when its own list has
    ended.
  - Starting over while another computer is signed in, and always putting a list
    back, opens a dialog that asks the person to show who they are, with a
    passkey or a code from the server, and then goes on by itself. For putting a
    list back it says which ways to sign in are removed. When the person signed
    in and the list was still not changed, the row says so and why.
- **Until this computer is in,** the rows below are not there, since the service
  shows such a sign-in [none of
  it](octant-connect.md#what-a-sign-in-that-waits-may-do). **Delete account**
  stands alone under **Account**, for whoever has no other computer left. With
  an older service that keeps no list they are there at once.
- **Its computers and devices** are rows of the page's one list, with their
  state, and in each one's details when it was accepted and on which computer. A
  computer has a switch for whether this app shows it, on from the start, and
  each entry but this one **Sign out…**. The question before signing out a
  computer names what that computer accepted, and says that a linked account
  stays. One that was taken off here offers **Let back in**. One paired with a
  code that is another computer now says so, with **Replace…**. A computer
  signed in from the command line says that it sees none of the others.
- **This computer** holds **Reach this computer through Connect**, which signing
  in turned on, and **Sync my profile**, which starts off. The first says when
  remote access is off or paused, and while its switch is off, that Connect only
  lets devices find the computer. When both sides have a profile, **Choose a
  profile** shows the two as buttons, each with its avatar and name. A name the
  provider gave is offered while the profile has none. **Public links** offers
  the share service beside Connect with **Use this address**, says when it is in
  use, and leaves the Public links switch as it is.
- **Sync thread settings** starts off and is separate from profile sync. Show a
  checklist before enabling it on each accepted computer. **Settle rules** and
  **Archive timing** start checked. **Stalled-turn limits** and **Compaction
  defaults** start unchecked. Explain that automatic compaction can trigger paid
  calls. The Connect operator can read shared values. Per-account overrides,
  paths, credentials, permissions, provider choices and appearance stay local.
  With sync on, changes to the checklist take effect immediately. Clearing the
  last group turns sync off. Keep local values when sync stops. Show only the
  differences in conflicting groups, each under the name its row has in
  Settings, and let the person choose a side while other groups keep syncing.
  Refresh open Settings when the host accepts changes. A pause explains why and
  offers **Try again**. See [Octant Connect](octant-connect.md#thread-settings)
  for signed copies, revision checks and account-wide deletion.
- **Account** holds the linked provider with **Unlink…** or **Link…**, the
  passkeys, the separate **Delete settings copy…** for shared thread settings,
  the profile copy with **Delete copy…**, and **Lost a computer or a phone?**
  with **Sign out everywhere…**: it acts on the account and not on the list, so
  it stands here and not over the page's rows. **Your data** has **Download…**,
  which saves what the service keeps as one file. **Delete account** is last,
  with **Delete my account…**: its dialog says what goes and what stays, warns
  when this computer may not have every artifact that is kept there, and takes
  the account's address, typed. Its answer is **Delete account**, or **Delete in
  seven days** where the service [wants
  that](connect-terms-and-data.md#deleting-the-account). A computer signed in
  from the command line has neither. Each passkey says on which computer it was
  added and when it was last used, with **Remove…**. One added on a computer
  that is not on the list says so, and to remove it if the person does not know
  it. The rows are absent where there can be none, as on an address that is a
  number. Each of these but **Link…** is `destructive`, and each of them and
  each sign-out asks first; a sign-out says what stays paired. One that could
  not take the device off the list says that the other computers may still
  accept it.

## Experimental

**Experimental** is a part of General. Each feature is a separate choice on this
host or one of its provider accounts. Existing choices carry over. Older
settings decode both `browserPageToolsEnabled` and
`cloudMachineProvisioningEnabled` as false. The store version advances so older
hosts cannot replay settings they do not understand.

- **Workspace** holds [Bots](bots.md#experimental-host-switch),
  [Workflows](workflows.md#settings) and [Octant
  Harness](native-harness.md#the-switch), all off by default. Only a local window
  can change Bots. Paired replacements preserve the host's choice and Navigator
  cannot change it. Links from This computer follow the controls here.
- Octant Harness is the same switch here, on its row among the providers and at
  the top of its own page. A computer that already kept a model endpoint when
  the switch came starts with it on, so no thread there stops. Its row here has
  **Open its settings** while Settings lists its page.
- **Browser and cloud** holds two host switches, both off by default. With
  [Browser page tools](browser-agent-tool.md#page-declared-tools) on, agents can
  list and call forms a website declares as tools (WebMCP). Ordinary Browser
  actions keep their permissions. [Create cloud
  machines](server-projects.md#machines-in-the-persons-cloud-account) allows
  storing new cloud credentials and creating billable machines. Turning it off
  leaves existing machines in **Computers & devices › Your servers**. The person
  can still bind Projects, wake machines on open and destroy them.
- [Claude Code Mode](model-endpoints.md#claude-code-mode) starts off per
  account. Enabling it requires confirmation. Local account details in Providers
  & Models show the current state and offer **Open Experimental**. A row here is
  one account and says so ("Account: Claude Code"), as Codex background
  compaction's are.
- [Codex background compaction](automatic-compaction.md#background-compaction)
  follows the shared default on Compaction (initially off). An account can
  override it here. **Use default** removes only that override.
- With no account of the kind set up, the Claude Code Mode and Codex background
  compaction rows say which one to add and hold **Open Providers & Models**
  where the switch would stand. While the accounts are loading or this computer
  is out of reach the switch stays, disabled, with that reason.
- [Public entrance](hub-and-spokes.md#public-entrance) starts closed. Opening it
  reveals the controls for **Visitor links**, **Webhook endpoints** and **Device
  relay**. These keep their own permissions and grants. Pairing and private
  connections stay on Computers & devices.

## Search

**Search.** The search field is always shown with the list, with its shortcut
(Cmd/Ctrl+F). Every typed word must match the start of a word in a row's name,
keywords, or page, in any order; filler words ("my", "the") are ignored, and
everyday words map to the rows' own (dark mode → colour scheme presets, password
→ credentials, delete → purge, telemetry → what leaves this machine, connector →
MCP). Results rank a row named by the query above one that only lists it as a
keyword, mark each matched word, and name the page a row is on (a part is named
with its page, "in Agents & limits › Limits"). A row that neither its name nor
its page ties to what was typed says how it was found: by a word that begins as
typed ("in Appearance · matches “darkness”"), or by one that means about the
same ("related to “dark”"), so Contrast under a search for dark is not a riddle.
A page whose own name holds the query ("browser", "diagnos") is the first
result, and its rows lead their tier; the list shows exactly the pages the
results name, in its own order, and one with a single matching part opens on that
part. A query nothing matches keeps the field and says **No settings match.**,
with **Clear search**. When a page's name answers the query, a result that
matches only in its hidden keywords is dropped, since a person cannot see why it
came up ("browser" no longer offers Desktop notifications); elsewhere keywords
keep finding rows by the words people use. Where results apply (This app, This
computer) is said once for each group of results, not on every row; each scope
keeps the ranking's order and the best result's scope comes first. Enter opens
the top result, Down moves into the list, and Escape clears the field, then
leaves it. Every Settings row a person can see is indexed; a test fails when a
new row is not.

## Settings page layout

The kit and what binds are in [DESIGN.md: Settings
page](../../DESIGN.md#settings-page). The list stays fixed while the page
scrolls. The code and terminal fonts and the transcript size each show a line
set in them, in their row. An install review keeps its own boundary inside a
section. A setting's form that a row opens on demand (an endpoint for speech or
transcription, a custom image source, an agent grant, a cloud machine) opens in
a dialog, so the page keeps its rows. That dialog is `SettingsFormDialog`: it
says why a held acting answer waits, a wrong or missing value is said under its
own field, and a refusal of the whole answer (the computer said no, a save
failed) beside the answers. A row's small add form (Add folder, Block a tool,
Let a credential through, a service address) is `SettingsAddField` in the row
itself, and a refused entry's reason stands under its field, also for a path or
address the field can never hold, never in a notice under the section. A form
with more than two fields that a row opens on demand opens in
`SettingsFormDialog` instead. A form that stands on a page, such as adding a
server, plugin or marketplace to Claude Code or Codex, is setting rows
(`SettingField`): each field's name, its hint and the field at the row's end. It
ends in `SettingsFormFoot`, with what is wrong and the button that goes on.

Keybindings have their own destination. Each area (App, Threads, Composer,
Files, Review, Terminal) is a section of its own, one of the page's **On this
page** links. Rows of one subject stand together (the panels, then Zen), not in
the order the actions were added, and the first row that names a part of Octant
says what it is (Navigator, Zen, a Zen space, a coordinator). The search filters
by what a shortcut does or by its keys, written as symbols (⌘⇧P) or as the JSON
writes them (Mod+Shift+P); each chord has one spelling per key on every page
(⌘⌥↓), and an action with no chord reads **Not set**. While a row records, its
button reads **Press the keys, Delete to clear or Esc to cancel**, and the row
says when a chord is shared or refused. Both rows of a shared chord say it: the
one that loses names the holder, and the one that keeps the keys names what will
not run. Open thread 1 to 9 is one row, **Open thread 1 to 9**, whose shortcut
is one chord with the digit left open. A cleared shortcut reads **Not set**,
stays off its default until **Reset**, and is an empty chord in the JSON. A
**Changed** filter shows only what differs from the defaults, and **Reset all**
is off until something does; it acts at once and offers **Undo** in the window's
notice ("Shortcuts reset"), which puts the person's own shortcuts back. A search
with no match keeps the search row and every area's **On this page** link and
says **No shortcuts match.** with **Clear search** as the next row; the areas it
hid come back with the link, which clears the search. The raw JSON is under
**Edit keybindings JSON**, with **Save JSON** off until the text changes. A file
that does not parse is said under the field, which is marked invalid, until the
text changes. Below the shortcuts, a **Typing in the composer** section (named
apart from the shortcuts' Composer area) holds **Send with** (Enter, ⌘↩ for
multi-line prompts, or ⌘↩ always; Enter by default, kept on this device only),
which says which key sends a prompt, and **Markdown as you type** (on by
default, kept on this device only: lists continue, the prompt's Markdown is
drawn formatted, ⌘B, ⌘I, ⌘⇧S and ⌘E format the selection, and ⌘⇧C checks a task)
([Thread view](thread-view.md#composer-behavior)). The composer's other choices
are on Threads.

Ready providers open onto a bounded model list with search, shown counts, and
shared visibility switches. Routine connection diagnostics and capabilities use
a separate disclosure; setup and authentication guidance remains visible. A
destructive group is its own section at the end of its page, with no box: its
rows look like any others and the red is on the button. A number is the shared
field (`oct-field`) with its unit inside it, so a press on the unit puts the
caret in the number; the note on its range stands under the field, and the arrow
keys step it. A preset choice shows a
sample drawn from the preset's own tokens, so a theme can be seen before it is
chosen. Every control uses the owned Octant/shadcn adapter and either saves
immediately or uses a compact Save action for a compound form. Save controls
retain a contextual accessible name. Model visibility changes keep the open
editor, filter, focus, and drafts stable; hiding the last model does not trigger
provider discovery. Scope metadata remains available to assistive technology.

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
initial loading view only before a surface has data. A changed provider or theme
status must not push the form below it, and a provider row says Checking during
probes. Last observed model facts are presentation only and never authorize
selection or execution. Saved thread settings revisions reconcile untouched
fields without remounting the form. Keep deliberate section expansion, text
growth, and manual resizing distinct from unsolicited layout movement.

## Optional Settings details

Keep common preferences and host health visible. Use the shared `SettingsDisclosure` for optional inventories or specialist controls; it keeps
its contents mounted so closing it does not discard an unfinished field.
A deep-linked setting reveals its enclosing details before receiving focus.

`SettingsFold` is the one fold of a Settings page. In a browser the Updates
group says that the browser does not update itself, and **Update all
computers…** stands apart from that, under the computers it updates. A computer
that can check but not install says to install new versions there yourself.
General's **What a check sends** says what an update check sends. Text's **Code
typography**, **Terminal typography** and each **Custom font stack** are folds,
and so is Appearance's **Theme file**. A pasted theme that is refused (not JSON,
too large or not a theme) says why under the field, which is marked invalid,
until the text changes. **Reset theme** stands beside Appearance's title and
acts, like theme import and export on the same page, on the whole theme: the
look, the background and the fonts. It acts at once and offers **Undo** in the window's notice ("Theme reset"), which
puts the whole theme back as it was. Installed skills and collision diagnostics
scroll within a bounded collection while search, counts, and Show all stay in
reach.

The user profile (an optional name, email, accent and avatar) authenticates and
authorizes nothing. It stays on the computer unless the person turns on
[Sync my profile](octant-connect.md#profile). An avatar image is inlined in
settings, downscaled to 128px and at most 96 KB encoded. Looking an avatar up by the email's hash is the one
other part that leaves the computer: it runs only on a button press, says it sends a
hash, and copies the result, so the host never contacts that service again by
itself.

**Colors** has the light and the dark preset and a continuous **Contrast** slider (`0–100`, default `50`)
for built-in presets that softens or sharpens borders, controls, and muted text
while holding enabled labels at 4.5:1 on the workspace, selected tool, popup,
cards and opaque composer. Increased contrast disables this slider. Density and
[Depth](../../DESIGN.md#depth) are described in [DESIGN.md:
Appearance](../../DESIGN.md#appearance). Settings saved before Depth existed are
Flat. Changing depth leaves layout, density and glass intact. A Custom
preset per mode has no slider: it starts with readable Ground, Ink and Accent
seeds and has a contrast step of Soft, Standard or Firm. A refused edit shows
the failing role, a colour sample and its contrast ratio while keeping the last
valid palette. Appearance also offers a Smooth text switch for grayscale
smoothing on a high-resolution display (on by default), shown only on a Mac; a
standard display always takes the system's fuller strokes.

## Models, providers, and skills

**Add provider** says which step the person is on, also to a screen reader as
the step changes ("Step 2 of 5"). An account chooses a sign-in and is named, and
an endpoint picks and checks its models. Every step has a Cancel, and Back where
there is a step to go back to. The answers stay in one place while the steps
change. The first step asks what runs the agent: the providers found on this
computer, then Octant Harness under **Built into Octant**, then the rest under
**More providers**. Being found only orders the list: nothing is chosen for the person.
First run adds accounts alone, so it has no Octant Harness there. Chosen, Octant
Harness leads to **Where do Octant Harness's models come from?**, where **Add endpoint**
opens. Either question opens with nothing chosen and Next off until something
is. A provider's own **Add account** opens the same dialog titled
with that provider's name, with the provider chosen and on the step after it,
Connect; Back still reaches the list. On Verify the account name, instructions
and selectable command identify the sign-in. Codex, Claude Code subscriptions,
both Google account choices for Antigravity and [supported separate ACP
accounts](runtime-acp.md#separate-acp-account-sign-in) offer **Sign in** here
too. The selected computer determines support and the prompt names it. A
separate account keeps its terminal command for older versions under a
disclosure. The person can open the page or copy its link. If the clipboard is
unavailable the link is selected for manual copying. For remote Codex, Grok
Build, Kimi Code or Kilo, enter or confirm the displayed code on the provider's
page. For Claude Code, Devin or Antigravity, paste the code from the provider's
page into Octant when prompted. **Cancel** stops the waiting CLI on the selected
computer. Copy takes the entire command, including when the preview is
shortened. If copying fails, Octant selects the text for manual copying. **Check
connection** is the main action until the host reports Ready. **Skip for now**
leaves the saved account unconfirmed. A failed check keeps the host's reason and
retry action available.

Text threads and Navigator defaults use the same model chooser as composers, with the
current selection in the row and the searchable catalog in a popup. Unconfigured
defaults say Choose model.

Provider and skill lists say how many are ready. On Providers & Models a
provider is one row: its mark (the licensed bundled mark, or a monogram when
there is none, never an approximation of a brand mark), its name, its state, its
switch and the way in (`aria-expanded`). A provider a person opens becomes the
page, with every control and fact, and says nothing about the other providers.
**Providers** (Back), the row's own control,
or Escape returns to the list and puts focus back on that control. The page
opens at most one row by itself, in place in the list, the first that needs
attention (a sign-in, or a binary the scan found for a broken runtime), and none
when no provider does; a row that comes to need attention while a provider's
page is up waits, open, in the list. What the runtime reported about itself, its
Integration facts and the Capabilities list, waits in **Runtime details**. The
name saves with its own Save, which shows once it is edited, or with Enter.
Agent-eligible models stand under their provider's mark and name, in the order of
the page, and those of removed providers together at the end (maintainer request,
2027-01-01). Each is named in words, with a switch and its id in the tooltip.
Runtime details is closed each time, also for a provider that needs a sign-in;
the row's state, its fix, the failure facts and the enable switch keep saying
what is on and what is failing while it is closed. Connection details starts
closed for a provider that is ready or only needs a sign-in,
whose fix stands above it, and open for any other failure, whose facts are the
fix. A provider's routine actions are at most two buttons and a **…** menu:
**Sign in** while the account needs it, otherwise **Check connection**, then
**Configure**; the menu holds the rest (Check connection or Sign in, Locate
binary…, Add account, Update CLI). For a ready CLI account with built-in
sign-in, the menu offers **Change account…** and, where supported, **Sign
out…**. Each confirmation names the account and computer and explains which
login changes. A separate Google account offers only **Change account…** because
CLI sign-out can affect the shared personal login. **Add account** keeps the
existing login. Remove is the last thing in those details, with a line saying
what it does, never among Check connection, Configure and the other routine
actions. It asks first: a confirmation dialog names the account, the model
choices kept for it and, when it has one, its saved key or sign-in, and starts
on **Cancel**; nothing is removed until **Remove provider**, since there is no
Undo. A provider's state is said in words and never in colour alone. Ordering
controls appear only in an explicit Reorder mode. A runtime installed in an
unusual location is fixed from its own row rather than a manual form: the row's
**…** menu carries a "Locate binary…" action, shown only where the desktop's
file picker exists and only for a runtime whose version probe the host can run.
Its answer is the version the host read, or why the host refused the file. A
scan repairs a saved binary that no longer exists by itself. A row whose saved
binary is still unusable, while the latest scan found that runtime elsewhere,
says "Found at ~/.local/bin/claude (2.1.306)." on the row beside a "Use it"
button, visible while the details are closed; pressing it opens the details and
gives the same answer without the picker. A provider that is off and whose
binary the latest scan did not find where it looked, or did not check, can still
be switched on; its section says so once, naming the providers when it does not
mean all of them. See [Providers and model endpoints](model-endpoints.md).

**Automatic model calls** is on Navigator & background tasks. Its old links
still land on its rows. A scan the person asked for that finds nothing says
"Nothing new. Add provider sets one up by hand.", never that none was found.

Under **Automatic model calls**, **Thread titles** switches between **Use first
message** (the default), **API provider**, and **Subscription** for new threads.
Each model-backed source remembers its model. With no eligible endpoint
connected, its model row opens Octant Harness for setup. The row says what
leaves the host and names the selected endpoint. Each other job's row says what
it does for the person and whose model it uses ("Answers approvals for you in
threads on Auto, using Team key."). What that model is sent is in the row's
details. See [Thread titles](model-endpoints.md#thread-titles) for routing and
fallback.

A row that chooses a provider and model (Navigator, text conversations and their
fallback, folder threads, general threads) holds **Set up a provider**, which
opens Providers & Models, while no provider is ready.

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
environment variables the person adds to that provider's fixed list under Strict
(maintainer decision, 2026-11-25). Its description says that outside Strict a
provider already gets the person's environment, that under Strict it gets a
short fixed list, and that a variable named here, such as GH_TOKEN, joins that
list for one provider. The add row's details say that a provider terminal also
runs the shell's startup files, which may set credentials again. Outside Strict
the list is not read. The list is empty by default, holds names only, never
values, at most 64 per provider, and offers Claude Code, Codex, OpenCode, Pi,
each ACP agent and the added ACP agents together. Each row names the variable
and its provider, with **Remove**, and **Let a credential through** adds one. A
name that can never be added is refused under the field with its reason, the
field marked invalid and the draft kept: one that is not an environment variable
name, one of Octant's own (`OCTANT_*`), a model provider's key (a provider
already gets its own and never another's), or a 65th name. A search result for
the list lands on its first row, or on the add row while the list is empty. The
section says that a provider terminal also runs the person's shell startup
files, which may set credentials again. The rule is in [Architecture: Security
and authority](../architecture.md#security-and-authority) and [Approval
policies](approvals.md#approval-policies).

Provider catalog on Providers & Models and the endpoints on Octant Harness follow [Providers
and model endpoints](model-endpoints.md). Skill rows show the source class and
one state. An opened skill says in one sentence whether it is in use and where
it comes from; whether the person reviewed and trusted it, its size and its
identifier live behind Details.

## Skills & connectors, and Usage cards

**Skills & connectors** has five parts: **Connectors** (the curated catalog,
Cloud documents and package downloads), **MCP servers** ([every server with its
switch](connectors.md#mcp-servers-page)), **Skills**, **Integrations**, and
**Claude and Codex** (what a person adds to those programs themselves). Claude
and Codex is a part of its own because opening it asks each program for its list,
and Claude Code starts its servers to answer. Removing or signing in to
something listed there asks in a dialog over the list, with the command and both
answers. A link to a setting that stood on MCP & Connectors opens the part that
holds it now. **Skills** lists discovered `SKILL.md` skills and the **Skill
folders**, with no Marketplace view. A connector row says what the service is,
from the bundled list's own description. An installed item or a found server
says where it comes from instead, or its category where that differs from the
fold it sits in. A service's mark is drawn bare and in the words' ink, under the
fold's own mark, in every colour style. A switch ends its row, on these pages as
on every other: what else a row offers stands before it. The list has one **Filter** menu (Kind, State and, with more
than one, Provider). A row says **High authority** in words only on an item that
has it, and the level of the others is kept for assistive technology. A search
or filter that leaves nothing says **No tools match.** with **Clear search**
(**Clear filters** while a filter is set).

## Permissions

Inline provider, extension, and Browser permission requests use
`OctantApprovalCard` in the thread column. The requesting feature supplies the
scope, choices, and callbacks; the existing host or server still decides whether
an action may proceed. Native checkout approvals keep their isolated host-owned
document. The extension tool request names the plugin, its server, and the tool,
and its choices follow what the host says an approval covers (maintainer
decision, 2026-11-12). Where the approval is kept for the Project (for the
account on a text thread outside a Project), the main action is "Allow all tools
of this server", the detail says a server is asked about once, and a local
window also offers "Allow only this tool". For a network server on a thread that
has read outside content the action is "Allow this server in this thread", and
the detail says why. Otherwise it is "Approve once". The phone's card
shows the same choices, and offers "Allow only this tool" where its session
acts as the host's own person. Settings › Permissions lists those
answers by Project, each with Revoke, under **What you have allowed**, beside
Remembered websites. Taking a remembered answer back narrows what an agent may
do, so **Forget** and **Revoke** there run at once. Settings › Threads shows the
global guardrail level with one-click change, which governs folder and checkout threads alike;
a folder or checkout Project overrides it from its overview (Default access, and
[Highest access](approvals.md#a-projects-highest-level) for the most its threads
may do), and each thread's header shows the level in force and the scope it came
from ("Auto · set by this Project"). The levels, top to bottom, are Ask first,
Accept edits, Auto, and Full access; Full access is the lowest, and there is no
separate switch below it. The first time a machine or a Project picks Full
access, a one-time warning asks to confirm: "Agents can change any file and run
any command without asking, with no sandbox, and can read protected files such
as SSH and cloud keys. Secret values are redacted from what Octant records." It
offers Cancel (focused) and Use Full access, and is not shown again for that
scope.

**Protected files** on Settings › Permissions says how many built-in groups are
still protected. Each group (SSH private keys, cloud credentials, and so on)
names some of the paths it covers on this host and counts the rest, with the
whole list and the channel that replaces them in its details, and has
**Remove**. A cut path has the whole of it in its tooltip. A removed group stays
in view, reads "(not protected)" and offers **Protect again**. Remove opens
`OctantConfirmDialog` in the destructive role ("Stop protecting …?", Cancel
focused, **Stop protecting**), because every agent can then read those files;
the host journals the confirmed removal. Paths the person added follow as rows
with Remove (no confirmation), then **Protect another path**; a refused path is
said under its field (`OctantFieldError`, the field `aria-invalid`) and goes as
soon as the path changes, while a refused removal is the section's notice. A
device the host's own person paired edits the section as a local window does
(maintainer decision, 2026-11-12), from Permissions in the paired browser's
Computer settings; any other paired device sees none of it.

**Blocked tools** in Settings › Permissions has one row per blocked tool, its
name with the provider and an **Unblock** button, and **Block a tool**, which
takes the provider's own tool name or `server__tool` for a tool of one of its
MCP servers, and a provider (Claude Code, Codex, OpenCode, Pi, Oh My Pi, Octant
Harness). The list starts empty and applies with or without Strict, at every level, from the
next launch of that provider. Octant Harness's tools are also switches on [its
own page](model-endpoints.md#tools-and-limits), and those write this same list. An older host
cannot block them, so its list does not offer Octant Harness. A name the provider
cannot block (Codex blocks only shell, view_image, web_search and MCP server tools) is refused under the
field, and the draft stays. A paired device may change the list on the host; a
window with no client for it says the list is set on the host machine.
Enforcement is in [Architecture: Security and
authority](../architecture.md#security-and-authority).

**Protections** on Settings › Permissions has **Strict**, which says in words
what new threads start with ("Off for new threads, unless a Project or a thread
turns it on."), where general and folder threads differ, and that an earlier
choice protects Full access only while it does. **Open Threads** opens where
Strict is chosen, so the choice has one place. Everything a policy can hold
waits in **Configure protections**, closed and named **Standard** while no
policy is saved; a saved policy, a blocked action waiting for an answer, a draft
and a link that names a Project or a thread open it. Its line says **In use**
only while Strict is on for what the policy covers, and "Saved, but not used
while Strict is off" otherwise. While the host cannot save a new policy its
closed line says so, and the fields inside are held. Strict applies at thread,
Project and Settings scopes, independent of access level. Saving a policy does
not enable Strict. With Strict off the saved configuration is inactive. Project
can inherit Settings; an explicit Off overrides an inherited On. Existing
Full-access-only sandbox choices remain visibly marked as previous choices until
the person chooses Strict or Off; no silent broadening is described as
migration. There is no second Keep the sandbox switch, on Windows either: the
previous Full-access-only choice never returns as a Windows control, and Windows
gets the same Strict control as it becomes accepted there ([Windows Strict,
phase 1](windows-confinement.md#windows-strict-phase-1)).

The fold holds what the policy applies to; the Strict line, with enrollment and
running-work notes when they apply; **In force now** (the Strict state for new
or running work, in words) through Personal files and credentials, where a
refused folder is said under its field; Advanced protections and limitations,
which says in plain words what a turn "can also read" and "can also write";
**Recently blocked actions**, which says how many wait, each with its Allow,
Remember and Keep blocked answers; and **Save these protections**, with Reload,
Clear the choice made here and Save protections. A row whose protection waits
for Strict says "Off while Strict is off", never that it is saved for it. The
panel shows effective Strict state and source, full folder paths, supported
read/write grants and recorded Safe networks settings. Private caches, scratch,
toolchain reads, provider authentication and host-owned control channels appear
separately in expanded details. Unsupported requirements and enrollment limits
are explicit. Configuration cannot disable mandatory Strict limits or reset the
person's Network limits choice. Full access · Strict says that some actions
still require approval; Claude's native escape asks for each command and is
never a remembered folder or session grant.

Local service exceptions accept an exact `127.0.0.1:port` or `[::1]:port` and
enable ambient host-service blocking. The entered endpoint remains a draft until
Save; invalid input keeps focus and an associated error, and stale saves retain
the draft. Each endpoint can be removed. The description and inline denial card
say that agents can do whatever that service can do, also outside the Project,
rather than claiming that it can affect only Project files. Credential-command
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

**Worktrees** has its own page, Settings › Worktrees, which earlier `code` deep
links still open. It has a **Scope** section when checkout Projects exist (**Applies
to**: Every Project, with a summary count when any Project overrides the
defaults, or a single checkout Project labeled `(custom)` when overridden, with
**Use its own rules** and **Follow every Project**; per-Project overrides can
explicitly disable globally-enabled inactivity/settled rules or reset a global
custom location back to the default sibling folder via `null`), then
**Creation** (**Worktree location**, a host-local directory path such as
`/Volumes/Data/Worktrees` or `~/worktrees`, shown as "Beside each repository" or
the path, with **Change…**, which opens the path field and a desktop **Browse…**
folder picker through a single-use brokered receipt and live status/path
preview—missing folders are created automatically on first worktree when their
parent/mount is present, and unmounted external drives are reported and
refused—while existing worktrees stay where they are; **Start from remote**, a
switch on by default, and **Clone dependencies into new worktrees**, also on by
default and following Scope. On a Mac the latter clones Git-ignored
`node_modules`, `Pods`, `.turbo` and `.next/cache` on the same APFS volume
before setup. **Also clone .env files** appears only for a selected Project at a
window on this computer. It is off by default and independent of both dependency
cloning and **Use its own rules**. The agent can read the cloned Git-ignored
`.env` and `.env.*` files. Keys, certificates, credentials and protected files
stay excluded. Both kinds of clone count as ignored files for automatic cleanup.
See [Dependency
clone](code-worktrees.md#project-actions-hooks-and-worktree-setup). Creation
continues with **Fetch in the background**, how often in seconds every Project's
remote is fetched, 30 unless changed and 0 for off; and **Pull the default
branch**, a switch off by default that also follows the Scope; see [Background
fetch and pull](code-worktrees.md#background-fetch-and-pull)), **Branches**
(**Branch prefix**, `octant/` unless changed, checked on blur and refusing
Windows-reserved segments; and **Branch name**: Prefix and short id, Prefix and
words from the prompt leaving out secrets and paths, or opt-in Semantic prefix
(model) preferring the person's configured lightweight title model when ready
and allowed by Project policy, otherwise the selected model, to choose prefixes
such as `feat/`, `fix/`, and `refactor/` from the same reduced words), and
**Cleanup** (shown only when the host answers with a `cleanup` object): **Clean
up when a thread is archived** (on, following the ignored-files policy), **Clean
up merged worktrees** (off, recognizing pushed branches, merged branches, and
squash/rebase-merged pull requests verified by PR `headSha` commit ancestry so
newer local commits are never discarded), **Clean up after inactivity** (off,
with **Days of inactivity** 1 to 365, default 30), **Advanced cleanup** with
**Clean up settled worktrees** (off, with **Days after settling** 0 to 365,
default 2, where 0 removes at the next pass), **Clean up unchanged worktrees**
(off), and **Ignored files on automatic cleanup** (Keep them by default, or
Remove them while keeping uncommitted edits and untracked files, disclosing that
`.env` and build caches such as `node_modules` are deleted), and on local hosts
**Check every worktree now** with **Run cleanup now**, which runs a sweep
immediately and refreshes the lists below. Archiving runs its own rule, so while
none of the other four is on the button is held back and the row names them.
Each control saves as it changes.

**Worktrees kept after archiving** lists the managed worktrees archived threads
still keep, largest first: the thread's title, its Project, branch, size ("more
than" when the count stopped early) and folder. Each row's **Remove…** opens
`OctantConfirmDialog` in the destructive role ("Remove this worktree?", Cancel
focused, **Remove worktree**), saying the folder and its ignored files go and
the branch and its commits stay. A refusal (uncommitted changes, or a turn still
running in the thread) is said in the section's feedback line and the row stays.
With none kept it says so in one line; a device the host's own person paired
uses the section as a local window does, from Permissions in the paired
browser's Computer settings (maintainer decision, 2026-11-12; the server refuses
unproved devices) ([rules](../architecture.md#one-thread-and-its-bindings)).

**Cleaned-up worktrees** appears only when the host has cleaned one up, or when
a link or a search result names it, where it then says that none has been: a row
per thread with the Project, the branch and what state it is in (cleaned up,
cleanup interrupted, restore interrupted), and **Restore worktree**, which
restores at once, since it only recreates the folder and the host checks the
branch first. A refusal, such as a branch that moved (it names the recorded
branch and commit to put it back at) or a pruned registration whose folder is
still there (it names the folder), a cleanup or another restore still running
(it says which), or a folder a cut-short restore left with files the branch does
not hold (it says to move it away), is said in the feedback line and the row
stays. Search lists the three Worktrees lists (kept after archiving, cleaned up,
on this computer) only in a window that draws them. A person-paired device may
change these choices and restore; an unproved device may not. The same restore
is offered in the thread itself (see [Thread
view](thread-view.md#cleaned-up-worktree)).

**Worktrees on this computer** says when the host last scanned ("Not scanned
since Octant started" until then) and how many it found, with **Scan** and, when
any qualify, **Remove N merged or gone…**, which asks once in the destructive
role (ignored files go with each folder), then removes each and says how many
stayed, then names up to five of them, each with why it stayed. Worktrees are
grouped by repository; each row
says the branch (or "Detached HEAD"), its state (Folder is gone, Locked by Git,
Merged or pushed, or Has commits only here), size, when it was last used and its
folder, with **Remove…** (**Forget…** when the folder is gone; disabled when
locked). Remove asks once in the destructive role; when the host answers that
commits exist only on the branch it asks again listing up to ten of them, and
when the worktree was used in the last 15 minutes it asks once more ("Remove a
worktree in recent use?"). Each answer is **Remove worktree** or **Cancel**.

**Xcode builds** is on Settings › Data & storage, on a Mac only, listing
DerivedData folders whose project is gone or that Xcode has not opened for 30
days, largest first, each with its state, size and workspace path, a **Remove…**
per row and **Remove N whose project is gone…**, both asking once.

**Open in applications** is on Settings › Editor & terminal: one row per
detected app with its switch, or, where the window cannot list apps, one quiet
line saying where to choose them; an enabled app is moved as a Sidebar
destination is, by dragging or with the up and down arrows from the keyboard,
with the move announced ("Finder moved to position 1 of 3"). An app that is off
or not detected cannot be moved.

The section also shows, each as an account default a Project may override:
**Auto reviewer** (Provider's own / Octant Shield), **Safe networks** (trusted
hosts, domains, address ranges, and private-network tags), and **Servers**
(registered SSH hosts, each with a Read-only, Operate, or Admin profile and an
optional notes file), and, with the memory distiller's model, the account
choices under **Automatic model calls** (each thread's provider with its
smallest model, or one configured account and model). The rules behind them are
in [Octant Shield](shield.md#octant-shield-1). Built for checkout and folder threads: Auto
reviewer in Settings › Threads, under Access and in the fold for folder threads,
**Automatic model calls** on Settings › Navigator & background tasks (one choice
per job, a plain note of where the work goes, and the account's problem when it
has one; second opinions start at **Off**, and thread titles start at **Use
first message**), and the reviewer override on a checkout or folder Project's
overview; **Your servers** is on two pages, one for each question. Settings ›
Computers & devices sets them up: **Your servers** there adds one and has a
**Project** picker that says whether the chosen Project uses the account's
servers or its own list, which starts as a copy of the account list and is
edited the same way.

**Network limits** on Settings › Permissions holds the switch and the places it
lets through: **Limit where agents can connect**, off by default (maintainer
decision, 2026-11-14), with a sentence saying plainly whether limits are on
(and, when on, that they hold sandboxed runtimes only), and that a change
applies to the next runtime started. While limits are on the safe networks are
in view; while they are off they wait in one **Safe networks** fold that says
what is saved and that it is not used, and a link to them opens it. They are the
**Every Project** list, a **Project** picker (a Project follows the
every-Project list unless given one of its own) that says whether the chosen
Project follows the every-Project list or has its own (with **Use its own list**
and **Follow every-Project list**), and **Recently refused**, which stays in
view while a refusal waits. A place shows its kind, its value, an optional port,
and Remove. Each list has a Save that sends the whole list. A port out of range,
or no value, is said under the add line with its field `aria-invalid`, gone once
that field changes. Add place is held until the place has a name or address. A
refusal from the host shows inline in the alert role and marks the refused row;
nothing decides validity in the renderer beyond a port's range. Each refused
host row shows `host:port`, the runtime, its count and age, and **Trust**, which
adds that host and port to the list being edited. When the host cannot route
runtimes through these rules, a plain note says the lists are saved but not
applied ([Provider runtime
network](network-egress.md#provider-runtime-network)).

**Your servers** on Computers & devices opens with a sentence saying agents
reach these servers with the person's SSH agent or a key Octant makes and keeps
for one server, and Octant never reads key files, then says when no SSH agent is
running, and adds a server.

**Your servers** on Permissions says what agents may do there: how many servers
there are, with **Open Computers & devices**, whether agents are told the
aliases in the local SSH config, and **What each profile allows**, which says
that lock-out and destructive actions always ask and what each profile
(Read-only, Operate, Admin) allows. The **Project** picker says that a Project's
own list replaces the account list. A server row shows `user@alias`, its
profile, its runbook path, how many deploys it has, and "Key Octant keeps" when
it signs in with one, with Change and Remove, and **Show key** for such a
server. Show key says "Add this line to `~/.ssh/authorized_keys` for <user> on
<alias>.", with the public key and a Copy; a refusal shows there in the alert
role. An account server's row offers [**Connect over
SSH**](hub-and-spokes.md#ssh-only-devbox-sessions) to inspect the destination
and review reuse, temporary use or a permanent installation. The SSH action
stays available on managed computers.

An account server's row also offers **Make this an Octant computer**, which
opens one dialog naming the server: it states what Octant read over SSH and will
do there (server and `uname -sm`, version and signature check, install location,
user service, the boot command with a Copy, a **Listens on** select of the
server's private addresses and how to pair directly), with **Install and
verify** and Cancel. Once confirmed it lists the six steps (Copy the build,
Verify it on the server, Install, Start the service, Turn on remote access,
Verify computer identity), each with Waiting, Running…, Done, Failed with what
to fix, or Not run. A refusal shows in the alert role, with **Open the private
network guide** for a server with no private address ([Linked
computers](hub-and-spokes.md#adding-a-computer-over-ssh)). A server this
computer made an Octant computer reads "Octant computer, version <v>", and
offers **Update** and **Remove Octant** in place of that action. Update opens a
dialog stating both versions and the ring, the signature check, how running
turns stop, the `octant server upgrade` swap in the install folder and any store
migration, and what makes Octant roll back. Running turns is a radio group of
**Wait up to N minutes for running work**, chosen first, and **Stop now**; with
Wait chosen a minutes field (1 to 60, default 10) follows, and the line under it
says the server refuses new turns at once, lets running ones finish for up to
that long, then stops, and that a turn still running continues once it starts
again; with Stop now it says the server refuses new turns and stops now. It
lists the five steps (Copy the build, Verify it on the server, Drain running
turns, Swap to <v>, Confirm its signed hello) before **Update to <v>** and
Cancel, then their states, the Drain step saying how many turns were still
running when a wait ran out, with Roll back to <v> added after a failed drain,
swap or confirmation and a closing line saying why it was rolled back. Remove
Octant shows the identity check, how its user service is stopped and removed,
what is Deleted and what is Kept, with one **Also delete the data folder**
checkbox, unticked, that moves the data folder from Kept to Deleted with "This
cannot be undone." (Deleted always names the install and its install and update
work folders, and Kept then names service logs Octant keeps outside the data
folder, with example paths, since logs inside it go with it, and files it did
not make); it lists Verify computer identity, Stop and remove the service, and
Delete the install (or the install and the data folder), with **Remove Octant**
(or **Remove Octant and its data**) and Cancel. The form is Alias, User,
Profile, Sign in with (Your SSH agent, the default, or A key Octant keeps),
Deploy commands (one per line, shown for Operate and Admin), and Runbook path. A
refusal from the host shows inline in the alert role.

Below it, **Projects on your servers** lists each server Project as its name and
its kind and `alias:folder` (`Folder threads · web-1:/srv/notes`) with Remove, and a form
of Project kind (General threads, the default, or Folder threads), Project name, Server
(`user@alias`), and Folder on the server whose button reads **Bind folder** and
**Checking the folder…** while the host checks it over SSH; with no registered
server the form is replaced by a line asking for one ([Server
Projects](server-projects.md)). A folder Project's **Developer tools** switch is
presentation, not a permission, so it lives on that Project's overview, not here
([Workspace](workspace.md)). A Browser request from a CLI in a checkout thread's
terminal names the origin and the thread and says a program in the terminal
asked, not the thread's agent ([Terminal Browser
grant](terminal-browser-grant.md#the-window)).

## Password manager

Settings › Password manager is a part of Permissions and is host-scoped. Until a
store is linked the page is **Use the password manager you already have**, one
sentence (Octant asks it for a key each time and never stores, logs or shows
one), and one button, **Link 1Password**. On a host with no keychain Octant can
use, the group says that this computer cannot link a password manager and where
1Password can be linked, and offers no button; it uses the page's own word,
password manager, never secret store, keychain or keyring. A store that is
locked, not installed or out of reach says so on its own, with **Retry**.
Checking an item and both command lines read from a linked store, so they are
not drawn before then; one that was set up before the store was unlinked, and a
secret a thread already has, stay on the page to be taken away. A link to any
part of the page lands on that group.

Once a store is linked, **Linked password manager** says for each tool whether
it is linked and ready, with Link or Unlink. A store that is not ready has
**Retry**. Unlink waits for a confirmation that says which providers stop
getting their key and that nothing in the store is changed. A refusal (a locked
store, a missing tool) appears in the host's own words. **Check an item** takes
an item reference and answers Found, locked, missing, or unreachable; it never
shows what an item holds. **AWS command line** has its two item fields and **Use
these items**. An item's address is long, so its field shows it whole, and the
Google OAuth scopes field keeps one scope URL per line.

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

**Credential commands** has **New command…** and a row per saved command (its
name, then its Project, account and op version, its command line behind the
name, and **Remove binding**). New command… opens the fields, their checks and
the trust note in a dialog, with Cancel and **Save command binding**. Save is
never held: pressed with no Project chosen, "Choose a Project." stands
under the Project field.

Every sentence about what a person links, there and elsewhere, says password
manager, never a store; the computer's own store for secrets is another thing.

A provider's key from a store lives on the provider's own card, under **Key from
a password manager**, beside the API keys. It appears only when a store is
linked or the provider already points at an item, so a card never carries a
section most people do not use. It shows the item reference with Check, Change
item, and Remove, or one reference field with Use this item. No control on
either surface has a field for a key, and nothing on them shows one.

## Save diagnostics

**Troubleshoot Octant** in the desktop command palette or Diagnostics › Reports
opens a separate, unsent text draft for this computer. Ask what happened, what
the person expected and how to reproduce it. Show the exact optional facts,
starting with all four groups selected. The person can remove any group. Preview
desktop and host builds separately and say when they differ. A missing
observation is unavailable. An unstamped version has unverified source. See
[build identification and terminal
recovery](host-lifecycle.md#troubleshooting-without-the-desktop). A browser
window cannot open that draft, so there the Reports row gives the terminal
command that prints the same brief, with **Copy**, as the GitLab page gives its
sign-in command, and its details say to run it in a terminal outside Octant.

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

Diagnostics › Reports holds Save diagnostics beside the failure report. **Save
diagnostics…** saves nothing: it opens a plain list in place, headed "This file
will include", with one row per section (name, how many entries it holds now or
"Not available", and one sentence on what it holds), then "It never includes"
and its plain lines. Only **Save file** asks the host to build the bundle;
**Cancel** closes the list. In the desktop app Save file opens the native save
dialog, offering `octant-diagnostics-<date>.zip` in Downloads; dismissing it
returns to the list with nothing written. A browser paired at Full (Computer
settings › Diagnostics) downloads the zip instead; the phone has no diagnostics
screen. The saved line names the file and says nothing was sent. A host that
cannot list or build the bundle shows one error sentence and keeps the button.
The rule for what the file holds is in [Architecture:
persistence](../architecture.md#persistence).

## Connection removal and device keys

Settings connection removal uses the same confirmation while retaining its
host command and GitHub's explicit local-logout confirmation.

Remote device-key rotation uses the same confirmation. It remains limited to
the paired browser and requires its own explicit choice after opening the
dialog; cancellation leaves the key untouched.

## Usage

Usage's preferences start with **Show spend ceiling**, off by default: on, every
thread's Usage group and every Project page show the spend ceiling row; off, a
row shows only where a ceiling is set or has refused a turn. A settings store
from before the switch reads as off (maintainer request, 2026-11-17).

Two host switches, both off by default, set what happens when a provider's usage
limit stops a turn and names its reset, whoever started the turn (maintainer
decision, 2026-12-07): **Resume at reset by default** schedules the resume at
that reset, and **Snooze until reset by default** hides the thread until then.
Neither applies to a billing stop, a thread that will hand off to another
account on a limit, or (for the resume) a provider that refuses Octant's own
continuations; the strip above the composer says "(default)" with Cancel
([Thread view: usage-limit strip](thread-view.md#usage-limit-strip); maintainer
decision, 2026-11-26).

The Usage destination opens local provider history by default when that host
supports it. Its sources are named for what a person reads: **Spending** is the
providers' own history on this computer, with cost. **Requests** shows the
requests and tokens Octant counted itself. **Turn health** shows how turns went.
In Settings the three are the page's parts, each with its own tools at the end of
the page's bar, and each opens on its figures in columns parted by room, on an
880px column. The last column holds what is
left of the plan where a provider has reported it: the account closest to
running out, a meter for each window, from the reading the app already has.
Spending and Requests stay separate. Requests and Turn health cover every
Project on the computer and the threads with No Project, and their filters offer
each of them by name. Their totals are never added. Spending
opens on Tokens when no model used in the period has a price Octant knows, and
says once that the cost is unknown. A measure the person picks stays. The
chart's heading then offers **See plan limits**, which such an account is billed
by, and a figure no provider reported says "Not reported" and never leads. How
exact the Requests totals are is said in words ("13 exact · 1 estimated"), and
nothing is said when every request was exact, which the mark beside the figures
explains. Requests' filters read their empty value as **Any provider**, **Any
model**, **Any computer**. A period change replaces the query, cancels the
previous read, and cannot render a late result under the new period. A refresh
keeps the previous reading visible. Resumable imports continue in bounded
batches; read errors and hard limits remain visibly partial.

Under **Requests**, **Threads** shows [each thread's
readings](provider-usage.md#context-and-usage-accounting) in a table, with
**Show turns** and **Hide turns**. Turn costs distinguish estimates from
provider reports.

The usage records open on requests, input, output, and how the tokens were
counted (**Exact**, **Estimated**, **Corrected later**, **Out of date**, **Not
counted**; the filter **Token count** uses the same words, and a kind of request
is named in words too). A thread nothing was counted for says so across its row,
and that it failed when it did; one missing figure is a dash. **Tokens a day**
draws a column of dots for each day, week or running total, above the same
readings in a table. A missing report leaves a gap marked **No report**. A
reported zero is a reading and keeps its mark. Every count on the Usage pages is
written in one form. The thread table shares readings with Thread info. Input
cache hit, speed, and first token are columns when measured. Opening a row lists
that thread's turns. Reasoning, cache, execution time, and latency are in
Operational details.

**Provider limits** is the third choice (`Limits`) beside `Cost` and `Tokens`
under Spending, where a period does not apply, and pools a provider's accounts
across this computer and directly paired computers that share their readings
with this window. The **Environments** menu chooses which computers to show. The
same sign-in on two computers counts twice because Octant does not match account
identities across computers. A disconnected computer keeps its last reading
marked **Stale** while the view is open. A missing reading is **Unavailable**.
Refused access clears the computer's reading.

Each limit is one row in the same four places: its name, a
[meter](../../DESIGN.md#figures-meters-and-charts) of what is left, that share
in words, and when it resets, with the full date in the tooltip. Account, model,
and provider-instance scopes remain distinct. An elapsed reset shows Awaiting
updated limits until a fresh reading arrives; it never implies refilled
capacity. On Usage each provider's heading ends with the reading closest to
running out, naming that window (and the account, where accounts pool; never an
average), with an arrow when spending is ahead of or behind an even pace over
the window. A line through the meter marks where even spending would be now (on
a meter of what is left, the elapsed share measured from the full end), and
under it stands whether the share left lasts until the reset or runs out about
when, at the pace up to the reading. The forecast uses only the used share, the
window's length as its name states it, its reset time and when it was read. A
window with no reset, or whose length is not named (monthly, overage, request
and token buckets), shows neither; a spent window and the first twentieth of a
window get no forecast; and a reading kept after a failed refresh, whether the
host reported the failure or the refresh request itself failed, gets only the
line. The forecast works from the unrounded share; only what is shown is rounded
down. A window the provider flags exhausted while extra usage is still allowed
(pay as you go, overage) reads 0% left and is not called a limit reached. When
the provider stops an account and flags every window, the headline names the
window with the least left, and says No window reported full when each still has
a share. No plan size, vendor usage endpoint or credential is involved.

A provider with more than one account on this computer reads as one: each limit
window has a row for every account in it, ordered by which refills first. There
is no averaged share, since Octant does not know each account's plan size; an
account with no reading for a window, including one that has not reported yet,
is labelled No reading, never zero, and is not listed again under Not reporting
limits; an account the provider says is spent says Limit reached, keeping the
share a window still reports under it ("60% of this window left"), since Codex
flags the account rather than the window that ran out; a reading whose reset
passed says Awaiting updated limits; and the heading says each account is
counted on its own, because Octant has no account identity to tell that two
entries are one account. A provider pools only when it has a window to draw, so
an account that reports only an account-wide limit keeps its own row and
warning. Only accounts of one service pool: Claude Code, Codex, OpenCode, Devin
and Mistral Vibe. Two OpenAI-compatible, Anthropic-compatible or Azure Foundry
endpoints keep their own rows, since one protocol is often two services with
their own quotas. Each account's full reading sits behind **Each account**.

Settings › Usage leads with Spending. Its preferences stand below, in
**Preferences**, shown under Spending alone (under Requests where the host has
no Spending), since they govern what happens when spending meets a limit; a
search that lands on one opens Spending. Turn health names its time zone.
Requests says when its figures were read (**Updated 4m ago**, the full date in
the tooltip) and has an **Export** menu (CSV, JSON). **Delete usage data** has
one word for one act: its buttons, their questions and their answers all say
Delete. Filters that match nothing keep the filters where they stand and say
**No usage matches.**, with **Clear filters**. A dated reading (Provider limits'
last update, Octant health's peaks) uses the short date, the full date in the
tooltip. History has the total, the provider list and a daily chart. A period
with no recorded request says so once, as one line (**No usage in this
period.**) in place of the figures and the breakdown, with Source coverage
kept below it; where no provider with a history on this computer is set up, it
offers **Open Providers & Models**, since that is what would change it. A read
that failed with nothing to show says so once (**History could not be read.**)
with its own **Try again**, and no total, tiles or empty breakdown under it. An
estimate is always labelled as one. Each provider's row says its name, the
chosen measure, its session count, its share and the other measure.

Show how many distinct days have reports and the first and last such dates. The
plot reserves each calendar day of the returned range in its viewing time zone.
A run of days nobody reported is marked and named **No report**, apart from a
reported zero. The total and each figure that cannot be given is left out, not
shown as Unavailable, while there is anything else to read. A reported zero is a
reading, and an unpriced record reads **Unavailable** under Cost. Each day is
one bar, stacked by provider in a fixed order, so the day's sum is seen. A day
is a reported zero only when every provider that reported gave zero. When a
request that day has no price, the day's cost is only partly known, also where
its provider has a figure for the rest: the bar shows that a part is missing,
and the legend, the day's reading and the figure in the chart's table say **Some
costs unknown**. Only a missing price is unknown: a provider whose cost is of
the kind not chosen under Cost source reads **Recorded cost only** or **Estimate
only**, with nothing drawn for it. A part takes its provider's own hue and can
be told from every other provider's on every bundled theme, with red-green
colour blindness too, since any two can meet ([Colour
roles](../../DESIGN.md#colour-roles-and-surfaces)). Providers without a colour
of their own share one part, named **Other** when there are several. Under Mono,
increased contrast and forced colours the parts differ in ink or in a check, the
same for a provider in every period. The scale covers the largest
day. A figure or cost under a cent keeps enough digits to distinguish it from
zero. Pointing at a day or focusing it shows its readings, and the plot never
moves for it. The plot is one tab stop. The arrow keys, Home and End move
between days, Escape closes the readout, and each day's mark is named with its
readings.

The figures hold processed tokens, input cache hit rate and estimated cache
savings, and **Tokens by type** alone splits the total into input, cache read,
cache write and output, so no figure stands twice under two names. Input already
includes cache reads and writes, so input no request measured by type is its own
part (Input not broken down); a type nobody measured reads Unavailable, and a
partly measured one says how many requests measured it. There is no cost split
by type: the history has one cost per request, not one per token type.

Model and Day breakdowns are read-only tables, with models ordered by the
selected measure and named in words. The chart's readings are also a table that
can be opened. Unknown prices and missing quota measurements are unavailable,
never zero. API estimates, provider-recorded costs, pricing revisions, and
measured-record coverage remain distinguishable.

Each source's bar has a mark that says what it counts, since the three figures for
the same work differ, and inside Requests the thread table and Top consumers
each say how they add up. Other explanations open on hover or a press: that
costs are in USD and are not a subscription invoice, and what provider limits
include. A state of the read itself (reading, failed, incomplete, no source) and
the count of unpriced requests stay on the page.

Turn health is the third source, offered when the host answers turn diagnostics.
It reads how turns went across every provider and mode ([architecture: reading
how turns went](provider-usage.md#context-and-usage-accounting)) and has its own
Range (24 hours to all recorded turns) in the bar, with Mode, Provider and
Trend-by behind **Filters**, which says how many are on. It leads with typical
output speed, typical wait for the first token, finished share and failed turns.
**More turn metrics** shows turn count, stopped turns, turns cut at the output
limit, tool failure rate, slow first token, typical and slow turn length,
retries, provider-reported cost and likely cache misses. For a bounded range
each reading shows its change against the same span before, toned by which way
is good. The charts have hover readings and a table. They cover **Turns a day**
(finished, stopped and failed, by day or hour; a stop is a person's own choice
and is never drawn as a failure); **Day by day** (typical first token, typical
speed and the share that failed or stopped, each on its own scale); Model
comparison (typical and p95 first token and speed, as ranked rows with their
figures); and What fails most (failed turns by cause, failing tools): a failing
tool is ranked by the share of its calls that failed. A tool is named as a
thread names it, never by the name its server gives it, in the tables too. A
figure's change is shown only beside the reading whose span it was measured
against. The details are: Turn health by model with p50 and p95 first-token,
speed, and turn length, its rarer figures (input cache hit, tool failures,
retries, likely misses, cost); **Every day in a table** with every bucket's
turns, failures, stops, tool failures, retries, first token, and speed; Failures
by cause with the newest redacted message; Tools, most failures first; Retries,
limits, and waits; Turns to investigate, whose Open button leaves Usage for that
thread; Likely prompt-cache misses, worded as a likelihood; and Octant health, a
restart note with **Show as charts** (memory in use, event-loop stalls, longest
stall, slow database statements, request p95, database size, each with its peak
and when, or the reading under the pointer) and **Show as a table**, both closed
at first. A figure no turn measured is left out or reads Unavailable, never
zero. A range with no turns says so. **Copy** takes the whole report as JSON for
offline analysis. Whatever a table cuts is whole in its tooltip, and a table too
wide for the window scrolls inside its group, never the page. Every Usage table,
chart and drill-down names a model in words, as the composer names one no
catalogue has described ("atlas-large" reads "Atlas Large"), with the id in its
tooltip. The Model filter takes the id. A note every turn of a thread shares (as
"Speed was not measured") is said once under its turns, not under each.

The following canonical map applies to the Usage flow and its Settings entry:

| Capability      | Canonical owner                                                             | Source of truth                                 | Allowed variants                                                                | Verification                                 |
| --------------- | --------------------------------------------------------------------------- | ----------------------------------------------- | ------------------------------------------------------------------------------- | -------------------------------------------- |
| Table Selection | UsageWorkspace, ProviderUsageHistoryWorkspace, and TurnDiagnosticsWorkspace | Usage contracts and this document               | Read-only model/day/detail tables; no bulk selection                            | Usage component tests and narrow rendered QA |
| Select/Listbox  | OctantSelectField and OctantToggleGroup                                     | Shared UI adapters                              | Select fields for filters, period and measure; tabs for the source              | Shared-control and Usage interaction tests   |
| Date            | ProviderUsageHistoryWorkspace period controls                               | LocalUsageHistoryRequest                        | Last 24 hours, 7, 30, and 90 days; explicit viewing timezone                    | Range and stale-response tests               |
| Form            | UsageDashboard filters and shared field adapters                            | UsageQueryFilter                                | App-owned validation; retained filter values                                    | UsageDashboard tests                         |
| Scrollbar       | Usage workspace viewport and table scroll regions                           | usageWorkspace.css and providerUsageHistory.css | One page scroller; horizontal table overflow and disclosed chart-data scrolling | Narrow viewport and keyboard QA              |
| Toast           | Inline usage status and error regions                                       | Query and provider-limit state                  | Retained stale readings and inline recovery; no critical toast-only feedback    | Failure, refresh, and client-switch tests    |
| CRUD            | UsageDashboard in Settings                                                  | Usage client and retention/export contracts     | Main Usage is read-only; retention and export stay in Settings                  | Existing usage action tests                  |

## Web search

Web search, on Settings › Integrations, follows [Web search backends and data
policy](web-search-backends.md#settings). The data policy is a select of the
four policies; each backend has its address, the two statements (a statement the
vendor's terms do not offer is shown disabled with the terms), where the terms
were read from, its key field for a kind that takes one, and Move up, Move down,
and Remove; and its state as the host reports it (Ready, Needs key, Held back
until you state what the policy asks for, Off, or Not saved). Each change is
saved as it is made, and a refusal puts the saved list back with the host's
reason. A wrong address in **Add a search service** is said under its own field
and keeps what was typed. A key is asked for only once the list holding its
entry is saved; it goes to the host's credential store and the field empties.
The SearXNG address stands here alone: a link to its old row opens this page,
and a save of the text thread settings carries the stored address unchanged. The page says the policy
covers only its backends: a provider's own search and a key provider's own web
search and fetch are not locked by it.

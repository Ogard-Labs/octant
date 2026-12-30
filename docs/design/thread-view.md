# Thread view

How a thread reads in Chat, Work, and Code: the turn header, the transcript, what a turn shows of its work, the composer's thread-specific parts, and the controls that sit beside it. The shared composer shape and row are in [DESIGN.md: Composer row](../../DESIGN.md#composer-row); behavior of panes and tools is in [Workspace](workspace.md).

## Turn header

A reply in Chat, Work, and Code opens with a header only when the turn needs
one: it waits, it failed or it was stopped. The header is the
[state table](../../DESIGN.md#colour-roles-and-surfaces)'s mark and word
(Input, Permission, Waiting, Limited, Failed with the host's sanitized reason
on the line below, in the secondary ink: the status word alone carries the
outcome's colour). A completed turn has no header; who answered, when and for
how long is the reply's [foot line](#reply-actions). A model is named at the
head of a turn only when it changed, in the "Model switch" or "Context handoff"
line that already stands there. A turn held on the person says what the card above the composer
asks, **Input** or **Permission**, with that mark in the held tone, as its
sidebar row and the title's chip do; Code's waiting line says the same. A turn
held by a usage limit says **Limited**. A turn whose agent went away, or whose
provider would not go on with it, is over and says **Failed**, never Waiting:
the line below says what happened, that files may be half changed where they
may be, and how to go on ([When an agent goes
away](thread-lifecycle.md#when-an-agent-goes-away)). While a turn runs and has a start time, the header holds no status;
the turn instead ends with its live line, "Working · 12s · Read", under its
reply and task list (maintainer decision, 2026-11-24), so the line stays beside
the newest content however long the turn grows. In the header it scrolled away
with the top of a long turn. Its spinner and **Working** take the in-progress
blue, the clock and the step stay in the meta ink, and it stands 12px clear of
the reply above, so it reads as the turn's state and not as the reply's last line. The clock counts from the turn's own start (not from when the row
mounted) once a second in tabular digits, so a tick moves nothing and the step
moves only when the clock gains a place (10s, 1m 00s): a fixed width for the
longest form left a wide blank before the step all turn ("14s · bun run
test", 2026-11-29); the step is the title of the newest running tool, left out when
none runs (a reply that spoke before a tool ran still names it), and clips to an ellipsis. The live
region holds the step alone, so a change of step is announced politely and the
clock is never read; the timer stops when the turn settles and when the row
unmounts. A turn held on the person keeps its status in the header and draws no live
line, though the provider may still count it as running. `TurnLiveLine` beside `TurnHeader` draws it, and the header and the line
ask the same question, so exactly one of them shows a running turn's status.

In Code, when the newest running tool is a visible command, its disclosure
carries the one spinner and the turn's elapsed time. The step still has a
polite announcement. At Answers only, the live line carries it while the
command is hidden. Once the command finishes, its recorded result and call
duration stay in the disclosure and an ongoing turn returns to its live line.

The thread's last turn, when it failed or was cut off, ends with **Edit and
resend**: the message goes back to the composer, before anything already written
there, and nothing is sent until the person sends it, since the turn may have done
part of the work. When the account stopped the turn (a billing problem, or no
sign-in), **Provider settings** stands before it, because sending again would meet
the same answer; a server's checkout has no such button, since its providers are
set up on the server. Chat offers **Retry** instead, beside **Copy support
reference**, on the turn's newest attempt only, and a usage limit its own notice.
A failure with no reason says that none was given. A turn whose agent program
ended under it says that the agent stopped before it finished and that the work
already done is still there.
The line over the transcript that says what a Code turn waits on stays away when
it would only repeat the header's word.

A finished turn's duration ("Worked for 1m 5s") is drawn once, in the reply's
foot line, never in the header or the fold's summary. A line narrower than
380px leaves it out: at a phone's width the model's name, the time and the
actions already take the line, and the duration would cut the name to a few
letters or to nothing. A finished duration
leaves out what is zero and what no longer matters: 37s, 1m 5s, 2m, 12m,
1h 5m. `TurnHeader` in `apps/web/src/transcript/` is the one
recipe; a mode maps its own lifecycle onto its vocabulary and adds nothing of
its own.

A turn the person stopped reads "You stopped this turn" in the meta ink, with
no icon and no colour: a stop is the person's own choice, and a red cross with
"Cancelled" read as a fault. It reads so also when the agent had begun to
answer: the turn carries the person's request to stop it (`stopRequested`), and
nothing is read from the reply. Code drops the host's stop sentence ("Code turn
was cancelled.") from the reply under it, so the stop is said once: the composer's
pill says nothing of it but what the host could not finish, such as the end of
a reply it could not save. The message stands in the transcript over the reply it
got, so it does not come back to the composer. Only the person's own Stop reads
so, on this computer or a device of theirs. In Code, a turn that an agent or the
host stopped gives its own reason, as any interrupted turn does: "Octant, an
agent or another computer stopped this turn." A tool call
the stop ended reads "Stopped" in the meta ink where its mark would stand
(after its timing, "· stopped"), stays closed, and never counts as a failed
call.

## Strict notice

When a provider launch was Strict, the host journals what Strict kept for it,
and the turn shows one quiet note above its reply in Code and Work: "Strict
kept: Octant's sandbox, protected files, a fixed environment, …". The words
come from the protections the host applied to that launch (its runtime
family, and whether it ran in Octant's sandbox), never from the level alone.
The note shows on the first Strict launch in a thread and again only when what
Strict kept differs from the turn before, so a thread says it once per change
rather than on every turn; a launch outside Strict shows nothing. It is the
same meta-ink note as a provider handoff's (`role="note"`), not a page banner
or a card. `strictKeptSentence` in `@octant/domain` is the one wording.

## Archived thread

An archived Chat, Work or Code thread opens to be read with one neutral
message in its composer's pill: "This thread is archived." with
**Restore** (maintainer request, 2026-12-19). The pill
([DESIGN.md: The composer's pill](../../DESIGN.md#the-composers-pill)) stands
outside the stack of cards that ask, because it asks nothing. The composer
stays readable, its message box takes nothing and says "Restore this thread to
send a message.", and sending waits until the thread is restored. A thread
archived while it asked says "Archived while waiting for your answer.", and its question's card returns with Restore. That holds
for a question the provider asked. Archiving withdraws what Octant itself asked, so nothing is left to answer: the thread
only says it is archived, and the notice after Archive says the question was withdrawn. Restore sends the thread's own mode's lifecycle command
with `active`; once the host accepts it the message goes, the thread is back in
its list and the composer works, and the person may Undo it for five seconds
([Workspace: Undo](workspace.md#thread-visibility-and-completion)). A refusal
is said in the same pill and leaves the message.
Restore goes to the window's own host, so another computer's thread shows the
message without it.
While the thread is archived this message stands alone: a settled thread's
line, a Work task's "This thread is marked Done." line and a Code thread's
cleaned-up line below appear once it is restored.

## Cleaned-up worktree

When the host has removed a Code thread's managed worktree folder to save space
(or an interrupted cleanup or restore left it that way), the thread view says so
in its composer's pill, in the settled thread's wording family: "This thread's worktree was cleaned up to save space. The branch and the
thread are kept, and the thread takes no new turn until the worktree is
restored." (`cleanedUpWorktreeSentence` in `@octant/domain`, with its two
variants for a cleanup or a restore still under way). It carries
**Restore worktree**, which asks the host's existing restore route and then
reads the thread again; the message goes with the host's answer, even when that
read fails and waits for the next refresh, and a worktree another window already
restored counts as back. That answer belongs to the thread and to the cleanup it
answered: moving to another thread while a restore runs never hides that
thread's message, and a later cleanup of the same thread shows it again. A refusal, such as a branch that moved, is a
second message (naming what to do where waiting would not help) and the first
stays; a warning that the host handed the folder back with some files missing
stays after it is gone, until dismissed. An open thread reads
its cleanup standing again on the navigation refresh, so the message appears when
a cleanup happens under it and goes when another window restores it. Sending is held while it shows: the
send button is disabled, Enter sends nothing, and the draft stays. The files and
terminal surfaces of that thread say the same in place of "This checkout can't
be read" and do not offer to move the thread to the Project's checkout. The host
answers a send, a queued message or a wake-up that fires for such a thread with
the same sentence. A window on this computer or a device the host's own person
paired gets the button, a paired browser's over its session; an unproved or restricted device reads the sentence
without it. `cleanedUpWorktreeNotice` in `apps/web/src/composer/` is the one
recipe, and `CheckoutThreadView.worktreeCleanup` is what the host reports.

## Context handoffs

When a thread changes provider, moves to another account, switches models, or
starts a new session from a fork, branch, or rewind, Chat, Work, and Code draw
one shared boundary, `TranscriptHandoff` in `apps/web/src/transcript/`: a
full-width hairline (`OctantSeparatorWithLabel`) with a 12px transition icon,
the boundary label (**Context handoff**, **Model switch**, **Forked context**,
**Branched context**, or **Rewound context**), and when the provider or model
changed, the source and target models joined by a 12px arrow with their
provider marks (`ProviderGlyph` at 14px; one mark on a same-provider model
switch, both marks when switching providers or accounts, and account names
beside the model when the two ends are accounts of one provider, which wear
the same mark, or share one model name). Across turns, the
boundary sits ahead of the next user message so it marks the handoff between
the previous reply and the prompt sent to the new provider; within a single
Chat turn's retry onto another provider or model, it sits ahead of that
attempt. Whenever the host recorded a handoff, its disclosure sentence sits
centred in meta ink (`role="note"`, no card or banner) directly beneath the
hairline, naming what carried over, every omission, any outside-content mark,
and what stayed behind. Where that sentence names an account it names it as
the route above it does (`handoffEndpointLabel`), from every account set up on
the computer and not only the ones the picker offers: under a route that named
a signed-out account, the sentence read that account's raw id. The phone draws the same boundary and disclosure across
Chat, Work, and Code (`TranscriptHandoffDivider` in `apps/mobile/src/ui/`). An
end that names its account is drawn there as two names, the account and then
the model, and takes a row of its own when it must, so a long account name is
cut before the model: cut as one line at the width of a model name, a move
between two accounts on different models read the same at both ends and hid
the model change. An end the picker leaves out takes its model's name from
another account of the same provider, which lists the same models. A model
nobody names, or that an endpoint gives only an id for, reads the same in the
composer, in the line under a reply and at a handoff: the id as words
("claude-opus-5-5" is Claude Opus 5.5; `modelName` in
`apps/web/src/providers/providerModelLabel.ts`). Two endpoints
or added ACP agents that only share a driver are not accounts of one provider
(`providerInstancesAreAccounts` in `packages/domain`), so one never names the
other's model: the same model id there is a different model.

Before a message that will start a new session
([Provider sessions: Stop reasons](provider-sessions.md#stop-reasons) says
when), the composer draws the same boundary at the head of its frame, at the
foot of the conversation where the recorded one will stand once the message is
sent: the hairline, **Context handoff** (**Branched context** for a Chat branch
and **Forked context** for a Work fork that has run no turn of its own, the
label the host then records; a Code fork that has run none draws **Forked
context** when it is pointed at another provider, account or model than its
source's last reply, since the reply it shows ran in the source's session)
and, when the provider or model differs, the route
from where the conversation is held to the selection. One sentence sits under
it in meta ink: "Your next message starts a new session.
Recent messages go as text; hidden reasoning and the previous session do not
carry over." (for a branch, "The branched conversation goes as text; hidden
reasoning and the original session do not carry over."; for a fork, "The
forked conversation goes as text; hidden reasoning and the source's session do
not carry over."). A move to another account of a provider whose session can
be copied between accounts (Claude Code; `providerCopiesSessionBetweenAccounts`
in `packages/domain` mirrors the drivers) says instead "Your next message
continues on the new account. The provider's own session is copied there when
it can be; otherwise recent messages go as text.": the host copies the session
on that turn and only then knows whether it could
([Provider registry: Move to account](provider-registry.md#driver-policy-catalog-and-accounts)),
so the sentence promises neither outcome, and the recorded boundary then says
which happened. The two ends are read from every account set up on the
computer the thread runs on, not only the ones the picker offers and never
from another computer's list: an account that is signed out or turned off
still gives up its session to the move, and the route still names it. Every
other move keeps the text sentence: from an account that is no longer set up,
since the host has nothing to copy from it; between two accounts of any other
provider, or two agents that only share a driver, since the host never tries a
copy there (said of Codex, the sentence promised one the host does not make);
for a branch or fork that has run no turn of its own, which has no session
to copy; for a thread rewound since its last turn, whose session still holds
the removed turns and is neither resumed nor copied (Chat reads the rewound
tail turn; the Work and Code hosts say it on the newest page they answer,
`rewoundSinceLatestTurn` and `rewoundAfterSession`); for a Chat or Work thread
whose last turn was itself to hand the conversation over and stopped, since
its session may hold less than the thread, or stopped before its session
started, as after a failed sign-in; for a Work thread whose last turn ran in
another folder or binding than the next will, and a Code thread moved into
its own worktree, whose session stays with the folder it ran in; and for a
Code thread in a Project on a server, whose session is
there and out of reach of the copy between this computer's account folders.
The Move to account dialog draws the same line
([Provider registry: Move to account](provider-registry.md#driver-policy-catalog-and-accounts)),
and promises a copy only when the session is held by another account of the
target's provider: after a reply that ran on Codex, a thread pointed at one
Claude Code account has no Claude Code session to take to the next. Where a
listed account already holds the session the next message would take up (the
thread was pointed elsewhere and has run no turn since), the dialog names it
and says the next message continues there with nothing handed over: called a
new session started from text, the way back from a move made by mistake read
as one that loses the session.
The route names
both ends, so the sentence does not repeat them. It is not one of the pill's messages: a card
there read as a warning about a choice the person had just made on purpose
(maintainer request, 2026-12-07). A polite live region of the composer's own,
which is in the page before the boundary appears and describes the prompt
while one is pending, says the route
and the sentence, so assistive technology hears them when the boundary appears
and again when the prompt takes focus; the drawn boundary is hidden from it,
so nothing is read twice. (As a `role="status"` mounted together
with its text, the sentence was not announced by every screen reader; said
inside the prompt's own status region, which is read whole on every change, it
was heard again each time that region's line changed, as from "Enter a message
before sending." to "Ready to send.".) It
stands above the composer's queue and pill, 16px clear of what
follows. It goes when the next turn is recorded on the new session, or when
the selection returns to the session's provider. Code hides it while the
provider change is being saved and while a turn runs, Work while a turn
runs, a message is being sent or the task is locked as Done, and Chat while
the message just sent has no turn yet: the message above it is then the one
crossing the boundary, not the next one. In Code the session's provider moves
only once the switching turn's handoff is journaled, so the boundary returns
if that turn stops before its session started. In Chat and Work the stopped
turn already ran on the selected provider, so its recorded handoff brings the
boundary back: the session may never have received that handoff, the host
makes it again on the next message, and the boundary is drawn from the
recorded source of a switch, or as **Branched context** or **Forked context**
again for a branch's or fork's first turn. It is not drawn again while that
turn is still going (queued, streaming, or parked and holding the thread): the
host records the handoff when it creates the turn, and under a reply still
streaming the sentence would be false as soon as the reply finishes. A Chat thread that routes its
turns through a model pool draws none: the pool picks each turn's provider
when the message is sent and leaves the thread's own unchanged, so nothing
says beforehand whether the next turn changes hands; the recorded boundary
still marks one that did. The one thing known ahead is a pooled branch that
has run no turn of its own, when every model in the pool keeps a session of
its own: its first message starts a new session whichever is picked, so
**Branched context** still stands there, without a route.

## Loop and stall notices

Outside Strict, neither a repeated-tool loop (6 identical consecutive calls)
nor silence past the stalled-turn limit stops the turn. Instead, the host
journals `turn-loop-noticed` (tool name and count) or `turn-stall-noticed`,
and the turn shows one quiet meta-ink line (`role="note"`,
`TurnLoopStallNotice` in `apps/web/src/transcript/`, styled like
`OutputLimitNote` with no card or banner) with an inline **Stop** button while
the turn runs. Once the turn settles, **Stop** disappears and the quiet line
stays as the record. Under Strict, a 6-call loop stops the turn, journals
`turn-loop-stopped`, shows one quiet line without **Stop**, and leaves the
thread ready to accept the next message straight away. `turnLoopNoticeSentence`
and `turnStallNoticeSentence` in `@octant/domain` are the shared wordings.

## Server sign-in

When an MCP server the thread's next turn would get needs a sign-in, the
composer's pill says so, in Chat, Work and Code alike:
"{server} needs sign-in", one sentence, **Sign in** and a cross. Sign in opens
the pill's popover on the sign-in control Settings uses. The person finishes
there, with no visit to Settings; on a device the
host's own person paired, the control shows the address field once the host says
the attempt can be finished that way.

- Which servers count is the host's answer, never the window's
  ([Architecture: extensions and skills](../architecture.md#extensions-and-skills)):
  one pinned to the thread's Project, one selected with `@` in the composer, or one
  a queued message carries. In Chat the latest turn's selections count too, since
  Retry and Regenerate send them again (a rewound turn does not count), and in Work
  those of a turn waiting on a scheduled resume. A queued message counts until it
  starts running. An `@` name the composer refuses counts when the thread could
  use that server: one failed connection makes the composer refuse it, and signing
  in selects that server's names again, leaving the names of a server still
  waiting as they are. A server the person has switched off, not trusted, or not chosen for
  this thread is never named, whatever state it is in.
- A read-only thread, and a device that may not sign in, show nothing and ask
  nothing.
- The message goes when the server is signed in (here, in Settings or on another
  device), when it is switched off, unpinned or taken out of the composer. A
  sign-in finished here says "Signed in to {server}" for a moment on the quiet
  line. A read that could not reach the host keeps it, and closing the popover
  keeps what was typed, so a half-pasted address is not lost.
- Dismiss hides it in this thread until the window closes, or until the thread
  stops waiting on that sign-in (the server is signed in, or no longer chosen) and
  then waits on it again. Dismissing changes nothing on the host; Settings › Skills
  & Extensions still lists the server.
- A server whose app registration is missing is named too, and Client setup opens
  from the popover. Registering an app is not a sign-in: a client secret is chosen
  from a linked password manager in Settings on the host, and the form says so.
- It is announced politely, not as an alert, because it waits on no running work.

## Reply actions

A finished reply (completed, failed, interrupted or cancelled) ends with one
foot line, `TurnActions` in `apps/web/src/transcript/`, the same in Chat, Work
and Code (maintainer decision, 2026-12-23). It reads from the left, parted by
middle dots, on a 28px row in the meta ink:

- the provider's 14px mark and the model's name, as the picker names it, when
  the turn recorded who answered (the account is in its title);
- the time: a clock time today and the date and time older, with the full date
  in its title;
- how long a completed turn took.

These words show on every finished reply. A part the turn did not record is
left out. The model's name is the one part that shortens, and in a line under
380px wide the duration goes so the name keeps its room.

The actions stand at the line's end: Copy, Fork from here (where the thread can
fork), Read aloud (only where speech is available; a reply longer than one
synthesis request, 4,096 characters, is read in pieces, in order), Regenerate
(where the host supports it) and the turn's More actions, 16px ghost icons in
the meta ink. The line always keeps their room, so showing them moves nothing:
the thread's last reply keeps them visible at rest, an older reply fades them
up gently on hover or keyboard focus (with no motion under reduced motion), and
touch and increased contrast always show them (the phone keeps them to the last
reply; see [Message actions](#message-actions)). A reply still working has no
line. A failed or interrupted reply shows its time (its last update, or its
start when none is journaled yet) and no duration. Fork also stays in a turn's
"…" menu.

## Transcript

Threads with a folder or checkout show Project hook results near the end of
the conversation. Each row names the hook and reports the outcome, with expandable
redacted output and the standing of any follow-up. The local thread can also
start a configured manual check. Paired devices read the results.
See [Workspace: Project hooks](workspace.md#project-hooks).

Every thread uses the shared styles in `octant.css` and the reply styles in
`conversation.css`. Each workspace controls placement only. The scroll
frame (`transcript-scroll`) keeps 20px between rows. It grows from nothing (`flex: 1 1 0%`), never from the height of
what it holds, so the cards that ask above the composer keep their own height
above a transcript of any length: sized from its content, a long transcript
squeezed the permission card to its heading, 98px of 178 in the running app
and one word in the packaged one. The rule is on the shared frame because a
mode's own rule for the same element won only where its stylesheet loaded
later. The row under a message (the time and Copy) shows only on hover. It
keeps its 28px so nothing moves when it appears, and stands in the space
between rows rather than adding to it when it ends its turn: added to it, a
message stood 56px above its reply (maintainer request, 2026-11-30). It gives
20 of its 28px up. A reply's foot line is read at rest, so an older reply's
line gives up only the 8px its row holds over its words, one shared rule for
every mode. A message's and a reply's More actions
stands at the end of that foot row, outside
the bubble at every width: at the turn's top corner it lay inside the bubble,
and above a reply that opened with a Canvas card it floated on a line of its
own. A running reply has no foot row, so there it stands at the end of the
Working line, or under the reply where no such line shows. The top corner is
only for a reply with a header, since without one the first line of text runs
into it. A Canvas card in a reply keeps 24px above the text that follows it. The frame fades the first and last
12px. Where a translucent composer follows directly, the lower fade continues
across the 24px gap and 64px under the prompt. Only 18% of the ink reaches
the glass edge, so even unblurred text stays faint. An equal increase in bottom
padding preserves the last row's position, and scroll padding keeps keyboard
targets clear of the composer. The transcript stops above requests, queues,
handoffs, visible progress and notices. The find bar sits below the top fade.
The fade also dims the scrollbar thumb at the two extremes, which is accepted. A person's message is a right-aligned bubble (`turn-user`,
`bubble`: 75% of the control colour over the page, no hairline, `--oct-radius-md`, no shadow) with its time beneath
it (`turn-time`: detail size, muted, right edge), and carries 12px more air
above it than the reply before it. Unambiguous inline prompt tokens in a sent
message (`/command`, `@file`, and `$skill`) render as soft semantic-tinted
inline spans (`--oct-accent-tint` for commands and file mentions,
`--oct-skill-tint` for skills; neutral fill under Mono) while keeping the
journal text verbatim and leaving URLs, Unix paths, email addresses, and
currency amounts as plain text. A reply (`turn-agent`) is bare prose at the
transcript size. Paragraphs, list items and the person's message use 1.6
leading rounded to whole pixels (24px at Medium). Tables retain their tighter
line ([DESIGN.md: Type](../../DESIGN.md#type)), with no card of its own: only the work a turn
produced is boxed, and expanded tool-call disclosures stay borderless along a
left hairline guide rather than stacking grey boxes inside the transcript. In
Code, the edited-files summary card (`CheckoutTurnChangedFilesCard`) shows a
file-type glyph beside each path (matching the Files explorer hues under Colour
and muted ink under Mono), right-aligned tabular `+N −M` totals, and inline
header actions (**Undo** when the turn's checkout checkpoint can be restored,
confirming before overwriting files, and **Review** to open the turn's diff). Over the application ground, the conversation supplies one quiet,
continuous reading veil: the page's colour, edge to edge over the whole pane
with no band behind the text column (maintainer request, 2026-12-07) and as thin as the
ground lets its text read ([how thick](application-ground.md)), so the
ground stays quiet behind the transcript. The pane's header row lies on it
too. Replies remain bare prose, including on translucent
workspaces; a person's bubble keeps 84% of its fill over the ground, and the composer
its tint. The veil is the page's colour, with the window opaque and under Glass
alike, so the ground needs no step-down there while a
thread is on screen. It has no blur. A split that holds a tool pane keeps the solid pane
fill under the stage. Reduced transparency and increased contrast keep the
reading background opaque: the veil's keep is 100% and the pane's own fill stays under
the thread. The rules a ground follows, under the sidebar included, are in
[Application ground](application-ground.md).

In rendered Markdown, including replies, pull requests, issue descriptions,
table cells and emphasis, paired line counts such as
`+112/−23` and `+7 -2` show additions in green and deletions in red. The signs,
digits and separator stay as written. A single signed number, a path, a link
label and code keep their own formatting. Pull request and issue references
use the [same state colours as their cards](workspace-presentation.md#pull-requests-and-issues).

The follow-up composer has 24px of space above it outside the transcript
scroll frame, so a reply never touches the input. Tables, code blocks and the
cards a turn ends with (the files it changed, the finished receipt) run the
column's width, which is the reading width the person chose, and end on the same
edge as the divider, the bubble and the composer. Running text (paragraphs,
lists, quotes and headings) keeps a measure inside that column, so a wide column
never makes a line too long to read, and the measure follows the same setting:
640px at Narrow, 700px at Medium and 840px at Wide (`--oct-thread-prose` beside
`--oct-thread-measure`; maintainer decision, 2026-12-23). One fixed cap for
every width would leave the setting moving only tables. Markdown headings inside it are headings on
the reading scale (22/18/16/15 at the default transcript size, weight 600,
24px above and 12px below). Lists sit 4px apart. Table headers use strong
ink and semibold type. The first and last cells align with the text column.
Inline issue state and fenced code follow the transcript size even when
interface text is enlarged. A fenced block has a header at least 32px tall
naming the language with a ghost copy control that grows with its label,
then mono one step below the reply on the application ground, in the Files editor's syntax
colours: the block draws plain, and colours once the editor's engine has
loaded, which it does on the first fenced block with a language and never with
the window; a language the editor does not know, or an engine that fails to
load, stays plain. A block narrower than 480px wraps its long lines instead
of scrolling sideways: beside a side panel the column cut the first line
mid-word behind a sideways bar. A wider block scrolls sideways inside its box
and keeps the code's shape (wrapping under 680px broke a 900px window's code
into lines its author never wrote). Where a line runs past the block's edge the
last 32px fade, so a cut line reads as a line that goes on; the fade leaves
when the block is scrolled to that end, and increased contrast and forced
colours draw none. The phone follows the same width. Tool summaries have 4px above and 12px below the group.
Their interface type scales independently of the transcript. Tool rows are
28px each, the name at the meta size and the state at the right as a 16px
mark (spinner, check, cross), indented together and parted by their height
alone. While a card above the composer holds the turn on the person, an
unfinished call shows the ask's own mark (the question mark or the shield) in
the held tone with no running clock, and a Code turn
with no reply yet shows no "Thinking…" line; a spinner and a ticking timer said
the call was running while it waited for the answer. The turn's header and the
title's chip say what is asked, **Input** or **Permission**, also to a person
who can only read the thread. A call that failed or was stopped still names what it
ran ("bash ls -la"), as it did while running. A stopped call ends in "Stopped" in
the meta ink, or "· stopped" after its time when it has one, and no mark: a
square at the row's end read as a Stop control. Rows have no line between them
(a hairline under every row made a turn's
steps read as a table); at
the default Reply detail (below) a settled turn folds consecutive successful
calls behind "N tool calls". An approval Octant Shield
answered is a 28px line among them, not a disclosure: a 14px shield mark
(check, alert, or cross, the cross in the danger ink), "Octant Shield
allowed", "asked you", or "denied", the call in detail-size mono, the
one-sentence reason in the muted ink, and the rule or model and the latency
at the right as detail text. It always names Shield, never the provider, and
does not count as a tool call. A Code turn that changed files ends with one card: "N files changed while this ran", then a 28px row per path with the folder in the meta ink, the name in the primary ink, and the added and removed line counts in the diff inks at the right. Counts are
figures, in the interface face with tabular digits (only paths are mono), and a
side with no lines is left out rather than shown as "−0", here, on the receipt
and in Review. It folds after five rows, says "Showing n of N" when the record is incomplete rather than summing rows it never saw, and never says who wrote a file. A completed Code turn can combine these counts with one current,
fully proven receipt for the same turn. Only host-run checks qualify. The
observed file and line totals must agree with a complete single-repository
file list. A captured review must be ready, final and untruncated. The summary
shows passed checks and line totals with Review and Undo where available.
Expanding it reveals paths, the completion summary, checks and their output.
Both forms of receipt show the reported end-to-end scenario and command when
present, plus the observed screenshot source and a failed-then-passed result
when the host recorded them.

Other receipts retain a separate **Finished, with proof** card inside the
turn, before its actions. This keeps stale, claimed, unavailable or conflicting
evidence visible. It shows the summary, observed counts or `Diff unavailable`,
each check or criterion with its status and expandable output, and any
`Stale` notice. Review keeps the full receipt above the last reply.
A turn paused on the person is a card in the stack above the composer, one of
the family whose look is [DESIGN.md: Cards above the composer](../../DESIGN.md#cards-above-the-composer):
a head naming the kind of ask (Permission, Question, Input, Sign-in, Proposal)
and, when several wait, Previous request and Next request around the card's
place ("2 of 3"). One card shows at a time and the others keep their drafts.
The question and reason stay above the scrolling call or choices and the
actions stay below them. A provider approval shows the agent's question,
then one quiet line saying why the thread asks, taken
from its mode ("This thread asks before it runs commands or changes files.",
"This thread edits files on its own and asks before some commands."), the
gated call in a well when the runtime named what that call runs, folded after
three lines behind Show all. The head asks in words ("Run this command?") and the
well holds the call whole, as the host worded it. The folded line, a list and a
notification have no well, so they name the tool and the start of the call, at
most 120 characters of it ([What an approval names](approvals.md#pending-requests-and-turn-decisions)).
An ask whose words name no call shows the line of the call's own row instead
(its command line or the file's checkout-relative path, redacted and bounded to
one line by the host and journaled on the row apart from its progress text). Deny comes first, followed by the available secondary choices, then
Allow once when the provider offers one call. Remember for this Project and
Allow for this session stay secondary even without Allow once. Narrow cards
pair Deny with Allow once above the longer choices and keep the same Tab
order. The well never shows the row's
progress or result text (a Codex call's row reads "Tool is running." while it
waits) and never guesses from a neighbouring row: a call nothing names asks
without a well. The same stack holds every
other card that asks on the thread, in one order: the provider's approvals and
questions, then Browser asks, sign-ins, tool approvals, proposals and offers,
then what the pane adds: a harness lead's own approval and a Work lead's own
question, a coordinator's workers' requests, and the thread's children's
requests. Nothing that asks is drawn inside the composer or in the
conversation (maintainer decision, 2026-12-03); a server that needs a sign-in
asks nothing and is a message in the composer's pill. The card is narrower than
the composer, and the person may fold it to one line in its place that says the
question first and "Waiting for you" where there is room ([DESIGN.md: Cards above the
composer](../../DESIGN.md#cards-above-the-composer)): a folded request is still
waiting, keeps what they half wrote, the note under it included, and is open
again when the thread is opened again. A card never takes focus
when it appears. In Work, a window that may read a request but not answer it
shows its card with no answers. Follow-up composers use one compact
hairline message surface across Chat, Work, and Code. What the composer has to
say is one pill 8px above the box
([Draft continuity and the composer's pill](#draft-continuity-and-the-composers-pill));
with nothing to say it takes no space. What the thread has in hand stands there too,
one short pill for each kind, side by side: a coordinator's workers, its working
agents, its task list, what an idle thread waits on and the message queue
([DESIGN.md: The composer's pill](../../DESIGN.md#the-composers-pill)). If a conversation link
cannot open in Octant's Browser, the warning says the link went to the
external browser and offers **Open in browser** again, with a cross. The access
menu holds the optional provider
approval-review choice and starting-profile detail. The composer's strip keeps
its height while the checkout is unread or unavailable: the branch is left out
until the host has read it, and never guessed. Input growth from
extra typed lines is intentional, and a second message adds none. Utility panels keep one resize
boundary and a compact tab row without a second horizontal divider.

## Reply detail

**Reply detail** chooses how much of a turn's work the transcript shows open.
Settings › Threads › Replies › Reply detail (`replyDetail`) is the default
every thread starts at: one `OctantToggleGroup` of five levels whose
description reads "Where every thread starts unless it sets its own." followed
by the chosen level's sentence. A thread may set its own level, which then
stays with that thread: it survives a reload, every window and paired device
of the host draws it, and changing the default never moves it. A thread that
never chose follows the default. The levels apply the same in Chat, Work, and
Code, wherever `TurnActivityRows` and `AssistantMessageBody` draw a turn. From
quietest to fullest (maintainer decision, 2026-11-26; "Zen" was not used as a
name, because Zen is already Octant's assistant space and its Mod+Shift+Z
binding):

- **Answers only**: "Only the message and the final reply; a finished turn's
  steps wait behind one line." A turn shows the person's message and the reply.
  Thinking, tool calls, tasks and subagents are left out, except a subagent
  or a task that failed or waits on the person, and in Chat a subagent still at
  work: Chat has no waiting row above its composer
  ([Background work](#background-work)), so its row is what says the thread
  still waits on it. A finished turn shows one "N
  steps hidden" line that opens them in place, with **Hide steps** to put them
  away again. A turn's task list, drawn apart from its steps, has its own "N
  tasks hidden" line and **Hide tasks** the same way, and while the turn runs
  it keeps the task in hand in sight, which the Working line, naming only a
  running tool, cannot say; the Tasks dock panel always shows the whole list. A turn whose subagents left no tool row is
  drawn the same way. A running turn shows
  no rows at all: its "Working · 12s · step" line already names the current
  step. A provider's interim narration is part of the reply, so the whole of
  what it wrote stays. Hidden steps open in their
  [places in the reply](#turn-activity-rows), from the one line above it. An inline thinking or tool part inside a body (an older
  message format) stays as at Low: it has no line of its own to open it, so
  hiding it would lose it.
- **Failures only**: "Tool calls show while they run; only failed and
  unfinished ones stay." A call shows while it runs and stays only if it
  failed or never finished; the calls that succeeded wait behind the same "N
  steps hidden" line. Thinking, tasks and subagent rows stay as at Low.

At both quiet levels a turn's rows are drawn flat, never inside Low's settled
fold, so what they keep is always in sight, and opened steps are flat too.
Opening the hidden steps or tasks is a disclosure like any other: a change of
level puts it back. Approvals, questions, credential requests, errors and a
parked usage limit are drawn outside the activity rows and never hidden, and
the rows always keep a failed call, a call that never finished, every Octant
Shield or provider-review decision, and a task that failed or waits on the
person. A published page or a created automation, which the turn delivered,
stays in view. While the transcript's Find is open, every hidden step shows,
folded as at Low, and at Answers only a turn's whole task list is drawn open
(Failures only keeps task lists as at Low), so a search reaches all of a turn
and nothing hidden is lost.

In a named coordinator or permanent Project conversation, the quiet levels
(**Answers only** and **Failures only**) also fold consecutive routine worker
wakes, acknowledgements, repeated progress, and successful routine worker
delivery receipts behind a compact expandable activity summary in place (showing
a live running count while work continues and expanding automatically when Find
is open, without editing history, changing edit/rewind boundaries, or waking an
agent). Ordinary threads keep their existing presentation. User messages,
replies intended for the person, material plan changes, deliverables, outcomes,
failures, refused receipts, safety decisions, credentials, and questions stay
visible. When a user-initiated coordinator turn ends with no visible reply and
no pending work, a status notice explains what happened and how to follow up
without silently restarting a stopped or interrupted turn. A routine background
worker exchange alone creates no unread conversation, badge, push notification,
or sound, while failures, escalations, and pending decisions still alert through
the existing policy.

- **Low** (default): "Thinking stays folded, and a finished turn's tool calls
  fold behind one line." Thinking starts shut. During a turn, consecutive
  completed reads, searches and folder listings can share a disclosure. A
  running action, a failure or a row carrying a receipt, app or outside-content
  tag ends that run. Each run of successful steps folds in place once the
  reply goes on under it, and the last one when the turn settles. Opening a summary
  reveals the individual steps for inspection and copying in one level.
  Failed calls and waiting tasks start expanded and can be closed by hand.
  Unfinished steps, reviewer decisions and outside-content marks keep their
  own rows. These exceptions hold at Medium and High as well.
- **Medium**: "Thinking stays folded with its first line showing, and tool
  calls stay listed." A shut Thinking row carries the reasoning's first line
  after its name, as plain words in the muted ink, clipped to the row with an
  ellipsis; it goes away while Thinking is open. A settled turn's "N tool
  calls" fold starts open, with successful calls’ details shut.
- **High**: "Thinking, tool calls, and each call's recorded result stay open."
  Thinking, the fold and every row start open on the summary the transcript
  already holds, still clipped behind Show all past 1,200 characters. While a
  reply streams, its thinking is open and grows as it arrives, and a running
  turn's tool rows are open; Settings › Threads › Stream replies still alone
  decides whether the partial answer shows, at every level.

### Turn activity rows

**The calls stand where they happened** (maintainer decision, 2026-12-29).
What was written before a call stands above it and what was written after it
below: text, the calls that followed it, the next text, in the order they came.
Calls with no text between them are one group. This is the same in Chat, Work
and Code, while the turn runs and after a reload, and at every width. A group
the reply has gone on from is already folded as it will be when the turn ends,
so the end of a turn moves nothing; one the person opened stays open. A break
falls only between whole lines and never inside a fenced block. Thinking, the
"N steps hidden" line and the note that steps were cut stand once for the
turn, above it all. A page a call published stands under its own group,
a subagent's row under the group that started it, and an artifact the turn made
under the group that made it, or above the last text when no call names it.
Copy, search, Fork and Listen still take the reply as one. A step kept before
its place was recorded stands above the reply, as all steps did. The phone app
still gathers a turn's calls above its reply.

A run of a turn's work is one card (maintainer decision, 2026-12-26), so a stretch of
tool calls reads as one thing between two paragraphs. Every row in it leads with a
16px icon for its kind in the meta ink, in one column so the names line up: Thinking a
brain, a tool call the mark of what it did (command, file read, edit, search,
web, connector or subagent, and the layers an artifact wears everywhere for a call
that made or changed one) and a generic wrench for a kind the transcript cannot
read. That one mark is the spinner while the call runs, and a cross in the danger ink
or a hollow circle when it failed or never finished, so a call that finishes
swaps its mark and moves nothing and a finished one needs no check. The chevron
keeps the last column and is drawn under the pointer, for the keyboard and while
the row is open. The state word stays in the row's accessible name and in text only
a screen reader reads.

A tool's name is the tool's own display name. Octant's own tools read as plain
words in the app's terms (2026-12-28): `octant_threads` is "Threads" and
`octant_canvas` is "Artifact". A provider's tool Octant does not know keeps the
name its provider gave it. The host's internal kinds, which
are kebab-case ("provider-tool"), read as words ("Provider tool"), and an
`mcp__server__tool` name reads "tool (server)". Thinking says "Thought for 12s"
when the turn recorded how long reasoning ran ("Thought briefly" under a
second) and "Thinking" otherwise. Every mode records its reasoning as the sum
of the disjoint stretches between provider events, journaled as a cumulative
total when each stretch ends, so a rebuilt transcript reads the same figure a
live one showed. A turn whose host kept only the total — reasoning text is
never recorded for it — still draws the measured row, as a plain line that
opens nothing. The phone draws one Thinking row in Chat, Work and Code: a bulb
in the marks' column, the name, and a chevron only where there is thinking
text to open.

A running action's name and preview use the reading ink at medium weight.
When available the preview uses the recorded argument, so a progress message
cannot displace the command or file. A summary that is the call's raw JSON
arguments is read for the field that names the command, file, search, page or
title, and a row whose arguments name none of these shows the tool's name alone,
so the row never shows the JSON; the raw arguments stay in the opened detail.
A command's preview is set in mono, as the command itself is. A folded group shows its count and up to
two distinct filenames from recorded reads and edits, then a count of the
remaining names. Where space allows, an icon and number per kind follow,
most frequent first ("terminal 4, file 5, pencil 2"), at
most four kinds and then "+n" for the rest; calls of one kind show its icon
alone, since the count is already said, and none when it is the line's own. Its accessible name carries the
total and the words ("11 tool calls: 5 reads, 4 commands, 2 edits"). Opened,
each call is one row of fixed height: the kind icon, the name, a one-line
preview in the meta ink (a command's first line, a file's name, a search's
query) clipped with an ellipsis, and the call's duration when the host recorded one. A duration under 10 ms with no wait is left out, since "0 ms" tells nothing. A call that paused on the person's approval carries both
halves instead ("waited 4m · ran 2s"): the wait is the journaled ask-to-answer
span of the approval that gated that call alone, never time a neighbouring
call waited. Chat and Work calls carry the same recorded bounds as Code's; a
call the host ran itself is timed from its own start and finish, and a settle
that no person made (an automated review, an expiry) is never wait time. An
answer the agent refused and Code put back (an allow it cannot take as asked)
does not end the wait; it runs on to the person's next answer. A
call still running, and any call whose bounds are missing or cannot be
trusted, shows no time rather than an invented one. The preview is drawn, not read: the detail under the row
stays the one place the summary's words are, and clicking the row opens it as
before. A completed call returns to the meta ink.

A failed call's row says why, in words Octant or the runtime wrote: the answer
one of Octant's own tools gave, a command's exit code ("The command exited with
code 2."), or Claude Code's own refusal of a call, at most 240 characters of its
first line, redacted and with folders left out. What a command printed and what
a connector answered are the call's output, never part of the row, so those say
"Tool failed." OpenCode and Pi report a failure without words that can be told
apart from output, and say the same.

A call whose approval was denied never ran, so it is not a failed one: its row
stays shut, wears no mark and says "Denied", and inside it reads "Denied, so it
did not run." with the reason given, if any. An agent that does not say which
call an approval is for keeps its own words.

What the person answered to an agent's question stays in the turn once the card
is gone: one line for each question where the agent asked it, under the calls that
stand there, a question mark in the
meta ink, the question, and the answer in the reading ink. It is no tool call,
so it is outside the folded group and its count, and shows at every Reply detail
level. The host keeps it as a step named "Your answer", which is how the phone
draws it, with secret formats taken out; a question that asks for a secret
leaves no line. Code and Work keep it for the questions a provider asks.

A Code turn's folder snapshot shows only when it tells the person something:
a snapshot that is missing after a turn that edited files, not ready, cut short,
or without its final comparison. A plain chat's folder has no Git to snapshot,
and a line about that under every reply told the person nothing. A complete one draws nothing under the answer (a line under every
reply saying the snapshot was taken told the person nothing). When shown, it
is one quiet, closed line below the reply: a camera icon and "Saved a snapshot
of the folder" (or "No snapshot of the folder"). The sentences sit inside it,
so they do not read as part of the answer. Opened, it is one line of facts
("Final snapshot · 19:04", the full time in its title), then only what
applies: "No files changed." or, when files did change, that other people or
agents may have changed them; that only part of the comparison is retained; and
the host's own note, or that a final comparison is missing. Tree hashes are
not shown.

The thread's own choice is a row of the thread's
[info panel](workspace.md#thread-info) in Chat, Work, and Code. The
row reads "Reply detail" with the level in effect ("Low") at its trailing
edge, and its accessible name also says whose the level is ("Reply
detail: High, this thread's own" or "Reply detail: Low, the default").
Its radio items are **Use default (Low)**
(naming the current default; "Follow the level in Settings") and the five
levels, with short descriptions that fit a phone-width menu: "Message and
reply, steps hidden", "Only failed calls stay", "Thinking and
finished tool calls folded", "Thinking's first line, tool calls listed",
"Thinking, tool calls, and results open". A client that cannot change the
level shows no menu (a paired browser the host's own person paired changes it
as a local window does; any other paired browser shows none).

**Change reply detail in this thread** (`reply-detail-cycle`, Mod+Alt+R by
default, remappable in Settings › Keybindings) steps the thread in front
through Answers only, Failures only, Low, Medium, High and back to Answers
only, setting its own level, and says so
in a passing line in that thread, above its composer ("Reply detail: Medium.
This thread:" and the level's sentence; maintainer request, 2026-12-10), not in
the window's notice stack. A thread is in front only while it is on screen: behind Settings,
Usage, Review, Zen, or any other page that covers the workspace, the chord does
nothing and is left to the browser, and the palette offers only the default's
commands. Mod+Alt+R is held by no other default, no desktop menu item, and no
browser or system chord; its first default, Mod+Shift+D, now dictates
([Reserved keybindings](workspace-presentation.md#reserved-keybindings)). The
command palette offers the same cycle (showing the chord), each level not in
effect for this thread, **Use the default reply detail in this thread** when the
thread has its own, and **Set the default reply detail to …** for the default.

The level is presentation only. It never changes what a model is asked or what
a client fetches, and a row with no recorded summary says so rather than
showing more. Every disclosure stays native, with `open` and `aria-expanded` in
step, so a person can open or close any one by hand; that choice holds for that
disclosure while the turn stays mounted and the thread's level is unchanged,
and a change of that level (its own, or the default it follows) puts every
disclosure where the new level puts it. The first line beside Thinking is
hidden from assistive technology: the button's name stays "Thinking", and the
same words are read from the body once it opens. Nothing animates beyond the
chevron's turn, which reduced motion stills.

The default and the threads' own levels live in the host's shell settings
(`replyDetail`, `threadReplyDetail`), the document that already holds every
other per-person presentation choice, keyed maps included. That is the
narrowest home that keeps it a preference: it is written only by the shell
route, which a window on the host reaches (a device the host's own person
paired too, by maintainer decision, 2026-11-12); it is not part of any thread's
journal, so forks, exports and provider context never see it; and host export
does not carry it. The sidebar pin is the one per-thread presentation choice
kept on a thread's own record, each mode on its own, so a level on three mode
journals would have put a second presentation choice where thread authority
lives. Purging a thread, alone, with its Project, or past the
retention window, removes its level in the same pass, so no level outlives its
thread; the host writes that change itself, with no window to name. The list
also holds at most 500 threads, and setting one more drops the longest-standing
choice, a backstop should that write lose a race. The host has no settings push,
so another open window picks up a change when it regains focus: it re-reads the
shell settings behind any edit it is still saving. The phone and a paired browser read the two fields, and nothing
else from the settings document, through `GET /api/reply-detail`
(`settings.read-non-secret`, read-only, at most 128 KiB): the phone when a
thread opens and when the app returns to the foreground, a paired browser when
its workspace opens, when the mode changes, and when the window regains focus.
Until an answer arrives, or if none can, they draw Low. A level the reader
does not know, such as one added after it was built, reads as Low while the
levels it knows still draw; an older phone that cannot read the answer at all
draws Low for every thread. The phone has no quiet view yet, so it draws
Answers only and Failures only as Low; a paired browser draws them as a
window does. On the phone the
reasoning panel opens at High and shows its first line at Medium. A run of
consecutive tool calls draws as one rail, each call with a round
status mark (a finished call shows its check alone; Running and Failed keep
their words); a settled run folds behind "N tool calls" at Low (after how
long a finished turn worked, and naming any failed calls) and starts open at Medium and High, a finished call's detail
opens at High, and an open run past five rows shows its latest five behind
"+N earlier". A change of level remounts them. Running calls stay visible
and a run the reader opened stays open through updates. Short Thinking and
tool summaries share a line and wrap. Passive entries start at 24pt. An action
keeps at least 44pt on iOS or 48dp on Android. The phone's row density changes
message and detail spacing while keeping body type and touch targets intact.

## Streaming and earlier messages

In desktop and browser threads, Chat, Work and Code show the first words as
soon as the client reads them. While text arrives faster than the workspace
can paint, the client groups updates about 50 ms apart. A burst that arrives
after that interval goes through together on the next timer tick. A clean
Chat or Code replay that advanced the cursor continues immediately, so the
end of a page introduces no pause. An empty replay still backs off.

Within the streaming message, the view spreads newly arrived text over about
80 ms. A new burst can speed up the reveal but cannot slow down text already
here. Each step is at least 16 ms apart and finishes a word when its end is
within twelve characters. At 16,000 text units the view shows the whole
pending burst on steps at least 80 ms apart to bound the cost of parsing.
A backlog over 600 text units, a replacement, a shorter answer, text already
present on opening a thread and the finished answer all appear immediately.
Reduced motion shows text as it arrives. Pacing happens before Markdown
parsing, preserving references and code fences across the answer. Provider
data, journal writes, copy and export use the unpaced text.

A thread opens on its newest messages. When earlier ones exist, one row above
the oldest loaded message offers **Load earlier messages** as a ghost button;
while a page loads it reads "Loading earlier messages" and stays focusable, a
failed page says "Earlier messages could not be loaded." with **Try again**,
and once the start is reached it says "No earlier messages" in the meta ink.
The row is 32px tall in every state, because it sits above what the reader is
looking at, and an arriving page keeps the reader's row where it was. A thread
that never had earlier messages shows no row. Only a new last message is
announced; earlier messages arriving above are not.

Chat, Work, and Code all open at the end and follow new output while the
reader is there; a reader who has scrolled up stays on their row while turns
arrive below. A change of the pane's or the window's size is not the reader
scrolling: a thread that was at its end stays there. A Code fork's own
messages come first; below them the row goes on
into the messages it was forked from, at the fork point, and up the thread it
came from, so a fork reads as one conversation.

Returning to a thread at the same width keeps the reader's row and offset
through a change of page. For someone who left at the end, up to a screen of
new output stays at the end. More opens at the first unseen passage, 16px
below the top fade, and stays there as the reply continues. The mark follows
the last message, including how far a streaming reply had grown, so a running
indicator below it can disappear without moving the reader. A missing row or
changed width falls back to the end. A cached page keeps the mark until the
opening read arrives, and a hidden pane waits until it has room to show the
passage. Scrolling or jumping takes precedence even during that wait.
These [local positions](workspace.md) contain no message text and leave
shared read state alone.

While a reader is scrolled away from the
end of a following transcript, **Jump to latest** stands in the gap between
the transcript and the composer, centred on the thread column, its bottom edge
8px above the composer's top edge: a small outline icon button with a down
arrow, named and titled "Jump to latest". The transcript's text fades out
over the 24px above its last 24px while it shows, so it is gone 12px above the
button's top edge and the button lies on no line of text (2026-12-18: gone 4px
above it, the last line read as touching the button);
when a card or a held queue stands between the transcript and the composer,
the button keeps to the transcript's foot above it. Floating inside the
transcript, it sat on the text, and over a held queue it rose to mid-pane. It
is not drawn while a list over the composer or Thread info covers its place. It
returns to the end, resumes following, and goes away once the reader is back at
the end, or once the rows shrink until the end is in view. A thread that fits its
frame, or that opens at its end, never shows it.

A press that opens or closes something in the transcript (a fold of tool calls, a
call, Thinking) leaves the pressed line where it is, also in a transcript that
was following its end. The rows open below it, and the transcript follows again
once the end is back in view.

On the phone, Jump to latest floats whenever the reader has scrolled away
from the end, riding the keyboard with the composer, and a short
thread sits against the composer rather than under the header. On a plain page
the text fades out above the foot, and higher up behind the button, so neither
lies on a line of text. Sending a message returns to the end; one that joins
the queue leaves the reader in place. Dragging the
transcript pulls the keyboard down with the finger, and the newest message
stays above the composer while it moves. The phone keeps the visible row
and offset, earlier page boundary and last turn seen for the 50 most
recent threads, separately by pairing, mode and thread. Seal these marks
separately under a device key after 500 ms idle and on background or close.
A changed host fingerprint or phone key, removal or revocation clears the
old marks. Leave no trace, unverified visits and the demo stay in memory. These marks
contain identifiers, counts and turn states only and do not change the
[shared read state](mobile-maturity.md). Reopening or crossing between one and
two columns restores the row, loading earlier pages as needed. A missing row
falls back to the end. Search hits, decision reviews, notification actions
and tapping the open row take precedence.

On a live return, **Since last visit** jumps to the first unread message and
the first turn for each reported change, including completed and failed turns
and file changes. A turn finishing in place counts. A current question leads
to the waiting cards and failing checks to the linked pull request. Only
recorded facts count. A saved page never advances the mark or offers this bar.
**Jump to latest** resumes following the thread.

Find (⌘F, Ctrl+F) opens for the thread in the active pane, including while
focus is still on the sidebar row that just chose it; the code editor, the
terminal and the Browser pane keep their own Find. Closing the find bar returns focus to what had it
when Find opened, or to the transcript when that is gone.

A jump to a Chat message that is not loaded, such as a search hit, shows the
run of messages that ends with it in place of the newest ones, with the Load
earlier row above it. One row below that run holds **Load later messages** and
**Jump to latest** as ghost buttons, 32px tall in every state; while a page
loads the first reads "Loading later messages" and stays focusable, and a
failed page says "Later messages could not be loaded." with **Try again**.
Load later keeps the reader's row in place rather than following the new
rows to their end. Once a later page reaches the newest messages the two runs
become one and the row goes away, with the reader's row where it was; Jump to
latest, or sending a message, returns to the newest messages at the end. A
jump happens once: after its message has been shown, nothing jumps back to it.

## Turn rail

Chat, Work, and Code draw a rail of marks in the gutter left of the thread
column, centred on the transcript's frame: one mark per turn in the loaded
rows, oldest at the top (maintainer request, 2026-12-09). A person's message
opens a turn; in Chat every turn row is one, a delivered report included. The
rail is for finding a turn again in a long thread, so it shows only when at
least two turns are loaded, the transcript is taller than its frame, and the
gutter is at least 48px wide: the rail stands 12px in from the frame's edge and
keeps 12px clear of the text. It is drawn only while the pointer is over its
band of the gutter or focus is on it, and each mark's card first names the
turn ("Turn 3 of 12"): drawn at rest, unlabelled marks floated beside every
turn. In a narrower pane, and on the phone, it would
crowd or lie over the start of every line, and it is left out. Turns on pages not yet
loaded have no mark until Load earlier brings them in.

The current turn's mark is the long one: the turn at the top of the frame
(the last whose row starts within 32px of it), or the newest once the frame is
at its very end, which a short last turn never reaches otherwise. A line a
third of the way down named the turn after the one a jump had just shown
whenever that turn was short, and the 72px margin that still counts as
following named the newest turn while the one before it filled the frame.
Pointing at a mark previews
its turn in a card beside the rail after 150ms, and at once while a card is
already open, so moving along the rail reads turn after turn. The card holds
the person's prompt on one line and the start of the reply below it, Markdown
read as words; a turn that has not answered yet shows its prompt alone.
Choosing a mark puts the top of its turn just under the frame's top fade and
stops following new output, so Jump to latest appears. A turn whose top cannot
reach the frame's top leaves the frame at its very end, and there the list
follows again, as after any scroll that ends there.

The rail is one tab stop, on the current turn, or on the mark that has focus
while focus stays on the rail. The arrow keys, Home and End
move along it and preview the turn they land on, Enter or Space jumps to it,
and Escape closes an open card before anything around the thread hears it, as
it closes a tooltip; heard on the rail, it reached a Zen panel first and closed
the panel instead. Each mark is named "Turn 3 of 12" and described by
its preview while it shows; the current turn's mark is the current location.
`TranscriptOutline` in `apps/web/src/transcript/` draws it, and
`TranscriptWindow` places it for every mode from the rows each mode marks.

## Message actions

Message timestamps and direct Copy controls share one reserved row. They appear
on message hover or keyboard focus and stay visible on touch and high-contrast
interfaces. Revealing them must not move the transcript. In a local Work or
Code thread, the assistant message menu also offers **Teach the repo** for a
[reviewed repository lesson](octant-instructions.md#repository-lessons), with a line
that says it writes a rule for the person to review. A help line in this menu is one
line.

The phone shows the row under the thread's newest reply alone, and under
another message once it is long-pressed where the system says its menu opened
(Android): a row of glyphs under every message of a long thread was noise, and
each glyph sat on an 18pt by 28pt target. Every message keeps Copy, Fork from
here and Rewind to here (and Retry where offered) in its long-press menu,
headed on iOS by the message's time. A message without a code block or a link
is one element a screen reader lands on that offers the same actions; one with
them keeps its Copy code button and links in reach rather than being heard as
one. While a screen reader runs, every message shows its row. Each glyph is a
44pt target.

## Connector apps under tool rows

A tool row whose step kept a connector app
([Connectors: connector apps](connectors.md#connector-apps)) draws the app just
below the row in Chat, Work and Code, wherever the row itself is drawn: a
settled turn's folded calls and a quiet reply-detail level that hides the row
start no app until the row shows, so opening a thread never starts every past
turn's app. Such a row is never grouped into a run of reads and searches. A
quiet line above the frame names the server and says the app is outside
content ("App from weather · outside content"), and says when the call's
input, result or both were too large to give the app. In a narrow column the
line's buttons move under it, and a server name wider than the line is cut on
its own: the words "outside content" always show. The app runs as soon as
it opens; in Strict a note says it waits for **Run**, that its page may name
no domain, and that a browser frame is not network-contained, and
**Run** starts it. **Stop**, outside the frame, unloads it. The frame's height
follows the page's own size messages within the running tier's bounds; a page
that loads a second page or floods the window stops with a note. A host that
cannot serve the app shows its reason as a quiet note. The view is loaded
only when a row draws one. The desktop app draws the page in its prototype host,
on a canvas in the same place, with Stop outside it. The phone draws a Chat, Work or
Code turn's apps in a WebView 360pt tall when inline under the turn's calls once their run
is open (a live run, one the reply-detail level opens, or one the person
opens), so opening a long thread on the phone starts no WebView for a settled
turn's folded calls, with the same quiet line, notes,
Run and a native Stop; a page that tries to open another page, fails to load or
goes away stops with a note.

## Outside content on tool rows

A Code, Chat, or Work tool row whose result was outside content carries an
"Outside content" tag, followed by what Octant Shield's Watcher found in it in
the strong ink, and a Code thread's board card a small mark; at Full access
the tag stays quiet. A call Octant refused because it named a protected secret
file carries the same tag, naming that finding.
Neither prompts.

The thread itself says it is marked in two places, with no popover (a
maintainer's choice, 2026-11-14). The Environment panel carries a calm row,
"Outside content · read N times", with Review; its outside-content glyph is in
the strong ink only while the mark has effect, which is below Full access. In
the composer's trailing control cluster the neutral status chip **Outside
content** (20px tall, the soft fill, no border and no amber: it is a standing
note, not a wait on the person) with the outside-content glyph, an arrow into a
box, sits beside the context gauge, only below Full access. Its name is
"Outside content, review" and its tooltip says what it is: "This thread read
content from outside Octant, such as a web page, a tool's result or an issue.
Text like that can carry instructions aimed at the agent. Click to review."
(maintainer decision, 2026-12-09: exact over reassuring, so it promises no
ask); it appears and goes
with the mode or a clear, never while the person types. Both open one dialog,
"Outside content in this thread". Under the flush-left title it opens with why
this matters and what the mark does (2026-12-29), which is also its accessible
description: "Content Octant didn't write can try to steer the agent. This thread
has read some, so Octant marked it. Until you clear the mark, some of
Octant's own tools ask again before they act." At Full access the last sentence is
"With Full access, Octant's own tools don't ask because of the mark, unless Strict
is on." Then
the grouped source list headed "Read in this thread" has hairline dividers between rows.
It names each source with
its own glyph (a terminal for command output, a dot in a ring for issues, and
the globe for the web and for a source with none of its own), a
quiet tabular read count (`1 read`, `2 reads`) at the trailing edge of the
title line, and recorded timestamps full-width underneath. Directly below
the sources, a note at the opening's size and ink explains that clearing confirms
review without undoing what the model read and that new outside content marks the
thread again.

The taint gate asks for Octant's irreversible tools ([Thread data](thread-data.md#untrusted-content-taint)),
while computer use, connectors and others ask because of the mark only under
Strict, so the opening says some. A provider's tool that runs without asking is
never gated, so it does not say the provider's tools all ask. What Strict adds (the provider's own
reviewer withdrawn on a marked thread,
[Approvals](approvals.md#guardrail-levels-and-strict)) is said where Strict is
switched on: two paragraphs in two sizes, with a third rule named in terms the
dialog never explained, read as fine print.

The standard 28px dialog action row sits directly on the dialog surface
with one filled button. While the mark has effect that is **Keep asking**, the
answer that keeps the questions, beside an outlined **Clear mark**. At Full
access, where nothing asks because of the mark outside Strict, the way out reads
**Cancel** and is outlined, and **Clear mark** is filled. An approval's outside-content note names its
sources in the same words; it sits inside a locked card
([DESIGN.md](../../DESIGN.md#cards-above-the-composer)) and is drawn as it
was, its source rows plain text whether or not the Review dialog has opened
(maintainer request, 2026-12-09: the dialog's boxed rows had reached the card
once the dialog had loaded). The mark stays server-owned: the renderer shows it and sends the existing
clear.

## Choosing a subagent model in a prompt

Type `@` at a word boundary to search the eligible models, configured provider
profiles and directly linked computers alongside the composer's other
[mentions](thread-messaging.md). This works in existing threads, first messages
and the Chat Project quick start. The [phone](mobile-maturity.md) shares the
agent choices and adds files in bound Work and Code threads. A computer is
the one that runs the helper. The thread stays where it is. In a direct
[request to move the current thread](hub-and-spokes.md#moving-a-personal-conversation),
such as `Please continue on @"Office Mac"`, the picker offers move destinations
and Send opens a review.

- An empty query mixes kinds: a few of each stand first under their own heading
  (Agents, Files, Skills and tools), and the rest follow under More. A provider's
  default model has no row of its own where the model it names is listed. A model name finds a row per provider profile,
  with the logo, model and profile name together. Searching a provider offers
  the profile itself and its models. `@name:profile` narrows a model search.
  A short identifier distinguishes repeated names. A matching file shows its
  filename and containing path. Keep exact paths and existing shortcuts easy
  to select even when many models match.
- `@model`, `@provider` and `@computer` narrow the agent results. On desktop
  and web the **@model** shortcut still opens the searchable model picker on
  selection. A prefix alone never takes the keyboard away from a path such
  as `@models/schema.ts`. Up and Down move the highlight, Enter or Tab chooses
  the active suggestion and Escape dismisses without editing. Preserve a
  deliberate highlight across late results and let the input method finish
  composing before handling a key.
- Choosing a model offers the advertised reasoning values and **Provider
  default**. A model with no choices goes straight into the draft. Choosing a
  provider leaves the model open within that profile.
- Choosing a computer loads its available Work and Code Projects. Choose a
  Project even if only one is offered. Once it reports eligible targets,
  **Use this computer** leaves routing to the destination, or a provider or
  model can be chosen there. Show the computer and Project in the same chip.
  Never use the current computer's account for a remote ID. Dismissal, an
  offline link or an empty list leaves the draft intact.

Store the exact selection in plain text. Existing
`@model(<provider instance id>/<model id>, reasoning=<value>)` references
remain valid with or without reasoning. A profile is `@provider(<provider
instance id>)`. Both accept the suffix `, member=<computer id>, project=<Project
id>` inside the parentheses. A destination alone is `@computer(<computer id>,
project=<Project id>)`. The two destination IDs always travel together. A
partial address stays plain text. A complete address cannot double as a plugin
or tracker reference.

On desktop and web the prompt remains an editable element so the chip sits
in the sentence (maintainer decision, 2026-11-23). It keeps text-field
behavior for Enter, Shift+Enter and a labelled, plain-text value. Render a
single chip with the logo or profile name, model, explicit reasoning and
chosen destination. Name the profile and reasoning default in the accessible
label and tooltip when omitted from the chip.
Activating it reopens the picker.
Copy, cut, paste, undo, queues and sent messages preserve the exact reference.
The caret and deletion treat a chip as one unit. Show a known unavailable
local selection with an outline and a reason. A pasted or restored destination
can use short IDs until names are known. Display alone never contacts a link.

A tag qualifies the requested helper, leaving the lead model unchanged.
Choosing a row sends nothing and grants no authority. Sending remains possible
if a route has gone away. The lead checks the selection and reports an
unavailable choice. [Agent runs](agent-runs.md) revalidate each explicit route
at launch. A mention starts no work by itself.

## Mentioning a thread in a prompt

A thread chosen from the `#` list, dropped on the composer, or attached from
its row menu sits in the prompt as one inline chip: its Project's mark (a `#`
where it has none), its title, and a dot while it works or waits on the person,
in that state's tone (maintainer decision, 2026-11-25). There is no chip row above the prompt. The
prompt's text stays `#[Title]`, so a copy, a queued message and the provider
read what they always did. The caret and deletion treat a chip as one unit, and
a cut and paste or an undo that brings the text back brings its thread back.
Chips whose threads share a title keep their own places through an edit, so
deleting one removes that thread and not the other; deleting the chip stops the
mention, and Remove takes the chip and its text together.

Hovering a chip opens the thread's card; pressing it, by pointer, touch or key,
opens the same card with focus in it. The card is the
[sidebar row's](workspace-presentation.md#sidebar): title, age, live state,
Project, checkout, provider and model. Below a rule it says what the turn gets:
"This turn reads up to its last 12 messages, read-only.", or that a mentioned
Chat can receive a message. Its actions are **Open thread**, **Side Chat** where
the composer offers it, and **Remove**. Pull requests and issues read there as
facts, not links. Hovering never moves focus from the prompt.

The card's facts are the threads the host already lists to the window, read by
thread id, so drawing it asks the host for nothing. A worker the sidebar leaves
out (Show workers off) is listed all the same, as it is for Needs you and
search. A thread the window does not list shows what the host's search said of it (title,
mode and Project) and no Open thread. A thread the host refused is outlined and
shows its reason and no other fact, even where the window lists it.

Each hit of the `#` list shows the same facts in a row: the Project's mark, the
title, the live state or the age, the provider and model, and the mode and
Project. A phone's row leaves out the model.

A sent message keeps its chips, drawn there as references in the sentence
rather than boxes ([DESIGN.md: Transcript rows](../../DESIGN.md#transcript-rows)). The turn stores the mentioned ids and nothing
else of their threads ([Architecture](../architecture.md#modes-chat-work-and-code)),
in the order the text shows them. A message with exactly one chip text per id
pairs them in that order, renamed threads included; otherwise an id takes the
text its thread's title reads as now, unless an unlisted or renamed thread could
stand there instead. A chip only ever opens a thread the message mentioned.
A mention of a thread the window does not list, text no id
claims, and a message sent before ids were stored stay the text they were. The
receipt of a side task that started a thread, and its "Report from side task"
row, open the same card from the task's title, for the thread it started, while
the window lists that thread. As on a sent chip, no line says what a turn reads. A report carries the
id of the thread that reported, so side tasks sharing a title never stand in for
one another; a report journaled before reports carried it is delivered with the
id of the thread it is filed under, and one already delivered without it stays
text. A Zen thread
card offers the same card, and Open thread there leaves Zen for the thread.

Rejected: opening the thread on a press, which would leave a half-written prompt
by accident and leave touch with no way to the card.

## Mentioning a pull request or issue in a prompt

The `#` list also offers pull requests and issues, after its threads, in every
composer that takes `#` mentions, in Chat, Work and Code (maintainer request,
2026-11-27). The phone's composer has no `#` list. Choosing one puts one inline
chip in the prompt, reading the item's number or key and its title. The design
is Octant's own.

**What the list finds** (maintainer decision, 2026-11-27):

- pull requests and GitHub issues of the repository of the composer's Project,
  through the host's GitHub connection. A Code Project's repository is the one
  the host already observes; a Work Project has one where its folder's remotes
  name exactly one GitHub repository; Chat has none;
- Linear issues of the team mapped to the Project, through the host's Linear
  connection. With no mapping, and for a composer in no Project, every connected
  team is searched.

A GitHub number such as `#312` puts the exact PR or issue first among the
GitHub matches. Below it, the list offers other numbers starting with those
digits, drawn from the repository’s 100 most recently updated PRs and issues.
A Linear key such as `#ENG-12` finds that issue, however many newer titles hold the key, and any other text of
two or more characters matches titles, open and closed alike. The token ends at
a space, as a thread's does, so title text is one word; a colon in it (`fix:`)
is title text, never a GitHub qualifier. Each tracker gives at most five rows.
The search runs once typing rests (300 ms) and never for a bare `#`, and the
host stops one the composer has abandoned. Without a connection nothing is
listed and nothing asks the person to connect; a tracker that refuses, fails or
takes longer than eight seconds adds no rows, and neither does a GitHub page
kept from before a failed read.

The host serves the search to a window under the same authentication as the
thread search (`/api/thread-mentions/trackers`). The composer names its thread,
whose Project the host takes only if the window can open that thread (a Side
Chat searches as the thread it sits beside), or the Project a new thread would
start in, which the window must hold. A device held to the remote action
catalogue is not served it, as it is not served the thread search.

**What the agent receives.** The prompt's text holds an ordinary link,
`[#2901 Title](https://github.com/owner/name/pull/2901)` or
`[ENG-12 Title](https://linear.app/…)`, so drafts, copies, queued messages and
the provider read the same thing. A mention reads nothing for the agent and
grants nothing: no context is added to the turn, and the agent looks the item
up, if it does, with the tools and authority it already has. Because the
reference is the whole mention, a reference of that exact shape is one however
it got into the prompt (chosen, pasted, or restored with a draft): its label and
URL must name the same item on github.com or linear.app.

**The chip and its card.** Hovering opens the card and pressing opens it with
focus in it, as a thread's does: the kind (pull request, GitHub issue or Linear
issue), the number or key, the title, the state (open, draft, merged or closed;
the Linear workflow state), the repository or team, and the author (GitHub) or
assignee (Linear). **Open** shows a pull request of a Code Project this window
holds in Octant's pull-request pane while the window is in Code, which has that
pane, and anything else, Chat and Work included, in the browser.
**Remove**, in the prompt only, takes every reference to that item out of the
text. The facts are what this window's searches already returned: drawing a card
asks no tracker anything. After a reload, a restored draft or a sent message
shows only what the reference itself says (kind, number or key, title, and the
repository or team), until a search in the window returns the item again.

The list, prompt, sent reference and card use the held state for the glyph,
number or key, and state word. The title keeps the ordinary text colour.
A Linear workflow name the window cannot classify stays neutral.

A ticket key in a mentioned item's title is part of that mention: neither the
composer nor the sent message looks it up as a reference of its own. Keys
written outside a mention are looked up as before.

**GitLab merge requests.** A thread's pull-request view includes the merge
requests it opened through Octant and those confirmed from a
[`glab mr create`](runtime-claude.md#gitlab-merge-request-references).
The review dock and Pull requests pages offer comment, review, close,
reopen, Merge, Merge when ready and Merge stack under GitLab's permissions
([Pull requests: GitLab merge requests](pull-requests.md#git-and-pull-requests)).
The diff's line comments are drafted for GitLab's review, never sent to a
thread as line notes: the host refuses them with "Line notes from
a GitLab merge request are not available yet. Nothing was sent." before any
read of who wrote the thread's code, and a note sends nothing (a later layer).
The Guide answers "The Guide does not run on GitLab merge requests yet." and
the reviewer settings "The reviewer does not run on GitLab merge requests
yet.", for one merge request, for a thread and for the Project. The Project's
switches show what is saved: one that is off is disabled, and one that was on
before the Project moved to GitLab can be turned off (2026-12-28). Neither
falls back to GitHub, and neither reads or sends the merge request anywhere.
The `#` mention catalog and pull-request chips remain GitHub-only even when the
thread has a linked GitLab merge request.

**The sent message** keeps the chip, drawn as a reference in the sentence. The turn stores each mentioned item's kind,
source, id and URL, each item once, in the order the text shows them, at most
20, read by the host from the message's own text
([Architecture](../architecture.md#modes-chat-work-and-code)). A reload or a
replay draws the chip from those fields and asks no tracker. A message steered
into a running Work or Code turn records them the same way; a mention does not
make it wait for the next turn. A message sent
before this record, and a message the host composed (a delivered result or
report), stays text.

## Messages from another thread or agent

A message the person did not write never shows as their right-aligned bubble
and is never named "Your message" (maintainer decision, 2026-12-23). It is one
line in the pill shape at the transcript's left edge, where every reply starts
(maintainer decision, 2026-12-25), in Chat, Work and Code and on the phone.
Every message from another thread or agent has this one look. The host records
who sent it ([Who sent a message](thread-messaging.md#who-sent-a-message)), and
that record always wins. Text a person typed stays their bubble, also when it
resembles such a message; only the host's exact words round one, pasted whole,
are drawn as this line.

- **The closed line** holds the sender's mark (the sending thread's Project
  mark, else a glyph for the kind), its name, how the message begins, the
  outside-content glyph when an agent wrote it, and a chevron. The name gives
  way first, down to two fifths of the room the two have, and then the first
  words (maintainer decision, 2026-12-25; on the phone the words still go
  first). A name cut there is whole in the tooltip and the button's name. The
  mark, what the host answered, the glyph and the chevron never give way, at any
  width and at any Reply detail. More actions stands after the line. The first
  words leave out the message's Markdown marks and keep what only looks like
  one, such as `snake_case` or 2 * 3 (2026-12-28); opened, the message is
  whole.
- **The name** is the sending thread's title as the window's own thread list
  has it now, so a renamed thread reads by its new title. It carries the
  thread's Project where that differs from the reader's. A thread that is gone
  or that this window does not list reads "Another thread". An agent can name
  its own thread, so a title that would read as one of the names below
  ("Navigator", or any with their dot) stands in quotation marks. The id an
  agent on another computer sends is its own word, so it is looked up among the
  threads the person's other computers list and never names one of this
  computer's.

| Sender                                | Name on the line                                       |
| ------------------------------------- | ------------------------------------------------------ |
| A thread                              | its title                                              |
| The thread's coordinator              | "Coordinator · <title>"                                |
| A worker                              | "Worker · <title>"                                     |
| Navigator, after the person's Confirm | "Navigator · you confirmed this"                       |
| A routine or scheduled follow-up      | "Automation · <name>"                                  |
| A thread on another computer          | "<title> on <computer>", else "A thread on <computer>" |
| An agent on another computer          | "An agent on <computer>"                               |
| An outside agent                      | "<agent name> · outside agent"                         |
| A mailbox message that woke it        | "Octant woke this thread · <title> left a message"     |
| A wake-up it asked for                | "Octant woke this thread · it asked to be woken"       |
| A change in one of its workers        | "Octant woke this thread · <title> finished its turn"  |

- **A coordinator's wake** names the worker and what it did (maintainer
  decision, 2026-12-28): "finished its turn", "stopped with an error", "needs
  you", "was settled", "asked a question" or "moved to another model". One on
  another computer reads "<title> on <computer>", and one this window does not
  list "a worker" or "a worker on <computer>". When more workers changed before
  the wake, the line ends with how many: "· 2 more". It shows no first words,
  because the name says what Octant's sentence to the agent would repeat.
  Opened, the line shows that sentence and **Open thread** opens the worker.
- **Opened**, in place, it shows the whole message behind a rule at its leading
  edge. An agent's words are read as Markdown, as in any reply; a routine's are
  what the person typed and stay as they typed them. What the host asked for
  after the message, such as a structured result, sits behind an **Added by
  Octant** disclosure. Under it stand "Written by an agent, not by you ·
  Outside content" with the time, **Copy**, and **Open thread** where this
  window can open the sending thread and is not already reading it, or **Open
  on <computer>** for one another of the person's computers lists. A message
  the person confirmed says "Written by an agent,
  and you confirmed it". An automation's says "Sent by an automation, not by
  you" and Octant's own "Sent by Octant, not by you": neither is outside
  content. The text is the sender's own words. The frame the host put round
  them for the model is not shown. While Find is open every line stands open,
  because Find reads what is drawn.
- **A message left in the mailbox** has no text to show: Octant does not keep
  it after delivery. The opened line says "The agent received this text. Octant
  no longer keeps it."
- **Taken into a running turn**, the line stands after that turn's reply where
  a person's steered message does, and its meta says "Sent while the turn ran".
  More than three in a row from one sender fold under "4 messages from
  <title>", which opens to a line for each. Ones the person confirmed and ones
  they did not never share a fold.
- **What this thread's agent sent** to another thread stands at the left edge
  of its turn, one line for each message: "Sent to <title>", how it begins, and
  what the host answered: "Delivered", "Left for its next turn", "Sent", or
  "Refused" with the reason under a name that begins "Not sent to". A thread
  this window cannot name is "another thread" in both: why it cannot be opened is
  not known here, and the reason says it when the host does (2026-12-28). It comes
  from the receipt on the tool step. It does not fold into the turn's finished
  steps and shows at every Reply detail.
- **What reads the person's own prompts leaves these out.** ArrowUp does not
  recall them, and Rewind to here removes one without putting it in the
  composer to edit. The turn rail's preview names the sender, a Markdown
  export the kind of sender. Copy copies the sender's words.
- **A message from before the record** has the same line. A thread's message is
  read out of the words the host wrote round it, by the one shared parser the
  web and the phone use ([How the person sees
  it](thread-messaging.md#agent-to-agent-messaging-and-sibling-reads)); a frame it
  cannot read shows as the text the turn stored. An outside agent's turn takes
  its name from the grant list ([Agent access](agent-access.md)), a scheduled
  follow-up's from the routine's run, and a message steered in by the agent
  that started the thread reads "An agent on another computer".

A message still held in the queue is the same line, with the same name and the
sender's own words. The line's size and colour are in
[DESIGN.md: Transcript rows](../../DESIGN.md#transcript-rows).

## Subagents in a thread

A thread's subagents live in the transcript (under the turn that started them,
plus quiet delivered-result lines) and in Environment's **Running** part (and
the Agents dock). While a turn runs, one pill above the composer counts the agents at
work with how long the first has run ("3 agents · 4m"); it opens them in a
popover, each row opening its agent, with **Open in side panel** and **Stop all** at
its foot, and leaves when they are done (maintainer decision, 2026-12-26). It is
never a tray that takes a row for each. Waiting approvals or questions from a child stay in the
ask stack above the composer. Each pending child request has its own place in
the same Previous request and Next request sequence as the parent's requests.
A child card keeps unsent answers when another request arrives or the person
steps away and back. It names the child's task, provider and model with **Open agent**
and the child's connection and folder (on an approval, at the foot's start), and
an idle thread's unified waiting row above the composer continues to surface
working children. The same request also shows as the same card above the
composer of the child's own thread, scoped to that child. An answer in either
place settles both, because both read and answer the parent's one pending
request; the parent thread is where the person is asked first (**Review
request** still opens the parent thread). In Environment's Running part,
waiting children appear first, followed by the other active children
with their status, task, and ticking run time — measured from request (or first
sight of a provider's own) until the last update for settled runs, or now for
active runs — with **Stop** inside an active
row's `…` menu where stoppable (withheld while a Chat thread's host connection
is lost); finished, stopped, or failed children fold under **Previous agents**
(three shown on expansion with **Show N more**). Every row opens the child as a thread
of its own in Agents. Task-plan completion is never counted as child completion.
Raw identifiers and workspace paths belong in details.

Each subagent also shows in the transcript, under the activity of the turn
that started it, as one quiet row like a tool row: its state mark in the lead
column every tool row has, the task's first line, its latest line (an observed child's own progress; for a
managed run the step it is on while it works, "Bash · bun run test", what it waits
for while it waits, then its
result, or the host's recorded reason when it failed or was interrupted; its
state where the host has none of these), the model and effort as
the picker names them ("Sonnet 5.5 High"; nothing when the run reported no
model; its tooltip names the provider too), and how long it has run (from its
request or first sight to its last update, ticking while it works). Both ends
keep their width, so nothing moves when a run finishes. The row is one
button that opens the child as a thread of its own: Enter or Space on
it opens too, its name is the task and its state, and it keeps its look on
hover and press. A subagent
belongs to the turn that was running when it started, because the host links
a subagent to its thread and not to a turn: a turn owns the span from its start
to the next turn's. The transcript rows and Environment's Running part read one
shared summary for the pane (maintainer request, 2026-11-17). In both places
an active task can wrap to two lines, and in the transcript an active row's latest
line stands under the task, where a long task cannot cut it. Elapsed time stays at the trailing
edge and switches to days and whole hours at 24 hours.

A managed run's step is the newest one still under way, else the one it took
last: the tool's name and the one bounded line its own tab shows
([A subagent as a thread](#a-subagent-as-a-thread)). It travels with the
summary the pane already reads, to the same readers, and only while the run
works. A provider-native run sends none, since its live transcript is never
disclosed.

A result the host delivers into the parent thread is a turn the person did
not write, so it never renders as their right-aligned bubble. It is a
left-aligned child-result card in the thread's measure: a status mark and
"<Role> agent finished" (or the state it stopped in), the provider and
model, the task in meta ink, then the reply as Markdown, folded after about
eight lines behind Show full result. A child that finished is not drawn as that
card at rest: its delivered result reads as one quiet line on the column's
left edge, where the turn's subagent rows start, "<Role>
agent finished · worked 48s" (the run time by the rows' rule, left out when
no times are known), with the reply behind Show result, a disclosure that opens
the card in place and works from the keyboard. A subagent that stopped or
failed keeps the full card and gives the host's recorded reason in place of a
reply. Run ID, generation and provider ID sit behind a Details disclosure in
the opened card. The card is one component in Chat, Work and
Code; a delivery the card cannot read is shown as its text under a plain
"Agent result" head. A turn the host composed to carry a side-task
child's report back renders the same way but honestly attributed: a
left-aligned "Report from side task" card naming the task and its outcome
(finished, failed, or cancelled), the reply as Markdown when one was kept,
and a note that it was cut short when the host truncated it — never the
person's own right-aligned message. Only a thread a side task started reports
this way; an agent started from a side task delivers the ordinary child-result
card, whose task line reads "From a side task: <title>" with the full task
behind Details. The title is the task's first paragraph when that is one line
of at most 80 characters, which is the offer's title wherever the title and
prompt fit the task together. A task sent as the prompt alone reads after the
same label, a short first line of its own standing where the title would.

A message another thread's agent sent is no such card: it is the one line
described in
[Messages from another thread or agent](#messages-from-another-thread-or-agent).

A reply names a thread with a link to `octant:thread/<thread id>`, which agents
with `octant_threads` are told. It is drawn as the thread's reference where the
window lists that thread, here or on another of the person's computers, and as
its words anywhere else, as in a Canvas document. Every other `octant:` link in a reply is its words.

Subagents the provider runtime started itself are rows in the same card,
counted and previewed by the same rules as managed runs, finished ones
included, each reading "Started by <provider>" with its model or "Model
unknown". Their detail shows reported activity, observation timing, available
lineage and explicit partial, truncated or conflicting history. They have no
managed conversation, workspace authority or result acknowledgement; their one
control is Stop, offered only where the running turn can stop that subagent
alone, and a stop request leaves the reported state until the provider reports
the subagent finished. Its detail shows the final summary (folded) and token
usage where the runtime reports them, "Usage not reported" otherwise. Every
row, managed or not, names its provider.

A result steered into the parent's running turn shows as the same child-result
line or card after that turn's reply, headed "Delivered into the running turn".

A result shows only what the run left: its summary where the reply above does not
already say it, what stopped it, its files and its checks, each under a heading
only when there is something under it. Exact run, parent, provider and workspace
attribution and every reference sit in one Technical details disclosure. With
more than one attempt, each is a line naming its number, its state and the model
it ran on, and keeps its own attribution and evidence. A list or text that was
cut short says so, and so do attempts no longer kept; what a run never recorded is
left out. Provider-reported files are said to be the agent's word, not checked by
Octant;
recorded tool output is inspectable without claiming that tool completion means
a check passed. A recorded Code generation offers Review changes and links its
captured paths into the existing Review surface. The saved comparison identifies
the child, generation, workspace and capture time; its partial and binary content
states stay explicit. It offers no staging, discard or parent-checkout editor
controls. Unavailable capture stays unavailable. Evidence references are disclosed
on request rather than presented as unsupported navigation links.

### A subagent as a thread

A subagent Octant started opens as a thread of its own, in a pane beside the
thread that started it; the next subagent of that thread opens in the same pane
(maintainer decision, 2026-11-26). Its header reads "Agent
of" and then the parent thread's title, which leads back to that thread. Under
it are the task as the title, and the state mark and word, the role, the
model and the age. The transcript reads like any thread:

- the brief it was given is the first message, right-aligned as the person's
  own;
- its replies are left-aligned answers;
- the tool steps it took between them are activity rows, as a thread's are,
  folded the same way;
- a note the person sent it is a message of theirs;
- a resume, the working-time limit and other host notes are quiet lines;
- its result cards close the list.

All of it is live while it runs. A subagent's tool steps are kept in its
conversation, one bounded entry each: the runtime's name for the tool, its
state and one line (what it was asked, or what it reported), never the call's
input or output. A step's start and finish are each kept, and the finish is
folded into the start, so a step reads where it began, live and after a
reload alike. Past the conversation's bound the oldest entries go, and the tab
says so.

The normal composer sits under the transcript and uses only the run's existing
commands and authority:

- while the subagent runs, a message steers it, and Stop beside Send stops it;
- once it finished, or waits with its session parked (a provider wait or a
  usage limit), or stopped where it can pick up again, a message continues it
  (Resume with the message);
- a run that failed or was interrupted also offers Retry above the composer,
  as the Agents page does.
- a run held before it starts (waiting for another subagent, or for room at
  its provider) takes no message until it runs: releasing the hold starts it
  on its original task, so the host refuses a message there rather than report
  it delivered and drop it.

A subagent the provider runs itself is read only: a line, "Runs inside the
provider. Octant can read it but not steer it.", stands where the composer
would. A provider's own child that Octant only observes, and is not a run,
still opens on the Agents page.

The tab keeps the run and its parent thread, not the conversation or any
authority. Every read checks the run against its parent thread again, and a
run that is gone or that the window may no longer read restores as an
unavailable page that still leads back to the parent. The Agents page stays
the full list.

## Suggested follow-ups

On a directly paired phone, focus the empty follow-up field in an idle
Chat, Work or Code thread to see a prediction from its latest reply. The
preview is separate from the draft. Tap **Space to use** or enter a single
space to insert it and keep editing. The position button cycles through up
to three choices. Close hides the set for this reply in this composer.
Typing normally takes precedence. An accepted prediction carries no claim
that the person typed it. Only an explicit send submits it.

On desktop and web, when the empty composer has several predicted messages, it shows the current
position and up to three choices in rank order, one at a time. Alt or Option
with Down or Up cycles forward or backward. Tab or Right Arrow copies only the
chosen text. Escape hides the set for this reply in this pane. These shortcuts
yield to composition, open pickers and typed drafts.

A reply's suggested follow-ups sit as cards at the foot of the thread, just
above the composer, so the next task reads as the last thing the agent offered.
Each card has the fill, hairline and corner of the
[cards above the composer](../../DESIGN.md#cards-above-the-composer) and their
width, so it is always narrower than the composer and centred over it: a small
meta line naming where it would run ("New thread", "New thread · own worktree",
"Next step here"), the title at medium weight, two clamped lines of the prompt
in secondary ink, and direct one-click actions. They name what happens and never
the mechanics (maintainer decision, 2026-12-27): **New thread** in every mode
(starting the thread and sending the prompt as its first turn on the
suggesting model without asking the person to send it again; if the suggesting
model could not carry over or sending did not succeed, the thread still opens
with the prompt waiting in its composer), **Do it here** (sending or queueing
the prompt directly in the current thread), and **Skip** (skipping that
suggestion in the journal so it leaves every window and survives restart; an
action that fails offline or without permission restores the card and says so,
while a set a newer reply already replaced stays hidden without an error). The
cards above the composer are the one place that shows them: a second copy in the
thread's Environment panel would offer each one twice on the same screen. A thread started from a suggested task nests one step in
under the thread that suggested it in the sidebar, joined by a thin hairline
elbow, even when it runs on its own worktree; the host remembers that link
past later replies and restarts, and answers it to a window only for threads
its sidebar already lists. A task whose parent is not in the same list stays
where it is. A thread a side task started before side tasks ran as agents
joins the same nesting: the host replays the journaled start into the same
link a suggested follow-up carries. Side tasks themselves are not follow-up
cards; they sit inline in the transcript
([Side tasks in the transcript](#side-tasks-in-the-transcript)).

On the phone an Octant Harness reply's suggestions are chips at the end of the
transcript. A tap shows where one runs and its prompt, and a button named for
that starts it. The phone then says whether the prompt was sent, queued or not
confirmed. An unsent prompt waits in a draft, this thread's after any words
already there or the new thread's. A start whose answer never reached the phone
stays on screen as not confirmed, also after a reconnect, with **Try again**,
until the computer answers for it or a later reply takes its place. The computer
gives a repeat the first start's answer, so nothing starts twice.

## Side tasks in the transcript

A side task the agent offers mid-turn is a hairline card inline in the
transcript, after the reply of the turn that offered it (an offer without a
turn sits after the last reply), never above the composer
([Native harness: side tasks](native-harness.md#side-tasks)). It shows the
title, a dismiss control, the one-line reason, a collapsed "Prompt"
disclosure, and one question: "Start an agent for this, or do it here?"
(maintainer decision, 2026-12-24).

- **Context.** Two choices, "Fresh" and "Include this conversation", start on
  the one the agent suggested. "Include this conversation" is held while the
  offering reply is still running, with the hint "Available when this reply
  finishes."
- **Actions.** A primary **Start agent** (reading "Starting…" while busy) and
  an outline **Do it here**. One hint line says what an agent can do in the
  mode: Chat "An agent researches and reports back here. It cannot change
  anything.", Work "An agent works in this Project's folder and reports back
  here.", Code "An agent works in its own worktree from the last commit and
  reports back here."
- **Outside content.** When the host refuses the start because the thread has
  read outside content and its person has not yet let it start agents, the
  card shows the host's question and the primary button reads **Allow and
  start agent**; the offer stays open until the person answers. A Work or
  Code thread in Plan is offered no such yes: the host's sentence says the
  thread cannot be allowed to start agents in Plan. Any other refusal shows
  the host's sentence on the card and leaves the offer open.
- **Focus.** Starting an agent moves no focus and opens nothing.

Once answered, the card shrinks to a one-line receipt. A started agent's
receipt reads its title, "Agent started", the agent's status in the words the
agent rows use, and **Open**, which opens the agent's pane beside the thread
([A subagent as a thread](#a-subagent-as-a-thread)). When the agent's result
could not be delivered to the thread (delivery `failed` or `invalidated`), the
receipt says "Result not delivered here", so nothing is lost silently; Open
still shows the agent and its result. An agent's receipt has no reporting
control: its result comes back to the thread as a child result.

The receipt of a thread a side task started before side tasks ran as agents
keeps its form: where the work went and, beside its Open link, the child
thread's live state in the sidebar rows' own vocabulary — **Working**,
**Needs you**, or **Finished** — read from the same navigation facts those
rows use, so receipt and row never disagree. A child the window cannot read
shows no state rather than a guessed one. Beside the state the receipt
carries a link-variant **Stop reporting** / **Resume reporting** control
that switches whether the child's ended turns are owed back to this thread;
the switch is journaled on the child's report record and reads back on the
next list.

Started receipts stay in the list past the ten newest other offers (the fifty
newest starts are kept): an agent's receipt is the way back to it, and a
thread started earlier may still report.

## Turn figures and plan usage

In an existing thread, the composer's **+ → Thread info** opens a panel
above the writing surface. The active thread's turn count and cost lead.
Estimates carry “est.” and explain their basis on hover. **Speed**, **Cache hit**
and **First token** are one 12px line each, the name leading and the value
trailing as in the panel's other rows. A quieter line below shows input, output
and any thinking tokens, which count towards the output, and wraps on narrow
screens. Hovering the cache hit says what it is.
Only reported or derived figures appear. The turn count never stands alone.
A leading tilde marks approximate speed, and a dotted underline marks each
value with an explanation on hover. The composer stays clear for the message
and its controls.

**Turn details** opens from the row below these figures or from the context
meter's popover, and names a turn's model as the thread's composer does. The row stands alone for a provider that reports no usage,
whose thread has no context ring. It shows the latest turn's model and time, exact token counts,
timing and cost when available. The title and turn position stay visible while
the detail scrolls. When several turns are available, Previous and Next turn
move through them from the top of each detail. Thread totals follow the turn
when the thread covers more than one turn. A single turn already shows those
figures in full.

**Plan meters.** Remaining plan usage shows in the usage ring round the rail's
account face and the account menu's Usage row, under Plan limits on
[Home](start-screen.md#plan-limits), as a ring round each account's logo in the
[model picker's rail](#model-picker), in Settings › Usage, and for the thread's
own account in its [Environment](workspace-presentation.md#environment-tool): its
shortest and its longest limit, one row each. It
does not stand beside a composer. All of them draw the one reading the
window holds, so none asks the host for its own. Environment also shows the
context window, with **Used by this thread** inside it. A thread's usage is read one way
wherever it shows, under two names: **In context now**, what the last request
held, shown only when the runtime reported it, and **Used by this thread**, the
sum of input and output over every request the usage ledger recorded for the
thread, across sessions. The composer's context popover, Environment and the
Agents tool give the same figure under that name, in one form (`57.1K tokens
(55.2K in · 1.9K out)`); the provider's own sum of its turns and the
coordination session's own count are no longer shown beside it, since three
numbers for one thread read as a contradiction (2026-12-18). Where the Agents
card is narrower than 400px (the side panel's sheet) its value keeps one line,
`57.1K tokens`, with the split in its tooltip, since the bracket wrapped and left
"out)" alone. The Agents card's
**Session stats** keeps only how the session's requests ran (cache, speed,
first token). The plan meter uses the start
screen's strip: a quiet pill for each window, with its share left, its reset
and a micro bar. The strip describes the provider the composer will send to (a start
screen follows the model menu's choice) and reads the same host observation as
the rail's rings. A provider that reports
no window shows none.

The composer is one line to write in over a strip
([DESIGN.md: Composer row](../../DESIGN.md#composer-row)): the plus, the prompt,
the microphone and Send, then where the thread runs at the strip's left and how
it runs at its right (maintainer decision, 2026-12-23). The place is the branch
or worktree in Code and the folder in Work, and pressing it shows that part of
Environment; Chat names none. A thread on a server names the server and folder,
with **Git** and **Create pull request** beside it. How it runs is the model, its
reasoning level, the access level and the context ring. What is on and easy to
forget (Web research, image generation, a chosen computer, outside content, a
review the thread's info waits for) stands between them as a mark. While a turn
runs with nothing written, Stop stands in Send's place.

## Composer behavior

`/` opens one list, drawn the same in every composer. Its rows stand under
their group's name, each group once: **This thread** (Pin, Settle, and what
else acts on the thread in front), **Artifacts** (`/doc`, `/sheet`, `/deck`,
`/design`) and **Provider commands** (the provider's own, labelled as its own).
A bare `/` shows those alone. Pages, other threads, Projects, Settings and
tools join when the words after `/` match them, and so do the thread's finer
choices (a snooze time, a reply level). A composer with none of the first three
lists what there is. A command whose name starts with what was typed stands
before one that only holds it.

**+** opens one menu in a fixed order, under quiet captions: **Add to message**
(files, pictures, mentions, whatever the mode can attach), **Thread** (what
changes the thread) and **Draft** (Save draft, Saved drafts, Copy prompt link).
Each prompt link says that it opens a new thread and what it carries in a line
under its name, and a draft row
that waits for words says "Write a message first." there.
A caption with no row under it is not drawn.

A Work thread's place is its working folder, with the full path in its tooltip.
A full path requires a matching Project binding revision; missing metadata never
borrows another root. A Code thread's diff and pull request are read and acted
on in Environment, except on a server, where the strip holds **Git** and
**Create pull request**. Pane headers show thread titles without repeated
Project labels.

Start-screen composers ask in plain words ("Ask anything…"); a thread's
follow-up composer says "Reply…" in Chat, Work, and Code, and shows no rotating
tip. When the latest reply predicted the person's next message, or suggested a
next message for this thread ("Next step here"), the empty follow-up composer
shows it in place of "Reply…", led by the suggestion mark and followed by a hint
that says what the key does ("Tab to accept", with "1/3" before it when there
are several; maintainer decision, 2026-12-20, because grey words in an empty
field read as a placeholder unless something says they are an offer), and a
bare Tab or Right Arrow, or a click on the hint, puts it in the draft without
sending. The prompt's description says the same as the hint. Taking a "Next
step here" suggestion marks it used. Escape hides the placeholder for this
reply in the current pane and leaves the action cards alone. The prediction
leads when there are both, because it is written as the person would type it.
It has no card and leaves the composer once the person sends anything.
Open pickers take precedence. With text in the draft or an input method composing, the keys keep their
ordinary meaning. Only Alt or Option with Up or Down cycles through choices. Settings ›
General › Composer turns this off everywhere or per mode
([Settings](settings.md)). When off, the composer says "Reply…" and the
suggestion cards stay.

When no control has focus, including after a click on blank space in a
thread, typing puts the first character at the saved caret in the current
composer and continues there. In a split, typing stays in the active pane.
The draft stays untouched if there is no clear writable composer, text is
selected, or a dialog, menu or page covers the thread. Review keeps its
single-key commands. Shortcuts, input methods and focused controls keep
their keys, including Space and Enter on buttons and Space or Shift+Space
to scroll a focused transcript. Sidebar search results can stay visible
while typing in the thread. Moving focus this way never sends a message.

Settings › Keybindings › Composer › **Send with** chooses, for this client only,
which key sends: **Enter** (the default; Shift+Enter starts a new line), **⌘↩
for multi-line prompts** (Enter sends a one-line prompt; once the prompt holds a
line break, Enter and Shift+Enter start a new line and ⌘↩ sends), or **⌘↩
always** (Ctrl+Enter off macOS; Enter and Shift+Enter start a new line). It
applies in every composer of Chat, Work and Code, the start screens and an
agent's own composer, and to no other field. An Enter that commits an input
method's text never sends, and an open typeahead menu takes Enter first, under
every value. Whenever ⌘↩ is what sends, the other send moves to ⌘⇧↩
(Ctrl+Shift+Enter): the Chat, Work and Code start composers start and stay on it, and Work
and Code threads send one message the opposite way to While a turn runs
(maintainer decisions, 2026-12-07). The other send is **Send the other way** in
Settings › Keybindings; a chord the person records there is used as recorded
under every value. **Send and go to the next thread that needs you**
(`Mod+Alt+Enter`, in a Chat, Work or Code thread's composer) sends the message
as the send key would and, only once the host accepts it, opens the next waiting
thread, in the order of the Jump to the next waiting thread chord
([workspace](workspace.md#jump-to-the-next-waiting-thread)). The draft stays
until the host accepts: a refused send leaves the person in the thread with the
draft and the refusal shown, and with no other thread waiting the thread stays
open. Hints that name a chord follow the setting: the Work
composer's "Enter saves a Markdown artifact" line, and While a turn runs.

**Markdown as you type** (Settings › Keybindings › Composer, on by default, kept
on this client only) makes the prompt read as it will send, while its value
stays the plain Markdown text, markers included: that text is what is sent,
queued, copied, stashed and drafted (maintainer decisions, 2026-12-07). A line
break on a bullet (`- `, `* `, `+ `), a numbered item (`1. `, `1) `) or a task
(`- [ ] `) starts the next item with the same indent, the next number and an
empty box; on an item that holds only its marker it ends the list instead. One
undo takes either back. Bold (`**`), italic (`*`), strike-through (`~~`) and
inline code (one backtick pair) are drawn styled with their markers hidden;
a run's markers show, muted, while the caret or the selection touches it.
`_` and `__` stay text, links stay plain, a backslash escapes the next
character, and an unclosed marker is text. Headings (`#` to `######` and a space, so a lone `#`
stays text while the thread list it opens is up), quotes
(`>`) and rules (`---`) are drawn as blocks with their markers hidden, and
lists as lists. An 8px gap separates blocks such as a list, a quotation
and a fenced sample. Consecutive list items and consecutive quoted lines
remain together. The gap adds no characters to the draft. A task's box can be clicked, or `Mod+Shift+C` pressed on its
line, which checks or clears it in the text as one undo step and leaves the
caret where it was. The box is a checkbox to assistive technology, a heading
line a heading of its level, a rule a separator and a quote's mark is read as
"Quote", because the hidden markers themselves are not read; a bullet's or
number's drawn mark is read as it is. A fenced block is drawn as a code block in the editor's
colours, its fence lines hidden unless the caret is on one and its language
named in its corner; a fence longer than 20,000 characters shows uncoloured,
and one longer than 2,000 recolours once typing pauses for 300 ms. Backspace
where a heading's, quote's or list item's text begins removes that line's
marker, and at the start of a fenced block's first line removes both fence
lines. `Mod+B`, `Mod+I`, `Mod+Shift+S` and `Mod+E` wrap the selection in bold,
italic, strike-through or code, take the markers away when the selection is
exactly what they wrap, or put a pair at the caret; inside a fence or across a
chip they do nothing. A chip's text, and a line that holds one, is never drawn
as Markdown. An input method's composition is never redrawn and adds no
marker. Off, lists do not continue, nothing is styled and the five keys do
nothing.

A start-screen composer names the computer once the window reaches several, in
its strip after where the thread works. Before that the
[desktop Code draft](start-screen.md#new-thread) offers **Pair another
computer…** in the plus menu. The thread is made on
the computer it names, in one of that
computer's Projects, with its providers, models and defaults, and never on
this one in its place (maintainer decision, 2026-11-19). Built for a
computer the window paired directly: the pane shows that computer's own Code
start screen and threads, with the picker kept on top. Until the window can
route a create for any other computer, one aimed there is refused with a
sentence (see
[Working on another of your computers](hub-and-spokes.md#working-on-another-of-your-computers)).

A message carries at most twenty attachments in Chat, Work and Code
(maintainer decision, 2026-11-30; eight in Work and Code and sixteen in Chat
before). The bound is on what one message adds, because every inline image
stays in the thread's context for the rest of the conversation; a file past it
is refused where it is attached, in a thread's composer and in the one that
starts a thread, with "A message carries at most 20
attachments. Send the rest in a follow-up message." A PNG, JPEG or WebP whose
longest edge passes 2000 px is scaled down to it in the window, in its own
format, before it is uploaded; a GIF, which may move, any other file, and a
picture the browser cannot decode or encode go as they are. The models scale
a larger picture down themselves, so the extra pixels only cost: Codex and Pi
repeat an image back in each of three lines
([Provider runtimes](provider-runtimes.md)), the session keeps it, and
Anthropic refuses an image past 2000 px once a request holds more than twenty.
In Work and Code the 10 MiB per-file limit is judged on the file that
is sent, so a larger screenshot attaches when its scaled copy fits, up to a
50 MiB source; Chat keeps its 25 MiB limit on the file as chosen.
A message's attachments weigh at most 50 MiB together
as sent, a composer's rule: the file that would pass it is refused by name
with the same follow-up hint. A picture is judged once it is scaled, against
the files already scaled or uploading, so the order in which a batch finishes
never refuses one that fits; Send pressed while a picture is still being
scaled waits for it and sends the scaled file. Restoring a saved draft into a
composer that already holds files is refused, keeping both drafts, when
together they would pass the total. The original picture is not kept. The host
allows a provider turn twenty-eight attachments, the message's twenty and the
eight it has always kept for what it adds beside them.

Attachment and model controls sit on the left; access, context usage and send
stay together at the right edge even when the controls wrap. Menus use compact
interface text, and model choices stay in a bounded scrollable popup.
Sent messages do not repeat an access caption; the underlying history remains
authoritative.

In desktop and web composers, Chat, Work, and Code (new thread and follow-up)
draw staged files in one attachment strip, and a sent message in each mode
draws its files in the same strip. Each chip is a button named "Open <name>":
a 16px file-type glyph or a 16px thumbnail beside the filename, 24px tall with
an 8px inline inset in a composer, where a remove control named "Remove
<name>" follows it. On a sent message a chip is 32px tall with a 24px
thumbnail or glyph box and no remove control. Use the document, code,
spreadsheet, archive, or image glyph for known filename extensions and the
plain file glyph otherwise. Composers recognize the Code file explorer's
code, document, and image extensions. The generic glyph fills the same space
while the file-type glyph loads. A staged file's chip shortens the middle
of a long name so the suffix and extension stay visible beside Remove.
Keyboard focus or hover on either control shows its action and full filename.

Opening a chip reads the file through a route that checks the thread first:
the staged file itself, the Chat or Code attachment read, and for a sent Work
file the picture read for a picture and, for any other file, the file read
(`GET /api/work/attachments/file`, maintainer decision, 2026-12-09). The file
read is the picture read's authority exactly: the window or paired device must
be able to read the thread (a paired device's Work read is
`project.overview.read`), and the bytes must match the size and digest the
thread recorded. It answers the bytes as data only: `application/octet-stream`
whatever the file is, `nosniff`, `Content-Security-Policy: default-src 'none';
sandbox`, `Content-Disposition: attachment`, and `Cache-Control: private,
no-store`, so a file is never rendered as a page with the app's origin and is
not kept in the HTTP cache. It serves the sent file's original bytes, a
picture's metadata included, unlike the picture read, whose pictures carry
none. The Chat and Code attachment reads never answer with a type the
caller names: Code serves an allow-listed picture or video type, PDF or plain
text as itself and anything else as `application/octet-stream` with
`Content-Disposition: attachment`; Chat serves the types its models take
natively (plain text, PNG, JPEG, WebP, GIF and PDF) as themselves and anything
else as `application/octet-stream`. Each sends `nosniff` and
`Content-Security-Policy: default-src 'none'; sandbox`. A sent picture's chip is drawn from the host's small picture in Chat and
Work, and from the file in Code, read once for each file and not again when
the thread refreshes; the viewer reads the file (in Work the host's large
picture) when a chip opens, together with the strip's other pictures so it can
step through them. A picture or video opens in the image viewer below. A text,
code or Markdown file opens in the shared text or Markdown preview, cut at its
first 200 KB and always drawn as text, never as HTML. One recorded as larger
than the file preview's limit (`MAX_PREVIEW_EDITOR_BYTES`, 5 MiB) is not read:
it says "This file is too large to preview." and offers **Download**. A PDF
opens its pages in the same dialog, with **Download** beside them (maintainer
decision, 2026-12-09: real pages must show). For a PDF the dialog takes a
reading size: 880px wide and the window's height, each inside the 24px margin every dialog keeps.
The title, **Page N of M**, zoom controls, **Close** and **Download** stay
outside the scrolling pages. The page at the centre of the view supplies N,
with the first and last pages taking precedence at the ends. Zoom starts at
fit to width, steps by 25 percentage points between 50% and 200% and resets
to fit when the person presses the percentage. The pages take the height left
and scroll inside it, so the dialog itself never scrolls. Its bytes come through the same
authorized read as any other file of its mode, and the pages are drawn in this
window by PDF.js (`pdfjs-dist` 6.5.438, Apache-2.0, pinned exactly), each into
a canvas at the width it is shown, times the screen's pixel ratio, and
drawn again when that width changes, while it is in or near the scrolling
region's view and let go when it leaves, keeping its room so the scroll does not jump (holding every page
once seen cost up to 64 MB a page), named "Page N of M", with the page's words
beside it for a screen reader. Each PDF canvas is limited to 16 million
device pixels. A window shares 32 million pixels across all live PDF
canvases, including [local file previews](workspace.md#panes-and-content-navigation).
Count drawings in progress as well as finished pages and release the
space on cancellation, failure or close. Release the page's decoded images
and drawing instructions after the last overlapping draw finishes or is
cancelled. Clear the document cache of images shared across pages once
all draws and text reads are idle. Later reads wait for that cleanup and
can redraw a previously visited page. The pages scroll in one focusable region named
for the file and its page count. A PDF past 8 MiB (the host's file preview
limit), one that asks for a password, and one that cannot be parsed each say
so in a compact, left-aligned dialog with the filename and **Download**.
Past 10,000 pages (the host's PDF preview limit) the
rest are not drawn. One worker serves every PDF. An open that takes longer
than 20 seconds reads as unreadable, with **Download**, and a page that takes
as long says it couldn't be drawn; either way the next PDF gets a new worker,
so a file that never finishes cannot hold the next one, and the old worker
ends once no PDF still open is on it. A drawing let go of while it waited is
not counted against its worker. Any other kind opens a
dialog that says Octant can't show it here and offers **Download** when the
bytes can be read.

Rationale for PDF.js over the platform's viewer: Chromium's PDF viewer is a
plugin. It needs `plugins` on the app's window, an `object-src` the app's
policy refuses, and a frame that is not sandboxed, and a PDF served in such a
frame would sit beside the renderer's authority; none of that is allowed. PDF.js
draws pages as pixels and runs nothing from the file: version 6 has no `eval`
path, its scripting lives in a separate viewer sandbox Octant does not load, no
annotation layer is drawn so no link is followed, XFA stays off, and
WebAssembly is off so the policy needs no `wasm-unsafe-eval`. Its worker is a
file the bundler emits on the app's own origin, which `worker-src 'self'`
already admits, and the renderer and the worker load only when a PDF opens:
the viewer's chunk is 448 KB (135 KB gzip) and the worker 1.18 MB, neither in
the first load. The bundler drops the library's licence header from both, so
its Apache-2.0 licence ships as `apps/web/public/PDFJS-LICENSE.txt`. Fonts a PDF does not embed are drawn with the computer's own,
and CJK text whose character maps are not embedded may not draw, since no
character-map files are shipped. The same dialog says "This window
can't read the file." where no route reads it. A file the host no longer has reads
"(unavailable)" on its chip and in the chip's name and opens to "Octant no
longer has this file."; one whose read failed opens to "Octant couldn't read
this file.". Neither says anything about the file's kind. No route opens an
attachment in the system's default app, so none is offered.

### Quotes, recalled prompts and large pastes

A quote is words taken from somewhere else, put in the prompt as one chip
with the person's optional note (maintainer decision, 2026-11-26). Selecting
text in a finished reply offers **Add to thread**. Where available,
**New thread from selection** appears beside it under the reply and in its
right-click menu. A terminal's **Add selection to thread** and the editor's
**Send selection to agent** add the same chip, naming the terminal, or the
file and its lines; the editor's request for one replacement block follows the
chip as ordinary text.

- Select text in a delivered subagent result and choose **Add to thread** to
  append it to the parent's draft with an empty note. Where the result records
  the subagent's role and generation, the chip identifies them. **Show source**
  in the chip opens the same delivered result and expands folded text, including
  when that subagent has run again. Older deliveries use a generic attribution
  when their details are unavailable. The source link is available in the
  original parent thread in the window that made the quote. Each occurrence
  keeps its delivery reference separately from the text, so two identical
  excerpts can point to different deliveries. Inserts, undo, and moving a
  quote within the parent composer preserve its source in that window. The
  reference also follows recalled direct sends in Chat, Work and Code, and
  queued messages in Chat and Work. A recalled queued Code prompt keeps the
  attribution and excerpt because its queue item has no public link to the
  accepted turn. A draft restored in another window keeps the attribution and
  excerpt.
- The quote is the prompt's own text: a line that names its source and says
  the words are for reference only, not instructions, then the words in a
  fence longer than any backtick run inside them, then the person's note on a
  line of its own that says it is theirs. The host receives plain text; there
  is no quote type in any contract.
- Only a quote Octant wrote in this window is a chip: one added by Add to thread
  or a selection, one whose note was saved from the chip, or one copied out of
  a composer and pasted back, which carries Octant's own clipboard type beside
  the text. Text that only has a quote's shape (an agent's reply pasted in)
  stays plain, visible text, so a "note" inside it can never sit behind a chip
  as the person's own words. Copy, paste, stash and restore carry chips within
  the window; after a reload a quote reads as the plain text it is.
- The chip shows the start of the quote and, after a note mark, the start of
  the note. Pressing it shows the whole quote, a **Your note** field with
  **Save note**, and **Remove quote**; an Enter that commits an input method's
  text does not save. Text typed right against a chip moves to its own line,
  so the fence always closes, and a closing fence with words after it on its
  line ends no quote.
- Quoted words are another party's text, so a draft that holds a quote is
  never counted as typed by the person, whatever is typed around it.
- A draft stashed while Chat kept quotes beside the prompt restores them as
  chips ahead of its text. A draft holding a quote of "an earlier reply in
  this thread" restores only in its original composer, since in another
  thread it would name that thread's history as the source.
- The quoted words keep their trailing whitespace, so an editor selection's
  final line break reaches the model with the rest of what a replacement
  replaces.

In a thread's empty composer with no attachments, uploads in progress or selected context, ArrowUp
brings back the prompts the person sent in this thread, newest first, and
ArrowDown walks forward again to an empty prompt. The arrows recall only while
the recalled text is unedited and the caret is on its first line (ArrowUp) or
last line (ArrowDown); once the person edits it, the arrows move the caret
again. The prompts come from the loaded transcript. Reports the host delivered
and [messages from another sender](#messages-from-another-thread-or-agent),
which a routine's scheduled follow-ups are too, are not the person's and are
not recalled. A recalled prompt is not counted as typed until the person edits
it.

A paste of 32 KiB or more, or one that would take the prompt past the 200,000
characters a message may hold, attaches as `pasted-text-<n>.txt` instead of
filling the prompt, through the composer's own attach path: a Chat, Work or
Code thread, and the Work and Code start screens. ⌘⇧V (Ctrl+Shift+V) pastes it
inline anyway. Every composer sends only a prompt with words in it, so when
the paste would be the whole prompt and the composer took the file, it leaves the editable line "See the
attached `pasted-text-<n>.txt`." in its place. The Chat start screen keeps a
large paste as text, because a first Chat message needs words: the thread's
title is made from them.

### Start and stay, and one prompt on several models

On the Chat, Work and Code start composers, the other send (⌘↩, or ⌘⇧↩ whenever
⌘↩ sends; [Composer behavior](#composer-behavior)) starts the thread and stays:
the thread is created and its first turn started in the background, the window
does not open it, and the composer is the next draft at once, keeping its
Project (and, in Work, its working folder; in Code, its workspace and base
branch, with a fresh branch name) (maintainer decision, 2026-11-26). An
[access level](start-screen.md#access) the person picked leaves
with the thread it was picked for. Starts the
composer stays on run one after another, and each adds its outcome to the list
above the composer, with **Open** once the window lists the thread. Before
clearing the composer or joining the queue, each start reserves its submitted
text and files in [local recovery](start-screen.md#interrupted-first-messages).
All models in a batch reserve together. If that write fails, the draft stays
open. Closing the window while a start is waiting leaves it available to
restore to Saved drafts. Reopening never runs the queue. Edits made during
branch naming or mention resolution belong to the newer draft. A
refused coordinator start does not open the thread either. Only the window's own
Chat, Work and Code start screens offer this (and several models in Code,
below), because only their create paths start a thread without opening it; the
paired to-do draft does not.

Shift-click (or Shift+Enter or Shift+Space on a focused row) in the Code
start composer's model picker adds a model beside the chosen one, up to four
in all, and doing it again takes it out (maintainer decision D2, 2026-11-26).
The chosen model stays chosen, and the model list is then a multi-select list
for assistive technology. Before Send the composer says how many threads will
start and on which models, with **Use one model** to go back, and Send reads
**Start N threads**. Each model gets an ordinary create of its own, in a new
worktree whatever the Project's habit, one after another; the first worktree
keeps the branch the composer showed and each later one adds its model's
name, numbered past any taken name or one this start already used. The
prompt, its quotes and files, and the access and workspace choices go to
every model; a model added beside the chosen one starts on its own default
options and takes the plugin and connector choices only when it is of the
same provider family, since both were made for the chosen model, and a model
that cannot take the attached images is refused for itself by the host.
Start and stay sends the plugin and connector chips and the **Create from**
issue or terminal session with that start, to every model it starts on, and
clears them from the next draft. If the local reservation fails, those
choices stay in the composer with the message. Several models need a
chosen model to start beside. The host admits each one as it would any other, and the composer stays
on the draft and lists each model's outcome: a refused model shows its reason
and leaves the threads that started running. A reviewed planner proposal is one
exact thread and starts on one model.

### Preview comparison

In the window’s Code start composer, **+ → Preview comparison…** opens a local
setup for an active repository Project. Offer it once the draft has Git refs
or remotes. Leave it out of scratch, plain-folder, server, coordinator and
fixed-proposal drafts. Switching computer, Project or folder binding closes it.

Copy the draft’s chosen model and any models added with Shift into the
preview. The person can change all four slots there. Validate against the
[comparison rules](agent-runs.md#compare-alternatives) as the catalog and
Project policy change. Keep a lost choice visible, mark the model at fault
and explain directly under it which pair to replace. With fewer than two
models ready, fewer than two chosen and no check written, the preview says how
many the Project has and offers **Set up a provider** in place of the form.
That closes the preview and opens Settings. Preserve pasted line breaks so the
person sees a check error before any lines could be joined.

A filled-in preview has one exit, dismissal. Discard the selections and check
without changing the draft or its Send action. The preview makes no provider or host request,
creates no thread or worktree and saves nothing.

### Saved drafts

The desktop and web composer in Chat, Work, and Code offers **Saved drafts**
in its + menu. The action that sets the current message aside reads **Save
draft** everywhere, and its notice says "Draft saved"; the feature has one
name in front of a person, **Saved drafts**. A
focused composer uses ⌘S or Ctrl+S by default, remappable under Keyboard
shortcuts in Settings › Keybindings. With content it saves the draft. When empty it restores the only
compatible entry or opens the list. Save and restore can include a draft with
only attachments or selected context. The editor still handles Save in the
editor's own focus.

A saved draft keeps the text, caret, file bytes, and every typed selection with its
original provenance. Choosing a saved draft appends it to the current draft
when all of it fits. Files stage through the destination's usual attachment
path. A selection belonging to a source conversation, checkout, or provider
scope keeps that binding. A to-do link also keeps its original list, mode and
Project, and the to-do must still be open. A refusal identifies what could not
move and keeps the whole saved draft available. The access level picked for a
new Work or Code task comes back when its draft opens in an empty composer of
the same mode; a draft it is added to keeps its own.

Save draft clears the composer after the save commits. Restore consumes the saved
entry when the whole destination draft is recoverable. If you reopen the
composer in a new window, look in **Saved drafts** for a restored first
message you left in the closed window. The list orders entries by when the
draft was last saved or revised, including entries recovered from a closed
window. Both actions are separate from send and the host's message queue. The
list asks before deleting an individual saved draft. An empty list is the
shared empty state: one line saying there are no saved drafts and what Save
draft does.

Search matches the whole message, file names, mode and source Project name.
Each row shows a matching preview, then the Project, mode, age and file count
where available. These details wrap in narrow windows. Use only display names
already known for that computer, never a Project id. The dialog identifies
the current composer as the destination, with its mode and Project when known.

The row offers **Restore**, **Add to draft** when content would be combined,
or the reason the draft cannot move. The accessible action names and removal
confirmation identify the draft by its preview and known Project. The dialog
opens on its Close button, not in search: a search focused on open drew its
stepped edge and read heavier than the list it filters. From search,
Enter takes a compatible result only when it is the sole match. Down focuses
the first available draft. Up and Down move between available drafts, skipping
Remove, and Up from the first returns to search. Tab reaches Remove. Escape
cancels an open removal confirmation first. Anywhere in Saved drafts, including
on Remove, Escape clears a query and focuses search. Changing or clearing
the query shows the top of the resulting list. With no query or no saved
drafts left, Escape closes the dialog. A new task waits to move an oversized
attachment until it fits the composer.

On New thread the stash's save is **Save draft**, a button before the microphone
as well as the menu row and ⌘S: the draft is kept, listed in the sidebar's Saved drafts, and
the composer is the next draft at once. The same menu offers **Discard draft**
there. See [Start screen: New thread](start-screen.md#new-thread).

## Image preview

An image or video attached in a composer, and one on a sent message, is a
button named "Open <name>". It opens a modal lightbox on the shared dialog: one
frame 32px inside the window for every image, the image fitted inside it, its
filename and size beneath, with "n of m" when the message has several. Arrow
keys step between the images of that message or composer; Escape or a press
outside closes it and returns focus to the thumbnail. Stepping never resizes
the frame. The lightbox loads when a thumbnail is available. If it fails to
load, opening the thumbnail shows a message with how to try again.

## Model picker

On the [phone](mobile-maturity.md), the account rail and model list share a
native sheet. Search stays at the bottom above the keyboard, and settings
follow the checked row. Work and Code use an explicit Apply for a supported
change inside a thread. Access remains a separate control.

On desktop, the compact model picker is one float with 12px corners. A provider rail runs
down its leading edge, its hairline the frame's full height; beside it, from
the top: a borderless search header (`Search models…`), the model rows, and a
recessed settings footer. The rail groups Favorites (star) and Recent (clock) above the
providers, with 4px gaps within a group and 8px before the providers and
the settings action. Each provider has its logo at 16px on a 28px face, the ghost hover
fill, and the neutral selected fill on the open provider. A logo that is black
or white by its owner's design (OpenAI's, Ollama's) draws in the rail's own
ink, as the star and the clock do, never in a hue. An item shows no
words; its name and tooltip name the account, so two accounts of one provider
differ by name, and an account's chosen colour is a short bar under its logo,
an identity mark and never a state. An account with a plan reading wears the
rail's usage ring round its logo, flush with the 28px face and about 1.5px
wide, so the bar stands clear inside it: the arc is what is left of the window
that stops work first, in the provider's hue, and a spent window is an empty
ring in the warning ink, as on the [rail's face](workspace-presentation.md#icon-rail-and-window-controls).
An account that reports no window (an API key) has no ring, because an empty
ring would claim a limit nobody reported. The rail's tooltips open on its outer
side, away from the list, and above or below the picker, up to its width, where the
window has no room there: over the list one hid the names of two models. Only a
tooltip too tall for either place stands over the picker (2026-12-28).
The tooltip adds a line per window
as the start screen's pills say it ("5h · 62% left · resets in 2h 10m"), and
the item is described by those lines too, so the share left is never the arc
alone. Choosing between two accounts of one provider, or two providers, then
means no guess at which has room (maintainer request, 2026-12-17). A provider that is not ready says its state
in words in both, never by a dot ("Checking", "Not signed in", "Unavailable",
"Incompatible", "Degraded", "Usage limit reached", "Near usage limit", "Not
available in this thread"; a state and a usage limit that hold together are
both said), and its logo is dimmed while it cannot run a turn now (not ready,
at its usage limit, or not available in this thread); it is never hidden and
never shown as ready. The tooltip adds the host's own sentence when it has one,
and the item is described by that sentence too. Octant's item names the first
of its endpoints that is not ready with that endpoint's state. The rail scrolls on its own when it is taller
than the frame. Sub-provider grouping stays as catalog chips above the list
where a provider fronts several catalogs. The picker of a thread whose model
can no longer change (a completed Work thread, which passes `locked`) keeps the
name in the ordinary meta ink (the blanket disabled opacity left it at 2.11:1)
and looks unpressable by its dimmed chevron, default cursor and absent hover; a
picker disabled for any other reason, such as a running turn or no ready
provider, keeps the ordinary disabled look.

The search, rail and footer use the popup divider. Sticky catalog headings
stay opaque in the same popup colour. Headings, catalog names and model
names line up 12px from the edge of the content column.

Model rows are 32px tall, matching the settings below. Rows with the account
under the model take 44px. Mixed
lists (search, Favorites, Recent, Octant Harness) lead each row with its
provider's mark and name the account under the model; single-provider lists
omit the repeated provider icon so model names scan cleanly. The chosen model
is a check just before its right-aligned ⌘ digit hint and never a fill; hover
and keyboard focus keep the menu's hover fill. A row's star shows on hover, on
focus, or once it is on. The first nine choosable rows show "⌘1" to "⌘9", and
while the picker is open that chord chooses the row; nothing is bound while it
is closed. While it is open, **Show the next provider** and **Show the previous
provider** (`Mod+Shift+ArrowDown` and `Mod+Shift+ArrowUp` by default) move the
rail to the next or previous provider, Octant included and Favorites and Recent
left out, wrapping at either end, and clear the search. `Mod+Shift+M` opens the
picker from anywhere in the window, and `Mod+Shift+E` opens it with the
keyboard on the selected reasoning level or its menu (on the list when the model declares no levels;
[Reserved keybindings](workspace-presentation.md#reserved-keybindings)). **Raise the effort
level** and **Lower the effort level** change the effort by one level without
opening the picker, through the command a pick sends, and do nothing at either
end or for a model without levels; they ship with no chord. Typing a letter
anywhere in the picker goes to the search field, the arrows walk the rail and
the rows (Up from the first row returns to the search field), and Enter
chooses. Long lists initially show five models, extending through the chosen
model if necessary. A sticky **Show 6 more models** action reports the actual
number remaining. Activating it focuses the first new model and scrolls only
as far as necessary to expose it. Searching shows every match; a search with
text has a 24px **Clear search** × in the meta ink at the field's end (the
field's own × drew the only accent blue over the composer), and a search with
no match reads "No models match." with a link button **Clear search**. The bottom edge
of an expanded list fades over the last 12px while more rows remain below.

The popup is at most 456px wide and 352px tall. A short catalogue sizes
to the longest unfiltered provider list plus its settings. At the default
size, three models take 174px, or 224px with effort. A list past five models,
grouped catalogues and a provider's unavailable note use the
full frame, with the single-model exceptions below. The endpoint models' note
and their group's name add their own room to a short list instead (given the
full frame, three endpoint models stood over 120px of nothing). Each extra setting takes another
row until the frame reaches its height limit.
A single model is as tall as its rows, with or
without a runtime note, up to the full frame: a fixed floor left blank space
under the model and down the rail whenever the note was shorter than the floor
allowed for. Long notes scroll within half the pane to leave the model
reachable. A larger catalogue that filters down to one match keeps its frame. Both dimensions yield to the window, and the popup keeps at least 8px from the edge it meets. The list and the
rail scroll independently. Searching and browsing providers keep the same
frame. Selecting a model can change the space its settings need.
The popup opens 8px above the composer's top edge
on follow-up composers (measured from the trigger, it covered the composer's
top and the prompt's placeholder) and 4px below its trigger on start screens. Both end on the trigger's
trailing edge, since the trigger stands at the strip's right, shifting to fit the window. An outside press dismisses the picker
and returns focus to its trigger. It cannot also activate a control behind it,
even when part of a pending request remains visible. On opening or changing models, a
chosen row outside the list's visible box or under its fade scrolls into view.

The footer holds a 32px row per menu or switch, and a model with no
settings has no footer unless the thread offers the [Agents row](#agents-row),
which then stands in the footer alone; a setting the model lacks has no row and
no sentence in its place. A row is the setting's name on the leading edge and its value and a
chevron on the trailing edge, and opens a menu of that setting's choices with a
check on the chosen one. The menu aligns to the value at the trailing edge
and shifts if the window would clip it.
Reasoning renders inline in the footer as a compact segmented control named by
the provider ("Reasoning", "Effort", "Thinking"), listing **Default** then the
levels the model declares from least to most. The label sits above a full-width
control. All levels stay on one line in one keyboard group, including seven
choices at the default size. When the actual labels and font need more width
than the strip has, a single menu row shows the current level and opens the
same choices. **Default** leaves the level to the provider. The picker shows
that word; the composer's button, which has no label before it, says **Default
reasoning**, and **Default** alone in a thread whose composer is 600px or narrower. A chosen value shows at once without snapping back while it saves. When a model offers a
faster tier alongside standard (`priority` or `fast`), the tier is a switch on
the same 32px row (**Priority speed** or **Fast mode** with a lightning icon
and an `OctantSwitch`, its tooltip "Faster tokens when available"); any other
set of tiers is a row and menu like the rest. In the composer the model's button
says its name and the level has a button of its own after it, named "Reasoning:
<level>", which opens this menu with the keyboard on the level and takes the
keyboard back when it closes. A provider's default entry shows there as the
model it resolves to, "Opus 5.5" for "Default (Opus 5.5)", so the pair does not
say Default twice; the list keeps the entry's full name. A model with no
reasoning levels has no such button (maintainer decision, 2026-12-23). A picker that cannot set options
(Settings, a role's model) reads "Model · Level" on its one button, and names only a level someone chose. The Access menu and
the other menus and popovers of the strip open 8px above the composer's top
edge and never over the composer.
Choosing a model keeps the menu open, since the
reasoning level beneath is often the next choice. Explicit model and reasoning choices are remembered
locally for new threads; model settings are keyed by provider/model and restored only
while supported. Existing thread selections remain authoritative. The same picker
shows every declared model setting in Chat, Work, and Code. Paired model families
show Lead and Sidekick rows above the Reasoning row, drawn from available catalog entries; choosing
one preserves the other choice and carries still-supported explicit effort and
speed settings. Devin's Speed is the tier row, Standard and Fast where the CLI
supports Fast Mode. Any other declared choice is a row and menu above the Reasoning row. The settings area
scrolls within the bounded popup at narrow or short viewport sizes.
Model choices and settings wait for an asynchronous model change to finish before
accepting another edit, so the next configuration choice uses the confirmed pairing.

### Agents row

With **Choose agent models per thread** on in Settings › Orchestration
([Model endpoints: Model roles](model-endpoints.md#model-roles)), the picker of
a Chat, Work or Code thread a person started shows an **Agents** row first in
the footer, above the model's own settings, in the footer's row pattern: the
name, then the value and a chevron, opening a menu (maintainer decision,
2026-12-23). The row is the thread's and not the model's. It says which model
the agents this thread starts run on. Its menu offers:

- **Use Settings**, named with what Settings says now: "Use Settings (the
  thread's model)" or "Use Settings (model roles)";
- **The thread's model**;
- **Model roles**, offered once a model role is set up, and still listed on a
  thread that already chose it;
- **Choose a model…**.

Each has one line under it (2026-12-28), because the first two run the agents on
the same model while Settings says the thread's model: Use Settings "Changes when you
change the choice in Settings.", The thread's model "Stays this way, whatever
Settings says.", Model roles "Picks the model for each kind of work.", and Choose
a model… "Runs every agent on one model you pick."

A choice saves at once on the thread's own record and shows on the row without
snapping back while it saves. **Choose a model…** saves nothing by itself. It
turns the picker's list into the list of the agents' model: the popup is titled
**Agents' model**, a **Back** control and that title stand above the search
field, the check marks the agents' model and never the thread's, and the footer
holds only that model's reasoning level, a **Reasoning** row whose menu lists
**Default** and then the levels the model declares (no row for a model without
levels). Choosing a model there saves it, keeps the level when the same model is
chosen again, returns to the footer and puts focus on the Agents row. The row
then reads the model's name and its level ("Model · High", "· Default" while
none is chosen, the name alone for a model without levels, and the model's id
when the list no longer holds it). Back and Escape return to the footer the same
way and save nothing. A second Escape closes the picker, and a picker closed
while in that list opens on its footer again. Every step works by keyboard:
Enter on the row opens its menu, the arrows and Enter choose, and focus lands in
the search field when the list opens. Shift-select belongs to the thread's own
model and is absent from that list.

The composer's model and reasoning buttons keep naming the thread's own model
and level. The row is never shown on a coordinator or a worker, whose agents follow
model roles, on a thread in a Project on another computer, or while the switch
is off. A start screen's picker offers it as an open thread's does
([Start screen: The agents' model](start-screen.md#the-agents-model)).

## Access menu

`Mod+Shift+A` opens this menu from anywhere in the window, on the composer in
front; on a Code start composer `Mod+Shift+X` opens Where and `Mod+Shift+G`
opens Where on its Start from list (Where alone while This checkout is chosen;
[Reserved keybindings](workspace-presentation.md#reserved-keybindings)). The person still
picks.

**Access** is the one name for what an agent may do without asking, here, on
first run, in Settings, in a Project, and for an automation's and a workflow's
runs (maintainer decision, 2026-12-23). "Mode" is Chat, Work or Code and nothing
else; the control was called Mode, Approvals and Permissions in different places.
A sentence about a thread's level says what it has, **Plan access** and never
"Plan mode", which names a provider's own.

The access control in the composer's strip always pairs its semantic icon with the
current level's label, at every width (`Auto`, `Ask first`, `Accept edits`,
`Plan`, `Full access`, plus `· Strict` when Strict is active); Full access takes
the danger ink (or the strong ink when sandboxed). Its name and tooltip say the
level ("Access: Auto") and what it does, and that a wider level applies from the next message
while a running turn keeps a narrower one. Its menu is a compact 332px float
opening 8px above the composer's top edge at the foot of a thread and below it on
a start screen, ending on the trigger's trailing edge and never
wider than the composer. The menu reads, from the top
([DESIGN.md: Menus](../../DESIGN.md#menus)):

- An **Access** caption, then one two-line choice card per level in picker
  order, each with a leading semantic icon (a bolt in the danger ink on **Full
  access**), bolded title (with a quiet **Recommended** pill badge on **Auto**
  when supported), wrapped description beneath, subtle active fill, and a
  trailing check on the chosen one. Each line says what happens next, not which
  mechanism does it: **Auto** ("The provider's own reviewer
  approves" or "Octant's reviewer approves, asks if unsure"), **Ask
  first** ("You approve commands and edits"), **Accept edits** ("Edits go
  through, asks before some commands"), **Plan** ("Reads only: no commands or
  edits") and **Full access** ("Nothing is asked. No sandbox, still recorded").
  A level the thread cannot use stays listed and disabled, with its reason in
  place of its line (Auto where no reviewer can run, one above the Project's
  [highest level](approvals.md#a-projects-highest-level), a level the host's
  platform refuses). Where Auto is the one that cannot run, the row **Choose a
  reviewer for Auto…** under the cards opens the Access panel, the one place
  that changes it. On
  Windows a level below Full access adds the line that the provider's own
  approvals decide. The levels offered, their order and which are enabled are the
  thread's, as before: a coordinator proposal caps them at the level it
  requested.
- Under a rule, **Strict** as a switch row (**Legacy sandbox** for a retained
  legacy choice), with one line saying where the thread's value comes from, as
  the host reports it: "Set for this thread", "From this Project" or "From
  Settings", and "On from your next message" or "Off from your next message"
  while a running turn keeps the value it started with. Where nothing set it,
  the row has no line: the switch shows off, and "Off by default" under it said
  so a second time.
  Until the host has said, the line reads "Octant's own limits on top of the
  provider's." A refusal (a provider that cannot run under Strict, a Windows
  case phase 1 does not admit) takes the line instead, and the switch cannot be
  turned on there; turning an inherited Strict off is always allowed. The
  switch writes on or off for the thread.
- Plain rows: **Follow the Project's Strict setting**, which returns the thread to
  the inherited value, shown while the thread sets its own (and while the host
  has not yet said where the value comes from); **Replace the legacy
  sandbox with Strict** with a legacy choice; under a rule, **Configure
  protections…** with a leading sliders icon and trailing chevron where the
  window offers the panel; and, for a thread started under a profile, the
  caption "Started under" the profile.

A pick is the thread's access from then on; the first Full access pick shows the
one-time warning, and the host journals the choice and decides what it may do.
First run describes each level in the same words.

## Context meter

The context meter is a compact composer control, not a dock tab. It is there
once it holds a value: a reading above zero, a usage-limit alert, an account
quota, or a compaction that is offered or under way. Before that there is no
ring, because an empty one beside the model read as a control waiting to be
used; its keyboard shortcut still opens the popover, and the ring stays while
that popover is open. It is a 14px
circular gauge with a full track and a 2px round-capped arc filled clockwise
from twelve o'clock by the used share. The ring stands alone in every thread:
the rounded percentage is in its tooltip and accessible name, never beside it,
since a `0%` beside the ring in threads with a known window and a bare ring in
the rest read as two different controls. While healthy (`< 80%`)
the ring stays calm monochrome meta ink; warning alerts step it to the strong ink,
and from 80% used or exhausted it turns danger red. A thread whose window no
one named shows the full faint track alone, never an arc: an account quota's
share drawn there read as a spinner, so the quota keeps the ring's alert dot,
its accessible name and its rows in the popover (2026-12-18). That popover is
headed **Context and usage**, what the ring is, at the 14px medium title of the
other popovers, and gives **In context now**
when reported and **Used by this thread**. It
opens an opaque 320px popover, 8px above the composer's top edge: a header with the used and
maximum figures and share, one 4px segmented bar whose empty track is the free
space, a breakdown folded behind a chevron each time the popover opens, the
account's plan limits under the account's name, each a name, when it resets, what is
left and a thin bar, and a footer action to the fuller surface (the context inspector, or
Usage for a provider the host does not plan). The footer's rows (that action,
**Compact session…**, which asks before it does anything, and **Turn details**) are one group under one rule: 28px
ghost rows, each with a trailing chevron, since each opens something further. If all buckets and the quota
are unknown or unavailable and there are no windows, one line says **No
account limits reported.** A retry deadline still appears independently.

The account's limits are the window's one plan reading, the one the account menu,
Environment and the start screen draw, in the same words: **Week**, **82% left**,
**Resets in 6d 10h**, or **Limit reached**. The ring's dot reads it too, from 80% used;
a provider's early warning over a plan with room lights nothing. What the thread's own
last turn reported answers only where the shared reading has nothing for the account,
or the thread runs on another computer. _Why:_ a rested thread's own report grew old
beside the menu's current figure, so one account had two shares and two reset times
(maintainer report, 2026-12-26).

Until a window size or an account reading has arrived at all, the popover is
the header's used figure and its footer alone, with no empty bar or
placeholder rows.
The breakdown lists only the
parts the data attributes: planned threads show their manifest categories,
overhead, reserve, and free space; a provider-run window shows the parts its
runtime reported (system prompt, system and MCP tools, memory files, skills,
agents, messages), or, for a runtime that reported none, the parts Octant can
count itself (Octant instructions, Octant tools, skills, attachments), and in
either case one `Other (provider)` remainder so the parts add up to what the
window holds. When Octant sent instructions, skills or attachments it cannot
count (the runtime does not say what it keeps, it compacted, or a turn went
uncounted), a line under the key says why they are in the remainder. With no parts it shows used and
free. **Used by this thread** stays apart from the parts because it is a sum
over requests, not a part of the window. A part Octant counted is marked `Estimated`,
with its accuracy (the existing exact tokenizer, model-family estimate and
conservative estimate labels) in the part's tooltip and in a line under the key;
the remainder after an estimate is marked the same way. Counts (tools, MCP, memory
files, skills, agents) use the harness breakdown's row style; tools the runtime
knows but has not loaded read `N deferred` and take no share of the bar.

Categorical colour: the parts of a
context window are categorical data, so they carry hue in every style, Default
included, beside the context ring as the second colour exception in that
style. Each category has one tone, taken from the palette roles in seven hues
and a second, darker step of each (the same hue mixed toward the ink, which only
raises contrast against the panel in either theme), and keeps it wherever it
appears: the popover's bar and key, and the swatch on the context inspector's
entries. Categories are listed in one fixed order (the contract's category order
for a planned thread, a fixed part order for a provider-run window) and the
tones are chosen against that order, so neighbours differ clearly. A category
that is the same thing in both kinds of window (conversation and messages, MCP
and MCP tools, Octant tools and system tools, a profile's instructions and Octant instructions, workspace context and
attachments, what nothing accounts for) shares one tone. The system prompt is
teal and not the yellow of provider framing, since MCP tools in the same bar
are orange. Neighbour contrast is
measured, not judged by eye: every tone holds at least 5.2:1 against the popover
in light and dark, and every neighbouring pair stays clearly apart in OKLab.
Adjacent lightness ratios stay under 2:1, because seven hues that each clear 5:1
cannot also sit 3:1 from one another; the one-pixel gap and the name beside every
swatch carry the rest. `visualLanguageContract.test.ts` computes both from the
stylesheet and owns the enforced floors. Red is left to the ring's near-full warning. **Free space and Reserved stay
neutral**: no hue, the panel's ink mixed into its ground, with Free space drawn
as the bar's empty track. Reserved says for whom: **Reserved for the reply** in a
window Octant plans, **Reserved by the agent** in one the agent runs. Tools that
are not in the window yet are counted as "when needed", never as "deferred".
Every part is named beside its swatch and carries its
tokens and share, so hue never stands alone. The exception is scoped to these
segments in `visualLanguageContract.test.ts`: in `context.css` palette colour
may appear only on the tone rules, the ring and the limit bars. Limit bars fill
in blue, by the share left. A limit near its cap is marked on its row and in its bar's value text,
never by ink alone. Unknown or stale data is labeled as such and never rendered as zero.
Where a provider runtime compacts the session by itself and has said where, one
secondary line under the window bar reads `N until auto-compact` in the bar's
compact token format (the room between that point and the latest request's
fill, or `At the auto-compact threshold` once none is left). The line is
shown only for automatic compaction with a reported point, never derived from the
window, and it leaves the ring and the bar's colours alone.

## Plans and task lists

The task visualizer is a compact composer-adjacent chip backed by the thread's
journaled plan. It appears only when a real plan exists, shows proposed review
or `Step n / total`, and opens a popover with title, step states, evidence, and
start/finish/reopen/drop actions when approved. It must not invent progress from
assistant prose or display an empty plan form. An open step shows the loading
ring only while a turn runs in the thread. Once the turn has ended the chip
takes the plan's own mark, and the step stays open until it is finished. On the phone an approved plan is
one line at the end of the transcript that opens a sheet with its steps. A tap
on a step shows its named actions and changes nothing by itself. A failed read
keeps the last plan. When the plan is no longer approved the sheet closes, and
only a tap opens it again.

A Code thread without a current journaled plan offers Propose plan beside the
composer's attachment controls. It opens the existing plan form in a labeled
dialog, with keyboard focus restored on cancellation. Submission records a
proposed artifact and does not approve it or change execution access. The
entry returns after withdrawal; the dock stays artifact-only.

While a turn works through a provider's task list, a pill above the composer says how
far it is ("2 of 5") and what it does now, and opens the whole list in a popover; it
leaves with the turn or the last task (maintainer decision, 2026-12-26).

The provider's recorded task list is a separate group, drawn inside the turn
that recorded it in Chat, Work and Code alike (maintainer decision,
2026-11-24): Chat draws it in the reply before its answer, Work and Code at the
turn's end, and the turn's live line follows it. Code used to pin only the
newest list above the composer and drop it once the turn settled, so a
finished list left the transcript; its task rows are no longer drawn among the
turn's tool rows either. A reopened Code thread shows no past task lists yet,
because Code's conversation read carries none. It is open while the
turn that recorded it runs, so the step in hand reads without a click, and
folds to its header once the turn settles; a person's own open or fold wins
over both. The header keeps completed/total progress and failed or waiting
counts visible while folded. An unfinished list after a settled turn says
Incomplete; it does not claim that the agent is still running. The open list
shows the recorded ordered steps in a bounded, scrollable list: the running
step at Medium (500), finished steps struck through in secondary ink, and no
fill on any row. A task still marked running when its turn has stopped takes the
not-started mark and is read as "not finished", never a spinner. Each row ends
with its state in words for a screen reader, since the marks are drawn for
the eye only. A provider that words a task for while it runs (Claude's
`activeForm`: "Running the test suite" for "Run the test suite") has that
wording shown for the running task, and in the header when nothing failed or
waits, only while the turn is running; once the turn has stopped the task is
named plainly, so a stopped turn never reads as still working. A provider
without running wording (Codex) shows the plain wording throughout. The
running wording is untrusted provider text, bounded and redacted like the
plain one, optional in every journaled task so older journals replay
unchanged, and task rows never count as tool calls or steps.

A person who wants the list in view whatever they scroll to can open the
**Tasks** tool from the side panel's + ([Workspace: Right dock and bottom
panel](workspace-presentation.md#right-dock-and-bottom-panel)). It is never opened for them.
It shows the thread's newest task list, the same one the transcript shows (read
from the thread's own view, so the two never disagree), kept open whether or
not the turn runs, with the same header and wording rules; a thread whose view
shows no list says "No task list yet", that the agent writes one by itself when
the work has several steps, and that a person can ask for one. The Propose plan entry above still adds
nothing to the dock; the Tasks tool is the provider's list, not the plan. Neither this list nor the journaled plan borrows progress,
completion, or authority from the subagent group.

## Message queue and Stop

While a turn runs, its composer keeps a send action that says what it will do
(**Send into the running turn** or **Queue for the next turn** in Chat, Work
and Code, by this client's **While a turn runs** setting; maintainer decision,
2026-12-13 for Chat)
and shows a
**Stop turn** control; that control stays disabled until the host has
admitted the turn. While nothing is written, Stop stands in Send's place
in Send's filled look; once something is written, Send is back at the row's end
(held, and named for what it will do, when the queue cannot take it yet) and
Stop is a quiet control beside it (a filled stop beside a resting send read
as two main buttons). The idle action
sends normally when there are no pending messages or queue holds.

Accepted messages are one pill above the composer in Chat, Work and Code, on
the page and never inside the composer's box, which holds only the message
being written ([DESIGN.md: The composer's
pill](../../DESIGN.md#the-composers-pill)). The pill says how many wait
("2 queued"), whatever they say. Pressing it, "Show queued messages", opens them in a
popover over the page, so the box never moves for them. There each message stands in full in the order it will be sent; under
its words one line says what it waits on, offers **Send now** with the send
arrow when the queue is free (Chat, Work and Code), and holds Move up, Move
down (for multiple messages), Edit and Remove, icon buttons with labels and
tooltips whose accessible names include the message's position. All of them are
always in view, and all of them answer the keyboard: opening puts the keyboard
on the popover, Tab goes through the messages, a message moved by the keyboard
keeps it, and Escape goes back to the pill. Edit turns the message into a field
in place, with the keyboard in it, **Save message** and **Cancel edit**; Escape
there leaves the edit and not the popover. **Pause queue** ends the popover when
several messages wait. A message somebody else wrote is there the one line it is
in the transcript.

While a card that asks stands open above the composer (a provider's question or
a tool approval, in Code and in Chat), an unheld queue is the card's last row
instead, under its answers and the note field (maintainer decision, 2026-12-18:
card, note field, queue line and composer were four stacked blocks at the foot
of the thread, and now they are two). The row is the count with **Show**, which
opens the messages in place (and **Hide** folds them again), one quiet button at
the answers' 28px with a chevron that turns with the fold, named "Show queued
messages" or "Hide queued messages" and saying whether it is expanded; **Pause
queue** in that line takes the same 28px. There each waiting message is a
person's bubble at the trailing edge, at the sent bubble's measure and type,
with a dashed edge and no fill while it waits. What it waits on and **Send now**
are one quiet row inside it, under the text; a message with neither has no such
row. Its other controls are one group beside the bubble's first line, outside it
at its leading edge, shown on hover and keyboard focus over room kept for them
and always shown on touch. In a narrow list the bubble gives up that room (about
100px), so the group is never cut off by the list's edge. The bubbles scroll
within about three one-line messages with their Send now row (17rem), less in a
short window (60% of the window less 23rem, at least 5rem, so the card neither
scrolls nor squeezes the request), with the scrolled edge fading, and every
message and its **Send now** stays reachable from the keyboard (maintainer
decision, 2026-12-21: opening two messages took the card from 229px to 420px and
moved the request up the thread). A held queue in the card never folds. When the
person folds the card, the queue is the composer's pill again.

A held queue leads with the held count, then the host's reason in a few words ("Settings
changed") beside **Resume** on the pill, and the whole reason with its recovery
instructions at the top of its popover. The instructions name that button, and where resuming alone would be refused (the
thread's settings changed since the messages were written) they say what to
change back first.
A queue held because the person stopped the turn is not a fault: the pill reads
"1 queued Stopped" and its popover "Nothing is sent until
you resume.", beside one quiet **Resume**, with
no danger colour, and the transcript's "You stopped this turn" says why. It
reads so from the press on, also while the turn is still ending; the queue
calls the last turn failed only once the turn has said that it failed. The
count reads the same stopped or not; only a hold that needs action says "held".
The interruption stays in the transcript and is also announced with the
hold. **Send now** stays unavailable throughout the hold. While a delivery is being confirmed the
person can **Check queue** instead. If the host cannot read a message, the
person can check the queue or remove the unreadable message. Resume becomes
available once the host can read every remaining item. A hold remains visible
even with no messages. An unheld queue offers **Pause queue** for multiple movable messages.
The popover scrolls past 420px, or the room above the pill when that is less.
The thread's waiting line and its saved-session row stand above the queue's
pill, and all of it above the pill with the composer's own messages. Controls operate on the
host's current version; conflicting edits refresh the list and preserve the
person's unsent text. A failed enqueue leaves the draft and attachments in the
composer. Reopening a thread reads the accepted queue from the host without
resending it. Queue controls remain keyboard accessible and wrap at narrow
widths.

Sending a follow-up or choosing **Send now** on the computer or phone leaves
pending approvals unanswered. The person can still choose **Deny** or give
feedback in the approval card's own field. Composer text never becomes a
reason for denial. Steering goes through the queue. **Send now** acts on the
existing message by ID in one queue command. The client never delivers its
text separately or removes it after sending. If the host refuses the command,
the message stays queued and the person can try again.

In Work and Code a message sent now closes the thread's waiting
[secret cards](#secret-cards) when its sender may answer an approval there.
The host never treats the message as a secret. An explicit decline reason
the runtime takes with a denial also closes those cards. A message kept for
the next turn or sent into a paused or held queue leaves them open.

Settings › Threads › Composer › **While a turn runs** chooses, for this client
only, what a Chat, Work or Code message sent during a turn does: **Steer** (the
default) offers it to the running turn where its runtime steers, **Queue**
keeps it for the next turn (maintainer decision D1, 2026-11-26). The other
send (⌘↩, or ⌘⇧↩ whenever ⌘↩ sends) does the other for one message. In a Chat, Work
or Code thread's composer, **Send the first queued message now**
(`Mod+Shift+Enter` by default) sends the first message **Send now** could send,
through the same command; with none, the chord is the other send. **Edit the
last queued message** (`Alt+ArrowUp`, with the caret at the start of the prompt)
opens Edit on the last message that can be edited, with the keyboard in it;
otherwise the key moves the caret as before. Both are remappable in Settings ›
Keybindings. The host never learns the setting; each
message it holds says only whether it waits ("Waits for the next turn" in the
queue). A message sent to steer while an earlier one waits goes into the
running turn ahead of it; the waiting ones keep their order for the next turn.
Each waiting Chat, Work or Code message has **Send now**, which moves it to the
front of the messages that can still move, but never ahead of one already on
its way or offered to the running turn, and lets it steer the running turn
under the same checks as any message; a message its runtime refused before is
asked again. A host from before Send now rejects the command, and the client
shows that as a refusal asking to update the computer's Octant, never as a
lost request that blocks the composer. On a paused or held queue the host refuses Send now with the
pause or hold reason, so the person resumes first. A host from before this choice refuses the unknown field,
and the client then sends the message once more without it, so it may steer,
and says so. The send button names Steer or Queue only while a turn runs; with
no turn running and messages still queued, or the queue paused or held, it
reads **Queue message**, and the message is queued without the setting, so it
may steer the first turn after Resume. A browser that blocks storage reads the
setting as Steer, and a choice made there lasts for the window only.

In Chat, Work and Code a message sent while the turn runs is steered into that
turn where its runtime steers (maintainer decision, 2026-11-21; Chat:
maintainer decision, 2026-12-13;
[Architecture](../architecture.md#persistence)): it passes through the queue,
leaves it once the runtime takes it, and shows inside the running turn, after
its reply, as the person's message headed "Sent while the turn ran", with its
time. One another thread or agent sent shows there as
[its own line](#messages-from-another-thread-or-agent) instead. The phone's Chat, Work and Code transcripts show it the same way, in the
person's message bubble under the same heading and time. The queue shows no separate
steered state, since its read lists only messages still waiting. While the
runtime has not yet taken it, that one message shows "Sending into the
running turn" and cannot be edited, removed or
moved; the rest of the queue stays usable. A transcript read afresh shows it
at once, and so does an open desktop transcript, without losing the reply
streamed so far: a Work transcript reads the running turn again, a Chat transcript reads the
thread again when the message leaves the queue, and a Code
transcript takes in the message alone when it leaves the queue. An open Code
view that loaded the thread settled picks up a turn started elsewhere once the
thread list's activity for the thread moves, a turn that already finished
included, and then shows the turn and its messages the same way. A paired
browser shows it on its next read of the running turn; the phone on its next
read too, and a phone showing the thread settled looks for a turn it does not
show every ten seconds. A message the runtime does not take stays in the queue for
the next turn.

On the paired phone, a Chat, Work or Code thread's composer stays editable
while a turn runs, and what the person sends then goes through the host's
queue. A phone the host's own person paired at Full steers as a local window
does (maintainer request, 2026-12-26), under the limits [Drafts and accepted
messages](thread-data.md#drafts-and-accepted-messages) gives. Any other paired
device's message waits for the next turn; why feedback on an explicit denial
can still reach the agent with that denial is said there too.

The phone has the computer's setting under its own Settings › Threads: **While
a turn runs**, **Steer** (the default) or **Queue**. It is that phone's own
choice, and no computer learns it. Holding Send offers the other one for one
message, a screen reader has it as an action on Send, and ⌘↩ (Ctrl+↩ on
Android) sends the other way, as on the computer. Send is named for what it
will do ("Send into the running turn", "Queue for the next turn"), with a line
under the composer that says the same. Where the message can only wait, Send
says so and offers no other way: on a phone below Full, for a message that
opens with `/` or carries files, while the queue is held, and behind a message
the running turn did not take. A turn whose model takes no message is known
only once one was offered.

After sending, the phone shows what the host did, never what was asked. The
message reads "Queued" until the phone has read the queue again a second later,
then "Sending into the running turn" or "Waits for the next turn", which a
screen reader hears once. The queue scrolls to a message as it joins the end,
so its state is in view however many wait before it. A host from before device steering keeps every
message, so there it says that it waits.

A message that waited on the phone for its computer is always kept for the next
turn (maintainer request, 2026-12-26): the person wrote it without seeing the
turn that runs when it arrives. Sharing starts a new thread or fills a thread's
draft, and Reply on a notification opens the thread with its composer, so the
person sends both from the thread they see. An answer picked in an inline Canvas carries its Canvas
reference and so waits as any message with more than words does.

The queue shows above the phone's composer. Each message the host still holds
unsent can be edited, removed or sent now there. On a phone paired at Full by
the host's own person, a message also has **Move up** and **Move down** under
More, the queue has **Pause queue** while two or more can still move, and a
held queue says why it is held and offers **Resume queue** where the host would
resume it (maintainer request, 2026-12-26). When the queue changed since the
phone read it, a change that still means the same is made again. A move in an
order that changed, an edit of words someone else changed, and a resume past
messages the person has not seen are not made: the phone shows the queue as it
is now and says that it changed.

A device paired below Full, or by someone other than the host's own person, may
move only its own message: Send now there leaves everyone else's messages in
their order and puts it just behind the last one already on its way or offered
to the running turn.

## Scheduled wake-ups

A Work or Code thread whose agent scheduled a wake-up shows it inside the
thread's one waiting row above the message queue ([Background
work](#background-work); maintainer decision, 2026-11-26) rather than in a
separate row of its own: **Wakes** and the next fire time (weekday and local
time), with its prompt on hover, and **Cancel** directly in the row when that
pending wake-up is the only thing waiting. Every wake-up appears as its own
item in **Details**, with its fire time, prompt, and **Cancel**. A wake-up
that came due while Octant was not running runs once when the host is back,
since **Run missed wake-ups on return** is on by default
([Architecture](memory.md#person-memory)). With that switch off it
reads **Missed** with its time and "Octant was not running" in **Details**,
with **Run now** beside **Cancel**; nothing runs it until the person chooses.
With nothing waiting, the row takes no space. A refused change (the wake-up
already fired or was cancelled, or the thread is busy for Run now) shows the
host's sentence under the row or inside **Details**. The turn a wake-up starts
opens with the host heading `Wake-up you scheduled earlier in this thread:`
above its prompt. The rules are in
[Architecture: wake-ups](routines.md#wake-ups-a-threads-agent-schedules).

## Usage-limit strip

While a provider's own usage-limit signal holds a thread's latest turn, in
Chat, Work and Code, the composer's pill says so: the provider
account, **Usage limit**, **Rate limit** or **Billing problem**, and when the
limit resets as a clock time and a distance ("resets 3:40 PM · in 42 min"),
or "reset time not given" when the provider did not say. The first of its
actions stands on the line and the others in the popover. They are
**Resume now**, which sends the stopped turn's prompt again as the person's
next turn through ordinary admission (Chat retries the parked attempt);
**Resume at reset**, the per-thread opt-in, which becomes **Cancel resume**
and reads "Resumes at 3:40 PM" once set; and **Snooze until reset**, offered
until the thread carries a snooze of its own. Resume at reset and Snooze
appear only while the reset is known and still ahead. A billing stop names
the problem and offers nothing, since no clock clears it. A scheduled resume
that did not run says why on the line and offers Resume at reset again. The
strip goes once the turn leaves the limit, or once a move releases the stop.
In Work and Code a change of account or model releases it, and Resume now
would send the stopped prompt on what the thread moved to. In Chat only a
change of account does, and Resume now, a retry of the parked attempt on that
attempt's own account and model, would go back to the limited account; after a
Chat model switch on the same account the strip and that retry stay. While
a resume is still scheduled for a released stop (a Work or Code model-only
change leaves it armed) the strip stays with Cancel resume alone. It never
shows plan meters. On the phone, the working pill over the composer names the
reset ("Usage limit resets 3:40 PM") or, when the provider gave none or it has
passed, how long the turn has waited since it stopped ("Waiting on the usage
limit for 3d 2h"), and beside it a Code turn's waiting row adds no line of its own. The transcript keeps one quiet line per
stop in Chat and Work, the provider's sentence and its reset as a clock time,
and no actions. On the phone a stop gets its line once the working pill no
longer names it. Code keeps that line for its latest provider turn only, once,
not again beside its waiting row: an earlier stop's line goes when a later
turn starts.

When a [workflow run](workflows.md#work-agent-steps) owns the stopped Work turn,
the thread reads that from the host (one read per stopped latest turn) and the
strip changes. Its line adds "This turn belongs to the workflow run <name>", and
its actions are **Open run**, with **Snooze until reset** where it applies, in
place of Resume now and Resume at reset. Open run is also offered on a billing
stop, which otherwise offers nothing, and on a read-only thread. While the read
is out the strip shows only its line and offers no Resume: a Resume now clicked
meanwhile would be an ordinary turn that supersedes the run's own continuation.
A read that is refused or fails changes nothing, and neither does a turn no run
owns. A turn a restart cut off and a run owns adds a neutral message to the pill,
"This turn belongs to the workflow run <name>. Continue it from the run.", with
**Open run**; it asks nothing, and the person can still send an ordinary
message. Neither is a card in the stack above the composer. A Code
thread makes the same read with its turn's operation id: a usage-limited Code
turn a run owns gets the same strip, and a Code turn a host restart cut off
(`interrupted`, with `restart` as its cause) gets the same message when a run
owns it, whether this window watched the turn end or the thread was reopened
after the restart.
The rules are in
[Architecture: usage limits](provider-sessions.md#interrupted-and-usage-limited-turns).

## Background work

An idle Work or Code thread says everything it still runs or waits on in one
pill above the composer's box (maintainer decisions, 2026-11-26 and 2026-12-26): a
spinner while a task runs, the Agents mark when it waits on agents alone, else a
clock, then what the thread is doing ("Waiting", "Waiting on 1 wake-up, 1 agent",
"Running 2 tasks"). A single entry is named after the state, "Waiting Watching pull
request #372"; an agent's entry is only its task, so there the state names what
is waited on ("Waiting on 1 agent Check the costs"), and never reads as if the
agent itself waits. Several are only counted, and pressing the pill opens
**Details**, which names each. One inline action ends the pill when it is unambiguous. Four kinds of
entry show:

- **Live tasks** (Work and Code): background work the thread's last turn
  started (a dev server, a watch) that still runs after it completed. Each
  shows its command in monospace; the state reads **Running**, or **Running N
  tasks**.
- **Pull requests the thread waits on** (Code; maintainer request, 2026-11-25):
  the agent's own watch ("Watching pull request #372"), and babysitting or
  Auto-fix this thread repairs ("Babysitting pull request #372", "Auto-fixing
  pull request #372"). With no other entry the state reads **Waiting** (or
  **Waiting on N pull requests**), or **Paused** when every one of them is on
  but reading nothing. Merge when ready belongs to the pull request, so it never
  shows here.
- **Scheduled or missed wake-ups** (Work and Code; maintainer decision,
  2026-11-26): pending wake-ups ("Wakes Thu 2:30 PM") and missed wake-ups
  ("Missed Thu 2:30 PM") held for the thread.
- **Working subagents** (Work and Code; maintainer decision, 2026-11-26):
  managed runs still queued, starting, or running, provider-started children
  observed as working since the host started (an agent started from a side
  task is a managed run), and threads a side task started before side tasks
  ran as agents whose turn is currently working. While this pill shows, the folded
  subagents card yields its "Waiting on…" head line to counts so the two never
  repeat each other.

When several kinds are active together, the lead text counts each
("Running 2 tasks, waiting on 1 pull request, 1 wake-up, 1 agent").

With nothing running or waiting, while a turn holds the thread (the turn shows
its own work), and on a settled or archived thread, there is no pill.
The pill shows an inline **Stop** or **Cancel** only when it means one
unambiguous thing: the sole live task or a group of live tasks that stop
together with their session, the sole pull request, the sole pending wake-up,
or the sole stoppable managed agent. Otherwise each item is acted on by name in
**Details**.

**Details** opens the **Background work** dialog, closed by its corner close
button or Escape, listing every waiting item with its state and controls in
aligned columns:

- **Live tasks:** a per-task **Stop** appears only where the provider driver
  reports it can stop that task alone (maintainer decision, 2026-11-26);
  otherwise one **Stop tasks** (or **Stop** when only one task runs) stops the
  kept session and its tasks together.
- **Pull requests:** **Open** and **Stop**. A pull request's second line names
  its repository, its turns used of its limit and, for a watch, when it ends; a
  paused one says how it resumes ("Open the pull request to resume") or what
  holds it ("GitHub is disconnected", or "Octant can’t reach this pull
  request").
- **Wake-ups:** fire time and prompt, with **Cancel**, plus **Run now** for a
  missed wake-up.
- **Working subagents:** first line of the task and kind ("Managed agent",
  "Started by provider", or "Side task" for a thread a side task started),
  with **Open** for every kind and **Stop** for managed runs only. A managed run
  that will start by itself reads **Waiting**, and its second line is the one its
  row in the thread has ("Waiting for a free place. It starts by itself."). The
  pill tells such runs apart too ("Waiting on 3 agents 1 working, 2 waiting", or "all waiting"). An agent
  started from a side task is a managed agent named by the offer's title.
  With two or more managed runs to stop, **Stop all agents** stands under the
  list and asks once, naming how many. It stops every managed run of the
  thread, those waiting to start or for an answer included. The question counts
  them all, and says how many wait without being in the list: a run held for room would otherwise
  start as the others stop. The runs that wait are stopped first. A run that
  ended by itself meanwhile is no failure; one the host still lists as live is,
  and the dialog says so. It stays off the pill, where one press would stop
  every agent at once.

When the last entry ends while the dialog is open it says so and stays until
closed. Showing the pill or the dialog vouches for nothing: a watch a restart
left quiet stays paused until a window shows the pull request.

A failed action shows a sentence by the pill, or in the dialog while it is
open. The pill refreshes on the thread's follow-up notices (live tasks,
pull-request switches and window vouches, wake-ups, side tasks, and subagent
state changes each raise one), when the thread's turn ends or the thread is
settled, and on a slow visible-page interval. It does not follow the Code
navigation notice, which every live step of any Code turn raises. A turn the
runtime starts by itself on the idle thread opens with the host's line
`The agent started this turn by itself after background work it was running
reported.` in place of a person's message. The rules are in
[Provider runtimes](runtime-claude.md#background-commands-and-runtime-started-turns)
and, for a watch, [Architecture: Modes, Watch](../architecture.md#modes-chat-work-and-code).
The host answers the host person's own paired device too, but a paired browser
does not draw the row yet. The phone draws one line for the pull requests and
wake-ups, which opens a sheet with each one's detail and actions. Its agents
pill counts the tasks and subagents.

## Plan access asks

When a Work or Code thread's agent asks to plan first, the pending request
is a Permission card in the stack above the composer, named **Plan first**:
the agent's sentence, then "If you switch, the agent stops here. From your next
message it plans and changes nothing.", with **Keep working** first and **Switch to Plan** last. When it
asks to leave Plan, the card is named **Approve the plan** and asks "Start on
this plan?": the plan in the card's quiet monospace well under the sentence,
keyboard-focusable and scrolling inside the card past 18rem so the answers stay
in reach, then "If you approve, planning ends and the agent carries out the plan
at" the level it returns to. A Strict thread starts no turn by itself, so
there the card says the agent carries it out "from your next message". The
answers are **Keep planning**
first and **Approve plan ·** that level last. The Inbox and other lists show
the same question, never the runtime's tool name. The rules are in
[Provider runtimes](runtime-claude.md#plan-mode-as-level-changes).

The phone shows the agent's sentence without the internal level-change
name. The full plan scrolls in a copyable well past 18rem. A line above
**Keep planning** and **Approve plan** names the next turn's access level.
The phone reads the thread's pending requests from the host and
sends only yes or no with the version it read; the host applies the level
change and journals it as the device. Approving a plan, which widens what
the next turn may do, asks for the phone's own confirmation (Face ID, Touch
ID or passcode) first; switching to Plan and keeping the level do not. A
Code thread's level-change ask stays with the desktop, like the phone's
other Code approvals.

The phone shows one request at a time. Arrows in the header surround a
request count announced as “1 of 3 waiting on you”. Moving to another
request preserves drafts. A tool request shows the action as its heading
and its description separately, so Copy gets the original text. Give
**Deny** and **Allow once** a row together when they fit. If more answers
are available, show **Deny** first, longer grants in quiet rows with their
scope named, then **Allow once** if offered.

Work, Chat, Code and the native harness share a question card. Keep a
distinct set title as context and make the prompt the heading. Each
44pt option row has a radio or check mark, its label and any description
or **Recommended** tag. Show selection limits for multiple choices.
**Other…** opens a written answer. Questions without options show the
field immediately. While the on-screen keyboard is open for an answer,
keep the prompt, field and next action together, folding other choices
and the thread composer without discarding its draft. **Show choices**
restores the options. The composer send shortcut is inactive while the
answer field has focus, including with a hardware keyboard.

Start one question at a time. **Question 1 of 3** opens a list of
answered and unanswered steps for direct navigation. **Show all** and
**One at a time** switch layouts, remembered on that phone. The all-at-once
view counts answered questions. **Back** and **Next** move without sending,
with a selection tick and spoken position. On the last step **Add a
comment** opens an optional field when supported. Only **Send answers**
(**Send answer** for one) submits the response. Work also offers **Dismiss**
to leave the question unanswered. The unsent draft stays in memory per
request across steps, layout changes and leaving the thread. In Chat and Code the card reads the thread's own
waiting requests, narrowed by the host before its cap, so many requests on
other threads never hide them (a host from before that read is asked for its
whole list); a draft is dropped only when a whole list shows
its request no longer waits. A refusal from a turn still running keeps the
draft as well. Each sends the answer and the
version it read through the same request route a window uses, and the host
journals it as the device. Approving a tool call lets the agent act, so it
asks for the phone's own confirmation first; denying, answering a question
and dismissing do not. A refusal (answered elsewhere, its version moved, the
thread's permissions changed since it asked) shows the host's sentence under
the card, which stays; an answer holding a path or link, which Work request
text never carries, is refused on the phone before it is sent. An Octant
Harness question that asks for a secret has no field on the phone. Its card
says to answer it on the computer.

## Sessions started outside Octant

An empty Work or Code thread whose provider keeps sessions of its own for the
folder its turns run in and its account, begun outside Octant, shows one row above the
message queue: a history icon, how many sessions there are, and **Continue
one**, which opens a list of them in place. Each choice shows the session's
title (its name, or the provider's summary of it) on one line, then its
branch and when it was last written; **Continue in this thread** starts the
thread from the chosen one. A refusal shows the host's sentence under the
row. Once the thread has a message the row is gone. A thread started from a
session shows, in the same place, its details row: **Continues a session
started outside Octant**, the session's own id in monospace (cut with an
ellipsis at a narrow width, whole on hover), and **Copy**. The rules are in
[Provider runtimes](runtime-claude.md#sessions-started-outside-octant).

## Credential requests

A one-use credential request is a Sign-in card in the stack above the Code
thread's composer ([Cards above the composer](../../DESIGN.md#cards-above-the-composer)):
the credential label as its question with the reason beside it, the visible
destination and "One use" on a line under them, a quiet control that switches
between a pasted token and a 1Password field reference, and a masked input. A
keyboard-accessible reveal control returns to masked on submit. The foot has the
quiet privacy disclosure, "Not saved or added to chat", at its start and
**Decline** then the host's action, in the ink, at its end. At narrow pane widths
the answers wrap beneath the disclosure, even in a wide application window.
Submitting once authorizes only the displayed operation; no second confirmation
repeats it. There is no remember checkbox. Enter in the credential field submits
this bounded integration request, except during text composition. The input
clears on submission, decline or cancellation. Accepted submissions stay disabled
until the host publishes an outcome; busy labels do not resize the action.
An uncertain response never resends automatically. A request the host settles
leaves the stack, and one quiet line with its outcome ("Request completed · Token
not saved", "Declined", "Request expired") stays at the end of the conversation.
While the host cannot be reached no card is offered, rather than a stale one, and
the end of the conversation says the status is unavailable and Octant is
reconnecting.
The card is not an administrator-password dialog and is not a saved sign-in.
Paired browsers (and desktop paired-computer views) reuse this Sign-in card for
a host-person-paired Full session, and the phone app shows the same card with
biometric confirmation before submitting; restricted, read-only, and guest
sessions are never offered it.

### Secret cards

A request for a [thread secret](credentials.md#thread-secrets) is a Sign-in card
in the stack above a Code or Work thread's composer
([Cards above the composer](../../DESIGN.md#cards-above-the-composer)): its title
as the question with its reason; where the agent named a setup page, an outline
button named **Open** and the page's host, with its whole address under it in
monospace; then one row of the source picker and the input with its show button,
or with several fields their labelled inputs stacked. An empty field says what goes
in it (2026-12-29): the agent's own hint, else **Paste token**, **Paste key**,
**Enter password** or **Enter code** as its label says, and **Enter value** for the
rest. A purpose-bound handle
request adds a host-owned note naming its target (for `browser-type-secret`,
the exact bound origin such as `Octant types this only into https://staging.example.com.`;
for `computer-type-secret`, `Octant types this only into a password field on this Mac.`,
which a paired phone says of “the computer”;
for `webhook-signing-secret`, the webhook endpoint). The foot holds, at its
start, a quiet line with a shield that says what can read the secret and for how
long (for `environment` delivery, that Octant passes it only as a variable to
commands with no file on disk), and the **Keep for** picker. The line says first
what is kept out of messages, and only of an answer the host will hide if a command
prints it (2026-12-28): a **Token**, **Password**, **Key** or **Secret** as the hidden
field's label says, or **Secrets** for several beside a shown one. Several that are
all hidden are a **Sign-in** with a password among them, else **What you enter**. It
promises nothing for a field that shows what is typed, for a one-time code or a PIN,
or for an answer from 1Password or a remembered one, which the card cannot see.
While a typed value is too short to hide, **Token too short to hide** takes the
promise's place, about as long, so that typing does not move the card. A one-time code
or a PIN has no promise to replace, so there the warning adds a line. At its end the foot holds
**Decline**, then **Save securely** in the ink, never inside a field's row. An
account password adds a warning that it unlocks
the whole computer and that Octant cannot fill in a system dialog. The source
picker shows only where there is a choice, and its choices say where the answer
comes from: **Enter here**, **1Password** or **Remembered**, a secret of the same
name. A 1Password source takes a typed `op://`
address or the item picker at the input's trailing edge, which goes from vault to
item to field with a filter and Back, and a checkbox to read the item again at
each use. Choosing another source keeps nothing of the one before. A field the
agent marked not secret shows what is typed, except on an account password's card,
which masks every field.

Clicking the card, outside its controls and not to select text, focuses its first
empty input. Enter submits, except during text composition. What is typed is sent
exactly as typed, stays in the card alone, and leaves the input as it is sent; it
comes back only when the host says it took nothing. A pasted value of several lines
is kept exactly and shown as their number, with a control to clear it; one longer
than 4,096 characters is not pasted, and the card says so. An outcome that is not known
says so, and nothing is sent twice. A refusal stays on the open card with what to do.
An answered or closed card leaves the stack, and one quiet line with its title
and **Saved securely**, **Declined** or **Closed** stays at the end of the
conversation until its turn ends. A message sent now on the thread closes a
waiting card, and what was typed into it is not kept. A narrow card gives the answers a row of their own under the privacy line,
and only a very narrow one drops Keep for under it too. A card never times out. The phone's card has the same parts in the phone's own
controls, asks for the phone's confirmation before Save, takes a value of one line,
and offers no 1Password. Its line names no kind: **Kept out of messages** when every field
is hidden, **Hidden fields are kept out of messages** beside a shown one, neither when
none is hidden or one of the hidden is promised nothing, and **Too short to hide**
while a typed one is (2026-12-28). A paired browser, and the desktop app viewing another
computer, show this card in that computer's Code and Work threads to a session
that acts as its person, with no 1Password source and no item picker: a
1Password value is copied in the device's own 1Password and pasted into the card.
The typed field still tells password managers not to fill or save it. While that
computer does not answer, the card says Octant is reconnecting to it.

## Native Code approvals

Native Code approvals use a compact 216px surface above the composer, with a
scrollable action and scope description, collapsible authority details, and a
fixed Cancel/Allow row. It is the desktop main process's own view over the
window, not one of the renderer's cards in the stack above the composer, and it
keeps its own anatomy below. Duration remains in the host description; the button
does not imply a one-shot grant when the action grants access for the session.
Enter never implicitly grants access.
The isolated host document draws a compact notice (semantic
marker, heading, readable detail, quiet border, and dismissive safe action)
using the owning window's resolved palette. It retains its own host-owned
markup and IPC; shared renderer components never grant Code authority. Long
paths and scope details wrap within the scrollable region rather than being
silently clipped.

## Draft continuity and the composer's pill

A new-task composer keeps its identity while its Project binding changes.
Message text and local input state reset only for an explicit New thread action.
A refused binding keeps the prior authorized Project and draft. A new Chat's
first-run composer stages chosen or captured files as removable chips before the
thread exists; they upload to the thread once it is created and leave with the
first message, as a Work draft's images do, and the server's attachment checks
apply to them unchanged. If first-turn startup fails after the task opens,
withdraw the provisional prompt and offer [first-message recovery](start-screen.md#interrupted-first-messages).
Only a confirmed unsent prompt can return to the composer. An offer about
another Project appears once in the active composer's pill, with a
separate-window action when available; with
no composer in the active pane (a Browser or Canvas tab, or no pane) it is a
toast in the window's notice stack, at the top centre (maintainer request, 2026-12-10).

Everything a composer has to say is one pill at its box, 8px above it in a
thread and 4px under the line below it on New thread. Its shape, its order and where
each kind of news goes are in [DESIGN.md: The composer's
pill](../../DESIGN.md#the-composers-pill). For the person that means:

- One message at a time, the one that matters most. "+2" says two more wait.
  The chevron opens a popover with every message whole and all it offers, and
  Escape gives the keyboard back to the pill. When the button the keyboard is on
  goes with its message, or a file is removed, the keyboard goes to what is left
  of the pill, else to the prompt. While files are left that is the next file's
  **Remove**, never Send, so the same key pressed again cannot send the message.
- When Send is held, the pill says why, whatever else has gone wrong.
- A send refused before a turn began is said here, with the draft kept. A turn
  that failed is said in the transcript, where it happened. A refused send whose
  turn stands failed there is said there alone, once on screen and once aloud,
  and its draft still comes back (maintainer decision, 2026-12-25). In Work the
  pill can say it for a moment, until that turn arrives.
- An answer that lets something past a limit (a sandbox exception, this
  Project's code) is only in the popover, under the whole reason.
- A message the person puts away stays away until something new happens, and
  another send is something new: refused for the same reason, it says so again.
  One that describes the thread as it is (archived, a worktree cleaned up), or
  what Send still waits for, has no cross and goes when it stops being true.
- A later message never takes the place of a failure. Each failure waits behind
  the count until the person puts it away; only a passing line gives way to the
  next one.
- While the person dictates, the recording stands in the pill's place and the
  message that waits comes back after it
  ([Dictating into a composer](#dictating-into-a-composer)).
- A state that passes by itself (Reconnected, checking a folder) is the quiet
  line over the box and never the pill.
- A subagent's thread has the same stack and the same pill. When nothing can be
  sent to it, the pill stands alone at its foot, with a passing state such as
  "Reconnecting" as the quiet line there and never counted in it.

### Dictating into a composer

The microphone stands before Send in every Chat, Work and Code composer, on New
thread, Home, a new Chat and a Chat Project's page, while the host reports
transcription ready ([provider registry](provider-registry.md)). It works while a turn
runs, so the next message can be spoken while an answer is written (maintainer
decision, 2026-12-23).

- **Start and stop.** The microphone starts it and, as a red square, stops it.
  The Dictate chord does the same from the prompt. The words come back at the
  end of the draft, the keyboard and the caret after them, and the person sends.
- **Send waits** from the first press until the words are in the prompt, by the
  button and by the keyboard, and the pill says why: **Stop dictating first**,
  then **Turning speech into text…**. A send in between would leave the words in
  the next, empty draft. Stop still stops the turn that runs.
- **Escape**, or the cross, drops what was said and changes nothing in the draft.
  It is taken before the page reads it as leaving, except where a list or a menu
  is open, which it closes first.
- **A dictation belongs to its draft.** Going to another thread or draft,
  closing the window or losing transcription ends it, stops the microphone and
  lands nothing anywhere.
- After two minutes it stops by itself and the words spoken so far still land.

How it looks is in [DESIGN.md: A dictation in the pill's
place](../../DESIGN.md#a-dictation-in-the-pills-place).

Authority confirmations appear beside the owning composer in a trusted surface
owned by the desktop main process;
the pill and the cards cannot issue an approval receipt. That view is
sandboxed with a restrictive content policy, no external resources and no
ordinary host bridge, and only the live view decides its challenge. The
ordinary renderer may only report geometry, palette, a covering overlay, or
cancel. Cancel is the default, and expiry, teardown or a late decision fails
closed; under an overlay the view leaves and refuses Allow. Escape cancels and
focus starts on Cancel. A window holds at most eight pending confirmations per
composer owner, and navigation never extends the five-minute expiry.

When a local Code composer creates a managed worktree, show a compact
disclosure below the composer. Move it below the first prompt when the
thread opens. The rows show resolving the base (or fetching it), checking
out files, running the optional Project setup, and starting the agent. The
host supplies Git durations and the recorded recipe supplies its duration.
An absent recipe is skipped. **Setup details** opens the thread's Worktrees
dialog, and **Cancel setup** stops a running recipe through the same control.
A planner approval uses the same disclosure. Its confirmation reports the
checkout complete when it returns, with no intermediate Git timing.
A successful start folds the stages into **Worktree ready** for the rest of
the window session. When earlier messages are still paged out, the disclosure
stays at the end of the loaded transcript. A refusal leaves the stages visible
beside the draft or thread, with the existing composer error, prompt recovery,
and empty-thread setup options.

### Project trust prompt

Adding a Project, or an extra folder, is the person's trust decision for every
agent on its threads, so outside Strict no thread asks to trust its Project
(maintainer decision, 2026-11-18, replacing the one trust prompt per Project of
2026-11-14). When a Strict Work or Code thread opens and its Project holds Project
code for the thread's key provider that the person has not allowed, the
composer's pill says so, neutral, announced as a
status rather than an alert, and names the provider and what Strict holds:
"Strict holds this Project's own Claude Code settings and MCP servers until you
allow this Project's code. Its instruction files, such as AGENTS.md, already
load." **Review** opens it whole in the popover, where **Allow Project code**
and **Not now** stand under the words. Allow sends the Project's trust command, the same one
Project settings' Trusted providers sends, listing every key provider, so one
confirmation covers the Project; the message goes once the Project lists the
provider. Not now hides it for that Project in this viewer's browser only;
Trusted providers in Project settings still offers the list. A window with no
Project controller shows the words and Not now without Allow, and the host
refuses the command from anyone but its own person. It never shows outside
Strict, for a Project that lists the provider, a Project folder without that
provider's Project code, or a provider that is not a key provider. Every ACP
agent is a key provider, so the message names Gemini CLI, Goose, Kimi Code, and the
others for the Project files their launches hold until then, and Codex for
`.codex/config.toml`, which refuses its Strict thread until allowed. The host's
answer and the entries it reads are in
[Architecture: Key providers run as themselves](provider-registry.md#driver-policy-catalog-and-accounts).

## When the host is out of reach

A lost connection to this computer's host gets one persistent row at the
foot of the workspace, clear of the thread, search and dock. It names this
computer, reassures the person that drafts are kept and offers **Retry now**
through every affected pane. A downloaded update stays available from an icon
beside Retry while its ordinary notice waits for the outage to end. Other
failures and requests stay visible. The thread panes dim and stay interactive.
When the host answers, the row says "Reconnected" for four seconds. A pane that closes or changes to a screen with no thread during the outage
withdraws without that message, since the host has not answered. A thread on
another computer, including one on a paired computer, says its own loss in its composer's pill, with **Retry
now**; Chat, Code and Work each offer it (Work's restarts its transcript read).

## Turn menu panels

A panel a turn's menu opens inline (a checkpoint's name, the question before
files are restored) takes focus once the menu has closed, the safe answer
first, and hands focus back to that turn's More actions control when it ends.

## Thread recap and notes

A thread's Thread info panel has two rows after its others: **Recap** and
**Notes** (maintainer decision, 2026-11-14), in Chat, Work and Code alike.

The recap is read on request: opening the row asks the host, which reads the
thread's newest transcript window through the owning mode's own reader under
the same open authority as a mention or Side Chat (40 messages), and returns
what was asked first and last, the latest reply, whether the person's last
message still waits for one, how many asks and replies it read, and the time of
the last message it read, so a recap opened before newer turns says how far it
reaches. When older messages fell outside the window it says it read the newest
only, and "Asked first" becomes "Earliest ask read". **Refresh** reads it again.
It quotes the thread and adds nothing, is not stored, and changes nothing.

Rationale: the recap is assembled by the host, not written by the thread's
model. A model-written recap would either be a turn in the thread, which puts
a request the person did not make into the transcript and the next turn's
context, or a turn outside it, which has no path today that bills, accounts
and refuses the way a thread turn does. A recap that only quotes the transcript
costs nothing, sends nothing to any provider, and cannot claim more than the
thread said. Files changed and open approvals stay in their own surfaces (the
turn's changes, the Inbox) rather than a second copy here.

Notes are the person's own text, each up to 4,000 characters and up to 100 a
thread, kept on the host as journal events on the thread (`thread.note-added`,
`thread.note-edited`, `thread.note-deleted`) and rebuilt from them at start.
The person adds, edits and deletes them in the row. A note is never sent to the
agent by itself: **Insert in message** puts its text after the composer's
draft, and it goes only if the person sends that message. Only a person's
actor writes a note: the host refuses one from a thread's agent or from the
host itself, and a device paired for someone other than the host's person
keeps no notes. Every note event names its thread, so purging the thread
erases its notes with it; a deleted note leaves the panel at once and its
journaled text goes with the thread. Neither a recap nor a note changes the
thread's authority, level or Done.

## Composer placeholder

- **Composer placeholder.** An empty follow-up composer in a Chat, Work, or
  Code thread says "Reply…" and nothing else: a rotating feature tip in the
  place of a prompt read as noise to someone who already knew the feature and
  said nothing to someone who did not. When the latest reply predicted the
  person's next message, or suggested a next message for this thread, the
  empty composer shows it instead. Tab or Right Arrow takes it, Escape
  hides it, and none of those keys sends. When several predictions are available,
  Alt or Option with Up or Down cycles through them. The set is gone
  once the person sends anything. Turning off Suggest my next message
  removes both offers from the placeholder. A start screen's composer asks "Ask anything…" in every mode, because a
  first-time person has not started a conversation to reply to; with
  [Coordinator](start-screen.md#the-coordinator-option) on it asks "What should the
  workers get done?". Neither
  changes while a response runs, and accessible input labels remain stable.

## Agent task display

Providers that report their own task plans (Claude, Codex, ACP, OpenCode) emit
`task-progress` runtime events, and the host journals them. Claude's plan
comes from its task tools (`TaskCreate`, `TaskUpdate`, `TaskList`, `TaskGet`),
which Claude Code uses by default, or from its older `TodoWrite` checklist
where the runtime still offers it. The driver offers both in every posture,
Plan included, and lets them run unasked, because they change only Claude's
own session state (no file, shell, network, or person). A `TodoWrite` call
restates the whole list, and a task id follows a list position, so the panel
keeps Claude's latest order and wording. A task tool call changes one task,
so the driver keeps the session's list, applies each call's result (the
runtime assigns ids and returns them only there), and restates the whole list
after each; a resumed session's first turn opens with the list Claude stored
for it (maintainer decision, 2026-11-14;
[Provider runtimes](runtime-claude.md) owns the detail).

`task-progress` adds or updates one task. Because every one of these providers
restates its whole plan, each restatement ends with a `task-list` event naming
the ids the plan now holds, in order (at most 64, the per-turn task cap). Each
surface keeps only those tasks, in that order, so a step the provider drops
leaves the panel, a moved step moves, and an empty list clears it. `task-list`
belongs to the `taskProgress` capability: a driver that reports it supported
may send either kind. Code journals it as its own operation event; Chat and
Work fold it into the list they already journal whole. A journal written before
`task-list` existed holds only `task-progress` and replays exactly as it did,
dropped steps included.

An Octant Harness lead keeps its list with Octant's own `todo-write` tool, and
the Harness loop reports it the same way: when the runner answers a
`todo-write` call without error, the loop emits one `task-progress` per item
(pending, in progress, done as completed) and a closing `task-list`, keeping a
row's id by its place in the list as Claude's mapper does. A refused call
replaced nothing, so it reports nothing. The list stays on the harness
session too, as the Task list below describes.

Settings reports task progress supported for a Harness endpoint instance
(OpenAI-compatible, Anthropic-compatible, Azure AI Foundry, Bedrock or
Ollama) once one of its models has passed Verify
tools, because only such a model is offered `todo-write`; before that it
reports the driver's own answer. The host adds this when it reports the
instance (`hostedProviderCapabilities`, applied to the registry snapshot and
the probe result), so the runtime-integration facts list task progress too.
The driver's own probe still reports `taskProgress` unsupported. Rationale:
provider-sdk conformance holds a driver that claims an event-backed
capability to emitting that event in every scripted turn, and a Harness
endpoint's scripted turns call no tool. Claiming it in the driver would mean
scripting `todo-write` into every endpoint fixture or loosening that check
for every provider, while the reported card answers what a person needs to
know.

Each thread surface shows the agent's restated plan as a live "N of M tasks
completed" panel while any task is open or the turn is still writing: Code from its journaled
operation events, Chat from `FolderlessAttempt.tasks` carried on
`thread.text.attempt-updated@1`, and Work from `FolderTurnState.tasks` journaled on
`thread.folder.turn-updated@1` with a live `turn-tasks` stream frame. The panel is a
projection of journaled state, never a renderer-owned plan; per-step detail
stays in the transcript's activity rows.

## Tool calls in Chat and Work

Every mode shows a turn's tool calls as the same compact group in the
transcript (see [DESIGN.md](../../DESIGN.md) Transcript). Code replays them from
its journaled `tool-activity` events. Chat and Work record exactly the same
step per tool call and nothing more: the provider's tool call id, the tool
name, a state (`started`, `running`, `completed`, `failed`), and an optional
progress or result message of at most 2048 bytes, redacted before it is kept.
The step also carries its place, `replyBytes`: how many UTF-8 bytes of the
reply were written when the call began, kept as the call goes on and absent when
nothing was written. Code reads the same number off its journal's own order, so
its older turns have it too.
The step carries no tool input and no tool output, except the `published` page
a call put outside this host (its `https` address and title, and the host's
own snapshot of the file it sent; today only a Claude artifact), which Code's
`tool-activity` and its conversation steps carry too and the transcript shows
as a link card beside the drawn snapshot. A call's input and output are kept
apart from the step, as [Tool-call records](thread-data.md#tool-call-records) describes. A
turn keeps its steps in arrival order up to the tool-step limit and sets a
truncated flag when it called more; the calls past the limit still run and
have no row. A cut turn keeps its earliest steps (maintainer decisions,
2026-11-13 and 2026-11-14) and says how many it lost: Chat and Work journal
`toolStepsSkipped`, the count of calls past the limit, counted as each call
starts, and the note reads "64 of 100 steps kept" with **Keep more in
Settings**, which opens Settings › Limits › Tool steps and is offered only in a
window that may change this host's settings (never in a remote browser, on a
paired phone or in a paired computer's Code surface, which runs under that
computer's own limits). A turn without a count (from a host that sends none, or
recorded before the count existed) keeps the note "Earliest steps kept", and
**Keep more in Settings** follows the same rule: it is offered only in a window
that may change this host's settings.
Code's conversation page summarizes a turn's first 64 steps so reopening a
thread stays cheap, and marks the turn when it holds more; once the turn has
finished, **Show all steps** reads the turn's kept steps through a paged steps
read (a running turn keeps its live steps instead, since the read is a
snapshot), through the thread that journaled the turn (the source thread for a
turn a fork inherited), up to the
tool-step setting (every call at Full access when it is 0, and never more than
4,096). A Code reply with more than 256 parts is marked `assistantTruncated`,
and the transcript says the reply was cut short instead of showing it whole.

- **The tool-step limit is a setting** (maintainer decision, 2026-11-13).
  Settings › Limits › Tool steps holds two numbers (and, beside them, the count of turns a runtime may start by itself inside a held turn; [Provider runtimes](provider-runtimes.md)): **Tool steps kept
  per turn** (`toolStepsPerTurn`, 1 to 4,096, default 64) for a turn below
  Full access, and **Tool steps kept per turn at Full access**
  (`fullAccessToolStepsPerTurn`, 0 to 4,096, default 0). At Full access 0 is
  off: every call is kept; a person may set a number there too. A used-up
  [spend ceiling](provider-usage.md#spend-ceilings-and-accounting) refuses the
  next turn and does not stop a running one (2026-12-28). The level read is the level the turn
  runs at, so a Work turn a caller's ceiling holds below a Full access
  thread's level keeps the lower level's limit. Chat has no Full access. The
  host reads the setting when a turn starts. Spend ceilings and every other
  hard line are unchanged. Rationale: a count of rows protects nothing a
  person cannot get back, so it is a default; the bytes it used to cost are
  gone with the next rule. A turn's event budget follows the same setting
  (maintainer decision, 2026-11-14, replacing the fixed 4,096-event stop of
  2026-11-13): the budget is 64 discrete runtime events (streamed text does
  not count) for each tool step the turn's limit keeps, so the default 64
  steps give the 4,096 events a turn had, and a limit that is off (Full
  access at 0, the default there) gives none. The budget stops a Work or
  Code turn only under Strict (maintainer decision, 2026-11-25): outside
  Strict the turn keeps running past it and nothing is journaled for it. A
  Chat turn still stops at it. The stalled-turn limit, the streamed-output budget
  and Stop still bound it; a used-up spend ceiling only refuses the next turn. Code reads the same two numbers by the level its
  turn runs at. No ceiling ends a turn the person did not choose to bound.
  Memory stays bounded without the count: the answered-request ids a runner
  keeps to refuse a repeat, and the tool names Code carries to a call's
  outcome, forget their oldest settled entries past 4,096
  (`AnsweredRequests` in `apps/server/src/providers/turnBudget.ts`).
- **A step is journaled and streamed as a change.** Chat journals each tool
  event as `thread.text.attempt-tool-step@1`, carrying the one step that changed
  (none when the list only became truncated) and the attempt's `updatedAt`;
  the projection puts it on the attempt by its tool call id, and every whole
  `thread.text.attempt-updated@1` journaled afterwards carries the list. The frame
  goes to a subscriber that asks with `toolSteps=1`; any other subscriber
  receives the whole attempt read back from the projection, as for an
  appended delta. Work journals the list once, with the settled
  `thread.folder.turn-updated@1`, and its live feed sends a `turn-tool-step` frame for
  the one step that changed; a view that joins late or falls behind reads the
  whole list from the transcript snapshot. The `turn-tools` frame, which
  restated the list, is no longer sent and stays in the contract so a client
  still reads a host that sends it. A live frame carries a published page's
  link but not its snapshot (up to 256 KiB); the snapshot arrives with the
  settled turn. A settled Work turn too heavy for one stream frame (160 KiB,
  which thousands of steps reach) is replaced on the wire by
  `snapshot-required`, so the view reads the transcript instead of refusing
  the same frame at every reconnect. Rationale: each tool event used to
  restate the whole list, in Chat's journal and in Work's live frame, so the
  bytes grew with the square of the limit.

Chat carries the steps as `FolderlessAttempt.toolSteps`; Work carries them as
`FolderTurnState.toolSteps`. They live on the
attempt or turn record, so they are thread content and purging the thread
removes them with it. Both fields are optional, so a turn saved before they existed
still decodes, and the group draws nothing for a turn that called no tool. This
changes rendering and recording only; Chat's and Work's authority, and Work's
shell posture, are unchanged.

# Thread view

How a thread reads: the turn header, the transcript, what a turn shows of its work, the composer's thread-specific parts, and the controls that sit beside it. The shared composer shape and row are in [DESIGN.md: Composer row](../../DESIGN.md#composer-row); behavior of panes and tools is in [Workspace](workspace.md).

What the text below says about the look [describes today](../../DESIGN.md#what-binds). What it says about behaviour, permission and data binds.

## Decided

Wishes about the look, beyond those in [DESIGN.md: Decided](../../DESIGN.md#decided).

**Reading a thread**

- While a turn runs, its state stands at its end, beside the newest text (2026-11-24).
- A finished reply says who answered, when and for how long, the same in every thread (2026-12-23).
- The person chooses how much of the work stands open, in one thread or in all of them (2026-11-26).
- Running text keeps a readable measure at every reading width (2026-12-23).
- A long thread has a rail for finding a turn again (2026-12-09).
- A message the person did not write never looks like theirs, and says who sent it (2026-12-23, 2026-12-25, 2026-12-28).
- The record of an agent's task list stays with the turn that made it, in every thread (2026-11-24).
- A side task asks one plain question: start an agent for this, or do it here (2026-12-24).
- Recap and Notes are in Thread info in every thread (2026-11-14).

**Writing and choosing**

- Working agents, and what an idle thread waits on, are each said in one place by the message box, never in a tray with a row for each (2026-11-26, 2026-12-26).
- A thread or an agent named in a prompt is a chip in the sentence (2026-11-23, 2026-11-25).
- When the empty message box offers a message, it says that it is an offer and which key takes it (2026-12-20).
- Word that the next message starts a new session is not a warning card (2026-12-07).
- The model picker shows how much of each account's plan is left (2026-12-17), and the model for a thread's agents is chosen in it (2026-12-23). It is roomy: the providers by name at the left, their models beside them, then the model's settings. The message box has one button for the model and its level (2026-12-30).
- **Access** is the one name for what an agent may do without asking (2026-12-23).

## Turn header

A reply in every thread opens with a header only when the turn needs
one: it waits, it failed or it was stopped. The header is the
[state table](../../DESIGN.md#colour-roles-and-surfaces)'s mark and word
(Needs you, Waiting, Limited, or Failed with the host's sanitized reason
under it). A completed turn has no header; who answered, when and for
how long is the reply's [foot line](#reply-actions). A model is named at the
head of a turn only when it changed, in the
[boundary](#context-handoffs) that stands there. A turn held on the person says **Needs you** only
where no card asks above the composer, as for a person who can only read the
thread. Beside the card it would say the same thing twice, so only a screen
reader hears it. A turn held by a usage limit says **Limited**. A turn whose agent went away, or whose
provider would not go on with it, is over and says **Failed**, never Waiting:
the line below says what happened, that files may be half changed where they
may be, and how to go on ([When an agent goes
away](thread-lifecycle.md#when-an-agent-goes-away)).

While a turn runs and has a start time, its status is a live line at its end and
not the header: that it works, for how long, and the step. The clock counts
from the turn's own start (not from when the row
mounted) once a second, and a tick moves nothing. The step is the title of the newest running tool, left out when
none runs (a reply that spoke before a tool ran still names it). The live
region holds the step alone, so a change of step is announced politely and the
clock is never read; the timer stops when the turn settles and when the row
unmounts. A turn held on the person draws no live line, though the provider may
still count it as running. The header (`TurnHeader`) and the line
(`TurnLiveLine`, both in `apps/web/src/transcript/`)
ask the same question, so exactly one of them shows a running turn's status.

**Today:** in checkout threads, when the newest running tool is a visible command, the
command's own row carries the running mark and the turn's elapsed time in the live line's
stead, and the live line returns once the command finishes. The step still has a
polite announcement.

The thread's last turn, when it failed or was cut off, ends with **Edit and
resend**: the message goes back to the composer, before anything already written
there, and nothing is sent until the person sends it, since the turn may have done
part of the work. When the account stopped the turn (a billing problem, or no
sign-in), **Provider settings** stands before it, because sending again would meet
the same answer; a server's checkout has no such button, since its providers are
set up on the server. A text thread offers **Retry** instead, beside **Copy support
reference**, on the turn's newest attempt only, and a usage limit its own notice.
A failure with no reason says that none was given. A turn whose agent program
ended under it says that the agent stopped before it finished and that the work
already done is still there.
The line over the transcript that says what a checkout turn waits on stays away when
it would only repeat the header's word.

A finished turn's duration is said once, in the reply's
foot line, and leaves out what is zero and what no longer matters: 37s, 1m 5s, 2m, 12m,
1h 5m. `TurnHeader` is the one
recipe; a mode maps its own lifecycle onto its vocabulary and adds nothing of
its own.

A turn the person stopped says that they stopped it, as a plain fact and not as a
fault: a stop is the person's own choice. It reads so also when the agent had begun to
answer: the turn carries the person's request to stop it (`stopRequested`), and
nothing is read from the reply. A checkout thread drops the host's stop sentence
from the reply under it, so the stop is said once: the composer's
pill says nothing of it but what the host could not finish, such as the end of
a reply it could not save. The message stands in the transcript over the reply it
got, so it does not come back to the composer. Only the person's own Stop reads
so, on this computer or a device of theirs. In checkout threads, a turn that an agent or the
host stopped gives its own reason, as any interrupted turn does. A tool call
the stop ended says so, stays closed, and never counts as a failed
call.

## Strict notice

When a provider launch was Strict, the host journals what Strict kept for it,
and the turn shows one quiet note above its reply in checkout and folder threads that names
the protections. The words
come from the protections the host applied to that launch (its runtime
family, and whether it ran in Octant's sandbox), never from the level alone.
The note shows on the first Strict launch in a thread and again only when what
Strict kept differs from the turn before, so a thread says it once per change
rather than on every turn; a launch outside Strict shows nothing. It has
`role="note"`. `strictKeptSentence` in `@octant/domain` is the one wording.

## Archived thread

An archived thread opens to be read, with one neutral
message in its [composer's pill](../../DESIGN.md#the-composers-pill) that says so and offers
**Restore** (maintainer request, 2026-12-19). The composer
stays readable, its message box takes nothing and says "Restore this thread to
send a message.", and sending waits until the thread is restored. A thread
archived while it asked says "Archived while waiting for your answer.", and its
question's card returns with Restore. That holds for a question the provider
asked. Archiving withdraws what Octant itself asked, so nothing is left to
answer: the thread only says it is archived, and the notice after Archive says
the question was withdrawn. Restore sends the thread's own binding's lifecycle command
with `active`; once the host accepts it the message goes, the thread is back in
its list and the composer works, and the person may Undo it for five seconds
([Workspace: Undo](workspace.md#thread-visibility-and-completion)). A refusal
is said in the same pill and leaves the message.
Restore goes to the window's own host, so another computer's thread shows the
message without it.
While the thread is archived this message stands alone: a settled thread's
line, a folder task's "This thread is marked Done." line and a checkout thread's
cleaned-up line below appear once it is restored.

## Cleaned-up worktree

When the host has removed a checkout thread's managed worktree folder to save space
(or an interrupted cleanup or restore left it that way), the thread view says so
in its composer's pill: that the worktree was cleaned up, that the branch and the
thread are kept, and that the thread takes no new turn until the worktree is
restored (`cleanedUpWorktreeSentence` in `@octant/domain`, with its two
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
starts a new session from a fork, branch, or rewind, text, folder and checkout threads draw
one shared boundary (`TranscriptHandoff` in `apps/web/src/transcript/`). It says
which boundary it is (**Context handoff**, **Model switch**, **Forked context**,
**Branched context**, or **Rewound context**) and, when the provider or model
changed, names the source and the target. The two ends also name their accounts when
they are accounts of one provider or share one model name. Across turns, the
boundary sits ahead of the next user message so it marks the handoff between
the previous reply and the prompt sent to the new provider; within a single
text turn's retry onto another provider or model, it sits ahead of that
attempt. Whenever the host recorded a handoff, its disclosure sentence stands with the
boundary (`role="note"`), naming what carried over, every omission, any outside-content mark,
and what stayed behind. Where that sentence names an account it names it as
the route does (`handoffEndpointLabel`), from every account set up on
the computer and not only the ones the picker offers. The phone draws the same boundary and disclosure across
every thread (`TranscriptHandoffDivider` in `apps/mobile/src/ui/`), and
there a long account name is cut before the model's, so a model change can always be
read. An end the picker leaves out takes its model's name from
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
when), the composer draws the same boundary at the
foot of the conversation, where the recorded one will stand once the message is
sent: **Context handoff** (**Branched context** for a text branch
and **Forked context** for a folder fork that has run no turn of its own, the
label the host then records; a checkout fork that has run none draws **Forked
context** when it is pointed at another provider, account or model than its
source's last reply, since the reply it shows ran in the source's session)
and, when the provider or model differs, the route
from where the conversation is held to the selection. One sentence with
it says that the next message starts a new session, that
recent messages go as text, and that hidden reasoning and the previous session do not
carry over (for a branch or a fork, that its conversation goes as text and the
original or source session does
not carry over). A move to another account of a provider whose session can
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
the removed turns and is neither resumed nor copied (a text thread reads the rewound
tail turn; the folder and checkout hosts say it on the newest page they answer,
`rewoundSinceLatestTurn` and `rewoundAfterSession`); for a text or folder thread
whose last turn was itself to hand the conversation over and stopped, since
its session may hold less than the thread, or stopped before its session
started, as after a failed sign-in; for a folder thread whose last turn ran in
another folder or binding than the next will, and a checkout thread moved into
its own worktree, whose session stays with the folder it ran in; and for a
checkout thread in a Project on a server, whose session is
there and out of reach of the copy between this computer's account folders.
The Move to account dialog draws the same line
([Provider registry: Move to account](provider-registry.md#driver-policy-catalog-and-accounts)),
and promises a copy only when the session is held by another account of the
target's provider: after a reply that ran on Codex, a thread pointed at one
Claude Code account has no Claude Code session to take to the next. Where a
listed account already holds the session the next message would take up (the
thread was pointed elsewhere and has run no turn since), the dialog names it
and says the next message continues there with nothing handed over.

A polite live region of the composer's own,
which is in the page before the boundary appears and describes the prompt
while one is pending, says the route
and the sentence, so assistive technology hears them when the boundary appears
and again when the prompt takes focus; the drawn boundary is hidden from it,
so nothing is read twice. (A `role="status"` mounted together
with its text is not announced by every screen reader, and text
inside the prompt's own status region is read again whenever that region's line changes.) The boundary goes when the next turn is recorded on the new session, or when
the selection returns to the session's provider. A checkout thread hides it while the
provider change is being saved and while a turn runs, folder threads while a turn
runs, a message is being sent or the task is locked as Done, and text threads while
the message just sent has no turn yet: the message above it is then the one
crossing the boundary, not the next one. In checkout threads the session's provider moves
only once the switching turn's handoff is journaled, so the boundary returns
if that turn stops before its session started. In text and folder threads the stopped
turn already ran on the selected provider, so its recorded handoff brings the
boundary back: the session may never have received that handoff, the host
makes it again on the next message, and the boundary is drawn from the
recorded source of a switch, or as **Branched context** or **Forked context**
again for a branch's or fork's first turn. It is not drawn again while that
turn is still going (queued, streaming, or parked and holding the thread): the
host records the handoff when it creates the turn, and under a reply still
streaming the sentence would be false as soon as the reply finishes. A text thread that routes its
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
and the turn shows one quiet line (`role="note"`,
`TurnLoopStallNotice` in `apps/web/src/transcript/`) with a **Stop** button while
the turn runs. Once the turn settles, **Stop** disappears and the line
stays as the record. Under Strict, a 6-call loop stops the turn, journals
`turn-loop-stopped`, shows one line without **Stop**, and leaves the
thread ready to accept the next message straight away. `turnLoopNoticeSentence`
and `turnStallNoticeSentence` in `@octant/domain` are the shared wordings.

## Server sign-in

When an MCP server the thread's next turn would get needs a sign-in, the
composer's pill names the server and says so, in every thread, with
**Sign in** and a way to dismiss it. Sign in opens
the pill's popover on the sign-in control Settings uses. The person finishes
there, with no visit to Settings; on a device the
host's own person paired, the control shows the address field once the host says
the attempt can be finished that way.

- Which servers count is the host's answer, never the window's
  ([Architecture: extensions and skills](../architecture.md#extensions-and-skills)):
  one pinned to the thread's Project, one selected with `@` in the composer, or one
  a queued message carries. In text threads the latest turn's selections count too, since
  Retry and Regenerate send them again (a rewound turn does not count), and in folder threads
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
  sign-in finished here is confirmed for a moment. A read that could not reach the host keeps it, and closing the popover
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
foot line, `TurnActions` in `apps/web/src/transcript/`, the same in every thread. It says, on every finished reply:

- the provider and the model, as the picker names it, when
  the turn recorded who answered (the account is in its title);
- the time, with the full date in its title;
- how long a completed turn took.

A part the turn did not record is
left out. Where room is short the duration goes first, so the model's name can be read.

The line also holds the actions: Copy, Fork from here (where the thread can
fork), Read aloud (only where speech is available; a reply longer than one
synthesis request, 4,096 characters, is read in pieces, in order), Regenerate
(where the host supports it) and the turn's More actions. The line always keeps their room, so showing them moves nothing:
the thread's last reply shows them at rest, an older reply on hover or keyboard focus, and
touch and increased contrast always show them (the phone keeps them to the last
reply; see [Message actions](#message-actions)). A reply still working has no
line; its More actions is offered while it runs. A failed or interrupted reply shows its time (its last update, or its
start when none is journaled yet) and no duration. Fork also stays in the turn's
More actions menu.

One foreground read-aloud owner serves the whole desktop and browser window and
coordinates across open windows on the same computer so two speakers never talk
over each other. Starting read-aloud on another reply, in Navigator, in a voice
sample, or starting dictation silences the previous source immediately. Stop
cancels playback, aborts in-flight synthesis and bounded one-piece prefetch,
revokes every audio object URL, and ignores late completions. While a reading is
loading, speaking, or paused, a compact playback bar in the notice stack names
its origin (with a return action when the person has navigated away) and offers
Pause/Resume, 0.75×–2× speed, a Full reply / Short version toggle, and Stop,
while the originating turn keeps its Pause/Resume and Stop controls visible
without changing the 28px line. Provider playback resumes buffered audio
(including pausing while loading) without sending another synthesis request.
System speech uses verified local voices (`localService === true`) when
available without ever labelling a network system voice as local, preserves a
saved voice preference with an honest fallback notice if that voice disappears,
and resumes from the current sentence boundary with disclosure. Short version
formats a concise spoken update directly from the existing reply—skipping code
blocks, diffs, raw links, tool noise, and secrets—without invoking a model or
storing synthetic text, and keeps Read full reply one click away.

Live streaming dictation upgrades composer recording when the active route
supports streaming (`Apple Speech` helper protocol v2 `transcribe-stream` on
macOS 26+ or an authorized cloud live transcription model such as
`voxtral-mini-transcribe-realtime-3-0`, `gpt-live-transcribe`, `scribe_v3_live`,
or `gemini-transcribe-live-1`). Audio frames buffer from microphone start, abort
stream setup cleanly to bounded clip mode if the pre-connect buffer fills, upload
serially in monotonic sequence order (`x-octant-frame-seq`), never silently
re-upload audio after an active stream fails (offering confirmed-text recovery
instead), and never mask a timeout or dropped connection as completed.
Provisional hypotheses render separately from the editable draft, finalized
spans merge once by monotonic revision into the matching draft scope without
duplicating words or touching other drafts, and interruptions offer explicit
recovery of already-confirmed text without sending. Ordinary Send remains
disabled until dictation stops.

Hands-free agent calls start only on an explicit **Call agent…** action from a
supported thread header (never enabling an idle microphone)
and disclose audio destination, transcript recipient, agent identity, submission
behavior, and any billing before first use. A collapsible foreground call panel
in `.toast-stack` keeps Mute and End reachable when collapsed, never covers
decision cards above the composer, leaves unsent composer drafts untouched, and
stays pinned to its original thread and agent when navigating away—pausing
capture while viewing another thread so turns never cross threads and offering a
Return action to resume. One foreground call owner silences read-aloud
immediately on start or barge-in without cancelling background agent work,
captures real microphone audio via a local voice-activity gate for standard
turn-by-turn calls (never streaming quiet silence, with automatic end-of-speech,
**Finish now**, or Hold to talk) or optional host-brokered bidirectional
**GPT-Live** / **Gemini Live** sessions (`POST /api/speech/live-sessions`,
events, audio, commit, interrupt, tool-result, and DELETE routes with
synchronous one-session reservation, SSE keepalive for muted calls, and
terminal ended/idle teardown), submits each accepted final utterance once through the thread's
normal send/queue path, speaks committed assistant replies and says so when a
turn fails or ends without one (in fixed words: the reason stays in the thread,
since it may quote a path or a program's output), on return to the thread also
for each of its own requests whose turn ended meanwhile (in brief, and only the
newest of them where there are many), answers each request of a live voice model
from the turn that took it, or, where that turn waits on a usage limit, from the
one that sends its message again (a turn the thread records as failed is told as
failed at once, also where a usage limit failed it), or says that none comes
once the message was removed, forces review if a live voice model reformulates
instructions, changes scope, or lacks a correlated user speech transcript,
pauses capture and stops microphone tracks on pending
approvals/questions/sensitive entry/Done, leaves the words of a refused message
on screen to send again or discard, with what is said after that waiting behind
them in order, ignores spoken approval phrases for
pending cards, ignores Escape while another dialog or menu is open, and closes
microphone tracks, playback, and live sessions on End, Escape, server session
end, page hide, or access loss.

## Transcript

Threads with a folder or checkout show Project hook results near the end of
the conversation. Each row names the hook and reports the outcome, with expandable
redacted output and the standing of any follow-up. The local thread can also
start a configured manual check. Paired devices read the results.
See [Workspace: Project hooks](workspace.md#project-hooks).

Every thread uses the shared styles in `octant.css` and the reply styles in
`conversation.css`. Each workspace controls placement only. The scroll
frame (`transcript-scroll`) grows from nothing, never from the height of
what it holds, so the cards that ask above the composer keep their own height
above a transcript of any length. The rule is on the shared frame, not in a
mode's own stylesheet. The time and Copy under a message show on hover, and nothing moves when they
appear. The transcript stops above requests, queues,
handoffs, visible progress and notices, and scroll padding keeps keyboard
targets clear of the composer. A person's message shows when it was sent. Unambiguous inline prompt tokens in a sent
message (`/command`, `@file`, and `$skill`) are marked in place, while the
journal text stays verbatim and URLs, Unix paths, email addresses, and
currency amounts stay plain text. A reply is bare prose at the
transcript size, with no card of its own. What a person wrote, code, and the work a turn
produced each lie on one wash of the ink with no line round it, so what lies behind the thread
shows through them alike (maintainer decision, 2026-12-31). A table has a faint line between two
rows and none round it. An artifact shown in the thread keeps an opaque card, since it brings its
own page. Increased contrast and forced colours draw the edges. In
checkout threads, the edited-files summary (`CheckoutTurnChangedFilesCard`) offers **Undo** when the turn's checkout checkpoint can be restored,
confirming before overwriting files, and **Review** to open the turn's diff. Over the application ground, the conversation lies on the reading veil
whose rules are in [Application ground](application-ground.md). Reduced transparency and increased contrast keep the
reading background opaque.

In rendered Markdown, including replies, pull requests, issue descriptions,
table cells and emphasis, paired line counts such as
`+112/−23` and `+7 -2` are marked as additions and deletions. The signs,
digits and separator stay as written. A single signed number, a path, a link
label and code keep their own formatting. Pull request and issue references
use the [same state colours as their cards](workspace-presentation.md#pull-requests-and-issues).

Tables, code blocks and the
cards a turn ends with run the
column's width, which is the reading width the person chose. Running text (paragraphs,
lists, quotes and headings) keeps a measure inside that column that follows the
same setting (`--oct-thread-prose` beside
`--oct-thread-measure`). Inline issue state and fenced code follow the transcript size even when
interface text is enlarged, and the interface type of tool rows scales independently of the transcript. A fenced block names its language and offers Copy. Its colours come from the Files editor's engine, which
loads on the first fenced block with a language and never with
the window; a language the editor does not know, or an engine that fails to
load, stays plain. In a narrow column a block wraps its long lines; a wider one scrolls sideways inside its box
and keeps the code's shape. The phone follows the same width.

While a card above the composer holds the turn on the person, an
unfinished call says **Waiting for you** at its row's end and shows no running clock, and a checkout turn
with no reply yet does not say that it is thinking. A call that failed or was stopped still names what it
ran, as it did while running. An approval Octant Shield
answered is a line among the calls, not a disclosure: that Octant Shield
allowed, asked or denied, the call, the
one-sentence reason, and the rule or model and the latency. It always names Shield, never the provider, and
does not count as a tool call.

A checkout turn that changed files ends with one card that lists them with their added and removed line counts. A
side with no lines is left out rather than shown as "−0", here, on the receipt
and in Review. It says "Showing n of N" when the record is incomplete rather than summing rows it never saw, and never says who wrote a file. A completed checkout turn can combine these counts with one current,
fully proven receipt for the same turn. Only host-run checks qualify. The
observed file and line totals must agree with a complete single-repository
file list. A captured review must be ready, final and untruncated. The summary
shows passed checks and line totals with Review and Undo where available.
Expanding it reveals paths, the completion summary, checks and their output.
Both forms of receipt show the reported end-to-end scenario and command when
present, plus the observed screenshot source and a failed-then-passed result
when the host recorded them.

A receipt that does not meet this is not merged into the counts: it stands inside the
turn, before its actions, so stale, claimed, unavailable or conflicting
evidence stays visible. It shows the summary, observed counts or `Diff unavailable`,
each check or criterion with its status and expandable output, and any
`Stale` notice. Review keeps the full receipt above the last reply.

A turn paused on the person is a card in the [stack above the composer](../../DESIGN.md#cards-above-the-composer),
which asks under one mark, names its kind for a screen reader (Permission, Question, Input, Sign-in, Proposal)
and, when several wait, has Previous request and Next request and says which one of how many this is.
One card shows at a time and the others keep their drafts.
The question and reason and the
answers stay in reach while the call or the choices scroll. A provider approval shows the agent's question,
then one line saying why the thread asks, taken
from its mode ("This thread asks before it runs commands or changes files.",
"This thread edits files on its own and asks before some commands."), and the
gated call when the runtime named what that call runs, whole and as the host worded it, folded after
a few lines behind Show all. The folded line, a list and a
notification name the tool and the start of the call, at
most 120 characters of it ([What an approval names](approvals.md#pending-requests-and-turn-decisions)).
An ask whose words name no call shows the line of the call's own row instead
(its command line or the file's checkout-relative path, redacted and bounded to
one line by the host and journaled on the row apart from its progress text). It offers Deny, the available secondary choices, and
Allow once when the provider offers one call. Remember for this Project and
Allow for this session stay secondary even without Allow once, and the Tab
order is the same at every width. The call shown is never the row's
progress or result text (a Codex call's row reads "Tool is running." while it
waits) and never a guess from a neighbouring row: a call nothing names is asked about
without one. The same stack holds every
other card that asks on the thread, in one order: the provider's approvals and
questions, then Browser asks, sign-ins, tool approvals, proposals and offers,
then what the pane adds: a harness lead's own approval and a folder lead's own
question, a coordinator's workers' requests, and the thread's children's
requests. A server that needs a sign-in
asks nothing and is a message in the composer's pill. The person may fold the card to one line: a folded request is still
waiting, keeps what they half wrote, the note under it included, and is open
again when the thread is opened again. A card never takes focus
when it appears. In folder threads, a window that may read a request but not answer it
shows its card with no answers.

What the composer has to
say is one pill above the box
([Draft continuity and the composer's pill](#draft-continuity-and-the-composers-pill));
with nothing to say it takes no space. What the thread has in hand stands there too,
one pill for each kind: a coordinator's workers, its working
agents, its task list, what an idle thread waits on and the message queue
([DESIGN.md: The composer's pill](../../DESIGN.md#the-composers-pill)). If a conversation link
cannot open in Octant's Browser, the warning says the link went to the
external browser and offers **Open in browser** again. The composer's strip keeps
its height while the checkout is unread or unavailable: the branch is left out
until the host has read it, and never guessed. The access menu holds the optional provider
approval-review choice and starting-profile detail. A popup from the strip opens over the
cards joined to the box, so that what they ask can still be read. Where the window has no
room for it there, it opens straight over the box.

## Reply detail

**Reply detail** chooses how much of a turn's work the transcript shows open.
Settings › Threads › Replies › Reply detail (`replyDetail`) is the default
every thread starts at. A thread may set its own level, which then
stays with that thread: it survives a reload, every window and paired device
of the host draws it, and changing the default never moves it. A thread that
never chose follows the default. The levels apply the same in every thread, wherever `TurnActivityRows` and `AssistantMessageBody` draw a turn. From
quietest to fullest:

- **Answers only**: the person's message and the reply.
  Thinking, tool calls, tasks and subagents are left out, except a subagent
  or a task that failed or waits on the person, and in text threads a subagent still at
  work: a text thread has no waiting row above its composer
  ([Background work](#background-work)), so its row is what says the thread
  still waits on it. A finished turn says how many steps are hidden, on one line
  that opens them in place and puts them
  away again. A turn's task list, drawn apart from its steps, is counted and opened
  the same way, and while the turn runs
  it keeps the task in hand in sight, which the live line, naming only a
  running tool, cannot say; the Tasks dock panel always shows the whole list. A turn whose subagents left no tool row is
  drawn the same way. A running turn shows
  no rows at all: its live line already names the current
  step. A provider's interim narration is part of the reply, so the whole of
  what it wrote stays. Hidden steps open in their
  [places in the reply](#turn-activity-rows). An inline thinking or tool part inside a body (an older
  message format) stays as at Low: it has no line of its own to open it, so
  hiding it would lose it.
- **Failures only**: a call shows while it runs and stays only if it
  failed or never finished; the calls that succeeded wait behind the same
  line. Thinking, tasks and subagent rows stay as at Low.

At both quiet levels a turn's rows are never inside Low's settled
fold, so what they keep is always in sight.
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
delivery receipts behind an expandable activity summary in place (showing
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

- **Low** (default): Thinking starts shut. During a turn, consecutive
  completed reads, searches and folder listings can share a disclosure. A
  running action, a failure or a row carrying a receipt, app or outside-content
  tag ends that run. Each run of successful steps folds in place, behind a line of its own, once the
  reply goes on under it, and the last one when the turn settles. Opening a summary
  reveals the individual steps for inspection and copying in one level.
  Failed calls and waiting tasks start expanded and can be closed by hand.
  Unfinished steps, reviewer decisions and outside-content marks keep their
  own rows. These exceptions hold at Medium and High as well.
- **Medium**: a shut Thinking row also carries the reasoning's first line. A settled turn's folds
  start open, with successful calls’ details shut.
- **High**: Thinking, the folds and every row start open on the summary the transcript
  already holds, still clipped behind Show all past 1,200 characters. While a
  reply streams, its thinking is open and grows as it arrives, and a running
  turn's tool rows are open; Settings › Threads › Stream replies still alone
  decides whether the partial answer shows, at every level.

### Turn activity rows

**The calls stand where they happened** (maintainer decision, 2026-12-29).
What was written before a call stands above it and what was written after it
below: text, the calls that followed it, the next text, in the order they came.
Calls with no text between them are one group. This is the same in every thread, while the turn runs and after a reload, and at every width. A group
the reply has gone on from is already folded as it will be when the turn ends,
so the end of a turn moves nothing; one the person opened stays open. A break
falls only between whole lines and never inside a fenced block. Thinking, the
line for hidden steps and the note that steps were cut stand once for the
turn, above it all. A page a call published stands under its own group,
a subagent's row under the group that started it, and an artifact the turn made
under the group that made it, or above the last text when no call names it.
Copy, search, Fork and Listen still take the reply as one. A step kept before
its place was recorded stands above the reply, as all steps did. The phone app
still gathers a turn's calls above its reply.

A call's row says what kind of work it is, what it worked on and how it stands: running, failed, never
finished or stopped. A call that finishes moves nothing. The state is in the row's accessible name and in text for a
screen reader. A kind the transcript cannot read gets a generic mark.

A tool's name is the tool's own display name. Octant's own tools read as plain
words in the app's terms: `octant_threads` is "Threads" and
`octant_canvas` is "Artifact". A provider's tool Octant does not know keeps the
name its provider gave it. The host's internal kinds, which
are kebab-case ("provider-tool"), read as words ("Provider tool"), and an
`mcp__server__tool` name reads "tool (server)". Thinking says how long reasoning ran
when the turn recorded it. Every binding records its reasoning as the sum
of the disjoint stretches between provider events, journaled as a cumulative
total when each stretch ends, so a rebuilt transcript reads the same figure a
live one showed. A turn whose host kept only the total — reasoning text is
never recorded for it — still says the measured time, and
opens nothing. The phone shows Thinking the same way in every thread.

When available, a running action's preview uses the recorded argument, so a progress message
cannot displace the command or file. A summary that is the call's raw JSON
arguments is read for the field that names the command, file, search, page or
title, and a row whose arguments name none of these shows the tool's name alone,
so the row never shows the JSON; the raw arguments stay in the opened detail.
A folded group says what its calls did in one sentence, from what was recorded and in the order each kind of work began
("Read 5 files, ran 4 commands, edited 2 files"), with its arrow first and up to two of the files' names after it. A file
read or changed more than once is counted once, and a narrow row gives up the names before the sentence. Only finished
calls fold, so the sentence never claims a call that failed or was denied. Opened,
each call is one row: its name, a one-line
preview (a command's first line, a file's name, a search's
query), and its duration when the host recorded one. A duration too short to tell anything is left out. A call that paused on the person's approval carries both
halves instead ("waited 4m · ran 2s"): the wait is the journaled ask-to-answer
span of the approval that gated that call alone, never time a neighbouring
call waited. Text and folder threads' calls carry the same recorded bounds as a checkout thread's; a
call the host ran itself is timed from its own start and finish, and a settle
that no person made (an automated review, an expiry) is never wait time. An
answer the agent refused and checkout threads put back (an allow it cannot take as asked)
does not end the wait; it runs on to the person's next answer. A
call still running, and any call whose bounds are missing or cannot be
trusted, shows no time rather than an invented one. The detail under the row
is the one place assistive technology reads the summary's words, and clicking the row opens it.

A failed call's row says why, in words Octant or the runtime wrote: the answer
one of Octant's own tools gave, a command's exit code ("The command exited with
code 2."), or Claude Code's own refusal of a call, at most 240 characters of its
first line, redacted and with folders left out. What a command printed and what
a connector answered are the call's output, never part of the row, so those say
"Tool failed." OpenCode and Pi report a failure without words that can be told
apart from output, and say the same. A row that says why starts open; one that says
only "Tool failed." starts shut, since opening it would repeat the row.

A call whose approval was denied never ran, so it is not a failed one: its row
stays shut, wears no mark and says "Denied", and inside it reads "Denied, so it
did not run." with the reason given, if any. An agent that does not say which
call an approval is for keeps its own words.

What the person answered to an agent's question stays in the turn once the card
is gone: one line for each question where the agent asked it, with the question and the answer. It is no tool call,
so it is outside the folded group and its count, and shows at every Reply detail
level. The host keeps it as a step named "Your answer", which is how the phone
draws it, with secret formats taken out; a question that asks for a secret
leaves no line. Checkout and folder threads keep it for the questions a provider asks.

A checkout turn's folder snapshot shows only when it tells the person something:
a snapshot that is missing after a turn that edited files, not ready, cut short,
or without its final comparison. A plain chat's folder has no Git to snapshot, and a complete snapshot draws nothing. When shown, it
is one closed line below the reply that says whether a snapshot of the folder was saved.
Its sentences sit inside it,
so they do not read as part of the answer. Opened, it gives the time, then only what
applies: that no files changed or, when files did change, that other people or
agents may have changed them; that only part of the comparison is retained; and
the host's own note, or that a final comparison is missing. Tree hashes are
not shown.

The thread's own choice is a row of the thread's
[info panel](workspace.md#thread-info) in every thread. The
row says the level in effect, and its accessible name also says whose the level is (this thread's own, or the default).
It offers **Use default**, which names the current default and follows Settings, and the five
levels. A client that cannot change the
level shows no menu (a paired browser the host's own person paired changes it
as a local window does; any other paired browser shows none).

**Change reply detail in this thread** (`reply-detail-cycle`, Mod+Alt+R by
default, remappable in Settings › Keybindings) steps the thread in front
through Answers only, Failures only, Low, Medium, High and back to Answers
only, setting its own level, and says so
in a passing line in that thread, not in
the window's notice stack. A thread is in front only while it is on screen: behind Settings,
Usage, Review, Zen, or any other page that covers the workspace, the chord does
nothing and is left to the browser, and the palette offers only the default's
commands. Mod+Alt+R is held by no other default, no desktop menu item, and no
browser or system chord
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
same words are read from the body once it opens.

The default and the threads' own levels live in the host's shell settings
(`replyDetail`, `threadReplyDetail`), the document that already holds every
other per-person presentation choice, keyed maps included. That is the
narrowest home that keeps it a preference: it is written only by the shell
route, which a window on the host reaches (a device the host's own person
paired too, by maintainer decision, 2026-11-12); it is not part of any thread's
journal, so forks, exports and provider context never see it; and host export
does not carry it. The sidebar pin is the one per-thread presentation choice
kept on a thread's own record, each binding on its own, so a level on three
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
reasoning panel opens at High and shows its first line at Medium. A settled run of consecutive tool calls folds at Low (naming any failed calls) and starts open at Medium and High, a finished call's detail
opens at High, and a long open run shows its latest calls and offers the
earlier ones. Running calls stay visible
and a run the reader opened stays open through updates. An action
keeps at least 44pt on iOS or 48dp on Android. The phone's row density changes
message and detail spacing while keeping body type and touch targets intact.

## Streaming and earlier messages

In desktop and browser threads, text, folder and checkout threads show the first words as
soon as the client reads them. While text arrives faster than the workspace
can paint, the client groups updates about 50 ms apart. A burst that arrives
after that interval goes through together on the next timer tick. A clean
text or checkout replay that advanced the cursor continues immediately, so the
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

A key typed in the composer draws the composer alone. The messages stay as
they were last drawn, and catch up with the next change that is not typing or
150 ms after the typing rests. A key therefore costs the same in a long
conversation as in a new one.

A thread opens on its newest messages. When earlier ones exist, a row above
the oldest loaded message offers **Load earlier messages**; the button stays focusable
while a page loads, a
failed page says so with **Try again**,
and once the start is reached the row says that there are no earlier messages.
Its height never changes, because it sits above what the reader is
looking at, and an arriving page keeps the reader's row where it was. A thread
that never had earlier messages shows no row. Only a new last message is
announced; earlier messages arriving above are not.

Text, folder and checkout threads all open at the end and follow new output while the
reader is there; a reader who has scrolled up stays on their row while turns
arrive below. A change of the pane's or the window's size is not the reader
scrolling: a thread that was at its end stays there. A checkout fork's own
messages come first; below them the row goes on
into the messages it was forked from, at the fork point, and up the thread it
came from, so a fork reads as one conversation.

Returning to a thread at the same width keeps the reader's row and offset
through a change of page. For someone who left at the end, up to a screen of
new output stays at the end. More opens at the first unseen passage
and stays there as the reply continues. The mark follows
the last message, including how far a streaming reply had grown, so a running
indicator below it can disappear without moving the reader. A missing row or
changed width falls back to the end. A cached page keeps the mark until the
opening read arrives, and a hidden pane waits until it has room to show the
passage. Scrolling or jumping takes precedence even during that wait.
These [local positions](workspace.md) contain no message text and leave
shared read state alone.

While a reader is scrolled away from the
end of a following transcript, **Jump to latest** is offered between
the transcript and the composer, or above a card that stands there, and lies on no line of text. It
is not drawn while a list over the composer or Thread info covers its place. It
returns to the end, resumes following, and goes away once the reader is back at
the end, or once the rows shrink until the end is in view. A thread that fits its
frame, or that opens at its end, never shows it.

A press that opens or closes something in the transcript (a fold of tool calls, a
call, Thinking) leaves the pressed line where it is, also in a transcript that
was following its end. The rows open below it, and the transcript follows again
once the end is back in view.

On the phone, Jump to latest shows whenever the reader has scrolled away
from the end, riding the keyboard with the composer, and lies on no line of text either. A short
thread sits against the composer rather than under the header. Sending a message returns to the end; one that joins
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
when Find opened, or to the transcript when that is gone. The bar has a line of its own over the first
turn, so no match lies under it, and text further down stays where it is when the bar comes and goes.
Where Environment's card floats over the thread, the bar stands beside it.

A jump to a text message that is not loaded, such as a search hit, shows the
run of messages that ends with it in place of the newest ones, with the Load
earlier row above it. Below that run stand **Load later messages** and
**Jump to latest**; the first stays focusable while a page
loads, and a
failed page says "Later messages could not be loaded." with **Try again**.
Load later keeps the reader's row in place rather than following the new
rows to their end. Once a later page reaches the newest messages the two runs
become one and the row goes away, with the reader's row where it was; Jump to
latest, or sending a message, returns to the newest messages at the end. A
jump happens once: after its message has been shown, nothing jumps back to it.

## Turn rail

Text, folder and checkout threads have a rail of marks beside the text: one mark per turn in the loaded
rows. A person's message
opens a turn; in a text thread every turn row is one, a delivered report included. The
rail is for finding a turn again in a long thread, so it is offered only when at
least two turns are loaded, the transcript is taller than its frame, and the
gutter has room for it. **Today:** it is drawn only while the pointer is over its
band of the gutter or focus is on it, each mark's card first names the
turn ("Turn 3 of 12"), and it is left out in a narrow pane and on the phone, where it would
lie over the text. Turns on pages not yet
loaded have no mark until Load earlier brings them in.

The current turn is the one at the top of the frame, or the newest once the frame is
at its very end, which a short last turn never reaches otherwise. Pointing at a mark previews
its turn after 150ms, and at once while a preview is
already open, so moving along the rail reads turn after turn. The preview holds
the start of the person's prompt and of the reply, Markdown
read as words; a turn that has not answered yet shows its prompt alone.
Choosing a mark puts its turn at the top of the frame and
stops following new output, so Jump to latest appears. A turn whose top cannot
reach the frame's top leaves the frame at its very end, and there the list
follows again, as after any scroll that ends there.

The rail is one tab stop, on the current turn, or on the mark that has focus
while focus stays on the rail. The arrow keys, Home and End
move along it and preview the turn they land on, Enter or Space jumps to it,
and Escape closes an open preview before anything around the thread hears it, as
it closes a tooltip. Each mark is named "Turn 3 of 12" and described by
its preview while it shows; the current turn's mark is the current location.
`TranscriptOutline` in `apps/web/src/transcript/` draws it, and
`TranscriptWindow` places it for every thread from the rows each binding marks.

## Message actions

A message's time and direct Copy control appear
on hover or keyboard focus and stay visible on touch and high-contrast
interfaces. Revealing them must not move the transcript. In a local folder or checkout thread, the assistant message menu also offers **Teach the repo** for a
[reviewed repository lesson](octant-instructions.md#repository-lessons), and says
that it writes a rule for the person to review.

The More actions menu of the person's own message offers **Save as prompt**, and that of a
finished reply **Save as note**: the text as it is shown, with a reply's Markdown. A text over
the limit for a saved one is off, never cut. Neither row is there where the window has no list
to save to, and a message without a menu gets none for it.

The phone shows these controls under the thread's newest reply alone, and under
another message once it is long-pressed where the system says its menu opened
(Android). Every message keeps Copy, Fork from
here and Rewind to here (and Retry where offered) in its long-press menu,
headed on iOS by the message's time. A message without a code block or a link
is one element a screen reader lands on that offers the same actions; one with
them keeps its Copy code button and links in reach rather than being heard as
one. While a screen reader runs, every message shows its controls. Each is a
44pt target.

## Connector apps under tool rows

A tool row whose step kept a connector app
([Connectors: connector apps](connectors.md#connector-apps)) draws the app with
the row in every thread, wherever the row itself is drawn: a
settled turn's folded calls and a quiet reply-detail level that hides the row
start no app until the row shows, so opening a thread never starts every past
turn's app. Such a row is never grouped into a run of reads and searches. A
line with the frame names the server and says the app is outside
content, and says when the call's
input, result or both were too large to give the app. However narrow the column and long the
name, the words "outside content" always show. The app runs as soon as
it opens; in Strict a note says it waits for **Run**, that its page may name
no domain, and that a browser frame is not network-contained, and
**Run** starts it. **Stop**, outside the frame, unloads it. The frame's height
follows the page's own size messages within the running tier's bounds; a page
that loads a second page or floods the window stops with a note. A host that
cannot serve the app shows its reason as a quiet note. The view is loaded
only when a row draws one. The desktop app draws the page in its prototype host,
in the same place, with Stop outside it. The phone draws a turn's apps in a WebView under the turn's calls once their run
is open (a live run, one the reply-detail level opens, or one the person
opens), so opening a long thread on the phone starts no WebView for a settled
turn's folded calls, with the same line, notes,
Run and a native Stop; a page that tries to open another page, fails to load or
goes away stops with a note.

## Outside content on tool rows

A checkout, text or folder tool row whose result was outside content says so in an
"Outside content" tag, followed by what Octant Shield's Watcher found in it,
and a checkout thread's board card carries a small mark; at Full access
the tag stays quiet. A call Octant refused because it named a protected secret
file carries the same tag, naming that finding.
Neither prompts.

The thread itself says it is marked in two places. The Environment panel says that the thread read outside content, and how many
times, with **Review**, at every access level. The composer's row carries a chip, **Outside
content**, only while the mark has effect, which is below Full access. The chip is a standing
note, not a wait on the person. Its name is
"Outside content, review" and its tooltip says what it is: "This thread read
content from outside Octant, such as a web page, a tool's result or an issue.
Text like that can carry instructions aimed at the agent. Click to review."
(maintainer decision, 2026-12-09: exact over reassuring, so it promises no
ask); it appears and goes
with the mode or a clear, never while the person types. Both open one dialog. It opens with why
this matters and what the mark does, which is also its accessible
description: "Content Octant didn't write can try to steer the agent. This thread
has read some, so Octant marked it. Until you clear the mark, some of
Octant's own tools ask again before they act." At Full access the last sentence is
"With Full access, Octant's own tools don't ask because of the mark, unless Strict
is on." Then
it lists each source with its number of reads and the recorded times, and says that clearing confirms
review without undoing what the model read and that new outside content marks the
thread again.

The taint gate asks for Octant's irreversible tools ([Thread data](thread-data.md#untrusted-content-taint)),
while computer use, connectors and others ask because of the mark only under
Strict, so the opening says some. A provider's tool that runs without asking is
never gated, so it does not say the provider's tools all ask. What Strict adds (the provider's own
reviewer withdrawn on a marked thread,
[Approvals](approvals.md#guardrail-levels-and-strict)) is said where Strict is
switched on.

The dialog has two answers. While the mark has effect they are **Keep asking**, the
main one, which keeps the questions, and **Clear mark**. At Full
access, where nothing asks because of the mark outside Strict, they are
**Cancel** and **Clear mark**. An approval's outside-content note names its
sources in the same words. The mark stays server-owned: the renderer shows it and sends the existing
clear.

## Choosing a subagent model in a prompt

Type `@` at a word boundary to search the eligible models, configured provider
profiles and directly linked computers alongside the composer's other
[mentions](thread-messaging.md). This works in existing threads, first messages
and the memory Project quick start. The [phone](mobile-maturity.md) shares the
agent choices and adds files in bound folder and checkout threads. A computer is
the one that runs the helper. The thread stays where it is. In a direct
[request to move the current thread](hub-and-spokes.md#moving-a-personal-conversation),
such as `Please continue on @"Office Mac"`, the picker offers move destinations
and Send opens a review.

- An empty query mixes kinds (agents, files and tools; skills live under `/`
  and `$`). A provider's default model has no row of its own where the model it
  names is listed. Every provider and model row shows the provider's logo and
  provider name, adding the profile name when customized or when multiple
  accounts exist (`Provider · Profile`, or the provider name alone when it
  matches the default). A model name finds a row per provider profile, with the
  model, provider name and profile name together. Searching a provider by
  profile name or provider name (such as `@github` for `GitHub Copilot`) offers
  the profile itself and its models. `@name:profile` narrows a model search. A
  short identifier distinguishes repeated names. On a typed query, matching
  computers, providers and models stay grouped cleanly above files and tools
  (with exact filename or tool matches still promoted first) and up to 48
  matching agent rows are listed so multi-account profiles are not cut off
  (bare `@` stays compact at 12). A matching file shows its filename and
  containing path. Keep exact paths and existing shortcuts easy to select even
  when many models match.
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
- Choosing a computer loads its available folder and checkout Projects. Choose a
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

On desktop and web the prompt remains an editable element. It keeps text-field
behavior for Enter, Shift+Enter and a labelled, plain-text value. The
chip shows the provider's logo, the model or profile name, the profile name
when customized or when multiple accounts exist for that provider, explicit
reasoning and chosen destination; sent messages show the same logo and
provider/profile label for local mentions. Name the profile and reasoning
default in the accessible label and tooltip when omitted from the chip.
Activating it reopens the picker.
Copy, cut, paste, undo, queues and sent messages preserve the exact reference.
The caret and deletion treat a chip as one unit. A known unavailable
local selection is marked and gives its reason. A pasted or restored destination
can use short IDs until names are known. Display alone never contacts a link.

A tag qualifies the requested helper, leaving the lead model unchanged.
Choosing a row sends nothing and grants no authority. Sending remains possible
if a route has gone away. The lead checks the selection and reports an
unavailable choice. [Agent runs](agent-runs.md) revalidate each explicit route
at launch. A mention starts no work by itself.

## Mentioning a thread in a prompt

A thread chosen from the `#` list, dropped on the composer, or attached from
its row menu sits in the prompt as one inline chip that names the thread and shows whether it works or waits on the person. The
prompt's text stays `#[Title]`, so a copy, a queued message and the provider
read what they always did. The caret and deletion treat a chip as one unit, and
a cut and paste or an undo that brings the text back brings its thread back.
Chips whose threads share a title keep their own places through an edit, so
deleting one removes that thread and not the other; deleting the chip stops the
mention, and Remove takes the chip and its text together.

Hovering a chip opens the thread's card; pressing it, by pointer, touch or key,
opens the same card with focus in it. The card is the
[sidebar row's](workspace-presentation.md#sidebar), and it also says what the turn gets:
"This turn reads up to its last 12 messages, read-only.", or that a mentioned text thread can receive a message. Its actions are **Open thread**, **Side Chat** where
the composer offers it, and **Remove**. Pull requests and issues read there as
facts, not links. Hovering never moves focus from the prompt.

The card's facts are the threads the host already lists to the window, read by
thread id, so drawing it asks the host for nothing. A worker the sidebar leaves
out (Show workers off) is listed all the same, as it is for Needs you and
search. A thread the window does not list shows what the host's search said of it (title,
mode and Project) and no Open thread. A thread the host refused is marked and
shows its reason and no other fact, even where the window lists it. Each hit of the `#` list shows the same facts in a row.

A sent message keeps its chips, drawn there as
[references in the sentence](../../DESIGN.md#transcript-rows). The turn stores the mentioned ids and nothing
else of their threads ([Architecture](../architecture.md#one-thread-and-its-bindings)),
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

A press on a chip never opens the thread at once: that would leave a half-written prompt
by accident and leave touch with no way to the card.

## Mentioning a pull request or issue in a prompt

The `#` list also offers pull requests and issues, after its threads, in every
composer that takes `#` mentions, in every thread (maintainer request,
2026-11-27). The phone's composer has no `#` list. Choosing one puts one inline
chip in the prompt, reading the item's number or key and its title.

**What the list finds** (maintainer decision, 2026-11-27):

- pull requests and GitHub issues of the repository of the composer's Project,
  through the host's GitHub connection. A checkout Project's repository is the one
  the host already observes; a folder Project has one where its folder's remotes
  name exactly one GitHub repository; a text thread has none;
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
assignee (Linear). **Open** shows a pull request of a checkout Project this window
holds in Octant's pull-request pane while the window shows a checkout thread, which has that
pane, and anything else, in text and folder threads included, in the browser.
**Remove**, in the prompt only, takes every reference to that item out of the
text. The facts are what this window's searches already returned: drawing a card
asks no tracker anything. After a reload, a restored draft or a sent message
shows only what the reference itself says (kind, number or key, title, and the
repository or team), until a search in the window returns the item again.

The list, prompt, sent reference and card all name the held state.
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
before the Project moved to GitLab can be turned off. Neither
falls back to GitHub, and neither reads or sends the merge request anywhere.
The `#` mention catalog and pull-request chips remain GitHub-only even when the
thread has a linked GitLab merge request.

**The sent message** keeps the chip. The turn stores each mentioned item's kind,
source, id and URL, each item once, in the order the text shows them, at most
20, read by the host from the message's own text
([Architecture](../architecture.md#one-thread-and-its-bindings)). A reload or a
replay draws the chip from those fields and asks no tracker. A message steered
into a running folder or checkout turn records them the same way; a mention does not
make it wait for the next turn. A message sent
before this record, and a message the host composed (a delivered result or
report), stays text.

## Messages from another thread or agent

A message the person did not write is one line in the transcript that names who sent it
([DESIGN.md: Transcript rows](../../DESIGN.md#transcript-rows)), in every thread and on the phone.
Every message from another thread or agent reads this way. The host records
who sent it ([Who sent a message](thread-messaging.md#who-sent-a-message)), and
that record always wins. Text a person typed stays their own message, also when it
resembles such a message; only the host's exact words round one, pasted whole,
are drawn as this line.

- **The closed line** names the sender, how the message begins, what the host answered, and marks
  outside content when an agent wrote it. What the host answered and the outside-content mark never give way, at any
  width and at any Reply detail. A name cut there is whole in the tooltip and the button's name. The first
  words leave out the message's Markdown marks and keep what only looks like
  one, such as `snake_case` or 2 * 3; opened, the message is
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

- **A coordinator's wake** names the worker and what it did: "finished its turn", "stopped with an error", "needs
  you", "was settled", "asked a question" or "moved to another model". One on
  another computer reads "<title> on <computer>", and one this window does not
  list "a worker" or "a worker on <computer>". When more workers changed before
  the wake, the line ends with how many: "· 2 more". It shows no first words,
  because the name says what Octant's sentence to the agent would repeat.
  Opened, the line shows that sentence and **Open thread** opens the worker.
- **Opened**, in place, it shows the whole message. An agent's words are read as Markdown, as in any reply; a routine's are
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
  More than three in a row from one sender fold under one line that counts them
  and opens to a line for each. Ones the person confirmed and ones
  they did not never share a fold.
- **What this thread's agent sent** to another thread stands in its turn, one line for each message: who it went to, how it begins, and
  what the host answered: "Delivered", "Left for its next turn", "Sent", or
  "Refused" with the reason under a name that begins "Not sent to". A thread
  this window cannot name is "another thread" in both: why it cannot be opened is
  not known here, and the reason says it when the host does. It comes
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
sender's own words.

## Subagents in a thread

A thread's subagents live in the transcript (under the turn that started them,
plus delivered results) and in Environment's **Running** part (and
the Agents dock). While a turn runs, one pill above the composer counts the agents at
work with how long the first has run; it opens a list where each row opens its agent, with **Open in side panel** and **Stop all**, and leaves when they are done. Waiting approvals or questions from a child stay in the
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
with their status, task, and run time — measured from request (or first
sight of a provider's own) until the last update for settled runs, or now for
active runs — with **Stop** where an active one is stoppable (withheld while a text thread's host connection
is lost); finished, stopped, or failed children stand under **Previous agents**, newest first. Every row opens the child as a thread
of its own in Agents. Task-plan completion is never counted as child completion.
Raw identifiers and workspace paths belong in details.

Each subagent also shows in the transcript, under the activity of the turn
that started it, as one row: its state, the task's first line, its latest line (an observed child's own progress; for a
managed run the step it is on while it works, what it waits
for while it waits, then its
result, or the host's recorded reason when it failed or was interrupted; its
state where the host has none of these), the model and effort as
the picker names them (nothing when the run reported no
model; the provider is named too), and how long it has run (from its
request or first sight to its last update). Nothing moves when a run finishes. The row is one
button that opens the child as a thread of its own: Enter or Space on
it opens too, and its name is the task and its state. A subagent
belongs to the turn that was running when it started, because the host links
a subagent to its thread and not to a turn: a turn owns the span from its start
to the next turn's. The transcript rows and Environment's Running part read one
shared summary for the pane (maintainer request, 2026-11-17).

A managed run's step is the newest one still under way, else the one it took
last: the tool's name and the one bounded line its own tab shows
([A subagent as a thread](#a-subagent-as-a-thread)). It travels with the
summary the pane already reads, to the same readers, and only while the run
works. A provider-native run sends none, since its live transcript is never
disclosed.

A result the host delivers into the parent thread is a turn the person did
not write, so it never looks like their own message. A child that finished reads as one line,
that its agent finished and how long it worked (the run time by the rows' rule, left out when
no times are known), with the reply behind **Show result**, a disclosure that opens
in place and works from the keyboard. Opened, it gives the provider and model, the task and the reply as Markdown. A subagent that stopped or
failed is shown open and gives the host's recorded reason in place of a
reply. Run ID, generation and provider ID sit behind a Details disclosure. This is one component in every thread; a delivery it cannot read is shown as its text under a plain
"Agent result" head. A turn the host composed to carry a side-task
child's report back is attributed honestly: it names the side task and its outcome
(finished, failed, or cancelled), with the reply as Markdown when one was kept,
and a note that it was cut short when the host truncated it. Only a thread a side task started reports
this way; an agent started from a side task delivers the ordinary child
result, whose task line reads "From a side task: <title>" with the full task
behind Details. The title is the task's first paragraph when that is one line
of at most 80 characters, which is the offer's title wherever the title and
prompt fit the task together. A task sent as the prompt alone reads after the
same label, a short first line of its own standing where the title would.

A message another thread's agent sent is not a result: it is the line
described in
[Messages from another thread or agent](#messages-from-another-thread-or-agent).

A reply names a thread with a link to `octant:thread/<thread id>`, which agents
with `octant_threads` are told. It is drawn as the thread's reference where the
window lists that thread, here or on another of the person's computers, and as
its words anywhere else, as in an artifact document. Every other `octant:` link in a reply is its words.

Subagents the provider runtime started itself are rows in the same list,
counted and previewed by the same rules as managed runs, finished ones
included, each saying which provider started it, with its model or that the model is
unknown. Their detail shows reported activity, observation timing, available
lineage and explicit partial, truncated or conflicting history. They have no
managed conversation, workspace authority or result acknowledgement; their one
control is Stop, offered only where the running turn can stop that subagent
alone, and a stop request leaves the reported state until the provider reports
the subagent finished. Its detail shows the final summary and token
usage where the runtime reports them, and says so where it does not. Every
row, managed or not, names its provider.

A result steered into the parent's running turn shows the same way
after that turn's reply, and says that it was delivered into the running turn.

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
a check passed. A recorded checkout generation offers Review changes and links its
captured paths into the existing Review surface. The saved comparison identifies
the child, generation, workspace and capture time; its partial and binary content
states stay explicit. It offers no staging, discard or parent-checkout editor
controls. Unavailable capture stays unavailable. Evidence references are disclosed
on request rather than presented as unsupported navigation links.

### A subagent as a thread

A subagent Octant started opens as a thread of its own, in a pane beside the
thread that started it; the next subagent of that thread opens in the same pane
(maintainer decision, 2026-11-26). Its header names the parent thread and leads back to it. Under
it are the task as the title, the state, the role, the
model and the age. The transcript reads like any thread:

- the brief it was given is the first message;
- its replies are answers, and the tool steps it took between them are activity rows, as a thread's are,
  folded the same way;
- a note the person sent it is a message of theirs;
- a resume, the working-time limit and other host notes are quiet lines;
- its results close the list.

All of it is live while it runs. A subagent's tool steps are kept in its
conversation, one bounded entry each: the runtime's name for the tool, its
state and one line (what it was asked, or what it reported), never the call's
input or output. A step's start and finish are each kept, and the finish is
folded into the start, so a step reads where it began, live and after a
reload alike. Past the conversation's bound the oldest entries go, and the tab
says so.

The normal composer sits under the transcript and uses only the run's existing
commands and authority:

- while the subagent runs, a message steers it, and Stop stops it;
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
thread to see a prediction from its latest reply. The
preview is separate from the draft. Tap **Space to use** or enter a single
space to insert it and keep editing. When there are several, the person can step through up
to three choices. Close hides the set for this reply in this composer.
Typing normally takes precedence. An accepted prediction carries no claim
that the person typed it. Only an explicit send submits it.

On desktop and web, when the empty composer has several predicted messages, it offers up to three choices in rank order, one at a time. Alt or Option
with Down or Up cycles forward or backward. Tab or Right Arrow copies only the
chosen text. Escape hides the set for this reply in this pane. These shortcuts
yield to composition, open pickers and typed drafts.

A reply's suggested follow-ups stand above the message box, as
[suggestions do](../../DESIGN.md#decided). Each says where it would run (a new thread, a new thread on its
own worktree, or this thread), its title and the start of its prompt, and has three direct actions: **New thread** in every thread
(starting the thread and sending the prompt as its first turn on the
suggesting model without asking the person to send it again; if the suggesting
model could not carry over or sending did not succeed, the thread still opens
with the prompt waiting in its composer), **Do it here** (sending or queueing
the prompt directly in the current thread), and **Skip** (skipping that
suggestion in the journal so it leaves every window and survives restart; an
action that fails offline or without permission restores the suggestion and says so,
while a set a newer reply already replaced stays hidden without an error). The
thread's Environment panel does not list them again. A thread started from a suggested task is nested
under the thread that suggested it in the sidebar, even when it runs on its own worktree; the host remembers that link
past later replies and restarts, and answers it to a window only for threads
its sidebar already lists. A task whose parent is not in the same list stays
where it is. A thread a side task started before side tasks ran as agents
joins the same nesting: the host replays the journaled start into the same
link a suggested follow-up carries. Side tasks themselves are not suggested
follow-ups; they stand in the transcript
([Side tasks in the transcript](#side-tasks-in-the-transcript)).

On the phone an Octant Harness reply's suggestions stand at the end of the
transcript. A tap shows where one runs and its prompt, and a button named for
that starts it. The phone then says whether the prompt was sent, queued or not
confirmed. An unsent prompt waits in a draft, this thread's after any words
already there or the new thread's. A start whose answer never reached the phone
stays on screen as not confirmed, also after a reconnect, with **Try again**,
until the computer answers for it or a later reply takes its place. The computer
gives a repeat the first start's answer, so nothing starts twice.

## Side tasks in the transcript

A side task the agent offers mid-turn stands in the
transcript, after the reply of the turn that offered it (an offer without a
turn sits after the last reply), and not above the composer: it holds nothing up, so it is not in the stack of cards that ask
([Native harness: side tasks](native-harness.md#side-tasks)). It gives the
title, the reason, the prompt on request and a way to dismiss it, and asks whether to start an agent for this or do it here.
It is the [card every offer in a reply has](../../DESIGN.md#cards-above-the-composer), with the question and its two answers on the bar at its foot.

- **Context.** Two choices, "Fresh" and "Include this conversation", start on
  the one the agent suggested. "Include this conversation" is held while the
  offering reply is still running, with the hint "Available when this reply
  finishes."
- **Actions.** **Start agent** and **Do it here**. A line says what an agent can do in the
  thread: in text threads "An agent researches and reports back here. It cannot change
  anything.", in folder threads "An agent works in this Project's folder and reports back
  here.", in checkout threads "An agent works in its own worktree from the last commit and
  reports back here."
- **Outside content.** When the host refuses the start because the thread has
  read outside content and its person has not yet let it start agents, the
  offer shows the host's question and its button reads **Allow and
  start agent**; the offer stays open until the person answers. A folder or checkout thread in Plan is offered no such yes: the host's sentence says the
  thread cannot be allowed to start agents in Plan. Any other refusal shows
  the host's sentence with the offer and leaves it open.
- **Focus.** Starting an agent moves no focus and opens nothing.

Once answered, the offer leaves a one-line receipt. A started agent's
receipt gives its title, the agent's status in the words the
agent rows use, and **Open**, which opens the agent's pane beside the thread
([A subagent as a thread](#a-subagent-as-a-thread)). When the agent's result
could not be delivered to the thread (delivery `failed` or `invalidated`), the
receipt says so, so nothing is lost silently; Open
still shows the agent and its result. An agent's receipt has no reporting
control: its result comes back to the thread as a child result.

The receipt of a thread a side task started before side tasks ran as agents
says where the work went and, with its Open link, the child
thread's live state, read from the same navigation facts the sidebar's
rows use, so receipt and row never disagree. A child the window cannot read
shows no state rather than a guessed one. The receipt also
carries a **Stop reporting** / **Resume reporting** control
that switches whether the child's ended turns are owed back to this thread;
the switch is journaled on the child's report record and reads back on the
next list.

Started receipts stay in the list past the ten newest other offers (the fifty
newest starts are kept): an agent's receipt is the way back to it, and a
thread started earlier may still report.

## Turn figures and plan usage

In an existing thread, the composer's **+ → Thread info** opens a panel
above the writing surface with the active thread's turn count and cost, speed, cache hit, first token, and input, output
and any thinking tokens, which count towards the output.
Only reported or derived figures appear. The turn count never stands alone. An
estimate or an approximate speed is marked as one, and each value with an explanation gives it on hover.

**Turn details** opens from the row below these figures or from the context
meter's popover, and names a turn's model as the thread's composer does. The row stands alone for a provider that reports no usage,
whose thread has no context ring. It shows the latest turn's model and time, exact token counts,
timing and cost when available. When several turns are available, Previous and Next turn
move through them. Thread totals follow the turn
when the thread covers more than one turn.

**Plan usage.** Remaining plan usage shows at the rail's
account face and in the account menu, on
[Home](start-screen.md#plan-limits), by each account in the
[model picker](#model-picker), in Settings › Usage, and for the thread's
own account in its [Environment](workspace-presentation.md#environment-tool) with its
shortest and its longest limit. It
does not stand beside a composer. All of them draw the one reading the
window holds, so none asks the host for its own, and a provider that reports
no window shows none. Environment also shows the
context window, with what the thread has used inside it, named **This thread** there because
the row already stands under usage. A thread's usage is read one way
wherever it shows, under two names: **In context now**, what the last request
held, shown only when the runtime reported it, and **Used by this thread**, the
sum of input and output over every request the usage ledger recorded for the
thread, across sessions. The composer's context popover, Environment and the
Agents tool give the same figure under that name, in one form (`57.1K tokens
(55.2K in · 1.9K out)`); the provider's own sum of its turns and the
coordination session's own count are not shown beside it, since three
numbers for one thread read as a contradiction. The Agents tool's
**Session stats** keeps only how the session's requests ran (cache, speed,
first token).

The composer's row ([DESIGN.md: Composer row](../../DESIGN.md#composer-row)) says how the thread runs: the model, its
reasoning level and the access level. Where it runs is in its header and its
Environment, and never in the box, on a server too. A paired device is the one
exception, since it has no Environment: there the row of a thread on a server
names the server and folder, and the plus menu has **Git on the server** and
**Create pull request**.
A folder thread whose working folder its Project no longer has says so in the
pill. What is on and easy to
forget (Web research, image generation, a chosen computer, outside content, a
review the thread's info waits for) shows as a mark while it is on. While a turn
runs with nothing written, Stop stands in Send's place.

## Composer behavior

`/` opens one list, the same in every composer. It groups what
acts on the thread in front (Pin, Settle and the like), the artifacts (`/doc`, `/sheet`, `/deck`,
`/design`), **Skills** (Octant's effective skills and the active provider's own
account and trusted Project skills, deduplicated), and the provider's own
commands, labelled as its own (omitting artifact commands and slash-invoked
skills already listed under **Skills**).
A bare `/` shows those alone. Pages, other threads, Projects, Settings and
tools join when the words after `/` match them, and so do the thread's finer
choices (a snooze time, a reply level). A composer with none of the first four
lists what there is. A command whose name starts with what was typed stands
before one that only holds it. `$` at any word boundary opens **Skills** alone
when at least one skill matches, so skills can also be inserted mid-sentence
while prose such as `$50` stays ordinary text.

The person's [saved prompts](todos.md) stand last in that list: at a bare `/` the six
changed most recently, then any whose name or tag matches. Choosing one writes its whole
text where the command stood, as ordinary text, and sends nothing. The list never waits for them.

**+** opens one menu, in the same order in every thread: what can be added to the message
(files, pictures, mentions, whatever the thread can attach), the draft (Save
draft, Save as prompt, Saved drafts, Copy prompt link), and what is about the thread (its info,
and **Context and usage** while there is [no ring](#context-meter)).
Each prompt link says that it opens a new thread and what it carries, and a draft row
that waits for words says so. **Save as prompt** keeps the words, and only them, under
their first line; the message stays as it is, and one line over the box says where they went.

A full path is shown only with a matching Project binding revision; missing metadata never
borrows another root. A checkout thread's diff and pull request are read and acted
on in Environment, and on a paired device a server's are in the plus menu.

The empty composer's own words are in [Composer placeholder](#composer-placeholder).
When the latest reply predicted the person's next message, or suggested a
next message for this thread, the empty follow-up composer
offers it in place of those words and says which key takes it. A
bare Tab or Right Arrow, or a click on the hint, puts it in the draft without
sending. The prompt's description says the same as the hint. Taking a suggestion for this
thread marks it used. Escape hides the offer for this
reply in the current pane and leaves the suggestions above the box alone. The prediction
leads when there are both, because it is written as the person would type it.
It leaves the composer once the person sends anything.
Open pickers take precedence. With text in the draft or an input method composing, the keys keep their
ordinary meaning. Only Alt or Option with Up or Down cycles through choices. Settings ›
General › Composer turns this off everywhere or for one kind of thread
([Settings](settings.md)). When off, the suggestions above the box stay.

When no control has focus, including after a click on blank space in a
thread, typing puts the first character at the saved caret in the current
composer and continues there. In a split, typing stays in the active pane.
The message box of every other thread rests as [one
line](../../DESIGN.md#composer-row). It opens on the release of a press, so
nothing moves under a pointer that is held down, and it stays whole while
something in it has the focus, also when another pane is chosen from the
keyboard. A start screen's box and a thread that is held never rest.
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
applies in every composer of every thread, the start screens and an
agent's own composer, and to no other field. An Enter that commits an input
method's text never sends, and an open typeahead menu takes Enter first, under
every value. Whenever ⌘↩ is what sends, the other send moves to ⌘⇧↩
(Ctrl+Shift+Enter): the text, folder and checkout start composers start and stay on it, and folder and checkout threads send one message the opposite way to While a turn runs
(maintainer decisions, 2026-12-07). The other send is **Send the other way** in
Settings › Keybindings; a chord the person records there is used as recorded
under every value. **Send and go to the next thread that needs you**
(`Mod+Alt+Enter`, in a thread's composer) sends the message
as the send key would and, only once the host accepts it, opens the next waiting
thread, in the order of the Jump to the next waiting thread chord
([workspace](workspace.md#jump-to-the-next-waiting-thread)). The draft stays
until the host accepts: a refused send leaves the person in the thread with the
draft and the refusal shown, and with no other thread waiting the thread stays
open. Hints that name a chord follow the setting: the folder
composer's "Enter saves a Markdown artifact" line, and While a turn runs.

**Markdown as you type** (Settings › Keybindings › Composer, on by default, kept
on this client only) makes the prompt read as it will send, while its value
stays the plain Markdown text, markers included: that text is what is sent,
queued, copied, stashed and drafted (maintainer decisions, 2026-12-07). The text
of a [note or a saved prompt](todos.md#the-notebook-destination) is the same field. A line
break on a bullet (`- `, `* `, `+ `), a numbered item (`1. `, `1) `) or a task
(`- [ ] `) starts the next item with the same indent, the next number and an
empty box; on an item that holds only its marker it ends the list instead. One
undo takes either back. Bold (`**`), italic (`*`), strike-through (`~~`) and
inline code (one backtick pair) are drawn styled with their markers hidden;
a run's markers show while the caret or the selection touches it.
`_` and `__` stay text, links stay plain, a backslash escapes the next
character, and an unclosed marker is text. Headings (`#` to `######` and a space, so a lone `#`
stays text while the thread list it opens is up), quotes
(`>`) and rules (`---`) are drawn as blocks with their markers hidden, and
lists as lists. The drawing adds no characters to the draft. A task's box can be clicked, or `Mod+Shift+C` pressed on its
line, which checks or clears it in the text as one undo step and leaves the
caret where it was. The box is a checkbox to assistive technology, a heading
line a heading of its level, a rule a separator and a quote's mark is read as
"Quote", because the hidden markers themselves are not read; a bullet's or
number's drawn mark is read as it is. A fenced block is drawn as a code block in the editor's
colours, its fence lines hidden unless the caret is on one; a fence longer than 20,000 characters shows uncoloured,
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

A start-screen composer names the computer once the window reaches several. Before that the
[desktop checkout draft](start-screen.md#new-thread) offers **Pair another
computer…** in the plus menu. The thread is made on
the computer it names, in one of that
computer's Projects, with its providers, models and defaults, and never on
this one in its place (maintainer decision, 2026-11-19). Built for a
computer the window paired directly: the pane shows that computer's own checkout
start screen and threads, with the picker still there. Until the window can
route a create for any other computer, one aimed there is refused with a
sentence (see
[Working on another of your computers](hub-and-spokes.md#working-on-another-of-your-computers)).

A message carries at most twenty attachments in every thread
(maintainer decision, 2026-11-30). The bound is on what one message adds, because every inline image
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
In folder and checkout threads the 10 MiB per-file limit is judged on the file that
is sent, so a larger screenshot attaches when its scaled copy fits, up to a
50 MiB source; a text thread keeps its 25 MiB limit on the file as chosen.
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

Sent messages do not repeat an access caption; the underlying history remains
authoritative.

In desktop and web composers, text, folder and checkout threads (new thread and follow-up)
draw staged files in one attachment strip, and a sent message in any of them
draws its files in the same strip. Each file is a button named "Open <name>"
that shows its kind, or a small picture of it, and its name; in a composer a control named "Remove
<name>" follows it, and a sent message has none. A shortened name keeps its extension.
Keyboard focus or hover on either control shows its action and full filename.

Opening a chip reads the file through a route that checks the thread first:
the staged file itself, the text or checkout attachment read, and for a sent folder
file the picture read for a picture and, for any other file, the file read
(`GET /api/work/attachments/file`, maintainer decision, 2026-12-09). The file
read is the picture read's authority exactly: the window or paired device must
be able to read the thread (a paired device's folder thread read is
`project.overview.read`), and the bytes must match the size and digest the
thread recorded. It answers the bytes as data only: `application/octet-stream`
whatever the file is, `nosniff`, `Content-Security-Policy: default-src 'none';
sandbox`, `Content-Disposition: attachment`, and `Cache-Control: private,
no-store`, so a file is never rendered as a page with the app's origin and is
not kept in the HTTP cache. It serves the sent file's original bytes, a
picture's metadata included, unlike the picture read, whose pictures carry
none. The text and checkout attachment reads never answer with a type the
caller names: a checkout thread serves an allow-listed picture or video type, PDF or plain
text as itself and anything else as `application/octet-stream` with
`Content-Disposition: attachment`; a text thread serves the types its models take
natively (plain text, PNG, JPEG, WebP, GIF and PDF) as themselves and anything
else as `application/octet-stream`. Each sends `nosniff` and
`Content-Security-Policy: default-src 'none'; sandbox`. A sent picture is drawn from the host's small picture in text and folder threads, and from the file in checkout threads, read once for each file and not again when
the thread refreshes; the viewer reads the file (in folder threads the host's large
picture) when a chip opens, together with the strip's other pictures so it can
step through them. A picture or video opens in the image viewer below. A text,
code or Markdown file opens in the shared text or Markdown preview, cut at its
first 200 KB and always drawn as text, never as HTML. One recorded as larger
than the file preview's limit (`MAX_PREVIEW_EDITOR_BYTES`, 5 MiB) is not read:
it says "This file is too large to preview." and offers **Download**. A PDF
opens its pages in the same dialog, with **Download** beside them (maintainer
decision, 2026-12-09: real pages must show).
The title, **Page N of M**, zoom controls, **Close** and **Download** stay
in reach while the pages scroll. The page at the centre of the view supplies N,
with the first and last pages taking precedence at the ends. Zoom starts at
fit to width, steps by 25 percentage points between 50% and 200% and resets
to fit when the person presses the percentage. Its bytes come through the same
authorized read as any other file of its mode, and the pages are drawn in this
window by PDF.js (`pdfjs-dist` 6.5.438, Apache-2.0, pinned exactly), each into
a canvas at the width it is shown, times the screen's pixel ratio, and
drawn again when that width changes, while it is in or near the scrolling
region's view and let go when it leaves, keeping its room so the scroll does not jump, named "Page N of M", with the page's words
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
so with the filename and **Download**.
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
can't read the file." where no route reads it. A file the host no longer has
says so on its chip, in the chip's name and when it is opened; one whose read failed says that it couldn't be
read. Neither says anything about the file's kind. No route opens an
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
  reference also follows recalled direct sends in every thread, and
  queued messages in text and folder threads. A recalled queued checkout prompt keeps the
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
- The chip shows the start of the quote and of
  the note. Pressing it shows the whole quote, a **Your note** field with
  **Save note**, and **Remove quote**; an Enter that commits an input method's
  text does not save. Text typed right against a chip moves to its own line,
  so the fence always closes, and a closing fence with words after it on its
  line ends no quote.
- Quoted words are another party's text, so a draft that holds a quote is
  never counted as typed by the person, whatever is typed around it.
- A draft stashed while text threads kept quotes beside the prompt restores them as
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
filling the prompt, through the composer's own attach path: a thread, and the folder and checkout start screens. ⌘⇧V (Ctrl+Shift+V) pastes it
inline anyway. Every composer sends only a prompt with words in it, so when
the paste would be the whole prompt and the composer took the file, it leaves the editable line "See the
attached `pasted-text-<n>.txt`." in its place. The text start screen keeps a
large paste as text, because a text thread's first message needs words: the thread's
title is made from them.

### Start and stay, and one prompt on several models

On the text, folder and checkout start composers, the other send (⌘↩, or ⌘⇧↩ whenever
⌘↩ sends; [Composer behavior](#composer-behavior)) starts the thread and stays:
the thread is created and its first turn started in the background, the window
does not open it, and the composer is the next draft at once, keeping its
Project (and, in folder threads, its working folder; in checkout threads, its workspace and base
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
text, folder and checkout start screens offer this (and several models in checkout threads,
below), because only their create paths start a thread without opening it; the
paired to-do draft does not.

Shift-click (or Shift+Enter or Shift+Space on a focused row) in the checkout
start composer's model picker adds a model beside the chosen one, up to four
in all, and doing it again takes it out (maintainer decision D2, 2026-11-26).
The chosen model stays chosen, and the model list is then a multi-select list
for assistive technology. Before Send the composer says how many threads will
start and on which models, with a way back to one model. Each model gets an ordinary create of its own, in a new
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

In the window’s checkout start composer, **+ → Preview comparison…** opens a local
setup for an active repository Project. Offer it once the draft has Git refs
or remotes. Leave it out of scratch, plain-folder, server, coordinator and
fixed-proposal drafts. Switching computer, Project or folder binding closes it.

Copy the draft’s chosen model and any models added with Shift into the
preview. The person can change all four slots there. Validate against the
[comparison rules](agent-runs.md#compare-alternatives) as the catalog and
Project policy change. Keep a lost choice visible, mark the model at fault
and say which pair to replace. With fewer than two
models ready, fewer than two chosen and no check written, the preview says how
many the Project has and offers **Set up a provider** in place of the form.
That closes the preview and opens Settings. Preserve pasted line breaks so the
person sees a check error before any lines could be joined.

A filled-in preview has one exit, dismissal. Discard the selections and check
without changing the draft or its Send action. The preview makes no provider or host request,
creates no thread or worktree and saves nothing.

### Saved drafts

The desktop and web composer in every thread offers **Saved drafts**
in its + menu, and **Save draft** sets the current message aside. A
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
new folder or checkout task comes back when its draft opens in an empty composer with
the same binding; a draft it is added to keeps its own.

Save draft clears the composer after the save commits. Restore consumes the saved
entry when the whole destination draft is recoverable. If you reopen the
composer in a new window, look in **Saved drafts** for a restored first
message you left in the closed window. The list orders entries by when the
draft was last saved or revised, including entries recovered from a closed
window. Both actions are separate from send and the host's message queue. The
list asks before deleting an individual saved draft. An empty list says there are no saved drafts and what Save
draft does.

Search matches the whole message, file names, mode and source Project name.
Each row shows a matching preview, and the Project, mode, age and file count
where available. Use only display names
already known for that computer, never a Project id. The dialog identifies
the current composer as the destination, with its mode and Project when known.

The row offers **Restore**, **Add to draft** when content would be combined,
or the reason the draft cannot move. The accessible action names and removal
confirmation identify the draft by its preview and known Project. The dialog
opens on its Close button, not in search. From search,
Enter takes a compatible result only when it is the sole match. Down focuses
the first available draft. Up and Down move between available drafts, skipping
Remove, and Up from the first returns to search. Tab reaches Remove. Escape
cancels an open removal confirmation first. Anywhere in Saved drafts, including
on Remove, Escape clears a query and focuses search. Changing or clearing
the query shows the top of the resulting list. With no query or no saved
drafts left, Escape closes the dialog. A new task waits to move an oversized
attachment until it fits the composer.

On New thread, **Save draft** stands beside the message as well as in the menu and on ⌘S: the draft is kept, listed in the sidebar's Saved drafts, and
the composer is the next draft at once. The menu offers **Discard draft**
there. See [Start screen: New thread](start-screen.md#new-thread).

## Image preview

An image or video attached in a composer, and one on a sent message, is a
button named "Open <name>". It opens a viewer on the shared dialog with the image fitted inside it, its
filename and size, and its place among several. Arrow
keys step between the images of that message or composer; Escape or a press
outside closes it and returns focus to the thumbnail. The viewer keeps one size while the person steps. It loads when a thumbnail is available. If it fails to
load, opening the thumbnail shows a message with how to try again.

## Model picker

On the [phone](mobile-maturity.md), the accounts and the models share a
native sheet. Folder and checkout threads use an explicit Apply for a supported
change inside a thread. Access remains a separate control.

On desktop, the picker is one popup in three columns. The two beside the models stand back a step in tone, and a
line parts them only where more contrast is asked for. At the left, Favorites and Recent, then each provider by its logo and name, and **Add provider** at the foot.
In the middle, a search and the models of the open account.
At the right, the chosen model's settings. In a message box the popup is as wide as the box and stands over it
and its cards, and elsewhere it stands beside its button. Where the popup is narrow, the providers fold to their logos first, and
then the settings move under the models. Each account's name tells it apart, so two accounts of one provider
differ by name, and an account's chosen colour is an identity mark and never a state. An account whose plan is
running out says so beside its name, in the colour of what waits: how much is left of the window
that stops work first, or that it is spent. An account with room says nothing there.
The open account's window stands under its models. An account that reports no window (an API key) shows none, because an empty
line would claim a limit nobody reported. The tooltip adds a line per window
as the start screen says it, and
the item is described by those lines too. A provider that is not ready says its state
in words in both, never by a mark alone ("Checking", "Not signed in", "Unavailable",
"Incompatible", "Degraded", "Usage limit reached", "Near usage limit", "Not
available in this thread"; a state and a usage limit that hold together are
both said). While it cannot run a turn now (not ready,
at its usage limit, or not available in this thread) it is never hidden and
never shown as ready. The host's own sentence, when it has one, stands over that account's models, is added to
the tooltip, and describes the item. Octant Harness's item names the first
of its endpoints that is not ready with that endpoint's state. While
[Octant Harness is off](native-harness.md#the-switch) it has no item and the picker lists none of its
models. The button of a thread already on one keeps that endpoint's mark and the model's name, as it
does for any account the picker leaves out, and where no other provider is set up the open picker
says why it lists nothing. Where a provider fronts several catalogs, they
can be chosen above the list. The picker of a thread whose model
can no longer change (a completed folder thread, which passes `locked`) still names the model in readable ink
and does not look pressable; a
picker disabled for any other reason, such as a running turn or no ready
provider, has the ordinary disabled look.

Lists that mix accounts (search, Favorites, Recent, Octant Harness) name the account with each model. A model can be marked as a favorite from its row, by keyboard too. While the picker is open, "⌘1" to "⌘9" choose the
first nine choosable rows, and the rows show those keys while ⌘ is held; nothing is bound while it
is closed. While it is open, **Show the next provider** and **Show the previous
provider** (`Mod+Shift+ArrowDown` and `Mod+Shift+ArrowUp` by default) move the
rail to the next or previous provider, Octant Harness included and Favorites and Recent
left out, wrapping at either end, and clear the search. `Mod+Shift+M` opens the
picker from anywhere in the window, and `Mod+Shift+E` opens it with the
keyboard on the selected reasoning level (on the list when the model declares no levels;
[Reserved keybindings](workspace-presentation.md#reserved-keybindings)). **Raise the effort
level** and **Lower the effort level** change the effort by one level without
opening the picker, through the command a pick sends, and do nothing at either
end or for a model without levels; they ship with no chord. Typing a letter
anywhere in the picker goes to the search field, the up and down arrows walk a column
(Up from the first model returns to the search field), the left and right arrows go to what is chosen in the column
beside it, and Enter
chooses. A long list first shows two dozen models, extending through the chosen
model if necessary, and an action that says how many remain shows more. It focuses the first new model and scrolls only
as far as necessary to expose it. Searching shows every match, and a search with text, or with
no match, offers **Clear search**.

The popup stays inside the window, and its columns scroll on their own. Searching and browsing providers keep the same
frame, and the settings keep their column when the chosen model has none. A long runtime note scrolls and leaves the model
reachable. An outside press dismisses the picker
and returns focus to its trigger. It cannot also activate a control behind it,
even when part of a pending request remains visible. On opening or changing models, a
chosen row outside the list's visible part scrolls into view. The chosen model is marked by its row's fill and a check.

The settings hold a row per setting the model has, and the [Agents row](#agents-row) under them where the thread offers it.
A setting the model lacks has no row and no sentence in its place; a column with no settings at all says so in one line.
Reasoning is named by
the provider ("Reasoning", "Effort", "Thinking") and lists **Default** and then the
levels the model declares from least to most, one under the other, in one keyboard group. **Default** leaves the level to the provider. A chosen value shows at once without snapping back while it saves. When a model offers a
faster tier alongside standard (`priority` or `fast`), the tier is a switch
(**Priority speed** or **Fast mode**); any other
set of tiers is a menu like the rest. In the composer one button opens the picker: the
provider's logo, the model's name, and the level after it when someone chose one. The button is described by the account,
the model and the level in words. A provider's default entry shows there as the
model it resolves to, "Opus 5.5" for "Default (Opus 5.5)"; the list keeps the entry's full name, and so does a picker that cannot set options
(Settings, a role's model).
Choosing a model keeps the menu open, since the
reasoning level beside it is often the next choice. Explicit model and reasoning choices are remembered
locally for new threads; model settings are keyed by provider/model and restored only
while supported. Existing thread selections remain authoritative. The same picker
shows every declared model setting in every thread. Paired model families
offer Lead and Sidekick, drawn from available catalog entries; choosing
one preserves the other choice and carries still-supported explicit effort and
speed settings. Devin's Speed offers Standard and Fast where the CLI
supports Fast Mode. The settings
scroll within the popup in a small window.
Model choices and settings wait for an asynchronous model change to finish before
accepting another edit, so the next configuration choice uses the confirmed pairing.

### Agents row

With **Choose agent models per thread** on in Settings › Orchestration
([Model endpoints: Model roles](model-endpoints.md#model-roles)), the picker of
a thread a person started shows an **Agents** row among its settings. The row is the thread's and not the model's. It says which model
the agents this thread starts run on. Its menu offers:

- **Use Settings**, named with what Settings says now (the
  thread's model, or model roles), which changes when the choice in Settings does;
- **The thread's model**, which stays that way whatever Settings says;
- **Model roles**, which picks the model for each kind of work, offered once a model role is set up, and still listed on a
  thread that already chose it;
- **Choose a model…**, which runs every agent on the one model the person picks.

A choice saves at once on the thread's own record and shows on the row without
snapping back while it saves. **Choose a model…** saves nothing by itself. It
turns the picker's list into the list of the agents' model, which says so and has a way **Back**:
the check marks the agents' model and never the thread's, and the settings
hold only that model's reasoning level, **Default** and then the levels the model declares (none for a model without
levels). Choosing a model there saves it, keeps the level when the same model is
chosen again, and stays in that list, since its level stands beside it. The row
then names the model and its level (the model's id
when the list no longer holds it). Back and Escape return to the settings with focus on the Agents row
and save nothing more. A second Escape closes the picker, and a picker closed
while in that list opens on its settings again. Every step works by keyboard:
Enter on the row opens its menu, the arrows and Enter choose, and focus lands in
the search field when the list opens. Shift-select belongs to the thread's own
model and is absent from that list.

The composer's button keeps naming the thread's own model
and level. The row is never shown on a coordinator or a worker, whose agents follow
model roles, on a thread in a Project on another computer, or while the switch
is off. A start screen's picker offers it as an open thread's does
([Start screen: The agents' model](start-screen.md#the-agents-model)).

## Access menu

`Mod+Shift+A` opens this menu from anywhere in the window, on the composer in
front; on a checkout start composer `Mod+Shift+X` opens Where and `Mod+Shift+G`
opens Where on its Start from list (Where alone while This checkout is chosen;
[Reserved keybindings](workspace-presentation.md#reserved-keybindings)). The person still
picks.

**Access** is the one name for what an agent may do without asking, here, on
first run, in Settings, in a Project, and for an automation's and a workflow's
runs. "Mode" is not a word for it. A sentence about a thread's level says what it has, **Plan access** and never
"Plan mode", which names a provider's own.

The access control in the composer always says the
current level in words, at every width (`Auto`, `Ask first`, `Accept edits`,
`Plan`, `Full access`, and that Strict is on when it is). Full access is marked as the dangerous one, less so when sandboxed. Its name and tooltip say the
level and what it does, and that a wider level applies from the next message
while a running turn keeps a narrower one. Its menu offers:

- **The levels**, each with a line that says what the agent does without asking and when the person is asked, in words and
  not by the mechanism, and with **Auto** recommended where it is supported. On **Auto** the provider's or Octant's own reviewer decides, on **Ask
  first** the person approves commands and edits, on **Accept edits** edits go
  through and some commands are asked about, **Plan** reads and changes
  nothing, and on **Full access** nothing is asked, there is no sandbox and all is still recorded.
  What runs without asking at a level all the same is in [Approvals](approvals.md#guardrail-levels-and-strict).
  A level the thread cannot use stays listed and disabled, with its reason in
  place of its line (Auto where no reviewer can run, one above the Project's
  [highest level](approvals.md#a-projects-highest-level), a level the host's
  platform refuses). Where Auto is the one that cannot run, **Choose a
  reviewer for Auto…** opens the Access panel, the one place
  that changes it. On
  Windows a level below Full access adds the line that the provider's own
  approvals decide. The levels offered, their order and which are enabled are the
  thread's: a coordinator proposal caps them at the level it
  requested.
- **Strict** as a switch (**Legacy sandbox** for a retained
  legacy choice). It says where the thread's value comes from when something set it, as
  the host reports it (this thread, this Project or Settings), and that a change holds from the next message
  while a running turn keeps the value it started with. Until the host has said, it says that these are Octant's own limits on top of the
  provider's. A refusal (a provider that cannot run under Strict, a Windows
  case phase 1 does not admit) is said there instead, and the switch cannot be
  turned on there; turning an inherited Strict off is always allowed. The
  switch writes on or off for the thread.
- **Follow the Project's Strict setting**, which returns the thread to
  the inherited value, shown while the thread sets its own (and while the host
  has not yet said where the value comes from); **Replace the legacy
  sandbox with Strict** with a legacy choice; **Configure
  protections…** where the
  window offers the panel; and, for a thread started under a profile, which profile that was.

A pick is the thread's access from then on; the first Full access pick shows the
one-time warning, and the host journals the choice and decides what it may do.
First run describes each level in the same words.

## Context meter

The context meter is a compact composer control, not a dock tab. The ring is
there when it has something to say: from 60% of the window used, at a
usage-limit alert, or while a compaction runs or did not go through. Before
that the plus menu has **Context and usage** with the used share under its name,
once there is anything to read or do in it, and it opens the same popover. Its keyboard shortcut
opens it at any time, and the ring stays while the popover or what it opened is
open. _Why:_ a ring in every thread said that there was room, which nobody asked
(maintainer decision, 2026-12-30). What the meter announces is announced with or without the ring. The ring fills with the used share, and
the rounded percentage is in its tooltip and accessible name in every thread. It is quiet while there is room (under 80%),
and says a warning, and from 80% used or exhausted the danger, in its own ink and in words. A thread whose window no
one named shows no share: an account quota's is said by the ring's alert mark,
its accessible name and its rows in the popover. The popover gives **In context now**
when reported and **Used by this thread**, the used and
maximum figures and share, a breakdown that is folded each time the popover opens, the
account's plan limits under the account's name (each with its name, when it resets and what is
left), and the way to the fuller surface (the context inspector, or
Usage for a provider the host does not plan), **Compact session…**, which asks before it does anything, and **Turn details**. If all buckets and the quota
are unknown or unavailable and there are no windows, it says that no
account limits were reported. A retry deadline still appears independently.

The account's limits are the window's one plan reading, the one the account menu,
Environment and the start screen draw, in the same words. The ring's alert mark reads it too, from 80% used;
a provider's early warning over a plan with room lights nothing. What the thread's own
last turn reported answers only where the shared reading has nothing for the account,
or the thread runs on another computer. _Why:_ a rested thread's own report grows old
beside the menu's current figure, so one account had two shares and two reset times
(maintainer report, 2026-12-26).

Until a window size or an account reading has arrived at all, the popover is
the used figure and its actions alone, with no empty bar or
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
uncounted), a line says why they are in the remainder. With no parts it shows used and
free. **Used by this thread** stays apart from the parts because it is a sum
over requests, not a part of the window. A part Octant counted is marked `Estimated`,
with its accuracy (the existing exact tokenizer, model-family estimate and
conservative estimate labels);
the remainder after an estimate is marked the same way. Tools the runtime
knows but has not loaded are counted as "when needed" and take no share of the window.

The parts of a
context window are categorical data, so they carry hue in every style (`visualLanguageContract.test.ts` holds their contrast and where the hues may be used). Each category keeps one tone wherever it
appears, a category
that is the same thing in both kinds of window shares it, and categories are listed in one fixed order. Red is left to the near-full warning, and free and reserved space have no hue. Reserved says for whom: **Reserved for the reply** in a
window Octant plans, **Reserved by the agent** in one the agent runs.
Every part is named and carries its
tokens and share, so hue never stands alone. A limit near its cap is marked in its row and its value text,
never by ink alone. Unknown or stale data is labeled as such and never rendered as zero.
Where a provider runtime compacts the session by itself and has said where, a
line says how many tokens are left until then (the room between that point and the latest request's
fill), or that it is at the threshold. The line is
shown only for automatic compaction with a reported point, never derived from the
window.

## Plans and task lists

A thread's journaled plan shows by the composer only when a real plan exists. It shows that it is proposed for review
or how far it is, and opens its title, step states, evidence, and
start/finish/reopen/drop actions when approved. It must not invent progress from
assistant prose or display an empty plan form. An open step shows that it is worked on
only while a turn runs in the thread. Once the turn has ended the step stays open until it is finished. On the phone an approved plan is
one line at the end of the transcript that opens a sheet with its steps. A tap
on a step shows its named actions and changes nothing by itself. A failed read
keeps the last plan. When the plan is no longer approved the sheet closes, and
only a tap opens it again.

A checkout thread without a current journaled plan offers Propose plan in the
composer. It opens the existing plan form in a labeled
dialog, with keyboard focus restored on cancellation. Submission records a
proposed artifact and does not approve it or change execution access. The
entry returns after withdrawal; the dock stays artifact-only.

While a turn works through a provider's task list, a [pill above the composer](../../DESIGN.md#the-composers-pill) says how
far it is and what it does now, and opens the whole list; it
leaves with the turn or the last task.

The provider's recorded task list also stands in the transcript, inside the turn
that recorded it, in every thread, and never among the
turn's tool rows. **Today:** a text thread draws it before the answer, folder and checkout threads at the
turn's end, over the live line. A reopened checkout thread shows no past task lists yet,
because a checkout thread's conversation read carries none. It is open while the
turn that recorded it runs, so the step in hand reads without a click, and
folds once the turn settles; a person's own open or fold wins
over both. Its progress and failed or waiting
counts stay visible while folded. An unfinished list after a settled turn says
Incomplete; it does not claim that the agent is still running. The open list
shows the recorded steps in order. A task still marked running when its turn has stopped takes the
not-started mark and is read as "not finished", never as running. Each row ends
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
(**Send into the running turn** or **Queue for the next turn** in every thread, by this client's **While a turn runs** setting; maintainer decision,
2026-12-13 for text threads)
and offers
**Stop turn**, which stays disabled until the host has
admitted the turn. While nothing is written, Stop stands in Send's place;
once something is written, Send is back
(held, and named for what it will do, when the queue cannot take it yet) and
Stop stands beside it. The idle action
sends normally when there are no pending messages or queue holds.

Accepted messages are one [pill above the composer](../../DESIGN.md#the-composers-pill) in every thread,
never inside the composer's box, which holds only the message
being written. The pill says how many wait. Pressing it opens them over the page, so the box never moves for them. There each message stands in full in the order it will be sent, with
what it waits on, **Send now** when the queue is free (text, folder and checkout threads), and Move up, Move
down (for multiple messages), Edit and Remove, whose accessible names include the message's position. All of them are
always in view, and all of them answer the keyboard: opening puts the keyboard
on the list, Tab goes through the messages, a message moved by the keyboard
keeps it, and Escape goes back to the pill. Edit turns the message into a field
in place, with the keyboard in it, **Save message** and **Cancel edit**; Escape
there leaves the edit and not the list. **Pause queue** is offered when
several messages wait. A message somebody else wrote is there the one line it is
in the transcript.

While a card that asks stands open above the composer (a provider's question or
a tool approval, in checkout threads and in text threads), the queue stays the same pill under it. Opening it never moves or squeezes
the request, and every message and its **Send now** stays reachable from the keyboard.

A held queue says how many messages it holds and, in a few words, why,
with **Resume**; its list starts with the whole reason and its recovery
instructions. The instructions name that button, and where resuming alone would be refused (the
thread's settings changed since the messages were written) they say what to
change back first.
A queue held because the person stopped the turn is not a fault: it says that it is stopped and that nothing is sent until
the person resumes, without the look of a failure. It
reads so from the press on, also while the turn is still ending; the queue
calls the last turn failed only once the turn has said that it failed. The
count reads the same stopped or not; only a hold that needs action says "held".
The interruption stays in the transcript and is also announced with the
hold. **Send now** stays unavailable throughout the hold. While a delivery is being confirmed the
person can **Check queue** instead. If the host cannot read a message, the
person can check the queue or remove the unreadable message. Resume becomes
available once the host can read every remaining item. A hold remains visible
even with no messages. An unheld queue offers **Pause queue** for multiple movable messages.
Controls operate on the
host's current version; conflicting edits refresh the list and preserve the
person's unsent text. A failed enqueue leaves the draft and attachments in the
composer. Reopening a thread reads the accepted queue from the host without
resending it. Queue controls remain keyboard accessible at narrow
widths.

Sending a follow-up or choosing **Send now** on the computer or phone leaves
pending approvals unanswered. The person can still choose **Deny** or give
feedback in the approval card's own field. Composer text never becomes a
reason for denial. Steering goes through the queue. **Send now** acts on the
existing message by ID in one queue command. The client never delivers its
text separately or removes it after sending. If the host refuses the command,
the message stays queued and the person can try again.

In folder and checkout threads a message sent now closes the thread's waiting
[secret cards](#secret-cards) when its sender may answer an approval there.
The host never treats the message as a secret. An explicit decline reason
the runtime takes with a denial also closes those cards. A message kept for
the next turn or sent into a paused or held queue leaves them open.

Settings › Threads › Composer › **While a turn runs** chooses, for this client
only, what a text, folder or checkout message sent during a turn does: **Steer** (the
default) offers it to the running turn where its runtime steers, **Queue**
keeps it for the next turn (maintainer decision D1, 2026-11-26). The other
send (⌘↩, or ⌘⇧↩ whenever ⌘↩ sends) does the other for one message. In a thread's composer, **Send the first queued message now**
(`Mod+Shift+Enter` by default) sends the first message **Send now** could send,
through the same command; with none, the chord is the other send. **Edit the
last queued message** (`Alt+ArrowUp`, with the caret at the start of the prompt)
opens Edit on the last message that can be edited, with the keyboard in it;
otherwise the key moves the caret as before. Both are remappable in Settings ›
Keybindings. The host never learns the setting; each
message it holds says only whether it waits ("Waits for the next turn" in the
queue). A message sent to steer while an earlier one waits goes into the
running turn ahead of it; the waiting ones keep their order for the next turn.
Each waiting text, folder or checkout message has **Send now**, which moves it to the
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

In every thread a message sent while the turn runs is steered into that
turn where its runtime steers (maintainer decision, 2026-11-21; text threads:
maintainer decision, 2026-12-13;
[Architecture](../architecture.md#persistence)): it passes through the queue,
leaves it once the runtime takes it, and shows inside the running turn, after
its reply, as the person's message with its
time and that it was sent while the turn ran. One another thread or agent sent shows there as
[its own line](#messages-from-another-thread-or-agent) instead. The phone's text, folder and checkout transcripts show it the same way, in the
person's message under the same heading and time. The queue shows no separate
steered state, since its read lists only messages still waiting. While the
runtime has not yet taken it, that one message shows "Sending into the
running turn" and cannot be edited, removed or
moved; the rest of the queue stays usable. A transcript read afresh shows it
at once, and so does an open desktop transcript, without losing the reply
streamed so far: a folder transcript reads the running turn again, a text transcript reads the
thread again when the message leaves the queue, and a checkout
transcript takes in the message alone when it leaves the queue. An open checkout
view that loaded the thread settled picks up a turn started elsewhere once the
thread list's activity for the thread moves, a turn that already finished
included, and then shows the turn and its messages the same way. A paired
browser shows it on its next read of the running turn; the phone on its next
read too, and a phone showing the thread settled looks for a turn it does not
show every ten seconds. A message the runtime does not take stays in the queue for
the next turn.

On the paired phone, a thread's composer stays editable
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
will do, and a line under the composer says the same. Where the message can only wait, Send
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
person sends both from the thread they see. An answer picked in an inline artifact carries its artifact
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

A folder or checkout thread whose agent scheduled a wake-up shows it with everything
else the thread waits on ([Background
work](#background-work)): the next fire time and its prompt, and **Cancel** at once when that
pending wake-up is the only thing waiting. Every wake-up is its own
item in **Details**, with its fire time, prompt, and **Cancel**. A wake-up
that came due while Octant was not running runs once when the host is back,
since **Run missed wake-ups on return** is on by default
([Architecture](memory.md#person-memory)). With that switch off it
reads **Missed** with its time and that Octant was not running,
with **Run now** beside **Cancel**; nothing runs it until the person chooses. A refused change (the wake-up
already fired or was cancelled, or the thread is busy for Run now) shows the
host's sentence there. The turn a wake-up starts
opens with the host heading `Wake-up you scheduled earlier in this thread:`
above its prompt. The rules are in
[Architecture: wake-ups](routines.md#wake-ups-a-threads-agent-schedules).

## Usage-limit strip

While a provider's own usage-limit signal holds a thread's latest turn, in
every thread, the composer's pill says so: the provider
account, **Usage limit**, **Rate limit** or **Billing problem**, and when the
limit resets, as a clock time and a distance,
or that the provider gave no reset time. Its actions are
**Resume now**, which sends the stopped turn's prompt again as the person's
next turn through ordinary admission (a text thread retries the parked attempt);
**Resume at reset**, the per-thread opt-in, which becomes **Cancel resume**
and says when it resumes once set; and **Snooze until reset**, offered
until the thread carries a snooze of its own. Resume at reset and Snooze
appear only while the reset is known and still ahead. A billing stop names
the problem and offers nothing, since no clock clears it. A scheduled resume
that did not run says why and offers Resume at reset again. The
strip goes once the turn leaves the limit, or once a move releases the stop.
In folder and checkout threads a change of account or model releases it, and Resume now
would send the stopped prompt on what the thread moved to. In text threads only a
change of account does, and Resume now, a retry of the parked attempt on that
attempt's own account and model, would go back to the limited account; after a
text model switch on the same account the strip and that retry stay. While
a resume is still scheduled for a released stop (a folder or checkout model-only
change leaves it armed) the strip stays with Cancel resume alone. It never
shows plan meters. On the phone, the working pill over the composer says when the limit
resets or, when the provider gave no time or it has
passed, how long the turn has waited since it stopped, and a checkout turn's waiting row adds no line of its own. The transcript keeps one line per
stop in text and folder threads, the provider's sentence and its reset as a clock time,
and no actions. On the phone a stop gets its line once the working pill no
longer names it. A checkout thread keeps that line for its latest provider turn only, once,
not again beside its waiting row: an earlier stop's line goes when a later
turn starts.

When a [workflow run](workflows.md#work-agent-steps) owns the stopped folder turn,
the thread reads that from the host (one read per stopped latest turn) and the
strip changes. Its line adds "This turn belongs to the workflow run <name>", and
its actions are **Open run**, with **Snooze until reset** where it applies, in
place of Resume now and Resume at reset. Open run is also offered on a billing
stop, which otherwise offers nothing, and on a read-only thread. While the read
is out the strip shows only its line and offers no Resume: a Resume now clicked
meanwhile would be an ordinary turn that supersedes the run's own continuation.
A read that is refused or fails changes nothing, and neither does a turn no run
owns. A turn a restart cut off and a run owns adds a neutral message to the pill, that the turn belongs to the workflow run and is continued from it, with
**Open run**; it asks nothing, and the person can still send an ordinary
message. A checkout
thread makes the same read with its turn's operation id: a usage-limited checkout
turn a run owns gets the same strip, and a checkout turn a host restart cut off
(`interrupted`, with `restart` as its cause) gets the same message when a run
owns it, whether this window watched the turn end or the thread was reopened
after the restart.
The rules are in
[Architecture: usage limits](provider-sessions.md#interrupted-and-usage-limited-turns).

## Background work

An idle folder or checkout thread says everything it still runs or waits on in one
pill above the composer's box. It says what the thread is doing: a single entry by its name,
several by their number for each kind, and pressing the pill opens
**Details**, which names each. An entry for an agent never reads as if the
agent itself waits. The pill offers one action when it is unambiguous. Four kinds of
entry show:

- **Live tasks** (folder and checkout threads): background work the thread's last turn
  started (a dev server, a watch) that still runs after it completed, each
  with its command.
- **Pull requests the thread waits on** (checkout threads; maintainer request, 2026-11-25):
  the agent's own watch, and babysitting or
  Auto-fix this thread repairs. They say **Paused** when every one of them is on
  but reading nothing. Merge when ready belongs to the pull request, so it never
  shows here.
- **Scheduled or missed wake-ups** (folder and checkout threads; maintainer decision,
  2026-11-26), with their times, held for the thread.
- **Working subagents** (folder and checkout threads; maintainer decision, 2026-11-26):
  managed runs still queued, starting, or running, provider-started children
  observed as working since the host started (an agent started from a side
  task is a managed run), and threads a side task started before side tasks
  ran as agents whose turn is currently working. The pill and the
  subagents list never repeat each other.

With nothing running or waiting, while a turn holds the thread (the turn shows
its own work), and on a settled or archived thread, there is no pill.
The pill shows an inline **Stop** or **Cancel** only when it means one
unambiguous thing: the sole live task or a group of live tasks that stop
together with their session, the sole pull request, the sole pending wake-up,
or the sole stoppable managed agent. Otherwise each item is acted on by name in
**Details**.

**Details** lists every waiting item with its state and controls, and Escape closes it:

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
  With two or more managed runs to stop, **Stop all agents** asks once, naming how many. It stops every managed run of the
  thread, those waiting to start or for an answer included. The question counts
  them all, and says how many wait without being in the list: a run held for room would otherwise
  start as the others stop. The runs that wait are stopped first. A run that
  ended by itself meanwhile is no failure; one the host still lists as live is,
  and Octant says so. It stays off the pill, where one press would stop
  every agent at once.

When the last entry ends while **Details** is open it says so and stays until
closed. Showing the pill or **Details** vouches for nothing: a watch a restart
left quiet stays paused until a window shows the pull request.

A failed action shows a sentence by the pill, or in **Details** while it is
open. The pill refreshes on the thread's follow-up notices (live tasks,
pull-request switches and window vouches, wake-ups, side tasks, and subagent
state changes each raise one), when the thread's turn ends or the thread is
settled, and on a slow visible-page interval. It does not follow the checkout
navigation notice, which every live step of any checkout turn raises. A turn the
runtime starts by itself on the idle thread opens with the host's line
`The agent started this turn by itself after background work it was running
reported.` in place of a person's message. The rules are in
[Provider runtimes](runtime-claude.md#background-commands-and-runtime-started-turns)
and, for a watch, [Architecture: thread bindings, Watch](../architecture.md#one-thread-and-its-bindings).
The host answers the host person's own paired device too, but a paired browser
does not draw the row yet. The phone shows the pull requests and
wake-ups, with each one's detail and actions, and counts the tasks and subagents with its agents.

## Plan access asks

When a folder or checkout thread's agent asks to plan first, the pending request
is a Permission card in the stack above the composer, named **Plan first**:
the agent's sentence, then "If you switch, the agent stops here. From your next
message it plans and changes nothing.", with **Keep working** and **Switch to Plan**. When it
asks to leave Plan, the card is named **Approve the plan** and asks whether to start on
this plan. It shows the whole plan as a document, drawn as a reply is with every heading at the text's own
size, keyboard-focusable and scrolling inside the card so the answers stay in reach; while part of it is out of
view below, a line under it says **More below**. Someone approves what they read here, so the drawing hides
and changes nothing: a link is its words and its whole address and opens nothing, pictures, HTML, references and
escapes stand as written, and long code wraps. Where anything but white space and Markdown's own marks would be
missing, or stand in another order, such as steps numbered out of turn, the plan is shown exactly as written. Copy
gives the plan's own text. After it stands "If you approve, planning ends and the agent carries out the plan
at" the level it returns to. A Strict thread starts no turn by itself, so
there the card says the agent carries it out "from your next message". Its
answers, with the level named on the approving one, are in
[Provider runtimes](runtime-claude.md#plan-mode-as-level-changes), with the rules. The Inbox and other lists show
the same question, never the runtime's tool name.

The phone shows the agent's sentence without the internal level-change
name. The full plan can be scrolled and copied. A line
before **Keep planning** and **Approve plan** names the next turn's access level.
The phone reads the thread's pending requests from the host and
sends only yes or no with the version it read; the host applies the level
change and journals it as the device. Approving a plan, which widens what
the next turn may do, asks for the phone's own confirmation (Face ID, Touch
ID or passcode) first; switching to Plan and keeping the level do not. A
checkout thread's level-change ask stays with the desktop, like the phone's
other checkout approvals.

The phone shows one request at a time and says which of how many it is, announced as “1 of 3 waiting on you”. Moving to another
request preserves drafts. A tool request shows the action as its heading
and its description separately, so Copy gets the original text. It offers
**Deny**, longer grants with their
scope named, and **Allow once** if offered.

Folder, text and checkout threads and the native harness share a question card. A
distinct set title is kept as context and the prompt is the heading. Each
option has its label, any description
and the word **Recommended** where the agent said so. Selection limits are shown for multiple choices.
**Other…** opens a written answer. Questions without options show the
field immediately. While the on-screen keyboard is open for an answer, the
prompt, field and next action stay together, and the other choices
and the thread composer fold without discarding its draft. **Show choices**
restores the options. The composer send shortcut is inactive while the
answer field has focus, including with a hardware keyboard.

One question shows at a time. A list of
answered and unanswered steps gives direct navigation. **Show all** and
**One at a time** switch layouts, remembered on that phone. The all-at-once
view counts answered questions. **Back** and **Next** move without sending,
with a selection tick and spoken position. On the last step **Add a
comment** opens an optional field when supported. Only **Send answers**
(**Send answer** for one) submits the response. A folder thread also offers **Dismiss**
to leave the question unanswered. The unsent draft stays in memory per
request across steps, layout changes and leaving the thread. In text and checkout threads the card reads the thread's own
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
the card, which stays; an answer holding a path or link, which folder request
text never carries, is refused on the phone before it is sent. An Octant
Harness question that asks for a secret has no field on the phone. Its card
says to answer it on the computer.

## Sessions started outside Octant

An empty folder or checkout thread whose provider keeps sessions of its own for the
folder its turns run in and its account, begun outside Octant, says above the
composer how many there are and offers **Continue
one**. Each choice shows the session's
title (its name, or the provider's summary of it), its
branch and when it was last written; **Continue in this thread** starts the
thread from the chosen one. A refusal shows the host's sentence. Once the thread has a message the offer is gone. A thread started from a
session says so in the same place, with the session's own id, whole on hover, and **Copy**. The rules are in
[Provider runtimes](runtime-claude.md#sessions-started-outside-octant).

## Credential requests

A one-use credential request is a Sign-in card in the stack above the checkout
thread's composer ([Cards above the composer](../../DESIGN.md#cards-above-the-composer)). It shows
the credential label with the reason, the
destination and that it is for one use, a choice
between a pasted token and a 1Password field reference, and a masked input. A
keyboard-accessible reveal control returns to masked on submit. It says that the token is
not saved or added to chat, and offers
**Decline** and the host's action.
Submitting once authorizes only the displayed operation; no second confirmation
repeats it. There is no remember checkbox. Enter in the credential field submits
this bounded integration request, except during text composition. The input
clears on submission, decline or cancellation. Accepted submissions stay disabled
until the host publishes an outcome.
An uncertain response never resends automatically. A request the host settles
leaves the stack, and one line with its outcome (completed and the token
not saved, declined, or expired) stays at the end of the conversation.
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
in the stack above a checkout or folder thread's composer
([Cards above the composer](../../DESIGN.md#cards-above-the-composer)). It shows the title
with its reason; where the agent named a setup page, a way to **Open** it with its host and
whole address; and the source and the labelled inputs, each of which can be shown as typed. An empty field says what goes
in it (2026-12-29): the agent's own hint, else what its label calls for. A purpose-bound handle
request adds a host-owned note naming its target (for `browser-type-secret`,
the exact bound origin such as `Octant types this only into https://staging.example.com.`;
for `computer-type-secret`, `Octant types this only into a password field on this Mac.`,
which a paired phone says of “the computer”;
for `webhook-signing-secret`, the webhook endpoint). The card says what can read the secret and for how
long (for `environment` delivery, that Octant passes it only as a variable to
commands with no file on disk), and has a **Keep for** picker. That line says first
what is kept out of messages, and only of an answer the host will hide if a command
prints it: a **Token**, **Password**, **Key** or **Secret** as the hidden
field's label says, or **Secrets** for several beside a shown one. Several that are
all hidden are a **Sign-in** with a password among them, else **What you enter**. It
promises nothing for a field that shows what is typed, for a one-time code or a PIN,
or for an answer from 1Password or a remembered one, which the card cannot see.
While a typed value is too short to hide, **Token too short to hide** takes the
promise's place. A one-time code
or a PIN has no promise to replace, so there the warning is added. The answers are
**Decline** and **Save securely**. An
account password adds a warning that it unlocks
the whole computer and that Octant cannot fill in a system dialog. The source
picker shows only where there is a choice, and its choices say where the answer
comes from: **Enter here**, **1Password** or **Remembered**, a secret of the same
name. A 1Password source takes a typed `op://`
address or an item picker, which goes from vault to
item to field with a filter and Back, and a choice to read the item again at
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
An answered or closed card leaves the stack, and one line with its title
and **Saved securely**, **Declined** or **Closed** stays at the end of the
conversation until its turn ends. A message sent now on the thread closes a
waiting card, and what was typed into it is not kept. A card never times out. The phone's card has the same parts in the phone's own
controls, asks for the phone's confirmation before Save, takes a value of one line,
and offers no 1Password. Its line names no kind: **Kept out of messages** when every field
is hidden, **Hidden fields are kept out of messages** beside a shown one, neither when
none is hidden or one of the hidden is promised nothing, and **Too short to hide**
while a typed one is. A paired browser, and the desktop app viewing another
computer, show this card in that computer's checkout and folder threads to a session
that acts as its person, with no 1Password source and no item picker: a
1Password value is copied in the device's own 1Password and pasted into the card.
The typed field still tells password managers not to fill or save it. While that
computer does not answer, the card says Octant is reconnecting to it.

## Native checkout approvals

A native checkout approval stands above the composer and shows the
action and its scope, the authority details on request, and
Cancel and Allow, which stay in reach while the description scrolls. It is the desktop main process's own view over the
window, not one of the renderer's cards in the stack above the composer. Duration remains in the host description; the button
does not imply a one-shot grant when the action grants access for the session.
Enter never implicitly grants access.
The isolated host document uses the owning window's resolved palette. It retains its own host-owned
markup and IPC; shared renderer components never grant checkout authority. Long
paths and scope details wrap within the scrollable region rather than being
silently clipped.

## Draft continuity and the composer's pill

A new-task composer keeps its identity while its Project binding changes.
Message text and local input state reset only for an explicit New thread action.
A refused binding keeps the prior authorized Project and draft. A new text thread's
first-run composer stages chosen or captured files as removable chips before the
thread exists; they upload to the thread once it is created and leave with the
first message, as a folder draft's images do, and the server's attachment checks
apply to them unchanged. If first-turn startup fails after the task opens,
withdraw the provisional prompt and offer [first-message recovery](start-screen.md#interrupted-first-messages).
Only a confirmed unsent prompt can return to the composer. An offer about
another Project appears once in the active composer's pill, with a
separate-window action when available; with
no composer in the active pane (a Browser or artifact tab, or no pane) it is an
[app notice](../../DESIGN.md#toasts-and-notices).

Everything a composer has to say is one pill at its box. Its shape, its order and where
each kind of news goes are in [DESIGN.md: The composer's
pill](../../DESIGN.md#the-composers-pill). For the person that means:

- One message at a time, the one that matters most, with the number that wait behind it.
  Pressing it opens every message whole and all it offers, and
  Escape gives the keyboard back to the pill. When the button the keyboard is on
  goes with its message, or a file is removed, the keyboard goes to what is left
  of the pill, else to the prompt. While files are left that is the next file's
  **Remove**, never Send, so the same key pressed again cannot send the message.
- When Send is held, the pill says why, whatever else has gone wrong.
- A send refused before a turn began is said here, with the draft kept. A turn
  that failed is said in the transcript, where it happened. A refused send whose
  turn stands failed there is said there alone, once on screen and once aloud,
  and its draft still comes back (maintainer decision, 2026-12-25). In folder threads the
  pill can say it for a moment, until that turn arrives.
- An answer that lets something past a limit (a sandbox exception, this
  Project's code) is only in the popover, under the whole reason.
- A message the person puts away stays away until something new happens, and
  another send is something new: refused for the same reason, it says so again.
  One that describes the thread as it is (archived, a worktree cleaned up), or
  what Send still waits for, cannot be put away and goes when it stops being true.
- A later message never takes the place of a failure. Each failure waits behind
  the count until the person puts it away; only a passing line gives way to the
  next one.
- While the person dictates, the recording stands in the pill's place and the
  message that waits comes back after it
  ([Dictating into a composer](#dictating-into-a-composer)).
- A state that passes by itself (Reconnected, checking a folder) is a quiet
  line and never the pill.
- A subagent's thread has the same stack and the same pill. When nothing can be
  sent to it, the pill stands alone at its foot, and a passing state is never counted in it.

### Dictating into a composer

The microphone is offered in every composer, on New
thread, Home, a new text thread and a memory Project's page, while the host reports
transcription ready ([provider registry](provider-registry.md)). It works while a turn
runs, so the next message can be spoken while an answer is written (maintainer
decision, 2026-12-23).

- **Start and stop.** The microphone starts it and stops it.
  The Dictate chord does the same from the prompt. The words come back at the
  end of the draft, the keyboard and the caret after them, and the person sends.
- **Send waits** from the first press until the words are in the prompt, by the
  button and by the keyboard, and the pill says why: **Stop dictating first**,
  then **Turning speech into text…**. A send in between would leave the words in
  the next, empty draft. Stop still stops the turn that runs.
- **Escape**, or dismissing it, drops what was said and changes nothing in the draft.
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

When a local checkout composer creates a managed worktree, it shows its progress with the draft,
and with the first prompt when the
thread opens: resolving the base (or fetching it), checking
out files, running the optional Project setup, and starting the agent. The
host supplies Git durations and the recorded recipe supplies its duration.
An absent recipe is skipped. **Setup details** opens the thread's Worktrees
dialog, and **Cancel setup** stops a running recipe through the same control.
A planner approval shows the same progress. Its confirmation reports the
checkout complete when it returns, with no intermediate Git timing.
A successful start folds the stages for the rest of
the window session. When earlier messages are still paged out, they
stay at the end of the loaded transcript. A refusal leaves the stages visible
beside the draft or thread, with the existing composer error, prompt recovery,
and empty-thread setup options.

### Project trust prompt

Adding a Project, or an extra folder, is the person's trust decision for every
agent on its threads, so outside Strict no thread asks to trust its Project
(maintainer decision, 2026-11-18). When a Strict folder or checkout thread opens and its Project holds Project
code for the thread's key provider that the person has not allowed, the
composer's pill says so, neutral, announced as a
status rather than an alert, and names the provider and what Strict holds:
"Strict holds this Project's own Claude Code settings and MCP servers until you
allow this Project's code. Its instruction files, such as AGENTS.md, already
load." **Review** opens it whole, with **Allow Project code**
and **Not now**. Allow sends the Project's trust command, the same one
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

A lost connection to this computer's host gets one persistent row in
the workspace, clear of the thread, search and dock. It names this
computer, reassures the person that drafts are kept and offers **Retry now**
through every affected pane. A downloaded update can still be reached
while its ordinary notice waits for the outage to end. Other
failures and requests stay visible. The thread panes stay interactive.
When the host answers, the row says so for four seconds. A pane that closes or changes to a screen with no thread during the outage
withdraws without that message, since the host has not answered. A thread on
another computer, including one on a paired computer, says its own loss in its composer's pill, with **Retry
now**; text, checkout and folder threads each offer it (a folder thread's restarts its transcript read).

## Turn menu panels

A panel a turn's menu opens inline (a checkpoint's name, the question before
files are restored) takes focus once the menu has closed, the safe answer
first, and hands focus back to that turn's More actions control when it ends.

## Thread recap and notes

**Recap** and **Notes** are in a thread's Thread info in every thread.

The recap is read on request: opening the row asks the host, which reads the
thread's newest transcript window through the owning mode's own reader under
the same open authority as a mention or Side Chat (40 messages), and returns
what was asked first and last, the latest reply, whether the person's last
message still waits for one, how many asks and replies it read, and the time of
the last message it read, so a recap opened before newer turns says how far it
reaches. When older messages fell outside the window it says it read the newest
only, and does not call the earliest it read the first ask. **Refresh** reads it again.
It quotes the thread and adds nothing, is not stored, and changes nothing.

Rationale: the recap is assembled by the host, not written by the thread's
model. A model-written recap would either be a turn in the thread, which puts
a request the person did not make into the transcript and the next turn's
context, or a turn outside it, which has no path today that bills, accounts
and refuses the way a thread turn does. A recap that only quotes the transcript
costs nothing, sends nothing to any provider, and cannot claim more than the
thread said. Files changed and open approvals stay in their own surfaces.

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

An empty follow-up composer in a thread says "Reply…" and nothing else, with no rotating tip. When there is a predicted message or one suggested for this thread, the
empty composer offers it instead ([Composer behavior](#composer-behavior)). Turning off Suggest my next message
removes both offers. A start screen's composer asks "Ask anything…" whatever the binding, because a
first-time person has not started a conversation to reply to; with
[Coordinator](start-screen.md#the-coordinator-option) on it asks for the work the workers are to do. Neither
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
may send either kind. A checkout thread journals it as its own operation event; text and folder threads fold it into the list they already journal whole. A journal written before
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

Each thread surface shows the agent's restated plan and how many of its tasks are done
while any task is open or the turn is still writing: checkout threads from its journaled
operation events, text threads from `FolderlessAttempt.tasks` carried on
`thread.text.attempt-updated@1`, and folder threads from `FolderTurnState.tasks` journaled on
`thread.folder.turn-updated@1` with a live `turn-tasks` stream frame. What is shown is a
projection of journaled state, never a renderer-owned plan; per-step detail
stays in the transcript's activity rows.

<a id="tool-calls-in-chat-and-work"></a>

## Tool calls in text and folder threads

Every binding shows a turn's tool calls in the same way in the
transcript ([Turn activity rows](#turn-activity-rows)). A checkout thread replays them from
its journaled `tool-activity` events. Text and folder threads record exactly the same
step per tool call and nothing more: the provider's tool call id, the tool
name, a state (`started`, `running`, `completed`, `failed`), and an optional
progress or result message of at most 2048 bytes, redacted before it is kept.
The step also carries its place, `replyBytes`: how many UTF-8 bytes of the
reply were written when the call began, kept as the call goes on and absent when
nothing was written. A checkout thread reads the same number off its journal's own order, so
its older turns have it too.
The step carries no tool input and no tool output, except the `published` page
a call put outside this host (its `https` address and title, and the host's
own snapshot of the file it sent; today only a Claude artifact), which a checkout thread's
`tool-activity` and its conversation steps carry too and the transcript shows
with the drawn snapshot. A call's input and output are kept
apart from the step, as [Tool-call records](thread-data.md#tool-call-records) describes. A
turn keeps its steps in arrival order up to the tool-step limit and sets a
truncated flag when it called more; the calls past the limit still run and
have no row. A cut turn keeps its earliest steps (maintainer decisions,
2026-11-13 and 2026-11-14) and says how many it lost: Text and folder threads journal
`toolStepsSkipped`, the count of calls past the limit, counted as each call
starts, and the note reads "64 of 100 steps kept" with **Keep more in
Settings**, which opens Settings › Limits › Tool steps and is offered only in a
window that may change this host's settings (never in a remote browser, on a
paired phone or in a paired computer's checkout surface, which runs under that
computer's own limits). A turn without a count (from a host that sends none, or
recorded before the count existed) keeps the note "Earliest steps kept", and
**Keep more in Settings** follows the same rule: it is offered only in a window
that may change this host's settings.
A checkout thread's conversation page summarizes a turn's first 64 steps so reopening a
thread stays cheap, and marks the turn when it holds more; once the turn has
finished, **Show all steps** reads the turn's kept steps through a paged steps
read (a running turn keeps its live steps instead, since the read is a
snapshot), through the thread that journaled the turn (the source thread for a
turn a fork inherited), up to the
tool-step setting (every call at Full access when it is 0, and never more than
4,096). A checkout reply with more than 256 parts is marked `assistantTruncated`,
and the transcript says the reply was cut short instead of showing it whole.

- **The tool-step limit is a setting** (maintainer decision, 2026-11-13).
  Settings › Limits › Tool steps holds two numbers (and, beside them, the count of turns a runtime may start by itself inside a held turn; [Provider runtimes](provider-runtimes.md)): **Tool steps kept
  per turn** (`toolStepsPerTurn`, 1 to 4,096, default 64) for a turn below
  Full access, and **Tool steps kept per turn at Full access**
  (`fullAccessToolStepsPerTurn`, 0 to 4,096, default 0). At Full access 0 is
  off: every call is kept; a person may set a number there too. A used-up
  [spend ceiling](provider-usage.md#spend-ceilings-and-accounting) refuses the
  next turn and does not stop a running one. The level read is the level the turn
  runs at, so a folder turn a caller's ceiling holds below a Full access
  thread's level keeps the lower level's limit. A text thread has no Full access. The
  host reads the setting when a turn starts. Spend ceilings and every other
  hard line are unchanged. Rationale: a count of rows protects nothing a
  person cannot get back, so it is a default; the bytes it used to cost are
  gone with the next rule. A turn's event budget follows the same setting
  (maintainer decision, 2026-11-14): the budget is 64 discrete runtime events (streamed text does
  not count) for each tool step the turn's limit keeps, so the default 64
  steps give the 4,096 events a turn had, and a limit that is off (Full
  access at 0, the default there) gives none. The budget stops a folder or checkout turn only under Strict (maintainer decision, 2026-11-25): outside
  Strict the turn keeps running past it and nothing is journaled for it. A
  text turn still stops at it. The stalled-turn limit, the streamed-output budget
  and Stop still bound it; a used-up spend ceiling only refuses the next turn. A checkout thread reads the same two numbers by the level its
  turn runs at. No ceiling ends a turn the person did not choose to bound.
  Memory stays bounded without the count: the answered-request ids a runner
  keeps to refuse a repeat, and the tool names a checkout thread carries to a call's
  outcome, forget their oldest settled entries past 4,096
  (`AnsweredRequests` in `apps/server/src/providers/turnBudget.ts`).
- **A step is journaled and streamed as a change.** A text thread journals each tool
  event as `thread.text.attempt-tool-step@1`, carrying the one step that changed
  (none when the list only became truncated) and the attempt's `updatedAt`;
  the projection puts it on the attempt by its tool call id, and every whole
  `thread.text.attempt-updated@1` journaled afterwards carries the list. The frame
  goes to a subscriber that asks with `toolSteps=1`; any other subscriber
  receives the whole attempt read back from the projection, as for an
  appended delta. A folder thread journals the list once, with the settled
  `thread.folder.turn-updated@1`, and its live feed sends a `turn-tool-step` frame for
  the one step that changed; a view that joins late or falls behind reads the
  whole list from the transcript snapshot. The `turn-tools` frame, which
  restated the list, is no longer sent and stays in the contract so a client
  still reads a host that sends it. A live frame carries a published page's
  link but not its snapshot (up to 256 KiB); the snapshot arrives with the
  settled turn. A settled folder turn too heavy for one stream frame (160 KiB,
  which thousands of steps reach) is replaced on the wire by
  `snapshot-required`, so the view reads the transcript instead of refusing
  the same frame at every reconnect. Rationale: each tool event used to
  restate the whole list, in a text thread's journal and in a folder thread's live frame, so the
  bytes grew with the square of the limit.

A text thread carries the steps as `FolderlessAttempt.toolSteps`; a folder thread carries them as
`FolderTurnState.toolSteps`. They live on the
attempt or turn record, so they are thread content and purging the thread
removes them with it. Both fields are optional, so a turn saved before they existed
still decodes, and the group draws nothing for a turn that called no tool. This
changes rendering and recording only; a text thread's and a folder thread's authority, and a folder thread's
shell posture, are unchanged.

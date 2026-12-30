# Decisions

Open **Decisions** for the active conversation. Open
[Inbox](workspace-presentation.md) → **Needs you** for the same decisions
across all threads, alongside other requests for attention.

## Finding a decision

- **Decisions** is a tool of the thread's side panel, never a place in the
  sidebar or on the rail (maintainer decision, 2026-12-23). It stood after
  Inbox while a thread was active, so every place under it moved as threads
  opened and closed, and pressing it opened no page. While an existing Chat,
  Work or Code thread holds due Open or Suggested cards, its pane's header
  carries their number, just before Environment, which opens the tool. The
  number stands beside the mark of what they ask for: a shield when every one is
  a permission ("Decisions, 1 waiting: permission"), otherwise a question mark
  ("Decisions, 2 waiting: input", or "Decisions, 2 waiting" where they ask for
  both). The command palette and the panel's add menu open it at any time. Match the focused pane's computer, mode and thread. The panel
  never opens by itself. Count individual cards here. A saved sidebar
  arrangement that names Decisions still loads, with that entry skipped.
- **Inbox** gathers active requests across accessible Projects and modes.
  Group requests by Project alongside waiting threads. Show earlier
  unanswered decisions too. Match a request with its corresponding attention
  signal once. A workflow question belongs to its run and appears only here.
  The **Decide** filter includes structured decisions, proposals, workflow
  questions and suggestions. Keep snoozed cards under **Later** in All.
- Opening either surface clears nothing. The Inbox badge counts each waiting
  thread once per computer, plus questions without a thread and unseen assigned
  work. Home and New thread use this same count. When it includes items
  outside threads the label is “in Inbox”. The number beside **Needs you** on the
  page counts only what stands under that heading: a suggestion is counted by
  its own heading, and a snoozed card by **Later**. Keep the usual suppression of
  ordinary attention for the watched thread on its own computer, including
  a paired thread whose request details are temporarily unavailable. A matching
  thread ID on another computer still counts. Open decisions and suggestions
  still count in the watched thread. Within Inbox the
  filters count individual items. A paired computer must be connected for
  its requests to count.
- The window derives attention, failure and stop notices from one reading
  of the navigation lists. Keep modes distinct even when thread ids match.
  An unanswered request takes priority over an unread turn. A deferred
  question stays out of the jump and badge until due. The dock and browser
  tab use the thread portion of the Inbox count. When the window loses focus,
  its open thread can count again. A page covering the thread also ends the
  suppression. A change in the count alone never causes another notification.
- Read once for the window, with its enabled modes, Projects and host authority.
  Reuse that read in the panel. The host also lists what waits in a
  Code Project the window has not opened: the question whole, with **Answer…** (which opens the
  thread) and **Snooze**. Read again when the window opens another Project. Until that read answers, the counts
  and the rows drawn from it hold to the last one, so nothing blinks; only the panel clears its cards. A thread in a Project the read does not hold is counted from
  its own attention signal and is a row that opens it. An archived thread's question leaves
  Needs you and every count, and returns when the thread is restored. If a limit is reached, say so and fetch the
  thread directly with the same checks before applying the limit. Counts then
  cover the returned cards. A paired computer's thread cannot borrow local
  records. Show paired computers’ current Code requests from the same
  feed as Home. Opening one goes to the owning computer. A disconnected
  computer keeps only the cached title, with no answer or count.
- When only a paired computer's request read fails, keep its current thread
  list. Name the computer and offer a retry for that computer. A current
  thread that still needs input counts once and can be opened, even on a
  first read without cached requests. It says **Permission** or **Input**, or
  **Needs you** when its computer does not say which. Respect a known question deferral
  unless the current thread reports a new approval. A denied request read
  cannot supply a wait, a cached title or a retry action. Cached requests
  provide neither an answer action nor an extra count. On recovery
  replace the warning and the temporary thread link with the current results.
  Home uses the same live thread links and reports a partial read even
  when local requests are available.
- Refresh each paired computer independently. The sidebar and To-dos can
  each use a Code navigation response once within five seconds in the same
  session. The sidebar still asks for pending requests. Command refreshes need a fresh read.
  Reconnecting replaces the reader and late replies from the previous
  connection cannot change the current list.
- Selecting a thread title opens that conversation in its Project. In Inbox,
  selecting a folded question expands its choices in place. These are separate
  keyboard controls. A disconnected computer's cached title stays plain.
  **View original** opens the source Project, thread and turn. A subagent
  request opens the parent thread's Agents tool on that child. A request
  requiring the original card, including a secret, keeps that requirement.
- A thread opened from Inbox offers **Back to Inbox** in its header. Return
  to the same filter, expanded question and scroll position using the latest
  requests. If the question has gone, show the next available choice. Leaving
  for another thread ends the shortcut. The Decisions panel alone never adds it.

## Cards

**Open** holds structured requests in the panel. Inbox groups those requests
by Project. Give each decision a thread icon and a prominent thread title
above its question, even when another card is open. Keep the same label on
suggestions and paired requests, where the title leads and the question reads as
its detail. A Project heading applies to the whole group,
so the active card need not repeat it. Keep the full title available on hover.
The panel stands beside its own thread, so its cards name neither the thread nor
the Project, and open with how long they have waited. Its first line counts what
waits ("2 waiting for you", "Nothing waits for you"), so its open cards need no
heading of their own, while Suggested and Later keep theirs. On the Inbox page
every item is a row between the same two edges with one straight line under it,
suggestions and snoozed ones included. Beside a thread each is a card. Every
row reads alike: the thread's name leads, what it asks stands under it in the
quiet ink, and the actions are words. The mark before the name has a column of
its own under the Project's, so the name, the ask and the actions start on one
edge. The one action that opens the thread to answer (**Answer…**, **Review
request**) has the same fill as an answer. Only a question or a suggestion offers
**Snooze**: a permission holds the agent's work, so it is answered or denied. With
the **Finished** filter chosen the page has no **Needs you** heading, since
nothing under it needs the person.

A set of questions shows its first question whole, then how many there are and
what each is about, and offers **Answer…**, which opens the thread. Its answers
and **Snooze** stand on one line, the answer first. A request that is decided in its
thread offers **Review request**, in the same solid fill as **Answer…** and **Allow
once**. How long a request has waited stands beside a small clock, whose tooltip
says "Waiting" and the time. A panel with nothing to show says
"Nothing waits for you" as the other tools' empty panels do.

On the active card show the question and numbered choices together. The age,
the question, the choices' numbers, the field and the foot's first action start
on one edge, with 8px between the question, the choices, the field and the foot.
A choice's fill reaches out past that edge on both sides (2026-12-29).
Mark the recommendation without selecting it. **Summary** expands
in place to show the recommendation, the agent's reason when supplied, and
what follows from the proposed choice. Ask agents for a concrete next step
and its effect or tradeoff when known. Selecting another option updates
**If chosen** and preserves the recommendation for comparison. Show other
option details beside their choices. **Next step** explains how to send the
current draft. Never attribute an option's outcome to a custom reply, invent
a consequence or call a model to fill a gap. Toggling the summary preserves
drafts and sends nothing. Every action on the card's foot shows its name at any
width (2026-12-28: a narrow panel left a bubble and an arrow to guess at). In a
narrow panel their icons go first, and then the foot takes a second line. Only
the card's own menu is a bare ellipsis. Keep urgency, earlier turns, second opinions and
full approval actions visible.

For a Work or Code decision show the one to four options the agent supplied.
Lay out four in reading order in two columns where space allows and stack
them in a narrow panel. The field below accepts a standalone answer when
the host can recheck and resolve this card. Selecting an option switches
the field to an optional note. Selecting it again restores the standalone
draft. Keep the drafts separate and send only what is visible.

For a thread question or decision with choices, clicking a choice drafts
it. With focus on a card button, pressing **1** through **9** drafts the
corresponding choice and focuses **Reply**. Press **Enter** there to send.
In the field, digits type normally and **Enter** starts a new line.
**Command+Enter** or **Ctrl+Enter** sends the visible answer. Approvals and
workflow confirmations keep their own controls and keyboard rules.
An older decision identifies the question in the reply so a short answer
cannot be mistaken for an answer to the latest turn.

**Suggested** is for possible questions found in completed assistant replies.
Octant looks locally for direct English or Norwegian questions and quotes a
short passage. It skips fenced examples, quotations and obvious answers.
At most three distinct questions come from one reply. This can miss a
question or include one already answered. The passage reads as plain words,
without the marks the reply was formatted with. A suggestion carries no answer
handle, approval, fabricated recommendation or execution authority. It
never pauses work. Use the source thread to reply.

**Answered**, under the panel's cards, is what this thread has asked and the
person has said: the question in the quiet ink, the answer under it in the
reading ink, and when, newest first, eight at a time. A set of questions is one
row for each. A permission reads "Allowed once", "Allowed for this session" or
"Denied". A secret says that Octant did not keep it. A call Shield decided, and
one that lapsed, is not the person's answer and is left out. The list reads the
records the host keeps with the thread: an Octant harness session's questions
and permissions, and a Chat reply's questions. A Work or Code thread on another
provider keeps no such record beyond its transcript, so its panel has no
Answered part. Inbox never shows it.

**Later** holds deferred questions, decisions and suggestions. Choosing a
time from **Snooze** moves the card there without sending an answer. Snooze stands in the
card's one row of actions. A suggestion is drawn as words, without the marks its Markdown
was written with.
Confirm before losing unsent text. The card says "Snoozed until 7:32 PM", with the
day before the time when it is not today, on the clock the person chose. It returns at the chosen time. The clock advances even
when the thread has no new activity.

Each item has its own identity. A later turn on another topic leaves an
earlier choice open. Confirm **Discard** to remove one card. **Mark answered**
and **Mark superseded** remain under **More actions**. All three close a
choice or suggestion without sending anything or editing the
transcript. A pending approval cannot be dismissed through these commands.
The [pending request rules](approvals.md) define resolution, replay,
visibility and how an explicit replacement works.

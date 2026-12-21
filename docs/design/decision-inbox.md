# Decisions

**Decisions** answers two questions. What needs my input across my agents?
What choices are still open in this thread? Use the same cards and commands
for both. Keep [Inbox](workspace-presentation.md) for general attention,
including assigned work and unread activity.

## Finding a decision

- Place Decisions after Inbox by default in Chat, Work and Code. It can move
  or be hidden like other destinations. Its count is individual Open and
  Suggested cards due now, including several in one thread. The rail uses a dot
  with the count in its accessible name and tooltip. Merely opening the page
  clears nothing. Inbox keeps its own count.
- Offer Decisions as a core side panel tool on an existing thread. Show only
  that thread's cards. The panel follows the thread and never opens by itself.
  A workflow question belongs to its run and appears only on the global page.
- Read once for the window, with its enabled modes, Projects and host authority.
  Reuse that read in the panel. If a limit is reached, say so and fetch the
  thread directly with the same checks before applying the limit. Counts then
  cover the returned cards. A paired computer's thread cannot borrow local
  records. Show paired computers’ current Code requests from the same
  feed as Home. Opening one goes to the owning computer. A disconnected
  computer keeps only the cached title, with no answer or count. A failed read offers retry and cannot imply everything is clear.
- **View original** opens the source Project, thread and turn. A subagent
  request opens the parent thread's Agents tool on that child. A request
  requiring the original card, including a secret, keeps that requirement.

## Cards

**Open** holds structured requests. In both the page and the thread panel,
show the origin, question and numbered choices together. Mark the
recommendation without selecting it. **Details** reveals the reason and
each option’s explanation together, without changing the draft. Keep
urgency, earlier turns, second opinions and full approval actions visible.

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
question or include one already answered. A suggestion carries no answer
handle, approval, fabricated recommendation or execution authority. It
never pauses work. Use the source thread to reply.

**Later** holds deferred questions, decisions and suggestions. Choosing a
time from **Snooze** moves the card there without sending an answer.
Confirm before losing unsent text. It returns at the chosen time. The clock advances even
when the thread has no new activity.

Each item has its own identity. A later turn on another topic leaves an
earlier choice open. Confirm **Discard** to remove one card. **Mark answered**
and **Mark superseded** remain under **More actions**. All three close a
choice or suggestion without sending anything or editing the
transcript. A pending approval cannot be dismissed through these commands.
The [pending request rules](approvals.md) define resolution, replay,
visibility and how an explicit replacement works.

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

**Open** holds structured requests. Present the question and its origin
first. Show the reason, agent recommendation and other choices when provided.
Keep the full action available for review. A choice is a draft until **Reply**.
An older decision identifies the question in the reply so a short answer
cannot be mistaken for an answer to the latest turn. Approval, proposal and
workflow actions keep their own permission checks and commands.

**Suggested** is for possible questions found in completed assistant replies.
Octant looks locally for direct English or Norwegian questions and quotes a
short passage. It skips fenced examples, quotations and obvious answers.
At most three distinct questions come from one reply. This can miss a
question or include one already answered. A suggestion carries no answer
handle, approval, fabricated recommendation or execution authority. It
never pauses work. Use the source thread to reply.

**Later** holds deferred questions, decisions and suggestions. A reminder
returns the item to its section at the chosen time. The clock advances even
when the thread has no new activity.

Each item has its own identity. A later turn on another topic leaves an
earlier choice open. **Mark answered**, **Mark superseded** and **Dismiss**
close a choice or suggestion without sending anything or editing the
transcript. A pending approval cannot be dismissed through these commands.
The [pending request rules](approvals.md) define resolution, replay,
visibility and how an explicit replacement works.

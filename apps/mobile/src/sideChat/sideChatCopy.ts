import type { MobileInboxMode } from "@octant/client-runtime";

const LIMITS = "It can read them but can’t change, steer, or approve anything.";

/** Every word of Side Chat on the phone, in the computer's own terms. */
export const SIDE_CHAT_COPY = {
  open: "Side Chat",
  reopen: "Reopen Side Chat",
  opening: "Opening Side Chat",
  about: (title: string): string => `Side Chat about ${title}`,
  back: "Back to the thread",
  placeholder: "Ask something on the side…",
  notice: {
    code: `Ask about this thread: its conversation, changes, files, and agent results. ${LIMITS}`,
    work: `Ask about this thread: its conversation, folder, files, and agent results. ${LIMITS}`,
    chat: `Ask about this thread: its conversation and agent results. ${LIMITS}`,
  } satisfies Record<MobileInboxMode, string>,
  notOpened: "This computer did not open a Side Chat for this thread. Try again.",
  needsUpdate: (computer: string): string =>
    `Update Octant on ${computer} to open a Side Chat here.`,
  thisComputer: "the computer",
  useInDraft: "Use in source draft",
  added: "Added to the source draft on this phone. Your text is kept. Nothing was sent or queued.",
  addedNotKept:
    "Added to the source draft, which is kept only while Octant stays open. Nothing was sent or queued.",
  notAdded:
    "Could not add this reply to the draft. Reopen the thread and Side Chat, then try again. Nothing was sent.",
  alreadyThere: "This reply is already in the source draft. Edit the existing excerpt there.",
  full: "The source draft already has the maximum number of Side Chat replies. Send or clear that draft first.",
} as const;

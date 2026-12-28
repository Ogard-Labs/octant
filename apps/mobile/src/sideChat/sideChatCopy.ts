import { THREAD_ROUTE } from "@octant/contracts/thread-protocol";
import type { MobileInboxMode } from "@octant/client-runtime";
import { t } from "../language/translate";

const LIMITS = t("It can read them but can’t change, steer, or approve anything.");

/** Every word of Side Chat on the phone, in the computer's own terms. */
export const SIDE_CHAT_COPY = {
  open: t("Side Chat"),
  reopen: t("Reopen Side Chat"),
  opening: t("Opening Side Chat"),
  about: (title: string): string => t`Side Chat about ${title}`,
  back: t("Back to the thread"),
  placeholder: t("Ask something on the side…"),
  notice: {
    [THREAD_ROUTE.checkout]: t`Ask about this thread: its conversation, changes, files, and agent results. ${LIMITS}`,
    [THREAD_ROUTE.folder]: t`Ask about this thread: its conversation, folder, files, and agent results. ${LIMITS}`,
    [THREAD_ROUTE.text]: t`Ask about this thread: its conversation and agent results. ${LIMITS}`,
  } satisfies Record<MobileInboxMode, string>,
  notOpened: t("This computer did not open a Side Chat for this thread. Try again."),
  needsUpdate: (computer: string): string =>
    t`Update Octant on ${computer} to open a Side Chat here.`,
  thisComputer: t("the computer"),
  useInDraft: t("Use in source draft"),
  added: t(
    "Added to the source draft on this phone. Your text is kept. Nothing was sent or queued.",
  ),
  addedNotKept: t(
    "Added to the source draft, which is kept only while Octant stays open. Nothing was sent or queued.",
  ),
  notAdded: t(
    "Could not add this reply to the draft. Reopen the thread and Side Chat, then try again. Nothing was sent.",
  ),
  alreadyThere: t("This reply is already in the source draft. Edit the existing excerpt there."),
  full: t(
    "The source draft already has the maximum number of Side Chat replies. Send or clear that draft first.",
  ),
} as const;

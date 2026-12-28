/**
 * The reason a pane gives when its thread's checkout cannot be read, in words
 * for the person. The host answers a folder it can no longer resolve (moved,
 * renamed, deleted, or no longer granted to this window) with a sentence about
 * its own authority: "Code file authority is unavailable." in Files and "Code
 * checkout authority is unavailable." in Review, two wordings of one cause
 * that named nothing a person could act on. A checkout the host holds but
 * cannot use now ("Code checkout is unavailable.", "The thread's checkout is
 * unavailable.") only restated the title under it. Any other sentence is the
 * host's own account of what failed and is shown as it came.
 */
export function checkoutUnreadableReason(hostMessage: string): string {
  if (/\bauthority is unavailable\b/i.test(hostMessage)) {
    return "The thread's folder can't be opened. It may have been moved, renamed or deleted, or this window no longer has access to it.";
  }
  if (/^(?:Code checkout|The thread's checkout) is unavailable\.?$/i.test(hostMessage.trim())) {
    return CHECKOUT_OUT_OF_REACH;
  }
  return hostMessage;
}

/** The reason when the host holds the checkout but cannot use it now. */
export const CHECKOUT_OUT_OF_REACH = "Octant can't reach the thread's checkout right now.";

/** The one title of the state a tool draws when the checkout cannot be read. */
export const CHECKOUT_UNREADABLE_TITLE = "This checkout can't be read";

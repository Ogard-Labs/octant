// Mobile clients use these exact host replies to recognize a deleted thread
// or a creation still in progress. Keep them intact until the point of display.
export const FOLDERLESS_THREAD_MISSING = "Chat thread was not found.";
export const FOLDERLESS_THREAD_DELETING = "Chat thread is being deleted.";
export const CHECKOUT_THREAD_ID_HELD = "Code thread already exists.";

export function threadFailureWords(message: string): string {
  switch (message) {
    case FOLDERLESS_THREAD_MISSING:
      return "Thread was not found.";
    case FOLDERLESS_THREAD_DELETING:
      return "Thread is being deleted.";
    case CHECKOUT_THREAD_ID_HELD:
      return "Thread already exists.";
    default:
      return message;
  }
}

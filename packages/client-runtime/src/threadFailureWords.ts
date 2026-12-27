// Mobile clients use these exact host replies to recognize a deleted thread
// or a creation still in progress. Keep them intact until the point of display.
export const CHAT_THREAD_MISSING = "Chat thread was not found.";
export const CHAT_THREAD_DELETING = "Chat thread is being deleted.";
export const CODE_THREAD_ID_HELD = "Code thread already exists.";

export function threadFailureWords(message: string): string {
  switch (message) {
    case CHAT_THREAD_MISSING:
      return "Thread was not found.";
    case CHAT_THREAD_DELETING:
      return "Thread is being deleted.";
    case CODE_THREAD_ID_HELD:
      return "Thread already exists.";
    default:
      return message;
  }
}

import { THREAD_RESPONSE_MESSAGES } from "@octant/contracts/thread-responses";

export function threadFailureWords(message: string): string {
  switch (message) {
    case THREAD_RESPONSE_MESSAGES.missing:
      return "Thread was not found.";
    case THREAD_RESPONSE_MESSAGES.deleting:
      return "Thread is being deleted.";
    case THREAD_RESPONSE_MESSAGES.alreadyExists:
      return "Thread already exists.";
    case THREAD_RESPONSE_MESSAGES.terminalElsewhere:
      return "Terminal belongs to another thread.";
    default:
      return message;
  }
}

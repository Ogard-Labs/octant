/**
 * What a bot's face says about it, in the order a person needs to know it.
 *
 * The words are the bots design's status vocabulary (needs you, working,
 * failed, unread); Navigator, the first bot, is the first face to carry them.
 * A face shows one status at a time, so the one asking something of the person
 * wins, then a reply on its way, then a reply that failed, then one not yet
 * seen.
 */
export type BotStatus = "needs-you" | "working" | "failed" | "unread" | "idle";

export interface BotActivity {
  /** Cards the bot is waiting on the person to answer. */
  readonly asks: number;
  /** A reply is queued or arriving. */
  readonly replying: boolean;
  /** The newest reply ended in a failure. */
  readonly failed: boolean;
  /** A reply arrived while its conversation was not on screen. */
  readonly unread: boolean;
}

export function botStatus(activity: BotActivity): BotStatus {
  if (activity.asks > 0) return "needs-you";
  if (activity.replying) return "working";
  if (activity.failed) return "failed";
  if (activity.unread) return "unread";
  return "idle";
}

/**
 * The bot's accessible name: its name, then its status in words, because a
 * face's mark is never the only thing that says it.
 */
export function botAccessibleName(name: string, activity: BotActivity): string {
  switch (botStatus(activity)) {
    case "needs-you":
      return `${name}, ${String(activity.asks)} waiting for you`;
    case "working":
      return `${name}, replying`;
    case "failed":
      return `${name}, reply failed`;
    case "unread":
      return `${name}, new reply`;
    case "idle":
      return name;
  }
}

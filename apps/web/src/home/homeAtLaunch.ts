/** One of the window's thread lists: still loading, read with a count, or unreadable. */
export type LaunchThreadList = "loading" | "unavailable" | number;

export interface HomeAtLaunchInput {
  /** What the window put back in its active pane: New thread (its welcome or a draft), or anything else. */
  readonly restored: "new-thread" | "other";
  /** First-run setup is on screen over the window. */
  readonly setupShown: boolean;
  /** Chat's, Work's and Code's thread lists. */
  readonly lists: ReadonlyArray<LaunchThreadList>;
}

/**
 * What a window opens on when it starts: Home when it has no thread to put
 * back and the host has threads, New thread when the host has none, since
 * Home would then have nothing to show. A restored thread or page, and
 * first-run setup, stay as they are. It waits while a list that could hold
 * the first thread is still loading, rather than opening Home and then
 * taking it away again.
 */
export function homeAtLaunch(input: HomeAtLaunchInput): "home" | "stay" | "wait" {
  if (input.restored !== "new-thread" || input.setupShown) return "stay";
  if (input.lists.some((list) => typeof list === "number" && list > 0)) return "home";
  if (input.lists.includes("loading")) return "wait";
  return "stay";
}

/** A list's count once it is read, from its controller's status. */
export function launchThreadList(status: string, threads: number): LaunchThreadList {
  if (status === "ready") return threads;
  if (status === "loading") return "loading";
  return "unavailable";
}

/**
 * Whether the window has read every list and found no thread in any, which is
 * when Home may say "yet". A list still loading or out of reach may hold some.
 */
export function noThreadsYet(lists: ReadonlyArray<LaunchThreadList>): boolean {
  return lists.every((list) => list === 0);
}

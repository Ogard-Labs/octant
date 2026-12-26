import { homeDateLabel } from "./homeDate";

/** What the window's own thread lists count, read from the rail's own counts. */
export interface HomeThreadCounts {
  /** The rail Inbox's own count: the threads that wait on the person, on any computer. */
  readonly needYou: number;
  /** The Inbox count holds more than threads: a workflow's question or unseen assigned work. */
  readonly includesNonThreads?: boolean;
  /** Every working thread that is not snoozed or settled, wherever the sidebar lists it. */
  readonly working: number;
  /** The threads the sidebar counts as Finished. */
  readonly finished: number;
}

/** What the Inbox count is of, after its figure in New thread's foot line. */
export function attentionLabel(
  counts: Pick<HomeThreadCounts, "needYou" | "includesNonThreads">,
): string {
  if (counts.includesNonThreads === true) return "in Inbox";
  return counts.needYou === 1 ? "thread needs you" : "threads need you";
}

/**
 * How many rows Needs you can hold a place for before its own list answers.
 * None once the count holds assigned work, which that section never lists.
 */
export function promisedRequests(counts: HomeThreadCounts): number {
  return counts.includesNonThreads === true ? 0 : counts.needYou;
}

const FINISHED_SINCE = "finished since you looked";

const WORDS = [
  "No",
  "One",
  "Two",
  "Three",
  "Four",
  "Five",
  "Six",
  "Seven",
  "Eight",
  "Nine",
  "Ten",
] as const;

/**
 * The one sentence under Home's title: "Two threads need you, one is working
 * and three finished since you looked." It says only what the window counts,
 * and a count of none is left out.
 *
 * What needs the person is the Inbox count, said as items in Inbox once it
 * holds more than threads. `requests` is how many requests the window's own
 * list holds, undefined until that list has answered. With an Inbox count of
 * none the sentence counts those, and it says nothing needs the person only
 * once the list has said so too.
 */
function countsSentence(
  counts: HomeThreadCounts,
  requests: number | undefined,
): string | undefined {
  const clauses: string[] = [];
  // What was counted is named once: "Two threads need you, one is working".
  let named: string | undefined;
  const say = (count: number, noun: string, one: string, many: string) => {
    if (count === 0) return;
    const what = named === noun ? "" : ` ${noun}${count === 1 ? "" : "s"}`;
    named = noun;
    const number = WORDS[count] ?? String(count);
    const word = clauses.length === 0 ? number : number.toLowerCase();
    clauses.push(`${word}${what} ${count === 1 ? one : many}`);
  };
  if (counts.needYou > 0 && counts.includesNonThreads === true) {
    say(counts.needYou, "item", "is in Inbox", "are in Inbox");
  } else if (counts.needYou > 0) say(counts.needYou, "thread", "needs you", "need you");
  else say(requests ?? 0, "request", "needs you", "need you");
  say(counts.working, "thread", "is working", "are working");
  say(counts.finished, "thread", FINISHED_SINCE, FINISHED_SINCE);
  const last = clauses.pop();
  if (last === undefined)
    return requests === undefined ? undefined : "Nothing needs you right now.";
  return `${clauses.length === 0 ? "" : `${clauses.join(", ")} and `}${last}.`;
}

/** The line under Home's title: the sentence of counts, or the day until there is one to say. */
export function homeDetail(
  now: number,
  counts: HomeThreadCounts,
  requests: number | undefined,
): string {
  return countsSentence(counts, requests) ?? homeDateLabel(now);
}

/**
 * Home's title: a greeting for the time of day, with the person's first name
 * once they have given one in their profile.
 */
export function homeGreeting(now: number, displayName: string | undefined): string {
  const hour = new Date(now).getHours();
  const greeting =
    hour >= 5 && hour < 12
      ? "Good morning"
      : hour >= 12 && hour < 18
        ? "Good afternoon"
        : "Good evening";
  const name = displayName?.trim().split(/\s+/u)[0] ?? "";
  return name === "" ? greeting : `${greeting}, ${name}`;
}

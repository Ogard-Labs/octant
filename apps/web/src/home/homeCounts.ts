import { homeDateLabel } from "./homeDate";

/** What the window's own thread lists count, read from the rail's own counts. */
export interface HomeThreadCounts {
  /** Threads waiting on the person: the rail Inbox's own count of them. */
  readonly needYou: number;
  /** Every working thread that is not snoozed or settled, wherever the sidebar lists it. */
  readonly working: number;
  /** The threads the sidebar counts as Finished. */
  readonly finished: number;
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
 * `requests` is how many requests the window's own list holds, undefined
 * until that list has answered. The count of threads leaves out what no
 * listed thread is waiting on (a workflow's question, another computer's
 * request), so with no thread to name the sentence counts those, and it says
 * nothing needs the person only once the list has said so too.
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
  if (counts.needYou > 0) say(counts.needYou, "thread", "needs you", "need you");
  else say(requests ?? 0, "request", "needs you", "need you");
  say(counts.working, "thread", "is working", "are working");
  say(counts.finished, "thread", FINISHED_SINCE, FINISHED_SINCE);
  const last = clauses.pop();
  if (last === undefined)
    return requests === undefined ? undefined : "Nothing needs you right now.";
  return `${clauses.length === 0 ? "" : `${clauses.join(", ")} and `}${last}.`;
}

/** The line under Home's title: the day, then the sentence of counts once there is one to say. */
export function homeDetail(
  now: number,
  counts: HomeThreadCounts,
  requests: number | undefined,
): string {
  const sentence = countsSentence(counts, requests);
  return sentence === undefined ? homeDateLabel(now) : `${homeDateLabel(now)}. ${sentence}`;
}

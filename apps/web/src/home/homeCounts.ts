import { homeDateLabel } from "./homeDate";

/** What the window's own thread lists count, read from the rail's own counts. */
export interface HomeThreadCounts {
  /** Threads waiting on the person: the rail Inbox's own count of them. */
  readonly needYou: number;
  /** Every working thread that is not snoozed or settled, wherever the sidebar lists it. */
  readonly working: number;
}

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

/** A count as a sentence starts with it: in words to ten, then in digits. */
function counted(count: number): string {
  return WORDS[count] ?? String(count);
}

/**
 * The one sentence under Home's title: "Two threads need you and one is
 * working." It says only what the window counts, and a count of none is left
 * out.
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
  const { needYou, working } = counts;
  const works = (rest: string) =>
    `${counted(working)} ${working === 1 ? "thread is" : "threads are"} ${rest}`;
  const asks =
    needYou > 0
      ? `${counted(needYou)} ${needYou === 1 ? "thread needs" : "threads need"} you`
      : requests !== undefined && requests > 0
        ? `${counted(requests)} ${requests === 1 ? "request needs" : "requests need"} you`
        : undefined;
  if (asks === undefined) {
    if (working > 0) return works("working.");
    return requests === undefined ? undefined : "Nothing needs you right now.";
  }
  if (working === 0) return `${asks}.`;
  if (needYou === 0) return `${asks} and ${lowerFirst(works("working."))}`;
  return `${asks} and ${lowerFirst(counted(working))} ${working === 1 ? "is" : "are"} working.`;
}

function lowerFirst(text: string): string {
  return text.charAt(0).toLowerCase() + text.slice(1);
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

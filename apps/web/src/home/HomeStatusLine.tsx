/** The two numbers New thread's foot line says, read from the rail's own counts. */
export interface HomeThreadCounts {
  /** The Inbox badge can include workflow questions and unseen assigned work. */
  readonly needYou: number;
  readonly includesNonThreads?: boolean;
  /** Every working thread that is not snoozed or settled, wherever the sidebar lists it. */
  readonly working: number;
}

export function attentionLabel(counts: HomeThreadCounts): string {
  if (counts.includesNonThreads) return "in Inbox";
  return counts.needYou === 1 ? "thread needs you" : "threads need you";
}

export interface HomeStatusLineProps {
  readonly counts: HomeThreadCounts;
  /**
   * The person's open pull requests: absent where the line has no such part,
   * `undefined` inside the object while the read has not answered.
   */
  readonly pullRequests?: { readonly total: number | undefined };
}

/**
 * The summary under Home's header shows how many threads need the person, how
 * many are working and, where GitHub is on, how many pull requests are open.
 * A pending read reserves two digits. The thread counts match New thread.
 * Each dot stands in the gap before its count, where the line's clipped edge
 * hides it on a wrapped line's first count.
 */
export function HomeStatusLine(props: HomeStatusLineProps) {
  const parts: ReadonlyArray<{ readonly count: number | undefined; readonly words: string }> = [
    {
      count: props.counts.needYou,
      words: attentionLabel(props.counts),
    },
    { count: props.counts.working, words: "working" },
    ...(props.pullRequests === undefined
      ? []
      : [
          {
            count: props.pullRequests.total,
            words: props.pullRequests.total === 1 ? "open pull request" : "open pull requests",
          },
        ]),
  ];
  return (
    <p className="home-status">
      {parts.map((part, index) => (
        <span key={part.words}>
          {index === 0 ? null : (
            <span className="home-status__separator" aria-hidden="true">
              {" · "}
            </span>
          )}
          <span className="home-status__count">
            {part.count === undefined ? (
              <span aria-hidden="true" className="skeleton" />
            ) : (
              String(part.count)
            )}
          </span>{" "}
          {part.words}
        </span>
      ))}
    </p>
  );
}

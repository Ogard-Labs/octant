/** A Work or Code thread as the Projects page counts it. */
export interface CountedModeThread {
  readonly id: string;
  readonly lifecycle: string;
  readonly projectId?: string | undefined;
}

/** A row of the Code sidebar, which marks a Project's own conversation. */
export interface CountedNavigationRow {
  readonly threadId: string;
  readonly projectConversation?: boolean | undefined;
}

/** A row of the Chat sidebar, which lists only threads that are not archived. */
export interface CountedChatRow {
  readonly projectId?: string | undefined;
}

/**
 * How many threads each Project holds, keyed by Project id, as the Projects
 * page's Threads column says it: every Work and Code thread that is not
 * archived, and every row the Chat sidebar lists under the Project.
 */
export function countProjectThreads(input: {
  readonly modeThreads: ReadonlyArray<CountedModeThread>;
  readonly codeNavigationRows: ReadonlyArray<CountedNavigationRow>;
  readonly chatRows: ReadonlyArray<CountedChatRow>;
}): ReadonlyMap<string, number> {
  // A Project's conversation is not one of its threads: counted, the list
  // said 3 beside a Project whose own page listed 2.
  const conversations = new Set(
    input.codeNavigationRows
      .filter((row) => row.projectConversation === true)
      .map((row) => String(row.threadId)),
  );
  const counts = new Map<string, number>();
  for (const thread of input.modeThreads) {
    if (thread.lifecycle === "archived" || thread.projectId === undefined) continue;
    if (conversations.has(String(thread.id))) continue;
    const key = String(thread.projectId);
    counts.set(key, (counts.get(key) ?? 0) + 1);
  }
  // A Chat Project's threads are the rows the Chat sidebar lists under it:
  // left out, a Chat Project with six threads read 0.
  for (const row of input.chatRows) {
    if (row.projectId === undefined) continue;
    counts.set(row.projectId, (counts.get(row.projectId) ?? 0) + 1);
  }
  return counts;
}

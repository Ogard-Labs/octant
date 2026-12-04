/**
 * The pages this window's Browser tabs are opening, by thread, until the host
 * has answered and the tab has told the dock which page is its own.
 *
 * The host lists a page in the thread's pages while it is still opening, and
 * the thread's activity read announces it like an agent's session. A cold
 * headless start outlasts that read's 1–5 second interval, so the announcement
 * could reach the dock before the tab knew its page; the dock then opened the
 * thread's shared Browser tab on it, and two tabs showed one page (reported
 * 2026-12-03). The dock waits for these starts before it opens a tab for an
 * announcement.
 */
const starting = new Map<string, Set<Promise<string | undefined>>>();

/**
 * Note a page this window is opening for `threadId`. `opened` settles with the
 * page's context id once the tab has reported it, or undefined when nothing
 * opened.
 */
export function noteBrowserPageStart(threadId: string, opened: Promise<string | undefined>): void {
  const pending = starting.get(threadId) ?? new Set<Promise<string | undefined>>();
  pending.add(opened);
  starting.set(threadId, pending);
  const forget = () => {
    pending.delete(opened);
    if (pending.size === 0 && starting.get(threadId) === pending) starting.delete(threadId);
  };
  void opened.then(forget, forget);
}

/**
 * When the thread has pages opening, settles with the context ids they opened
 * once every one has settled; undefined when none is opening.
 */
export function browserPageStartsSettled(
  threadId: string,
): Promise<ReadonlySet<string>> | undefined {
  const pending = starting.get(threadId);
  if (pending === undefined || pending.size === 0) return undefined;
  return Promise.all([...pending].map((opened) => opened.catch(() => undefined))).then(
    (ids) => new Set(ids.filter((id): id is string => id !== undefined)),
  );
}

/**
 * Settle a thread's announcement of Browser sessions for the dock: nothing
 * when `held` says every announced session is already a tab's, and nothing
 * when every one is a page a tab of this window was opening; otherwise `open`,
 * if the dock still `wants` the offer. Both read the dock as it is when asked:
 * while the offer waited, the person may have minimised the Browser or moved
 * to another thread or mode.
 */
export function settleBrowserOffer(input: {
  readonly threadId: string;
  readonly sessionIds: ReadonlyArray<string> | undefined;
  readonly held: () => boolean;
  readonly wants: () => boolean;
  readonly open: () => void;
}): void {
  if (input.held()) return;
  const settled = browserPageStartsSettled(input.threadId);
  if (settled === undefined) {
    if (input.wants()) input.open();
    return;
  }
  void settled.then((opened) => {
    const ids = input.sessionIds ?? [];
    if (ids.length > 0 && ids.every((id) => opened.has(id))) return;
    settleBrowserOffer(input);
  });
}

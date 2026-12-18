/**
 * Opening Design Studio returns to the design the person last opened there
 * while its thread is still open (docs/design/canvas.md, Design Studio). Making a new thread on every visit filled the sidebar with empty
 * "Design Studio" threads. This client's own memory, never the host's: the
 * host still decides whether a new thread is made when one is asked for.
 */
/** The part of a sidebar row that says whether a thread is still open. */
export interface DesignStudioThreadRow {
  readonly threadId: string;
  readonly completedAt?: string;
  readonly snooze?: unknown;
  readonly markedDone?: boolean;
}

const STORAGE_KEY = "octant.design-studio.last.v1";

export interface DesignStudioVisit {
  readonly threadId: string;
  readonly canvasId: string;
  readonly title: string;
}

function isVisit(value: unknown): value is DesignStudioVisit {
  if (typeof value !== "object" || value === null) return false;
  const record = value as Record<string, unknown>;
  return (
    typeof record.threadId === "string" &&
    typeof record.canvasId === "string" &&
    typeof record.title === "string"
  );
}

// A browser that blocks site data throws on reading `localStorage` itself, so
// the store is looked up inside each `try`.
export function readDesignStudioVisit(
  storage?: Pick<Storage, "getItem">,
): DesignStudioVisit | undefined {
  try {
    const raw = (storage ?? globalThis.localStorage).getItem(STORAGE_KEY);
    if (raw === null) return undefined;
    const parsed: unknown = JSON.parse(raw);
    return isVisit(parsed) ? parsed : undefined;
  } catch {
    return undefined;
  }
}

export function rememberDesignStudioVisit(
  visit: DesignStudioVisit,
  storage?: Pick<Storage, "setItem">,
): void {
  try {
    (storage ?? globalThis.localStorage).setItem(STORAGE_KEY, JSON.stringify(visit));
  } catch {
    // Not remembered: the next visit asks the host for a new thread, as before.
  }
}

/**
 * The visit to return to: its thread is still listed and neither settled nor
 * snoozed. A settled, snoozed, archived or deleted thread is left alone.
 */
export function designStudioVisitToReturnTo<Row extends DesignStudioThreadRow>(
  visit: DesignStudioVisit | undefined,
  threads: ReadonlyArray<Row>,
): { readonly visit: DesignStudioVisit; readonly thread: Row } | undefined {
  if (visit === undefined) return undefined;
  const thread = threads.find((candidate) => candidate.threadId === visit.threadId);
  if (thread === undefined) return undefined;
  if (thread.completedAt !== undefined || thread.snooze !== undefined || thread.markedDone === true)
    return undefined;
  return { visit, thread };
}

/**
 * Without a remembered visit (another window, a cleared profile, a new
 * origin), the newest open thread the studio named is the one to return to.
 * Each such visit made another empty "Design Studio" thread beside the last.
 */
export function openDesignStudioThreadByName<
  Row extends DesignStudioThreadRow & { readonly title: string },
>(threads: ReadonlyArray<Row>): Row | undefined {
  return threads.find(
    (thread) =>
      thread.title === "Design Studio" &&
      thread.completedAt === undefined &&
      thread.snooze === undefined &&
      thread.markedDone !== true,
  );
}

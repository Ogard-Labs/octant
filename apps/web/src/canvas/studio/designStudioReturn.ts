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

/** What opening Design Studio needs from the window, so its order is testable. */
export interface DesignStudioOpening<Row> {
  readonly visit: DesignStudioVisit | undefined;
  readonly threads: ReadonlyArray<Row>;
  /** Opens a listed thread with its folder. Returns false if it could not be opened. */
  readonly openThread: (thread: Row) => Promise<boolean>;
  /** The design ready in a thread that is already open. */
  readonly readDesign: (thread: Row) => Promise<DesignStudioVisit | undefined>;
  /** Shows a design beside its thread and remembers it. */
  readonly showDesign: (visit: DesignStudioVisit) => void;
  /** Makes a blank design beside a thread that is open and has none. */
  readonly createDesign: (thread: Row) => Promise<void>;
  /** Makes a new thread with a blank design beside it. */
  readonly createThread: () => Promise<void>;
}

/**
 * Returns to the remembered design, else to the newest open thread the studio
 * named, and makes a new thread only when none of them opens. The named
 * thread is opened before its design is read: read from Code mode, before the
 * switch to Work, the read found no design and a second "Design Studio" thread
 * was made. A named thread without a design gets one beside it, never a new
 * thread.
 */
export async function openDesignStudio<
  Row extends DesignStudioThreadRow & { readonly title: string },
>(opening: DesignStudioOpening<Row>): Promise<void> {
  const returning = designStudioVisitToReturnTo(opening.visit, opening.threads);
  if (returning !== undefined && (await opening.openThread(returning.thread))) {
    opening.showDesign(returning.visit);
    return;
  }
  // A thread that will not open is as good as gone: the studio starts a new
  // one, as it does with none, and never leaves the press unanswered. The
  // remembered thread is most often the named one too, and one that has just
  // refused is not asked a second time.
  const named = openDesignStudioThreadByName(
    opening.threads.filter((thread) => thread.threadId !== returning?.thread.threadId),
  );
  if (named === undefined || !(await opening.openThread(named))) {
    await opening.createThread();
    return;
  }
  const design = await opening.readDesign(named).catch(() => undefined);
  if (design !== undefined) {
    opening.showDesign(design);
    return;
  }
  await opening.createDesign(named);
}

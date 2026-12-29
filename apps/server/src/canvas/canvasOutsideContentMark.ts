import {
  CanvasId,
  CanvasVersionId,
  decodeCanvasActor,
  type CanvasActor,
  type CanvasVersion,
} from "@octant/contracts";
import { Schema } from "effect";
import {
  recordReaderMark,
  type ReaderMarking,
  type ThreadOutsideContentMarks,
} from "../context/inheritedExternalContentMark";
import type { EventRegistry } from "../persistence/eventRegistry";
import type { Journal } from "../persistence/journal";

/** One aggregate per Canvas; a Canvas purge erases it with the Canvas. */
export const CANVAS_OUTSIDE_CONTENT_AGGREGATE_TYPE = "canvas-outside-content";
export const CANVAS_OUTSIDE_CONTENT_CARRIED = "canvas.outside-content-carried@1";

/** The source label a Canvas's reader is marked under; it names the channel. */
export const CANVAS_READER_SOURCE_LABEL = "canvas";

/**
 * A version of the Canvas was written while the thread it belongs to, or the
 * managed child writing it, was marked with outside content. One event per
 * writer: the first marked version it wrote is named, and the Canvas carries
 * the mark from then on, because a later version is written by an agent that
 * read the earlier ones.
 */
export const CanvasOutsideContentCarried = Schema.Struct({
  canvasId: CanvasId,
  versionId: CanvasVersionId,
  writerId: Schema.Trimmed.check(Schema.isNonEmpty()).pipe(Schema.check(Schema.isMaxLength(128))),
});
export type CanvasOutsideContentCarried = typeof CanvasOutsideContentCarried.Type;

export const decodeCanvasOutsideContentCarried = Schema.decodeUnknownSync(
  CanvasOutsideContentCarried,
  { onExcessProperty: "error" },
);

export function registerCanvasOutsideContentEvents(registry: EventRegistry): EventRegistry {
  return registry.register(CANVAS_OUTSIDE_CONTENT_CARRIED, 1, CanvasOutsideContentCarried);
}

/** The journal's largest replay page. */
const WRITERS_PAGE = 1_000;

/**
 * The threads and managed children whose marked writes a Canvas carries, read
 * from the journal itself so no projection can fall behind it. Every page is
 * read: the count is the aggregate's head, which the next record must name.
 */
export function canvasOutsideContentWriters(
  journal: Pick<Journal, "replayAggregate">,
  canvasId: string,
): ReadonlyArray<string> {
  const writers: string[] = [];
  let afterVersion = 0;
  while (true) {
    const page = journal.replayAggregate({
      aggregateType: CANVAS_OUTSIDE_CONTENT_AGGREGATE_TYPE,
      aggregateId: canvasId,
      afterVersion,
      limit: WRITERS_PAGE,
    });
    for (const event of page) {
      writers.push(decodeCanvasOutsideContentCarried(event.payload).writerId);
      afterVersion = event.aggregateVersion;
    }
    if (page.length < WRITERS_PAGE) return writers;
  }
}

/**
 * The author recorded for a version adopted from another computer: an agent
 * whose id is the version's own id. It is never a thread, so no reader is
 * ever "the writer" of a synced version, and a person's Clear on the thread
 * it landed in cannot exempt that thread from reading it.
 */
export function replicaVersionAuthor(versionId: CanvasVersionId): CanvasActor {
  return decodeCanvasActor({ kind: "agent", actorId: String(versionId) });
}

/**
 * The writer recorded for a page a person imported into a new Canvas. The
 * page came from outside Octant, so the Canvas carries outside content from
 * its first version. The id is never a thread's, so every reader is marked,
 * the thread it was imported into included, and a person's Clear on that
 * thread does not exempt it from reading the page.
 */
export function importedPageWriter(versionId: CanvasVersionId): string {
  return `imported-page:${String(versionId)}`;
}

/**
 * The writer recorded for a Canvas carried in with a thread that moved from
 * another of the person's computers, when the Canvas carried outside content
 * there. Its writers' marks stayed on that computer, so one writer that is
 * never a thread stands for them: every reader is marked, the moved thread
 * included, and a Clear on the moved thread does not exempt it.
 */
export function movedCanvasWriter(versionId: CanvasVersionId): string {
  return `moved-canvas:${String(versionId)}`;
}

/**
 * The writer recorded for a Canvas made from one of the person's templates,
 * when the Canvas the template was saved from carried outside content. Like a
 * moved Canvas, its writers' marks stay with that Canvas, so one writer that
 * is never a thread stands for them and every reader is marked.
 */
export function markedTemplateWriter(versionId: CanvasVersionId): string {
  return `marked-template:${String(versionId)}`;
}

const SHARED_WRITER = "shared-artifact:";

/**
 * The writer recorded for an artifact that its person shares through Octant
 * Connect, once somebody else has written in it there. It is one for the whole
 * share, whoever of them wrote, and never a thread. So every reader is marked,
 * the artifact's own thread included, also after a person cleared that thread.
 */
export const sharedArtifactWriter = (share: string): string => `${SHARED_WRITER}${share}`;

export const isSharedArtifactWriter = (writerId: string): boolean =>
  writerId.startsWith(SHARED_WRITER);

/** Whether the writer id names a synced version's own author rather than a thread. */
export function isReplicaWriter(version: CanvasVersion, writerId: string): boolean {
  return writerId === String(version.versionId);
}

/**
 * Who writes a version: the thread it belongs to, and a managed child when one
 * is its author. A thread's own agent revises under a fresh agent id that is
 * never marked, so it adds nothing; a person writes as the local user.
 */
export function canvasVersionWriters(version: CanvasVersion): ReadonlyArray<string> {
  const threadId = String(version.definition.provenance.threadId);
  const author = version.createdBy;
  return author.kind === "agent" && String(author.actorId) !== threadId
    ? [threadId, String(author.actorId)]
    : [threadId];
}

/**
 * Marks a thread or managed child whose model is about to read a Canvas, when
 * the Canvas carries outside content.
 *
 * It carries it when a version was written while its writer was marked (see
 * `CanvasEventStore`), and also when the thread it belongs to is marked now: a
 * Canvas written before the host recorded marks at write time carries none,
 * and its thread's mark is the evidence left. A writer's own read passes on
 * nothing, since the writer already read what it wrote, so a thread reading
 * its own Canvas after a person cleared it is not marked again by it.
 *
 * A mark recorded at write time is the Canvas's own: a person's Clear on the
 * writer covers the writer, which read what marked it, and not every thread
 * that will read the Canvas. Call this after the Canvas is read and before
 * anything from it is handed on; `refused` means the caller withholds it.
 */
export function markCanvasReader(input: {
  readonly journal: Pick<Journal, "replayAggregate">;
  readonly marks: ThreadOutsideContentMarks;
  readonly readerId: string;
  readonly canvasId: string;
  readonly canvasThreadId: string;
  readonly correlationId: () => string;
}): ReaderMarking {
  let carries: boolean;
  try {
    carries =
      canvasOutsideContentWriters(input.journal, input.canvasId).some(
        (writerId) => writerId !== input.readerId,
      ) ||
      (input.canvasThreadId !== input.readerId && input.marks.isMarked(input.canvasThreadId));
  } catch {
    return { status: "refused" };
  }
  if (!carries) return { status: "nothing-to-mark" };
  return recordReaderMark({
    marks: input.marks,
    readerThreadId: input.readerId,
    sourceLabel: CANVAS_READER_SOURCE_LABEL,
    contentReference: `${CANVAS_READER_SOURCE_LABEL}-${input.canvasId}`,
    correlationId: input.correlationId,
  });
}

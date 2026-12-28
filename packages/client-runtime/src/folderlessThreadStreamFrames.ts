import type {
  FolderlessThreadEventFrame,
  FolderlessThreadView,
} from "@octant/contracts/folderless-threads";

interface PrefixIdIndex {
  readonly indexById: Map<string, number>;
  length: number;
}

const contentIndexCache = new WeakMap<FolderlessThreadView["contents"], PrefixIdIndex>();
const responseRefIndexCache = new WeakMap<
  FolderlessThreadView["turns"][number]["attempts"][number]["responseRefs"],
  PrefixIdIndex
>();

function getOrBuildIndex<T>(
  cache: WeakMap<ReadonlyArray<T>, PrefixIdIndex>,
  list: ReadonlyArray<T>,
  idOf: (item: T) => string,
): PrefixIdIndex {
  const existing = cache.get(list);
  if (existing !== undefined) return existing;
  const indexById = new Map<string, number>();
  for (let index = 0; index < list.length; index += 1) {
    const item = list[index];
    if (item === undefined) continue;
    const id = idOf(item);
    if (!indexById.has(id)) indexById.set(id, index);
  }
  const built: PrefixIdIndex = { indexById, length: list.length };
  cache.set(list, built);
  return built;
}

function hasId<T>(
  cache: WeakMap<ReadonlyArray<T>, PrefixIdIndex>,
  list: ReadonlyArray<T>,
  id: string,
  idOf: (item: T) => string,
): boolean {
  const entry = getOrBuildIndex(cache, list, idOf);
  const at = entry.indexById.get(id);
  return at !== undefined && at < list.length;
}

/**
 * Append `added` to `previous` and transfer the prefix index in O(added.length)
 * along linear streaming chains while keeping earlier immutable snapshots exact.
 */
function appendIndexed<T>(
  cache: WeakMap<ReadonlyArray<T>, PrefixIdIndex>,
  previous: ReadonlyArray<T>,
  added: ReadonlyArray<T>,
  idOf: (item: T) => string,
): ReadonlyArray<T> {
  if (added.length === 0) return previous;
  const previousIndex = getOrBuildIndex(cache, previous, idOf);
  const next = [...previous, ...added];
  if (previousIndex.length === previous.length) {
    for (let offset = 0; offset < added.length; offset += 1) {
      const item = added[offset];
      if (item === undefined) continue;
      const id = idOf(item);
      if (!previousIndex.indexById.has(id)) {
        previousIndex.indexById.set(id, previous.length + offset);
      }
    }
    previousIndex.length = next.length;
    cache.set(next, previousIndex);
  }
  return next;
}

const contentIdOf = (content: FolderlessThreadView["contents"][number]): string =>
  String(content.contentId);
const responseRefIdOf = (
  reference: FolderlessThreadView["turns"][number]["attempts"][number]["responseRefs"][number],
): string => String(reference.contentId);

/**
 * Grow the thread view in place from a streamed `attempt-updated`,
 * `attempt-response-appended` or `attempt-tool-step` frame.
 *
 * Returns `undefined` when the frame cannot be applied without the host, and
 * the caller re-reads the thread instead: the attempt has settled, so its
 * turn may carry facts the frame does not; its turn or attempt is not in the
 * view; or a response body is missing, which happens when a frame was dropped
 * or the host did not put the body on the frame. Re-reading was the cost of
 * every frame before frames carried the body their delta appended.
 */
export function applyFolderlessAttemptFrame(
  view: FolderlessThreadView | undefined,
  frame: FolderlessThreadEventFrame,
): FolderlessThreadView | undefined {
  if (view === undefined) return undefined;
  if (String(view.thread.id) !== String(frame.threadId)) return undefined;
  const event = frame.event;

  if (event.kind === "attempt-response-appended") {
    const turnIndex = view.turns.findIndex((turn) => String(turn.id) === String(event.turnId));
    const turn = view.turns[turnIndex];
    if (turn === undefined) return undefined;
    const attemptIndex = turn.attempts.findIndex(
      (candidate) => String(candidate.id) === String(event.attemptId),
    );
    const attempt = turn.attempts[attemptIndex];
    if (attempt === undefined) return undefined;
    if (
      !(frame.contents ?? []).some(
        (content) => String(content.contentId) === String(event.responseRef.contentId),
      )
    ) {
      return undefined;
    }
    // A frame the view already covers is a no-op, judged by sequence and by
    // reference: an attachment upload or discard mid-stream re-reads the thread
    // without moving the stream cursor, so a buffered frame for a reference the
    // refreshed snapshot already holds mid-list arrives afterwards. Checking only
    // the last reference appended it again ([a, b, c] + b -> [a, b, c, b]) and
    // moved lastSequence backwards.
    if (
      frame.sequence <= view.lastSequence ||
      hasId(
        responseRefIndexCache,
        attempt.responseRefs,
        String(event.responseRef.contentId),
        responseRefIdOf,
      )
    ) {
      return view;
    }
    const attempts = turn.attempts.slice();
    attempts[attemptIndex] = {
      ...attempt,
      responseRefs: appendIndexed(
        responseRefIndexCache,
        attempt.responseRefs,
        [event.responseRef],
        responseRefIdOf,
      ),
      updatedAt: event.updatedAt,
    };
    const turns = view.turns.slice();
    turns[turnIndex] = { ...turn, attempts };
    const added = (frame.contents ?? []).filter(
      (content) => !hasId(contentIndexCache, view.contents, String(content.contentId), contentIdOf),
    );
    return {
      ...view,
      turns,
      contents: appendIndexed(contentIndexCache, view.contents, added, contentIdOf),
      lastSequence: frame.sequence,
    };
  }

  if (event.kind === "attempt-tool-step") {
    const turnIndex = view.turns.findIndex((turn) => String(turn.id) === String(event.turnId));
    const turn = view.turns[turnIndex];
    if (turn === undefined) return undefined;
    const attemptIndex = turn.attempts.findIndex(
      (candidate) => String(candidate.id) === String(event.attemptId),
    );
    const attempt = turn.attempts[attemptIndex];
    if (attempt === undefined) return undefined;
    // A snapshot read after this frame was journaled already holds its step.
    if (frame.sequence <= view.lastSequence) return view;
    const toolSteps = (attempt.toolSteps ?? []).slice();
    const changed = event.toolStep;
    if (changed !== undefined) {
      const stepIndex = toolSteps.findIndex((step) => step.toolCallId === changed.toolCallId);
      if (stepIndex === -1) toolSteps.push(changed);
      else toolSteps[stepIndex] = changed;
    }
    const attempts = turn.attempts.slice();
    attempts[attemptIndex] = {
      ...attempt,
      ...(toolSteps.length === 0 ? {} : { toolSteps }),
      ...(event.toolStepsTruncated === true ? { toolStepsTruncated: true } : {}),
      ...(event.toolStepsSkipped === undefined ? {} : { toolStepsSkipped: event.toolStepsSkipped }),
      ...(event.reasoningMs === undefined ? {} : { reasoningMs: event.reasoningMs }),
      updatedAt: event.updatedAt,
    };
    const turns = view.turns.slice();
    turns[turnIndex] = { ...turn, attempts };
    return { ...view, turns, lastSequence: frame.sequence };
  }

  if (
    event.kind === "turn-loop-noticed" ||
    event.kind === "turn-loop-stopped" ||
    event.kind === "turn-stall-noticed"
  ) {
    const turnIndex = view.turns.findIndex((turn) => String(turn.id) === String(event.turnId));
    const turn = view.turns[turnIndex];
    if (turn === undefined) return undefined;
    const attemptIndex = turn.attempts.findIndex(
      (candidate) => String(candidate.id) === String(event.attemptId),
    );
    const attempt = turn.attempts[attemptIndex];
    if (attempt === undefined) return undefined;
    if (frame.sequence <= view.lastSequence) return view;
    const attempts = turn.attempts.slice();
    attempts[attemptIndex] =
      event.kind === "turn-stall-noticed"
        ? {
            ...attempt,
            stallNotice: {
              kind: "turn-stall-noticed",
              idleMs: event.idleMs,
              occurredAt: event.occurredAt,
            },
            updatedAt: event.occurredAt,
          }
        : {
            ...attempt,
            loopNotice: {
              kind: event.kind,
              toolName: event.toolName,
              count: event.count,
              occurredAt: event.occurredAt,
            },
            updatedAt: event.occurredAt,
          };
    const turns = view.turns.slice();
    turns[turnIndex] = { ...turn, attempts };
    return { ...view, turns, lastSequence: frame.sequence };
  }

  if (event.kind !== "attempt-updated") return undefined;
  const attempt = event.attempt;
  if (attempt.outcome !== "queued" && attempt.outcome !== "streaming") return undefined;
  const turnIndex = view.turns.findIndex((turn) => String(turn.id) === String(attempt.turnId));
  const turn = view.turns[turnIndex];
  if (turn === undefined) return undefined;

  const added: Array<FolderlessThreadView["contents"][number]> = [];
  const addedIds = new Set<string>();
  for (const content of frame.contents ?? []) {
    const id = String(content.contentId);
    if (!hasId(contentIndexCache, view.contents, id, contentIdOf) && !addedIds.has(id)) {
      addedIds.add(id);
      added.push(content);
    }
  }
  const references =
    attempt.researchRef === undefined
      ? attempt.responseRefs
      : [...attempt.responseRefs, attempt.researchRef];
  if (
    references.some((reference) => {
      const id = String(reference.contentId);
      return !addedIds.has(id) && !hasId(contentIndexCache, view.contents, id, contentIdOf);
    })
  ) {
    return undefined;
  }

  const attemptIndex = turn.attempts.findIndex(
    (candidate) => String(candidate.id) === String(attempt.id),
  );
  const attempts = turn.attempts.slice();
  if (attemptIndex === -1) attempts.push(attempt);
  else attempts[attemptIndex] = attempt;
  const turns = view.turns.slice();
  turns[turnIndex] = { ...turn, attempts };
  return {
    ...view,
    turns,
    contents: appendIndexed(contentIndexCache, view.contents, added, contentIdOf),
    lastSequence: frame.sequence,
  };
}

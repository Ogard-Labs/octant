import type {
  FolderlessThreadView,
  FolderlessThreadWindow,
} from "@octant/contracts/folderless-threads";
import { prependEarlierTurns, refreshNewestTurns } from "@octant/domain";

type FolderlessTurnView = FolderlessThreadView["turns"][number];

export const folderlessTurnKey = (turn: FolderlessTurnView): string => String(turn.id);

/**
 * The view a set of kept turns needs: thread-wide facts from `head`, and the
 * bodies, attachments, sources, and route receipts of the kept turns from
 * either view, `head` winning. What belongs to no turn yet (an attachment
 * waiting for the next message, a route receipt whose turn was never
 * accepted) comes from `head` alone, because only the newest read knows it.
 */
export function joinFolderlessViews(
  head: FolderlessThreadView,
  other: FolderlessThreadView,
  turns: ReadonlyArray<FolderlessTurnView>,
): FolderlessThreadView {
  const kept = new Set(turns.map(folderlessTurnKey));
  const headTurns = new Set(head.turns.map(folderlessTurnKey));
  const attachments = unionBy(head.attachments, other.attachments, (item) =>
    String(item.id),
  ).filter((attachment) =>
    attachment.turnId === undefined
      ? head.attachments.includes(attachment)
      : kept.has(String(attachment.turnId)),
  );
  const citations = unionBy(head.citations, other.citations, (item) =>
    String(item.citationId),
  ).filter((citation) => kept.has(String(citation.turnId)));
  const routeDecisions = unionBy(head.routeDecisions ?? [], other.routeDecisions ?? [], (item) =>
    String(item.turnId),
  ).filter(
    (decision) =>
      kept.has(String(decision.turnId)) ||
      ((head.routeDecisions ?? []).includes(decision) && !headTurns.has(String(decision.turnId))),
  );
  const referenced = new Set<string>();
  for (const turn of turns) {
    referenced.add(String(turn.userMessageRef.contentId));
    for (const attempt of turn.attempts) {
      for (const reference of attempt.responseRefs) referenced.add(String(reference.contentId));
      if (attempt.researchRef !== undefined) referenced.add(String(attempt.researchRef.contentId));
    }
  }
  for (const citation of citations) {
    if (citation.snippetRef !== undefined) referenced.add(String(citation.snippetRef.contentId));
  }
  const contents = unionBy(head.contents, other.contents, (item) => String(item.contentId)).filter(
    (content) => referenced.has(String(content.contentId)),
  );
  const { routeDecisions: _headDecisions, ...rest } = head;
  return {
    ...rest,
    turns,
    contents,
    attachments,
    citations,
    ...(routeDecisions.length === 0 ? {} : { routeDecisions }),
  };
}

/**
 * Join a freshly read newest window onto the newest turns the client holds.
 * When the window's first turn is already held, the earlier pages stay;
 * otherwise the two runs cannot be shown to touch, and the window replaces
 * what was held, taking its own bound on earlier turns.
 */
export function refreshFolderlessTail(
  current: FolderlessThreadView,
  currentHasEarlier: boolean,
  newest: FolderlessThreadWindow,
): { readonly view: FolderlessThreadView; readonly hasEarlier: boolean } {
  const refreshed = refreshNewestTurns(current.turns, newest.view.turns, folderlessTurnKey);
  if (refreshed.kind === "replaced") {
    return { view: newest.view, hasEarlier: newest.hasEarlier };
  }
  return {
    view: joinFolderlessViews(newest.view, current, refreshed.turns),
    hasEarlier: currentHasEarlier,
  };
}

/** Put an earlier page above a run of turns. */
export function prependFolderlessPage(
  current: FolderlessThreadView,
  page: FolderlessThreadView,
): FolderlessThreadView {
  return joinFolderlessViews(
    current,
    page,
    prependEarlierTurns(current.turns, page.turns, folderlessTurnKey),
  );
}

/** Put a later page below a run of turns. */
export function appendFolderlessPage(
  current: FolderlessThreadView,
  page: FolderlessThreadView,
): FolderlessThreadView {
  const held = new Set(current.turns.map(folderlessTurnKey));
  return joinFolderlessViews(current, page, [
    ...current.turns,
    ...page.turns.filter((turn) => !held.has(folderlessTurnKey(turn))),
  ]);
}

function unionBy<T>(
  first: ReadonlyArray<T>,
  second: ReadonlyArray<T>,
  key: (item: T) => string,
): ReadonlyArray<T> {
  const seen = new Set(first.map(key));
  return [...first, ...second.filter((item) => !seen.has(key(item)))];
}

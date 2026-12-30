import { THREAD_ROUTE } from "@octant/contracts/thread-protocol";
import type {
  CodeBoardCard,
  CodeBoardQuery,
  CodeBoardView,
  WorkBoardCard,
  WorkBoardQuery,
  WorkBoardView,
} from "@octant/contracts";
import type { CodeBoardCoordinators } from "../checkout/codeBoardCoordinators";
import type { ThreadBoardGroupableCard } from "./threadBoardGrouping";

/**
 * A board slot, never an identity to send to the host. Waiting requests, held
 * placements and virtualized rows all need the kind as well as the id. The
 * untouched host card supplies the exact target for every action.
 */
export interface BoardEntry extends ThreadBoardGroupableCard {
  readonly threadId: string;
  readonly executing: boolean;
  readonly card: CodeBoardCard | WorkBoardCard;
}

/** The Board's own reads, for a page that lists some of the Board's threads. */
export interface ThreadBoardSource {
  readonly loadCheckout: (query: CodeBoardQuery) => Promise<CodeBoardView>;
  /** Absent while the window's folder threads are off. */
  readonly loadFolder?: ((query: WorkBoardQuery) => Promise<WorkBoardView>) | undefined;
  readonly coordinators?: CodeBoardCoordinators | undefined;
}

export interface BoardRead {
  readonly query: CodeBoardQuery;
  readonly cards: ReadonlyArray<BoardEntry>;
  readonly partial: boolean;
}

function slot(card: BoardEntry["card"], combined: boolean): BoardEntry {
  const mode = "binding" in card ? THREAD_ROUTE.folder : THREAD_ROUTE.checkout;
  return {
    threadId: combined ? `${mode}:${String(card.threadId)}` : String(card.threadId),
    projectId: card.projectId,
    status: card.status,
    statusReason: card.statusReason,
    ...("waitingForAgents" in card && card.waitingForAgents === true
      ? { waitingForAgents: true as const }
      : {}),
    lastMeaningfulActivityAt: card.lastMeaningfulActivityAt,
    executing: card.executing,
    card,
  };
}

// Work's query omits these filters. Match only what the host actually listed
// on the card and keep a hidden pull request out of the "No PR" result.
function matchesPullRequest(card: WorkBoardCard, query: CodeBoardQuery): boolean {
  const { items, hiddenCount } = card.pullRequestSummaries;
  const { pullRequest, checks } = query;
  const noPr = items.length === 0 && hiddenCount === 0;
  if (pullRequest === "none" && !noPr) return false;
  if (noPr) {
    return (
      (pullRequest === undefined || pullRequest === "any" || pullRequest === "none") &&
      (checks === undefined || checks === "any" || checks === "unknown")
    );
  }
  if (
    (pullRequest === undefined || pullRequest === "any" || pullRequest === "linked") &&
    (checks === undefined || checks === "any")
  )
    return true;
  return items.some(
    (item) =>
      (pullRequest === undefined ||
        pullRequest === "any" ||
        pullRequest === "linked" ||
        item.state === pullRequest) &&
      (checks === undefined || checks === "any" || item.checks === checks),
  );
}

/**
 * Whether the window lists a thread the host answered with. A coordinator is
 * read on its own pages and never Finished, so it is never listed
 * (docs/design/workspace.md#coordinators): the host leaves it out, and an
 * older host that does not is held to the same rule here. A worker shows only
 * where Show workers asks for it. The Board and the Inbox both ask this, so
 * they cannot count different finished threads.
 */
export function boardListsEntry(
  entry: Pick<BoardEntry, "card">,
  window: {
    /** Whether the window's folder threads are on. */
    readonly includeFolderThreads: boolean;
    readonly coordinators: CodeBoardCoordinators | undefined;
  },
): boolean {
  const { card } = entry;
  if ("binding" in card) return window.includeFolderThreads;
  if (window.coordinators?.titleByCoordinator.has(String(card.threadId)) === true) return false;
  return (
    card.coordinatorThreadId === undefined ||
    window.coordinators?.workersOnBoard?.(String(card.projectId)) !== false
  );
}

export async function readThreadBoard(
  query: CodeBoardQuery,
  loadCheckout: (query: CodeBoardQuery) => Promise<CodeBoardView>,
  loadFolder: ((query: WorkBoardQuery) => Promise<WorkBoardView>) | undefined,
  pending: WorkBoardQuery["pendingRequest"],
): Promise<BoardRead> {
  if (loadFolder === undefined || query.coordinatorThreadId !== undefined) {
    const view = await loadCheckout(query);
    return {
      query,
      cards: view.cards.map((card) => slot(card, loadFolder !== undefined)),
      partial: false,
    };
  }
  // Only shared filters cross this boundary. Each host projection still owns
  // access, search, follow-up and the status and completion of its own cards.
  const { text, statuses, projectIds, followUp } = query;
  const [checkout, folder] = await Promise.allSettled([
    loadCheckout(query),
    loadFolder({
      version: 1,
      ...(text === undefined ? {} : { text }),
      ...(statuses === undefined ? {} : { statuses }),
      ...(projectIds === undefined ? {} : { projectIds }),
      ...(followUp === undefined ? {} : { followUp }),
      ...(pending === undefined || pending === "any" ? {} : { pendingRequest: pending }),
    }),
  ]);
  if (checkout.status === "rejected" && folder.status === "rejected") {
    throw new Error("The thread board is unavailable.");
  }
  const checkoutCards = checkout.status === "fulfilled" ? checkout.value.cards : [];
  const folderCards = folder.status === "fulfilled" ? folder.value.cards : [];
  return {
    query,
    partial: checkout.status === "rejected" || folder.status === "rejected",
    cards: [
      ...checkoutCards.map((card) => slot(card, true)),
      ...folderCards
        .filter((card) => matchesPullRequest(card, query))
        .map((card) => slot(card, true)),
    ],
  };
}

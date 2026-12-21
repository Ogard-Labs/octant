import type {
  CodeBoardCard,
  CodeBoardQuery,
  CodeBoardView,
  WorkBoardCard,
  WorkBoardQuery,
  WorkBoardView,
} from "@octant/contracts";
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

export interface BoardRead {
  readonly query: CodeBoardQuery;
  readonly cards: ReadonlyArray<BoardEntry>;
  readonly partial: boolean;
}

function slot(card: BoardEntry["card"], combined: boolean): BoardEntry {
  const mode = "binding" in card ? "work" : "code";
  return {
    threadId: combined ? `${mode}:${String(card.threadId)}` : String(card.threadId),
    projectId: card.projectId,
    status: card.status,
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

export async function readThreadBoard(
  query: CodeBoardQuery,
  loadCode: (query: CodeBoardQuery) => Promise<CodeBoardView>,
  loadWork: ((query: WorkBoardQuery) => Promise<WorkBoardView>) | undefined,
  pending: WorkBoardQuery["pendingRequest"],
): Promise<BoardRead> {
  if (loadWork === undefined || query.coordinatorThreadId !== undefined) {
    const view = await loadCode(query);
    return {
      query,
      cards: view.cards.map((card) => slot(card, loadWork !== undefined)),
      partial: false,
    };
  }
  // Only shared filters cross this boundary. Each host projection still owns
  // access, search, follow-up and the status and completion of its own cards.
  const { text, statuses, projectIds, followUp } = query;
  const [code, work] = await Promise.allSettled([
    loadCode(query),
    loadWork({
      version: 1,
      ...(text === undefined ? {} : { text }),
      ...(statuses === undefined ? {} : { statuses }),
      ...(projectIds === undefined ? {} : { projectIds }),
      ...(followUp === undefined ? {} : { followUp }),
      ...(pending === undefined || pending === "any" ? {} : { pendingRequest: pending }),
    }),
  ]);
  if (code.status === "rejected" && work.status === "rejected") {
    throw new Error("The thread board is unavailable.");
  }
  const codeCards = code.status === "fulfilled" ? code.value.cards : [];
  const workCards = work.status === "fulfilled" ? work.value.cards : [];
  return {
    query,
    partial: code.status === "rejected" || work.status === "rejected",
    cards: [
      ...codeCards.map((card) => slot(card, true)),
      ...workCards
        .filter((card) => matchesPullRequest(card, query))
        .map((card) => slot(card, true)),
    ],
  };
}

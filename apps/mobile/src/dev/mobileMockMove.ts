import {} from "@octant/contracts/thread-protocol";
import type { MobileRemoteTransport } from "@octant/client-runtime";
import {
  PERSONAL_MOVE_COMMAND_PATH,
  decodePersonalMoveCommand,
  encodePersonalMoveResult,
  type PersonalMoveCommand,
  type PersonalMoveResult,
} from "@octant/contracts/thread-move-requests";

type MockRequest = Parameters<MobileRemoteTransport["authenticatedFetch"]>[0];
type Preview = Extract<PersonalMoveResult, { status: "preview" }>;

const REVIEW = "7".repeat(64);
const COMMIT = "4f1c9a7b2e5d8063f1a4c7e9b2d5083f6a1c4e7b";
const BASE = "9d2e5b8c1f4a7063e9b2d5083f6a1c4e7b4f1c9a";
const NEW_FILES = ["docs/notes/review-loop.md", "scripts/try-review.ts"];
const REFUSED =
  "Check the connection, move permissions and the other computer’s provider, then try again.";

/**
 * The sample computer's side of moving a thread, so the offline demo can walk
 * the whole flow: a computer that is off is refused, a move waits once before
 * it completes, and Cancel works until then. Nothing leaves the phone.
 */
export function createMockThreadMoves(input: {
  readonly computers: ReadonlyArray<{ readonly memberId: string; readonly name: string }>;
  /** The computer of the list that takes a thread; the others refuse. */
  readonly reachable: string;
  readonly checkoutThreadIds: ReadonlySet<string>;
  readonly folderThreadIds: ReadonlySet<string>;
  readonly provider: { readonly id: string; readonly name: string; readonly model: string };
  readonly project: { readonly projectId: string; readonly bindingRevisionId: string };
}): (request: MockRequest) => ReturnType<typeof encodePersonalMoveResult> | undefined {
  const moves = new Map<string, "pending" | "complete">();
  const name = input.computers.find(({ memberId }) => memberId === input.reachable)?.name ?? "";
  const destination = input.reachable;

  const preview = (command: Extract<PersonalMoveCommand, { kind: "preview" }>): Preview => {
    const common = {
      status: "preview",
      review: REVIEW,
      name,
      destination,
      provider: input.provider.id,
      providerName: input.provider.name,
      model: input.provider.model,
    } as const;
    if (input.checkoutThreadIds.has(command.threadId))
      return {
        ...common,
        canSummarize: true,
        canStartCheckout: true,
        summaryProvider: input.provider.name,
        summaryModel: input.provider.model,
        turns: 25,
        bytes: 48_300,
        projectChoice: input.project,
        checkout: {
          checkout: {
            repository: REVIEW,
            head: COMMIT,
            branch: "feature/mobile-review-loop",
            plan: false,
            commits: { base: BASE, count: 2 },
          },
          project: { ...input.project, name: "Octant", versions: { project: 1, provider: 1 } },
        },
        commitReview: [
          { subject: "feat: open the review pane on a phone", paths: ["src/ReviewPane.tsx"] },
          { subject: "test: cover the review pane", paths: ["src/ReviewPane.test.ts"] },
        ],
        workingChanges: [
          { path: "src/ReviewPane.tsx", staged: true, unstaged: false, deleted: false },
          { path: "src/oldReview.ts", staged: false, unstaged: true, deleted: true },
        ],
        untracked: NEW_FILES,
        selectedUntracked: command.selectedUntracked ?? [],
        excludedUntracked: 1,
        sourceSchedules: { routines: 1, followUps: 0, inThread: 1, watching: 0 },
        sourceProjectTerminal: true,
        estimatedDestinationBytes: 184_000_000,
      };
    if (input.folderThreadIds.has(command.threadId))
      return {
        ...common,
        turns: 3,
        bytes: 9_400,
        folder: {
          source: { nameDigest: REVIEW, bindingDigest: REVIEW, plan: false },
          project: { ...input.project, name: "Launch", version: 1, providerVersion: 1 },
        },
      };
    return {
      ...common,
      turns: 2,
      bytes: 1_860,
      canvasReview: [{ title: "Beta release plan", versions: 3 }],
    };
  };

  const answer = (command: PersonalMoveCommand): PersonalMoveResult => {
    if (!("threadId" in command)) return { status: "refused", message: REFUSED };
    const { threadId } = command;
    const settle = (): PersonalMoveResult => {
      moves.set(threadId, "complete");
      return { status: "complete", name, destination, destinationThreadId: threadId };
    };
    const phase = moves.get(threadId);
    if (phase === "complete") return settle();
    switch (command.kind) {
      case "preview":
        return command.destination === destination
          ? preview(command)
          : { status: "refused", message: REFUSED };
      case "confirm":
        moves.set(threadId, "pending");
        return { status: "pending", destination, name, canCancel: true };
      case "retry":
        return phase === "pending" ? settle() : { status: "refused", message: REFUSED };
      case "cancel":
        moves.delete(threadId);
        return { status: "available", computers: input.computers };
      case "inspect":
        return phase === "pending" ? settle() : { status: "available", computers: input.computers };
      default:
        return { status: "refused", message: REFUSED };
    }
  };
  return (request) =>
    request.method === "POST" && request.path === PERSONAL_MOVE_COMMAND_PATH
      ? encodePersonalMoveResult(
          answer(decodePersonalMoveCommand(JSON.parse(String(request.body ?? "{}")))),
        )
      : undefined;
}

import { THREAD_ROUTE } from "@octant/contracts/thread-protocol";
import { describe, expect, it } from "vitest";
import type { PersonalMoveResult } from "@octant/contracts/thread-move-requests";
import { moveReview } from "./moveReview";
import {
  movedThreadRoute,
  movedMessageFits,
  moveCanContinue,
} from "@octant/domain/thread-move-prompt";
import { moveHoldsThread, NO_MOVE_YET, settleMove, type MovePreview } from "./moveState";

const destination = "88888888-8888-4888-8888-888888888888";
const pending: PersonalMoveResult = {
  status: "pending",
  destination,
  name: "Devbox",
  canCancel: true,
};
const preview: MovePreview = {
  status: "preview",
  review: "a".repeat(64),
  name: "Devbox",
  providerName: "Studio",
  destination,
  provider: destination,
  model: "balanced",
  turns: 1,
  bytes: 900,
};
const checkout: NonNullable<MovePreview[typeof THREAD_ROUTE.checkout]> = {
  checkout: {
    repository: "b".repeat(64),
    head: "c".repeat(40),
    branch: "main",
    plan: false,
    commits: { base: "d".repeat(40), count: 1 },
  },
  project: { projectId: destination, bindingRevisionId: destination, name: "Octant" },
};

const folder: NonNullable<MovePreview[typeof THREAD_ROUTE.folder]> = {
  source: { nameDigest: "a".repeat(64), bindingDigest: "a".repeat(64), plan: true },
  project: { ...checkout.project, version: 1, providerVersion: 1 },
};

describe("where a move stands on the phone", () => {
  it("holds the thread after a lost confirmation until the computer says what happened", () => {
    const lost = settleMove({ ...NO_MOVE_YET, result: preview }, "confirm", {
      kind: "unconfirmed",
    });
    expect(lost).toMatchObject({ uncertain: true, result: preview });
    expect(moveHoldsThread(lost)).toBe(true);
    const stillLost = settleMove(lost, "inspect", { kind: "unconfirmed" });
    expect(stillLost.uncertain).toBe(true);
    const settled = settleMove(stillLost, "inspect", { kind: "result", result: pending });
    expect(settled).toEqual({ uncertain: false, result: pending });
    expect(moveHoldsThread(settled)).toBe(true);
  });

  it("holds nothing when only a read or a review was lost, or the computer refuses the phone", () => {
    for (const kind of ["inspect", "preview"] as const) {
      const state = settleMove(NO_MOVE_YET, kind, { kind: "unconfirmed" });
      expect(state).toEqual({ uncertain: false, failure: "unreachable" });
      expect(moveHoldsThread(state)).toBe(false);
    }
    expect(settleMove(NO_MOVE_YET, "confirm", { kind: "update-host" })).toEqual({
      uncertain: false,
      failure: "update-host",
    });
  });

  it("keeps the earlier conversation while a review is open", () => {
    const history = [{ role: "user" as const, text: "Hello" }];
    const opened = settleMove(NO_MOVE_YET, "inspect", {
      kind: "result",
      result: { status: "available", computers: [], history },
    });
    expect(settleMove(opened, "preview", { kind: "result", result: preview }).history).toEqual(
      history,
    );
  });

  it("measures the one message in bytes for a checkout and characters elsewhere", () => {
    const checkedOut = { [THREAD_ROUTE.checkout]: checkout };
    const folderOnly = { [THREAD_ROUTE.folder]: folder };
    expect(movedThreadRoute(checkedOut)).toBe(THREAD_ROUTE.checkout);
    expect(movedThreadRoute(folderOnly)).toBe(THREAD_ROUTE.folder);
    expect(movedThreadRoute({})).toBe(THREAD_ROUTE.text);
    const bytes = "å".repeat(32_768);
    expect(movedMessageFits(checkedOut, bytes)).toBe(true);
    expect(movedMessageFits(checkedOut, bytes + "x")).toBe(false);
    expect(movedMessageFits(folderOnly, "å".repeat(200_000))).toBe(true);
    expect(movedMessageFits(folderOnly, "x".repeat(200_001))).toBe(false);
    expect(movedMessageFits({}, "x".repeat(1_000_000))).toBe(true);
    expect(movedMessageFits({}, "x".repeat(1_000_001))).toBe(false);
  });

  it("continues only where the new computer can take the first message", () => {
    expect(moveCanContinue(preview)).toBe(true);
    expect(moveCanContinue({ ...preview, [THREAD_ROUTE.checkout]: checkout })).toBe(false);
    const ready: MovePreview = {
      ...preview,
      canContinueCode: true,
      [THREAD_ROUTE.checkout]: {
        ...checkout,
        project: { ...checkout.project, versions: { project: 1, provider: 1 } },
      },
    };
    expect(moveCanContinue(ready)).toBe(true);
    expect(moveCanContinue({ ...preview, [THREAD_ROUTE.folder]: folder })).toBe(true);
    expect(moveCanContinue({ ...ready, [THREAD_ROUTE.folder]: folder })).toBe(false);
    expect(
      moveCanContinue({ ...preview, attachmentReview: [{ turn: 1, name: "a.txt", bytes: 1 }] }),
    ).toBe(false);
  });
});

describe("what the review says", () => {
  it("names everything the computer listed, apart for what moves and what stays", () => {
    const review = moveReview(
      {
        ...preview,
        [THREAD_ROUTE.checkout]: checkout,
        commitReview: [{ subject: "", paths: ["a.ts", "b.ts"] }],
        workingChanges: [{ path: "gone.ts", staged: true, unstaged: false, deleted: true }],
        untracked: ["new.ts"],
        selectedUntracked: [],
        excludedUntracked: 2,
        canvasReview: [{ title: "Plan", versions: 1 }],
        attachmentReview: [{ turn: 1, name: "shot.png", bytes: 2_048, image: true }],
        researchReview: { citations: 1, notes: 0 },
        sourceProjectTerminal: true,
        sourceSchedules: { routines: 1, followUps: 2, inThread: 1, watching: 1 },
        estimatedDestinationBytes: 5_000_000,
      },
      "Studio Mac",
    );
    expect(review.moves.map((entry) => entry.id)).toEqual([
      "size",
      "checkout",
      "history",
      "attachments",
      "artifacts",
      "research",
      "commits",
      "changes",
      "space",
    ]);
    const items = review.moves.flatMap((entry) => entry.items ?? []);
    expect(items).toEqual(
      expect.arrayContaining([
        { label: "Untitled commit", detail: "a.ts\nb.ts" },
        { label: "gone.ts", detail: "Staged deletion" },
        { label: "shot.png", detail: "Turn 1 · 2 KB · Camera metadata removed" },
        { label: "Plan", detail: "1 version" },
      ]),
    );
    expect(review.stays.map((entry) => entry.text)).toEqual([
      "1 routine and 2 follow-ups",
      "1 scheduled action can’t post to the read-only original. Set up any you still need on the other computer.",
      "1 automation is still watching the original for completion.",
      "A Project terminal or development server. Restart it on Devbox if needed.",
      "2 other new files Octant can’t safely copy",
      "The copy on Studio Mac becomes read-only. Sign-ins, memory and tool activity stay there.",
    ]);
  });

  it("says a Project folder stays on the original computer", () => {
    const review = moveReview(
      {
        ...preview,
        [THREAD_ROUTE.folder]: folder,
      },
      "Studio Mac",
    );
    expect(review.moves[1]?.text).toBe("Octant · Strict on · Plan");
    expect(review.stays[0]?.text).toBe("Project files");
  });
});

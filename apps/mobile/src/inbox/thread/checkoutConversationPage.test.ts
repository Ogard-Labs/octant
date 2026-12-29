import { beforeEach, describe, expect, it, vi } from "vitest";
import { decodeUtcTimestamp } from "@octant/contracts";
import {
  loadMobileCheckoutConversation,
  type MobileCheckoutConversation,
  type MobileRemoteTransport,
} from "@octant/client-runtime";
import {
  isCheckoutTurnUnderWay,
  rereadsCheckoutThread,
  loadCheckoutConversationPage,
  looksForTurnStartedElsewhere,
  refreshesForNewestTurn,
} from "./checkoutConversationPage";

vi.mock("@octant/client-runtime", async () => {
  const actual =
    await vi.importActual<typeof import("@octant/client-runtime")>("@octant/client-runtime");
  return { ...actual, loadMobileCheckoutConversation: vi.fn() };
});

const load = vi.mocked(loadMobileCheckoutConversation);
const transport = { hostId: "host-1" } as MobileRemoteTransport;

function page(
  operationIds: ReadonlyArray<string>,
  bounds: { readonly hasEarlier: boolean; readonly hasLater: boolean },
): MobileCheckoutConversation {
  return {
    turns: operationIds.map((operationId) => ({
      operationId,
      status: "completed",
      prompt: operationId,
      reply: "",
      routines: [],
      steps: [],
      stepsTruncated: false,
      startedAt: "2026-11-25T08:00:00.000Z",
      updatedAt: "2026-11-15T10:00:00.000Z",
    })),
    ...bounds,
    text: new Map(),
  };
}

const usageLimit = {
  kind: "temporary",
  resetsAt: decodeUtcTimestamp("2026-12-01T09:00:00.000Z"),
} as const;
const parked = (operationId: string) => ({ operationId, status: "waiting" as const, usageLimit });

describe("the Code page the phone shows", () => {
  beforeEach(() => load.mockReset());

  it("opens on the newest page when the search hit is on it", async () => {
    load.mockResolvedValueOnce(page(["old", "hit", "new"], { hasEarlier: true, hasLater: false }));

    const shown = await loadCheckoutConversationPage(transport, "thread", undefined, "hit");

    expect(load).toHaveBeenCalledOnce();
    expect(shown.anchoredAt).toBeUndefined();
  });

  it("opens on the page ending at a search hit older than the newest page, anchored there", async () => {
    load
      .mockResolvedValueOnce(page(["new"], { hasEarlier: true, hasLater: false }))
      .mockResolvedValueOnce(page(["older", "hit"], { hasEarlier: true, hasLater: true }));

    const shown = await loadCheckoutConversationPage(transport, "thread", undefined, "hit");

    expect(load).toHaveBeenLastCalledWith(transport, "thread", { through: "hit" });
    expect(shown.anchoredAt).toBe("hit");
    expect(shown.loaded.turns.map((turn) => turn.operationId)).toEqual(["older", "hit"]);
  });

  it("stays on the anchored page across refreshes and lets go once it reaches the newest", async () => {
    load.mockResolvedValueOnce(page(["older", "hit"], { hasEarlier: true, hasLater: true }));
    expect(
      (await loadCheckoutConversationPage(transport, "thread", "hit", undefined)).anchoredAt,
    ).toBe("hit");

    // The host no longer holds the turn and answered the newest page instead.
    load.mockResolvedValueOnce(page(["new"], { hasEarlier: true, hasLater: false }));
    expect(
      (await loadCheckoutConversationPage(transport, "thread", "hit", undefined)).anchoredAt,
    ).toBeUndefined();
  });
});

describe("whether the phone keeps re-reading a checkout thread", () => {
  it("re-reads while a turn runs or waits, so a message sent into it shows, and stops once it settles", () => {
    expect(rereadsCheckoutThread([{ status: "completed" }, { status: "incomplete" }])).toBe(true);
    expect(rereadsCheckoutThread([{ status: "waiting" }])).toBe(true);
    expect(rereadsCheckoutThread([{ status: "completed" }, { status: "failed" }])).toBe(false);
    expect(rereadsCheckoutThread([])).toBe(false);
  });

  it("does not re-read a thread whose only waiting turn is parked at a usage limit, and still does for one that runs", () => {
    expect(rereadsCheckoutThread([{ status: "completed" }, parked("a")])).toBe(false);
    expect(rereadsCheckoutThread([parked("a"), { status: "incomplete" }])).toBe(true);
    expect(rereadsCheckoutThread([parked("a"), { status: "waiting" }])).toBe(true);
  });

  it("does not take an earlier turn left incomplete for one that runs", () => {
    expect(rereadsCheckoutThread([{ status: "incomplete" }, { status: "completed" }])).toBe(false);
  });
});

describe("whether a checkout turn is under way", () => {
  const ended = (hasLater: boolean) => ({
    hasLater,
    turns: [
      { operationId: "older", status: "incomplete" as const },
      { operationId: "newest", status: "incomplete" as const },
    ],
  });

  it("takes the newest turn the host still calls incomplete for the one the agent works on", () => {
    const [older, newest] = ended(false).turns;
    expect(isCheckoutTurnUnderWay(ended(false), newest!)).toBe(true);
    expect(isCheckoutTurnUnderWay(ended(false), older!)).toBe(false);
    // The last turn of an earlier page is not the thread's newest.
    expect(isCheckoutTurnUnderWay(ended(true), newest!)).toBe(false);
  });

  it("counts a turn held for the person, and no turn that ended", () => {
    const shown = ended(false);
    expect(isCheckoutTurnUnderWay(shown, { operationId: "older", status: "waiting" })).toBe(true);
    expect(isCheckoutTurnUnderWay(shown, { operationId: "newest", status: "completed" })).toBe(
      false,
    );
  });
});

describe("whether the phone looks for a turn started elsewhere", () => {
  it("looks while it shows the newest turns settled, and not while it re-reads a running turn", () => {
    expect(looksForTurnStartedElsewhere(page(["a"], { hasEarlier: false, hasLater: false }))).toBe(
      true,
    );
    const running = page(["a"], { hasEarlier: false, hasLater: false });
    expect(
      looksForTurnStartedElsewhere({
        ...running,
        turns: running.turns.map((turn) => ({ ...turn, status: "incomplete" })),
      }),
    ).toBe(false);
    expect(looksForTurnStartedElsewhere(undefined)).toBe(false);
  });

  it("leaves an anchored search page in place", () => {
    expect(
      looksForTurnStartedElsewhere(page(["older", "hit"], { hasEarlier: true, hasLater: true })),
    ).toBe(false);
  });
});

describe("whether the phone's look at the newest turn refreshes the page", () => {
  const shown = page(["a"], { hasEarlier: false, hasLater: false });

  it("refreshes for a turn it does not show, even one that already finished", () => {
    expect(refreshesForNewestTurn(shown, { operationId: "b", status: "completed" })).toBe(true);
    expect(refreshesForNewestTurn(shown, { operationId: "b", status: "incomplete" })).toBe(true);
  });

  it("refreshes for the shown turn only once it runs or waits again", () => {
    expect(refreshesForNewestTurn(shown, { operationId: "a", status: "completed" })).toBe(false);
    expect(refreshesForNewestTurn(shown, { operationId: "a", status: "waiting" })).toBe(true);
  });

  it("does not refresh when the host answered nothing to compare", () => {
    expect(refreshesForNewestTurn(shown, undefined)).toBe(false);
  });

  it("leaves a turn parked at a usage limit alone while it is the same turn, and looks again once it runs or another begins", () => {
    const shownParked = {
      ...shown,
      turns: [parked("a")].map((turn) => ({ ...shown.turns[0]!, ...turn })),
    };
    expect(refreshesForNewestTurn(shownParked, { ...parked("a") })).toBe(false);
    expect(refreshesForNewestTurn(shownParked, { operationId: "a", status: "incomplete" })).toBe(
      true,
    );
    expect(refreshesForNewestTurn(shownParked, { operationId: "b", status: "completed" })).toBe(
      true,
    );
    expect(refreshesForNewestTurn(shownParked, { operationId: "a", status: "waiting" })).toBe(true);
  });
});

describe("the text a Code page reads again", () => {
  beforeEach(() => load.mockReset());

  it("hands the text it already holds to the read so settled turns are not downloaded again", async () => {
    const known = new Map([["a:b", "text"]]);
    load.mockResolvedValueOnce(page(["new"], { hasEarlier: false, hasLater: false }));

    await loadCheckoutConversationPage(transport, "thread", undefined, undefined, known);

    expect(load).toHaveBeenCalledWith(transport, "thread", { knownText: known });
  });
});

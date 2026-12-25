import type { CodeBoardCard } from "@octant/contracts";
import { describe, expect, it } from "vitest";
import { continueState } from "./useStartListRows";

function card(
  status: CodeBoardCard["status"],
  statusReason: CodeBoardCard["statusReason"],
  executing = false,
): CodeBoardCard {
  return { status, statusReason, executing } as CodeBoardCard;
}

describe("the state a Home thread row names", () => {
  it("is the group the Board puts the same thread in", () => {
    expect(continueState(card("waiting", "awaiting-input")).label).toBe("Needs you");
    expect(continueState(card("waiting", "delivery-waiting")).label).toBe("Finished");
    expect(continueState(card("ready", "interrupted")).label).toBe("Paused");
    expect(continueState(card("done", "delivery-satisfied")).label).toBe("Settled");
  });

  it("never infers a finished reply from an idle thread", () => {
    expect(continueState(card("ready", "idle-unmet-delivery")).label).toBe("Paused");
  });

  it("is Working while a turn runs, whatever the thread waited for before it", () => {
    expect(continueState(card("waiting", "delivery-waiting", true))).toMatchObject({
      label: "Working",
      tone: "progress",
    });
  });
});

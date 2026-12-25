import { describe, expect, it } from "vitest";
import { evaluateWorkDeliverySatisfaction } from "./workDeliveryPolicy";

describe("evaluateWorkDeliverySatisfaction", () => {
  it("waits on the person's mark once the latest turn ran to its end", () => {
    expect(
      evaluateWorkDeliverySatisfaction({ completionConfirmed: false, latestTurnEnded: true }),
    ).toBe("waiting");
  });

  it("stays pending while no turn has ended, or the last one failed or was cut off", () => {
    expect(
      evaluateWorkDeliverySatisfaction({ completionConfirmed: false, latestTurnEnded: false }),
    ).toBe("pending");
  });

  it("is Done once a person marks the thread Done, with no evidence text", () => {
    for (const latestTurnEnded of [true, false]) {
      expect(evaluateWorkDeliverySatisfaction({ completionConfirmed: true, latestTurnEnded })).toBe(
        "done",
      );
    }
  });
});

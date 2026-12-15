import { describe, expect, it } from "vitest";
import { decodeDesktopContinuationTarget } from "./continueOnDesktop";

const threadId = "30000000-0000-4000-8000-000000000001";
const turnId = "40000000-0000-4000-8000-000000000002";
const diff = { checkoutId: turnId, path: "src/app.ts" };

describe("desktop locations", () => {
  it("admits a turn of any mode and a checkout file in Code only", () => {
    for (const mode of ["chat", "work", "code"]) {
      const target = { mode, threadId, turnId };
      expect(decodeDesktopContinuationTarget(target)).toEqual(target);
      for (const addition of [
        { prompt: "draft" },
        { url: "http://example.org" },
        { windowId: threadId },
        { diff },
      ]) {
        expect(() => decodeDesktopContinuationTarget({ ...target, ...addition })).toThrow();
      }
    }
    const file = { mode: "code", threadId, diff };
    expect(decodeDesktopContinuationTarget(file)).toEqual(file);
    expect(() => decodeDesktopContinuationTarget({ ...file, mode: "chat" })).toThrow();
    expect(() =>
      decodeDesktopContinuationTarget({ ...file, diff: { ...diff, path: "../outside" } }),
    ).toThrow();
  });
});

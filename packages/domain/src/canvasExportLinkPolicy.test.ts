import { describe, expect, it } from "vitest";
import { canvasExportLinkExpiryChoices } from "./canvasExportLinkPolicy";

describe("how long a link may last", () => {
  it.each([
    [{ defaultDays: 30 }, [1, 7, 30, 90, 365], true],
    [{ defaultDays: 14 }, [1, 7, 14, 30, 90, 365], true],
    [{ defaultDays: 30, mostDays: 30 }, [1, 7, 30], false],
    [{ defaultDays: 30, mostDays: 45 }, [1, 7, 30, 45], false],
    [{ defaultDays: 5, mostDays: 5 }, [1, 5], false],
    [{ defaultDays: 1, mostDays: 1 }, [1], false],
    // A year is as long as one with an end lasts, whatever the account may.
    [{ defaultDays: 30, mostDays: 4_000 }, [1, 7, 30, 90, 365], false],
  ])("%o offers %o, and never ending: %s", (input, days, never) => {
    expect(canvasExportLinkExpiryChoices(input)).toEqual({ days, never });
  });
});

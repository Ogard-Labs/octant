import { describe, expect, it } from "vitest";
import { createUnlockAttemptGuard, resolveUnlockCompletion } from "./unlockAttemptGuard";

describe("unlock attempt guard", () => {
  it("defers authentication completed during prompt dismissal until the app is active", () => {
    const guard = createUnlockAttemptGuard();
    const attempt = guard.begin();
    for (const resultStatus of ["unlocked", "locked"] as const) {
      expect(
        resolveUnlockCompletion({
          appState: "inactive",
          attemptCurrent: guard.isCurrent(attempt),
          resultStatus,
        }),
      ).toBe("defer");
      expect(
        resolveUnlockCompletion({
          appState: "active",
          attemptCurrent: guard.isCurrent(attempt),
          resultStatus,
        }),
      ).toBe(resultStatus === "unlocked" ? "unlock" : "lock");
    }
    guard.invalidate();
    expect(
      resolveUnlockCompletion({
        appState: "active",
        attemptCurrent: guard.isCurrent(attempt),
        resultStatus: "unlocked",
      }),
    ).toBe("ignore");
  });

  it("invalidates a pending biometric result when the app backgrounds", () => {
    const guard = createUnlockAttemptGuard();
    const attempt = guard.begin();

    guard.invalidate();

    expect(guard.isCurrent(attempt)).toBe(false);
  });

  it("keeps only the latest active unlock attempt current", () => {
    const guard = createUnlockAttemptGuard();
    const first = guard.begin();
    const second = guard.begin();

    expect(guard.isCurrent(first)).toBe(false);
    expect(guard.isCurrent(second)).toBe(true);
  });

  it("returns a retryable locked outcome while the launch AppState is unknown", () => {
    expect(
      resolveUnlockCompletion({
        appState: null,
        attemptCurrent: true,
        resultStatus: "locked",
      }),
    ).toBe("lock");
  });
});

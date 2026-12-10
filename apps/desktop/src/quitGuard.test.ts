import { describe, expect, it, vi } from "vitest";
import { askQuitConfirmation, buildQuitConfirmation, evaluateQuitRequest } from "./quitGuard";
import type { LocalHostSnapshot } from "./hostLifecycle";

function snapshot(activeAgentCount: number): LocalHostSnapshot {
  return {
    state: "running",
    ownership: "desktop-owned",
    activeAgentCount,
    attentionRequired: false,
  };
}

describe("desktop quit guard", () => {
  it("refreshes activity before deciding whether quit needs confirmation", async () => {
    let current = snapshot(0);
    const confirm = vi.fn(async () => false);

    await expect(
      evaluateQuitRequest({
        refreshActivity: async () => {
          current = snapshot(2);
        },
        snapshot: () => current,
        confirm,
      }),
    ).resolves.toBe(false);
    expect(confirm).toHaveBeenCalledWith(expect.objectContaining({ activeAgentCount: 2 }));
  });

  it("quits without a prompt when the refreshed host is idle", async () => {
    const confirm = vi.fn(async () => false);
    await expect(
      evaluateQuitRequest({
        refreshActivity: async () => undefined,
        snapshot: () => snapshot(0),
        confirm,
      }),
    ).resolves.toBe(true);
    expect(confirm).not.toHaveBeenCalled();
  });

  it("quits without a prompt when the host only reports a provider that needs sign-in", async () => {
    const confirm = vi.fn(async () => false);
    await expect(
      evaluateQuitRequest({
        refreshActivity: async () => undefined,
        snapshot: () => ({ ...snapshot(0), state: "attention-required", attentionRequired: true }),
        confirm,
      }),
    ).resolves.toBe(true);
    expect(confirm).not.toHaveBeenCalled();
  });

  it("asks before quitting when the desktop could not confirm what the host is running", async () => {
    const confirm = vi.fn(async () => true);
    await evaluateQuitRequest({
      refreshActivity: async () => undefined,
      snapshot: () => ({
        ...snapshot(0),
        state: "attention-required",
        attentionRequired: true,
        activityUnconfirmed: true,
      }),
      confirm,
    });
    expect(confirm).toHaveBeenCalledTimes(1);
  });

  it("keeps a stale session count uncertain when refreshing activity fails", async () => {
    const confirm = vi.fn(async () => false);
    await expect(
      evaluateQuitRequest({
        refreshActivity: async () => {
          throw new Error("Host is unavailable");
        },
        snapshot: () => snapshot(2),
        confirm,
      }),
    ).resolves.toBe(false);
    expect(confirm).toHaveBeenCalledWith(
      expect.objectContaining({ activeAgentCount: 2, activityUnconfirmed: true }),
    );
  });

  it.each([
    [1, "1 provider session is still open."],
    [2, "2 provider sessions are still open."],
  ])("describes %i open sessions without claiming they are running turns", (count, message) => {
    expect(buildQuitConfirmation(snapshot(count))).toEqual({
      title: "Quit Octant?",
      message,
      detail: "Quitting closes these sessions and stops any running work on this local host.",
      buttons: ["Cancel", "Quit and stop work"],
      defaultId: 0,
      cancelId: 0,
    });
  });

  it.each([0, 2])("keeps an unconfirmed count of %i uncertain", (count) => {
    expect(buildQuitConfirmation({ ...snapshot(count), activityUnconfirmed: true })).toMatchObject({
      message: "Active Octant work may be interrupted.",
      detail: "Fully quitting stops the desktop-owned local host and its running work.",
      defaultId: 0,
      cancelId: 0,
    });
  });

  it("offers Move threads first only when another member can take threads, keeping Cancel the default", () => {
    expect(buildQuitConfirmation(snapshot(1), { offerMove: true })).toMatchObject({
      buttons: ["Cancel", "Quit and stop work", "Move threads first…"],
      defaultId: 0,
      cancelId: 0,
    });
    expect(buildQuitConfirmation(snapshot(1), { offerMove: false }).buttons).toEqual([
      "Cancel",
      "Quit and stop work",
    ]);
  });

  describe("asking the window", () => {
    const copy = buildQuitConfirmation(snapshot(1), { offerMove: true });

    it.each([0, 1, 2])(
      "returns the button %i the window reported without a native dialog",
      async (index) => {
        const askNative = vi.fn(async () => 9);
        await expect(
          askQuitConfirmation({
            copy,
            askWindow: async () => ({ status: "answered", index }),
            askNative,
            nativeAllowed: () => true,
          }),
        ).resolves.toBe(index);
        expect(askNative).not.toHaveBeenCalled();
      },
    );

    it("shows the native dialog with the same copy when no window can answer", async () => {
      const askNative = vi.fn(async () => 1);
      await expect(
        askQuitConfirmation({
          copy,
          askWindow: async () => ({ status: "unavailable" }),
          askNative,
          nativeAllowed: () => true,
        }),
      ).resolves.toBe(1);
      expect(askNative).toHaveBeenCalledWith(copy);
    });

    it("falls back to the native dialog when asking the window throws", async () => {
      const askNative = vi.fn(async () => 0);
      await expect(
        askQuitConfirmation({
          copy,
          askWindow: async () => {
            throw new Error("window gone");
          },
          askNative,
          nativeAllowed: () => true,
        }),
      ).resolves.toBe(0);
      expect(askNative).toHaveBeenCalledOnce();
    });

    it("treats a window lost after it showed the question as Cancel, never as a native quit", async () => {
      const askNative = vi.fn(async () => 1);
      await expect(
        askQuitConfirmation({
          copy,
          askWindow: async () => ({ status: "lost" }),
          askNative,
          nativeAllowed: () => true,
        }),
      ).resolves.toBe(copy.cancelId);
      expect(askNative).not.toHaveBeenCalled();
    });

    it("cancels instead of opening a window-less native box while an update or the system is quitting", async () => {
      const askNative = vi.fn(async () => 1);
      await expect(
        askQuitConfirmation({
          copy,
          askWindow: async () => ({ status: "unavailable" }),
          askNative,
          nativeAllowed: () => false,
        }),
      ).resolves.toBe(copy.cancelId);
      expect(askNative).not.toHaveBeenCalled();
    });
  });
});

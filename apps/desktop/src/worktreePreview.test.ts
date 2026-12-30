import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { WorktreePreview, type WorktreeTarget } from "./worktreePreview";
import type { WorktreeBuild, WorktreeSnapshot } from "./worktreeSnapshot";

const snapshot = (generation: string): WorktreeSnapshot => ({ generation, asset: () => undefined });
function setup() {
  let current = true;
  let quitting = false;
  let hostReady = true;
  const watches: Array<{
    notify: (next: WorktreeSnapshot) => void;
    lost: () => void;
    stop: ReturnType<typeof vi.fn>;
  }> = [];
  const close = vi.fn(async () => undefined);
  const load = vi.fn(async () => snapshot("first"));
  const build: WorktreeBuild = {
    directory: "/checkout/apps/web/dist",
    name: "checkout",
    isCurrent: async () => current,
    load,
    close,
    watch: (notify, lost) => {
      const stop = vi.fn();
      watches.push({ notify, lost, stop });
      return stop;
    },
  };
  const choose = vi.fn(async (): Promise<WorktreeBuild | undefined> => build);
  const prepare = vi.fn(async () => true);
  const confirm = vi.fn(async () => true);
  const emergency = vi.fn(async () => false);
  const interrupted = vi.fn(() => false);
  const release = vi.fn();
  const notify = vi.fn();
  const failed = vi.fn();
  const replace = vi.fn(async (old: number, _next: WorktreeTarget | undefined) => old + 1);
  const navigate = vi.fn(
    async (_next: number, _target: WorktreeTarget | undefined): Promise<void> => {},
  );
  const controller = new WorktreePreview(1, {
    canChange: () => !quitting && hostReady,
    choose,
    prepare,
    held: () => true,
    interrupted,
    release,
    confirm,
    emergency,
    replace,
    navigate,
    notify,
    failed,
  });
  return {
    controller,
    choose,
    prepare,
    confirm,
    release,
    replace,
    navigate,
    emergency,
    notify,
    failed,
    watches,
    interrupted,
    hostOffline: () => {
      hostReady = false;
    },
    hostRegistered: () => {
      hostReady = true;
      controller.resume();
    },
    cancelQuit: () => {
      quitting = false;
      controller.resume();
    },
    close,
    load,
    lose: () => {
      current = false;
    },
    quit: () => {
      quitting = true;
    },
  };
}

describe("one logical window across worktree generations", () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });
  afterEach(() => {
    vi.useRealTimers();
  });
  it("does not rotate or keep directory handles after a declined or incompatible source", async () => {
    const h = setup();
    h.choose.mockResolvedValueOnce(undefined);
    await h.controller.select(1);
    h.load.mockRejectedValueOnce(new Error("incompatible"));
    await h.controller.select(1);
    expect(h.prepare).not.toHaveBeenCalled();
    expect(h.failed).toHaveBeenCalledOnce();
    h.prepare.mockResolvedValueOnce(false);
    await h.controller.select(1);
    h.confirm.mockResolvedValueOnce(false);
    await h.controller.select(1);
    expect(h.release).toHaveBeenCalledOnce();
    expect(h.close).toHaveBeenCalledTimes(3);
    expect(h.replace).not.toHaveBeenCalled();
  });
  it("rechecks the pinned folder after a person answers and leaves the bundled UI alone on loss", async () => {
    const h = setup();
    h.confirm.mockImplementationOnce(async () => {
      h.lose();
      return true;
    });
    await h.controller.select(1);
    expect(h.replace).not.toHaveBeenCalled();
    expect(h.close).toHaveBeenCalledOnce();
    expect(h.release).toHaveBeenCalledOnce();
    expect(h.failed).toHaveBeenCalledOnce();
  });
  it("only flags a complete edit until manual reload, then discards late callbacks from retired windows", async () => {
    const h = setup();
    await h.controller.select(1);
    h.controller.ready(2);
    h.watches[0]!.notify(snapshot("edit"));
    expect(h.controller.menu(2)).toMatchObject({
      kind: "preview",
      name: "checkout",
      newBuild: true,
    });
    expect(h.replace).toHaveBeenCalledTimes(1);
    await h.controller.reload(2);
    const [first, second] = h.replace.mock.calls;
    expect(first).toEqual([
      1,
      expect.objectContaining({ snapshot: expect.objectContaining({ generation: "first" }) }),
    ]);
    expect(second).toEqual([
      2,
      expect.objectContaining({ snapshot: expect.objectContaining({ generation: "edit" }) }),
    ]);
    expect(first![1]?.origin).not.toBe(second![1]?.origin);
    h.controller.ready(3);
    h.controller.closed(2);
    h.watches[0]!.lost();
    await h.controller.recover(2);
    await h.controller.restore(2);
    await vi.advanceTimersByTimeAsync(15_000);
    expect(h.replace).toHaveBeenCalledTimes(2);
    expect(h.watches[0]!.stop).toHaveBeenCalledOnce();
    expect(h.close).not.toHaveBeenCalled();
    await h.controller.restore(3);
    expect(h.replace).toHaveBeenLastCalledWith(3, undefined);
    expect(h.close).toHaveBeenCalledOnce();
    expect(h.controller.menu(4)).toMatchObject({ kind: "bundled" });
  });
  it("starts the watchdog before navigation, ignores stale readiness and never loops on failed restore", async () => {
    const h = setup();
    h.navigate
      .mockImplementationOnce(() => new Promise(() => {}))
      .mockRejectedValueOnce(new Error("bundle failed"));
    await h.controller.select(1);
    h.controller.ready(1);
    await vi.advanceTimersByTimeAsync(9_999);
    expect(h.replace).toHaveBeenCalledOnce();
    await vi.advanceTimersByTimeAsync(1);
    expect(h.replace).toHaveBeenLastCalledWith(2, undefined);
    await vi.advanceTimersByTimeAsync(60_000);
    expect(h.replace).toHaveBeenCalledTimes(2);
    expect(h.failed).toHaveBeenCalledOnce();
    expect(h.close).toHaveBeenCalledOnce();
  });
  it("recovers once on source replacement, a load failure or crash, without asking the failed renderer", async () => {
    const h = setup();
    await h.controller.select(1);
    h.watches[0]!.lost();
    await Promise.all([h.controller.recover(2), h.controller.recover(2)]);
    await vi.advanceTimersByTimeAsync(0);
    expect(h.prepare).toHaveBeenCalledOnce();
    expect(h.replace).toHaveBeenCalledTimes(2);
    h.navigate.mockRejectedValueOnce(new Error("missing entry"));
    await h.controller.select(3);
    await vi.advanceTimersByTimeAsync(0);
    expect(h.replace).toHaveBeenLastCalledWith(4, undefined);
    expect(h.replace).toHaveBeenCalledTimes(4);
  });
  it("lets a native restore escape an unanswered save prompt only after explicit confirmation", async () => {
    const h = setup();
    await h.controller.select(1);
    h.controller.ready(2);
    const waiting = Promise.withResolvers<boolean>();
    h.prepare.mockImplementationOnce(() => waiting.promise);
    const reload = h.controller.reload(2);
    await vi.advanceTimersByTimeAsync(0);
    await h.controller.restore(2);
    expect(h.emergency).toHaveBeenCalledOnce();
    expect(h.replace).toHaveBeenCalledOnce();
    h.emergency.mockResolvedValueOnce(true);
    await h.controller.restore(2);
    waiting.resolve(true);
    await reload;
    expect(h.replace).toHaveBeenCalledTimes(2);
    expect(h.replace).toHaveBeenLastCalledWith(2, undefined);
  });
  it("keeps the old page and unlocks it if host admission fails", async () => {
    const h = setup();
    h.replace.mockRejectedValueOnce(new Error("refused"));
    await h.controller.select(1);
    expect(h.controller.menu(1)?.kind).toBe("bundled");
    expect(h.release).toHaveBeenCalledOnce();
    expect(h.navigate).not.toHaveBeenCalled();
    expect(h.close).toHaveBeenCalledOnce();
  });
  it("defers a source loss until another window cancels quit and restores exactly once", async () => {
    const h = setup();
    await h.controller.select(1);
    h.quit();
    h.watches[0]?.lost();
    await vi.advanceTimersByTimeAsync(15_000);
    expect(h.replace).toHaveBeenCalledOnce();
    h.cancelQuit();
    await vi.advanceTimersByTimeAsync(0);
    h.cancelQuit();
    expect(h.replace).toHaveBeenCalledTimes(2);
    expect(h.replace).toHaveBeenLastCalledWith(2, undefined);
  });
  it("retains a failure if the host restarts during recovery and resumes exactly once", async () => {
    const h = setup();
    await h.controller.select(1);
    h.controller.ready(2);
    h.replace.mockImplementationOnce(async () => {
      h.hostOffline();
      throw new Error("host unavailable");
    });
    await h.controller.recover(2);
    expect(h.controller.previewing).toBe(true);
    expect(h.failed).not.toHaveBeenCalled();
    h.hostRegistered();
    await vi.advanceTimersByTimeAsync(0);
    h.hostRegistered();
    expect(h.replace).toHaveBeenCalledTimes(3);
    expect(h.controller.previewing).toBe(false);
    expect(h.close).toHaveBeenCalledOnce();
  });
  it("can cancel a stuck window-close question without treating its silence as consent", async () => {
    const h = setup();
    await h.controller.select(1);
    h.interrupted.mockReturnValue(true);
    h.quit();
    h.emergency.mockRejectedValueOnce(new Error("window closing"));
    await h.controller.restore(2);
    expect(h.release).not.toHaveBeenCalled();
    await h.controller.restore(2);
    expect(h.release).not.toHaveBeenCalled();
    h.emergency.mockResolvedValueOnce(true);
    await h.controller.restore(2);
    expect(h.release).toHaveBeenCalledWith(2);
    expect(h.replace).toHaveBeenCalledOnce();
    h.cancelQuit();
    await vi.advanceTimersByTimeAsync(0);
    expect(h.replace).toHaveBeenLastCalledWith(2, undefined);
  });
  it("never reopens during quit or after close, even if a prompt resolves late", async () => {
    const h = setup();
    h.confirm.mockImplementationOnce(async () => {
      h.quit();
      return true;
    });
    await h.controller.select(1);
    expect(h.replace).not.toHaveBeenCalled();
    expect(h.close).toHaveBeenCalledOnce();

    const active = setup();
    await active.controller.select(1);
    active.quit();
    active.controller.closed(2);
    active.watches[0]!.lost();
    await vi.advanceTimersByTimeAsync(20_000);
    expect(active.replace).toHaveBeenCalledOnce();
    expect(active.close).toHaveBeenCalledOnce();
    expect(active.watches[0]!.stop).toHaveBeenCalledOnce();
  });
});

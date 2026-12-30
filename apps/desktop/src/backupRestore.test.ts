import { describe, expect, it, vi } from "vitest";
import { createBackupRestoreControl } from "./backupRestore";
import { decodeBackupRestoreOutcome, decodeBackupRestoreState } from "./backupRestoreBridge";
import type { HostRecoveryOutcome } from "./hostRecovery";

const repaired: HostRecoveryOutcome = { status: "repaired", message: "" };

function control(
  overrides: {
    readonly ownership?: "desktop-owned" | "managed";
    readonly stopHost?: () => Promise<void>;
    readonly startHost?: () => Promise<void>;
    readonly restore?: () => Promise<HostRecoveryOutcome>;
  } = {},
) {
  const calls: string[] = [];
  const step = (name: string, run?: () => Promise<void>) => async () => {
    calls.push(name);
    await run?.();
  };
  const restore = overrides.restore ?? (async () => repaired);
  return {
    calls,
    control: createBackupRestoreControl({
      snapshot: () => ({ ownership: overrides.ownership ?? "desktop-owned" }),
      workInFlight: async () => ({ activeAgentCount: 2, activityUnconfirmed: false }),
      stopHost: step("stop", overrides.stopHost),
      startHost: step("start", overrides.startHost),
      restore: () => {
        calls.push("restore");
        return restore();
      },
      reloadWindows: () => calls.push("reload"),
    }),
  };
}
const refuse = async () => {
  throw new Error("no");
};

describe("putting a backup back from Settings", () => {
  it("stops the host, puts the backup back, starts the host and then reloads the windows", async () => {
    const { calls, control: backups } = control();
    expect(await backups.state()).toEqual({
      status: "available",
      activeAgentCount: 2,
      activityUnconfirmed: false,
    });
    expect(await backups.restore()).toEqual({ kind: "restored" });
    expect(calls).toEqual(["stop", "restore", "start", "reload"]);
  });

  it("never touches a host another app or the background service runs", async () => {
    const { calls, control: backups } = control({ ownership: "managed" });
    expect(await backups.state()).toEqual({ status: "managed" });
    expect(await backups.restore()).toMatchObject({ kind: "refused" });
    expect(calls).toEqual([]);
  });

  it("restores nothing while the host still runs", async () => {
    const { calls, control: backups } = control({ stopHost: refuse });
    expect(await backups.restore()).toEqual({ kind: "failed", stage: "stop-host" });
    expect(calls).toEqual(["stop"]);
  });

  it("starts the host again when the backup is refused, and says why", async () => {
    const message = "The Octant backup could not be verified.";
    const { calls, control: backups } = control({
      restore: async () => ({ status: "refused", message }),
    });
    expect(await backups.restore()).toEqual({ kind: "refused", message });
    expect(calls).toEqual(["stop", "restore", "start"]);
  });

  it("tells a host that did not start after a restore from one that lost nothing", async () => {
    expect(await control({ startHost: refuse }).control.restore()).toEqual({
      kind: "failed",
      stage: "start-host",
    });
    expect(await control({ startHost: refuse, restore: refuse }).control.restore()).toEqual({
      kind: "failed",
      stage: "start-host-unchanged",
    });
  });

  it("runs one restore at a time", async () => {
    let finish = (_: HostRecoveryOutcome) => {};
    const restore = vi.fn(() => new Promise<HostRecoveryOutcome>((resolve) => (finish = resolve)));
    const { control: backups } = control({ restore });
    const first = backups.restore();
    await vi.waitFor(() => expect(restore).toHaveBeenCalledOnce());
    expect(await backups.restore()).toMatchObject({ kind: "refused" });
    finish(repaired);
    expect(await first).toEqual({ kind: "restored" });
  });
});

describe("the answers a window reads", () => {
  it("passes each answer on whole and refuses any other", () => {
    for (const state of [
      { status: "unsupported" },
      { status: "managed" },
      { status: "available", activeAgentCount: 1, activityUnconfirmed: true },
    ])
      expect(decodeBackupRestoreState(state)).toEqual(state);
    for (const outcome of [
      { kind: "restored" },
      { kind: "refused", message: "Why" },
      { kind: "failed", stage: "stop-host" },
      { kind: "failed", stage: "start-host" },
      { kind: "failed", stage: "start-host-unchanged" },
    ])
      expect(decodeBackupRestoreOutcome(outcome)).toEqual(outcome);
    expect(() => decodeBackupRestoreState({ status: "available" })).toThrow();
    expect(() => decodeBackupRestoreOutcome({ kind: "failed", stage: "toString" })).toThrow();
  });
});

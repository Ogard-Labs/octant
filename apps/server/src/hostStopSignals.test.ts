import { EventEmitter } from "node:events";
import { describe, expect, it, vi } from "vitest";
import { installHostStopSignals } from "./hostStopSignals";

describe("host shutdown", () => {
  it("handles SIGTERM from both a legacy Linux unit and the supervisor while draining", () => {
    const source = Object.assign(new EventEmitter(), { platform: "linux" as const });
    const controller = new AbortController();
    const shutdown = vi.fn();
    controller.signal.addEventListener("abort", shutdown);
    const uninstall = installHostStopSignals(source, "service", () => controller.abort());

    expect(source.emit("SIGTERM")).toBe(true);
    expect(source.emit("SIGTERM")).toBe(true);
    expect(shutdown).toHaveBeenCalledOnce();
    uninstall();
    expect(source.emit("SIGTERM")).toBe(false);
    expect(source.emit("SIGINT")).toBe(false);
  });

  it.each([
    ["linux", "foreground"],
    ["linux", "desktop"],
    ["darwin", "service"],
  ] as const)("keeps one-shot signals for a %s %s host", (platform, mode) => {
    const source = Object.assign(new EventEmitter(), { platform });
    const uninstall = installHostStopSignals(source, mode, () => undefined);
    expect(source.emit("SIGTERM")).toBe(true);
    expect(source.emit("SIGTERM")).toBe(false);
    expect(source.emit("SIGINT")).toBe(true);
    expect(source.emit("SIGINT")).toBe(false);
    uninstall();
  });
});

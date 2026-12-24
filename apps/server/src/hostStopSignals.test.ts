import { EventEmitter } from "node:events";
import { describe, expect, it, vi } from "vitest";
import { installHostStopSignals } from "./hostStopSignals";

describe("host shutdown", () => {
  it("still handles a forwarded SIGTERM after a Linux service owner stops and releases ownership", () => {
    const source = Object.assign(new EventEmitter(), { platform: "linux" as const });
    const controller = new AbortController();
    const shutdown = vi.fn();
    controller.signal.addEventListener("abort", shutdown);
    const stop = () => controller.abort();
    const finish = installHostStopSignals(source, "service", stop);

    stop();
    finish(controller.signal.aborted);
    expect(source.emit("SIGTERM")).toBe(true);
    expect(shutdown).toHaveBeenCalledOnce();
    expect(source.emit("SIGINT")).toBe(false);
  });

  it("handles SIGTERM from both a legacy Linux unit and the supervisor while draining", () => {
    const source = Object.assign(new EventEmitter(), { platform: "linux" as const });
    const controller = new AbortController();
    const shutdown = vi.fn();
    controller.signal.addEventListener("abort", shutdown);
    const finish = installHostStopSignals(source, "service", () => controller.abort());

    expect(source.emit("SIGTERM")).toBe(true);
    expect(source.emit("SIGTERM")).toBe(true);
    expect(shutdown).toHaveBeenCalledOnce();
    finish(controller.signal.aborted);
    expect(source.emit("SIGTERM")).toBe(true);
    expect(shutdown).toHaveBeenCalledOnce();
  });

  it("removes the Linux service handlers when no stop was requested", () => {
    const source = Object.assign(new EventEmitter(), { platform: "linux" as const });
    const finish = installHostStopSignals(source, "service", () => undefined);
    finish(false);
    expect(source.emit("SIGTERM")).toBe(false);
    expect(source.emit("SIGINT")).toBe(false);
  });

  it.each([
    ["linux", "foreground"],
    ["linux", "desktop"],
    ["darwin", "service"],
  ] as const)("keeps one-shot signals for a %s %s host", (platform, mode) => {
    const source = Object.assign(new EventEmitter(), { platform });
    const finish = installHostStopSignals(source, mode, () => undefined);
    expect(source.emit("SIGTERM")).toBe(true);
    expect(source.emit("SIGTERM")).toBe(false);
    expect(source.emit("SIGINT")).toBe(true);
    expect(source.emit("SIGINT")).toBe(false);
    finish(true);
  });
});

import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { observeCanvasPage, waitForPageStart } from "./canvas-prototype-observation";

beforeEach(() => {
  vi.useFakeTimers();
});

afterEach(() => {
  vi.useRealTimers();
});

function recording() {
  return { bridge: [{ type: "size" }], frames: { count: 0 }, closed: false };
}

it.each(["heartbeat", "paint"])(
  "preserves the full watch after a slow start with %s first",
  async (first) => {
    const page = recording();
    const done = vi.fn();
    const result = observeCanvasPage(page, 9000).then(done);
    if (first === "heartbeat") page.bridge.push({ type: "heartbeat" });
    else page.frames.count++;
    await vi.advanceTimersByTimeAsync(25_000);
    expect(done).not.toHaveBeenCalled();

    if (first === "heartbeat") page.frames.count++;
    else page.bridge.push({ type: "heartbeat" });
    await vi.advanceTimersByTimeAsync(8999);
    expect(done).not.toHaveBeenCalled();
    await vi.runAllTimersAsync();
    await result;
    expect(done).toHaveBeenCalledWith("observed");
  },
);

it.each(["heartbeat", "paint", "both"])("times out when missing %s", async (missing) => {
  const page = recording();
  if (missing === "paint") page.bridge.push({ type: "heartbeat" });
  if (missing === "heartbeat") page.frames.count++;
  const result = observeCanvasPage(page, 9000);
  await vi.advanceTimersByTimeAsync(30_000);
  await expect(result).resolves.toBe("startup-timeout");
  expect(vi.getTimerCount()).toBe(0);
});

it.each(["startup", "observation"])("fails if the page closes during %s", async (phase) => {
  const page = recording();
  if (phase === "observation") {
    page.bridge.push({ type: "heartbeat" });
    page.frames.count++;
  }
  const result = observeCanvasPage(page, 9000);
  await vi.advanceTimersByTimeAsync(100);
  page.closed = true;
  await vi.runAllTimersAsync();
  await expect(result).resolves.toBe("closed");
});

it.each(["pointer", "control"])(
  "waits for the %s heartbeat without requiring a frame",
  async (mode) => {
    const page = recording();
    const done = vi.fn();
    const read = mode === "pointer" ? () => page.bridge : async () => page.bridge;
    const result = waitForPageStart(read).then(done);
    await vi.advanceTimersByTimeAsync(10_000);
    expect(done).not.toHaveBeenCalled();
    page.bridge.push({ type: "heartbeat" });
    await vi.advanceTimersByTimeAsync(50);
    expect(done).toHaveBeenCalledWith("ready");
    await result;
  },
);

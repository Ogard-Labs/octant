import { afterEach, expect, it, vi } from "vitest";
import { MoveCheckpoints } from "./moveCheckpoints";

afterEach(() => vi.useRealTimers());

it("waits five minutes for file changes even when a turn ends just before a scheduled check", async () => {
  vi.useFakeTimers();
  let files = "initial";
  const send = vi.fn(async () => ({ digest: files }));
  const scheduler = new MoveCheckpoints({
    target: () => "desktop",
    fingerprint: async () => files,
    send,
  });
  await vi.advanceTimersByTimeAsync(289_000);
  scheduler.ended({ mode: "code", threadId: "code" });
  await vi.advanceTimersByTimeAsync(10_000);
  expect(send).toHaveBeenCalledOnce();
  files = "edited";
  await vi.advanceTimersByTimeAsync(299_999);
  expect(send).toHaveBeenCalledOnce();
  await vi.advanceTimersByTimeAsync(1);
  expect(send).toHaveBeenCalledTimes(2);
  files = "another edit";
  await vi.advanceTimersByTimeAsync(1_000);
  expect(send).toHaveBeenCalledTimes(2);
  scheduler.ended({ mode: "code", threadId: "code" });
  await vi.advanceTimersByTimeAsync(10_000);
  expect(send).toHaveBeenCalledTimes(3);
  scheduler.close();
});

it("debounces turn ends, skips Chat, and rechecks changed files only every five minutes", async () => {
  vi.useFakeTimers();
  const fingerprint = vi.fn(async () => "one");
  const send = vi.fn(async () => ({ digest: "sum" }));
  const scheduler = new MoveCheckpoints({ target: () => "desktop", fingerprint, send });
  scheduler.ended({ mode: "chat", threadId: "chat" });
  scheduler.ended({ mode: "code", threadId: "code" });
  scheduler.ended({ mode: "code", threadId: "code" });
  await vi.advanceTimersByTimeAsync(9_999);
  expect(send).not.toHaveBeenCalled();
  await vi.advanceTimersByTimeAsync(1);
  expect(send).toHaveBeenCalledExactlyOnceWith("code", "desktop", undefined, expect.any(Function));
  await vi.advanceTimersByTimeAsync(300_000);
  expect(send).toHaveBeenCalledOnce();
  fingerprint.mockResolvedValue("two");
  await vi.advanceTimersByTimeAsync(300_000);
  expect(send).toHaveBeenCalledTimes(2);
  expect(send).toHaveBeenLastCalledWith("code", "desktop", "sum", expect.any(Function));
  scheduler.close();
  await vi.advanceTimersByTimeAsync(300_000);
  expect(send).toHaveBeenCalledTimes(2);
});

it("skips busy threads, retries a failed send on the next tick and stops after seven days", async () => {
  vi.useFakeTimers();
  let busy = true;
  let enabled = false;
  const fingerprint = vi.fn(async () => (busy ? undefined : "one"));
  const send = vi
    .fn(async (): Promise<{ digest: string } | undefined> => ({ digest: "sum" }))
    .mockResolvedValueOnce(undefined);
  const scheduler = new MoveCheckpoints({
    target: () => (enabled ? "desktop" : undefined),
    fingerprint,
    send,
  });
  scheduler.ended({ mode: "work", threadId: "off" });
  enabled = true;
  scheduler.ended({ mode: "work", threadId: "work" });
  await vi.advanceTimersByTimeAsync(10_000);
  expect(send).not.toHaveBeenCalled();
  busy = false;
  await vi.advanceTimersByTimeAsync(300_000);
  expect(send).toHaveBeenCalledOnce();
  await vi.advanceTimersByTimeAsync(300_000);
  expect(send).toHaveBeenCalledTimes(2);
  vi.setSystemTime(Date.now() + 7 * 86_400_000);
  await vi.advanceTimersByTimeAsync(300_000);
  expect(fingerprint).toHaveBeenCalledTimes(3);
  scheduler.close();
});

it("resends after a link edit and forgets candidates across a revocation", async () => {
  vi.useFakeTimers();
  let enabled = true;
  const send = vi.fn(async () => ({ digest: "unchanged" }));
  const scheduler = new MoveCheckpoints({
    target: () => (enabled ? "desktop" : undefined),
    fingerprint: async () => "same",
    send,
  });
  scheduler.ended({ mode: "work", threadId: "one" });
  await vi.advanceTimersByTimeAsync(10_000);
  scheduler.linkChanged("desktop");
  await vi.advanceTimersByTimeAsync(300_000);
  expect(send).toHaveBeenCalledTimes(2);
  expect(send).toHaveBeenLastCalledWith("one", "desktop", undefined, expect.any(Function));
  scheduler.ended({ mode: "work", threadId: "two" });
  enabled = false;
  scheduler.linkChanged("desktop");
  enabled = true;
  scheduler.linkChanged("desktop");
  await vi.advanceTimersByTimeAsync(300_000);
  expect(send).toHaveBeenCalledTimes(2);
  scheduler.close();
});

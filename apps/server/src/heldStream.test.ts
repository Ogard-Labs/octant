import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { readsWithin } from "./heldStream";

beforeEach(() => {
  vi.useFakeTimers();
});
afterEach(() => {
  vi.useRealTimers();
});

it("waits on for the read it already made, and listens to it once", async () => {
  let bring: (result: IteratorResult<string>) => void = () => undefined;
  const reads: Array<Promise<IteratorResult<string>>> = [];
  const next = vi.fn(() => {
    const read = new Promise<IteratorResult<string>>((resolve) => {
      bring = resolve;
    });
    reads.push(read);
    vi.spyOn(read, "then");
    return read;
  });
  const read = readsWithin({ next }, new AbortController().signal);

  const quiet = async () => {
    const waited = read(5_000);
    await vi.advanceTimersByTimeAsync(5_000);
    await expect(waited).resolves.toBeUndefined();
  };
  await quiet();
  // The mock listens to what it answered with too.
  const listened = vi.mocked(reads[0]!.then).mock.calls.length;
  for (let line = 0; line < 20; line += 1) await quiet();
  expect(next).toHaveBeenCalledOnce();
  expect(reads[0]!.then).toHaveBeenCalledTimes(listened);

  // What arrives between two waits is not lost either.
  bring({ done: false, value: "word" });
  await vi.advanceTimersByTimeAsync(0);
  await expect(read(5_000)).resolves.toEqual({ done: false, value: "word" });
  const last = read(5_000);
  bring({ done: true, value: undefined });
  await expect(last).resolves.toMatchObject({ done: true });
  expect(vi.getTimerCount()).toBe(0);
});

it("passes a failed read on, and stops waiting when the reader leaves", async () => {
  const failed = readsWithin(
    { next: () => Promise.reject(new Error("gone")) },
    new AbortController().signal,
  );
  await expect(failed(5_000)).rejects.toThrow("gone");

  const left = new AbortController();
  const read = readsWithin({ next: () => new Promise<never>(() => undefined) }, left.signal);
  const waited = read(5_000);
  left.abort();
  await expect(waited).resolves.toBeUndefined();
  await expect(read(5_000)).resolves.toBeUndefined();
  expect(vi.getTimerCount()).toBe(0);
});

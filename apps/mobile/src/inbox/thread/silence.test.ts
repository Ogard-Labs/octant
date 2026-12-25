import { describe, expect, it, vi } from "vitest";
import { orSilent, SILENT_THREAD_READ_MS } from "./silence";

describe("a thread read that hears nothing", () => {
  it("is reported silent at the limit and otherwise answers or fails as it did", async () => {
    vi.useFakeTimers();
    try {
      await expect(orSilent(Promise.resolve("read"), "silent")).resolves.toBe("read");
      await expect(orSilent(Promise.reject(new Error("refused")), "silent")).rejects.toThrow(
        "refused",
      );
      const answers: string[] = [];
      void orSilent(new Promise<string>(() => undefined), "silent").then((answer) =>
        answers.push(answer),
      );
      await vi.advanceTimersByTimeAsync(SILENT_THREAD_READ_MS - 1);
      expect(answers).toEqual([]);
      await vi.advanceTimersByTimeAsync(1);
      expect(answers).toEqual(["silent"]);
    } finally {
      vi.useRealTimers();
    }
  });
});

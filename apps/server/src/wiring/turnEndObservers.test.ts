import { describe, expect, it, vi } from "vitest";

import type { NativeHarnessTurnScope } from "../harness/nativeHarnessTurnObserver";
import type { TurnEndSummary } from "../metrics/turnEnd";
import { createTurnEndObservers } from "./turnEndObservers";

describe("a turn's end", () => {
  for (const mode of ["chat", "work", "code"] as const) {
    const scope = {
      threadId: `thread-${mode}`,
      mode,
      providerInstanceId: "provider" as never,
      modelId: "model" as never,
    } satisfies NativeHarnessTurnScope;

    it(`reaches every-end observers of a ${mode} turn that ended with no summary, and no summary reader`, () => {
      const observers = createTurnEndObservers();
      const everyEnd = vi.fn();
      const summarized = vi.fn();
      const withSummary = vi.fn();
      observers.observeEveryEnd(everyEnd);
      observers.observeSummarizedEnd(summarized);

      observers.ended(scope, undefined, withSummary);

      expect(everyEnd).toHaveBeenCalledWith(scope);
      expect(withSummary).not.toHaveBeenCalled();
      expect(summarized).not.toHaveBeenCalled();
    });

    it(`reaches every-end observers of a ${mode} turn with a summary before its summary readers`, () => {
      const observers = createTurnEndObservers();
      const heard: string[] = [];
      const turn = { endedAt: "2026-12-09T10:00:00.000Z" } as TurnEndSummary;
      observers.observeEveryEnd(() => heard.push("every end"));
      observers.observeSummarizedEnd((_scope, summary) => heard.push(`summary ${summary.endedAt}`));

      observers.ended(scope, turn, () => heard.push("harness"));

      expect(heard).toEqual(["every end", "harness", `summary ${turn.endedAt}`]);
    });
  }

  it("reaches the rest when one observer throws, and stops reaching one that left", () => {
    const observers = createTurnEndObservers();
    const failing = vi.fn(() => {
      throw new Error("refused");
    });
    const later = vi.fn();
    const left = vi.fn();
    observers.observeSummarizedEnd(failing);
    observers.observeSummarizedEnd(later);
    observers.observeSummarizedEnd(left)();
    const scope = {
      threadId: "thread",
      mode: "work",
      providerInstanceId: "provider" as never,
      modelId: "model" as never,
    } satisfies NativeHarnessTurnScope;

    observers.ended(scope, { endedAt: "2026-12-09T10:00:00.000Z" } as TurnEndSummary, () => {});

    expect(later).toHaveBeenCalledOnce();
    expect(left).not.toHaveBeenCalled();
  });
});

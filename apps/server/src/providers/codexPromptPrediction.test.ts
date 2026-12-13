import { describe, expect, it, vi } from "vitest";
import { codexPromptPrediction } from "./codexPromptPrediction";
import { decodeCodexServerMessage, type CodexServerNotification } from "./codexProtocol";
import type { CodexRpcClient } from "./codexRpcClient";

const source = { threadId: "thread-a", sourceTurnId: "turn-a" };

function fixture(refuse = false) {
  const controller = new AbortController();
  const listeners = new Set<(message: CodexServerNotification) => void>();
  const requests = vi.fn();
  const rpc: Pick<CodexRpcClient, "request" | "onNotification"> = {
    request: async (method, params, decode) => {
      requests(method, params);
      if (refuse) throw new Error("Unsupported request");
      return decode({});
    },
    onNotification: (listener) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
  };
  const emit = (result: unknown, ids = source) => {
    const event = decodeCodexServerMessage({
      method: "thread/prediction/updated",
      params: { ...ids, result },
    });
    if (event.kind === "notification") for (const notify of listeners) notify(event);
  };
  return { controller, emit, listeners, requests, rpc };
}

describe("Codex prompt predictions", () => {
  it("accepts only the correct thread and source turn, once", async () => {
    const f = fixture();
    const prediction = codexPromptPrediction(f.rpc, source, f.controller.signal);
    expect(f.requests).toHaveBeenCalledWith("thread/prediction/request", source);
    const other = { type: "completed", text: "old" };
    f.emit(other, { ...source, threadId: "thread-b" });
    f.emit(other, { ...source, sourceTurnId: "turn-b" });
    f.emit({ type: "completed", text: 7 });
    expect(f.listeners.size).toBe(1);
    f.emit({ type: "completed", text: "new" });
    f.emit(other);
    expect(await prediction).toBe("new");
    expect(f.listeners.size).toBe(0);
  });

  it.each([{ type: "failed" }, { type: "completed", text: null }])(
    "treats an empty or failed update as no prediction",
    async (result) => {
      const f = fixture();
      const prediction = codexPromptPrediction(f.rpc, source, f.controller.signal);
      f.emit(result);
      expect(await prediction).toBeUndefined();
      expect(f.listeners.size).toBe(0);
    },
  );

  it("removes the listener on cancellation or an unsupported method", async () => {
    const f = fixture();
    const prediction = codexPromptPrediction(f.rpc, source, f.controller.signal);
    f.controller.abort();
    expect(await prediction).toBeUndefined();
    expect(f.listeners.size).toBe(0);
    expect(await codexPromptPrediction(f.rpc, source, f.controller.signal)).toBeUndefined();
    expect(f.requests).toHaveBeenCalledOnce();
    const unsupported = fixture(true);
    expect(
      await codexPromptPrediction(unsupported.rpc, source, unsupported.controller.signal),
    ).toBeUndefined();
    expect(unsupported.listeners.size).toBe(0);
  });
});

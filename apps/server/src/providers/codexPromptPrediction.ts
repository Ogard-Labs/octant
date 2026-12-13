import type { CodexRpcClient } from "./codexRpcClient";

/** The RPC acknowledges the request. The prediction arrives separately on the shared connection. */
export function codexPromptPrediction(
  rpc: Pick<CodexRpcClient, "request" | "onNotification">,
  source: { readonly threadId: string; readonly sourceTurnId: string },
  signal: AbortSignal,
): Promise<string | undefined> {
  if (signal.aborted) return Promise.resolve(undefined);
  return new Promise((resolve) => {
    const finish = (text?: string) => {
      unsubscribe();
      signal.removeEventListener("abort", abort);
      resolve(text);
    };
    const abort = () => finish();
    const unsubscribe = rpc.onNotification((notification) => {
      if (notification.method !== "thread/prediction/updated") return;
      const { threadId, sourceTurnId, result } = notification.params;
      if (threadId !== source.threadId || sourceTurnId !== source.sourceTurnId) return;
      finish(result.type === "completed" ? (result.text ?? undefined) : undefined);
    });
    signal.addEventListener("abort", abort, { once: true });
    void rpc.request("thread/prediction/request", source, () => undefined).catch(abort);
  });
}

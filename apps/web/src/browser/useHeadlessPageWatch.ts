import { useEffect, useState } from "react";
import type { PairedBrowserControlClient } from "@octant/client-runtime";

// A refused or dropped watch is tried again after this long; the still
// picture the pane polls for stands in meanwhile.
const WATCH_RETRY_MS = 5_000;

/**
 * The live picture of the thread's headless page while the pane is visible,
 * as a JPEG data URL. Undefined while no watch is open, the picture is
 * withheld, or the watch dropped: the caller shows its still picture then.
 * Watching holds nothing, so the agent keeps acting on the page.
 */
export function useHeadlessPageWatch(
  client: PairedBrowserControlClient | undefined,
  threadId: string | undefined,
  contextId: string | undefined,
  enabled: boolean,
): string | undefined {
  // Kept with its page: a thread holds several, and the last picture of one
  // must not be drawn as another's while its own watch opens.
  const [frame, setFrame] = useState<{
    readonly contextId: string | undefined;
    readonly dataUrl: string;
  }>();
  const [visible, setVisible] = useState(() => document.visibilityState !== "hidden");
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    const update = () => setVisible(document.visibilityState !== "hidden");
    document.addEventListener("visibilitychange", update);
    return () => document.removeEventListener("visibilitychange", update);
  }, []);
  const watching = enabled && visible && client !== undefined && threadId !== undefined;
  useEffect(() => {
    setFrame(undefined);
    if (!watching) return;
    const controller = new AbortController();
    let retry: ReturnType<typeof setTimeout> | undefined;
    void client
      .watch({
        threadId,
        ...(contextId === undefined ? {} : { contextId }),
        signal: controller.signal,
        onEvent: (event) =>
          setFrame(
            event.kind === "frame"
              ? { contextId, dataUrl: `data:image/jpeg;base64,${event.jpegBase64}` }
              : undefined,
          ),
      })
      .catch(() => undefined)
      .then(() => {
        if (controller.signal.aborted) return;
        setFrame(undefined);
        retry = setTimeout(() => setAttempt((value) => value + 1), WATCH_RETRY_MS);
      });
    return () => {
      controller.abort();
      if (retry !== undefined) clearTimeout(retry);
    };
  }, [attempt, client, contextId, threadId, watching]);
  return frame !== undefined && frame.contextId === contextId ? frame.dataUrl : undefined;
}

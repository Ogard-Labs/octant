export const sleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

export type CanvasObservation = "observed" | "startup-timeout" | "closed";

interface Recording {
  readonly bridge: ReadonlyArray<{ readonly type?: string }>;
  readonly frames: { readonly count: number };
  readonly closed: boolean;
}

// An accepted open only queues work in the host. A frame can precede the page
// script and a heartbeat can precede paint. Give the page its full watch period
// once both have happened, within the parent probe's 60-second deadline.
export async function observeCanvasPage(
  recording: Recording,
  watchMs: number,
): Promise<CanvasObservation> {
  const deadline = performance.now() + 15_000;
  while (performance.now() < deadline) {
    if (recording.closed) return "closed";
    if (
      recording.frames.count > 0 &&
      recording.bridge.some((message) => message.type === "heartbeat")
    ) {
      await sleep(watchMs);
      return recording.closed ? "closed" : "observed";
    }
    await sleep(50);
  }
  return "startup-timeout";
}

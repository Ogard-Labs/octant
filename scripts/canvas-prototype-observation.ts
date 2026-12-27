export const sleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

// A busy CI Mac can take longer to start a page than the nine-second watch.
const START_MS = 30_000;
type Bridge = ReadonlyArray<{ readonly type?: string }>;
type PageStart = "ready" | "startup-timeout" | "closed";
export type CanvasObservation = "observed" | "startup-timeout" | "closed";

interface Surface {
  readonly frames: { readonly count: number };
  readonly closed: boolean;
}

// The pointer and control probes wait for a heartbeat. Containment also
// requires a frame. The two signals can arrive in either order and share
// one deadline so a slow start cannot consume the observation period.
export async function waitForPageStart(
  bridge: () => Bridge | Promise<Bridge>,
  surface?: Surface,
): Promise<PageStart> {
  const deadline = performance.now() + START_MS;
  while (performance.now() < deadline) {
    if (surface?.closed) return "closed";
    if (
      (surface === undefined || surface.frames.count > 0) &&
      (await bridge()).some((message) => message.type === "heartbeat")
    ) {
      return "ready";
    }
    await sleep(50);
  }
  return "startup-timeout";
}

export async function observeCanvasPage(
  recording: Surface & { readonly bridge: Bridge },
  watchMs: number,
): Promise<CanvasObservation> {
  const start = await waitForPageStart(() => recording.bridge, recording);
  if (start !== "ready") return start;
  await sleep(watchMs);
  return recording.closed ? "closed" : "observed";
}

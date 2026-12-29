/**
 * Local, opt-in interaction marks. They never leave the machine and do not
 * run unless `OCTANT_PERF_TRACE=1` is set on the process or
 * `globalThis.__OCTANT_PERF_TRACE` is true. Layers distinguish host/server
 * work from renderer work from native-window work from provider/network time
 * without shipping product telemetry.
 *
 * Each mark is also written as one `octant-perf <layer>:<name> <epoch-ms>`
 * console line so the desktop host — which keeps its own marks on stderr for
 * the packaged launch benchmark — can relay renderer marks the same way. In a
 * browser the line only reaches the page's own console.
 */
export type InteractionLayer = "host" | "server" | "renderer" | "native-window" | "provider";

export interface InteractionMark {
  readonly layer: InteractionLayer;
  readonly name: string;
  readonly at: number;
  readonly threadId?: string;
}

interface InteractionTraceHolder {
  __OCTANT_PERF_TRACE?: boolean;
  __OCTANT_PERF_MARKS?: InteractionMark[];
  __OCTANT_THREAD_SWITCH_GEN?: number;
  __OCTANT_THREAD_SWITCH_CANCEL?: (() => void) | undefined;
}

function holder(): InteractionTraceHolder {
  return globalThis as InteractionTraceHolder;
}

function isEnabled(): boolean {
  if (holder().__OCTANT_PERF_TRACE === true) return true;
  try {
    return typeof process !== "undefined" && process.env.OCTANT_PERF_TRACE === "1";
  } catch {
    return false;
  }
}

export function markInteraction(layer: InteractionLayer, name: string, threadId?: string): void {
  if (!isEnabled()) return;
  const at = performance.now();
  const mark: InteractionMark =
    threadId === undefined ? { layer, name, at } : { layer, name, at, threadId };
  const current = holder();
  const marks = current.__OCTANT_PERF_MARKS ?? [];
  marks.push(mark);
  current.__OCTANT_PERF_MARKS = marks;
  if (typeof performance.mark === "function") {
    performance.mark(`octant:${layer}:${name}`);
  }
  const suffix = threadId === undefined ? "" : ` thread=${threadId}`;
  console.debug(`octant-perf ${layer}:${name} ${Math.round(performance.timeOrigin + at)}${suffix}`);
}

export function markInteractionAfterPaint(name: string): void {
  if (!isEnabled()) return;
  const afterFrame = () => markInteraction("renderer", `${name}-painted`);
  if (typeof requestAnimationFrame !== "function") {
    queueMicrotask(afterFrame);
    return;
  }
  requestAnimationFrame(() => requestAnimationFrame(afterFrame));
}

export function readInteractionMarks(): ReadonlyArray<InteractionMark> {
  return holder().__OCTANT_PERF_MARKS ?? [];
}

/** The fresh profile opens setup over the composer. Only count a frame
 * where the control the person actually sees can receive a pointer event. */
export function traceLaunchControl(kind: "setup" | "composer" | "home"): (() => void) | undefined {
  if (!isEnabled() || readInteractionMarks().some((mark) => mark.name === "usable-painted")) return;
  const selector =
    kind === "setup"
      ? "[data-launch-control='setup']:enabled"
      : kind === "home"
        ? "section.home-page [aria-label='Customize Home']:enabled"
        : ".workspace-layer .composer-input:not([disabled]):not([readonly])";
  const deadline = performance.now() + 45_000;
  let last: Element | undefined;
  let frame = requestAnimationFrame(check);
  function check() {
    if (performance.now() >= deadline) return;
    const target = Array.from(document.querySelectorAll(selector)).find((control) => {
      if (control.closest("[inert], [aria-hidden='true']")) return false;
      const rect = control.getBoundingClientRect();
      if (rect.width === 0 || rect.height === 0) return false;
      const hit = document.elementFromPoint(rect.left + rect.width / 2, rect.top + rect.height / 2);
      return hit !== null && control.contains(hit);
    });
    if (target !== undefined && target === last) {
      markInteraction("renderer", "usable-painted");
      return;
    }
    last = target;
    frame = requestAnimationFrame(check);
  }
  return () => cancelAnimationFrame(frame);
}

/**
 * Marks `thread-rows-painted` once a sidebar thread row has been on screen for
 * a whole frame. With thousands of threads the composer is usable well before
 * the list is, so the launch benchmark reads this mark on its own. A profile
 * with no threads never paints one; the watch ends at the deadline.
 */
export function traceFirstThreadRows(): void {
  if (!isEnabled() || typeof requestAnimationFrame !== "function") return;
  const deadline = performance.now() + 45_000;
  let seen = false;
  requestAnimationFrame(check);
  function check() {
    if (performance.now() >= deadline) return;
    const row = document.querySelector("[data-octant-sidebar] [data-thread-id]");
    const visible = row !== null && row.getBoundingClientRect().height > 0;
    if (visible && seen) {
      markInteraction("renderer", "thread-rows-painted");
      return;
    }
    seen = visible;
    requestAnimationFrame(check);
  }
}

export function clearInteractionMarks(): void {
  const current = holder();
  current.__OCTANT_THREAD_SWITCH_CANCEL?.();
  current.__OCTANT_THREAD_SWITCH_CANCEL = undefined;
  current.__OCTANT_THREAD_SWITCH_GEN = 0;
  current.__OCTANT_PERF_MARKS = [];
}

/**
 * Marks `thread-switch-ready` only when the latest requested thread is active
 * in a visible pane, its transcript is rendered, and its composer input can
 * accept input. A newer switch cancels the previous watch so a delayed answer
 * for an earlier thread cannot count as a completed switch.
 */
export function traceThreadSwitchReady(
  requestedThreadId: string,
  options?: { readonly timeoutMs?: number },
): () => void {
  if (!isEnabled() || typeof document === "undefined") return () => {};
  const current = holder();
  current.__OCTANT_THREAD_SWITCH_CANCEL?.();
  const generation = (current.__OCTANT_THREAD_SWITCH_GEN ?? 0) + 1;
  current.__OCTANT_THREAD_SWITCH_GEN = generation;
  const deadline = performance.now() + (options?.timeoutMs ?? 15_000);
  let cancelled = false;
  let frameId: number | undefined;
  let timerId: ReturnType<typeof setTimeout> | undefined;

  const stop = () => {
    cancelled = true;
    if (frameId !== undefined && typeof cancelAnimationFrame === "function") {
      cancelAnimationFrame(frameId);
      frameId = undefined;
    }
    if (timerId !== undefined) {
      clearTimeout(timerId);
      timerId = undefined;
    }
    if (current.__OCTANT_THREAD_SWITCH_CANCEL === stop) {
      current.__OCTANT_THREAD_SWITCH_CANCEL = undefined;
    }
  };
  current.__OCTANT_THREAD_SWITCH_CANCEL = stop;

  const isVisibleActivePaneReady = (): boolean => {
    const panes = Array.from(
      document.querySelectorAll<HTMLElement>('.workspace-pane[data-active="true"]'),
    );
    const hiddenSelector = "[hidden], [inert], [aria-hidden='true']";
    const pane = panes.find(
      (candidate) =>
        candidate.getAttribute("data-pane-thread-id") === requestedThreadId &&
        candidate.closest(hiddenSelector) === null,
    );
    if (pane === undefined || pane.querySelector('[aria-busy="true"]') !== null) return false;
    const transcript = pane.querySelector("[data-transcript-row]");
    if (transcript === null || transcript.closest(hiddenSelector) !== null) {
      return false;
    }
    const composer = pane.querySelector<HTMLElement>(
      ".composer-input:not([disabled]):not([readonly])",
    );
    if (composer === null || composer.closest(hiddenSelector) !== null) {
      return false;
    }
    return true;
  };

  const scheduleNext = () => {
    if (cancelled || current.__OCTANT_THREAD_SWITCH_GEN !== generation) return;
    if (typeof requestAnimationFrame === "function") {
      frameId = requestAnimationFrame(check);
    } else {
      timerId = setTimeout(check, 4);
    }
  };

  const check = () => {
    frameId = undefined;
    timerId = undefined;
    if (cancelled || current.__OCTANT_THREAD_SWITCH_GEN !== generation) return;
    if (isVisibleActivePaneReady()) {
      markInteraction("renderer", "thread-switch-ready", requestedThreadId);
      stop();
      return;
    }
    if (performance.now() >= deadline) {
      stop();
      return;
    }
    scheduleNext();
  };

  scheduleNext();
  return stop;
}

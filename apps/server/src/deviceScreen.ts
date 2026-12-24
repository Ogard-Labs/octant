import { setTimeout as delay } from "node:timers/promises";

const MAX_ELEMENTS = 300;
const MAX_BYTES = 32 * 1024;
const MAX_FIELD = 256;

export type ScreenField = (value: string, kind?: "id") => string;

export interface DeviceScreen {
  readonly text: string;
  readonly truncated: boolean;
}

/** Only the listing is compacted. A named tap still searches the original hierarchy. */
export function describeDeviceScreen<T>(
  elements: ReadonlyArray<T>,
  describe: (element: T, field: ScreenField) => string,
  typedText?: string,
  missing = 0,
  incomplete = false,
) {
  const lines: string[] = [];
  let bytes = 0;
  let truncated = incomplete || missing > 0;
  const field: ScreenField = (value, kind) => {
    if (kind !== "id" && typedText && value.includes(typedText)) return '"[redacted]"';
    if (value.length > MAX_FIELD) truncated = true;
    return JSON.stringify(value.slice(0, MAX_FIELD));
  };
  for (const element of elements) {
    if (lines.length >= MAX_ELEMENTS) break;
    const line = describe(element, field).replaceAll(/[\r\n]/g, " ");
    const size = Buffer.byteLength(line) + 1;
    if (bytes + size > MAX_BYTES) break;
    lines.push(line);
    bytes += size;
  }
  return {
    text: lines.join("\n"),
    shown: lines.length,
    total: elements.length + missing,
    truncated: truncated || lines.length < elements.length,
  };
}

type ScreenFeedback =
  | ({ readonly kind: "full" | "changes" } & DeviceScreen)
  | { readonly kind: "unchanged" }
  | { readonly kind: "unavailable" };

function screenLines(screen: DeviceScreen): string[] {
  return screen.text === "" ? [] : screen.text.split("\n");
}

/** Count equal lines, since two identical nodes can overlap and only one may disappear. */
function unmatched(lines: readonly string[], other: readonly string[]): string[] {
  const remaining = new Map<string, number>();
  for (const line of other) remaining.set(line, (remaining.get(line) ?? 0) + 1);
  return lines.filter((line) => {
    const count = remaining.get(line) ?? 0;
    if (count === 0) return true;
    remaining.set(line, count - 1);
    return false;
  });
}

export function screenFeedback(
  before: DeviceScreen | undefined,
  after: DeviceScreen,
): ScreenFeedback {
  const full = { kind: "full" as const, text: after.text, truncated: after.truncated };
  if (!before || before.truncated || after.truncated) return full;
  const previous = screenLines(before);
  const current = screenLines(after);
  const added = unmatched(current, previous);
  const removed = unmatched(previous, current);
  if (added.length === 0 && removed.length === 0) {
    return before.text === after.text ? { kind: "unchanged" } : full;
  }
  if (added.length * 2 > current.length || removed.length * 2 > previous.length) return full;
  const changes = [...removed.map((line) => "- " + line), ...added.map((line) => "+ " + line)];
  const text = changes.join("\n");
  if (changes.length > MAX_ELEMENTS || Buffer.byteLength(text) > MAX_BYTES) return full;
  return { kind: "changes", text, truncated: false };
}

export const FEEDBACK_READ_MS = 4_000;
const SETTLE_MS = 300;

type ScreenRead = (signal: AbortSignal) => Promise<DeviceScreen | undefined>;

/**
 * One agent call only. No screen text enters action evidence, its log, a replay,
 * or the next call. A failed observation must never turn delivery into a retry.
 */
export class DeviceInputFeedback {
  readonly #current: () => boolean;
  #result: ScreenFeedback = { kind: "unavailable" };

  constructor(current: () => boolean) {
    this.#current = () => {
      try {
        return current();
      } catch {
        // A thread that can no longer be read cannot receive a screen.
        return false;
      }
    };
  }

  async observe<T extends { readonly outcome: string }>(
    controller: AbortController,
    namedTap: boolean,
    read: ScreenRead,
    deliver: (remember: (screen: DeviceScreen) => void) => Promise<T>,
  ): Promise<T> {
    const signal = controller.signal;
    // A named tap already has to read a fresh tree to find its point.
    let before = namedTap ? undefined : await this.#read(signal, read);
    if (!this.#current()) controller.abort();
    const evidence = await deliver((screen) => {
      before = screen;
    });
    if (evidence.outcome === "succeeded" && !signal.aborted) {
      const screen = await this.#read(signal, read, true);
      if (screen) this.#result = screenFeedback(before, screen);
    }
    return evidence;
  }

  async #read(signal: AbortSignal, read: ScreenRead, settle = false) {
    try {
      if (signal.aborted || !this.#current()) return undefined;
      if (settle) await delay(SETTLE_MS, undefined, { signal });
      if (settle && !this.#current()) return undefined;
      const bounded = AbortSignal.any([signal, AbortSignal.timeout(FEEDBACK_READ_MS)]);
      const screen = await read(bounded);
      return bounded.aborted ? undefined : screen;
    } catch {
      return undefined;
    }
  }

  get screen(): ScreenFeedback {
    return this.#current() ? this.#result : { kind: "unavailable" };
  }
}

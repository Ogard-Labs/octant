import { THREAD_NAVIGATION_TOPIC, THREAD_ROUTE } from "@octant/contracts/thread-protocol";
import { AppState } from "react-native";
import {
  MachineChangeBusy,
  MachineChangeRefused,
  PAIRED_DEVICE_CHANGE_COALESCE_MS,
  type MachineChangeClient,
  type MobileInboxMode,
} from "@octant/client-runtime";
import type { MachineChangeFrame, MachineChangeTopic } from "@octant/contracts/machine-changes";
import type { HostNotice } from "../runtime/hostNotices";
import { waitForForeground } from "./thread/foregroundWaits";

/**
 * What a computer's change notices say to re-read: some modes' thread lists,
 * all of them, and its Project names. A notice that names none of these is not
 * a change here.
 */
export interface HostChange {
  readonly modes: "all" | ReadonlySet<MobileInboxMode>;
  readonly projects: boolean;
}

const NAVIGATION_ROUTES: Readonly<Partial<Record<MachineChangeTopic, MobileInboxMode>>> = {
  [THREAD_NAVIGATION_TOPIC.text]: THREAD_ROUTE.text,
  [THREAD_NAVIGATION_TOPIC.folder]: THREAD_ROUTE.folder,
  [THREAD_NAVIGATION_TOPIC.checkout]: THREAD_ROUTE.checkout,
};

function changeOf(frame: MachineChangeFrame): (HostChange & HostNotice) | undefined {
  if (frame.kind === "snapshot-required") return { modes: "all", projects: true, asks: true };
  // An approval or question moves a thread's mark in every mode, and the asks
  // are read with the list, so the whole computer is read again.
  if (frame.topics.includes("tool-approvals")) {
    return { modes: "all", projects: frame.topics.includes("projects"), asks: true };
  }
  const modes = new Set<MobileInboxMode>();
  for (const topic of frame.topics) {
    const mode = NAVIGATION_ROUTES[topic];
    if (mode !== undefined) modes.add(mode);
  }
  const projects = frame.topics.includes("projects");
  return modes.size === 0 && !projects ? undefined : { modes, projects, asks: false };
}

/** The one change that asks for everything either asks for. */
export function mergeHostChanges(held: HostChange, next: HostChange): HostChange {
  return {
    modes:
      held.modes === "all" || next.modes === "all"
        ? "all"
        : new Set([...held.modes, ...next.modes]),
    projects: held.projects || next.projects,
  };
}

/**
 * Delivers the first change at once and merges the ones that follow into one
 * trailing change at the end of the window, so a computer streaming Chat text
 * is read at most once per window instead of once per delta (maintainer
 * decision, 2026-12-13).
 */
export function createHostChangeCoalescer(
  flush: (change: HostChange) => void,
  windowMs: number = PAIRED_DEVICE_CHANGE_COALESCE_MS,
) {
  let held: HostChange | undefined;
  let hold: ReturnType<typeof setTimeout> | undefined;
  const release = () => {
    hold = undefined;
    if (held === undefined) return;
    const change = held;
    held = undefined;
    flush(change);
    hold = setTimeout(release, windowMs);
  };
  return {
    push(change: HostChange) {
      if (hold === undefined) {
        flush(change);
        hold = setTimeout(release, windowMs);
        return;
      }
      held = held === undefined ? change : mergeHostChanges(held, change);
    },
    /** Stops the window and hands back what it still held, which the feed has already acknowledged. */
    stop(): HostChange | undefined {
      if (hold !== undefined) clearTimeout(hold);
      hold = undefined;
      const pending = held;
      held = undefined;
      return pending;
    },
  };
}

function sleep(signal: AbortSignal, ms: number): Promise<void> {
  return new Promise((resolve) => {
    const finish = () => {
      clearTimeout(timer);
      signal.removeEventListener("abort", finish);
      resolve();
    };
    const timer = setTimeout(finish, ms);
    signal.addEventListener("abort", finish, { once: true });
  });
}

const FIRST_RETRY_MS = 1_000;
const LONGEST_RETRY_MS = 30_000;
/**
 * How long a stream may say nothing before it is opened again. It only
 * receives, so a computer that lost its power looks the same as a quiet one.
 */
export const SILENT_STREAM_MS = 90_000;

/** Where a computer's stream was last read to, kept by the caller across restarts of the follower. */
export interface FeedPosition {
  cursor: number;
  epoch?: string | undefined;
}

/**
 * Holds one change stream to one computer while the app is in the foreground,
 * and reports what its notices say. It ends only when `signal` aborts or the
 * computer refuses the session; a dropped stream is reopened after a jittered,
 * doubling wait, a silent one at once, and a busy computer is left for the time
 * it names.
 */
export async function followHostChanges(input: {
  readonly client: MachineChangeClient;
  readonly signal: AbortSignal;
  /**
   * The computer accepted the stream: its notices are now heard. `resumed` is
   * true when the stream picked up from a position already read, so nothing
   * between was missed; a computer that cannot resume answers with a snapshot
   * notice instead, which asks for a full read.
   */
  readonly onOpen: (resumed: boolean) => void;
  /**
   * Where the stream stands. A follower restarted with the same position
   * resumes there instead of from the start, which on a computer past its
   * retained notices ends in a snapshot notice and a read of everything.
   */
  readonly position?: FeedPosition;
  /** The stream is not open: a read of this computer cannot be skipped. */
  readonly onDrop: () => void;
  /** One notice as it came: what the lists re-read, and whether an ask moved. */
  readonly onChange: (change: HostChange & HostNotice) => void;
  /** The computer will not let this session follow; it is read by focus and pull until that changes. */
  readonly onRefused: () => void;
  readonly random?: () => number;
}): Promise<void> {
  const { signal } = input;
  const random = input.random ?? Math.random;
  const position: FeedPosition = input.position ?? { cursor: 0 };
  let retryMs = FIRST_RETRY_MS;
  while (!signal.aborted) {
    if (!(await waitForForeground(signal))) return;
    const attempt = new AbortController();
    const forward = () => attempt.abort();
    signal.addEventListener("abort", forward, { once: true });
    // Leaving the foreground ends the stream; the loop waits for the return.
    const appState = AppState.addEventListener("change", (next) => {
      if (next !== "active") attempt.abort();
    });
    let received = false;
    let silent = false;
    let wait = 0;
    let silence: ReturnType<typeof setTimeout> | undefined;
    const heard = () => {
      clearTimeout(silence);
      silence = setTimeout(() => {
        silent = true;
        attempt.abort();
      }, SILENT_STREAM_MS);
    };
    try {
      // Also while it waits for the computer to answer at all.
      heard();
      for await (const frame of input.client.subscribe(
        position.cursor,
        attempt.signal,
        position.epoch,
        () => {
          heard();
          input.onOpen(position.cursor > 0);
        },
      )) {
        heard();
        received = true;
        position.cursor = frame.sequence;
        position.epoch = frame.epoch;
        const change = changeOf(frame);
        if (change !== undefined) input.onChange(change);
      }
    } catch (error) {
      if (signal.aborted) return;
      if (error instanceof MachineChangeRefused) {
        input.onDrop();
        input.onRefused();
        return;
      }
      if (error instanceof MachineChangeBusy) wait = error.retryAfterMs;
    } finally {
      clearTimeout(silence);
      appState.remove();
      signal.removeEventListener("abort", forward);
    }
    input.onDrop();
    if (signal.aborted) return;
    if (AppState.currentState !== "active" || silent) continue;
    if (wait === 0) {
      retryMs = received ? FIRST_RETRY_MS : Math.min(retryMs * 2, LONGEST_RETRY_MS);
      wait = Math.round(retryMs / 2 + random() * (retryMs / 2));
    }
    await sleep(signal, wait);
  }
}

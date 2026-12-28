import { THREAD_NAVIGATION_TOPIC, THREAD_ROUTE } from "@octant/contracts/thread-protocol";
import type { ThreadRoute } from "@octant/contracts/thread-route";
import {
  MachineChangeBusy,
  MachineChangeRefused,
  type MachineChangeClient,
} from "@octant/client-runtime/machine-change-client";
import { MachineChangeTopic } from "@octant/contracts/machine-changes";
import { useEffect, useState } from "react";
import { waitForReconnect } from "../lib/waitForReconnect";

// Keep this distinction local so older clients can still decode all wire topics.
type RevisionTopic = MachineChangeTopic | "folder-settings";

export interface MachineChangeRevisions {
  readonly computerUse: number;
  readonly navigation: Readonly<Record<ThreadRoute, number>>;
  readonly folderSettings: number;
  readonly projects: number;
  readonly extensions: number;
  readonly imageJobs: number;
  readonly browserCaptures: number;
  readonly toolApprovals: number;
  readonly threadFollowUps: number;
  readonly threadMessageQueue: number;
  readonly todos: number;
  readonly canvasChoiceAnswers: number;
  readonly accessActivity: number;
  readonly changeNotices: number;
}

const INITIAL_REVISIONS: MachineChangeRevisions = {
  computerUse: 0,
  navigation: { [THREAD_ROUTE.text]: 0, [THREAD_ROUTE.folder]: 0, [THREAD_ROUTE.checkout]: 0 },
  folderSettings: 0,
  projects: 0,
  extensions: 0,
  imageJobs: 0,
  browserCaptures: 0,
  toolApprovals: 0,
  threadFollowUps: 0,
  threadMessageQueue: 0,
  todos: 0,
  canvasChoiceAnswers: 0,
  accessActivity: 0,
  changeNotices: 0,
};

/**
 * How long a burst of notices is merged into one revision bump after the
 * first one has gone through. Each bump re-reads lists and re-renders the
 * shell, so a run of journal events must not bump once each: when every
 * streamed Chat text delta still raised a `chat-navigation` notice, one reply
 * did that 775 times. The server publishes no notice for a delta now, but
 * other bursts still arrive. The first notice of a burst lands at once, so a
 * single change is not delayed.
 */
export const MACHINE_CHANGE_COALESCE_MS = 200;

/**
 * One Machine stream replaces per-feature navigation timers in the renderer.
 * Without a client no stream opens: a browser the host does not treat as its
 * own person is refused the feed and keeps its bounded polling.
 */
export function useMachineChangeFeed(
  client: MachineChangeClient | undefined,
  options: { readonly coalesceMs?: number } = {},
): MachineChangeRevisions {
  const [revisions, setRevisions] = useState(INITIAL_REVISIONS);
  const coalesceMs = options.coalesceMs ?? MACHINE_CHANGE_COALESCE_MS;
  useEffect(() => {
    if (client === undefined) return;
    const controller = new AbortController();
    const held = new Set<RevisionTopic>();
    let hold: ReturnType<typeof setTimeout> | undefined;
    const release = () => {
      hold = undefined;
      if (held.size === 0) return;
      const topics = [...held];
      held.clear();
      setRevisions((current) => advanceRevisions(current, topics));
      hold = setTimeout(release, coalesceMs);
    };
    void consumeMachineChanges(client, controller.signal, (topics) => {
      if (hold === undefined) {
        setRevisions((current) => advanceRevisions(current, topics));
        hold = setTimeout(release, coalesceMs);
        return;
      }
      for (const topic of topics) held.add(topic);
    });
    return () => {
      controller.abort();
      if (hold !== undefined) clearTimeout(hold);
    };
  }, [client, coalesceMs]);
  return revisions;
}

async function consumeMachineChanges(
  client: MachineChangeClient,
  signal: AbortSignal,
  changed: (topics: ReadonlyArray<RevisionTopic>) => void,
): Promise<void> {
  let cursor = 0;
  let epoch: string | undefined;
  let retryMs = 250;
  while (!signal.aborted) {
    try {
      let received = false;
      for await (const frame of client.subscribe(cursor, signal, epoch)) {
        if (signal.aborted) return;
        received = true;
        cursor = frame.sequence;
        epoch = frame.epoch;
        if (frame.kind === "snapshot-required") {
          changed([...MachineChangeTopic.literals, "folder-settings"]);
        } else if (
          frame.topics.includes(THREAD_NAVIGATION_TOPIC.folder) &&
          frame.workSettingsChanged !== false
        ) {
          // Include saves in a coalesced burst even if a later frame only
          // changes a thread. Older hosts cannot distinguish the two.
          changed([...frame.topics, "folder-settings"]);
        } else {
          changed(frame.topics);
        }
      }
      retryMs = received ? 50 : Math.min(retryMs * 2, 2_000);
    } catch (error) {
      if (signal.aborted) return;
      // A refused session cannot follow however often it asks; it keeps its
      // polling. A busy host names when a slot may be free.
      if (error instanceof MachineChangeRefused) return;
      if (error instanceof MachineChangeBusy) {
        await waitForReconnect(signal, withJitter(error.retryAfterMs));
        continue;
      }
      retryMs = Math.min(retryMs * 2, 2_000);
    }
    await waitForReconnect(signal, withJitter(retryMs));
  }
}

/**
 * Somewhere between half and all of `delayMs`. Every window of a host
 * reconnects when it restarts; without jitter they all retried on the same
 * schedule and reached the new process together.
 */
export function withJitter(delayMs: number, random: () => number = Math.random): number {
  return Math.round(delayMs / 2 + random() * (delayMs / 2));
}

function advanceRevisions(
  current: MachineChangeRevisions,
  topics: ReadonlyArray<RevisionTopic>,
): MachineChangeRevisions {
  const changed = new Set(topics);
  return {
    computerUse: current.computerUse + Number(changed.has("computer-use")),
    navigation: {
      [THREAD_ROUTE.text]:
        current.navigation[THREAD_ROUTE.text] + Number(changed.has(THREAD_NAVIGATION_TOPIC.text)),
      [THREAD_ROUTE.folder]:
        current.navigation[THREAD_ROUTE.folder] +
        Number(changed.has(THREAD_NAVIGATION_TOPIC.folder)),
      [THREAD_ROUTE.checkout]:
        current.navigation[THREAD_ROUTE.checkout] +
        Number(changed.has(THREAD_NAVIGATION_TOPIC.checkout)),
    },
    folderSettings: current.folderSettings + Number(changed.has("folder-settings")),
    projects: current.projects + Number(changed.has("projects")),
    extensions: current.extensions + Number(changed.has("extensions")),
    imageJobs: current.imageJobs + Number(changed.has("image-jobs")),
    browserCaptures: current.browserCaptures + Number(changed.has("browser-captures")),
    toolApprovals: current.toolApprovals + Number(changed.has("tool-approvals")),
    threadFollowUps: current.threadFollowUps + Number(changed.has("thread-follow-ups")),
    threadMessageQueue: current.threadMessageQueue + Number(changed.has("thread-message-queue")),
    todos: current.todos + Number(changed.has("todos")),
    canvasChoiceAnswers: current.canvasChoiceAnswers + Number(changed.has("canvas-choice-answers")),
    accessActivity: current.accessActivity + Number(changed.has("access-activity")),
    changeNotices: current.changeNotices + Number(changed.has("change-notices")),
  };
}

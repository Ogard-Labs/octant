import { THREAD_ROUTE } from "@octant/contracts/thread-protocol";
import { useCallback, useEffect, useRef, useState } from "react";
import { AccessibilityInfo } from "react-native";
import {
  executeMobileGoalLoopCommand,
  executeMobileThreadGoalCommand,
  readMobileGoalLoop,
  readMobileThreadGoal,
  type MobileInboxMode,
  type MobileRemoteTransport,
} from "@octant/client-runtime";
import {
  decodeAggregateVersion,
  decodeGoalLoopCommand,
  decodeThreadGoalCommand,
  type GoalLoop,
  type ThreadGoal,
  type ThreadGoalBudget,
  type ThreadGoalCommand,
} from "@octant/contracts";
import { WORK_GOAL_LOOP_CEILING } from "@octant/domain";
import { usePolledResource } from "../runtime/usePolledResource";
import { hapticFailure, hapticSuccess } from "../ui/haptics";
import { GOAL_COPY } from "./goalCopy";
import type { LoopAction } from "./goalReading";
import { tShared } from "../language/translate";

/** A model records checks and spends the budget while the thread is open. */
const GOAL_REFRESH_MS = 10_000;
/** An older computer gains the route only with an update. */
const UNSUPPORTED_REFRESH_MS = 5 * 60_000;
const LOOP_REFRESH_MS = 5_000;

interface HeldGoal {
  readonly goal: ThreadGoal | null;
  readonly revisions: number;
}

export interface ThreadGoalState {
  /**
   * `off`: nothing to offer here, because the thread is a Chat, this phone may
   * not read Goals, or a checkout thread has none. `unsupported`: the computer
   * runs an Octant without this for a phone.
   */
  readonly state: "off" | "loading" | "ready" | "unsupported" | "unavailable";
  readonly goal: ThreadGoal | null;
  readonly revisions: number;
  /** A change is on its way to the computer. */
  readonly pending: boolean;
  /** Why the last change was refused, until the next one starts. */
  readonly message: string | undefined;
  readonly clearMessage: () => void;
  readonly reload: () => Promise<void>;
  readonly create: (objective: string) => Promise<boolean>;
  readonly change: (kind: "pause" | "resume" | "complete") => Promise<boolean>;
  /** A budget replaces the Goal's whole budget; leaving it out keeps the current one. */
  readonly revise: (objective: string, budget?: ThreadGoalBudget) => Promise<boolean>;
}

const CHANGE_KIND = {
  pause: "pause-thread-goal",
  resume: "resume-thread-goal",
  complete: "complete-thread-goal",
} as const;

function newId(): string {
  return globalThis.crypto.randomUUID();
}

/**
 * One thread's Goal on its computer. The computer owns every change and its
 * version, so nothing is shown as done before it accepted it, and a refused
 * version reads again instead of being sent anew.
 */
export function useThreadGoal(input: {
  readonly transport: MobileRemoteTransport | undefined;
  readonly threadId: string | undefined;
  readonly mode: MobileInboxMode | undefined;
  /** This phone acts as the computer's person, and the screen is in front. */
  readonly enabled: boolean;
}): ThreadGoalState {
  const { transport, threadId, mode } = input;
  const enabled =
    input.enabled &&
    transport !== undefined &&
    threadId !== undefined &&
    (mode === THREAD_ROUTE.folder || mode === THREAD_ROUTE.checkout);
  const [supported, setSupported] = useState(true);
  const load = useCallback(async () => {
    if (transport === undefined || threadId === undefined)
      return { status: "refused" as const, held: undefined };
    const read = await readMobileThreadGoal(transport, threadId);
    // A read that did not arrive keeps the last Goal on screen.
    if (read.status === "unavailable") throw new Error(GOAL_COPY.unread);
    setSupported(read.status !== "unsupported");
    return {
      status: read.status,
      held:
        read.status === "ready"
          ? { goal: read.projection.goal, revisions: read.projection.history.length }
          : undefined,
    };
  }, [threadId, transport]);
  const resource = usePolledResource(load, {
    enabled,
    intervalMs: supported ? GOAL_REFRESH_MS : UNSUPPORTED_REFRESH_MS,
  });
  const [accepted, setAccepted] = useState<
    { readonly threadId: string; readonly held: HeldGoal } | undefined
  >();
  const [pending, setPending] = useState(false);
  const [message, setMessage] = useState<string>();
  const running = useRef(false);
  const shown = useRef(threadId);
  shown.current = threadId;

  const read = resource.value?.held;
  const own = accepted?.threadId === threadId ? accepted?.held : undefined;
  // An answer to a change can be newer than the read that started before it.
  const held =
    own?.goal != null && (read?.goal == null || own.goal.version >= read.goal.version) ? own : read;
  const goal = held?.goal ?? null;
  const goalNow = useRef(goal);
  goalNow.current = goal;

  const { reload } = resource;
  const send = useCallback(
    async (build: (current: ThreadGoal | null) => unknown): Promise<boolean> => {
      if (transport === undefined || threadId === undefined || running.current) return false;
      const raw = build(goalNow.current);
      if (raw === undefined) return false;
      running.current = true;
      setPending(true);
      setMessage(undefined);
      let command: ThreadGoalCommand | undefined;
      try {
        command = decodeThreadGoalCommand(raw);
      } catch {
        // What was typed is more than a Goal may hold.
      }
      const outcome =
        command === undefined
          ? ({ status: "refused", message: GOAL_COPY.invalid, stale: false } as const)
          : await executeMobileThreadGoalCommand(transport, command);
      running.current = false;
      if (shown.current !== threadId) return false;
      setPending(false);
      if (outcome.status === "refused") {
        hapticFailure();
        setMessage(outcome.message);
        AccessibilityInfo.announceForAccessibility(tShared(outcome.message));
        if (outcome.stale) void reload();
        return false;
      }
      const { projection } = outcome;
      hapticSuccess();
      setAccepted({
        threadId,
        held: { goal: projection.goal, revisions: projection.history.length },
      });
      AccessibilityInfo.announceForAccessibility(
        GOAL_COPY.statusSaid(GOAL_COPY.status[projection.goal.status]),
      );
      void reload();
      return true;
    },
    [reload, threadId, transport],
  );

  const create = useCallback(
    (objective: string) =>
      send((current) =>
        current !== null && current.status !== "complete"
          ? undefined
          : {
              kind: "create-thread-goal",
              threadId,
              expectedVersion: current?.version ?? 0,
              goalId: newId(),
              revisionId: newId(),
              objective,
              budget: {},
            },
      ),
    [send, threadId],
  );
  const change = useCallback(
    (kind: keyof typeof CHANGE_KIND) =>
      send((current) =>
        current === null
          ? undefined
          : {
              kind: CHANGE_KIND[kind],
              threadId: current.threadId,
              expectedVersion: current.version,
              goalId: current.id,
            },
      ),
    [send],
  );
  const revise = useCallback(
    (objective: string, budget?: ThreadGoalBudget) =>
      send((current) =>
        current === null
          ? undefined
          : {
              kind: "revise-thread-goal",
              threadId: current.threadId,
              expectedVersion: current.version,
              goalId: current.id,
              revisionId: newId(),
              objective,
              ...(budget === undefined ? {} : { budget }),
            },
      ),
    [send],
  );

  const status = resource.value?.status;
  const state =
    !enabled || status === "refused"
      ? "off"
      : status === "unsupported"
        ? mode === THREAD_ROUTE.checkout
          ? "off"
          : "unsupported"
        : held !== undefined
          ? mode === THREAD_ROUTE.checkout && goal === null
            ? "off"
            : "ready"
          : mode === THREAD_ROUTE.checkout
            ? "off"
            : resource.error !== undefined
              ? "unavailable"
              : "loading";
  return {
    state,
    goal,
    revisions: held?.revisions ?? 0,
    pending,
    message,
    clearMessage: useCallback(() => setMessage(undefined), []),
    reload,
    create,
    change,
    revise,
  };
}

export interface GoalLoopState {
  readonly state: "loading" | "ready" | "off";
  readonly loop: GoalLoop | null;
  readonly pending: boolean;
  readonly message: string | undefined;
  readonly act: (action: LoopAction) => Promise<void>;
}

/** The loop over one Goal, read while its sheet is open. */
export function useGoalLoop(input: {
  readonly transport: MobileRemoteTransport | undefined;
  readonly goal: ThreadGoal | null;
  readonly enabled: boolean;
}): GoalLoopState {
  const { transport, goal } = input;
  const threadId = goal?.threadId;
  const enabled = input.enabled && transport !== undefined && threadId !== undefined;
  const load = useCallback(async () => {
    if (transport === undefined || threadId === undefined) return undefined;
    const read = await readMobileGoalLoop(transport, threadId);
    if (read.status === "unavailable") throw new Error(GOAL_COPY.loopUnread);
    return read.status === "ready" ? { loop: read.projection.loop } : undefined;
  }, [threadId, transport]);
  const resource = usePolledResource(load, { enabled, intervalMs: LOOP_REFRESH_MS });
  const { reload } = resource;
  // The loop pauses, stops and finishes with its Goal.
  const goalVersion = goal?.version;
  const readAt = useRef(goalVersion);
  useEffect(() => {
    if (readAt.current === goalVersion) return;
    readAt.current = goalVersion;
    void reload();
  }, [goalVersion, reload]);

  const [accepted, setAccepted] = useState<GoalLoop>();
  const [pending, setPending] = useState(false);
  const [refusal, setRefusal] = useState<string>();
  const running = useRef(false);
  const shown = useRef(threadId);
  shown.current = threadId;
  const read = resource.value?.loop ?? null;
  const loop =
    accepted !== undefined &&
    accepted.threadId === threadId &&
    (read === null || accepted.version >= read.version)
      ? accepted
      : read;

  const act = async (action: LoopAction) => {
    if (transport === undefined || goal === null || running.current) return;
    running.current = true;
    setPending(true);
    setRefusal(undefined);
    const scope = {
      threadId: goal.threadId,
      expectedVersion: loop?.version ?? decodeAggregateVersion(0),
    };
    const command = decodeGoalLoopCommand(
      action === "start"
        ? {
            ...scope,
            kind: "start-goal-loop",
            loopId: newId(),
            goalId: goal.id,
            ceiling: WORK_GOAL_LOOP_CEILING,
            trigger: { kind: "continuous" },
          }
        : action === "withhold-tools"
          ? {
              ...scope,
              kind: "narrow-goal-loop-ceiling",
              ceiling: { ...(loop?.ceiling ?? WORK_GOAL_LOOP_CEILING), tools: false },
            }
          : { ...scope, kind: `${action}-goal-loop` },
    );
    const outcome = await executeMobileGoalLoopCommand(transport, command);
    running.current = false;
    if (shown.current !== goal.threadId) return;
    setPending(false);
    if (outcome.status === "refused") {
      hapticFailure();
      setRefusal(outcome.message);
      AccessibilityInfo.announceForAccessibility(tShared(outcome.message));
      if (outcome.stale) void reload();
      return;
    }
    hapticSuccess();
    setAccepted(outcome.loop);
    AccessibilityInfo.announceForAccessibility(
      GOAL_COPY.loopStatusSaid(GOAL_COPY.loopStatus[outcome.loop.status]),
    );
    void reload();
  };

  return {
    state:
      !enabled || (resource.value === undefined && resource.error === undefined)
        ? enabled
          ? "loading"
          : "off"
        : "ready",
    loop,
    pending,
    message: refusal ?? (resource.error === undefined ? undefined : GOAL_COPY.loopUnread),
    act,
  };
}

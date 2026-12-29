import {
  createContext,
  lazy,
  Suspense,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from "react";
import type { ThreadRoute, SideTask, SideTaskContext, SideTaskResult } from "@octant/contracts";
import {
  SideTaskClientFailure,
  type SideTaskClient,
} from "@octant/client-runtime/side-task-client";
import {
  THREAD_ACTIVITY_RECOVERY_MS,
  useThreadActivityRevision,
} from "../polling/ThreadActivityRevisions";
import { samePollingData } from "../polling/samePollingData";
import { ThreadSubagentsContext } from "../agents/threadSubagents";
import { useVisibleRefresh } from "../polling/useVisibleRefresh";
import "./follow-up-suggestions.css";

const LazySideTaskCard = lazy(() =>
  import("./SideTaskCardItem").then((module) => ({ default: module.SideTaskCard })),
);

/**
 * A thread a side task started before side tasks ran as agents, for the
 * receipt's Open. A start today begins an agent and opens nothing.
 */
export interface SideTaskStartedThread {
  readonly mode: ThreadRoute;
  readonly threadId: string;
  readonly title: SideTask["offer"]["title"];
  readonly projectId?: SideTask["offer"]["projectId"];
}

export interface SideTaskStartOptions {
  /** The person's yes to the outside-content question the host asked. */
  readonly allowOutsideContent?: true;
}

type SideTaskAction = "start" | "continue" | "dismiss";
type SideTaskBusyAction = SideTaskAction | "reporting";

export interface SideTaskProviderProps {
  /** Absent where a pane has no local thread to offer from; the provider then holds nothing. */
  readonly client?:
    | Pick<SideTaskClient, "sideTasks" | "start" | "continueHere" | "dismiss" | "setReporting">
    | undefined;
  readonly threadId?: string | undefined;
  /** Opens the thread an older start created, from its receipt. */
  readonly onOpenThread?: ((thread: SideTaskStartedThread) => void) | undefined;
  readonly refreshIntervalMs?: number;
  /**
   * The pane mode's navigation revision. A started receipt's child state is
   * read from that mode's navigation, so the list re-reads when it moves —
   * but only while a started task makes the read meaningful.
   */
  readonly navigationRevision?: number | undefined;
  readonly children: ReactNode;
}

interface SideTasksValue {
  readonly tasks: ReadonlyArray<SideTask>;
  readonly busy: { readonly id: string; readonly action: SideTaskBusyAction } | undefined;
  readonly messages: ReadonlyMap<string, string>;
  readonly unconfirmedActions: ReadonlyMap<string, string>;
  readonly deliveries: ReadonlyMap<string, NonNullable<SideTask["continuedDelivery"]>>;
  /**
   * The host's outside-content question for an offer whose start it refused
   * until the person answers it, by offer id.
   */
  readonly outsideContentQuestions: ReadonlyMap<string, string>;
  readonly act: (
    task: SideTask,
    action: SideTaskAction,
    context?: SideTaskContext,
    options?: SideTaskStartOptions,
  ) => void;
  /** Stops or resumes the reports a started child owes this thread. */
  readonly setReporting: (task: SideTask, on: boolean) => void;
  readonly open: (task: SideTask) => void;
  /** Re-reads the offers, for a started agent whose state moved. */
  readonly refresh: () => void;
}

const SideTasksContext = createContext<SideTasksValue | undefined>(undefined);

const NO_TASKS: ReadonlyArray<SideTask> = [];

/**
 * Loads a thread's side-task offers once for the pane, so every card in its
 * transcript reads one list instead of fetching its own, and owns the actions
 * so only one runs at a time. It renders its children in every case, so a pane
 * without offers keeps its tree unchanged.
 */
export function SideTaskProvider(props: SideTaskProviderProps) {
  const { client, threadId, onOpenThread } = props;
  const [tasks, setTasks] = useState<ReadonlyArray<SideTask>>(NO_TASKS);
  const [busy, setBusy] = useState<SideTasksValue["busy"]>();
  const busyRef = useRef(false);
  const [messages, setMessages] = useState<ReadonlyMap<string, string>>(new Map());
  const [unconfirmedActions, setUnconfirmedActions] = useState<ReadonlyMap<string, string>>(
    new Map(),
  );
  const [deliveries, setDeliveries] = useState<SideTasksValue["deliveries"]>(new Map());
  const [outsideContentQuestions, setOutsideContentQuestions] = useState<
    ReadonlyMap<string, string>
  >(new Map());
  const requestGeneration = useRef(0);
  // The pane can move to another thread while an action is on its way.
  const currentThread = useRef(threadId);
  currentThread.current = threadId;
  const latestOnOpenThread = useRef(onOpenThread);
  latestOnOpenThread.current = onOpenThread;

  const load = useCallback(
    async (signal?: AbortSignal) => {
      if (client === undefined || threadId === undefined) return;
      const generation = ++requestGeneration.current;
      try {
        const next = await client.sideTasks(threadId);
        if (signal?.aborted !== true && requestGeneration.current === generation) {
          setTasks((current) => (samePollingData(current, next.tasks) ? current : next.tasks));
          setUnconfirmedActions(new Map());
        }
      } catch {
        // Keep the last view and any action hold until a fresh host read succeeds.
      }
    },
    [client, threadId],
  );

  const followUpsRevision = useThreadActivityRevision("threadFollowUps");
  const navigationRevision = props.navigationRevision;
  // A thread an older start created keeps its state on its own navigation
  // row, which the follow-ups feed does not see. The navigation revision joins
  // the refresh only while such a receipt makes that read meaningful, so
  // streamed tokens on unrelated threads do not re-read the offers. A started
  // agent's state comes from the pane's read of the thread's agents instead.
  const hasStarted = tasks.some(
    (task) => task.status === "started" && task.startedThreadId !== undefined,
  );
  const tracksNavigation = hasStarted && navigationRevision !== undefined;
  const revision = tracksNavigation
    ? (followUpsRevision ?? 0) + navigationRevision
    : followUpsRevision;
  // A different thread or client starts clean; a notice never clears the list.
  useEffect(() => {
    requestGeneration.current += 1;
    setTasks(NO_TASKS);
    setMessages(new Map());
    setUnconfirmedActions(new Map());
    setDeliveries(new Map());
    setOutsideContentQuestions(new Map());
  }, [client, threadId]);

  const refresh = useCallback(async (signal: AbortSignal) => load(signal), [load]);
  useVisibleRefresh(
    refresh,
    revision,
    followUpsRevision === undefined && !tracksNavigation
      ? (props.refreshIntervalMs ?? 4_000)
      : THREAD_ACTIVITY_RECOVERY_MS,
  );

  const setMessage = useCallback((id: string, message: string | undefined) => {
    setMessages((current) => {
      const next = new Map(current);
      if (message === undefined) next.delete(id);
      else next.set(id, message);
      return next;
    });
  }, []);

  const perform = useCallback(
    (
      task: SideTask,
      action: SideTaskBusyAction,
      work: (actedFor: string, id: string) => Promise<SideTaskResult>,
    ) => {
      const id = String(task.offer.id);
      if (
        client === undefined ||
        threadId === undefined ||
        busyRef.current ||
        unconfirmedActions.has(id)
      )
        return;
      const actedFor = threadId;
      busyRef.current = true;
      setBusy({ id, action });
      setMessage(id, undefined);
      void (async () => {
        try {
          const result = await work(actedFor, id);
          // Only this pane's cards and messages belong to the thread it shows.
          if (currentThread.current !== actedFor) return;
          const asked =
            result.kind === "side-task-refused" && result.reason === "outside-content"
              ? result.message
              : undefined;
          setOutsideContentQuestions((current) => {
            if (asked === undefined && !current.has(id)) return current;
            const next = new Map(current);
            if (asked === undefined) next.delete(id);
            else next.set(id, asked);
            return next;
          });
          if (result.kind === "side-task-continued-here") {
            setDeliveries((current) => new Map(current).set(id, result.delivery));
          } else if (result.kind === "side-task-refused" && asked === undefined) {
            setMessage(id, result.message);
          }
          if (result.kind !== "side-task-refused") {
            setUnconfirmedActions((current) =>
              new Map(current).set(id, "This computer recorded this action."),
            );
          }
          await load();
        } catch (failure) {
          if (currentThread.current !== actedFor) return;
          setUnconfirmedActions((current) =>
            new Map(current).set(
              id,
              failure instanceof SideTaskClientFailure
                ? failure.message
                : "The action's result is unknown.",
            ),
          );
          await load();
        } finally {
          busyRef.current = false;
          setBusy(undefined);
        }
      })();
    },
    [client, load, setMessage, threadId, unconfirmedActions],
  );

  const act = useCallback(
    (
      task: SideTask,
      action: SideTaskAction,
      context?: SideTaskContext,
      options?: SideTaskStartOptions,
    ) => {
      if (client === undefined) return;
      perform(task, action, (actedFor, id) =>
        action === "start"
          ? options?.allowOutsideContent === true
            ? client.start(actedFor, id, context, undefined, { allowOutsideContent: true })
            : client.start(actedFor, id, context)
          : action === "continue"
            ? client.continueHere(actedFor, id)
            : client.dismiss(actedFor, id),
      );
    },
    [client, perform],
  );

  const setReporting = useCallback(
    (task: SideTask, on: boolean) => {
      if (client === undefined) return;
      perform(task, "reporting", (actedFor, id) => client.setReporting(actedFor, id, on));
    },
    [client, perform],
  );

  const open = useCallback((task: SideTask) => {
    if (task.startedThreadId === undefined) return;
    latestOnOpenThread.current?.({
      mode: task.offer.mode,
      threadId: String(task.startedThreadId),
      title: task.offer.title,
      ...(task.offer.projectId === undefined ? {} : { projectId: task.offer.projectId }),
    });
  }, []);

  const reread = useCallback(() => void load(), [load]);

  const value = useMemo<SideTasksValue | undefined>(
    () =>
      client === undefined
        ? undefined
        : {
            tasks,
            busy,
            messages,
            unconfirmedActions,
            deliveries,
            outsideContentQuestions,
            act,
            setReporting,
            open,
            refresh: reread,
          },
    [
      act,
      busy,
      client,
      deliveries,
      messages,
      outsideContentQuestions,
      setReporting,
      unconfirmedActions,
      open,
      reread,
      tasks,
    ],
  );
  return <SideTasksContext value={value}>{props.children}</SideTasksContext>;
}

/** The offers a pane's thread holds, for a transcript that decides where cards go. */
export function useThreadSideTasks(): ReadonlyArray<SideTask> {
  return useContext(SideTasksContext)?.tasks ?? NO_TASKS;
}

export interface SideTaskPlacement {
  /** The turn whose reply the cards follow, in the mode's own identity. */
  readonly turnId: string;
  /** The offering turn has not finished, so a fork cannot be taken yet. */
  readonly running: boolean;
  /** This is the last reply in the loaded transcript, which takes offers with no loaded turn. */
  readonly last: boolean;
  readonly loadedTurnIds: ReadonlySet<string>;
}

/** The offers that sit after this turn's reply, oldest first. */
export function sideTasksAfterTurn(
  tasks: ReadonlyArray<SideTask>,
  placement: Pick<SideTaskPlacement, "turnId" | "last" | "loadedTurnIds">,
): ReadonlyArray<SideTask> {
  return tasks
    .filter((task) => {
      const turnId = task.offer.turnId;
      if (turnId === undefined || !placement.loadedTurnIds.has(turnId)) return placement.last;
      return turnId === placement.turnId;
    })
    .toReversed();
}

/** The side-task cards and receipts that follow one reply in a transcript. */
export function SideTaskInline(props: SideTaskPlacement) {
  const value = useContext(SideTasksContext);
  const tasks = value?.tasks ?? NO_TASKS;
  const here = sideTasksAfterTurn(tasks, props);
  useStartedAgentRefresh(here, value?.refresh);
  if (here.length === 0 || value === undefined) return null;
  return (
    <div className="side-tasks">
      <Suspense fallback={null}>
        {here.map((task) => (
          <LazySideTaskCard
            controller={value}
            key={String(task.offer.id)}
            running={props.running}
            task={task}
          />
        ))}
      </Suspense>
    </div>
  );
}

/**
 * Re-reads the offers when a started agent's state moves in the pane's read
 * of the thread's agents, so the receipt's read-time status and delivery note
 * follow the run rather than wait for the next notice.
 */
function useStartedAgentRefresh(
  tasks: ReadonlyArray<SideTask>,
  refresh: (() => void) | undefined,
): void {
  const subagents = useContext(ThreadSubagentsContext);
  const entries = subagents?.status === "ready" ? subagents.entries : undefined;
  const signature = tasks
    .flatMap((task) => {
      if (task.startedRunId === undefined) return [];
      const entry = entries?.find((candidate) => candidate.runId === String(task.startedRunId));
      return [
        `${String(task.startedRunId)}:${entry?.lifecycleStatus ?? ""}:${entry?.resultDeliveryOutcome ?? ""}`,
      ];
    })
    .join("|");
  const seen = useRef(signature);
  useEffect(() => {
    if (seen.current === signature) return;
    seen.current = signature;
    if (signature !== "") refresh?.();
  }, [refresh, signature]);
}

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { AppState } from "react-native";
import type { MobileRemoteTransport } from "@octant/client-runtime";
import {
  createPlaybookClient,
  PlaybookClientFailure,
} from "@octant/client-runtime/playbook-client";
import type {
  PlaybookPersonCommand,
  PlaybookRun,
  PlaybookRunStepState,
  PlaybookStep,
  PlaybooksView,
} from "@octant/contracts/playbook";
import { samePolledValue } from "../runtime/usePolledResource";
import { t } from "../language/translate";

export interface WaitingPlaybookAsk {
  readonly run: PlaybookRun;
  readonly stepNumber: number;
  readonly step: PlaybookStep;
  readonly state: PlaybookRunStepState;
}

export interface CoordinatorPlaybooksState {
  readonly view: PlaybooksView | undefined;
  readonly liveRuns: ReadonlyArray<PlaybookRun>;
  readonly waitingAsks: ReadonlyArray<WaitingPlaybookAsk>;
  readonly summaryLabel: string | undefined;
  readonly busy: boolean;
  readonly message: string | undefined;
  readonly readProblem?: "failed" | "refused" | undefined;
  readonly refresh: () => void;
  readonly execute: (command: PlaybookPersonCommand) => Promise<boolean>;
}

const POLL_INTERVAL_MS = 10_000;

/**
 * Polls a Code coordinator thread's playbooks and live runs while active in
 * the foreground and executes person commands (answer/withdraw/retry/stop/delete).
 */
export function useCoordinatorPlaybooks(input: {
  readonly transport: MobileRemoteTransport | undefined;
  readonly threadId: string | undefined;
  readonly enabled: boolean;
  /** False when the paired computer is stale or unreachable; blocks delayed confirmations too. */
  readonly allowMutations?: boolean;
  readonly blockedMessage?: string;
}): CoordinatorPlaybooksState {
  const { transport, threadId, enabled } = input;
  const blockedMessageRef = useRef(input.blockedMessage);
  blockedMessageRef.current = input.blockedMessage;
  const client = useMemo(
    () => (transport === undefined ? undefined : createPlaybookClient({ transport })),
    [transport],
  );
  const [state, setState] = useState<{
    readonly threadId: string;
    readonly client: typeof client;
    readonly view: PlaybooksView | undefined;
    readonly problem?: "failed" | "refused";
  }>();
  const [revision, setRevision] = useState(0);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<string>();
  const current =
    enabled && threadId !== undefined && state?.threadId === threadId && state.client === client
      ? state
      : undefined;
  // A confirmation can outlive the read or session that offered it.
  const writable = useRef<typeof current>(undefined);
  writable.current = input.allowMutations !== false && !current?.problem ? current : undefined;

  const refresh = useCallback(() => {
    setRevision((value) => value + 1);
  }, []);

  useEffect(() => {
    setMessage(undefined);
  }, [client, threadId]);

  useEffect(() => {
    if (!enabled || client === undefined || threadId === undefined) return;
    let disposed = false;
    let generation = 0;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const isActive = () =>
      AppState?.currentState === undefined || AppState.currentState === "active";
    const read = async () => {
      if (disposed || !isActive()) return;
      const run = ++generation;
      clearTimeout(timer);
      timer = undefined;
      try {
        const nextView = await client.read(threadId);
        if (!disposed && run === generation) {
          setState((previous) =>
            previous?.threadId === threadId &&
            previous.client === client &&
            previous.problem === undefined &&
            samePolledValue(previous.view, nextView)
              ? previous
              : { client, threadId, view: nextView },
          );
        }
      } catch (error) {
        if (!disposed && run === generation) {
          const problem =
            error instanceof PlaybookClientFailure && (error.status === 401 || error.status === 403)
              ? "refused"
              : "failed";
          setState((previous) => {
            const same = previous?.client === client && previous.threadId === threadId;
            if (same && previous.problem === problem) return previous;
            return {
              client,
              threadId,
              problem,
              view: same && problem === "failed" ? previous.view : undefined,
            };
          });
        }
      }
      if (!disposed && run === generation && isActive()) {
        timer = setTimeout(() => void read(), POLL_INTERVAL_MS);
      }
    };
    void read();
    const subscription =
      typeof AppState?.addEventListener === "function"
        ? AppState.addEventListener("change", (next) => {
            generation += 1;
            clearTimeout(timer);
            timer = undefined;
            if (next === "active") void read();
          })
        : undefined;
    return () => {
      disposed = true;
      generation += 1;
      clearTimeout(timer);
      subscription?.remove();
    };
  }, [client, enabled, revision, threadId]);

  const execute = useCallback(
    async (command: PlaybookPersonCommand): Promise<boolean> => {
      if (
        !writable.current ||
        writable.current.client !== client ||
        writable.current.threadId !== threadId
      ) {
        setMessage(
          blockedMessageRef.current ??
            t("This computer is out of reach right now. Playbook changes are paused."),
        );
        return false;
      }
      if (client === undefined) return false;
      setBusy(true);
      setMessage(undefined);
      try {
        const result = await client.execute(command);
        if (result.status === "ok") {
          setRevision((value) => value + 1);
          return true;
        }
        setMessage(result.message);
        return false;
      } catch (error) {
        setMessage(
          error instanceof PlaybookClientFailure
            ? error.message
            : t("The playbook command could not reach the host."),
        );
        return false;
      } finally {
        setBusy(false);
      }
    },
    [client, threadId],
  );

  const view = current?.view;
  const liveRuns = useMemo(
    () => (view?.runs ?? []).filter((run) => run.settled === undefined),
    [view],
  );
  const waitingAsks = useMemo<ReadonlyArray<WaitingPlaybookAsk>>(() => {
    const asks: WaitingPlaybookAsk[] = [];
    for (const run of liveRuns) {
      run.steps.forEach((step, index) => {
        const stepState = run.stepStates.find((entry) => entry.step === index + 1);
        if (stepState?.status === "waiting-for-person" && step.question !== undefined) {
          asks.push({ run, stepNumber: index + 1, step, state: stepState });
        }
      });
    }
    return asks;
  }, [liveRuns]);

  const summaryLabel = useMemo(() => {
    if (waitingAsks.length > 0) return t("Playbook: Needs answer");
    const first = liveRuns[0];
    if (first === undefined) return undefined;
    const done = first.stepStates.filter((entry) => entry.status === "done").length;
    return `Playbook: ${String(done)}/${String(first.steps.length)}`;
  }, [liveRuns, waitingAsks.length]);

  return {
    view,
    liveRuns,
    waitingAsks,
    summaryLabel,
    busy,
    message,
    readProblem: current?.problem,
    refresh,
    execute,
  };
}

import {
  ScriptedWorkflowClientFailure,
  type ScriptedWorkflowClient,
} from "@octant/client-runtime/scripted-workflow-client";
import type {
  ScriptedWorkflowRouteChoices,
  ScriptedWorkflowRouteCommand,
  ScriptedWorkflowRouteDefinitionAnswer,
  ScriptedWorkflowRouteDefinitionsAnswer,
  ScriptedWorkflowRouteRefusal,
  ScriptedWorkflowRouteRevisionAnswer,
  ScriptedWorkflowRouteRunStatus,
  ScriptedWorkflowRouteRunSummary,
} from "@octant/contracts/scripted-workflow-routes";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type {
  WorkflowCommandOutcome,
  WorkflowFoundRun,
  WorkflowStepLoad,
  WorkflowsLoad,
} from "./workflowLoads";

/**
 * Server-backed state for the Workflows page: the Project's runs, the run
 * the person opened, its steps, the definition files, and the commands the
 * page sends. The host's client is the only transport. A refused or failed
 * re-read keeps what is on screen, and a command whose answer was lost is
 * resent under the same id, which the host answers once.
 */

type DistributiveOmit<T, K extends PropertyKey> = T extends unknown ? Omit<T, K> : never;

/** A command the page sends, before the controller gives it its command id. */
export type WorkflowsCommandDraft = DistributiveOmit<
  Exclude<ScriptedWorkflowRouteCommand, { kind: "signal" | "validate" }>,
  "commandId"
>;

export interface WorkflowsRunPage {
  readonly items: ReadonlyArray<ScriptedWorkflowRouteRunSummary>;
  readonly next?: string | undefined;
}

export interface WorkflowsController {
  readonly runs: WorkflowsLoad<WorkflowsRunPage>;
  readonly runFilter: {
    readonly workflow?: string;
    readonly status?: ScriptedWorkflowRouteRunStatus;
  };
  readonly setRunFilter: (filter: WorkflowsController["runFilter"]) => void;
  readonly loadMoreRuns: () => void;
  readonly selectedRunId: string | undefined;
  readonly selectRun: (runId: string | undefined) => void;
  readonly run: WorkflowsLoad<WorkflowFoundRun> | undefined;
  readonly steps: ReadonlyMap<number, WorkflowStepLoad>;
  readonly expandStep: (seq: number) => void;
  readonly loadMoreSteps: () => void;
  readonly definitions: WorkflowsLoad<ScriptedWorkflowRouteDefinitionsAnswer>;
  readonly loadMoreDefinitions: () => void;
  readonly readDefinition: (
    name: string,
    choices?: ScriptedWorkflowRouteChoices,
  ) => Promise<WorkflowsLoad<ScriptedWorkflowRouteDefinitionAnswer>>;
  readonly readRevision: (
    runId: string,
  ) => Promise<WorkflowsLoad<ScriptedWorkflowRouteRevisionAnswer>>;
  readonly command: (draft: WorkflowsCommandDraft) => Promise<WorkflowCommandOutcome>;
  readonly signal: (input: {
    readonly runId: string;
    readonly waitId: string;
    readonly value: unknown;
  }) => Promise<WorkflowCommandOutcome>;
  readonly refresh: () => void;
}

export interface WorkflowsControllerOptions {
  readonly client: ScriptedWorkflowClient;
  readonly projectId: string | undefined;
  readonly generateId?: () => string;
  readonly pollMs?: number;
}

const RUN_PAGE_LIMIT = 50;
const DEFAULT_POLL_MS = 5_000;
const NO_PROJECT = { status: "refused", reason: "no-project" } as const;
const TOO_LARGE_RUN = "This run is too large to show here.";
const NOT_REACHED = "The workflow request did not reach this computer.";

function isAbort(error: unknown): boolean {
  return error instanceof ScriptedWorkflowClientFailure && error.category === "aborted";
}

function failureMessage(error: unknown): string {
  return error instanceof ScriptedWorkflowClientFailure ? error.message : NOT_REACHED;
}

function isLost(error: unknown): boolean {
  return (
    error instanceof ScriptedWorkflowClientFailure &&
    (error.category === "network" || error.category === "http")
  );
}

/** What a failed re-read becomes: the old answer when there was one. */
function keepOr<T>(
  previous: WorkflowsLoad<T> | undefined,
  next: WorkflowsLoad<T>,
): WorkflowsLoad<T> {
  return previous?.status === "ready" && next.status !== "ready" ? previous : next;
}

function refusedLoad(refusal: ScriptedWorkflowRouteRefusal): WorkflowsLoad<never> {
  return {
    status: "refused",
    reason: refusal.reason,
    ...(refusal.message === undefined ? {} : { message: refusal.message }),
  };
}

/**
 * A first page read again keeps the older pages the person already loaded, so
 * a poll does not throw away what "Load more" fetched, and drops what the
 * refreshed first page no longer holds.
 */
function mergeFirstPage<T>(
  previous: { readonly items: ReadonlyArray<T>; readonly next?: string | undefined } | undefined,
  fresh: { readonly items: ReadonlyArray<T>; readonly next?: string | undefined },
  key: (item: T) => string,
): { readonly items: ReadonlyArray<T>; readonly next?: string | undefined } {
  // A page with no cursor is the whole list, so whatever it lacks has left it.
  if (fresh.next === undefined) return fresh;
  if (previous === undefined || previous.items.length <= fresh.items.length) return fresh;
  // Only what follows the first page was loaded with "Load more"; an entry
  // missing from the first page itself no longer belongs to the list.
  const seen = new Set(fresh.items.map(key));
  const tail = previous.items.slice(fresh.items.length).filter((item) => !seen.has(key(item)));
  return {
    items: [...fresh.items, ...tail],
    ...(previous.next === undefined ? {} : { next: previous.next }),
  };
}

function stableKey(value: unknown): string {
  return JSON.stringify(value, (_key, inner: unknown) =>
    inner !== null && typeof inner === "object" && !Array.isArray(inner)
      ? Object.fromEntries(Object.entries(inner).sort(([a], [b]) => a.localeCompare(b)))
      : inner,
  );
}

interface LostCommand {
  readonly commandId: string;
  readonly pauseVersion: number | undefined;
}

export function useWorkflowsController(options: WorkflowsControllerOptions): WorkflowsController {
  const { client, projectId } = options;
  const pollMs = options.pollMs ?? DEFAULT_POLL_MS;
  const generateIdRef = useRef(options.generateId);
  generateIdRef.current = options.generateId;

  const [runFilter, setRunFilterState] = useState<WorkflowsController["runFilter"]>({});
  const [runs, setRuns] = useState<WorkflowsLoad<WorkflowsRunPage>>({ status: "loading" });
  const [selectedRunId, setSelectedRunId] = useState<string | undefined>(undefined);
  const [run, setRun] = useState<WorkflowsLoad<WorkflowFoundRun> | undefined>(undefined);
  const [steps, setSteps] = useState<ReadonlyMap<number, WorkflowStepLoad>>(new Map());
  const [definitions, setDefinitions] = useState<
    WorkflowsLoad<ScriptedWorkflowRouteDefinitionsAnswer>
  >({ status: "loading" });
  const [generation, setGeneration] = useState(0);
  const [tick, setTick] = useState(0);

  const runsRef = useRef(runs);
  runsRef.current = runs;
  const runRef = useRef(run);
  runRef.current = run;
  const definitionsRef = useRef(definitions);
  definitionsRef.current = definitions;
  const runsKey = useRef<string | undefined>(undefined);
  const runKey = useRef<string | undefined>(undefined);
  const definitionsKey = useRef<string | undefined>(undefined);
  const stepAborts = useRef(new Set<AbortController>());
  const moreAbort = useRef<AbortController | undefined>(undefined);
  const definitionAbort = useRef<AbortController | undefined>(undefined);
  const lostCommands = useRef(new Map<string, LostCommand>());
  const signalIds = useRef(new Map<string, string>());

  const newId = useCallback((): string => generateIdRef.current?.() ?? crypto.randomUUID(), []);

  const refresh = useCallback(() => setGeneration((value) => value + 1), []);

  // The runs' first page: on a new Project or filter it starts over; on a
  // poll or a refresh it replaces what is shown only when it was read.
  const filterWorkflow = runFilter.workflow;
  const filterStatus = runFilter.status;
  useEffect(() => {
    if (projectId === undefined) {
      setRuns(NO_PROJECT);
      return undefined;
    }
    const key = stableKey([projectId, filterWorkflow, filterStatus]);
    if (runsKey.current !== key) {
      runsKey.current = key;
      setRuns({ status: "loading" });
    }
    const abort = new AbortController();
    void client
      .runs(
        {
          projectId,
          limit: RUN_PAGE_LIMIT,
          ...(filterWorkflow === undefined ? {} : { workflow: filterWorkflow }),
          ...(filterStatus === undefined ? {} : { status: filterStatus }),
        },
        abort.signal,
      )
      .then((answer): WorkflowsLoad<WorkflowsRunPage> => {
        if (answer.status === "refused") return refusedLoad(answer);
        if (answer.status === "item-too-large") {
          return { status: "failed", message: TOO_LARGE_RUN };
        }
        const previous = runsRef.current;
        const fresh: WorkflowsRunPage = {
          items: answer.items,
          ...(answer.next === undefined ? {} : { next: answer.next }),
        };
        return {
          status: "ready",
          value: mergeFirstPage(
            previous.status === "ready" ? previous.value : undefined,
            fresh,
            (item) => item.runId,
          ),
        };
      })
      .catch((error: unknown): WorkflowsLoad<WorkflowsRunPage> | undefined =>
        isAbort(error) ? undefined : { status: "failed", message: failureMessage(error) },
      )
      .then((next) => {
        if (next !== undefined && !abort.signal.aborted) {
          setRuns((previous) => keepOr(previous, next));
        }
      });
    return () => abort.abort();
  }, [client, projectId, filterWorkflow, filterStatus, generation, tick]);

  const loadMoreRuns = useCallback(() => {
    const current = runsRef.current;
    if (projectId === undefined || current.status !== "ready" || current.value.next === undefined) {
      return;
    }
    moreAbort.current?.abort();
    const abort = new AbortController();
    moreAbort.current = abort;
    const cursor = current.value.next;
    void client
      .runs(
        {
          projectId,
          limit: RUN_PAGE_LIMIT,
          cursor,
          ...(filterWorkflow === undefined ? {} : { workflow: filterWorkflow }),
          ...(filterStatus === undefined ? {} : { status: filterStatus }),
        },
        abort.signal,
      )
      .then((answer) => {
        if (abort.signal.aborted || answer.status !== "page") return;
        setRuns((previous) => {
          if (previous.status !== "ready") return previous;
          const seen = new Set(previous.value.items.map((item) => item.runId));
          return {
            status: "ready",
            value: {
              items: [...previous.value.items, ...answer.items.filter((i) => !seen.has(i.runId))],
              ...(answer.next === undefined ? {} : { next: answer.next }),
            },
          };
        });
      })
      .catch(() => undefined);
  }, [client, projectId, filterWorkflow, filterStatus]);

  // The opened run: its first page of steps, read again on a poll.
  useEffect(() => {
    if (selectedRunId === undefined) {
      runKey.current = undefined;
      for (const stepAbort of stepAborts.current) stepAbort.abort();
      setRun(undefined);
      return undefined;
    }
    if (runKey.current !== selectedRunId) {
      runKey.current = selectedRunId;
      // A step read of the run left behind must not land in this run's steps.
      for (const stepAbort of stepAborts.current) stepAbort.abort();
      setRun({ status: "loading" });
      setSteps(new Map());
    }
    const abort = new AbortController();
    void client
      .run({ runId: selectedRunId }, abort.signal)
      .then((answer): WorkflowsLoad<WorkflowFoundRun> => {
        if (answer.status === "refused") return refusedLoad(answer);
        if (answer.status === "item-too-large") {
          return { status: "failed", message: TOO_LARGE_RUN };
        }
        const previous = runRef.current;
        if (previous?.status !== "ready" || previous.value.run.runId !== answer.run.runId) {
          return { status: "ready", value: answer };
        }
        const merged = mergeFirstPage(previous.value.steps, answer.steps, (step) =>
          String(step.seq),
        );
        return { status: "ready", value: { ...answer, steps: merged } };
      })
      .catch((error: unknown): WorkflowsLoad<WorkflowFoundRun> | undefined =>
        isAbort(error) ? undefined : { status: "failed", message: failureMessage(error) },
      )
      .then((next) => {
        if (next !== undefined && !abort.signal.aborted) {
          setRun((previous) => keepOr(previous, next));
        }
      });
    return () => abort.abort();
  }, [client, selectedRunId, generation, tick]);

  // A signal id lasts while its wait is on the run.
  useEffect(() => {
    if (run?.status !== "ready") return;
    const open = new Set(run.value.waits.map((wait) => `${run.value.run.runId}:${wait.waitId}`));
    for (const key of signalIds.current.keys()) {
      if (!open.has(key)) signalIds.current.delete(key);
    }
  }, [run]);

  const loadMoreSteps = useCallback(() => {
    const current = runRef.current;
    if (current?.status !== "ready" || current.value.steps.next === undefined) return;
    const runId = current.value.run.runId;
    moreAbort.current?.abort();
    const abort = new AbortController();
    moreAbort.current = abort;
    void client
      .run({ runId, cursor: current.value.steps.next }, abort.signal)
      .then((answer) => {
        if (abort.signal.aborted || answer.status !== "found") return;
        setRun((previous) => {
          if (previous?.status !== "ready" || previous.value.run.runId !== runId) return previous;
          const seen = new Set(previous.value.steps.items.map((step) => step.seq));
          return {
            status: "ready",
            value: {
              ...previous.value,
              steps: {
                items: [
                  ...previous.value.steps.items,
                  ...answer.steps.items.filter((step) => !seen.has(step.seq)),
                ],
                ...(answer.steps.next === undefined ? {} : { next: answer.steps.next }),
              },
            },
          };
        });
      })
      .catch(() => undefined);
  }, [client]);

  const expandStep = useCallback(
    (seq: number) => {
      const current = runRef.current;
      if (current?.status !== "ready") return;
      const runId = current.value.run.runId;
      const abort = new AbortController();
      stepAborts.current.add(abort);
      setSteps((previous) => new Map(previous).set(seq, { status: "loading" }));
      const settle = (load: WorkflowStepLoad) => {
        if (abort.signal.aborted || String(runKey.current) !== String(runId)) return;
        setSteps((previous) => new Map(previous).set(seq, load));
      };
      void client
        .step({ runId, seq }, abort.signal)
        .then((answer) => {
          if (answer.status === "found") settle({ status: "found", step: answer.step });
          else if (answer.status === "item-too-large") {
            settle({ status: "too-large", bytes: answer.bytes });
          } else settle({ status: "failed", message: answer.message ?? answer.reason });
        })
        .catch((error: unknown) => {
          if (!isAbort(error)) settle({ status: "failed", message: failureMessage(error) });
        })
        .finally(() => stepAborts.current.delete(abort));
    },
    [client],
  );

  // The definition files; a new Project starts over.
  useEffect(() => {
    if (projectId === undefined) {
      setDefinitions(NO_PROJECT);
      return undefined;
    }
    if (definitionsKey.current !== projectId) {
      definitionsKey.current = projectId;
      setDefinitions({ status: "loading" });
    }
    const abort = new AbortController();
    void client
      .definitions({ projectId }, abort.signal)
      .then((answer): WorkflowsLoad<ScriptedWorkflowRouteDefinitionsAnswer> => {
        if (answer.status === "refused") return refusedLoad(answer);
        if (answer.status === "page") {
          const previous = definitionsRef.current;
          if (previous.status === "ready" && previous.value.status === "page") {
            return {
              status: "ready",
              value: { status: "page", ...mergeFirstPage(previous.value, answer, (d) => d.name) },
            };
          }
        }
        return { status: "ready", value: answer };
      })
      .catch((error: unknown): WorkflowsLoad<ScriptedWorkflowRouteDefinitionsAnswer> | undefined =>
        isAbort(error) ? undefined : { status: "failed", message: failureMessage(error) },
      )
      .then((next) => {
        if (next !== undefined && !abort.signal.aborted) {
          setDefinitions((previous) => keepOr(previous, next));
        }
      });
    return () => abort.abort();
  }, [client, projectId, generation]);

  const loadMoreDefinitions = useCallback(() => {
    const current = definitionsRef.current;
    if (
      projectId === undefined ||
      current.status !== "ready" ||
      current.value.status !== "page" ||
      current.value.next === undefined
    ) {
      return;
    }
    const cursor = current.value.next;
    void client
      .definitions({ projectId, cursor })
      .then((answer) => {
        if (answer.status !== "page") return;
        setDefinitions((previous) => {
          if (previous.status !== "ready" || previous.value.status !== "page") return previous;
          const seen = new Set(previous.value.items.map((item) => item.name));
          return {
            status: "ready",
            value: {
              status: "page",
              items: [...previous.value.items, ...answer.items.filter((i) => !seen.has(i.name))],
              ...(answer.next === undefined ? {} : { next: answer.next }),
            },
          };
        });
      })
      .catch(() => undefined);
  }, [client, projectId]);

  const readDefinition = useCallback(
    async (
      name: string,
      choices?: ScriptedWorkflowRouteChoices,
    ): Promise<WorkflowsLoad<ScriptedWorkflowRouteDefinitionAnswer>> => {
      if (projectId === undefined) return NO_PROJECT;
      definitionAbort.current?.abort();
      const abort = new AbortController();
      definitionAbort.current = abort;
      try {
        const answer = await client.definition(
          { projectId, name, ...(choices === undefined ? {} : { choices }) },
          abort.signal,
        );
        return answer.status === "refused"
          ? refusedLoad(answer)
          : { status: "ready", value: answer };
      } catch (error) {
        // A read a newer one replaced is no answer: the caller waits on the newer.
        return isAbort(error)
          ? { status: "loading" }
          : { status: "failed", message: failureMessage(error) };
      }
    },
    [client, projectId],
  );

  const readRevision = useCallback(
    async (runId: string): Promise<WorkflowsLoad<ScriptedWorkflowRouteRevisionAnswer>> => {
      try {
        const answer = await client.revision({ runId });
        return answer.status === "refused"
          ? refusedLoad(answer)
          : { status: "ready", value: answer };
      } catch (error) {
        return { status: "failed", message: failureMessage(error) };
      }
    },
    [client],
  );

  const command = useCallback(
    async (draft: WorkflowsCommandDraft): Promise<WorkflowCommandOutcome> => {
      const key = stableKey(draft);
      const current = runRef.current;
      // Only a command that answers one pause depends on that pause's version;
      // a start, enable or disable keeps its id whatever run is open.
      const pauseVersion =
        "pausedAt" in draft &&
        "runId" in draft &&
        current?.status === "ready" &&
        String(current.value.run.runId) === String(draft.runId)
          ? current.value.run.pause?.version
          : undefined;
      const lost = lostCommands.current.get(key);
      const reuse = lost !== undefined && lost.pauseVersion === pauseVersion;
      const commandId = reuse ? lost.commandId : newId();
      try {
        const answer = await client.command({
          ...draft,
          commandId,
        } as ScriptedWorkflowRouteCommand);
        lostCommands.current.delete(key);
        refresh();
        if (answer.status === "refused") {
          return {
            status: "refused",
            reason: answer.reason,
            ...(answer.message === undefined ? {} : { message: answer.message }),
            refusal: answer,
          };
        }
        return { status: "done", answer };
      } catch (error) {
        if (isLost(error)) {
          lostCommands.current.set(key, { commandId, pauseVersion });
          return { status: "lost" };
        }
        lostCommands.current.delete(key);
        return {
          status: "refused",
          reason: "unavailable",
          message: failureMessage(error),
        };
      }
    },
    [client, newId, refresh],
  );

  const signal = useCallback(
    async (input: {
      readonly runId: string;
      readonly waitId: string;
      readonly value: unknown;
    }): Promise<WorkflowCommandOutcome> => {
      const key = `${input.runId}:${input.waitId}`;
      let signalId = signalIds.current.get(key);
      if (signalId === undefined) {
        signalId = newId();
        signalIds.current.set(key, signalId);
      }
      try {
        const answer = await client.command({
          kind: "signal",
          runId: input.runId,
          waitId: input.waitId,
          signalId,
          value: input.value,
        } as ScriptedWorkflowRouteCommand);
        refresh();
        if (answer.status === "refused") {
          return {
            status: "refused",
            reason: answer.reason,
            ...(answer.message === undefined ? {} : { message: answer.message }),
            refusal: answer,
          };
        }
        return { status: "done", answer };
      } catch (error) {
        if (isLost(error)) {
          // The wait may have taken the signal; the run says whether it is still open.
          setTick((value) => value + 1);
          return { status: "lost" };
        }
        return { status: "refused", reason: "unavailable", message: failureMessage(error) };
      }
    },
    [client, newId, refresh],
  );

  const selectRun = useCallback((runId: string | undefined) => setSelectedRunId(runId), []);
  const setRunFilter = useCallback(
    (filter: WorkflowsController["runFilter"]) => setRunFilterState(filter),
    [],
  );

  const active =
    (runs.status === "ready" && runs.value.items.some((item) => item.status !== "ended")) ||
    (run?.status === "ready" && run.value.run.status !== "ended");
  useEffect(() => {
    if (!active) return undefined;
    const id = setInterval(() => {
      if (document.visibilityState === "visible") setTick((value) => value + 1);
    }, pollMs);
    return () => clearInterval(id);
  }, [active, pollMs]);

  useEffect(() => {
    const stepControllers = stepAborts.current;
    return () => {
      for (const abort of stepControllers) abort.abort();
      moreAbort.current?.abort();
      definitionAbort.current?.abort();
    };
  }, []);

  return useMemo(
    () => ({
      runs,
      runFilter,
      setRunFilter,
      loadMoreRuns,
      selectedRunId,
      selectRun,
      run,
      steps,
      expandStep,
      loadMoreSteps,
      definitions,
      loadMoreDefinitions,
      readDefinition,
      readRevision,
      command,
      signal,
      refresh,
    }),
    [
      runs,
      runFilter,
      setRunFilter,
      loadMoreRuns,
      selectedRunId,
      selectRun,
      run,
      steps,
      expandStep,
      loadMoreSteps,
      definitions,
      loadMoreDefinitions,
      readDefinition,
      readRevision,
      command,
      signal,
      refresh,
    ],
  );
}

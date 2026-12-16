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
  /** True from a Load more until the read it started settles. */
  readonly loadingMoreRuns: boolean;
  readonly selectedRunId: string | undefined;
  readonly selectRun: (runId: string | undefined) => void;
  readonly run: WorkflowsLoad<WorkflowFoundRun> | undefined;
  readonly steps: ReadonlyMap<number, WorkflowStepLoad>;
  readonly expandStep: (seq: number) => void;
  readonly loadMoreSteps: () => void;
  readonly loadingMoreSteps: boolean;
  readonly definitions: WorkflowsLoad<ScriptedWorkflowRouteDefinitionsAnswer>;
  readonly loadMoreDefinitions: () => void;
  readonly loadingMoreDefinitions: boolean;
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

interface ListPage<T> {
  readonly items: ReadonlyArray<T>;
  readonly next?: string | undefined;
}

/** A list's first answer: a page to follow, or a whole answer with nothing to page. */
type FirstListRead<V, T> =
  | {
      readonly status: "page";
      readonly page: ListPage<T>;
      readonly value: (page: ListPage<T>) => V;
    }
  | { readonly status: "whole"; readonly load: WorkflowsLoad<V> };

/** How one paged list is read from the host. Undefined from `more` means the page was not a page. */
interface ListSource<V, T> {
  readonly first: (signal: AbortSignal) => Promise<FirstListRead<V, T>>;
  readonly more: (cursor: string, signal: AbortSignal) => Promise<ListPage<T> | undefined>;
  readonly itemKey: (item: T) => string;
  readonly pageOf: (value: V) => ListPage<T> | undefined;
}

/**
 * One read of a list: the first page, then cursors until at least `wanted`
 * items are held or the list ends. What it read replaces the list, so an item
 * that left it does not come back, and one pushed past the first page by a new
 * one is read again on a later page. Pages read at different moments can
 * overlap, so an item seen twice counts once; a cursor that comes back round
 * ends the list rather than looping. Undefined when a later page is not a page:
 * the list on screen stays.
 */
async function readList<V, T>(
  source: ListSource<V, T>,
  wanted: number,
  signal: AbortSignal,
): Promise<WorkflowsLoad<V> | undefined> {
  const first = await source.first(signal);
  if (first.status === "whole") return first.load;
  let items = first.page.items;
  let next = first.page.next;
  const followed = new Set<string>();
  while (next !== undefined && items.length < wanted) {
    if (followed.has(next)) {
      next = undefined;
      break;
    }
    followed.add(next);
    const page = await source.more(next, signal);
    if (page === undefined) return undefined;
    const seen = new Set(items.map(source.itemKey));
    items = [...items, ...page.items.filter((item) => !seen.has(source.itemKey(item)))];
    next = page.next;
  }
  return { status: "ready", value: first.value(next === undefined ? { items } : { items, next }) };
}

interface ListReader<V> {
  /** Undefined while the list has no key: nothing to read. */
  readonly load: WorkflowsLoad<V> | undefined;
  /** True while a read of this list is in flight. */
  readonly reading: boolean;
  readonly loadingMore: boolean;
  readonly loadMore: () => void;
  readonly reread: () => void;
}

const LOADING = { status: "loading" } as const;

/**
 * The one reader of a paged list. A new key starts over at the first page;
 * Load more widens how many items every later read follows; a refresh or a
 * poll reads the list again to that width. Each of these aborts the read in
 * flight, and only the newest read's answer is applied, so a Load more, a
 * refresh and a poll cannot race each other. A failed read keeps the last
 * good list of the same key.
 */
function useListReader<V, T>(input: {
  readonly key: string | undefined;
  readonly refresh: number;
  readonly source: ListSource<V, T>;
}): ListReader<V> {
  const { key, refresh } = input;
  const sourceRef = useRef(input.source);
  sourceRef.current = input.source;
  const [shown, setShown] = useState<
    { readonly key: string; readonly load: WorkflowsLoad<V> } | undefined
  >(undefined);
  const [wanted, setWanted] = useState<{ readonly key: string; readonly count: number }>();
  const [moreFor, setMoreFor] = useState<string | undefined>(undefined);
  const [reads, setReads] = useState(0);
  const [reading, setReading] = useState(true);

  const load: WorkflowsLoad<V> | undefined =
    key === undefined ? undefined : shown?.key === key ? shown.load : LOADING;
  const wantedCount = wanted !== undefined && wanted.key === key ? wanted.count : 0;

  useEffect(() => {
    if (key === undefined) {
      setReading(false);
      return undefined;
    }
    const abort = new AbortController();
    setReading(true);
    void readList(sourceRef.current, wantedCount, abort.signal)
      .catch((error: unknown): WorkflowsLoad<V> | undefined =>
        isAbort(error) ? undefined : { status: "failed", message: failureMessage(error) },
      )
      .then((next) => {
        if (abort.signal.aborted) return;
        if (next !== undefined) {
          setShown((previous) => ({
            key,
            load: keepOr(previous?.key === key ? previous.load : undefined, next),
          }));
        }
        setMoreFor(undefined);
        setReading(false);
      });
    return () => abort.abort();
  }, [key, wantedCount, refresh, reads]);

  const loadRef = useRef(load);
  loadRef.current = load;
  const loadingMore = key !== undefined && moreFor === key;
  const loadingMoreRef = useRef(loadingMore);
  loadingMoreRef.current = loadingMore;

  const loadMore = useCallback(() => {
    const current = loadRef.current;
    if (key === undefined || loadingMoreRef.current || current?.status !== "ready") return;
    const page = sourceRef.current.pageOf(current.value);
    if (page?.next === undefined) return;
    setWanted({ key, count: page.items.length + 1 });
    setMoreFor(key);
    setReads((value) => value + 1);
  }, [key]);

  const reread = useCallback(() => setReads((value) => value + 1), []);

  return { load, reading, loadingMore, loadMore, reread };
}

/** After each read settles, the next poll waits `ms`, and only while the page is visible. */
function usePollAfterRead(active: boolean, ms: number, reread: () => void): void {
  useEffect(() => {
    if (!active) return undefined;
    let id: ReturnType<typeof setTimeout> | undefined;
    const wait = () => {
      id = setTimeout(() => {
        if (document.visibilityState === "visible") reread();
        else wait();
      }, ms);
    };
    wait();
    return () => clearTimeout(id);
  }, [active, ms, reread]);
}

const clientIds = new WeakMap<object, number>();
let lastClientId = 0;
/** A key part that changes when the page is handed a different client. */
function clientKey(client: object): number {
  let id = clientIds.get(client);
  if (id === undefined) {
    lastClientId += 1;
    id = lastClientId;
    clientIds.set(client, id);
  }
  return id;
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
  const [selectedRunId, setSelectedRunId] = useState<string | undefined>(undefined);
  const [steps, setSteps] = useState<ReadonlyMap<number, WorkflowStepLoad>>(new Map());
  const [generation, setGeneration] = useState(0);

  const runKey = useRef<string | undefined>(undefined);
  const stepAborts = useRef(new Set<AbortController>());
  const definitionAbort = useRef<AbortController | undefined>(undefined);
  const lostCommands = useRef(new Map<string, LostCommand>());
  const signalIds = useRef(new Map<string, string>());

  const newId = useCallback((): string => generateIdRef.current?.() ?? crypto.randomUUID(), []);

  const refresh = useCallback(() => setGeneration((value) => value + 1), []);

  const filterWorkflow = runFilter.workflow;
  const filterStatus = runFilter.status;
  const runsFilter =
    projectId === undefined
      ? undefined
      : {
          projectId,
          limit: RUN_PAGE_LIMIT,
          ...(filterWorkflow === undefined ? {} : { workflow: filterWorkflow }),
          ...(filterStatus === undefined ? {} : { status: filterStatus }),
        };
  const runsReader = useListReader<WorkflowsRunPage, ScriptedWorkflowRouteRunSummary>({
    key:
      runsFilter === undefined
        ? undefined
        : stableKey([clientKey(client), projectId, filterWorkflow, filterStatus]),
    refresh: generation,
    source: {
      first: async (signal) => {
        if (runsFilter === undefined) return { status: "whole", load: NO_PROJECT };
        const answer = await client.runs(runsFilter, signal);
        if (answer.status === "refused") return { status: "whole", load: refusedLoad(answer) };
        if (answer.status === "item-too-large") {
          return { status: "whole", load: { status: "failed", message: TOO_LARGE_RUN } };
        }
        return { status: "page", page: answer, value: (read) => read };
      },
      more: async (cursor, signal) => {
        if (runsFilter === undefined) return undefined;
        const more = await client.runs({ ...runsFilter, cursor }, signal);
        return more.status === "page" ? more : undefined;
      },
      itemKey: (item) => item.runId,
      pageOf: (value) => value,
    },
  });
  const runs = runsReader.load ?? NO_PROJECT;
  const rereadRuns = runsReader.reread;

  // A step read of the run left behind must not land in the next run's steps.
  useEffect(() => {
    runKey.current = selectedRunId;
    for (const stepAbort of stepAborts.current) stepAbort.abort();
    setSteps(new Map());
  }, [selectedRunId]);

  type FoundStep = WorkflowFoundRun["steps"]["items"][number];
  const runReader = useListReader<WorkflowFoundRun, FoundStep>({
    key: selectedRunId === undefined ? undefined : stableKey([clientKey(client), selectedRunId]),
    refresh: generation,
    source: {
      first: async (signal) => {
        if (selectedRunId === undefined) return { status: "whole", load: LOADING };
        const answer = await client.run({ runId: selectedRunId }, signal);
        if (answer.status === "refused") return { status: "whole", load: refusedLoad(answer) };
        if (answer.status === "item-too-large") {
          return { status: "whole", load: { status: "failed", message: TOO_LARGE_RUN } };
        }
        return {
          status: "page",
          page: answer.steps,
          value: (read) => ({ ...answer, steps: read }),
        };
      },
      more: async (cursor, signal) => {
        if (selectedRunId === undefined) return undefined;
        const more = await client.run({ runId: selectedRunId, cursor }, signal);
        return more.status === "found" ? more.steps : undefined;
      },
      itemKey: (step) => String(step.seq),
      pageOf: (value) => value.steps,
    },
  });
  const run = runReader.load;
  const rereadRun = runReader.reread;
  const runRef = useRef(run);
  runRef.current = run;

  // A signal id lasts while its wait is on the run.
  useEffect(() => {
    if (run?.status !== "ready") return;
    const open = new Set(run.value.waits.map((wait) => `${run.value.run.runId}:${wait.waitId}`));
    for (const key of signalIds.current.keys()) {
      if (!open.has(key)) signalIds.current.delete(key);
    }
  }, [run]);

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

  type DefinitionItem = Extract<
    ScriptedWorkflowRouteDefinitionsAnswer,
    { status: "page" }
  >["items"][number];
  const definitionsReader = useListReader<ScriptedWorkflowRouteDefinitionsAnswer, DefinitionItem>({
    key: projectId === undefined ? undefined : stableKey([clientKey(client), projectId]),
    refresh: generation,
    source: {
      first: async (signal) => {
        if (projectId === undefined) return { status: "whole", load: NO_PROJECT };
        const answer = await client.definitions({ projectId }, signal);
        if (answer.status === "refused") return { status: "whole", load: refusedLoad(answer) };
        if (answer.status !== "page") {
          return { status: "whole", load: { status: "ready", value: answer } };
        }
        return { status: "page", page: answer, value: (read) => ({ status: "page", ...read }) };
      },
      more: async (cursor, signal) => {
        if (projectId === undefined) return undefined;
        const more = await client.definitions({ projectId, cursor }, signal);
        return more.status === "page" ? more : undefined;
      },
      itemKey: (definition) => definition.name,
      pageOf: (value) => (value.status === "page" ? value : undefined),
    },
  });
  const definitions = definitionsReader.load ?? NO_PROJECT;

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
          rereadRun();
          return { status: "lost" };
        }
        return { status: "refused", reason: "unavailable", message: failureMessage(error) };
      }
    },
    [client, newId, refresh, rereadRun],
  );

  const selectRun = useCallback((runId: string | undefined) => setSelectedRunId(runId), []);
  const setRunFilter = useCallback(
    (filter: WorkflowsController["runFilter"]) => setRunFilterState(filter),
    [],
  );

  const active =
    (runs.status === "ready" && runs.value.items.some((item) => item.status !== "ended")) ||
    (run?.status === "ready" && run.value.run.status !== "ended");
  usePollAfterRead(active && projectId !== undefined && !runsReader.reading, pollMs, rereadRuns);
  usePollAfterRead(active && selectedRunId !== undefined && !runReader.reading, pollMs, rereadRun);

  useEffect(() => {
    const stepControllers = stepAborts.current;
    return () => {
      for (const abort of stepControllers) abort.abort();
      definitionAbort.current?.abort();
    };
  }, []);

  const loadMoreRuns = runsReader.loadMore;
  const loadingMoreRuns = runsReader.loadingMore;
  const loadMoreSteps = runReader.loadMore;
  const loadingMoreSteps = runReader.loadingMore;
  const loadMoreDefinitions = definitionsReader.loadMore;
  const loadingMoreDefinitions = definitionsReader.loadingMore;
  return useMemo(
    () => ({
      runs,
      runFilter,
      setRunFilter,
      loadMoreRuns,
      loadingMoreRuns,
      selectedRunId,
      selectRun,
      run,
      steps,
      expandStep,
      loadMoreSteps,
      loadingMoreSteps,
      definitions,
      loadMoreDefinitions,
      loadingMoreDefinitions,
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
      loadingMoreRuns,
      selectedRunId,
      selectRun,
      run,
      steps,
      expandStep,
      loadMoreSteps,
      loadingMoreSteps,
      definitions,
      loadMoreDefinitions,
      loadingMoreDefinitions,
      readDefinition,
      readRevision,
      command,
      signal,
      refresh,
    ],
  );
}

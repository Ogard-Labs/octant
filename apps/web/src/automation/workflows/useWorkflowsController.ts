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
  /** Why the last Load more could not read further, until the next one. */
  readonly loadMoreRunsFailure: string | undefined;
  /** Says how many runs the list on screen leaves out as too large to show. */
  readonly runsLeftOut: string | undefined;
  readonly selectedRunId: string | undefined;
  readonly selectRun: (runId: string | undefined) => void;
  readonly run: WorkflowsLoad<WorkflowFoundRun> | undefined;
  readonly steps: ReadonlyMap<number, WorkflowStepLoad>;
  readonly expandStep: (seq: number) => void;
  readonly loadMoreSteps: () => void;
  readonly loadingMoreSteps: boolean;
  readonly loadMoreStepsFailure: string | undefined;
  readonly stepsLeftOut: string | undefined;
  readonly definitions: WorkflowsLoad<ScriptedWorkflowRouteDefinitionsAnswer>;
  readonly loadMoreDefinitions: () => void;
  readonly loadingMoreDefinitions: boolean;
  readonly loadMoreDefinitionsFailure: string | undefined;
  readonly definitionsLeftOut: string | undefined;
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

/**
 * One answer of a paged list: a page, an item too large to show with the
 * cursor past it (none when it was the last), or a whole answer with nothing
 * to page (a refusal, a failure, or a folder that lists no file).
 */
type ListAnswer<V, T> =
  | {
      readonly status: "page";
      readonly page: ListPage<T>;
      readonly value: (page: ListPage<T>) => V;
    }
  | { readonly status: "too-large"; readonly skip: string | undefined }
  | { readonly status: "whole"; readonly load: WorkflowsLoad<V> };

/** How one paged list is read from the host. */
interface ListSource<V, T> {
  /** The page at `cursor`, or the first page when it is undefined. */
  readonly read: (cursor: string | undefined, signal: AbortSignal) => Promise<ListAnswer<V, T>>;
  /** The list when its only items are too large to show. */
  readonly empty: WorkflowsLoad<V>;
  readonly itemKey: (item: T) => string;
  readonly pageOf: (value: V) => ListPage<T> | undefined;
}

/** What one read of a list came to: the load, how many items it holds, and where it stopped. */
interface ListRead<V> {
  readonly load: WorkflowsLoad<V>;
  /** Undefined when the answer was whole, with nothing to page. */
  readonly reached: number | undefined;
  /** Why a later page was not read, when one was not. */
  readonly stopped: string | undefined;
  /** How many items too large to show the read left out. */
  readonly leftOut: number;
}

const PAGE_NOT_READ = "The next page could not be read.";

/**
 * One read of a list: the first page, then cursors until at least `wanted`
 * items are held or the list ends. What it read replaces the list, so an item
 * that left it does not come back, and one pushed past the first page by a new
 * one is read again on a later page. Pages read at different moments can
 * overlap, so an item seen twice counts once; a cursor that comes back round
 * ends the list rather than looping. An item too large to show is left out and
 * the read goes on from its `skip` cursor, on the first page as on a later
 * one, since asking for it again cannot succeed. A later page the host will
 * not give ends the read there, with that page's cursor as the next one; a skip
 * page it will not give ends the read with that answer, so readList retries.
 */
async function readListOnce<V, T>(
  source: ListSource<V, T>,
  wanted: number,
  signal: AbortSignal,
): Promise<ListRead<V>> {
  let leftOut = 0;
  const followed = new Set<string>();
  let first = await source.read(undefined, signal);
  while (first.status === "too-large") {
    leftOut += 1;
    const skip = first.skip;
    if (skip === undefined || followed.has(skip)) {
      return { load: source.empty, reached: 0, stopped: undefined, leftOut };
    }
    followed.add(skip);
    try {
      first = await source.read(skip, signal);
    } catch (error) {
      if (isAbort(error)) throw error;
      first = { status: "whole", load: { status: "failed", message: failureMessage(error) } };
    }
  }
  if (first.status === "whole") {
    // A skip page the host will not give stops the read like a later page.
    const stopped = followed.size > 0 ? notReadMessage(first.load) : undefined;
    return { load: first.load, reached: undefined, stopped, leftOut };
  }
  let items = first.page.items;
  let next = first.page.next;
  let stopped: string | undefined;
  while (next !== undefined && items.length < wanted) {
    if (followed.has(next)) {
      next = undefined;
      break;
    }
    followed.add(next);
    let page: ListAnswer<V, T>;
    try {
      page = await source.read(next, signal);
    } catch (error) {
      if (isAbort(error)) throw error;
      stopped = failureMessage(error);
      break;
    }
    if (page.status === "too-large") {
      leftOut += 1;
      next = page.skip;
      continue;
    }
    if (page.status === "whole") {
      stopped = notReadMessage(page.load) ?? PAGE_NOT_READ;
      break;
    }
    const seen = new Set(items.map(source.itemKey));
    items = [...items, ...page.page.items.filter((item) => !seen.has(source.itemKey(item)))];
    next = page.page.next;
  }
  return {
    load: { status: "ready", value: first.value(next === undefined ? { items } : { items, next }) },
    reached: items.length,
    stopped,
    leftOut,
  };
}

/**
 * A read that stopped at a later page starts over once: the host answers
 * `bad-cursor` when the item a cursor names left the list between two page
 * requests, and a fresh first page carries cursors that name items still there.
 */
async function readList<V, T>(
  source: ListSource<V, T>,
  wanted: number,
  signal: AbortSignal,
): Promise<ListRead<V>> {
  const read = await readListOnce(source, wanted, signal);
  return read.stopped === undefined ? read : readListOnce(source, wanted, signal);
}

/** Why a load holds no answer, or undefined when it does. */
function notReadMessage(load: WorkflowsLoad<unknown>): string | undefined {
  if (load.status === "failed") return load.message;
  if (load.status === "refused") return load.message ?? load.reason;
  return undefined;
}

/** The note under a list that left items out, e.g. "2 runs are too large to show here and are left out." */
function leftOutNote(count: number, noun: string): string | undefined {
  if (count === 0) return undefined;
  return count === 1
    ? `1 ${noun} is too large to show here and is left out.`
    : `${String(count)} ${noun}s are too large to show here and are left out.`;
}

interface ListReader<V> {
  /** Undefined while the list has no key: nothing to read. */
  readonly load: WorkflowsLoad<V> | undefined;
  /** True while a read of this list is in flight. */
  readonly reading: boolean;
  readonly loadingMore: boolean;
  /**
   * Why the last Load more could not read further, until the next one, a new
   * key, or a later read that reads past where it failed or finds no next page.
   */
  readonly moreFailure: string | undefined;
  readonly loadMore: () => void;
  readonly reread: () => void;
  /** How many items the list on screen left out as too large to show. */
  readonly leftOut: number;
  /** Counts settled reads, so a poll waits again after each one, however fast it came. */
  readonly settled: number;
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
    { readonly key: string; readonly load: WorkflowsLoad<V>; readonly leftOut: number } | undefined
  >(undefined);
  // How many items every read follows to. It lives in a ref, not state, so
  // settling it after a read does not start another read.
  const width = useRef<{ readonly key: string | undefined; count: number }>({ key, count: 0 });
  const [moreFor, setMoreFor] = useState<string | undefined>(undefined);
  const moreForRef = useRef(moreFor);
  moreForRef.current = moreFor;
  // `asked` is the width the failed Load more asked for.
  const [moreFailure, setMoreFailure] = useState<
    { readonly key: string; readonly message: string; readonly asked: number } | undefined
  >(undefined);
  const moreFailureRef = useRef(moreFailure);
  moreFailureRef.current = moreFailure;
  const [reads, setReads] = useState(0);
  const [reading, setReading] = useState(true);
  const [settled, setSettled] = useState(0);

  const load: WorkflowsLoad<V> | undefined =
    key === undefined ? undefined : shown?.key === key ? shown.load : LOADING;

  useEffect(() => {
    if (width.current.key !== key) {
      width.current = { key, count: 0 };
      setMoreFor(undefined);
      setMoreFailure(undefined);
    }
    if (key === undefined) {
      setReading(false);
      return undefined;
    }
    const abort = new AbortController();
    setReading(true);
    void readList(sourceRef.current, width.current.count, abort.signal)
      .catch((error: unknown): ListRead<V> | undefined =>
        isAbort(error)
          ? undefined
          : {
              load: { status: "failed", message: failureMessage(error) },
              reached: undefined,
              stopped: undefined,
              leftOut: 0,
            },
      )
      .then((read) => {
        if (abort.signal.aborted) return;
        if (read !== undefined) {
          // The first read to settle after a Load more is the one that answers
          // it. So is a later read that gets past where a failed Load more
          // stopped, without stopping itself: the person's rows are in it now.
          const asked = width.current.count;
          const failure = moreFailureRef.current;
          const getsPastFailure =
            failure?.key === key &&
            read.load.status === "ready" &&
            read.stopped === undefined &&
            read.reached !== undefined &&
            (read.reached >= failure.asked ||
              sourceRef.current.pageOf(read.load.value)?.next === undefined);
          const answersMore = moreForRef.current === key || getsPastFailure;
          // A failed re-read keeps the last good list of this key.
          setShown((previous) =>
            previous?.key === key &&
            previous.load.status === "ready" &&
            read.load.status !== "ready"
              ? previous
              : { key, load: read.load, leftOut: read.leftOut },
          );
          // A read that answers a Load more keeps every item it reached,
          // wherever the host cuts its pages later; one that stopped short sets
          // the width to what it reached, so Show more is what reads further. A
          // poll or refresh that stopped leaves the width as it was, so the
          // next poll brings the rows back as soon as the host answers.
          if (read.reached !== undefined && answersMore) {
            width.current = {
              key,
              count:
                read.stopped === undefined
                  ? Math.max(width.current.count, read.reached)
                  : read.reached,
            };
          }
          const missed = read.stopped ?? notReadMessage(read.load);
          if (answersMore) {
            setMoreFailure(missed === undefined ? undefined : { key, message: missed, asked });
          }
        }
        setMoreFor(undefined);
        setReading(false);
        setSettled((value) => value + 1);
      });
    return () => abort.abort();
  }, [key, refresh, reads]);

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
    // Never narrower than the width already loaded: a refresh that stopped
    // short keeps that width so the next read brings the rows back.
    const loaded = width.current.key === key ? width.current.count : 0;
    width.current = { key, count: Math.max(loaded, page.items.length + 1) };
    setMoreFor(key);
    setMoreFailure(undefined);
    setReads((value) => value + 1);
  }, [key]);

  const reread = useCallback(() => setReads((value) => value + 1), []);

  return {
    load,
    reading,
    loadingMore,
    moreFailure: key !== undefined && moreFailure?.key === key ? moreFailure.message : undefined,
    loadMore,
    reread,
    leftOut: key !== undefined && shown?.key === key ? shown.leftOut : 0,
    settled,
  };
}

/** After each read settles, the next poll waits `ms`, and only while the page is visible. */
function usePollAfterRead(active: boolean, ms: number, reread: () => void, settled: number): void {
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
  }, [active, ms, reread, settled]);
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
  const stepAborts = useRef(new Map<number, AbortController>());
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
      read: async (cursor, signal) => {
        if (runsFilter === undefined) return { status: "whole", load: NO_PROJECT };
        const answer = await client.runs(
          cursor === undefined ? runsFilter : { ...runsFilter, cursor },
          signal,
        );
        if (answer.status === "refused") return { status: "whole", load: refusedLoad(answer) };
        if (answer.status === "item-too-large") return { status: "too-large", skip: answer.skip };
        return { status: "page", page: answer, value: (read) => read };
      },
      empty: { status: "ready", value: { items: [] } },
      itemKey: (item) => item.runId,
      pageOf: (value) => value,
    },
  });
  const runs = runsReader.load ?? NO_PROJECT;
  const rereadRuns = runsReader.reread;

  // A step read of the run left behind must not land in the next run's steps.
  useEffect(() => {
    runKey.current = selectedRunId;
    for (const stepAbort of stepAborts.current.values()) stepAbort.abort();
    setSteps(new Map());
  }, [selectedRunId]);

  type FoundStep = WorkflowFoundRun["steps"]["items"][number];
  const runReader = useListReader<WorkflowFoundRun, FoundStep>({
    key: selectedRunId === undefined ? undefined : stableKey([clientKey(client), selectedRunId]),
    refresh: generation,
    source: {
      read: async (cursor, signal) => {
        if (selectedRunId === undefined) return { status: "whole", load: LOADING };
        const answer = await client.run(
          cursor === undefined ? { runId: selectedRunId } : { runId: selectedRunId, cursor },
          signal,
        );
        if (answer.status === "refused") return { status: "whole", load: refusedLoad(answer) };
        // The host names the run itself when its own record leaves no room for
        // a step; a step skip could not help, so the read ends in one request.
        if (answer.status === "item-too-large" && answer.item === String(selectedRunId)) {
          return { status: "whole", load: { status: "failed", message: TOO_LARGE_RUN } };
        }
        if (answer.status === "item-too-large") return { status: "too-large", skip: answer.skip };
        return {
          status: "page",
          page: answer.steps,
          value: (read) => ({ ...answer, steps: read }),
        };
      },
      // The host sends the run's own record only with a page of its steps.
      empty: { status: "failed", message: TOO_LARGE_RUN },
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
      stepAborts.current.get(seq)?.abort();
      stepAborts.current.set(seq, abort);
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
        .finally(() => {
          if (stepAborts.current.get(seq) === abort) stepAborts.current.delete(seq);
        });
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
      read: async (cursor, signal) => {
        if (projectId === undefined) return { status: "whole", load: NO_PROJECT };
        const answer = await client.definitions(
          cursor === undefined ? { projectId } : { projectId, cursor },
          signal,
        );
        if (answer.status === "refused") return { status: "whole", load: refusedLoad(answer) };
        if (answer.status === "item-too-large") return { status: "too-large", skip: answer.skip };
        if (answer.status !== "page") {
          return { status: "whole", load: { status: "ready", value: answer } };
        }
        return { status: "page", page: answer, value: (read) => ({ status: "page", ...read }) };
      },
      empty: { status: "ready", value: { status: "page", items: [] } },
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
      if (
        draft.kind === "change-triggers" ||
        draft.kind === "repair-triggers" ||
        draft.kind === "control-trigger"
      ) {
        try {
          const answer = await client.command(draft);
          refresh();
          if (answer.status === "refused")
            return {
              status: "refused",
              reason: answer.reason,
              ...(answer.message === undefined ? {} : { message: answer.message }),
              refusal: answer,
            };
          return { status: "done", answer };
        } catch (error) {
          return isLost(error)
            ? { status: "lost" }
            : {
                status: "refused",
                reason: "unavailable",
                message: failureMessage(error),
              };
        }
      }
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
  usePollAfterRead(
    active && projectId !== undefined && !runsReader.reading,
    pollMs,
    rereadRuns,
    runsReader.settled,
  );
  usePollAfterRead(
    active && selectedRunId !== undefined && !runReader.reading,
    pollMs,
    rereadRun,
    runReader.settled,
  );

  useEffect(() => {
    const stepControllers = stepAborts.current;
    return () => {
      for (const abort of stepControllers.values()) abort.abort();
      definitionAbort.current?.abort();
    };
  }, []);

  const loadMoreRuns = runsReader.loadMore;
  const loadingMoreRuns = runsReader.loadingMore;
  const loadMoreRunsFailure = runsReader.moreFailure;
  const loadMoreSteps = runReader.loadMore;
  const loadingMoreSteps = runReader.loadingMore;
  const loadMoreStepsFailure = runReader.moreFailure;
  const loadMoreDefinitions = definitionsReader.loadMore;
  const loadingMoreDefinitions = definitionsReader.loadingMore;
  const loadMoreDefinitionsFailure = definitionsReader.moreFailure;
  const runsLeftOut = leftOutNote(runsReader.leftOut, "run");
  const stepsLeftOut = leftOutNote(runReader.leftOut, "step");
  const definitionsLeftOut = leftOutNote(definitionsReader.leftOut, "workflow file");
  return useMemo(
    () => ({
      runs,
      runFilter,
      setRunFilter,
      loadMoreRuns,
      loadingMoreRuns,
      loadMoreRunsFailure,
      runsLeftOut,
      selectedRunId,
      selectRun,
      run,
      steps,
      expandStep,
      loadMoreSteps,
      loadingMoreSteps,
      loadMoreStepsFailure,
      stepsLeftOut,
      definitions,
      loadMoreDefinitions,
      loadingMoreDefinitions,
      loadMoreDefinitionsFailure,
      definitionsLeftOut,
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
      loadMoreRunsFailure,
      runsLeftOut,
      selectedRunId,
      selectRun,
      run,
      steps,
      expandStep,
      loadMoreSteps,
      loadingMoreSteps,
      loadMoreStepsFailure,
      stepsLeftOut,
      definitions,
      loadMoreDefinitions,
      loadingMoreDefinitions,
      loadMoreDefinitionsFailure,
      definitionsLeftOut,
      readDefinition,
      readRevision,
      command,
      signal,
      refresh,
    ],
  );
}

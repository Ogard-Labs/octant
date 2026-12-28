import type { ThreadRoute } from "@octant/contracts/thread-route";
import type {
  AutomationCommandResult,
  AutomationThreadDefinition,
  AutomationDetailResponse,
  AutomationId,
  AutomationListResponse,
  AutomationRun,
  AutomationSummary,
} from "@octant/contracts";

/** The host's counts for every Automation the caller may see, not just this page. */
export type AutomationListTotals = NonNullable<AutomationListResponse["totals"]>;
import {
  AutomationClientFailure,
  type AutomationClient,
  type AutomationClientCommand,
} from "@octant/client-runtime";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useDebouncedValue } from "../lib/useDebouncedValue";

/**
 * Server-backed state for the Automation Center. The A2 client is the only
 * transport; this hook owns request lifecycles (loading, unavailable,
 * recovery, cancellation) and never invents projection facts.
 */

export type AutomationCenterFilter = "all" | ThreadRoute;

export type AutomationListState =
  | { readonly status: "loading" }
  | {
      readonly status: "ready";
      readonly items: readonly AutomationSummary[];
      readonly nextCursor?: string;
      readonly totals?: AutomationListTotals;
    }
  | {
      /** A newer query is in flight; the previous rows stay on screen. */
      readonly status: "refreshing";
      readonly items: readonly AutomationSummary[];
      readonly nextCursor?: string;
      readonly totals?: AutomationListTotals;
    }
  | { readonly status: "unavailable"; readonly message: string };

export type AutomationDetailState =
  | { readonly status: "idle" }
  | { readonly status: "loading"; readonly automationId: string }
  | {
      readonly status: "ready";
      readonly automation: AutomationThreadDefinition;
      readonly fileSource?: AutomationDetailResponse["fileSource"];
      readonly eventSource?: AutomationDetailResponse["eventSource"];
      readonly eventSourceNotRun?: AutomationDetailResponse["eventSourceNotRun"];
      readonly finishWait?: AutomationDetailResponse["finishWait"];
      readonly runs: readonly AutomationRun[];
    }
  | { readonly status: "unavailable"; readonly automationId: string; readonly message: string };

export type AutomationHistoryState =
  | { readonly status: "collapsed" }
  | { readonly status: "loading" }
  | {
      readonly status: "ready";
      readonly runs: readonly AutomationRun[];
      readonly nextCursor?: string;
      readonly loadingMore: boolean;
    }
  | { readonly status: "unavailable"; readonly message: string };

export type AutomationCommandOutcome =
  | AutomationCommandResult
  | { readonly kind: "automation-transport-failed"; readonly message: string };

export interface AutomationCenterControllerOptions {
  readonly client: AutomationClient;
  readonly pageLimit?: number;
  readonly historyPageLimit?: number;
}

/**
 * What the rows on screen answer. The answer trails the controls: the search
 * waits for a pause in typing and the host takes a moment, so an emptied
 * search over an answer with no rows is still a search with no match until
 * the whole list is back.
 */
export type AutomationListQuestion = "everything" | "search" | "filters";

export interface AutomationCenterController {
  readonly filter: AutomationCenterFilter;
  readonly search: string;
  readonly list: AutomationListState;
  readonly listAnswers: AutomationListQuestion;
  readonly detail: AutomationDetailState;
  readonly history: AutomationHistoryState;
  readonly selectedId: string | undefined;
  readonly notice: string | undefined;
  setFilter(filter: AutomationCenterFilter): void;
  setSearch(search: string): void;
  retryList(): void;
  select(automationId: string | undefined, context?: { readonly fileSourceReview: true }): void;
  retryDetail(): void;
  expandHistory(): Promise<void>;
  collapseHistory(): void;
  loadMoreHistory(): Promise<void>;
  execute(
    command: AutomationClientCommand,
    successNotice?: string,
  ): Promise<AutomationCommandOutcome>;
  clearNotice(): void;
}

const DEFAULT_PAGE_LIMIT = 50;
const DEFAULT_HISTORY_PAGE_LIMIT = 20;
const ACTIVE_CONFLICT_NOTICE =
  "This automation already has an active run. Wait for it to finish or cancel it first.";

function failureMessage(error: unknown, fallback: string): string {
  return error instanceof AutomationClientFailure ? error.message : fallback;
}

function isAbort(error: unknown): boolean {
  return error instanceof AutomationClientFailure && error.category === "aborted";
}

export function useAutomationCenterController(
  options: AutomationCenterControllerOptions,
): AutomationCenterController {
  const { client } = options;
  const pageLimit = options.pageLimit ?? DEFAULT_PAGE_LIMIT;
  const historyPageLimit = options.historyPageLimit ?? DEFAULT_HISTORY_PAGE_LIMIT;

  const [filter, setFilter] = useState<AutomationCenterFilter>("all");
  const [search, setSearch] = useState("");
  // The input keeps the immediate value; only the query waits for a pause, so
  // typing a search term asks the host once rather than once per character.
  const debouncedSearch = useDebouncedValue(search, 250);
  const [list, setList] = useState<AutomationListState>({ status: "loading" });
  const [listAnswers, setListAnswers] = useState<AutomationListQuestion>("everything");
  const [detail, setDetail] = useState<AutomationDetailState>({ status: "idle" });
  const [history, setHistory] = useState<AutomationHistoryState>({ status: "collapsed" });
  const [selectedId, setSelectedId] = useState<string | undefined>(undefined);
  const [notice, setNotice] = useState<string | undefined>(undefined);
  const [listGeneration, setListGeneration] = useState(0);
  const [detailGeneration, setDetailGeneration] = useState(0);

  const listAbort = useRef<AbortController | undefined>(undefined);
  const detailAbort = useRef<AbortController | undefined>(undefined);
  const detailContext = useRef<{ readonly fileSourceReview: true } | undefined>(undefined);
  const historyAbort = useRef<AbortController | undefined>(undefined);
  const historyCursorRef = useRef<string | undefined>(undefined);

  useEffect(() => {
    const controller = new AbortController();
    listAbort.current?.abort();
    listAbort.current = controller;
    // A filter or search change must not blank rows that are still a truthful
    // answer to the previous query. Keep them and mark the list busy.
    setList((previous) =>
      previous.status === "ready" || previous.status === "refreshing"
        ? {
            status: "refreshing",
            items: previous.items,
            ...(previous.nextCursor === undefined ? {} : { nextCursor: previous.nextCursor }),
            ...(previous.totals === undefined ? {} : { totals: previous.totals }),
          }
        : { status: "loading" },
    );
    const trimmedSearch = debouncedSearch.trim();
    client
      .list(
        {
          mode: filter,
          limit: pageLimit,
          ...(trimmedSearch.length === 0 ? {} : { search: trimmedSearch }),
        },
        controller.signal,
      )
      .then((response) => {
        if (controller.signal.aborted) return;
        if (response.historyUnavailable === true) {
          setList({
            status: "unavailable",
            message:
              "Automation history could not be loaded, so your automations are not shown and none are scheduled. Restart Octant to try again.",
          });
          return;
        }
        setList({
          status: "ready",
          items: response.items,
          ...(response.nextCursor === undefined ? {} : { nextCursor: response.nextCursor }),
          ...(response.totals === undefined ? {} : { totals: response.totals }),
        });
        setListAnswers(
          filter !== "all" ? "filters" : trimmedSearch.length === 0 ? "everything" : "search",
        );
      })
      .catch((error: unknown) => {
        if (controller.signal.aborted || isAbort(error)) return;
        setList({
          status: "unavailable",
          message: failureMessage(error, "Automations are unavailable right now."),
        });
      });
    return () => controller.abort();
  }, [client, filter, debouncedSearch, pageLimit, listGeneration]);

  useEffect(() => {
    detailAbort.current?.abort();
    historyAbort.current?.abort();
    setHistory({ status: "collapsed" });
    if (selectedId === undefined) {
      setDetail({ status: "idle" });
      return;
    }
    const controller = new AbortController();
    detailAbort.current = controller;
    setDetail({ status: "loading", automationId: selectedId });
    const request =
      detailContext.current === undefined
        ? client.get(selectedId as AutomationId, controller.signal)
        : client.get(selectedId as AutomationId, controller.signal, detailContext.current);
    request
      .then((response) => {
        if (controller.signal.aborted) return;
        if (response.automation.trigger.kind === "file-arrival")
          detailContext.current = { fileSourceReview: true };
        setDetail({
          status: "ready",
          automation: response.automation,
          ...(response.fileSource === undefined ? {} : { fileSource: response.fileSource }),
          ...(response.eventSource === undefined ? {} : { eventSource: response.eventSource }),
          ...(response.eventSourceNotRun === undefined
            ? {}
            : { eventSourceNotRun: response.eventSourceNotRun }),
          ...(response.finishWait === undefined ? {} : { finishWait: response.finishWait }),
          runs: response.runs,
        });
      })
      .catch((error: unknown) => {
        if (controller.signal.aborted || isAbort(error)) return;
        setDetail({
          status: "unavailable",
          automationId: selectedId,
          message: failureMessage(error, "This automation is unavailable right now."),
        });
      });
    return () => controller.abort();
  }, [client, selectedId, detailGeneration]);

  const fetchHistoryPage = useCallback(
    async (cursor: string | undefined) => {
      if (selectedId === undefined) return;
      const controller = new AbortController();
      historyAbort.current?.abort();
      historyAbort.current = controller;
      setHistory((previous) =>
        cursor !== undefined && previous.status === "ready"
          ? { ...previous, loadingMore: true }
          : { status: "loading" },
      );
      try {
        const response = await client.history(
          {
            automationId: selectedId as AutomationId,
            limit: historyPageLimit,
            ...(cursor === undefined ? {} : { cursor }),
          },
          controller.signal,
        );
        if (controller.signal.aborted) return;
        historyCursorRef.current = response.nextCursor;
        setHistory((previous) => {
          const existing = cursor !== undefined && previous.status === "ready" ? previous.runs : [];
          return {
            status: "ready",
            runs: [...existing, ...response.runs],
            ...(response.nextCursor === undefined ? {} : { nextCursor: response.nextCursor }),
            loadingMore: false,
          };
        });
      } catch (error) {
        if (controller.signal.aborted || isAbort(error)) return;
        setHistory({
          status: "unavailable",
          message: failureMessage(error, "Run history is unavailable right now."),
        });
      }
    },
    [client, historyPageLimit, selectedId],
  );

  const expandHistory = useCallback(() => {
    historyCursorRef.current = undefined;
    return fetchHistoryPage(undefined);
  }, [fetchHistoryPage]);

  const loadMoreHistory = useCallback(async () => {
    const cursor = historyCursorRef.current;
    if (cursor === undefined) return;
    await fetchHistoryPage(cursor);
  }, [fetchHistoryPage]);

  const collapseHistory = useCallback(() => {
    historyAbort.current?.abort();
    historyCursorRef.current = undefined;
    setHistory({ status: "collapsed" });
  }, []);

  const execute = useCallback(
    async (
      command: AutomationClientCommand,
      successNotice?: string,
    ): Promise<AutomationCommandOutcome> => {
      try {
        const result = await client.execute(command);
        if (result.kind === "automation-command-failed") {
          setNotice(result.message);
          return result;
        }
        if (result.kind === "automation-run-active-conflict") {
          setNotice(ACTIVE_CONFLICT_NOTICE);
          return result;
        }
        setNotice(successNotice);
        setListGeneration((generation) => generation + 1);
        setDetailGeneration((generation) => generation + 1);
        return result;
      } catch (error) {
        const message = failureMessage(
          error,
          "The automation command did not reach this computer.",
        );
        setNotice(message);
        return { kind: "automation-transport-failed", message };
      }
    },
    [client],
  );

  const retryList = useCallback(() => setListGeneration((generation) => generation + 1), []);
  const retryDetail = useCallback(() => setDetailGeneration((generation) => generation + 1), []);
  const select = useCallback(
    (automationId: string | undefined, context?: { readonly fileSourceReview: true }) => {
      detailContext.current = context;
      setSelectedId(automationId);
    },
    [],
  );
  const clearNotice = useCallback(() => setNotice(undefined), []);

  return useMemo(
    () => ({
      filter,
      search,
      list,
      listAnswers,
      detail,
      history,
      selectedId,
      notice,
      setFilter,
      setSearch,
      retryList,
      select,
      retryDetail,
      expandHistory,
      collapseHistory,
      loadMoreHistory,
      execute,
      clearNotice,
    }),
    [
      filter,
      search,
      list,
      listAnswers,
      detail,
      history,
      selectedId,
      notice,
      retryList,
      select,
      retryDetail,
      expandHistory,
      collapseHistory,
      loadMoreHistory,
      execute,
      clearNotice,
    ],
  );
}

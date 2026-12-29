import { OctantEmpty } from "../ui/base/OctantEmpty";
import {
  decodeAgentRunId,
  type AgentRunCoordinatorGraph,
  type AgentRunCreationPosture,
  type AgentRunParentThreadId,
} from "@octant/contracts";
import {
  AgentRunClientFailure,
  type AgentRunClient,
  type AgentRunParentSummaryResponse,
} from "@octant/client-runtime/agent-run-client";
import {
  AgentRunSettingsClientFailure,
  type AgentRunSettingsClient,
} from "@octant/client-runtime/agent-run-settings-client";
import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { scheduleVisibleInterval } from "../polling/documentVisibility";
import {
  AgentHierarchyPanel,
  type AgentHierarchyView,
  type SubagentWorker,
  type SubagentWorkerThread,
} from "./AgentHierarchyPanel";
import type { SubagentProviderIdentity } from "./AgentRunDependencyGraph";
import { ObservedChildDetail, observedChildSelectionId } from "./ObservedChildActivity";
import { AgentRunDetail } from "./AgentRunDetail";
import {
  buildAgentHierarchyModel,
  buildWorkerRunGraphRows,
  isActiveAgentHierarchyStatus,
} from "./buildAgentHierarchyModel";
import { useAgentRunControlCommands } from "./useAgentRunControlCommands";
import { useAgentRunConversation } from "./useAgentRunConversation";
import { OctantAlert } from "../ui/base/OctantAlert";
import { OctantButton } from "../ui/base/OctantButton";
import { X } from "../ui/icons";
import type { AgentResultReviewRequest } from "../gitHistory/SavedAgentReview";

const ACTIVE_CHILD_REFRESH_MS = 2_000;
// A worker's runs are context beside the coordinator's own, read for every
// worker at once, so they are refreshed less often than the thread's own list.
const ACTIVE_WORKER_REFRESH_MS = 5_000;
const IDLE_REFRESH_MS = 30_000;

export type AgentRunViewRequest =
  | { readonly kind: "list" }
  | { readonly kind: "child"; readonly runId: string };

export function AgentRunHierarchy(props: {
  readonly client: AgentRunClient;
  readonly parentThreadId: AgentRunParentThreadId;
  readonly creationPosture?: AgentRunCreationPosture;
  /** Fetches the server-authoritative posture, so a list turned off says so. */
  readonly settingsClient?: AgentRunSettingsClient;
  /**
   * A fresh request for each navigation from another surface, including
   * repeated requests for the list after selecting a child inside the tool.
   */
  readonly requestedView?: AgentRunViewRequest;
  readonly onRequestedViewHandled?: () => void;
  readonly onReviewChanges?: (request: AgentResultReviewRequest) => void;
  /** Provider instances by id, for the mark on each graph card. */
  readonly providers?: ReadonlyMap<string, SubagentProviderIdentity>;
  /**
   * On a coordinator: the workers it started, as the window's thread list
   * names them. Their runs are read from the host and drawn under each.
   */
  readonly workers?: ReadonlyArray<SubagentWorkerThread>;
  readonly onOpenWorker?: (threadId: string) => void;
  /**
   * Draws the panel around what it shows: the list, or one agent's own page.
   * It is called for every state, so what it draws keeps its place.
   */
  readonly frame?: (content: ReactNode, shows: "list" | "agent") => ReactNode;
}) {
  const frame = props.frame ?? ((content: ReactNode) => content);
  const [read, setRead] = useState<AgentRunParentSummaryResponse>();
  // Kept here, above the list and a subagent's page, so Back from a page
  // opened from the graph returns to the graph.
  const [view, setView] = useState<AgentHierarchyView>("list");
  const currentRead = read?.parentThreadId === props.parentThreadId ? read : undefined;
  const entries = currentRead?.entries ?? [];
  const observations = currentRead?.observations ?? [];
  const [status, setStatus] = useState<"loading" | "ready" | "refreshing" | "error">("loading");
  const [errorMessage, setErrorMessage] = useState<string>();
  // What an agent's own button was refused, kept with the agent it was about:
  // it stands on that agent's page and leaves with it, or in the list names it.
  const [refusal, setRefusal] = useState<{ readonly runId: string; readonly message: string }>();
  const refused = useCallback(
    (runId: string, message: string | undefined) =>
      setRefusal(message === undefined ? undefined : { runId, message }),
    [],
  );
  // The host answers a steering note only once the child has taken it at its
  // next step, which can be most of a long response away, so the page says so
  // while it waits and again when the note has landed.
  const [steer, setSteer] = useState<{
    readonly runId: string;
    readonly phase: "sending" | "delivered";
  }>();
  // Only the latest note may set the status: notes can overlap, and an older
  // answer arriving late must not relabel or erase a newer one.
  const latestSteer = useRef(0);
  const [summaryReconnecting, setSummaryReconnecting] = useState(false);
  const [posture, setPosture] = useState<AgentRunCreationPosture | undefined>(
    props.creationPosture,
  );
  const [selectedRunId, setSelectedRunId] = useState<string | undefined>(
    props.requestedView?.kind === "child" ? props.requestedView.runId : undefined,
  );
  const onRequestedViewHandled = useRef(props.onRequestedViewHandled);
  onRequestedViewHandled.current = props.onRequestedViewHandled;
  // The request stands until the reader leaves the page it opened. Clearing it
  // on arrival lost it: the dock re-keys the tool body when the new tab gets
  // its id, and the remounted tool, finding no request, opened on the list.
  useEffect(() => {
    if (props.requestedView === undefined) return;
    setSelectedRunId(props.requestedView.kind === "child" ? props.requestedView.runId : undefined);
  }, [props.requestedView]);
  const leaveSelectedRun = () => {
    setSelectedRunId(undefined);
    setRefusal(undefined);
    latestSteer.current += 1;
    setSteer(undefined);
    if (props.requestedView !== undefined) onRequestedViewHandled.current?.();
  };
  // Only an identity resolved from the managed list may open a conversation.
  // Observation selection keys are presentation-only and never decoded as runs.
  const selectedEntry = entries.find((entry) => String(entry.runId) === selectedRunId);
  const selectedObservation = observations.find(
    (child) => observedChildSelectionId(child) === selectedRunId,
  );
  // The live conversation streams only while its page is open.
  const conversationState = useAgentRunConversation(props.client, selectedEntry?.runId);

  // Reads overlap: the beat below does not wait for the one before it, and a
  // refresh can land mid-beat. An older answer arriving last replaced a newer
  // list, hid a child accepted since, and could stop the beat. Only a read
  // issued after the one on screen may replace it.
  const issuedRead = useRef(0);
  const shownRead = useRef(0);
  const readSummary = useCallback(async () => {
    const read = ++issuedRead.current;
    const summary = await props.client.parentSummary(props.parentThreadId);
    if (read < shownRead.current) return;
    shownRead.current = read;
    setRead(summary);
    setSummaryReconnecting(false);
  }, [props.client, props.parentThreadId]);
  // A read still out when the panel closes or moves to another thread answers
  // for a list no longer shown.
  useEffect(
    () => () => {
      shownRead.current = ++issuedRead.current;
    },
    [props.client, props.parentThreadId],
  );

  const refresh = useCallback(async () => {
    setStatus((current) => (current === "ready" ? "refreshing" : "loading"));
    try {
      await readSummary();
      setErrorMessage(undefined);
      setStatus("ready");
    } catch (error) {
      setErrorMessage(
        error instanceof AgentRunClientFailure
          ? error.message
          : "Agents are unavailable. Reconnect and retry.",
      );
      setStatus("error");
    }
  }, [readSummary]);

  useEffect(() => {
    void refresh();
  }, [refresh]);

  // The summary has no push channel. An idle panel still reads occasionally:
  // a provider can report its first child after the panel was opened.
  const anyActive = [...entries, ...observations].some((entry) =>
    isActiveAgentHierarchyStatus(entry.lifecycleStatus),
  );
  useEffect(() => {
    return scheduleVisibleInterval(
      () => {
        void readSummary().catch(() => setSummaryReconnecting(true));
      },
      anyActive ? ACTIVE_CHILD_REFRESH_MS : IDLE_REFRESH_MS,
    );
  }, [anyActive, readSummary]);

  // The workers' runs, for a coordinator. The thread list changes identity on
  // every navigation poll, so the read is keyed on who the workers are, not on
  // the list.
  const workerThreads = props.workers;
  const workerKey = (workerThreads ?? []).map((worker) => worker.threadId).join(",");
  const anyWorkerWorking = (workerThreads ?? []).some((worker) => worker.state === "working");
  const [workerRead, setWorkerRead] = useState<
    | { readonly status: "read"; readonly graph: AgentRunCoordinatorGraph }
    | { readonly status: "refused"; readonly coordinatorThreadId: string }
  >();
  useEffect(() => {
    const client = props.client;
    const coordinatorThreadId = String(props.parentThreadId);
    if (workerKey === "" || client.coordinatorGraph === undefined) {
      setWorkerRead(undefined);
      return;
    }
    let current = true;
    let issued = 0;
    let shown = 0;
    const read = async () => {
      const mine = ++issued;
      try {
        const graph = await client.coordinatorGraph?.(coordinatorThreadId);
        if (!current || mine < shown || graph === undefined) return;
        shown = mine;
        setWorkerRead({ status: "read", graph });
      } catch {
        // A refusal is an answer: the rows stay, and the panel says their
        // runs are not available here. A read that already succeeded stands
        // through a dropped connection, as the thread's own list does.
        if (!current || mine < shown) return;
        setWorkerRead((previous) =>
          previous?.status === "read" &&
          String(previous.graph.coordinatorThreadId) === coordinatorThreadId
            ? previous
            : { status: "refused", coordinatorThreadId },
        );
      }
    };
    void read();
    const stop = scheduleVisibleInterval(
      () => void read(),
      anyWorkerWorking ? ACTIVE_WORKER_REFRESH_MS : IDLE_REFRESH_MS,
    );
    return () => {
      current = false;
      stop();
    };
  }, [props.client, props.parentThreadId, workerKey, anyWorkerWorking]);
  const workerGraph =
    workerRead?.status === "read" &&
    String(workerRead.graph.coordinatorThreadId) === String(props.parentThreadId)
      ? workerRead.graph
      : undefined;
  const workerRunsRefused =
    workerRead?.status === "refused" &&
    workerRead.coordinatorThreadId === String(props.parentThreadId);
  // The host reads only the most recently changed workers and leaves out any
  // without runs, so past its bound an older worker's row cannot tell "not
  // read" from "handed off nothing". The section says the answer is partial
  // rather than let those rows read as complete.
  const workersNotice = workerRunsRefused
    ? "This window cannot read the workers' agents."
    : workerGraph?.workersTruncated === true
      ? "Agents are shown for the most recently changed workers only."
      : undefined;
  const workers = useMemo(
    (): ReadonlyArray<SubagentWorker> | undefined =>
      workerThreads?.map((worker) => {
        const facts = workerGraph?.workers.find(
          (candidate) => String(candidate.threadId) === worker.threadId,
        );
        return {
          ...worker,
          runs: facts === undefined ? [] : buildWorkerRunGraphRows(facts.runs),
          runsTruncated: facts?.runsTruncated === true,
        };
      }),
    [workerThreads, workerGraph],
  );

  useEffect(() => {
    const settingsClient = props.settingsClient;
    if (settingsClient === undefined) return;
    let cancelled = false;
    void (async () => {
      try {
        const settings = await settingsClient.current();
        if (!cancelled) setPosture(settings.creationPosture);
      } catch (error) {
        // The list stays usable (read/acknowledge/cancel) even if the
        // settings read fails; the posture only words the empty state.
        if (!cancelled && error instanceof AgentRunSettingsClientFailure) {
          setErrorMessage((current) => current ?? error.message);
        }
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [props.settingsClient]);

  const acknowledge = useCallback(
    async (input: { readonly runId: string; readonly version: number }) => {
      try {
        const result = await props.client.acknowledge({
          runId: decodeAgentRunId(input.runId),
          expectedVersion: input.version,
        });
        if (result.kind === "run-command-failed") {
          refused(input.runId, result.message);
          return;
        }
        refused(input.runId, undefined);
        await refresh();
      } catch (error) {
        refused(
          input.runId,
          error instanceof AgentRunClientFailure
            ? error.message
            : "The acknowledgement did not go through. Try again in a moment.",
        );
      }
    },
    [props.client, refresh, refused],
  );

  const cancel = useCallback(
    async (input: { readonly runId: string }) => {
      try {
        const { results } = await props.client.cancel({
          runId: decodeAgentRunId(input.runId),
          scope: "subtree",
        });
        const failed = results.find((result) => result.kind === "run-command-failed");
        refused(
          input.runId,
          failed === undefined ? undefined : (failed.message ?? "The cancellation was refused."),
        );
        await refresh();
      } catch (error) {
        refused(
          input.runId,
          error instanceof AgentRunClientFailure
            ? error.message
            : "The agent could not be cancelled. Try again in a moment.",
        );
      }
    },
    [props.client, refresh, refused],
  );

  const controls = useAgentRunControlCommands(props.client, refresh);

  const usageResume = useCallback(
    async (input: {
      readonly runId: string;
      readonly version: number;
      readonly action: "schedule" | "cancel";
    }) => {
      try {
        const result = await props.client.usageResume({
          runId: decodeAgentRunId(input.runId),
          expectedVersion: input.version,
          action: input.action,
        });
        if (result.kind === "run-command-failed") {
          refused(input.runId, result.message);
          return;
        }
        refused(input.runId, undefined);
        await refresh();
      } catch (error) {
        refused(
          input.runId,
          error instanceof AgentRunClientFailure
            ? error.message
            : "The agent could not be resumed. Try again in a moment.",
        );
      }
    },
    [props.client, refresh, refused],
  );

  const model = useMemo(() => buildAgentHierarchyModel({ entries }), [entries]);

  if (status === "loading") {
    return frame(<OctantEmpty state="loading" title="Loading agents" />, "list");
  }
  if (status === "error" && entries.length + observations.length === 0) {
    return frame(
      <OctantEmpty
        action={{ label: "Retry", onClick: () => void refresh() }}
        message={errorMessage ?? "Agents could not be loaded."}
        role="alert"
        state="warning"
        title="Agents unavailable"
      />,
      "list",
    );
  }

  const effectivePosture = posture ?? "ask";
  const refusedTask = [...model.working, ...model.finished].find(
    (row) => row.runId === refusal?.runId,
  )?.task;
  const error = (
    <>
      {summaryReconnecting ? (
        <OctantAlert className="agent-hierarchy__banner" layout="row" tone="neutral">
          Reconnecting. Showing what the agents last reported.
        </OctantAlert>
      ) : null}
      {errorMessage === undefined ? null : (
        <OctantAlert className="checkout-workspace__error" tone="danger">
          {errorMessage}
        </OctantAlert>
      )}
      {refusal === undefined ||
      (selectedRunId !== undefined && selectedRunId !== refusal.runId) ? null : (
        <OctantAlert
          action={
            <OctantButton
              aria-label="Dismiss"
              onClick={() => setRefusal(undefined)}
              size="icon-sm"
              title="Dismiss"
              type="button"
              variant="ghost"
            >
              <X aria-hidden="true" size={16} />
            </OctantButton>
          }
          layout="row"
          tone="danger"
          {...(selectedRunId !== undefined || refusedTask === undefined
            ? {}
            : { title: refusedTask.split("\n")[0] ?? refusedTask })}
        >
          {refusal.message}
        </OctantAlert>
      )}
    </>
  );
  const selectedRow =
    selectedRunId === undefined
      ? undefined
      : [...model.working, ...model.finished].find((row) => row.runId === selectedRunId);

  if (selectedObservation !== undefined) {
    return frame(
      <>
        {error}
        <ObservedChildDetail
          child={selectedObservation}
          client={props.client}
          onBack={leaveSelectedRun}
        />
      </>,
      "agent",
    );
  }

  if (selectedRow !== undefined) {
    return frame(
      <>
        {error}
        <AgentRunDetail
          key={selectedRow.runId}
          row={selectedRow}
          onBack={leaveSelectedRun}
          {...(props.client.review === undefined || props.onReviewChanges === undefined
            ? {}
            : { onReviewChanges: props.onReviewChanges })}
          onAcknowledge={(input) => void acknowledge(input)}
          onCancel={(input) => void cancel(input)}
          onSteer={(input) => {
            const request = ++latestSteer.current;
            setSteer({ runId: input.runId, phase: "sending" });
            void controls.steer(input).then((message) => {
              if (request !== latestSteer.current) return;
              refused(input.runId, message);
              setSteer(
                message === undefined ? { runId: input.runId, phase: "delivered" } : undefined,
              );
            });
          }}
          {...(steer?.runId === selectedRow.runId
            ? {
                steerNotice:
                  steer.phase === "sending"
                    ? "Sending your note. The agent reads it at its next step."
                    : "Steering note delivered.",
              }
            : {})}
          onRetry={(input) =>
            void controls.retry(input).then((message) => refused(input.runId, message))
          }
          onResume={(input) =>
            void controls.resume(input).then((message) => refused(input.runId, message))
          }
          onFollowUp={controls.resume}
          onUsageResume={(input) => void usageResume(input)}
          {...(conversationState.conversation === undefined
            ? {}
            : { conversation: conversationState.conversation })}
          conversationReconnecting={conversationState.reconnecting}
          conversationLoading={conversationState.loading}
          {...(conversationState.errorMessage === undefined
            ? {}
            : { conversationError: conversationState.errorMessage })}
        />
      </>,
      "agent",
    );
  }

  return frame(
    <>
      {error}
      <AgentHierarchyPanel
        creationPosture={effectivePosture}
        entries={entries}
        observations={observations}
        observationsTruncated={currentRead?.observationsTruncated === true}
        onOpen={setSelectedRunId}
        onStop={(runId) => void cancel({ runId })}
        {...(props.onOpenWorker === undefined ? {} : { onOpenWorker: props.onOpenWorker })}
        onViewChange={setView}
        {...(workers === undefined ? {} : { workers })}
        {...(workersNotice === undefined ? {} : { workersNotice })}
        {...(props.providers === undefined ? {} : { providers: props.providers })}
        reconnecting={status === "refreshing"}
        view={view}
      />
    </>,
    "list",
  );
}

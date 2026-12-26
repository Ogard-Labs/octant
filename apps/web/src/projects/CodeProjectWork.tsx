import { useCallback, useEffect, useRef, useState, type ReactNode } from "react";
import type { CodeClient } from "@octant/client-runtime/code-client";
import type { NativeHarnessClient } from "@octant/client-runtime/native-harness-client";
import type { OctantInstructionsClient } from "@octant/client-runtime/octant-instructions-client";
import type { ProjectClient } from "@octant/client-runtime/project-client";
import type { CodeProjectReportPage, CodeThread, CodeThreadId } from "@octant/contracts/code";
import { decodeCodeOperationId } from "@octant/contracts/code-operations";
import type { ProjectId } from "@octant/contracts/projects";
import { decodeProviderSessionId } from "@octant/contracts/providers";
import {
  decodeMentionableThreadId,
  type MentionableThreadId,
  type ThreadBoardPullRequestIdentity,
} from "@octant/contracts";
import { formatThreadMentionChip } from "@octant/domain";
import { modelRoleNamesFor } from "@octant/domain/model-role-names";
import {
  RUN_STATUS_PRESENTATION,
  WORKER_STATE_PRESENTATION,
} from "@octant/theme/work-presentation";
import type { StatusPresentation } from "@octant/theme/status-presentation";
import { PROJECT_COORDINATOR_INTRO } from "../agents/coordinatorWorkers";
import { coordinatorWorkerState } from "../code/coordinatorWorkerPanel";
import { PullRequestChip } from "../code/PullRequestChip";
import type { CodeThreadNavigationItem } from "../code/useCodeController";
import { OctantAlert } from "../ui/base/OctantAlert";
import { OctantButton } from "../ui/base/OctantButton";
import { OctantCollapsible } from "../ui/base/OctantCollapsible";
import { OctantInput } from "../ui/base/OctantInput";
import { OctantToggleGroup, OctantToggleGroupItem } from "../ui/base/OctantToggleGroup";
import { DiffStat } from "../ui/DiffStat";
import { StatusMark } from "../ui/StatusMark";

const BRIEF_SNIPPET_LIMIT = 240;

function trimSnippet(value: string): string | undefined {
  const cleaned = value.trim().replace(/\s+/g, " ");
  if (!cleaned) return undefined;
  return cleaned.length > BRIEF_SNIPPET_LIMIT
    ? `${cleaned.slice(0, BRIEF_SNIPPET_LIMIT - 1)}…`
    : cleaned;
}

async function readProjectBriefDetails(input: {
  readonly projectId: ProjectId;
  readonly octantInstructionsClient?: OctantInstructionsClient;
  readonly projectClient?: ProjectClient;
  readonly nativeHarnessClient?: NativeHarnessClient;
  readonly modelName?: ProjectWorkModelName;
}): Promise<ProjectCoordinatorBriefDetails> {
  const [globalInst, projectInst, memoryView, routing] = await Promise.all([
    input.octantInstructionsClient?.read().catch(() => undefined),
    input.octantInstructionsClient?.readProject(String(input.projectId)).catch(() => undefined),
    input.projectClient?.memory(input.projectId).catch(() => undefined),
    input.nativeHarnessClient?.routing().catch(() => undefined),
  ]);
  const orchestrationInstructions =
    globalInst?.orchestration === undefined ? undefined : trimSnippet(globalInst.orchestration);
  const projectInstructions =
    projectInst?.kind === "project-instructions"
      ? trimSnippet(projectInst.instructions)
      : undefined;
  const memoryItems = memoryView?.active
    .slice(0, 5)
    .map((entry) => trimSnippet(entry.content))
    .filter((entry): entry is string => entry !== undefined);
  const roleName = routing === undefined ? undefined : modelRoleNamesFor(routing.configuration);
  const modelRoles = routing?.configuration.slots
    .filter((slot) => slot.candidates.length > 0)
    .slice(0, 6)
    .flatMap((slot) => {
      const primary = slot.candidates[0];
      if (primary === undefined) return [];
      return [
        {
          role: roleName?.(slot.id) ?? String(slot.id),
          model: input.modelName?.(primary) ?? String(primary.modelId),
        },
      ];
    });
  return {
    ...(orchestrationInstructions === undefined ? {} : { orchestrationInstructions }),
    ...(projectInstructions === undefined ? {} : { projectInstructions }),
    ...(memoryView === undefined ? {} : { memoryCount: memoryView.active.length }),
    ...(memoryItems === undefined || memoryItems.length === 0 ? {} : { memoryItems }),
    ...(modelRoles === undefined || modelRoles.length === 0 ? {} : { modelRoles }),
  };
}

async function dispatchCodeTurnPrompt(
  client: CodeClient,
  target: Pick<CodeThread, "id" | "checkoutId">,
  prompt: string,
  options?: {
    readonly typedByPerson?: boolean;
    readonly threadMentionIds?: ReadonlyArray<MentionableThreadId>;
  },
): Promise<void> {
  const reference = await client.putEvidence(target.id, prompt);
  const outcome = await client.executeOperation({
    kind: "start-provider-turn",
    ...(options?.typedByPerson === true ? { typedByPerson: true } : {}),
    operationId: decodeCodeOperationId(globalThis.crypto.randomUUID()),
    threadId: target.id,
    checkoutId: target.checkoutId,
    sessionId: decodeProviderSessionId(globalThis.crypto.randomUUID()),
    prompt: reference,
    ...(options?.threadMentionIds === undefined
      ? {}
      : { threadMentionIds: options.threadMentionIds }),
  });
  if (outcome.kind === "operation-failed") {
    throw new Error(outcome.failure.message || "The message was refused.");
  }
  if (outcome.kind !== "provider-turn-state" || outcome.state !== "running") {
    throw new Error(
      (outcome.kind === "provider-turn-state" ? outcome.failure?.message : undefined) ||
        "The turn did not start.",
    );
  }
}

/** The name a person knows a model by, from the providers this window has read. */
export type ProjectWorkModelName = (model: {
  readonly providerInstanceId: unknown;
  readonly modelId: unknown;
}) => string;

const REPORT_FILTERS = [
  { id: "all", label: "All" },
  { id: "needs-you", label: WORKER_STATE_PRESENTATION["needs-you"].label },
  { id: "mine", label: "This conversation" },
  { id: "other", label: "Other coordinators" },
] as const;

type ProjectReportFilter = (typeof REPORT_FILTERS)[number]["id"];

/** "Couldn't <act>." and then the reason, when the failure carries one. */
function couldNotSentence(act: string, error: unknown): string {
  const reason = error instanceof Error ? error.message.trim() : "";
  return reason.length === 0 ? `Couldn't ${act}.` : `Couldn't ${act}. ${reason}`;
}

export interface ProjectCoordinatorBriefDetails {
  readonly orchestrationInstructions?: string;
  readonly projectInstructions?: string;
  readonly memoryCount?: number;
  readonly memoryItems?: ReadonlyArray<string>;
  readonly modelRoles?: ReadonlyArray<{ readonly role: string; readonly model: string }>;
}

export interface ProjectCoordinatorBrief {
  readonly startingLabel: string;
  readonly autoReviewLabel: string;
  readonly onOpenSettings?: () => void;
  /** Loads the Project's instructions, memory and model roles the first time the brief opens. */
  readonly loadDetails?: () => Promise<ProjectCoordinatorBriefDetails>;
}

export function CodeProjectWork(props: {
  readonly projectId: ProjectId;
  readonly conversationId: CodeThreadId;
  readonly client: CodeClient;
  readonly onRead: (id: CodeThreadId, sequence: number) => void;
  readonly reportCount: number;
  readonly reportSequence: number;
  readonly threads: ReadonlyArray<CodeThreadNavigationItem>;
  readonly onOpen: (id: CodeThreadId, title: string) => void;
  readonly onOpenBeside: (id: CodeThreadId, title: string) => void;
  readonly onSelectPullRequest?: (identity: ThreadBoardPullRequestIdentity) => void;
  readonly onSettleWorker?: (id: CodeThreadId) => Promise<void> | void;
  readonly onSendFollowUp?: (id: CodeThreadId, message: string) => Promise<void> | void;
  readonly onRequestReview?: (id: CodeThreadId, title: string) => Promise<void> | void;
  /** Full thread snapshots for dispatching direct follow-ups and review requests. */
  readonly codeThreads?: ReadonlyArray<Pick<CodeThread, "id" | "checkoutId">>;
  readonly octantInstructionsClient?: OctantInstructionsClient;
  readonly projectClient?: ProjectClient;
  readonly nativeHarnessClient?: NativeHarnessClient;
  readonly modelName?: ProjectWorkModelName;
  readonly onNewCoordinator?: () => void;
  readonly brief?: ProjectCoordinatorBrief;
}) {
  const { projectId, client, reportCount, reportSequence } = props;
  const [page, setPage] = useState<CodeProjectReportPage>();
  const [failure, setFailure] = useState<string>();
  const [before, setBefore] = useState<CodeProjectReportPage["next"]>();
  const [loading, setLoading] = useState(false);
  const [retry, setRetry] = useState(0);
  const [reportFilter, setReportFilter] = useState<ProjectReportFilter>("all");
  const [settlingId, setSettlingId] = useState<string>();
  const [reviewingId, setReviewingId] = useState<string>();
  const [followUpTarget, setFollowUpTarget] = useState<string>();
  const [followUpText, setFollowUpText] = useState("");
  const [sendingFollowUp, setSendingFollowUp] = useState(false);
  // A refused action says so under the report it was asked from.
  const [actionError, setActionError] = useState<{
    readonly reportId: string;
    readonly message: string;
  }>();
  // The reports a review was asked for from this view; the reviewer's own
  // report is what stays.
  const [reviewRequested, setReviewRequested] = useState<ReadonlySet<string>>(new Set());
  // A keyboard user's place: when the control they pressed goes away, the
  // report it stood on takes the focus instead of the page.
  const articles = useRef(new Map<string, HTMLElement>());
  const pressed = useRef<{ readonly control: HTMLElement; readonly reportId: string }>(undefined);
  const followUpButton = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    if (pressed.current === undefined || pressed.current.control.isConnected) return;
    const { reportId } = pressed.current;
    pressed.current = undefined;
    if (document.activeElement !== null && document.activeElement !== document.body) return;
    articles.current.get(reportId)?.focus({ preventScroll: true });
  });
  const request = useRef<AbortController>(null);

  const loaded = useRef({ projectId, sequence: reportSequence, pages: 1 });

  const readReports = useCallback(
    async (abort: AbortController, cursor?: CodeProjectReportPage["next"]) => {
      setLoading(true);
      setFailure(undefined);
      const previous = loaded.current;
      const preserveDepth = previous.projectId === projectId && reportSequence <= previous.sequence;
      const target = cursor === undefined && preserveDepth ? previous.pages : 1;
      let next = cursor;
      const reports: Array<CodeProjectReportPage["reports"][number]> = [];
      let pages = 0;
      try {
        do {
          const result = await client.execute(
            {
              kind: "read-code-project-report-page",
              projectId,
              ...(next === undefined ? {} : { before: next }),
            },
            abort.signal,
          );
          if (abort.signal.aborted) return;
          if (result.kind !== "project-report-page")
            throw new Error("Project reports are unavailable.");
          reports.push(...result.reports);
          next = result.next;
          pages += 1;
        } while (next !== undefined && pages < target);
        loaded.current = {
          projectId,
          sequence: reportSequence,
          pages: cursor === undefined ? pages : previous.pages + 1,
        };
        setPage((current) => {
          const existing = cursor === undefined ? [] : (current?.reports ?? []);
          const byOperation = new Map(existing.map((report) => [report.operationId, report]));
          for (const report of reports) byOperation.set(report.operationId, report);
          return {
            kind: "project-report-page",
            reports: [...byOperation.values()],
            ...(next === undefined ? {} : { next }),
          };
        });
      } catch (error) {
        if (!abort.signal.aborted)
          setFailure(error instanceof Error ? error.message : "Project reports are unavailable.");
      } finally {
        if (!abort.signal.aborted) setLoading(false);
      }
    },
    [client, projectId, reportSequence],
  );

  useEffect(() => {
    const abort = new AbortController();
    request.current = abort;
    setBefore(undefined);
    void readReports(abort);
    return () => abort.abort();
  }, [readReports, reportCount, retry]);

  function loadEarlier() {
    const cursor = page?.next;
    if (request.current === null || cursor === undefined || loading) return;
    setBefore(cursor);
    void readReports(request.current, cursor);
  }

  const reports = page?.reports ?? [];
  const newestReport = reports[0]?.sequence;
  const { conversationId, onRead } = props;
  const latestResult = useRef<HTMLElement>(null);
  useEffect(() => {
    const result = latestResult.current;
    if (newestReport === undefined || result === null) return;
    let visible = false;
    const recordReading = () => {
      if (visible && document.visibilityState === "visible") onRead(conversationId, newestReport);
    };
    if (typeof IntersectionObserver === "undefined") {
      if (document.visibilityState === "visible") onRead(conversationId, newestReport);
      return;
    }
    const observer = new IntersectionObserver((entries) => {
      visible = entries.some((entry) => entry.isIntersecting);
      recordReading();
    });
    observer.observe(result);
    document.addEventListener("visibilitychange", recordReading);
    return () => {
      observer.disconnect();
      document.removeEventListener("visibilitychange", recordReading);
    };
  }, [conversationId, newestReport, onRead]);
  const projectThreads = props.threads.filter(
    (thread) => thread.projectId === projectId && thread.lifecycle !== "archived",
  );
  const byId = new Map(projectThreads.map((thread) => [thread.threadId, thread]));
  const workers = projectThreads.filter((thread) => thread.coordinatorThreadId !== undefined);
  const needsPerson = (worker: CodeThreadNavigationItem | undefined): boolean =>
    worker !== undefined && coordinatorWorkerState(worker) === "needs-you";
  /**
   * What a report says it came to. A worker that ended its turn to ask has not
   * finished, so its newest report says whom it waits for instead.
   */
  const reportStanding = (
    report: CodeProjectReportPage["reports"][number],
    worker: CodeThreadNavigationItem | undefined,
  ): StatusPresentation | undefined => {
    if (report.state === "ambiguous") return undefined;
    const newest = reports.find((candidate) => candidate.workerId === report.workerId);
    if (report.state === "completed" && worker?.executing !== true && newest === report) {
      if (worker?.awaitingInput === true) return WORKER_STATE_PRESENTATION["needs-you"];
      if (worker?.waitingForCoordinator === true) return RUN_STATUS_PRESENTATION.waiting;
    }
    return RUN_STATUS_PRESENTATION[report.state];
  };
  const needsYou = workers.filter(needsPerson).length;
  const working = workers.filter((worker) => coordinatorWorkerState(worker) === "working").length;
  const filteredReports = reports.filter((report) => {
    if (reportFilter === "all") return true;
    const worker = byId.get(report.workerId);
    if (reportFilter === "needs-you") return needsPerson(worker);
    if (reportFilter === "mine") return worker?.coordinatorThreadId === conversationId;
    return (
      worker?.coordinatorThreadId !== undefined && worker.coordinatorThreadId !== conversationId
    );
  });
  // A worker can wait before it has reported anything, so the filter lists it
  // by itself: the line above counts it, and an empty list contradicted that.
  const waitingWithoutReport =
    reportFilter === "needs-you"
      ? workers.filter(
          (worker) =>
            needsPerson(worker) && !reports.some((report) => report.workerId === worker.threadId),
        )
      : [];
  function coordinatorFor(workerId: CodeThreadId, place: "roster" | "report") {
    const ownerId = byId.get(workerId)?.coordinatorThreadId;
    if (ownerId === conversationId)
      return place === "report"
        ? "Coordinated here in the Project conversation"
        : "Project conversation";
    const owner = ownerId === undefined ? undefined : byId.get(ownerId);
    if (owner === undefined) return "Coordinator unavailable";
    if (owner.coordinator !== true) return `Former coordinator · ${owner.title}`;
    if (place === "roster") return owner.title;
    return (
      <OctantButton
        variant="ghost"
        size="sm"
        className="max-w-full"
        aria-label={`Open coordinator ${owner.title}`}
        title={owner.title}
        onClick={() => props.onOpen(owner.threadId, owner.title)}
      >
        <span className="truncate">Coordinator · {owner.title}</span>
      </OctantButton>
    );
  }
  const loadBriefDetails =
    props.brief?.loadDetails ??
    (props.octantInstructionsClient !== undefined ||
    props.projectClient !== undefined ||
    props.nativeHarnessClient !== undefined
      ? () =>
          readProjectBriefDetails({
            projectId: props.projectId,
            ...(props.octantInstructionsClient === undefined
              ? {}
              : { octantInstructionsClient: props.octantInstructionsClient }),
            ...(props.projectClient === undefined ? {} : { projectClient: props.projectClient }),
            ...(props.nativeHarnessClient === undefined
              ? {}
              : { nativeHarnessClient: props.nativeHarnessClient }),
            ...(props.modelName === undefined ? {} : { modelName: props.modelName }),
          })
      : undefined);
  const sendFollowUp =
    props.onSendFollowUp ??
    (props.codeThreads !== undefined
      ? async (workerId: CodeThreadId, message: string) => {
          const target = props.codeThreads?.find(
            (candidate) => String(candidate.id) === String(workerId),
          );
          if (target === undefined) return;
          await dispatchCodeTurnPrompt(props.client, target, message, { typedByPerson: true });
        }
      : undefined);
  const hasActiveOwnerCoordinator = (workerId: CodeThreadId): boolean => {
    const ownerId = byId.get(workerId)?.coordinatorThreadId;
    if (ownerId === undefined) return false;
    if (ownerId === conversationId) return true;
    const ownerSummary = byId.get(ownerId);
    return (
      ownerSummary !== undefined &&
      ownerSummary.lifecycle === "active" &&
      ownerSummary.completedAt === undefined &&
      ownerSummary.markedDone !== true &&
      ownerSummary.coordinator === true
    );
  };
  const reviewCoordinatorFor = (
    workerId: CodeThreadId,
  ): Pick<CodeThread, "id" | "checkoutId"> | undefined => {
    if (!hasActiveOwnerCoordinator(workerId)) return undefined;
    const ownerId = byId.get(workerId)?.coordinatorThreadId;
    if (ownerId === undefined) return undefined;
    return props.codeThreads?.find((candidate) => String(candidate.id) === String(ownerId));
  };
  const requestReview =
    props.onRequestReview ??
    (props.codeThreads !== undefined
      ? async (workerId: CodeThreadId, title: string) => {
          const owner = reviewCoordinatorFor(workerId);
          if (owner === undefined) {
            throw new Error("This worker's coordinator is unavailable to start a review.");
          }
          await dispatchCodeTurnPrompt(
            props.client,
            owner,
            `Start a Reviewer worker from another provider to review ${formatThreadMentionChip(title)}, and report its findings here.`,
            { threadMentionIds: [decodeMentionableThreadId(String(workerId))] },
          );
        }
      : undefined);
  // The button that opened the field takes the focus back, unless the person
  // went on somewhere else while the message was being sent.
  function closeFollowUp() {
    const report = followUpButton.current?.closest("article");
    const focused = document.activeElement;
    if (focused === document.body || report?.contains(focused)) followUpButton.current?.focus();
    setFollowUpTarget(undefined);
    setFollowUpText("");
  }
  const links = (id: CodeThreadId, title: string) => (
    <>
      <OctantButton onClick={() => props.onOpen(id, title)} size="sm" title={title} variant="ghost">
        <span className="truncate">{title}</span>
      </OctantButton>
      <OctantButton
        variant="ghost"
        size="sm"
        aria-label={`Open ${title} beside the Project`}
        onClick={() => props.onOpenBeside(id, title)}
      >
        Open beside
      </OctantButton>
    </>
  );
  const workerRow = (worker: CodeThreadNavigationItem) => {
    const standing = WORKER_STATE_PRESENTATION[coordinatorWorkerState(worker)];
    return (
      <li className="project-work__worker" key={worker.threadId}>
        {links(worker.threadId, worker.title)}
        <span className="project-work__worker-state oct-meta">
          <StatusMark state={standing} />
          <span>
            {standing.label} · {coordinatorFor(worker.threadId, "roster")}
          </span>
        </span>
      </li>
    );
  };
  return (
    <section className="project-work thread-column" aria-label="Project work">
      <div className="project-work__intro">
        <p className="oct-row-detail">{PROJECT_COORDINATOR_INTRO}</p>
        {props.onNewCoordinator === undefined ? null : (
          <OctantButton size="sm" variant="outline" onClick={props.onNewCoordinator}>
            New coordinator
          </OctantButton>
        )}
      </div>
      {props.brief === undefined ? null : (
        <ProjectBrief
          brief={props.brief}
          {...(loadBriefDetails === undefined ? {} : { load: loadBriefDetails })}
        />
      )}
      {workers.length > 0 && (
        <OctantCollapsible
          summary={
            <span>
              {workers.length} {workers.length === 1 ? "worker" : "workers"} · {working} working ·{" "}
              Needs you ({needsYou})
            </span>
          }
          summaryClassName="oct-row-detail"
        >
          <ul className="project-work__workers">{workers.map(workerRow)}</ul>
        </OctantCollapsible>
      )}
      {reports.length > 0 && (
        <section aria-label="Project report">
          <div className="project-work__report-head">
            <h3>Project report</h3>
            {reports.length > 1 ? (
              <OctantToggleGroup<ProjectReportFilter>
                aria-label="Filter Project reports"
                className="flex-wrap"
                onValueChange={(value) => {
                  if (value[0] !== undefined) setReportFilter(value[0]);
                }}
                value={[reportFilter]}
              >
                {REPORT_FILTERS.map((filter) => (
                  <OctantToggleGroupItem key={filter.id} value={filter.id}>
                    {filter.label}
                  </OctantToggleGroupItem>
                ))}
              </OctantToggleGroup>
            ) : null}
          </div>
          {waitingWithoutReport.length === 0 ? null : (
            <ul aria-label="Workers that need you" className="project-work__workers">
              {waitingWithoutReport.map(workerRow)}
            </ul>
          )}
          {filteredReports.length === 0 && waitingWithoutReport.length === 0 ? (
            <p className="oct-row-detail project-work__no-match">
              No reports match this filter.{" "}
              <OctantButton
                onClick={() => setReportFilter("all")}
                size="sm"
                type="button"
                variant="link"
              >
                Show all
              </OctantButton>
            </p>
          ) : (
            filteredReports.map((report, index) => {
              const reportId = String(report.operationId);
              const worker = byId.get(report.workerId);
              const standing = reportStanding(report, worker);
              const settled = worker?.completedAt !== undefined || worker?.markedDone === true;
              const answers = [
                ...(needsPerson(worker) && standing !== WORKER_STATE_PRESENTATION["needs-you"]
                  ? [WORKER_STATE_PRESENTATION["needs-you"].label]
                  : []),
                ...(settled ? [WORKER_STATE_PRESENTATION.settled.label] : []),
                ...(reviewRequested.has(reportId) ? ["Review requested"] : []),
              ];
              const pr = worker?.pullRequestSummaries?.items[0];
              const canSettle =
                props.onSettleWorker !== undefined &&
                worker !== undefined &&
                worker.coordinatorThreadId === conversationId &&
                !settled &&
                worker.executing !== true &&
                report.state === "completed";
              const canFollowUp =
                sendFollowUp !== undefined && worker !== undefined && worker.executing !== true;
              const canRequestReview =
                requestReview !== undefined &&
                worker !== undefined &&
                !settled &&
                !reviewRequested.has(reportId) &&
                worker.executing !== true &&
                report.state === "completed" &&
                (props.onRequestReview !== undefined
                  ? hasActiveOwnerCoordinator(report.workerId)
                  : reviewCoordinatorFor(report.workerId) !== undefined);
              const followUpOpen = followUpTarget === reportId;
              return (
                <article
                  key={report.operationId}
                  ref={(element) => {
                    if (element === null) articles.current.delete(reportId);
                    else articles.current.set(reportId, element);
                    if (index === 0) latestResult.current = element;
                  }}
                  tabIndex={-1}
                >
                  <header>
                    {links(report.workerId, report.title)}
                    <span className="oct-meta min-w-0 max-w-full">
                      {coordinatorFor(report.workerId, "report")}
                    </span>
                  </header>
                  <div className="project-work__facts">
                    <span aria-live="polite" className="project-work__outcome">
                      {standing === undefined ? null : <StatusMark state={standing} />}
                      {standing?.label ?? "Outcome unknown"}
                      {answers.map((answer) => ` · ${answer}`).join("")}
                    </span>
                    <ReportChanges evidence={report.evidence} />
                    {pr === undefined ? null : (
                      <PullRequestChip
                        checks={pr.checks}
                        number={pr.identity.number}
                        state={pr.state}
                        {...(props.onSelectPullRequest === undefined
                          ? {}
                          : { onOpen: () => props.onSelectPullRequest?.(pr.identity) })}
                      />
                    )}
                  </div>
                  {report.summary && <p>{report.summary}</p>}
                  {canFollowUp || canRequestReview || canSettle ? (
                    <div className="project-work__actions">
                      {canFollowUp ? (
                        <OctantButton
                          aria-expanded={followUpOpen}
                          onClick={(event) => {
                            pressed.current = { control: event.currentTarget, reportId };
                            setFollowUpTarget(followUpOpen ? undefined : reportId);
                            setFollowUpText("");
                          }}
                          ref={followUpOpen ? followUpButton : undefined}
                          size="sm"
                          type="button"
                          variant="ghost"
                        >
                          Follow up
                        </OctantButton>
                      ) : null}
                      {canRequestReview ? (
                        <OctantButton
                          disabled={reviewingId === String(report.workerId)}
                          focusableWhenDisabled
                          onClick={(event) => {
                            pressed.current = { control: event.currentTarget, reportId };
                            setReviewingId(String(report.workerId));
                            setActionError(undefined);
                            void Promise.resolve(requestReview?.(report.workerId, report.title))
                              .then(() =>
                                setReviewRequested((current) => new Set(current).add(reportId)),
                              )
                              .catch((error: unknown) =>
                                setActionError({
                                  reportId,
                                  message: couldNotSentence("request the review", error),
                                }),
                              )
                              .finally(() => setReviewingId(undefined));
                          }}
                          size="sm"
                          type="button"
                          variant="ghost"
                        >
                          Request review
                        </OctantButton>
                      ) : null}
                      {canSettle ? (
                        <OctantButton
                          disabled={settlingId === String(report.workerId)}
                          focusableWhenDisabled
                          onClick={(event) => {
                            pressed.current = { control: event.currentTarget, reportId };
                            setSettlingId(String(report.workerId));
                            setActionError(undefined);
                            void Promise.resolve(props.onSettleWorker?.(report.workerId))
                              .catch((error: unknown) =>
                                setActionError({
                                  reportId,
                                  message: couldNotSentence("settle the worker", error),
                                }),
                              )
                              .finally(() => setSettlingId(undefined));
                          }}
                          size="sm"
                          type="button"
                          variant="ghost"
                        >
                          Settle
                        </OctantButton>
                      ) : null}
                    </div>
                  ) : null}
                  {followUpOpen ? (
                    <form
                      className="project-work__follow-up"
                      noValidate
                      onSubmit={(event) => {
                        event.preventDefault();
                        const trimmed = followUpText.trim();
                        if (!trimmed || sendingFollowUp) return;
                        setSendingFollowUp(true);
                        setActionError(undefined);
                        void Promise.resolve(sendFollowUp?.(report.workerId, trimmed))
                          .then(closeFollowUp)
                          .catch((error: unknown) =>
                            setActionError({
                              reportId,
                              message: couldNotSentence("send the follow-up", error),
                            }),
                          )
                          .finally(() => setSendingFollowUp(false));
                      }}
                    >
                      <OctantInput
                        aria-label={`Follow-up for ${report.title}`}
                        autoFocus
                        onChange={(event) => setFollowUpText(event.target.value)}
                        onKeyDown={(event) => {
                          if (event.key !== "Escape" || event.nativeEvent.isComposing) return;
                          event.stopPropagation();
                          closeFollowUp();
                        }}
                        placeholder={`Send a follow-up to ${report.title}`}
                        value={followUpText}
                      />
                      <OctantButton
                        disabled={sendingFollowUp || followUpText.trim().length === 0}
                        focusableWhenDisabled
                        size="sm"
                        type="submit"
                        variant="secondary"
                      >
                        Send
                      </OctantButton>
                      <OctantButton onClick={closeFollowUp} size="sm" type="button" variant="ghost">
                        Cancel
                      </OctantButton>
                    </form>
                  ) : null}
                  {actionError?.reportId === reportId ? (
                    <OctantAlert layout="row" tone="danger">
                      {actionError.message}
                    </OctantAlert>
                  ) : null}
                </article>
              );
            })
          )}
          {page?.next !== undefined && failure === undefined && (
            <OctantButton size="sm" variant="ghost" disabled={loading} onClick={loadEarlier}>
              {loading && before !== undefined ? "Loading earlier reports" : "Load earlier reports"}
            </OctantButton>
          )}
        </section>
      )}
      {failure && (
        <p role="status">
          {failure}{" "}
          <OctantButton
            size="sm"
            variant="ghost"
            onClick={() => {
              if (before === undefined) setRetry((n) => n + 1);
              else loadEarlier();
            }}
          >
            Retry
          </OctantButton>
        </p>
      )}
    </section>
  );
}

/** Files and lines the worker's result changed, or nothing when the report does not say. */
function ReportChanges({
  evidence,
}: Pick<CodeProjectReportPage["reports"][number], "evidence">): ReactNode {
  const files = evidence?.changedFiles ?? 0;
  const lines = evidence?.insertions !== undefined || evidence?.deletions !== undefined;
  if (files === 0 && !lines) return null;
  return (
    <span className="oct-meta project-work__diff">
      {files === 0 ? null : `${files.toLocaleString("en")} ${files === 1 ? "file" : "files"}`}
      {files > 0 && lines ? " · " : null}
      {lines ? (
        <DiffStat additions={evidence?.insertions ?? 0} deletions={evidence?.deletions ?? 0} />
      ) : null}
    </span>
  );
}

/**
 * What the Project's coordinators work by: how workers start, whether results
 * are reviewed on their own, and the roles, instructions and memory they read.
 */
function ProjectBrief(props: {
  readonly brief: ProjectCoordinatorBrief;
  readonly load?: () => Promise<ProjectCoordinatorBriefDetails>;
}) {
  const { brief, load } = props;
  const [details, setDetails] = useState<ProjectCoordinatorBriefDetails>();
  const [loading, setLoading] = useState(false);
  const loaded = useRef(false);
  return (
    <OctantCollapsible
      className="project-work__brief"
      onToggle={(event) => {
        if (!event.currentTarget.open || loaded.current || load === undefined) return;
        loaded.current = true;
        setLoading(true);
        void load()
          .then(setDetails)
          .catch(() => {
            loaded.current = false;
          })
          .finally(() => setLoading(false));
      }}
      summary={
        <span>
          Project brief{" "}
          <span className="oct-meta">
            Starting workers: {brief.startingLabel} · Automatic worker review:{" "}
            {brief.autoReviewLabel}
          </span>
        </span>
      }
      summaryClassName="oct-row-detail"
    >
      {loading ? <p className="oct-meta">Loading the brief</p> : null}
      {details !== undefined &&
      !details.projectInstructions &&
      !details.orchestrationInstructions &&
      (details.memoryItems ?? []).length === 0 ? (
        <p className="oct-meta">No memory or instructions yet.</p>
      ) : null}
      <dl className="project-work__brief-facts">
        {details?.modelRoles === undefined || details.modelRoles.length === 0 ? null : (
          <>
            <dt>Model roles</dt>
            <dd>
              {details.modelRoles.map((entry) => `${entry.role}: ${entry.model}`).join(" · ")}
            </dd>
          </>
        )}
        {details?.projectInstructions ? (
          <>
            <dt>Project instructions</dt>
            <dd>{details.projectInstructions}</dd>
          </>
        ) : null}
        {details?.orchestrationInstructions ? (
          <>
            <dt>Orchestration instructions</dt>
            <dd>{details.orchestrationInstructions}</dd>
          </>
        ) : null}
        {details?.memoryItems === undefined || details.memoryItems.length === 0 ? null : (
          <>
            <dt>Project memory ({details.memoryCount ?? details.memoryItems.length})</dt>
            {details.memoryItems.map((entry, index) => (
              <dd key={index}>{entry}</dd>
            ))}
          </>
        )}
      </dl>
      {brief.onOpenSettings === undefined ? null : (
        <OctantButton onClick={brief.onOpenSettings} size="sm" type="button" variant="ghost">
          Edit in Settings
        </OctantButton>
      )}
    </OctantCollapsible>
  );
}

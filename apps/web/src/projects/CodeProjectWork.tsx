import { useCallback, useEffect, useRef, useState } from "react";
import type { CodeClient } from "@octant/client-runtime/code-client";
import type { NativeHarnessClient } from "@octant/client-runtime/native-harness-client";
import type { OctantInstructionsClient } from "@octant/client-runtime/octant-instructions-client";
import type { ProjectClient } from "@octant/client-runtime/project-client";
import type { CodeProjectReportPage, CodeThread, CodeThreadId } from "@octant/contracts/code";
import { decodeCodeOperationId } from "@octant/contracts/code-operations";
import type { ProjectId } from "@octant/contracts/projects";
import { decodeProviderSessionId } from "@octant/contracts/providers";
import type { ThreadBoardPullRequestIdentity } from "@octant/contracts";
import { PullRequestChip } from "../code/PullRequestChip";
import {
  COORDINATOR_WORKER_STATE_WORDS,
  coordinatorWorkerState,
} from "../code/coordinatorWorkerPanel";
import type { CodeThreadNavigationItem } from "../code/useCodeController";
import { OctantButton } from "../ui/base/OctantButton";
import { OctantInput } from "../ui/base/OctantInput";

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
  const modelRoles = routing?.configuration.slots
    .filter((slot) => slot.candidates.length > 0)
    .slice(0, 6)
    .map((slot) => ({
      role: slot.label ?? String(slot.id),
      model: String(slot.candidates[0]?.modelId ?? ""),
    }))
    .filter((entry) => entry.model.length > 0);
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
  options?: { readonly typedByPerson?: boolean },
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
  });
  if (outcome.kind === "operation-failed") {
    throw new Error(outcome.failure.message || "Could not send message.");
  }
  if (outcome.kind !== "provider-turn-state" || outcome.state !== "running") {
    throw new Error(
      (outcome.kind === "provider-turn-state" ? outcome.failure?.message : undefined) ||
        "Could not start the turn.",
    );
  }
}

type ProjectReportFilter = "all" | "needs-you" | "mine" | "other";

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
  /** Lazily loads Project instructions, memory, and active model roles when the drawer opens. */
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
  const [actionError, setActionError] = useState<string>();
  const [briefDetails, setBriefDetails] = useState<ProjectCoordinatorBriefDetails>();
  const [briefLoading, setBriefLoading] = useState(false);
  const briefLoadedRef = useRef(false);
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
  const needsYou = workers.filter((worker) => worker.awaitingInput === true).length;
  const working = workers.filter((worker) => worker.executing === true).length;
  const filteredReports = reports.filter((report) => {
    if (reportFilter === "all") return true;
    const worker = byId.get(report.workerId);
    if (reportFilter === "needs-you") return worker?.awaitingInput === true;
    if (reportFilter === "mine") return worker?.coordinatorThreadId === conversationId;
    return (
      worker?.coordinatorThreadId !== undefined && worker.coordinatorThreadId !== conversationId
    );
  });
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
            `Start a cross-provider Reviewer worker reviewing "${String(workerId)}@${String(props.projectId)}" for "${title}" and report findings back here.`,
          );
        }
      : undefined);
  const links = (id: CodeThreadId, title: string) => (
    <>
      <OctantButton variant="ghost" size="sm" onClick={() => props.onOpen(id, title)}>
        {title}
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
  return (
    <section className="project-work thread-column" aria-label="Project work">
      <div className="project-work__intro">
        <p className="oct-row-detail">
          The Project coordinator answers questions here, delegates work and gathers reports from
          across the Project.
        </p>
        {props.onNewCoordinator === undefined ? null : (
          <OctantButton size="sm" variant="ghost" onClick={props.onNewCoordinator}>
            New focused coordinator
          </OctantButton>
        )}
      </div>
      {props.brief === undefined ? null : (
        <details
          className="project-work__brief"
          onToggle={(event) => {
            if (
              !event.currentTarget.open ||
              briefLoadedRef.current ||
              loadBriefDetails === undefined
            )
              return;
            briefLoadedRef.current = true;
            setBriefLoading(true);
            void loadBriefDetails()
              .then((details) => setBriefDetails(details))
              .catch(() => {
                briefLoadedRef.current = false;
              })
              .finally(() => setBriefLoading(false));
          }}
        >
          <summary>Project brief &amp; orchestration rules</summary>
          <p className="oct-row-detail">
            Starting workers: {props.brief.startingLabel} · Automatic review:{" "}
            {props.brief.autoReviewLabel}
          </p>
          {briefLoading ? <p className="oct-meta">Loading brief details…</p> : null}
          {briefDetails?.modelRoles !== undefined && briefDetails.modelRoles.length > 0 ? (
            <div className="project-work__brief-block">
              <strong>Model roles</strong>
              <p className="oct-row-detail">
                {briefDetails.modelRoles
                  .map((entry) => `${entry.role}: ${entry.model}`)
                  .join(" · ")}
              </p>
            </div>
          ) : null}
          {briefDetails?.projectInstructions ? (
            <div className="project-work__brief-block">
              <strong>Project instructions</strong>
              <p className="oct-row-detail">{briefDetails.projectInstructions}</p>
            </div>
          ) : null}
          {briefDetails?.orchestrationInstructions ? (
            <div className="project-work__brief-block">
              <strong>Orchestration instructions</strong>
              <p className="oct-row-detail">{briefDetails.orchestrationInstructions}</p>
            </div>
          ) : null}
          {briefDetails?.memoryItems !== undefined && briefDetails.memoryItems.length > 0 ? (
            <div className="project-work__brief-block">
              <strong>
                Project memory (
                {String(briefDetails.memoryCount ?? briefDetails.memoryItems.length)})
              </strong>
              <ul>
                {briefDetails.memoryItems.map((entry, idx) => (
                  <li key={idx} className="oct-row-detail">
                    {entry}
                  </li>
                ))}
              </ul>
            </div>
          ) : null}
          {props.brief.onOpenSettings === undefined ? null : (
            <OctantButton size="sm" variant="ghost" onClick={props.brief.onOpenSettings}>
              Edit Orchestration settings
            </OctantButton>
          )}
        </details>
      )}
      {workers.length > 0 && (
        <details>
          <summary>
            {workers.length} {workers.length === 1 ? "worker" : "workers"} · {working} working ·{" "}
            Needs you ({needsYou})
          </summary>
          <ul>
            {workers.map((worker) => (
              <li key={worker.threadId}>
                {links(worker.threadId, worker.title)}
                <span>
                  {COORDINATOR_WORKER_STATE_WORDS[coordinatorWorkerState(worker)]} ·{" "}
                  {coordinatorFor(worker.threadId, "roster")}
                </span>
              </li>
            ))}
          </ul>
        </details>
      )}
      {reports.length > 0 && (
        <section aria-label="Project report">
          <div className="project-work__report-head">
            <h3>Project report</h3>
            {reports.length > 1 ? (
              <div
                aria-label="Filter Project reports"
                className="project-work__filters"
                role="group"
              >
                {(
                  [
                    ["all", "All"],
                    ["needs-you", "Needs you"],
                    ["mine", "This conversation"],
                    ["other", "Other coordinators"],
                  ] as const
                ).map(([id, label]) => (
                  <OctantButton
                    aria-pressed={reportFilter === id}
                    key={id}
                    onClick={() => setReportFilter(id)}
                    size="sm"
                    type="button"
                    variant={reportFilter === id ? "secondary" : "ghost"}
                  >
                    {label}
                  </OctantButton>
                ))}
              </div>
            ) : null}
          </div>
          {filteredReports.length === 0 ? (
            <p className="oct-meta">No reports match this filter.</p>
          ) : (
            filteredReports.map((report, index) => {
              const worker = byId.get(report.workerId);
              const pr = worker?.pullRequestSummaries?.items[0];
              const canSettle =
                props.onSettleWorker !== undefined &&
                worker !== undefined &&
                worker.coordinatorThreadId === conversationId &&
                worker.completedAt === undefined &&
                worker.markedDone !== true &&
                worker.executing !== true &&
                report.state === "completed";
              const canFollowUp =
                sendFollowUp !== undefined && worker !== undefined && worker.executing !== true;
              const canRequestReview =
                requestReview !== undefined &&
                worker !== undefined &&
                worker.executing !== true &&
                report.state === "completed" &&
                (props.onRequestReview !== undefined
                  ? hasActiveOwnerCoordinator(report.workerId)
                  : reviewCoordinatorFor(report.workerId) !== undefined);
              const diffParts: string[] = [];
              if (report.evidence?.changedFiles !== undefined && report.evidence.changedFiles > 0) {
                diffParts.push(
                  `${String(report.evidence.changedFiles)} ${
                    report.evidence.changedFiles === 1 ? "file" : "files"
                  }`,
                );
              }
              if (
                report.evidence?.insertions !== undefined ||
                report.evidence?.deletions !== undefined
              ) {
                diffParts.push(
                  `+${String(report.evidence.insertions ?? 0)} −${String(report.evidence.deletions ?? 0)}`,
                );
              }
              const followUpOpen = followUpTarget === String(report.operationId);
              return (
                <article key={report.operationId} ref={index === 0 ? latestResult : undefined}>
                  <header>
                    {links(report.workerId, report.title)}
                    <span className="oct-meta min-w-0 max-w-full">
                      {coordinatorFor(report.workerId, "report")}
                    </span>
                    {diffParts.length > 0 ? (
                      <span className="oct-meta project-work__diff">{diffParts.join(" · ")}</span>
                    ) : null}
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
                    {canFollowUp ? (
                      <OctantButton
                        onClick={() => {
                          if (followUpOpen) {
                            setFollowUpTarget(undefined);
                            setFollowUpText("");
                          } else {
                            setFollowUpTarget(String(report.operationId));
                            setFollowUpText("");
                          }
                        }}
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
                        onClick={() => {
                          setReviewingId(String(report.workerId));
                          setActionError(undefined);
                          void Promise.resolve(requestReview?.(report.workerId, report.title))
                            .catch((error: unknown) => {
                              setActionError(
                                error instanceof Error && error.message.length > 0
                                  ? error.message
                                  : "Could not request review.",
                              );
                            })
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
                        onClick={() => {
                          setSettlingId(String(report.workerId));
                          void Promise.resolve(props.onSettleWorker?.(report.workerId)).finally(
                            () => setSettlingId(undefined),
                          );
                        }}
                        size="sm"
                        type="button"
                        variant="ghost"
                      >
                        Settle
                      </OctantButton>
                    ) : null}
                  </header>
                  <span className="project-work__outcome">
                    {
                      {
                        completed: "Completed",
                        waiting: "Waiting",
                        failed: "Failed",
                        interrupted: "Interrupted",
                        ambiguous: "Outcome unknown",
                      }[report.state]
                    }
                    {worker?.awaitingInput === true ? " · Needs you" : ""}
                  </span>
                  {report.summary && <p>{report.summary}</p>}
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
                          .then(() => {
                            setFollowUpTarget(undefined);
                            setFollowUpText("");
                          })
                          .catch((error: unknown) => {
                            setActionError(
                              error instanceof Error && error.message.length > 0
                                ? error.message
                                : "Could not send follow-up.",
                            );
                          })
                          .finally(() => setSendingFollowUp(false));
                      }}
                    >
                      <OctantInput
                        aria-label={`Follow-up for ${report.title}`}
                        placeholder={`Send follow-up to ${report.title}…`}
                        value={followUpText}
                        onChange={(event) => setFollowUpText(event.target.value)}
                      />
                      <OctantButton
                        disabled={sendingFollowUp || followUpText.trim().length === 0}
                        size="sm"
                        type="submit"
                        variant="secondary"
                      >
                        Send
                      </OctantButton>
                      <OctantButton
                        onClick={() => {
                          setFollowUpTarget(undefined);
                          setFollowUpText("");
                        }}
                        size="sm"
                        type="button"
                        variant="ghost"
                      >
                        Cancel
                      </OctantButton>
                    </form>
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
      {actionError && <p role="status">{actionError}</p>}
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

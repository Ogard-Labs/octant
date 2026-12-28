import { THREAD_ROUTE } from "@octant/contracts/thread-protocol";
import type { ProjectSummary, WorkspaceTab } from "@octant/contracts";
import { deriveFolderlessThreadEnvironmentProjection } from "@octant/domain/shell-policy";
import { useCallback, useEffect, useState, type ReactNode } from "react";
import { OctantButton } from "../ui/base/OctantButton";
import { Link, MessagesSquare, Paperclip, type IconComponent, NotebookPen } from "../ui/icons";
import type { FolderlessThreadView } from "@octant/contracts/folderless-threads";
import type { FolderlessThreadController } from "../folderless/useFolderlessThreadController";
import type { AgentRunClient } from "@octant/client-runtime/agent-run-client";
import { EnvironmentSubagents } from "./EnvironmentSubagents";
import { ThreadEnvironmentPanel } from "./ThreadEnvironmentPanel";
import type { ThreadMoveEnvironment } from "./threadMove/ThreadMoveControls";
import { ThreadMovePromptScope } from "./threadMove/ThreadMovePromptScope";
import type {
  AutomationClient,
  UsageDashboardClient,
  UsageQueryFilter,
} from "@octant/client-runtime";
import { EnvironmentRow } from "./EnvironmentGroup";
import { EnvironmentRoutines } from "./EnvironmentRoutines";
import { useRoutineAdds } from "./useRoutineAdds";

type FolderlessWorkspaceTab = Extract<
  WorkspaceTab,
  { readonly kind: "thread"; readonly mode: typeof THREAD_ROUTE.text }
>;
type MemoryProject = Extract<ProjectSummary, { readonly type: typeof THREAD_ROUTE.text }>;

export interface FolderlessEnvironmentProps {
  /** Where the thread runs and how it moves to another computer; absent, no computer row. */
  readonly threadMove?: ThreadMoveEnvironment;
  readonly children: ReactNode;
  readonly controller: FolderlessThreadController;
  readonly projects: ReadonlyArray<ProjectSummary>;
  readonly tab: FolderlessWorkspaceTab;
  readonly active?: boolean;
  readonly agentRunClient?: AgentRunClient;
  /** Opens the Agents tool; with a run id, on that subagent. */
  readonly onOpenAgents?: (runId?: string) => void;
  readonly environmentOpen?: boolean;
  readonly usageDashboardClient?: UsageDashboardClient;
  readonly spendCeilingClient?: import("@octant/client-runtime").SpendCeilingClient;
  /** Whether the Usage group shows its spend ceiling row when no ceiling is set. */
  readonly spendCeilingShown?: boolean;
  readonly onOpenUsageDashboard?: (filter: UsageQueryFilter) => void;
  /** Offers Follow up later in a memory Project's thread; absent, none is offered. */
  readonly automationClient?: AutomationClient;
  readonly onOpenRoutine?: (automationId: string) => void;
}

/**
 * A text thread's Environment: the computer, the Project with what the thread
 * holds, what runs, and usage. Facts come only from the active text thread
 * view; renderer Project state is used solely to resolve the thread's exact
 * Project id and never as a fallback authority source.
 */
export function FolderlessEnvironment(props: FolderlessEnvironmentProps) {
  const environmentOpen = props.environmentOpen === true;
  const view = props.controller.activeView;
  const projectId = view?.thread.projectId;
  const project = props.projects.find(
    (candidate): candidate is MemoryProject =>
      candidate.type === THREAD_ROUTE.text && candidate.id === projectId,
  );
  const projection = deriveFolderlessThreadEnvironmentProjection({
    controllerStatus: props.controller.status,
    hasAuthoritativeThread: view !== undefined,
    threadHasProject: projectId !== undefined,
    ...(project === undefined ? {} : { projectName: project.name }),
  });

  const {
    adds,
    request: routineRequest,
    onRequestTaken,
  } = useRoutineAdds(props.automationClient !== undefined && project !== undefined);

  return (
    <div className="thread-environment-wrapper">
      <ThreadEnvironmentPanel
        {...(props.active === undefined ? {} : { active: props.active })}
        add={adds}
        contextSubjectKey={`thread.text:${String(props.tab.threadId)}`}
        git={
          <FolderlessThreadEnvironmentFacts
            available={projection.identity.status === "available"}
            controller={props.controller}
            {...(project === undefined ? {} : { project })}
            unavailableMessage={projection.identity.detail}
          />
        }
        mode={THREAD_ROUTE.text}
        open={environmentOpen}
        running={
          <>
            {props.agentRunClient === undefined ? null : (
              <EnvironmentSubagents
                client={props.agentRunClient}
                {...(props.onOpenAgents === undefined ? {} : { onOpenAgents: props.onOpenAgents })}
                threadId={String(props.tab.threadId)}
              />
            )}
            {props.automationClient === undefined || project === undefined ? null : (
              <EnvironmentRoutines
                client={props.automationClient}
                mode={THREAD_ROUTE.text}
                {...(props.onOpenRoutine === undefined
                  ? {}
                  : { onOpenRoutine: props.onOpenRoutine })}
                projectId={String(project.id)}
                onRequestTaken={onRequestTaken}
                request={routineRequest}
                threadId={String(props.tab.threadId)}
              />
            )}
          </>
        }
        summary={{ identity: projection.identity }}
        threadId={String(props.tab.threadId)}
        threadMove={props.threadMove}
        threadTitle={props.tab.title}
        usage={{
          subjectType: "thread.text",
          subjectId: String(props.tab.threadId),
          projectId: projectId === undefined ? undefined : String(projectId),
          // Another computer's account is not in this window's plan reading.
          providerInstanceId:
            props.threadMove?.isThisComputer === false
              ? undefined
              : view?.thread.providerInstanceId,
          usageDashboardClient: props.usageDashboardClient,
          spendCeilingClient: props.spendCeilingClient,
          spendCeilingShown: props.spendCeilingShown,
          onOpenUsageDashboard: props.onOpenUsageDashboard,
        }}
      />
      <div className="thread-environment-wrapper__content">
        <ThreadMovePromptScope
          active={props.active}
          threadId={String(props.tab.threadId)}
          environment={props.threadMove}
        >
          {props.children}
        </ThreadMovePromptScope>
      </div>
    </div>
  );
}

function FolderlessThreadEnvironmentFacts(props: {
  readonly available: boolean;
  readonly controller: FolderlessThreadController;
  readonly project?: MemoryProject;
  readonly unavailableMessage: string;
}) {
  const view = props.controller.activeView;
  if (!props.available || view === undefined) {
    const unresolvedProject =
      view?.thread.projectId !== undefined && props.project === undefined
        ? "This thread's Project could not be found."
        : undefined;
    return (
      <p className="environment-row__note" role="status">
        {props.controller.status === "loading"
          ? "Loading thread context."
          : (props.controller.errorMessage ?? unresolvedProject ?? props.unavailableMessage)}
      </p>
    );
  }

  return (
    <FolderlessThreadEnvironmentCounts
      controller={props.controller}
      {...(props.project === undefined ? {} : { project: props.project })}
      view={view}
    />
  );
}

/**
 * The thread's attachment, source, and turn counts are totals over the whole
 * thread. A view that opened on its newest messages holds only the pages that
 * are loaded, so the totals come from the host's whole-thread read while this
 * panel is open, say they are being counted until it answers, and offer to try
 * again when it fails.
 */
function FolderlessThreadEnvironmentCounts(props: {
  readonly controller: FolderlessThreadController;
  readonly project?: MemoryProject;
  readonly view: FolderlessThreadView;
}) {
  const transcriptWindow = props.controller.transcriptWindow;
  const windowed = transcriptWindow?.windowed === true;
  const whole = useWholeFolderlessThread(
    windowed ? props.view : undefined,
    transcriptWindow?.supersededTurnCount ?? 0,
    props.controller.readWholeThread,
  );
  const view = windowed ? (whole.kind === "counted" ? whole.view : undefined) : props.view;
  const unread = windowed && whole.kind === "failed" ? "Unavailable" : "Counting";
  // A count of none is left out, decided here where the count is made, so a
  // Project named "0 Ventures" is never mistaken for one. "Counting" and
  // "Unavailable" are answers about the reading and stay.
  const count = (value: (counted: FolderlessThreadView) => number): string | undefined => {
    if (view === undefined) return unread;
    const counted = value(view);
    return counted === 0 ? undefined : String(counted);
  };
  const facts: ReadonlyArray<
    readonly [label: string, icon: IconComponent, value: string | undefined]
  > = [
    // Project-scoped memory is the constant case, so it stays unsaid; only the
    // unfiled thread, where memory is unavailable, is worth a row.
    ["Memory", NotebookPen, props.project === undefined ? "Choose a Project first" : undefined],
    [
      "Attachments",
      Paperclip,
      count(
        (counted) =>
          counted.attachments.filter((attachment) => attachment.status !== "purged").length,
      ),
    ],
    ["Sources", Link, count((counted) => counted.citations.length)],
    ["Turns", MessagesSquare, count((counted) => counted.turns.length)],
  ];
  return (
    <>
      {facts.map(([label, icon, value]) =>
        value === undefined ? null : (
          <EnvironmentRow detail={value} icon={icon} key={label} label={label} />
        ),
      )}
      {windowed && whole.kind === "failed" ? (
        <p className="environment-row__note" role="status">
          The thread&apos;s totals could not be read.{" "}
          <OctantButton onClick={whole.retry} size="sm" type="button" variant="ghost">
            Try again
          </OctantButton>
        </p>
      ) : null}
    </>
  );
}

type WholeFolderlessThread =
  | { readonly kind: "counting" }
  | { readonly kind: "counted"; readonly view: FolderlessThreadView }
  | { readonly kind: "failed"; readonly retry: () => void };

/**
 * The whole thread behind a windowed view. It is read again only when the
 * thread itself changes: a turn is added or settles, an edit supersedes turns,
 * or the newest turn gains an attachment or a source. Loading earlier pages
 * changes what is loaded, not the thread, so it reads nothing; nor does a
 * streamed delta.
 */
function useWholeFolderlessThread(
  view: FolderlessThreadView | undefined,
  supersededTurnCount: number,
  read: (threadId: FolderlessThreadView["thread"]["id"]) => Promise<FolderlessThreadView>,
): WholeFolderlessThread {
  const [answer, setAnswer] = useState<
    | { readonly key: string; readonly view: FolderlessThreadView }
    | { readonly key: string; readonly failed: true }
    | undefined
  >(undefined);
  const [attempt, setAttempt] = useState(0);
  const newest = view?.turns.at(-1);
  const key =
    view === undefined
      ? undefined
      : [
          String(view.thread.id),
          supersededTurnCount,
          String(newest?.id ?? ""),
          newest?.attempts.length ?? 0,
          newest?.attempts.at(-1)?.outcome ?? "",
          view.attachments
            .filter(
              (attachment) =>
                attachment.turnId === undefined ||
                String(attachment.turnId) === String(newest?.id ?? ""),
            )
            .map((attachment) => `${String(attachment.id)}/${attachment.status}`)
            .join(","),
          view.citations.filter((citation) => String(citation.turnId) === String(newest?.id ?? ""))
            .length,
        ].join(":");
  const threadId = view?.thread.id;
  useEffect(() => {
    if (key === undefined || threadId === undefined) return;
    let current = true;
    read(threadId).then(
      (answered) => {
        if (current) setAnswer({ key, view: answered });
      },
      () => {
        if (current) setAnswer({ key, failed: true });
      },
    );
    return () => {
      current = false;
    };
  }, [attempt, key, read, threadId]);
  const retry = useCallback(() => {
    setAnswer(undefined);
    setAttempt((count) => count + 1);
  }, []);
  // An answer stays shown while the next read for a changed thread is out,
  // as long as it is about this thread.
  if (answer === undefined || threadId === undefined) return { kind: "counting" };
  if ("failed" in answer) {
    return answer.key === key ? { kind: "failed", retry } : { kind: "counting" };
  }
  return String(answer.view.thread.id) === String(threadId)
    ? { kind: "counted", view: answer.view }
    : { kind: "counting" };
}

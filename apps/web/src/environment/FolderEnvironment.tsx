import { THREAD_ROUTE, THREAD_COMMAND } from "@octant/contracts/thread-protocol";
import {
  findThreadWithFolderGrant,
  type FolderThreadClient,
} from "@octant/client-runtime/folder-thread-client";
import type { AgentRunClient } from "@octant/client-runtime/agent-run-client";
import type {
  ProjectId,
  ProjectSummary,
  ThreadWithFolderGrant,
  WorkspaceTab,
} from "@octant/contracts";
import { deriveFolderEnvironmentProjection } from "@octant/domain/shell-policy";
import { useEffect, useRef, useState, type ReactNode } from "react";
import { isScratchProject, SCRATCH_PROJECT_GROUP_LABEL } from "../projects/scratchProject";
import { FolderOpen, FolderPlus, Target } from "../ui/icons";
import type { EnvironmentAddItem } from "./EnvironmentAddMenu";
import { EnvironmentGroup, EnvironmentRow } from "./EnvironmentGroup";
import { EnvironmentExtraFolders } from "./EnvironmentExtraFolders";
import { focusAfterMenu } from "./focusAfterMenu";
import { onServer, useServerFolderPlace } from "./serverPlace";
import {
  ThreadEnvironmentPanel,
  type ThreadEnvironmentSummaryFacts,
} from "./ThreadEnvironmentPanel";
import type { ThreadMoveEnvironment } from "./threadMove/ThreadMoveControls";
import { ThreadMovePromptScope } from "./threadMove/ThreadMovePromptScope";
import { useRoutineAdds } from "./useRoutineAdds";
import { ChangeWorkingFolder, workingFolderLabel } from "./WorkingDirectoryControl";
import { EnvironmentSubagents } from "./EnvironmentSubagents";
import { EnvironmentRoutines } from "./EnvironmentRoutines";
import { GOAL_REFRESH_INTERVAL_MS, ThreadGoalPanel } from "../goal/ThreadGoalPanel";
import { useGoalController } from "../goal/useGoalController";
import { scheduleVisibleInterval } from "../polling/documentVisibility";
import type { GoalClient } from "@octant/client-runtime/goal-client";
import type { GoalLoopClient } from "@octant/client-runtime/goal-loop-client";
import type {
  AutomationClient,
  UsageDashboardClient,
  UsageQueryFilter,
} from "@octant/client-runtime";

type FolderWorkspaceTab = Extract<
  WorkspaceTab,
  { readonly kind: "thread"; readonly mode: typeof THREAD_ROUTE.folder }
>;
type FolderProject = Extract<ProjectSummary, { readonly type: typeof THREAD_ROUTE.folder }>;

export interface FolderEnvironmentProps {
  /** Where the thread runs and how it moves to another computer; absent, no computer row. */
  readonly threadMove?: ThreadMoveEnvironment;
  readonly tab: FolderWorkspaceTab;
  readonly active?: boolean;
  readonly projects: ReadonlyArray<ProjectSummary>;
  readonly threadClient: FolderThreadClient;
  readonly initialThread?: ThreadWithFolderGrant;
  readonly children: ReactNode;
  readonly agentRunClient?: AgentRunClient;
  /** Opens the Agents tool; with a run id, on that subagent. */
  readonly onOpenAgents?: (runId?: string) => void;
  readonly automationClient?: AutomationClient;
  /** Opens the Automation Center on this routine. */
  readonly onOpenRoutine?: (automationId: string) => void;
  readonly environmentOpen?: boolean;
  readonly goalClient?: GoalClient;
  readonly goalLoopClient?: GoalLoopClient;
  readonly usageDashboardClient?: UsageDashboardClient;
  readonly spendCeilingClient?: import("@octant/client-runtime").SpendCeilingClient;
  /** Whether the Usage group shows its spend ceiling row when no ceiling is set. */
  readonly spendCeilingShown?: boolean;
  readonly onOpenUsageDashboard?: (filter: UsageQueryFilter) => void;
  /** Opens Turn into Project for a thread living in a scratch folder. */
  readonly onTurnIntoProject?: (request: {
    readonly projectId: ProjectId;
    readonly threadTitle: string;
  }) => void;
}

/**
 * Resolves the folder Project through authoritative thread state, then mounts
 * the confined folder identity as a compact summary with a transient
 * disclosure. Failure to resolve the thread or its Project is represented as
 * unavailable instead of guessing a folder from renderer state.
 */
export function FolderEnvironment(props: FolderEnvironmentProps) {
  const environmentOpen = props.environmentOpen === true;
  const [project, setProject] = useState<FolderProject | undefined>(undefined);
  const [thread, setThread] = useState<ThreadWithFolderGrant | undefined>(undefined);
  const server = useServerFolderPlace(thread);
  const workingFolderRow = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    const initialThread = props.initialThread;
    if (initialThread !== undefined && String(initialThread.id) === String(props.tab.threadId)) {
      const initialProject = props.projects.find(
        (entry): entry is FolderProject =>
          entry.type === THREAD_ROUTE.folder &&
          String(entry.id) === String(initialThread.projectId),
      );
      setProject(initialProject);
      setThread(initialThread);
      return;
    }
    let cancelled = false;
    setProject(undefined);
    setThread(undefined);
    void findThreadWithFolderGrant(props.threadClient, String(props.tab.threadId))
      .then((nextThread) => {
        if (cancelled) return;
        const candidate = props.projects.find(
          (entry): entry is FolderProject =>
            entry.type === THREAD_ROUTE.folder &&
            String(entry.id) === String(nextThread?.projectId),
        );
        setProject(candidate);
        setThread(nextThread);
      })
      .catch(() => {
        if (!cancelled) setProject(undefined);
      });
    return () => {
      cancelled = true;
    };
  }, [props.initialThread, props.projects, props.tab.threadId, props.threadClient]);

  // The goal group exists only once there is a goal (or one is being set), so a
  // task without one reads the host once and shows nothing for it. Until then
  // the read repeats while the window is visible, because the lead can set a
  // goal mid-thread.
  const goalController = useGoalController({
    client: props.goalClient,
    enabled: props.goalClient !== undefined,
    threadId: String(props.tab.threadId),
  });
  const [settingGoal, setSettingGoal] = useState(false);
  const goalShown = goalController.goal !== null || settingGoal;
  const { reload: reloadGoal } = goalController;
  // A refused or unavailable read will not change on its own, so asking again
  // every few seconds would only repeat the refusal.
  const goalReadRefused =
    goalController.status === "unauthorized" || goalController.status === "unavailable";
  useEffect(() => {
    if (props.goalClient === undefined || goalShown || goalReadRefused) return;
    const stop = scheduleVisibleInterval(reloadGoal, GOAL_REFRESH_INTERVAL_MS);
    return () => stop();
  }, [goalReadRefused, goalShown, props.goalClient, reloadGoal]);
  // The form is out of view when it was asked for from the panel's foot, so the
  // group comes into view and takes the keyboard once.
  const goalGroup = useRef<HTMLDivElement>(null);
  const setGoal = () => {
    setSettingGoal(true);
    focusAfterMenu(() => goalGroup.current?.querySelector<HTMLElement>("textarea, input"));
  };
  const {
    adds: routineAdds,
    request: routineRequest,
    onRequestTaken,
  } = useRoutineAdds(props.automationClient !== undefined && project !== undefined);
  const add: ReadonlyArray<EnvironmentAddItem> = [
    ...routineAdds,
    ...(props.goalClient === undefined || goalShown
      ? []
      : [
          {
            value: "goal",
            label: "Set a goal…",
            icon: <Target aria-hidden="true" size={16} />,
            run: setGoal,
          },
        ]),
  ];

  const scratchProject = isScratchProject(project);
  const projection = deriveFolderEnvironmentProjection({
    projectName:
      project === undefined
        ? props.tab.title
        : scratchProject
          ? SCRATCH_PROJECT_GROUP_LABEL
          : project.name,
    ...(project === undefined ? {} : { boundRoot: project.binding.canonicalRoot }),
  });

  const workingFolder =
    thread === undefined
      ? undefined
      : thread.workingFolderId === undefined
        ? workingFolderLabel(thread.workingDirectory ?? ".")
        : `${project?.workingFolders?.find((folder) => folder.id === thread.workingFolderId)?.label ?? "Working folder unavailable"}${String(thread.workingDirectory ?? ".") === "." ? "" : ` / ${thread.workingDirectory}`}`;
  const summary: ThreadEnvironmentSummaryFacts = {
    identity: projection.identity,
    ...(project === undefined ? {} : { path: project.binding.canonicalRoot }),
    ...(workingFolder === undefined ? {} : { workingLocation: workingFolder }),
  };
  const onTurnIntoProject = props.onTurnIntoProject;
  const folderRows: ReadonlyArray<ReactNode> = [
    !scratchProject || project === undefined || onTurnIntoProject === undefined ? null : (
      <EnvironmentRow
        icon={FolderPlus}
        key="turn-into-project"
        label="Turn into Project…"
        onClick={() =>
          onTurnIntoProject({
            projectId: project.id,
            threadTitle: thread?.title ?? props.tab.title,
          })
        }
      />
    ),
    thread === undefined ? null : (
      <EnvironmentGroup
        headerRef={workingFolderRow}
        icon={FolderOpen}
        key="working-folder"
        summary={workingFolder}
        title="Working folder"
        {...(thread.workingFolderId === undefined
          ? {}
          : {
              hint: "This thread's provider, terminal, actions and new artifacts use its saved folder. Existing artifacts keep their own recorded destination.",
            })}
      >
        {thread.workingFolderId === undefined ? (
          <ChangeWorkingFolder
            row={workingFolderRow}
            value={thread.workingDirectory ?? "."}
            onApply={async (workingDirectory) => {
              const result = await props.threadClient.execute({
                kind: THREAD_COMMAND.folder.changeWorkingDirectory,
                threadId: thread.id,
                expectedVersion: thread.version,
                workingDirectory,
              });
              if ("kind" in result && result.kind === "thread-updated") {
                setThread(result.thread);
                return;
              }
              throw new Error("Working directory was not updated.");
            }}
          />
        ) : (
          <p>Fixed for this thread. Start a new thread to change it.</p>
        )}
      </EnvironmentGroup>
    ),
    (project?.extraFolders?.length ?? 0) === 0 ? null : (
      <EnvironmentExtraFolders folders={project?.extraFolders} key="extra-folders" />
    ),
  ].filter((row) => row !== null);

  return (
    <div className="checkout-environment">
      <ThreadEnvironmentPanel
        {...(props.active === undefined ? {} : { active: props.active })}
        add={add}
        contextSubjectKey={`thread.folder:${String(props.tab.threadId)}`}
        {...(folderRows.length === 0 ? {} : { folder: folderRows })}
        mode={THREAD_ROUTE.folder}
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
            {props.goalClient === undefined || !goalShown ? null : (
              <div ref={goalGroup}>
                <EnvironmentGroup defaultOpen icon={Target} title="Goal">
                  <ThreadGoalPanel
                    client={props.goalClient}
                    {...(props.goalLoopClient === undefined
                      ? {}
                      : { loopClient: props.goalLoopClient })}
                    threadId={String(props.tab.threadId)}
                  />
                </EnvironmentGroup>
              </div>
            )}
            {props.automationClient === undefined || project === undefined ? null : (
              <EnvironmentRoutines
                client={props.automationClient}
                mode={THREAD_ROUTE.folder}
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
        summary={server === undefined ? summary : onServer(server, summary)}
        threadId={String(props.tab.threadId)}
        threadMove={props.threadMove}
        threadTitle={props.tab.title}
        usage={{
          subjectType: "thread.folder",
          subjectId: String(props.tab.threadId),
          projectId: project === undefined ? undefined : String(project.id),
          // Another computer's account is not in this window's plan reading.
          providerInstanceId:
            props.threadMove?.isThisComputer === false ? undefined : thread?.providerInstanceId,
          usageDashboardClient: props.usageDashboardClient,
          spendCeilingClient: props.spendCeilingClient,
          spendCeilingShown: props.spendCeilingShown,
          onOpenUsageDashboard: props.onOpenUsageDashboard,
        }}
      />
      <div className="checkout-environment__content">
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

import type { PairedProjectRequest } from "../projects/addRepositoryToComputerContext";
import { takenBranchNames } from "@octant/client-runtime/taken-branch-names";
import type { CodeClient } from "@octant/client-runtime/code-client";
import type { FolderBrowseClient } from "@octant/client-runtime/folder-browse-client";
import type { GithubClient } from "@octant/client-runtime/github-client";
import type { GithubCloneClient } from "@octant/client-runtime/github-clone-client";
import type { ProjectClient } from "@octant/client-runtime/project-client";
import type { TerminalSessionClient } from "@octant/client-runtime/terminal-session-client";
import type { WorkThreadClient } from "@octant/client-runtime/work-thread-client";
import type { CodeThread } from "@octant/contracts/code";
import { DEFAULT_CODE_NEW_THREAD_WORKSPACE } from "@octant/contracts/projects";
import { LOCAL_HOST_ID } from "@octant/contracts/host";
import type { ProjectId, ProjectSummary } from "@octant/contracts/projects";
import {
  decodeThreadWorkingDirectory,
  type TerminalSessionImportRequest,
  type TerminalSessionSummary,
} from "@octant/contracts";
import { decodeWorkThreadId, type WorkThread } from "@octant/contracts/work-threads";
import { resolveWorktreeSettingsForProject } from "@octant/domain/code-worktree-cleanup-policy";
import { promptForNameSuggestion } from "@octant/domain/code-worktree-naming";
import {
  deriveDeliveryBranch,
  defaultPermissionModeFor,
  resolveDraftProviderSelection,
  selectWorktreeRemote,
  suggestCodeDeliveryOutcome,
  threadAccessOf,
  type PickerGroup,
} from "@octant/domain";
import { Fragment, lazy, Suspense, useContext, useEffect, useRef, useState } from "react";
import { planCodeThreadCreate } from "../code/codeThreadCreate";
import type { useCodeController } from "../code/useCodeController";
import { ComposerStashControls } from "../composer/ComposerStashControls";
import type { ComposerStashSubmission } from "../composer/useComposerStash";
import { useNewTaskComposerStash } from "../composer/useNewTaskComposerStash";
import {
  NewTaskDraftsContext,
  discardNewThreadDraft,
  newThreadDraftScope,
  useNewTaskPrompt,
} from "../composer/useNewTaskPrompt";
import { OctantTextarea } from "../ui/base/OctantTextarea";
import { FolderPicker } from "../projects/FolderPicker";
import { ProjectCreateDialog } from "../shell/deferredSurfaces";
import { providerGroupsForProject } from "../projects/providerGroupsForProject";
import { useProjectController } from "../projects/useProjectController";
import { firstSelectableProviderSelection } from "../providers/firstSelectableProviderSelection";
import { TERMINAL_SESSION_TOOL_NAMES } from "../terminalSessions/terminalSessionsReadAhead";
import { OctantAlert } from "../ui/base/OctantAlert";
import { OctantButton } from "../ui/base/OctantButton";
import { OctantInput } from "../ui/base/OctantInput";
import { OctantPopover } from "../ui/base/OctantPopover";
import { OctantSelectField } from "../ui/base/OctantSelect";
import { PopupSkeletonRows } from "../ui/base/PopupSkeletonRows";
import { useWorkSettings } from "../work/useWorkSettings";

const LazyCreateFromTerminalSessionPicker = lazy(() =>
  import("../terminalSessions/CreateFromTerminalSessionPicker").then((module) => ({
    default: module.CreateFromTerminalSessionPicker,
  })),
);

interface SelectedTerminalSession {
  readonly request: TerminalSessionImportRequest;
  readonly title: string;
  readonly label: string;
}

function selectedTerminalSessionFrom(session: TerminalSessionSummary): SelectedTerminalSession {
  return {
    request: {
      provider: session.provider,
      sessionId: session.sessionId,
      continuation: "text-handoff",
    },
    title: session.title,
    label: `${TERMINAL_SESSION_TOOL_NAMES[session.provider]}: ${session.title}`,
  };
}

/**
 * Picks a Claude Code or Codex session in the Project's folder on the host to
 * start a new Work or Code thread with a labeled text handoff. Rendered only
 * when the host admits this paired session as its own person.
 */
function RemoteSessionHandoffPicker(props: {
  readonly client: TerminalSessionClient;
  readonly projectId: ProjectId;
  readonly disabled: boolean;
  readonly open: boolean;
  readonly onOpenChange: (open: boolean) => void;
  readonly selected: SelectedTerminalSession | undefined;
  readonly onSelect: (session: TerminalSessionSummary) => void;
  readonly onClear: () => void;
}) {
  return (
    <div className="flex flex-col gap-1">
      <div>
        <OctantPopover
          align="start"
          className="create-from-popup"
          onOpenChange={props.onOpenChange}
          open={props.open}
          side="bottom"
          title="Create from a session"
          trigger={<>From session…</>}
          triggerDisabled={props.disabled}
          triggerLabel="Start from a terminal session"
          triggerVariant="ghost"
        >
          {props.open ? (
            <Suspense fallback={<PopupSkeletonRows label="Loading sessions…" />}>
              <LazyCreateFromTerminalSessionPicker
                client={props.client}
                disabled={props.disabled}
                onSelect={props.onSelect}
                projectId={props.projectId}
                {...(props.selected === undefined ? {} : { selected: props.selected.request })}
              />
            </Suspense>
          ) : null}
        </OctantPopover>
      </div>
      {props.selected === undefined ? null : (
        <span className="create-from-issue-control__selection">
          <span>{props.selected.label}</span>
          <OctantButton
            aria-label="Remove selected terminal session"
            disabled={props.disabled}
            onClick={props.onClear}
            size="sm"
            type="button"
            variant="ghost"
          >
            Remove
          </OctantButton>
        </span>
      )}
    </div>
  );
}

/**
 * The base branch a plain folder's delivery target records. The folder has no
 * Git, so nothing reads it; the local composer records the same name.
 */
const PLAIN_FOLDER_BASE_BRANCH = "development";

/** The mode's Projects a thread can start in now: active, and their folder reachable. */
function useStartableProjects(
  client: ProjectClient,
  mode: "work" | "code",
  requested?: RemoteCodeThreadStartProps["selectProjectRequest"],
) {
  const controller = useProjectController({ activeMode: mode, client });
  const projects = controller.projects.filter(
    (project) =>
      project.type === mode &&
      project.lifecycle === "active" &&
      controller.availabilityByProject.get(project.id)?.status === "available",
  );
  const [selection, setSelection] = useState<{ projectId: string; sequence: number | undefined }>();
  // A draft already aimed at one Project must never land on another while
  // refreshing the list or when that Project stops being available.
  const chosenId =
    selection?.sequence === requested?.sequence ? selection?.projectId : requested?.projectId;
  const chosen =
    chosenId === undefined
      ? requested?.fromDraft
        ? undefined
        : projects[0]
      : projects.find((project) => String(project.id) === chosenId);
  const choose = (projectId: string) => setSelection({ projectId, sequence: requested?.sequence });
  return { projects, chosen, choose, controller };
}

function ProjectChoice(props: {
  readonly projects: ReadonlyArray<ProjectSummary>;
  readonly chosen: ProjectSummary | undefined;
  readonly disabled: boolean;
  readonly onChoose: (projectId: string) => void;
}) {
  // One Project needs no choosing; the thread says where it lives once open.
  if (props.projects.length < 2 && props.chosen !== undefined) return null;
  return (
    <OctantSelectField
      aria-label="Project for the new thread"
      placeholder="Choose a Project"
      disabled={props.disabled}
      onValueChange={props.onChoose}
      options={props.projects.map((project) => ({ id: String(project.id), label: project.name }))}
      value={props.chosen === undefined ? "" : String(props.chosen.id)}
    />
  );
}

export interface RemoteWorkThreadStartProps {
  readonly projectClient: ProjectClient;
  readonly workThreadClient: Pick<WorkThreadClient, "bootstrap" | "execute">;
  readonly providerGroups: ReadonlyArray<PickerGroup>;
  /** False while the session is stale: the host would not hear the command. */
  readonly connected: boolean;
  readonly onCreated: (thread: WorkThread) => void;
  /**
   * Claude Code and Codex sessions in the Project's folder on the host, for a
   * browser the host's own person paired. Absent, no session handoff is offered.
   */
  readonly terminalSessionClient?: TerminalSessionClient;
}

/**
 * Starts a Work thread from a browser the host's own person paired, with the
 * command a local window sends. The host gives the thread its Project's mode
 * or the default, Full access included (maintainer decision, 2026-11-12); the
 * first message is then sent from the open thread.
 */
export function RemoteWorkThreadStart(props: RemoteWorkThreadStartProps) {
  const { projects, chosen, choose } = useStartableProjects(props.projectClient, "work");
  const settings = useWorkSettings(props.workThreadClient).settings;
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<string>();
  const [sessionPickerOpen, setSessionPickerOpen] = useState(false);
  const [selectedSession, setSelectedSession] = useState<SelectedTerminalSession>();
  // Sessions are scoped to one Project's folder; changing the Project drops any pick.
  useEffect(() => {
    setSelectedSession(undefined);
    setSessionPickerOpen(false);
  }, [chosen?.id]);
  if (projects.length === 0) return null;

  const saved =
    settings?.defaultProviderInstanceId === undefined || settings.defaultModelId === undefined
      ? undefined
      : {
          providerInstanceId: settings.defaultProviderInstanceId,
          modelId: settings.defaultModelId,
        };
  const model =
    (saved === undefined
      ? undefined
      : resolveDraftProviderSelection(props.providerGroups, saved)) ??
    firstSelectableProviderSelection(props.providerGroups);

  const start = async () => {
    if (chosen?.type !== "work") return;
    if (model === undefined) {
      setMessage("No provider is available. Configure a provider before starting a Work thread.");
      return;
    }
    setBusy(true);
    setMessage(undefined);
    try {
      const handoffTitle = selectedSession?.title.trim();
      const created = await props.workThreadClient.execute({
        kind: "create-work-thread",
        threadId: decodeWorkThreadId(globalThis.crypto.randomUUID()),
        projectId: chosen.id,
        title:
          handoffTitle !== undefined && handoffTitle.length > 0
            ? handoffTitle.slice(0, 60)
            : "New thread",
        providerInstanceId: model.providerInstanceId,
        modelId: model.modelId,
        // The command runs on the host, whose own id is the local one.
        hostId: LOCAL_HOST_ID,
        bindingRevisionId: chosen.bindingRevisionId,
        workingDirectory: decodeThreadWorkingDirectory("."),
        ...(selectedSession === undefined ? {} : { terminalSession: selectedSession.request }),
      });
      if ("kind" in created && created.kind === "thread-created") {
        setSelectedSession(undefined);
        props.onCreated(created.thread);
      } else
        setMessage(
          "message" in created ? created.message : "That computer did not create a thread.",
        );
    } catch {
      setMessage("That computer did not create a thread.");
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="flex flex-col gap-1">
      <ProjectChoice chosen={chosen} disabled={busy} onChoose={choose} projects={projects} />
      {props.terminalSessionClient === undefined || chosen === undefined ? null : (
        <RemoteSessionHandoffPicker
          client={props.terminalSessionClient}
          disabled={!props.connected || busy}
          onClear={() => setSelectedSession(undefined)}
          onOpenChange={setSessionPickerOpen}
          onSelect={(session) => {
            setSelectedSession(selectedTerminalSessionFrom(session));
            setSessionPickerOpen(false);
          }}
          open={sessionPickerOpen}
          projectId={chosen.id}
          selected={selectedSession}
        />
      )}
      <OctantButton
        disabled={!props.connected || busy}
        onClick={() => void start()}
        size="sm"
        type="button"
        variant="secondary"
      >
        New thread
      </OctantButton>
      {message === undefined ? null : <OctantAlert tone="warning">{message}</OctantAlert>}
    </div>
  );
}

export interface RemoteCodeThreadStartProps {
  readonly projectClient: ProjectClient;
  readonly controller: Pick<
    ReturnType<typeof useCodeController>,
    "bootstrap" | "execute" | "lastExecuteError" | "startThreadTurn"
  >;
  /** Reread at start: the default may have changed since this view loaded. */
  readonly codeClient: Pick<CodeClient, "bootstrap">;
  readonly providerGroups: ReadonlyArray<PickerGroup>;
  /** False while the session is stale: the host would not hear the command. */
  readonly connected: boolean;
  readonly onCreated: (thread: CodeThread) => void;
  /**
   * That computer's folders, for a new Code Project there. Present only where
   * the host takes it, from a device its own person paired.
   */
  readonly folderBrowse?: Pick<FolderBrowseClient, "browse" | "select">;
  /**
   * That computer's GitHub accounts and clone queue, for cloning repositories
   * there as Code Projects. Present only where its own person paired.
   */
  readonly github?: {
    readonly client: GithubClient;
    readonly cloneClient: GithubCloneClient;
  };
  /** Names that computer in what the clone flow asks the person to confirm. */
  readonly hostName?: string;
  /**
   * False for a device that does not act as the host's person, such as one
   * only the hub introduced: the host lists it only the Projects it may start
   * in, and refuses it a thread raised to Full access, so a Full access
   * default starts at Ask first instead.
   */
  readonly actsAsHostPerson?: boolean;
  /** Opens the modal to clone a local Code Project onto this paired computer. */
  readonly onCloneFromThisComputer?: () => void;
  /** A desktop choice refreshes Projects and selects the requested Project on this computer. */
  readonly selectProjectRequest?: PairedProjectRequest;
  /**
   * Claude Code and Codex sessions in the Project's folder on the host, for a
   * browser the host's own person paired. Absent, no session handoff is offered.
   */
  readonly terminalSessionClient?: TerminalSessionClient;
}

/**
 * Starts a Code thread from a browser the host's own person paired, or from a
 * device only the hub introduced within the member's Act item, by the
 * steps a local window's start screen takes: prepare the Project's checkout,
 * create the thread on it at the Project's mode or the default (Full access
 * included; maintainer decision, 2026-11-12), then send the first message.
 * The delivery outcome is read from that message, as the composer reads it;
 * the repository, remote and base branch are the host's own reading.
 */
export function RemoteCodeThreadStart(props: RemoteCodeThreadStartProps) {
  const { controller } = props;
  const {
    projects,
    chosen,
    choose,
    controller: projectActions,
  } = useStartableProjects(props.projectClient, "code", props.selectProjectRequest);
  // The paired start has its own stash and checkout. Share only the words
  // when the person explicitly moved this window's unsent Code draft.
  const drafts = useContext(NewTaskDraftsContext);
  const draftScope = props.selectProjectRequest?.fromDraft
    ? newThreadDraftScope("code")
    : undefined;
  const [prompt, setPrompt] = useNewTaskPrompt(draftScope);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<string>();
  const [pickingFolder, setPickingFolder] = useState(false);
  // Several folders or a GitHub clone, both made into Projects by that computer.
  const [adding, setAdding] = useState<"folders" | "github">();
  const [sessionPickerOpen, setSessionPickerOpen] = useState(false);
  const [selectedSession, setSelectedSession] = useState<SelectedTerminalSession>();
  const form = useRef<HTMLFormElement>(null);
  const MessageField = draftScope === undefined ? OctantInput : OctantTextarea;
  const firstMessage = useRef<HTMLInputElement | HTMLTextAreaElement>(null);
  const submission = useRef<ComposerStashSubmission>(undefined);
  // Sessions are scoped to one Project's folder; changing the Project drops any pick.
  useEffect(() => {
    setSelectedSession(undefined);
    setSessionPickerOpen(false);
  }, [chosen?.id]);
  const stash = useNewTaskComposerStash({
    mode: "code",
    host: undefined,
    projectId: chosen?.id,
    prompt,
    setPrompt,
    textarea: firstMessage,
    busy,
  });
  const { folderBrowse, github, onCloneFromThisComputer, selectProjectRequest } = props;
  useEffect(() => {
    if (selectProjectRequest === undefined) return;
    void projectActions.refreshAvailability();
  }, [selectProjectRequest?.sequence]);
  const canCloneHere = props.actsAsHostPerson !== false && onCloneFromThisComputer !== undefined;
  if (
    projects.length === 0 &&
    folderBrowse === undefined &&
    github === undefined &&
    !canCloneHere &&
    !draftScope
  )
    return null;

  // A folder on that computer becomes a Code Project there: the receipt is
  // that host's own, so the Project is its local one.
  const newProject =
    folderBrowse === undefined && github === undefined && !canCloneHere ? null : (
      <div className="flex flex-wrap items-center gap-1">
        {folderBrowse === undefined ? null : (
          <OctantButton
            aria-label="New Project from a folder on this computer"
            disabled={!props.connected || busy}
            onClick={() => setPickingFolder(true)}
            size="sm"
            type="button"
            variant="ghost"
          >
            New Project from a folder…
          </OctantButton>
        )}
        {folderBrowse === undefined ? null : (
          <OctantButton
            aria-label="Add several folders on this computer as Projects"
            disabled={!props.connected || busy}
            onClick={() => setAdding("folders")}
            size="sm"
            type="button"
            variant="ghost"
          >
            Add several folders…
          </OctantButton>
        )}
        {github === undefined || folderBrowse === undefined ? null : (
          <OctantButton
            aria-label="Clone GitHub repositories onto this computer"
            disabled={!props.connected || busy}
            onClick={() => setAdding("github")}
            size="sm"
            type="button"
            variant="ghost"
          >
            Clone from GitHub…
          </OctantButton>
        )}
        {canCloneHere ? (
          <OctantButton
            aria-label="Clone a repository from this computer"
            disabled={!props.connected || busy}
            onClick={onCloneFromThisComputer}
            size="sm"
            type="button"
            variant="ghost"
          >
            Clone from this computer…
          </OctantButton>
        ) : null}
      </div>
    );
  // The pickers sit beside the screen, not inside it. The screen's root changes
  // from the empty state to the start form when the first Project appears, and
  // a dialog inside it would be remounted then, losing the outcome of the batch
  // that made that Project.
  const pickers = (
    <Fragment key="pickers">
      {pickingFolder && folderBrowse !== undefined ? (
        <FolderPicker
          client={folderBrowse}
          hostId={LOCAL_HOST_ID}
          mode="code"
          onCancel={() => setPickingFolder(false)}
          onSelect={(receiptId, displayName, selection) => {
            setPickingFolder(false);
            void projectActions
              .create("code", displayName, receiptId, LOCAL_HOST_ID, selection?.initializeGit)
              .then((projectId) => {
                if (projectId === undefined) {
                  setMessage(`The computer could not make ${displayName} a Code Project.`);
                  return;
                }
                choose(String(projectId));
              });
          }}
          showGitInit
          title="Choose a folder on this computer"
        />
      ) : null}
      {adding !== undefined && folderBrowse !== undefined ? (
        <Suspense fallback={null}>
          <ProjectCreateDialog
            folderBrowseClient={folderBrowse}
            {...(github === undefined
              ? {}
              : {
                  github: {
                    client: github.client,
                    cloneClient: github.cloneClient,
                    hostName: props.hostName ?? "That computer",
                  },
                })}
            hostId={LOCAL_HOST_ID}
            {...(adding === "github"
              ? { initialSource: "github" as const, initialGithubMode: "bulk" as const }
              : { initialSeveralFolders: true })}
            mode="code"
            onAddCodeFolders={(folders, initializeGit) =>
              projectActions.addCodeFolders(folders, LOCAL_HOST_ID, initializeGit)
            }
            onClose={() => {
              setAdding(undefined);
              void projectActions.refreshAvailability();
            }}
            onCreate={(_mode, name, receiptId, initializeGit) =>
              projectActions.create("code", name, receiptId, LOCAL_HOST_ID, initializeGit)
            }
            onCreated={(projectId, _mode, _name, options) => {
              void projectActions.refreshAvailability();
              if (options?.bulk !== true) choose(String(projectId));
            }}
          />
        </Suspense>
      ) : null}
    </Fragment>
  );
  if (projects.length === 0 && !draftScope) {
    return (
      <>
        <div className="flex flex-col gap-1" key="start">
          {newProject}
          {message === undefined ? null : <OctantAlert tone="warning">{message}</OctantAlert>}
        </div>
        {pickers}
      </>
    );
  }

  const start = async (): Promise<string | undefined> => {
    const text = prompt.trim();
    const settings = controller.bootstrap?.settings;
    if (chosen?.type !== "code" || text.length === 0) return undefined;
    const generation = draftScope === undefined ? undefined : drafts?.generation(draftScope);
    const retireStashRecovery = submission.current?.();
    if (settings === undefined) return "Code is still loading on this computer.";
    const prepared = await controller.execute({
      kind: "prepare-code-project-checkout",
      projectId: chosen.id,
    });
    if (prepared?.kind !== "checkout-prepared") {
      return (
        controller.lastExecuteError.current?.message ??
        `That computer could not prepare a checkout for ${chosen.name}.`
      );
    }
    // A host that does not require Git admits a plain folder: it has no branch
    // and no remotes, so it starts in that folder itself, as a local start does.
    const plainFolder = prepared.checkout.kind === "plain-folder";
    if (!plainFolder && prepared.checkout.head.kind !== "branch") {
      return "Create or select a branch before starting a Code thread.";
    }
    // The delivery target is read by the host afterwards: the base branch for
    // a pull-request draft's diff, the repository for GitHub reads. So each
    // part is what the host says of this repository, and where the host
    // cannot say, the thread is not started on an assumption.
    const remote = plainFolder
      ? ({ status: "unavailable", reason: "no-remote" } as const)
      : await (async () => {
          const facts = await controller.execute({
            kind: "get-worktree-remote-facts",
            projectId: chosen.id,
          });
          if (facts?.kind !== "worktree-remote-facts-retrieved") return undefined;
          const { remotes, upstreamRemote, defaultRemote } = facts.facts;
          return selectWorktreeRemote({
            remotes,
            ...(upstreamRemote === undefined ? {} : { upstreamRemote }),
            ...(defaultRemote === undefined ? {} : { defaultRemote }),
          });
        })();
    if (remote === undefined) {
      return (
        controller.lastExecuteError.current?.message ??
        `That computer could not read the remotes of ${chosen.name}.`
      );
    }
    if (remote.status === "unavailable" && remote.reason === "ambiguous") {
      return `${chosen.name} has more than one remote and none is its default. Start this thread on that computer, where the remote can be chosen.`;
    }
    // The Default modes panel changes the host's default and each Project's
    // mode through its own reads, and this view's snapshots are not refreshed
    // by it; starting from them could open a thread at Full access the person
    // just lowered, with its first turn sent at once. So both are reread here.
    const [current, currentProjects] = await Promise.all([
      props.codeClient.bootstrap(),
      props.projectClient.bootstrap(),
    ]);
    const currentProject = currentProjects.active.find(
      (project) => String(project.id) === String(chosen.id),
    );
    if (currentProject?.type !== "code" || currentProject.lifecycle !== "active") {
      return `${chosen.name} is no longer an active Code Project on this computer.`;
    }
    if (
      draftScope &&
      (currentProject.bindingRevisionId !== chosen.bindingRevisionId ||
        !currentProjects.availability.some(
          (item) => item.projectId === chosen.id && item.status === "available",
        ))
    ) {
      return "The selected Project changed or became unavailable. Choose it again before starting.";
    }
    const currentSettings = current.settings;
    const defaultMode = defaultPermissionModeFor({
      project: currentProject,
      settings: currentSettings,
    });
    const access = threadAccessOf(
      defaultMode === "full-access" && props.actsAsHostPerson === false ? "ask-first" : defaultMode,
    );
    // The host refuses a model its Project's provider policy does not allow,
    // so the start picks the first model the policy admits; an EU or ZDR tag
    // may sit on the model alone, so the models are filtered, not just providers.
    const model = firstSelectableProviderSelection(
      providerGroupsForProject(currentProject, props.providerGroups),
    );
    if (model === undefined) {
      return `No provider allowed by ${chosen.name}'s provider policy is available on this computer.`;
    }
    const timestamp = new Date().toISOString();
    const threadId = globalThis.crypto.randomUUID();
    const baseBranch =
      prepared.checkout.head.kind === "branch"
        ? String(prepared.checkout.head.name)
        : PLAIN_FOLDER_BASE_BRANCH;
    const projectWorktrees = resolveWorktreeSettingsForProject(
      currentSettings.worktrees,
      currentProject.id,
    );
    const branchPrefix = projectWorktrees.branchPrefix;
    // A worktree needs a repository, so a plain folder is worked in place.
    const workspace = plainFolder
      ? "current-checkout"
      : (currentProject.newThreadWorkspace ?? DEFAULT_CODE_NEW_THREAD_WORKSPACE);
    const existingBranches =
      workspace === "managed-worktree"
        ? await takenBranchNames(
            controller.execute,
            currentProject.id,
            branchPrefix ??
              (projectWorktrees.branchNaming === "prompt" ||
              projectWorktrees.branchNaming === "semantic-model"
                ? "octant/"
                : undefined),
          )
        : [];
    let branchIntent = deriveDeliveryBranch({
      baseBranch,
      shortId: threadId.slice(0, 8),
      prefix: branchPrefix,
      naming:
        workspace === "managed-worktree" && projectWorktrees.branchNaming === "prompt"
          ? "prompt"
          : "short-id",
      prompt: text,
      existingBranches,
    });
    if (workspace === "managed-worktree" && projectWorktrees.branchNaming === "semantic-model") {
      const draft = promptForNameSuggestion(text);
      let suggestedSemantic = false;
      if (draft !== "") {
        try {
          const suggested = await controller.execute(
            {
              kind: "suggest-code-worktree-branch",
              projectId: currentProject.id,
              providerInstanceId: model.providerInstanceId,
              modelId: model.modelId,
              draft,
              semantic: true,
            },
            AbortSignal.timeout(5_000),
          );
          if (suggested?.kind === "worktree-branch-suggested") {
            branchIntent = deriveDeliveryBranch({
              baseBranch,
              shortId: threadId.slice(0, 8),
              prefix: branchPrefix,
              naming: suggested.semanticPrefix !== undefined ? "semantic-model" : "prompt",
              ...(suggested.semanticPrefix === undefined
                ? {}
                : { semanticPrefix: suggested.semanticPrefix }),
              prompt: suggested.words,
              existingBranches,
            });
            suggestedSemantic = true;
          }
        } catch {
          // Fall back to prompt-based naming when the model is unavailable or times out.
        }
      }
      if (!suggestedSemantic) {
        branchIntent = deriveDeliveryBranch({
          baseBranch,
          shortId: threadId.slice(0, 8),
          prefix: branchPrefix,
          naming: "prompt",
          prompt: text,
          existingBranches,
        });
      }
    }
    // The same planner a local start screen uses, so a Project whose default is
    // a dedicated worktree gets one here too instead of the current checkout.
    const plan = planCodeThreadCreate({
      composer: {
        prompt: text,
        executionPolicy: access.executionPolicy,
        permissionPersistence: currentSettings.defaultPermissionPersistence,
        ...(access.autoApprove ? { autoApprove: true } : {}),
        workspace,
        worktreeSource: {
          startFromOrigin:
            projectWorktrees.startFromOrigin !== false && remote.status === "selected",
          remoteName: remote.status === "selected" ? remote.remoteName : "",
        },
        deliveryTarget: {
          branchIntent,
          // A repository with no remote still needs a name here; Git's own
          // default is the one the host's own thread starts use, and a draft
          // diff falls back to the local base branch when no such remote exists.
          remoteName: remote.status === "selected" ? remote.remoteName : "origin",
          // The connected GitHub repository, or the host's own id for a
          // repository connected to none, which no GitHub read mistakes for
          // an owner and a name.
          proposedBaseRepository:
            chosen.connectedRepository === undefined
              ? String(prepared.checkout.repositoryId)
              : `${chosen.connectedRepository.owner}/${chosen.connectedRepository.repository}`,
          // The thread is based on the branch the prepared checkout is on.
          proposedBaseBranch: baseBranch,
          outcomeKind: suggestCodeDeliveryOutcome(text),
        },
        ...(selectedSession === undefined ? {} : { terminalSession: selectedSession.request }),
      },
      modelId: model.modelId,
      prepared,
      projectId: chosen.id,
      providerInstanceId: model.providerInstanceId,
      threadId,
      timestamp,
      title: text.length > 60 ? `${text.slice(0, 57)}…` : text,
    });
    if (plan.kind === "rejected") return plan.message;
    const created = await controller.execute(plan.command);
    if (created?.kind !== "thread-created" && created?.kind !== "managed-thread-created") {
      // The host's own reason, such as a worktree source branch that was never
      // published, tells the person what to change; the message stays typed.
      return (
        controller.lastExecuteError.current?.message ?? "The Code thread could not be created."
      );
    }
    // The thread is durable whether or not its first turn starts, so it is
    // opened first and a failed send is retried from there.
    retireStashRecovery?.();
    setSelectedSession(undefined);
    props.onCreated(created.thread);
    if (draftScope === undefined) setPrompt("");
    const started = await controller.startThreadTurn({
      threadId: created.thread.id,
      checkoutId: created.thread.checkoutId,
      prompt: text,
    });
    if (started && draftScope && drafts && drafts.generation(draftScope) === generation) {
      discardNewThreadDraft(drafts, "code");
    }
    return started ? undefined : "The first message could not be sent. Retry from the open thread.";
  };

  const submit = async () => {
    setBusy(true);
    setMessage(undefined);
    try {
      setMessage(await start());
    } catch {
      setMessage("The Code thread could not be created.");
    } finally {
      setBusy(false);
    }
  };

  return (
    <>
      <form
        className="flex flex-col gap-1"
        key="start"
        noValidate
        ref={form}
        onSubmit={(event) => {
          event.preventDefault();
          void submit();
        }}
      >
        {projects.length === 0 ? null : draftScope && chosen && projects.length === 1 ? (
          <strong>{chosen.name}</strong>
        ) : (
          <ProjectChoice chosen={chosen} disabled={busy} onChoose={choose} projects={projects} />
        )}
        {chosen === undefined &&
        props.selectProjectRequest?.projectId !== undefined &&
        projectActions.status !== "loading" ? (
          <OctantAlert tone="warning">
            The selected Project is unavailable. Choose another to start this thread.
          </OctantAlert>
        ) : null}
        {newProject}
        {props.terminalSessionClient === undefined || chosen === undefined ? null : (
          <RemoteSessionHandoffPicker
            client={props.terminalSessionClient}
            disabled={!props.connected || busy}
            onClear={() => setSelectedSession(undefined)}
            onOpenChange={setSessionPickerOpen}
            onSelect={(session) => {
              setSelectedSession(selectedTerminalSessionFrom(session));
              setPrompt((current) =>
                current.trim() === "" ? "Continue where this session left off." : current,
              );
              setSessionPickerOpen(false);
            }}
            open={sessionPickerOpen}
            projectId={chosen.id}
            selected={selectedSession}
          />
        )}
        <ComposerStashControls binding={{ ...stash, submission }} surface={form} />
        <MessageField
          aria-label="First message"
          data-composer-draft-input=""
          disabled={busy}
          onChange={(event) => {
            const text = event.target.value;
            if (draftScope && text === "") drafts?.discardRecovery(draftScope);
            setPrompt(text);
          }}
          placeholder="Describe the task"
          ref={(node: HTMLInputElement | HTMLTextAreaElement | null) => {
            firstMessage.current = node;
          }}
          value={prompt}
        />
        <OctantButton
          disabled={!props.connected || busy || chosen === undefined || prompt.trim().length === 0}
          size="sm"
          type="submit"
          variant="secondary"
        >
          Start thread
        </OctantButton>
        {message === undefined ? null : <OctantAlert tone="warning">{message}</OctantAlert>}
      </form>
      {pickers}
    </>
  );
}

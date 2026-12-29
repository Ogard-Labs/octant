import type { FolderBoundRoute } from "@octant/contracts/thread-route";
import { THREAD_ROUTE, THREAD_COMMAND } from "@octant/contracts/thread-protocol";
import type { PairedProjectRequest } from "../projects/addRepositoryToComputerContext";
import { takenBranchNames } from "@octant/client-runtime/taken-branch-names";
import type { CheckoutThreadClient } from "@octant/client-runtime/checkout-thread-client";
import type { FolderBrowseClient } from "@octant/client-runtime/folder-browse-client";
import type { GithubClient } from "@octant/client-runtime/github-client";
import type { GithubCloneClient } from "@octant/client-runtime/github-clone-client";
import type { ProjectClient } from "@octant/client-runtime/project-client";
import type { TerminalSessionClient } from "@octant/client-runtime/terminal-session-client";
import type { FolderThreadClient } from "@octant/client-runtime/folder-thread-client";
import type { FolderTurnClient } from "@octant/client-runtime/folder-turn-client";
import type { PermissionMode } from "@octant/contracts/providers";
import {
  clampToProjectLimit,
  levelWithinProjectLimit,
  folderThreadAccessOfPermissionMode,
} from "@octant/domain/guardrail-policy";
import { useFullAccessWarning } from "../checkout/FullAccessWarning";
import { PERMISSION_MODE_OPTIONS } from "../checkout/PermissionModePicker";
import type { ThreadWithCheckout } from "@octant/contracts/checkout-threads";
import { DEFAULT_NEW_THREAD_WORKSPACE } from "@octant/contracts/projects";
import { LOCAL_HOST_ID } from "@octant/contracts/host";
import type { ProjectId, ProjectSummary } from "@octant/contracts/projects";
import {
  decodeThreadWorkingDirectory,
  decodeFolderTurnId,
  decodeFolderTurnRequestId,
  type TerminalSessionImportRequest,
  type TerminalSessionSummary,
} from "@octant/contracts";
import { decodeThreadId } from "@octant/contracts/thread-id";
import { type ThreadWithFolderGrant } from "@octant/contracts/folder-threads";
import { resolveWorktreeSettingsForProject } from "@octant/domain/code-worktree-cleanup-policy";
import { promptTitle } from "@octant/domain/thread-title-policy";
import { promptForNameSuggestion } from "@octant/domain/code-worktree-naming";
import {
  deriveDeliveryBranch,
  defaultPermissionModeFor,
  resolveDraftProviderSelection,
  selectWorktreeRemote,
  threadAccessOf,
  type PickerGroup,
  type ModelPickerSelection,
} from "@octant/domain";
import {
  Fragment,
  lazy,
  Suspense,
  useContext,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
} from "react";
import { planCheckoutThreadCreate } from "../checkout/checkoutThreadCreate";
import type { useCheckoutThreadController } from "../checkout/useCheckoutThreadController";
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
import { useSessionLabel } from "../terminalSessions/useSessionLabel";
import { OctantAlert } from "../ui/base/OctantAlert";
import { OctantButton } from "../ui/base/OctantButton";
import { OctantInput } from "../ui/base/OctantInput";
import { OctantPopover } from "../ui/base/OctantPopover";
import { OctantSelectField } from "../ui/base/OctantSelect";
import { PopupSkeletonRows } from "../ui/base/PopupSkeletonRows";

const LazyPromoteScratchProject = lazy(async () => ({
  default: (await import("../projects/PromoteScratchProjectDialog")).PromoteScratchProjectDialog,
}));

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
 * start a new folder or checkout thread with a labeled text handoff. Rendered only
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
  const label = useSessionLabel();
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
          <span>{label(props.selected.label)}</span>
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
 * The base branch recorded for a plain folder. The folder has no
 * Git, so nothing reads it; the local composer records the same name.
 */
const PLAIN_FOLDER_BASE_BRANCH = "development";

const NO_PROJECT = "no-project";
type BoundProject = Extract<ProjectSummary, { readonly type: FolderBoundRoute }>;

interface PairedDraft {
  readonly expanded: boolean;
  readonly projectId: string | undefined;
  readonly prompt: string;
  readonly model: ModelPickerSelection | undefined;
  readonly access: PermissionMode | undefined;
}

/** Keep an unsent draft in this page across reconnects. Never keep a terminal
 * session selection, a folder receipt or a prepared checkout. */
export function createPairedThreadDraft(owner: string) {
  let snapshot: PairedDraft | undefined;
  return {
    owner,
    read: () => snapshot,
    write: (next: PairedDraft | undefined) => {
      snapshot = next;
    },
  };
}

interface PairedWorkspaceStart {
  readonly draft?: ReturnType<typeof createPairedThreadDraft> | undefined;
  readonly onDraftDestination?: (type: FolderBoundRoute | null | undefined) => void;
  readonly currentProjectId?: string;
  readonly projectRevision?: number;
  readonly currentTitle?: string;
  /** Only a writable session the host says acts as its person receives this. */
  readonly folder?: {
    readonly threadClient: Pick<FolderThreadClient, "bootstrap" | "execute">;
    readonly turnClient: Pick<FolderTurnClient, "startFirstTurn">;
    readonly providerGroups: ReadonlyArray<PickerGroup>;
    readonly onCreated: (thread: ThreadWithFolderGrant) => void;
  };
}

/** A private folder belongs to its existing thread, never to a new draft. */
function useStartableProjects(props: RemoteCheckoutThreadStartProps, restoredId?: string) {
  const controller = useProjectController({
    activeMode: THREAD_ROUTE.checkout,
    client: props.projectClient,
    ...(props.workspace?.projectRevision === undefined
      ? {}
      : { changeRevision: props.workspace.projectRevision }),
  });
  const requested = props.selectProjectRequest;
  const projects = controller.allProjects.filter(
    (project): project is BoundProject =>
      (project.type === THREAD_ROUTE.checkout ||
        (project.type === THREAD_ROUTE.folder &&
          props.actsAsHostPerson === true &&
          props.workspace?.folder !== undefined)) &&
      project.origin !== "scratch" &&
      project.lifecycle === "active" &&
      controller.availabilityByProject.get(project.id)?.status === "available",
  );
  const canStartPrivate =
    props.workspace !== undefined &&
    props.actsAsHostPerson === true &&
    props.controller.bootstrap?.settings?.requireGitRepository === false;
  const [selection, setSelection] = useState<
    { projectId: string; sequence: number | undefined } | undefined
  >(() => (restoredId === undefined ? undefined : { projectId: restoredId, sequence: undefined }));
  const chosenId =
    selection?.sequence === requested?.sequence ? selection?.projectId : requested?.projectId;
  const currentScratch =
    props.actsAsHostPerson !== true
      ? undefined
      : controller.allProjects.find(
          (item): item is BoundProject =>
            item.id === props.workspace?.currentProjectId &&
            item.type !== THREAD_ROUTE.text &&
            item.origin === "scratch" &&
            item.lifecycle === "active",
        );
  const suggested =
    currentScratch && canStartPrivate
      ? undefined
      : (projects.find((project) => project.id === props.workspace?.currentProjectId) ??
        projects.find((project) => project.type === THREAD_ROUTE.checkout) ??
        projects[0]);
  const chosen =
    chosenId === undefined && !requested?.fromDraft
      ? suggested
      : projects.find((project) => project.id === chosenId);
  const privateFolder =
    canStartPrivate &&
    (chosenId === NO_PROJECT ||
      (chosenId === undefined && chosen === undefined && !requested?.fromDraft));
  const choose = (projectId: string) => setSelection({ projectId, sequence: requested?.sequence });
  return {
    projects,
    chosen,
    chosenId,
    choose,
    canStartPrivate,
    privateFolder,
    currentScratch,
    clearChoice: () => setSelection(undefined),
    controller,
  };
}

function modelForStart(
  groups: ReadonlyArray<PickerGroup>,
  selection: ModelPickerSelection | undefined,
  saved: ModelPickerSelection | undefined,
) {
  return selection === undefined
    ? (resolveDraftProviderSelection(groups, saved) ?? firstSelectableProviderSelection(groups))
    : resolveDraftProviderSelection(groups, selection);
}

/** An existing folder Project keeps its own binding, authority and first-turn protocol. */
async function startInWorkProject(
  folder: NonNullable<PairedWorkspaceStart["folder"]>,
  project: Extract<ProjectSummary, { readonly type: typeof THREAD_ROUTE.folder }>,
  prompt: string,
  selectedSession: SelectedTerminalSession | undefined,
  selectedModel: ModelPickerSelection | undefined,
  access: PermissionMode | undefined,
  onDurable: () => void,
): Promise<string | undefined> {
  const { settings } = await folder.threadClient.bootstrap();
  const saved =
    settings?.defaultProviderInstanceId === undefined || settings.defaultModelId === undefined
      ? undefined
      : {
          providerInstanceId: settings.defaultProviderInstanceId,
          modelId: settings.defaultModelId,
        };
  const model = modelForStart(
    providerGroupsForProject(project, folder.providerGroups),
    selectedModel,
    saved,
  );
  if (model === undefined) return "Choose a model available to this Project.";
  const title = selectedSession?.title.trim() || prompt;
  const created = await folder.threadClient.execute({
    kind: THREAD_COMMAND.folder.create,
    threadId: decodeThreadId(globalThis.crypto.randomUUID()),
    projectId: project.id,
    title: promptTitle(title),
    providerInstanceId: model.providerInstanceId,
    modelId: model.modelId,
    hostId: LOCAL_HOST_ID,
    bindingRevisionId: project.bindingRevisionId,
    workingDirectory: decodeThreadWorkingDirectory("."),
    ...(access === undefined
      ? {}
      : {
          access: folderThreadAccessOfPermissionMode(
            clampToProjectLimit(access, project.accessLimit),
          ),
        }),
    ...(selectedSession === undefined ? {} : { terminalSession: selectedSession.request }),
  });
  if (!("kind" in created) || created.kind !== "thread-created")
    return "message" in created ? created.message : "That computer did not create a thread.";
  onDurable();
  folder.onCreated(created.thread);
  const started = await folder.turnClient
    .startFirstTurn({
      kind: THREAD_COMMAND.folder.startTurn,
      requestId: decodeFolderTurnRequestId(crypto.randomUUID()),
      turnId: decodeFolderTurnId(crypto.randomUUID()),
      threadId: created.thread.id,
      prompt,
      authority: {
        hostId: LOCAL_HOST_ID,
        projectId: project.id,
        bindingRevisionId: project.bindingRevisionId,
        ...(created.thread.workingFolderId === undefined
          ? {}
          : { workingFolderId: created.thread.workingFolderId }),
        workingDirectory: created.thread.workingDirectory ?? decodeThreadWorkingDirectory("."),
        confinementPosture: "project-root-confined",
        providerInstanceId: model.providerInstanceId,
        modelId: model.modelId,
      },
    })
    .catch(() => undefined);
  return started?.kind === "accepted" ? undefined : FIRST_SEND_FAILED;
}

const FIRST_SEND_FAILED = "The first message could not be sent. Retry from the open thread.";

export interface RemoteCheckoutThreadStartProps {
  /** The browser has one draft for all allowed destinations. A desktop Code embed keeps its own draft. */
  readonly workspace?: PairedWorkspaceStart;
  readonly projectClient: ProjectClient;
  readonly controller: Pick<
    ReturnType<typeof useCheckoutThreadController>,
    "bootstrap" | "execute" | "lastExecuteError" | "startThreadTurn"
  >;
  /** Reread at start: the default may have changed since this view loaded. */
  readonly checkoutThreadClient: Pick<CheckoutThreadClient, "bootstrap">;
  readonly providerGroups: ReadonlyArray<PickerGroup>;
  /** False while the session is stale: the host would not hear the command. */
  readonly connected: boolean;
  readonly onCreated: (thread: ThreadWithCheckout) => void;
  /**
   * That computer's folders, for a new checkout Project there. Present only where
   * the host takes it, from a device its own person paired.
   */
  readonly folderBrowse?: Pick<FolderBrowseClient, "browse" | "select">;
  /**
   * That computer's GitHub accounts and clone queue, for cloning repositories
   * there as checkout Projects. Present only where its own person paired.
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
  /** Opens the modal to clone a local checkout Project onto this paired computer. */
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
 * Starts a checkout thread from a browser the host's own person paired, or from a
 * device only the hub introduced within the member's Act item, by the
 * steps a local window's start screen takes: prepare the Project's checkout,
 * create the thread on it at the Project's mode or the default (Full access
 * included; maintainer decision, 2026-11-12), then send the first message.
 * The repository, remote and base branch are the host's own reading.
 */
export function RemoteCheckoutThreadStart(props: RemoteCheckoutThreadStartProps) {
  const { controller } = props;
  const draft = props.workspace?.draft;
  const [restored] = useState(() => draft?.read());
  const {
    projects,
    chosen: destination,
    chosenId,
    choose,
    canStartPrivate,
    privateFolder,
    currentScratch,
    clearChoice,
    controller: projectActions,
  } = useStartableProjects(props, restored?.projectId);
  const [promoting, setPromoting] = useState<ProjectId>();
  const [promotionWarning, setPromotionWarning] = useState<string>();
  const [expanded, setExpanded] = useState(restored?.expanded ?? false);
  const [selectedModel, setSelectedModel] = useState(restored?.model);
  const [selectedAccess, setSelectedAccess] = useState(restored?.access);
  const warning = useFullAccessWarning(
    destination === undefined ? "machine" : { projectId: destination.id },
  );
  const groups =
    destination === undefined
      ? props.providerGroups
      : providerGroupsForProject(
          destination,
          destination.type === THREAD_ROUTE.folder
            ? (props.workspace?.folder?.providerGroups ?? [])
            : props.providerGroups,
        );
  const models = groups.flatMap((group) =>
    group.sections.flatMap((section) =>
      section.models
        .filter((item) => item.unavailableReason === undefined)
        .map(({ model }) => ({
          id: `${group.instance.id}:${model.id}`,
          label: `${group.instance.displayName} · ${model.displayName}`,
          selection: { providerInstanceId: group.instance.id, modelId: model.id },
        })),
    ),
  );
  const modelMissing =
    selectedModel !== undefined &&
    resolveDraftProviderSelection(groups, selectedModel) === undefined;
  const accessOptions = PERMISSION_MODE_OPTIONS.filter(
    (option) =>
      (option.id !== "full-access" || props.actsAsHostPerson === true) &&
      levelWithinProjectLimit(option.id, destination?.accessLimit),
  );
  // The paired start has its own stash and checkout. Share only the words
  // when the person explicitly moved this window's unsent checkout draft.
  const drafts = useContext(NewTaskDraftsContext);
  const draftScope = props.selectProjectRequest?.fromDraft
    ? newThreadDraftScope(THREAD_ROUTE.checkout)
    : undefined;
  const desktopPrompt = useNewTaskPrompt(draftScope);
  const pairedPrompt = useState(restored?.prompt ?? "");
  const [prompt, setPrompt] = props.workspace === undefined ? desktopPrompt : pairedPrompt;
  useLayoutEffect(() => {
    draft?.write({
      expanded,
      projectId: chosenId,
      prompt,
      model: selectedModel,
      access: selectedAccess,
    });
  }, [draft, expanded, chosenId, prompt, selectedModel, selectedAccess]);
  // A draft can target a different folder from the open conversation. While
  // the requested destination is unavailable, don't offer unrelated defaults.
  const onDraftDestination = props.workspace?.onDraftDestination;
  const draftDestination = expanded
    ? (destination?.type ?? (privateFolder ? THREAD_ROUTE.checkout : null))
    : undefined;
  useLayoutEffect(() => {
    onDraftDestination?.(draftDestination);
    return () => onDraftDestination?.(undefined);
  }, [draftDestination, onDraftDestination]);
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
  }, [destination?.id]);
  const stash = useNewTaskComposerStash({
    mode: destination?.type ?? THREAD_ROUTE.checkout,
    host: undefined,
    projectId: destination?.id,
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
    !canStartPrivate &&
    !draftScope &&
    currentScratch === undefined &&
    !expanded
  )
    return null;

  const opener =
    props.workspace === undefined ? null : (
      <>
        <OctantButton
          aria-expanded={expanded}
          disabled={!props.connected || busy || projectActions.status === "loading"}
          onClick={() => {
            if (!expanded && (destination || privateFolder)) choose(destination?.id ?? NO_PROJECT);
            setExpanded(!expanded);
          }}
          size="sm"
          type="button"
          variant="secondary"
        >
          New thread
        </OctantButton>
        {currentScratch === undefined ? null : (
          <OctantButton
            disabled={!props.connected || busy}
            onClick={() => setPromoting(currentScratch.id)}
            type="button"
            variant="ghost"
          >
            Turn into Project…
          </OctantButton>
        )}
        {promotionWarning === undefined ? null : (
          <OctantAlert tone="warning">{promotionWarning}</OctantAlert>
        )}
        {currentScratch && promoting === currentScratch.id && props.connected ? (
          <Suspense fallback={null}>
            <LazyPromoteScratchProject
              folderPath={currentScratch.binding.canonicalRoot}
              initialName={props.workspace.currentTitle?.trim() || currentScratch.name}
              onClose={() => setPromoting(undefined)}
              onPromote={async (name, initializeGit) => {
                const result = await projectActions.promoteScratch(
                  currentScratch.id,
                  name,
                  initializeGit,
                );
                if (result.status === "promoted") {
                  setPromoting(undefined);
                  setPromotionWarning(result.developerToolsWarning);
                }
                return result;
              }}
              projectType={currentScratch.type}
            />
          </Suspense>
        ) : null}
      </>
    );
  if (props.workspace !== undefined && !expanded) return opener;

  // A folder on that computer becomes a checkout Project there: the receipt is
  // that host's own, so the Project is its local one.
  const newProject =
    folderBrowse === undefined && github === undefined && !canCloneHere ? null : (
      <div className="flex flex-wrap items-center gap-1">
        {folderBrowse === undefined ? null : (
          <OctantButton
            aria-label="Add Project from a folder on this computer"
            disabled={!props.connected || busy}
            onClick={() => setPickingFolder(true)}
            size="sm"
            type="button"
            variant="ghost"
          >
            Add Project from a folder…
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
          mode={THREAD_ROUTE.checkout}
          onCancel={() => setPickingFolder(false)}
          onSelect={(receiptId, displayName, selection) => {
            setPickingFolder(false);
            void projectActions
              .create(
                THREAD_ROUTE.checkout,
                displayName,
                receiptId,
                LOCAL_HOST_ID,
                selection?.initializeGit,
              )
              .then((projectId) => {
                if (projectId === undefined) {
                  setMessage(`The computer could not make ${displayName} a Project.`);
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
            mode={THREAD_ROUTE.checkout}
            onAddCodeFolders={(folders, initializeGit) =>
              projectActions.addCodeFolders(folders, LOCAL_HOST_ID, initializeGit)
            }
            onClose={() => {
              setAdding(undefined);
              void projectActions.refreshAvailability();
            }}
            onCreate={(_mode, name, receiptId, initializeGit) =>
              projectActions.create(
                THREAD_ROUTE.checkout,
                name,
                receiptId,
                LOCAL_HOST_ID,
                initializeGit,
              )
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
  if (projects.length === 0 && !draftScope && !canStartPrivate && !expanded) {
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
    if (
      busy ||
      modelMissing ||
      !props.connected ||
      text.length === 0 ||
      (!privateFolder && !destination)
    )
      return "Choose where to start this thread.";
    const generation = draftScope === undefined ? undefined : drafts?.generation(draftScope);
    const retireStashRecovery = submission.current?.();
    const onDurable = () => {
      retireStashRecovery?.();
      setSelectedSession(undefined);
    };
    if (destination?.type === THREAD_ROUTE.folder) {
      if (!props.actsAsHostPerson || props.workspace?.folder === undefined)
        return "This Project is unavailable.";
      const current = await props.projectClient.bootstrap();
      const project = current.active.find((item) => item.id === destination.id);
      if (
        project?.type !== THREAD_ROUTE.folder ||
        project.lifecycle !== "active" ||
        project.origin === "scratch" ||
        project.bindingRevisionId !== destination.bindingRevisionId ||
        !current.availability.some(
          (item) => item.projectId === project.id && item.status === "available",
        )
      )
        return "The selected Project changed or became unavailable. Choose it again before starting.";
      return startInWorkProject(
        props.workspace.folder,
        project,
        text,
        selectedSession,
        selectedModel,
        selectedAccess,
        onDurable,
      );
    }
    if (settings === undefined) return "The computer is still loading your settings.";
    let selected = destination;
    if (privateFolder) {
      if (modelForStart(props.providerGroups, selectedModel, settings.defaultModel) === undefined)
        return "Choose an available model before starting a thread.";
      const created = await projectActions.createCodeScratch(text);
      if (created.status !== "created") return created.message;
      // The create receipt carries the full Project. Bootstrap and checkout
      // preparation identify its binding by the most recent journaled revision.
      const { bindingHistory, ...project } = created.project;
      const bindingRevisionId = bindingHistory.at(-1)?.revisionId;
      if (bindingRevisionId === undefined) return "The private folder is unavailable.";
      selected = { ...project, bindingRevisionId };
    }
    const chosen = selected;
    if (chosen === undefined) return "Choose where to start this thread.";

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
    if (privateFolder && !plainFolder) return "The private folder is unavailable.";
    if (!plainFolder && prepared.checkout.head.kind !== "branch") {
      return "Create or select a branch before starting a thread.";
    }
    // The host reads the base branch for a pull-request draft’s diff and
    // the repository for GitHub reads. So each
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
    // The Default access panel changes the host's default and each Project's
    // mode through its own reads, and this view's snapshots are not refreshed
    // by it; starting from them could open a thread at Full access the person
    // just lowered, with its first turn sent at once. So both are reread here.
    const [current, currentProjects] = await Promise.all([
      props.checkoutThreadClient.bootstrap(),
      props.projectClient.bootstrap(),
    ]);
    const currentProject = currentProjects.active.find(
      (project) => String(project.id) === String(chosen.id),
    );
    if (currentProject?.type !== THREAD_ROUTE.checkout || currentProject.lifecycle !== "active") {
      return `${chosen.name} is no longer an active Project on this computer.`;
    }
    if (
      (draftScope || props.workspace !== undefined) &&
      ((currentProject.origin === "scratch") !== privateFolder ||
        prepared.bindingRevisionId !== chosen.bindingRevisionId ||
        currentProject.bindingRevisionId !== chosen.bindingRevisionId ||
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
    const requestedAccess = clampToProjectLimit(
      selectedAccess ?? defaultMode,
      currentProject.accessLimit,
    );
    const access = threadAccessOf(
      requestedAccess === "full-access" && props.actsAsHostPerson === false
        ? "ask-first"
        : requestedAccess,
    );
    // The host refuses a model its Project's provider policy does not allow,
    // so the start picks the first model the policy admits; an EU or ZDR tag
    // may sit on the model alone, so the models are filtered, not just providers.
    const model = modelForStart(
      providerGroupsForProject(currentProject, props.providerGroups),
      selectedModel,
      currentSettings.defaultModel,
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
      : (currentProject.newThreadWorkspace ?? DEFAULT_NEW_THREAD_WORKSPACE);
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
    const plan = planCheckoutThreadCreate({
      composer: {
        prompt: text,
        executionPolicy: access.executionPolicy,
        permissionPersistence: privateFolder
          ? "current-session"
          : currentSettings.defaultPermissionPersistence,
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
          outcomeKind: "local-implementation",
        },
        ...(selectedSession === undefined ? {} : { terminalSession: selectedSession.request }),
      },
      modelId: model.modelId,
      prepared,
      projectId: chosen.id,
      providerInstanceId: model.providerInstanceId,
      threadId,
      timestamp,
      title: promptTitle(text),
    });
    if (plan.kind === "rejected") return plan.message;
    const created = await controller.execute(plan.command);
    if (created?.kind !== "thread-created" && created?.kind !== "managed-thread-created") {
      // The host's own reason, such as a worktree source branch that was never
      // published, tells the person what to change; the message stays typed.
      return controller.lastExecuteError.current?.message ?? "The thread could not be created.";
    }
    // The thread is durable whether or not its first turn starts, so it is
    // opened first and a failed send is retried from there.
    onDurable();
    props.onCreated(created.thread);
    const started = await controller
      .startThreadTurn({
        threadId: created.thread.id,
        checkoutId: created.thread.checkoutId,
        prompt: text,
      })
      .catch(() => false);
    if (started && draftScope && drafts && drafts.generation(draftScope) === generation) {
      discardNewThreadDraft(drafts, THREAD_ROUTE.checkout);
    }
    return started ? undefined : FIRST_SEND_FAILED;
  };

  const submit = async () => {
    const submitted = draft?.read();
    setBusy(true);
    setMessage(undefined);
    try {
      const failure = await start();
      if (failure === undefined) {
        if (draft && draft.read() === submitted) draft.write(undefined);
        if (props.workspace) {
          clearChoice();
          setSelectedAccess(undefined);
          setSelectedModel(undefined);
        }
        if (draftScope === undefined) setPrompt("");
        setExpanded(false);
      }
      setMessage(failure);
    } catch {
      setMessage("The thread could not be created.");
    } finally {
      setBusy(false);
    }
  };

  return (
    <>
      {opener}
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
        {draftScope && destination && projects.length === 1 ? (
          <strong>{destination.name}</strong>
        ) : props.workspace !== undefined || projects.length > 1 || destination === undefined ? (
          <OctantSelectField
            aria-label="Project for the new thread"
            placeholder="Choose a Project"
            disabled={busy}
            onValueChange={choose}
            options={[
              ...(canStartPrivate ? [{ id: NO_PROJECT, label: "No Project" }] : []),
              ...projects.map((project) => ({ id: String(project.id), label: project.name })),
            ]}
            value={privateFolder ? NO_PROJECT : (destination?.id ?? "")}
          />
        ) : null}
        {destination === undefined &&
        !privateFolder &&
        chosenId !== undefined &&
        projectActions.status !== "loading" ? (
          <OctantAlert tone="warning">
            The selected Project is unavailable. Choose another to start this thread.
          </OctantAlert>
        ) : null}
        {newProject}
        {props.terminalSessionClient === undefined || destination === undefined ? null : (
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
            projectId={destination.id}
            selected={selectedSession}
          />
        )}
        {props.workspace === undefined ? null : (
          <>
            <OctantSelectField
              aria-label="Model for the new thread"
              disabled={busy}
              options={[
                { id: "", label: "Default model" },
                ...(modelMissing
                  ? [{ id: "unavailable", label: "Unavailable model", disabled: true }]
                  : []),
                ...models,
              ]}
              value={
                selectedModel === undefined
                  ? ""
                  : modelMissing
                    ? "unavailable"
                    : `${selectedModel.providerInstanceId}:${selectedModel.modelId}`
              }
              onValueChange={(id) =>
                setSelectedModel(models.find((model) => model.id === id)?.selection)
              }
            />
            {modelMissing ? (
              <OctantAlert tone="warning">
                The selected model is unavailable here. Choose another model or Project.
              </OctantAlert>
            ) : null}
            <OctantSelectField
              aria-label="Access for the new thread"
              disabled={busy}
              options={[{ id: "", label: "Default access" }, ...accessOptions]}
              value={accessOptions.find(({ id }) => id === selectedAccess)?.id ?? ""}
              onValueChange={(id) => {
                const access = accessOptions.find((option) => option.id === id)?.id;
                warning.guard(access, () => setSelectedAccess(access));
              }}
            />
            {warning.dialog}
          </>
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
          disabled={
            !props.connected ||
            busy ||
            modelMissing ||
            (!privateFolder && destination === undefined) ||
            prompt.trim().length === 0
          }
          size="sm"
          type="submit"
          variant="secondary"
        >
          {props.workspace === undefined ? "Start thread" : "Send"}
        </OctantButton>
        {message === undefined ? null : <OctantAlert tone="warning">{message}</OctantAlert>}
      </form>
      {pickers}
    </>
  );
}

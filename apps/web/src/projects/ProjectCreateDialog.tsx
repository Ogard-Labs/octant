import { THREAD_ROUTE } from "@octant/contracts/thread-protocol";
import "../styles/project-folder-fields.css";
import type { FolderBrowseClient } from "@octant/client-runtime/folder-browse-client";
import type { GithubClient } from "@octant/client-runtime/github-client";
import type { GithubCloneClient } from "@octant/client-runtime/github-clone-client";
import type { GithubRepositoryRow } from "@octant/contracts";
import type { ThreadRoute } from "@octant/contracts/thread-route";
import { decodeProjectId, type ProjectId } from "@octant/contracts/projects";
import { Download, FolderOpen } from "../ui/icons";
import { lazy, Suspense, useEffect, useId, useRef, useState } from "react";
import type { GithubCloneDestinationChoice } from "../checkout/GitHubRepositoryOnboarding";
import type { OctantHostBridge } from "../shell/hostBridge";
import { OctantButton } from "../ui/base/OctantButton";
import { OctantCheckbox } from "../ui/base/OctantCheckbox";
import { OctantDialog } from "../ui/base/OctantDialog";
import { OctantDialogFooter, OctantDialogHeader } from "../ui/base/OctantDialogParts";
import { OctantDialogPresence } from "../ui/base/OctantDialogPresence";
import { OctantFieldError } from "../ui/base/OctantField";
import { OctantInput } from "../ui/base/OctantInput";
import { OctantToggleGroup, OctantToggleGroupItem } from "../ui/base/OctantToggleGroup";
import { AddFoldersDialog } from "./AddFoldersDialog";
import type { FolderAddOutcome, ReceiptedFolder } from "./addSeveralFolders";
import { FolderPicker } from "./FolderPicker";
import { OctantAlert } from "../ui/base/OctantAlert";

const GitHubRepositoryOnboardingFlow = lazy(() =>
  import("../checkout/GitHubRepositoryOnboarding").then((module) => ({
    default: module.GitHubRepositoryOnboardingFlow,
  })),
);

/**
 * What the Add Project dialog needs to offer a GitHub repository as the
 * Project's source. The parent-folder chooser is deliberately absent: the
 * dialog itself owns the native picker or host folder browser it already
 * uses for the Folder tab, so a clone destination is requested through the
 * same host-issued receipt path a bound Project uses.
 */
export interface ProjectCreateGithubSource {
  readonly client: GithubClient;
  readonly cloneClient: GithubCloneClient;
  readonly hostName: string;
}

export interface ProjectCreateDialogProps {
  readonly folderBrowseClient?: FolderBrowseClient;
  readonly github?: ProjectCreateGithubSource;
  readonly hostBridge?: OctantHostBridge;
  readonly hostId?: string;
  readonly initialSource?: "folder" | "github";
  readonly initialGithubMode?: "single" | "bulk";
  readonly initialGithubRepository?: GithubRepositoryRow;
  /** Open on adding several folders at once instead of the one-folder form. */
  readonly initialSeveralFolders?: boolean;
  readonly mode: ThreadRoute;
  readonly onClose: () => void;
  readonly onCreate: (
    mode: ThreadRoute,
    name: string,
    receiptId?: string,
    initializeGit?: boolean,
  ) => Promise<ProjectId | undefined>;
  readonly onCreated: (
    projectId: ProjectId,
    mode: ThreadRoute,
    name: string,
    options?: { readonly bulk?: boolean },
  ) => void;
  /**
   * Makes each folder its own checkout Project. Absent, the dialog offers one
   * folder at a time only.
   */
  readonly onAddCodeFolders?: (
    folders: ReadonlyArray<ReceiptedFolder>,
    initializeGit: boolean,
  ) => Promise<ReadonlyArray<FolderAddOutcome>>;
  /** Opens GitHub's Settings page; offered where GitHub is not connected. */
  readonly onOpenGithubSettings?: () => void;
}

/** The host's limit on a Project's name (`ServerProjectName`). */
const PROJECT_NAME_MAX = 120;

/** What is wrong with a Project's name, said under its field. */
function projectNameProblem(name: string): string | undefined {
  const trimmed = name.trim();
  if (trimmed === "") return "Give the Project a name.";
  if (trimmed.length > PROJECT_NAME_MAX) {
    return `A Project name is at most ${String(PROJECT_NAME_MAX)} characters.`;
  }
  return undefined;
}

/**
 * The name field with its label and its one red line. A name emptied again is
 * said once the person leaves the field; a name past the limit is said at
 * once, since typing more cannot mend it. A field never typed in says nothing
 * when left: the line it added moved the centred dialog under the pointer,
 * and a press on GitHub, which is what had left the field, missed.
 */
function ProjectNameField(props: {
  readonly name: string;
  readonly onChange: (name: string) => void;
  readonly inputRef: React.RefObject<HTMLInputElement | null>;
  readonly autoFocus?: boolean;
}) {
  const errorId = useId();
  const [left, setLeft] = useState(false);
  const [typed, setTyped] = useState(props.name !== "");
  const problem = projectNameProblem(props.name);
  const shown =
    problem !== undefined && ((left && typed) || props.name.trim() !== "") ? problem : undefined;
  return (
    <>
      <label className="project-dialog__field-label" htmlFor="project-name">
        Project name
      </label>
      <OctantInput
        aria-describedby={shown === undefined ? undefined : errorId}
        aria-invalid={shown === undefined ? undefined : true}
        autoFocus={props.autoFocus === true}
        id="project-name"
        onBlur={() => setLeft(true)}
        onChange={(event) => {
          setTyped(true);
          props.onChange(event.target.value);
        }}
        placeholder="Untitled Project"
        ref={props.inputRef}
        required
        value={props.name}
      />
      {shown === undefined ? null : <OctantFieldError id={errorId}>{shown}</OctantFieldError>}
    </>
  );
}

/** What a folder or checkout Project does with its folder, said once above the form. */
const FOLDER_SENTENCE = "Agents in this Project read and change files in this folder.";
/** Before a folder is picked there is no "this folder" to speak of. */
const CHOOSE_FOLDER_SENTENCE = "Agents read and change files in the folder.";

/** Why Add Project waits when a typed name is invalid, said at the footer's leading edge. */
function createHeldReason(name: string): string | undefined {
  const problem = projectNameProblem(name);
  if (problem === undefined || name.trim() === "") return undefined;
  return "Shorten the name first.";
}

export function ProjectCreateDialog(props: ProjectCreateDialogProps) {
  if (props.mode === THREAD_ROUTE.text) {
    return <MemoryProjectCreateDialog {...props} />;
  }
  return <BoundProjectAddFolderDialog {...props} />;
}

function MemoryProjectCreateDialog(props: ProjectCreateDialogProps) {
  const nameInputRef = useRef<HTMLInputElement>(null);
  const alive = useRef(true);
  const operationGeneration = useRef(0);
  const [name, setName] = useState("");
  const [failure, setFailure] = useState<string>();
  const [submitting, setSubmitting] = useState(false);

  useEffect(() => {
    alive.current = true;
    return () => {
      alive.current = false;
      operationGeneration.current += 1;
    };
  }, []);

  function requestClose() {
    if (submitting) return;
    operationGeneration.current += 1;
    props.onClose();
  }

  async function submit(event: React.FormEvent) {
    event.preventDefault();
    const normalized = name.trim();
    if (projectNameProblem(name) !== undefined || submitting) return;
    const operation = ++operationGeneration.current;
    setSubmitting(true);
    setFailure(undefined);
    try {
      const projectId = await props.onCreate(THREAD_ROUTE.text, normalized, undefined);
      if (!alive.current || operation !== operationGeneration.current) return;
      if (projectId !== undefined) {
        props.onCreated(projectId, THREAD_ROUTE.text, normalized);
        props.onClose();
      } else {
        setFailure(ADD_FAILED);
      }
    } catch {
      if (!alive.current || operation !== operationGeneration.current) return;
      setFailure(ADD_FAILED);
    } finally {
      if (alive.current && operation === operationGeneration.current) {
        setSubmitting(false);
      }
    }
  }

  const folderlessHeld = createHeldReason(name);
  return (
    <OctantDialog
      className="project-dialog"
      initialFocus={nameInputRef}
      label="Add Project"
      labelledBy="create-project-title"
      onClose={requestClose}
      open
      popupId="create-project-dialog"
    >
      <OctantDialogHeader title="Add Project" titleId="create-project-title" />
      <p>
        A place for text conversations and their shared memory. It cannot open files or run
        commands.
      </p>
      <form noValidate onSubmit={submit}>
        <ProjectNameField autoFocus inputRef={nameInputRef} name={name} onChange={setName} />
        <AddProjectFailure>{failure}</AddProjectFailure>
        <OctantDialogFooter reason={folderlessHeld} reasonId="create-project-reason">
          <OctantButton
            disabled={submitting}
            onClick={requestClose}
            type="button"
            variant="secondary"
          >
            Cancel
          </OctantButton>
          <OctantButton
            {...(folderlessHeld === undefined
              ? {}
              : { "aria-describedby": "create-project-reason" })}
            disabled={submitting || projectNameProblem(name) !== undefined}
            type="submit"
          >
            Add Project
          </OctantButton>
        </OctantDialogFooter>
      </form>
    </OctantDialog>
  );
}

/**
 * Naming and binding a folder or checkout Project in one dialog.
 *
 * The native picker used to open the moment this dialog mounted, and what sat
 * behind it was a single sentence and a Retry button: a person who had not
 * decided anything yet was already standing in a file chooser, and the Project
 * took the folder's name with no say in it. The dialog now states both facts it
 * is about — the name and the folder — and opens the picker only when asked.
 *
 * One folder, not a list: a bound Project has exactly one canonical root, so a
 * second folder is a second Project rather than another row here.
 *
 * A checkout Project can also start from a GitHub repository. When the host offers
 * the managed-clone clients, the dialog grows a Folder | GitHub source switch;
 * the GitHub side requests a parent folder through the same receipt path the
 * Folder side uses, so a headless host where no native sheet can open is
 * served by the same host folder browser that serves a paired browser.
 */
function BoundProjectAddFolderDialog(props: ProjectCreateDialogProps) {
  const mode = props.mode === THREAD_ROUTE.checkout ? THREAD_ROUTE.checkout : THREAD_ROUTE.folder;
  const alive = useRef(true);
  const operationGeneration = useRef(0);
  const nameInputRef = useRef<HTMLInputElement>(null);
  const [failure, setFailure] = useState<string>();
  const [submitting, setSubmitting] = useState(false);
  const [choosing, setChoosing] = useState(false);
  const [name, setName] = useState("");
  const [source, setSource] = useState<"folder" | "github">(
    props.initialSource === "github" && mode === THREAD_ROUTE.checkout && props.github !== undefined
      ? "github"
      : "folder",
  );
  const [bulkActive, setBulkActive] = useState(
    props.initialSource === "github" &&
      props.initialGithubMode === "bulk" &&
      props.initialGithubRepository === undefined &&
      mode === THREAD_ROUTE.checkout &&
      props.github !== undefined,
  );
  /**
   * The host folder browser doubles as the clone's parent-folder chooser: a
   * pending resolver marks that the next selection answers the GitHub flow's
   * destination request instead of binding a Project root.
   */
  const pendingDestination = useRef<
    ((choice: GithubCloneDestinationChoice | undefined) => void) | undefined
  >(undefined);
  const [browsing, setBrowsing] = useState<undefined | "create" | "destination">(undefined);
  /**
   * The chosen folder as the receipt the host minted for it, plus the label to
   * show. The renderer never learns the path: the receipt is the authority the
   * server binds against, and a path echoed here would be a second answer to
   * where this Project lives.
   */
  const [folder, setFolder] = useState<{
    readonly receiptId: string;
    readonly displayName: string;
  }>();
  /** Code-only: initialize the chosen folder as a Git repository on create. */
  const [initializeGit, setInitializeGit] = useState(true);
  const addCodeFolders = mode === THREAD_ROUTE.checkout ? props.onAddCodeFolders : undefined;
  const [addingSeveral, setAddingSeveral] = useState(
    props.initialSeveralFolders === true && addCodeFolders !== undefined,
  );

  const github = mode === THREAD_ROUTE.checkout ? props.github : undefined;
  // The GitHub picker has its footer and Cancel; its later steps draw their
  // own answers, so there the dialog keeps its close mark.
  const [githubPicking, setGithubPicking] = useState(true);
  // The repository search takes the first focus on the GitHub side; the
  // first tabbable control was the close mark.
  const githubSearchRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    alive.current = true;
    return () => {
      alive.current = false;
    };
  }, []);

  function requestClose() {
    operationGeneration.current += 1;
    props.onClose();
  }

  async function createProject(
    receiptId: string,
    projectName: string,
    initializeGitRepository = false,
  ) {
    const operation = ++operationGeneration.current;
    setSubmitting(true);
    setFailure(undefined);
    try {
      const projectId = await props.onCreate(
        mode,
        projectName,
        receiptId,
        ...(mode === THREAD_ROUTE.checkout ? [initializeGitRepository] : []),
      );
      if (!alive.current || operation !== operationGeneration.current) return;
      if (projectId !== undefined) {
        props.onCreated(projectId, mode, projectName);
        props.onClose();
      } else {
        setFailure(ADD_FAILED);
      }
    } catch {
      if (!alive.current || operation !== operationGeneration.current) return;
      setFailure(ADD_FAILED);
    } finally {
      if (alive.current && operation === operationGeneration.current) {
        setSubmitting(false);
      }
    }
  }

  async function chooseFolder() {
    const bridge = props.hostBridge;
    if (bridge === undefined || choosing || submitting) return;
    const operation = ++operationGeneration.current;
    setChoosing(true);
    setFailure(undefined);
    try {
      const selection = await bridge.selectProjectRoot(mode);
      // `alive` alone answers whether this dialog is still on screen. The
      // generation moves only when a newer operation starts or the dialog is
      // dismissed; bumping it on unmount too stranded the pick that a
      // development-mode remount interrupted, leaving a dialog that reported
      // nothing and offered only Retry.
      if (!alive.current || operation !== operationGeneration.current) return;
      setChoosing(false);
      if (selection.kind === "cancelled") return;
      const displayName =
        "displayName" in selection && typeof selection.displayName === "string"
          ? selection.displayName
          : "Folder";
      setFolder({ receiptId: selection.receiptId, displayName });
      // The folder names the Project until the user says otherwise. A name they
      // already typed is theirs, and a later pick does not overwrite it.
      setName((current) => (current.trim() === "" ? displayName : current));
    } catch (error) {
      if (!alive.current || operation !== operationGeneration.current) return;
      setChoosing(false);
      setFailure(chooserFailure(error));
    }
  }

  function submit(event: React.FormEvent) {
    event.preventDefault();
    const normalized = name.trim();
    const chosen = folder;
    // The footer's filled button is the next thing to do, and Return presses it.
    if (chosen === undefined) {
      void chooseFolder();
      return;
    }
    if (projectNameProblem(name) !== undefined || submitting) return;
    void createProject(
      chosen.receiptId,
      normalized,
      mode === THREAD_ROUTE.checkout && initializeGit,
    );
  }

  /**
   * The parent folder for a GitHub clone, through the same receipt path a
   * bound Project uses: the native picker where one exists, otherwise the
   * host folder browser, which keeps the flow available on a headless host
   * where nobody can click a native sheet.
   */
  async function chooseCloneDestination(): Promise<GithubCloneDestinationChoice | undefined> {
    const bridge = props.hostBridge;
    if (bridge !== undefined) {
      // A new pick starts clean, as the folder form's does, so a failure from
      // an earlier attempt is not still announced over a folder that worked.
      setFailure(undefined);
      let selection: Awaited<ReturnType<OctantHostBridge["selectProjectRoot"]>>;
      try {
        selection = await bridge.selectProjectRoot(THREAD_ROUTE.checkout);
      } catch (error) {
        // A failed native pick is host state the person can act on, not a
        // reason for the destination step to sit idle without a word.
        setFailure(chooserFailure(error));
        return undefined;
      }
      if (selection.kind === "cancelled") return undefined;
      const displayName =
        "displayName" in selection && typeof selection.displayName === "string"
          ? selection.displayName
          : "Folder";
      return { receiptId: selection.receiptId, displayName };
    }
    if (props.folderBrowseClient === undefined || props.hostId === undefined) return undefined;
    return new Promise((resolve) => {
      pendingDestination.current = resolve;
      setBrowsing("destination");
    });
  }

  function settleDestinationChoice(choice: GithubCloneDestinationChoice | undefined) {
    const pending = pendingDestination.current;
    pendingDestination.current = undefined;
    setBrowsing(undefined);
    pending?.(choice);
  }

  function onFolderBrowserSelection(
    receiptId: string,
    displayName: string,
    selection?: { readonly initializeGit?: boolean },
  ): Promise<void> | undefined {
    if (browsing === "destination") {
      settleDestinationChoice({ receiptId, displayName });
      return undefined;
    }
    setBrowsing(undefined);
    return createProject(
      receiptId,
      displayName,
      mode === THREAD_ROUTE.checkout && (selection?.initializeGit ?? true),
    );
  }

  if (addingSeveral && addCodeFolders !== undefined) {
    const selectProjectRoots = props.hostBridge?.selectProjectRoots;
    return (
      <AddFoldersDialog
        addFolders={addCodeFolders}
        {...(selectProjectRoots === undefined
          ? {}
          : { chooseNative: () => selectProjectRoots(THREAD_ROUTE.checkout) })}
        {...(props.folderBrowseClient === undefined || props.hostId === undefined
          ? {}
          : { folderBrowse: { client: props.folderBrowseClient, hostId: props.hostId } })}
        onClose={requestClose}
      />
    );
  }

  // A second way in, at the end of the Folder label's line, or of the
  // sentence's where no folder has a line yet: in the answers' row it took the
  // leading edge, where the footer says why Add Project waits.
  const addSeveral =
    addCodeFolders === undefined ? null : (
      <OctantButton
        className="project-dialog__add-several"
        disabled={choosing || submitting}
        onClick={() => setAddingSeveral(true)}
        type="button"
        size="sm"
        variant="secondary"
      >
        Add several folders…
      </OctantButton>
    );
  const createHeld = folder === undefined ? undefined : createHeldReason(name);

  const folderBody =
    props.hostBridge !== undefined ? (
      <form noValidate onSubmit={submit}>
        <p className="project-dialog__about">
          {folder === undefined ? CHOOSE_FOLDER_SENTENCE : FOLDER_SENTENCE}
        </p>
        <ProjectNameField inputRef={nameInputRef} name={name} onChange={setName} />
        <div className="project-dialog__folder-head">
          <p className="project-dialog__field-label" id="project-folder-label">
            Folder
          </p>
          {addSeveral}
        </div>
        <OctantButton
          aria-describedby="project-folder-label"
          className="project-dialog__folder oct-field rounded-lg"
          data-chosen={folder === undefined ? "false" : "true"}
          disabled={choosing || submitting}
          onClick={() => void chooseFolder()}
          type="button"
          // Drawn as the shared field, not a button: it holds a value.
          variant="bare"
        >
          <FolderOpen aria-hidden="true" size={16} />
          <span className="project-dialog__folder-name">
            {folder?.displayName ??
              (choosing ? "Waiting for the folder chooser…" : "Choose a folder")}
          </span>
          {folder === undefined ? null : (
            <span className="project-dialog__folder-change">Change</span>
          )}
        </OctantButton>
        {mode === THREAD_ROUTE.checkout ? (
          <label className="project-dialog__git-init" htmlFor="project-initialize-git">
            <OctantCheckbox
              checked={initializeGit}
              disabled={submitting || choosing}
              id="project-initialize-git"
              onChange={(event) => setInitializeGit(event.target.checked)}
            />
            <span>Initialize as a Git repository</span>
          </label>
        ) : null}
        <AddProjectFailure>{failure}</AddProjectFailure>
        <OctantDialogFooter
          reason={submitting || choosing ? undefined : createHeld}
          reasonId="create-project-reason"
        >
          <OctantButton onClick={requestClose} type="button" variant="secondary">
            Cancel
          </OctantButton>
          {/* One filled button, the next thing to do: a folder first, then the
              Project in it. */}
          <OctantButton
            // Only while the reason is drawn: it is not while a folder is chosen.
            {...(createHeld === undefined || submitting || choosing
              ? {}
              : { "aria-describedby": "create-project-reason" })}
            disabled={
              submitting ||
              choosing ||
              (folder !== undefined && projectNameProblem(name) !== undefined)
            }
            type="submit"
          >
            {folder === undefined ? "Choose folder…" : "Add Project"}
          </OctantButton>
        </OctantDialogFooter>
      </form>
    ) : (
      <>
        <div className="project-dialog__folder-head">
          <p className="project-dialog__about">{CHOOSE_FOLDER_SENTENCE}</p>
          {addSeveral}
        </div>
        <AddProjectFailure>{failure}</AddProjectFailure>
        <OctantDialogFooter>
          <OctantButton onClick={requestClose} type="button" variant="secondary">
            Cancel
          </OctantButton>
          <OctantButton
            disabled={browsing === "create"}
            onClick={() => setBrowsing("create")}
            type="button"
          >
            Choose folder…
          </OctantButton>
        </OctantDialogFooter>
      </>
    );

  // Without the GitHub clients the dialog is exactly what it has always been:
  // the native picker form on desktop, the host folder browser for a paired
  // browser, and an honest closed state when neither is available.
  if (github === undefined) {
    if (props.hostBridge !== undefined) {
      return (
        <OctantDialog
          className="project-dialog project-dialog--create"
          initialFocus={nameInputRef}
          label="Add Project"
          labelledBy="create-project-title"
          onClose={requestClose}
          open
          popupId="create-project-dialog"
        >
          <OctantDialogHeader title="Add Project" titleId="create-project-title" />
          {folderBody}
        </OctantDialog>
      );
    }

    if (props.folderBrowseClient !== undefined && props.hostId !== undefined) {
      return (
        <FolderPicker
          client={props.folderBrowseClient}
          failure={failure}
          hostId={props.hostId}
          mode={mode}
          onCancel={props.onClose}
          onSelect={onFolderBrowserSelection}
          title="Add Project"
        />
      );
    }

    return (
      <OctantDialog
        className="project-dialog"
        label="Add Project"
        labelledBy="create-project-title"
        onClose={props.onClose}
        open
        popupId="create-project-dialog"
      >
        <OctantDialogHeader title="Add Project" titleId="create-project-title" />
        <OctantAlert tone="warning">
          You cannot pick a folder here. The signed-in web app needs this computer's folder browser;
          Electron needs the native picker bridge.
        </OctantAlert>
        <OctantDialogFooter>
          <OctantButton onClick={props.onClose} type="button" variant="secondary">
            Close
          </OctantButton>
        </OctantDialogFooter>
      </OctantDialog>
    );
  }

  const dialogTitle =
    source === "github" && props.initialGithubMode === "bulk"
      ? "Clone repositories"
      : "Add Project";

  return (
    <>
      <OctantDialog
        className={
          source === "github" && bulkActive
            ? "project-dialog project-dialog--wide"
            : "project-dialog project-dialog--create"
        }
        initialFocus={source === "folder" ? nameInputRef : githubSearchRef}
        label={dialogTitle}
        labelledBy="create-project-title"
        onClose={requestClose}
        open
        popupId="create-project-dialog"
      >
        <OctantDialogHeader
          {...(source === "github" && !githubPicking ? { onClose: requestClose } : {})}
          title={dialogTitle}
          titleId="create-project-title"
        />
        <div className="project-dialog__source">
          <OctantToggleGroup<"folder" | "github">
            aria-label="Project source"
            onValueChange={(value) => {
              const selected = value[0];
              if (selected !== undefined) {
                setSource(selected);
                if (selected !== "github") setBulkActive(props.initialGithubMode === "bulk");
              }
            }}
            value={[source]}
          >
            <OctantToggleGroupItem value="folder">
              <FolderOpen aria-hidden="true" size={16} />
              Folder
            </OctantToggleGroupItem>
            <OctantToggleGroupItem value="github">
              {/* Cloned from GitHub, so not the folder's glyph a second time. */}
              <Download aria-hidden="true" size={16} />
              GitHub
            </OctantToggleGroupItem>
          </OctantToggleGroup>
        </div>
        {source === "folder" ? (
          folderBody
        ) : (
          <Suspense
            fallback={
              <p className="project-dialog__status" role="status">
                Loading GitHub…
              </p>
            }
          >
            <AddProjectFailure>{failure}</AddProjectFailure>
            <GitHubRepositoryOnboardingFlow
              chooseDestination={chooseCloneDestination}
              cloneClient={github.cloneClient}
              client={github.client}
              createProject={(projectName, receiptId) =>
                props.onCreate(THREAD_ROUTE.checkout, projectName, receiptId)
              }
              hostName={github.hostName}
              {...(props.initialGithubMode === undefined
                ? {}
                : { initialMode: props.initialGithubMode })}
              {...(props.initialGithubRepository === undefined
                ? {}
                : { initialRepository: props.initialGithubRepository })}
              onBulkActiveChange={setBulkActive}
              onPickingChange={setGithubPicking}
              focusSearch
              searchRef={githubSearchRef}
              onDone={props.onClose}
              {...(props.onOpenGithubSettings === undefined
                ? {}
                : {
                    onOpenSettings: () => {
                      props.onClose();
                      props.onOpenGithubSettings?.();
                    },
                  })}
              onProjectCreated={(projectId, projectName, options) => {
                if (options === undefined) {
                  props.onCreated(decodeProjectId(projectId), THREAD_ROUTE.checkout, projectName);
                } else {
                  props.onCreated(
                    decodeProjectId(projectId),
                    THREAD_ROUTE.checkout,
                    projectName,
                    options,
                  );
                }
              }}
            />
          </Suspense>
        )}
      </OctantDialog>
      <OctantDialogPresence>
        {browsing !== undefined &&
        props.folderBrowseClient !== undefined &&
        props.hostId !== undefined ? (
          <FolderPicker
            client={props.folderBrowseClient}
            {...(browsing === "destination"
              ? {
                  hint: "Pick where to clone the repository. Octant makes a new folder there.",
                  title: "Choose clone destination",
                }
              : {})}
            hostId={props.hostId}
            mode={THREAD_ROUTE.checkout}
            onCancel={() => {
              if (browsing === "destination") settleDestinationChoice(undefined);
              else setBrowsing(undefined);
            }}
            onSelect={onFolderBrowserSelection}
            showGitInit={browsing === "create"}
          />
        ) : null}
      </OctantDialogPresence>
    </>
  );
}

/** Why the last try added nothing, above the buttons that try again. */
function AddProjectFailure(props: { readonly children: string | undefined }) {
  return props.children === undefined ? null : (
    <OctantAlert tone="danger">{props.children}</OctantAlert>
  );
}

const ADD_FAILED = "Couldn't add the Project. Try again.";

/** Only the host's own words for a folder it refused; any other error may hold a path. */
function chooserFailure(error: unknown): string {
  return error instanceof Error && error.message === "Choose an accessible directory."
    ? "Octant can't open that folder. Choose another one."
    : "Couldn't open the folder chooser. Try again.";
}

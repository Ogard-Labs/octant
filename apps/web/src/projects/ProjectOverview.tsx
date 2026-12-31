import { THREAD_ROUTE } from "@octant/contracts/thread-protocol";
import {
  AGENT_ISSUE_UPDATES_COPY,
  AGENT_MEMORY_WRITES_COPY,
  OWN_TOOLCHAIN_COPY,
  TEXT_AGENT_MEMORY_WRITES_COPY,
} from "./projectAuthorityCopy";
import "../styles/checkout-overview.css";
import "../styles/page-list.css";
import "../styles/project-overview.css";
import type { KeyProviderDriverKinds, PermissionMode } from "@octant/contracts/providers";
import type { DesignSystemChoice } from "@octant/contracts/design-systems";
import type { AutoReviewer } from "@octant/contracts/shield";
import { crossProjectThreadsOpen } from "@octant/domain";
import { createDesktopPaneClient } from "@octant/client-runtime/desktop-pane-client";
import { createProjectRepositoriesClient } from "@octant/client-runtime/project-repositories-client";
import { createProjectTerminalClient } from "@octant/client-runtime/project-terminal-client";
import type { FolderBrowseClient } from "@octant/client-runtime/folder-browse-client";
import type { ProjectClient } from "@octant/client-runtime/project-client";
import type { PullRequestReviewClient } from "@octant/client-runtime/pull-request-review-client";
import type { ProviderRegistrySnapshot } from "@octant/contracts/providers";
import type { OctantInstructionsClient } from "@octant/client-runtime/octant-instructions-client";
import type {
  ProjectAction,
  ProjectAvailability,
  ProjectId,
  ProjectSummary,
} from "@octant/contracts/projects";
import type { CanvasDesignBrand } from "@octant/contracts/canvas";
import type { DesktopRecipe, DesktopRecipeKeyChange } from "@octant/contracts/desktop-lease";
import type {
  ProjectAccessLimit,
  ProjectColor,
  ProjectProviderPolicy,
} from "@octant/contracts/projects";
import type { ProviderInstance } from "@octant/contracts/providers";
import { useMarkedPlace } from "../ui/holds";
import {
  Archive,
  ChevronDown,
  Devices,
  Ellipsis,
  FolderInput,
  Image,
  Pencil,
  RotateCcw,
  SquarePen,
} from "../ui/icons";
import {
  Children,
  lazy,
  Suspense,
  useContext,
  useEffect,
  useId,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
  type RefObject,
} from "react";
import { createPortal } from "react-dom";
import { AddRepositoryToComputerContext } from "./addRepositoryToComputerContext";
import type { OctantHostBridge } from "../shell/hostBridge";
import { OctantButton, octantButtonClassName } from "../ui/base/OctantButton";
import { OctantInput } from "../ui/base/OctantInput";
import { ProjectPageHeaderContext } from "../shell/draftHeaderTools";
import { PaneActionsPlaces } from "../shell/PaneActionsPlaces";
import { OctantMenu, type OctantMenuItem } from "../ui/base/OctantMenu";
import { OctantSwitch } from "../ui/base/OctantSwitch";
import { OctantTabs, OctantTabsList, OctantTabsPanel, OctantTabsTab } from "../ui/base/OctantTabs";
import { useProjectIconDetails, useProjectIconSource } from "./ProjectIcon";
import { ProjectMark } from "./ProjectMark";
import { FolderPicker } from "./FolderPicker";
import { ProjectMemorySection } from "./ProjectMemorySection";
import { ProjectThreadsSection } from "./ProjectThreadsSection";
import { ProjectBrandKitSection } from "./ProjectBrandKitSection";
import { ProjectDesignSystemSection } from "./ProjectDesignSystemSection";
import { ProjectHooksSection } from "./ProjectHooksSection";
import type { ProjectHooks } from "@octant/contracts";
import {
  setProjectDeveloperControls,
  useProjectDeveloperControls,
} from "./projectDeveloperControls";
import { ProjectActionsSection } from "./ProjectActionsSection";
import { ProjectFoldersSection } from "./ProjectFoldersSection";
import type { ExtraFolderChange, ProjectChange } from "./useProjectController";
import { ProjectDesktopRecipeSection } from "./ProjectDesktopRecipeSection";
import { ProjectAutoReviewerSection } from "./ProjectAutoReviewerSection";
import { KeptGenerationChoice } from "./KeptGenerationChoice";
import { ProjectPullRequestReviewerSection } from "../checkout/PullRequestReviewerSettings";
import {
  codeProjectReviewFlows,
  type CodeProjectReviewFlowsSettings,
} from "../checkout/codeProjectReviewFlows";

const LazyProjectGithubLogin = lazy(() =>
  import("./ProjectGithubLogin").then((module) => ({ default: module.ProjectGithubLogin })),
);
const LazyProjectLinearTargetSection = lazy(() =>
  import("./ProjectLinearTargetSection").then((module) => ({
    default: module.ProjectLinearTargetSection,
  })),
);
import {
  ProjectModelRolesSection,
  type ProjectModelRolesSectionProps,
} from "./ProjectModelRolesSection";
import { ProjectReviewFlowsChoice } from "./ProjectReviewFlowsChoice";
import { ProjectAccessLimitSection } from "./ProjectAccessLimitSection";
import { ProjectPermissionModeSection } from "./ProjectPermissionModeSection";
import { ProjectProviderPolicySection } from "./ProjectProviderPolicySection";
import { ProjectNativeProvidersSection } from "./ProjectNativeProvidersSection";
import {
  PROJECT_COLOR_MENU_ITEMS,
  projectColorFromMenuValue,
  projectColorMenuValue,
} from "./projectColorMenu";
import {
  ProjectSpendCeilingSection,
  useProjectSpendCeilingSet,
} from "../usage/ProjectSpendCeilingSection";
import { ProjectInstructionsSettings } from "../settings/OctantInstructionsSettings";
import { SettingsPageScope } from "../settings/primitives";
import { SurfaceHead } from "../surface/SurfaceHeader";
import { pageGround } from "../theme/pageGround";
import { OctantAlert } from "../ui/base/OctantAlert";
import { OctantDialogPresence } from "../ui/base/OctantDialogPresence";

import {
  ProjectDecisionsWaitingContext,
  ProjectOverviewInspector,
  ProjectSettingRowSlotContext,
} from "./ProjectOverviewInspector";

type ProjectPagePart = "threads" | "memory" | "settings";

export interface ProjectOverviewProps {
  readonly allowRootRelink?: boolean;
  readonly availability?: ProjectAvailability;
  readonly memoryProjectOverview?: ReactNode;
  readonly connectionStale?: boolean;
  readonly codeOverview?: ReactNode;
  readonly canvasInventory?: ReactNode;
  readonly workOverview?: ReactNode;
  readonly workPromotion?: ReactNode;
  readonly folderBrowseClient?: FolderBrowseClient;
  readonly hostBridge?: OctantHostBridge;
  readonly hostId?: string;
  readonly memoryProjects?: ReadonlyArray<ProjectSummary>;
  readonly onArchive: (projectId: ProjectId) => void;
  /** Opens the modal to clone this local checkout Project onto another paired computer. */
  readonly onAddToAnotherComputer?: (projectId: ProjectId) => void;
  readonly onMemoryChanged?: () => void;
  readonly onNewThread?: () => void;
  readonly onRelink: (projectId: ProjectId, receiptId: string) => Promise<boolean>;
  /** Absent when the host cannot accept the change; the Project's folders are then read-only. */
  readonly onAddExtraFolder?: (
    projectId: ProjectId,
    receiptId: string,
    confirmHomeFolder?: boolean,
  ) => Promise<ExtraFolderChange>;
  readonly onRemoveExtraFolder?: (
    projectId: ProjectId,
    canonicalRoot: string,
  ) => Promise<ProjectChange>;
  readonly onRename: (projectId: ProjectId, name: string) => Promise<boolean>;
  /** Absent when the host cannot accept a colour change; the tile is then only a mark. */
  /**
   * Whether this page is the active surface. The active Project page offers the
   * Project actions their place in its bar, as a thread's header does: the Run
   * in choice stays reachable outside a thread.
   */
  readonly offersPaneActions?: boolean;
  readonly onColorChange?: (projectId: ProjectId, color: ProjectColor | null) => Promise<boolean>;
  readonly onProviderPolicyChange?: (
    projectId: ProjectId,
    policy: ProjectProviderPolicy,
  ) => Promise<boolean>;
  readonly onCrossProjectThreadReadsChange?: (
    projectId: ProjectId,
    enabled: boolean,
  ) => Promise<boolean>;
  /** Sets which key providers run as themselves in this folder or checkout Project. */
  readonly onNativeProvidersChange?: (
    projectId: ProjectId,
    providers: KeyProviderDriverKinds,
  ) => Promise<boolean>;
  readonly onOpenSandboxRestrictions?: () => void;
  /** Sets the mode this checkout Project's new threads start in; absent follows Settings. */
  readonly onPermissionModeChange?: (
    projectId: ProjectId,
    permissionMode: PermissionMode | undefined,
    /** "keep" (the default) leaves the Project's sandbox choice as it is. */
    strict?: boolean | "inherit" | "keep",
  ) => Promise<boolean>;
  /** Sets the highest level this Project's threads may run at; undefined lifts it. */
  readonly onAccessLimitChange?: (
    projectId: ProjectId,
    accessLimit: ProjectAccessLimit | undefined,
  ) => Promise<boolean>;
  /** Sets who answers this checkout Project's prompts at Auto; absent follows Settings. */
  readonly onAutoReviewerChange?: (
    projectId: ProjectId,
    autoReviewer: AutoReviewer | undefined,
  ) => Promise<boolean>;
  /** Absent when the host cannot accept the change; the switch is then not shown. */
  readonly onAgentMemoryWritesChange?: (projectId: ProjectId, enabled: boolean) => Promise<boolean>;
  /** Drops the image model the Project's agents use without asking; absent hides the row. */
  readonly onGenerationAskAgain?: (
    projectId: ProjectId,
    media: "image" | "video",
  ) => Promise<boolean>;
  /** Absent when the host cannot accept the change; the brand kit is then not shown. */
  readonly onBrandKitChange?: (
    projectId: ProjectId,
    brandKit: CanvasDesignBrand,
  ) => Promise<boolean>;
  /** Absent when the host cannot accept the change; the panel then offers no choice. */
  readonly onDesignSystemChange?: (
    projectId: ProjectId,
    designSystem: DesignSystemChoice | null,
  ) => Promise<boolean>;
  /** Connected Linear client; when present, bound Projects show Linear team/project mapping. */
  readonly linearClient?: import("@octant/client-runtime/integration-client").IntegrationClient;
  /** Absent when the host cannot accept the change; the panel then stays read-only. */
  readonly onGithubProfileChange?: (
    id: ProjectId,
    profile: import("@octant/contracts").GithubProfileRef | null,
  ) => Promise<boolean>;
  readonly onLinearTargetChange?: (
    projectId: ProjectId,
    target: import("@octant/contracts").ProjectLinearTarget | null,
  ) => Promise<boolean>;
  /** Absent when the host cannot accept the change; a checkout Project's recipe is then not shown. */
  readonly onDesktopRecipeChange?: (
    projectId: ProjectId,
    recipe: DesktopRecipe | null,
    key?: DesktopRecipeKeyChange,
  ) => Promise<boolean>;
  /** Absent when the host cannot accept the change; a checkout Project's actions are then not shown. */
  readonly onHooksChange?: (projectId: ProjectId, hooks: ProjectHooks) => Promise<boolean>;
  readonly onActionsChange?: (
    projectId: ProjectId,
    actions: ReadonlyArray<ProjectAction>,
  ) => Promise<boolean>;
  /** The host this window reaches, so the recipe editor can ask which desktop providers it offers. */
  readonly serverUrl?: string;
  readonly windowCapability?: string;
  /** Absent when the host cannot accept the change; the setting is then not shown. */
  readonly onWorkStatusFileChange?: (projectId: ProjectId, enabled: boolean) => Promise<boolean>;
  /**
   * Runs this checkout Project's language services from its own toolchain. The
   * host accepts it only from a window on its own machine.
   */
  readonly onOwnToolchainChange?: (projectId: ProjectId, enabled: boolean) => Promise<boolean>;
  /**
   * A checkout Project's two issue switches. They are here as well as in
   * the Pull requests menu, which lists only Projects with a GitHub
   * repository, so a Project working on Linear issues alone reaches them.
   */
  readonly onCodeIssueUpdatesChange?: (
    projectId: ProjectId,
    change:
      | { readonly keepLinkedIssuesCurrent: boolean }
      | { readonly agentsMayUpdateIssues: boolean },
  ) => Promise<boolean>;
  /** Absent when the host cannot accept the change; the switch is then not shown. */
  readonly onWorkDeveloperToolsChange?: (
    projectId: ProjectId,
    enabled: boolean,
  ) => Promise<boolean>;
  readonly providerInstances?: ReadonlyArray<ProviderInstance>;
  readonly project: ProjectSummary;
  readonly projectClient?: ProjectClient;
  /** The person's instructions for this Project, beside its memory. */
  readonly octantInstructionsClient?: OctantInstructionsClient;
  readonly spendCeilingClient?: import("@octant/client-runtime").SpendCeilingClient;
  /** Off hides the Project's spend ceiling row, unless a ceiling is set. */
  readonly spendCeilingShown?: boolean;
  readonly pullRequestReviewClient?: PullRequestReviewClient;
  readonly providerSnapshot?: ProviderRegistrySnapshot;
  /** Absent when the window cannot reach the host's model roles; the Models section is then not shown. */
  readonly modelRoles?: Omit<ProjectModelRolesSectionProps, "projectId" | "disabled">;
  /**
   * The Code settings a checkout Project's own Review flows choice is read from
   * and saved through. The choice is shown under Models once the window has
   * read those settings. Absent where the page has none to read.
   */
  readonly reviewFlowsSettings?: CodeProjectReviewFlowsSettings;
}

const MAX_ICON_BYTES = 262_144;

/** Under this the page's tabs take a line of their own under the bar. */
const TABS_IN_BAR_WIDTH = 880;

/** Whether the page has the room to keep its tabs in the bar; it has until it is measured. */
function useTabsInBar(page: RefObject<HTMLElement | null>): boolean {
  const [room, setRoom] = useState(true);
  useLayoutEffect(() => {
    const element = page.current;
    if (element === null || typeof ResizeObserver === "undefined") return;
    const measure = () => {
      if (element.clientWidth > 0) setRoom(element.clientWidth >= TABS_IN_BAR_WIDTH);
    };
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(element);
    return () => observer.disconnect();
  }, [page]);
  return room;
}

export function ProjectOverview(props: ProjectOverviewProps) {
  const projectCeilingSet = useProjectSpendCeilingSet(
    props.spendCeilingClient,
    String(props.project.id),
    props.spendCeilingShown === true,
  );
  const alive = useRef(true);
  const nameInput = useRef<HTMLInputElement>(null);
  const page = useRef<HTMLElement>(null);
  const header = useContext(ProjectPageHeaderContext);
  const tabsInBar = useTabsInBar(page);
  const [renames, setRenames] = useState(0);
  const relinkGeneration = useRef(0);
  const [relinkStatus, setRelinkStatus] = useState("");
  const [relinkFailed, setRelinkFailed] = useState(false);
  const [picking, setPicking] = useState(false);
  const [modeRows, setModeRows] = useState<HTMLElement | null>(null);
  const modeRowsPlace = useMarkedPlace<HTMLElement>(setModeRows);
  const [part, setPart] = useState<ProjectPagePart>("threads");
  const [waiting, setWaiting] = useState(0);
  const holdsMemory =
    props.projectClient !== undefined || props.onAgentMemoryWritesChange !== undefined;
  const memoryPart =
    props.octantInstructionsClient === undefined
      ? holdsMemory
        ? "Memory"
        : undefined
      : holdsMemory
        ? "Memory & instructions"
        : "Instructions";
  const archived = props.project.lifecycle === "archived";
  const pageMark = (
    <ProjectMark name={props.project.name} projectId={String(props.project.id)} size={16} />
  );
  const connectionStale = props.connectionStale === true;
  // Review flows reach only a checkout Project's coordinators and workers.
  const reviewFlows =
    props.project.type === THREAD_ROUTE.checkout && props.reviewFlowsSettings !== undefined
      ? codeProjectReviewFlows(props.reviewFlowsSettings, props.project.id)
      : undefined;
  const allowRootRelink = props.allowRootRelink !== false;
  const { onAddExtraFolder, onRemoveExtraFolder } = props;
  const unavailable =
    props.project.type !== THREAD_ROUTE.text && props.availability?.status === "unavailable";
  const unavailableTitle = archived ? "Unavailable while archived" : "Relink required";
  const unavailableReason =
    props.availability?.status === "unavailable"
      ? reasonBeyondTitle(unavailableTitle, props.availability.reason)
      : undefined;
  const boundMode =
    props.project.type === THREAD_ROUTE.checkout ? THREAD_ROUTE.checkout : THREAD_ROUTE.folder;
  const canRelink =
    props.project.type !== THREAD_ROUTE.text && !archived && !connectionStale && allowRootRelink;
  const readOnly = archived || connectionStale;
  const colorLabel = PROJECT_COLOR_MENU_ITEMS.find(
    (item) => item.value === projectColorMenuValue(props.project.color),
  )?.label;
  // Relink and Archive are occasional; New thread is the page's one action.
  // An unavailable root is the exception: choosing a new one is then the
  // remedy, so it stays beside New thread instead of waiting in the menu.
  const iconSource = useProjectIconSource();
  const iconDetails = useProjectIconDetails(String(props.project.id));
  const iconFile = useRef<HTMLInputElement>(null);
  // The picture is chosen with the desktop's own file picker; a browser tab
  // has no such picker, so the item says why it is off.
  const canChooseIcon = props.hostBridge !== undefined && iconSource?.choose !== undefined;
  const iconItems: ReadonlyArray<OctantMenuItem> =
    archived || connectionStale || iconSource?.choose === undefined
      ? []
      : [
          {
            icon: <Image aria-hidden="true" size={16} />,
            label: "Change icon…",
            value: "icon-change",
            disabled: !canChooseIcon,
            ...(canChooseIcon ? {} : { description: "Choose an icon in the desktop app." }),
          },
          ...(iconDetails?.custom === true
            ? [
                iconDetails.foundAvailable
                  ? {
                      icon: <RotateCcw aria-hidden="true" size={16} />,
                      label: "Use found icon",
                      value: "icon-reset",
                    }
                  : {
                      icon: <RotateCcw aria-hidden="true" size={16} />,
                      label: "Remove custom icon",
                      value: "icon-reset",
                    },
              ]
            : []),
        ];
  const developerControls = useProjectDeveloperControls(props.project.id);
  const contextAddToAnotherComputer = useContext(AddRepositoryToComputerContext);
  const onAddToAnotherComputer = props.onAddToAnotherComputer ?? contextAddToAnotherComputer;
  const canAddToAnotherComputer =
    props.project.type === THREAD_ROUTE.checkout &&
    !archived &&
    !connectionStale &&
    !unavailable &&
    onAddToAnotherComputer !== undefined;
  const overflowItems: ReadonlyArray<OctantMenuItem> = [
    { icon: <Pencil aria-hidden="true" size={16} />, label: "Rename…", value: "rename" },
    ...iconItems,
    ...(canAddToAnotherComputer
      ? [
          {
            icon: <Devices aria-hidden="true" size={16} />,
            label: "Add to another computer…",
            value: "add-to-computer",
          },
        ]
      : []),
    ...(canRelink && !unavailable
      ? [
          {
            icon: <FolderInput aria-hidden="true" size={16} />,
            label: "Relink folder",
            value: "relink",
          },
        ]
      : []),
    {
      icon: <Archive aria-hidden="true" size={16} />,
      startsGroup: true,
      label: props.project.type === THREAD_ROUTE.text ? "Archive" : "Archive Project",
      value: "archive",
    },
  ];
  // A base URL the client refuses (a remote host over plain HTTP) leaves the
  // recipe editor unable to ask, which it says, rather than broken.
  const { serverUrl, windowCapability } = props;
  const desktopPaneClient = useMemo(() => {
    if (serverUrl === undefined || windowCapability === undefined) return undefined;
    try {
      return createDesktopPaneClient({
        baseUrl: serverUrl,
        fetch: globalThis.fetch,
        windowCapability,
      });
    } catch {
      return undefined;
    }
  }, [serverUrl, windowCapability]);

  const projectTerminalClient = useMemo(() => {
    if (serverUrl === undefined || windowCapability === undefined) return undefined;
    try {
      return createProjectTerminalClient({
        baseUrl: serverUrl,
        fetch: globalThis.fetch,
        windowCapability,
      });
    } catch {
      return undefined;
    }
  }, [serverUrl, windowCapability]);

  const projectRepositoriesClient = useMemo(() => {
    if (serverUrl === undefined || windowCapability === undefined) return undefined;
    try {
      return createProjectRepositoriesClient({
        baseUrl: serverUrl,
        fetch: globalThis.fetch,
        windowCapability,
      });
    } catch {
      return undefined;
    }
  }, [serverUrl, windowCapability]);

  useEffect(() => {
    alive.current = true;
    relinkGeneration.current += 1;
    setPicking(false);
    setRelinkFailed(false);
    setPart("threads");
    return () => {
      alive.current = false;
      relinkGeneration.current += 1;
    };
  }, [props.project.id]);

  // The menu gives the focus back to its button as it closes; the field takes it after that.
  useEffect(() => {
    if (renames === 0) return;
    const timer = setTimeout(() => {
      nameInput.current?.focus();
      nameInput.current?.select();
    }, 50);
    return () => clearTimeout(timer);
  }, [renames]);

  async function chooseIcon(file: File | undefined) {
    if (file === undefined || iconSource?.choose === undefined) return;
    const operation = ++relinkGeneration.current;
    setRelinkFailed(false);
    setRelinkStatus("");
    // The host checks again; this only spares a round trip for a plain mistake.
    if (file.size > MAX_ICON_BYTES) {
      setRelinkFailed(true);
      setRelinkStatus("That image is larger than 256 KB. Choose a smaller icon.");
      return;
    }
    const outcome = await iconSource.choose(String(props.project.id), file);
    if (!alive.current || operation !== relinkGeneration.current) return;
    setRelinkFailed(outcome.status === "refused");
    setRelinkStatus(outcome.status === "changed" ? "Icon changed." : outcome.message);
  }

  async function resetIcon() {
    if (iconSource?.reset === undefined) return;
    const operation = ++relinkGeneration.current;
    const outcome = await iconSource.reset(String(props.project.id));
    if (!alive.current || operation !== relinkGeneration.current) return;
    setRelinkFailed(outcome.status === "refused");
    setRelinkStatus(outcome.status === "changed" ? "Icon changed." : outcome.message);
  }

  async function commitName() {
    const normalized = nameInput.current?.value.trim() ?? "";
    if (archived || normalized === props.project.name) return;
    if (normalized === "") {
      if (nameInput.current !== null) nameInput.current.value = props.project.name;
      return;
    }
    try {
      const renamed = await props.onRename(props.project.id, normalized);
      if (!alive.current) return;
      if (!renamed) {
        if (nameInput.current !== null) nameInput.current.value = props.project.name;
        setRelinkFailed(true);
        setRelinkStatus("Could not rename this Project.");
      }
    } catch {
      if (!alive.current) return;
      if (nameInput.current !== null) nameInput.current.value = props.project.name;
      setRelinkFailed(true);
      setRelinkStatus("Could not rename this Project.");
    }
  }

  async function applyReceipt(receiptId: string) {
    const operation = ++relinkGeneration.current;
    try {
      const relinked = await props.onRelink(props.project.id, receiptId);
      if (!alive.current || operation !== relinkGeneration.current) return;
      if (relinked) {
        setRelinkFailed(false);
        setRelinkStatus("Project root relinked.");
        setPicking(false);
      } else {
        setRelinkFailed(true);
        setRelinkStatus(
          "Could not relink the Project folder. Check the Project status and try again.",
        );
      }
    } catch {
      if (!alive.current || operation !== relinkGeneration.current) return;
      setRelinkFailed(true);
      setRelinkStatus("Project root could not be relinked.");
    }
  }

  async function relink() {
    const operation = ++relinkGeneration.current;
    if (props.project.type === THREAD_ROUTE.text) {
      setRelinkFailed(true);
      setRelinkStatus("Folder selection is unavailable.");
      return;
    }
    if (props.hostBridge !== undefined) {
      try {
        const selection = await props.hostBridge.selectProjectRoot(boundMode);
        if (!alive.current || operation !== relinkGeneration.current) return;
        if (selection.kind === "cancelled") {
          setRelinkFailed(false);
          setRelinkStatus("Relink cancelled.");
          return;
        }
        await applyReceipt(selection.receiptId);
      } catch {
        if (!alive.current || operation !== relinkGeneration.current) return;
        setRelinkFailed(true);
        setRelinkStatus("Project root could not be relinked.");
      }
      return;
    }
    if (props.folderBrowseClient !== undefined && props.hostId !== undefined) {
      setPicking(true);
      setRelinkFailed(false);
      setRelinkStatus("");
      return;
    }
    setRelinkFailed(true);
    setRelinkStatus("Folder selection is unavailable.");
  }

  const tabs = (
    <OctantTabsList aria-label="Project page" className="project-overview__parts">
      <OctantTabsTab value="threads">Threads</OctantTabsTab>
      {memoryPart === undefined ? null : <OctantTabsTab value="memory">{memoryPart}</OctantTabsTab>}
      <OctantTabsTab value="settings">Settings</OctantTabsTab>
    </OctantTabsList>
  );
  const actions = (
    <div className="project-overview__actions">
      {props.offersPaneActions === true ? <PaneActionsPlaces /> : null}
      {props.onNewThread === undefined || readOnly ? null : (
        <OctantButton onClick={props.onNewThread} type="button" variant="secondary">
          <SquarePen aria-hidden="true" size={16} />
          New thread
        </OctantButton>
      )}
      {canRelink && unavailable ? (
        <OctantButton onClick={() => void relink()} type="button" variant="secondary">
          Choose new root
        </OctantButton>
      ) : null}
      <input
        accept="image/png,image/svg+xml,image/x-icon,.png,.svg,.ico"
        aria-label="Choose an icon image"
        className="sr-only"
        onChange={(event) => {
          const file = event.currentTarget.files?.item(0) ?? undefined;
          event.currentTarget.value = "";
          void chooseIcon(file);
        }}
        ref={iconFile}
        tabIndex={-1}
        type="file"
      />
      {readOnly ? (
        <span className="oct-meta project-overview__archived">
          {archived ? "Archived Project · read-only" : "May be out of date · read-only"}
        </span>
      ) : (
        <OctantMenu
          align="end"
          items={overflowItems}
          onValueChange={(value) => {
            if (value === "relink") void relink();
            else if (value === "rename") {
              setPart("settings");
              setRenames((count) => count + 1);
            } else if (value === "add-to-computer") onAddToAnotherComputer?.(props.project.id);
            else if (value === "archive") props.onArchive(props.project.id);
            else if (value === "icon-change") iconFile.current?.click();
            else if (value === "icon-reset") void resetIcon();
          }}
          selectionMode="action"
          trigger={<Ellipsis aria-hidden="true" size={16} />}
          triggerClassName={`${octantButtonClassName({ size: "icon", variant: "ghost" })} project-overview__more`}
          triggerLabel="More Project actions"
          value=""
        />
      )}
    </div>
  );

  return (
    // The page's tabs stand in the pane's header, which names the Project, so
    // the one group of tabs holds both the bar and the page under it.
    <OctantTabs
      className="projects-workspace--detail-only"
      onValueChange={(value) => setPart(value as ProjectPagePart)}
      ref={page as RefObject<HTMLDivElement>}
      value={part}
    >
      {header === undefined ? (
        <SurfaceHead>
          <header className="surface-header">
            <div className="surface-header__copy project-overview__identity">
              {pageMark}
              <h1 className="oct-page-title">{props.project.name}</h1>
              {tabsInBar ? tabs : null}
            </div>
            {actions}
          </header>
        </SurfaceHead>
      ) : (
        <>
          {tabsInBar && header.tabs !== null ? createPortal(tabs, header.tabs) : null}
          {header.actions === null ? null : createPortal(actions, header.actions)}
        </>
      )}
      {tabsInBar ? null : <div className="project-overview__strip">{tabs}</div>}
      <section
        className="project-overview oct-under-bar"
        data-project-type={props.project.type}
        ref={pageGround}
      >
        {connectionStale ? (
          <OctantAlert
            layout="row"
            className="project-overview__warning"
            role="status"
            tone="warning"
          >
            <div className="project-overview__warning-copy">
              <strong>This Project may be out of date</strong>
              <p>You can change it again when Octant reaches its computer.</p>
            </div>
          </OctantAlert>
        ) : null}
        <p
          aria-live={relinkFailed ? "assertive" : "polite"}
          className="project-overview__status"
          {...(relinkFailed ? { role: "alert" } : {})}
        >
          {relinkStatus}
        </p>
        <OctantDialogPresence>
          {picking &&
          props.folderBrowseClient !== undefined &&
          props.hostId !== undefined &&
          props.project.type !== THREAD_ROUTE.text ? (
            <FolderPicker
              client={props.folderBrowseClient}
              hostId={props.hostId}
              mode={boundMode}
              onCancel={() => setPicking(false)}
              onSelect={(receiptId) => {
                void applyReceipt(receiptId);
              }}
            />
          ) : null}
        </OctantDialogPresence>
        {/* Every tab stays mounted: what is typed on one is there on the way
            back. Every setting here is the Project's own, so none repeats
            "Project" beside its description. */}
        <SettingsPageScope.Provider value="project">
          <>
            <OctantTabsPanel
              className="mt-0 project-overview__threads-part"
              keepMounted
              value="threads"
            >
              {waiting === 0 ? null : (
                <OctantAlert
                  layout="row"
                  className="project-overview__waiting"
                  role="status"
                  tone="warning"
                >
                  <div className="project-overview__waiting-copy">
                    <strong>
                      {waiting === 1
                        ? "A coordinator's proposal needs your decision"
                        : `${String(waiting)} coordinator proposals need your decision`}
                    </strong>
                    <OctantButton
                      onClick={() => setPart("settings")}
                      size="sm"
                      type="button"
                      variant="secondary"
                    >
                      Review
                    </OctantButton>
                  </div>
                </OctantAlert>
              )}
              {/*
              Memory and checkout Projects already have a thread list in their
              overview. Keep the create and expand actions for memory Projects
              and the board details, rename and pin actions for checkouts.
              Rendering the shared section too would fetch and show each list twice.
            */}
              <div className="project-overview__primary">
                {(props.project.type === THREAD_ROUTE.text &&
                  props.memoryProjectOverview !== undefined) ||
                (props.project.type === THREAD_ROUTE.checkout &&
                  props.codeOverview !== undefined) ? null : (
                  <ProjectThreadsSection project={props.project} />
                )}
                {props.project.type === THREAD_ROUTE.text &&
                props.memoryProjectOverview !== undefined ? (
                  props.memoryProjectOverview
                ) : props.project.type === THREAD_ROUTE.checkout &&
                  props.codeOverview !== undefined ? (
                  <ProjectSettingRowSlotContext.Provider value={modeRows}>
                    <ProjectDecisionsWaitingContext.Provider value={setWaiting}>
                      {props.codeOverview}
                    </ProjectDecisionsWaitingContext.Provider>
                  </ProjectSettingRowSlotContext.Provider>
                ) : props.project.type === THREAD_ROUTE.folder &&
                  props.workOverview !== undefined ? (
                  <ProjectSettingRowSlotContext.Provider value={modeRows}>
                    <ProjectDecisionsWaitingContext.Provider value={setWaiting}>
                      <div className="project-overview__stack">
                        {props.workOverview}
                        {props.workPromotion}
                      </div>
                    </ProjectDecisionsWaitingContext.Provider>
                  </ProjectSettingRowSlotContext.Provider>
                ) : props.project.type === THREAD_ROUTE.folder ? (
                  props.workPromotion
                ) : null}
              </div>
              {props.project.type !== THREAD_ROUTE.text ? (
                <section className="project-overview__repo" aria-label="Project binding">
                  <header className="page-section__head">
                    <h2 className="page-section__name">
                      {props.project.type === THREAD_ROUTE.checkout && developerControls
                        ? "Repository"
                        : "Folders"}
                    </h2>
                    {/* A folder that is there needs no word; one that is not has its notice below. */}
                    {archived || props.availability?.status === "unverified" ? (
                      <span className="oct-meta page-section__note">
                        {archived ? "Read-only" : "Availability unverified"}
                      </span>
                    ) : null}
                  </header>
                  <ProjectFoldersSection
                    key={String(props.project.id)}
                    disabled={archived || connectionStale}
                    {...(props.folderBrowseClient === undefined
                      ? {}
                      : { folderBrowseClient: props.folderBrowseClient })}
                    {...(props.hostBridge === undefined ? {} : { hostBridge: props.hostBridge })}
                    {...(props.hostId === undefined ? {} : { hostId: props.hostId })}
                    {...(onAddExtraFolder === undefined
                      ? {}
                      : {
                          onAdd: (receiptId: string, confirmHomeFolder?: boolean) =>
                            onAddExtraFolder(props.project.id, receiptId, confirmHomeFolder),
                        })}
                    {...(onRemoveExtraFolder === undefined
                      ? {}
                      : {
                          onRemove: (canonicalRoot: string) =>
                            onRemoveExtraFolder(props.project.id, canonicalRoot),
                        })}
                    {...(() => {
                      if (props.project.type !== THREAD_ROUTE.checkout) return {};
                      const list =
                        props.projectClient?.listRepositories ??
                        (projectRepositoriesClient === undefined
                          ? undefined
                          : (projectId: ProjectId, signal?: AbortSignal) =>
                              projectRepositoriesClient.list(projectId, signal));
                      return list === undefined
                        ? {}
                        : {
                            listRepositories: (signal?: AbortSignal) =>
                              list(props.project.id, signal),
                          };
                    })()}
                    project={props.project}
                  />
                  {unavailable ? (
                    <OctantAlert layout="row" className="project-overview__warning" tone="warning">
                      <div className="project-overview__warning-copy">
                        <strong>{unavailableTitle}</strong>
                        {unavailableReason === undefined ? null : <p>{unavailableReason}</p>}
                      </div>
                    </OctantAlert>
                  ) : null}
                  <p className="project-overview__description">
                    {authorityCopy(props.project.type)}
                  </p>
                </section>
              ) : null}
            </OctantTabsPanel>
            {memoryPart === undefined ? null : (
              <OctantTabsPanel
                className="mt-0 project-overview__rows-part"
                keepMounted
                value="memory"
              >
                {props.projectClient === undefined ? null : (
                  <ProjectMemorySection
                    client={props.projectClient}
                    {...(props.onMemoryChanged === undefined
                      ? {}
                      : { onChanged: props.onMemoryChanged })}
                    project={props.project}
                    projects={props.memoryProjects ?? []}
                    {...(connectionStale ? { readOnly: true } : {})}
                  />
                )}
                <ProjectOverviewGroup label="Instructions">
                  {props.octantInstructionsClient === undefined ? null : (
                    <ProjectInstructionsSettings
                      key={`${String(props.project.id)}-instructions`}
                      client={props.octantInstructionsClient}
                      projectId={String(props.project.id)}
                      readOnly={archived || connectionStale}
                    />
                  )}
                </ProjectOverviewGroup>
                <ProjectOverviewGroup label="Agents">
                  {props.onAgentMemoryWritesChange === undefined ? null : (
                    <AgentMemoryWritesSetting
                      memoryOnly={props.project.type === THREAD_ROUTE.text}
                      disabled={archived || connectionStale}
                      enabled={props.project.agentMemoryWrites !== "disabled"}
                      onChange={(enabled) =>
                        props.onAgentMemoryWritesChange?.(props.project.id, enabled)
                      }
                    />
                  )}
                </ProjectOverviewGroup>
              </OctantTabsPanel>
            )}
            <OctantTabsPanel
              className="mt-0 project-overview__rows-part"
              keepMounted
              value="settings"
            >
              {readOnly ? null : (
                <ProjectOverviewGroup label="Project">
                  <form
                    className="project-overview-inspector"
                    noValidate
                    onSubmit={(event) => {
                      event.preventDefault();
                      void commitName();
                    }}
                  >
                    <div className="project-overview-inspector__row">
                      <div>
                        <label
                          className="project-overview-inspector__label"
                          htmlFor={`project-name-${props.project.id}`}
                        >
                          Project name
                        </label>
                      </div>
                      <OctantInput
                        className="project-overview__name-field"
                        defaultValue={props.project.name}
                        id={`project-name-${props.project.id}`}
                        onBlur={() => void commitName()}
                        onKeyDown={(event) => {
                          if (event.key !== "Escape") return;
                          event.currentTarget.value = props.project.name;
                          event.currentTarget.blur();
                        }}
                        ref={nameInput}
                      />
                    </div>
                  </form>
                  {props.onColorChange === undefined ? null : (
                    <section className="project-overview-inspector">
                      <div className="project-overview-inspector__row">
                        <div>
                          <h3>Color</h3>
                          <p>The Project&apos;s picture in the sidebar and in lists.</p>
                        </div>
                        <OctantMenu
                          align="end"
                          items={PROJECT_COLOR_MENU_ITEMS}
                          onValueChange={(value) => {
                            const color = projectColorFromMenuValue(value);
                            if (color !== undefined)
                              void props.onColorChange?.(props.project.id, color);
                          }}
                          trigger={
                            <>
                              {pageMark}
                              {colorLabel}
                              <ChevronDown aria-hidden="true" size={12} />
                            </>
                          }
                          triggerClassName={octantButtonClassName({ variant: "secondary" })}
                          triggerLabel={`Project color for ${props.project.name}`}
                          value={projectColorMenuValue(props.project.color)}
                        />
                      </div>
                    </section>
                  )}
                </ProjectOverviewGroup>
              )}
              <ProjectOverviewGroup label="Agents and models">
                {/* The mode's overview draws Coordinator and workers here, first
                  among the settings; it opens itself while a proposal waits. */}
                {(props.project.type === THREAD_ROUTE.checkout &&
                  props.codeOverview !== undefined) ||
                (props.project.type === THREAD_ROUTE.folder && props.workOverview !== undefined) ? (
                  <div className="project-overview__mode-rows" ref={modeRowsPlace} />
                ) : null}
                {props.project.type !== THREAD_ROUTE.text &&
                (props.modelRoles !== undefined || reviewFlows !== undefined) ? (
                  <ProjectOverviewInspector
                    key={`${String(props.project.id)}-models`}
                    label="Models"
                    summary={
                      reviewFlows === undefined
                        ? "Models this Project's coordinators and agents use"
                        : "Models and review flows this Project's coordinators and agents use"
                    }
                  >
                    {props.modelRoles === undefined ? null : (
                      <ProjectModelRolesSection
                        {...props.modelRoles}
                        disabled={archived || connectionStale}
                        projectId={String(props.project.id)}
                      />
                    )}
                    {reviewFlows === undefined ? null : (
                      <ProjectReviewFlowsChoice
                        {...reviewFlows}
                        disabled={archived || connectionStale || reviewFlows.disabled === true}
                      />
                    )}
                  </ProjectOverviewInspector>
                ) : null}
                {props.project.type !== THREAD_ROUTE.text &&
                props.onProviderPolicyChange !== undefined ? (
                  <ProjectOverviewInspector
                    key={`${String(props.project.id)}-providers`}
                    label="Provider access"
                    summary="Choose which providers and models this Project may use"
                  >
                    <ProjectProviderPolicySection
                      disabled={archived || connectionStale}
                      onChange={async (policy) =>
                        (await props.onProviderPolicyChange?.(props.project.id, policy)) ?? false
                      }
                      project={props.project}
                      providerInstances={props.providerInstances ?? []}
                    />
                  </ProjectOverviewInspector>
                ) : null}
                {props.project.type !== THREAD_ROUTE.text &&
                props.onNativeProvidersChange !== undefined ? (
                  <ProjectOverviewInspector
                    key={`${String(props.project.id)}-native-providers`}
                    label="Trusted providers"
                    summary="Hooks, MCP servers, and plugins a provider may load"
                  >
                    <ProjectNativeProvidersSection
                      disabled={archived || connectionStale}
                      onChange={async (providers) =>
                        (await props.onNativeProvidersChange?.(props.project.id, providers)) ??
                        false
                      }
                      project={props.project}
                    />
                  </ProjectOverviewInspector>
                ) : null}
                {props.onGenerationAskAgain === undefined
                  ? null
                  : (["image", "video"] as const).map((media) => {
                      const choice =
                        media === "image"
                          ? props.project.imageGenerationChoice
                          : props.project.videoGenerationChoice;
                      return choice === undefined ? null : (
                        <KeptGenerationChoice
                          key={media}
                          disabled={archived || connectionStale}
                          media={media}
                          modelId={String(choice.modelId)}
                          onAskAgain={() => props.onGenerationAskAgain?.(props.project.id, media)}
                        />
                      );
                    })}
              </ProjectOverviewGroup>
              <ProjectOverviewGroup label="Access and limits">
                {props.project.type !== THREAD_ROUTE.text &&
                props.onPermissionModeChange !== undefined ? (
                  <ProjectOverviewInspector
                    key={`${String(props.project.id)}-mode`}
                    label="Default access"
                    summary="Access for new threads in this Project"
                  >
                    <ProjectPermissionModeSection
                      {...(props.onOpenSandboxRestrictions === undefined
                        ? {}
                        : { onOpenSandboxRestrictions: props.onOpenSandboxRestrictions })}
                      disabled={archived || connectionStale}
                      onChange={async (mode, strict) =>
                        (await props.onPermissionModeChange?.(
                          props.project.id,
                          mode,
                          strict ?? "keep",
                        )) ?? false
                      }
                      project={props.project}
                    />
                  </ProjectOverviewInspector>
                ) : null}
                {props.project.type !== THREAD_ROUTE.text &&
                props.onAccessLimitChange !== undefined ? (
                  <ProjectOverviewInspector
                    key={`${String(props.project.id)}-access-limit`}
                    label="Highest access"
                    summary="The most any thread in this Project may do"
                  >
                    <ProjectAccessLimitSection
                      disabled={archived || connectionStale}
                      onChange={async (limit) =>
                        (await props.onAccessLimitChange?.(props.project.id, limit)) ?? false
                      }
                      project={props.project}
                    />
                  </ProjectOverviewInspector>
                ) : null}
                {props.project.type !== THREAD_ROUTE.text &&
                props.onAutoReviewerChange !== undefined ? (
                  <ProjectOverviewInspector
                    key={`${String(props.project.id)}-auto-reviewer`}
                    label="Auto reviewer"
                    summary="Who approves this Project's actions at Auto"
                  >
                    <ProjectAutoReviewerSection
                      disabled={archived || connectionStale}
                      onChange={async (reviewer) =>
                        (await props.onAutoReviewerChange?.(props.project.id, reviewer)) ?? false
                      }
                      project={props.project}
                    />
                  </ProjectOverviewInspector>
                ) : null}
                {props.project.type === THREAD_ROUTE.text ||
                props.onCrossProjectThreadReadsChange === undefined ? null : (
                  <CrossProjectThreadReadsSetting
                    disabled={archived || connectionStale}
                    enabled={crossProjectThreadsOpen(props.project)}
                    onChange={(enabled) =>
                      props.onCrossProjectThreadReadsChange?.(props.project.id, enabled)
                    }
                  />
                )}
                {props.spendCeilingClient === undefined ||
                (props.spendCeilingShown !== true && !projectCeilingSet) ? null : (
                  <ProjectOverviewInspector
                    key={`${String(props.project.id)}-ceiling`}
                    label="Spend ceiling"
                    summary="Optional limits on tokens, turns, run time, and money"
                  >
                    <ProjectSpendCeilingSection
                      client={props.spendCeilingClient}
                      projectId={String(props.project.id)}
                    />
                  </ProjectOverviewInspector>
                )}
              </ProjectOverviewGroup>
              <ProjectOverviewGroup label="Tools and checks">
                {props.project.type === THREAD_ROUTE.checkout ? (
                  <DeveloperToolsSetting
                    disabled={false}
                    enabled={developerControls}
                    local
                    onChange={(enabled) => setProjectDeveloperControls(props.project.id, enabled)}
                  />
                ) : props.project.type === THREAD_ROUTE.folder &&
                  props.onWorkDeveloperToolsChange !== undefined ? (
                  <DeveloperToolsSetting
                    disabled={archived || connectionStale}
                    enabled={props.project.developerTools?.enabled === true}
                    onChange={(enabled) =>
                      props.onWorkDeveloperToolsChange?.(props.project.id, enabled)
                    }
                  />
                ) : null}
                {((props.project.type === THREAD_ROUTE.checkout && developerControls) ||
                  (props.project.type === THREAD_ROUTE.folder &&
                    props.project.developerTools?.enabled === true)) &&
                props.onActionsChange !== undefined ? (
                  <ProjectOverviewInspector
                    key={`${String(props.project.id)}-actions`}
                    label="Actions"
                    summary="Run, Test, Dev and other named commands"
                  >
                    <ProjectActionsSection
                      {...(projectTerminalClient === undefined
                        ? {}
                        : { client: projectTerminalClient })}
                      disabled={archived || connectionStale}
                      onChange={async (actions) =>
                        (await props.onActionsChange?.(props.project.id, actions)) ?? false
                      }
                      project={props.project}
                    />
                  </ProjectOverviewInspector>
                ) : null}
                {props.project.type !== THREAD_ROUTE.text && props.onHooksChange !== undefined ? (
                  <ProjectOverviewInspector
                    label="Hooks"
                    summary="Checks and prompts for this Project"
                  >
                    <ProjectHooksSection
                      key={String(props.project.id)}
                      mode={props.project.type}
                      {...(projectTerminalClient === undefined
                        ? {}
                        : {
                            repository: {
                              client: projectTerminalClient,
                              projectId: props.project.id,
                            },
                          })}
                      saved={props.project.hooks}
                      disabled={archived || connectionStale}
                      onSave={async (hooks) =>
                        (await props.onHooksChange?.(props.project.id, hooks)) ?? false
                      }
                    />
                  </ProjectOverviewInspector>
                ) : null}
                {props.project.type === THREAD_ROUTE.checkout &&
                developerControls &&
                props.onOwnToolchainChange !== undefined ? (
                  <OwnToolchainSetting
                    disabled={archived || connectionStale}
                    enabled={props.project.ownToolchain === "enabled"}
                    onChange={(enabled) => props.onOwnToolchainChange?.(props.project.id, enabled)}
                  />
                ) : null}
                {(props.project.type === THREAD_ROUTE.checkout ||
                  props.project.type === THREAD_ROUTE.folder) &&
                props.onDesktopRecipeChange !== undefined ? (
                  <ProjectOverviewInspector
                    key={`${String(props.project.id)}-desktop-recipe`}
                    label="Disposable desktop"
                    summary="A throwaway Linux desktop for this Project's threads"
                  >
                    <ProjectDesktopRecipeSection
                      {...(desktopPaneClient === undefined ? {} : { client: desktopPaneClient })}
                      disabled={archived || connectionStale}
                      externalUrlHost={props.hostBridge}
                      onChange={async (recipe, key) =>
                        (await props.onDesktopRecipeChange?.(props.project.id, recipe, key)) ??
                        false
                      }
                      project={props.project}
                    />
                  </ProjectOverviewInspector>
                ) : null}
                {props.project.type === THREAD_ROUTE.folder &&
                props.project.origin !== "default-folder" &&
                props.onWorkStatusFileChange !== undefined ? (
                  <WorkStatusFileSetting
                    disabled={archived || connectionStale}
                    enabled={props.project.statusFile === "enabled"}
                    onChange={(enabled) =>
                      props.onWorkStatusFileChange?.(props.project.id, enabled)
                    }
                  />
                ) : null}
              </ProjectOverviewGroup>
              <ProjectOverviewGroup label="Issues and pull requests">
                {props.project.type === THREAD_ROUTE.checkout &&
                props.projectClient?.githubLogins &&
                props.onGithubProfileChange &&
                (props.project.connectedRepository || props.project.githubProfile) ? (
                  <ProjectOverviewInspector
                    key={String(props.project.id) + "-github-login"}
                    label="GitHub login"
                    summary={
                      props.project.githubProfile
                        ? "Use a saved login for this Project"
                        : "Use the GitHub CLI default"
                    }
                  >
                    <Suspense fallback={null}>
                      <LazyProjectGithubLogin
                        projectId={props.project.id}
                        saved={props.project.githubProfile}
                        disabled={archived || connectionStale}
                        read={props.projectClient.githubLogins}
                        choose={props.onGithubProfileChange}
                      />
                    </Suspense>
                  </ProjectOverviewInspector>
                ) : null}
                {props.linearClient === undefined ||
                props.project.type === THREAD_ROUTE.text ? null : (
                  <ProjectOverviewInspector
                    key={`${String(props.project.id)}-linear-target`}
                    label="Linear"
                    summary={
                      props.project.linearTarget === undefined
                        ? "Bind a Linear team so agents read its issues"
                        : props.project.linearTarget.projectName === undefined
                          ? `${props.project.linearTarget.teamName} (${props.project.linearTarget.teamKey})`
                          : `${props.project.linearTarget.teamName} (${props.project.linearTarget.teamKey}) · ${props.project.linearTarget.projectName}`
                    }
                  >
                    <Suspense fallback={null}>
                      <LazyProjectLinearTargetSection
                        disabled={archived || connectionStale}
                        linearClient={props.linearClient}
                        {...(props.onLinearTargetChange === undefined
                          ? {}
                          : {
                              onChoose: async (target) =>
                                (await props.onLinearTargetChange?.(props.project.id, target)) ??
                                false,
                            })}
                        project={props.project}
                      />
                    </Suspense>
                  </ProjectOverviewInspector>
                )}
                {props.project.type === THREAD_ROUTE.checkout &&
                developerControls &&
                props.onCodeIssueUpdatesChange !== undefined ? (
                  <LinkedIssueSettings
                    agentsMayUpdate={props.project.agentsMayUpdateIssues !== false}
                    disabled={archived || connectionStale}
                    keepCurrent={props.project.keepLinkedIssuesCurrent === true}
                    onChange={(change) =>
                      props.onCodeIssueUpdatesChange?.(props.project.id, change)
                    }
                  />
                ) : null}
                {props.project.type === THREAD_ROUTE.checkout &&
                developerControls &&
                props.pullRequestReviewClient !== undefined ? (
                  <ProjectOverviewInspector
                    key={`${String(props.project.id)}-pr-reviewer`}
                    label="Pull request reviewer"
                    summary="Optional second-model review on pushed pull request heads"
                  >
                    <ProjectPullRequestReviewerSection
                      client={props.pullRequestReviewClient}
                      disabled={archived || connectionStale}
                      projectId={props.project.id}
                      providerSnapshot={props.providerSnapshot}
                    />
                  </ProjectOverviewInspector>
                ) : null}
              </ProjectOverviewGroup>
              <ProjectOverviewGroup label="Design">
                {props.projectClient === undefined ||
                props.project.type === THREAD_ROUTE.text ? null : (
                  <ProjectOverviewInspector
                    key={`${String(props.project.id)}-design-system`}
                    label="Design system"
                    summary="DESIGN.md: the look for code, documents, and decks"
                  >
                    <ProjectDesignSystemSection
                      client={props.projectClient}
                      {...(props.onDesignSystemChange === undefined
                        ? {}
                        : {
                            onChoose: async (choice: DesignSystemChoice | null) =>
                              (await props.onDesignSystemChange?.(props.project.id, choice)) ??
                              false,
                          })}
                      disabled={archived || connectionStale}
                      project={props.project}
                    />
                  </ProjectOverviewInspector>
                )}
                {props.onBrandKitChange === undefined ? null : (
                  <ProjectOverviewInspector
                    key={`${String(props.project.id)}-brand-kit`}
                    label="Brand kit"
                    summary={
                      props.project.type === THREAD_ROUTE.text
                        ? "Colors and fonts your designs can use"
                        : "Colors and fonts for designs without a DESIGN.md"
                    }
                  >
                    <ProjectBrandKitSection
                      disabled={archived || connectionStale}
                      onChange={async (brandKit) =>
                        (await props.onBrandKitChange?.(props.project.id, brandKit)) ?? false
                      }
                      project={props.project}
                    />
                  </ProjectOverviewInspector>
                )}
                {props.canvasInventory === undefined ? null : (
                  <ProjectOverviewInspector
                    key={`${String(props.project.id)}-canvases`}
                    label="Artifacts"
                    summary="Boards and visual artifacts saved with this Project"
                  >
                    {props.canvasInventory}
                  </ProjectOverviewInspector>
                )}
              </ProjectOverviewGroup>
            </OctantTabsPanel>
          </>
        </SettingsPageScope.Provider>
      </section>
    </OctantTabs>
  );
}

const STATUS_FILE_RULE =
  "Keep a STATUS.md in this folder. Threads read it and update it, and dated follow-ups become reminders. Off: Octant writes nothing to the folder.";

const DEVELOPER_TOOLS_RULE =
  "Show this Project's Run, Test and Dev actions. Its terminal shows either way, and threads can still run commands and Git; this only changes what you see.";

/**
 * The opt-in for the STATUS.md Octant keeps in a Work folder. Not offered for
 * the default folder, which the host refuses: it holds what nobody gave a
 * Project, so there is no single piece of work for a status to describe.
 */
function useSettingToggleFeedback() {
  const [pending, setPending] = useState(false);
  const [failed, setFailed] = useState(false);
  const run = (action: () => Promise<boolean> | undefined) => {
    setPending(true);
    setFailed(false);
    void Promise.resolve()
      .then(action)
      .then(
        (ok) => {
          if (ok === false) setFailed(true);
        },
        () => {
          setFailed(true);
        },
      )
      .finally(() => setPending(false));
  };
  return { pending, failed, run };
}

/** Says which setting the host did not take. The switch beside it is how to try again. */
function SettingFailure(props: { readonly failed: boolean; readonly setting: string }) {
  return props.failed ? (
    <OctantAlert tone="danger">Couldn't change {props.setting}.</OctantAlert>
  ) : null;
}

function WorkStatusFileSetting(props: {
  readonly disabled: boolean;
  readonly enabled: boolean;
  readonly onChange: (enabled: boolean) => Promise<boolean> | undefined;
}) {
  // Each command asserts the Project version it read; a second flip before
  // the first returns would be refused as a conflict, so the switch waits.
  const { pending, failed, run } = useSettingToggleFeedback();
  const descriptionId = useId();
  return (
    <section className="project-overview-inspector">
      <div className="project-overview-inspector__row">
        <div>
          <h3>Status file</h3>
          <p title={STATUS_FILE_RULE}>Keep a STATUS.md in this folder.</p>
          <span className="sr-only" id={descriptionId}>
            {STATUS_FILE_RULE}
          </span>
        </div>
        <OctantSwitch
          checked={props.enabled}
          describedBy={descriptionId}
          disabled={props.disabled || pending}
          label="Keep a status file"
          onCheckedChange={(enabled) => run(() => props.onChange(enabled))}
        />
      </div>
      <SettingFailure failed={failed} setting="“Status file”" />
    </section>
  );
}

const CROSS_PROJECT_THREADS_RULE =
  "Let agents in other Projects on this computer read the threads here, start threads, and message, stop and organize them, subject to this Project's provider access rule. On by default, except in a Project with a provider rule.";

function CrossProjectThreadReadsSetting(props: {
  readonly disabled: boolean;
  readonly enabled: boolean;
  readonly onChange: (enabled: boolean) => Promise<boolean> | undefined;
}) {
  const { pending, failed, run } = useSettingToggleFeedback();
  const descriptionId = useId();
  return (
    <section className="project-overview-inspector">
      <div className="project-overview-inspector__row">
        <div>
          <h3>Agents from other Projects</h3>
          <p title={CROSS_PROJECT_THREADS_RULE}>
            Let agents in other Projects on this computer read, message, and manage threads here.
          </p>
          <span className="sr-only" id={descriptionId}>
            {CROSS_PROJECT_THREADS_RULE}
          </span>
        </div>
        <OctantSwitch
          checked={props.enabled}
          describedBy={descriptionId}
          disabled={props.disabled || pending}
          label="Agents in other Projects may read and work with threads here"
          onCheckedChange={(enabled) => run(() => props.onChange(enabled))}
        />
      </div>
      <SettingFailure failed={failed} setting="“Agents from other Projects”" />
    </section>
  );
}

/**
 * Whether this Project's agents write its memory without the person confirming
 * each change. Full access never asks and Plan never writes, whatever the
 * switch says, and the line under the name says both. A memory Project's threads
 * have neither level, so there the line names none.
 */
function AgentMemoryWritesSetting(props: {
  readonly disabled: boolean;
  readonly memoryOnly: boolean;
  readonly enabled: boolean;
  readonly onChange: (enabled: boolean) => Promise<boolean> | undefined;
}) {
  // As for the other switches: a second flip before the first returns would
  // be refused as a version conflict, so the switch waits.
  const { pending, failed, run } = useSettingToggleFeedback();
  const descriptionId = useId();
  const rule = props.memoryOnly ? TEXT_AGENT_MEMORY_WRITES_COPY : AGENT_MEMORY_WRITES_COPY;
  return (
    <section className="project-overview-inspector">
      <div className="project-overview-inspector__row">
        <div>
          <h3>Agent memory writes</h3>
          <p title={rule}>
            Let agents save to this Project&apos;s memory without asking you.
            {props.memoryOnly
              ? null
              : " With Plan access they never do, and with Full access they never ask."}
          </p>
          <span className="sr-only" id={descriptionId}>
            {rule}
          </span>
        </div>
        <OctantSwitch
          checked={props.enabled}
          describedBy={descriptionId}
          disabled={props.disabled || pending}
          label="Agents may write Project memory without asking"
          onCheckedChange={(enabled) => run(() => props.onChange(enabled))}
        />
      </div>
      <SettingFailure failed={failed} setting="“Agent memory writes”" />
    </section>
  );
}

/**
 * A checkout Project's choice to run language services from its own copy of a
 * toolchain. The line says what on does and when nobody is asked first. The
 * full rule, that it runs the repository's code included, stays attached via
 * title and aria-describedby.
 */
function OwnToolchainSetting(props: {
  readonly disabled: boolean;
  readonly enabled: boolean;
  readonly onChange: (enabled: boolean) => Promise<boolean> | undefined;
}) {
  // Each command asserts the Project version it read, so the switch waits
  // for one change before it takes the next.
  const { pending, failed, run } = useSettingToggleFeedback();
  const descriptionId = useId();
  return (
    <section className="project-overview-inspector">
      <div className="project-overview-inspector__row">
        <div>
          <h3>Language services toolchain</h3>
          <p title={OWN_TOOLCHAIN_COPY}>
            Use the TypeScript this Project installs for type errors and go to definition. Octant
            asks you first, except with Full access.
          </p>
          <span className="sr-only" id={descriptionId}>
            {OWN_TOOLCHAIN_COPY}
          </span>
        </div>
        <OctantSwitch
          checked={props.enabled}
          describedBy={descriptionId}
          disabled={props.disabled || pending}
          label="Use the Project's own toolchain"
          onCheckedChange={(enabled) => run(() => props.onChange(enabled))}
        />
      </div>
      <SettingFailure failed={failed} setting="“Language services toolchain”" />
    </section>
  );
}

/** The Project's two issue switches, each set only by the host's own person. */
function LinkedIssueSettings(props: {
  readonly disabled: boolean;
  readonly keepCurrent: boolean;
  readonly agentsMayUpdate: boolean;
  readonly onChange: (
    change:
      | { readonly keepLinkedIssuesCurrent: boolean }
      | { readonly agentsMayUpdateIssues: boolean },
  ) => Promise<boolean> | undefined;
}) {
  // Each command asserts the Project version it read, so one change at a time.
  const { pending, failed, run } = useSettingToggleFeedback();
  const keepId = useId();
  const agentsId = useId();
  const change = (next: Parameters<typeof props.onChange>[0]) => run(() => props.onChange(next));
  return (
    <section className="project-overview-inspector">
      <div className="project-overview-inspector__row">
        <div>
          <h3>Keep linked issues up to date</h3>
          <p id={keepId}>
            Move linked Linear issues to In Progress, In Review and Done, and close linked GitHub
            issues when their pull request merges. Each then gets a comment with the pull
            request&apos;s link.
          </p>
        </div>
        <OctantSwitch
          checked={props.keepCurrent}
          describedBy={keepId}
          disabled={props.disabled || pending}
          label="Keep linked issues up to date"
          onCheckedChange={(enabled) => change({ keepLinkedIssuesCurrent: enabled })}
        />
      </div>
      <div className="project-overview-inspector__row">
        <div>
          <h3>Agents may create and update issues</h3>
          <p title={AGENT_ISSUE_UPDATES_COPY}>
            Let agents create, move, close and comment on GitHub and Linear issues without asking
            you. With Strict on they still ask before they create one. With Plan access they never
            do, and with Full access they never ask.
          </p>
          <span className="sr-only" id={agentsId}>
            {AGENT_ISSUE_UPDATES_COPY}
          </span>
        </div>
        <OctantSwitch
          checked={props.agentsMayUpdate}
          describedBy={agentsId}
          disabled={props.disabled || pending}
          label="Agents may create and update issues"
          onCheckedChange={(enabled) => change({ agentsMayUpdateIssues: enabled })}
        />
      </div>
      <SettingFailure failed={failed} setting="the issue settings" />
    </section>
  );
}

function DeveloperToolsSetting(props: {
  readonly local?: boolean;
  readonly disabled: boolean;
  readonly enabled: boolean;
  readonly onChange: (enabled: boolean) => Promise<boolean> | undefined;
}) {
  const { pending, failed, run } = useSettingToggleFeedback();
  const descriptionId = useId();
  return (
    <section className="project-overview-inspector">
      <div className="project-overview-inspector__row">
        <div>
          <h3>Developer tools</h3>
          <p title={props.local ? undefined : DEVELOPER_TOOLS_RULE}>
            {props.local
              ? "Show Git, review and Project actions on this device. Permissions stay the same."
              : "Show this Project’s actions."}
          </p>
          <span className="sr-only" id={descriptionId}>
            {props.local ? "This changes visibility on this device only." : DEVELOPER_TOOLS_RULE}
          </span>
        </div>
        <OctantSwitch
          checked={props.enabled}
          describedBy={descriptionId}
          disabled={props.disabled || pending}
          label="Show developer tools"
          onCheckedChange={(enabled) => run(() => props.onChange(enabled))}
        />
      </div>
      <SettingFailure failed={failed} setting="“Developer tools”" />
    </section>
  );
}

/** A titled part of setting rows; drawn only when one of its rows is. */
function ProjectOverviewGroup(props: { readonly children: ReactNode; readonly label: string }) {
  const headingId = useId();
  if (Children.toArray(props.children).length === 0) return null;
  return (
    <section aria-labelledby={headingId} className="project-overview__group">
      <div className="page-section__head">
        <h2 className="page-section__name" id={headingId}>
          {props.label}
        </h2>
      </div>
      <div className="project-overview__card">{props.children}</div>
    </section>
  );
}

/**
 * The host's reason for a Project it cannot reach, unless it only repeats the
 * notice's title: it sends "Relink required." under a title that already says
 * so, and the two lines read as a stutter.
 */
function reasonBeyondTitle(title: string, reason: string): string | undefined {
  const plain = (text: string) =>
    text
      .trim()
      .replace(/[.!…]+$/u, "")
      .toLowerCase();
  return plain(reason) === plain(title) ? undefined : reason;
}

function authorityCopy(type: ProjectSummary["type"]): string {
  if (type === THREAD_ROUTE.text)
    return "Threads here share what this Project remembers. They get no access to this computer by themselves.";
  if (type === THREAD_ROUTE.folder)
    return "Threads work in these folders. Each thread’s access setting decides whether it may go outside them.";
  return "Each thread’s access setting controls file changes and commands.";
}
